import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { getIronSession, type IronSession } from 'iron-session';
import { concluir, contar, iniciar, pausar, PODE_NO_CENTRO, type Apontador } from './apontamentos.js';
import { situacoes } from '../lib/apontamento.js';
import { q4 } from '../lib/estoque.js';
import { comLotes, materiaisDe, operacaoDa } from './baixas.js';
import { acharBanco, bancoAtual, comBanco } from './banco.js';
import { cadastro, ligado } from './cadastro.js';
import { obrigatorio } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { entregar, paraEntregar, separar } from './entregas.js';
import { ErroHttp, falha, idOuNull, rota } from './http.js';
import { criarEtiquetas } from './numeracao.js';
import { exigir } from './permissoes.js';
import { aRequisitar, comNomes, daOp } from './requisicoes.js';
import { inspecao, inspecoes, PENDENTES, registrar } from './qualidade.js';
import { montar, serieDe } from './series.js';
import { sessionOptions, type SessionData } from './session.js';

/**
 * Terminal do chão de fábrica (/chao): o aparelho entra com um token próprio, num cookie separado da sessão do ERP, e o operador se identifica
 * pelo crachá. O código de ativação serve uma vez: ao ser usado, o aparelho recebe outro token, que não sai do cookie.
 */
interface SessaoChao { dispositivo?: number; token?: string; banco?: string; operador?: number; ate?: number }
interface Terminal { s: SessionData; cookie: IronSession<SessaoChao>; id: number; nome: string; centro: number | null; operador: (Apontador & { nome: string }) | null }

const MINUTOS = 10; // sem tocar na tela por esse tempo, o crachá precisa ser lido de novo (a tela sai antes sozinha)
const opcoes = { ...sessionOptions, cookieName: 'bm_producao_chao', ttl: 0, cookieOptions: { ...sessionOptions.cookieOptions, sameSite: 'strict' as const } };
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const novoToken = () => crypto.randomBytes(32).toString('base64url');

/** A empresa que perdeu o módulo também perde os terminais (mesma regra de moduloLiberado.ts, sem usuário) */
const DISPOSITIVO = `SELECT d.id, d.nome, d.empresa_id, d.centro_trabalho_id, e.grupo_id, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) AS empresa
   FROM pcp_dispositivos d JOIN sys_empresas e ON e.id = d.empresa_id
  WHERE d.token_hash = ? AND d.ativo = 1 AND COALESCE(e.ativo, 1) = 1 AND (NOT EXISTS (SELECT 1 FROM sys_empresas_modulos x WHERE x.empresa_id = e.id)
    OR EXISTS (SELECT 1 FROM sys_empresas_modulos x JOIN sys_modulos m ON x.modulo_id IN (m.id, m.pai_id) WHERE x.empresa_id = e.id AND m.sigla = 'PCP'))`;

function responder(res: Response, e: any) {
  if (res.headersSent) return;
  if (e instanceof ErroHttp) return void res.status(e.status).json({ error: e.message, codigo: e.codigo });
  console.error('Chão de fábrica:', e);
  res.status(500).json({ error: 'Erro no servidor. Tente de novo.' });
}

