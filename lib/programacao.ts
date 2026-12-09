import { duracao, type Turno } from './calendario.js';

/**
 * Programação das operações com capacidade finita, para a frente a partir de agora ou para trás a partir da entrega, sem banco.
 * Conferir: npx tsx lib/programacao.check.ts
 *
 * Cada centro tem um posto por linha (postos do cadastro); cada posto tem a sua lista de ocupações. A operação roda num
 * posto só, nas janelas de trabalho dos turnos (o intervalo fica no meio do turno), e pode atravessar a noite ou o fim de
 * semana, mas não é interrompida por outra: entra no primeiro buraco em que cabe inteira, no posto que termina antes.
 * A eficiência já está no tempo previsto da operação.
 */

export interface Excecao { data: string; tipo: 'feriado' | 'parada' | 'hora_extra'; horas: number }
export interface Dia { inicio: number; janela: number; capacidade: number }
/** Minutos do dia (relógio) e capacidade do centro naquele dia */
export type Agenda = (data: string) => Dia;
/** Janelas de trabalho do dia, em minutos do relógio (passa de 1440 no turno que vira o dia) */
export type Janelas = (data: string) => [number, number][];

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Janelas de um calendário: turnos da semana (o intervalo no meio do turno) + exceções (feriado, parada no fim do dia, hora extra depois do último turno) */
export function janelasDe(turnos: Turno[], excecoes: Excecao[]): Janelas {
  const semana = [1, 2, 3, 4, 5, 6, 7].map((d) => turnos.filter((t) => t.dia_semana === d).flatMap((t): [number, number][] => {
    const ini = minutos(t.hora_inicio);
    const fim = ini + duracao(t);
    const pausa = Math.min(Number(t.intervalo_min || 0), fim - ini);
    if (!pausa) return [[ini, fim]];
    const meio = ini + (fim - ini - pausa) / 2;
    return [[ini, meio], [meio + pausa, fim]];
  }).sort((a, b) => a[0] - b[0]));
  const porData = new Map(excecoes.map((e) => [e.data, e]));
  return (data) => {
    let j = semana[new Date(`${data}T00:00:00Z`).getUTCDay()].map((x) => [...x] as [number, number]);
    const e = porData.get(data);
    if (e?.tipo === 'feriado') j = [];
    if (e?.tipo === 'parada') {
      let tira = e.horas * 60;
      for (let i = j.length - 1; i >= 0 && tira > 0; i--) {
        const corta = Math.min(tira, j[i][1] - j[i][0]);
        j[i][1] -= corta;
        tira -= corta;
      }
      j = j.filter((x) => x[1] > x[0]);
    }
    if (e?.tipo === 'hora_extra' && e.horas > 0) {
      const de = j.length ? j[j.length - 1][1] : 8 * 60; // dia sem turno: a hora extra começa às 8h
      j.push([de, de + e.horas * 60]);
    }
    return j;
  };
}

/** Resumo do dia para o Gantt e a carga: começo, largura da janela e capacidade (minutos × postos) */
export function agendaDe(turnos: Turno[], excecoes: Excecao[], postos: number): Agenda {
  const janelas = janelasDe(turnos, excecoes);
  return (data) => {
    const j = janelas(data);
    if (!j.length) return { inicio: 0, janela: 0, capacidade: 0 };
    return { inicio: j[0][0], janela: j[j.length - 1][1] - j[0][0], capacidade: j.reduce((t, x) => t + x[1] - x[0], 0) * postos };
  };
}

/** Instante: data + minuto do relógio (pode passar de 1440 no turno que vira o dia) */
export interface Instante { data: string; minuto: number }
export const proximoDia = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
};
const depois = (a: Instante, b: Instante) => (a.data === b.data ? a.minuto > b.minuto : a.data > b.data);
export const maior = (a: Instante, b: Instante) => (depois(a, b) ? a : b);
/** 'aaaa-mm-dd hh:mm:00' para o banco; minuto ≥ 1440 cai no dia seguinte */
export function texto(i: Instante): string {
  let data = i.data;
  // Arredonda antes de separar a hora: 599,7 min = 10:00, não 09:60
  let minuto = Math.round(i.minuto);
  while (minuto >= 1440) (data = proximoDia(data)), (minuto -= 1440);
  return `${data} ${String(Math.floor(minuto / 60)).padStart(2, '0')}:${String(minuto % 60).padStart(2, '0')}:00`;
}

