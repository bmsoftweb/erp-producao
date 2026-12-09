import { q4 } from './estoque.js';

/**
 * Conta da inspeção, sem banco (tela e servidor). Conferir: npx tsx lib/qualidade.check.ts
 *   Amostragem: mede a amostra inteira; reprova com defeito em característica crítica ou com mais peças defeituosas que o Ac;
 *   aprovada com defeito dentro do Ac = aprovada com condição. O lote inteiro passa ou fica.
 *   Total (100%): registra só as peças com defeito; as outras passam, e as defeituosas ficam para a RNC.
 */

export interface PlanoConta { tipo: 'amostragem' | 'total'; amostra_qtd: number | null; amostra_pct: number | null; aceita_ate: number }
export interface ItemConta { id: number; tipo: 'medida' | 'atributo' | 'visual'; tolerancia_min: number | null; tolerancia_max: number | null; critico: boolean }
/** Uma característica de uma peça: a medida lida ou, no atributo e no visual, conforme ou não */
export interface Leitura { plano_item_id: number; valor?: number | null; conforme?: boolean }
export type Resultado = 'aprovado' | 'aprovado_condicional' | 'reprovado';

/** Peças da amostra para um lote: inteira, no máximo o lote (arredondado para cima) */
export function amostraDe(p: PlanoConta, lote: number): number {
  const pecas = Math.ceil(q4(lote));
  if (pecas <= 0) return 0;
  if (p.tipo === 'total') return q4(lote);
  if (p.amostra_qtd) return Math.min(p.amostra_qtd, pecas);
  return Math.min(pecas, Math.max(1, Math.ceil(q4((pecas * Number(p.amostra_pct ?? 100)) / 100))));
}

/** A medida está entre o mínimo e o máximo (o que não foi informado não limita) */
export const dentro = (i: Pick<ItemConta, 'tolerancia_min' | 'tolerancia_max'>, valor: number) =>
  (i.tolerancia_min === null || valor >= Number(i.tolerancia_min)) && (i.tolerancia_max === null || valor <= Number(i.tolerancia_max));

/** Conformidade de cada leitura; a medida sem valor é recusada antes, por quem chama */
export const conforme = (i: ItemConta, l: Leitura) => (i.tipo === 'medida' ? l.valor !== null && l.valor !== undefined && dentro(i, Number(l.valor)) : l.conforme !== false);

/**
 * Julga a inspeção. `pecas` = as leituras de cada peça (na amostragem, toda a amostra; no total, só as com defeito).
 * Devolve o resultado e as peças aprovadas e reprovadas (contadas na amostra, ou no lote no total), e quanto do lote passa.
 */
export function julgar(p: PlanoConta, itens: ItemConta[], lote: number, pecas: Leitura[][]) {
  const porId = new Map(itens.map((i) => [i.id, i]));
  const ruins = pecas.map((l) => l.filter((x) => !conforme(porId.get(x.plano_item_id)!, x)).map((x) => porId.get(x.plano_item_id)!));
  const defeituosas = ruins.filter((r) => r.length).length;
  if (p.tipo === 'total') {
    const reprovadas = Math.min(q4(lote), defeituosas);
    const aprovadas = q4(lote - reprovadas);
    const resultado: Resultado = !reprovadas ? 'aprovado' : aprovadas > 0 ? 'aprovado_condicional' : 'reprovado';
    return { resultado, aprovadas, reprovadas, passa: aprovadas, retida: reprovadas };
  }
  const critica = ruins.some((r) => r.some((i) => i.critico));
  const resultado: Resultado = critica || defeituosas > p.aceita_ate ? 'reprovado' : defeituosas ? 'aprovado_condicional' : 'aprovado';
  const reprovado = resultado === 'reprovado';
  return { resultado, aprovadas: pecas.length - defeituosas, reprovadas: defeituosas, passa: reprovado ? 0 : q4(lote), retida: reprovado ? q4(lote) : 0 };
}
