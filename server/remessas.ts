import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { centavos, mesmoLote, q4 } from '../lib/estoque.js';
import { chaveValida, saldoDe } from '../lib/remessas.js';
import { abrir, apontarRetorno, atualizarSituacao, estornar as estornarApontamento, marcaDoRetorno, terminar } from './apontamentos.js';
import { DE_PRODUTO, PRODUTO, voltar } from './baixas.js';
import { ligado } from './cadastro.js';
import { numero, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { ATIVAS, lotesDe, nomeDe, quem, somarNaOp } from './entregas.js';
import { movimentar, transferir, travarProdutos } from './estoque.js';
import type { Db } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { proximoNumero } from './numeracao.js';
import { travar } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes, dentroDe, QTD } from './requisicoes.js';
import type { SessionData } from './session.js';
import { COM_TERCEIRO, foraDe } from './terceiros.js';

/**
 * Remessas a terceiros (direção envio), ligadas a uma operação externa ou avulsas. O item com lote é material nosso: vai para a localização de terceiros e
 * continua no estoque. O item sem lote são as peças em produção, que não estão no estoque. No retorno as peças viram apontamento da operação, e o material
 * volta para a localização de onde saiu ou é baixado como consumo da ordem.
 * Referência dos movimentos: envio → pcp_remessa; volta, consumo e perda → pcp_retorno; cancelar a remessa → pcp_estorno_remessa; estornar a volta →
 * pcp_estorno_retorno; estornar o consumo → pcp_estorno (a linha de pcp_consumos, como nos outros).
 */

const FINALIDADES = ['industrializacao', 'beneficiamento', 'conserto', 'demonstracao', 'outros'] as const;
const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const soma = (l: number[]) => q4(l.reduce((t, x) => t + x, 0));
const lista = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);

async function localDeTerceiros(c: Db, empresa: number): Promise<number> {
  const [[l]]: any = await c.query("SELECT id FROM cad_produtos_localizacoes WHERE id = ? AND empresa_id = ? AND ativo = 1 AND tipo = 'terceiros'", [(await configDa(empresa)).localizacao_terceiros_id, empresa]);
  return l?.id ?? falha('Informe em Configurações a localização "em poder de terceiros". Ela é cadastrada no erp-estoque, com o tipo Terceiros.');
}

const itensDe = async (c: Db, remessa: number, trava = ''): Promise<any[]> =>
  (await c.query(`SELECT x.*, p.sku, p.nome AS produto FROM pcp_remessa_itens x JOIN cad_produtos p ON p.id = x.produto_id WHERE x.remessa_id = ? ORDER BY x.item ${trava}`, [remessa]))[0] as any[];

type Aberta = Awaited<ReturnType<typeof abrir>>;

/** Peças que já chegaram na operação e ainda não foram para o terceiro, por variante. Vazio na primeira operação: ali só vai material */
async function pecasDe(c: Db, { k, o, situacao }: Aberta): Promise<{ linhas: { variante_id: number | null; pode: number }[]; total: number }> {
  if (situacao.chegou === null) return { linhas: [], total: 0 };
  const [l]: any = await c.query(`SELECT i.* FROM pcp_remessa_itens i JOIN pcp_remessas r ON r.id = i.remessa_id WHERE r.of_operacao_id = ? AND r.direcao = 'envio' AND r.status IN ${COM_TERCEIRO} AND i.lote_id IS NULL`, [o.id]);
  const total = Math.max(0, q4(situacao.saldo - soma(l.map(saldoDe))));
  if (!k.comGrade.has(o.of_id)) return { linhas: [{ variante_id: k.ofs.find((f) => f.id === o.of_id).variante_id, pode: total }], total };
  return {
    total,
    linhas: k.grade.map((g) => {
      const v = k.daVariante(g.variante_id);
      const y = v.operacoes.find((z) => z.id === o.id)!;
      const fora = soma(l.filter((x: any) => x.variante_id === g.variante_id).map(saldoDe));
      return { variante_id: g.variante_id, pode: Math.min(total, Math.max(0, q4((v.situacao.operacoes.get(o.id)!.chegou ?? v.planejada) - y.boa - y.refugo - fora))) };
    }),
  };
}

