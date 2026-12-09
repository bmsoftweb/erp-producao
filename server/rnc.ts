import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { q4 } from '../lib/estoque.js';
import { ATIVAS } from '../lib/ops.js';
import { abrir, atualizarSituacao } from './apontamentos.js';
import { aposApontar } from './baixas.js';
import { ligado } from './cadastro.js';
import { numero, obrigatorio, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { movimentar, posicao, transferir, travarProdutos } from './estoque.js';
import { criarEtiquetas, proximoNumero } from './numeracao.js';
import { loteDe } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes } from './requisicoes.js';
import type { SessionData } from './session.js';

/**
 * RNC: aberta → em análise (causa raiz, ação corretiva, responsável, prazo) → em tratamento (disposição decidida) → fechada. Disposições desta fase:
 * usar como está (libera o lote retido), refugo (a perda fica registrada no custo da RNC) e retrabalho (OP tipo retrabalho com as operações escolhidas).
 * O que a RNC segura na ordem está em retencoes() (server/inspecoes.ts): só segura enquanto a disposição está pendente.
 */

const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
export const DISPOSICOES = ['uso_como_esta', 'refugo', 'retrabalho'] as const;

/** Refugo apontado com motivo que gera RNC (terminal, escritório ou retorno): uma RNC por linha. `ids` = o apontamento de cada linha */
export async function rncDoRefugo(c: PoolConnection, s: SessionData, op: any, o: any, lidas: { variante_id: number | null; quantidade_refugo: number; motivo_id: number | null }[], ids: (number | null)[]) {
  const comMotivo = lidas.map((l, n) => ({ l, id: ids[n] ?? null })).filter(({ l }) => l.quantidade_refugo > 0 && l.motivo_id);
  if (!comMotivo.length) return [];
  const [motivos]: any = await c.query(
    'SELECT m.id, m.descricao FROM pcp_motivos m JOIN pcp_config g ON g.empresa_id = ? AND g.usa_qualidade = 1 WHERE m.id IN (?) AND m.gera_rnc = 1', [op.empresa_id, comMotivo.map(({ l }) => l.motivo_id)]);
  const [[f]]: any = await c.query('SELECT produto_id, variante_id FROM pcp_ofs WHERE id = ?', [o.of_id]);
  const abertas: number[] = [];
  for (const { l, id } of comMotivo) {
    const m = motivos.find((x: any) => x.id === l.motivo_id);
    if (!m) continue;
    const num = await proximoNumero(c, op.empresa_id, 'rnc');
    await c.query('INSERT INTO pcp_rnc SET ?', [{
      empresa_id: op.empresa_id, numero: num, origem: 'processo', op_id: op.id, of_operacao_id: o.id, apontamento_id: id, produto_id: f.produto_id, variante_id: l.variante_id ?? f.variante_id,
      quantidade: q4(l.quantidade_refugo), motivo_id: m.id, aberta_por: s.userId ?? null,
      descricao: `Refugo apontado na OP ${op.numero}, operação ${o.sequencia} — ${o.descricao}: ${br(l.quantidade_refugo)} (${m.descricao}).`,
    }]);
    abertas.push(num);
  }
  return abertas;
}

/** O que passou na última operação da OF principal entra no estoque, ligado ao último apontamento bom dela (inspeção aprovada, RNC usada como está) */
export async function darEntrada(c: PoolConnection, s: SessionData, op: any, estoque: any, operacao: number) {
  const r = await atualizarSituacao(c, op.id);
  const [[a]]: any = await c.query('SELECT id, operador_id, variante_id, quantidade_boa FROM pcp_apontamentos WHERE of_operacao_id = ? AND quantidade_boa > 0 AND estornado = 0 AND estorno_de_id IS NULL ORDER BY id DESC LIMIT 1', [operacao]);
  return a ? aposApontar(c, s, op, estoque, operacao, [{ id: a.id, operador_id: a.operador_id, variante_id: a.variante_id, boa: Number(a.quantidade_boa) }], r, []) : '';
}

