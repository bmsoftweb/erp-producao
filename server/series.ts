import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { mesmoLote, q4 } from '../lib/estoque.js';
import { numero, obrigatorio } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { ATIVAS, nomeDe } from './entregas.js';
import type { Db } from './explosao.js';
import { falha, idOuNull, rota } from './http.js';
import { criarEtiquetas, proximoNumero } from './numeracao.js';
import { gradeDe, travar } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes } from './requisicoes.js';
import type { SessionData } from './session.js';

/**
 * Números de série: um por unidade do produto com `controla_serie`, na filial com `usa_numero_serie`.
 * reservado = tem número, mas ainda não entrou no estoque (gerado antes na OP, ou a entrada foi estornada); produzido = entrou; expedido = ligado ao item da venda;
 * sucateado = a OP foi cancelada. As que estão `reservado` só mudam com a ordem travada; as outras, com a linha da série travada, sempre pelo id: FOR UPDATE por outro índice
 * trava também os vizinhos, e duas fábricas lendo ao mesmo tempo se prendem uma na outra.
 */

export async function comSerie(c: Db, empresa: number, produto: number): Promise<boolean> {
  if (!Number((await configDa(empresa)).usa_numero_serie)) return false;
  const [[i]]: any = await c.query('SELECT controla_serie FROM pcp_itens WHERE produto_id = ?', [produto]);
  return !!Number(i?.controla_serie);
}

/** Cria os números (e o código de leitura de cada um). A filial entra no número: o cliente pode comprar de duas */
async function gerar(c: PoolConnection, op: any, variante: number | null, n: number) {
  if (n <= 0) return;
  const ultimo = await proximoNumero(c, op.empresa_id, 'serie', n);
  const numeros = Array.from({ length: n }, (_, i) => `${op.empresa_id}-${String(ultimo - n + 1 + i).padStart(6, '0')}`);
  await c.query('INSERT INTO pcp_series (empresa_id, produto_id, variante_id, numero_serie, op_id, ficha_id) VALUES ?', [numeros.map((x) => [op.empresa_id, op.produto_id, variante, x, op.id, op.ficha_id])]);
  const [l]: any = await c.query('SELECT id FROM pcp_series WHERE empresa_id = ? AND produto_id = ? AND numero_serie IN (?)', [op.empresa_id, op.produto_id, numeros]);
  await criarEtiquetas(c, op.empresa_id, l.map((x: any) => ['serie', x.id]));
}

/** A entrada usa os números que a ordem já tem, do menor para o maior, e cria os que faltarem */
export async function produzir(c: PoolConnection, op: any, variante: number | null, producao: number, quantidade: number) {
  if (!(await comSerie(c, op.empresa_id, op.produto_id))) return;
  if (!Number.isInteger(quantidade)) falha('O produto tem número de série: a entrada é em unidades inteiras.');
  const livres = async (): Promise<any[]> => ((await c.query("SELECT id FROM pcp_series WHERE op_id = ? AND variante_id <=> ? AND status = 'reservado' ORDER BY id LIMIT ?", [op.id, variante, quantidade]))[0] as any[]);
  const tem = (await livres()).length;
  await gerar(c, op, variante, quantidade - tem);
  await c.query("UPDATE pcp_series SET status = 'produzido', producao_id = ? WHERE id IN (?)", [producao, (await livres()).map((x) => x.id)]);
}

/** Estorno da entrada: o número continua na ordem (a placa pode já estar na máquina), com os componentes anotados, e volta na próxima entrada */
export async function desfazerSeries(c: PoolConnection, producao: number) {
  const [ids]: any = await c.query('SELECT id FROM pcp_series WHERE producao_id = ?', [producao]);
  if (!ids.length) return;
  const [l]: any = await c.query('SELECT id, numero_serie, status FROM pcp_series WHERE id IN (?) ORDER BY id FOR UPDATE', [ids.map((x: any) => x.id)]);
  const saiu = l.find((x: any) => x.status === 'expedido');
  if (saiu) falha(`Não dá para estornar: a série ${saiu.numero_serie} está ligada a uma venda. Desligue em Rastreabilidade antes.`, 409);
  const [[montada]]: any = await c.query('SELECT serie_componente_id AS id FROM pcp_serie_componentes WHERE serie_componente_id IN (?) LIMIT 1 FOR UPDATE', [l.map((x: any) => x.id)]);
  if (montada) falha(`Não dá para estornar: a série ${l.find((x: any) => x.id === montada.id).numero_serie} está montada em outro produto.`, 409);
  await c.query("UPDATE pcp_series SET status = 'reservado', producao_id = NULL WHERE id IN (?)", [ids.map((x: any) => x.id)]);
}

