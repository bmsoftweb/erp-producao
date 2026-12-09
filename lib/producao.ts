import { q4 } from './estoque.js';

/** Contas da entrada de produção, sem banco (tela e servidor). Conferir: npx tsx lib/producao.check.ts */

/** Quanto do total previsto cabe ao que já foi feito */
export const acumulado = (total: number, feito: number, planejada: number) => (planejada > 0 ? q4((total * feito) / planejada) : 0);

/** Parte desta entrada num total previsto para a ordem. Diferença de acumulados: a soma das entradas fecha o total, sem sobra de arredondamento */
export const parcela = (total: number, antes: number, depois: number, planejada: number) => Math.max(0, q4(acumulado(total, depois, planejada) - acumulado(total, antes, planejada)));

/** O que falta baixar de um material para o que já foi feito. Conta o que já saiu: a baixa da operação, a do escritório e a falta de ontem se acertam sozinhas */
export const aBaixar = (previsto: number | string, feito: number, planejada: number, consumido: number | string) => Math.max(0, q4(acumulado(Number(previsto), feito, planejada) - Number(consumido)));

/** Acima disto a baixa pede motivo */
export const limiteDe = (previsto: number, toleranciaPct: number) => q4(previsto * (1 + toleranciaPct / 100));
/** A baixa passa do previsto até aqui? Conta o que as operações e as outras entradas já baixaram; o excesso que já foi explicado não é cobrado de novo */
export const passaDoPrevisto = (agora: number, consumido: number | string, previstoAteAqui: number, toleranciaPct: number) =>
  agora > 0 && q4(Number(consumido) + agora) > limiteDe(Math.max(Number(consumido), previstoAteAqui), toleranciaPct);

/**
 * Custo unitário de cada subproduto, repartindo o crédito padrão da ordem. Com uma ficha só, é o rateio dela.
 * ponytail: com subprodutos em mais de uma OF, o peso é o material de cada uma (a ordem só guarda o crédito total); guardar o crédito por OF se precisar do valor exato
 */
export function custoSubprodutos(subs: { total: number; rateio: number; material: number }[], credito: number): number[] {
  const semMaterial = !subs.some((x) => x.rateio * x.material > 0);
  const pesos = subs.map((x) => x.rateio * (semMaterial ? 1 : x.material));
  const soma = pesos.reduce((a, b) => a + b, 0);
  return subs.map((x, i) => (soma > 0 && x.total > 0 ? Math.round(((credito * pesos[i]) / soma / x.total) * 1e6) / 1e6 : 0));
}

/** Quantidade de cada etiqueta: cheias e, no fim, a que sobrou */
export function repartir(total: number, cada: number): number[] {
  const n = Math.ceil(q4(total / cada));
  return Array.from({ length: n }, (_, i) => q4(Math.min(cada, total - i * cada)));
}
