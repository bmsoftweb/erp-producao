import type { PoolConnection } from 'mysql2/promise';
import { aSoltar, repartir, sobra, type Ligacao } from '../lib/pedidos.js';
import { q4 } from '../lib/estoque.js';
import { quem } from './entregas.js';
import { mudarReserva } from './estoque.js';
import type { Db } from './explosao.js';
import { falha } from './http.js';
import type { SessionData } from './session.js';

/**
 * Reserva do pronto para os pedidos (pcp_op_pedidos). `reservado` é o que está reservado agora: sobe na entrada e desce no estorno, em "Liberar reserva"
 * e na baixa da nota (erp-vendas, server/estoque.ts). Os movimentos levam a referência pcp_op → a ordem, e por eles se sabe em que lote e localização ela está.
 * Só muda com o produto travado (aqui e no erp-vendas).
 */

/** Já saiu com nota. A venda ainda sem nota não conta: o produto dela continua no estoque */
const ENTREGUE = "(SELECT COALESCE(SUM(vi.quantidade), 0) FROM ven_venda_itens vi JOIN ven_vendas v ON v.id = vi.venda_id WHERE vi.dav_item_id = i.id AND v.status = 'faturada')";
export const PENDENTE = `IF(i.cancelado = 1 OR d.status = 'baixado', 0, GREATEST(i.quantidade - ${ENTREGUE}, 0))`;
export const DO_PEDIDO = 'JOIN ven_dav_itens i ON i.id = x.dav_item_id JOIN ven_davs d ON d.id = i.dav_id';
/** O pedido mudou depois da OP, e isso ainda importa para ela */
export const MUDOU = `(o.status <> 'cancelada' AND (o.status NOT IN ('concluida', 'encerrada') OR x.reservado > 0) AND (i.cancelado = 1 OR d.status = 'baixado' OR NOT (i.variante_id <=> x.variante_id) OR x.quantidade > i.quantidade))`;

export interface Atendimento extends Ligacao { id: number; numero: number; op_status: string; pedido: number; situacao: string; pedida: number; mudou: boolean; cancelado: boolean; trocou: boolean; cliente: string | null; data_emissao: string }

/** Ligações entre OPs e itens de pedido, na ordem em que são atendidas: o pedido mais antigo primeiro (ven_davs não tem data de entrega) */
export async function ligacoesDe(c: Db, onde: string, p: unknown[]): Promise<Atendimento[]> {
  const [l]: any = await c.query(
    `SELECT x.id, x.op_id AS op, x.dav_item_id AS item, x.variante_id AS variante, x.quantidade, x.reservado, o.numero, o.status AS op_status, d.numero AS pedido, d.status AS situacao, d.data_emissao, p.nome AS cliente, i.quantidade AS pedida,
            i.cancelado, NOT (i.variante_id <=> x.variante_id) AS trocou, ${MUDOU} AS mudou, IF(i.variante_id <=> x.variante_id, ${PENDENTE}, 0) AS pendente,
            (SELECT SUM(y.reservado) FROM pcp_op_pedidos y WHERE y.dav_item_id = x.dav_item_id AND y.variante_id <=> x.variante_id) AS reservado_item
       FROM pcp_op_pedidos x JOIN pcp_ops o ON o.id = x.op_id ${DO_PEDIDO} LEFT JOIN cad_pessoas p ON p.id = d.pessoa_id WHERE ${onde} ORDER BY d.data_emissao, d.numero, i.item, x.id`, p);
  return l.map((x: any) => ({
    ...x, quantidade: Number(x.quantidade), reservado: Number(x.reservado), reservado_item: Number(x.reservado_item), pendente: Number(x.pendente), pedida: Number(x.pedida), cancelado: !!Number(x.cancelado), trocou: !!Number(x.trocou), mudou: !!Number(x.mudou),
  }));
}