/** Rota do terminal: confere o aparelho, roda no banco dele e monta a sessão que as regras esperam */
const terminal = (fn: (req: Request, t: Terminal) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const cookie = await getIronSession<SessaoChao>(req, res, opcoes);
    if (!cookie.token) falha('Este aparelho ainda não foi ativado.', 401, 'ativar');
    await comBanco(cookie.banco, async () => {
      const [[d]]: any = await pool.query(DISPOSITIVO, [hash(cookie.token!)]);
      if (!d) falha('Este aparelho foi desligado. Peça um código novo em Fábrica › Terminais.', 401, 'ativar');
      await pool.query('UPDATE pcp_dispositivos SET ultimo_uso_em = NOW() WHERE id = ? AND ultimo_uso_em < NOW() - INTERVAL 1 MINUTE', [d.id]);
      let operador: Terminal['operador'] = null;
      let usuario: number | undefined;
      if (cookie.operador && (cookie.ate ?? 0) > Date.now()) {
        const [[p]]: any = await pool.query('SELECT id, nome, papel, usuario_id FROM pcp_operadores WHERE id = ? AND empresa_id = ? AND ativo = 1', [cookie.operador, d.empresa_id]);
        if (p) (operador = { id: p.id, nome: p.nome, papel: p.papel, dispositivo: d.id }), (usuario = p.usuario_id ?? undefined);
      }
      const s: SessionData = { isLoggedIn: true, empresaId: d.empresa_id, empresaNome: d.empresa, grupoId: d.grupo_id, userId: usuario, userName: operador?.nome ?? d.nome };
      const r = await fn(req, { s, cookie, id: d.id, nome: d.nome, centro: d.centro_trabalho_id, operador });
      res.json(r ?? { success: true });
    });
  } catch (e) {
    responder(res, e);
  }
};

/** Rota que precisa do crachá: cada uso renova o prazo */
const comCracha = (fn: (req: Request, t: Terminal & { operador: Apontador & { nome: string } }) => Promise<unknown>) =>
  terminal(async (req, t) => {
    if (!t.operador) falha('Leia o crachá.', 403, 'cracha');
    t.cookie.ate = Date.now() + MINUTOS * 60_000;
    await t.cookie.save();
    return fn(req, t as any);
  });

// ponytail: tentativas de PIN na memória do processo; com várias instâncias o limite é por instância
const erros = new Map<string, { n: number; ate: number }>();

/** Operações para os cartões da tela. `filtro` é SQL fixo do código */
async function cartoes(filtro: string, p: unknown[]) {
  const [l]: any = await pool.query(
    `SELECT x.id, x.sequencia, x.descricao, x.tipo, x.status, x.quantidade_prevista, x.quantidade_boa, x.quantidade_refugo, f.sequencia AS of_sequencia, f.produto_id, f.variante_id, p.sku, p.nome AS produto,
            COALESCE(u.sigla, 'UN') AS unidade, o.numero AS op, o.prioridade, o.entrega_prevista, COALESCE(o.entrega_prevista < CURDATE(), 0) AS atrasada, ct.codigo AS centro
       FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id JOIN cad_produtos p ON p.id = f.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
       LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id WHERE ${filtro}`, p);
  return comNomes(l);
}
/** Fila do centro (na célula ou linha, a das máquinas dentro dela também), na ordem do sequenciamento e, sem ele, por prioridade e entrega */
const filaDe = (empresa: number, centro: number) =>
  cartoes(`o.empresa_id = ? AND (ct.id = ? OR ct.pai_id = ?) AND x.tipo = 'interna' AND x.status IN ('liberada', 'em_execucao', 'pausada') AND o.status IN ('liberada', 'em_producao', 'pausada')
    ORDER BY x.posicao_fila IS NULL, x.posicao_fila, o.prioridade, o.entrega_prevista IS NULL, o.entrega_prevista, o.numero, f.sequencia, x.sequencia LIMIT 60`, [empresa, centro, centro]);
const emAndamento = (operador: number) =>
  cartoes('x.id IN (SELECT a.of_operacao_id FROM pcp_apontamentos a WHERE a.operador_id = ? AND a.fim IS NULL AND a.estornado = 0) ORDER BY o.numero, f.sequencia, x.sequencia', [operador]);

