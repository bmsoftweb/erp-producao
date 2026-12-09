import { q4 } from './estoque.js';

/** Contas da remessa a terceiros, sem banco (tela e servidor). Conferir: npx tsx lib/remessas.check.ts */

/** Ainda com o terceiro: enviado − voltou − usado por ele − perdido */
export const saldoDe = (i: { quantidade: unknown; quantidade_retornada: unknown; quantidade_consumida: unknown; quantidade_perda: unknown }) =>
  q4(Number(i.quantidade) - Number(i.quantidade_retornada) - Number(i.quantidade_consumida) - Number(i.quantidade_perda));

/** Quanto de cada material o terceiro usou para fazer `pecas`: pelo consumo da ficha, sem passar do que está com ele. O mesmo material em vários lotes: o primeiro enviado acaba antes */
export function usadoPara(itens: { material: string; por_peca: number; saldo: number }[], pecas: number): number[] {
  const falta = new Map<string, number>();
  return itens.map((i) => {
    const resta = falta.get(i.material) ?? q4(i.por_peca * pecas);
    const q = q4(Math.max(0, Math.min(resta, i.saldo)));
    falta.set(i.material, q4(resta - q));
    return q;
  });
}

/** Chave de acesso da nota: 44 dígitos com o verificador (módulo 11, pesos 2 a 9 da direita para a esquerda) */
export function chaveValida(chave: string): boolean {
  if (!/^\d{44}$/.test(chave)) return false;
  const soma = [...chave.slice(0, 43)].reverse().reduce((t, d, i) => t + Number(d) * (2 + (i % 8)), 0);
  const resto = soma % 11;
  return Number(chave[43]) === (resto < 2 ? 0 : 11 - resto);
}

/**
 * Material do cliente na liberação: tira `q` dos itens recebidos dele, na ordem em que vieram (o mais antigo primeiro). `livre` de cada item é baixado,
 * para a linha seguinte da ordem não usar o mesmo. null = o cliente não tem o bastante (e nada é baixado)
 */
export function repartirCliente(itens: { id: number; livre: number }[], q: number): { item: number; q: number }[] | null {
  if (q4(itens.reduce((t, i) => t + i.livre, 0) - q) < 0) return null;
  const partes: { item: number; q: number }[] = [];
  let falta = q4(q);
  for (const i of itens) {
    const p = q4(Math.min(i.livre, falta));
    if (p <= 0) continue;
    partes.push({ item: i.id, q: p });
    i.livre = q4(i.livre - p);
    falta = q4(falta - p);
  }
  return partes;
}
