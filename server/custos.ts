import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { nomeSituacao } from '../lib/ops.js';
import { apurar, ELEMENTOS_REAIS, type Apuracao, type EntradaCusto } from '../lib/custo.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { TOCA } from './ops.js';
import { exigir } from './permissoes.js';
import type { SessionData } from './session.js';
import { semRemessaAberta } from './terceiros.js';

type Db = Pick<PoolConnection, 'query'>;
const porOp = (l: any[]) => {
  const m = new Map<number, any[]>();
  for (const x of l) m.set(x.op_id, [...(m.get(x.op_id) ?? []), x]);
  return (op: number) => m.get(op) ?? [];
};
const n = (v: unknown) => Number(v ?? 0);

/** Lê de uma vez o que a conta do custo real precisa para várias ordens */
async function apuracoes(c: Db, ops: any[]): Promise<Map<number, Apuracao>> {
  const res = new Map<number, Apuracao>();
  if (!ops.length) return res;
  const ids = ops.map((o) => o.id);
  const [[custos], [producoes], [materiais], [consumos], [tempos]]: any = await Promise.all([
    c.query('SELECT op_id, elemento, valor_padrao, valor_real, horas_padrao, horas_real FROM pcp_op_custos WHERE op_id IN (?)', [ids]),
    c.query(`SELECT op_id, SUM(IF(tipo = 'acabado', quantidade, 0)) AS boa, SUM(IF(tipo IN ('coproduto', 'subproduto', 'retalho', 'sucata'), quantidade * custo_unitario, 0)) AS credito
               FROM pcp_producoes WHERE op_id IN (?) AND estornado = 0 GROUP BY op_id`, [ids]),
    c.query("SELECT op_id, id, quantidade_prevista, custo_padrao_unit FROM pcp_op_materiais WHERE op_id IN (?) AND propriedade = 'proprio'", [ids]),
    c.query("SELECT op_id, op_material_id, quantidade, custo_unitario, tipo FROM pcp_consumos WHERE op_id IN (?) AND estornado = 0 AND COALESCE(propriedade, 'proprio') = 'proprio'", [ids]),
    // O estornado e o lançamento contrário saem os dois; o centro é o do apontamento, senão o da operação
    c.query(`SELECT a.op_id, a.tipo_tempo, a.minutos, a.quantidade_refugo, COALESCE(op.custo_hora, 0) AS hora_operador,
                    COALESCE(ct.custo_hora_mo, 0) AS hora_mo, COALESCE(ct.custo_hora_maquina, 0) AS hora_maquina, COALESCE(ct.taxa_ggf_hora, 0) AS hora_ggf
               FROM pcp_apontamentos a LEFT JOIN pcp_operadores op ON op.id = a.operador_id LEFT JOIN pcp_of_operacoes x ON x.id = a.of_operacao_id
               LEFT JOIN pcp_centros_trabalho ct ON ct.id = COALESCE(a.centro_trabalho_id, x.centro_trabalho_id)
              WHERE a.op_id IN (?) AND a.estornado = 0 AND a.estorno_de_id IS NULL`, [ids]),
  ]);
  const [cu, pr, ma, co, te] = [porOp(custos), porOp(producoes), porOp(materiais), porOp(consumos), porOp(tempos)];
  for (const o of ops) {
    const k = cu(o.id);
    const real = (e: string) => k.find((x: any) => x.elemento === e);
    const p = pr(o.id)[0];
    const x: EntradaCusto = {
      planejada: n(o.quantidade_planejada), boa: n(p?.boa), credito: n(p?.credito), custo_padrao_unit: n(o.custo_padrao_unit), terceiros: n(real('terceiros')?.valor_real),
      // ponytail: o crédito é sempre abatimento; Math.abs acomoda as ordens da demonstração gravadas com ele negativo
      padrao: k.map((y: any) => ({ elemento: y.elemento, valor: y.elemento === 'credito_subproduto' ? Math.abs(n(y.valor_padrao)) : n(y.valor_padrao), horas: y.horas_padrao === null ? null : n(y.horas_padrao) })),
      materiais: ma(o.id).map((m: any) => ({ id: m.id, previsto: n(m.quantidade_prevista), custo: n(m.custo_padrao_unit) })),
      consumos: co(o.id).map((y: any) => ({ material: y.op_material_id, quantidade: n(y.quantidade), custo: n(y.custo_unitario), devolucao: y.tipo === 'devolucao' })),
      tempos: te(o.id).filter((t: any) => n(t.minutos) > 0).map((t: any) => ({ tipo: t.tipo_tempo, minutos: n(t.minutos), hora_operador: n(t.hora_operador), hora_mo: n(t.hora_mo), hora_maquina: n(t.hora_maquina), hora_ggf: n(t.hora_ggf) })),
      refugo: te(o.id).reduce((t: number, y: any) => t + n(y.quantidade_refugo), 0),
      gravado: o.status === 'encerrada'
        ? { reais: Object.fromEntries(ELEMENTOS_REAIS.map((e) => [e, e === 'credito_subproduto' ? Math.abs(n(real(e)?.valor_real)) : n(real(e)?.valor_real)])) as any, horas: real('mao_obra')?.horas_real == null ? null : n(real('mao_obra').horas_real) } : undefined,
    };
    res.set(o.id, apurar(x));
  }
  return res;
}

