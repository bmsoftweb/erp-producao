/** Contas do calendário da fábrica, usadas pela tela (capacidade) e pelo servidor (conferência dos turnos) */

export interface Turno {
  /** 1 = domingo … 7 = sábado (DAYOFWEEK do MySQL) */
  dia_semana: number;
  turno: number;
  /** 'hh:mm' */
  hora_inicio: string;
  /** Menor que o início = vira o dia */
  hora_fim: string;
  intervalo_min: number | string;
}

export const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Minutos entre o início e o fim, sem tirar o intervalo */
export const duracao = (t: Pick<Turno, 'hora_inicio' | 'hora_fim'>) => (minutos(t.hora_fim) - minutos(t.hora_inicio) + 1440) % 1440;

/** Horas trabalhadas em cada dia da semana (posição 0 = domingo); o turno que vira o dia conta no dia em que começa */
export function horasPorDia(turnos: Turno[]): number[] {
  const h: number[] = Array(7).fill(0);
  for (const t of turnos) h[t.dia_semana - 1] += (duracao(t) - Number(t.intervalo_min || 0)) / 60;
  return h;
}

/** Capacidade em horas de cada dia: horas do calendário × postos × eficiência */
export const capacidadePorDia = (turnos: Turno[], postos: number | string, eficienciaPct: number | string): number[] =>
  horasPorDia(turnos).map((h) => (h * Number(postos || 0) * Number(eficienciaPct || 0)) / 100);

/** Média dos dias em que há trabalho */
export function mediaDosDias(horas: number[]): number {
  const com = horas.filter((h) => h > 0);
  return com.length ? com.reduce((a, b) => a + b, 0) / com.length : 0;
}

/** Erro dos turnos (horário igual, intervalo maior que o turno, turnos que se sobrepõem, inclusive na virada do dia) ou null */
export function erroDosTurnos(turnos: Turno[]): string | null {
  const nome = (t: Turno) => `${DIAS[t.dia_semana - 1]}, turno ${t.turno}`;
  for (const t of turnos) {
    if (!duracao(t)) return `${nome(t)}: o fim é igual ao início.`;
    if (Number(t.intervalo_min) >= duracao(t)) return `${nome(t)}: o intervalo é maior que o turno.`;
  }
  // A semana é um círculo de 7 × 1440 minutos: cada turno tem que acabar antes de o próximo começar
  const l = turnos.map((t) => ({ t, ini: (t.dia_semana - 1) * 1440 + minutos(t.hora_inicio) })).sort((a, b) => a.ini - b.ini);
  for (let i = 0; i < l.length; i++) {
    const prox = l[i + 1] ?? { t: l[0].t, ini: l[0].ini + 10080 };
    if (l[i].ini + duracao(l[i].t) > prox.ini) return `${nome(l[i].t)} se sobrepõe a ${nome(prox.t)}.`;
  }
  return null;
}
