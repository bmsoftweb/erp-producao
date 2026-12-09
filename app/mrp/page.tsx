import { useCallback, useEffect, useState } from 'react';
import { Check, Play, X } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, hojeIso, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';

const BOTAO = 'flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-default';
const ACOES: Record<string, [string, string]> = {
  produzir: ['Produzir', 'text-emerald-700 dark:text-emerald-400'],
  comprar: ['Comprar', 'text-blue-700 dark:text-blue-400'],
  terceirizar: ['Terceirizar', 'text-violet-700 dark:text-violet-400'],
  antecipar: ['Antecipar', 'text-amber-700 dark:text-amber-400'],
  postergar: ['Postergar', 'text-stone-600 dark:text-stone-300'],
  cancelar: ['Cancelar', 'text-red-600 dark:text-red-400'],
};
const SITUACOES: Record<string, string> = { executando: 'rodando', concluida: 'vigente', erro: 'com erro', descartada: 'substituída' };
const horaBr = (s: string) => `${dataBr(s)} ${s.slice(11, 16)}`;

interface Movimento { tipo: string; data: string; quantidade: number; descricao: string }
interface Origem { demandas: Movimento[]; entrada: Movimento | null; aviso: string | null }
const TIPOS: Record<string, string> = { pedido: 'Pedido', previsao: 'Previsão de vendas', minimo: 'Estoque mínimo', dependente: 'Material de outra ordem', op: 'OP', compra: 'Pedido de compra', solicitacao: 'Solicitação de compra' };
/** A origem gravada por outro sistema (lista simples, `qtd`) também é lida */
const origemDe = (r: Registro): Origem => {
  const o = typeof r.origem === 'string' ? JSON.parse(r.origem) : r.origem;
  const lista: any[] = Array.isArray(o) ? o : o?.demandas ?? [];
  return {
    demandas: lista.map((d) => ({ tipo: d.tipo, data: d.data ?? '', quantidade: Number(d.quantidade ?? d.qtd ?? 0), descricao: d.descricao ?? TIPOS[d.tipo] ?? d.tipo ?? '' })),
    entrada: Array.isArray(o) ? null : o?.entrada ?? null,
    aviso: Array.isArray(o) ? null : o?.aviso ?? null,
  };
};

/** Pegging: de onde vem a necessidade da sugestão */
function Detalhe({ r }: { r: Registro }) {
  const o = origemDe(r);
  return (
    <div className="px-8 py-2 text-xs text-stone-600 dark:text-stone-300 space-y-1">
      {o.entrada && (r.acao === 'cancelar'
        ? <p><b>Cancelar:</b> {o.entrada.descricao}, prevista para {dataBr(o.entrada.data)}: nada precisa dela até o fim do horizonte.</p>
        : <p><b>{r.acao === 'postergar' ? 'Postergar' : 'Antecipar'}:</b> {o.entrada.descricao}, prevista para {dataBr(o.entrada.data)}, para {dataBr(r.data_necessidade)}.</p>)}
      {o.aviso && <p className="text-amber-700 dark:text-amber-400">{o.aviso}</p>}
      {o.demandas.length > 0 && <table className="text-xs">
        <thead><tr className="text-left text-stone-500"><th className="pr-6 font-semibold">Atende a</th><th className="pr-6 font-semibold text-center">Data</th><th className="font-semibold text-right">Quantidade</th></tr></thead>
        <tbody>
          {o.demandas.map((d, i) => (
            <tr key={i}><td className="pr-6">{d.descricao}</td><td className="pr-6 text-center">{dataBr(d.data)}</td><td className="text-right tabular-nums">{d.quantidade ? qtd(d.quantidade) : ''}</td></tr>
          ))}
        </tbody>
      </table>}
    </div>
  );
}

