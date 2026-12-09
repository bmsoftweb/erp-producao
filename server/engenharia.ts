import { Router } from 'express';
import { masterPool as pool, gravar } from './db.js';
import { cadastro } from './cadastro.js';
import { flag, obrigatorio, opcao, texto } from './campos.js';
import { grupoDa } from './empresa.js';
import { falha, rota } from './http.js';
import { exigir } from './permissoes.js';

/** Catálogos do grupo: operações padrão (pcp_operacoes) e motivos (pcp_motivos) */

const TIPOS_MOTIVO = ['refugo', 'parada', 'retrabalho', 'nao_conformidade', 'estorno', 'consumo'] as const;

/** [tipo, código, descrição, planejada] */
const SUGERIDOS: [(typeof TIPOS_MOTIVO)[number], string, string, 0 | 1][] = [
  ['refugo', '01', 'Dimensão fora', 0],
  ['refugo', '02', 'Defeito de material', 0],
  ['refugo', '03', 'Erro de operação', 0],
  ['parada', '01', 'Setup', 1],
  ['parada', '02', 'Falta de material', 0],
  ['parada', '03', 'Manutenção', 0],
  ['parada', '04', 'Almoço', 1],
  ['consumo', '01', 'Sobra de material', 0],
  ['consumo', '02', 'Perda no processo', 0],
  ['estorno', '01', 'Lançamento errado', 0],
];

export function createEngenhariaRouter() {
  const r = Router();

  cadastro(r, {
    caminho: 'operacoes', tabela: 'pcp_operacoes', dono: 'grupo_id', permissao: 'pcp.engenharia.editar',
    repetido: 'Já existe uma operação com esse código (pode estar inativa).',
    listar: async (_e, grupo) => (await pool.query('SELECT id, codigo, descricao, tipo, instrucoes, ativo FROM pcp_operacoes WHERE grupo_id = ? ORDER BY codigo', [grupo]))[0],
    ler: (b) => ({
      codigo: obrigatorio(b?.codigo, 'Código', 20),
      descricao: obrigatorio(b?.descricao, 'Descrição', 80),
      tipo: opcao(b?.tipo, ['interna', 'externa'] as const, 'Tipo'),
      instrucoes: texto(b?.instrucoes, 'Instruções', 10000),
    }),
  });

  cadastro(r, {
    caminho: 'motivos', tabela: 'pcp_motivos', dono: 'grupo_id', permissao: 'pcp.config',
    repetido: 'Já existe um motivo desse tipo com esse código (pode estar inativo).',
    listar: async (_e, grupo) => (await pool.query('SELECT id, tipo, codigo, descricao, gera_rnc, planejada, ativo FROM pcp_motivos WHERE grupo_id = ? ORDER BY tipo, codigo', [grupo]))[0],
    ler: (b) => {
      const tipo = opcao(b?.tipo, TIPOS_MOTIVO, 'Tipo');
      return {
        tipo,
        codigo: obrigatorio(b?.codigo, 'Código', 10),
        descricao: obrigatorio(b?.descricao, 'Descrição', 80),
        gera_rnc: flag(b?.gera_rnc),
        planejada: tipo === 'parada' ? flag(b?.planejada) : 0,
      };
    },
  });

  /** Lista inicial, só para o grupo que não tem nenhum motivo (nem inativo) */
  r.post('/motivos/sugeridos', rota(async (_req, _res, s) => {
    await exigir(s, 'pcp.config');
    const grupo = grupoDa(s);
    return gravar(s, async (c) => {
      const [[ja]]: any = await c.query('SELECT 1 FROM pcp_motivos WHERE grupo_id = ? LIMIT 1', [grupo]);
      if (ja) falha('O grupo já tem motivos cadastrados.', 409);
      await c.query('INSERT INTO pcp_motivos (grupo_id, tipo, codigo, descricao, planejada) VALUES ?', [SUGERIDOS.map((m) => [grupo, ...m])]);
      return { incluidos: SUGERIDOS.length };
    });
  }));

  return r;
}
