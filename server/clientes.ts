import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { centavos, q4 } from '../lib/estoque.js';
import { acumulado } from '../lib/producao.js';
import { chaveValida, saldoDe } from '../lib/remessas.js';
import { numero, opcao, texto } from './campos.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { travarProdutos } from './estoque.js';
import type { Db } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { proximoNumero } from './numeracao.js';
import { exigir } from './permissoes.js';
import { comNomes, QTD } from './requisicoes.js';
import type { SessionData } from './session.js';

/**
 * Material de clientes em nosso poder: o recebimento (pcp_remessas, direção recebimento), o uso nas ordens e a devolução.
 * Nada disso mexe em est_*: o material não é nosso. Na ordem, o material do cliente é uma linha de pcp_op_materiais com propriedade terceiro e o item
 * recebido de onde sai; ele é baixado junto com o que fica pronto (acertarCliente), e o produto da ordem fica fora do estoque, "pronto para devolver".
 * O produto pronto conta no primeiro item de cliente da ordem (prontosDe): é por ele que a devolução sabe o que já voltou.
 */

const FINALIDADES = ['industrializacao', 'beneficiamento', 'conserto', 'demonstracao', 'outros'] as const;
const ABERTO = "('aberta', 'retorno_parcial')";
const VIVAS = "('liberada', 'em_producao', 'pausada')";
const DA_ORDEM = "('acabado', 'semiacabado')";
const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const lista = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);
const nome = (x: any) => `${x.sku} ${x.produto}`;

/** O que as ordens vivas (menos `fora`) ainda vão usar de cada item recebido */
async function comprometido(c: Db, itens: number[], fora: number): Promise<Map<number, number>> {
  if (!itens.length) return new Map();
  const [l]: any = await c.query(
    `SELECT m.remessa_item_id AS item, SUM(GREATEST(m.quantidade_prevista - m.quantidade_consumida + m.quantidade_devolvida, 0)) AS q FROM pcp_op_materiais m JOIN pcp_ops o ON o.id = m.op_id
      WHERE m.remessa_item_id IN (?) AND m.propriedade = 'terceiro' AND o.status IN ${VIVAS} AND o.id <> ? GROUP BY m.remessa_item_id`, [itens, fora]);
  return new Map(l.map((x: any) => [x.item, Number(x.q)]));
}

/** Itens com o saldo (o que ainda temos do cliente) e o livre (saldo − o que as ordens vivas ainda vão usar) */
async function comLivre(c: Db, itens: any[], fora = 0): Promise<any[]> {
  const usos = await comprometido(c, itens.map((i) => i.id), fora);
  return itens.map((i) => ({ ...i, saldo: saldoDe(i), livre: Math.max(0, q4(saldoDe(i) - (usos.get(i.id) ?? 0))) }));
}

/** Itens recebidos do cliente que ainda estão em aberto, os mais antigos primeiro, com o livre de cada um */
export async function livresDoCliente(c: Db, empresa: number, pessoa: number | null, produtos: number[], fora = 0, trava = ''): Promise<any[]> {
  if (!pessoa || !produtos.length) return [];
  const [l]: any = await c.query(
    `SELECT i.*, r.numero FROM pcp_remessa_itens i JOIN pcp_remessas r ON r.id = i.remessa_id
      WHERE r.empresa_id = ? AND r.pessoa_id = ? AND r.direcao = 'recebimento' AND r.status IN ${ABERTO} AND i.produto_id IN (?) ORDER BY r.data_envio, r.id, i.item ${trava}`, [empresa, pessoa, [...new Set(produtos)]]);
  return comLivre(c, l, fora);
}

/**
 * Produto feito com o material de cada item recebido e o que dele já voltou ao cliente. Chave: item|produto|variante.
 * ponytail: lê o primeiro item de todas as ordens com material de cliente; filtrar por empresa se pcp_op_materiais crescer muito
 */
