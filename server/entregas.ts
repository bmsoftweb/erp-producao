import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { centavos, mesmoLote, q4 } from '../lib/estoque.js';
import { ligado } from './cadastro.js';
import { numero } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { movimentar, travarProdutos } from './estoque.js';
import { falha, idOuNull, rota } from './http.js';
import { exigir } from './permissoes.js';
import { comNomes, dentroDe, incluir, listaDe, QTD } from './requisicoes.js';
import type { SessionData } from './session.js';

/**
 * Separação, entrega, devolução de sobra e estorno. Cada linha de pcp_consumos tem o seu movimento de estoque, na mesma
 * transação. Referência do movimento: entrega → pcp_requisicao (a requisição); devolução → pcp_devolucao e estorno →
 * pcp_estorno (os dois com o id da linha de pcp_consumos que voltam atrás).
 */

const EM_ABERTO = ['aberta', 'em_separacao', 'parcial'];
export const ATIVAS = ['liberada', 'em_producao', 'pausada'];
export const quem = (s: SessionData) => s.userName || 'Produção';
export const nomeDe = (x: any) => `${x.sku} ${x.produto}`;

/** Trava a ordem, a requisição e os itens, nesta ordem (a mesma de cancelar a OP), e depois os produtos */
async function travar(c: PoolConnection, s: SessionData, id: unknown, situacoesDaOp: string[]) {
  // A ordem da requisição não muda: lida fora da transação para travar a OP primeiro
  const [[r]]: any = await pool.query('SELECT id, op_id FROM pcp_requisicoes WHERE id = ? AND empresa_id = ?', [idOuNull(id), empresaDa(s)]);
  if (!r) falha('Requisição não encontrada.', 404);
  if (r.op_id) {
    const [[op]]: any = await c.query('SELECT numero, status FROM pcp_ops WHERE id = ? FOR UPDATE', [r.op_id]);
    if (!situacoesDaOp.includes(op.status)) falha(`A OP ${op.numero} está ${op.status.replace('_', ' ')}.`, 409);
  }
  const [[req]]: any = await c.query('SELECT * FROM pcp_requisicoes WHERE id = ? FOR UPDATE', [r.id]);
  const [itens]: any = await c.query('SELECT * FROM pcp_requisicao_itens WHERE requisicao_id = ? ORDER BY item FOR UPDATE', [r.id]);
  await travarProdutos(c, itens.map((i: any) => i.produto_id));
  const [prods]: any = await c.query('SELECT id, sku, nome, controla_lote FROM cad_produtos WHERE id IN (?)', [itens.map((i: any) => i.produto_id)]);
  for (const i of itens) {
    const p = prods.find((x: any) => x.id === i.produto_id);
    Object.assign(i, { sku: p.sku, produto: p.nome, controla_lote: Number(p.controla_lote) });
  }
  return { req, itens: itens as any[] };
}

/** Situação da requisição pelo que os itens não cancelados já receberam */
async function atualizarSituacao(c: PoolConnection, s: SessionData, req: any) {
  const [itens]: any = await c.query("SELECT quantidade_solicitada AS pedida, quantidade_atendida AS atendida FROM pcp_requisicao_itens WHERE requisicao_id = ? AND status <> 'cancelado' FOR UPDATE", [req.id]);
  const completa = itens.every((i: any) => Number(i.atendida) >= Number(i.pedida));
  const status = completa ? 'atendida' : itens.some((i: any) => Number(i.atendida) > 0) ? 'parcial' : 'aberta';
  await c.query(`UPDATE pcp_requisicoes SET status = ?, atendido_por = ?, atendido_em = ${completa ? 'NOW()' : 'NULL'} WHERE id = ?`, [status, status === 'aberta' ? null : s.userId, req.id]);
  return status;
}