export default function MrpPage() {
  const { pode, perfis } = useContexto();
  const [execucoes, setExecucoes] = useState<Registro[]>([]);
  const [escolhida, setEscolhida] = useState<number | null>(null);
  const [exec, setExec] = useState<Registro | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [rodando, setRodando] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [confirmar, setConfirmar] = useState<'firmar' | 'descartar' | null>(null);

  const recarregar = useCallback(async (abrir?: number) => {
    try {
      const l = await api<Registro[]>('/api/mrp/execucoes');
      setExecucoes(l);
      setEscolhida((e) => abrir ?? e ?? (l.find((x) => x.status === 'concluida') ?? l[0])?.id ?? null);
    } catch (e: any) {
      setErro(e.message);
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  useEffect(() => {
    if (!escolhida) return setCarregando(false);
    setCarregando(true);
    api<Registro>(`/api/mrp/execucoes/${escolhida}`).then((x) => (setExec(x), setMarcados(new Set()))).catch((e) => setErro(e.message)).finally(() => setCarregando(false));
  }, [escolhida, execucoes]);

  const rodar = async () => {
    setRodando(true);
    try {
      const { id } = await api<{ id: number }>('/api/mrp/executar', 'POST');
      await recarregar(id);
    } catch (e: any) {
      setErro(e.message);
      await recarregar();
    } finally {
      setRodando(false);
    }
  };

  const hoje = hojeIso();
  const sugestoes: Registro[] = exec?.sugestoes ?? [];
  const mostradas = filtro === 'atrasadas' ? sugestoes.filter((r) => r.acao !== 'cancelar' && r.data_liberacao < hoje && r.status === 'pendente')
    : filtro === 'pendentes' ? sugestoes.filter((r) => r.status === 'pendente') : filtro ? sugestoes.filter((r) => r.acao === filtro) : sugestoes;
  const marca = pode('pcp.mrp.executar') && exec?.status === 'concluida';
  const abertas = mostradas.filter((r) => r.status === 'pendente');
  const escolhidas = sugestoes.filter((r) => marcados.has(r.id!));
  const marcar = (id: number) => setMarcados((m) => {
    const n = new Set(m);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  const conta = (acoes: string[]) => escolhidas.filter((r) => acoes.includes(r.acao)).length;

  const executarAcao = async () => {
    const acao = confirmar;
    setConfirmar(null);
    try {
      const r = await api<{ ops?: number[]; solicitacoes?: number[] } | null>(`/api/mrp/sugestoes/${acao}`, 'POST', { ids: escolhidas.map((x) => x.id) });
      const partes = [
        r?.ops?.length ? `${r.ops.length > 1 ? 'OPs' : 'OP'} ${r.ops.join(', ')} (planejada${r.ops.length > 1 ? 's' : ''})` : '',
        r?.solicitacoes?.length ? `solicitaç${r.solicitacoes.length > 1 ? 'ões' : 'ão'} de compra ${r.solicitacoes.join(', ')}` : '',
      ].filter(Boolean);
      setAviso(acao === 'descartar' ? `${escolhidas.length} sugest${escolhidas.length > 1 ? 'ões descartadas' : 'ão descartada'}.` : `Confirmado${partes.length ? `: ${partes.join(' e ')}` : '.'}`);
    } catch (e: any) {
      setErro(e.message);
    }
    await recarregar();
  };
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {!perfis.usa_mrp && (
        <p className="mx-5 mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          O MRP está desligado nesta filial (Configurações › Perfis). Ligue para rodar.
        </p>
      )}
      {exec?.status === 'erro' && (
        <p className="mx-5 mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
          Esta execução parou com erro: {exec.erro}
        </p>
      )}
      <ListaCrm
        className="flex-1"
        id="mrp"
        linhas={mostradas}
        carregando={carregando}
        chave={(r) => r.id!}
        detalhe={(r) => <Detalhe r={r} />}
        vazio={execucoes.length ? 'Nenhuma sugestão: estoque, ordens e compras cobrem a demanda.' : 'O MRP ainda não rodou nesta filial.'}
        barraExtra={
          <>
            {pode('pcp.mrp.executar') && (
              <button type="button" disabled={rodando || !perfis.usa_mrp} onClick={rodar} className={`${BOTAO} bg-emerald-600 hover:bg-emerald-700 text-white`}>
                <Play className="w-4 h-4" /> {rodando ? 'Rodando…' : 'Rodar MRP'}
              </button>
            )}
            {marca && (
              <>
                <button type="button" disabled={!abertas.length} onClick={() => setMarcados(abertas.every((r) => marcados.has(r.id!)) ? new Set() : new Set(abertas.map((r) => r.id!)))} className={`${BOTAO} border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800`}>
                  {abertas.length > 0 && abertas.every((r) => marcados.has(r.id!)) ? 'Desmarcar todas' : 'Marcar todas'}
                </button>
                <button type="button" disabled={!escolhidas.length} onClick={() => setConfirmar('firmar')} className={`${BOTAO} bg-blue-600 hover:bg-blue-700 text-white`}>
                  <Check className="w-4 h-4" /> Confirmar sugestões{escolhidas.length > 0 && ` (${escolhidas.length})`}
                </button>
                <button type="button" disabled={!escolhidas.length} onClick={() => setConfirmar('descartar')} className={`${BOTAO} border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-red-600 dark:text-red-400`}>
                  <X className="w-4 h-4" /> Descartar
                </button>
              </>
            )}
            <select aria-label="Execução" value={escolhida ?? ''} onChange={(e) => setEscolhida(Number(e.target.value) || null)} className={INPUT_CLASS} style={{ width: 300 }}>
              {!execucoes.length && <option value="">Nenhuma execução</option>}
              {execucoes.map((x) => (
                <option key={x.id} value={x.id}>
                  {horaBr(x.iniciado_em)} — {SITUACOES[x.status] ?? x.status}{x.status === 'concluida' || x.status === 'descartada' ? ` (${x.sugestoes} sugest.)` : ''}{x.usuario ? ` — ${x.usuario}` : ''}
                </option>
              ))}
            </select>
            <select aria-label="Filtro" value={filtro} onChange={(e) => setFiltro(e.target.value)} className={INPUT_CLASS} style={{ width: 170 }}>
              <option value="">Todas as sugestões</option>
              <option value="pendentes">Só pendentes</option>
              {Object.entries(ACOES).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}
              <option value="atrasadas">Liberação atrasada</option>
            </select>
            {exec && exec.status !== 'erro' && exec.duracao_ms != null && (
              <span className="text-[11px] text-stone-500 whitespace-nowrap">{exec.itens_processados} itens em {(Number(exec.duracao_ms) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s</span>
            )}
          </>
        }
        colunas={[
          ...(marca ? [{ key: 'marcado', label: 'Marcar', alinhar: 'centro' as const, largura: 70,
            render: (r: Registro) => <Toggle size="sm" label="" title={r.status === 'pendente' ? 'Marcar para confirmar ou descartar' : 'Já resolvida'} disabled={r.status !== 'pendente'} checked={marcados.has(r.id!)} onChange={() => marcar(r.id!)} /> }] : []),
          { key: 'nivel', label: 'Nível', alinhar: 'numero', largura: 60 },
          { key: 'sku', label: 'Código', largura: 120 },
          { key: 'produto', label: 'Produto', largura: 260 },
          { key: 'variante', label: 'Variante', largura: 140 },
          { key: 'unidade', label: 'Un.', largura: 55 },
          { key: 'acao', label: 'Ação', largura: 100, render: (r) => <span className={`font-semibold ${ACOES[r.acao]?.[1] ?? ''}`}>{ACOES[r.acao]?.[0] ?? r.acao}</span> },
          { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (r) => qtd(r.quantidade) },
          { key: 'data_liberacao', label: 'Liberar em', alinhar: 'centro', largura: 100,
            render: (r) => r.acao === 'cancelar' ? '' : <span className={r.data_liberacao < hoje ? 'text-red-600 dark:text-red-400 font-semibold' : ''} title={r.data_liberacao < hoje ? 'Já devia ter sido liberada: o prazo não cabe até a necessidade' : undefined}>{dataBr(r.data_liberacao)}</span> },
          { key: 'data_necessidade', label: 'Necessidade', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_necessidade) },
          { key: 'estoque_projetado', label: 'Projetado', alinhar: 'numero', largura: 95, render: (r) => qtd(r.estoque_projetado) },
          { key: 'status', label: 'Situação', largura: 150,
            render: (r) => (r.status === 'firmada'
              ? <span className="text-emerald-700 dark:text-emerald-400">{r.op_numero ? `OP ${r.op_numero}` : r.solicitacao_numero ? `Solicitação ${r.solicitacao_numero}` : 'Confirmada (avisar compras)'}</span>
              : r.status === 'descartada' ? <span className="text-stone-400">Descartada</span> : 'Pendente') },
          { key: 'origem', label: 'Origem', largura: 300,
            render: (r) => {
              const o = origemDe(r);
              const t = o.demandas.map((d) => d.descricao);
              return <span className={o.aviso ? 'text-amber-700 dark:text-amber-400' : ''}>{o.aviso ? '⚠ ' : ''}{t.slice(0, 2).join('; ')}{t.length > 2 ? ` e mais ${t.length - 2}` : ''}</span>;
            } },
        ]}
      />
      {confirmar && (
        <ConfirmDialog
          titulo={confirmar === 'firmar' ? 'Confirmar sugestões' : 'Descartar sugestões'}
          tom={confirmar === 'descartar' ? 'perigo' : 'normal'}
          confirmar={confirmar === 'firmar' ? 'Confirmar' : 'Descartar'}
          mensagem={confirmar === 'descartar'
            ? `Descartar ${escolhidas.length} sugest${escolhidas.length > 1 ? 'ões' : 'ão'}? Elas não voltam nesta execução; o próximo MRP calcula de novo.`
            : <ul className="list-disc pl-5 space-y-0.5">
                {conta(['produzir', 'terceirizar']) > 0 && <li>{conta(['produzir', 'terceirizar'])} OP(s) planejada(s), com início na liberação e entrega na necessidade</li>}
                {conta(['comprar']) > 0 && <li>Solicitação de compra aberta com {conta(['comprar'])} item(ns), uma por data de necessidade</li>}
                {conta(['antecipar']) > 0 && <li>{conta(['antecipar'])} antecipação(ões): a OP passa a entregar na necessidade; pedido de compra e solicitação só ficam marcados para o comprador</li>}
                {conta(['postergar']) > 0 && <li>{conta(['postergar'])} postergação(ões): a OP passa a entregar na necessidade; pedido de compra e solicitação só ficam marcados para o comprador</li>}
                {conta(['cancelar']) > 0 && <li>{conta(['cancelar'])} cancelamento(s): a OP planejada ou confirmada é cancelada; pedido de compra e solicitação só ficam marcados para o comprador</li>}
              </ul>}
          onConfirmar={executarAcao}
          onCancelar={() => setConfirmar(null)}
        />
      )}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
