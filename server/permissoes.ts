import { Router } from 'express';
import { masterPool as pool, transacao } from './db.js';
import { grupoDa } from './empresa.js';
import { falha, rota } from './http.js';
import type { SessionData } from './session.js';

/**
 * Permissões da produção, no mesmo mecanismo do erp-financ: sys_permissoes (módulo PCP) + sys_perfil_permissao do
 * perfil do usuário. Admin e super podem tudo; o usuário comum, só o que o perfil dele libera. Consultar é livre.
 */
export const PERMISSOES = {
  'pcp.engenharia.editar': { recurso: 'engenharia', acao: 'EDITAR', nome: 'Editar itens, fichas e operações' },
  'pcp.engenharia.aprovar': { recurso: 'engenharia', acao: 'APROVAR', nome: 'Aprovar fichas técnicas' },
  'pcp.op.criar': { recurso: 'op', acao: 'CRIAR', nome: 'Criar e alterar ordens de produção' },
  'pcp.op.liberar': { recurso: 'op', acao: 'APROVAR', nome: 'Liberar ordens de produção' },
  'pcp.op.encerrar': { recurso: 'op', acao: 'EDITAR', nome: 'Encerrar ordens (apurar o custo real)' },
  'pcp.op.cancelar': { recurso: 'op', acao: 'EXCLUIR', nome: 'Cancelar ordens de produção' },
  'pcp.almoxarifado.requisitar': { recurso: 'almoxarifado', acao: 'CRIAR', nome: 'Requisitar material ao almoxarifado' },
  'pcp.almox.atender': { recurso: 'almoxarifado', acao: 'EDITAR', nome: 'Separar, entregar e receber devolução de material' },
  'pcp.apontar': { recurso: 'producao', acao: 'CRIAR', nome: 'Apontar no escritório, dar entrada na produção e concluir ordens' },
  'pcp.apontar.retroativo': { recurso: 'apontamento', acao: 'APROVAR', nome: 'Apontar fora do prazo' },
  'pcp.terceiros': { recurso: 'terceiros', acao: 'EDITAR', nome: 'Enviar a terceiros, receber o retorno e cancelar remessas' },
  'pcp.estornar': { recurso: 'estorno', acao: 'EXCLUIR', nome: 'Estornar entregas, devoluções, entradas, apontamentos e retornos de terceiros' },
  'pcp.config': { recurso: 'config', acao: 'EDITAR', nome: 'Configurações e cadastros da fábrica' },
  'pcp.mrp.executar': { recurso: 'mrp', acao: 'EDITAR', nome: 'Planejamento: parâmetros, previsão de vendas, MRP e programação' },
  'pcp.qualidade': { recurso: 'qualidade', acao: 'EDITAR', nome: 'Qualidade: planos de inspeção, inspeções e não conformidades' },
} as const;
export type Permissao = keyof typeof PERMISSOES;

const CHAVES = Object.keys(PERMISSOES) as Permissao[];

export const ehAdmin = (s: SessionData) => s.role === 'admin' || s.role === 'super';

/** Permissões marcadas (a coluna que vale é a da ação da permissão) */
const MARCADAS = `sys_perfil_permissao pp JOIN sys_permissoes p ON p.id = pp.permissao_id AND p.modulo = 'PCP'
   AND CASE p.acao WHEN 'CRIAR' THEN pp.criar WHEN 'EDITAR' THEN pp.editar WHEN 'APROVAR' THEN pp.aprovar WHEN 'EXCLUIR' THEN pp.excluir END = 1`;
const chavesDe = (linhas: any[]) => CHAVES.filter((k) => linhas.some((x) => x.recurso === PERMISSOES[k].recurso && x.acao === PERMISSOES[k].acao));

/** Chaves liberadas ao usuário da sessão */
export async function permissoesDe(s: SessionData): Promise<Permissao[]> {
  if (ehAdmin(s)) return CHAVES;
  if (!s.userId) return [];
  const [r]: any = await pool.query(`SELECT p.recurso, p.acao FROM ${MARCADAS} JOIN sys_usuarios u ON u.perfil_id = pp.perfil_id WHERE u.id = ?`, [s.userId]);
  return chavesDe(r);
}

export async function exigir(s: SessionData, chave: Permissao) {
  if (!(await permissoesDe(s)).includes(chave)) falha(`Sem permissão: ${PERMISSOES[chave].nome}.`, 403);
}

const soAdmin = (s: SessionData) => ehAdmin(s) || falha('Só administradores veem e alteram as permissões.', 403);

/** Permissões por perfil (aba de Configurações). Os perfis são do BM-Master e cada grupo tem os seus: aqui só os do grupo da sessão */
export function createPermissoesRouter() {
  const r = Router();

  r.get('/permissoes', rota(async (_req, _res, s) => {
    soAdmin(s);
    const [perfis]: any = await pool.query(
      'SELECT p.id, p.nome, (SELECT COUNT(*) FROM sys_usuarios u WHERE u.perfil_id = p.id AND u.ativo = 1 AND u.grupo_id = ?) AS usuarios FROM sys_perfis p WHERE p.grupo_id = ? ORDER BY p.nome', [grupoDa(s), grupoDa(s)]);
    const [marcadas]: any = await pool.query(`SELECT pp.perfil_id, p.recurso, p.acao FROM ${MARCADAS}`); // só os do grupo são lidos adiante
    return {
      itens: CHAVES.map((chave) => ({ chave, nome: PERMISSOES[chave].nome })),
      perfis: perfis.map((p: any) => ({ ...p, chaves: chavesDe(marcadas.filter((m: any) => m.perfil_id === p.id)) })),
    };
  }));

  r.put('/permissoes/:perfil', rota(async (req, _res, s) => {
    soAdmin(s);
    const { chave, liberada } = req.body ?? {};
    if (!CHAVES.includes(chave)) falha('Permissão inválida.');
    const { recurso, acao } = PERMISSOES[chave as Permissao];
    const coluna = acao.toLowerCase();
    await transacao(async (c) => {
      const [[perfil]]: any = await c.query('SELECT id FROM sys_perfis WHERE id = ? AND grupo_id = ?', [req.params.perfil, grupoDa(s)]);
      if (!perfil) falha('Perfil não encontrado.', 404);
      await c.query("INSERT IGNORE INTO sys_permissoes (modulo, recurso, acao) VALUES ('PCP', ?, ?)", [recurso, acao]);
      const [[p]]: any = await c.query("SELECT id FROM sys_permissoes WHERE modulo = 'PCP' AND recurso = ? AND acao = ?", [recurso, acao]);
      await c.query(`INSERT INTO sys_perfil_permissao (perfil_id, permissao_id, ${coluna}) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE ${coluna} = VALUES(${coluna})`, [perfil.id, p.id, liberada ? 1 : 0]);
    });
  }));

  return r;
}