/** Materiais da ordem que podem ir: os da operação externa primeiro */
async function materiaisDa(c: Db, op: number, operacao: number): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT x.id, x.of_operacao_id, x.produto_id, x.variante_id, ${PRODUTO}, x.baixa, x.quantidade_prevista, x.quantidade_consumida - x.quantidade_devolvida AS consumido, x.quantidade_requisitada FROM pcp_op_materiais x ${DE_PRODUTO}
      WHERE x.op_id = ? AND x.propriedade = 'proprio' AND x.baixa <> 'nao_baixa' ORDER BY COALESCE(x.of_operacao_id = ?, 0) DESC, x.id`, [op, operacao]);
  return l;
}
const doItem = (materiais: any[], i: any) => materiais.filter((m) => m.produto_id === i.produto_id && (m.variante_id ?? 0) === (i.variante_id ?? 0));

/** O que saiu na remessa não precisa mais ser requisitado */
const somarRequisitada = (c: PoolConnection, materiais: any[], i: any, q: number) => {
  const m = doItem(materiais, i)[0];
  return m && c.query('UPDATE pcp_op_materiais SET quantidade_requisitada = GREATEST(quantidade_requisitada + ?, 0) WHERE id = ?', [q, m.id]);
};

async function ultimaDe(c: Db, operacao: number): Promise<number> {
  const [[x]]: any = await c.query('SELECT COALESCE(MAX(id), 0) AS id FROM pcp_remessas WHERE of_operacao_id = ?', [operacao]);
  return x.id;
}

/** De onde o material saiu e a localização de terceiros em que está */
async function locaisDo(c: Db, i: any): Promise<{ origem: number; terceiros: number }> {
  const [[m]]: any = await c.query('SELECT localizacao_orig_id AS origem, localizacao_dest_id AS terceiros FROM est_estoque_movimentacoes WHERE id = ?', [i.movimentacao_id]);
  return m;
}

/** Envia: grava a remessa e, na mesma transação, transfere o material para a localização de terceiros */
async function enviar(c: PoolConnection, s: SessionData, b: any) {
  const [empresa, grupo] = [empresaDa(s), grupoDa(s)];
  const operacao = idOuNull(b?.of_operacao_id);
  const pedidos = lista(b?.materiais, 500).map((m) => ({ ...m, produto_id: idOuNull(m.produto_id) ?? falha('Escolha o produto.'), variante_id: idOuNull(m.variante_id), q: numero(m.quantidade, 'Quantidade', QTD) })).filter((m) => m.q);
  let aberta: Aberta | null = null;
  if (operacao) {
    aberta = await abrir(c, s, operacao, { estoque: true });
    if (aberta.o.tipo !== 'externa') falha('Só a operação externa vai para um terceiro.');
    if (aberta.situacao.status === 'concluida') falha('Esta operação já terminou.', 409);
    // A última remessa que a tela viu: o reenvio, ou duas pessoas ao mesmo tempo, não manda em dobro
    if ((await ultimaDe(c, operacao)) !== Number(b.visto ?? 0)) falha('Outra remessa desta operação foi feita agora há pouco: abra de novo.', 409);
  } else await travarProdutos(c, pedidos.map((m) => m.produto_id));
  const destino = await localDeTerceiros(c, empresa);
  const exigeLote = Number((await configDa(empresa)).exige_lote_mp) === 1;
  const [[pessoa]]: any = await c.query('SELECT id FROM cad_pessoas WHERE id = ? AND grupo_id = ?', [idOuNull(b?.pessoa_id), grupo]);
  if (!pessoa) falha('Escolha o terceiro.');
  const [[{ hoje }]]: any = await c.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje");
  const previsao = b.previsao_retorno ? dataIso(b.previsao_retorno, 'Previsão de retorno') : null;
  if (previsao && previsao < hoje) falha('A previsão de retorno não pode ser antes de hoje.');

  const num = await proximoNumero(c, empresa, 'remessa');
  const [res]: any = await c.query('INSERT INTO pcp_remessas SET ?', [{
    empresa_id: empresa, numero: num, direcao: 'envio', finalidade: opcao(b.finalidade ?? 'industrializacao', FINALIDADES, 'Finalidade'), pessoa_id: pessoa.id, op_id: aberta?.op.id ?? null, of_operacao_id: operacao,
    data_envio: hoje, previsao_retorno: previsao, status: 'enviada', observacoes: texto(b.observacoes, 'Observações', 2000), usuario_id: s.userId ?? null,
  }]);
  const remessa: number = res.insertId;
  let [item, valor] = [0, 0];
  const incluir = async (p: any, x: { produto_id: number; variante_id: number | null; quantidade: number; valor_unitario: number; lote_id?: number; movimentacao_id?: number }) => {
    valor = centavos(valor + x.quantidade * x.valor_unitario);
    await c.query('INSERT INTO pcp_remessa_itens SET ?', [{ remessa_id: remessa, item: ++item, descricao: p.produto.slice(0, 120), unidade: p.unidade.slice(0, 6), ...x }]);
  };
  const produtoDe = async (id: number) => {
    const [[p]]: any = await c.query("SELECT p.sku, p.nome AS produto, p.controla_lote, p.servico, COALESCE(u.sigla, 'UN') AS unidade FROM cad_produtos p LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE p.id = ? AND p.grupo_id = ?", [id, grupo]);
    return p ?? falha('Produto não encontrado.', 404);
  };

  const pecas = lista(b.pecas, 200).map((p) => ({ variante: idOuNull(p.variante_id), q: numero(p.quantidade, 'Quantidade de peças', QTD) })).filter((p) => p.q);
  if (pecas.length) {
    if (!aberta) falha('Peças em produção só vão pela operação externa da ordem.');
    const { k, o, op } = aberta!;
    const of = k.ofs.find((f) => f.id === o.of_id);
    const podem = await pecasDe(c, aberta!);
    if (soma(pecas.map((x) => x.q)) > podem.total) falha(`Para enviar nesta operação só há ${br(podem.total)} ${podem.total === 1 ? 'peça' : 'peças'}.`, 409);
    const p = await produtoDe(of.produto_id);
    for (const [i, e] of pecas.entries()) {
      const l = podem.linhas.find((x) => x.variante_id === e.variante) ?? falha('A variante não é desta ordem.');
      if (pecas.findIndex((x) => x.variante === e.variante) !== i) falha('A mesma variante está repetida.');
      if (e.q > l.pode) falha(`Só há ${br(l.pode)} desta variante para enviar.`, 409);
      await incluir(p, { produto_id: of.produto_id, variante_id: e.variante, quantidade: e.q, valor_unitario: of.pai === null ? Number(op.custo_padrao_unit) : 0 });
    }
  }

  const materiais = aberta ? await materiaisDa(c, aberta.op.id, operacao!) : [];
  const locais = pedidos.length ? await dentroDe(c, empresa, null) : [];
  const feitos = new Set<string>();
  for (const m of pedidos) {
    const p = await produtoDe(m.produto_id);
    const nome = nomeDe(p);
    if (Number(p.servico)) falha(`${nome} é um serviço.`);
    if (aberta && !doItem(materiais, m).length) falha(`${nome} não é material da OP ${aberta.op.numero}.`);
    const [[l]]: any = await c.query('SELECT id, numero_lote, produto_id, variante_id, ativo, (data_validade < CURDATE()) AS vencido FROM cad_produtos_lotes WHERE id = ?', [idOuNull(m.lote_id)]);
    if (!l || l.produto_id !== m.produto_id || (l.variante_id ?? 0) !== (m.variante_id ?? 0)) falha(`${nome}: o lote não é deste produto.`);
    if (!Number(l.ativo)) falha(`${nome}: o lote ${l.numero_lote} está inativo.`);
    if (Number(l.vencido)) falha(`${nome}: o lote ${l.numero_lote} está vencido.`);
    if (exigeLote && Number(p.controla_lote) && !mesmoLote(m.lote_lido, l.numero_lote)) falha(`${nome}: leia o lote do material que está saindo.`);
    const local = locais.find((x) => x === Number(m.localizacao_id)) ?? falha(`${nome}: a localização não é do estoque desta filial.`);
    if (feitos.has(`${l.id}|${local}`)) falha(`${nome}: o lote ${l.numero_lote} está repetido.`);
    feitos.add(`${l.id}|${local}`);
    const mov = await transferir(c, {
      empresa, produto: m.produto_id, variante: m.variante_id, lote: l.id, localizacao: local, destino, quantidade: m.q, referencia: ['pcp_remessa', remessa], usuario: quem(s),
      observacao: `Produção — remessa ${num} a terceiro`, nome: `${nome} (lote ${l.numero_lote})`,
    });
    await incluir(p, { produto_id: m.produto_id, variante_id: m.variante_id, lote_id: l.id, quantidade: m.q, valor_unitario: mov.custo, movimentacao_id: mov.id });
    await somarRequisitada(c, materiais, m, m.q);
  }
  if (!item) falha('Informe a quantidade de pelo menos um item.');
  await c.query('UPDATE pcp_remessas SET valor_total = ? WHERE id = ?', [valor, remessa]);
  if (aberta) await atualizarSituacao(c, aberta.op.id);
  return { id: remessa, numero: num };
}

/** Trava a ordem (ou, na avulsa, os produtos), a remessa e os itens, nesta ordem. A operação e os produtos da remessa não mudam: lidos por fora */
async function travarRemessa(c: PoolConnection, s: SessionData, id: unknown, concluida = false) {
  const [[de]]: any = await pool.query("SELECT id, of_operacao_id FROM pcp_remessas WHERE id = ? AND empresa_id = ? AND direcao = 'envio'", [idOuNull(id), empresaDa(s)]);
  if (!de) falha('Remessa não encontrada.', 404);
  const aberta = de.of_operacao_id ? await abrir(c, s, de.of_operacao_id, { estoque: true, concluida }) : null;
  if (!aberta) await travarProdutos(c, (await itensDe(pool, de.id)).map((i) => i.produto_id));
  const [[r]]: any = await c.query('SELECT * FROM pcp_remessas WHERE id = ? FOR UPDATE', [de.id]);
  return { aberta, r, itens: await itensDe(c, de.id, 'FOR UPDATE OF x') };
}

const acumular = (c: PoolConnection, i: any, campo: 'quantidade_retornada' | 'quantidade_consumida' | 'quantidade_perda', q: number) => {
  i[campo] = q4(Number(i[campo]) + q);
  return c.query(`UPDATE pcp_remessa_itens SET ${campo} = ? WHERE id = ?`, [i[campo], i.id]);
};

/** Situação da remessa pelo que ainda está com o terceiro */
async function situarRemessa(c: PoolConnection, id: number, itens: any[]): Promise<string> {
  const [[{ n }]]: any = await c.query("SELECT COUNT(*) AS n FROM pcp_remessa_retornos WHERE remessa_id = ? AND status = 'concluido'", [id]);
  const status = itens.every((i) => saldoDe(i) <= 0) ? 'retornada' : n ? 'retorno_parcial' : 'enviada';
  await c.query('UPDATE pcp_remessas SET status = ? WHERE id = ?', [status, id]);
  return status;
}

const custoDoServico = (c: PoolConnection, op: number | null, valor: number) =>
  op && valor ? c.query("INSERT INTO pcp_op_custos (op_id, elemento, valor_real) VALUES (?, 'terceiros', ?) ON DUPLICATE KEY UPDATE valor_real = valor_real + VALUES(valor_real)", [op, valor]) : null;

/** Notas do terceiro lançadas no erp-compras que ainda não estão em nenhum retorno */
async function entradasDe(c: Db, empresa: number, pessoa: number): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT e.id, e.numero, e.numero_nf, e.chave, e.valor_total, e.data_entrada, 1 AS ativo FROM com_entradas e WHERE e.empresa_id = ? AND e.pessoa_id = ? AND e.status = 'lancada'
        AND NOT EXISTS (SELECT 1 FROM pcp_remessa_retornos t WHERE t.com_entrada_id = e.id AND t.status = 'concluido') ORDER BY e.id DESC LIMIT 100`, [empresa, pessoa]);
  return l;
}