const atender = (c: PoolConnection, item: number, q: number) =>
  // A situação é calculada antes da quantidade: no UPDATE de uma tabela o MySQL já usa o valor novo das colunas à esquerda
  c.query(
    `UPDATE pcp_requisicao_itens SET status = CASE WHEN quantidade_atendida + ? >= quantidade_solicitada THEN 'atendido' WHEN quantidade_atendida + ? > 0 THEN 'parcial' ELSE 'aberto' END,
            quantidade_atendida = quantidade_atendida + ? WHERE id = ?`, [q, q, q, item]);

/** Acumulados do material na ordem; sinal −1 desfaz */
export const somarNaOp = (c: PoolConnection, material: number | null, coluna: 'quantidade_consumida' | 'quantidade_devolvida', q: number, custo: number, sinal: 1 | -1) => {
  const valor = centavos(q * custo) * sinal * (coluna === 'quantidade_devolvida' ? -1 : 1);
  return material ? c.query(`UPDATE pcp_op_materiais SET ${coluna} = ${coluna} + ?, custo_real_total = custo_real_total + ? WHERE id = ?`, [q * sinal, valor, material]) : null;
};

/** Lotes com saldo nas localizações: o que vence antes primeiro; sem validade, o mais antigo */
export async function lotesDe(c: Pick<PoolConnection, 'query'>, produtos: number[], locais: number[]): Promise<any[]> {
  if (!produtos.length || !locais.length) return [];
  const [l]: any = await c.query(
    `SELECT l.id AS lote_id, s.localizacao_id, l.produto_id, COALESCE(l.variante_id, 0) AS variante, l.numero_lote, l.data_validade, COALESCE(l.data_validade < CURDATE(), 0) AS vencido, lc.codigo AS localizacao, s.quantidade - s.reservado AS disponivel
       FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id IN (?) AND s.localizacao_id IN (?) AND l.ativo = 1 AND s.quantidade - s.reservado > 0
      ORDER BY l.data_validade IS NULL, l.data_validade, l.data_entrada, l.id, lc.codigo`, [produtos, locais]);
  return l;
}

/** Entrega total ou parcial: um movimento por lote e localização. `operador` = o almoxarife do crachá, no terminal */
export async function entregar(c: PoolConnection, s: SessionData, id: unknown, b: any, operador: number | null = null) {
  const empresa = empresaDa(s);
  const { req, itens } = await travar(c, s, id, ATIVAS);
  if (req.tipo === 'devolucao' || !EM_ABERTO.includes(req.status)) falha('A requisição não está em aberto.', 409);
  const exigeLote = Number((await configDa(empresa)).exige_lote_mp) === 1;
  const locais = await dentroDe(c, empresa, req.almoxarifado_id);
  const feitas = new Set<string>();
  for (const e of listaDe(b?.entregas)) {
    const q = numero(e.quantidade, 'Quantidade', QTD);
    if (!q) continue;
    const it = itens.find((i) => i.id === Number(e.item_id)) ?? falha('O item não é desta requisição.');
    const nome = nomeDe(it);
    if (!['aberto', 'parcial'].includes(it.status)) falha(`${nome} já foi atendido.`, 409);
    // O que a tela mostrava: reenviar a mesma entrega, ou duas pessoas ao mesmo tempo, não baixa em dobro
    if (Math.abs(Number(e.atendida) - Number(it.quantidade_atendida)) > 1e-6) falha('Outra entrega foi feita nesta requisição: abra de novo.', 409);
    const [[l]]: any = await c.query('SELECT id, numero_lote, produto_id, COALESCE(variante_id, 0) AS variante, ativo, (data_validade < CURDATE()) AS vencido FROM cad_produtos_lotes WHERE id = ?', [idOuNull(e.lote_id)]);
    if (!l || l.produto_id !== it.produto_id || l.variante !== (it.variante_id ?? 0)) falha(`${nome}: o lote não é deste produto.`);
    if (!Number(l.ativo)) falha(`${nome}: o lote ${l.numero_lote} está inativo.`);
    if (Number(l.vencido)) falha(`${nome}: o lote ${l.numero_lote} está vencido.`);
    if (exigeLote && it.controla_lote && !mesmoLote(e.lote_lido, l.numero_lote)) falha(`${nome}: leia o lote do material que está saindo.`);
    const local = locais.find((x) => x === Number(e.localizacao_id)) ?? falha(`${nome}: a localização não é do almoxarifado da requisição.`);
    const k = [it.id, l.id, local].join('|');
    if (feitas.has(k)) falha(`${nome}: o lote ${l.numero_lote} está repetido.`);
    feitas.add(k);
    it.agora = q4((it.agora ?? 0) + q);
    if (q4(Number(it.quantidade_solicitada) - Number(it.quantidade_atendida) - it.agora) < 0) falha(`${nome}: a entrega passa do que foi pedido.`);

    const m = await movimentar(c, {
      empresa, tipo: 'producao_saida', produto: it.produto_id, variante: it.variante_id, lote: l.id, localizacao: local, quantidade: q, custo: null, referencia: ['pcp_requisicao', req.id],
      usuario: quem(s), observacao: `Produção — entrega da requisição ${req.numero} item ${it.item}`, nome: `${nome} (lote ${l.numero_lote})`,
    });
    await c.query('INSERT INTO pcp_consumos SET ?', [{
      empresa_id: empresa, op_id: req.op_id, op_material_id: it.op_material_id, requisicao_item_id: it.id, tipo: 'requisicao', produto_id: it.produto_id, variante_id: it.variante_id, lote_id: l.id,
      localizacao_id: local, quantidade: q, custo_unitario: m.custo, movimentacao_id: m.id, usuario_id: s.userId ?? null, operador_id: operador,
    }]);
    await somarNaOp(c, it.op_material_id, 'quantidade_consumida', q, m.custo, 1);
  }
  if (!feitas.size) falha('Informe a quantidade de pelo menos um material.');
  for (const it of itens) if (it.agora) await atender(c, it.id, it.agora);
  return { status: await atualizarSituacao(c, s, req) };
}

