import React, { useEffect, useState } from 'react';
import { Loader2, PackageCheck } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { centavos, q4 } from '@/lib/estoque';
import { usadoPara } from '@/lib/remessas';

const TH = 'py-1.5 px-2 font-semibold';
const TR = 'text-left text-stone-500 border-b border-stone-200 dark:border-stone-800';
const n = (v: unknown) => Number(v || 0);

/** Retorno do terceiro, total ou parcial. O usado e o valor do serviço acompanham as peças até serem digitados */
export const Retorno: React.FC<{ id: number; onVoltar: () => void; onPronto: (r: { status: string; aviso: string }) => void }> = ({ id, onVoltar, onPronto }) => {
  const [d, setD] = useState<Registro | null>(null);
  const [f, setF] = useState<Registro>({ chave: '', com_entrada_id: null, valor_servico: '', encerrar: false });
  const [motivos, setMotivos] = useState<Registro[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    Promise.all([api(`/api/remessas/${id}/retorno`), api('/api/motivos')]).then(([x, m]) => {
      setD({ ...x, pecas: x.pecas.map((p: Registro) => ({ ...p, boa: '', refugo: '', motivo_id: null })), materiais: x.materiais.map((i: Registro) => ({ ...i, voltou: '', usado: '', perda: '' })) });
      setMotivos(m.filter((y: Registro) => y.tipo === 'refugo'));
    }).catch((e) => setErro(e.message));
  }, [id]);
  useEffect(() => document.querySelector<HTMLElement>('form table input')?.focus(), [!d]);

  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const mudaPeca = (k: number, p: Registro) => {
    const pecas: Registro[] = d!.pecas.map((x: Registro, j: number) => (j === k ? { ...x, ...p } : x));
    const usado = usadoPara(d!.materiais, pecas.reduce((t, x) => t + n(x.boa) + n(x.refugo), 0));
    setD({ ...d!, pecas, materiais: d!.materiais.map((i: Registro, j: number) => (i.mexido ? i : { ...i, usado: usado[j] || '' })) });
    if (!f.mexido && d!.custo) muda({ valor_servico: centavos(d!.custo * pecas.reduce((t, x) => t + n(x.boa), 0)) || '' });
  };
  const mudaMaterial = (k: number, p: Registro) => setD({ ...d!, materiais: d!.materiais.map((x: Registro, j: number) => (j === k ? { ...x, ...p, mexido: true } : x)) });
  const resta = (x: Registro, ...campos: string[]) => {
    const v = q4(n(x.saldo) - campos.reduce((t, c) => t + n(x[c]), 0));
    return <span className={v < 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{qtd(v)}</span>;
  };
  const salvar = async () => {
    setSalvando(true);
    try {
      const { chave, com_entrada_id, valor_servico, encerrar } = f;
      onPronto(await api(`/api/remessas/${id}/retorno`, 'POST', {
        visto: d!.visto, chave, com_entrada_id, valor_servico, encerrar,
        pecas: d!.pecas.map(({ variante_id, boa, refugo, motivo_id }: Registro) => ({ variante_id, boa, refugo, motivo_id })),
        materiais: d!.materiais.map(({ id: item_id, voltou, usado, perda }: Registro) => ({ item_id, voltou, usado, perda })),
      }));
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const r = d?.r;
  const daOrdem = !!r?.of_operacao_id;

  return (
    <>
      <TelaCheia larga rodape="Retorno de terceiro • o que não for informado continua com ele" onVoltar={onVoltar} salvando={salvando || !d} onSubmit={salvar} rotuloPrincipal="Receber" iconePrincipal={<PackageCheck className="w-4 h-4" />}>
        {!d ? <Loader2 className="w-5 h-5 animate-spin text-stone-400" /> : (
          <>
            <ResumoRegistro titulo={`Receber a remessa ${r.numero}`} nome={r.pessoa} descricao={[r.op ? `OP ${r.op} — ${r.produto} — ${r.operacao}` : 'Avulsa', `enviada em ${dataBr(r.data_envio)}`].join(' • ')} />
            {d.pecas.length > 0 && (
              <section className="max-w-6xl">
                <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Peças</h3>
                <table className="planilha solta mt-1 w-full text-xs">
                  <thead><tr className={TR}>
                    <th className={TH}>Peça</th><th className={`${TH} text-right w-32`}>A receber</th><th className={`${TH} text-right w-32`}>Boas</th><th className={`${TH} text-right w-32`}>Refugo</th><th className={`${TH} w-56`}>Motivo do refugo</th><th className={`${TH} text-right w-32`}>Resta</th>
                  </tr></thead>
                  <tbody>
                    {d.pecas.map((p: Registro, k: number) => (
                      <tr key={p.variante_id ?? 0} className="border-b border-stone-100 dark:border-stone-800/60">
                        <td className="px-2 py-1.5">{p.produto ?? r.produto}{p.variante ? ` — ${p.variante}` : ''}</td>
                        <td className="px-2 text-right tabular-nums">{qtd(p.saldo)}</td>
                        <td className="px-2"><NumberField scale={4} value={p.boa} onChange={(boa) => mudaPeca(k, { boa })} className={INPUT_CLASS} /></td>
                        <td className="px-2"><NumberField scale={4} value={p.refugo} onChange={(refugo) => mudaPeca(k, { refugo })} className={INPUT_CLASS} /></td>
                        <td className="px-2">{n(p.refugo) > 0 && <Escolha obrigatorio valor={p.motivo_id} onMuda={(motivo_id) => mudaPeca(k, { motivo_id })} vazio="Escolha…" opcoes={motivos} rotulo={(m) => m.descricao} />}</td>
                        <td className="px-2 text-right tabular-nums">{resta(p, 'boa', 'refugo')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {d.materiais.length > 0 && (
              <section className="max-w-6xl">
                <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Material</h3>
                <table className="planilha solta mt-1 w-full text-xs">
                  <thead><tr className={TR}>
                    <th className={TH}>Material</th><th className={`${TH} w-32`}>Lote</th><th className={`${TH} text-right w-32`}>Com o terceiro</th>{daOrdem && <th className={`${TH} text-right w-32`}>Usado</th>}<th className={`${TH} text-right w-32`}>Voltou</th><th className={`${TH} text-right w-32`}>Perda</th><th className={`${TH} text-right w-32`}>Resta</th>
                  </tr></thead>
                  <tbody>
                    {d.materiais.map((i: Registro, k: number) => (
                      <tr key={i.id} className="border-b border-stone-100 dark:border-stone-800/60">
                        <td className="px-2 py-1.5">{i.sku} — {i.produto}{i.variante ? ` — ${i.variante}` : ''}</td>
                        <td className="px-2">{i.numero_lote}</td>
                        <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(i.saldo)} {i.unidade}</td>
                        {(daOrdem ? ['usado', 'voltou', 'perda'] : ['voltou', 'perda']).map((c) => <td key={c} className="px-2"><NumberField scale={4} value={i[c]} onChange={(v) => mudaMaterial(k, { [c]: v })} className={INPUT_CLASS} /></td>)}
                        <td className="px-2 text-right tabular-nums">{resta(i, 'usado', 'voltou', 'perda')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                  O que voltou vai para a localização de onde saiu; {daOrdem ? 'o usado e a perda são baixados como consumo da ordem.' : 'a perda é baixada do estoque.'}
                  {d.materiais.some((i: Registro) => i.baixa === 'backflush') && ' No material de baixa automática, se o terceiro usou menos que o previsto para estas peças, a diferença sai do nosso estoque.'}
                </p>
              </section>
            )}
            <div className="max-w-6xl">
              <GradeCampos>
                <Campo rotulo="Nota lançada em Compras" span={2} dica={d.entradas.length ? undefined : 'Nenhuma entrada deste terceiro sem retorno'}>
                  <Escolha valor={f.com_entrada_id} vazio="— nenhuma —" opcoes={d.entradas} rotulo={(e) => `NF ${e.numero_nf ?? '—'} de ${dataBr(e.data_entrada)} — R$ ${moeda(e.valor_total)}`}
                    onMuda={(com_entrada_id) => muda({ com_entrada_id, chave: d.entradas.find((e: Registro) => e.id === com_entrada_id)?.chave || f.chave })} />
                </Campo>
                <Campo rotulo="Valor do serviço (R$)" dica={d.custo ? `Previsto: ${moeda(d.custo)} por peça boa` : undefined}><NumberField scale={2} value={f.valor_servico} onChange={(valor_servico) => muda({ valor_servico, mexido: true })} className={INPUT_CLASS} /></Campo>
                {daOrdem && d.pecas.length > 0 && <Campo rotulo="Terminar com menos" dica="Não vem mais nada desta operação"><Toggle checked={f.encerrar} onChange={(encerrar) => muda({ encerrar })} /></Campo>}
                <Campo rotulo="Chave da nota do terceiro" span={4}><input inputMode="numeric" value={f.chave} onFocus={(e) => e.target.select()} onChange={(e) => muda({ chave: e.target.value.replace(/\D/g, '').slice(0, 44) })} placeholder="44 dígitos" className={INPUT_CLASS} /></Campo>
              </GradeCampos>
            </div>
          </>
        )}
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