/** Retorno, total ou parcial: as peças que voltaram e o destino de cada material (voltou, usado ou perdido) */
async function receber(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const { aberta, r, itens } = await travarRemessa(c, s, id);
  if (!['enviada', 'retorno_parcial'].includes(r.status)) falha('A remessa não está com o terceiro.', 409);
  const [[{ ultimo }]]: any = await c.query('SELECT COALESCE(MAX(id), 0) AS ultimo FROM pcp_remessa_retornos WHERE remessa_id = ?', [r.id]);
  if (ultimo !== Number(b?.visto ?? 0)) falha('Outro retorno desta remessa foi lançado agora há pouco: abra de novo.', 409);
  const chave = String(b.chave ?? '').replace(/\D/g, '') || null;
  if (chave && !chaveValida(chave)) falha('A chave da nota do terceiro está errada: confira os 44 dígitos.');
  const entrada = idOuNull(b.com_entrada_id);
  if (entrada && !(await entradasDe(c, empresa, r.pessoa_id)).some((e) => e.id === entrada)) falha('A nota de entrada não é deste terceiro, não está lançada ou já está em outro retorno.');
  const valor = numero(b.valor_servico, 'Valor do serviço', { max: 999999999, casas: 2 });
  const [res]: any = await c.query('INSERT INTO pcp_remessa_retornos SET ?, data = CURDATE()', [{ remessa_id: r.id, nfe_chave_terceiro: chave, com_entrada_id: entrada, valor_servico: valor, status: 'concluido', usuario_id: s.userId ?? null }]);
  const retorno: number = res.insertId;
  const linha = (i: any, x: Record<string, unknown>) =>
    c.query('INSERT INTO pcp_remessa_retorno_itens SET ?', [{ retorno_id: retorno, remessa_item_id: i.id, produto_id: i.produto_id, variante_id: i.variante_id, lote_id: i.lote_id, quantidade: 0, ...x }]);

  // ---- peças: as que foram na remessa, até o saldo; na primeira operação o terceiro faz a peça com o material que recebeu
  const pecas = lista(b.pecas, 200).map((p) => ({ variante_id: idOuNull(p.variante_id), boa: numero(p.boa, 'Peças boas', QTD), refugo: numero(p.refugo, 'Refugo', QTD), motivo_id: p.motivo_id })).filter((p) => p.boa || p.refugo);
  if (pecas.length && !aberta) falha('A remessa avulsa não tem peças em produção.');
  const enviadas = itens.filter((i) => !i.lote_id);
  if (pecas.length && !enviadas.length && aberta!.situacao.chegou !== null) falha('Não foram peças nesta remessa.');
  for (const p of pecas) {
    if (!enviadas.length) {
      const of = aberta!.k.ofs.find((f) => f.id === aberta!.o.of_id);
      await linha(itens[0], { produto_id: of.produto_id, variante_id: p.variante_id ?? of.variante_id, lote_id: null, quantidade_produto: p.boa });
      continue;
    }
    const i = enviadas.find((x) => (x.variante_id ?? null) === p.variante_id) ?? falha('Esta variante não foi nesta remessa.');
    if (q4(p.boa + p.refugo) > saldoDe(i)) falha(`${nomeDe(i)}: com o terceiro só há ${br(saldoDe(i))}.`, 409);
    await linha(i, { quantidade: p.boa, quantidade_perda: p.refugo });
    await acumular(c, i, 'quantidade_retornada', p.boa);
    await acumular(c, i, 'quantidade_perda', p.refugo);
  }
  const { lidas, feitas } = aberta ? await apontarRetorno(c, s, aberta, retorno, pecas) : { lidas: [], feitas: [] };

  // ---- material, antes de terminar o apontamento: a baixa automática da operação desconta o que o terceiro já usou
  const materiais = aberta ? await materiaisDa(c, aberta.op.id, aberta.o.id) : [];
  const vistos = new Set<number>();
  for (const m of lista(b.materiais, 500)) {
    const [voltou, usado, perda] = [numero(m.voltou, 'Voltou', QTD), numero(m.usado, 'Usado', QTD), numero(m.perda, 'Perda', QTD)];
    if (!voltou && !usado && !perda) continue;
    const i = itens.find((x) => x.lote_id && x.id === Number(m.item_id)) ?? falha('O item não é desta remessa.');
    if (vistos.has(i.id)) falha(`${nomeDe(i)} está repetido.`);
    vistos.add(i.id);
    if (usado && !aberta) falha(`${nomeDe(i)}: sem ordem de produção o material só volta ou se perde.`);
    if (soma([voltou, usado, perda]) > saldoDe(i)) falha(`${nomeDe(i)}: com o terceiro só há ${br(saldoDe(i))}.`, 409);
    const { origem, terceiros } = await locaisDo(c, i);
    const base = { empresa, produto: i.produto_id, variante: i.variante_id, lote: i.lote_id, localizacao: terceiros, referencia: ['pcp_retorno', retorno] as [string, number], usuario: quem(s), nome: `${nomeDe(i)}, em poder de terceiros` };
    if (voltou) {
      const t = await transferir(c, { ...base, destino: origem, quantidade: voltou, observacao: `Produção — volta da remessa ${r.numero}` });
      await linha(i, { quantidade: voltou, movimentacao_id: t.id });
      await acumular(c, i, 'quantidade_retornada', voltou);
      await somarRequisitada(c, materiais, i, -voltou);
    }
    for (const [q, perdido] of [[usado, false], [perda, true]] as const) {
      if (!q) continue;
      const t = await movimentar(c, { ...base, tipo: 'producao_saida', quantidade: q, custo: null, observacao: `Produção — ${perdido ? 'perda' : 'consumo'} no terceiro, remessa ${r.numero}${aberta ? `, OP ${aberta.op.numero}` : ''}` });
      // O mesmo material em duas linhas da ordem: a primeira que ainda não recebeu o previsto
      const dele = doItem(materiais, i);
      const daOp = dele.find((x) => Number(x.consumido) < Number(x.quantidade_prevista)) ?? dele[0];
      await c.query('INSERT INTO pcp_consumos SET ?', [{
        empresa_id: empresa, op_id: r.op_id, op_material_id: daOp?.id ?? null, apontamento_id: feitas[0]?.id ?? null, tipo: aberta ? 'backflush' : 'ajuste', produto_id: i.produto_id, variante_id: i.variante_id, lote_id: i.lote_id,
        localizacao_id: terceiros, quantidade: q, custo_unitario: t.custo, movimentacao_id: t.id, usuario_id: s.userId ?? null,
      }]);
      await somarNaOp(c, daOp?.id ?? null, 'quantidade_consumida', q, t.custo, 1);
      if (daOp) daOp.consumido = q4(Number(daOp.consumido) + q);
      await linha(i, perdido ? { quantidade_perda: q, movimentacao_id: t.id } : { quantidade: q, movimentacao_id: t.id });
      await acumular(c, i, perdido ? 'quantidade_perda' : 'quantidade_consumida', q);
    }
  }
  if (!pecas.length && !vistos.size) falha('Informe o que voltou, foi usado ou se perdeu.');
  await custoDoServico(c, r.op_id, valor);
  const status = await situarRemessa(c, r.id, itens);
  if (aberta && lidas.length) return { id: retorno, status, ...(await terminar(c, s, aberta, feitas, lidas, { encerrar: b.encerrar === true })) };
  if (aberta) await atualizarSituacao(c, aberta.op.id);
  return { id: retorno, status, aviso: '' };
}

