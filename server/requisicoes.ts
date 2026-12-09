import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { cadastro, ligado } from './cadastro.js';
import { flag, numero, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { variantesDe } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { detalhesDe } from './itens.js';
import { criarEtiquetas, proximoNumero } from './numeracao.js';
import { exigir } from './permissoes.js';
import type { SessionData } from './session.js';

/** Almoxarifados (papel de cada localização do erp-estoque) e requisições de material. Nada aqui movimenta o estoque: a entrega e a devolução estão em entregas.ts */

const PAPEIS = ['materia_prima', 'insumo', 'embalagem', 'semiacabado', 'acabado', 'wip', 'terceiros', 'refugo', 'quarentena'] as const;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
/** O saldo do erp-estoque tem 4 casas: pede-se arredondado para cima, para não faltar */
const pedir = (v: number) => Math.max(0, Math.ceil(r6(v) * 1e4 - 1e-6) / 1e4);
export const QTD = { max: 99999999, casas: 4 };
/** Ordem em produção, que pode pedir material */
const ATIVA = "('liberada', 'em_producao', 'pausada')";

/** Almoxarifado que atende o material: o do papel do item, de preferência o do setor que pede e o que exige requisição (na baixa automática, antes de tudo o que não exige) */
const PAPEL_DO_ITEM: Record<string, string> = { materia_prima: 'materia_prima', insumo: 'insumo', ferramenta: 'insumo', embalagem: 'embalagem', semiacabado: 'semiacabado', subproduto: 'semiacabado', acabado: 'acabado' };
function escolherAlmox(almox: any[], tipoItem: string | null, setores: (number | null)[], direto: boolean): number | null {
  const nota = (a: any) => (setores.includes(a.departamento_id) ? 2 : a.departamento_id ? -2 : 0) + (!!Number(a.exige_requisicao) !== direto ? (direto ? 5 : 1) : 0);
  return almox.filter((a) => a.papel === PAPEL_DO_ITEM[tipoItem ?? '']).sort((a, b) => nota(b) - nota(a) || a.id - b.id)[0]?.id ?? null;
}

export async function almoxarifadosDe(c: Pick<PoolConnection, 'query'>, empresa: number) {
  const [almox]: any = await c.query('SELECT id, papel, departamento_id, exige_requisicao FROM pcp_almoxarifados WHERE empresa_id = ? AND ativo = 1', [empresa]);
  const [deps]: any = await c.query('SELECT id, pai_id FROM pcp_departamentos WHERE empresa_id = ?', [empresa]);
  const acima = (d: number | null): number[] => (d ? [d, ...acima(deps.find((x: any) => x.id === d)?.pai_id ?? null)] : []);
  return (m: { tipo_item: string | null; departamento_id: number | null }, direto = false) => escolherAlmox(almox, m.tipo_item, acima(m.departamento_id), direto);
}

/** Localizações do almoxarifado (a dele e as de dentro); sem almoxarifado, as da filial. Virtual e terceiros ficam fora */
export async function dentroDe(c: Pick<PoolConnection, 'query'>, empresa: number, almoxarifado: number | null): Promise<number[]> {
  const [l]: any = await c.query(
    `WITH RECURSIVE dentro (id) AS (SELECT id FROM cad_produtos_localizacoes WHERE empresa_id = ? AND tipo NOT IN ('virtual', 'terceiros') AND (? IS NULL OR id = (SELECT localizacao_id FROM pcp_almoxarifados WHERE id = ?))
       UNION DISTINCT SELECT l.id FROM cad_produtos_localizacoes l JOIN dentro d ON l.pai_id = d.id WHERE l.empresa_id = ? AND l.tipo NOT IN ('virtual', 'terceiros')) SELECT id FROM dentro`, [empresa, almoxarifado, almoxarifado, empresa]);
  return l.map((x: any) => x.id);
}

interface Pedido { material: any; quantidade: number; motivo: number | null }

/** Materiais da ordem que saem por requisição. O já pedido é líquido do devolvido, para a tolerância; a sobra devolvida não volta para o que falta pedir */
async function materiaisDe(c: Pick<PoolConnection, 'query'>, op: number, trava = ''): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT m.id, m.of_id, f.sequencia AS of_sequencia, m.departamento_id, d.nome AS departamento, x.centro_trabalho_id, x.tipo AS tipo_operacao, m.produto_id, m.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, i.tipo_item,
            m.quantidade_prevista, m.quantidade_requisitada - m.quantidade_devolvida AS quantidade_requisitada, m.quantidade_prevista - m.quantidade_requisitada AS falta, m.quantidade_consumida - m.quantidade_devolvida AS entregue
       FROM pcp_op_materiais m JOIN cad_produtos p ON p.id = m.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_itens i ON i.produto_id = m.produto_id
       LEFT JOIN pcp_ofs f ON f.id = m.of_id LEFT JOIN pcp_of_operacoes x ON x.id = m.of_operacao_id LEFT JOIN pcp_departamentos d ON d.id = m.departamento_id
      WHERE m.op_id = ? AND m.baixa = 'requisicao' AND m.propriedade = 'proprio' ORDER BY f.sequencia, m.id ${trava}`, [op]);
  return l;
}

export async function incluir(c: PoolConnection, empresa: number, cab: Record<string, unknown>, itens: Record<string, unknown>[]) {
  const num = await proximoNumero(c, empresa, 'requisicao');
  const [res]: any = await c.query('INSERT INTO pcp_requisicoes SET ?', [{ ...cab, empresa_id: empresa, numero: num }]);
  for (const [i, it] of itens.entries()) await c.query('INSERT INTO pcp_requisicao_itens SET ?', [{ ...it, requisicao_id: res.insertId, item: i + 1 }]);
  await criarEtiquetas(c, empresa, [['requisicao', res.insertId]]);
  return { id: res.insertId as number, numero: num };
}

/** Uma requisição por OF, setor e almoxarifado que atende */
async function pedirDaOp(c: PoolConnection, s: SessionData, op: any, pedidos: Pedido[], mais: { origem: 'tela' | 'qrcode' | 'liberacao_op'; operador_id?: number; observacao?: string | null }) {
  const empresa = empresaDa(s);
  const escolher = await almoxarifadosDe(c, empresa);
  const grupos = new Map<string, { cab: Record<string, unknown>; itens: Pedido[] }>();
  for (const p of pedidos) {
    const m = p.material;
    const almoxarifado_id = escolher(m);
    const k = [m.of_id, m.departamento_id, almoxarifado_id].join('|');
    const g = grupos.get(k) ?? { cab: { op_id: op.id, of_id: m.of_id, departamento_id: m.departamento_id, almoxarifado_id }, itens: [] as Pedido[] };
    g.itens.push(p);
    grupos.set(k, g);
  }
  const feitas: { id: number; numero: number }[] = [];
  for (const { cab, itens } of grupos.values()) {
    const centros = new Set(itens.map((p) => p.material.centro_trabalho_id));
    feitas.push(await incluir(c, empresa,
      { ...cab, centro_trabalho_id: centros.size === 1 ? [...centros][0] : null, ...mais, usuario_id: s.userId ?? null, data_necessidade: op.inicio_previsto, prioridade: op.prioridade },
      itens.map((p) => ({ op_material_id: p.material.id, produto_id: p.material.produto_id, variante_id: p.material.variante_id, quantidade_solicitada: p.quantidade, motivo_id: p.motivo }))));
    for (const p of itens) await c.query('UPDATE pcp_op_materiais SET quantidade_requisitada = quantidade_requisitada + ? WHERE id = ?', [p.quantidade, p.material.id]);
  }
  return feitas;
}

/** Na liberação: pede tudo o que a ordem precisa, menos o que sai na remessa para o terceiro (material da operação externa) */
export async function pedirTudo(c: PoolConnection, s: SessionData, op: any) {
  const cfg = await configDa(empresaDa(s));
  const porRemessa = Number(cfg.usa_terceiros) === 1 && cfg.localizacao_terceiros_id;
  const pedidos = (await materiaisDe(c, op.id)).filter((m) => !(porRemessa && m.tipo_operacao === 'externa')).map((m) => ({ material: m, quantidade: pedir(Number(m.falta)), motivo: null })).filter((p) => p.quantidade > 0);
  return pedirDaOp(c, s, op, pedidos, { origem: 'liberacao_op' });
}

/** Cancela o que não foi entregue e devolve a quantidade para "a requisitar" da ordem. A entregue em parte fica atendida, com o pedido igual ao entregue */
export async function cancelarRequisicoes(c: PoolConnection, ids: number[]) {
  if (!ids.length) return;
  await c.query(
    `UPDATE pcp_op_materiais m JOIN (SELECT op_material_id, SUM(quantidade_solicitada - quantidade_atendida) AS q FROM pcp_requisicao_itens WHERE requisicao_id IN (?) AND status IN ('aberto', 'parcial') AND op_material_id IS NOT NULL GROUP BY op_material_id) x
         ON x.op_material_id = m.id SET m.quantidade_requisitada = GREATEST(m.quantidade_requisitada - x.q, 0)`, [ids]);
  await c.query("UPDATE pcp_requisicao_itens SET status = 'cancelado' WHERE requisicao_id IN (?) AND status = 'aberto'", [ids]);
  await c.query("UPDATE pcp_requisicao_itens SET status = 'atendido', quantidade_solicitada = quantidade_atendida WHERE requisicao_id IN (?) AND status = 'parcial'", [ids]);
  await c.query(
    `UPDATE pcp_requisicoes r SET r.atendido_em = IF(r.status = 'parcial', NOW(), NULL), r.status = IF(r.status = 'parcial', 'atendida', 'cancelada') WHERE r.id IN (?)`, [ids]);
  await c.query("UPDATE pcp_etiquetas SET ativo = 0 WHERE tipo = 'requisicao' AND referencia_id IN (SELECT id FROM pcp_requisicoes WHERE id IN (?) AND status = 'cancelada')", [ids]);
}

export const listaDe = (v: unknown): any[] => (Array.isArray(v) && v.length ? v.slice(0, 500) : falha('Inclua pelo menos um item.'));

/** Pedido de uma ordem. No terminal (`chao`), quem pede é o operador e só da OF em que está */
export async function daOp(c: PoolConnection, s: SessionData, b: any, chao?: { operador: number; of: number }) {
  const [[op]]: any = await c.query(`SELECT * FROM pcp_ops WHERE id = ? AND empresa_id = ? AND status IN ${ATIVA} FOR UPDATE`, [idOuNull(b.op_id), empresaDa(s)]);
  if (!op) falha('Escolha uma ordem liberada ou em produção.');
  const materiais = await materiaisDe(c, op.id, 'FOR UPDATE OF m');
  const tolerancia = Number((await configDa(empresaDa(s))).tolerancia_consumo_pct);
  const pedidos: Pedido[] = [];
  for (const it of listaDe(b.itens)) {
    const quantidade = numero(it.quantidade, 'Quantidade', QTD);
    if (!quantidade) continue;
    const material = materiais.find((m) => m.id === Number(it.op_material_id)) ?? falha('O material não é desta ordem ou não sai por requisição.');
    if (chao && material.of_id !== chao.of) falha('O material não é desta OF.');
    // O terminal manda o que via: se a rede cair e ele repetir, não pede em dobro
    if (chao && Math.abs(Number(it.pedido) - Number(material.quantidade_requisitada)) > 1e-6) falha('Já pediram este material agora há pouco. Confira e peça de novo.', 409, 'mudou');
    if (pedidos.some((p) => p.material === material)) falha(`${material.sku} ${material.produto} está repetido.`);
    // Passou do previsto com a tolerância: só com motivo (o tipo "consumo" do cadastro de motivos)
    const limite = pedir(Number(material.quantidade_prevista) * (1 + tolerancia / 100));
    const acima = r6(Number(material.quantidade_requisitada) + quantidade) > limite;
    const motivo = acima ? await ligado(c, it.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo = 'consumo'") : null;
    if (acima && !motivo) falha(`${material.sku} ${material.produto}: o pedido passa do previsto. Informe o motivo.`);
    pedidos.push({ material, quantidade, motivo });
  }
  if (!pedidos.length) falha('Informe a quantidade de pelo menos um material.');
  return pedirDaOp(c, s, op, pedidos, chao ? { origem: 'qrcode', operador_id: chao.operador } : { origem: 'tela', observacao: texto(b.observacao, 'Observação', 255) });
}

/** Sem ordem: manutenção e uso geral, no centro de custo do departamento */
async function avulsa(c: PoolConnection, s: SessionData, b: any) {
  const [empresa, grupo] = [empresaDa(s), grupoDa(s)];
  const cab = {
    tipo: 'avulsa', usuario_id: s.userId, prioridade: numero(b.prioridade ?? 5, 'Prioridade', { min: 1, max: 9 }), observacao: texto(b.observacao, 'Observação', 255),
    departamento_id: (await ligado(c, b.departamento_id, 'Departamento', 'pcp_departamentos', 'empresa_id', empresa)) ?? falha('Informe o departamento que vai usar.'),
    almoxarifado_id: (await ligado(c, b.almoxarifado_id, 'Almoxarifado', 'pcp_almoxarifados', 'empresa_id', empresa)) ?? falha('Informe o almoxarifado.'),
    data_necessidade: b.data_necessidade ? dataIso(b.data_necessidade, 'Data de necessidade') : null,
  };
  const linhas = listaDe(b.itens);
  const prods = await detalhesDe(c, grupo, linhas.map((l) => idOuNull(l.produto_id) ?? falha('Escolha o produto.')));
  const itens = linhas.map((l) => {
    const p = prods[l.produto_id] ?? falha('Produto não encontrado.', 404);
    if (Number(p.servico)) falha(`${p.nome} é serviço: não sai do almoxarifado.`);
    const ativas = p.variantes.filter((v: any) => Number(v.ativo));
    const variante = idOuNull(l.variante_id);
    if (variante ? !ativas.some((v: any) => v.id === variante) : ativas.length) falha(`${p.nome}: escolha a variante.`);
    return { produto_id: p.id, variante_id: variante, quantidade_solicitada: numero(l.quantidade, 'Quantidade', QTD) || falha(`${p.nome}: informe a quantidade.`) };
  });
  if (new Set(itens.map((i) => `${i.produto_id}|${i.variante_id}`)).size < itens.length) falha('O mesmo produto está em duas linhas.');
  return [await incluir(c, empresa, cab, itens)];
}

/** Materiais da ordem que saem por requisição, com o que falta pedir e o limite sem motivo */
export async function aRequisitar(empresa: number, op: number) {
  const tolerancia = Number((await configDa(empresa)).tolerancia_consumo_pct);
  return (await comNomes(await materiaisDe(pool as any, op))).map((m) => ({ ...m, falta: pedir(Number(m.falta)), limite: pedir(Number(m.quantidade_prevista) * (1 + tolerancia / 100)) }));
}

export function createRequisicoesRouter() {
  const r = Router();

  cadastro(r, {
    caminho: 'almoxarifados', tabela: 'pcp_almoxarifados', dono: 'empresa_id', permissao: 'pcp.config',
    repetido: 'Essa localização já é um almoxarifado (pode estar inativo).',
    listar: async (empresa) => (await pool.query(
      `SELECT a.id, a.localizacao_id, l.codigo, COALESCE(NULLIF(l.descricao, ''), l.codigo) AS nome, a.papel, a.departamento_id, d.nome AS departamento, a.responsavel_id, COALESCE(NULLIF(u.nome, ''), u.login) AS responsavel, a.exige_requisicao, a.ativo
         FROM pcp_almoxarifados a JOIN cad_produtos_localizacoes l ON l.id = a.localizacao_id LEFT JOIN pcp_departamentos d ON d.id = a.departamento_id LEFT JOIN sys_usuarios u ON u.id = a.responsavel_id
        WHERE a.empresa_id = ? ORDER BY l.codigo`, [empresa]))[0],
    ler: async (b, { c, empresa, grupo, id, antes }) => {
      const papel = opcao(b?.papel, PAPEIS, 'Papel');
      const tipo = papel === 'terceiros' ? "= 'terceiros'" : papel === 'refugo' ? "<> 'terceiros'" : "NOT IN ('virtual', 'terceiros')";
      const localizacao = (await ligado(c, b?.localizacao_id, 'Localização (o tipo dela tem de servir ao papel)', 'cad_produtos_localizacoes', 'empresa_id', empresa, antes?.localizacao_id, `AND tipo ${tipo}`)) ?? falha('Informe a localização.');
      // O almoxarifado leva junto as localizações de dentro: um dentro do outro contaria o saldo duas vezes
      const [locs]: any = await c.query('SELECT id, pai_id FROM cad_produtos_localizacoes WHERE empresa_id = ?', [empresa]);
      const acima = (l: number, visto: number[] = []): number[] => {
        const pai = locs.find((x: any) => x.id === l)?.pai_id;
        return !pai || visto.includes(pai) ? visto : acima(pai, [...visto, pai]);
      };
      const [outros]: any = await c.query(
        'SELECT a.localizacao_id, l.codigo FROM pcp_almoxarifados a JOIN cad_produtos_localizacoes l ON l.id = a.localizacao_id WHERE a.empresa_id = ? AND a.ativo = 1 AND a.id <> ? FOR UPDATE', [empresa, id ?? 0]);
      const choque = outros.find((o: any) => acima(localizacao).includes(o.localizacao_id) || acima(o.localizacao_id).includes(localizacao));
      if (choque) falha(`A localização está dentro do almoxarifado ${choque.codigo}, ou ele está dentro dela.`);
      return {
        localizacao_id: localizacao, papel, exige_requisicao: flag(b?.exige_requisicao),
        departamento_id: await ligado(c, b?.departamento_id, 'Setor atendido', 'pcp_departamentos', 'empresa_id', empresa, antes?.departamento_id),
        responsavel_id: await ligado(c, b?.responsavel_id, 'Responsável', 'sys_usuarios', 'grupo_id', grupo, antes?.responsavel_id),
      };
    },
    aoInativar: async ({ c, id }) => {
      const [[q]]: any = await c.query("SELECT COUNT(*) AS n FROM pcp_requisicoes WHERE almoxarifado_id = ? AND status IN ('aberta', 'em_separacao', 'parcial')", [id]);
      if (q.n) falha(`O almoxarifado tem ${q.n} requisição(ões) em aberto.`, 409);
    },
  });

  /** Fila: a mais urgente primeiro, depois a data de necessidade */
  r.get('/requisicoes', rota(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT r.id, r.numero, r.tipo, r.status, r.prioridade, DATE_FORMAT(r.data_necessidade, '%Y-%m-%d') AS data_necessidade, DATE_FORMAT(r.criado_em, '%Y-%m-%d') AS criado_em, r.almoxarifado_id,
              COALESCE(NULLIF(l.descricao, ''), l.codigo) AS almoxarifado, o.numero AS op, f.sequencia AS of_sequencia, p.nome AS produto, d.nome AS departamento, ct.nome AS centro, r.origem, COALESCE(pe.nome, NULLIF(u.nome, ''), u.login) AS usuario,
              (SELECT COUNT(*) FROM pcp_requisicao_itens i WHERE i.requisicao_id = r.id) AS itens, (r.data_necessidade < CURDATE() AND r.status IN ('aberta', 'em_separacao', 'parcial')) AS atrasada, r.observacao
         FROM pcp_requisicoes r LEFT JOIN pcp_almoxarifados a ON a.id = r.almoxarifado_id LEFT JOIN cad_produtos_localizacoes l ON l.id = a.localizacao_id
         LEFT JOIN pcp_ops o ON o.id = r.op_id LEFT JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN pcp_ofs f ON f.id = r.of_id LEFT JOIN pcp_departamentos d ON d.id = r.departamento_id
         LEFT JOIN pcp_centros_trabalho ct ON ct.id = r.centro_trabalho_id LEFT JOIN sys_usuarios u ON u.id = r.usuario_id LEFT JOIN pcp_operadores pe ON pe.id = r.operador_id
        WHERE r.empresa_id = ? ORDER BY r.prioridade, r.data_necessidade IS NULL, r.data_necessidade, r.numero`, [empresaDa(s)]);
    return l;
  }));

  /** Itens com o disponível no almoxarifado (a localização dele e as de dentro), fora os lotes vencidos; sem almoxarifado, na filial */
  r.get('/requisicoes/:id/itens', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const [[q]]: any = await pool.query('SELECT id, almoxarifado_id FROM pcp_requisicoes WHERE id = ? AND empresa_id = ?', [idOuNull(req.params.id), empresa]);
    if (!q) falha('Requisição não encontrada.', 404);
    const [itens]: any = await pool.query(
      `SELECT i.id, i.item, i.produto_id, i.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, i.quantidade_solicitada, i.quantidade_atendida, i.status, m.descricao AS motivo,
              (SELECT COALESCE(SUM(s.quantidade - s.reservado), 0) FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id
                WHERE s.localizacao_id IN (?) AND l.ativo = 1 AND COALESCE(l.data_validade >= CURDATE(), 1) AND l.produto_id = i.produto_id AND COALESCE(l.variante_id, 0) = COALESCE(i.variante_id, 0)) AS disponivel
         FROM pcp_requisicao_itens i JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_motivos m ON m.id = i.motivo_id
        WHERE i.requisicao_id = ? ORDER BY i.item`, [[0, ...(await dentroDe(pool, empresa, q.almoxarifado_id))], q.id]);
    return comNomes(itens);
  }));

  r.get('/ops/:id/a-requisitar', rota(async (req, _res, s) => {
    const [[op]]: any = await pool.query('SELECT id FROM pcp_ops WHERE id = ? AND empresa_id = ?', [idOuNull(req.params.id), empresaDa(s)]);
    if (!op) falha('Ordem não encontrada.', 404);
    return aRequisitar(empresaDa(s), op.id);
  }));

  r.post('/requisicoes', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almoxarifado.requisitar');
    const b = req.body ?? {};
    return gravar(s, (c) => (b.tipo === 'avulsa' ? avulsa(c, s, b) : daOp(c, s, b)));
  }));

  r.post('/requisicoes/:id/cancelar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.almoxarifado.requisitar');
    await gravar(s, async (c) => {
      const [[q]]: any = await c.query('SELECT id, status FROM pcp_requisicoes WHERE id = ? AND empresa_id = ? FOR UPDATE', [idOuNull(req.params.id), empresaDa(s)]);
      if (!q) falha('Requisição não encontrada.', 404);
      if (!['aberta', 'em_separacao', 'parcial'].includes(q.status)) falha('Só a requisição em aberto pode ser cancelada.', 409);
      await cancelarRequisicoes(c, [q.id]);
    });
  }));

  return r;
}

/** Nome da variante em cada linha */
export async function comNomes(l: any[]): Promise<any[]> {
  const nomes = l.length ? new Map((await variantesDe(pool, l.map((x) => x.produto_id))).map((v) => [v.id, v.nome])) : new Map();
  return l.map((x) => ({ ...x, variante: nomes.get(x.variante_id) ?? null }));
}
