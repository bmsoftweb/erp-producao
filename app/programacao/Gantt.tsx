import { useCallback, useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { api, dataBr } from '@/lib/api';

/**
 * Gantt da programação: uma linha por centro, uma barra por operação. A régua de cada dia vai do começo do primeiro turno ao
 * fim do último entre todos os centros. Arrastar a barra fixa o início (de 15 em 15 minutos) e, para outra linha, troca o centro
 * (o servidor só aceita do mesmo departamento); a fábrica é programada de novo em volta dela.
 */

interface Dia { capacidade: number; carga: number; inicio: number; janela: number }
interface CentroG { id: number; nome: string; usado: boolean; dias: Dia[] }
interface Op {
  id: number; op_id: number; centro: number | null; sequencia: number; descricao: string; status: string; tipo: string; numero: number; sku: string; produto: string;
  inicio: string; fim: string; entrega: string | null; atrasa: boolean; fixa: number;
}
interface Dados { agora: string; datas: string[]; centros: CentroG[]; operacoes: Op[] }

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const PX = { 7: 180, 14: 110, 30: 64 } as Record<number, number>;
const LINHA = 22;
const MOVE = ['aguardando', 'liberada', 'pausada'];
const minDe = (s: string) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const horas = (m: number) => (m / 60).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export function Gantt({ dias, podeMover, recarregar, onErro, onMudou }: { dias: number; podeMover: boolean; recarregar: number; onErro: (m: string) => void; onMudou: () => Promise<void> }) {
  const [d, setD] = useState<Dados | null>(null);
  const [arrasto, setArrasto] = useState<{ id: number; x0: number; dx: number; dy: number } | null>(null);
  const salvando = useRef(false);
  const navegar = useNavigate();

  const carregar = useCallback(() => api<Dados>(`/api/programacao/gantt?dias=${dias}`).then(setD).catch((e) => onErro(e.message)), [dias, onErro]);
  useEffect(() => void carregar(), [carregar, recarregar]);

  if (!d) return null;
  const px = PX[dias] ?? 110;
  // Régua do dia: do primeiro turno ao último, em todos os centros
  const comTurno = d.centros.flatMap((c) => c.dias.filter((x) => x.janela > 0));
  let ini = comTurno.length ? Math.min(...comTurno.map((x) => x.inicio)) : 0;
  let fim = comTurno.length ? Math.max(...comTurno.map((x) => x.inicio + x.janela)) : 1440;
  if (fim > 1440 || fim - ini < 60) (ini = 0), (fim = 1440); // turno que vira o dia: régua de 24 h
  const span = fim - ini;
  const indice = new Map(d.datas.map((x, i) => [x, i]));
  const xDe = (s: string) => {
    const i = indice.get(s.slice(0, 10));
    if (i === undefined) return s.slice(0, 10) < d.datas[0] ? 0 : d.datas.length * px;
    return i * px + (Math.min(Math.max(minDe(s) - ini, 0), span) / span) * px;
  };
  /** posição → 'aaaa-mm-dd hh:mm', de 15 em 15 minutos */
  const instanteDe = (x: number) => {
    const i = Math.min(Math.max(Math.floor(x / px), 0), d.datas.length - 1);
    const m = Math.round((ini + ((x - i * px) / px) * span) / 15) * 15;
    return `${d.datas[i]} ${hhmm(Math.min(Math.max(m, 0), 1439))}`;
  };

  const linhas = [
    ...d.centros.filter((c) => c.usado || d.operacoes.some((o) => o.centro === c.id)),
    ...(d.operacoes.some((o) => !o.centro) ? [{ id: 0, nome: 'Sem centro', usado: true, dias: [] as Dia[] }] : []),
  ];
  const largura = d.datas.length * px;

  const soltar = async (o: Op, e: React.PointerEvent) => {
    const a = arrasto;
    setArrasto(null);
    if (!a || salvando.current) return;
    // Linha embaixo do ponteiro = centro de destino (a linha "Sem centro" não conta)
    const linha = document.elementsFromPoint(e.clientX, e.clientY).find((el) => (el as HTMLElement).dataset?.centro) as HTMLElement | undefined;
    const centro = Number(linha?.dataset.centro) || o.centro;
    if (Math.abs(a.dx) < 4 && centro === o.centro) return navegar(`/ops?abrir=${o.op_id}&volta=/programacao`);
    salvando.current = true;
    try {
      const sentido = localStorage.getItem('programacao_sentido') === 'tras' ? 'tras' : 'frente';
      await api(`/api/programacao/operacoes/${o.id}`, 'PUT', { inicio: instanteDe(a.x0 + a.dx), centro, sentido });
      await onMudou();
    } catch (e: any) {
      onErro(e.message);
    } finally {
      salvando.current = false;
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-auto mx-5 mb-4 rounded-lg border border-stone-200 dark:border-stone-800 text-xs select-none">
      <div className="relative" style={{ width: 200 + largura }}>
        {/* Cabeçalho dos dias */}
        <div className="sticky top-0 z-20 flex bg-stone-50 dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800">
          <div className="sticky left-0 z-30 w-[200px] shrink-0 bg-stone-50 dark:bg-stone-900 px-2 py-1.5 font-semibold border-r border-stone-200 dark:border-stone-800">Centro</div>
          {d.datas.map((x) => {
            const dia = new Date(`${x}T00:00:00Z`).getUTCDay();
            return (
              <div key={x} style={{ width: px }} className={`shrink-0 px-1 py-1.5 text-center border-r border-stone-200 dark:border-stone-800 ${dia === 0 || dia === 6 ? 'text-stone-400' : ''}`}>
                {SEMANA[dia]} {dataBr(x).slice(0, 5)}
              </div>
            );
          })}
        </div>

        {linhas.map((c) => {
          // Faixas: a barra que se sobrepõe à anterior desce uma linha
          const minhas = d.operacoes.filter((o) => (c.id ? o.centro === c.id : !o.centro));
          const faixas: number[] = [];
          const posto = minhas.map((o) => {
            const [a, b] = [xDe(o.inicio), Math.max(xDe(o.fim), xDe(o.inicio) + 6)];
            let f = faixas.findIndex((fimF) => fimF <= a);
            if (f < 0) f = faixas.push(0) - 1;
            faixas[f] = b;
            return { o, a, b, f };
          });
          const altura = Math.max(1, faixas.length) * LINHA + 6;
          return (
            <div key={c.id} data-centro={c.id || undefined} className="flex border-b border-stone-200 dark:border-stone-800">
              <div className="sticky left-0 z-10 w-[200px] shrink-0 bg-white dark:bg-stone-950 px-2 py-1 border-r border-stone-200 dark:border-stone-800 truncate" title={c.nome}>{c.nome}</div>
              <div className="relative" style={{ width: largura, height: altura }}>
                {/* Grade: uma coluna por dia, também na linha sem centro */}
                {d.datas.map((_, i) => {
                  const x = c.dias[i] ?? { capacidade: -1, carga: 0, inicio: 0, janela: 0 };
                  const cheio = x.capacidade > 0 && x.carga > x.capacidade;
                  return (
                    <div key={i} className={`absolute top-0 bottom-0 border-r border-stone-200 dark:border-stone-800 ${!x.capacidade ? 'bg-stone-100 dark:bg-stone-900' : cheio ? 'bg-red-100 dark:bg-red-950/50' : ''}`}
                      style={{ left: i * px, width: px }}
                      title={x.capacidade > 0 ? `Carga ${horas(x.carga)} h de ${horas(x.capacidade)} h${cheio ? ' — sobrecarregado' : ''}` : x.capacidade ? undefined : 'Sem expediente'} />
                  );
                })}
                {posto.map(({ o, a, b, f }) => {
                  const move = podeMover && MOVE.includes(o.status);
                  const [dx, dy] = arrasto?.id === o.id ? [arrasto.dx, arrasto.dy] : [0, 0];
                  const cor = o.atrasa ? 'bg-red-500 border-red-700' : o.status === 'em_execucao' ? 'bg-amber-500 border-amber-700' : o.tipo === 'externa' ? 'bg-violet-500 border-violet-700' : 'bg-blue-500 border-blue-700';
                  return (
                    <div key={o.id}
                      className={`absolute rounded border text-white text-[10px] leading-[18px] px-1 truncate ${cor} ${move ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${dx || dy ? 'opacity-80 z-30 pointer-events-auto' : ''} ${o.fixa ? 'ring-2 ring-stone-800/60 dark:ring-white/60' : ''}`}
                      style={{ left: a + dx, width: b - a, top: 3 + f * LINHA + dy, height: LINHA - 4 }}
                      title={`OP ${o.numero} — ${o.sku} ${o.produto}`}
                      data-dica-desc={`${o.sequencia} ${o.descricao}: ${dataBr(o.inicio)} ${o.inicio.slice(11)} até ${dataBr(o.fim)} ${o.fim.slice(11)}${o.entrega ? ` • entrega ${dataBr(o.entrega)}` : ''}${o.atrasa ? ' • atrasa a entrega' : ''}${o.fixa ? ' • fixada no Gantt' : ''}${dx ? ` • novo início ${instanteDe(a + dx).slice(11)} de ${dataBr(instanteDe(a + dx))}` : ''}`}
                      onPointerDown={move ? (e) => (e.currentTarget.setPointerCapture(e.pointerId), setArrasto({ id: o.id, x0: a, dx: 0, dy: 0 }), e.preventDefault()) : undefined}
                      onPointerMove={move ? (e) => arrasto?.id === o.id && setArrasto({ ...arrasto, dx: arrasto.dx + e.movementX, dy: arrasto.dy + e.movementY }) : undefined}
                      onPointerUp={move ? (e) => void soltar(o, e) : undefined}
                      onClick={move ? undefined : () => navegar(`/ops?abrir=${o.op_id}&volta=/programacao`)}
                      onPointerCancel={() => setArrasto(null)}>
                      {!!o.fixa && <Pin className="inline w-2.5 h-2.5 mr-0.5 -mt-0.5" />}OP {o.numero} · {o.sequencia}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        {/* Agora */}
        <div className="absolute top-0 bottom-0 w-px bg-red-500 z-10 pointer-events-none" style={{ left: 200 + xDe(d.agora) }} />
        {!linhas.length && <p className="p-6 text-stone-500">Nenhuma operação programada neste período. Clique em Programar.</p>}
      </div>
    </div>
  );
}
