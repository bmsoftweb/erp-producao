import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Send, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, Texto, type Registro } from '@/components/Cadastro';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, TelaCheia } from '@/components/FormCrm';
import { comSugestao, LotesDoMaterial } from '@/components/Lotes';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { Toggle } from '@/components/Toggle';
import { api, hojeIso, qtd } from '@/lib/api';

export const FINALIDADES: Record<string, string> = { industrializacao: 'Industrialização', beneficiamento: 'Beneficiamento', conserto: 'Conserto', demonstracao: 'Demonstração', outros: 'Outros' };
const TH = 'py-1.5 px-2 font-semibold';

const daquiA = (dias: number | null) => {
  if (dias === null) return '';
  const [a, m, d] = hojeIso().split('-').map(Number);
  const x = new Date(a, m - 1, d + dias);
  return [x.getFullYear(), x.getMonth() + 1, x.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

/** Envio a um terceiro: pela operação externa de uma ordem (peças e material) ou avulso (só material) */
export const Nova: React.FC<{ onVoltar: () => void; onPronta: (numero: number) => void }> = ({ onVoltar, onPronta }) => {
  const [f, setF] = useState<Registro>({ tipo: 'op', finalidade: 'industrializacao' });
  const [operacoes, setOperacoes] = useState<Registro[] | null>(null);
  const [d, setD] = useState<Registro | null>(null);
  const [itens, setItens] = useState<Registro[]>([]);
  const [outros, setOutros] = useState(false);
  const [pesquisa, setPesquisa] = useState<'fornecedores' | 'produtos' | null>(null);
  const [remover, setRemover] = useState<Registro | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => void api('/api/remessas/operacoes').then(setOperacoes).catch((e) => setErro(e.message)), []);
  // O tipo já vem preenchido: o foco começa no campo seguinte
  useEffect(() => document.querySelectorAll<HTMLElement>('form select, form .campo-botao')[1]?.focus(), [f.tipo]);

  const avulsa = f.tipo === 'avulsa';
  const operacao = operacoes?.find((o) => o.id === f.of_operacao_id);
  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const mudaItem = (k: unknown, p: Registro) => setItens((l) => l.map((x) => (x.chave === k ? { ...x, ...p } : x)));
  const escolher = async (id: number | null) => {
    const o = operacoes?.find((x) => x.id === id);
    muda({ of_operacao_id: id, pessoa_id: o?.pessoa_id ?? null, pessoa: o?.pessoa ?? '', previsao_retorno: '' });
    setD(null);
    setItens([]);
    if (!id) return;
    setCarregando(true);
    try {
      const x = await api(`/api/remessas/operacoes/${id}`);
      setD({ ...x, pecas: x.pecas.map((p: Registro) => ({ ...p, quantidade: p.pode || '' })) });
      setItens(x.materiais.map((m: Registro) => comSugestao(m, m.da_operacao ? m.falta : 0)));
      muda({ previsao_retorno: daquiA(x.prazo) });
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  };
  const incluir = async (id: number) => {
    setPesquisa(null);
    if (itens.some((i) => i.produto_id === id && !i.variantes.length)) return setErro('Este produto já está na remessa.');
    try {
      const [detalhe, l] = await Promise.all([api(`/api/itens/detalhe?ids=${id}`), api(`/api/remessas/lotes/${id}`)]);
      const p = detalhe[id];
      const variantes = p.variantes.filter((v: any) => Number(v.ativo));
      const novo = { chave: `${id}-${Date.now()}`, produto_id: id, variante_id: null, sku: p.sku, produto: p.nome, unidade: p.unidade, exige_lote: l.exige_lote, variantes, todos: l.lotes, lotes: variantes.length ? [] : l.lotes };
      setItens((x) => [...x, comSugestao(novo, 0)]);
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const escolherVariante = (i: Registro, v: number | null) => {
    if (v && itens.some((x) => x !== i && x.produto_id === i.produto_id && x.variante_id === v)) return setErro('Esta variante já está na remessa.');
    mudaItem(i.chave, comSugestao({ ...i, variante_id: v, lotes: v ? i.todos.filter((l: Registro) => l.variante === v) : [] }, 0));
  };
  const salvar = async () => {
    setSalvando(true);
    try {
      const materiais = itens.flatMap((i) => i.lotes.filter((l: Registro) => Number(l.quantidade)).map((l: Registro) => ({ produto_id: i.produto_id, variante_id: i.variante_id, lote_id: l.lote_id, localizacao_id: l.localizacao_id, lote_lido: l.lote_lido, quantidade: l.quantidade })));
      const pecas = (d?.pecas ?? []).map((p: Registro) => ({ variante_id: p.variante_id, quantidade: p.quantidade }));
      const { pessoa_id, finalidade, observacoes } = f;
      onPronta((await api('/api/remessas', 'POST', { of_operacao_id: avulsa ? null : f.of_operacao_id, visto: d?.visto, pessoa_id, finalidade, observacoes, previsao_retorno: f.previsao_retorno || null, pecas, materiais })).numero);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <>
      <TelaCheia larga rodape="Nova remessa • o material vai para a localização de terceiros e continua no estoque" onVoltar={onVoltar} salvando={salvando || carregando} onSubmit={salvar} rotuloPrincipal="Enviar" iconePrincipal={<Send className="w-4 h-4" />}>
        <div className="max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Para"><Opcoes valor={f.tipo} onMuda={(tipo) => (setF({ tipo, finalidade: tipo === 'op' ? 'industrializacao' : 'conserto' }), setD(null), setItens([]))} opcoes={{ op: 'Operação externa', avulsa: 'Avulsa (sem ordem)' }} /></Campo>
            {!avulsa && (
              <Campo rotulo="Operação" span={3} dica={operacoes && !operacoes.length ? 'Nenhuma ordem liberada tem operação externa em aberto' : undefined}>
                <Escolha obrigatorio valor={f.of_operacao_id} onMuda={escolher} vazio="Escolha…" opcoes={operacoes ?? []} rotulo={(o) => `OP ${o.op} — ${o.operacao} — ${o.produto}${o.variante ? ` — ${o.variante}` : ''}`} />
              </Campo>
            )}
            <Campo rotulo="Terceiro" span={avulsa ? 3 : 2}><CampoPesquisa obrigatorio texto={f.pessoa} vazio="Escolher o terceiro…" onAbrir={() => setPesquisa('fornecedores')} /></Campo>
            <Campo rotulo="Finalidade"><Opcoes valor={f.finalidade} onMuda={(finalidade) => muda({ finalidade })} opcoes={FINALIDADES} /></Campo>
            <Campo rotulo="Previsão de retorno"><DateField value={f.previsao_retorno ?? ''} onChange={(previsao_retorno) => muda({ previsao_retorno })} /></Campo>
            <Campo rotulo="Observações" span={avulsa ? 2 : 4}><Texto max={2000} valor={f.observacoes} onMuda={(observacoes) => muda({ observacoes })} /></Campo>
          </GradeCampos>
        </div>
        {carregando && <Loader2 className="w-5 h-5 animate-spin text-stone-400" />}
        {d?.primeira && <p className="text-xs text-stone-500 dark:text-stone-400">É a primeira operação da ordem: só vai o material, e as peças entram no retorno.</p>}
        {d && d.pecas.length > 0 && (
          <section className="max-w-5xl">
            <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Peças em produção</h3>
            <table className="planilha solta mt-1 w-full text-xs">
              <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800"><th className={TH}>Peça</th><th className={`${TH} text-right w-40`}>Pode enviar</th><th className={`${TH} text-right w-40`}>Enviar</th></tr></thead>
              <tbody>
                {d.pecas.map((p: Registro) => (
                  <tr key={p.variante_id ?? 0} className="border-b border-stone-100 dark:border-stone-800/60">
                    <td className="px-2 py-1.5">{operacao?.produto}{p.variante ? ` — ${p.variante}` : ''}</td>
                    <td className="px-2 text-right tabular-nums">{qtd(p.pode)}</td>
                    <td className="px-2"><NumberField scale={4} disabled={!p.pode} value={p.quantidade} onChange={(quantidade) => setD({ ...d, pecas: d.pecas.map((x: Registro) => (x === p ? { ...x, quantidade } : x)) })} className={INPUT_CLASS} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {avulsa && (
          <button type="button" onClick={() => setPesquisa('produtos')} className="flex items-center gap-1.5 w-fit px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Incluir produto
          </button>
        )}
        {itens.filter((i) => avulsa || outros || i.da_operacao).map((i) => (
          <LotesDoMaterial key={i.chave} i={i} livre verbo="Enviando" coluna="Enviar" semSaldo={i.variantes?.length && !i.variante_id ? 'Escolha a variante.' : 'Sem saldo disponível na filial.'} onErro={setErro} onMuda={(lotes) => mudaItem(i.chave, { lotes })}
            direita={avulsa && (
              <>
                {i.variantes.length > 0 && <div className="w-48"><Escolha obrigatorio valor={i.variante_id} vazio="Variante…" opcoes={i.variantes} onMuda={(v) => escolherVariante(i, v)} /></div>}
                <button type="button" title="Remover" aria-label="Remover" onClick={() => setRemover(i)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>
              </>
            )} />
        ))}
        {!avulsa && itens.some((i) => !i.da_operacao) && (
          // Esconder limpa o que foi digitado neles: nada vai sem aparecer na tela
          <Toggle checked={outros} label="Mostrar os materiais das outras operações da ordem" onChange={(v) => (setOutros(v), v || setItens((l) => l.map((i) => (i.da_operacao ? i : comSugestao(i, 0)))))} />
        )}
      </TelaCheia>
      {pesquisa === 'fornecedores' && <PesquisaCatalogo tipo="fornecedores" titulo="Terceiro" onFechar={() => setPesquisa(null)} onEscolher={(l) => (muda({ pessoa_id: l.id, pessoa: l.nome }), setPesquisa(null))} />}
      {pesquisa === 'produtos' && <PesquisaCatalogo tipo="produtos" titulo="Produto da remessa" filtros="servico=0" onFechar={() => setPesquisa(null)} onEscolher={(l) => void incluir(Number(l.id))} />}
      {remover && <ConfirmDialog titulo="Remover item" mensagem={`Remover “${remover.produto}” da remessa?`} confirmar="Remover" onCancelar={() => setRemover(null)} onConfirmar={() => (setItens(itens.filter((x) => x.chave !== remover.chave)), setRemover(null))} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