const LISTA = `SELECT r.id, r.numero, r.origem, r.status, r.disposicao, r.quantidade, r.produto_id, r.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, r.descricao,
         r.causa_raiz, r.acao_corretiva, r.responsavel_id, COALESCE(NULLIF(re.nome, ''), re.login) AS responsavel, DATE_FORMAT(r.prazo, '%Y-%m-%d') AS prazo, COALESCE(r.prazo < CURDATE(), 0) AS atrasada, r.custo,
         DATE_FORMAT(r.criado_em, '%Y-%m-%d %H:%i') AS criado_em, DATE_FORMAT(r.fechada_em, '%Y-%m-%d %H:%i') AS fechada_em, COALESCE(NULLIF(ab.nome, ''), ab.login) AS aberta_por,
         r.op_id, o.numero AS op, o.status AS op_status, r.of_operacao_id, r.lote_id, lt.numero_lote AS lote, x.sequencia, x.descricao AS operacao, i.numero AS inspecao, m.descricao AS motivo,
         rt.id AS retrabalho_id, rt.numero AS retrabalho, rt.status AS retrabalho_status
    FROM pcp_rnc r JOIN cad_produtos p ON p.id = r.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_ops o ON o.id = r.op_id
    LEFT JOIN pcp_of_operacoes x ON x.id = r.of_operacao_id LEFT JOIN pcp_inspecoes i ON i.id = r.inspecao_id LEFT JOIN pcp_motivos m ON m.id = r.motivo_id LEFT JOIN cad_produtos_lotes lt ON lt.id = r.lote_id
    LEFT JOIN sys_usuarios re ON re.id = r.responsavel_id LEFT JOIN sys_usuarios ab ON ab.id = r.aberta_por
    LEFT JOIN pcp_ops rt ON rt.id = (SELECT MAX(z.id) FROM pcp_ops z WHERE z.rnc_id = r.id AND z.tipo = 'retrabalho')`;

async function rnc(empresa: number, id: unknown) {
  const [[r]]: any = await pool.query(`${LISTA} WHERE r.id = ? AND r.empresa_id = ?`, [idOuNull(id), empresa]);
  if (!r) falha('RNC não encontrada.', 404);
  // Operações que o retrabalho pode refazer: as da OF onde a não conformidade apareceu
  const [operacoes]: any = r.of_operacao_id ? await pool.query(
    `SELECT y.id, y.sequencia, y.etapa, y.descricao, y.tipo, ct.codigo AS centro, y.id = ? AS daqui FROM pcp_of_operacoes x JOIN pcp_of_operacoes y ON y.of_id = x.of_id
       LEFT JOIN pcp_centros_trabalho ct ON ct.id = y.centro_trabalho_id WHERE x.id = ? AND y.status <> 'cancelada' ORDER BY y.etapa, y.sequencia`, [r.of_operacao_id, r.of_operacao_id]) : [[]];
  const [movimentos]: any = await pool.query(
    `SELECT m.id, m.tipo, DATE_FORMAT(m.date_insert, '%Y-%m-%d %H:%i') AS quando, p.sku, p.nome AS produto, m.quantidade, m.custo_unitario, m.observacao, lo.codigo AS de, ld.codigo AS para
       FROM est_estoque_movimentacoes m JOIN cad_produtos p ON p.id = m.produto_id LEFT JOIN cad_produtos_localizacoes lo ON lo.id = m.localizacao_orig_id LEFT JOIN cad_produtos_localizacoes ld ON ld.id = m.localizacao_dest_id
      WHERE m.referencia_tipo = 'pcp_rnc' AND m.referencia_id = ? ORDER BY m.id`, [r.id]);
  return { ...(await comNomes([r]))[0], operacoes, movimentos, saldos: r.lote_id ? await saldosDoLote(pool, empresa, r.lote_id) : [], pode: PODE[r.origem] };
}

