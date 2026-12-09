import { useEffect, useState } from 'react';
import { api, dataBr } from '@/lib/api';

/**
 * Carga semanal de cada centro: a carga das operações programadas (os mesmos números do Gantt, somados por semana, de
 * segunda a domingo; a primeira semana começa hoje) mais a prevista das OPs planejadas e confirmadas (o roteiro que a liberação
 * geraria, espalhado até a entrega), contra a capacidade do calendário.
 */

interface Dia { capacidade: number; carga: number; prevista: number }
interface Dados { datas: string[]; semRoteiro: string[]; centros: { id: number; nome: string; dias: Dia[] }[] }

const horas = (m: number) => Math.round(m / 60).toLocaleString('pt-BR');
const segundaDe = (d: string) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};
const cor = (pct: number) => (pct > 100 ? 'bg-red-500/30' : pct >= 85 ? 'bg-amber-400/30' : 'bg-emerald-500/25');

export function Carga({ semanas, recarregar, onErro }: { semanas: number; recarregar: number; onErro: (m: string) => void }) {
  const [d, setD] = useState<Dados | null>(null);
  useEffect(() => {
    api<Dados>(`/api/programacao/gantt?dias=${semanas * 7}&previstas=1`).then(setD).catch((e) => onErro(e.message));
  }, [semanas, recarregar, onErro]);
  if (!d) return null;

  const inicios = [...new Set(d.datas.map(segundaDe))];
  const semana = (c: { dias: Dia[] }, s: string) => {
    const t = { capacidade: 0, carga: 0, prevista: 0 };
    d.datas.forEach((x, i) => {
      if (segundaDe(x) !== s) return;
      t.capacidade += c.dias[i].capacidade;
      t.carga += c.dias[i].carga;
      t.prevista += c.dias[i].prevista;
    });
    return t;
  };
  const total = { nome: 'Total da fábrica', dias: d.datas.map((_, i) => d.centros.reduce((t, c) => ({ capacidade: t.capacidade + c.dias[i].capacidade, carga: t.carga + c.dias[i].carga, prevista: t.prevista + c.dias[i].prevista }), { capacidade: 0, carga: 0, prevista: 0 })) };

  const celula = (c: { dias: Dia[] }, s: string, forte = false) => {
    const t = semana(c, s);
    const tudo = t.carga + t.prevista;
    const pct = t.capacidade ? (tudo / t.capacidade) * 100 : tudo ? Infinity : 0;
    const pctProg = t.capacidade ? Math.min((t.carga / t.capacidade) * 100, 100) : 0;
    return (
      <td key={s} className={`relative px-2 py-1.5 text-right tabular-nums border-l border-stone-200 dark:border-stone-800 ${forte ? 'font-semibold' : ''}`}
        title={t.capacidade ? `${horas(tudo)} h de ${horas(t.capacidade)} h` : tudo ? 'Carga sem expediente' : 'Sem expediente'}
        data-dica-desc={[`Programada ${horas(t.carga)} h • prevista (OPs planejadas e confirmadas) ${horas(t.prevista)} h`, pct > 100 ? `passa ${horas(tudo - t.capacidade)} h da capacidade` : ''].filter(Boolean).join(' • ')}>
        <div className={`absolute inset-y-1 left-0 ${cor(pct)}`} style={{ width: `${pctProg}%` }} />
        {/* Prevista: a mesma cor, listrada, depois da programada */}
        <div className={`absolute inset-y-1 ${cor(pct)} opacity-60`}
          style={{ left: `${pctProg}%`, width: `${Math.max(Math.min(pct, 100) - pctProg, 0)}%`, backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 3px, rgba(255,255,255,.55) 3px 6px)' }} />
        <span className={`relative ${pct > 100 ? 'text-red-700 dark:text-red-400 font-semibold' : ''}`}>
          {t.capacidade || tudo ? `${horas(tudo)} / ${horas(t.capacidade)} h` : '—'}
          {t.capacidade > 0 && <span className="ml-1.5 text-[10px] text-stone-500">{Math.round(pct)}%</span>}
        </span>
      </td>
    );
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto mx-5 mb-4 rounded-lg border border-stone-200 dark:border-stone-800 text-xs">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 z-10 bg-stone-50 dark:bg-stone-900">
          <tr className="border-b border-stone-200 dark:border-stone-800">
            <th className="sticky left-0 bg-stone-50 dark:bg-stone-900 px-2 py-1.5 text-left font-semibold min-w-[200px] border-r border-stone-200 dark:border-stone-800">Centro</th>
            {inicios.map((s, i) => (
              <th key={s} className="px-2 py-1.5 text-center font-semibold border-l border-stone-200 dark:border-stone-800 min-w-[130px]">
                Semana de {dataBr(i ? s : d.datas[0]).slice(0, 5)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.centros.map((c) => (
            <tr key={c.id} className="border-b border-stone-200 dark:border-stone-800">
              <td className="sticky left-0 bg-white dark:bg-stone-950 px-2 py-1.5 truncate max-w-[260px] border-r border-stone-200 dark:border-stone-800" title={c.nome}>{c.nome}</td>
              {inicios.map((s) => celula(c, s))}
            </tr>
          ))}
          <tr className="border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-900">
            <td className="sticky left-0 bg-stone-50 dark:bg-stone-900 px-2 py-1.5 font-semibold border-r border-stone-200 dark:border-stone-800">{total.nome}</td>
            {inicios.map((s) => celula(total, s, true))}
          </tr>
        </tbody>
      </table>
      <p className="px-3 py-2 text-[11px] text-stone-500 dark:text-stone-400">
        Carga = tempo das operações programadas (barra cheia; clique em Programar para atualizar) + prevista das OPs planejadas e confirmadas (listrada: o roteiro que a liberação geraria,
        espalhado de hoje até a entrega); capacidade = horas do calendário × postos. Verde até 85%, âmbar até 100%, vermelho acima.
        {d.semRoteiro.length > 0 && <> Sem roteiro (ficha ou centro faltando), fora da prevista: OP {d.semRoteiro.join(', ')}.</>}
      </p>
    </div>
  );
}
