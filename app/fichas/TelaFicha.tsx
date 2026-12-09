import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Printer, Save, Send, Undo2 } from 'lucide-react';
import { Arvore } from '@/components/Arvore';
import { AvisoErro } from '@/components/AvisoErro';
import { Texto, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, dataBr } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Anexos, Componentes, Roteiro, Subprodutos, type DadosFicha } from './grades';

export const SITUACOES: Record<string, string> = { rascunho: 'Rascunho', em_aprovacao: 'Em aprovação', aprovada: 'Aprovada', obsoleta: 'Obsoleta' };

const ACOES = {
  enviar: { titulo: 'Enviar para aprovação', botao: 'Enviar para aprovação', icone: Send, mensagem: 'A ficha deixa de ser editável até ser aprovada ou devolvida.' },
  devolver: { titulo: 'Devolver para rascunho', botao: 'Devolver', icone: Undo2, mensagem: 'A ficha volta a ser editável.' },
  aprovar: { titulo: 'Aprovar a ficha', botao: 'Aprovar', icone: Check, mensagem: 'A ficha passa a valer na data de início e não pode mais ser alterada. A aprovada anterior termina na véspera.' },
} as const;
type Acao = keyof typeof ACOES;

const ABAS = { itens: 'Componentes', operacoes: 'Roteiro', subprodutos: 'Subprodutos', anexos: 'Anexos', arvore: 'Árvore' } as const;

/** O que vai para o servidor; também serve para saber se há alteração a salvar */
const corpo = ({ produtos: _, ...d }: DadosFicha) => JSON.stringify(d);

