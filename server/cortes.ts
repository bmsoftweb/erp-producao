import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { q4 } from '../lib/estoque.js';
import { aBaixarNoCorte, previstoDo, ratear } from '../lib/corte.js';
import { brl, comLotes, DE_PRODUTO, PRODUTO, tirar, voltar, type Saida } from './baixas.js';
import { numero, texto } from './campos.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { ATIVAS, nomeDe, quem, somarNaOp } from './entregas.js';
import { movimentar, travarProdutos } from './estoque.js';
import type { Db } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { proximoNumero } from './numeracao.js';
import { TOCA } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes } from './requisicoes.js';
import type { SessionData } from './session.js';

/**
 * Ordem de corte (pcp_agrupamentos tipo ordem_corte): junta OPs liberadas com grade que usam o mesmo tecido. Cada enfesto (pcp_agrupamento_enfestos) é um
 * tecido e cor, o rolo, o comprimento do risco, as camadas e as peças por variante do produto em cada camada. aberto → concluido (corte lançado), ou cancelado.
 * O tecido de um enfesto deixa de sair pela baixa automática das OPs do corte (DO_CORTE): sai no lançamento, pelo consumo real, rateado entre as OPs pelo previsto,
 * menos o que já tinha saído (requisição). Referência do movimento: pcp_corte → o corte; o estorno usa pcp_estorno → a linha de pcp_consumos (tipo ajuste).
 */

/** A linha de pcp_op_materiais (`m`) é tecido de um corte vivo: não sai pela baixa automática */
export const DO_CORTE = (m: string) => `EXISTS (SELECT 1 FROM pcp_ops co JOIN pcp_agrupamentos g ON g.id = co.agrupamento_id JOIN pcp_agrupamento_enfestos e ON e.agrupamento_id = g.id
  WHERE co.id = ${m}.op_id AND g.status <> 'cancelado' AND e.produto_id = ${m}.produto_id AND COALESCE(e.variante_id, 0) = COALESCE(${m}.variante_id, 0))`;

/** Corte ainda não lançado da ordem: ela não conclui antes dele */
export async function corteAberto(c: Db, op: number): Promise<{ numero: number } | undefined> {
  const [[g]]: any = await c.query("SELECT g.numero FROM pcp_ops o JOIN pcp_agrupamentos g ON g.id = o.agrupamento_id WHERE o.id = ? AND g.status = 'aberto'", [op]);
  return g;
}

const VERSAO = "DATE_FORMAT(g.atualizado_em, '%Y-%m-%d %H:%i:%s')";
const MATERIAIS = `SELECT x.id, x.op_id, x.produto_id, x.variante_id, x.departamento_id, ${PRODUTO}, i.tipo_item, x.quantidade_prevista, x.quantidade_consumida - x.quantidade_devolvida AS consumido
  FROM pcp_op_materiais x ${DE_PRODUTO} LEFT JOIN pcp_itens i ON i.produto_id = x.produto_id WHERE x.op_id IN (?) AND x.propriedade = 'proprio' AND x.baixa <> 'nao_baixa'`;
const chave = (x: any) => `${x.produto_id}|${x.variante_id ?? 0}`;

/** Corte travado, conferindo a situação e a versão que a tela viu */
async function travarCorte(c: PoolConnection, s: SessionData, id: unknown, situacao: string, versao?: unknown) {
  const [[g]]: any = await c.query(`SELECT g.*, ${VERSAO} AS versao FROM pcp_agrupamentos g WHERE g.id = ? AND g.empresa_id = ? AND g.tipo = 'ordem_corte' FOR UPDATE`, [idOuNull(id), empresaDa(s)]);
  if (!g) falha('Ordem de corte não encontrada.', 404);
  if (g.status !== situacao) falha('A situação da ordem de corte mudou: abra de novo.', 409);
  if (versao !== undefined && versao !== g.versao) falha('A ordem de corte foi alterada por outra pessoa: abra de novo.', 409);
  return g;
}

/** Trava as OPs do corte, nesta ordem (corte → OPs → materiais → produtos), e confere que todas seguem abertas */
async function travarOps(c: PoolConnection, corte: number): Promise<any[]> {
  const [ops]: any = await c.query('SELECT id, numero, status FROM pcp_ops WHERE agrupamento_id = ? ORDER BY id FOR UPDATE', [corte]);
  const fechada = ops.find((o: any) => !ATIVAS.includes(o.status));
  if (fechada) falha(`A OP ${fechada.numero} não está mais em produção: o corte não mexe nela.`, 409);
  return ops;
}

