import { Router } from 'express';
import { masterPool as pool, gravar } from './db.js';
import { ligado } from './cadastro.js';
import { flag, numero, opcao } from './campos.js';
import { empresaDa } from './empresa.js';
import { rota } from './http.js';
import { ehAdmin, exigir, permissoesDe } from './permissoes.js';

/** Configuração da produção por filial (pcp_config, uma linha por empresa; sem linha valem os padrões da tabela) */

const PERFIS = { usa_grade: 0, usa_numero_serie: 0, usa_revisao_engenharia: 1, usa_qualidade: 0, usa_mrp: 0, usa_terceiros: 1, usa_custos: 1 };
const PADRAO = {
  ...PERFIS, gera_of_por: 'item', baixa_padrao: 'requisicao', exige_lote_mp: 1, tolerancia_consumo_pct: 0, apontamento_retroativo_horas: 24, horizonte_mrp_dias: 90,
  localizacao_wip_id: null, localizacao_acabado_id: null, localizacao_refugo_id: null, localizacao_terceiros_id: null,
};

export async function configDa(empresa: number): Promise<any> {
  const [[cfg]]: any = await pool.query(`SELECT ${Object.keys(PADRAO).join(', ')} FROM pcp_config WHERE empresa_id = ?`, [empresa]);
  return cfg ?? PADRAO;
}

export function createConfigRouter() {
  const r = Router();

  /** O que as telas precisam saber ao abrir: o que o usuário pode e quais perfis a filial liga */
  r.get('/contexto', rota(async (_req, _res, s) => {
    const cfg = await configDa(empresaDa(s));
    return {
      permissoes: await permissoesDe(s),
      admin: ehAdmin(s),
      perfis: Object.fromEntries(Object.keys(PERFIS).map((k) => [k, !!Number(cfg[k])])),
    };
  }));

  r.get('/localizacoes', rota(async (_req, _res, s) => {
    const [l] = await pool.query('SELECT id, codigo, descricao, tipo, ativo FROM cad_produtos_localizacoes WHERE empresa_id = ? ORDER BY codigo', [empresaDa(s)]);
    return l;
  }));

  r.get('/config', rota((_req, _res, s) => configDa(empresaDa(s))));

  r.put('/config', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.config');
    const b = req.body ?? {};
    const empresa = empresaDa(s);
    const antes = await configDa(empresa);
    await gravar(s, async (c) => {
      const loc = (campo: string, rotulo: string, tipo: string) => ligado(c, b[campo], rotulo, 'cad_produtos_localizacoes', 'empresa_id', empresa, antes[campo], `AND tipo ${tipo}`);
      const FISICA = "NOT IN ('virtual', 'terceiros')";
      const cfg = {
        ...Object.fromEntries(Object.keys(PERFIS).map((k) => [k, flag(b[k])])),
        gera_of_por: opcao(b.gera_of_por, ['item', 'departamento'] as const, 'Gera OF por'),
        baixa_padrao: opcao(b.baixa_padrao, ['backflush', 'requisicao'] as const, 'Baixa padrão'),
        exige_lote_mp: flag(b.exige_lote_mp),
        tolerancia_consumo_pct: numero(b.tolerancia_consumo_pct, 'Tolerância de consumo', { max: 100, casas: 2 }),
        apontamento_retroativo_horas: numero(b.apontamento_retroativo_horas, 'Apontamento retroativo', { max: 8760 }),
        horizonte_mrp_dias: numero(b.horizonte_mrp_dias, 'Horizonte do MRP', { min: 1, max: 1825 }),
        localizacao_wip_id: await loc('localizacao_wip_id', 'Em processo', FISICA),
        localizacao_acabado_id: await loc('localizacao_acabado_id', 'Produto acabado', FISICA),
        // O refugo pode ir para a virtual (avarias), que fica fora do custo médio
        localizacao_refugo_id: await loc('localizacao_refugo_id', 'Refugo', "<> 'terceiros'"),
        localizacao_terceiros_id: await loc('localizacao_terceiros_id', 'Em poder de terceiros', "= 'terceiros'"),
      };
      // As naturezas e o layout de impressão (outras fases) não entram no UPDATE e ficam como estão
      await c.query('INSERT INTO pcp_config SET ? ON DUPLICATE KEY UPDATE ?', [{ ...cfg, empresa_id: empresa }, cfg]);
    });
  }));

  return r;
}