export async function prontosDe(c: Db, itens: number[]): Promise<any[]> {
  if (!itens.length) return [];
  const [feito]: any = await c.query(
    `SELECT k.item, x.produto_id, x.variante_id, SUM(x.quantidade) AS q FROM pcp_producoes x JOIN (SELECT op_id, MIN(remessa_item_id) AS item FROM pcp_op_materiais WHERE propriedade = 'terceiro' GROUP BY op_id) k ON k.op_id = x.op_id
      WHERE k.item IN (?) AND x.estornado = 0 AND x.tipo IN ${DA_ORDEM} GROUP BY k.item, x.produto_id, x.variante_id`, [itens]);
  const [voltou]: any = await c.query(
    `SELECT x.remessa_item_id AS item, x.produto_id, x.variante_id, SUM(x.quantidade_produto) AS q FROM pcp_remessa_retorno_itens x JOIN pcp_remessa_retornos t ON t.id = x.retorno_id
      WHERE x.remessa_item_id IN (?) AND t.status = 'concluido' AND x.quantidade_produto IS NOT NULL GROUP BY x.remessa_item_id, x.produto_id, x.variante_id`, [itens]);
  const chave = (x: any) => `${x.item}|${x.produto_id}|${x.variante_id ?? 0}`;
  const m = new Map<string, any>();
  for (const x of feito) m.set(chave(x), { chave: chave(x), item: x.item, produto_id: x.produto_id, variante_id: x.variante_id, feito: Number(x.q), devolvido: 0 });
  for (const x of voltou) m.set(chave(x), { chave: chave(x), item: x.item, produto_id: x.produto_id, variante_id: x.variante_id, feito: 0, ...m.get(chave(x)), devolvido: Number(x.q) });
  return [...m.values()].map((x) => ({ ...x, pronto: q4(x.feito - x.devolvido) }));
}

/** A ordem usa material de cliente: o que ela faz fica fora do estoque */
export async function doCliente(c: Db, op: number): Promise<boolean> {
  const [l]: any = await c.query("SELECT 1 FROM pcp_op_materiais WHERE op_id = ? AND propriedade = 'terceiro' LIMIT 1", [op]);
  return l.length > 0;
}

/**
 * Acerta o material do cliente com o que a ordem tem pronto agora (depois de uma entrada ou de um estorno): baixa o que falta, na proporção, ou devolve ao saldo
 * do cliente o que passou (tipo devolucao). Sem movimento de estoque. Com a ordem travada; trava os itens recebidos.
 */
export async function acertarCliente(c: PoolConnection, s: SessionData, op: any, localizacao: number, a: { id: number; operador_id: number | null } | null) {
  const [ms]: any = await c.query(
    `SELECT m.id, m.produto_id, m.variante_id, m.remessa_item_id, m.quantidade_prevista, m.quantidade_consumida - m.quantidade_devolvida AS consumido, i.lote_id,
            i.quantidade, i.quantidade_retornada, i.quantidade_consumida, i.quantidade_perda, p.sku, p.nome AS produto
       FROM pcp_op_materiais m JOIN pcp_remessa_itens i ON i.id = m.remessa_item_id JOIN cad_produtos p ON p.id = m.produto_id WHERE m.op_id = ? AND m.propriedade = 'terceiro' ORDER BY m.id FOR UPDATE OF i`, [op.id]);
  if (!ms.length) return;
  const [[{ feito }]]: any = await c.query(`SELECT COALESCE(SUM(quantidade), 0) AS feito FROM pcp_producoes WHERE op_id = ? AND estornado = 0 AND tipo IN ${DA_ORDEM}`, [op.id]);
  const saldo = new Map<number, number>(ms.map((m: any) => [m.remessa_item_id, saldoDe(m)]));
  for (const m of ms) {
    const d = q4(acumulado(Number(m.quantidade_prevista), Number(feito), Number(op.quantidade_planejada)) - Number(m.consumido));
    if (!d) continue;
    if (d > saldo.get(m.remessa_item_id)!) falha(`${nome(m)}: do material do cliente só restam ${br(saldo.get(m.remessa_item_id)!)}. Lance o recebimento de mais em Terceiros.`, 409);
    saldo.set(m.remessa_item_id, q4(saldo.get(m.remessa_item_id)! - d));
    await c.query('INSERT INTO pcp_consumos SET ?', [{
      empresa_id: empresaDa(s), op_id: op.id, op_material_id: m.id, apontamento_id: a?.id ?? null, operador_id: a?.operador_id ?? null, tipo: d > 0 ? 'backflush' : 'devolucao', produto_id: m.produto_id,
      variante_id: m.variante_id, lote_id: m.lote_id, localizacao_id: localizacao, quantidade: Math.abs(d), propriedade: 'terceiro', usuario_id: s.userId ?? null,
    }]);
    const coluna = d > 0 ? 'quantidade_consumida' : 'quantidade_devolvida';
    await c.query(`UPDATE pcp_op_materiais SET ${coluna} = ${coluna} + ? WHERE id = ?`, [Math.abs(d), m.id]);
    await c.query('UPDATE pcp_remessa_itens SET quantidade_consumida = quantidade_consumida + ? WHERE id = ?', [d, m.remessa_item_id]);
  }
  const primeiro = Math.min(...ms.map((m: any) => m.remessa_item_id));
  if ((await prontosDe(c, [primeiro])).some((x) => x.pronto < 0)) falha('Parte do que a ordem fez já foi devolvida ao cliente: estorne a devolução, em Terceiros, antes.', 409);
}

