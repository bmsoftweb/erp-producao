import type { PoolConnection } from 'mysql2/promise';
import { q4 } from '../lib/estoque.js';
import { amostraDe } from '../lib/qualidade.js';
import type { Db } from './explosao.js';
import { falha } from './http.js';
import { proximoNumero } from './numeracao.js';

/**
 * Inspeção em processo, do lado do apontamento: cada lote apontado na operação com plano vira uma inspeção pendente, e a etapa seguinte só
 * recebe o que ela deixou passar. Sem `usa_qualidade` na filial, nada nasce e nada é segurado. Telas e resultado: server/qualidade.ts.
 */

export interface Retencao { pendente: number; reprovada: number; aberta: boolean }

/**
 * O que a inspeção segura em cada operação da ordem: o lote pendente e o reprovado (na amostragem, o lote todo; no total, as peças com defeito).
 * `aberta` = ainda pode passar mais (lote pendente ou RNC sem decisão). O tipo vem da operação da OF, que ficou congelado na liberação.
 */
export async function retencoes(c: Db, op: number): Promise<Map<number, Retencao>> {
  const [l]: any = await c.query(
    `SELECT i.of_operacao_id AS id, i.resultado, i.lote_tamanho, i.aprovadas, x.inspecao, r.status AS rnc, r.disposicao
       FROM pcp_inspecoes i JOIN pcp_of_operacoes x ON x.id = i.of_operacao_id JOIN pcp_ops o ON o.id = i.op_id
       JOIN pcp_config g ON g.empresa_id = o.empresa_id AND g.usa_qualidade = 1 LEFT JOIN pcp_rnc r ON r.id = i.rnc_id
      WHERE i.op_id = ?`, [op]);
  const m = new Map<number, Retencao>();
  for (const x of l) {
    const y = m.get(x.id) ?? { pendente: 0, reprovada: 0, aberta: false };
    const lote = Number(x.lote_tamanho);
    if (x.resultado === 'pendente') Object.assign(y, { pendente: q4(y.pendente + lote), aberta: true });
    else {
      // Usado como está, segue; com refugo ou retrabalho decidido, sai da ordem; sem decisão, espera
      const fica = x.disposicao === 'uso_como_esta' ? 0 : x.inspecao === 'total' ? q4(lote - Number(x.aprovadas)) : x.resultado === 'reprovado' ? lote : 0;
      y.reprovada = q4(y.reprovada + fica);
      if (fica > 0 && (!x.disposicao || x.disposicao === 'pendente') && x.rnc !== 'cancelada') y.aberta = true;
    }
    m.set(x.id, y);
  }
  return m;
}

/** Lote novo na operação com plano: inspeção pendente, com a amostra do plano */
export async function novaInspecao(c: PoolConnection, op: { id: number; empresa_id: number }, operacao: number, lote: number) {
  if (lote <= 0) return;
  const [[p]]: any = await c.query(
    `SELECT p.id, p.tipo, p.amostra_qtd, p.amostra_pct, p.aceita_ate FROM pcp_of_operacoes x JOIN pcp_planos_inspecao p ON p.id = x.plano_inspecao_id
       JOIN pcp_config g ON g.empresa_id = ? AND g.usa_qualidade = 1 WHERE x.id = ?`, [op.empresa_id, operacao]);
  if (!p) return;
  await c.query('INSERT INTO pcp_inspecoes SET ?', [{
    empresa_id: op.empresa_id, numero: await proximoNumero(c, op.empresa_id, 'inspecao'), op_id: op.id, of_operacao_id: operacao, plano_id: p.id, lote_tamanho: q4(lote), amostra: amostraDe(numeros(p), lote),
  }]);
}

const numeros = (p: any) => ({ tipo: p.tipo, amostra_qtd: p.amostra_qtd === null ? null : Number(p.amostra_qtd), amostra_pct: p.amostra_pct === null ? null : Number(p.amostra_pct), aceita_ate: Number(p.aceita_ate) });

/**
 * Estorno de `quantidade` boa na operação: sai das inspeções pendentes, da mais nova para a mais antiga (a que zera é apagada, sem resultado nenhum).
 * Recusa se as já inspecionadas passarem a somar mais que a quantidade boa que fica.
 * ponytail: a inspeção não guarda o apontamento; supõe que o estornado é recente (o lote dele ainda pendente)
 */
export async function acertarInspecoes(c: PoolConnection, operacao: number, quantidade: number) {
  const [insp]: any = await c.query(
    `SELECT i.id, i.numero, i.resultado, i.lote_tamanho, p.tipo, p.amostra_qtd, p.amostra_pct, p.aceita_ate
       FROM pcp_inspecoes i JOIN pcp_planos_inspecao p ON p.id = i.plano_id WHERE i.of_operacao_id = ? ORDER BY i.id DESC FOR UPDATE`, [operacao]);
  let tirar = quantidade;
  for (const x of insp.filter((y: any) => y.resultado === 'pendente')) {
    if (tirar <= 0) break;
    const fica = q4(Number(x.lote_tamanho) - tirar);
    if (fica > 0) await c.query('UPDATE pcp_inspecoes SET lote_tamanho = ?, amostra = ? WHERE id = ?', [fica, amostraDe(numeros(x), fica), x.id]);
    else await c.query('DELETE FROM pcp_inspecoes WHERE id = ?', [x.id]);
    tirar = q4(tirar - Number(x.lote_tamanho));
  }
  const feitas = insp.filter((y: any) => y.resultado !== 'pendente');
  if (!feitas.length) return;
  const [[{ boa }]]: any = await c.query('SELECT COALESCE(SUM(quantidade_boa), 0) AS boa FROM pcp_apontamentos WHERE of_operacao_id = ? AND estornado = 0 AND estorno_de_id IS NULL', [operacao]);
  if (feitas.reduce((t: number, x: any) => t + Number(x.lote_tamanho), 0) > Number(boa) + 0.00005) falha(`Essa quantidade já foi inspecionada (inspeção ${feitas[0].numero}): não dá para estornar.`, 409);
}
