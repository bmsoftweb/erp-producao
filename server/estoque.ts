import type { PoolConnection } from 'mysql2/promise';
import { medioEntrada, medioEstorno, q4, saidaNoMedio } from '../lib/estoque.js';
import { falha } from './http.js';

/**
 * Único lugar que grava em est_estoque_movimentacoes e est_estoque_saldo, no formato do erp-estoque e do erp-compras:
 * custo médio por produto + variante + filial (todos os lotes e localizações não virtuais).
 */

const qtdBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** Trava os produtos, sempre na mesma ordem. Chamar antes de qualquer SELECT sem trava, senão o médio lido pode ser o de antes da espera */
export async function travarProdutos(c: PoolConnection, ids: number[]) {
  if (ids.length) await c.query('SELECT id FROM cad_produtos WHERE id IN (?) ORDER BY id FOR UPDATE', [[...new Set(ids)]]);
}

/** Saldo do produto na filial e o médio de agora: o do último movimento; sem nenhum, o custo do lote com mais saldo */
export async function posicao(c: PoolConnection, empresa: number, produto: number, variante: number | null, lote: number) {
  const [saldos]: any = await c.query(
    `SELECT s.quantidade FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo <> 'virtual' FOR UPDATE`, [produto, variante ?? 0, empresa]);
  const qtd = q4(saldos.reduce((s: number, x: any) => s + Number(x.quantidade), 0));
  const [[mov]]: any = await c.query(
    'SELECT custo_medio FROM est_estoque_movimentacoes WHERE empresa_id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ? AND custo_medio IS NOT NULL ORDER BY id DESC LIMIT 1', [empresa, produto, variante ?? 0]);
  if (mov) return { qtd, medio: Number(mov.custo_medio) };
  const [[l]]: any = await c.query(
    `SELECT l.preco_custo FROM cad_produtos_lotes l LEFT JOIN est_estoque_saldo s ON s.lote_id = l.id LEFT JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id AND lc.empresa_id = ? AND lc.tipo <> 'virtual'
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND l.preco_custo > 0
      ORDER BY lc.id IS NOT NULL DESC, CASE WHEN lc.id IS NOT NULL THEN s.quantidade END DESC, l.id = ? DESC LIMIT 1`, [empresa, produto, variante ?? 0, lote]);
  return { qtd, medio: Number(l?.preco_custo ?? 0) };
}

export interface Movimento {
  empresa: number;
  /** saida = devolução ao fornecedor (RNC) */
  tipo: 'producao_saida' | 'producao_entrada' | 'saida';
  produto: number;
  variante: number | null;
  lote: number;
  localizacao: number;
  quantidade: number;
  /** null = saída pelo médio de agora, que não muda; com custo (devolução e estorno) o médio é recalculado */
  custo: number | null;
  referencia: [tipo: string, id: number];
  usuario: string;
  observacao: string;
  /** Para a mensagem de saldo insuficiente */
  nome: string;
}

/** Reserva ou solta, sem mexer na quantidade nem no custo (movimento sem custo, como no erp-estoque). Quem chama travou o produto e conferiu o saldo */
export async function mudarReserva(c: PoolConnection, x: Omit<Movimento, 'tipo' | 'custo' | 'nome'> & { tipo: 'reserva' | 'liberacao_reserva' }) {
  await c.query('INSERT INTO est_estoque_movimentacoes SET ?, date_insert = NOW()', [{
    empresa_id: x.empresa, tipo: x.tipo, lote_id: x.lote, localizacao_orig_id: x.localizacao, quantidade: x.quantidade, referencia_tipo: x.referencia[0], referencia_id: x.referencia[1],
    produto_id: x.produto, variante_id: x.variante, usuario: x.usuario.slice(0, 100), observacao: x.observacao,
  }]);
  await c.query('UPDATE est_estoque_saldo SET reservado = reservado + ?, date_update = NOW() WHERE lote_id = ? AND localizacao_id = ?', [x.tipo === 'reserva' ? x.quantidade : -x.quantidade, x.lote, x.localizacao]);
}