const DA_OP = 'SELECT id, numero, status, quantidade_planejada, custo_padrao_unit, unidade FROM pcp_ops WHERE id = ? AND empresa_id = ?';

/** Encerrar: a ordem concluída ganha o custo real (gravado por elemento) e não aceita mais lançamento. A diferença para o padrão não vai para o médio do estoque */
async function encerrar(c: PoolConnection, s: SessionData, id: unknown) {
  const [[op]]: any = await c.query(`${DA_OP} FOR UPDATE`, [idOuNull(id), empresaDa(s)]);
  if (!op) falha('Ordem não encontrada.', 404);
  if (op.status !== 'concluida') falha(`Só a ordem concluída é encerrada (a OP ${op.numero} está ${nomeSituacao(op.status).toLowerCase()}).`, 409);
  await semRemessaAberta(c, op.id);
  const [[rnc]]: any = await c.query("SELECT numero FROM pcp_rnc WHERE op_id = ? AND status IN ('aberta', 'em_analise') LIMIT 1", [op.id]);
  if (rnc) falha(`A RNC ${rnc.numero} da ordem ainda não tem disposição.`, 409);
  const a = (await apuracoes(c, [op])).get(op.id)!;
  for (const l of a.linhas) {
    await c.query('INSERT INTO pcp_op_custos (op_id, elemento, valor_real, horas_real, calculado_em) VALUES (?, ?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE valor_real = VALUES(valor_real), horas_real = VALUES(horas_real), calculado_em = NOW()',
      [op.id, l.elemento, l.real, l.horas_real]);
  }
  await c.query("INSERT INTO pcp_op_custos (op_id, elemento, valor_real, calculado_em) VALUES (?, 'refugo', ?, NOW()) ON DUPLICATE KEY UPDATE valor_real = VALUES(valor_real), calculado_em = NOW()", [op.id, a.refugo]);
  await c.query(`UPDATE pcp_ops SET status = 'encerrada', encerrada_em = NOW(), custo_real_unit = ?, ${TOCA} WHERE id = ?`, [a.unitario, op.id]);
  return a;
}

export function createCustosRouter() {
  const r = Router();

  /** Real até agora (ou o do encerramento) × padrão */
  r.get('/ops/:id/custo-real', rota(async (req, _res, s) => {
    const [[op]]: any = await pool.query(DA_OP, [idOuNull(req.params.id), empresaDa(s)]);
    if (!op) falha('Ordem não encontrada.', 404);
    return (await apuracoes(pool, [op])).get(op.id);
  }));

  r.post('/ops/:id/encerrar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.encerrar');
    return gravar(s, (c) => encerrar(c, s, req.params.id));
  }));

  /** Relatório de variações: ordens encerradas no período */
  r.get('/custos/variacoes', rota(async (req, _res, s) => {
    const [de, ate] = [dataIso(req.query.de, 'De'), dataIso(req.query.ate, 'Até')];
    const [ops]: any = await pool.query(
      `SELECT o.id, o.numero, o.status, o.tipo, o.quantidade_planejada, o.custo_padrao_unit, o.unidade, DATE_FORMAT(o.encerrada_em, '%Y-%m-%d') AS encerrada_em, p.sku, p.nome AS produto
         FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id
        WHERE o.empresa_id = ? AND o.status = 'encerrada' AND o.encerrada_em >= ? AND o.encerrada_em < ? + INTERVAL 1 DAY ORDER BY o.encerrada_em DESC, o.numero DESC LIMIT 2000`, [empresaDa(s), de, ate]);
    const a = await apuracoes(pool, ops);
    return ops.map((o: any) => {
      const x = a.get(o.id)!;
      return { ...o, boa: x.fator * n(o.quantidade_planejada), previsto: x.total.previsto, real: x.total.real, unitario: x.unitario, refugo: x.refugo, ...x.variacoes };
    });
  }));

  return r;
}