/** A RNC travada, conferida a filial e a situação */
async function travarRnc(c: PoolConnection, s: SessionData, id: unknown, situacoes: string[]) {
  const [[r]]: any = await c.query('SELECT * FROM pcp_rnc WHERE id = ? AND empresa_id = ? FOR UPDATE', [idOuNull(id), empresaDa(s)]);
  if (!r) falha('RNC não encontrada.', 404);
  if (!situacoes.includes(r.status)) falha(`A RNC ${r.numero} está ${r.status.replace('_', ' ')}: não dá para fazer isso agora.`, 409);
  return r;
}

async function analisar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const r = await travarRnc(c, s, id, ['aberta', 'em_analise', 'em_tratamento']);
  await c.query(`UPDATE pcp_rnc SET ?, status = IF(status = 'aberta', 'em_analise', status) WHERE id = ?`, [{
    causa_raiz: texto(b?.causa_raiz, 'Causa raiz', 5000), acao_corretiva: texto(b?.acao_corretiva, 'Ação corretiva', 5000),
    responsavel_id: await ligado(c, b?.responsavel_id, 'Responsável', 'sys_usuarios', 'grupo_id', grupoDa(s), r.responsavel_id),
    prazo: b?.prazo ? dataIso(b.prazo, 'Prazo') : null, custo: b?.custo === null || b?.custo === undefined || b?.custo === '' ? null : numero(b.custo, 'Custo', { casas: 2 }),
  }, r.id]);
}

/** OP de retrabalho, já liberada: uma OF com as operações escolhidas, sem material; o pronto entra no lote e pelo custo da ordem de origem */
async function criarRetrabalho(c: PoolConnection, s: SessionData, r: any, escolha: unknown) {
  const ids = [...new Set((Array.isArray(escolha) ? escolha : []).map(idOuNull).filter(Boolean))] as number[];
  if (!ids.length) falha('Escolha as operações do retrabalho.');
  const [[op]]: any = await c.query('SELECT * FROM pcp_ops WHERE id = ?', [r.op_id]);
  const [linhas]: any = await c.query(
    `SELECT y.*, f.ficha_id AS of_ficha, f.departamento_id AS of_departamento, f.quantidade AS of_quantidade FROM pcp_of_operacoes x JOIN pcp_of_operacoes y ON y.of_id = x.of_id JOIN pcp_ofs f ON f.id = y.of_id
      WHERE x.id = ? AND y.id IN (?) AND y.status <> 'cancelada' ORDER BY y.etapa, y.sequencia`, [r.of_operacao_id, ids]);
  if (linhas.length < ids.length) falha('Operação do retrabalho não encontrada nesta OF.');
  const q = Number(r.quantidade);
  const empresa = empresaDa(s);
  const num = await proximoNumero(c, empresa, 'op');
  const [[p]]: any = await c.query('SELECT controla_lote, COALESCE(u.sigla, \'UN\') AS unidade FROM cad_produtos x LEFT JOIN cad_produtos_unidades_medida u ON u.id = x.unidade_id WHERE x.id = ? FOR UPDATE', [r.produto_id]);
  // O lote é o da ordem de origem (mesmo número), para a rastreabilidade
  const lote = await loteDe(c, grupoDa(s), op, r.variante_id, !!Number(p.controla_lote), null, r.produto_id);
  const unit = r.produto_id === op.produto_id ? Number(op.custo_padrao_unit ?? 0) : 0;
  const [res]: any = await c.query("INSERT INTO pcp_ops SET ?, data_emissao = CURDATE(), status = 'liberada', liberada_em = NOW()", [{
    empresa_id: empresa, numero: num, tipo: 'retrabalho', origem: 'rnc', rnc_id: r.id, produto_id: r.produto_id, variante_id: r.variante_id, ficha_id: linhas[0].of_ficha, cliente_id: op.cliente_id,
    quantidade_planejada: q, unidade: String(p.unidade).slice(0, 6), prioridade: op.prioridade, entrega_prevista: op.entrega_prevista, lote_id: lote, localizacao_destino_id: op.localizacao_destino_id,
    custo_padrao_unit: unit, usuario_id: s.userId ?? null, observacoes: `Retrabalho da RNC ${r.numero} (OP ${op.numero}).`,
  }]);
  const [rf]: any = await c.query("INSERT INTO pcp_ofs SET ?, status = 'liberada'", [{ op_id: res.insertId, sequencia: 1, nivel: 0, produto_id: r.produto_id, variante_id: r.variante_id, ficha_id: linhas[0].of_ficha, departamento_id: linhas[0].of_departamento, quantidade: q }]);
  const etiquetas: Parameters<typeof criarEtiquetas>[2] = [['op', res.insertId], ['of', rf.insertId]];
  const primeira = linhas[0].etapa;
  for (const y of linhas) {
    const parte = Number(y.quantidade_prevista) > 0 ? q / Number(y.quantidade_prevista) : 1;
    const [ro]: any = await c.query('INSERT INTO pcp_of_operacoes SET ?', [{
      of_id: rf.insertId, ficha_operacao_id: y.ficha_operacao_id, sequencia: y.sequencia, etapa: y.etapa, descricao: y.descricao, tipo: y.tipo, centro_trabalho_id: y.centro_trabalho_id, fornecedor_id: y.fornecedor_id,
      quantidade_prevista: q, setup_previsto_min: y.setup_previsto_min, tempo_previsto_min: Math.round(Number(y.tempo_previsto_min) * parte * 100) / 100, inspecao: y.inspecao, plano_inspecao_id: y.plano_inspecao_id,
      status: y.etapa === primeira ? 'liberada' : 'aguardando',
    }]);
    etiquetas.push(['operacao', ro.insertId]);
  }
  await criarEtiquetas(c, empresa, etiquetas);
  await c.query('INSERT INTO pcp_op_custos SET ?', [{ op_id: res.insertId, elemento: 'material', valor_padrao: Math.round(unit * q * 100) / 100 }]);
  return num;
}

