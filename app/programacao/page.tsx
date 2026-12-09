import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, PinOff } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Carga } from './Carga';
import { Gantt } from './Gantt';

const BOTAO = 'flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-default';
const SITUACOES: Record<string, string> = { liberada: 'Liberada', em_producao: 'Em produção', pausada: 'Pausada' };
const quando = (s: string | null) => (s ? `${dataBr(s)} ${s.slice(11, 16)}` : '');

/** Ordens vivas com o início e o fim programados; o fim depois da entrega é o alerta */
export default function ProgramacaoPage() {
  const { pode } = useContexto();
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [programando, setProgramando] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  // A visão volta igual depois de abrir uma OP pelo Gantt
  const [visao, setVisaoBruta] = useState<'lista' | 'gantt' | 'carga'>(() => (sessionStorage.getItem('programacao_visao') as 'gantt' | 'carga') || 'lista');
  const setVisao = (v: 'lista' | 'gantt' | 'carga') => (sessionStorage.setItem('programacao_visao', v), setVisaoBruta(v));
  const [dias, setDias] = useState(14);
  const [semanas, setSemanas] = useState(8);
  const [versao, setVersao] = useState(0);

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/programacao'));
      setVersao((v) => v + 1);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const [perguntar, setPerguntar] = useState(false);
  const [sentido, setSentido] = useState<'frente' | 'tras'>(() => (localStorage.getItem('programacao_sentido') === 'tras' ? 'tras' : 'frente'));
  const programar = async () => {
    setPerguntar(false);
    localStorage.setItem('programacao_sentido', sentido);
    setProgramando(true);
    try {
      const r = await api<{ operacoes: number; mudaram: number }>('/api/programacao', 'POST', { sentido });
      setAviso(`${r.operacoes} operações programadas${r.mudaram < r.operacoes ? ` (${r.mudaram} mudaram de horário)` : ''}.`);
      await recarregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setProgramando(false);
    }
  };

  const [soltarFixas, setSoltarFixas] = useState(false);
  const fixas = linhas.reduce((t, l) => t + (Number(l.fixas) || 0), 0);
  const soltar = async () => {
    setSoltarFixas(false);
    setProgramando(true);
    try {
      const r = await api<{ soltas: number; operacoes: number }>('/api/programacao/soltar', 'POST', { sentido });
      setAviso(`${r.soltas} operações soltas e ${r.operacoes} programadas de novo.`);
      await recarregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setProgramando(false);
    }
  };

  const atrasadas = linhas.filter((l) => l.atraso_dias > 0);
  const barra = (
          <>
            {pode('pcp.mrp.executar') && (
              <button type="button" disabled={programando || !linhas.length} onClick={() => setPerguntar(true)} className={`${BOTAO} bg-emerald-600 hover:bg-emerald-700 text-white`}
                title="Recalcula início e fim de todas as operações abertas, por prioridade e entrega, com a capacidade dos centros, a partir de agora">
                <CalendarClock className="w-4 h-4" /> {programando ? 'Programando…' : 'Programar'}
              </button>
            )}
            {pode('pcp.mrp.executar') && fixas > 0 && (
              <button type="button" disabled={programando} onClick={() => setSoltarFixas(true)}
                className={`${BOTAO} border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800`}
                title="Solta as operações fixadas no Gantt (arrastadas) e programa a fábrica de novo">
                <PinOff className="w-4 h-4" /> Soltar fixas ({fixas})
              </button>
            )}
            <select aria-label="Visão" value={visao} onChange={(e) => setVisao(e.target.value as 'lista' | 'gantt' | 'carga')} className={INPUT_CLASS} style={{ width: 150 }}>
              <option value="lista">Lista</option>
              <option value="gantt">Gantt</option>
              <option value="carga">Carga semanal</option>
            </select>
            {visao === 'carga' ? (
              <select aria-label="Semanas" value={semanas} onChange={(e) => setSemanas(Number(e.target.value))} className={INPUT_CLASS} style={{ width: 130 }}>
                <option value={4}>4 semanas</option>
                <option value={8}>8 semanas</option>
                <option value={13}>13 semanas</option>
              </select>
            ) : visao === 'gantt' ? (
              <select aria-label="Período" value={dias} onChange={(e) => setDias(Number(e.target.value))} className={INPUT_CLASS} style={{ width: 120 }}>
                <option value={7}>7 dias</option>
                <option value={14}>14 dias</option>
                <option value={30}>30 dias</option>
              </select>
            ) : <select aria-label="Filtro" value={filtro} onChange={(e) => setFiltro(e.target.value)} className={INPUT_CLASS} style={{ width: 190 }}>
              <option value="">Todas as ordens</option>
              <option value="atrasadas">Atrasam a entrega</option>
              <option value="sem">Com operação sem data</option>
            </select>}
          </>
  );
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {atrasadas.length > 0 && (
        <p className="mx-5 mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
          {atrasadas.length === 1 ? `A OP ${atrasadas[0].numero} termina` : `${atrasadas.length} OPs terminam`} depois da entrega prevista pela programação atual.
        </p>
      )}
      {visao === 'carga' && (
        <>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3">{barra}</div>
          <Carga semanas={semanas} recarregar={versao} onErro={setErro} />
        </>
      )}
      {visao === 'gantt' && (
        <>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3">{barra}</div>
          <Gantt dias={dias} podeMover={pode('pcp.mrp.executar')} recarregar={versao} onErro={setErro} onMudou={recarregar} />
        </>
      )}
      {visao === 'lista' && <ListaCrm
        className="flex-1"
        id="programacao"
        linhas={filtro === 'atrasadas' ? atrasadas : filtro === 'sem' ? linhas.filter((l) => l.sem_data > 0) : linhas}
        carregando={carregando}
        chave={(r) => r.id!}
        vazio="Nenhuma ordem liberada, em produção ou pausada."
        barraExtra={barra}
        colunas={[
          { key: 'numero', label: 'OP', alinhar: 'numero', largura: 70 },
          { key: 'prioridade', label: 'Prior.', alinhar: 'numero', largura: 60 },
          { key: 'status', label: 'Situação', largura: 105, render: (r) => SITUACOES[r.status] ?? r.status },
          { key: 'sku', label: 'Código', largura: 110 },
          { key: 'produto', label: 'Produto', largura: 260 },
          { key: 'quantidade_planejada', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (r) => `${qtd(r.quantidade_planejada)} ${r.unidade}` },
          { key: 'inicio_previsto', label: 'Início previsto', alinhar: 'centro', largura: 130, render: (r) => quando(r.inicio_previsto) },
          { key: 'fim_previsto', label: 'Fim previsto', alinhar: 'centro', largura: 130, render: (r) => quando(r.fim_previsto) },
          { key: 'entrega_prevista', label: 'Entrega', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.entrega_prevista) },
          { key: 'atraso_dias', label: 'Alerta', largura: 170,
            render: (r) => (r.atraso_dias > 0 ? <b className="text-red-600 dark:text-red-400">Atrasa {r.atraso_dias} dia{r.atraso_dias > 1 ? 's' : ''}</b>
              : r.sem_data > 0 ? <span className="text-amber-700 dark:text-amber-400">{r.sem_data} operação(ões) sem data</span>
              : !r.entrega_prevista ? <span className="text-stone-400">Sem entrega prevista</span> : '') },
        ]}
      />}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {perguntar && (
        <ConfirmDialog
          titulo="Programar a fábrica"
          mensagem="Refaz o início e o fim de todas as operações abertas, pela prioridade e pela capacidade dos centros."
          confirmar="Programar"
          tom="normal"
          onConfirmar={programar}
          onCancelar={() => setPerguntar(false)}>
          <div className="grid gap-2 mt-3 text-xs">
            {([
              ['frente', 'O quanto antes', 'Para a frente, a partir de agora: termina o mais cedo possível.'],
              ['tras', 'Perto da entrega', 'Para trás, a partir da entrega: começa o mais tarde possível e fica pronta até o começo do dia da entrega. A OP sem entrega, já em produção ou que não cabe até a entrega vai para a frente.'],
            ] as const).map(([v, t, d]) => (
              <button key={v} type="button" onClick={() => setSentido(v)}
                className={`text-left rounded-lg border px-3 py-2 cursor-pointer ${sentido === v ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40' : 'border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800'}`}>
                <b className={sentido === v ? 'text-blue-700 dark:text-blue-300' : ''}>{t}</b>
                <span className="block text-stone-500 dark:text-stone-400">{d}</span>
              </button>
            ))}
          </div>
        </ConfirmDialog>
      )}
      {soltarFixas && (
        <ConfirmDialog
          titulo="Soltar as operações fixas"
          mensagem={`${fixas} operações foram fixadas arrastando no Gantt. Soltas, elas voltam para a programação automática, que é refeita agora (${sentido === 'tras' ? 'perto da entrega' : 'o quanto antes'}).`}
          confirmar="Soltar e programar"
          tom="normal"
          onConfirmar={soltar}
          onCancelar={() => setSoltarFixas(false)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
