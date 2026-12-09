import { q4 } from './estoque.js';

/** Contas da ordem de corte, sem banco (tela e servidor). Conferir: npx tsx lib/corte.check.ts */

export interface Enfesto { comprimento_risco: number | string; camadas: number | string; grade_risco: Record<string, number | string> }

/** Tecido previsto do enfesto: comprimento do risco × camadas */
export const previstoDo = (e: Pick<Enfesto, 'comprimento_risco' | 'camadas'>) => q4(Number(e.comprimento_risco) * Number(e.camadas));

/** Peças cortadas por variante do produto (id → peças): peças por camada × camadas, somando os enfestos */
export function pecasCortadas(enfestos: Pick<Enfesto, 'camadas' | 'grade_risco'>[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const e of enfestos) for (const [v, p] of Object.entries(e.grade_risco ?? {})) m.set(Number(v), q4((m.get(Number(v)) ?? 0) + Number(p) * Number(e.camadas)));
  return m;
}

/** Parte do tecido real de cada material, na proporção do previsto; o último leva o resto do arredondamento */
export function ratear(real: number, previstos: number[]): number[] {
  const total = previstos.reduce((t, x) => t + x, 0);
  let resto = real;
  return previstos.map((p, i) => {
    const q = i === previstos.length - 1 ? q4(resto) : total > 0 ? q4((real * p) / total) : 0;
    resto = q4(resto - q);
    return q;
  });
}

/** O que o corte baixa de cada material: a parte dele menos o que já saiu (por requisição ou baixa automática), nunca negativo */
export const aBaixarNoCorte = (partes: number[], consumidos: number[]) => partes.map((p, i) => Math.max(0, q4(p - consumidos[i])));

/** Colunas de variante do corte (uma por variante do produto, somando as OPs que a pedem), com o que é preciso cortar */
export function colunasDe(ops: { sku: string; grade: { variante_id: number; variante: string | null; quantidade_planejada: number | string }[] }[]) {
  const m = new Map<number, { v: number; nome: string; precisa: number }>();
  for (const o of ops) for (const g of o.grade) {
    const a = m.get(g.variante_id) ?? { v: g.variante_id, nome: `${o.sku} ${g.variante ?? ''}`.trim(), precisa: 0 };
    m.set(g.variante_id, { ...a, precisa: q4(a.precisa + Number(g.quantidade_planejada)) });
  }
  return [...m.values()];
}