// ------------------------------------------------------------------------------------------------ recebimento e devolução

/** Lote do material do cliente: o número que veio na nota dele, ou o "0" */
async function loteDoCliente(c: PoolConnection, grupo: number, produto: number, variante: number | null, lote: string | null, pessoa: number, recebimento: number): Promise<number> {
  const num = lote ?? '0';
  const [[ja]]: any = await c.query('SELECT id FROM cad_produtos_lotes WHERE produto_id = ? AND COALESCE(variante_id, 0) = ? AND numero_lote = ? ORDER BY id LIMIT 1 FOR UPDATE', [produto, variante ?? 0, num]);
  if (ja) return ja.id;
  const [res]: any = await c.query('INSERT INTO cad_produtos_lotes SET ?', [{
    grupo_id: grupo, codigo: num, numero_lote: num, produto_id: produto, variante_id: variante, ...(lote ? { fornecedor_id: pessoa, observacao: `Material de cliente, recebimento ${recebimento}` } : {}),
  }]);
  return res.insertId;
}

async function receber(c: PoolConnection, s: SessionData, b: any) {
  const [empresa, grupo] = [empresaDa(s), grupoDa(s)];
  const [[pessoa]]: any = await c.query('SELECT id FROM cad_pessoas WHERE id = ? AND grupo_id = ?', [idOuNull(b?.pessoa_id), grupo]);
  if (!pessoa) falha('Escolha o cliente.');
  const chave = String(b.chave ?? '').replace(/\D/g, '') || null;
  if (chave && !chaveValida(chave)) falha('A chave da nota do cliente está errada: confira os 44 dígitos.');
  if (chave) {
    const [[ja]]: any = await c.query("SELECT numero FROM pcp_remessas WHERE empresa_id = ? AND direcao = 'recebimento' AND nfe_chave_terceiro = ? AND status <> 'cancelada' LIMIT 1", [empresa, chave]);
    if (ja) falha(`Esta nota já foi recebida (recebimento ${ja.numero}).`, 409);
  }
  const [[{ hoje }]]: any = await c.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje");
  const data = b.data ? dataIso(b.data, 'Data de entrada') : hoje;
  if (data > hoje) falha('A data de entrada não pode ser depois de hoje.');
  const previsao = b.previsao_retorno ? dataIso(b.previsao_retorno, 'Previsão de devolução') : null;
  if (previsao && previsao < data) falha('A previsão de devolução não pode ser antes da entrada.');
  const itens = lista(b.itens, 500).map((i) => ({
    produto_id: idOuNull(i.produto_id) ?? falha('Escolha o produto.'), variante_id: idOuNull(i.variante_id), lote: texto(i.lote, 'Lote', 80),
    q: numero(i.quantidade, 'Quantidade', QTD), valor: numero(i.valor_unitario, 'Valor unitário', { max: 999999999, casas: 4 }),
  })).filter((i) => i.q);
  if (!itens.length) falha('Informe a quantidade de pelo menos um item.');
  await travarProdutos(c, itens.map((i) => i.produto_id));

  const num = await proximoNumero(c, empresa, 'remessa');
  const [res]: any = await c.query('INSERT INTO pcp_remessas SET ?', [{
    empresa_id: empresa, numero: num, direcao: 'recebimento', finalidade: opcao(b.finalidade ?? 'industrializacao', FINALIDADES, 'Finalidade'), pessoa_id: pessoa.id, data_envio: data, previsao_retorno: previsao,
    status: 'aberta', nfe_chave_terceiro: chave, observacoes: texto(b.observacoes, 'Observações', 2000), usuario_id: s.userId ?? null,
  }]);
  let valor = 0;
  for (const [n, i] of itens.entries()) {
    const [[p]]: any = await c.query("SELECT p.sku, p.nome AS produto, p.servico, COALESCE(u.sigla, 'UN') AS unidade FROM cad_produtos p LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE p.id = ? AND p.grupo_id = ?", [i.produto_id, grupo]);
    if (!p) falha('Produto não encontrado.', 404);
    if (Number(p.servico)) falha(`${nome(p)} é um serviço.`);
    const [variantes]: any = await c.query('SELECT id FROM cad_produtos_variantes WHERE produto_id = ?', [i.produto_id]);
    if (variantes.length ? !variantes.some((v: any) => v.id === i.variante_id) : i.variante_id) falha(`${nome(p)}: escolha a variante.`);
    if (itens.findIndex((x) => x.produto_id === i.produto_id && x.variante_id === i.variante_id && x.lote === i.lote) !== n) falha(`${nome(p)} está repetido.`);
    valor = centavos(valor + i.q * i.valor);
    await c.query('INSERT INTO pcp_remessa_itens SET ?', [{
      remessa_id: res.insertId, item: n + 1, produto_id: i.produto_id, variante_id: i.variante_id, lote_id: await loteDoCliente(c, grupo, i.produto_id, i.variante_id, i.lote, pessoa.id, num),
      descricao: p.produto.slice(0, 120), unidade: p.unidade.slice(0, 6), quantidade: i.q, valor_unitario: i.valor,
    }]);
  }
  await c.query('UPDATE pcp_remessas SET valor_total = ? WHERE id = ?', [valor, res.insertId]);
  return { id: res.insertId, numero: num };
}