const DA_FABRICA = ['inspecao', 'processo'];
const PODE: Record<string, readonly string[]> = {
  inspecao: ['uso_como_esta', 'refugo', 'retrabalho', 'reclassificar'], processo: ['refugo', 'retrabalho', 'reclassificar'],
  recebimento: ['uso_como_esta', 'refugo', 'devolver_fornecedor', 'reclassificar'], cliente: ['uso_como_esta', 'refugo', 'reclassificar'], auditoria: ['uso_como_esta', 'refugo', 'devolver_fornecedor', 'reclassificar'],
};

/** Saldo do lote da RNC por localização da filial: de onde sai a devolução, o refugo e a reclassificação */
async function saldosDoLote(c: Pick<PoolConnection, 'query'>, empresa: number, lote: number) {
  const [l]: any = await c.query(
    `SELECT lc.id, lc.codigo, lc.descricao, s.quantidade, s.reservado FROM est_estoque_saldo s JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE s.lote_id = ? AND lc.empresa_id = ? AND lc.tipo <> 'virtual' AND s.quantidade > 0 ORDER BY s.quantidade DESC`, [lote, empresa]);
  return l;
}

/** Produto e variante de destino da reclassificação (segunda linha), conferidos no grupo */
async function destinoDe(c: PoolConnection, s: SessionData, r: any, b: any) {
  const produto = idOuNull(b?.produto_id) ?? falha('Escolha o produto em que as peças viram.');
  const variante = idOuNull(b?.variante_id);
  const [[p]]: any = await c.query('SELECT p.id, p.nome, p.controla_lote, (SELECT COUNT(*) FROM cad_produtos_variantes v WHERE v.produto_id = p.id AND v.ativo = 1) AS variantes FROM cad_produtos p WHERE p.id = ? AND p.grupo_id = ?', [produto, grupoDa(s)]);
  if (!p) falha('Produto de destino não encontrado.', 404);
  if (variante) {
    const [[v]]: any = await c.query('SELECT 1 FROM cad_produtos_variantes WHERE id = ? AND produto_id = ? AND ativo = 1', [variante, produto]);
    if (!v) falha('A variante não é do produto de destino ou está inativa.');
  } else if (Number(p.variantes)) falha('Escolha a variante do produto de destino.');
  if (produto === r.produto_id && (variante ?? 0) === (r.variante_id ?? 0)) falha('O destino é o mesmo produto e variante: escolha outro.');
  return { produto, variante, controla: !!Number(p.controla_lote), nome: p.nome };
}