/** Cancela a remessa que ainda não teve retorno: o material volta para a localização de onde saiu */
async function cancelar(c: PoolConnection, s: SessionData, id: unknown) {
  const { aberta, r, itens } = await travarRemessa(c, s, id);
  if (r.status !== 'enviada') falha(r.status === 'cancelada' ? 'A remessa já está cancelada.' : 'A remessa já teve retorno: estorne os retornos antes.', 409);
  const materiais = aberta ? await materiaisDa(c, aberta.op.id, aberta.o.id) : [];
  for (const i of itens.filter((x) => x.lote_id)) {
    const { origem, terceiros } = await locaisDo(c, i);
    await transferir(c, {
      empresa: empresaDa(s), produto: i.produto_id, variante: i.variante_id, lote: i.lote_id, localizacao: terceiros, destino: origem, quantidade: Number(i.quantidade), referencia: ['pcp_estorno_remessa', r.id], usuario: quem(s),
      observacao: `Produção — cancelamento da remessa ${r.numero}`, nome: `${nomeDe(i)}, em poder de terceiros`,
    });
    await somarRequisitada(c, materiais, i, -Number(i.quantidade));
  }
  await c.query("UPDATE pcp_remessas SET status = 'cancelada', cancelado_em = NOW() WHERE id = ?", [r.id]);
  if (aberta) await atualizarSituacao(c, aberta.op.id);
}

