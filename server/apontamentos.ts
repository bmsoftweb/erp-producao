import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { daquiEmDiante, situacoes, type OfConta, type OperacaoConta } from '../lib/apontamento.js';
import { q4 } from '../lib/estoque.js';
import { aposApontar, conferirEstorno, travarEstoque, voltar, type Estoque, type Feita } from './baixas.js';
import { ligado } from './cadastro.js';
import { numero, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { ATIVAS } from './entregas.js';
import type { Db } from './explosao.js';
import { falha, idOuNull, rota } from './http.js';
import { acertarInspecoes, novaInspecao, retencoes } from './inspecoes.js';
import { rncDoRefugo } from './rnc.js';
import { gradeDe, travar } from './ops.js';
import { exigir, permissoesDe } from './permissoes.js';
import { comNomes, QTD } from './requisicoes.js';
import type { SessionData } from './session.js';
import { COM_TERCEIRO, remessaAberta } from './terceiros.js';

/** Apontamento: cada linha é um intervalo de alguém numa operação. O chão de fábrica (server/chao.ts) e o escritório usam as mesmas regras */

/** Apontamento que conta: nem estornado, nem o lançamento contrário do estorno */
const VALE = 'a.estornado = 0 AND a.estorno_de_id IS NULL';
const HORA = (c: string) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s')`;
const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const soma = (l: any[], campo: string) => q4(l.reduce((t, x) => t + Number(x[campo]), 0));

/** Quem aponta: o operador do crachá, no terminal; no escritório, ninguém (o operador vem no corpo) */
export interface Apontador { id: number; papel: string; dispositivo: number }

/** Tudo o que decide a situação da ordem, com o total apontado por operação e variante */
export async function contar(c: Db, op: { id: number; produto_id: number }) {
  const ler = async (sql: string): Promise<any[]> => (await c.query(sql, [op.id]))[0] as any[];
  const ofs = await ler('SELECT id, of_pai_id AS pai, sequencia, quantidade + 0 AS quantidade, produto_id, variante_id FROM pcp_ofs WHERE op_id = ? ORDER BY sequencia');
  const linhas = await ler("SELECT x.id, x.of_id, x.sequencia, x.etapa, x.descricao, x.tipo, x.centro_trabalho_id, x.quantidade_prevista, x.fim_real, x.plano_inspecao_id FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id WHERE f.op_id = ? AND x.status <> 'cancelada' ORDER BY f.sequencia, x.sequencia");
  const apontado = await ler(
    `SELECT a.of_operacao_id AS id, COALESCE(a.variante_id, 0) AS variante, SUM(a.quantidade_boa) AS boa, SUM(a.quantidade_refugo) AS refugo, SUM(IF(a.tipo_tempo = 'parada', 0, COALESCE(a.minutos, 0))) AS minutos,
            SUM(a.fim IS NULL AND a.tipo_tempo <> 'parada') AS rodando, SUM(a.fim IS NULL AND a.tipo_tempo = 'parada') AS parada, ${HORA('MIN(a.inicio)')} AS inicio, ${HORA('MAX(a.fim)')} AS fim
       FROM pcp_apontamentos a WHERE a.op_id = ? AND ${VALE} GROUP BY a.of_operacao_id, COALESCE(a.variante_id, 0)`);
  const grade = await gradeDe(c, op.id);
  const retido = await retencoes(c, op.id);
  const deOf: OfConta[] = ofs.map((f) => ({ id: f.id, pai: f.pai, quantidade: Number(f.quantidade) }));
  const conta = (o: any, l: any[], previsto: number, encerrada: boolean): OperacaoConta => {
    const boa = soma(l, 'boa');
    const r = retido.get(o.id);
    // ponytail: a inspeção não guarda a variante; na grade, cada variante passa na proporção do que passou na operação
    const todas = r && soma(de(o.id), 'boa');
    const passa = r && Math.max(0, q4(todas! - r.pendente - r.reprovada));
    return {
      id: o.id, of_id: o.of_id, etapa: o.etapa, previsto, boa, refugo: soma(l, 'refugo'), rodando: l.some((x) => Number(x.rodando)), parada: l.some((x) => Number(x.parada)), iniciada: l.length > 0, encerrada,
      ...(r ? { passa: todas ? q4((boa * passa!) / todas) : 0, retida: r.aberta } : {}),
    };
  };
  const de = (id: number) => apontado.filter((x) => x.id === id);
  /** OF do próprio produto com grade: cada variante também respeita o que passou dela na operação anterior */
  const comGrade = new Set<number>(grade.length ? ofs.filter((f) => f.produto_id === op.produto_id && !f.variante_id).map((f) => f.id) : []);
  return {
    ofs, linhas, grade, comGrade, de, deOf,
    operacoes: linhas.map((o) => conta(o, de(o.id), Number(o.quantidade_prevista), o.fim_real !== null)),
    daVariante: (v: number) => {
      const planejada = Number(grade.find((g) => g.variante_id === v)?.quantidade_planejada ?? 0);
      const ops = linhas.filter((o) => comGrade.has(o.of_id)).map((o) => conta(o, de(o.id).filter((x) => x.variante === v), planejada, false));
      return { planejada, operacoes: ops, situacao: situacoes(deOf.filter((f) => comGrade.has(f.id)).map((f) => ({ ...f, pai: f.pai && comGrade.has(f.pai) ? f.pai : null, quantidade: planejada })), ops) };
    },
  };
}

/**
 * Recalcula e grava a situação das operações, das OFs e da ordem: é o único lugar que faz isso, no apontamento, na entrada e nos estornos.
 * `reabrir` = operações que deixam de estar terminadas por decisão. Recusa quando alguma fica com mais do que recebeu da anterior.
 */
export async function atualizarSituacao(c: PoolConnection, id: number, { alvo = 0, reabrir = new Set<number>() } = {}) {
  const [[op]]: any = await c.query('SELECT id, produto_id, status, quantidade_produzida, inicio_real FROM pcp_ops WHERE id = ?', [id]);
  const k = await contar(c, op);
  const operacoes = k.operacoes.map((o) => ({ ...o, encerrada: o.encerrada && !reabrir.has(o.id) }));
  const s = situacoes(k.deOf, operacoes);

  const conferir = (o: OperacaoConta, chegou: number | null, variante = '') => {
    const total = q4(o.boa + o.refugo);
    if (chegou === null || total <= chegou) return;
    const l = k.linhas.find((x) => x.id === o.id);
    if (o.id === alvo) falha(`${l.descricao}${variante}: só ${chegou === 1 ? 'chegou' : 'chegaram'} ${br(chegou)} da operação anterior, e com este apontamento seriam ${br(total)}.`, 409);
    falha(`A operação ${l.sequencia} (${l.descricao})${variante} já usou essa quantidade: estorne os apontamentos dela antes.`, 409);
  };
  for (const o of operacoes) conferir(o, s.operacoes.get(o.id)!.chegou);
  for (const g of k.grade) {
    const v = k.daVariante(g.variante_id);
    for (const o of v.operacoes) conferir(o, v.situacao.operacoes.get(o.id)!.chegou, ', nesta variante');
  }

  const [fora]: any = await c.query(`SELECT DISTINCT of_operacao_id FROM pcp_remessas WHERE op_id = ? AND direcao = 'envio' AND status IN ${COM_TERCEIRO}`, [op.id]);
  const noTerceiro = new Set(fora.map((x: any) => x.of_operacao_id));
  for (const o of operacoes) {
    const [l, x] = [k.de(o.id), s.operacoes.get(o.id)!];
    const fins = l.map((y) => y.fim).filter(Boolean).sort();
    await c.query(`UPDATE pcp_of_operacoes SET ?, fim_real = ${x.encerrada ? 'COALESCE(?, fim_real, NOW())' : '?'} WHERE id = ?`, [{
      quantidade_boa: o.boa, quantidade_refugo: o.refugo, tempo_real_min: Math.round(l.reduce((t, y) => t + Number(y.minutos), 0) * 100) / 100, inicio_real: l.map((y) => y.inicio).sort()[0] ?? null, status: noTerceiro.has(o.id) ? 'em_terceiro' : x.status,
    }, x.encerrada ? fins.at(-1) ?? null : null, o.id]);
  }
  const entrou = Number(op.quantidade_produzida) > 0;
  for (const f of k.ofs) {
    const x = s.ofs.get(f.id)!;
    const minhas = operacoes.filter((o) => o.of_id === f.id);
    const inicio = minhas.flatMap((o) => k.de(o.id).map((y) => y.inicio)).sort()[0] ?? null;
    const raiz = f.pai === null;
    const status = raiz && entrou && ['aguardando', 'liberada'].includes(x.status) ? 'em_producao' : x.status;
    // A produzida da OF principal é a que entrou no estoque; a das outras, a que passou pela última operação
    await c.query(
      `UPDATE pcp_ofs SET status = ?, quantidade_refugada = ?, inicio_real = ${raiz && entrou ? 'COALESCE(?, inicio_real, NOW())' : '?'}, fim_real = ${x.status === 'concluida' && minhas.length ? 'COALESCE(fim_real, NOW())' : 'NULL'}${raiz ? '' : ', quantidade_produzida = ?'} WHERE id = ?`,
      [status, soma(minhas, 'refugo'), inicio, ...(raiz ? [] : [minhas.length ? x.feito ?? 0 : 0]), f.id]);
  }
  const comecou = entrou || operacoes.some((o) => o.iniciada);
  const status = operacoes.some((o) => o.rodando) ? 'em_producao' : operacoes.some((o) => o.parada) ? 'pausada' : comecou ? 'em_producao' : 'liberada';
  // Só quando muda: a gravação troca a versão da ordem, e quem está com ela aberta no escritório teria de abrir de novo
  if (status !== op.status || comecou !== (op.inicio_real !== null)) await c.query(`UPDATE pcp_ops SET status = ?, inicio_real = ${comecou ? 'COALESCE(inicio_real, NOW())' : 'NULL'} WHERE id = ?`, [status, op.id]);
  return { k, operacoes, situacao: s };
}

const SEM_ESTOQUE: Estoque = { abertas: [], subs: [], cliente: false };
/** Trava a ordem da operação: uma gravação por vez em cada ordem. `estoque` = também os materiais, para quem pode baixar ou dar entrada */
export async function abrir(c: PoolConnection, s: SessionData, operacao: unknown, { estoque = false, concluida = false } = {}) {
  const id = idOuNull(operacao);
  const [[de]]: any = await pool.query('SELECT f.op_id FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id WHERE x.id = ? AND o.empresa_id = ?', [id, empresaDa(s)]);
  if (!de) falha('Operação não encontrada.', 404);
  const op = await travar(c, s, de.op_id);
  if (!ATIVAS.includes(op.status) && !(concluida && op.status === 'concluida')) falha(`A OP ${op.numero} está ${op.status === 'concluida' ? 'concluída' : op.status}: não aceita apontamento.`, 409);
  const travado = estoque ? await travarEstoque(c, op) : SEM_ESTOQUE;
  const k = await contar(c, op);
  const o = k.linhas.find((x) => x.id === id) ?? falha('Operação cancelada.', 409);
  return { op, k, o, estoque: travado, situacao: situacoes(k.deOf, k.operacoes).operacoes.get(o.id)! };
}

/** Operador sem centro marcado aponta em todos; o da célula ou linha vale para as máquinas dentro dela */
export const PODE_NO_CENTRO = `(? IS NULL OR NOT EXISTS (SELECT 1 FROM pcp_operador_centros z WHERE z.operador_id = p.id)
  OR EXISTS (SELECT 1 FROM pcp_operador_centros z JOIN pcp_centros_trabalho ct ON ct.id = ? AND z.centro_trabalho_id IN (ct.id, ct.pai_id) WHERE z.operador_id = p.id))`;

async function conferirOperadores(c: PoolConnection, s: SessionData, ids: number[], centro: number | null) {
  const [l]: any = await c.query(`SELECT p.id, p.nome, ${PODE_NO_CENTRO} AS pode FROM pcp_operadores p WHERE p.empresa_id = ? AND p.ativo = 1 AND p.id IN (?)`, [centro, centro, empresaDa(s), ids]);
  if (l.length < ids.length) falha('Operador não encontrado ou inativo.');
  const sem = l.find((x: any) => !Number(x.pode));
  if (sem) falha(`${sem.nome} não está liberado para este centro de trabalho.`, 403);
}

const motivoDe = async (c: PoolConnection, s: SessionData, v: unknown, tipo: 'refugo' | 'parada' | 'estorno', falta: string) =>
  (await ligado(c, v, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, `AND tipo = '${tipo}'`)) ?? falha(falta);

/** Intervalos abertos que este apontador controla: os dele; o líder, os de todos na operação */
async function abertosDe(c: PoolConnection, q: Apontador, operacao: number): Promise<any[]> {
  const [l]: any = await c.query(`SELECT a.id, a.operador_id, a.tipo_tempo FROM pcp_apontamentos a WHERE a.of_operacao_id = ? AND a.fim IS NULL AND ${VALE} AND (? OR a.operador_id = ?) ORDER BY a.id FOR UPDATE`, [operacao, q.papel === 'lider' ? 1 : 0, q.id]);
  return l;
}

/** Com remessa em aberto, o que voltou é lançado nela, que já aponta: por aqui contaria duas vezes */
async function semRemessa(c: PoolConnection, o: any) {
  const r = o.tipo === 'externa' && (await remessaAberta(c, { operacao: o.id }));
  if (r) falha(`Esta operação está no terceiro, na remessa ${r.numero}: lance o retorno em Terceiros, no escritório.`, 409);
}

const linhaDe = (s: SessionData, op: any, o: any, q: Apontador | null) => ({
  empresa_id: empresaDa(s), op_id: op.id, of_id: o.of_id, of_operacao_id: o.id, centro_trabalho_id: o.centro_trabalho_id, dispositivo_id: q?.dispositivo ?? null, origem: q ? 'coletor' : 'tela', usuario_id: s.userId ?? null,
});
const abrirIntervalo = (c: PoolConnection, dados: Record<string, unknown>) => c.query('INSERT INTO pcp_apontamentos SET ?, inicio = NOW()', [dados]);
const fechar = (c: PoolConnection, ids: number[]) => c.query('UPDATE pcp_apontamentos SET fim = NOW() WHERE id IN (?)', [ids]);

/** Começa (ou retoma) o setup ou a produção. O líder pode começar por uma turma */
export async function iniciar(c: PoolConnection, s: SessionData, q: Apontador, operacao: unknown, b: any) {
  const tipo = opcao(b?.tipo ?? 'producao', ['setup', 'producao'] as const, 'Tipo');
  const { op, o, situacao } = await abrir(c, s, operacao);
  if (o.tipo === 'externa') falha('Esta operação é feita por um terceiro: aponte só o que voltou dele.');
  if (situacao.status === 'concluida') falha('Esta operação já terminou.', 409);
  if (tipo === 'producao' && situacao.status === 'aguardando') falha('Ainda não chegou nada da operação anterior.', 409);
  const abertos = await abertosDe(c, q, o.id);
  const turma = q.papel === 'lider' ? [...new Set((Array.isArray(b?.operadores) ? b.operadores : []).slice(0, 100).map(idOuNull).filter(Boolean))] as number[] : [];
  // Sem escolher a turma, o líder retoma quem está parado
  const parados = q.papel === 'lider' ? [...new Set<number>(abertos.filter((x) => x.tipo_tempo === 'parada').map((x) => x.operador_id))] : [];
  const pessoas = turma.length ? turma : parados.length ? parados : [q.id];
  await conferirOperadores(c, s, pessoas, o.centro_trabalho_id);
  const novos = pessoas.filter((p) => !abertos.some((x) => x.operador_id === p && x.tipo_tempo === tipo));
  if (!novos.length) falha('Já está em andamento.', 409);
  const antes = abertos.filter((x) => novos.includes(x.operador_id)).map((x) => x.id);
  if (antes.length) await fechar(c, antes);
  for (const operador_id of novos) await abrirIntervalo(c, { ...linhaDe(s, op, o, q), operador_id, tipo_tempo: tipo });
  await atualizarSituacao(c, op.id);
}

export async function pausar(c: PoolConnection, s: SessionData, q: Apontador, operacao: unknown, b: any) {
  const { op, o } = await abrir(c, s, operacao);
  const motivo_id = await motivoDe(c, s, b?.motivo_id, 'parada', 'Escolha o motivo da parada.');
  const abertos = (await abertosDe(c, q, o.id)).filter((x) => x.tipo_tempo !== 'parada');
  if (!abertos.length) falha('Não há nada em andamento para parar.', 409);
  await fechar(c, abertos.map((x) => x.id));
  for (const operador_id of new Set(abertos.map((x) => x.operador_id))) await abrirIntervalo(c, { ...linhaDe(s, op, o, q), operador_id, tipo_tempo: 'parada', motivo_id });
  await atualizarSituacao(c, op.id);
}

interface Quantidade { variante_id: number | null; quantidade_boa: number; quantidade_refugo: number; motivo_id: number | null }

/** Quantidades boas e de refugo, uma linha por variante na grade */
async function lerQuantidades(c: PoolConnection, s: SessionData, v: unknown, k: Awaited<ReturnType<typeof contar>>, o: any): Promise<Quantidade[]> {
  const l: Quantidade[] = [];
  for (const x of (Array.isArray(v) ? v : []).slice(0, 200)) {
    const [boa, refugo] = [numero(x?.boa, 'Quantidade boa', QTD), numero(x?.refugo, 'Refugo', QTD)];
    if (!boa && !refugo) continue;
    const variante = k.comGrade.has(o.of_id) ? idOuNull(x.variante_id) ?? falha('Escolha a variante.') : null;
    if (variante && !k.grade.some((g) => g.variante_id === variante)) falha('A variante não é desta ordem.');
    if (l.some((y) => y.variante_id === variante)) falha('A mesma variante está repetida.');
    l.push({ variante_id: variante, quantidade_boa: boa, quantidade_refugo: refugo, motivo_id: refugo ? await motivoDe(c, s, x.motivo_id, 'refugo', 'Escolha o motivo do refugo.') : null });
  }
  return l;
}

/** Fecha a gravação das quantidades: terminar com menos, passar do previsto, a situação e o estoque. Devolve o que dizer a quem apontou */
export async function terminar(c: PoolConnection, s: SessionData, { op, o, estoque }: { op: any; o: any; estoque: Estoque }, feitas: Feita[], lidas: Quantidade[], b: any) {
  if (o.plano_inspecao_id) await novaInspecao(c, op, o.id, soma(lidas, 'quantidade_boa'));
  const rncs = await rncDoRefugo(c, s, op, o, lidas, feitas.length === lidas.length ? feitas.map((f) => f.id) : []);
  if (b?.encerrar === true) await c.query('UPDATE pcp_of_operacoes SET fim_real = NOW() WHERE id = ?', [o.id]);
  const r = await atualizarSituacao(c, op.id, { alvo: o.id });
  const { k, operacoes, situacao } = r;
  const [conta, x] = [operacoes.find((y) => y.id === o.id)!, situacao.operacoes.get(o.id)!];
  if (b?.encerrar === true) {
    if (!x.semEspera) falha('A operação anterior ainda não terminou e pode chegar mais: não dá para terminar esta agora.', 409);
    if (!x.encerrada) falha('Ainda há gente trabalhando nesta operação: cada um precisa concluir a sua parte antes.', 409);
  }
  if (b?.acima !== true && lidas.length) conferirPrevisto();
  const aviso = await aposApontar(c, s, op, estoque, o.id, feitas, r, b?.lotes);
  return { aviso: [rncs.length ? `RNC ${rncs.join(', ')} aberta para o refugo.` : '', aviso].filter(Boolean).join(' ') };

  function conferirPrevisto() {
    const passou = (chegou: number | null, y: OperacaoConta) => chegou === null && q4(y.boa + y.refugo) > y.previsto;
    if (passou(x.chegou, conta)) falha(`Com este apontamento a operação passa do previsto (${br(conta.previsto)}).`, 409, 'acima');
    for (const l of lidas) {
      if (!l.variante_id) continue;
      const v = k.daVariante(l.variante_id);
      const y = v.operacoes.find((z) => z.id === o.id)!;
      if (passou(v.situacao.operacoes.get(o.id)!.chegou, y)) falha(`Com este apontamento a variante passa do previsto (${br(v.planejada)}).`, 409, 'acima');
    }
  }
}

/** Fecha o intervalo com o que foi feito. `continuar` abre outro em seguida; sem quantidade, a pessoa só sai da operação */
export async function concluir(c: PoolConnection, s: SessionData, q: Apontador, operacao: unknown, b: any) {
  const aberta = await abrir(c, s, operacao, { estoque: true });
  const { op, k, o } = aberta;
  await semRemessa(c, o);
  const lidas = await lerQuantidades(c, s, b?.linhas, k, o);
  const abertos = await abertosDe(c, q, o.id);
  // A tela manda o último intervalo que viu: o segundo toque no botão não aponta em dobro
  if ((abertos.at(-1)?.id ?? 0) !== Number(b?.visto ?? 0)) falha('Esta operação mudou depois que a tela foi aberta. Confira e aponte de novo.', 409, 'mudou');
  if (o.tipo === 'externa') {
    if (!lidas.length) falha('Informe a quantidade que voltou.');
    if (Number(b?.feito ?? -1) !== q4(soma(k.de(o.id), 'boa') + soma(k.de(o.id), 'refugo'))) falha('Esta operação mudou depois que a tela foi aberta. Confira e aponte de novo.', 409, 'mudou');
    await conferirOperadores(c, s, [q.id], o.centro_trabalho_id);
  } else if (!abertos.length) falha('Inicie a operação antes de concluir.', 409);

  const produzindo = abertos.filter((x) => x.tipo_tempo === 'producao');
  // A quantidade fica no intervalo de produção de quem aponta; quem estava parado ou em setup ganha uma linha sem tempo
  const dono = produzindo.find((x) => x.operador_id === q.id) ?? produzindo[0];
  const [primeira, ...outras] = dono ? lidas : [undefined, ...lidas];
  if (abertos.length) await fechar(c, abertos.map((x) => x.id));
  if (primeira) await c.query('UPDATE pcp_apontamentos SET ? WHERE id = ?', [primeira, dono.id]);
  const operador_id = dono?.operador_id ?? q.id;
  const feitas: Feita[] = primeira ? [{ id: dono!.id, operador_id, variante_id: primeira.variante_id, boa: primeira.quantidade_boa }] : [];
  for (const l of outras) {
    const [res]: any = await c.query('INSERT INTO pcp_apontamentos SET ?, inicio = NOW(), fim = NOW()', [{ ...linhaDe(s, op, o, q), operador_id, tipo_tempo: 'producao', ...l }]);
    feitas.push({ id: res.insertId, operador_id, variante_id: l!.variante_id, boa: l!.quantidade_boa });
  }
  if (b?.continuar === true && b?.encerrar !== true) for (const pessoa of new Set(produzindo.map((x) => x.operador_id))) await abrirIntervalo(c, { ...linhaDe(s, op, o, q), operador_id: pessoa, tipo_tempo: 'producao' });
  return terminar(c, s, aberta, feitas, lidas, b);
}

const quando = (v: unknown, rotulo: string): string => {
  const t = String(v ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(t);
  const d = m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return m && d && d.getDate() === +m[3] && d.getMonth() === +m[2] - 1 && +m[4] < 24 && +m[5] < 60 ? `${t}:00` : falha(`${rotulo}: data ou hora inválida.`);
};

/** Lançado no escritório, com início e fim digitados. Mais antigo que o prazo da configuração pede a permissão própria e fica auditado */
async function lancar(c: PoolConnection, s: SessionData, b: any) {
  const aberta = await abrir(c, s, b?.of_operacao_id, { estoque: true });
  const { op, k, o } = aberta;
  await semRemessa(c, o);
  const tipo_tempo = opcao(b.tipo_tempo ?? 'producao', ['setup', 'producao', 'parada', 'retrabalho'] as const, 'Tipo');
  const [inicio, fim] = [quando(b.inicio, 'Início'), quando(b.fim, 'Fim')];
  const horas = Number((await configDa(empresaDa(s))).apontamento_retroativo_horas);
  const [[t]]: any = await c.query('SELECT ? > NOW() AS futuro, ? < NOW() - INTERVAL ? HOUR AS antigo', [fim, inicio, horas]);
  if (fim < inicio) falha('O fim não pode ser antes do início.');
  if (Number(t.futuro)) falha('O fim não pode ser depois de agora.');
  if (Number(t.antigo) && !(await permissoesDe(s)).includes('pcp.apontar.retroativo')) falha(`O início passa do prazo de ${horas} horas: só quem tem a permissão de apontar fora do prazo pode lançar.`, 403);
  const operador = idOuNull(b.operador_id);
  if (operador) await conferirOperadores(c, s, [operador], o.centro_trabalho_id);
  else if (o.tipo !== 'externa') falha('Escolha o operador.');
  const lidas = tipo_tempo === 'producao' ? await lerQuantidades(c, s, [b], k, o) : [];
  if (fim === inicio && !lidas.length) falha('Informe o tempo ou a quantidade.');
  const [res]: any = await c.query('INSERT INTO pcp_apontamentos SET ?', [{
    ...linhaDe(s, op, o, null), operador_id: operador, tipo_tempo, inicio, fim, retroativo: Number(t.antigo), observacao: texto(b.observacao, 'Observação', 255), ...(lidas[0] ?? {}),
    ...(tipo_tempo === 'parada' ? { motivo_id: await motivoDe(c, s, b.motivo_id, 'parada', 'Escolha o motivo da parada.') } : {}),
  }]);
  return terminar(c, s, aberta, lidas.map((l) => ({ id: res.insertId, operador_id: operador, variante_id: l.variante_id, boa: l.quantidade_boa })), lidas, b);
}

/** Ligação do apontamento com o retorno que o fez: não há coluna para ela. Só o retorno grava a origem 'api' */
export const marcaDoRetorno = (retorno: number) => `Retorno de terceiro ${retorno}`;

/** O que voltou do terceiro vira apontamento da operação externa, sem tempo e sem operador. Falta chamar terminar() */
export async function apontarRetorno(c: PoolConnection, s: SessionData, { op, k, o }: Awaited<ReturnType<typeof abrir>>, retorno: number, linhas: unknown) {
  const lidas = await lerQuantidades(c, s, linhas, k, o);
  const feitas: Feita[] = [];
  for (const l of lidas) {
    const [res]: any = await c.query('INSERT INTO pcp_apontamentos SET ?, inicio = NOW(), fim = NOW()', [{ ...linhaDe(s, op, o, null), origem: 'api', tipo_tempo: 'producao', observacao: marcaDoRetorno(retorno), ...l }]);
    feitas.push({ id: res.insertId, operador_id: null, variante_id: l.variante_id, boa: l.quantidade_boa });
  }
  return { lidas, feitas };
}

/** Apontamento da filial com a ordem dele já travada */
async function travarApontamento(c: PoolConnection, s: SessionData, id: unknown, mais = {}) {
  const [[de]]: any = await pool.query('SELECT of_operacao_id FROM pcp_apontamentos WHERE id = ? AND empresa_id = ?', [idOuNull(id), empresaDa(s)]);
  if (!de) falha('Apontamento não encontrado.', 404);
  const x = await abrir(c, s, de.of_operacao_id, mais);
  const [[a]]: any = await c.query(`SELECT a.*, ${HORA('a.inicio')} AS inicio, ${HORA('a.fim')} AS fim FROM pcp_apontamentos a WHERE a.id = ? FOR UPDATE`, [idOuNull(id)]);
  if (Number(a.estornado) || a.estorno_de_id) falha('Já foi estornado.', 409);
  return { ...x, a };
}

/** Alguém esqueceu de concluir: fecha na hora certa, sem quantidade */
async function fecharEsquecido(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const { op, a } = await travarApontamento(c, s, id);
  if (a.fim) falha('Já está fechado.', 409);
  const fim = quando(b?.fim, 'Fim');
  const [[t]]: any = await c.query('SELECT ? > NOW() AS futuro', [fim]);
  // O início tem segundos e a tela só manda minutos
  if (fim.slice(0, 16) < a.inicio.slice(0, 16)) falha('O fim não pode ser antes do início.');
  if (Number(t.futuro)) falha('O fim não pode ser depois de agora.');
  await c.query('UPDATE pcp_apontamentos SET fim = GREATEST(inicio, ?) WHERE id = ?', [fim, a.id]);
  await atualizarSituacao(c, op.id);
}

/** Nada é apagado: grava o lançamento contrário, marca o original e desfaz a baixa e a entrada que vieram dele */
export async function estornar(c: PoolConnection, s: SessionData, id: unknown, b: any, doRetorno = false) {
  const { op, k, o, a } = await travarApontamento(c, s, id, { estoque: true, concluida: true });
  if (a.origem === 'api' && !doRetorno) falha('Este apontamento veio do retorno de uma remessa: estorne o retorno em Terceiros.', 409);
  if (!a.fim) falha('Está em andamento: feche antes de estornar.', 409);
  const ligados = async (tabela: string): Promise<any[]> => (await c.query(`SELECT x.*, p.sku, p.nome AS produto FROM ${tabela} x JOIN cad_produtos p ON p.id = x.produto_id WHERE x.op_id = ? AND x.apontamento_id = ? AND x.estornado = 0 ORDER BY x.id DESC`, [op.id, a.id]))[0] as any[];
  const [entraram, sairam] = [await ligados('pcp_producoes'), await ligados('pcp_consumos')];
  if (op.status === 'concluida' && !entraram.length) falha(`A OP ${op.numero} está concluída: estorne antes a última entrada no estoque, ou o apontamento que a fez.`, 409);
  const motivo_id = await motivoDe(c, s, b?.motivo_id, 'estorno', 'Informe o motivo do estorno.');
  const [[{ descricao }]]: any = await c.query('SELECT descricao FROM pcp_motivos WHERE id = ?', [motivo_id]);
  await c.query('INSERT INTO pcp_apontamentos SET ?', [{
    ...linhaDe(s, op, o, null), operador_id: a.operador_id, variante_id: a.variante_id, tipo_tempo: a.tipo_tempo, inicio: a.inicio, fim: a.fim,
    quantidade_boa: -Number(a.quantidade_boa), quantidade_refugo: -Number(a.quantidade_refugo), motivo_id, estorno_de_id: a.id,
  }]);
  await c.query('UPDATE pcp_apontamentos SET estornado = 1 WHERE id = ?', [a.id]);
  await acertarInspecoes(c, o.id, Number(a.quantidade_boa));
  await voltar(c, s, op, entraram, sairam, `Produção — estorno do apontamento da OP ${op.numero}: ${descricao}`);
  await conferirEstorno(c, op, await atualizarSituacao(c, op.id, { reabrir: daquiEmDiante(k.deOf, k.operacoes, o.id) }), sairam);
}

export function createApontamentosRouter() {
  const r = Router();

  r.get('/ops/:id/apontamentos', rota(async (req, _res, s) => {
    const [l]: any = await pool.query(
      `SELECT a.id, a.of_operacao_id, f.sequencia AS of_sequencia, x.sequencia, x.descricao AS operacao, ct.codigo AS centro, p.nome AS operador, a.tipo_tempo, ${HORA('a.inicio')} AS inicio, ${HORA('a.fim')} AS fim,
              COALESCE(a.minutos, TIMESTAMPDIFF(SECOND, a.inicio, NOW()) / 60) AS minutos, a.quantidade_boa, a.quantidade_refugo, m.descricao AS motivo, a.retroativo, a.estornado, a.observacao, f.produto_id, a.variante_id,
              COALESCE(NULLIF(u.nome, ''), u.login, d.nome) AS por
         FROM pcp_apontamentos a JOIN pcp_ofs f ON f.id = a.of_id JOIN pcp_of_operacoes x ON x.id = a.of_operacao_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = a.centro_trabalho_id LEFT JOIN pcp_operadores p ON p.id = a.operador_id
         LEFT JOIN pcp_motivos m ON m.id = a.motivo_id LEFT JOIN pcp_dispositivos d ON d.id = a.dispositivo_id LEFT JOIN sys_usuarios u ON u.id = a.usuario_id AND a.origem IN ('tela', 'api')
        WHERE a.op_id = ? AND a.empresa_id = ? AND a.estorno_de_id IS NULL ORDER BY a.inicio DESC, a.id DESC`, [idOuNull(req.params.id), empresaDa(s)]);
    return comNomes(l);
  }));

  r.post('/apontamentos', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.apontar');
    return gravar(s, (c) => lancar(c, s, req.body));
  }));
  r.post('/apontamentos/:id/fechar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.apontar');
    await gravar(s, (c) => fecharEsquecido(c, s, req.params.id, req.body));
  }));
  r.post('/apontamentos/:id/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id, req.body));
  }));

  return r;
}