/** Trava as ordens que usam o material, o recebimento e os itens, nesta ordem (a mesma do estorno da entrada, que trava a ordem e depois os itens) */
async function travarRecebimento(c: PoolConnection, s: SessionData, id: unknown) {
  const [[de]]: any = await pool.query("SELECT id FROM pcp_remessas WHERE id = ? AND empresa_id = ? AND direcao = 'recebimento'", [idOuNull(id), empresaDa(s)]);
  if (!de) falha('Recebimento não encontrado.', 404);
  const [ops]: any = await pool.query('SELECT DISTINCT m.op_id FROM pcp_op_materiais m JOIN pcp_remessa_itens i ON i.id = m.remessa_item_id WHERE i.remessa_id = ? ORDER BY m.op_id', [de.id]);
  if (ops.length) await c.query('SELECT id FROM pcp_ops WHERE id IN (?) ORDER BY id FOR UPDATE', [ops.map((o: any) => o.op_id)]);
  const [[r]]: any = await c.query('SELECT * FROM pcp_remessas WHERE id = ? FOR UPDATE', [de.id]);
  const [itens]: any = await c.query('SELECT x.*, p.sku, p.nome AS produto FROM pcp_remessa_itens x JOIN cad_produtos p ON p.id = x.produto_id WHERE x.remessa_id = ? ORDER BY x.item FOR UPDATE OF x', [de.id]);
  return { r, itens: itens as any[] };
}