/** Desfaz o retorno inteiro: os apontamentos (com a baixa e a entrada ligadas a eles), o consumo e a volta do material. Nada é apagado */
async function estornar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const empresa = empresaDa(s);
  const [[de]]: any = await pool.query('SELECT t.remessa_id FROM pcp_remessa_retornos t JOIN pcp_remessas r ON r.id = t.remessa_id WHERE t.id = ? AND r.empresa_id = ?', [idOuNull(id), empresa]);
  if (!de) falha('Retorno não encontrado.', 404);
  const { aberta, r, itens } = await travarRemessa(c, s, de.remessa_id, true);
  const [[t]]: any = await c.query('SELECT * FROM pcp_remessa_retornos WHERE id = ? FOR UPDATE', [idOuNull(id)]);
  if (t.status !== 'concluido') falha('Já foi estornado.', 409);
  const motivo = (await ligado(c, b?.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo = 'estorno'")) ?? falha('Informe o motivo do estorno.');
  const [[{ descricao }]]: any = await c.query('SELECT descricao FROM pcp_motivos WHERE id = ?', [motivo]);
  const observacao = `Produção — estorno do retorno da remessa ${r.numero}: ${descricao}`;

  if (aberta) {
    // Primeiro os que deram entrada no estoque: são eles que reabrem a ordem concluída
    const [apontados]: any = await c.query(
      `SELECT a.id FROM pcp_apontamentos a WHERE a.of_operacao_id = ? AND a.origem = 'api' AND a.observacao = ? AND a.estornado = 0 AND a.estorno_de_id IS NULL
        ORDER BY EXISTS(SELECT 1 FROM pcp_producoes p WHERE p.op_id = a.op_id AND p.apontamento_id = a.id AND p.estornado = 0) DESC, a.id DESC`, [aberta.o.id, marcaDoRetorno(t.id)]);
    for (const a of apontados) await estornarApontamento(c, s, a.id, { motivo_id: motivo }, true);
    const op = await travar(c, s, aberta.op.id);
    if (!ATIVAS.includes(op.status)) falha(`A OP ${op.numero} está concluída: estorne antes a última entrada dela no estoque.`, 409);
  }
  const [sairam]: any = await c.query(
    `SELECT x.*, p.sku, p.nome AS produto FROM pcp_consumos x JOIN est_estoque_movimentacoes m ON m.id = x.movimentacao_id AND m.referencia_tipo = 'pcp_retorno' AND m.referencia_id = ? JOIN cad_produtos p ON p.id = x.produto_id
      WHERE x.empresa_id = ? AND x.lote_id IN (?) AND x.estornado = 0 ORDER BY x.id DESC`, [t.id, empresa, itens.map((i) => i.lote_id ?? 0)]);
  await voltar(c, s, aberta?.op, [], sairam, observacao);

  const materiais = aberta ? await materiaisDa(c, aberta.op.id, aberta.o.id) : [];
  const [linhas]: any = await c.query(
    'SELECT x.*, m.tipo, m.localizacao_orig_id AS terceiros, m.localizacao_dest_id AS origem FROM pcp_remessa_retorno_itens x LEFT JOIN est_estoque_movimentacoes m ON m.id = x.movimentacao_id WHERE x.retorno_id = ? ORDER BY x.id', [t.id]);
  for (const l of linhas) {
    const i = itens.find((x) => x.id === l.remessa_item_id)!;
    const q = Number(l.quantidade);
    if (l.tipo === 'transferencia') {
      await transferir(c, {
        empresa, produto: l.produto_id, variante: l.variante_id, lote: l.lote_id, localizacao: l.origem, destino: l.terceiros, quantidade: q, referencia: ['pcp_estorno_retorno', t.id], usuario: quem(s),
        observacao, nome: `Não dá para estornar, o material já saiu do estoque. ${nomeDe(i)}`,
      });
      await somarRequisitada(c, materiais, i, q);
    }
    if (q) await acumular(c, i, l.tipo === 'producao_saida' ? 'quantidade_consumida' : 'quantidade_retornada', -q);
    if (Number(l.quantidade_perda)) await acumular(c, i, 'quantidade_perda', -Number(l.quantidade_perda));
  }
  await c.query("UPDATE pcp_remessa_retornos SET status = 'cancelado' WHERE id = ?", [t.id]);
  await custoDoServico(c, r.op_id, -Number(t.valor_servico));
  await situarRemessa(c, r.id, itens);
  if (aberta) await atualizarSituacao(c, aberta.op.id);
}

// ------------------------------------------------------------------------------------------------ consultas

const REMESSA = `SELECT r.id, r.numero, r.finalidade, r.status, r.pessoa_id, pe.nome AS pessoa, r.op_id, r.of_operacao_id, o.numero AS op, p.nome AS produto, CONCAT(x.sequencia, ' ', x.descricao) AS operacao, r.data_envio, r.previsao_retorno,
    r.valor_total, r.observacoes, (r.previsao_retorno < CURDATE() AND r.status IN ${COM_TERCEIRO}) AS atrasada, COALESCE(NULLIF(u.nome, ''), u.login) AS usuario
  FROM pcp_remessas r JOIN cad_pessoas pe ON pe.id = r.pessoa_id LEFT JOIN pcp_ops o ON o.id = r.op_id LEFT JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN pcp_of_operacoes x ON x.id = r.of_operacao_id LEFT JOIN sys_usuarios u ON u.id = r.usuario_id
  WHERE r.empresa_id = ? AND r.direcao = 'envio'`;

async function remessaDe(s: SessionData, id: unknown): Promise<{ r: any; itens: any[] }> {
  const [[r]]: any = await pool.query(`${REMESSA} AND r.id = ?`, [empresaDa(s), idOuNull(id)]);
  if (!r) falha('Remessa não encontrada.', 404);
  const [itens]: any = await pool.query(
    `SELECT i.*, p.sku, p.nome AS produto, l.numero_lote, lc.codigo AS origem FROM pcp_remessa_itens i JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN cad_produtos_lotes l ON l.id = i.lote_id
       LEFT JOIN est_estoque_movimentacoes m ON m.id = i.movimentacao_id LEFT JOIN cad_produtos_localizacoes lc ON lc.id = m.localizacao_orig_id WHERE i.remessa_id = ? ORDER BY i.item`, [r.id]);
  return { r, itens: (await comNomes(itens)).map((i: any) => ({ ...i, saldo: saldoDe(i) })) };
}

const externaDe = async (id: number): Promise<{ custo: number; prazo: number | null }> => {
  const [[x]]: any = await pool.query('SELECT COALESCE(f.custo_externo_unit, 0) AS custo, f.lead_time_externo_dias AS prazo FROM pcp_of_operacoes x LEFT JOIN pcp_ficha_operacoes f ON f.id = x.ficha_operacao_id WHERE x.id = ?', [id]);
  return { custo: Number(x.custo), prazo: x.prazo === null ? null : Number(x.prazo) };
};

export function createRemessasRouter() {
  const r = Router();

  r.get('/remessas', rota(async (_req, _res, s) => {
    const [l] = await pool.query(`${REMESSA} ORDER BY r.numero DESC`, [empresaDa(s)]);
    return l;
  }));

  /** Saldo item a item, dos dois lados: o nosso com terceiros (envio) e o dos clientes conosco (recebimento) */
  r.get('/remessas/saldo', rota(async (_req, _res, s) => {
    const [l]: any = await pool.query(
      `SELECT i.*, r.numero, r.direcao, pe.nome AS pessoa, o.numero AS op, p.sku, p.nome AS produto, l.numero_lote, r.data_envio, r.previsao_retorno, DATEDIFF(CURDATE(), r.data_envio) AS dias, (r.previsao_retorno < CURDATE()) AS atrasada
         FROM pcp_remessa_itens i JOIN pcp_remessas r ON r.id = i.remessa_id JOIN cad_pessoas pe ON pe.id = r.pessoa_id JOIN cad_produtos p ON p.id = i.produto_id LEFT JOIN pcp_ops o ON o.id = r.op_id LEFT JOIN cad_produtos_lotes l ON l.id = i.lote_id
        WHERE r.empresa_id = ? AND ((r.direcao = 'envio' AND r.status IN ${COM_TERCEIRO}) OR (r.direcao = 'recebimento' AND r.status IN ('aberta', 'retorno_parcial'))) ORDER BY pe.nome, r.data_envio, r.id, i.item`, [empresaDa(s)]);
    return (await comNomes(l)).map((i: any) => ({ ...i, saldo: saldoDe(i), valor: centavos(saldoDe(i) * Number(i.valor_unitario)) })).filter((i: any) => i.saldo > 0);
  }));

  /** Operações externas das ordens em produção que ainda não terminaram */
  r.get('/remessas/operacoes', rota(async (_req, _res, s) => {
    const [l]: any = await pool.query(
      `SELECT x.id, o.numero AS op, CONCAT(x.sequencia, ' ', x.descricao) AS operacao, p.nome AS produto, f.produto_id, f.variante_id, x.fornecedor_id AS pessoa_id, pe.nome AS pessoa, x.status, 1 AS ativo
         FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id JOIN cad_produtos p ON p.id = f.produto_id LEFT JOIN cad_pessoas pe ON pe.id = x.fornecedor_id
        WHERE o.empresa_id = ? AND o.status IN (?) AND x.tipo = 'externa' AND x.status NOT IN ('concluida', 'cancelada') ORDER BY o.prioridade, o.numero, f.sequencia, x.sequencia`, [empresaDa(s), ATIVAS]);
    return comNomes(l);
  }));

  /** O que pode ir na remessa da operação: as peças que chegaram e o material, com os lotes */
  r.get('/remessas/operacoes/:id(\\d+)', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const exige = Number((await configDa(empresa)).exige_lote_mp) === 1;
    return transacao(async (c) => {
      const x = await abrir(c, s, req.params.id);
      const { op, o, k } = x;
      if (o.tipo !== 'externa') falha('Só a operação externa vai para um terceiro.');
      const of = k.ofs.find((f) => f.id === o.of_id);
      // O mesmo material em duas linhas da ordem aparece uma vez: o lote é um só
      const somados = new Map<string, any>();
      for (const m of await materiaisDa(c, op.id, o.id)) {
        const chave = `${op.id}|${m.produto_id}|${m.variante_id ?? 0}`;
        const a = somados.get(chave) ?? { ...m, chave, da_operacao: false, falta: 0 };
        // Na requisição, o já pedido (que inclui o que foi em remessa) não falta; na baixa automática, o já consumido
        const tem = m.baixa === 'requisicao' ? Math.max(Number(m.consumido), Number(m.quantidade_requisitada)) : Number(m.consumido);
        somados.set(chave, { ...a, da_operacao: a.da_operacao || m.of_operacao_id === o.id, falta: a.falta + Math.max(0, Number(m.quantidade_prevista) - tem) });
      }
      const materiais = [...somados.values()];
      const fora = await foraDe(c, empresa, materiais.map((m) => m.produto_id));
      const lotes = await lotesDe(c, materiais.map((m) => m.produto_id), await dentroDe(c, empresa, null));
      return {
        visto: await ultimaDe(c, o.id), primeira: x.situacao.chegou === null, prazo: (await externaDe(o.id)).prazo,
        pecas: await comNomes((await pecasDe(c, x)).linhas.map((l) => ({ ...l, produto_id: of.produto_id }))),
        materiais: (await comNomes(materiais)).map((m: any) => ({
          ...m, falta: q4(Math.max(0, m.falta - (m.baixa === 'requisicao' ? 0 : fora.get(m.chave) ?? 0))), exige_lote: exige && Number(m.controla_lote) === 1,
          lotes: lotes.filter((l) => l.produto_id === m.produto_id && l.variante === (m.variante_id ?? 0)),
        })),
      };
    });
  }));

  /** Lotes de um produto, para a remessa avulsa */
  r.get('/remessas/lotes/:produto(\\d+)', rota(async (req, _res, s) => {
    const [[p]]: any = await pool.query('SELECT id, controla_lote FROM cad_produtos WHERE id = ? AND grupo_id = ?', [idOuNull(req.params.produto), grupoDa(s)]);
    if (!p) falha('Produto não encontrado.', 404);
    const exige = Number((await configDa(empresaDa(s))).exige_lote_mp) === 1;
    return { exige_lote: exige && Number(p.controla_lote) === 1, lotes: await lotesDe(pool, [p.id], await dentroDe(pool, empresaDa(s), null)) };
  }));

  r.get('/remessas/:id(\\d+)', rota(async (req, _res, s) => {
    const x = await remessaDe(s, req.params.id);
    const [retornos]: any = await pool.query(
      `SELECT t.id, t.data, t.nfe_chave_terceiro, e.numero_nf, t.valor_servico, t.status, COALESCE(NULLIF(u.nome, ''), u.login) AS usuario
         FROM pcp_remessa_retornos t LEFT JOIN com_entradas e ON e.id = t.com_entrada_id LEFT JOIN sys_usuarios u ON u.id = t.usuario_id WHERE t.remessa_id = ? ORDER BY t.id`, [x.r.id]);
    const [linhas]: any = retornos.length ? await pool.query(
      `SELECT x.id, x.retorno_id, x.produto_id, x.variante_id, p.sku, p.nome AS produto, l.numero_lote, COALESCE(u.sigla, 'UN') AS unidade, x.quantidade, x.quantidade_produto, x.quantidade_perda, m.tipo AS movimento
         FROM pcp_remessa_retorno_itens x ${DE_PRODUTO} LEFT JOIN cad_produtos_lotes l ON l.id = x.lote_id LEFT JOIN est_estoque_movimentacoes m ON m.id = x.movimentacao_id WHERE x.retorno_id IN (?) ORDER BY x.id`, [retornos.map((t: any) => t.id)]) : [[]];
    const nomes: any[] = await comNomes(linhas);
    return { ...x, retornos: retornos.map((t: any, i: number) => ({ ...t, numero: i + 1, linhas: nomes.filter((l) => l.retorno_id === t.id) })) };
  }));

  /** O que ainda está com o terceiro, com o consumo por peça da ordem para sugerir o usado */
  r.get('/remessas/:id(\\d+)/retorno', rota(async (req, _res, s) => {
    const { r: cab, itens } = await remessaDe(s, req.params.id);
    if (!['enviada', 'retorno_parcial'].includes(cab.status)) falha('A remessa não está com o terceiro.', 409);
    const [[{ visto }]]: any = await pool.query('SELECT COALESCE(MAX(id), 0) AS visto FROM pcp_remessa_retornos WHERE remessa_id = ?', [cab.id]);
    const geral = { r: cab, visto, entradas: await entradasDe(pool, empresaDa(s), cab.pessoa_id), custo: 0, pecas: [] as any[], materiais: itens.filter((i) => i.lote_id && i.saldo > 0) };
    if (!cab.of_operacao_id) return geral;
    return transacao(async (c) => {
      const { op, o, k, situacao } = await abrir(c, s, cab.of_operacao_id);
      const of = k.ofs.find((f) => f.id === o.of_id);
      const enviadas = itens.filter((i) => !i.lote_id);
      // Primeira operação: o terceiro faz a peça, até o que falta do previsto
      const aFazer = situacao.chegou !== null ? [] : k.comGrade.has(o.of_id)
        ? k.grade.map((g) => ({ produto_id: of.produto_id, variante_id: g.variante_id, saldo: k.daVariante(g.variante_id).situacao.operacoes.get(o.id)!.saldo }))
        : [{ produto_id: of.produto_id, variante_id: of.variante_id, saldo: situacao.saldo }];
      const materiais = await materiaisDa(c, op.id, o.id);
      const porPeca = (i: any) => {
        const dele = doItem(materiais, i);
        const desta = dele.filter((m) => m.of_operacao_id === o.id);
        return (desta.length ? desta : dele).reduce((t, m) => t + Number(m.quantidade_prevista), 0) / (Number(o.quantidade_prevista) || 1);
      };
      return {
        ...geral, custo: (await externaDe(o.id)).custo, pecas: enviadas.length ? enviadas.filter((i) => i.saldo > 0) : await comNomes(aFazer),
        materiais: geral.materiais.map((i) => ({ ...i, material: `${i.produto_id}|${i.variante_id ?? 0}`, por_peca: porPeca(i), baixa: doItem(materiais, i)[0]?.baixa })),
      };
    });
  }));

  r.post('/remessas', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    return gravar(s, (c) => enviar(c, s, req.body));
  }));
  r.post('/remessas/:id(\\d+)/retorno', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    return gravar(s, (c) => receber(c, s, req.params.id, req.body));
  }));
  r.post('/remessas/:id(\\d+)/cancelar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.terceiros');
    await gravar(s, (c) => cancelar(c, s, req.params.id));
  }));
  r.post('/retornos/:id(\\d+)/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id, req.body));
  }));

  return r;
}
