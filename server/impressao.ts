import { Router } from 'express';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';
import { gradeDe, numeroLote } from './ops.js';
import { comNomes } from './requisicoes.js';
import { DO_PEDIDO } from './reservas.js';

/** Dados da OP, das OFs por setor, da folha de processo e das etiquetas. O papel é montado na tela (app/impressao) e sai pelo navegador */

/** Depois da liberação há OF e código de leitura; a cancelada tem os códigos inativos */
const IMPRIMIVEL = ['liberada', 'em_producao', 'pausada', 'concluida', 'encerrada'];
const CODIGO = (tipo: string, id: string) => `(SELECT e.codigo FROM pcp_etiquetas e WHERE e.tipo = '${tipo}' AND e.referencia_id = ${id} AND e.empresa_id = o.empresa_id AND e.ativo = 1 ORDER BY e.id DESC LIMIT 1)`;

export function createImpressaoRouter() {
  const r = Router();

  r.get('/ops/:id/impressao', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const ler = async (sql: string, p: unknown[]): Promise<any[]> => (await pool.query(sql, p))[0] as any[];
    const [op] = await ler(
      `SELECT o.id, o.empresa_id, o.numero, o.tipo, o.status, o.produto_id, o.variante_id, p.sku, p.nome AS produto, p.controla_lote, i.instrucoes, t.revisao, o.quantidade_planejada, o.quantidade_produzida, o.unidade, o.prioridade, o.data_emissao,
              DATE_FORMAT(o.inicio_previsto, '%Y-%m-%d') AS inicio_previsto, o.entrega_prevista, o.observacoes, c.nome AS cliente, (SELECT GROUP_CONCAT(DISTINCT d.numero ORDER BY d.numero SEPARATOR ', ') FROM pcp_op_pedidos x ${DO_PEDIDO} WHERE x.op_id = o.id) AS pedidos, m.numero AS op_pai, COALESCE(NULLIF(l.descricao, ''), l.codigo) AS destino, e.razao_social AS empresa, ${CODIGO('op', 'o.id')} AS codigo
         FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN pcp_itens i ON i.produto_id = p.id JOIN pcp_fichas t ON t.id = o.ficha_id JOIN sys_empresas e ON e.id = o.empresa_id
         LEFT JOIN cad_pessoas c ON c.id = o.cliente_id LEFT JOIN pcp_ops m ON m.id = o.op_pai_id LEFT JOIN cad_produtos_localizacoes l ON l.id = o.localizacao_destino_id WHERE o.id = ? AND o.empresa_id = ?`, [idOuNull(req.params.id), empresa]);
    if (!op) falha('Ordem não encontrada.', 404);
    if (!IMPRIMIVEL.includes(op.status)) falha(op.status === 'cancelada' ? 'A ordem está cancelada: os códigos dela não valem mais.' : 'Libere a ordem antes de imprimir.', 409);

    const ofs = await ler(
      `SELECT f.id, f.sequencia, f.nivel, pai.sequencia AS alimenta, f.produto_id, f.variante_id, f.ficha_id, p.sku, p.nome AS produto, i.instrucoes, t.revisao, f.departamento_id, f.quantidade, COALESCE(u.sigla, 'UN') AS unidade, f.terceirizada, ${CODIGO('of', 'f.id')} AS codigo
         FROM pcp_ofs f JOIN pcp_ops o ON o.id = f.op_id JOIN cad_produtos p ON p.id = f.produto_id LEFT JOIN pcp_itens i ON i.produto_id = p.id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_fichas t ON t.id = f.ficha_id
         LEFT JOIN pcp_ofs pai ON pai.id = f.of_pai_id WHERE f.op_id = ? ORDER BY f.sequencia`, [op.id]);
    // Setor da operação: o da ficha (pelo código, se for de outra filial), o do centro ou o da OF, como na liberação
    const operacoes = await ler(
      `SELECT x.id, x.of_id, x.ficha_operacao_id, x.sequencia, x.etapa, x.descricao, x.tipo, IF(x.tipo = 'externa', p.nome, CONCAT(ct.codigo, ' - ', ct.nome)) AS onde, COALESCE(dq.id, ct.departamento_id, f.departamento_id) AS departamento_id,
              x.quantidade_prevista, x.setup_previsto_min, x.tempo_previsto_min, x.inspecao, fo.instrucoes, fo.operadores, fo.tempo_espera_min, ${CODIGO('operacao', 'x.id')} AS codigo
         FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id LEFT JOIN cad_pessoas p ON p.id = x.fornecedor_id
         LEFT JOIN pcp_ficha_operacoes fo ON fo.id = x.ficha_operacao_id LEFT JOIN pcp_departamentos d ON d.id = fo.departamento_id LEFT JOIN pcp_departamentos dq ON dq.empresa_id = o.empresa_id AND dq.codigo = d.codigo
        WHERE f.op_id = ? ORDER BY f.sequencia, x.sequencia`, [op.id]);
    const materiais = await ler(
      `SELECT m.id, m.of_id, m.departamento_id, x.sequencia AS operacao, m.produto_id, m.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, m.quantidade_prevista, m.baixa, c.nome AS categoria, fi.pecas, fi.comprimento, fi.largura, fi.altura, fi.observacao
         FROM pcp_op_materiais m JOIN cad_produtos p ON p.id = m.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_itens i ON i.produto_id = p.id LEFT JOIN cad_produtos_categorias c ON c.id = i.categoria_impressao_id
         LEFT JOIN pcp_of_operacoes x ON x.id = m.of_operacao_id LEFT JOIN pcp_ficha_itens fi ON fi.id = m.ficha_item_id WHERE m.op_id = ? ORDER BY c.nome IS NULL, c.nome, p.nome, m.id`, [op.id]);
    const anexos = await ler(
      `SELECT DISTINCT a.id, a.ficha_id, a.operacao_id, a.tipo, a.descricao, a.url FROM pcp_ficha_anexos a WHERE a.imprimir = 1
          AND ((a.operacao_id IS NULL AND a.ficha_id IN (SELECT ficha_id FROM pcp_ofs WHERE op_id = ?)) OR a.operacao_id IN (SELECT x.ficha_operacao_id FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id WHERE f.op_id = ?)) ORDER BY a.id`, [op.id, op.id]);
    const grade = await gradeDe(pool, op.id);
    const lotes = Number(op.controla_lote) ? await ler('SELECT COALESCE(variante_id, 0) AS variante, codigo, numero_lote, data_validade, data_fabricacao FROM cad_produtos_lotes WHERE produto_id = ? AND numero_lote IN (?)', [op.produto_id, (grade.length ? grade : [op]).map((l: any) => numeroLote(op, l.variante_id))]) : [];
    const linhas = grade.length ? grade : [op];
    return {
      op: (await comNomes([op]))[0], ofs: await comNomes(ofs), operacoes, materiais: await comNomes(materiais), anexos, usa_qualidade: !!Number((await configDa(empresa)).usa_qualidade),
      departamentos: await ler('SELECT id, pai_id, nome FROM pcp_departamentos WHERE empresa_id = ? ORDER BY ordem_impressao, codigo', [empresa]),
      filhas: await ler('SELECT o.numero, p.sku, p.nome AS produto, o.quantidade_planejada, o.unidade FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id WHERE o.op_pai_id = ? AND o.status <> \'cancelada\' ORDER BY o.numero', [op.id]),
      series: await ler(
        `SELECT s.id, s.numero_serie, s.variante_id, e.codigo, e.impressoes FROM pcp_series s JOIN pcp_etiquetas e ON e.tipo = 'serie' AND e.referencia_id = s.id AND e.empresa_id = s.empresa_id AND e.ativo = 1 WHERE s.op_id = ? AND s.status <> 'sucateado' ORDER BY s.id`, [op.id]),
      linhas: await comNomes(linhas.map((l) => ({
        produto_id: op.produto_id, variante_id: l.variante_id, quantidade_planejada: l.quantidade_planejada, quantidade_produzida: l.quantidade_produzida, lote: lotes.find((x) => x.variante === (l.variante_id ?? 0)) ?? null,
      }))),
    };
  }));

  /** Conta a impressão dos códigos que saíram no papel. Imprimir é consulta: não pede permissão */
  r.post('/impressoes', rota(async (req, _res, s) => {
    const codigos = [...new Set((Array.isArray(req.body?.codigos) ? req.body.codigos : []).slice(0, 2000).map(String))];
    if (!codigos.length) return;
    await gravar(s, async (c) => {
      await c.query('UPDATE pcp_etiquetas SET impressoes = LEAST(impressoes + 1, 65535), ultima_impressao_em = NOW() WHERE empresa_id = ? AND codigo IN (?) AND ativo = 1', [empresaDa(s), codigos]);
      await c.query("UPDATE pcp_ofs SET impressa_em = NOW() WHERE id IN (SELECT referencia_id FROM pcp_etiquetas WHERE empresa_id = ? AND codigo IN (?) AND tipo = 'of' AND ativo = 1)", [empresaDa(s), codigos]);
    });
  }));

  return r;
}