const daOp = (c: Db, op: any, variante: number | null) => ligacoesDe(c, 'x.op_id = ? AND x.variante_id <=> ?', [op.id, variante]);
interface Onde { lote: number; localizacao: number }
const saldoEm = async (c: PoolConnection, x: Onde) => {
  const [[s]]: any = await c.query('SELECT quantidade - reservado AS livre, reservado FROM est_estoque_saldo WHERE lote_id = ? AND localizacao_id = ? FOR UPDATE', [x.lote, x.localizacao]);
  return { livre: Number(s?.livre ?? 0), reservado: Number(s?.reservado ?? 0) };
};
const base = (s: SessionData, op: any, variante: number | null) => ({ empresa: op.empresa_id as number, produto: op.produto_id as number, variante, referencia: ['pcp_op', op.id] as [string, number], usuario: quem(s) });

/** O que acabou de entrar fica reservado para os pedidos da ordem; nunca mais que o livre (a venda pode ter deixado o saldo negativo) */
export async function reservar(c: PoolConnection, s: SessionData, op: any, variante: number | null, onde: Onde, quantidade: number) {
  const ls = await daOp(c, op, variante);
  if (!ls.length) return;
  const partes = repartir(ls, Math.min(quantidade, (await saldoEm(c, onde)).livre));
  for (const [i, l] of ls.entries()) {
    if (!partes[i]) continue;
    await mudarReserva(c, { ...base(s, op, variante), ...onde, tipo: 'reserva', quantidade: partes[i], observacao: `Produção — reserva da OP ${op.numero} para o pedido ${l.pedido}` });
    await c.query('UPDATE pcp_op_pedidos SET reservado = reservado + ? WHERE id = ?', [partes[i], l.id]);
  }
}

/**
 * Pedido ligado a uma OP que já produziu: reserva para a ligação o pronto dela que ainda está livre, até o que ela pede.
 * Pronto sem pedido = entradas não estornadas da variante − o reservado agora para os pedidos da OP; tirado de onde as entradas foram, a mais nova primeiro, até o livre de cada lugar
 */
export async function reservarPronto(c: PoolConnection, s: SessionData, op: any, ligacao: number) {
  const ls = await daOp(c, op, (await ligacoesDe(c, 'x.id = ?', [ligacao]))[0]?.variante ?? null);
  const l = ls.find((x) => x.id === ligacao);
  if (!l) return 0;
  const [lugares]: any = await c.query(
    `SELECT lote_id AS lote, localizacao_id AS localizacao, SUM(quantidade) AS q FROM pcp_producoes
      WHERE op_id = ? AND produto_id = ? AND variante_id <=> ? AND tipo IN ('acabado', 'semiacabado') AND estornado = 0 AND movimentacao_id IS NOT NULL GROUP BY lote_id, localizacao_id ORDER BY MAX(id) DESC`, [op.id, op.produto_id, l.variante]);
  const pronto = lugares.reduce((t: number, x: any) => t + Number(x.q), 0);
  let falta = q4(Math.min(l.quantidade - l.reservado, l.pendente - l.reservado_item, pronto - ls.reduce((t, x) => t + x.reservado, 0)));
  let feito = 0;
  for (const x of lugares) {
    if (falta <= 0) break;
    const parte = q4(Math.min(falta, Number(x.q), (await saldoEm(c, x)).livre));
    if (parte <= 0) continue;
    await mudarReserva(c, { ...base(s, op, l.variante), ...x, tipo: 'reserva', quantidade: parte, observacao: `Produção — reserva da OP ${op.numero} para o pedido ${l.pedido} (já produzido)` });
    await c.query('UPDATE pcp_op_pedidos SET reservado = reservado + ? WHERE id = ?', [parte, l.id]);
    falta = q4(falta - parte);
    feito = q4(feito + parte);
  }
  return feito;
}