/** Ordem cancelada: os números não são reaproveitados, e o que foi anotado neles fica livre */
export async function inutilizar(c: PoolConnection, op: number) {
  await c.query("UPDATE pcp_etiquetas SET ativo = 0 WHERE tipo = 'serie' AND referencia_id IN (SELECT id FROM pcp_series WHERE op_id = ?)", [op]);
  await c.query('DELETE x FROM pcp_serie_componentes x JOIN pcp_series s ON s.id = x.serie_id WHERE s.op_id = ?', [op]);
  await c.query("UPDATE pcp_series SET status = 'sucateado' WHERE op_id = ?", [op]);
}

// ------------------------------------------------------------------------------------------------ consulta

export const NOTA = "COALESCE(CONCAT('NF ', n.numero), CONCAT('Venda ', v.numero))";
/** Séries da filial. `filtro` é SQL fixo do código */
export async function seriesDe(c: Db, filtro: string, p: unknown[]): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT s.id, s.numero_serie, s.status, s.produto_id, s.variante_id, s.op_id, p.sku, p.nome AS produto, o.numero AS op, o.status AS op_status, f.revisao, lt.numero_lote AS lote, s.venda_item_id, ${NOTA} AS nota, v.status AS venda_status, pe.nome AS cliente,
            DATE_FORMAT(pr.registrado_em, '%Y-%m-%d') AS produzido_em, DATE_FORMAT(v.data_emissao, '%Y-%m-%d') AS vendido_em, m.serie_id AS montada_em_id, ms.numero_serie AS montada_em, mp.nome AS montada_produto,
            (SELECT COUNT(*) FROM pcp_serie_componentes x WHERE x.serie_id = s.id) AS componentes
       FROM pcp_series s JOIN cad_produtos p ON p.id = s.produto_id JOIN pcp_ops o ON o.id = s.op_id LEFT JOIN pcp_fichas f ON f.id = s.ficha_id LEFT JOIN pcp_producoes pr ON pr.id = s.producao_id LEFT JOIN cad_produtos_lotes lt ON lt.id = pr.lote_id
       LEFT JOIN ven_venda_itens vi ON vi.id = s.venda_item_id LEFT JOIN ven_vendas v ON v.id = vi.venda_id LEFT JOIN nfe_documentos n ON n.id = v.nfe_documento_id LEFT JOIN cad_pessoas pe ON pe.id = v.pessoa_id
       LEFT JOIN pcp_serie_componentes m ON m.serie_componente_id = s.id LEFT JOIN pcp_series ms ON ms.id = m.serie_id LEFT JOIN cad_produtos mp ON mp.id = ms.produto_id WHERE ${filtro}`, p);
  return comNomes(l);
}

/** O que a ordem usa por unidade de cada produto (as variantes do mesmo produto somadas) */
async function porUnidade(c: Db, op: number): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT m.produto_id, p.sku, p.nome AS produto, p.controla_lote, COALESCE(i.controla_serie, 0) AS controla_serie, SUM(m.quantidade_prevista) / o.quantidade_planejada AS quantidade
       FROM pcp_op_materiais m JOIN pcp_ops o ON o.id = m.op_id JOIN cad_produtos p ON p.id = m.produto_id LEFT JOIN pcp_itens i ON i.produto_id = m.produto_id WHERE m.op_id = ? GROUP BY m.produto_id, p.sku, p.nome, p.controla_lote, i.controla_serie, o.quantidade_planejada`, [op]);
  return l;
}