/** Situação pelo que ainda temos: material com saldo ou produto pronto que não voltou */
async function situar(c: PoolConnection, id: number): Promise<string> {
  const [itens]: any = await c.query('SELECT * FROM pcp_remessa_itens WHERE remessa_id = ?', [id]);
  const [[{ n }]]: any = await c.query("SELECT COUNT(*) AS n FROM pcp_remessa_retornos WHERE remessa_id = ? AND status = 'concluido'", [id]);
  const fim = itens.every((i: any) => saldoDe(i) <= 0) && (await prontosDe(c, itens.map((i: any) => i.id))).every((x) => x.pronto <= 0);
  const status = fim ? 'retornada' : n ? 'retorno_parcial' : 'aberta';
  await c.query('UPDATE pcp_remessas SET status = ? WHERE id = ?', [status, id]);
  return status;
}

/** Cancela o recebimento que nenhuma ordem usou e que não teve devolução */
async function cancelar(c: PoolConnection, s: SessionData, id: unknown) {
  const { r, itens } = await travarRecebimento(c, s, id);
  if (r.status === 'cancelada') falha('O recebimento já está cancelado.', 409);
  if (r.status !== 'aberta' || itens.some((i) => Number(i.quantidade_consumida))) falha('O material já foi usado ou devolvido: estorne antes.', 409);
  const [[uso]]: any = await c.query("SELECT o.numero FROM pcp_op_materiais m JOIN pcp_ops o ON o.id = m.op_id WHERE m.remessa_item_id IN (?) AND o.status <> 'cancelada' LIMIT 1", [itens.map((i) => i.id)]);
  if (uso) falha(`O material está na OP ${uso.numero}: cancele a ordem antes.`, 409);
  await c.query("UPDATE pcp_remessas SET status = 'cancelada', cancelado_em = NOW() WHERE id = ?", [r.id]);
}

/** Devolução ao cliente, total ou parcial: o produto pronto e o material que não foi usado (que volta ou se perdeu). Ainda sem nota fiscal */
async function devolver(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const { r, itens } = await travarRecebimento(c, s, id);
  if (!['aberta', 'retorno_parcial'].includes(r.status)) falha('O recebimento não tem nada em aberto.', 409);
  const [[{ ultimo }]]: any = await c.query('SELECT COALESCE(MAX(id), 0) AS ultimo FROM pcp_remessa_retornos WHERE remessa_id = ?', [r.id]);
  if (ultimo !== Number(b?.visto ?? 0)) falha('Outra devolução deste recebimento foi lançada agora há pouco: abra de novo.', 409);
  const valor = numero(b.valor_servico, 'Valor do serviço', { max: 999999999, casas: 2 });
  const [res]: any = await c.query('INSERT INTO pcp_remessa_retornos SET ?, data = CURDATE()', [{ remessa_id: r.id, valor_servico: valor, status: 'concluido', usuario_id: s.userId ?? null }]);
  const linha = (x: Record<string, unknown>) => c.query('INSERT INTO pcp_remessa_retorno_itens SET ?', [{ retorno_id: res.insertId, quantidade: 0, ...x }]);
  let n = 0;

  const prontos = await prontosDe(c, itens.map((i) => i.id));
  for (const e of lista(b.produtos, 200)) {
    const q = numero(e.quantidade, 'Quantidade do produto', QTD);
    if (!q) continue;
    const x = prontos.find((y) => y.chave === e.chave) ?? falha('O produto não é deste recebimento.');
    if (q > x.pronto) falha(`Do produto só há ${br(x.pronto)} pronto para devolver.`, 409);
    x.pronto = q4(x.pronto - q);
    await linha({ remessa_item_id: x.item, produto_id: x.produto_id, variante_id: x.variante_id, quantidade_produto: q });
    n++;
  }

  const livres = await comLivre(c, itens);
  const vistos = new Set<number>();
  for (const e of lista(b.materiais, 500)) {
    const [voltou, perda] = [numero(e.voltou, 'Devolver', QTD), numero(e.perda, 'Perda', QTD)];
    if (!voltou && !perda) continue;
    const i = livres.find((x) => x.id === Number(e.item_id)) ?? falha('O item não é deste recebimento.');
    if (vistos.has(i.id)) falha(`${nome(i)} está repetido.`);
    vistos.add(i.id);
    if (q4(voltou + perda) > i.livre) falha(`${nome(i)}: só ${br(i.livre)} não está reservado para ordens de produção.`, 409);
    await linha({ remessa_item_id: i.id, produto_id: i.produto_id, variante_id: i.variante_id, lote_id: i.lote_id, quantidade: voltou, quantidade_perda: perda });
    await c.query('UPDATE pcp_remessa_itens SET quantidade_retornada = quantidade_retornada + ?, quantidade_perda = quantidade_perda + ? WHERE id = ?', [voltou, perda, i.id]);
    n++;
  }
  if (!n) falha('Informe o que volta ao cliente.');
  return { id: res.insertId, status: await situar(c, r.id) };
}