/** Solta a reserva das ligações (o pedido mais novo primeiro), começando pela localização dada */
async function soltar(c: PoolConnection, s: SessionData, op: any, variante: number | null, ls: Atendimento[], quantidade: number, observacao: string, primeiro?: Onde) {
  let falta = quantidade;
  for (const l of [...ls].reverse()) {
    const parte = q4(Math.min(l.reservado, falta));
    if (parte > 0) await c.query('UPDATE pcp_op_pedidos SET reservado = reservado - ? WHERE id = ?', [parte, l.id]);
    falta = q4(falta - Math.max(0, parte));
  }
  const [locais]: any = await c.query(
    `SELECT lote_id AS lote, localizacao_orig_id AS localizacao, SUM(IF(tipo = 'reserva', quantidade, -quantidade)) AS q FROM est_estoque_movimentacoes
      WHERE empresa_id = ? AND produto_id = ? AND variante_id <=> ? AND referencia_tipo = 'pcp_op' AND referencia_id = ? AND tipo IN ('reserva', 'liberacao_reserva')
      GROUP BY lote_id, localizacao_orig_id HAVING q > 0 ORDER BY lote_id = ? AND localizacao_orig_id = ? DESC, MAX(id) DESC`, [op.empresa_id, op.produto_id, variante, op.id, primeiro?.lote ?? 0, primeiro?.localizacao ?? 0]);
  falta = q4(quantidade - falta);
  for (const x of locais) {
    // Se alguém já soltou à mão no erp-estoque, não solta de novo
    const parte = q4(Math.min(Number(x.q), falta, (await saldoEm(c, x)).reservado));
    if (parte > 0) await mudarReserva(c, { ...base(s, op, variante), lote: x.lote, localizacao: x.localizacao, tipo: 'liberacao_reserva', quantidade: parte, observacao });
    falta = q4(falta - Math.min(Number(x.q), falta));
  }
}

/** Antes de estornar uma linha da entrada (`produzidoDepois` = o que continua produzido da variante) */
export async function soltarParaEstorno(c: PoolConnection, s: SessionData, op: any, x: { variante_id: number | null; lote_id: number; localizacao_id: number; quantidade: unknown }, produzidoDepois: number) {
  const ls = await daOp(c, op, x.variante_id);
  if (!ls.length) return;
  const onde = { lote: x.lote_id, localizacao: x.localizacao_id };
  const q = aSoltar(q4(ls.reduce((t, l) => t + l.reservado, 0)), produzidoDepois, Number(x.quantidade), (await saldoEm(c, onde)).livre);
  if (q) await soltar(c, s, op, x.variante_id, ls, q, `Produção — reserva desfeita com o estorno da entrada da OP ${op.numero}`, onde);
}

/** "Liberar reserva": só o que o pedido não precisa mais. Com a ordem e o produto travados */
export async function soltarSobra(c: PoolConnection, s: SessionData, op: any, ligacao: number) {
  const [l] = await ligacoesDe(c, 'x.id = ? AND x.op_id = ?', [ligacao, op.id]);
  if (!l) falha('O pedido não é desta ordem.', 404);
  const q = sobra(l);
  if (!q) falha(`O pedido ${l.pedido} ainda precisa de tudo o que está reservado.`, 409);
  await soltar(c, s, op, l.variante, [l], q, `Produção — reserva da OP ${op.numero} liberada: o pedido ${l.pedido} não precisa mais`);
}

/** A ordem planejada que atende pedido pode mudar de quantidade, mas não deixar de produzir o que o pedido pede */
export async function conferirPedidos(c: PoolConnection, op: number, produto: number, variantes: (number | null)[]) {
  const [l]: any = await c.query(`SELECT d.numero, x.variante_id, i.produto_id FROM pcp_op_pedidos x ${DO_PEDIDO} WHERE x.op_id = ?`, [op]);
  const fora = l.find((x: any) => x.produto_id !== produto || !variantes.some((v) => (v ?? null) === (x.variante_id ?? null)));
  if (fora) falha(`A ordem atende o pedido ${fora.numero}: o produto e a variante dele têm de continuar nela.`, 409);
}