/** Cria ou altera o corte aberto: as OPs e os enfestos, inteiros */
async function gravarCorte(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const dados = { descricao: texto(b.descricao, 'Descrição', 120), data_prevista: b.data_prevista ? dataIso(b.data_prevista, 'Data prevista') : null };
  let g: any;
  if (id === null) {
    const num = await proximoNumero(c, empresa, 'agrupamento');
    const [res]: any = await c.query('INSERT INTO pcp_agrupamentos SET ?', [{ empresa_id: empresa, numero: num, tipo: 'ordem_corte', status: 'aberto', usuario_id: s.userId ?? null, ...dados }]);
    g = { id: res.insertId, numero: num };
  } else {
    g = await travarCorte(c, s, id, 'aberto', b.versao);
    await c.query(`UPDATE pcp_agrupamentos SET ?, ${TOCA} WHERE id = ?`, [dados, g.id]);
  }

  const ids = [...new Set((Array.isArray(b.ops) ? b.ops : []).slice(0, 100).map((x: unknown) => idOuNull(x)).filter(Boolean))] as number[];
  if (!ids.length) falha('Inclua pelo menos uma ordem de produção.');
  const [ops]: any = await c.query(
    `SELECT o.id, o.numero, o.status, o.agrupamento_id, a.status AS corte, (SELECT COUNT(*) FROM pcp_op_grade x WHERE x.op_id = o.id) AS grade FROM pcp_ops o LEFT JOIN pcp_agrupamentos a ON a.id = o.agrupamento_id
      WHERE o.empresa_id = ? AND (o.id IN (?) OR o.agrupamento_id = ?) ORDER BY o.id FOR UPDATE OF o`, [empresa, ids, g.id]);
  for (const i of ids) {
    const o = ops.find((x: any) => x.id === i) ?? falha('Ordem de produção não encontrada.', 404);
    if (o.agrupamento_id === g.id) continue;
    if (o.status !== 'liberada') falha(`Só entra OP liberada: a ${o.numero} não está.`, 409);
    if (!Number(o.grade)) falha(`A OP ${o.numero} não tem grade.`, 409);
    if (o.agrupamento_id && o.corte !== 'cancelado') falha(`A OP ${o.numero} já está em outra ordem de corte.`, 409);
  }
  await c.query('UPDATE pcp_ops SET agrupamento_id = NULL WHERE agrupamento_id = ? AND id NOT IN (?)', [g.id, ids]);
  await c.query('UPDATE pcp_ops SET agrupamento_id = ? WHERE id IN (?)', [g.id, ids]);

  const [mats]: any = await c.query("SELECT DISTINCT produto_id, variante_id FROM pcp_op_materiais WHERE op_id IN (?) AND propriedade = 'proprio' AND baixa <> 'nao_baixa'", [ids]);
  const [variantes]: any = await c.query('SELECT DISTINCT variante_id FROM pcp_op_grade WHERE op_id IN (?)', [ids]);
  const doProduto = new Set(variantes.map((v: any) => v.variante_id));
  await c.query('DELETE FROM pcp_agrupamento_enfestos WHERE agrupamento_id = ?', [g.id]);
  for (const [n, e] of (Array.isArray(b.enfestos) ? b.enfestos : []).slice(0, 200).entries()) {
    const onde = `Enfesto ${n + 1}`;
    const x = { produto_id: idOuNull(e.produto_id), variante_id: idOuNull(e.variante_id) };
    if (!x.produto_id) falha(`${onde}: escolha o tecido.`);
    if (!mats.some((m: any) => chave(m) === chave(x))) falha(`${onde}: o tecido não é material das ordens deste corte.`);
    const lote = idOuNull(e.lote_id);
    if (lote) {
      const [[l]]: any = await c.query('SELECT id FROM cad_produtos_lotes WHERE id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ?', [lote, x.produto_id, x.variante_id ?? 0]);
      if (!l) falha(`${onde}: o rolo não é deste tecido.`);
    }
    const comprimento = numero(e.comprimento_risco, `${onde}, comprimento do risco`, { max: 9999, casas: 4 });
    const camadas = numero(e.camadas, `${onde}, camadas`, { max: 9999 });
    if (!comprimento || !camadas) falha(`${onde}: informe o comprimento do risco e as camadas.`);
    const grade: Record<string, number> = {};
    for (const [v, p] of Object.entries(e.grade_risco && typeof e.grade_risco === 'object' ? e.grade_risco : {}).slice(0, 200)) {
      const pecas = numero(p, `${onde}, peças por camada`, { max: 999 });
      if (!pecas) continue;
      if (!doProduto.has(Number(v))) falha(`${onde}: a variante não é das ordens deste corte.`);
      grade[Number(v)] = pecas;
    }
    if (!Object.keys(grade).length) falha(`${onde}: informe as peças por camada.`);
    await c.query('INSERT INTO pcp_agrupamento_enfestos SET ?', [{
      agrupamento_id: g.id, sequencia: n + 1, ...x, lote_id: lote, comprimento_risco: comprimento, camadas, grade_risco: JSON.stringify(grade), consumo_previsto: previstoDo({ comprimento_risco: comprimento, camadas }),
    }]);
  }
  return { id: g.id, numero: g.numero };
}