/** Requisições para os cartões do almoxarife. `filtro` é SQL fixo do código */
async function requisicoes(filtro: string, p: unknown[]): Promise<any[]> {
  const [l]: any = await pool.query(
    `SELECT r.id, r.numero, r.tipo, r.status, DATE_FORMAT(r.data_necessidade, '%Y-%m-%d') AS data_necessidade, COALESCE(r.data_necessidade < CURDATE(), 0) AS atrasada, COALESCE(NULLIF(l.descricao, ''), l.codigo) AS almoxarifado, o.numero AS op,
            p.nome AS produto, d.nome AS departamento, ct.codigo AS centro, COALESCE(pe.nome, NULLIF(u.nome, ''), u.login) AS quem, (SELECT COUNT(*) FROM pcp_requisicao_itens i WHERE i.requisicao_id = r.id) AS itens
       FROM pcp_requisicoes r LEFT JOIN pcp_almoxarifados a ON a.id = r.almoxarifado_id LEFT JOIN cad_produtos_localizacoes l ON l.id = a.localizacao_id LEFT JOIN pcp_ops o ON o.id = r.op_id LEFT JOIN cad_produtos p ON p.id = o.produto_id
       LEFT JOIN pcp_departamentos d ON d.id = r.departamento_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = r.centro_trabalho_id LEFT JOIN pcp_operadores pe ON pe.id = r.operador_id LEFT JOIN sys_usuarios u ON u.id = r.usuario_id WHERE ${filtro}`, p);
  return l;
}
const filaDoAlmoxarife = (empresa: number) =>
  requisicoes("r.empresa_id = ? AND r.tipo <> 'devolucao' AND r.status IN ('aberta', 'em_separacao', 'parcial') ORDER BY r.prioridade, r.data_necessidade IS NULL, r.data_necessidade, r.numero LIMIT 60", [empresa]);

/** A requisição lida: o almoxarife separa; quem pediu confere o que foi entregue */
async function requisicao(t: Terminal, id: unknown) {
  const empresa = empresaDa(t.s);
  const [r] = await requisicoes('r.id = ? AND r.empresa_id = ?', [idOuNull(id), empresa]);
  if (!r) falha('Requisição não encontrada.', 404);
  const [itens]: any = await pool.query(
    `SELECT i.id, i.produto_id, i.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, i.quantidade_solicitada, i.quantidade_atendida, i.status FROM pcp_requisicao_itens i JOIN cad_produtos p ON p.id = i.produto_id
       LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE i.requisicao_id = ? ORDER BY i.item`, [r.id]);
  const separa = t.operador?.papel === 'almoxarife' && r.tipo !== 'devolucao' && ['aberta', 'em_separacao', 'parcial'].includes(r.status);
  return { ...r, itens: await comNomes(itens), separa, falta: separa ? await paraEntregar(empresa, r.id) : [] };
}

/** O que sai nesta operação por baixa automática, com os lotes que servem, e o que a OF pede ao almoxarifado */
async function materiaisDa(empresa: number, op: number, o: any, operacoes: { id: number; of_id: number; etapa: number }[]) {
  const exige = Number((await configDa(empresa)).exige_lote_mp) === 1;
  const baixa = (await materiaisDe(pool, op, 'backflush')).filter((m) => operacaoDa(m, operacoes) === o.id);
  await comLotes(pool, empresa, baixa);
  const so = ({ id, sku, produto, variante, unidade }: any) => ({ id, sku, produto, variante, unidade });
  return {
    baixa: (await comNomes(baixa)).map((m) => ({ ...so(m), previsto: m.quantidade_prevista, saiu: m.consumido, exige_lote: exige && Number(m.controla_lote) === 1, lotes: m.lotes.map((l: any) => ({ numero: l.numero_lote, vencido: Number(l.vencido) })) })),
    pedidos: (await aRequisitar(empresa, op)).filter((m) => m.of_id === o.of_id).map((m) => ({ ...so(m), previsto: m.quantidade_prevista, pedido: m.quantidade_requisitada, entregue: m.entregue, falta: m.falta, limite: m.limite })),
  };
}

