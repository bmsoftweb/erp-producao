import { Router } from 'express';
import { gravar, hojeSql, masterPool as pool } from './db.js';
import { numero } from './campos.js';
import { empresaDa, grupoDa } from './empresa.js';
import { variantesDe } from './explosao.js';
import { falha, idOuNull, rota } from './http.js';
import { exigir } from './permissoes.js';

/**
 * Parâmetros de planejamento (pcp_itens_planejamento) e previsão de vendas (pcp_previsoes), por filial.
 * A linha sem variante vale para o produto todo; a da variante vence a do produto (regra do MRP).
 * A previsão é mensal (o período é o dia 1) e, no produto com variantes, é por variante.
 */

const CAMPOS = ['estoque_minimo', 'estoque_seguranca', 'lote_minimo', 'lote_multiplo', 'lead_time_dias'] as const;
const ROTULOS: Record<(typeof CAMPOS)[number], string> = {
  estoque_minimo: 'Estoque mínimo', estoque_seguranca: 'Estoque de segurança', lote_minimo: 'Lote mínimo', lote_multiplo: 'Lote múltiplo', lead_time_dias: 'Prazo (dias)',
};
/** Tipos de item que não se planejam (sem estoque próprio) */
const FORA = "('servico', 'ferramenta', 'fantasma')";
export const MESES = 12;

/** Os MESES meses a partir do atual, no formato do período ('aaaa-mm-01') */
export function mesesDesde(hoje: string): string[] {
  const [a, m] = hoje.split('-').map(Number);
  return Array.from({ length: MESES }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  });
}

const chave = (v: number | null) => String(v ?? 0);

