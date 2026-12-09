import { Router } from 'express';
import { q4 } from '../lib/estoque.js';
import { percorrer, type No } from '../lib/rastreio.js';
import { obrigatorio, opcao } from './campos.js';
import { masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';
import { seriesDe } from './series.js';

/**
 * Rastreabilidade de lote, série e ordem, nos dois sentidos, pelo que já está gravado: pcp_consumos (o lote que entrou na ordem), pcp_producoes (o lote que saiu dela),
 * pcp_serie_componentes (o que foi anotado na unidade), com_entrada_itens (a compra) e os movimentos de nota do erp-vendas e do PDV (a venda). Só leitura, na filial do login.
 * O lote "0" é de produto sem controle de lote: mistura tudo, então o caminho para nele.
 * ponytail: uma ou duas consultas por linha, com limite de linhas em percorrer(); ler nível a nível se ficar lento
 */

interface Linha {
  tipo: 'lote' | 'op' | 'serie' | 'compra' | 'venda' | 'fim';
  /** O que abrir ao clicar */
  id?: number;
  texto: string;
  produto?: string;
  quantidade?: number;
  unidade?: string;
  pessoa?: string | null;
  data?: string | null;
  obs?: string;
}
type N = No<Linha>;
const ler = async (sql: string, p: unknown[]): Promise<any[]> => (await pool.query(sql, p))[0] as any[];

const PRODUTO = "p.sku, p.nome AS produto, p.controla_lote, COALESCE(u.sigla, 'UN') AS unidade, l.numero_lote";
const DO_LOTE = 'JOIN cad_produtos p ON p.id = l.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id';
const LIQUIDO = "SUM(IF(x.tipo = 'devolucao', -x.quantidade, x.quantidade))";
const nome = (x: any) => `${x.sku} — ${x.produto}`;
const semLote = (x: any) => x.numero_lote === '0';
const fim = (texto: string): N => ({ chave: null, linha: { tipo: 'fim', texto } });

function caminhos(empresa: number) {
  const noOp = (x: any, filhos: () => Promise<N[]>, obs?: string): N => ({
    chave: `op${x.op_id}`, filhos, linha: { tipo: 'op', id: x.op_id, texto: `OP ${x.op}`, produto: nome(x), quantidade: q4(Number(x.q)), unidade: x.unidade, data: x.data, obs },
  });
  const noLote = (x: any, filhos: () => Promise<N[]>): N => ({
    chave: semLote(x) ? null : `lote${x.lote_id}`, filhos: semLote(x) ? undefined : filhos,
    linha: { tipo: 'lote', id: semLote(x) ? undefined : x.lote_id, texto: semLote(x) ? 'Sem lote' : `Lote ${x.numero_lote}`, produto: nome(x), quantidade: q4(Number(x.q)), unidade: x.unidade, data: x.data, obs: semLote(x) ? 'O produto não controla lote: o caminho para aqui' : undefined },
  });
  const noSerie = (x: any, filhos: () => Promise<N[]>, obs?: string): N => ({
    chave: `serie${x.id}`, filhos, linha: { tipo: 'serie', id: x.id, texto: `Série ${x.numero_serie}`, produto: nome(x), quantidade: 1, unidade: 'UN', data: x.produzido_em, obs: obs ?? (x.status === 'reservado' ? 'Ainda não entrou no estoque' : undefined) },
  });

  // ---------------------------------------------------------------- para trás: de que foi feito
  const origemDoLote = async (lote: number): Promise<N[]> => {
    const ops = await ler(
      `SELECT x.op_id, o.numero AS op, p.sku, p.nome AS produto, o.unidade, SUM(x.quantidade) AS q, DATE_FORMAT(MAX(x.registrado_em), '%Y-%m-%d') AS data FROM pcp_producoes x JOIN pcp_ops o ON o.id = x.op_id JOIN cad_produtos p ON p.id = o.produto_id
        WHERE x.lote_id = ? AND x.empresa_id = ? AND x.estornado = 0 GROUP BY x.op_id, o.numero, p.sku, p.nome, o.unidade ORDER BY o.numero`, [lote, empresa]);
    const compras = await ler(
      `SELECT e.id, e.numero, e.numero_nf, COALESCE(pe.nome, e.emitente_nome) AS pessoa, DATE_FORMAT(e.data_entrada, '%Y-%m-%d') AS data, i.descricao_xml, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, SUM(i.quantidade_estoque) AS q
         FROM com_entrada_itens i JOIN com_entradas e ON e.id = i.entrada_id JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN cad_pessoas pe ON pe.id = e.pessoa_id
        WHERE i.lote_id = ? AND e.empresa_id = ? AND e.status = 'lancada' GROUP BY e.id, e.numero, e.numero_nf, pe.nome, e.emitente_nome, e.data_entrada, i.descricao_xml, p.sku, p.nome, u.sigla ORDER BY e.data_entrada, e.id`, [lote, empresa]);
    const l: N[] = [
      ...ops.map((x) => noOp(x, () => materiaisDaOp(x.op_id))),
      ...compras.map((x): N => ({ chave: null, linha: { tipo: 'compra', texto: x.numero_nf ? `Compra NF ${x.numero_nf}` : `Entrada ${x.numero}`, produto: nome(x), quantidade: q4(Number(x.q)), unidade: x.unidade, pessoa: x.pessoa, data: x.data } })),
    ];
    return l.length ? l : [fim('Sem compra nem produção gravada nesta filial (saldo inicial, ajuste ou transferência)')];
  };
  const materiaisDaOp = async (op: number): Promise<N[]> => {
    const l = await ler(
      `SELECT x.lote_id, ${PRODUTO}, ${LIQUIDO} AS q, DATE_FORMAT(MAX(x.registrado_em), '%Y-%m-%d') AS data FROM pcp_consumos x JOIN cad_produtos_lotes l ON l.id = x.lote_id ${DO_LOTE}
        WHERE x.op_id = ? AND x.empresa_id = ? AND x.estornado = 0 GROUP BY x.lote_id, p.sku, p.nome, p.controla_lote, u.sigla, l.numero_lote HAVING q > 0 ORDER BY p.nome, l.numero_lote`, [op, empresa]);
    return l.length ? l.map((x) => noLote(x, () => origemDoLote(x.lote_id))) : [fim('Nenhum material baixado para a ordem')];
  };
  const origemDaSerie = async (id: number): Promise<N[]> => {
    const [s] = await seriesDe(pool, 's.id = ? AND s.empresa_id = ?', [id, empresa]);
    const anotados = await ler(`SELECT x.serie_componente_id, x.lote_id, ${PRODUTO}, x.quantidade AS q FROM pcp_serie_componentes x JOIN cad_produtos_lotes l ON l.id = x.lote_id ${DO_LOTE} WHERE x.serie_id = ? ORDER BY x.id`, [id]);
    const filhas = await seriesDe(pool, 's.id IN (SELECT y.serie_componente_id FROM pcp_serie_componentes y WHERE y.serie_id = ?) AND s.empresa_id = ? ORDER BY s.id', [id, empresa]);
    const NESTA = 'Anotado nesta unidade';
    const op = { op_id: s.op_id, op: s.op, sku: s.sku, produto: s.produto, unidade: '', q: 0, data: s.produzido_em };
    const no = noOp(op, () => materiaisDaOp(s.op_id), 'O que saiu para a ordem toda: qualquer unidade dela pode ter usado');
    delete no.linha.quantidade;
    return [
      ...filhas.map((f) => noSerie(f, () => origemDaSerie(f.id), NESTA)),
      ...anotados.map((x): N => { const n = noLote(x, () => origemDoLote(x.lote_id)); n.linha.quantidade = undefined; n.linha.obs = NESTA; return n; }),
      no,
    ];
  };

  // ---------------------------------------------------------------- para frente: onde foi parar
  const destinoDoLote = async (lote: number): Promise<N[]> => {
    const ops = await ler(
      `SELECT x.op_id, o.numero AS op, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, ${LIQUIDO} AS q, DATE_FORMAT(MAX(x.registrado_em), '%Y-%m-%d') AS data FROM pcp_consumos x JOIN pcp_ops o ON o.id = x.op_id JOIN cad_produtos p ON p.id = o.produto_id
         JOIN cad_produtos m ON m.id = x.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = m.unidade_id
        WHERE x.lote_id = ? AND x.empresa_id = ? AND x.estornado = 0 GROUP BY x.op_id, o.numero, p.sku, p.nome, u.sigla HAVING q > 0 ORDER BY o.numero`, [lote, empresa]);
    const avulsas = await ler(
      `SELECT r.numero, d.nome AS setor, ${PRODUTO}, ${LIQUIDO} AS q, DATE_FORMAT(MAX(x.registrado_em), '%Y-%m-%d') AS data FROM pcp_consumos x JOIN cad_produtos_lotes l ON l.id = x.lote_id ${DO_LOTE} JOIN pcp_requisicao_itens i ON i.id = x.requisicao_item_id
         JOIN pcp_requisicoes r ON r.id = i.requisicao_id LEFT JOIN pcp_departamentos d ON d.id = r.departamento_id
        WHERE x.lote_id = ? AND x.empresa_id = ? AND x.op_id IS NULL AND x.estornado = 0 AND x.tipo <> 'devolucao' GROUP BY r.numero, d.nome, p.sku, p.nome, p.controla_lote, u.sigla, l.numero_lote ORDER BY r.numero`, [lote, empresa]);
    // A nota cancelada volta ao estoque: o que sobra do documento é o que o cliente levou
    const vendas = await ler(
      `SELECT n.id, n.numero, n.destinatario_nome AS pessoa, DATE_FORMAT(n.data_emissao, '%Y-%m-%d') AS data, ${PRODUTO}, SUM(IF(x.tipo = 'saida', x.quantidade, -x.quantidade)) AS q
         FROM est_estoque_movimentacoes x JOIN nfe_documentos n ON n.id = x.referencia_id JOIN cad_produtos_lotes l ON l.id = x.lote_id ${DO_LOTE}
        WHERE x.lote_id = ? AND x.empresa_id = ? AND x.referencia_tipo = 'nfe_documento' AND x.tipo IN ('saida', 'entrada')
        GROUP BY n.id, n.numero, n.destinatario_nome, n.data_emissao, p.sku, p.nome, p.controla_lote, u.sigla, l.numero_lote HAVING q > 0 ORDER BY n.data_emissao, n.id`, [lote, empresa]);
    const l: N[] = [
      ...ops.map((x) => noOp(x, () => produtosDaOp(x.op_id, lote))),
      ...avulsas.map((x): N => ({ chave: null, linha: { tipo: 'fim', texto: `Requisição avulsa ${x.numero}`, produto: nome(x), quantidade: q4(Number(x.q)), unidade: x.unidade, pessoa: x.setor, data: x.data } })),
      ...vendas.map((x): N => ({ chave: null, linha: { tipo: 'venda', texto: `Venda NF ${x.numero}`, produto: nome(x), quantidade: q4(Number(x.q)), unidade: x.unidade, pessoa: x.pessoa, data: x.data } })),
    ];
    return l.length ? l : [fim('Não foi usado nem vendido nesta filial')];
  };
  /** `lote` = o material de onde se veio: diz em que unidades ele foi anotado */
  const produtosDaOp = async (op: number, lote?: number): Promise<N[]> => {
    const series = await seriesDe(pool, "s.op_id = ? AND s.empresa_id = ? AND s.status <> 'sucateado' ORDER BY s.id", [op, empresa]);
    const anotados = lote && series.length
      ? await ler('SELECT x.serie_id, MAX(x.lote_id = ?) AS deste FROM pcp_serie_componentes x WHERE x.serie_id IN (?) AND x.lote_id IS NOT NULL AND x.produto_id = (SELECT produto_id FROM cad_produtos_lotes WHERE id = ?) GROUP BY x.serie_id', [lote, series.map((s) => s.id), lote]) : [];
    const lotes = await ler(
      `SELECT x.lote_id, ${PRODUTO}, SUM(x.quantidade) AS q, DATE_FORMAT(MAX(x.registrado_em), '%Y-%m-%d') AS data FROM pcp_producoes x JOIN cad_produtos_lotes l ON l.id = x.lote_id ${DO_LOTE}
        WHERE x.op_id = ? AND x.empresa_id = ? AND x.estornado = 0 GROUP BY x.lote_id, p.sku, p.nome, p.controla_lote, u.sigla, l.numero_lote ORDER BY MIN(x.id)`, [op, empresa]);
    const l: N[] = [
      ...series.map((s) => {
        const a = anotados.find((x) => x.serie_id === s.id);
        return noSerie(s, () => destinoDaSerie(s.id), !a ? undefined : Number(a.deste) ? 'Este lote foi anotado nesta unidade' : 'Nesta unidade foi anotado outro lote do material');
      }),
      ...lotes.map((x) => noLote(x, () => destinoDoLote(x.lote_id))),
    ];
    return l.length ? l : [fim('A ordem ainda não deu entrada no estoque')];
  };
  const destinoDaSerie = async (id: number): Promise<N[]> => {
    const [s] = await seriesDe(pool, 's.id = ? AND s.empresa_id = ?', [id, empresa]);
    if (s.montada_em_id) {
      const [mae] = await seriesDe(pool, 's.id = ? AND s.empresa_id = ?', [s.montada_em_id, empresa]);
      return [noSerie(mae, () => destinoDaSerie(mae.id), 'Montada nesta unidade')];
    }
    if (s.venda_item_id) return [{ chave: null, linha: { tipo: 'venda', texto: `Venda ${s.nota}`.replace('Venda Venda', 'Venda'), produto: nome(s), quantidade: 1, unidade: 'UN', pessoa: s.cliente, data: s.vendido_em, obs: s.venda_status === 'faturada' ? undefined : 'A venda foi cancelada: desligue a série dela' } }];
    return [fim(s.status === 'reservado' ? 'Ainda não entrou no estoque' : 'Não foi ligada a uma venda')];
  };

  return { origemDoLote, materiaisDaOp, origemDaSerie, destinoDoLote, produtosDaOp, destinoDaSerie };
}

export function createRastreioRouter() {
  const r = Router();

  /** O que o código lido ou digitado pode ser: série, lote ou ordem */
  r.get('/rastreio', rota(async (req, _res, s) => {
    const [empresa, b] = [empresaDa(s), obrigatorio(req.query.busca, 'Número de série, lote ou ordem', 100)];
    const series = await seriesDe(pool, 's.empresa_id = ? AND (s.numero_serie = ? OR s.id = (SELECT e.referencia_id FROM pcp_etiquetas e WHERE e.empresa_id = ? AND e.codigo = ? AND e.tipo = \'serie\')) ORDER BY s.id LIMIT 50', [empresa, b, empresa, b]);
    const lotes = await ler(`SELECT l.id, ${PRODUTO} FROM cad_produtos_lotes l ${DO_LOTE} WHERE l.grupo_id = ? AND l.numero_lote <> '0' AND (l.numero_lote = ? OR l.codigo = ?) ORDER BY l.id LIMIT 50`, [grupoDa(s), b, b]);
    const n = /^(?:op\s*)?(\d{1,9})$/i.exec(b)?.[1];
    const ops = await ler(
      `SELECT o.id, o.numero, p.sku, p.nome AS produto FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id
        WHERE o.empresa_id = ? AND (o.numero = ? OR o.id = (SELECT e.referencia_id FROM pcp_etiquetas e WHERE e.empresa_id = ? AND e.codigo = ? AND e.tipo = 'op'))`, [empresa, n ?? -1, empresa, b]);
    return [
      ...series.map((x) => ({ tipo: 'serie', id: x.id, texto: `Série ${x.numero_serie}`, produto: nome(x) })),
      ...lotes.map((x) => ({ tipo: 'lote', id: x.id, texto: `Lote ${x.numero_lote}`, produto: nome(x) })),
      ...ops.map((x) => ({ tipo: 'op', id: x.id, texto: `OP ${x.numero}`, produto: nome(x) })),
    ];
  }));

  r.get('/rastreio/:tipo/:id', rota(async (req, _res, s) => {
    const [empresa, id] = [empresaDa(s), idOuNull(req.params.id)];
    const tipo = opcao(req.params.tipo, ['serie', 'lote', 'op'] as const, 'Tipo');
    const k = caminhos(empresa);
    const [x] = tipo === 'serie' ? await seriesDe(pool, 's.id = ? AND s.empresa_id = ?', [id, empresa])
      : tipo === 'lote' ? await ler(`SELECT l.id, ${PRODUTO}, DATE_FORMAT(l.data_fabricacao, '%Y-%m-%d') AS fabricacao, DATE_FORMAT(l.data_validade, '%Y-%m-%d') AS validade FROM cad_produtos_lotes l ${DO_LOTE} WHERE l.id = ? AND l.grupo_id = ?`, [id, grupoDa(s)])
        : await ler('SELECT o.id, o.numero, o.status, p.sku, p.nome AS produto FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id WHERE o.id = ? AND o.empresa_id = ?', [id, empresa]);
    if (!x) falha('Não encontrado.', 404);
    if (tipo === 'lote' && semLote(x)) falha('O produto não controla lote: não há o que rastrear.');
    const [tras, frente] = tipo === 'serie' ? [k.origemDaSerie, k.destinoDaSerie] : tipo === 'lote' ? [k.origemDoLote, k.destinoDoLote] : [k.materiaisDaOp, k.produtosDaOp];
    return {
      tipo, id: x.id, titulo: tipo === 'serie' ? `Série ${x.numero_serie}` : tipo === 'lote' ? `Lote ${x.numero_lote}` : `OP ${x.numero}`, produto: nome(x), fabricacao: x.fabricacao ?? null, validade: x.validade ?? null,
      tras: await percorrer(await tras(x.id)), frente: await percorrer(await frente(x.id)),
    };
  }));

  return r;
}