/** Lança o corte: o consumo real de cada enfesto sai do rolo, rateado entre as OPs pelo previsto, menos o que já saiu delas */
async function lancar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const g = await travarCorte(c, s, id, 'aberto', b.versao);
  const ops = await travarOps(c, g.id);
  const [enfestos]: any = await c.query('SELECT e.*, l.numero_lote FROM pcp_agrupamento_enfestos e LEFT JOIN cad_produtos_lotes l ON l.id = e.lote_id WHERE e.agrupamento_id = ? ORDER BY e.sequencia FOR UPDATE OF e', [g.id]);
  if (!enfestos.length || !ops.length) falha('Inclua as ordens e os enfestos antes de lançar o corte.');
  for (const e of enfestos) {
    const x = (Array.isArray(b.enfestos) ? b.enfestos : []).find((y: any) => Number(y.id) === e.id) ?? falha(`Enfesto ${e.sequencia}: falta o consumo real.`);
    e.real = numero(x.consumo_real, `Enfesto ${e.sequencia}, consumo real`, { max: 9999999, casas: 4 }) || falha(`Enfesto ${e.sequencia}: informe o consumo real.`);
    e.ponta = numero(x.ponta_retalho, `Enfesto ${e.sequencia}, ponta`, { max: 9999999, casas: 4 });
  }
  const [mats]: any = await c.query(`${MATERIAIS} ORDER BY x.op_id, x.id FOR UPDATE OF x`, [ops.map((o) => o.id)]);
  await travarProdutos(c, enfestos.map((e: any) => e.produto_id));
  const usados = mats.filter((m: any) => enfestos.some((e: any) => chave(e) === chave(m)));
  await comLotes(c, empresa, usados);

  const saidas: Saida[] = [];
  const faltas: string[] = [];
  for (const k of new Set<string>(enfestos.map(chave))) {
    const deste = enfestos.filter((e: any) => chave(e) === k);
    const linhas = usados.filter((m: any) => chave(m) === k);
    if (!linhas.length) falha(`Enfesto ${deste[0].sequencia}: o tecido não é mais material das ordens deste corte.`);
    const rolos: number[] = deste.map((e: any) => e.lote_id).filter(Boolean);
    const soRolos = deste.every((e: any) => e.lote_id);
    const partes = ratear(q4(deste.reduce((t: number, e: any) => t + e.real, 0)), linhas.map((m: any) => Number(m.quantidade_prevista)));
    const baixar = aBaixarNoCorte(partes, linhas.map((m: any) => Number(m.consumido)));
    let [precisa, tem] = [0, 0];
    for (const [i, m] of linhas.entries()) {
      if (!baixar[i]) continue;
      // Os rolos informados primeiro, na ordem dos enfestos; o enfesto sem rolo tira do que vence antes
      const lotes = [...rolos.flatMap((r) => m.lotes.filter((l: any) => l.lote_id === r)), ...(soRolos ? [] : m.lotes)];
      const t = tirar(m, [...new Set(lotes)], baixar[i]);
      [precisa, tem] = [q4(precisa + baixar[i]), q4(tem + t.tem)];
      saidas.push(...t.saidas);
    }
    const m = linhas[0];
    if (tem < precisa) faltas.push(`${nomeDe(m)}${soRolos ? ` (${rolos.length > 1 ? 'rolos' : 'rolo'} ${[...new Set(deste.map((e: any) => e.numero_lote))].join(', ')})` : ''}: precisa de ${brl(precisa)} ${m.unidade}, tem ${brl(tem)}`);
  }
  if (faltas.length) falha(`Saldo insuficiente no almoxarifado do tecido, nada foi gravado. ${faltas.join('; ')}.`, 409);

  const numeroDa = new Map(ops.map((o) => [o.id, o.numero]));
  for (const { m, l, q } of saidas) {
    const mov = await movimentar(c, {
      empresa, referencia: ['pcp_corte', g.id], usuario: quem(s), tipo: 'producao_saida', produto: m.produto_id, variante: m.variante_id, lote: l.lote_id, localizacao: l.localizacao_id, quantidade: q, custo: null,
      observacao: `Produção — corte ${g.numero}, OP ${numeroDa.get(m.op_id)}`, nome: `${nomeDe(m)} (lote ${l.numero_lote})`,
    });
    await c.query('INSERT INTO pcp_consumos SET ?', [{
      empresa_id: empresa, op_id: m.op_id, op_material_id: m.id, tipo: 'ajuste', produto_id: m.produto_id, variante_id: m.variante_id, lote_id: l.lote_id, localizacao_id: l.localizacao_id, quantidade: q,
      custo_unitario: mov.custo, movimentacao_id: mov.id, usuario_id: s.userId ?? null,
    }]);
    await somarNaOp(c, m.id, 'quantidade_consumida', q, mov.custo, 1);
  }
  for (const e of enfestos) await c.query('UPDATE pcp_agrupamento_enfestos SET consumo_real = ?, ponta_retalho = ? WHERE id = ?', [e.real, e.ponta || null, e.id]);
  await c.query(`UPDATE pcp_agrupamentos SET status = 'concluido', ${TOCA} WHERE id = ?`, [g.id]);
  return { baixado: q4(saidas.reduce((t, x) => t + x.q, 0)) };
}

