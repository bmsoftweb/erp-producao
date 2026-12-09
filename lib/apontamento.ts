import { q4 } from './estoque.js';

/** Situação das operações e OFs a partir do que foi apontado, sem banco. Conferir: npx tsx lib/apontamento.check.ts */

export interface OfConta { id: number; pai: number | null; quantidade: number }
export interface OperacaoConta {
  id: number;
  of_id: number;
  etapa: number;
  previsto: number;
  boa: number;
  refugo: number;
  /** Há alguém trabalhando (setup, produção ou retrabalho aberto) */
  rodando?: boolean;
  /** Há parada aberta */
  parada?: boolean;
  /** Já teve apontamento que vale */
  iniciada?: boolean;
  /** Terminada antes, com o que tinha */
  encerrada?: boolean;
  /** Com inspeção: o que ela já deixou seguir (sem inspeção, segue a quantidade boa) */
  passa?: number;
  /** Há lote esperando a inspeção ou a decisão da RNC: pode chegar mais à etapa seguinte */
  retida?: boolean;
}
export interface SituacaoOperacao {
  /** Total que já chegou das operações ou OFs anteriores; null = é a primeira, não espera nada */
  chegou: number | null;
  /** O que falta trabalhar do que já chegou (na primeira, do previsto) */
  saldo: number;
  /** As anteriores terminaram: não chega mais nada */
  semEspera: boolean;
  encerrada: boolean;
  status: 'aguardando' | 'liberada' | 'em_execucao' | 'pausada' | 'em_inspecao' | 'concluida';
}
interface SituacaoOf { feito: number | null; terminou: boolean; status: 'aguardando' | 'liberada' | 'em_producao' | 'pausada' | 'concluida' }

/**
 * As operações da mesma etapa correm em paralelo, e a etapa seguinte só trabalha a quantidade boa que passou por todas elas. A primeira etapa
 * da OF espera as OFs que a alimentam, na proporção: com metade dos subconjuntos prontos, dá para montar metade.
 */
export function situacoes(ofs: OfConta[], operacoes: OperacaoConta[]) {
  const porOperacao = new Map<number, SituacaoOperacao>();
  const porOf = new Map<number, SituacaoOf>();

  const resolver = (of: OfConta): SituacaoOf => {
    const ja = porOf.get(of.id);
    if (ja) return ja;
    const filhas = ofs.filter((f) => f.pai === of.id).map((f) => ({ f, s: resolver(f) }));
    const limites = filhas.flatMap(({ f, s }) => (s.feito === null ? [] : [f.quantidade > 0 ? s.feito / f.quantidade : 1]));
    let chegou = limites.length ? q4(of.quantidade * Math.min(...limites)) : null;
    let semEspera = filhas.every(({ s }) => s.terminou);

    const minhas = operacoes.filter((o) => o.of_id === of.id);
    for (const etapa of [...new Set(minhas.map((o) => o.etapa))].sort((a, b) => a - b)) {
      const juntas = minhas.filter((o) => o.etapa === etapa);
      for (const o of juntas) {
        const total = q4(o.boa + o.refugo);
        const acabou = chegou === null ? total >= o.previsto : semEspera && total >= chegou;
        const encerrada = !o.rodando && !o.parada && (!!o.encerrada || acabou);
        const saldo = Math.max(0, q4((chegou ?? o.previsto) - total));
        porOperacao.set(o.id, {
          chegou, saldo, semEspera, encerrada,
          status: o.rodando ? 'em_execucao' : o.parada ? 'pausada' : encerrada ? (o.retida ? 'em_inspecao' : 'concluida') : chegou === null || saldo > 0 ? 'liberada' : 'aguardando',
        });
      }
      chegou = Math.min(...juntas.map((o) => o.passa ?? o.boa));
      semEspera = juntas.every((o) => porOperacao.get(o.id)!.encerrada && !o.retida);
    }

    const st = minhas.map((o) => porOperacao.get(o.id)!.status);
    const s: SituacaoOf = {
      feito: chegou,
      terminou: semEspera,
      status: !minhas.length ? (filhas.length ? (semEspera ? 'concluida' : 'aguardando') : 'liberada')
        : st.includes('em_execucao') ? 'em_producao' : st.includes('pausada') ? 'pausada' : st.every((x) => x === 'concluida') ? 'concluida'
        : minhas.some((o) => o.iniciada) ? 'em_producao' : st.includes('liberada') ? 'liberada' : 'aguardando',
    };
    porOf.set(of.id, s);
    return s;
  };
  ofs.forEach(resolver);
  return { operacoes: porOperacao, ofs: porOf };
}

/** A operação e tudo o que vem depois dela: as etapas seguintes da OF e as OFs que ela alimenta */
export function daquiEmDiante(ofs: OfConta[], operacoes: OperacaoConta[], id: number): Set<number> {
  const o = operacoes.find((x) => x.id === id)!;
  const depois = new Set([id, ...operacoes.filter((x) => x.of_id === o.of_id && x.etapa > o.etapa).map((x) => x.id)]);
  for (let pai = ofs.find((f) => f.id === o.of_id)?.pai; pai; pai = ofs.find((f) => f.id === pai)?.pai) operacoes.filter((x) => x.of_id === pai).forEach((x) => depois.add(x.id));
  return depois;
}
