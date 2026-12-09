import React, { useEffect, useState } from 'react';
import { Loader2, Undo2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, dataBr, qtd } from '@/lib/api';
import { q4 } from '@/lib/estoque';

const TH = 'py-1.5 px-2 font-semibold';
const TR = 'text-left text-stone-500 border-b border-stone-200 dark:border-stone-800';
const n = (v: unknown) => Number(v || 0);
const comVariante = (x: Registro) => `${x.sku} — ${x.produto}${x.variante ? ` — ${x.variante}` : ''}`;

/** Devolução ao cliente, total ou parcial: o produto pronto e o material que sobrou. Ainda sem nota fiscal */
export const Devolucao: React.FC<{ id: number; onVoltar: () => void; onPronto: (r: { status: string }) => void }> = ({ id, onVoltar, onPronto }) => {
  const [d, setD] = useState<Registro | null>(null);
  const [valor, setValor] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api(`/api/recebimentos/${id}/devolucao`)
      .then((x) => setD({ ...x, prontos: x.prontos.map((p: Registro) => ({ ...p, quantidade: p.pronto })), materiais: x.materiais.map((i: Registro) => ({ ...i, voltou: '', perda: '' })) }))
      .catch((e) => setErro(e.message));
  }, [id]);
  useEffect(() => document.querySelector<HTMLElement>('form table input')?.focus(), [!d]);

  const muda = (lista: 'prontos' | 'materiais', k: number, p: Registro) => setD({ ...d!, [lista]: d![lista].map((x: Registro, j: number) => (j === k ? { ...x, ...p } : x)) });
  const salvar = async () => {
    setSalvando(true);
    try {
      onPronto(await api(`/api/recebimentos/${id}/devolucao`, 'POST', {
        visto: d!.visto, valor_servico: valor,
        produtos: d!.prontos.map(({ chave, quantidade }: Registro) => ({ chave, quantidade })),
        materiais: d!.materiais.map(({ id: item_id, voltou, perda }: Registro) => ({ item_id, voltou, perda })),
      }));
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const vermelho = (v: number) => <span className={v < 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{qtd(v)}</span>;
  const r = d?.r;

  return (
    <>
      <TelaCheia larga rodape="Devolução ao cliente • o que não for informado continua conosco" onVoltar={onVoltar} salvando={salvando || !d} onSubmit={salvar} rotuloPrincipal="Devolver" iconePrincipal={<Undo2 className="w-4 h-4" />}>
        {!d ? <Loader2 className="w-5 h-5 animate-spin text-stone-400" /> : (
          <>
            <ResumoRegistro titulo={`Devolver ao cliente — recebimento ${r.numero}`} nome={r.pessoa} descricao={`recebido em ${dataBr(r.data_envio)}`} />
            <section className="max-w-6xl">
              <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Produto pronto</h3>
              {!d.prontos.length ? <p className="mt-1 text-xs text-stone-500">Nada pronto para devolver ainda.</p> : (
                <table className="planilha solta mt-1 w-full text-xs">
                  <thead><tr className={TR}><th className={TH}>Produto</th><th className={`${TH} text-right w-32`}>Pronto</th><th className={`${TH} text-right w-32`}>Devolver</th><th className={`${TH} text-right w-32`}>Resta</th></tr></thead>
                  <tbody>
                    {d.prontos.map((p: Registro, k: number) => (
                      <tr key={p.chave} className="border-b border-stone-100 dark:border-stone-800/60">
                        <td className="px-2 py-1.5">{comVariante(p)}</td>
                        <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(p.pronto)} {p.unidade}</td>
                        <td className="px-2"><NumberField scale={4} value={p.quantidade} onChange={(quantidade) => muda('prontos', k, { quantidade })} className={INPUT_CLASS} /></td>
                        <td className="px-2 text-right tabular-nums">{vermelho(q4(n(p.pronto) - n(p.quantidade)))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            {d.materiais.length > 0 && (
              <section className="max-w-6xl">
                <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Material do cliente que não foi usado</h3>
                <table className="planilha solta mt-1 w-full text-xs">
                  <thead><tr className={TR}>
                    <th className={TH}>Material</th><th className={`${TH} w-32`}>Lote</th><th className={`${TH} text-right w-32`}>Conosco</th><th className={`${TH} text-right w-36`}>Fora das ordens</th><th className={`${TH} text-right w-32`}>Devolver</th><th className={`${TH} text-right w-32`}>Perda</th><th className={`${TH} text-right w-32`}>Resta livre</th>
                  </tr></thead>
                  <tbody>
                    {d.materiais.map((i: Registro, k: number) => (
                      <tr key={i.id} className="border-b border-stone-100 dark:border-stone-800/60">
                        <td className="px-2 py-1.5">{comVariante(i)}</td>
                        <td className="px-2">{i.numero_lote === '0' ? '' : i.numero_lote}</td>
                        <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(i.saldo)} {i.unidade}</td>
                        <td className="px-2 text-right tabular-nums">{qtd(i.livre)}</td>
                        {(['voltou', 'perda'] as const).map((c) => <td key={c} className="px-2"><NumberField scale={4} value={i[c]} onChange={(v) => muda('materiais', k, { [c]: v })} className={INPUT_CLASS} /></td>)}
                        <td className="px-2 text-right tabular-nums">{vermelho(q4(n(i.livre) - n(i.voltou) - n(i.perda)))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">O que as ordens em andamento ainda vão usar não pode ser devolvido: conclua ou cancele a ordem antes.</p>
              </section>
            )}
            <div className="max-w-6xl">
              <GradeCampos>
                <Campo rotulo="Valor da industrialização (R$)" dica="O serviço cobrado do cliente nesta devolução"><NumberField scale={2} value={valor} onChange={setValor} className={INPUT_CLASS} /></Campo>
              </GradeCampos>
            </div>
          </>
        )}
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