/** Desfaz o lançamento pelos mesmos custos e reabre o corte. Nada é apagado */
async function estornar(c: PoolConnection, s: SessionData, id: unknown) {
  const g = await travarCorte(c, s, id, 'concluido');
  const ops = await travarOps(c, g.id);
  const [sairam]: any = await c.query(
    `SELECT x.*, ${PRODUTO} FROM pcp_consumos x JOIN est_estoque_movimentacoes mv ON mv.id = x.movimentacao_id ${DE_PRODUTO}
      WHERE mv.referencia_tipo = 'pcp_corte' AND mv.referencia_id = ? AND x.estornado = 0 ORDER BY x.id`, [g.id]);
  if (sairam.length) {
    await c.query('SELECT id FROM pcp_op_materiais WHERE id IN (?) FOR UPDATE', [sairam.map((x: any) => x.op_material_id)]);
    await travarProdutos(c, sairam.map((x: any) => x.produto_id));
    await voltar(c, s, ops[0], [], sairam, `Produção — estorno do corte ${g.numero}`);
  }
  await c.query(`UPDATE pcp_agrupamentos SET status = 'aberto', ${TOCA} WHERE id = ?`, [g.id]);
}

// ------------------------------------------------------------------------------------------------ consultas

/** As OPs com a grade e os materiais delas (com os rolos que têm saldo), para montar os enfestos */
async function dadosDe(c: Db, empresa: number, ids: number[]) {
  if (!ids.length) return { ops: [], tecidos: [] };
  const [ops]: any = await c.query(
    `SELECT o.id, o.numero, o.status, o.produto_id, p.sku, p.nome AS produto, o.quantidade_planejada, o.unidade, o.entrega_prevista FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id
      WHERE o.empresa_id = ? AND o.id IN (?) ORDER BY o.numero`, [empresa, ids]);
  const [grade]: any = await c.query('SELECT g.op_id, o.produto_id, g.variante_id, g.quantidade_planejada FROM pcp_op_grade g JOIN pcp_ops o ON o.id = g.op_id WHERE g.op_id IN (?) ORDER BY g.op_id, g.variante_id', [ids]);
  const nomes = await comNomes(grade);
  const [mats]: any = ops.length ? await c.query(`${MATERIAIS} ORDER BY x.id`, [ops.map((o: any) => o.id)]) : [[]];
  await comLotes(c, empresa, mats);
  const tecidos = new Map<string, any>();
  for (const m of await comNomes(mats)) {
    const t = tecidos.get(chave(m)) ?? { chave: chave(m), produto_id: m.produto_id, variante_id: m.variante_id, sku: m.sku, produto: m.produto, variante: m.variante, unidade: m.unidade, previsto: 0, consumido: 0, lotes: m.lotes };
    tecidos.set(chave(m), { ...t, previsto: q4(t.previsto + Number(m.quantidade_prevista)), consumido: q4(t.consumido + Number(m.consumido)) });
  }
  return { ops: ops.map((o: any) => ({ ...o, grade: nomes.filter((x) => x.op_id === o.id) })), tecidos: [...tecidos.values()] };
}