export const LIMITE_DIAS = 730;

/** Minuto absoluto (dias desde 1970 × 1440 + minuto) e volta */
const diaNum = (data: string) => Math.round(Date.parse(`${data}T00:00:00Z`) / 86400000);
const abs = (i: Instante) => diaNum(i.data) * 1440 + i.minuto;
const deAbs = (m: number): Instante => {
  const d = Math.floor(m / 1440);
  return { data: new Date(d * 86400000).toISOString().slice(0, 10), minuto: m - d * 1440 };
};

/** Um centro: as janelas de trabalho e as ocupações de cada posto */
export class Centro {
  private postos: [number, number][][];
  private cache = new Map<number, [number, number][]>();
  constructor(readonly nome: string, readonly janelas: Janelas, postos = 1) {
    this.postos = Array.from({ length: Math.max(1, postos) }, () => []);
  }

  /** Janelas absolutas do dia (dias desde 1970) */
  private doDia(d: number) {
    let j = this.cache.get(d);
    if (!j) this.cache.set(d, (j = this.janelas(deAbs(d * 1440).data).map(([a, b]) => [d * 1440 + a, d * 1440 + b] as [number, number])));
    return j;
  }

  /** Começo e fim de `min` minutos de trabalho a partir de `s`, sem olhar ocupação */
  private esticar(s: number, min: number): [number, number] | null {
    let ini: number | null = null;
    let resta = min;
    // O dia anterior entra por causa do turno que vira a noite
    for (let d = Math.floor(s / 1440) - 1, n = 0; n <= LIMITE_DIAS; d++, n++) {
      for (const [a, b] of this.doDia(d)) {
        if (b <= s) continue;
        const de = Math.max(a, s);
        ini ??= de;
        if (resta <= b - de) return [ini, de + resta];
        resta -= b - de;
      }
    }
    return null;
  }

  /** Toma `min` minutos a partir de `de` no posto que termina antes; devolve início e fim no relógio */
  alocar(min: number, de: Instante): { inicio: Instante; fim: Instante } {
    if (min <= 0) return { inicio: de, fim: de };
    let melhor: { posto: [number, number][]; v: [number, number] } | null = null;
    for (const posto of this.postos) {
      let s = abs(de);
      for (let tentativa = 0; tentativa <= posto.length; tentativa++) {
        const v = this.esticar(s, min);
        if (!v) break;
        // Primeiro buraco em que cabe inteira: se bate numa ocupação, tenta logo depois dela
        const bate = posto.find(([x, y]) => x < v[1] && y > v[0]);
        if (!bate) {
          if (!melhor || v[1] < melhor.v[1]) melhor = { posto, v };
          break;
        }
        s = bate[1];
      }
    }
    if (!melhor) throw new Error(`O centro ${this.nome} não tem capacidade nos próximos ${LIMITE_DIAS} dias: confira o calendário e os postos.`);
    melhor.posto.push(melhor.v);
    melhor.posto.sort((a, b) => a[0] - b[0]);
    return { inicio: deAbs(melhor.v[0]), fim: deAbs(melhor.v[1]) };
  }

  /** Começo e fim de `min` minutos de trabalho terminando até `e` e começando depois de `piso`, sem olhar ocupação */
  private encolher(e: number, min: number, piso: number): [number, number] | null {
    let fim: number | null = null;
    let resta = min;
    for (let d = Math.floor(e / 1440), n = 0; n <= LIMITE_DIAS && d * 1440 + 2880 > piso; d--, n++) {
      const j = this.doDia(d);
      for (let k = j.length - 1; k >= 0; k--) {
        const [a, b] = j[k];
        if (a >= e) continue;
        const ate = Math.min(b, e);
        fim ??= ate;
        if (resta <= ate - a) return ate - resta < piso ? null : [ate - resta, fim];
        resta -= ate - a;
      }
    }
    return null;
  }