async function inicio(t: Terminal) {
  const [[c]]: any = t.centro ? await pool.query('SELECT id, codigo, nome FROM pcp_centros_trabalho WHERE id = ?', [t.centro]) : [[]];
  return {
    terminal: t.nome, empresa: t.s.empresaNome, centro: c ?? null, operador: t.operador && { id: t.operador.id, nome: t.operador.nome, papel: t.operador.papel },
    andamento: t.operador ? await emAndamento(t.operador.id) : [], fila: t.centro ? await filaDe(empresaDa(t.s), t.centro) : [],
    requisicoes: t.operador?.papel === 'almoxarife' ? await filaDoAlmoxarife(empresaDa(t.s)) : [],
    inspecoes: t.operador?.papel === 'inspetor' ? await inspecoes(PENDENTES, [empresaDa(t.s)]) : [],
  };
}

/** Uma operação, com o que o operador pode fazer nela */
async function detalhe(t: Terminal, id: unknown) {
  const empresa = empresaDa(t.s);
  const [o] = await cartoes('x.id = ? AND o.empresa_id = ?', [idOuNull(id), empresa]);
  if (!o) falha('Operação não encontrada.', 404);
  const [[x]]: any = await pool.query(
    `SELECT o.id AS op_id, f.id AS of_id, o.produto_id, o.status AS op_status, x.ficha_operacao_id, x.centro_trabalho_id, x.setup_previsto_min, x.tempo_previsto_min, x.tempo_real_min, fo.instrucoes, f.ficha_id
       FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id LEFT JOIN pcp_ficha_operacoes fo ON fo.id = x.ficha_operacao_id WHERE x.id = ?`, [o.id]);
  const k = await contar(pool, { id: x.op_id, produto_id: x.produto_id });
  const linha = k.linhas.find((y) => y.id === o.id);
  const sit = situacoes(k.deOf, k.operacoes).operacoes.get(o.id);
  const variantes = linha && k.comGrade.has(linha.of_id) ? await comNomes(k.grade.map((g) => {
    const v = k.daVariante(g.variante_id);
    const y = v.situacao.operacoes.get(o.id)!;
    return { produto_id: x.produto_id, variante_id: g.variante_id, planejada: v.planejada, saldo: y.saldo };
  })) : [];
  const [abertos]: any = await pool.query(
    `SELECT a.id, a.operador_id, p.nome AS operador, a.tipo_tempo, TIMESTAMPDIFF(SECOND, a.inicio, NOW()) AS segundos, m.descricao AS motivo FROM pcp_apontamentos a LEFT JOIN pcp_operadores p ON p.id = a.operador_id
       LEFT JOIN pcp_motivos m ON m.id = a.motivo_id WHERE a.of_operacao_id = ? AND a.fim IS NULL AND a.estornado = 0 AND a.estorno_de_id IS NULL ORDER BY a.id`, [o.id]);
  const [anexos]: any = await pool.query('SELECT id, descricao, url FROM pcp_ficha_anexos WHERE operacao_id = ? OR (operacao_id IS NULL AND ficha_id = ?) ORDER BY operacao_id IS NULL, id', [x.ficha_operacao_id, x.ficha_id]);
  const [motivos]: any = await pool.query("SELECT id, tipo, descricao FROM pcp_motivos WHERE grupo_id = ? AND ativo = 1 AND tipo IN ('refugo', 'parada', 'consumo') ORDER BY codigo", [t.s.grupoId]);
  const lider = t.operador?.papel === 'lider';
  const [equipe]: any = lider ? await pool.query(`SELECT p.id, p.nome FROM pcp_operadores p WHERE p.empresa_id = ? AND p.ativo = 1 AND ${PODE_NO_CENTRO} ORDER BY p.nome`, [empresa, x.centro_trabalho_id, x.centro_trabalho_id]) : [[]];
  const [[{ pode }]]: any = await pool.query(`SELECT ${PODE_NO_CENTRO} AS pode FROM pcp_operadores p WHERE p.id = ?`, [x.centro_trabalho_id, x.centro_trabalho_id, t.operador!.id]);
  return {
    ...o, ...x, chegou: sit?.chegou ?? null, saldo: sit?.saldo ?? 0, sem_espera: sit?.semEspera ?? false, feito: q4(Number(o.quantidade_boa) + Number(o.quantidade_refugo)), variantes, anexos, motivos, equipe, pode: !!Number(pode), materiais: await materiaisDa(empresa, x.op_id, { id: o.id, of_id: x.of_id }, k.linhas),
    abertos: abertos.map((a: any) => ({ ...a, meu: lider || a.operador_id === t.operador!.id })),
  };
}