const LISTA = `SELECT g.id, g.numero, g.descricao, g.status, g.data_prevista, g.criado_em, COALESCE(NULLIF(u.nome, ''), u.login) AS usuario, ${VERSAO} AS versao,
    (SELECT GROUP_CONCAT(o.numero ORDER BY o.numero SEPARATOR ', ') FROM pcp_ops o WHERE o.agrupamento_id = g.id) AS ops,
    (SELECT GROUP_CONCAT(DISTINCT p.nome ORDER BY p.nome SEPARATOR ', ') FROM pcp_agrupamento_enfestos e JOIN cad_produtos p ON p.id = e.produto_id WHERE e.agrupamento_id = g.id) AS tecidos,
    (SELECT SUM(e.consumo_previsto) FROM pcp_agrupamento_enfestos e WHERE e.agrupamento_id = g.id) AS previsto,
    (SELECT SUM(e.consumo_real) FROM pcp_agrupamento_enfestos e WHERE e.agrupamento_id = g.id) AS consumo_real
  FROM pcp_agrupamentos g LEFT JOIN sys_usuarios u ON u.id = g.usuario_id WHERE g.empresa_id = ? AND g.tipo = 'ordem_corte'`;

export function createCortesRouter() {
  const r = Router();
  const empresaDe = (s: SessionData) => empresaDa(s);

  r.get('/cortes', rota(async (_req, _res, s) => (await pool.query(`${LISTA} ORDER BY g.numero DESC`, [empresaDe(s)]))[0]));

  /** OPs que podem entrar num corte: liberadas, com grade e fora de outro corte vivo */
  r.get('/cortes/candidatas', rota(async (_req, _res, s) => (await pool.query(
    `SELECT o.id, o.numero, p.sku, p.nome AS produto, o.quantidade_planejada, o.unidade, o.entrega_prevista FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN pcp_agrupamentos a ON a.id = o.agrupamento_id
      WHERE o.empresa_id = ? AND o.status = 'liberada' AND (a.id IS NULL OR a.status = 'cancelado') AND EXISTS (SELECT 1 FROM pcp_op_grade x WHERE x.op_id = o.id) ORDER BY o.numero`, [empresaDe(s)]))[0]));

  /** Grade e materiais das OPs escolhidas na tela, antes de gravar */
  r.get('/cortes/dados', rota(async (req, _res, s) => dadosDe(pool, empresaDe(s), String(req.query.ops ?? '').split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 100))));

  r.get('/cortes/:id(\\d+)', rota(async (req, _res, s) => {
    const [[g]]: any = await pool.query(`${LISTA} AND g.id = ?`, [empresaDe(s), idOuNull(req.params.id)]);
    if (!g) falha('Ordem de corte não encontrada.', 404);
    const [[e]]: any = await pool.query('SELECT razao_social FROM sys_empresas WHERE id = ?', [empresaDe(s)]);
    const [ids]: any = await pool.query('SELECT id FROM pcp_ops WHERE agrupamento_id = ?', [g.id]);
    const [enfestos]: any = await pool.query(
      `SELECT x.*, ${PRODUTO}, l.numero_lote FROM pcp_agrupamento_enfestos x ${DE_PRODUTO} LEFT JOIN cad_produtos_lotes l ON l.id = x.lote_id WHERE x.agrupamento_id = ? ORDER BY x.sequencia`, [g.id]);
    return { g: { ...g, empresa: e?.razao_social ?? '' }, enfestos: await comNomes(enfestos), ...(await dadosDe(pool, empresaDe(s), ids.map((x: any) => x.id))) };
  }));

  r.post('/cortes', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.liberar');
    return gravar(s, (c) => gravarCorte(c, s, null, req.body ?? {}));
  }));
  r.put('/cortes/:id(\\d+)', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.liberar');
    return gravar(s, (c) => gravarCorte(c, s, req.params.id, req.body ?? {}));
  }));
  r.post('/cortes/:id(\\d+)/lancar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.liberar');
    return gravar(s, (c) => lancar(c, s, req.params.id, req.body ?? {}));
  }));
  r.post('/cortes/:id(\\d+)/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id));
  }));
  /** Só o corte aberto. As OPs ficam livres para outro corte; até entrarem nele, continuam apontando para este */
  r.post('/cortes/:id(\\d+)/cancelar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.liberar');
    await gravar(s, async (c) => {
      const g = await travarCorte(c, s, req.params.id, 'aberto');
      await c.query(`UPDATE pcp_agrupamentos SET status = 'cancelado', ${TOCA} WHERE id = ?`, [g.id]);
    });
  }));

  return r;
}