  /** Para trás: `min` minutos terminando o mais tarde possível até `limite`, sem começar antes de `piso`; null = não cabe */
  alocarAte(min: number, limite: Instante, piso: Instante): { inicio: Instante; fim: Instante } | null {
    if (abs(limite) < abs(piso)) return null;
    if (min <= 0) return { inicio: limite, fim: limite };
    let melhor: { posto: [number, number][]; v: [number, number] } | null = null;
    for (const posto of this.postos) {
      let e = abs(limite);
      for (let tentativa = 0; tentativa <= posto.length; tentativa++) {
        const v = this.encolher(e, min, abs(piso));
        if (!v) break;
        // Bateu numa ocupação: tenta terminar antes da que começa mais tarde
        const batem = posto.filter(([x, y]) => x < v[1] && y > v[0]);
        if (!batem.length) {
          if (!melhor || v[0] > melhor.v[0]) melhor = { posto, v };
          break;
        }
        e = Math.max(...batem.map((b) => b[0]));
      }
    }
    if (!melhor) return null;
    melhor.posto.push(melhor.v);
    melhor.posto.sort((a, b) => a[0] - b[0]);
    return { inicio: deAbs(melhor.v[0]), fim: deAbs(melhor.v[1]) };
  }

  /** Operação fixa (arrastada no Gantt): começa em `de` (ou na próxima janela), no primeiro posto livre; sem nenhum, por cima do primeiro */
  fixar(min: number, de: Instante): { inicio: Instante; fim: Instante } {
    const v = this.esticar(abs(de), Math.max(min, 0)) ?? [abs(de), abs(de) + min];
    const posto = this.postos.find((p) => !p.some(([x, y]) => x < v[1] && y > v[0])) ?? this.postos[0];
    posto.push(v);
    posto.sort((a, b) => a[0] - b[0]);
    return { inicio: deAbs(v[0]), fim: deAbs(v[1]) };
  }

  /** Cópia das ocupações, para desfazer uma tentativa */
  guardar = () => this.postos.map((p) => p.map((x) => [...x] as [number, number]));
  voltar = (g: [number, number][][]) => void (this.postos = g);
}

export interface OperacaoProg {
  id: number;
  of: number;
  etapa: number;
  sequencia: number;
  /** null = sem centro (ou externa): não ocupa capacidade */
  centro: number | null;
  externa: boolean;
  minutos: number;
  /** Externa: dias corridos do terceiro (ficha ou fornecedor); sem eles, `diasExterna` */
  dias?: number | null;
  /** Fixada no Gantt: começa aqui, e as outras se encaixam em volta */
  fixa?: Instante | null;
}
export interface OfProg { id: number; pai: number | null }
export interface OpProg {
  id: number;
  pai: number | null;
  ofs: OfProg[];
  operacoes: OperacaoProg[];
  /** 'aaaa-mm-dd': para trás, a ordem fica pronta até o começo deste dia */
  entrega?: string | null;
  /** Já começou: vai sempre para a frente */
  iniciada?: boolean;
}
export interface Programada { inicio: Instante; fim: Instante }
export type Sentido = 'frente' | 'tras';

const menor = (a: Instante, b: Instante) => (depois(a, b) ? b : a);
const nivelDe = (op: OpProg, of: OfProg): number => (of.pai ? 1 + nivelDe(op, op.ofs.find((x) => x.id === of.pai) ?? { id: 0, pai: null }) : 0);
const etapas = (l: OperacaoProg[]) => [...new Set(l.sort((a, b) => a.etapa - b.etapa || a.sequencia - b.sequencia).map((x) => x.etapa))];