export const TelaFicha: React.FC<{ id: number; onVoltar: () => void }> = ({ id, onVoltar }) => {
  const { pode, perfis } = useContexto();
  const [d, setD] = useState<DadosFicha | null>(null);
  const [salvo, setSalvo] = useState('');
  const [apoio, setApoio] = useState<Record<string, Registro[]>>({ departamentos: [], centros: [], operacoes: [], 'planos-inspecao': [] });
  const [aba, setAba] = useState<keyof typeof ABAS>('itens');
  const [salvando, setSalvando] = useState(false);
  const [acao, setAcao] = useState<Acao | null>(null);
  const [sair, setSair] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    const x = await api<DadosFicha>(`/api/fichas/${id}`);
    for (const l of [x.itens, x.subprodutos, x.anexos]) for (const r of l) r.k = String(r.id);
    setD(x);
    setSalvo(corpo(x));
  }, [id]);
  useEffect(() => {
    carregar().catch((e) => setErro(e.message));
    Promise.all(['departamentos', 'centros', 'operacoes', 'planos-inspecao'].map(async (n) => [n, await api(`/api/${n}`)])).then((l) => setApoio(Object.fromEntries(l))).catch((e) => setErro(e.message));
  }, [carregar]);

  const pendente = !!d && corpo(d) !== salvo;
  useEffect(() => {
    if (!pendente) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [pendente]);

  if (!d) return <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : <Loader2 className="w-6 h-6 animate-spin" />}</div>;

  const { ficha } = d;
  const produto = d.produtos[ficha.produto_id];
  const rascunho = ficha.status === 'rascunho';
  const [editar, aprovar] = [pode('pcp.engenharia.editar'), pode('pcp.engenharia.aprovar')];
  const bloqueado = !rascunho || !editar || salvando;
  const muda = (parte: Partial<DadosFicha>) => setD((x) => x && { ...x, ...parte });
  const cab = (parte: Registro) => setD((x) => x && { ...x, ficha: { ...x.ficha, ...parte } });

  const salvar = async () => {
    setSalvando(true);
    try {
      await api(`/api/fichas/${id}`, 'PUT', JSON.parse(corpo(d)));
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const acoes: Acao[] = [
    ...(rascunho && editar && perfis.usa_revisao_engenharia ? ['enviar' as const] : []),
    ...(ficha.status === 'em_aprovacao' && (editar || aprovar) ? ['devolver' as const] : []),
    ...(aprovar && (ficha.status === 'em_aprovacao' || (rascunho && !perfis.usa_revisao_engenharia)) ? ['aprovar' as const] : []),
  ];
  const variante = produto.variantes.find((v: any) => v.id === ficha.variante_id)?.nome;
  const situacao = [
    SITUACOES[ficha.status],
    ficha.status === 'aprovada' || ficha.status === 'obsoleta' ? `vigente de ${dataBr(ficha.vigencia_inicio)}${ficha.vigencia_fim ? ` a ${dataBr(ficha.vigencia_fim)}` : ' em diante'}` : '',
    ficha.aprovado_por ? `aprovada por ${ficha.aprovado_por} em ${dataBr(ficha.aprovado_em)}` : '',
  ].filter(Boolean).join(' • ');
  const props = { d, muda, bloqueado, apoio };
  const A = acao && ACOES[acao];

  return (
    <>
      <TelaCheia
        larga
        rodape={`Ficha #${id} • ${situacao}${pendente ? ' • alterações não salvas' : ''}`}
        onVoltar={() => (pendente ? setSair(true) : onVoltar())}
        salvando={salvando}
        onSubmit={rascunho && editar ? salvar : undefined}
        rotuloPrincipal="Salvar"
        iconePrincipal={<Save className="w-4 h-4" />}
        acoes={[
          <span key="imprimir" title={pendente ? 'Salve a ficha antes de imprimir' : undefined}>
            <button type="button" disabled={pendente} onClick={() => window.open(`/imprimir-ficha/${id}${perfis.usa_custos ? '?custos=1' : ''}`, '_blank')} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800">
              <Printer className="w-3.5 h-3.5" /> Imprimir
            </button>
          </span>,
          ...acoes.map((a) => {
          const { botao, icone: I } = ACOES[a];
          return (
            <span key={a} title={pendente ? 'Salve a ficha antes' : undefined}>
              <button type="button" disabled={pendente || salvando} onClick={() => setAcao(a)} className={`flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default ${a === 'devolver' ? 'border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}>
                <I className="w-3.5 h-3.5" /> {botao}
              </button>
            </span>
          );
        })]}
      >
        <ResumoRegistro titulo={`Ficha técnica • revisão ${ficha.revisao} • ${SITUACOES[ficha.status]}`} nome={`${produto.nome}${variante ? ` — ${variante}` : ''}`} sku={produto.sku} id={produto.id} />
        <fieldset disabled={bloqueado} className="min-w-0 max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Revisão"><Texto obrigatorio max={10} valor={ficha.revisao} onMuda={(revisao) => cab({ revisao })} /></Campo>
            <Campo rotulo="Descrição" span={2}><Texto max={120} valor={ficha.descricao} onMuda={(descricao) => cab({ descricao })} /></Campo>
            <Campo rotulo="Início da vigência" dica={rascunho ? 'Vazio = o dia da aprovação' : undefined}>
              {bloqueado ? <input disabled value={dataBr(ficha.vigencia_inicio)} className={`${INPUT_CLASS} text-center`} /> : <DateField value={ficha.vigencia_inicio ?? ''} onChange={(v) => cab({ vigencia_inicio: v || null })} />}
            </Campo>
            <Campo rotulo={`Quantidade base (${produto.unidade})`} dica="As quantidades dos componentes são para esta produção"><NumberField required scale={4} value={ficha.quantidade_base} onChange={(quantidade_base) => cab({ quantidade_base })} className={INPUT_CLASS} /></Campo>
            <Campo rotulo="Refugo do produto (%)"><NumberField scale={2} value={ficha.refugo_pct} onChange={(refugo_pct) => cab({ refugo_pct })} className={INPUT_CLASS} /></Campo>
            {ficha.ficha_origem_id && <Campo rotulo="Motivo da revisão" span={2}><Texto obrigatorio={perfis.usa_revisao_engenharia} max={255} valor={ficha.motivo_revisao} onMuda={(motivo_revisao) => cab({ motivo_revisao })} /></Campo>}
            <Campo rotulo="Observações" span={4}><textarea rows={2} maxLength={10000} value={ficha.observacoes ?? ''} onChange={(e) => cab({ observacoes: e.target.value })} className={INPUT_CLASS} /></Campo>
          </GradeCampos>
        </fieldset>

        <div role="tablist" className="flex gap-1 border-b border-stone-200 dark:border-stone-800 overflow-x-auto overflow-y-hidden">
          {(Object.keys(ABAS) as (keyof typeof ABAS)[]).map((a) => (
            <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)} className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px whitespace-nowrap cursor-pointer ${aba === a ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-transparent text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`}>
              {ABAS[a]}{a !== 'arvore' && d[a].length > 0 && <span className="ml-1.5 text-stone-400 tabular-nums">{d[a].length}</span>}
            </button>
          ))}
        </div>
        {aba === 'itens' && <Componentes {...props} />}
        {aba === 'operacoes' && <Roteiro {...props} />}
        {aba === 'subprodutos' && <Subprodutos {...props} />}
        {aba === 'anexos' && <Anexos {...props} />}
        {aba === 'arvore' && <Arvore key={ficha.versao} ficha={JSON.parse(salvo).ficha} produto={produto} pendente={pendente} />}
      </TelaCheia>

      {A && (
        <ConfirmDialog titulo={A.titulo} mensagem={A.mensagem} confirmar={A.botao} tom="normal" onCancelar={() => setAcao(null)}
          onConfirmar={async () => {
            await api(`/api/fichas/${id}/${acao}`, 'POST', {});
            setAcao(null);
            await carregar();
          }} />
      )}
      {sair && <ConfirmDialog titulo="Sair sem salvar" mensagem="As alterações desta ficha serão perdidas." confirmar="Sair sem salvar" onConfirmar={onVoltar} onCancelar={() => setSair(false)} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
