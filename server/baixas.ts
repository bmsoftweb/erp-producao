import type { PoolConnection } from 'mysql2/promise';
import { mesmoLote, q4, sugerir } from '../lib/estoque.js';
import { aBaixar, custoSubprodutos, parcela } from '../lib/producao.js';
import type { atualizarSituacao } from './apontamentos.js';
import { acertarCliente, doCliente } from './clientes.js';
import { configDa } from './config.js';
import { corteAberto, DO_CORTE } from './cortes.js';
import { masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { lotesDe, nomeDe, quem, somarNaOp } from './entregas.js';
import { movimentar, travarProdutos } from './estoque.js';
import type { Db } from './explosao.js';
import { falha } from './http.js';
import { loteDe, TOCA } from './ops.js';
import { almoxarifadosDe, cancelarRequisicoes, dentroDe } from './requisicoes.js';
import { reservar, soltarParaEstorno } from './reservas.js';
import { comSerie, desfazerSeries, produzir } from './series.js';
import type { SessionData } from './session.js';
import { remessaAberta } from './terceiros.js';

/**
 * Baixa automática (backflush) e entrada do pronto: o que é comum ao escritório (producoes.ts) e ao apontamento (apontamentos.ts).
 * Referência dos movimentos: baixa da operação → pcp_apontamento (o apontamento); entrada, com o que ela baixou → pcp_producao (o id da primeira
 * linha dela em pcp_producoes). No estorno: pcp_estorno_producao → a linha de pcp_producoes; pcp_estorno → a de pcp_consumos.
 */

export const PRODUTO = "p.sku, p.nome AS produto, p.controla_lote, COALESCE(u.sigla, 'UN') AS unidade";
export const DE_PRODUTO = 'JOIN cad_produtos p ON p.id = x.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id';
export const brl = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/** Materiais da ordem com a baixa pedida */
export async function materiaisDe(c: Db, op: number, baixa: 'backflush' | 'requisicao'): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT x.id, x.of_id, x.of_operacao_id, x.departamento_id, x.produto_id, x.variante_id, ${PRODUTO}, i.tipo_item, x.quantidade_prevista, x.quantidade_consumida - x.quantidade_devolvida AS consumido
       FROM pcp_op_materiais x ${DE_PRODUTO} LEFT JOIN pcp_itens i ON i.produto_id = x.produto_id WHERE x.op_id = ? AND x.baixa = ? AND x.propriedade = 'proprio'${baixa === 'backflush' ? ` AND NOT ${DO_CORTE('x')}` : ''} ORDER BY x.id`, [op, baixa]);
  return l;
}

/** Subprodutos das fichas da ordem, com o total previsto e o custo. O item repartido em OFs por setor conta uma vez, na última */
export async function subprodutosDe(c: Db, op: number): Promise<any[]> {
  const [subs]: any = await c.query(
    `SELECT CONCAT(f.id, '-', x.id) AS chave, f.id AS of_id, x.tipo, x.produto_id, x.variante_id, ${PRODUTO}, x.quantidade * f.quantidade / t.quantidade_base AS total, x.rateio_custo_pct
       FROM pcp_ofs f JOIN pcp_fichas t ON t.id = f.ficha_id JOIN pcp_ficha_subprodutos x ON x.ficha_id = t.id ${DE_PRODUTO} LEFT JOIN pcp_ofs pai ON pai.id = f.of_pai_id
      WHERE f.op_id = ? AND (pai.id IS NULL OR pai.nivel <> f.nivel) ORDER BY f.sequencia, x.id`, [op]);
  if (!subs.length) return [];
  const [[k]]: any = await c.query("SELECT COALESCE(SUM(valor_padrao), 0) AS credito FROM pcp_op_custos WHERE op_id = ? AND elemento = 'credito_subproduto'", [op]);
  const [ofs]: any = await c.query('SELECT f.id, f.of_pai_id, (SELECT COALESCE(SUM(m.quantidade_prevista * m.custo_padrao_unit), 0) FROM pcp_op_materiais m WHERE m.of_id = f.id) AS material FROM pcp_ofs f WHERE f.op_id = ?', [op]);
  const material = (of: number): number => ofs.reduce((t: number, f: any) => t + (f.id === of ? Number(f.material) : f.of_pai_id === of ? material(f.id) : 0), 0);
  const custos = custoSubprodutos(subs.map((x: any) => ({ total: Number(x.total), rateio: Number(x.rateio_custo_pct), material: material(x.of_id) })), Number(k.credito));
  return subs.map((x: any, i: number) => ({ ...x, total: Number(x.total), custo: custos[i] }));
}

/** Põe em cada material os lotes do almoxarifado que o atende na baixa automática (sem nenhum do papel dele, os da filial) */
export async function comLotes(c: Db, empresa: number, materiais: any[]) {
  if (!materiais.length) return;
  const escolher = await almoxarifadosDe(c, empresa);
  const locais = new Map<number | null, number[]>();
  for (const m of materiais) {
    m.almoxarifado_id = escolher(m, true);
    if (!locais.has(m.almoxarifado_id)) locais.set(m.almoxarifado_id, await dentroDe(c, empresa, m.almoxarifado_id));
  }
  // O mesmo objeto de lote serve às linhas do mesmo material: o que uma linha usa deixa de estar disponível para a outra
  const lotes = await lotesDe(c, materiais.map((m) => m.produto_id), [...new Set([...locais.values()].flat())]);
  for (const m of materiais) m.lotes = lotes.filter((l) => l.produto_id === m.produto_id && l.variante === (m.variante_id ?? 0) && locais.get(m.almoxarifado_id)!.includes(l.localizacao_id));
}

export const linhasDe = (op: any, grade: any[]): any[] => (grade.length ? grade : [{ variante_id: op.variante_id, quantidade_planejada: op.quantidade_planejada, quantidade_produzida: op.quantidade_produzida }]);

/** `cliente` = a ordem usa material de cliente: o que ela faz fica fora do estoque, sem subprodutos */
export interface Estoque { abertas: number[]; subs: any[]; cliente: boolean }
/**
 * Com a ordem travada, trava o resto do que o estoque precisa: requisições, materiais e produtos. Até aqui, na transação só se lê com FOR UPDATE
 * numa tabela só. A ficha e as OFs não mudam depois da liberação: lidas por fora
 */
export async function travarEstoque(c: PoolConnection, op: any): Promise<Estoque> {
  const [abertas]: any = await c.query("SELECT id FROM pcp_requisicoes WHERE op_id = ? AND status IN ('aberta', 'em_separacao', 'parcial') FOR UPDATE", [op.id]);
  const [usados]: any = await c.query('SELECT produto_id, propriedade FROM pcp_op_materiais WHERE op_id = ? FOR UPDATE', [op.id]);
  const cliente = usados.some((x: any) => x.propriedade === 'terceiro');
  // ponytail: subproduto da ordem do cliente não entra (a sobra é do cliente); tratar quando aparecer o caso
  const subs = cliente ? [] : await subprodutosDe(pool, op.id);
  await travarProdutos(c, [op.produto_id, ...[...usados, ...subs].map((x: any) => x.produto_id)]);
  return { abertas: abertas.map((x: any) => x.id), subs, cliente };
}

export interface Saida { m: any; l: any; q: number; acima?: boolean }
/** Reparte a quantidade pelos lotes e já a tira do disponível deles */
export function tirar(m: any, lotes: any[], q: number): { saidas: Saida[]; tem: number } {
  const partes = sugerir(lotes, q);
  const saidas = lotes.map((l, i) => ({ m, l, q: partes[i] })).filter((x) => x.q);
  for (const x of saidas) x.l.disponivel = q4(Number(x.l.disponivel) - x.q);
  return { saidas, tem: q4(partes.reduce((t, x) => t + x, 0)) };
}

/** O apontamento que disparou o movimento, quando não foi o escritório */
export interface Origem { id: number; operador_id: number | null }

async function consumir(c: PoolConnection, s: SessionData, op: any, saidas: Saida[], referencia: [string, number], a: Origem | null, motivo = '') {
  for (const { m, l, q, acima } of saidas) {
    const mov = await movimentar(c, {
      empresa: empresaDa(s), referencia, usuario: quem(s), tipo: 'producao_saida', produto: m.produto_id, variante: m.variante_id, lote: l.lote_id, localizacao: l.localizacao_id, quantidade: q, custo: null,
      observacao: `Produção — baixa automática da OP ${op.numero}${acima ? `, acima do previsto: ${motivo}` : ''}`, nome: `${nomeDe(m)} (lote ${l.numero_lote})`,
    });
    await c.query('INSERT INTO pcp_consumos SET ?', [{
      empresa_id: empresaDa(s), op_id: op.id, op_material_id: m.id, apontamento_id: a?.id ?? null, operador_id: a?.operador_id ?? null, tipo: 'backflush', produto_id: m.produto_id, variante_id: m.variante_id, lote_id: l.lote_id,
      localizacao_id: l.localizacao_id, quantidade: q, custo_unitario: mov.custo, movimentacao_id: mov.id, usuario_id: s.userId ?? null,
    }]);
    await somarNaOp(c, m.id, 'quantidade_consumida', q, mov.custo, 1);
    m.consumido = q4(Number(m.consumido) + q);
  }
}

/** Tipos de pcp_producoes que são o produto da ordem; os outros são subprodutos */
const DA_ORDEM = ['acabado', 'semiacabado'];
const somarProduzida = async (c: PoolConnection, op: number, variante: number | null, q: number) => {
  await c.query('UPDATE pcp_op_grade SET quantidade_produzida = quantidade_produzida + ? WHERE op_id = ? AND variante_id = ?', [q, op, variante]);
  await c.query('UPDATE pcp_ofs SET quantidade_produzida = quantidade_produzida + ? WHERE op_id = ? AND of_pai_id IS NULL', [q, op]);
};

/** Grava a entrada já conferida: o pronto (`linhas`, com `agora`) pelo custo padrão, os subprodutos pelo rateio e o que sai junto. Devolve o id dela */
export async function gravarEntrada(c: PoolConnection, s: SessionData, op: any, x: { linhas: any[]; subs: any[]; destino: number; saidas: Saida[]; motivo?: string; apontamento?: Origem }): Promise<number> {
  const empresa = empresaDa(s);
  const [[p]]: any = await c.query('SELECT p.sku, p.nome AS produto, p.controla_lote, i.tipo_item FROM cad_produtos p LEFT JOIN pcp_itens i ON i.produto_id = p.id WHERE p.id = ?', [op.produto_id]);
  const [[raiz]]: any = await c.query('SELECT id FROM pcp_ofs WHERE op_id = ? AND of_pai_id IS NULL', [op.id]);
  const prontas = x.linhas.filter((l) => l.agora);
  const entram: any[] = [
    ...prontas.map((l) => ({
      tipo: p.tipo_item === 'semiacabado' ? 'semiacabado' : 'acabado', of_id: raiz?.id ?? null, produto_id: op.produto_id, variante_id: l.variante_id, quantidade: l.agora, custo: Number(op.custo_padrao_unit), nome: nomeDe(p), controla: Number(p.controla_lote), lote: op.lote_id,
    })),
    ...x.subs.filter((y) => y.quantidade).map((y) => ({ ...y, nome: nomeDe(y), controla: Number(y.controla_lote) })),
  ];
  const gravadas: { id: number; lote: number; e: any }[] = [];
  for (const e of entram) {
    const lote = e.lote ?? (await loteDe(c, grupoDa(s), op, e.variante_id, !!e.controla, null, e.produto_id));
    const [res]: any = await c.query('INSERT INTO pcp_producoes SET ?', [{
      empresa_id: empresa, op_id: op.id, of_id: e.of_id, apontamento_id: x.apontamento?.id ?? null, tipo: e.tipo, produto_id: e.produto_id, variante_id: e.variante_id, lote_id: lote, localizacao_id: x.destino, quantidade: e.quantidade,
      custo_unitario: e.custo, usuario_id: s.userId ?? null,
    }]);
    gravadas.push({ id: res.insertId, lote, e });
  }
  const entrada = gravadas[0].id;
  await consumir(c, s, op, x.saidas, ['pcp_producao', entrada], x.apontamento ?? null, x.motivo);
  // Ordem do cliente: o produto fica pronto para devolver, fora do estoque (sem movimento, reserva nem série)
  const cliente = await doCliente(c, op.id);
  for (const { id, lote, e } of cliente ? [] : gravadas) {
    const mov = await movimentar(c, {
      empresa, referencia: ['pcp_producao', entrada], usuario: quem(s), tipo: 'producao_entrada', produto: e.produto_id, variante: e.variante_id, lote, localizacao: x.destino, quantidade: e.quantidade, custo: e.custo,
      observacao: `Produção — entrada da OP ${op.numero} (${e.tipo})`, nome: e.nome,
    });
    await c.query('UPDATE pcp_producoes SET movimentacao_id = ? WHERE id = ?', [mov.id, id]);
    if (!DA_ORDEM.includes(e.tipo)) continue;
    await reservar(c, s, op, e.variante_id, { lote, localizacao: x.destino }, e.quantidade);
    await produzir(c, op, e.variante_id, id, e.quantidade);
  }
  for (const l of prontas) await somarProduzida(c, op.id, l.variante_id, l.agora);
  if (cliente) await acertarCliente(c, s, op, x.destino, x.apontamento ?? null);
  return entrada;
}

export async function concluirOrdem(c: PoolConnection, op: number, requisicoes: number[]) {
  await cancelarRequisicoes(c, requisicoes);
  await c.query("UPDATE pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id SET x.status = 'concluida' WHERE f.op_id = ?", [op]);
  await c.query("UPDATE pcp_ofs SET status = 'concluida', fim_real = NOW() WHERE op_id = ?", [op]);
  await c.query(`UPDATE pcp_ops SET status = 'concluida', fim_real = NOW(), ${TOCA} WHERE id = ?`, [op]);
}

/** Volta atrás o que entrou e o que saiu, pelos mesmos custos. Nada é apagado. Deixa a ordem em produção; a situação fica com atualizarSituacao() */
export async function voltar(c: PoolConnection, s: SessionData, op: any, entraram: any[], sairam: any[], observacao: string) {
  const mover = (x: any, tipo: 'producao_saida' | 'producao_entrada', ref: string) => movimentar(c, {
    empresa: empresaDa(s), tipo, produto: x.produto_id, variante: x.variante_id, lote: x.lote_id, localizacao: x.localizacao_id, quantidade: Number(x.quantidade), custo: Number(x.custo_unitario), referencia: [ref, x.id], usuario: quem(s),
    observacao, nome: `Não dá para estornar, o produto já saiu do estoque. ${nomeDe(x)}`,
  });
  const [feito]: any = entraram.length ? await c.query('SELECT variante_id, SUM(quantidade) AS q FROM pcp_producoes WHERE op_id = ? AND estornado = 0 AND tipo IN (?) GROUP BY variante_id', [op.id, DA_ORDEM]) : [[]];
  const fica = new Map<number | null, number>(feito.map((x: any) => [x.variante_id, Number(x.q)]));
  let total = 0;
  // O material do cliente não volta por aqui: acertarCliente() o acerta com o que fica pronto
  sairam = sairam.filter((x) => x.propriedade !== 'terceiro');
  for (const x of entraram) {
    if (DA_ORDEM.includes(x.tipo) && x.movimentacao_id) {
      fica.set(x.variante_id, q4(fica.get(x.variante_id)! - Number(x.quantidade)));
      await desfazerSeries(c, x.id);
      await soltarParaEstorno(c, s, op, x, fica.get(x.variante_id)!);
    }
    if (x.movimentacao_id) await mover(x, 'producao_saida', 'pcp_estorno_producao');
    if (!DA_ORDEM.includes(x.tipo)) continue;
    total = q4(total + Number(x.quantidade));
    await somarProduzida(c, op.id, x.variante_id, -Number(x.quantidade));
  }
  for (const x of sairam) {
    await mover(x, 'producao_entrada', 'pcp_estorno');
    await somarNaOp(c, x.op_material_id, 'quantidade_consumida', Number(x.quantidade), Number(x.custo_unitario), -1);
  }
  if (entraram.length) await c.query('UPDATE pcp_producoes SET estornado = 1 WHERE id IN (?)', [entraram.map((x) => x.id)]);
  if (sairam.length) await c.query('UPDATE pcp_consumos SET estornado = 1 WHERE id IN (?)', [sairam.map((x) => x.id)]);
  if (entraram.length) await c.query(`UPDATE pcp_ops SET quantidade_produzida = quantidade_produzida - ?, status = 'em_producao', fim_real = NULL, ${TOCA} WHERE id = ?`, [total, op.id]);
  if (entraram.length) await acertarCliente(c, s, op, entraram[0].localizacao_id, null);
}

// ------------------------------------------------------------------------------------------------ no apontamento

type Situacao = Awaited<ReturnType<typeof atualizarSituacao>>;
export interface Feita extends Origem { variante_id: number | null; boa: number }

/** Operação em que o material é baixado: a dele ou, sem nenhuma na ficha, a última da OF */
export const operacaoDa = (m: any, operacoes: { id: number; of_id: number; etapa: number }[]): number | undefined =>
  m.of_operacao_id ?? operacoes.filter((o) => o.of_id === m.of_id).sort((a, b) => a.etapa - b.etapa || a.id - b.id).at(-1)?.id;

/** Quanto de cada variante (0 = sem grade) já passou pela última etapa da OF principal; null = ela não tem operação */
function prontoDe(r: Situacao): ((variante: number | null) => number) | null {
  const raiz = r.k.ofs.find((f) => f.pai === null);
  if (!raiz || !r.operacoes.some((o) => o.of_id === raiz.id)) return null;
  return (v) => (r.k.grade.length ? r.k.daVariante(v!).situacao : r.situacao).ofs.get(raiz.id)?.feito ?? 0;
}

/**
 * Depois de apontar: baixa os materiais da operação e, na última, dá a entrada do que ficou pronto e conclui a ordem.
 * A falta de material não para a fábrica: baixa o que tem e a entrada espera (o escritório resolve em "Dar entrada", ou o próximo apontamento completa).
 * Devolve o que dizer a quem apontou.
 */
export async function aposApontar(c: PoolConnection, s: SessionData, op: any, estoque: Estoque, operacao: number, feitas: Feita[], r: Situacao, lidos: unknown): Promise<string> {
  const empresa = empresaDa(s);
  const avisos: string[] = [];
  const alvo = r.operacoes.find((o) => o.id === operacao)!;
  const pronto = prontoDe(r);
  const raiz = r.situacao.ofs.get(r.k.ofs.find((f) => f.pai === null)?.id);
  const linhas = linhasDe(op, r.k.grade).map((l) => ({ ...l, agora: 0 }));
  const boas = feitas.filter((f) => f.boa > 0);
  let produzida = Number(op.quantidade_produzida);

  if (boas.length) {
    const cfg = await configDa(empresa);
    const materiais = await materiaisDe(c, op.id, 'backflush');
    await comLotes(c, empresa, materiais);
    const codigos = (Array.isArray(lidos) ? lidos : []).slice(0, 50).map(String);
    for (const lido of codigos) {
      const achados = materiais.flatMap((m) => m.lotes.filter((l: any) => mesmoLote(lido, l.numero_lote)));
      if (!achados.length) falha(`O lote ${lido} não é de material desta ordem ou não tem saldo.`);
      if (achados.some((l) => Number(l.vencido))) falha(`O lote ${lido} está vencido.`);
    }
    /** O lido sai primeiro; o resto é o que vence antes, menos no material que só sai com o lote lido */
    const lotesPara = (m: any) => {
      const primeiro = codigos.flatMap((lido) => m.lotes.filter((l: any) => mesmoLote(lido, l.numero_lote)));
      return [...new Set([...primeiro, ...(Number(cfg.exige_lote_mp) && Number(m.controla_lote) ? [] : m.lotes)])];
    };

    const desta = materiais.filter((m) => operacaoDa(m, r.operacoes) === operacao);
    let feito = q4(alvo.boa - boas.reduce((t, f) => t + f.boa, 0));
    for (const f of boas) {
      feito = q4(feito + f.boa);
      await consumir(c, s, op, desta.flatMap((m) => tirar(m, lotesPara(m), aBaixar(m.quantidade_prevista, feito, alvo.previsto, m.consumido)).saidas), ['pcp_apontamento', f.id], f);
    }
    const faltam = desta.filter((m) => aBaixar(m.quantidade_prevista, feito, alvo.previsto, m.consumido) > 0);
    if (faltam.length) avisos.push(`Ficou sem baixar: ${faltam.map(nomeDe).join(', ')}. Avise o escritório.`);

    const ultima = r.k.ofs.some((f) => f.pai === null && f.id === alvo.of_id) && !r.operacoes.some((o) => o.of_id === alvo.of_id && o.etapa > alvo.etapa);
    for (const l of pronto && ultima ? linhas : []) l.agora = Math.max(0, q4(pronto!(l.variante_id) - Number(l.quantidade_produzida)));
    if (linhas.some((l) => l.agora)) {
      const [[destino]]: any = await c.query("SELECT id FROM cad_produtos_localizacoes WHERE id = ? AND empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros')", [op.localizacao_destino_id ?? cfg.localizacao_acabado_id, empresa]);
      if (!destino) avisos.push('O produto não entrou no estoque: a ordem está sem destino. Avise o escritório.');
      let entrou = 0;
      for (const l of destino ? linhas.filter((x) => x.agora) : []) {
        if (!Number.isInteger(l.agora) && (await comSerie(c, empresa, op.produto_id))) {
          avisos.push('O produto não entrou no estoque: ele tem número de série, e a quantidade pronta não é inteira.');
          break;
        }
        const depois = q4(produzida + l.agora);
        const planos = materiais.map((m) => ({ m, q: aBaixar(m.quantidade_prevista, depois, Number(op.quantidade_planejada), m.consumido) })).map(({ m, q }) => ({ m, q, ...tirar(m, lotesPara(m), q) }));
        const semSaldo = planos.filter((x) => x.tem < x.q);
        if (semSaldo.length) {
          avisos.push(`O produto não entrou no estoque: falta baixar ${semSaldo.map((x) => nomeDe(x.m)).join(', ')}.${faltam.length ? '' : ' Avise o escritório.'}`);
          break;
        }
        await gravarEntrada(c, s, op, {
          linhas: [l], destino: destino.id, saidas: planos.flatMap((x) => x.saidas), apontamento: boas.find((f) => f.variante_id === l.variante_id) ?? boas.at(-1)!,
          subs: estoque.subs.map((x) => ({ ...x, quantidade: parcela(x.total, produzida, depois, Number(op.quantidade_planejada)) })),
        });
        l.quantidade_produzida = q4(Number(l.quantidade_produzida) + l.agora);
        entrou = q4(entrou + l.agora);
        produzida = depois;
      }
      if (entrou) {
        await c.query(`UPDATE pcp_ops SET quantidade_produzida = ?, ${TOCA} WHERE id = ?`, [produzida, op.id]);
        avisos.unshift(`${brl(entrou)} ${op.unidade} ${estoque.cliente ? 'prontos para devolver ao cliente' : 'no estoque'}.`);
      }
    }
  }

  // Tudo terminado e no estoque: a ordem conclui sozinha. Com requisição em aberto ou material que nunca saiu do almoxarifado, fica para o escritório (concluir impede de entregar depois)
  if (pronto && raiz?.status === 'concluida' && produzida > 0 && !r.operacoes.some((o) => o.rodando || o.parada) && linhas.every((l) => Number(l.quantidade_produzida) >= pronto(l.variante_id))) {
    const semEntrega = (await materiaisDe(c, op.id, 'requisicao')).filter((m) => Number(m.quantidade_prevista) > 0 && Number(m.consumido) <= 0);
    const fora = await remessaAberta(c, { op: op.id });
    const corte = await corteAberto(c, op.id);
    if (fora) avisos.push(`A ordem só conclui depois do retorno da remessa ${fora.numero}.`);
    else if (corte) avisos.push(`A ordem só conclui depois de lançar o corte ${corte.numero}.`);
    else if (estoque.abertas.length || semEntrega.length) avisos.push(`A ordem só conclui pelo escritório: falta o almoxarifado entregar material${semEntrega.length ? ` (${semEntrega.map(nomeDe).join(', ')})` : ''}.`);
    else {
      await concluirOrdem(c, op.id, []);
      avisos.push(`OP ${op.numero} concluída.`);
    }
  }
  return avisos.join(' ');
}

/** Estorno do apontamento, depois de recalcular a situação: o que sobrou no estoque ainda tem de bater com o que foi apontado */
export async function conferirEstorno(c: PoolConnection, op: any, r: Situacao, sairam: any[]) {
  const pronto = prontoDe(r);
  const [entrou]: any = await c.query("SELECT variante_id, SUM(quantidade) AS q FROM pcp_producoes WHERE op_id = ? AND apontamento_id IS NOT NULL AND estornado = 0 AND tipo IN ('acabado', 'semiacabado') GROUP BY variante_id", [op.id]);
  if (entrou.some((x: any) => Number(x.q) > (pronto?.(x.variante_id) ?? 0))) falha('O que este apontamento fez entrou no estoque junto com outro mais novo: estorne o mais novo antes.', 409);
  if (!sairam.length) return;
  const [[o]]: any = await c.query('SELECT quantidade_produzida FROM pcp_ops WHERE id = ?', [op.id]);
  const voltou = new Set(sairam.map((x) => x.op_material_id));
  // Um milésimo de folga: as parcelas são arredondadas, e tirar a do meio pode deixar a soma um pouco abaixo
  const preso = (await materiaisDe(c, op.id, 'backflush')).find((m) => voltou.has(m.id) && aBaixar(m.quantidade_prevista, Number(o.quantidade_produzida), Number(op.quantidade_planejada), m.consumido) > 0.001);
  if (preso) falha(`${nomeDe(preso)}: este material já está num produto que entrou no estoque. Estorne a entrada antes.`, 409);
}
