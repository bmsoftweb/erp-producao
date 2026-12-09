/** Custo real da ordem no encerramento × o padrão da liberação, sem banco (tela e servidor). Conferir: npx tsx lib/custo.check.ts */

export const ELEMENTOS_REAIS = ['material', 'mao_obra', 'maquina', 'ggf', 'terceiros', 'credito_subproduto'] as const;
export type Elemento = (typeof ELEMENTOS_REAIS)[number];

export interface Tempo { tipo: 'setup' | 'producao' | 'parada' | 'retrabalho'; minutos: number; hora_operador: number; hora_mo: number; hora_maquina: number; hora_ggf: number }
export interface Consumo { material: number | null; quantidade: number; custo: number; devolucao: boolean }
export interface EntradaCusto {
  planejada: number;
  boa: number;
  custo_padrao_unit: number;
  padrao: { elemento: string; valor: number; horas: number | null }[];
  materiais: { id: number; previsto: number; custo: number }[];
  consumos: Consumo[];
  tempos: Tempo[];
  terceiros: number;
  credito: number;
  refugo: number;
  /** Ordem encerrada: o real gravado no encerramento vale (o custo-hora pode ter mudado depois) */
  gravado?: { reais: Record<Elemento, number>; horas: number | null };
}
export interface LinhaCusto { elemento: Elemento; padrao: number; previsto: number; real: number; horas_padrao: number | null; horas_real: number | null }

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

export function apurar(x: EntradaCusto) {
  // O padrão é da quantidade planejada; comparado na quantidade que ficou boa
  const fator = x.planejada > 0 ? x.boa / x.planejada : 0;
  const pad = (e: string) => x.padrao.find((p) => p.elemento === e);
  const sinal = (k: Consumo) => (k.devolucao ? -1 : 1);

  const material = x.consumos.reduce((t, k) => t + sinal(k) * k.quantidade * k.custo, 0);
  // Mão de obra paga também a parada; máquina e GGF só correm em setup, produção e retrabalho
  let mao = 0, maquina = 0, ggf = 0, horas = 0;
  for (const t of x.tempos) {
    const h = t.minutos / 60;
    mao += h * (t.hora_operador || t.hora_mo);
    if (t.tipo === 'parada') continue;
    horas += h;
    maquina += h * t.hora_maquina;
    ggf += h * t.hora_ggf;
  }
  if (x.gravado?.horas != null) horas = x.gravado.horas;
  const real: Record<Elemento, number> = x.gravado?.reais ?? { material, mao_obra: mao, maquina, ggf, terceiros: x.terceiros, credito_subproduto: x.credito };
  const linhas: LinhaCusto[] = ELEMENTOS_REAIS.map((e) => {
    const p = pad(e);
    const horario = ['mao_obra', 'maquina', 'ggf'].includes(e);
    const horasPadrao = horario ? Number(pad('mao_obra')?.horas ?? 0) : null;
    return { elemento: e, padrao: r2(p?.valor ?? 0), previsto: r2((p?.valor ?? 0) * fator), real: r2(real[e]), horas_padrao: horasPadrao, horas_real: horario ? r4(horas) : null };
  });
  const soma = (k: 'padrao' | 'previsto' | 'real') => r2(linhas.reduce((t, l) => t + (l.elemento === 'credito_subproduto' ? -l[k] : l[k]), 0));
  const total = { padrao: soma('padrao'), previsto: soma('previsto'), real: soma('real') };

  // Material: preço (custo pago − padrão, na quantidade usada) e quantidade (usado − previsto na produção feita, pelo padrão)
  let preco = 0, quantidade = 0;
  for (const m of x.materiais) {
    const meus = x.consumos.filter((k) => k.material === m.id);
    const usado = meus.reduce((t, k) => t + sinal(k) * k.quantidade, 0);
    preco += meus.reduce((t, k) => t + sinal(k) * k.quantidade * (k.custo - m.custo), 0);
    quantidade += (usado - m.previsto * fator) * m.custo;
  }
  // Consumo fora dos materiais da ordem não tem padrão: é todo quantidade
  quantidade += x.consumos.filter((k) => !x.materiais.some((m) => m.id === k.material)).reduce((t, k) => t + sinal(k) * k.quantidade * k.custo, 0);
  // Eficiência: horas a mais ou a menos que o padrão, pelo custo-hora padrão (MO + máquina + GGF)
  const hp = pad('mao_obra')?.horas ?? 0;
  const taxa = hp > 0 ? (['mao_obra', 'maquina', 'ggf'].reduce((t, e) => t + (pad(e)?.valor ?? 0), 0)) / hp : 0;
  const eficiencia = (horas - hp * fator) * taxa;
  const variacao = r2(total.real - total.previsto);
  const v = { material_preco: r2(preco), material_quantidade: r2(quantidade), eficiencia: r2(eficiencia) };
  return {
    linhas, total, fator: r4(fator),
    unitario: x.boa > 0 ? r4(total.real / x.boa) : null,
    // O refugo já está no material e nas horas: é só a medida do quanto dele custou (pelo custo padrão da peça)
    refugo: r2(x.refugo * x.custo_padrao_unit),
    variacoes: { ...v, outras: r2(variacao - v.material_preco - v.material_quantidade - v.eficiencia), total: variacao },
  };
}
export type Apuracao = ReturnType<typeof apurar>;