/**
 * Programa as ordens na ordem dada (a prioridade). Cada árvore (OP e as OPs filhas dela) vai inteira num sentido:
 *   frente: a partir de agora, filhas antes da mãe: a OF começa depois das OFs filhas, a OP depois das OPs filhas; na OF, a etapa
 *     seguinte depois de todas as operações da etapa (as da mesma etapa correm em paralelo);
 *   tras: a mesma ordem ao contrário, terminando até o começo do dia da entrega, o mais tarde possível. A árvore sem entrega, já
 *     começada ou que não cabe entre agora e a entrega vai para a frente (e fica com o alerta de atraso).
 * Operação externa ou sem centro não ocupa capacidade: a externa leva os dias dela (ou `diasExterna`) corridos; a sem centro, o tempo dela no relógio.
 * As fixas entram antes de todas, no horário delas. A fixa que começa antes de a etapa anterior (ou a OF/OP que a alimenta) ficar pronta
 * vai para `conflitos`, com o instante em que ela poderia começar.
 */
export function programar(ops: OpProg[], centros: Map<number, Centro>, agora: Instante, diasExterna = 1, sentido: Sentido = 'frente', conflitos?: Map<number, Instante>): Map<number, Programada> {
  const feitas = new Map<number, Programada>();
  const ids = new Set(ops.map((o) => o.id));
  const filhas = (id: number) => ops.filter((x) => x.pai === id);
  const arvore = (o: OpProg, vistos = new Set<number>()): OpProg[] => (vistos.has(o.id) ? [] : (vistos.add(o.id), [o, ...filhas(o.id).flatMap((f) => arvore(f, vistos))]));
  const dias = (o: OperacaoProg) => o.dias || diasExterna;

  const fixas = new Map<number, Programada>();
  for (const o of ops.flatMap((x) => x.operacoes)) {
    if (!o.fixa) continue;
    const c = o.centro && !o.externa ? centros.get(o.centro) : undefined;
    fixas.set(o.id, o.externa ? { inicio: o.fixa, fim: deAbs(abs(o.fixa) + dias(o) * 1440) } : c ? c.fixar(o.minutos, o.fixa) : { inicio: o.fixa, fim: deAbs(abs(o.fixa) + o.minutos) });
  }

  const frente = (op: OpProg, vistos: Set<number>): Instante => {
    vistos.add(op.id);
    let pronto = agora;
    for (const f of filhas(op.id)) if (!vistos.has(f.id)) pronto = maior(pronto, frente(f, vistos));
    const fimDaOf = new Map<number, Instante>();
    // A OF mais funda primeiro: ela alimenta a de cima
    for (const of of [...op.ofs].sort((a, b) => nivelDe(op, b) - nivelDe(op, a))) {
      let livre = pronto;
      for (const filha of op.ofs.filter((x) => x.pai === of.id)) if (fimDaOf.has(filha.id)) livre = maior(livre, fimDaOf.get(filha.id)!);
      const minhas = op.operacoes.filter((x) => x.of === of.id);
      for (const etapa of etapas(minhas)) {
        let fimEtapa = livre;
        for (const o of minhas.filter((x) => x.etapa === etapa)) {
          const c = o.centro ? centros.get(o.centro) : undefined;
          const fixa = fixas.get(o.id);
          if (fixa && abs(fixa.inicio) < abs(livre) - 0.5) conflitos?.set(o.id, livre);
          const p: Programada = fixa ?? (o.externa ? { inicio: livre, fim: deAbs(abs(livre) + dias(o) * 1440) }
            : c ? c.alocar(o.minutos, livre) : { inicio: livre, fim: deAbs(abs(livre) + o.minutos) });
          feitas.set(o.id, p);
          fimEtapa = maior(fimEtapa, p.fim);
        }
        livre = fimEtapa;
      }
      fimDaOf.set(of.id, livre);
    }
    return [...fimDaOf.values()].reduce(maior, pronto);
  };

  /** Para trás: a OP termina até `limite`; devolve o começo dela, ou null se não cabe depois de agora */
  const tras = (op: OpProg, limite: Instante, vistos: Set<number>): Instante | null => {
    vistos.add(op.id);
    const inicioDaOf = new Map<number, Instante>();
    // A OF de cima primeiro: a filha tem de estar pronta quando ela começa
    for (const of of [...op.ofs].sort((a, b) => nivelDe(op, a) - nivelDe(op, b))) {
      let lim = of.pai && inicioDaOf.has(of.pai) ? inicioDaOf.get(of.pai)! : limite;
      const minhas = op.operacoes.filter((x) => x.of === of.id);
      for (const etapa of etapas(minhas).reverse()) {
        let iniEtapa = lim;
        for (const o of minhas.filter((x) => x.etapa === etapa)) {
          const c = o.centro ? centros.get(o.centro) : undefined;
          const fixa = fixas.get(o.id);
          if (fixa && abs(fixa.fim) > abs(lim) + 0.5) return null; // a fixa termina depois do que vem a seguir: vai para a frente
          const p = fixa ?? (o.externa ? { inicio: deAbs(abs(lim) - dias(o) * 1440), fim: lim }
            : c ? c.alocarAte(o.minutos, lim, agora) : { inicio: deAbs(abs(lim) - o.minutos), fim: lim });
          if (!p || abs(p.inicio) < abs(agora)) return null;
          feitas.set(o.id, p);
          iniEtapa = menor(iniEtapa, p.inicio);
        }
        lim = iniEtapa;
      }
      inicioDaOf.set(of.id, lim);
    }
    const inicio = [...inicioDaOf.values()].reduce(menor, limite);
    for (const f of filhas(op.id)) if (!vistos.has(f.id) && !tras(f, inicio, vistos)) return null;
    return inicio;
  };

  const feitasArvores = new Set<number>();
  for (const raiz of ops.filter((o) => !o.pai || !ids.has(o.pai))) {
    const toda = arvore(raiz).filter((o) => !feitasArvores.has(o.id));
    toda.forEach((o) => feitasArvores.add(o.id));
    if (sentido === 'tras' && raiz.entrega && !toda.some((o) => o.iniciada)) {
      const guardados = new Map([...centros].map(([k, c]) => [k, c.guardar()]));
      if (tras(raiz, { data: raiz.entrega, minuto: 0 }, new Set())) continue;
      // Não coube: desfaz a tentativa e vai para a frente
      for (const [k, g] of guardados) centros.get(k)!.voltar(g);
      for (const o of toda) for (const x of o.operacoes) feitas.delete(x.id);
    }
    frente(raiz, new Set());
  }
  return feitas;
}