/** O que já voltou de uma entrega (a ligação é a referência do movimento da devolução) */
const DEVOLVIDO = `(SELECT COALESCE(SUM(d.quantidade), 0) FROM pcp_consumos d JOIN est_estoque_movimentacoes dm ON dm.id = d.movimentacao_id
   WHERE d.lote_id = k.lote_id AND d.tipo = 'devolucao' AND d.estornado = 0 AND dm.referencia_tipo = 'pcp_devolucao' AND dm.referencia_id = k.id)`;

/** Sobra: volta ao lote e à localização de onde saiu, pelo custo da entrega, num documento de devolução com o motivo */
async function devolver(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const { req, itens } = await travar(c, s, id, [...ATIVAS, 'concluida']);
  const motivo = (await ligado(c, b?.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo = 'consumo'")) ?? falha('Informe o motivo da devolução.');
  const voltas: { k: any; it: any; q: number }[] = [];
  for (const x of listaDe(b?.itens)) {
    const q = numero(x.quantidade, 'Quantidade', QTD);
    if (!q) continue;
    const [[k]]: any = await c.query(`SELECT k.*, ${DEVOLVIDO} AS devolvido FROM pcp_consumos k WHERE k.id = ? AND k.empresa_id = ? AND k.tipo = 'requisicao' AND k.estornado = 0`, [idOuNull(x.consumo_id), empresa]);
    const it = (k && itens.find((i) => i.id === k.requisicao_item_id)) ?? falha('A entrega não é desta requisição ou já foi estornada.', 409);
    if (voltas.some((v) => v.k.id === k.id)) falha(`${nomeDe(it)} está repetido.`);
    // Igual à entrega: o que a tela mostrava como devolvido, para o reenvio não devolver em dobro
    if (Math.abs(Number(x.devolvido) - Number(k.devolvido)) > 1e-6) falha('Outra devolução foi feita nesta requisição: abra de novo.', 409);
    if (q4(Number(k.quantidade) - Number(k.devolvido) - q) < 0) falha(`${nomeDe(it)}: a devolução passa do que foi entregue.`);
    voltas.push({ k, it, q });
  }
  if (!voltas.length) falha('Informe a quantidade de pelo menos um material.');

  const doc = await incluir(c, empresa,
    { tipo: 'devolucao', op_id: req.op_id, of_id: req.of_id, departamento_id: req.departamento_id, centro_trabalho_id: req.centro_trabalho_id, almoxarifado_id: req.almoxarifado_id, usuario_id: s.userId, prioridade: req.prioridade, atendido_por: s.userId, status: 'atendida', observacao: `Devolução da requisição ${req.numero}` },
    voltas.map(({ k, q }) => ({ op_material_id: k.op_material_id, produto_id: k.produto_id, variante_id: k.variante_id, quantidade_solicitada: q, quantidade_atendida: q, status: 'atendido', motivo_id: motivo })));
  await c.query('UPDATE pcp_requisicoes SET atendido_em = NOW() WHERE id = ?', [doc.id]);
  const [novos]: any = await c.query('SELECT id FROM pcp_requisicao_itens WHERE requisicao_id = ? ORDER BY item', [doc.id]);
  for (const [i, { k, it, q }] of voltas.entries()) {
    const custo = Number(k.custo_unitario);
    const m = await movimentar(c, {
      empresa, tipo: 'producao_entrada', produto: k.produto_id, variante: k.variante_id, lote: k.lote_id, localizacao: k.localizacao_id, quantidade: q, custo, referencia: ['pcp_devolucao', k.id],
      usuario: quem(s), observacao: `Produção — devolução ${doc.numero}, da requisição ${req.numero} item ${it.item}`, nome: nomeDe(it),
    });
    await c.query('INSERT INTO pcp_consumos SET ?', [{
      empresa_id: empresa, op_id: k.op_id, op_material_id: k.op_material_id, requisicao_item_id: novos[i].id, tipo: 'devolucao', produto_id: k.produto_id, variante_id: k.variante_id, lote_id: k.lote_id,
      localizacao_id: k.localizacao_id, quantidade: q, custo_unitario: custo, movimentacao_id: m.id, usuario_id: s.userId,
    }]);
    await somarNaOp(c, k.op_material_id, 'quantidade_devolvida', q, custo, 1);
  }
  return doc;
}

/** Movimento contrário pelo custo original. A linha de pcp_consumos fica marcada; nada é apagado */
async function estornar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const [[de]]: any = await pool.query(
    "SELECT i.requisicao_id FROM pcp_consumos k JOIN pcp_requisicao_itens i ON i.id = k.requisicao_item_id WHERE k.id = ? AND k.empresa_id = ? AND k.tipo IN ('requisicao', 'devolucao')", [idOuNull(id), empresa]);
  if (!de) falha('Entrega ou devolução não encontrada.', 404);
  const { req, itens } = await travar(c, s, de.requisicao_id, [...ATIVAS, 'concluida']);
  const [[k]]: any = await c.query(`SELECT k.*, ${DEVOLVIDO} AS devolvido FROM pcp_consumos k WHERE k.id = ?`, [idOuNull(id)]);
  if (Number(k.estornado)) falha('Já foi estornado.', 409);
  const motivo = (await ligado(c, b?.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo = 'estorno'")) ?? falha('Informe o motivo do estorno.');
  const [[{ descricao }]]: any = await c.query('SELECT descricao FROM pcp_motivos WHERE id = ?', [motivo]);
  const entrega = k.tipo === 'requisicao';
  if (entrega && Number(k.devolvido)) falha('Parte desta entrega já foi devolvida: estorne a devolução antes.', 409);
  const it = itens.find((i) => i.id === k.requisicao_item_id);
  const [q, custo] = [Number(k.quantidade), Number(k.custo_unitario)];
  await movimentar(c, {
    empresa, tipo: entrega ? 'producao_entrada' : 'producao_saida', produto: k.produto_id, variante: k.variante_id, lote: k.lote_id, localizacao: k.localizacao_id, quantidade: q, custo, referencia: ['pcp_estorno', k.id],
    usuario: quem(s), observacao: `Produção — estorno da ${entrega ? 'entrega da requisição' : 'devolução'} ${req.numero} item ${it.item}: ${descricao}`, nome: nomeDe(it),
  });
  await c.query('UPDATE pcp_consumos SET estornado = 1 WHERE id = ?', [k.id]);
  await somarNaOp(c, k.op_material_id, entrega ? 'quantidade_consumida' : 'quantidade_devolvida', q, custo, -1);
  if (entrega) {
    await atender(c, it.id, -q);
    await atualizarSituacao(c, s, req);
  } else {
    await c.query("UPDATE pcp_requisicao_itens SET status = 'cancelado' WHERE id = ?", [it.id]);
    if (itens.every((i) => i.id === it.id || i.status === 'cancelado')) await c.query("UPDATE pcp_requisicoes SET status = 'cancelada' WHERE id = ?", [req.id]);
  }
}

/** Avisa que o material está sendo separado */
export async function separar(c: PoolConnection, s: SessionData, id: unknown) {
  const { req } = await travar(c, s, id, ATIVAS);
  if (req.status !== 'aberta') falha('Só a requisição aberta entra em separação.', 409);
  await c.query("UPDATE pcp_requisicoes SET status = 'em_separacao', atendido_por = ? WHERE id = ?", [s.userId ?? null, req.id]);
}

/** O que falta entregar, com os lotes do almoxarifado */
export async function paraEntregar(empresa: number, id: unknown): Promise<any[]> {
  const [[q]]: any = await pool.query('SELECT id, almoxarifado_id FROM pcp_requisicoes WHERE id = ? AND empresa_id = ?', [idOuNull(id), empresa]);
  if (!q) falha('Requisição não encontrada.', 404);
  const exigeLote = Number((await configDa(empresa)).exige_lote_mp) === 1;
  const [itens]: any = await pool.query(
    `SELECT i.id, i.item, i.produto_id, i.variante_id, p.sku, p.nome AS produto, p.controla_lote, COALESCE(u.sigla, 'UN') AS unidade, i.quantidade_atendida, i.quantidade_solicitada - i.quantidade_atendida AS falta
       FROM pcp_requisicao_itens i JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE i.requisicao_id = ? AND i.status IN ('aberto', 'parcial') ORDER BY i.item`, [q.id]);
  const locais = await dentroDe(pool, empresa, q.almoxarifado_id);
  const lotes = await lotesDe(pool, itens.map((i: any) => i.produto_id), locais);
  return (await comNomes(itens)).map((i) => ({
    ...i, exige_lote: exigeLote && Number(i.controla_lote) === 1, lotes: lotes.filter((l: any) => l.produto_id === i.produto_id && l.variante === (i.variante_id ?? 0)),
  }));
}

export function createEntregasRouter() {
  const r = Router();

  r.get('/requisicoes/:id/entrega', rota((req, _res, s) => paraEntregar(empresaDa(s), req.params.id)));

  /** Lista de separação (papel do almoxarife): o que falta entregar e os lotes do almoxarifado, o que vence antes primeiro. Só a requisição em aberto */
  r.get('/requisicoes/:id/separacao', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const [[r]]: any = await pool.query(
      `SELECT r.id, r.numero, r.tipo, r.status, r.prioridade, DATE_FORMAT(r.data_necessidade, '%Y-%m-%d') AS data_necessidade, DATE_FORMAT(r.criado_em, '%Y-%m-%d %H:%i') AS criado_em, r.observacao,
              COALESCE(NULLIF(l.descricao, ''), l.codigo) AS almoxarifado, o.numero AS op, f.sequencia AS of_sequencia, p.sku, p.nome AS produto, d.nome AS departamento, ct.nome AS centro,
              COALESCE(pe.nome, NULLIF(u.nome, ''), u.login) AS quem, e.razao_social AS empresa,
              (SELECT et.codigo FROM pcp_etiquetas et WHERE et.tipo = 'requisicao' AND et.referencia_id = r.id AND et.empresa_id = r.empresa_id AND et.ativo = 1 ORDER BY et.id DESC LIMIT 1) AS codigo
         FROM pcp_requisicoes r JOIN sys_empresas e ON e.id = r.empresa_id LEFT JOIN pcp_almoxarifados a ON a.id = r.almoxarifado_id LEFT JOIN cad_produtos_localizacoes l ON l.id = a.localizacao_id
         LEFT JOIN pcp_ops o ON o.id = r.op_id LEFT JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN pcp_ofs f ON f.id = r.of_id LEFT JOIN pcp_departamentos d ON d.id = r.departamento_id
         LEFT JOIN pcp_centros_trabalho ct ON ct.id = r.centro_trabalho_id LEFT JOIN sys_usuarios u ON u.id = r.usuario_id LEFT JOIN pcp_operadores pe ON pe.id = r.operador_id
        WHERE r.id = ? AND r.empresa_id = ?`, [idOuNull(req.params.id), empresa]);
    if (!r) falha('Requisição não encontrada.', 404);
    const aberta = r.tipo !== 'devolucao' && EM_ABERTO.includes(r.status);
    return { ...r, aberta, itens: aberta ? await paraEntregar(empresa, r.id) : [] };
  }));

  /** Entregas da requisição e as devoluções delas (no documento de devolução, só as dele) */
  r.get('/requisicoes/:id/movimentos', rota(async (req, _res, s) => {
    const [[q]]: any = await pool.query('SELECT id FROM pcp_requisicoes WHERE id = ? AND empresa_id = ?', [idOuNull(req.params.id), empresaDa(s)]);
    if (!q) falha('Requisição não encontrada.', 404);
    const ler = async (onde: string, v: unknown): Promise<any[]> => ((await pool.query(
      `SELECT k.id, k.tipo, k.produto_id, k.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, l.numero_lote, lc.codigo AS localizacao, k.quantidade, k.custo_unitario, k.estornado, ${DEVOLVIDO} AS devolvido,
              r.numero AS documento, mo.descricao AS motivo, COALESCE(pe.nome, NULLIF(us.nome, ''), us.login) AS usuario, DATE_FORMAT(k.registrado_em, '%d/%m/%Y %H:%i') AS quando
         FROM pcp_consumos k JOIN cad_produtos p ON p.id = k.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id JOIN cad_produtos_lotes l ON l.id = k.lote_id JOIN cad_produtos_localizacoes lc ON lc.id = k.localizacao_id
         JOIN pcp_requisicao_itens i ON i.id = k.requisicao_item_id JOIN pcp_requisicoes r ON r.id = i.requisicao_id LEFT JOIN pcp_motivos mo ON mo.id = i.motivo_id AND k.tipo = 'devolucao' LEFT JOIN sys_usuarios us ON us.id = k.usuario_id LEFT JOIN pcp_operadores pe ON pe.id = k.operador_id
        WHERE ${onde} ORDER BY k.id`, [v]))[0] as any[]);
    const suas = await ler('i.requisicao_id = ?', q.id);
    const entregas = suas.filter((k) => k.tipo === 'requisicao').map((k) => k.id);
    const voltas = entregas.length ? await ler(
      "k.tipo = 'devolucao' AND k.movimentacao_id IN (SELECT m.id FROM pcp_consumos o JOIN est_estoque_movimentacoes m ON m.lote_id = o.lote_id AND m.referencia_tipo = 'pcp_devolucao' AND m.referencia_id = o.id WHERE o.id IN (?))", entregas) : [];
    return comNomes([...suas, ...voltas].sort((a, b) => a.id - b.id));
  }));

  r.post('/requisicoes/:id/separar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almox.atender');
    await gravar(s, (c) => separar(c, s, req.params.id));
  }));
  r.post('/requisicoes/:id/entregar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almox.atender');
    return gravar(s, (c) => entregar(c, s, req.params.id, req.body));
  }));
  r.post('/requisicoes/:id/devolver', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almox.atender');
    return gravar(s, (c) => devolver(c, s, req.params.id, req.body));
  }));
  r.post('/consumos/:id/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id, req.body));
  }));

  return r;
}