/** Uma série com o que foi montado nela, o que falta anotar e o histórico: para o escritório e o terminal */
export async function serieDe(empresa: number, id: unknown) {
  const [s] = await seriesDe(pool, 's.id = ? AND s.empresa_id = ?', [idOuNull(id), empresa]);
  if (!s) falha('Número de série não encontrado.', 404);
  const [componentes]: any = await pool.query(
    `SELECT x.id, x.produto_id, COALESCE(l.variante_id, f.variante_id) AS variante_id, p.sku, p.nome AS produto, x.serie_componente_id, f.numero_serie, l.numero_lote FROM pcp_serie_componentes x JOIN cad_produtos p ON p.id = x.produto_id
       LEFT JOIN cad_produtos_lotes l ON l.id = x.lote_id LEFT JOIN pcp_series f ON f.id = x.serie_componente_id WHERE x.serie_id = ? ORDER BY x.id`, [s.id]);
  // Quem tem número de série é sempre anotado; o lote só quando se quer saber qual unidade levou qual
  const faltam = (await porUnidade(pool, s.op_id)).filter((m) => Number(m.controla_serie)).map((m) => ({ sku: m.sku, produto: m.produto, falta: Math.ceil(q4(Number(m.quantidade))) - componentes.filter((x: any) => x.produto_id === m.produto_id).length })).filter((m) => m.falta > 0);
  const [operacoes]: any = await pool.query(
    `SELECT CONCAT(x.sequencia, ' ', x.descricao) AS operacao, DATE_FORMAT(MIN(a.inicio), '%d/%m/%Y') AS de, DATE_FORMAT(MAX(a.fim), '%d/%m/%Y') AS ate, GROUP_CONCAT(DISTINCT pe.nome ORDER BY pe.nome SEPARATOR ', ') AS pessoas
       FROM pcp_apontamentos a JOIN pcp_of_operacoes x ON x.id = a.of_operacao_id JOIN pcp_ofs f ON f.id = x.of_id LEFT JOIN pcp_operadores pe ON pe.id = a.operador_id
      WHERE a.op_id = ? AND a.estornado = 0 AND a.estorno_de_id IS NULL AND a.tipo_tempo <> 'parada' GROUP BY x.id, x.sequencia, x.descricao, f.sequencia ORDER BY f.sequencia DESC, x.sequencia`, [s.op_id]);
  return { ...s, componentes: await comNomes(componentes), faltam, operacoes };
}

// ------------------------------------------------------------------------------------------------ montagem

const travarSerie = async (c: PoolConnection, empresa: number, id: unknown): Promise<any> => {
  const [[s]]: any = await c.query('SELECT * FROM pcp_series WHERE id = ? AND empresa_id = ? FOR UPDATE', [idOuNull(id), empresa]);
  return s ?? falha('Número de série não encontrado.', 404);
};

/** Anota na série o subconjunto (pelo número de série) ou o lote lido. Só o que a ordem dela usa */
export async function montar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const lido = obrigatorio(b?.codigo, 'Código do componente', 100);
  const serie = await travarSerie(c, empresa, id);
  if (!['reservado', 'produzido'].includes(serie.status)) falha(serie.status === 'expedido' ? 'A série já foi vendida: não dá para mudar o que foi montado.' : 'A série foi inutilizada com a ordem.', 409);
  const usa = await porUnidade(pool, serie.op_id);
  if (!usa.length) falha('A ordem não tem materiais.');
  const produtos = usa.map((m) => m.produto_id);

  // Acha por fora e trava pelo id; as leituras sem trava desta transação só começam depois das duas travas
  const [[achada]]: any = await pool.query(
    `SELECT f.id FROM pcp_series f WHERE f.empresa_id = ? AND (f.numero_serie = ? OR f.id = (SELECT e.referencia_id FROM pcp_etiquetas e WHERE e.empresa_id = ? AND e.codigo = ? AND e.tipo = 'serie')) ORDER BY f.produto_id IN (?) DESC, f.id LIMIT 1`, [empresa, lido, empresa, lido, produtos]);
  if (achada) {
    const filha = await travarSerie(c, empresa, achada.id);
    if (!produtos.includes(filha.produto_id)) falha(`A série ${filha.numero_serie} não é de um componente desta ordem.`);
    const [[mat]]: any = await pool.query('SELECT 1 AS ok FROM pcp_op_materiais WHERE op_id = ? AND produto_id = ? AND variante_id <=> ? LIMIT 1', [serie.op_id, filha.produto_id, filha.variante_id]);
    if (!mat) falha(`A série ${filha.numero_serie} é de outra variante do componente.`);
    const [[ja]]: any = await c.query('SELECT p.numero_serie, p.id FROM pcp_serie_componentes x JOIN pcp_series p ON p.id = x.serie_id WHERE x.serie_componente_id = ? LIMIT 1', [filha.id]);
    if (ja) falha(ja.id === serie.id ? 'Este componente já está anotado.' : `A série ${filha.numero_serie} já está montada na ${ja.numero_serie}.`, 409);
    if (filha.status !== 'produzido') falha(`A série ${filha.numero_serie} ${filha.status === 'expedido' ? 'já foi vendida' : 'ainda não entrou no estoque'}.`, 409);
    await c.query('INSERT INTO pcp_serie_componentes SET ?', [{ serie_id: serie.id, produto_id: filha.produto_id, serie_componente_id: filha.id, quantidade: 1 }]);
    return;
  }

  const [lotes]: any = await c.query('SELECT l.id, l.produto_id, l.numero_lote, l.codigo FROM cad_produtos_lotes l WHERE l.grupo_id = ? AND l.produto_id IN (?) AND (l.numero_lote = ? OR l.codigo = ?)', [grupoDa(s), produtos, lido, lido]);
  const validos = lotes.filter((l: any) => Number(usa.find((m) => m.produto_id === l.produto_id).controla_lote) && l.numero_lote !== '0' && (mesmoLote(lido, l.numero_lote) || mesmoLote(lido, l.codigo ?? '')));
  if (!validos.length) falha(`O código ${lido} não é de série nem de lote de um componente desta ordem.`, 404);
  // O mesmo número de lote pode existir em dois materiais: vale o que a ordem usou
  const [usados]: any = validos.length > 1 ? await c.query('SELECT DISTINCT lote_id FROM pcp_consumos WHERE op_id = ? AND estornado = 0 AND lote_id IN (?)', [serie.op_id, validos.map((l: any) => l.id)]) : [[]];
  const certos = usados.length ? validos.filter((l: any) => usados.some((x: any) => x.lote_id === l.id)) : validos;
  if (certos.length > 1) falha(`O lote ${lido} existe em mais de um material desta ordem: leia o código de barras do lote.`, 409);
  const [lote] = certos;
  const m = usa.find((x) => x.produto_id === lote.produto_id);
  if (Number(m.controla_serie) && Number((await configDa(empresa)).usa_numero_serie)) falha(`${nomeDe(m)} tem número de série: leia o número, não o lote.`);
  const [anotados]: any = await c.query('SELECT lote_id, quantidade FROM pcp_serie_componentes WHERE serie_id = ? AND produto_id = ?', [serie.id, lote.produto_id]);
  if (anotados.some((x: any) => x.lote_id === lote.id)) falha('Este lote já está anotado.', 409);
  // Quanto saiu de cada lote não é perguntado: o primeiro leva o previsto por unidade, e o segundo (0) diz só que também foi usado
  await c.query('INSERT INTO pcp_serie_componentes SET ?', [{ serie_id: serie.id, produto_id: lote.produto_id, lote_id: lote.id, quantidade: Math.max(0, Number(m.quantidade) - anotados.reduce((t: number, x: any) => t + Number(x.quantidade), 0)) }]);
}

