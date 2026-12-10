import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { cobrir } from '../lib/pedidos.js';
import { q4 } from '../lib/estoque.js';
import { numero, opcao } from './campos.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { travarProdutos } from './estoque.js';
import type { Db } from './explosao.js';
import { ErroHttp, falha, idOuNull, rota } from './http.js';
import { criar, livreDe, travar } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes, QTD } from './requisicoes.js';
import { ligacoesDe, PENDENTE, reservarPronto, soltarSobra } from './reservas.js';
import type { SessionData } from './session.js';

/** Pedidos a produzir: itens de pedido (DAV do erp-vendas, só leitura) de produto fabricado, quanto já está coberto por OP e a geração das ordens */

async function aProduzir(c: Db, empresa: number, ids?: number[]): Promise<any[]> {
  const [itens]: any = await c.query(
    `SELECT i.id, i.produto_id, i.variante_id, p.sku, p.nome AS produto, i.unidade, i.quantidade, ${PENDENTE} AS pendente, d.numero AS pedido, d.data_emissao, d.pessoa_id, c.nome AS cliente
       FROM ven_davs d JOIN ven_dav_itens i ON i.dav_id = d.id JOIN pcp_itens t ON t.produto_id = i.produto_id AND t.suprimento IN ('fabricado', 'terceirizado') JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_pessoas c ON c.id = d.pessoa_id
      WHERE d.empresa_id = ? AND d.tipo = 'pedido' AND d.status IN ('aberto', 'parcial') AND i.cancelado = 0 ${ids ? 'AND i.id IN (?)' : ''} HAVING pendente > 0 ORDER BY d.data_emissao, d.numero, i.item`, ids ? [empresa, ids] : [empresa]);
  if (!itens.length) return [];
  const ligacoes = await ligacoesDe(c, "o.empresa_id = ? AND o.status <> 'cancelada' AND (o.status NOT IN ('concluida', 'encerrada') OR x.reservado > 0)", [empresa]);
  const [resta]: any = await c.query(
    `SELECT o.id, IF(g.id IS NULL, o.variante_id, g.variante_id) AS v, IF(g.id IS NULL, o.quantidade_planejada - o.quantidade_produzida, g.quantidade_planejada - g.quantidade_produzida) AS q
       FROM pcp_ops o LEFT JOIN pcp_op_grade g ON g.op_id = o.id WHERE o.empresa_id = ? AND o.status NOT IN ('concluida', 'encerrada', 'cancelada')`, [empresa]);
  const restante = new Map<string, number>(resta.map((x: any) => [`${x.id}|${x.v ?? 0}`, Math.max(0, Number(x.q))]));
  const coberto = cobrir(ligacoes, (op, v) => restante.get(`${op}|${v ?? 0}`) ?? 0);
  return itens.map((i: any) => ({
    ...i, pendente: Number(i.pendente), coberto: coberto.get(i.id) ?? 0, falta: Math.max(0, q4(Number(i.pendente) - (coberto.get(i.id) ?? 0))),
    ops: [...new Set(ligacoes.filter((l) => l.item === i.id).map((l) => l.numero))].join(', '),
  }));
}

/** item = uma OP por item; produto = uma por produto e variante, juntando pedidos; grade = uma por produto, com as variantes somadas */
const CHAVE = { item: (i: any) => i.id, produto: (i: any) => `${i.produto_id}|${i.variante_id ?? 0}`, grade: (i: any) => i.produto_id };
const MODOS = ['item', 'produto', 'grade'] as const;

