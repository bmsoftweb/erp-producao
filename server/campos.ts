import { falha } from './http.js';

/** Leitura e validação dos campos que vêm das telas; erro vira 400 com o rótulo do campo */

export function texto(v: unknown, rotulo: string, max: number): string | null {
  const t = String(v ?? '').trim();
  if (t.length > max) falha(`${rotulo}: no máximo ${max} caracteres.`);
  return t || null;
}

export const obrigatorio = (v: unknown, rotulo: string, max: number): string => texto(v, rotulo, max) ?? falha(`Informe: ${rotulo}.`);

/** Número entre min e max, arredondado nas casas da coluna; vazio = 0 */
export function numero(v: unknown, rotulo: string, { min = 0, max = 99999999, casas = 0 } = {}): number {
  const n = Math.round(Number(v || 0) * 10 ** casas) / 10 ** casas;
  if (!Number.isFinite(n) || n < min || n > max) falha(`${rotulo}: entre ${min.toLocaleString('pt-BR')} e ${max.toLocaleString('pt-BR')}.`);
  return n;
}

export const flag = (v: unknown): 0 | 1 => (v === true || Number(v) === 1 ? 1 : 0);

export const opcao = <T extends string>(v: unknown, lista: readonly T[], rotulo: string): T =>
  lista.includes(v as T) ? (v as T) : falha(`${rotulo}: opção inválida.`);
