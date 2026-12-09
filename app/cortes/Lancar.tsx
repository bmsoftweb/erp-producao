import React, { useEffect, useState } from 'react';
import { Loader2, Scissors } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, qtd } from '@/lib/api';
import { q4 } from '@/lib/estoque';

const TH = 'py-1.5 px-2 font-semibold';
const n = (v: unknown) => Number(v || 0);

/** Lançamento do corte: o consumo real de cada enfesto (vem preenchido com o previsto) e a ponta que sobrou no rolo */
export const Lancar: React.FC<{ id: number; onVoltar: () => void; onPronto: (r: { baixado: number }) => void }> = ({ id, onVoltar, onPronto }) => {
  const [d, setD] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api(`/api/cortes/${id}`)
      .then((x) => setD({ ...x, enfestos: x.enfestos.map((e: Registro) => ({ ...e, consumo_real: e.consumo_real ?? e.consumo_previsto, ponta_retalho: e.ponta_retalho ?? '' })) }))
      .catch((e) => setErro(e.message));
  }, [id]);
  useEffect(() => document.querySelector<HTMLElement>('form table input')?.focus(), [!d]);

  const muda = (k: number, p: Registro) => setD({ ...d!, enfestos: d!.enfestos.map((x: Registro, j: number) => (j === k ? { ...x, ...p } : x)) });
  const salvar = async () => {
    setSalvando(true);
    try {
      onPronto(await api(`/api/cortes/${id}/lancar`, 'POST', { versao: d!.g.versao, enfestos: d!.enfestos.map(({ id: e, consumo_real, ponta_retalho }: Registro) => ({ id: e, consumo_real, ponta_retalho })) }));
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const unidade = (e: Registro) => e.unidade;

  return (
    <>
      <TelaCheia larga rodape="Lançar o corte • o tecido sai do estoque agora, repartido entre as OPs" onVoltar={onVoltar} rotuloVoltar="Voltar" salvando={salvando || !d} onSubmit={salvar} rotuloPrincipal="Lançar o corte" iconePrincipal={<Scissors className="w-4 h-4" />}>
        {!d ? <Loader2 className="w-5 h-5 animate-spin text-stone-400" /> : (
          <>
            <ResumoRegistro titulo={`Lançar a ordem de corte ${d.g.numero}`} nome={d.g.descricao || d.g.tecidos} descricao={d.g.ops ? `OPs ${d.g.ops}` : undefined} />
            <section className="max-w-6xl">
              <table className="planilha solta w-full text-xs">
                <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
                  <th className={`${TH} w-8`}>#</th><th className={TH}>Tecido</th><th className={`${TH} w-40`}>Rolo</th><th className={`${TH} text-right w-28`}>Previsto</th><th className={`${TH} text-right w-32`}>Consumo real</th><th className={`${TH} text-right w-32`}>Ponta (retalho)</th><th className={`${TH} text-right w-28`}>Diferença</th>
                </tr></thead>
                <tbody>
                  {d.enfestos.map((e: Registro, k: number) => (
                    <tr key={e.id} className="border-b border-stone-100 dark:border-stone-800/60">
                      <td className="px-2 py-1.5 text-right tabular-nums">{e.sequencia}</td>
                      <td className="px-2">{e.sku} — {e.produto}{e.variante ? ` — ${e.variante}` : ''}</td>
                      <td className="px-2">{e.numero_lote ?? 'O que vence antes'}</td>
                      <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(e.consumo_previsto)} {unidade(e)}</td>
                      <td className="px-2"><NumberField scale={4} value={e.consumo_real} onChange={(consumo_real) => muda(k, { consumo_real })} className={INPUT_CLASS} /></td>
                      <td className="px-2"><NumberField scale={4} value={e.ponta_retalho} onChange={(ponta_retalho) => muda(k, { ponta_retalho })} className={INPUT_CLASS} /></td>
                      <td className="px-2 text-right tabular-nums">{qtd(q4(n(e.consumo_real) - n(e.consumo_previsto)))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-stone-500 dark:text-stone-400">
                O consumo real de cada tecido é repartido entre as OPs pelo previsto delas; o que já saiu por requisição conta e não sai de novo. A ponta fica no rolo: só é anotada.
              </p>
            </section>
          </>
        )}
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