async function gerar(c: PoolConnection, s: SessionData, b: any) {
  const modo = opcao(b?.modo, MODOS, 'Como gerar');
  const pedidos = new Map<number, any>((Array.isArray(b?.itens) ? b.itens : []).map((x: any) => [idOuNull(x.id) ?? falha('Item inválido.'), x]));
  if (!pedidos.size) falha('Marque os itens a produzir.');
  if (pedidos.size > 500) falha('Gere no máximo 500 itens por vez.');
  // Dois planejadores no mesmo pedido: o segundo espera e vê que já está coberto
  await c.query('SELECT id FROM ven_dav_itens WHERE id IN (?) ORDER BY id FOR UPDATE', [[...pedidos.keys()]]);
  const itens = await aProduzir(c, empresaDa(s), [...pedidos.keys()]);
  if (itens.length < pedidos.size) falha('Um dos pedidos foi faturado, baixado ou alterado: atualize a lista.', 409);
  const grupos = new Map<unknown, any[]>();
  for (const i of itens) {
    const x = pedidos.get(i.id);
    if (Number(x.falta) !== i.falta) falha(`O que falta produzir do pedido ${i.pedido} mudou: atualize a lista.`, 409);
    if (!i.falta) falha(`O pedido ${i.pedido} (${i.sku}) já está todo coberto por OP.`, 409);
    i.fazer = numero(x.quantidade, 'Quantidade', QTD) || falha(`Informe a quantidade do pedido ${i.pedido}.`);
    grupos.set(CHAVE[modo](i), [...(grupos.get(CHAVE[modo](i)) ?? []), i]);
  }
  const feitas: { id: number; numero: number }[] = [];
  for (const g of grupos.values()) {
    const grade = new Map<number | null, number>();
    for (const i of g) grade.set(i.variante_id, q4((grade.get(i.variante_id) ?? 0) + i.fazer));
    const op = await criar(c, s, {
      produto_id: g[0].produto_id, prioridade: b.prioridade, entrega_prevista: b.entrega_prevista, cliente_id: g.every((i) => i.pessoa_id === g[0].pessoa_id) ? g[0].pessoa_id : null,
      ...(grade.size > 1 ? { grade: [...grade].map(([variante_id, quantidade_planejada]) => ({ variante_id, quantidade_planejada })) } : { variante_id: g[0].variante_id, quantidade_planejada: grade.get(g[0].variante_id) }),
    }, { origem: 'dav' }).catch((e) => (e instanceof ErroHttp ? falha(`${g[0].sku} — ${g[0].produto} (pedido ${g.map((i) => i.pedido).join(', ')}): ${e.message}`, e.status) : Promise.reject(e)));
    // O que passa do pedido é para estoque
    await c.query('INSERT INTO pcp_op_pedidos (op_id, dav_item_id, variante_id, quantidade) VALUES ?', [g.map((i) => [op.id, i.id, i.variante_id, Math.min(i.fazer, i.falta)])]);
    feitas.push(op);
  }
  return feitas;
}

/**
 * OPs abertas que podem atender o item: mesmo produto e variante (na grade, a linha dela), tipo normal, sem material de cliente (o pronto não entra no estoque).
 * `disponivel` = o que falta produzir da variante − o que já cabe aos outros pedidos e ainda não foi reservado
 */
async function opsPara(c: Db, empresa: number, item: any) {
  const [ops]: any = await c.query(
    `SELECT o.id, o.numero, o.status, o.entrega_prevista, o.prioridade,
            IF(g.id IS NULL, o.quantidade_planejada - o.quantidade_produzida, g.quantidade_planejada - g.quantidade_produzida) AS restante
       FROM pcp_ops o LEFT JOIN pcp_op_grade g ON g.op_id = o.id AND g.variante_id <=> ?
      WHERE o.empresa_id = ? AND o.produto_id = ? AND o.tipo = 'normal' AND o.status NOT IN ('concluida', 'encerrada', 'cancelada')
        AND (g.id IS NOT NULL OR (o.variante_id <=> ? AND NOT EXISTS (SELECT 1 FROM pcp_op_grade y WHERE y.op_id = o.id)))
        AND NOT EXISTS (SELECT 1 FROM pcp_op_materiais m WHERE m.op_id = o.id AND m.propriedade = 'terceiro')
      ORDER BY o.entrega_prevista IS NULL, o.entrega_prevista, o.numero`, [item.variante_id, empresa, item.produto_id, item.variante_id]);
  if (!ops.length) return [];
  const ligacoes = await ligacoesDe(c, 'x.op_id IN (?) AND x.variante_id <=> ?', [ops.map((o: any) => o.id), item.variante_id]);
  return ops.map((o: any) => {
    const ls = ligacoes.filter((l) => l.op === o.id);
    const comprometido = ls.filter((l) => l.pendente > 0).reduce((t, l) => t + Math.max(0, l.quantidade - l.reservado), 0);
    const restante = Math.max(0, q4(Number(o.restante)));
    return { ...o, restante, disponivel: Math.max(0, q4(restante - comprometido)), pedidos: [...new Set(ls.map((l) => l.pedido))].join(', '), ligada: ls.some((l) => l.item === item.id) };
  });
}