async function ler(t: Terminal, codigo: string) {
  const empresa = empresaDa(t.s);
  const [[p]]: any = await pool.query('SELECT id, nome, pin_hash FROM pcp_operadores WHERE empresa_id = ? AND cracha = ? AND ativo = 1', [empresa, codigo]);
  if (p) {
    Object.assign(t.cookie, { operador: p.pin_hash ? undefined : p.id, ate: Date.now() + MINUTOS * 60_000 });
    await t.cookie.save();
    return p.pin_hash ? { tipo: 'pin', cracha: codigo, nome: p.nome } : { tipo: 'operador' };
  }
  const [[e]]: any = await pool.query('SELECT tipo, referencia_id AS id, ativo FROM pcp_etiquetas WHERE empresa_id = ? AND codigo = ?', [empresa, codigo]);
  if (!e) falha('Código não reconhecido.', 404);
  if (!Number(e.ativo)) falha('Etiqueta cancelada.', 409);
  if (!t.operador) falha('Leia o crachá antes.', 403, 'cracha');
  if (e.tipo === 'operacao') return { tipo: 'operacao', id: e.id };
  if (e.tipo === 'op' || e.tipo === 'of') {
    const l = await cartoes(`${e.tipo === 'op' ? 'o.id' : 'f.id'} = ? AND o.empresa_id = ? AND x.status <> 'cancelada' ORDER BY f.sequencia, x.sequencia`, [e.id, empresa]);
    if (!l.length) falha('Esta ordem não tem operações para apontar.', 404);
    return l.length === 1 ? { tipo: 'operacao', id: l[0].id } : { tipo: 'lista', titulo: e.tipo === 'op' ? `OP ${l[0].op}` : `OP ${l[0].op} / OF ${l[0].of_sequencia}`, linhas: l };
  }
  if (e.tipo === 'centro') {
    const [[c]]: any = await pool.query('SELECT codigo, nome FROM pcp_centros_trabalho WHERE id = ? AND empresa_id = ?', [e.id, empresa]);
    return { tipo: 'lista', titulo: `${c.codigo} — ${c.nome}`, linhas: await filaDe(empresa, e.id) };
  }
  if (e.tipo === 'requisicao' || e.tipo === 'serie') return { tipo: e.tipo, id: e.id };
  return falha('Este código não é de apontamento.');
}