/** Desfaz a devolução inteira: o material volta ao saldo e o produto volta a constar como pronto. Nada é apagado */
async function estornar(c: PoolConnection, s: SessionData, id: unknown) {
  const [[de]]: any = await pool.query("SELECT t.remessa_id FROM pcp_remessa_retornos t JOIN pcp_remessas r ON r.id = t.remessa_id WHERE t.id = ? AND r.empresa_id = ? AND r.direcao = 'recebimento'", [idOuNull(id), empresaDa(s)]);
  if (!de) falha('Devolução não encontrada.', 404);
  const { r } = await travarRecebimento(c, s, de.remessa_id);
  const [[t]]: any = await c.query('SELECT * FROM pcp_remessa_retornos WHERE id = ? FOR UPDATE', [idOuNull(id)]);
  if (t.status !== 'concluido') falha('Já foi estornada.', 409);
  const [linhas]: any = await c.query('SELECT * FROM pcp_remessa_retorno_itens WHERE retorno_id = ? AND quantidade_produto IS NULL', [t.id]);
  for (const l of linhas) await c.query('UPDATE pcp_remessa_itens SET quantidade_retornada = quantidade_retornada - ?, quantidade_perda = quantidade_perda - ? WHERE id = ?', [l.quantidade, l.quantidade_perda, l.remessa_item_id]);
  await c.query("UPDATE pcp_remessa_retornos SET status = 'cancelado' WHERE id = ?", [t.id]);
  await situar(c, r.id);
}

// ------------------------------------------------------------------------------------------------ consultas

const RECEBIMENTO = `SELECT r.id, r.numero, r.finalidade, r.status, r.pessoa_id, pe.nome AS pessoa, r.data_envio, r.previsao_retorno, r.nfe_chave_terceiro, r.valor_total, r.observacoes,
    (r.previsao_retorno < CURDATE() AND r.status IN ${ABERTO}) AS atrasada, COALESCE(NULLIF(u.nome, ''), u.login) AS usuario
  FROM pcp_remessas r JOIN cad_pessoas pe ON pe.id = r.pessoa_id LEFT JOIN sys_usuarios u ON u.id = r.usuario_id WHERE r.empresa_id = ? AND r.direcao = 'recebimento'`;
const ITENS = `SELECT i.*, p.sku, p.nome AS produto, l.numero_lote FROM pcp_remessa_itens i JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_produtos_lotes l ON l.id = i.lote_id WHERE i.remessa_id = ? ORDER BY i.item`;