/** Liga o item a uma OP que já existe: a parte que cabe a ela entra em pcp_op_pedidos e a reserva vem nas próximas entradas */
async function ligar(c: PoolConnection, s: SessionData, itemId: unknown, b: any) {
  const id = idOuNull(itemId) ?? falha('Item inválido.');
  await c.query('SELECT id FROM ven_dav_itens WHERE id = ? FOR UPDATE', [id]);
  const op = await travar(c, s, b?.op);
  await travarProdutos(c, [op.produto_id]);
  const [item] = await aProduzir(c, empresaDa(s), [id]);
  if (!item) falha('O pedido foi faturado, baixado ou alterado: atualize a lista.', 409);
  if (Number(b?.falta) !== item.falta) falha(`O que falta produzir do pedido ${item.pedido} mudou: atualize a lista.`, 409);
  if (!item.falta) falha(`O pedido ${item.pedido} (${item.sku}) já está todo coberto por OP.`, 409);
  const x = (await opsPara(c, empresaDa(s), item)).find((o: any) => o.id === op.id) ?? falha(`A OP ${op.numero} não pode atender este pedido (outro produto ou variante, fechada, de retrabalho ou com material do cliente).`, 409);
  const q = numero(b?.quantidade, 'Quantidade', QTD) || falha('Informe a quantidade.');
  if (q > item.falta) falha(`O pedido ${item.pedido} só precisa de ${qtdBr(item.falta)}.`);
  if (q > x.disponivel) falha(`A OP ${op.numero} só tem ${qtdBr(x.disponivel)} sem pedido.`, 409);
  await c.query('INSERT INTO pcp_op_pedidos (op_id, dav_item_id, variante_id, quantidade) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE quantidade = quantidade + VALUES(quantidade)', [op.id, id, item.variante_id, q]);
  const [[lig]]: any = await c.query('SELECT id FROM pcp_op_pedidos WHERE op_id = ? AND dav_item_id = ?', [op.id, id]);
  return { numero: op.numero, reservado: await reservarPronto(c, s, op, lig.id) };
}
const qtdBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

export function createPedidosRouter() {
  const r = Router();

  r.get('/pedidos', rota(async (_req, _res, s) => {
    const itens = await aProduzir(pool, empresaDa(s));
    const livre = await livreDe(pool, empresaDa(s), [...new Set<number>(itens.map((i) => i.produto_id))]);
    return comNomes(itens.map((i) => ({ ...i, livre: q4(livre.get(`${i.produto_id}|${i.variante_id ?? 0}`) ?? 0) })));
  }));

  r.post('/pedidos/gerar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    return gravar(s, (c) => gerar(c, s, req.body));
  }));

  r.get('/pedidos/:item/ops', rota(async (req, _res, s) => {
    const [item] = await aProduzir(pool, empresaDa(s), [idOuNull(req.params.item) ?? falha('Item inválido.')]);
    return item ? opsPara(pool, empresaDa(s), item) : falha('O pedido foi faturado, baixado ou alterado: atualize a lista.', 409);
  }));

  r.post('/pedidos/:item/ligar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    return gravar(s, (c) => ligar(c, s, req.params.item, req.body));
  }));

  r.post('/ops/:id/pedidos/:ligacao/liberar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    await gravar(s, async (c) => {
      const op = await travar(c, s, req.params.id);
      await travarProdutos(c, [op.produto_id]);
      await soltarSobra(c, s, op, idOuNull(req.params.ligacao) ?? falha('Pedido inválido.'));
    });
  }));

  return r;
}
