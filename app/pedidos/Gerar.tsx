import React, { useState } from 'react';
import { Factory, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Opcoes, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';

const TH = 'py-2 px-2 font-semibold';
const MODOS: Record<string, string> = { item: 'Uma OP por item (sob encomenda)', produto: 'Uma OP por produto, juntando pedidos', grade: 'Uma OP por produto, com a grade somada' };
/** Igual ao CHAVE do server/pedidos.ts */
const CHAVE: Record<string, (i: Registro) => unknown> = { item: (i) => i.id, produto: (i) => `${i.produto_id}|${i.variante_id ?? 0}`, grade: (i) => i.produto_id };

/** Confere as quantidades e gera as OPs dos itens marcados */
export const Gerar: React.FC<{ itens: Registro[]; onVoltar: () => void; onPronta: (numeros: number[]) => void }> = ({ itens, onVoltar, onPronta }) => {
  const { perfis } = useContexto();
  const [linhas, setLinhas] = useState<Registro[]>(itens.map((i) => ({ ...i, quantidade: i.falta })));
  const [f, setF] = useState<Registro>({ modo: perfis.usa_grade && itens.some((i) => i.variante_id) ? 'grade' : 'item', prioridade: 5, entrega_prevista: null });
  const [remover, setRemover] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const ordens = new Set(linhas.map(CHAVE[f.modo])).size;

  const gerar = async () => {
    setSalvando(true);
    try {
      const feitas = await api('/api/pedidos/gerar', 'POST', { ...f, itens: linhas.map(({ id, quantidade, falta }) => ({ id, quantidade, falta })) });
      onPronta(feitas.map((x: any) => x.numero));
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <>
      <TelaCheia larga rodape={`${linhas.length} ${linhas.length === 1 ? 'item' : 'itens'} • ${ordens} ${ordens === 1 ? 'ordem planejada' : 'ordens planejadas'}`} onVoltar={onVoltar} salvando={salvando} onSubmit={gerar} rotuloPrincipal={ordens === 1 ? 'Gerar a OP' : `Gerar ${ordens} OPs`} iconePrincipal={<Factory className="w-4 h-4" />}>
        <div className="max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Como gerar" span={2}><Opcoes valor={f.modo} onMuda={(modo) => muda({ modo })} opcoes={MODOS} /></Campo>
            <Campo rotulo="Entrega prevista" dica="O pedido não tem data de entrega: informe a combinada"><DateField value={f.entrega_prevista ?? ''} onChange={(v) => muda({ entrega_prevista: v || null })} /></Campo>
            <Campo rotulo="Prioridade" dica="1 é a mais urgente, 9 a menos"><NumberField required value={f.prioridade} onChange={(prioridade) => muda({ prioridade })} className={INPUT_CLASS} /></Campo>
          </GradeCampos>
        </div>
        <div className="overflow-x-auto max-w-6xl">
          <table className="planilha solta w-full text-xs">
            <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
              <th className={`${TH} text-right`}>Pedido</th><th className={TH}>Cliente</th><th className={TH}>Produto</th><th className={`${TH} text-right`}>Falta produzir</th><th className={`${TH} text-right`}>Livre no estoque</th><th className={`${TH} w-40 text-right`}>Produzir</th><th className="w-10" />
            </tr></thead>
            <tbody>
              {linhas.map((i) => (
                <tr key={i.id} className="border-b border-stone-100 dark:border-stone-800/60">
                  <td className="px-2 text-right tabular-nums">{i.pedido}</td>
                  <td className="px-2">{i.cliente}</td>
                  <td className="px-2 py-1.5">{i.sku} — {i.produto}{i.variante ? ` — ${i.variante}` : ''}</td>
                  <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(i.falta)} {i.unidade}</td>
                  <td className="px-2 text-right tabular-nums">{qtd(i.livre)}</td>
                  <td className="px-2">
                    <NumberField required scale={4} value={i.quantidade} onChange={(quantidade) => setLinhas((l) => l.map((x) => (x.id === i.id ? { ...x, quantidade } : x)))} className={INPUT_CLASS} />
                    {Number(i.quantidade) > i.falta && <p className="px-3 pb-1 text-[11px] text-right text-amber-700 dark:text-amber-400">{qtd(Number(i.quantidade) - i.falta)} para estoque</p>}
                  </td>
                  <td className="text-center"><button type="button" title="Remover" aria-label="Remover" disabled={linhas.length < 2} onClick={() => setRemover(i)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer disabled:opacity-30 disabled:cursor-default"><Trash2 className="w-4 h-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-stone-500 max-w-6xl">O que ficar pronto é reservado para estes pedidos, o mais antigo primeiro.</p>
      </TelaCheia>
      {remover && <ConfirmDialog titulo="Remover item" mensagem={`Deixar “${remover.produto}” do pedido ${remover.pedido} fora desta geração?`} confirmar="Remover" onCancelar={() => setRemover(null)} onConfirmar={() => (setLinhas(linhas.filter((x) => x.id !== remover.id)), setRemover(null))} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