/** 'aaaa-mm-dd hh:mm[:ss]' → Instante */
export const instante = (s: string): Instante => ({ data: s.slice(0, 10), minuto: Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) });

/**
 * Carga de uma operação em cada dia: os minutos dela repartidos pelos dias entre o início e o fim, na proporção da
 * capacidade de cada dia que cai dentro desse intervalo (serve para pintar o dia sobrecarregado no Gantt)
 */
export function repartir(minutos: number, inicio: Instante, fim: Instante, agenda: Agenda): Map<string, number> {
  const pesos = new Map<string, number>();
  for (let data = inicio.data, n = 0; data <= fim.data && n < LIMITE_DIAS; data = proximoDia(data), n++) {
    const d = agenda(data);
    if (!d.capacidade || !d.janela) continue;
    const de = Math.max(d.inicio, data === inicio.data ? inicio.minuto : 0);
    const ate = Math.min(d.inicio + d.janela, data === fim.data ? fim.minuto : Infinity);
    if (ate > de) pesos.set(data, (d.capacidade * (ate - de)) / d.janela);
  }
  const total = [...pesos.values()].reduce((a, b) => a + b, 0);
  if (!total) return new Map([[inicio.data, minutos]]);
  return new Map([...pesos].map(([k, p]) => [k, (minutos * p) / total]));
}
