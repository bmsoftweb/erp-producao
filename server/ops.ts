import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { numero, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { gravar, hojeSql, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { carregarBase, escolherFicha, montar, type Base, type Db, type Ficha, type No } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { detalhesDe } from './itens.js';
import { criarEtiquetas, proximoNumero } from './numeracao.js';
import { sobra } from '../lib/pedidos.js';
import { planejar, somarArvores, type DetItem, type DetOperacao } from './ordem.js';
import { exigir } from './permissoes.js';
import { cancelarRequisicoes, comNomes, pedirTudo } from './requisicoes.js';
import { conferirPedidos, DO_PEDIDO, ligacoesDe, MUDOU } from './reservas.js';
import { inutilizar } from './series.js';
import type { SessionData } from './session.js';
import { corteAberto } from './cortes.js';
import { foraDe, semRemessaAberta } from './terceiros.js';
import { livresDoCliente } from './clientes.js';
import { repartirCliente } from '../lib/remessas.js';

/** Ordens de produção da filial: planejada → firmada → liberada (que congela a engenharia em OFs, operações e materiais) */

const QTD = { max: 99999999, casas: 4 };
const casas = (n: number) => (v: number) => Math.round(v * 10 ** n) / 10 ** n;
const [r2, r4, r6] = [casas(2), casas(4), casas(6)];
const br = (n: number) => r4(n).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const DATA = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
export const VERSAO = "DATE_FORMAT(o.atualizado_em, '%Y-%m-%d %H:%i:%s')";
/** A versão sempre anda, mesmo com duas gravações no mesmo segundo */
export const TOCA = 'atualizado_em = GREATEST(NOW(), atualizado_em + INTERVAL 1 SECOND)';
/** Valores da variante (Preto / GG), como no variantesDe() */
const NOME_VARIANTE = (id: string) => `(SELECT COALESCE(GROUP_CONCAT(av.valor ORDER BY av.atributo_id SEPARATOR ' / '), MAX(cv.nome_adicional), MAX(cv.sku_variante)) FROM cad_produtos_variantes cv
  LEFT JOIN cad_produtos_variante_atributos va ON va.variante_id = cv.id LEFT JOIN cad_produtos_atributos_valores av ON av.id = va.atributo_valor_id WHERE cv.id = ${id})`;

export async function travar(c: PoolConnection, s: SessionData, id: unknown) {
  const [[op]]: any = await c.query(`SELECT o.*, ${VERSAO} AS versao, ${DATA('o.inicio_previsto')} AS inicio_dia FROM pcp_ops o WHERE o.id = ? AND o.empresa_id = ? FOR UPDATE`, [idOuNull(id), empresaDa(s)]);
  return op ?? falha('Ordem não encontrada.', 404);
}

interface Demanda { variante: number | null; quantidade: number }
export async function gradeDe(c: Db, op: number): Promise<any[]> {
  const [l]: any = await c.query('SELECT variante_id, quantidade_planejada, quantidade_produzida FROM pcp_op_grade WHERE op_id = ? ORDER BY variante_id', [op]);
  return l;
}

/** Ficha vigente da ordem. Com grade é uma só para todas as variantes: quem tem ficha própria sai em outra OP */
function fichaPara(base: Base, produto: number, demandas: Demanda[]): Ficha {
  const achadas = demandas.map((d) => escolherFicha(base, produto, d.variante) ?? falha('O produto não tem ficha técnica aprovada e vigente hoje para a variante escolhida.'));
  const propria = achadas.findIndex((f) => f.variante_id);
  if (demandas.length > 1 && propria >= 0) falha(`A variante ${base.variantes.get(demandas[propria].variante!)?.nome} tem ficha própria: faça uma ordem separada para ela.`);
  return achadas[0];
}

/** Campos que se alteram em qualquer situação aberta */
const livres = (b: any) => ({
  prioridade: numero(b.prioridade, 'Prioridade', { min: 1, max: 9 }),
  inicio_previsto: b.inicio_previsto ? dataIso(b.inicio_previsto, 'Início previsto') : null,
  entrega_prevista: b.entrega_prevista ? dataIso(b.entrega_prevista, 'Entrega prevista') : null,
  observacoes: texto(b.observacoes, 'Observações', 10000),
});

/** Confere a ordem inteira: produto, grade, quantidade, cliente e destino só mudam na planejada */
async function lerOp(c: PoolConnection, s: SessionData, b: any) {
  const [grupo, empresa] = [grupoDa(s), empresaDa(s)];
  const produto = idOuNull(b.produto_id) ?? falha('Escolha o produto.');
  const p = (await detalhesDe(c, grupo, [produto]))[produto] ?? falha('Produto não encontrado.', 404);
  if (p.suprimento !== 'fabricado' && p.suprimento !== 'terceirizado') falha(`${p.nome} não está como fabricado em Itens.`);

  const linhas: Demanda[] = (Array.isArray(b.grade) ? b.grade : [])
    .map((g: any) => ({ variante: idOuNull(g.variante_id), quantidade: numero(g.quantidade_planejada, 'Quantidade da grade', QTD) }))
    .filter((g: Demanda) => g.quantidade);
  const demandas = linhas.length ? linhas : [{ variante: idOuNull(b.variante_id), quantidade: numero(b.quantidade_planejada, 'Quantidade', QTD) || falha('Informe a quantidade.') }];
  const ids = demandas.map((d) => d.variante);
  if (new Set(ids).size < ids.length) falha('A grade tem a mesma variante duas vezes.');
  const ativas = p.variantes.filter((v: any) => Number(v.ativo));
  if (ids.some((v) => v && !ativas.some((x: any) => x.id === v))) falha(`A variante não é de ${p.nome} ou está inativa.`);
  if (ativas.length && ids.includes(null)) falha('Escolha a variante do produto ou preencha a grade.');

  const cliente = idOuNull(b.cliente_id);
  if (cliente) {
    const [[ok]]: any = await c.query('SELECT 1 FROM cad_pessoas WHERE id = ? AND grupo_id = ?', [cliente, grupo]);
    if (!ok) falha('Cliente não encontrado neste grupo.');
  }
  const destino = idOuNull(b.localizacao_destino_id);
  if (destino) {
    const [[ok]]: any = await c.query("SELECT 1 FROM cad_produtos_localizacoes WHERE id = ? AND empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros')", [destino, empresa]);
    if (!ok) falha('Destino do acabado: localização não encontrada nesta filial.');
  }
  const ficha = fichaPara(await carregarBase(c, { grupo, empresa, data: await hojeSql(c), produtoId: produto }), produto, demandas);
  const comGrade = demandas.length > 1; // uma variante só não é grade
  return {
    dados: {
      ...livres(b), tipo: opcao(b.tipo ?? 'normal', ['normal', 'amostra'] as const, 'Tipo'), produto_id: produto, variante_id: comGrade ? null : demandas[0].variante, ficha_id: ficha.id, cliente_id: cliente,
      quantidade_planejada: r4(demandas.reduce((t, d) => t + d.quantidade, 0)), unidade: String(p.unidade).slice(0, 6), localizacao_destino_id: destino,
    },
    grade: comGrade ? demandas : [],
  };
}

export async function criar(c: PoolConnection, s: SessionData, b: any, { pai = null, origem = 'manual' }: { pai?: number | null; origem?: 'manual' | 'dav' | 'mrp' } = {}) {
  const { dados, grade } = await lerOp(c, s, b);
  const empresa = empresaDa(s);
  const num = await proximoNumero(c, empresa, 'op');
  const [res]: any = await c.query('INSERT INTO pcp_ops SET ?, data_emissao = CURDATE()', [{ ...dados, origem, op_pai_id: pai, empresa_id: empresa, numero: num, usuario_id: s.userId }]);
  await gravarGrade(c, res.insertId, grade);
  return { id: res.insertId as number, numero: num };
}

async function gravarGrade(c: PoolConnection, op: number, grade: Demanda[]) {
  await c.query('DELETE FROM pcp_op_grade WHERE op_id = ?', [op]);
  if (grade.length) await c.query('INSERT INTO pcp_op_grade (op_id, variante_id, quantidade_planejada) VALUES ?', [grade.map((g) => [op, g.variante, g.quantidade])]);
}

/** Livre na filial: saldo físico − reservado − o que as ordens liberadas ainda vão consumir. Chave: produto|variante */
export async function livreDe(c: Db, empresa: number, produtos: number[]): Promise<Map<string, number>> {
  if (!produtos.length) return new Map();
  const [saldo]: any = await c.query(
    `SELECT l.produto_id, COALESCE(l.variante_id, 0) AS v, SUM(s.quantidade - s.reservado) AS q FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE lc.empresa_id = ? AND lc.tipo NOT IN ('virtual', 'terceiros') AND l.produto_id IN (?) GROUP BY l.produto_id, COALESCE(l.variante_id, 0)`, [empresa, produtos]);
  const [preso]: any = await c.query(
    `SELECT m.op_id, m.produto_id, COALESCE(m.variante_id, 0) AS v, SUM(GREATEST(m.quantidade_prevista - m.quantidade_consumida + m.quantidade_devolvida, 0)) AS q
       FROM pcp_op_materiais m JOIN pcp_ops o ON o.id = m.op_id
      WHERE o.empresa_id = ? AND o.status IN ('liberada', 'em_producao', 'pausada') AND m.propriedade = 'proprio' AND m.baixa <> 'nao_baixa' AND m.produto_id IN (?)
      GROUP BY m.op_id, m.produto_id, COALESCE(m.variante_id, 0)`, [empresa, produtos]);
  const m = new Map<string, number>(saldo.map((x: any) => [`${x.produto_id}|${x.v}`, Number(x.q)]));
  // O que a ordem já mandou ao terceiro saiu do saldo acima: não prende de novo
  const fora = await foraDe(c, empresa, produtos);
  for (const x of preso) m.set(`${x.produto_id}|${x.v}`, (m.get(`${x.produto_id}|${x.v}`) ?? 0) - Math.max(0, Number(x.q) - (fora.get(`${x.op_id}|${x.produto_id}|${x.v}`) ?? 0)));
  return m;
}

/**
 * Tudo o que a liberação vai gravar; `erros` diz o que a impede. `escolha` = materiais (produto|variante) que saem do que o cliente da ordem mandou;
 * sem ela, todos os que o cliente tem livres no bastante
 */
export async function prever(c: Db, s: SessionData, op: any, escolha?: string[]) {
  const [grupo, empresa] = [grupoDa(s), empresaDa(s)];
  const cfg = await configDa(empresa);
  const grade = await gradeDe(c, op.id);
  const demandas: Demanda[] = grade.length ? grade.map((g) => ({ variante: g.variante_id, quantidade: Number(g.quantidade_planejada) })) : [{ variante: op.variante_id, quantidade: Number(op.quantidade_planejada) }];
  const base = await carregarBase(c, { grupo, empresa, data: await hojeSql(c as PoolConnection), produtoId: op.produto_id });
  const ficha = fichaPara(base, op.produto_id, demandas);
  const raiz: No = { ...somarArvores(demandas.map((d) => montar(base, ficha, d.variante, d.quantidade).arvore)), variante_id: op.variante_id };

  const erros = new Set<string>();
  const nos: No[] = [];
  const descer = (n: No) => {
    nos.push(n);
    if (n.aviso && !n.reserva) erros.add(`${n.sku} ${n.nome}: ${n.aviso}.`);
    n.filhos.forEach(descer);
  };
  descer(raiz);

  // A ficha é do grupo e o centro é de uma filial: o de outra vale pelo mesmo código aqui
  const idsOps = [...new Set(nos.flatMap((n) => n.operacoes.map((o) => o.id)))];
  const [ops]: any = await c.query(
    `SELECT o.*, ct.codigo AS centro_codigo, aqui.id AS centro_aqui, aqui.departamento_id AS depto_centro, aqui.eficiencia_pct, aqui.custo_hora_maquina, aqui.custo_hora_mo, aqui.taxa_ggf_hora, dq.id AS depto_aqui
       FROM pcp_ficha_operacoes o LEFT JOIN pcp_centros_trabalho ct ON ct.id = o.centro_trabalho_id
       LEFT JOIN pcp_centros_trabalho aqui ON aqui.empresa_id = ? AND aqui.codigo = ct.codigo AND aqui.ativo = 1
       LEFT JOIN pcp_departamentos d ON d.id = o.departamento_id LEFT JOIN pcp_departamentos dq ON dq.empresa_id = ? AND dq.codigo = d.codigo
      WHERE o.id IN (?)`, [empresa, empresa, idsOps.length ? idsOps : [0]]);
  const detOps = new Map<number, DetOperacao & { linha: any }>();
  for (const o of ops) {
    if (o.centro_trabalho_id && !o.centro_aqui) erros.add(`Operação ${o.sequencia} (${o.descricao}): o centro ${o.centro_codigo} não existe ou está inativo nesta filial.`);
    detOps.set(o.id, {
      linha: o, etapa: o.etapa, centro_trabalho_id: o.centro_aqui, departamento_id: o.depto_aqui ?? o.depto_centro, setup_min: Number(o.setup_min), tempo_unitario_min: Number(o.tempo_unitario_min),
      custo_externo_unit: Number(o.custo_externo_unit), eficiencia_pct: Number(o.eficiencia_pct), hora_maquina: Number(o.custo_hora_maquina), hora_mo: Number(o.custo_hora_mo), hora_ggf: Number(o.taxa_ggf_hora),
    });
  }

  const idsItens = nos.flatMap((n) => n.item_id ?? []);
  const [itens]: any = await c.query(
    `SELECT i.id, i.operacao_id, i.subficha_id, i.baixa, pi.baixa AS baixa_item, p.servico, dq.id AS departamento_id
       FROM pcp_ficha_itens i JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN pcp_itens pi ON pi.produto_id = i.produto_id
       LEFT JOIN pcp_departamentos d ON d.id = i.departamento_id LEFT JOIN pcp_departamentos dq ON dq.empresa_id = ? AND dq.codigo = d.codigo WHERE i.id IN (?)`, [empresa, idsItens.length ? idsItens : [0]]);
  const detItens = new Map<number, DetItem & { baixa: string }>(itens.map((i: any) => [i.id, {
    operacao_id: i.operacao_id, subficha_id: i.subficha_id, departamento_id: i.departamento_id,
    baixa: Number(i.servico) ? 'nao_baixa' : [i.baixa, i.baixa_item, cfg.baixa_padrao].find((b) => b && b !== 'padrao'),
  }]));

  const [deps]: any = await c.query('SELECT id, pai_id, nome FROM pcp_departamentos WHERE empresa_id = ?', [empresa]);
  const pais = new Map<number, number | null>(deps.map((d: any) => [d.id, d.pai_id]));
  const setor = (d: number | null): number | null => (d && pais.get(d) ? setor(pais.get(d)!) : d);
  const [rateios]: any = await c.query('SELECT ficha_id, SUM(rateio_custo_pct) AS pct FROM pcp_ficha_subprodutos WHERE ficha_id IN (?) GROUP BY ficha_id', [[...base.fichas.keys()]]);

  const contexto = {
    operacoes: detOps, itens: detItens, produto: (id: number) => base.produtos.get(id)!, setor, porDepartamento: cfg.gera_of_por === 'departamento', custo: base.custo,
    rateio: (f: number) => Number(rateios.find((x: any) => x.ficha_id === f)?.pct ?? 0),
  };
  let plano = planejar(raiz, contexto);
  // Material do cliente: o que ele mandou e ainda não está em outra ordem. Sai sem custo do padrão
  const chave = (p: number, v: number | null) => `${p}|${v ?? 0}`;
  const doCliente = new Map<string, number>();
  for (const i of await livresDoCliente(c, empresa, op.cliente_id, plano.materiais.map((m) => m.produto_id), op.id)) doCliente.set(chave(i.produto_id, i.variante_id), r4((doCliente.get(chave(i.produto_id, i.variante_id)) ?? 0) + i.livre));
  const precisa = new Map<string, number>();
  for (const m of plano.materiais) if (detItens.get(m.item_id)!.baixa !== 'nao_baixa') precisa.set(chave(m.produto_id, m.variante_id), (precisa.get(chave(m.produto_id, m.variante_id)) ?? 0) + m.quantidade);
  const escolhidos = new Set((escolha ?? [...precisa.keys()].filter((k) => (doCliente.get(k) ?? 0) >= r4(precisa.get(k)!))).filter((k) => precisa.has(k) && doCliente.has(k)));
  if (escolhidos.size) plano = planejar(raiz, { ...contexto, doCliente: (p, v) => escolhidos.has(chave(p, v)) });
  const livre = await livreDe(c, empresa, [...new Set(plano.materiais.map((m) => m.produto_id))]);
  return {
    ficha, grade, plano, detOps, detItens, erros: [...erros], doCliente, escolhidos,
    livre: (p: number, v: number | null) => livre.get(`${p}|${v ?? 0}`) ?? 0,
    nome: (produto: number, variante: number | null) => {
      const p = base.produtos.get(produto)!;
      return { sku: p.sku, produto: p.nome, unidade: p.unidade, variante: variante ? base.variantes.get(variante)?.nome ?? null : null };
    },
    departamento: (id: number | null): string | null => deps.find((d: any) => d.id === id)?.nome ?? null,
  };
}

/** O lote é do grupo e o número da OP é da filial: a filial entra no número */
/** Um número por produto e variante: é o que vai no código de barras, e o erp-estoque não aceita o mesmo código em dois */
export const numeroLote = (op: any, variante: number | null = op.variante_id, produto: number = op.produto_id) =>
  `OP${op.empresa_id}-${String(op.numero).padStart(6, '0')}${produto === op.produto_id ? '' : `-P${produto}`}${(variante ?? null) === (produto === op.produto_id ? op.variante_id ?? null : null) ? '' : `-${variante}`}`;

/** Lote do acabado (ou do subproduto): o da ordem, quando o produto controla lote; senão o "0" (a chave única não pega variante nula: quem chama trava o produto) */
export async function loteDe(c: PoolConnection, grupo: number, op: any, variante: number | null, controla: boolean, validade: string | null, produto: number = op.produto_id): Promise<number> {
  const num = controla ? numeroLote(op, variante, produto) : '0';
  const [[ja]]: any = await c.query('SELECT id FROM cad_produtos_lotes WHERE produto_id = ? AND COALESCE(variante_id, 0) = ? AND numero_lote = ? ORDER BY id LIMIT 1 FOR UPDATE', [produto, variante ?? 0, num]);
  if (ja) return ja.id;
  const [res]: any = await c.query(`INSERT INTO cad_produtos_lotes SET ?${controla ? ', data_fabricacao = CURDATE()' : ''}`, [{
    grupo_id: grupo, codigo: num, numero_lote: num, produto_id: produto, variante_id: variante, ...(controla ? { data_validade: validade, observacao: `Ordem de produção ${op.numero}` } : {}),
  }]);
  return res.insertId;
}

async function liberar(c: PoolConnection, s: SessionData, op: any, b: any) {
  const [empresa, grupo] = [empresaDa(s), grupoDa(s)];
  const { ficha, grade, plano, detOps, detItens, erros, escolhidos, nome } = await prever(c, s, op, Array.isArray(b?.cliente) ? b.cliente.map(String) : undefined);
  if (erros.length) falha(`Não dá para liberar. ${erros.join(' ')}`);

  const idsOf: number[] = [];
  const idsOperacao = new Map<string, number>();
  const etiquetas: Parameters<typeof criarEtiquetas>[2] = [['op', op.id]];
  for (const [i, of] of plano.ofs.entries()) {
    // Começa já a OF que não espera outra; dentro dela, as operações da primeira etapa
    const pronta = !plano.ofs.some((x) => x.pai === i);
    const etapa = Math.min(...of.operacoes.map((o) => o.etapa));
    const [res]: any = await c.query('INSERT INTO pcp_ofs SET ?', [{
      op_id: op.id, sequencia: i + 1, nivel: of.nivel, produto_id: of.produto_id, variante_id: of.variante_id, ficha_id: of.ficha_id, departamento_id: of.departamento_id, quantidade: r4(of.quantidade),
      terceirizada: of.terceirizada ? 1 : 0, status: pronta ? 'liberada' : 'aguardando',
    }]);
    idsOf.push(res.insertId);
    etiquetas.push(['of', res.insertId]);
    for (const o of of.operacoes) {
      const { linha } = detOps.get(o.ficha_operacao_id)!;
      const [ro]: any = await c.query('INSERT INTO pcp_of_operacoes SET ?', [{
        of_id: res.insertId, ficha_operacao_id: o.ficha_operacao_id, sequencia: o.sequencia, etapa: o.etapa, descricao: o.descricao, tipo: o.tipo, centro_trabalho_id: o.centro_trabalho_id, fornecedor_id: linha.fornecedor_id,
        quantidade_prevista: r4(o.quantidade), setup_previsto_min: r2(o.setup), tempo_previsto_min: r2(o.tempo), inspecao: linha.inspecao, plano_inspecao_id: linha.plano_inspecao_id,
        status: pronta && o.etapa === etapa ? 'liberada' : 'aguardando',
      }]);
      idsOperacao.set(o.chave, ro.insertId);
      etiquetas.push(['operacao', ro.insertId]);
    }
  }
  for (const [i, of] of plano.ofs.entries()) if (of.pai !== null) await c.query('UPDATE pcp_ofs SET of_pai_id = ? WHERE id = ?', [idsOf[of.pai], idsOf[i]]);

  // Material do cliente: uma linha por item recebido de onde sai (travados: outra liberação não usa o mesmo), com baixa junto com o que fica pronto
  const recebidos = escolhidos.size ? await livresDoCliente(c, empresa, op.cliente_id, plano.materiais.map((m) => m.produto_id), op.id, 'FOR UPDATE OF i') : [];
  const materiais: unknown[][] = [];
  for (const m of plano.materiais) {
    const inicio = [op.id, idsOf[m.of], m.chave_operacao ? idsOperacao.get(m.chave_operacao) : null, m.item_id, m.departamento_id, m.produto_id, m.variante_id];
    if (!escolhidos.has(`${m.produto_id}|${m.variante_id ?? 0}`)) {
      materiais.push([...inicio, 'proprio', null, r6(m.quantidade), m.perda_pct, detItens.get(m.item_id)!.baixa, r6(m.custo)]);
      continue;
    }
    const deste = recebidos.filter((i) => i.produto_id === m.produto_id && (i.variante_id ?? 0) === (m.variante_id ?? 0));
    const n = nome(m.produto_id, m.variante_id);
    const partes = repartirCliente(deste, r6(m.quantidade)) ?? falha(`${n.sku} ${n.produto}${n.variante ? ` ${n.variante}` : ''}: do cliente há ${br(deste.reduce((t, i) => t + i.livre, 0))} ${n.unidade} livres, e a ordem precisa de ${br(m.quantidade)}. Lance o recebimento de mais em Terceiros ou desligue "Do cliente".`, 409);
    for (const x of partes) materiais.push([...inicio, 'terceiro', x.item, x.q, m.perda_pct, 'backflush', 0]);
  }
  if (materiais.length)
    await c.query('INSERT INTO pcp_op_materiais (op_id, of_id, of_operacao_id, ficha_item_id, departamento_id, produto_id, variante_id, propriedade, remessa_item_id, quantidade_prevista, perda_pct, baixa, custo_padrao_unit) VALUES ?', [materiais]);
  await criarEtiquetas(c, empresa, etiquetas);
  // A perda prevista já está na quantidade do material: não há linha de refugo no padrão
  const k = plano.custos;
  await c.query('INSERT INTO pcp_op_custos SET ?', [{ op_id: op.id, elemento: 'material', valor_padrao: r2(k.material) }]);
  for (const e of ['mao_obra', 'maquina', 'ggf'] as const) await c.query('INSERT INTO pcp_op_custos SET ?', [{ op_id: op.id, elemento: e, valor_padrao: r2(k[e]), horas_padrao: r4(k.horas) }]);
  for (const e of ['terceiros', 'credito_subproduto'] as const) await c.query('INSERT INTO pcp_op_custos SET ?', [{ op_id: op.id, elemento: e, valor_padrao: r2(k[e]) }]);

  const [[p]]: any = await c.query('SELECT controla_lote FROM cad_produtos WHERE id = ? FOR UPDATE', [op.produto_id]);
  const validade = b?.validade ? dataIso(b.validade, 'Validade do lote') : null;
  const lotes: number[] = [];
  for (const v of grade.length ? grade.map((g) => g.variante_id) : [op.variante_id]) lotes.push(await loteDe(c, grupo, op, v, !!Number(p.controla_lote), validade));

  // Subconjuntos para estoque: uma ordem planejada para cada um que a tela pediu
  const filhas: { id: number; numero: number }[] = [];
  for (const f of Array.isArray(b?.filhas) ? b.filhas : []) {
    const quantidade = numero(f.quantidade, 'Quantidade da ordem filha', QTD);
    if (!quantidade) continue;
    const x = plano.filhas.find((y) => y.produto_id === Number(f.produto_id) && (y.variante_id ?? 0) === Number(f.variante_id ?? 0)) ?? falha('A estrutura mudou: abra a liberação de novo.', 409);
    filhas.push(await criar(c, s, { ...x, quantidade_planejada: quantidade, prioridade: op.prioridade, cliente_id: op.cliente_id, entrega_prevista: op.inicio_dia ?? op.entrega_prevista }, { pai: op.id }));
  }
  await c.query(`UPDATE pcp_ops SET status = 'liberada', liberada_em = NOW(), ficha_id = ?, lote_id = ?, custo_padrao_unit = ?, ${TOCA} WHERE id = ?`, [ficha.id, grade.length ? null : lotes[0], r6(k.total / Number(op.quantidade_planejada)), op.id]);
  return { filhas, requisicoes: b?.requisitar ? await pedirTudo(c, s, op) : [] };
}

/** Só se cancela sem movimento, ou com tudo estornado. As ordens filhas continuam: o que fizerem vai para o estoque */
export async function cancelar(c: PoolConnection, op: any, b: any) {
  const motivo = texto(b?.motivo, 'Motivo', 255) ?? falha('Informe o motivo do cancelamento.');
  const [[m]]: any = await c.query(
    `SELECT (SELECT COUNT(*) FROM pcp_apontamentos WHERE op_id = ? AND estornado = 0 AND estorno_de_id IS NULL) AS apontamentos, (SELECT COUNT(*) FROM pcp_producoes WHERE op_id = ? AND estornado = 0) AS producoes,
            (SELECT COALESCE(SUM(IF(tipo = 'devolucao', -quantidade, quantidade)), 0) FROM pcp_consumos WHERE op_id = ? AND estornado = 0) AS consumo`, [op.id, op.id, op.id]);
  if (m.apontamentos || m.producoes || Number(m.consumo)) falha('A ordem já tem apontamento, consumo ou entrada de produção: estorne antes de cancelar.', 409);
  await semRemessaAberta(c, op.id);
  const corte = await corteAberto(c, op.id);
  if (corte) falha(`A OP está na ordem de corte ${corte.numero}: tire-a de lá, ou cancele o corte, antes.`, 409);
  await c.query(
    `UPDATE pcp_etiquetas SET ativo = 0 WHERE (tipo = 'op' AND referencia_id = ?) OR (tipo = 'of' AND referencia_id IN (SELECT id FROM pcp_ofs WHERE op_id = ?))
        OR (tipo = 'operacao' AND referencia_id IN (SELECT x.id FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id WHERE f.op_id = ?))`, [op.id, op.id, op.id]);
  await inutilizar(c, op.id);
  const [abertas]: any = await c.query("SELECT id FROM pcp_requisicoes WHERE op_id = ? AND status IN ('aberta', 'em_separacao', 'parcial') FOR UPDATE", [op.id]);
  await cancelarRequisicoes(c, abertas.map((x: any) => x.id));
  await c.query("UPDATE pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id SET x.status = 'cancelada' WHERE f.op_id = ?", [op.id]);
  await c.query("UPDATE pcp_ofs SET status = 'cancelada' WHERE op_id = ?", [op.id]);
  await c.query(`UPDATE pcp_ops SET status = 'cancelada', cancelada_em = NOW(), observacoes = CONCAT_WS('\n', NULLIF(observacoes, ''), ?), ${TOCA} WHERE id = ?`, [`Cancelada: ${motivo}`, op.id]);
}

const DE: Record<string, string[]> = {
  firmar: ['planejada'], desfirmar: ['firmada'], liberar: ['planejada', 'firmada'], cancelar: ['planejada', 'firmada', 'liberada', 'em_producao', 'pausada'],
};

export function createOpsRouter() {
  const r = Router();

  // ponytail: traz todas as ordens da filial e a lista pagina na tela; filtrar por período aqui quando passarem de dezenas de milhares
  r.get('/ops', rota(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT o.id, o.numero, o.tipo, o.status, p.sku, p.nome AS produto, ${NOME_VARIANTE('o.variante_id')} AS variante, (SELECT COUNT(*) FROM pcp_op_grade g WHERE g.op_id = o.id) AS grade, f.revisao,
              o.quantidade_planejada, o.quantidade_produzida, o.unidade, o.prioridade, o.data_emissao, ${DATA('o.inicio_previsto')} AS inicio_previsto, o.entrega_prevista,
              (o.entrega_prevista < CURDATE() AND o.status NOT IN ('concluida', 'encerrada', 'cancelada')) AS atrasada, c.nome AS cliente, m.numero AS op_pai, o.op_pai_id,
              (SELECT GROUP_CONCAT(DISTINCT d.numero ORDER BY d.numero SEPARATOR ', ') FROM pcp_op_pedidos x ${DO_PEDIDO} WHERE x.op_id = o.id) AS pedidos, EXISTS(SELECT 1 FROM pcp_op_pedidos x ${DO_PEDIDO} WHERE x.op_id = o.id AND ${MUDOU}) AS pedido_mudou
         FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id JOIN pcp_fichas f ON f.id = o.ficha_id LEFT JOIN cad_pessoas c ON c.id = o.cliente_id LEFT JOIN pcp_ops m ON m.id = o.op_pai_id
        WHERE o.empresa_id = ? ORDER BY o.numero DESC`, [empresaDa(s)]);
    return l;
  }));

  r.get('/ops/:id', rota(async (req, _res, s) => {
    const [[op]]: any = await pool.query(
      `SELECT o.id, o.numero, o.tipo, o.status, o.produto_id, o.variante_id, f.revisao, o.cliente_id, c.nome AS cliente, o.quantidade_planejada, o.quantidade_produzida, o.unidade, o.prioridade, o.data_emissao,
              ${DATA('o.inicio_previsto')} AS inicio_previsto, o.entrega_prevista, ${DATA('o.liberada_em')} AS liberada_em, o.localizacao_destino_id, o.custo_padrao_unit, o.observacoes, ${VERSAO} AS versao,
              l.numero_lote AS lote, m.numero AS op_pai
         FROM pcp_ops o JOIN pcp_fichas f ON f.id = o.ficha_id LEFT JOIN cad_pessoas c ON c.id = o.cliente_id LEFT JOIN cad_produtos_lotes l ON l.id = o.lote_id LEFT JOIN pcp_ops m ON m.id = o.op_pai_id
        WHERE o.id = ? AND o.empresa_id = ?`, [idOuNull(req.params.id), empresaDa(s)]);
    if (!op) falha('Ordem não encontrada.', 404);
    const [ofs]: any = await pool.query(
      `SELECT f.id, f.sequencia, f.nivel, pai.sequencia AS alimenta, p.sku, p.nome AS produto, ${NOME_VARIANTE('f.variante_id')} AS variante, x.revisao, d.nome AS departamento, f.quantidade, COALESCE(u.sigla, 'UN') AS unidade, f.terceirizada, f.status
         FROM pcp_ofs f JOIN cad_produtos p ON p.id = f.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_fichas x ON x.id = f.ficha_id
         LEFT JOIN pcp_departamentos d ON d.id = f.departamento_id LEFT JOIN pcp_ofs pai ON pai.id = f.of_pai_id WHERE f.op_id = ? ORDER BY f.sequencia`, [op.id]);
    const [operacoes]: any = await pool.query(
      `SELECT x.id, x.of_id, x.sequencia, x.etapa, x.descricao, x.tipo, IF(x.tipo = 'externa', p.nome, CONCAT(ct.codigo, ' - ', ct.nome)) AS onde, x.quantidade_prevista, x.setup_previsto_min, x.tempo_previsto_min, x.quantidade_boa, x.quantidade_refugo, x.tempo_real_min, x.status, (f.produto_id = ? AND f.variante_id IS NULL) AS com_grade
         FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id LEFT JOIN cad_pessoas p ON p.id = x.fornecedor_id WHERE f.op_id = ? ORDER BY f.sequencia, x.sequencia`, [op.produto_id, op.id]);
    const [materiais]: any = await pool.query(
      `SELECT m.id, f.sequencia AS of_sequencia, x.sequencia AS operacao, d.nome AS departamento, p.sku, p.nome AS produto, ${NOME_VARIANTE('m.variante_id')} AS variante, COALESCE(u.sigla, 'UN') AS unidade,
              m.quantidade_prevista, m.quantidade_consumida - m.quantidade_devolvida AS consumido, m.baixa, m.custo_padrao_unit, m.quantidade_prevista * m.custo_padrao_unit AS custo_total,
              m.propriedade, rr.numero AS recebimento
         FROM pcp_op_materiais m JOIN cad_produtos p ON p.id = m.produto_id LEFT JOIN pcp_remessa_itens ri ON ri.id = m.remessa_item_id LEFT JOIN pcp_remessas rr ON rr.id = ri.remessa_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_ofs f ON f.id = m.of_id
         LEFT JOIN pcp_of_operacoes x ON x.id = m.of_operacao_id LEFT JOIN pcp_departamentos d ON d.id = m.departamento_id WHERE m.op_id = ? ORDER BY f.sequencia, m.id`, [op.id]);
    const [custos]: any = await pool.query('SELECT elemento, valor_padrao, horas_padrao FROM pcp_op_custos WHERE op_id = ? ORDER BY elemento', [op.id]);
    const [filhas]: any = await pool.query(
      // Filhas, netas…: cada uma logo abaixo da mãe, pelo número
      `WITH RECURSIVE t AS (
         SELECT id, 1 AS nivel, CAST(LPAD(numero, 10, '0') AS CHAR(1000)) AS caminho FROM pcp_ops WHERE op_pai_id = ?
         UNION ALL SELECT o.id, t.nivel + 1, CONCAT(t.caminho, '/', LPAD(o.numero, 10, '0')) FROM pcp_ops o JOIN t ON o.op_pai_id = t.id)
       SELECT o.id, o.numero, t.nivel, m.numero AS op_pai, p.sku, p.nome AS produto, o.quantidade_planejada, o.unidade, o.entrega_prevista, o.status
         FROM t JOIN pcp_ops o ON o.id = t.id JOIN pcp_ops m ON m.id = o.op_pai_id JOIN cad_produtos p ON p.id = o.produto_id ORDER BY t.caminho`, [op.id]);
    const pedidos = await comNomes((await ligacoesDe(pool, 'x.op_id = ?', [op.id])).map((l) => ({ ...l, sobra: sobra(l), produto_id: op.produto_id, variante_id: l.variante })));
    const vendas = process.env.VENDAS_URL?.replace(/\/$/, '');
    return { pedidos, faturar: vendas ? `${vendas}/faturar` : null, op: { ...op, grade: await gradeDe(pool, op.id) }, produto: (await detalhesDe(pool, grupoDa(s), [op.produto_id]))[op.produto_id], ofs, operacoes, materiais, custos, filhas };
  }));

  r.post('/ops', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    return gravar(s, (c) => criar(c, s, req.body ?? {}));
  }));

  r.put('/ops/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.op.criar');
    const b = req.body ?? {};
    await gravar(s, async (c) => {
      const op = await travar(c, s, req.params.id);
      if (['concluida', 'encerrada', 'cancelada'].includes(op.status)) falha('A ordem está fechada: não aceita alteração.', 409);
      if (b.versao !== op.versao) falha('A ordem foi alterada por outra pessoa enquanto você editava: abra de novo.', 409);
      const nova = op.status === 'planejada' ? await lerOp(c, s, b) : null;
      if (nova) await conferirPedidos(c, op.id, nova.dados.produto_id, nova.grade.length ? nova.grade.map((g) => g.variante) : [nova.dados.variante_id]);
      const { dados, grade } = nova ?? { dados: livres(b), grade: null };
      await c.query(`UPDATE pcp_ops SET ?, ${TOCA} WHERE id = ?`, [dados, op.id]);
      if (grade) await gravarGrade(c, op.id, grade);
    });
  }));

  /** O que a liberação vai gerar, para conferir antes */
  r.get('/ops/:id/liberacao', rota(async (req, _res, s) => {
    const [[op]]: any = await pool.query(`SELECT o.*, p.controla_lote, ${VERSAO} AS versao FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id WHERE o.id = ? AND o.empresa_id = ?`, [idOuNull(req.params.id), empresaDa(s)]);
    if (!op) falha('Ordem não encontrada.', 404);
    if (!DE.liberar.includes(op.status)) falha('Só a ordem planejada ou confirmada pode ser liberada.', 409);
    const x = await prever(pool, s, op, typeof req.query.cliente === 'string' ? req.query.cliente.split(',').filter(Boolean) : undefined);
    // O mesmo material aparece uma vez, com o total da ordem: o saldo é um só
    const somados = new Map<string, any>();
    for (const m of x.plano.materiais) {
      const chave = `${m.produto_id}|${m.variante_id ?? 0}`;
      const a = somados.get(chave) ?? {
        chave, ...x.nome(m.produto_id, m.variante_id), baixa: x.detItens.get(m.item_id)!.baixa, quantidade: 0, livre: x.livre(m.produto_id, m.variante_id), custo_total: 0,
        do_cliente: x.escolhidos.has(chave), cliente_livre: x.doCliente.get(chave) ?? null,
      };
      somados.set(chave, { ...a, quantidade: a.quantidade + m.quantidade, custo_total: a.custo_total + m.quantidade * m.custo });
    }
    return {
      versao: op.versao, revisao: x.ficha.revisao, cliente: x.doCliente.size > 0, erros: x.erros, controla_lote: !!Number(op.controla_lote), custos: x.plano.custos,
      ofs: x.plano.ofs.map((o, i) => ({ sequencia: i + 1, nivel: o.nivel, ...x.nome(o.produto_id, o.variante_id), departamento: x.departamento(o.departamento_id), quantidade: o.quantidade, operacoes: o.operacoes.length, minutos: o.operacoes.reduce((t, y) => t + y.tempo, 0) })),
      materiais: [...somados.values()],
      filhas: x.plano.filhas.map((f) => {
        const livre = x.livre(f.produto_id, f.variante_id);
        return { ...f, ...x.nome(f.produto_id, f.variante_id), necessario: r4(f.quantidade), livre, quantidade: r4(Math.max(0, f.quantidade - Math.max(0, livre))) };
      }),
    };
  }));

  r.post('/ops/:id/:acao(firmar|desfirmar|liberar|cancelar)', rota(async (req, _res, s) => {
    const acao = req.params.acao;
    await exigir(s, acao === 'liberar' ? 'pcp.op.liberar' : acao === 'cancelar' ? 'pcp.op.cancelar' : 'pcp.op.criar');
    return gravar(s, async (c) => {
      const op = await travar(c, s, req.params.id);
      if (!DE[acao].includes(op.status)) falha('A situação da ordem mudou: atualize a lista.', 409);
      if (acao === 'cancelar') return cancelar(c, op, req.body);
      if (acao === 'liberar') {
        if (req.body?.versao !== op.versao) falha('A ordem foi alterada depois da conferência: abra a liberação de novo.', 409);
        return liberar(c, s, op, req.body);
      }
      await c.query(`UPDATE pcp_ops SET status = ?, ${TOCA} WHERE id = ?`, [acao === 'firmar' ? 'firmada' : 'planejada', op.id]);
    });
  }));

  return r;
}
