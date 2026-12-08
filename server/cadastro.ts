import type { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { gravar } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';
import { exigir, type Permissao } from './permissoes.js';
import type { SessionData } from './session.js';

/** O que cada cadastro recebe para validar e gravar */
export interface Ctx {
  c: PoolConnection;
  empresa: number;
  grupo: number;
  /** null na inclusão */
  id: number | null;
  /** Registro gravado (travado na transação); null na inclusão */
  antes: any;
}

interface Cadastro {
  /** /api/<caminho> */
  caminho: string;
  tabela: string;
  dono: 'empresa_id' | 'grupo_id';
  permissao: Permissao;
  /** Mensagem do código repetido (o registro inativo também ocupa o código) */
  repetido: string;
  listar: (empresa: number, grupo: number) => Promise<unknown>;
  /** Valida o corpo e devolve as colunas da tabela (sem o dono e sem o ativo) */
  ler: (b: any, x: Ctx) => Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Tabelas filhas, com o registro já gravado */
  filhos?: (b: any, x: Ctx & { id: number }) => Promise<void>;
  /** Recusa inativar o que ainda é usado */
  aoInativar?: (x: Ctx & { id: number }) => Promise<void>;
}

export const ativoDe = (b: any): 0 | 1 => (b?.ativo === false || Number(b?.ativo ?? 1) === 0 ? 0 : 1);

/** Rotas de um cadastro da fábrica: listar (livre), incluir, alterar e excluir (inativa), com permissão e auditoria */
export function cadastro(r: Router, d: Cadastro) {
  const contexto = async (c: PoolConnection, s: SessionData, id: number | null): Promise<Ctx> => {
    const x: Ctx = { c, empresa: empresaDa(s), grupo: grupoDa(s), id, antes: null };
    if (id) {
      const [[antes]]: any = await c.query(`SELECT * FROM ${d.tabela} WHERE id = ? AND ${d.dono} = ? FOR UPDATE`, [id, d.dono === 'empresa_id' ? x.empresa : x.grupo]);
      x.antes = antes ?? falha('Registro não encontrado.', 404);
    }
    return x;
  };

  const salvar = (s: SessionData, b: any, id: number | null) =>
    gravar(s, async (c) => {
      const x = await contexto(c, s, id);
      const dados = { ...(await d.ler(b, x)), ativo: ativoDe(b) };
      if (id && x.antes.ativo && !dados.ativo) await d.aoInativar?.({ ...x, id });
      try {
        if (id) await c.query(`UPDATE ${d.tabela} SET ? WHERE id = ?`, [dados, id]);
        else {
          const [res]: any = await c.query(`INSERT INTO ${d.tabela} SET ?`, [{ ...dados, [d.dono]: d.dono === 'empresa_id' ? x.empresa : x.grupo }]);
          x.id = res.insertId;
        }
      } catch (e: any) {
        if (e?.code === 'ER_DUP_ENTRY') falha(d.repetido, 409);
        throw e;
      }
      await d.filhos?.(b, { ...x, id: x.id! });
      return { id: x.id };
    });

  const idDe = (v: unknown): number => idOuNull(v) ?? falha('Identificador inválido.');

  r.get(`/${d.caminho}`, rota((_req, _res, s) => d.listar(empresaDa(s), grupoDa(s))));

  r.post(`/${d.caminho}`, rota(async (req, _res, s) => {
    await exigir(s, d.permissao);
    return salvar(s, req.body, null);
  }));

  r.patch(`/${d.caminho}/:id`, rota(async (req, _res, s) => {
    await exigir(s, d.permissao);
    return salvar(s, req.body, idDe(req.params.id));
  }));

  r.delete(`/${d.caminho}/:id`, rota(async (req, _res, s) => {
    await exigir(s, d.permissao);
    const id = idDe(req.params.id);
    await gravar(s, async (c) => {
      const x = await contexto(c, s, id);
      if (x.antes.ativo) await d.aoInativar?.({ ...x, id });
      await c.query(`UPDATE ${d.tabela} SET ativo = 0 WHERE id = ?`, [id]);
    });
  }));
}

/**
 * Id de outro cadastro, conferido no dono (empresa ou grupo). Só aceita o ativo, ou o que o registro já tinha (para
 * não travar a edição quando o outro cadastro foi inativado depois). `extra` é SQL fixo do código, nunca da tela.
 */
export async function ligado(c: PoolConnection, v: unknown, rotulo: string, tabela: string, dono: 'empresa_id' | 'grupo_id', valor: number, atual?: unknown, extra = ''): Promise<number | null> {
  const id = idOuNull(v);
  if (!id) return null;
  const [[ok]]: any = await c.query(`SELECT id FROM ${tabela} WHERE id = ? AND ${dono} = ? AND (ativo = 1 OR id = ?) ${extra}`, [id, valor, Number(atual) || 0]);
  return ok ? id : falha(`${rotulo}: escolha um registro ativo da lista.`);
}