async function desmontar(c: PoolConnection, s: SessionData, id: unknown, componente: unknown) {
  const serie = await travarSerie(c, empresaDa(s), id);
  if (serie.status === 'expedido') falha('A série já foi vendida: não dá para mudar o que foi montado.', 409);
  const [r]: any = await c.query('DELETE FROM pcp_serie_componentes WHERE id = ? AND serie_id = ?', [idOuNull(componente), serie.id]);
  if (!r.affectedRows) falha('Componente não encontrado.', 404);
}

// ------------------------------------------------------------------------------------------------ venda

/** Itens de venda com nota, do mesmo produto, que ainda têm unidade sem número */
const vendasPara = async (c: Db, serie: any, item: number | null = null): Promise<any[]> =>
  ((await c.query(
    `SELECT vi.id, ${NOTA} AS nota, DATE_FORMAT(v.data_emissao, '%Y-%m-%d') AS data_emissao, pe.nome AS cliente, vi.quantidade, (SELECT COUNT(*) FROM pcp_series x WHERE x.venda_item_id = vi.id) AS ligadas
       FROM ven_venda_itens vi JOIN ven_vendas v ON v.id = vi.venda_id LEFT JOIN nfe_documentos n ON n.id = v.nfe_documento_id LEFT JOIN cad_pessoas pe ON pe.id = v.pessoa_id
      WHERE v.empresa_id = ? AND v.status = 'faturada' AND vi.produto_id = ? AND vi.variante_id <=> ?${item ? ' AND vi.id = ?' : ''} HAVING ligadas < vi.quantidade ORDER BY v.data_emissao DESC, vi.id DESC LIMIT 100`, [serie.empresa_id, serie.produto_id, serie.variante_id, ...(item ? [item] : [])]))[0] as any[]);