async function conferirDisponivel(c: PoolConnection, x: Pick<Movimento, 'lote' | 'localizacao' | 'quantidade' | 'nome'>) {
  const [[s]]: any = await c.query('SELECT quantidade - reservado AS disponivel FROM est_estoque_saldo WHERE lote_id = ? AND localizacao_id = ? FOR UPDATE', [x.lote, x.localizacao]);
  const disponivel = Number(s?.disponivel ?? 0);
  if (q4(disponivel - x.quantidade) < 0) falha(`${x.nome}: disponível ${qtdBr(disponivel)}, saída ${qtdBr(x.quantidade)}.`, 409);
}
const somarSaldo = (c: PoolConnection, lote: number, localizacao: number, q: number) => c.query(
  `INSERT INTO est_estoque_saldo (lote_id, localizacao_id, quantidade, reservado, date_update) VALUES (?, ?, ?, 0, NOW())
   ON DUPLICATE KEY UPDATE quantidade = quantidade + VALUES(quantidade), date_update = NOW()`, [lote, localizacao, q]);

/** Troca de localização na filial, com o produto já travado. A quantidade e o médio não mudam: a localização de terceiros conta no estoque */
export async function transferir(c: PoolConnection, x: Omit<Movimento, 'tipo' | 'custo'> & { destino: number }): Promise<{ id: number; custo: number }> {
  const { qtd, medio } = await posicao(c, x.empresa, x.produto, x.variante, x.lote);
  await conferirDisponivel(c, x);
  const [res]: any = await c.query('INSERT INTO est_estoque_movimentacoes SET ?, date_insert = NOW()', [{
    empresa_id: x.empresa, tipo: 'transferencia', lote_id: x.lote, localizacao_orig_id: x.localizacao, localizacao_dest_id: x.destino, quantidade: x.quantidade, custo_unitario: medio, ...saidaNoMedio(qtd, medio, 0),
    referencia_tipo: x.referencia[0], referencia_id: x.referencia[1], produto_id: x.produto, variante_id: x.variante, usuario: x.usuario.slice(0, 100), observacao: x.observacao,
  }]);
  await somarSaldo(c, x.lote, x.localizacao, -x.quantidade);
  await somarSaldo(c, x.lote, x.destino, x.quantidade);
  return { id: res.insertId, custo: medio };
}

/** Grava o movimento e o saldo, com o produto já travado. Saída maior que o disponível é recusada. Devolve o id e o custo usado */
export async function movimentar(c: PoolConnection, x: Movimento): Promise<{ id: number; custo: number }> {
  const saida = x.tipo !== 'producao_entrada';
  const antes = await posicao(c, x.empresa, x.produto, x.variante, x.lote);
  if (saida) await conferirDisponivel(c, x);
  const custo = x.custo ?? (saida ? antes.medio : falha('Entrada sem custo.', 500));
  const depois = x.custo === null ? saidaNoMedio(antes.qtd, antes.medio, x.quantidade) : (saida ? medioEstorno : medioEntrada)(antes.qtd, antes.medio, x.quantidade, custo);
  const [res]: any = await c.query('INSERT INTO est_estoque_movimentacoes SET ?, date_insert = NOW()', [{
    empresa_id: x.empresa, tipo: x.tipo, lote_id: x.lote, localizacao_orig_id: saida ? x.localizacao : null, localizacao_dest_id: saida ? null : x.localizacao, quantidade: x.quantidade,
    custo_unitario: custo, ...depois, referencia_tipo: x.referencia[0], referencia_id: x.referencia[1], produto_id: x.produto, variante_id: x.variante, usuario: x.usuario.slice(0, 100), observacao: x.observacao,
  }]);
  await somarSaldo(c, x.lote, x.localizacao, saida ? -x.quantidade : x.quantidade);
  // O lote mostra o médio novo (vendas e PDV gravam a saída com ele)
  if (x.custo !== null) await c.query('UPDATE cad_produtos_lotes SET preco_custo = ? WHERE id = ?', [depois.custo_medio, x.lote]);
  return { id: res.insertId, custo };
}