/** Lote do destino com o número do lote de origem (o código não se repete entre produtos: leva a RNC) */
async function loteReclassificado(c: PoolConnection, s: SessionData, r: any, lote: any, d: { produto: number; variante: number | null; controla: boolean }) {
  const num = d.controla ? `${lote.numero_lote}-RNC${r.empresa_id}-${r.numero}` : '0';
  const [[ja]]: any = await c.query('SELECT id FROM cad_produtos_lotes WHERE produto_id = ? AND COALESCE(variante_id, 0) = ? AND numero_lote = ? ORDER BY id LIMIT 1 FOR UPDATE', [d.produto, d.variante ?? 0, num]);
  if (ja) return ja.id;
  const [res]: any = await c.query('INSERT INTO cad_produtos_lotes SET ?', [{ grupo_id: grupoDa(s), codigo: num, numero_lote: num, produto_id: d.produto, variante_id: d.variante, ...(d.controla ? { data_validade: lote.data_validade, observacao: `Reclassificado na RNC ${r.numero}` } : {}) }]);
  return res.insertId;
}

/** Disposição da RNC de lote em estoque: as peças saem da localização escolhida */
async function disporEstoque(c: PoolConnection, s: SessionData, r: any, disposicao: string, b: any) {
  if (disposicao === 'uso_como_esta') return { custo: r.custo, aviso: 'Liberado: o lote continua onde está.' };
  const empresa = empresaDa(s);
  const q = Number(r.quantidade);
  const destino = disposicao === 'reclassificar' ? await destinoDe(c, s, r, b) : null;
  await travarProdutos(c, [r.produto_id, ...(destino ? [destino.produto] : [])]);
  const [[lote]]: any = await c.query('SELECT id, numero_lote, data_validade FROM cad_produtos_lotes WHERE id = ?', [r.lote_id]);
  const local = idOuNull(b?.localizacao_id) ?? falha('Escolha de que localização as peças saem.');
  if (!(await saldosDoLote(c, empresa, r.lote_id)).some((x: any) => x.id === local)) falha('O lote não tem saldo nessa localização.');
  const [[p]]: any = await c.query('SELECT sku, nome FROM cad_produtos WHERE id = ?', [r.produto_id]);
  const base = { empresa, produto: r.produto_id, variante: r.variante_id, lote: r.lote_id, localizacao: local, quantidade: q, referencia: ['pcp_rnc', r.id] as [string, number], usuario: s.userName ?? '', nome: `${p.sku} ${p.nome}` };
  if (disposicao === 'refugo') {
    const cfg = await configDa(empresa);
    const [[ref]]: any = await c.query("SELECT id, codigo FROM cad_produtos_localizacoes WHERE id = ? AND empresa_id = ? AND ativo = 1 AND tipo <> 'virtual'", [cfg.localizacao_refugo_id, empresa]);
    if (!ref) falha('Configure a localização de refugo da filial (Configuração › Estoque).');
    if (ref.id === local) falha('O lote já está na localização de refugo.');
    const m = await transferir(c, { ...base, destino: ref.id, observacao: `Refugo — RNC ${r.numero}` });
    return { custo: r.custo ?? Math.round(m.custo * q * 100) / 100, aviso: `${br(q)} levados para a localização de refugo (${ref.codigo}).` };
  }
  if (disposicao === 'devolver_fornecedor') {
    const fornecedor = await ligado(c, b?.fornecedor_id, 'Fornecedor', 'cad_pessoas', 'grupo_id', grupoDa(s), null) ?? falha('Escolha o fornecedor.');
    const [[pe]]: any = await c.query("SELECT COALESCE(NULLIF(nome_fantasia, ''), nome) AS nome FROM cad_pessoas WHERE id = ?", [fornecedor]);
    const m = await movimentar(c, { ...base, tipo: 'saida', custo: null, observacao: `Devolução ao fornecedor ${pe.nome} — RNC ${r.numero}`.slice(0, 255) });
    return { custo: r.custo, aviso: `${br(q)} devolvidos a ${pe.nome} (${(m.custo * q).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} pelo custo médio). A NF-e de devolução ainda é feita fora.` };
  }
  // Reclassificar: sai pelo médio e entra no produto novo com o mesmo valor, na mesma localização
  const m = await movimentar(c, { ...base, tipo: 'producao_saida', custo: null, observacao: `Reclassificado — RNC ${r.numero}` });
  const d = destino!;
  const [[pd]]: any = await c.query('SELECT sku, nome FROM cad_produtos WHERE id = ?', [d.produto]);
  await movimentar(c, { ...base, produto: d.produto, variante: d.variante, lote: await loteReclassificado(c, s, r, lote, d), tipo: 'producao_entrada', custo: m.custo, nome: `${pd.sku} ${pd.nome}`, observacao: `Reclassificado de ${p.sku} — RNC ${r.numero}` });
  return { custo: r.custo, aviso: `${br(q)} reclassificados como ${pd.sku} ${pd.nome}.` };
}

