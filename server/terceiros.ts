import { saldoDe } from '../lib/remessas.js';
import { falha } from './http.js';

/** O que está com terceiros, para quem não faz remessa (ordens, apontamento, entrada). As remessas estão em server/remessas.ts */

type Db = { query: (sql: string, v?: any) => Promise<any> };
export const COM_TERCEIRO = "('enviada', 'retorno_parcial')";

/** Remessa da ordem, ou da operação, que ainda não voltou toda */
export async function remessaAberta(c: Db, onde: { op: number } | { operacao: number }): Promise<{ numero: number } | undefined> {
  const [l] = await c.query(`SELECT numero FROM pcp_remessas WHERE ${'op' in onde ? 'op_id' : 'of_operacao_id'} = ? AND direcao = 'envio' AND status IN ${COM_TERCEIRO} ORDER BY id LIMIT 1`, ['op' in onde ? onde.op : onde.operacao]);
  return l[0];
}

export async function semRemessaAberta(c: Db, op: number) {
  const r = await remessaAberta(c, { op });
  if (r) falha(`A remessa ${r.numero} ainda está com o terceiro: lance o retorno, ou cancele a remessa, em Terceiros.`, 409);
}

/** Material da ordem que saiu do nosso estoque e ainda não foi usado: está com o terceiro. Chave: op|produto|variante. As peças em produção (sem lote) não contam */
export async function foraDe(c: Db, empresa: number, produtos: number[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  if (!produtos.length) return m;
  const [l] = await c.query(
    `SELECT r.op_id, i.produto_id, COALESCE(i.variante_id, 0) AS v, i.quantidade, i.quantidade_retornada, i.quantidade_consumida, i.quantidade_perda FROM pcp_remessa_itens i JOIN pcp_remessas r ON r.id = i.remessa_id
      WHERE r.empresa_id = ? AND r.op_id IS NOT NULL AND r.direcao = 'envio' AND r.status IN ${COM_TERCEIRO} AND i.lote_id IS NOT NULL AND i.produto_id IN (?)`, [empresa, produtos]);
  for (const x of l) {
    const k = `${x.op_id}|${x.produto_id}|${x.v}`;
    m.set(k, (m.get(k) ?? 0) + saldoDe(x));
  }
  return m;
}