export function createPlanejamentoRouter() {
  const r = Router();

  // ponytail: todos os itens do grupo numa consulta, a lista pagina na tela (igual a Itens)
  r.get('/planejamento', rota(async (_req, _res, s) => {
    const meses = mesesDesde(await hojeSql(pool));
    const [l] = await pool.query(
      `SELECT p.id, p.sku, p.nome, COALESCE(u.sigla, 'UN') AS unidade, i.tipo_item, i.suprimento, i.nivel_baixo,
              x.estoque_minimo, x.estoque_seguranca, x.lote_minimo, x.lote_multiplo, x.lead_time_dias,
              (SELECT COUNT(*) FROM pcp_itens_planejamento y WHERE y.empresa_id = ? AND y.produto_id = p.id AND y.variante_id IS NOT NULL) AS variantes,
              (SELECT SUM(f.quantidade) FROM pcp_previsoes f WHERE f.empresa_id = ? AND f.produto_id = p.id AND f.periodo BETWEEN ? AND ?) AS previsao
         FROM pcp_itens i JOIN cad_produtos p ON p.id = i.produto_id
         LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
         LEFT JOIN pcp_itens_planejamento x ON x.empresa_id = ? AND x.produto_id = p.id AND x.variante_id IS NULL
        WHERE i.grupo_id = ? AND i.tipo_item NOT IN ${FORA} AND p.ativo = 1 ORDER BY p.nome`,
      [empresaDa(s), empresaDa(s), meses[0], meses.at(-1), empresaDa(s), grupoDa(s)]);
    return l;
  }));

  r.get('/planejamento/:id', rota(async (req, _res, s) => {
    const [empresa, id] = [empresaDa(s), idOuNull(req.params.id)];
    const [[p]]: any = await pool.query(
      `SELECT p.id, p.sku, p.nome, COALESCE(u.sigla, 'UN') AS unidade, i.tipo_item, i.suprimento FROM pcp_itens i JOIN cad_produtos p ON p.id = i.produto_id
         LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id WHERE p.id = ? AND i.grupo_id = ?`, [id, grupoDa(s)]);
    if (!p) falha('Item não encontrado.', 404);
    const meses = mesesDesde(await hojeSql(pool));
    const [parametros] = await pool.query(`SELECT variante_id, ${CAMPOS.join(', ')} FROM pcp_itens_planejamento WHERE empresa_id = ? AND produto_id = ?`, [empresa, id]);
    const [previsoes] = await pool.query(
      "SELECT variante_id, DATE_FORMAT(periodo, '%Y-%m-%d') AS periodo, quantidade FROM pcp_previsoes WHERE empresa_id = ? AND produto_id = ? AND periodo BETWEEN ? AND ?", [empresa, id, meses[0], meses.at(-1)]);
    return { produto: p, variantes: (await variantesDe(pool, [id!])).map(({ id, nome, ativo }) => ({ id, nome, ativo })), parametros, previsoes, meses };
  }));

  /** Grava só o que mudou: linha zerada sai, a nova entra, a diferente é atualizada */
  r.put('/planejamento/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const [b, empresa, id] = [req.body ?? {}, empresaDa(s), idOuNull(req.params.id)];
    await gravar(s, async (c) => {
      const [[p]]: any = await c.query(`SELECT i.produto_id FROM pcp_itens i WHERE i.produto_id = ? AND i.grupo_id = ? AND i.tipo_item NOT IN ${FORA}`, [id, grupoDa(s)]);
      if (!p) falha('Item não encontrado.', 404);
      const variantes = new Set((await variantesDe(c, [id!])).map((v) => v.id));
      const variante = (v: unknown, previsao: boolean) => {
        const x = idOuNull(v);
        if (x !== null && !variantes.has(x)) falha('Variante não encontrada neste produto.');
        if (previsao && x === null && variantes.size) falha('No produto com variantes, a previsão é por variante.');
        return x;
      };
      const meses = mesesDesde(await hojeSql(c));

      // Parâmetros
      const novos = new Map<string, Record<string, number | null>>();
      for (const l of Array.isArray(b.parametros) ? b.parametros : []) {
        const v = variante(l.variante_id, false);
        if (novos.has(chave(v))) falha('Variante repetida nos parâmetros.');
        const dados: Record<string, number | null> = { variante_id: v };
        for (const k of CAMPOS) dados[k] = numero(l[k], ROTULOS[k], k === 'lead_time_dias' ? { max: 999 } : { casas: 4 });
        novos.set(chave(v), dados);
      }
      const [antes]: any = await c.query(`SELECT id, variante_id, ${CAMPOS.join(', ')} FROM pcp_itens_planejamento WHERE empresa_id = ? AND produto_id = ? FOR UPDATE`, [empresa, id]);
      const zerada = (d?: Record<string, any>) => !d || CAMPOS.every((k) => !Number(d[k]));
      for (const a of antes) {
        const n = novos.get(chave(a.variante_id));
        if (zerada(n)) await c.query('DELETE FROM pcp_itens_planejamento WHERE id = ?', [a.id]);
        else if (CAMPOS.some((k) => Number(a[k]) !== n![k])) await c.query('UPDATE pcp_itens_planejamento SET ? WHERE id = ?', [Object.fromEntries(CAMPOS.map((k) => [k, n![k]])), a.id]);
        novos.delete(chave(a.variante_id));
      }
      for (const n of novos.values()) if (!zerada(n)) await c.query('INSERT INTO pcp_itens_planejamento SET ?', [{ ...n, empresa_id: empresa, produto_id: id }]);

      // Previsão: só os meses da tela
      const prev = new Map<string, number>();
      for (const l of Array.isArray(b.previsoes) ? b.previsoes : []) {
        const v = variante(l.variante_id, true);
        if (!meses.includes(l.periodo)) falha('Previsão fora dos meses da tela: abra o item de novo.');
        prev.set(`${chave(v)}|${l.periodo}`, numero(l.quantidade, 'Previsão', { casas: 4 }));
      }
      const [ja]: any = await c.query(
        "SELECT id, variante_id, DATE_FORMAT(periodo, '%Y-%m-%d') AS periodo, quantidade FROM pcp_previsoes WHERE empresa_id = ? AND produto_id = ? AND periodo BETWEEN ? AND ? FOR UPDATE",
        [empresa, id, meses[0], meses.at(-1)]);
      for (const a of ja) {
        const k = `${chave(a.variante_id)}|${a.periodo}`;
        const q = prev.get(k) ?? 0;
        if (!q) await c.query('DELETE FROM pcp_previsoes WHERE id = ?', [a.id]);
        else if (q !== Number(a.quantidade)) await c.query('UPDATE pcp_previsoes SET quantidade = ? WHERE id = ?', [q, a.id]);
        prev.delete(k);
      }
      for (const [k, q] of prev) {
        if (!q) continue;
        const [v, periodo] = k.split('|');
        await c.query('INSERT INTO pcp_previsoes SET ?', [{ empresa_id: empresa, produto_id: id, variante_id: Number(v) || null, periodo, quantidade: q }]);
      }
    });
  }));

  return r;
}
