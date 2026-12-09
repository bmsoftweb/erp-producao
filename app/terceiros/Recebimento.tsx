import React, { useEffect, useState } from 'react';
import { PackagePlus, Plus, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, Texto, type Registro } from '@/components/Cadastro';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { api, hojeIso, moeda } from '@/lib/api';
import { FINALIDADES } from './Nova';

const TH = 'py-1.5 px-2 font-semibold';

/** Material que o cliente mandou para industrializarmos: não entra no nosso estoque */
export const Recebimento: React.FC<{ onVoltar: () => void; onPronto: (numero: number) => void }> = ({ onVoltar, onPronto }) => {
  const [f, setF] = useState<Registro>({ finalidade: 'industrializacao', data: hojeIso(), chave: '' });
  const [itens, setItens] = useState<Registro[]>([]);
  const [pesquisa, setPesquisa] = useState<'clientes' | 'produtos' | null>(null);
  const [remover, setRemover] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => document.querySelector<HTMLElement>('form .campo-botao')?.focus(), []);

  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const mudaItem = (k: unknown, p: Registro) => setItens((l) => l.map((x) => (x.chave === k ? { ...x, ...p } : x)));
  const incluir = async (id: number) => {
    setPesquisa(null);
    try {
      const p = (await api(`/api/itens/detalhe?ids=${id}`))[id];
      setItens((l) => [...l, { chave: `${id}-${Date.now()}`, produto_id: id, sku: p.sku, produto: p.nome, unidade: p.unidade, variantes: p.variantes.filter((v: any) => Number(v.ativo)), variante_id: null, lote: '', quantidade: '', valor_unitario: '' }]);
      // O foco vai para a quantidade da linha nova
      setTimeout(() => [...document.querySelectorAll<HTMLElement>('form tbody tr:last-child input')].at(-2)?.focus());
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const salvar = async () => {
    setSalvando(true);
    try {
      const { pessoa_id, finalidade, data, previsao_retorno, chave, observacoes } = f;
      onPronto((await api('/api/recebimentos', 'POST', {
        pessoa_id, finalidade, data, previsao_retorno: previsao_retorno || null, chave, observacoes,
        itens: itens.map(({ produto_id, variante_id, lote, quantidade, valor_unitario }) => ({ produto_id, variante_id, lote, quantidade, valor_unitario })),
      })).numero);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const total = itens.reduce((t, i) => t + Number(i.quantidade || 0) * Number(i.valor_unitario || 0), 0);

  return (
    <>
      <TelaCheia larga rodape="Novo recebimento • o material é do cliente: não entra no estoque nem no custo médio" onVoltar={onVoltar} salvando={salvando} onSubmit={salvar} rotuloPrincipal="Receber" iconePrincipal={<PackagePlus className="w-4 h-4" />}>
        <div className="max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Cliente" span={3}><CampoPesquisa obrigatorio texto={f.pessoa} vazio="Escolher o cliente…" onAbrir={() => setPesquisa('clientes')} /></Campo>
            <Campo rotulo="Finalidade"><Opcoes valor={f.finalidade} onMuda={(finalidade) => muda({ finalidade })} opcoes={FINALIDADES} /></Campo>
            <Campo rotulo="Data de entrada"><DateField value={f.data} onChange={(data) => muda({ data })} /></Campo>
            <Campo rotulo="Previsão de devolução"><DateField value={f.previsao_retorno ?? ''} onChange={(previsao_retorno) => muda({ previsao_retorno })} /></Campo>
            <Campo rotulo="Chave da nota do cliente" span={2}><input inputMode="numeric" value={f.chave} onFocus={(e) => e.target.select()} onChange={(e) => muda({ chave: e.target.value.replace(/\D/g, '').slice(0, 44) })} placeholder="44 dígitos" className={INPUT_CLASS} /></Campo>
            <Campo rotulo="Observações" span={4}><Texto max={2000} valor={f.observacoes} onMuda={(observacoes) => muda({ observacoes })} /></Campo>
          </GradeCampos>
        </div>
        <section className="max-w-6xl">
          <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Material recebido</h3>
          {itens.length > 0 && (
            <table className="planilha solta mt-1 w-full text-xs">
              <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
                <th className={TH}>Produto</th><th className={`${TH} w-48`}>Variante</th><th className={`${TH} w-36`}>Lote do cliente</th><th className={`${TH} text-right w-32`}>Quantidade</th><th className={`${TH} text-right w-32`}>Valor unit. (R$)</th><th className={`${TH} text-right w-28`}>Total (R$)</th><th className="w-8" />
              </tr></thead>
              <tbody>
                {itens.map((i) => (
                  <tr key={i.chave} className="border-b border-stone-100 dark:border-stone-800/60">
                    <td className="px-2 py-1.5">{i.sku} — {i.produto} <span className="text-stone-400">({i.unidade})</span></td>
                    <td className="livre px-2">{i.variantes.length > 0 && <Escolha obrigatorio valor={i.variante_id} vazio="Variante…" opcoes={i.variantes} onMuda={(variante_id) => mudaItem(i.chave, { variante_id })} />}</td>
                    <td className="px-2"><input aria-label={`Lote de ${i.produto}`} value={i.lote} maxLength={80} onFocus={(e) => e.target.select()} onChange={(e) => mudaItem(i.chave, { lote: e.target.value })} className={INPUT_CLASS} /></td>
                    <td className="px-2"><NumberField scale={4} value={i.quantidade} onChange={(quantidade) => mudaItem(i.chave, { quantidade })} className={INPUT_CLASS} /></td>
                    <td className="px-2"><NumberField scale={4} value={i.valor_unitario} onChange={(valor_unitario) => mudaItem(i.chave, { valor_unitario })} className={INPUT_CLASS} /></td>
                    <td className="px-2 text-right tabular-nums">{moeda(Number(i.quantidade || 0) * Number(i.valor_unitario || 0))}</td>
                    <td className="px-1"><button type="button" title="Remover" aria-label="Remover" onClick={() => setRemover(i)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={5} className="px-2 py-1.5 text-right font-semibold">Total</td><td className="px-2 text-right tabular-nums font-semibold">{moeda(total)}</td><td /></tr></tfoot>
            </table>
          )}
          <button type="button" onClick={() => setPesquisa('produtos')} className="mt-2 flex items-center gap-1.5 w-fit px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Incluir produto
          </button>
          <p className="mt-2 text-[11px] text-stone-500 dark:text-stone-400">O valor é o da nota do cliente, só para informação: o material não entra no custo da ordem. Sem lote, fica o lote "0".</p>
        </section>
      </TelaCheia>
      {pesquisa === 'clientes' && <PesquisaCatalogo tipo="clientes" titulo="Cliente" onFechar={() => setPesquisa(null)} onEscolher={(l) => (muda({ pessoa_id: l.id, pessoa: l.nome }), setPesquisa(null))} />}
      {pesquisa === 'produtos' && <PesquisaCatalogo tipo="produtos" titulo="Material do cliente" filtros="servico=0" onFechar={() => setPesquisa(null)} onEscolher={(l) => void incluir(Number(l.id))} />}
      {remover && <ConfirmDialog titulo="Remover item" mensagem={`Remover “${remover.produto}” do recebimento?`} confirmar="Remover" onCancelar={() => setRemover(null)} onConfirmar={() => (setItens(itens.filter((x) => x.chave !== remover.chave)), setRemover(null))} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