async function ligarVenda(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const item = idOuNull(b?.venda_item_id);
  // O item primeiro: duas séries ao mesmo tempo não passam da quantidade dele
  if (item) await c.query('SELECT id FROM ven_venda_itens WHERE id = ? FOR UPDATE', [item]);
  const serie = await travarSerie(c, empresaDa(s), id);
  if (!item) {
    if (serie.status !== 'expedido') falha('A série não está ligada a uma venda.', 409);
    return void (await c.query("UPDATE pcp_series SET status = 'produzido', venda_item_id = NULL WHERE id = ?", [serie.id]));
  }
  if (serie.status !== 'produzido') falha(serie.status === 'expedido' ? 'A série já está ligada a uma venda.' : 'A série ainda não entrou no estoque.', 409);
  const [[dentro]]: any = await c.query('SELECT p.numero_serie FROM pcp_serie_componentes x JOIN pcp_series p ON p.id = x.serie_id WHERE x.serie_componente_id = ? LIMIT 1', [serie.id]);
  if (dentro) falha(`Esta série está montada na ${dentro.numero_serie}: ligue a venda àquela.`, 409);
  if (!(await vendasPara(c, serie, item)).length) falha('A venda não é deste produto, não tem nota ou já tem todas as séries.', 409);
  await c.query("UPDATE pcp_series SET status = 'expedido', venda_item_id = ? WHERE id = ?", [item, serie.id]);
}

// ------------------------------------------------------------------------------------------------ rotas

/** Quantos números ainda cabem na ordem, por variante */
async function cabem(c: Db, op: any): Promise<{ variante_id: number | null; n: number }[]> {
  const grade = await gradeDe(c, op.id);
  const [tem]: any = await c.query("SELECT variante_id, COUNT(*) AS n FROM pcp_series WHERE op_id = ? AND status = 'reservado' GROUP BY variante_id", [op.id]);
  return (grade.length ? grade : [op]).map((l: any) => ({
    variante_id: l.variante_id ?? null, n: Math.max(0, Math.floor(q4(Number(l.quantidade_planejada) - Number(l.quantidade_produzida))) - Number(tem.find((x: any) => (x.variante_id ?? null) === (l.variante_id ?? null))?.n ?? 0)),
  }));
}

export function createSeriesRouter() {
  const r = Router();

  // ponytail: as 3.000 mais novas; as antigas são achadas pela pesquisa da rastreabilidade
  r.get('/series', rota(async (_req, _res, s) => seriesDe(pool, 's.empresa_id = ? ORDER BY s.id DESC LIMIT 3000', [empresaDa(s)])));
  r.get('/series/:id', rota(async (req, _res, s) => serieDe(empresaDa(s), req.params.id)));
  r.get('/series/:id/vendas', rota(async (req, _res, s) => {
    const [[x]]: any = await pool.query('SELECT empresa_id, produto_id, variante_id FROM pcp_series WHERE id = ? AND empresa_id = ?', [idOuNull(req.params.id), empresaDa(s)]);
    return vendasPara(pool, x ?? falha('Número de série não encontrado.', 404));
  }));

  r.get('/ops/:id/series', rota(async (req, _res, s) => {
    const [[op]]: any = await pool.query('SELECT * FROM pcp_ops WHERE id = ? AND empresa_id = ?', [idOuNull(req.params.id), empresaDa(s)]);
    if (!op) falha('Ordem não encontrada.', 404);
    const controla = await comSerie(pool, op.empresa_id, op.produto_id);
    return { controla, cabem: controla && ATIVAS.includes(op.status) ? (await cabem(pool, op)).reduce((t, x) => t + x.n, 0) : 0, linhas: await seriesDe(pool, 's.op_id = ? ORDER BY s.id', [op.id]) };
  }));
  /** Números antes de produzir, para a etiqueta ou a placa acompanhar a montagem */
  r.post('/ops/:id/series', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    await gravar(s, async (c) => {
      const op = await travar(c, s, req.params.id);
      if (!ATIVAS.includes(op.status)) falha('Só a ordem liberada ou em produção recebe números de série.', 409);
      if (!(await comSerie(c, op.empresa_id, op.produto_id))) falha('O produto não controla número de série: ligue em Itens e em Configurações.');
      const l = await cabem(c, op);
      const total = l.reduce((t, x) => t + x.n, 0);
      if (!total) falha('A ordem já tem todos os números.', 409);
      numero(total, 'Números de série por vez', { max: 5000 });
      for (const x of l) await gerar(c, op, x.variante_id, x.n);
    });
  }));

  r.post('/series/:id/componentes', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.apontar');
    await gravar(s, (c) => montar(c, s, req.params.id, req.body));
  }));
  r.delete('/series/:id/componentes/:componente', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.apontar');
    await gravar(s, (c) => desmontar(c, s, req.params.id, req.params.componente));
  }));
  r.post('/series/:id/venda', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almox.atender');
    await gravar(s, (c) => ligarVenda(c, s, req.params.id, req.body));
  }));

  return r;
}