async function recebimentoDe(s: SessionData, id: unknown) {
  const [[r]]: any = await pool.query(`${RECEBIMENTO} AND r.id = ?`, [empresaDa(s), idOuNull(id)]);
  if (!r) falha('Recebimento não encontrado.', 404);
  const [itens]: any = await pool.query(ITENS, [r.id]);
  const prontos = await prontosDe(pool, itens.map((i: any) => i.id));
  const [produtos]: any = prontos.length ? await pool.query("SELECT p.id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade FROM cad_produtos p LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE p.id IN (?)", [prontos.map((x) => x.produto_id)]) : [[]];
  return {
    r, itens: await comNomes(await comLivre(pool, itens)),
    prontos: await comNomes(prontos.map((x) => ({ ...x, ...produtos.find((p: any) => p.id === x.produto_id), id: undefined }))),
  };
}

export function createClientesRouter() {
  const r = Router();

  r.get('/recebimentos', rota(async (_req, _res, s) => (await pool.query(`${RECEBIMENTO} ORDER BY r.numero DESC`, [empresaDa(s)]))[0]));

  r.get('/recebimentos/:id(\\d+)', rota(async (req, _res, s) => {
    const x = await recebimentoDe(s, req.params.id);
    const [ordens]: any = await pool.query(
      `SELECT DISTINCT o.id, o.numero, o.status, p.nome AS produto, o.quantidade_planejada, o.quantidade_produzida, o.unidade FROM pcp_op_materiais m JOIN pcp_remessa_itens i ON i.id = m.remessa_item_id
         JOIN pcp_ops o ON o.id = m.op_id JOIN cad_produtos p ON p.id = o.produto_id WHERE i.remessa_id = ? ORDER BY o.numero`, [x.r.id]);
    const [devolucoes]: any = await pool.query(
      'SELECT t.id, t.data, t.valor_servico, t.status, COALESCE(NULLIF(u.nome, \'\'), u.login) AS usuario FROM pcp_remessa_retornos t LEFT JOIN sys_usuarios u ON u.id = t.usuario_id WHERE t.remessa_id = ? ORDER BY t.id', [x.r.id]);
    const [linhas]: any = devolucoes.length ? await pool.query(
      `SELECT x.id, x.retorno_id, x.produto_id, x.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, x.quantidade, x.quantidade_produto, x.quantidade_perda
         FROM pcp_remessa_retorno_itens x JOIN cad_produtos p ON p.id = x.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE x.retorno_id IN (?) ORDER BY x.id`, [devolucoes.map((t: any) => t.id)]) : [[]];
    const nomes: any[] = await comNomes(linhas);
    return { ...x, ordens, devolucoes: devolucoes.map((t: any, i: number) => ({ ...t, numero: i + 1, linhas: nomes.filter((l) => l.retorno_id === t.id) })) };
  }));

  /** O que pode voltar ao cliente agora */
  r.get('/recebimentos/:id(\\d+)/devolucao', rota(async (req, _res, s) => {
    const x = await recebimentoDe(s, req.params.id);
    if (!['aberta', 'retorno_parcial'].includes(x.r.status)) falha('O recebimento não tem nada em aberto.', 409);
    const [[{ visto }]]: any = await pool.query('SELECT COALESCE(MAX(id), 0) AS visto FROM pcp_remessa_retornos WHERE remessa_id = ?', [x.r.id]);
    return { r: x.r, visto, materiais: x.itens.filter((i) => i.saldo > 0), prontos: x.prontos.filter((p) => p.pronto > 0) };
  }));

  r.post('/recebimentos', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    return gravar(s, (c) => receber(c, s, req.body ?? {}));
  }));
  r.post('/recebimentos/:id(\\d+)/cancelar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    await gravar(s, (c) => cancelar(c, s, req.params.id));
  }));
  r.post('/recebimentos/:id(\\d+)/devolucao', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    return gravar(s, (c) => devolver(c, s, req.params.id, req.body ?? {}));
  }));
  r.post('/devolucoes/:id(\\d+)/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id));
  }));

  return r;
}
