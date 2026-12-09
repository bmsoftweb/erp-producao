import React, { useEffect, useState } from 'react';
import { Plus, Send, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, Texto, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { api, qtd } from '@/lib/api';

const TH = 'py-2 px-2 font-semibold';
const ATIVAS = ['liberada', 'em_producao', 'pausada'];

/** Requisição nova: do que falta pedir de uma ordem, ou avulsa (sem ordem) */
export const Nova: React.FC<{ onVoltar: () => void; onPronta: (numeros: number[]) => void }> = ({ onVoltar, onPronta }) => {
  const [f, setF] = useState<Registro>({ tipo: 'requisicao', prioridade: 5 });
  const [itens, setItens] = useState<Registro[]>([]);
  const [apoio, setApoio] = useState<Record<string, Registro[]>>({ ops: [], departamentos: [], almoxarifados: [], motivos: [] });
  const [pesquisa, setPesquisa] = useState(false);
  const [remover, setRemover] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    Promise.all(Object.keys(apoio).map(async (n) => [n, await api(`/api/${n}`)])).then((l) => setApoio(Object.fromEntries(l))).catch((e) => setErro(e.message));
  }, []);

  // O tipo já vem preenchido: o foco começa no campo seguinte
  useEffect(() => document.querySelectorAll<HTMLElement>('form select')[1]?.focus(), [f.tipo]);

  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const mudaItem = (i: number, p: Registro) => setItens((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const avulsa = f.tipo === 'avulsa';
  const escolherOp = async (op_id: number | null) => {
    muda({ op_id });
    setItens([]);
    if (!op_id) return;
    try {
      setItens((await api(`/api/ops/${op_id}/a-requisitar`)).map((m: any) => ({ ...m, op_material_id: m.id, quantidade: m.falta })));
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const acima = (m: Registro) => Number(m.quantidade) > 0 && Number(m.quantidade_requisitada) + Number(m.quantidade) > m.limite + 1e-6;
  const salvar = async () => {
    setSalvando(true);
    try {
      const feitas = await api('/api/requisicoes', 'POST', { ...f, itens: itens.map(({ op_material_id, produto_id, variante_id, quantidade, motivo_id }) => ({ op_material_id, produto_id, variante_id, quantidade, motivo_id })) });
      onPronta(feitas.map((x: any) => x.numero));
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <>
      <TelaCheia larga rodape="Nova requisição" onVoltar={onVoltar} salvando={salvando} onSubmit={salvar} rotuloPrincipal="Requisitar" iconePrincipal={<Send className="w-4 h-4" />}>
        <div className="max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Para"><Opcoes valor={f.tipo} onMuda={(tipo) => (setF({ tipo, prioridade: 5 }), setItens([]))} opcoes={{ requisicao: 'Ordem de produção', avulsa: 'Avulsa (sem ordem)' }} /></Campo>
            {avulsa ? (
              <>
                <Campo rotulo="Departamento" dica="Quem vai usar o material"><Escolha obrigatorio valor={f.departamento_id} onMuda={(departamento_id) => muda({ departamento_id })} vazio="Escolha…" opcoes={apoio.departamentos} /></Campo>
                <Campo rotulo="Almoxarifado"><Escolha obrigatorio valor={f.almoxarifado_id} onMuda={(almoxarifado_id) => muda({ almoxarifado_id })} vazio="Escolha…" opcoes={apoio.almoxarifados} /></Campo>
                <Campo rotulo="Prioridade" dica="1 é a mais urgente, 9 a menos"><NumberField required value={f.prioridade} onChange={(prioridade) => muda({ prioridade })} className={INPUT_CLASS} /></Campo>
                <Campo rotulo="Necessário em"><DateField value={f.data_necessidade ?? ''} onChange={(v) => muda({ data_necessidade: v || null })} /></Campo>
              </>
            ) : (
              <Campo rotulo="Ordem de produção" span={3}>
                <Escolha obrigatorio valor={f.op_id} onMuda={escolherOp} vazio="Escolha…" opcoes={apoio.ops.filter((o) => ATIVAS.includes(o.status)).map((o) => ({ ...o, ativo: 1 }))} rotulo={(o) => `OP ${o.numero} — ${o.produto}${o.variante ? ` — ${o.variante}` : ''} (${qtd(o.quantidade_planejada)} ${o.unidade})`} />
              </Campo>
            )}
            <Campo rotulo="Observação" span={avulsa ? 3 : 4}><Texto max={255} valor={f.observacao} onMuda={(observacao) => muda({ observacao })} /></Campo>
          </GradeCampos>
        </div>

        {avulsa && (
          <button type="button" onClick={() => setPesquisa(true)} className="flex items-center gap-1.5 w-fit px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Incluir produto
          </button>
        )}
        {f.op_id && !itens.length && <p className="text-xs text-stone-500">A ordem não tem material que saia por requisição.</p>}
        {itens.length > 0 && (
          <div className="overflow-x-auto max-w-6xl">
            <table className="planilha solta w-full text-xs">
              <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
                {!avulsa && <th className={`${TH} text-right`}>OF</th>}
                <th className={TH}>Material</th>
                {avulsa ? <th className={`${TH} w-48`}>Variante</th> : <><th className={TH}>Setor</th><th className={`${TH} text-right`}>Previsto</th><th className={`${TH} text-right`}>Já pedido</th></>}
                <th className={`${TH} w-40 text-right`}>Pedir</th>
                {avulsa ? <th className="w-10" /> : <th className={`${TH} w-56`}>Motivo</th>}
              </tr></thead>
              <tbody>
                {itens.map((m, i) => (
                  <tr key={m.op_material_id ?? `${m.produto_id}-${i}`} className="border-b border-stone-100 dark:border-stone-800/60">
                    {!avulsa && <td className="px-2 text-right tabular-nums">{m.of_sequencia}</td>}
                    <td className="px-2 py-1.5">{m.sku} — {m.produto}{!avulsa && m.variante ? ` — ${m.variante}` : ''}</td>
                    {avulsa ? (
                      <td className="px-2">{m.variantes.length > 0 && <Escolha obrigatorio valor={m.variante_id} onMuda={(variante_id) => mudaItem(i, { variante_id })} vazio="Escolha…" opcoes={m.variantes} />}</td>
                    ) : (
                      <><td className="px-2">{m.departamento}</td><td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(m.quantidade_prevista)} {m.unidade}</td><td className="px-2 text-right tabular-nums">{qtd(m.quantidade_requisitada)}</td></>
                    )}
                    <td className="px-2"><NumberField required={avulsa} scale={4} value={m.quantidade} onChange={(quantidade) => mudaItem(i, { quantidade })} className={INPUT_CLASS} /></td>
                    {avulsa ? (
                      <td className="text-center"><button type="button" title="Remover" aria-label="Remover" onClick={() => setRemover(i)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button></td>
                    ) : (
                      <td className="px-2">{acima(m) && <Escolha obrigatorio valor={m.motivo_id} onMuda={(motivo_id) => mudaItem(i, { motivo_id })} vazio="Acima do previsto: escolha…" opcoes={apoio.motivos.filter((x) => x.tipo === 'consumo')} rotulo={(x) => x.descricao} />}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TelaCheia>
      {pesquisa && (
        <PesquisaCatalogo tipo="produtos" titulo="Produto da requisição" filtros="servico=0" onFechar={() => setPesquisa(false)}
          onEscolher={async (l) => {
            setPesquisa(false);
            try {
              const p = (await api(`/api/itens/detalhe?ids=${l.id}`))[l.id];
              setItens((x) => [...x, { produto_id: p.id, sku: p.sku, produto: `${p.nome} (${p.unidade})`, variantes: p.variantes.filter((v: any) => Number(v.ativo)), variante_id: null, quantidade: '' }]);
            } catch (e: any) {
              setErro(e.message);
            }
          }} />
      )}
      {remover !== null && <ConfirmDialog titulo="Remover item" mensagem={`Remover “${itens[remover].produto}” da requisição?`} confirmar="Remover" onCancelar={() => setRemover(null)} onConfirmar={() => (setItens(itens.filter((_, j) => j !== remover)), setRemover(null))} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