export function createChaoRouter() {
  const r = Router();

  // ---------------------------------------------------------------- no terminal
  r.post('/chao/ativar', async (req, res) => {
    try {
      const token = String(req.body?.token ?? '');
      const banco = token.length === 43 ? await acharBanco(pool, 'SELECT 1 FROM pcp_dispositivos WHERE token_hash = ? AND ativo = 1 AND ultimo_uso_em IS NULL', [hash(token)]) : undefined;
      if (!banco) falha('Código de ativação inválido ou já usado. Gere outro em Fábrica › Terminais.', 403, 'ativar');
      await comBanco(banco, async () => {
        const novo = novoToken();
        const [u]: any = await pool.query('UPDATE pcp_dispositivos SET token_hash = ?, ultimo_uso_em = NOW() WHERE token_hash = ? AND ativo = 1 AND ultimo_uso_em IS NULL', [hash(novo), hash(token)]);
        if (!u.affectedRows) falha('Código de ativação já usado. Gere outro em Fábrica › Terminais.', 403, 'ativar');
        const cookie = await getIronSession<SessaoChao>(req, res, opcoes);
        Object.assign(cookie, { token: novo, banco: bancoAtual(), operador: undefined, ate: undefined });
        await cookie.save();
      });
      res.json({ success: true });
    } catch (e) {
      responder(res, e);
    }
  });

  r.get('/chao', terminal((_req, t) => inicio(t)));
  r.post('/chao/ler', terminal((req, t) => ler(t, obrigatorio(req.body?.codigo, 'Código', 64))));
  r.post('/chao/pin', terminal(async (req, t) => {
    const [[p]]: any = await pool.query('SELECT id, pin_hash FROM pcp_operadores WHERE empresa_id = ? AND cracha = ? AND ativo = 1', [empresaDa(t.s), String(req.body?.cracha ?? '')]);
    if (!p?.pin_hash) falha('Leia o crachá de novo.', 403, 'cracha');
    const chave = `${bancoAtual()}:${p.id}`;
    const e = erros.get(chave);
    if (e && e.n >= 5 && e.ate > Date.now()) falha('PIN errado muitas vezes. Espere 5 minutos.', 429);
    if (!(await bcrypt.compare(String(req.body?.pin ?? ''), p.pin_hash))) {
      erros.set(chave, { n: e && e.ate > Date.now() ? e.n + 1 : 1, ate: Date.now() + 300_000 });
      falha('PIN errado.', 403);
    }
    erros.delete(chave);
    Object.assign(t.cookie, { operador: p.id, ate: Date.now() + MINUTOS * 60_000 });
    await t.cookie.save();
  }));
  r.post('/chao/sair', terminal(async (_req, t) => {
    Object.assign(t.cookie, { operador: undefined, ate: undefined });
    await t.cookie.save();
  }));
  r.get('/chao/operacoes/:id', comCracha((req, t) => detalhe(t, req.params.id)));
  r.post('/chao/operacoes/:id/:acao(iniciar|pausar|concluir)', comCracha(async (req, t) => {
    const fn = { iniciar, pausar, concluir }[req.params.acao as 'iniciar' | 'pausar' | 'concluir'];
    const r = await gravar(t.s, (c): Promise<{ aviso: string } | void> => fn(c, t.s, t.operador, req.params.id, req.body), 'coletor');
    return { ...(await detalhe(t, req.params.id)), aviso: r?.aviso };
  }));
  r.post('/chao/operacoes/:id/pedir', comCracha(async (req, t) => {
    const [[f]]: any = await pool.query('SELECT f.id, f.op_id FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id WHERE x.id = ? AND o.empresa_id = ?', [idOuNull(req.params.id), empresaDa(t.s)]);
    if (!f) falha('Operação não encontrada.', 404);
    const feitas = await gravar(t.s, (c) => daOp(c, t.s, { op_id: f.op_id, itens: req.body?.itens }, { operador: t.operador.id, of: f.id }), 'coletor');
    return { ...(await detalhe(t, req.params.id)), aviso: `Pedido feito ao almoxarifado: requisição ${feitas.map((x) => x.numero).join(', ')}.` };
  }));
  r.get('/chao/requisicoes/:id', comCracha((req, t) => requisicao(t, req.params.id)));
  r.post('/chao/requisicoes/:id/:acao(separar|entregar)', comCracha(async (req, t) => {
    if (t.operador.papel !== 'almoxarife') falha('Só o almoxarife separa e entrega material.', 403);
    await gravar(t.s, (c): Promise<unknown> => (req.params.acao === 'separar' ? separar(c, t.s, req.params.id) : entregar(c, t.s, req.params.id, req.body, t.operador.id)), 'coletor');
    return requisicao(t, req.params.id);
  }));

  r.get('/chao/inspecoes/:id', comCracha((req, t) => inspecao(empresaDa(t.s), req.params.id)));
  r.post('/chao/inspecoes/:id/resultado', comCracha(async (req, t) => {
    if (t.operador.papel !== 'inspetor') falha('Só o inspetor registra a inspeção.', 403);
    return gravar(t.s, (c) => registrar(c, t.s, req.params.id, req.body, t.operador.id), 'coletor');
  }));

  r.get('/chao/series/:id', comCracha((req, t) => serieDe(empresaDa(t.s), req.params.id)));
  r.post('/chao/series/:id/componentes', comCracha(async (req, t) => {
    await gravar(t.s, (c) => montar(c, t.s, req.params.id, req.body), 'coletor');
    return serieDe(empresaDa(t.s), req.params.id);
  }));

  // ---------------------------------------------------------------- no escritório
  cadastro(r, {
    caminho: 'dispositivos', tabela: 'pcp_dispositivos', dono: 'empresa_id', permissao: 'pcp.config', repetido: 'Tente de novo.',
    // O hash do token não sai do servidor
    listar: async (empresa) => (await pool.query(
      `SELECT d.id, d.nome, d.centro_trabalho_id, ct.nome AS centro, d.ativo, DATE_FORMAT(d.ultimo_uso_em, '%d/%m/%Y %H:%i') AS ultimo_uso FROM pcp_dispositivos d
         LEFT JOIN pcp_centros_trabalho ct ON ct.id = d.centro_trabalho_id WHERE d.empresa_id = ? ORDER BY d.nome`, [empresa]))[0],
    ler: async (b, { c, empresa, id, antes }) => ({
      nome: obrigatorio(b?.nome, 'Nome', 60),
      centro_trabalho_id: await ligado(c, b?.centro_trabalho_id, 'Centro de trabalho', 'pcp_centros_trabalho', 'empresa_id', empresa, antes?.centro_trabalho_id),
      ...(id ? {} : { token_hash: hash(novoToken()) }), // ninguém conhece este: o aparelho só entra com o código gerado na lista
    }),
  });
  /** Código de ativação novo, que serve uma vez; o aparelho que usava este terminal é desligado na hora */
  r.post('/dispositivos/:id/codigo', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.config');
    const token = novoToken();
    await gravar(s, async (c) => {
      const [u]: any = await c.query('UPDATE pcp_dispositivos SET token_hash = ?, ultimo_uso_em = NULL WHERE id = ? AND empresa_id = ? AND ativo = 1', [hash(token), idOuNull(req.params.id), empresaDa(s)]);
      if (!u.affectedRows) falha('Terminal não encontrado ou inativo.', 404);
    });
    return { token };
  }));

  /** Placas dos centros: cria o código de leitura dos que ainda não têm */
  r.post('/centros/placas', rota(async (_req, _res, s) => {
    await exigir(s, 'pcp.config');
    const empresa = empresaDa(s);
    return gravar(s, async (c) => {
      const [centros]: any = await c.query("SELECT id, codigo, nome FROM pcp_centros_trabalho WHERE empresa_id = ? AND ativo = 1 AND tipo <> 'externo' ORDER BY codigo FOR UPDATE", [empresa]);
      const ler = async (): Promise<any[]> => ((await c.query("SELECT referencia_id, codigo FROM pcp_etiquetas WHERE empresa_id = ? AND tipo = 'centro' AND ativo = 1", [empresa]))[0] as any[]);
      const tem = await ler();
      const faltam = centros.filter((x: any) => !tem.some((e) => Number(e.referencia_id) === x.id));
      if (faltam.length) await criarEtiquetas(c, empresa, faltam.map((x: any) => ['centro', x.id]));
      const todas = faltam.length ? await ler() : tem;
      return centros.map((x: any) => ({ id: x.id, titulo: x.codigo, nome: x.nome, codigo: todas.find((e) => Number(e.referencia_id) === x.id)!.codigo }));
    });
  }));

  return r;
}