/** Reclassificar a peça da fábrica: entra no estoque como o produto novo, pelo custo padrão da ordem (ou o médio, se a RNC é de um subconjunto) */
async function reclassificarDaFabrica(c: PoolConnection, s: SessionData, r: any, b: any) {
  const empresa = empresaDa(s);
  const d = await destinoDe(c, s, r, b);
  await travarProdutos(c, [r.produto_id, d.produto]);
  const [[op]]: any = await c.query('SELECT * FROM pcp_ops WHERE id = ?', [r.op_id]);
  const cfg = await configDa(empresa);
  const [[local]]: any = await c.query("SELECT id FROM cad_produtos_localizacoes WHERE id = ? AND empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros')", [op.localizacao_destino_id ?? cfg.localizacao_acabado_id, empresa]);
  if (!local) falha('A ordem está sem destino e a filial sem localização do acabado: configure antes.');
  const unit = r.produto_id === op.produto_id ? Number(op.custo_padrao_unit ?? 0) : (await posicao(c, empresa, r.produto_id, r.variante_id, 0)).medio;
  const lote = await loteDe(c, grupoDa(s), op, d.variante, d.controla, null, d.produto);
  const [[pd]]: any = await c.query('SELECT sku, nome FROM cad_produtos WHERE id = ?', [d.produto]);
  await movimentar(c, {
    empresa, tipo: 'producao_entrada', produto: d.produto, variante: d.variante, lote, localizacao: local.id, quantidade: Number(r.quantidade), custo: unit, referencia: ['pcp_rnc', r.id], usuario: s.userName ?? '',
    observacao: `Reclassificado da OP ${op.numero} — RNC ${r.numero}`, nome: `${pd.sku} ${pd.nome}`,
  });
  return `${br(Number(r.quantidade))} entraram no estoque como ${pd.sku} ${pd.nome}.`;
}

