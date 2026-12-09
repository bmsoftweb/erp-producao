import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Printer, RotateCcw, Save, Scissors, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Texto, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, dataBr, qtd } from '@/lib/api';
import { colunasDe, pecasCortadas, previstoDo } from '@/lib/corte';
import { useContexto } from '@/lib/contexto';
import { q4 } from '@/lib/estoque';
import { nomeSituacao } from '@/lib/ops';

export const SITUACOES_CORTE: Record<string, string> = { aberto: 'Aberto', concluido: 'Cortado', cancelado: 'Cancelado' };
const TH = 'py-1.5 px-2 font-semibold';
const TR = 'text-left text-stone-500 border-b border-stone-200 dark:border-stone-800';
const BOTAO = 'flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-40';
const chave = (x: Registro) => `${x.produto_id}|${x.variante_id ?? 0}`;
const nomeTecido = (t: Registro) => `${t.sku} — ${t.produto}${t.variante ? ` — ${t.variante}` : ''}`;
const vermelho = (v: number) => <span className={v < 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{qtd(v)}</span>;

/** Ordem de corte: as OPs, os enfestos (tecido, rolo, risco, camadas e peças por camada) e a conferência das peças. Aberta se edita; cortada só se consulta */
export const TelaCorte: React.FC<{ id: number | null; onVoltar: () => void; onAbrir: (id: number) => void; onLancar: (id: number) => void }> = ({ id, onVoltar, onAbrir, onLancar }) => {
  const { pode } = useContexto();
  const [g, setG] = useState<Registro | null>(id ? null : { status: 'aberto' });
  const [f, setF] = useState<Registro>({});
  const [ops, setOps] = useState<number[]>([]);
  const [dados, setDados] = useState<{ ops: Registro[]; tecidos: Registro[] }>({ ops: [], tecidos: [] });
  const [enfestos, setEnfestos] = useState<Registro[]>([]);
  const [candidatas, setCandidatas] = useState<Registro[]>([]);
  const [incluir, setIncluir] = useState('');
  const [mexeu, setMexeu] = useState(false);
  const [remover, setRemover] = useState<{ tipo: 'op' | 'enfesto'; x: Registro } | null>(null);
  const [estornar, setEstornar] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const edita = g?.status === 'aberto' && pode('pcp.op.liberar');

  const carregar = useCallback(async () => {
    try {
      const [x, c] = await Promise.all([id ? api(`/api/cortes/${id}`) : null, api('/api/cortes/candidatas')]);
      setCandidatas(c);
      if (!x) return;
      setG(x.g);
      setF({ descricao: x.g.descricao ?? '', data_prevista: x.g.data_prevista?.slice(0, 10) ?? '' });
      setOps(x.ops.map((o: Registro) => o.id));
      setDados({ ops: x.ops, tecidos: x.tecidos });
      setEnfestos(x.enfestos.map((e: Registro) => ({ ...e, k: e.id, tecido: chave(e) })));
      setMexeu(false);
    } catch (e: any) {
      setErro(e.message);
    }
  }, [id]);
  useEffect(() => void carregar(), [carregar]);

  const mudarOps = async (l: number[]) => {
    setOps(l);
    setMexeu(true);
    try {
      setDados(await api(`/api/cortes/dados?ops=${l.join(',')}`));
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const mudaEnfesto = (k: unknown, p: Registro) => (setMexeu(true), setEnfestos((l) => l.map((x) => (x.k === k ? { ...x, ...p } : x))));
  const novoEnfesto = () => {
    const ultimo = enfestos.at(-1);
    setMexeu(true);
    setEnfestos([...enfestos, { k: `n${Date.now()}`, tecido: ultimo?.tecido ?? dados.tecidos[0]?.chave ?? '', lote_id: null, comprimento_risco: '', camadas: '', grade_risco: {} }]);
    setTimeout(() => document.querySelector<HTMLElement>('#enfestos tbody tr:last-child select')?.focus());
  };

  const salvar = async () => {
    setSalvando(true);
    try {
      const corpo = {
        ...f, versao: g?.versao, ops,
        enfestos: enfestos.map((e) => {
          const t = dados.tecidos.find((x) => x.chave === e.tecido);
          return { produto_id: t?.produto_id ?? null, variante_id: t?.variante_id ?? null, lote_id: e.lote_id, comprimento_risco: e.comprimento_risco, camadas: e.camadas, grade_risco: e.grade_risco };
        }),
      };
      const r = await api(id ? `/api/cortes/${id}` : '/api/cortes', id ? 'PUT' : 'POST', corpo);
      if (id) await carregar();
      else onAbrir(r.id);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  if (!g) return <TelaCheia onVoltar={onVoltar}>{erro ? <AvisoErro mensagem={erro} onFechar={() => setErro('')} /> : <Loader2 className="w-5 h-5 animate-spin text-stone-400" />}</TelaCheia>;
  const colunas = colunasDe(dados.ops as any);
  const cortadas = pecasCortadas(enfestos as any);
  const livres = candidatas.filter((c) => !ops.includes(c.id!));
  const acoes = (
    <>
      {id && g.status !== 'cancelado' && <button type="button" disabled={mexeu} title={mexeu ? 'Salve antes de imprimir' : undefined} onClick={() => window.open(`/imprimir-corte/${id}`, '_blank')} className={BOTAO}><Printer className="w-3.5 h-3.5" /> Ficha de corte</button>}
      {id && edita && <button type="button" disabled={mexeu || !enfestos.length} title={mexeu ? 'Salve antes de lançar' : undefined} onClick={() => onLancar(id)} className={BOTAO}><Scissors className="w-3.5 h-3.5" /> Lançar o corte</button>}
      {g.status === 'concluido' && pode('pcp.estornar') && <button type="button" onClick={() => setEstornar(true)} className={`${BOTAO} !text-rose-600`}><RotateCcw className="w-3.5 h-3.5" /> Estornar o corte</button>}
    </>
  );

  return (
    <>
      <TelaCheia larga rodape={id ? `Ordem de corte ${g.numero} • ${SITUACOES_CORTE[g.status]}${g.usuario ? ` • criada por ${g.usuario}` : ''}` : 'Nova ordem de corte'} onVoltar={onVoltar} salvando={salvando} acoes={acoes}
        {...(edita ? { onSubmit: salvar, rotuloPrincipal: 'Salvar', iconePrincipal: <Save className="w-4 h-4" /> } : {})}>
        {id && <ResumoRegistro titulo={`Ordem de corte ${g.numero} • ${SITUACOES_CORTE[g.status]}`} nome={g.descricao || g.tecidos || 'Sem descrição'} descricao={[g.data_prevista && `corte previsto para ${dataBr(g.data_prevista)}`, g.ops && `OPs ${g.ops}`].filter(Boolean).join(' • ')} />}
        <div className="max-w-6xl">
          <GradeCampos>
            <Campo rotulo="Descrição" span={3}>{edita ? <Texto foco={!id} max={120} valor={f.descricao} onMuda={(descricao) => (setMexeu(true), setF({ ...f, descricao }))} /> : <input disabled value={f.descricao ?? ''} className={INPUT_CLASS} />}</Campo>
            <Campo rotulo="Data prevista">{edita ? <DateField value={f.data_prevista ?? ''} onChange={(data_prevista) => (setMexeu(true), setF({ ...f, data_prevista }))} /> : <input disabled value={dataBr(f.data_prevista)} className={INPUT_CLASS} />}</Campo>
          </GradeCampos>
        </div>

        <section className="max-w-6xl">
          <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Ordens de produção</h3>
          {dados.ops.length > 0 && (
            <table className="planilha solta mt-1 w-full text-xs">
              <thead><tr className={TR}><th className={`${TH} text-right w-16`}>OP</th><th className={TH}>Produto</th><th className={TH}>Grade</th><th className={`${TH} text-right w-28`}>Quantidade</th><th className={`${TH} text-center w-24`}>Entrega</th><th className={`${TH} w-24`}>Situação</th>{edita && <th className="w-8" />}</tr></thead>
              <tbody>
                {dados.ops.map((o) => (
                  <tr key={o.id} className="border-b border-stone-100 dark:border-stone-800/60">
                    <td className="px-2 py-1.5 text-right tabular-nums">{o.numero}</td>
                    <td className="px-2">{o.sku} — {o.produto}</td>
                    <td className="px-2 text-stone-500 dark:text-stone-400">{o.grade.map((x: Registro) => `${x.variante ?? '—'}: ${qtd(x.quantidade_planejada)}`).join(' • ')}</td>
                    <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(o.quantidade_planejada)} {o.unidade}</td>
                    <td className="px-2 text-center">{dataBr(o.entrega_prevista)}</td>
                    <td className="px-2">{nomeSituacao(o.status)}</td>
                    {edita && <td className="px-1"><button type="button" title="Tirar do corte" aria-label="Tirar do corte" onClick={() => setRemover({ tipo: 'op', x: o })} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {edita && (
            <div className="mt-2 flex items-center gap-2">
              <select aria-label="OP a incluir" value={incluir} onChange={(e) => setIncluir(e.target.value)} className={INPUT_CLASS} style={{ width: 420 }}>
                <option value="">{livres.length ? 'Escolher a OP liberada com grade…' : 'Nenhuma OP liberada com grade fora de outro corte'}</option>
                {livres.map((c) => <option key={c.id} value={c.id}>OP {c.numero} — {c.sku} {c.produto} — {qtd(c.quantidade_planejada)} {c.unidade}{c.entrega_prevista ? ` — entrega ${dataBr(c.entrega_prevista)}` : ''}</option>)}
              </select>
              <button type="button" disabled={!incluir} onClick={() => (void mudarOps([...ops, Number(incluir)]), setIncluir(''))} className={`${BOTAO} !py-2`}><Plus className="w-3.5 h-3.5" /> Incluir OP</button>
            </div>
          )}
        </section>

        {dados.ops.length > 0 && (
          <section className="max-w-full">
            <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Enfestos</h3>
            <div className="overflow-x-auto">
              <table id="enfestos" className="planilha solta mt-1 text-xs">
                <thead>
                  <tr className={TR}>
                    <th className={`${TH} w-8`}>#</th><th className={`${TH} min-w-72`}>Tecido</th><th className={`${TH} min-w-56`}>Rolo</th><th className={`${TH} text-right w-28`}>Risco (comprimento)</th><th className={`${TH} text-right w-24`}>Camadas</th>
                    {colunas.map((c) => <th key={c.v} className={`${TH} text-right w-24`} title="Peças por camada">{c.nome}</th>)}
                    <th className={`${TH} text-right w-28`}>Previsto</th>{edita && <th className="w-8" />}
                  </tr>
                </thead>
                <tbody>
                  {enfestos.map((e, n) => {
                    const t = dados.tecidos.find((x) => x.chave === e.tecido);
                    const rolos = [...new Map((t?.lotes ?? []).map((l: Registro) => [l.lote_id, l])).values()] as Registro[];
                    return (
                      <tr key={e.k} className="border-b border-stone-100 dark:border-stone-800/60">
                        <td className="px-2 py-1.5 text-right tabular-nums">{n + 1}</td>
                        <td className="px-2">
                          <select required disabled={!edita} aria-label="Tecido" value={e.tecido} onChange={(x) => mudaEnfesto(e.k, { tecido: x.target.value, lote_id: null })} className={INPUT_CLASS}>
                            <option value="">Tecido…</option>
                            {dados.tecidos.map((x) => <option key={x.chave} value={x.chave}>{nomeTecido(x)}</option>)}
                          </select>
                        </td>
                        <td className="px-2">
                          <select disabled={!edita} aria-label="Rolo" value={e.lote_id ?? ''} onChange={(x) => mudaEnfesto(e.k, { lote_id: Number(x.target.value) || null })} className={INPUT_CLASS}>
                            <option value="">O que vence antes</option>
                            {e.lote_id && !rolos.some((l) => l.lote_id === e.lote_id) && <option value={e.lote_id}>{e.numero_lote ?? 'Rolo sem saldo'}</option>}
                            {rolos.map((l) => <option key={l.lote_id} value={l.lote_id}>{l.numero_lote === '0' ? 'Sem lote' : l.numero_lote} — {qtd(l.disponivel)} {t!.unidade} em {l.localizacao}</option>)}
                          </select>
                        </td>
                        <td className="px-2"><NumberField disabled={!edita} scale={4} value={e.comprimento_risco} onChange={(comprimento_risco) => mudaEnfesto(e.k, { comprimento_risco })} className={INPUT_CLASS} /></td>
                        <td className="px-2"><NumberField disabled={!edita} scale={0} value={e.camadas} onChange={(camadas) => mudaEnfesto(e.k, { camadas })} className={INPUT_CLASS} /></td>
                        {colunas.map((c) => (
                          <td key={c.v} className="px-2"><NumberField disabled={!edita} scale={0} value={e.grade_risco?.[c.v] ?? ''} onChange={(p) => mudaEnfesto(e.k, { grade_risco: { ...e.grade_risco, [c.v]: p } })} className={INPUT_CLASS} /></td>
                        ))}
                        <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(previstoDo(e as any))} {t?.unidade}</td>
                        {edita && <td className="px-1"><button type="button" title="Remover o enfesto" aria-label="Remover o enfesto" onClick={() => setRemover({ tipo: 'enfesto', x: e })} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button></td>}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="text-stone-600 dark:text-stone-300">
                  {[
                    ['Peças cortadas', (v: number) => qtd(cortadas.get(v) ?? 0)],
                    ['Peças das OPs', (v: number) => qtd(colunas.find((c) => c.v === v)!.precisa)],
                    ['Sobra ou falta', (v: number) => vermelho(q4((cortadas.get(v) ?? 0) - colunas.find((c) => c.v === v)!.precisa))],
                  ].map(([rotulo, valor]: any) => (
                    <tr key={rotulo}><td colSpan={5} className="px-2 py-1 text-right font-semibold">{rotulo}</td>{colunas.map((c) => <td key={c.v} className="px-2 text-right tabular-nums">{valor(c.v)}</td>)}<td colSpan={edita ? 2 : 1} /></tr>
                  ))}
                </tfoot>
              </table>
            </div>
            {edita && <button type="button" disabled={!dados.tecidos.length} onClick={novoEnfesto} className={`${BOTAO} mt-2 !py-2 w-fit`}><Plus className="w-3.5 h-3.5" /> Incluir enfesto</button>}
            <p className="mt-2 text-[11px] text-stone-500 dark:text-stone-400">
              O tecido de um enfesto deixa de sair pela baixa automática das OPs deste corte: ele sai ao lançar o corte, pelo consumo real, repartido entre as OPs pelo previsto de cada uma.
              O que já saiu por requisição conta e não sai de novo. A OP só conclui depois do corte lançado.
            </p>
          </section>
        )}

        {dados.tecidos.length > 0 && (
          <section className="max-w-6xl">
            <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Materiais das OPs</h3>
            <table className="planilha solta mt-1 w-full text-xs">
              <thead><tr className={TR}><th className={TH}>Material</th><th className={`${TH} text-right w-32`}>Previsto nas OPs</th><th className={`${TH} text-right w-32`}>Nos enfestos</th><th className={`${TH} text-right w-32`}>Já saiu</th></tr></thead>
              <tbody>
                {dados.tecidos.map((t) => {
                  const nos = enfestos.filter((e) => e.tecido === t.chave);
                  return (
                    <tr key={t.chave} className="border-b border-stone-100 dark:border-stone-800/60">
                      <td className="px-2 py-1.5">{nomeTecido(t)}</td>
                      <td className="px-2 text-right tabular-nums whitespace-nowrap">{qtd(t.previsto)} {t.unidade}</td>
                      <td className="px-2 text-right tabular-nums">{nos.length ? qtd(nos.reduce((s, e) => s + previstoDo(e as any), 0)) : ''}</td>
                      <td className="px-2 text-right tabular-nums">{qtd(t.consumido)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </TelaCheia>
      {remover && (
        <ConfirmDialog titulo={remover.tipo === 'op' ? `Tirar a OP ${remover.x.numero}` : 'Remover o enfesto'} confirmar={remover.tipo === 'op' ? 'Tirar do corte' : 'Remover'} onCancelar={() => setRemover(null)}
          mensagem={remover.tipo === 'op' ? 'A OP sai deste corte quando você salvar, e as peças dela deixam de contar.' : 'O enfesto sai da ficha quando você salvar.'}
          onConfirmar={() => {
            if (remover.tipo === 'op') void mudarOps(ops.filter((x) => x !== remover.x.id));
            else (setMexeu(true), setEnfestos(enfestos.filter((x) => x.k !== remover.x.k)));
            setRemover(null);
          }} />
      )}
      {estornar && (
        <ConfirmDialog titulo={`Estornar o corte ${g.numero}`} confirmar="Estornar" desistir="Voltar" onCancelar={() => setEstornar(false)}
          mensagem="O tecido baixado no corte volta para o estoque, pelo mesmo custo, e a ordem de corte volta a ficar aberta."
          onConfirmar={async () => {
            await api(`/api/cortes/${id}/estornar`, 'POST', {});
            setEstornar(false);
            await carregar();
          }} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
