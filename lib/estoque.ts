/** Contas do estoque, sem banco (as mesmas do erp-compras, lib/entrada.ts). Conferir: npx tsx lib/estoque.check.ts */

const casas = (v: number, c: number) => Math.round(v * 10 ** c + (v >= 0 ? 1e-9 : -1e-9)) / 10 ** c;
export const q4 = (v: number) => casas(v, 4);
export const centavos = (v: number) => casas(v, 2);

export interface Posicao { custo_medio: number; estoque_valor: number }

/** Entrega: sai pelo médio, que não muda */
export const saidaNoMedio = (qtdAntes: number, medio: number, q: number): Posicao => ({ custo_medio: medio, estoque_valor: casas(q4(qtdAntes - q) * medio, 2) });

/** Entra q a custo (devolução, estorno da entrega). Saldo zerado ou negativo recomeça do custo */
export function medioEntrada(qtdAntes: number, medioAntes: number, q: number, custo: number): Posicao {
  const qtd = q4(qtdAntes + q);
  const medio = qtdAntes <= 0 ? casas(custo, 6) : casas((qtdAntes * medioAntes + q * custo) / qtd, 6);
  return { custo_medio: medio, estoque_valor: casas(qtd * medio, 2) };
}

/** Tira q a custo (estorno da devolução). Saldo que zera, ou valor que não fecha, mantém o médio de agora */
export function medioEstorno(qtdAntes: number, medioAntes: number, q: number, custo: number): Posicao {
  const qtd = q4(qtdAntes - q);
  const valor = qtdAntes * medioAntes - q * custo;
  const medio = qtd > 0 && valor > 0 ? casas(valor / qtd, 6) : medioAntes;
  return { custo_medio: medio, estoque_valor: casas(qtd * medio, 2) };
}

/** Reparte a quantidade pelos lotes na ordem em que vieram (FEFO/FIFO); o vencido não entra */
export function sugerir(lotes: { disponivel: number | string; vencido: number | boolean }[], quantidade: number): number[] {
  let falta = quantidade;
  return lotes.map((l) => {
    const q = Number(l.vencido) ? 0 : q4(Math.max(0, Math.min(falta, Number(l.disponivel))));
    falta = q4(falta - q);
    return q;
  });
}

export const mesmoLote = (lido: unknown, numero: string) => String(lido ?? '').trim().toUpperCase() === numero.trim().toUpperCase();