async function dispor(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const disposicao = opcao(b?.disposicao, [...DISPOSICOES, 'devolver_fornecedor', 'reclassificar'] as const, 'Disposição');
  // A ordem primeiro (mesma ordem de travas do apontamento), depois a RNC
  const [[de]]: any = await c.query('SELECT r.of_operacao_id, r.origem, o.status FROM pcp_rnc r LEFT JOIN pcp_ops o ON o.id = r.op_id WHERE r.id = ? AND r.empresa_id = ?', [idOuNull(id), empresaDa(s)]);
  if (!de) falha('RNC não encontrada.', 404);
  const fabrica = DA_FABRICA.includes(de.origem);
  const viva = fabrica && de.of_operacao_id && ATIVAS.includes(de.status);
  const aberta = viva ? await abrir(c, s, de.of_operacao_id, { estoque: true }) : null;
  const r = await travarRnc(c, s, id, ['aberta', 'em_analise']);
  if (r.disposicao !== 'pendente') falha('A disposição já foi decidida.', 409);
  if (!PODE[r.origem].includes(disposicao)) {
    falha(disposicao === 'uso_como_esta' ? 'Usar como está não vale para a peça apontada como refugo: ela não volta a ser boa.'
      : disposicao === 'retrabalho' ? 'O retrabalho é da peça da fábrica: o lote em estoque não tem roteiro.'
      : 'Devolver ao fornecedor vale para material comprado em estoque: abra a RNC do lote (Nova RNC).');
  }
  if (disposicao === 'retrabalho' && !r.of_operacao_id) falha('Esta RNC não é de uma operação: não há roteiro para o retrabalho.');

  let aviso = '';
  let custo = r.custo;
  if (!fabrica) ({ custo, aviso } = await disporEstoque(c, s, r, disposicao, b));
  else {
    if (disposicao === 'refugo' && r.custo === null && r.op_id) custo = Math.round(Number(((await c.query('SELECT custo_padrao_unit FROM pcp_ops WHERE id = ?', [r.op_id])) as any)[0][0]?.custo_padrao_unit ?? 0) * Number(r.quantidade) * 100) / 100;
    if (disposicao === 'retrabalho') aviso = `OP de retrabalho ${await criarRetrabalho(c, s, r, b?.operacoes)} liberada.`;
    if (disposicao === 'reclassificar') aviso = await reclassificarDaFabrica(c, s, r, b);
  }
  await c.query("UPDATE pcp_rnc SET disposicao = ?, status = 'em_tratamento', custo = ? WHERE id = ?", [disposicao, custo, r.id]);
  // Decidida a disposição, a ordem de origem deixa de esperar: o usado como está segue (e entra, na última operação); o resto sai dela
  if (aberta) {
    const entrou = disposicao === 'uso_como_esta' ? await darEntrada(c, s, aberta.op, aberta.estoque, de.of_operacao_id) : (await atualizarSituacao(c, aberta.op.id), '');
    aviso = [disposicao === 'uso_como_esta' ? `${br(Number(r.quantidade))} liberados na OP ${aberta.op.numero}.` : disposicao === 'refugo' ? `Perda de ${br(Number(r.quantidade))} registrada.` : '', aviso, entrou].filter(Boolean).join(' ');
  }
  return { aviso };
}

/** RNC aberta à mão, de um lote em estoque na filial: recebimento (com o fornecedor), cliente ou auditoria */
async function criarManual(c: PoolConnection, s: SessionData, b: any) {
  const empresa = empresaDa(s);
  const origem = opcao(b?.origem, ['recebimento', 'cliente', 'auditoria'] as const, 'Origem');
  const lote = idOuNull(b?.lote_id) ?? falha('Escolha o lote.');
  const [[l]]: any = await c.query('SELECT l.id, l.produto_id, l.variante_id, l.numero_lote FROM cad_produtos_lotes l JOIN cad_produtos p ON p.id = l.produto_id WHERE l.id = ? AND p.grupo_id = ?', [lote, grupoDa(s)]);
  if (!l) falha('Lote não encontrado.', 404);
  const quantidade = numero(b?.quantidade, 'Quantidade', { casas: 4, max: 99999999 }) || falha('Informe a quantidade.');
  const saldo = (await saldosDoLote(c, empresa, lote)).reduce((t: number, x: any) => t + Number(x.quantidade), 0);
  if (quantidade > saldo + 0.00005) falha(`O lote ${l.numero_lote} tem ${br(saldo)} nesta filial.`);
  const motivo = await ligado(c, b?.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo IN ('nao_conformidade', 'refugo')");
  const fornecedor = origem === 'recebimento' ? await ligado(c, b?.fornecedor_id, 'Fornecedor', 'cad_pessoas', 'grupo_id', grupoDa(s), null) : null;
  const [[pe]]: any = fornecedor ? await c.query("SELECT COALESCE(NULLIF(nome_fantasia, ''), nome) AS nome FROM cad_pessoas WHERE id = ?", [fornecedor]) : [[null]];
  const descricao = obrigatorio(b?.descricao, 'Descrição', 4000);
  const num = await proximoNumero(c, empresa, 'rnc');
  const [res]: any = await c.query('INSERT INTO pcp_rnc SET ?', [{
    empresa_id: empresa, numero: num, origem, produto_id: l.produto_id, variante_id: l.variante_id, lote_id: l.id, quantidade, motivo_id: motivo, aberta_por: s.userId ?? null,
    descricao: pe ? `${descricao}\nFornecedor: ${pe.nome}.` : descricao,
  }]);
  return { id: res.insertId, numero: num };
}

async function fechar(c: PoolConnection, s: SessionData, id: unknown) {
  const r = await travarRnc(c, s, id, ['em_tratamento']);
  if (!r.causa_raiz) falha('Registre a causa raiz antes de fechar.');
  const [[rt]]: any = await c.query("SELECT numero, status FROM pcp_ops WHERE rnc_id = ? AND tipo = 'retrabalho' AND status NOT IN ('concluida', 'encerrada', 'cancelada') LIMIT 1", [r.id]);
  if (rt) falha(`A OP de retrabalho ${rt.numero} ainda não terminou.`, 409);
  await c.query("UPDATE pcp_rnc SET status = 'fechada', fechada_em = NOW() WHERE id = ?", [r.id]);
}

/** Só a aberta por engano, sem disposição. A da inspeção não: o lote foi reprovado, e é a disposição que decide o destino dele */
async function cancelar(c: PoolConnection, s: SessionData, id: unknown) {
  const r = await travarRnc(c, s, id, ['aberta', 'em_analise']);
  if (r.origem === 'inspecao') falha('A RNC da inspeção não é cancelada: decida a disposição do lote (usar como está, refugo ou retrabalho).', 409);
  await c.query("UPDATE pcp_rnc SET status = 'cancelada', fechada_em = NOW() WHERE id = ?", [r.id]);
}

export function createRncRouter() {
  const r = Router();
  r.get('/rnc', rota((req, _res, s) => pool.query(`${LISTA} WHERE r.empresa_id = ? ${req.query.todas ? "AND (r.status NOT IN ('fechada', 'cancelada') OR r.criado_em >= CURDATE() - INTERVAL 365 DAY)" : "AND r.status NOT IN ('fechada', 'cancelada')"} ORDER BY r.numero DESC LIMIT 2000`, [empresaDa(s)])
    .then(([l]: any) => comNomes(l))));
  r.post('/rnc', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.qualidade');
    return gravar(s, (c) => criarManual(c, s, req.body));
  }));
  /** Lotes do produto com saldo na filial, para a Nova RNC */
  r.get('/rnc-lotes', rota(async (req, _res, s) => (await pool.query(
    `SELECT l.id, l.numero_lote, DATE_FORMAT(l.data_validade, '%Y-%m-%d') AS validade, SUM(sl.quantidade) AS saldo FROM cad_produtos_lotes l JOIN est_estoque_saldo sl ON sl.lote_id = l.id
       JOIN cad_produtos_localizacoes lc ON lc.id = sl.localizacao_id AND lc.empresa_id = ? AND lc.tipo <> 'virtual' JOIN cad_produtos p ON p.id = l.produto_id AND p.grupo_id = ?
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? GROUP BY l.id HAVING saldo > 0 ORDER BY l.data_validade IS NULL, l.data_validade, l.id`,
    [empresaDa(s), grupoDa(s), idOuNull(req.query.produto), idOuNull(req.query.variante) ?? 0]))[0]));
  r.get('/rnc/:id', rota((req, _res, s) => rnc(empresaDa(s), req.params.id)));
  const acao = (fn: (c: PoolConnection, s: SessionData, id: unknown, b: any) => Promise<unknown>) => rota(async (req, _res, s) => {
    await exigir(s, 'pcp.qualidade');
    const x: any = await gravar(s, (c) => fn(c, s, req.params.id, req.body));
    return { ...(x ?? {}), rnc: await rnc(empresaDa(s), req.params.id) };
  });
  r.put('/rnc/:id', acao(analisar));
  r.post('/rnc/:id/dispor', acao(dispor));
  r.post('/rnc/:id/fechar', acao(fechar));
  r.post('/rnc/:id/cancelar', acao(cancelar));
  return r;
}
