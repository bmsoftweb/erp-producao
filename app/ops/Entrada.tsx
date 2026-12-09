import React, { useEffect, useState } from 'react';
import { Loader2, PackagePlus, TriangleAlert, X } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, SecaoCrm, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { mesmoLote, q4, sugerir } from '@/lib/estoque';
import { TIPOS_PRODUCAO } from '@/lib/ops';
import { aBaixar, acumulado, parcela, passaDoPrevisto } from '@/lib/producao';
import { comVariante } from './partes';

const TH = 'py-1.5 px-2 font-semibold';
const CABECA = 'text-left text-stone-500 border-b border-stone-200 dark:border-stone-800';
const LINHA = 'border-b border-stone-100 dark:border-stone-800/60';
const VERMELHO = 'font-semibold text-rose-600 dark:text-rose-400';
const fisica = (l: Registro) => l.tipo !== 'virtual' && l.tipo !== 'terceiros';

/** Entrada do que ficou pronto: confere os materiais de baixa automática e os subprodutos antes de gravar */
export const Entrada: React.FC<{ id: number; onVoltar: () => void; onPronta: () => void }> = ({ id, onVoltar, onPronta }) => {
  const { perfis } = useContexto();
  const [d, setD] = useState<any>(null);
  const [locais, setLocais] = useState<Registro[]>([]);
  const [motivos, setMotivos] = useState<Registro[]>([]);
  const [destino, setDestino] = useState<number | null>(null);
  /** Quantidade pronta por variante (0 = sem variante) */
  const [prontas, setProntas] = useState<Record<string, any>>({});
  /** Só o que foi digitado por cima da sugestão; a sugestão acompanha a quantidade pronta */
  const [ajustes, setAjustes] = useState<Record<string, any>>({});
  const [lidos, setLidos] = useState<Record<number, string[]>>({});
  const [lendo, setLendo] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState<number | null>(null);
  const [concluir, setConcluir] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    Promise.all([api(`/api/ops/${id}/entrada`), api('/api/localizacoes'), api('/api/motivos')])
      .then(([x, l, m]) => (setD(x), setDestino(x.op.localizacao_destino_id), setLocais(l.filter(fisica)), setMotivos(m.filter((y: Registro) => y.tipo === 'consumo'))))
      .catch((e) => setErro(e.message));
  }, [id]);

  if (!d) return <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : <Loader2 className="w-6 h-6 animate-spin" />}</div>;

  const op = d.op;
  const deLinha = (l: Registro) => Number(prontas[l.variante_id ?? 0] || 0);
  const falta = (l: Registro) => q4(Number(l.quantidade_planejada) - Number(l.quantidade_produzida));
  const total = q4(d.linhas.reduce((t: number, l: Registro) => t + deLinha(l), 0));
  const [antes, planejada] = [Number(op.quantidade_produzida), Number(op.quantidade_planejada)];
  const parte = (previsto: unknown) => parcela(Number(previsto), antes, q4(antes + total), planejada);
  const acimaDoPlanejado = d.linhas.some((l: Registro) => deLinha(l) && deLinha(l) > falta(l));
  const completa = d.linhas.every((l: Registro) => deLinha(l) >= falta(l));

  // O saldo é um só: o que uma linha usa do lote sai do disponível da linha seguinte
  const usado = new Map<string, number>();
  const materiais = d.materiais.map((m: Registro) => {
    // Já desconta o que as operações e as outras entradas baixaram
    const previsto = aBaixar(m.quantidade_prevista, q4(antes + total), planejada, m.consumido);
    const baixar = Number(ajustes[`m${m.id}`] ?? previsto) || 0;
    const livres = m.lotes.map((l: Registro) => ({ ...l, k: `${l.lote_id}-${l.localizacao_id}`, disponivel: q4(Number(l.disponivel) - (usado.get(`${l.lote_id}-${l.localizacao_id}`) ?? 0)) }));
    const usaveis = m.exige_lote ? (lidos[m.id!] ?? []).flatMap((x) => livres.filter((l: Registro) => mesmoLote(x, l.numero_lote))) : livres;
    const partes = sugerir(usaveis, baixar);
    usaveis.forEach((l: Registro, i: number) => usado.set(l.k, q4((usado.get(l.k) ?? 0) + partes[i])));
    return {
      ...m, previsto, baixar, sai: usaveis.map((l: Registro, i: number) => ({ ...l, q: partes[i] })).filter((l: Registro) => l.q),
      falta: q4(baixar - partes.reduce((t, x) => t + x, 0)), disponivel: q4(livres.reduce((t: number, l: Registro) => t + (Number(l.vencido) ? 0 : l.disponivel), 0)), acima: passaDoPrevisto(baixar, m.consumido, acumulado(Number(m.quantidade_prevista), q4(antes + total), planejada), d.tolerancia),
    };
  });
  const cliente = d.cliente.length > 0;
  const doCliente = d.cliente.map((m: Registro) => ({ ...m, baixar: aBaixar(m.quantidade_prevista, q4(antes + total), planejada, m.consumido) })).filter((m: Registro) => m.baixar > 0);
  const pedeMotivo = total > 0 && materiais.some((m: Registro) => m.acima);
  const aEntregar = total > 0 || concluir ? d.requisitados.filter((m: Registro) => q4((Number(m.quantidade_prevista) * Math.min(1, (antes + total) / planejada)) - Number(m.consumido)) > 0) : [];

  const ler = (m: Registro) => {
    const lido = (lendo[m.id!] ?? '').trim();
    if (!lido) return;
    const achados = m.lotes.filter((l: Registro) => mesmoLote(lido, l.numero_lote));
    if (!achados.length) return setErro(`${m.sku} ${m.produto}: o lote ${lido} não é deste material ou não tem saldo.`);
    if (achados.some((l: Registro) => Number(l.vencido))) return setErro(`${m.sku} ${m.produto}: o lote ${lido} está vencido.`);
    setErro('');
    setLendo({ ...lendo, [m.id!]: '' });
    if (!(lidos[m.id!] ?? []).some((x) => mesmoLote(x, lido))) setLidos({ ...lidos, [m.id!]: [...(lidos[m.id!] ?? []), achados[0].numero_lote] });
  };

  const gravar = async () => {
    setConfirmar(false);
    setSalvando(true);
    try {
      await api(`/api/ops/${id}/entrada`, 'POST', {
        versao: op.versao, localizacao_id: destino, motivo_id: pedeMotivo ? motivo : null, concluir, acima: acimaDoPlanejado,
        linhas: d.linhas.map((l: Registro) => ({ variante_id: l.variante_id, quantidade: deLinha(l) })),
        materiais: materiais.map((m: Registro) => ({ id: m.id, quantidade: m.baixar, lotes: lidos[m.id!] ?? [] })),
        subprodutos: d.subprodutos.map((x: Registro) => ({ chave: x.chave, quantidade: Number(ajustes[x.chave] ?? parte(x.total)) || 0 })),
      });
      onPronta();
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const salvar = () => {
    if (!total && !(concluir && antes > 0)) return setErro('Informe a quantidade que ficou pronta.');
    if (acimaDoPlanejado || (concluir && !completa)) setConfirmar(true);
    else void gravar();
  };

  return (
    <>
      <TelaCheia larga rodape={`Entrada da OP ${op.numero} • ${cliente ? 'o produto fica pronto para devolver ao cliente, fora do estoque' : 'o produto entra pelo custo padrão e os materiais saem pelo custo médio'}`} onVoltar={onVoltar} salvando={salvando} onSubmit={salvar} rotuloPrincipal={total || !concluir ? 'Dar entrada' : 'Concluir a ordem'} iconePrincipal={<PackagePlus className="w-4 h-4" />}>
        <ResumoRegistro titulo={`Entrada da OP ${op.numero} • ${qtd(antes)} de ${qtd(planejada)} ${op.unidade} prontos${op.lote && op.lote !== '0' ? ` • lote ${op.lote}` : ''}`} nome={op.produto} sku={op.sku} />
        <div className="max-w-6xl space-y-4">
          <GradeCampos>
            {d.linhas.map((l: Registro, i: number) => (
              <Campo key={l.variante_id ?? 0} rotulo={l.variante ?? `Quantidade pronta (${op.unidade})`} dica={falta(l) > 0 ? `Faltam ${qtd(falta(l))}` : 'Já completa'}>
                <NumberField autoFocus={i === 0} scale={4} value={prontas[l.variante_id ?? 0] ?? ''} onChange={(q) => setProntas({ ...prontas, [l.variante_id ?? 0]: q })} className={INPUT_CLASS} />
              </Campo>
            ))}
            <Campo rotulo={cliente ? 'Onde fica' : 'Destino'}><Escolha obrigatorio valor={destino} onMuda={setDestino} vazio="Escolha…" opcoes={locais} rotulo={(l) => `${l.codigo}${l.descricao ? ` — ${l.descricao}` : ''}`} /></Campo>
            {(!completa || !total) && <Campo rotulo={completa ? 'Concluir a ordem' : 'Concluir a ordem com menos'} dica={completa ? 'Tudo já entrou no estoque' : 'O que falta não será mais produzido'}><Toggle checked={concluir} onChange={setConcluir} /></Campo>}
          </GradeCampos>
          {cliente && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200 p-3 text-xs">
              <b>Ordem com material do cliente:</b> o produto não entra no estoque, fica pronto para devolver a ele (em Terceiros › Material de clientes).
              {total > 0 && doCliente.length > 0 && ` Sai do material dele: ${doCliente.map((m: Registro) => `${comVariante(m)} ${qtd(m.baixar)} ${m.unidade} (recebimento ${m.recebimento})`).join(', ')}.`}
            </div>
          )}
          {total > 0 && perfis.usa_custos && !cliente && <p className="text-xs text-stone-500 dark:text-stone-400">Entra a R$ {Number(op.custo_padrao_unit).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 })} por {op.unidade}, total de R$ {moeda(total * Number(op.custo_padrao_unit))}.</p>}
          {aEntregar.length > 0 && (
            <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300 p-3 text-xs">
              <TriangleAlert className="w-4 h-4 shrink-0" />
              <div><b>Material por requisição ainda não entregue pelo almoxarifado:</b> {aEntregar.map((m: Registro) => `${comVariante(m)} (entregue ${qtd(m.consumido)} de ${qtd(m.quantidade_prevista)} ${m.unidade})`).join(', ')}. A entrada pode ser feita assim mesmo.{(completa || concluir) && ' A ordem será concluída e o que falta entregar, cancelado.'}</div>
            </div>
          )}
        </div>

        {total > 0 && materiais.length > 0 && (
          <SecaoCrm titulo={`Materiais com baixa automática (${materiais.length})`}>
            <table className="planilha solta w-full max-w-6xl text-xs">
              <thead><tr className={CABECA}>
                <th className={TH}>Material</th><th className={`${TH} text-right w-32`}>Falta baixar</th><th className={`${TH} text-right w-32`}>Disponível</th><th className={`${TH} text-right w-36`}>Baixar</th><th className={`${TH} w-[38%]`}>Lotes</th>
              </tr></thead>
              <tbody>
                {materiais.map((m: Registro) => (
                  <tr key={m.id} className={LINHA}>
                    <td className="px-2 py-1.5">{m.sku} — {comVariante(m)}</td>
                    <td className="px-2 text-right tabular-nums">{qtd(m.previsto)} {m.unidade}</td>
                    <td className={`px-2 text-right tabular-nums ${m.disponivel < m.baixar ? VERMELHO : ''}`}>{qtd(m.disponivel)}</td>
                    <td className="px-2"><NumberField scale={4} value={ajustes[`m${m.id}`] ?? m.previsto} onChange={(q) => setAjustes({ ...ajustes, [`m${m.id}`]: q })} className={INPUT_CLASS} /></td>
                    <td className="livre px-2 py-1.5 space-y-1">
                      {m.exige_lote && m.baixar > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input aria-label={`Lote de ${m.produto}`} placeholder="Leia ou digite o lote e tecle Enter" value={lendo[m.id!] ?? ''} onFocus={(e) => e.target.select()} onBlur={() => ler(m)} onChange={(e) => setLendo({ ...lendo, [m.id!]: e.target.value })}
                            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), ler(m))} className={INPUT_CLASS} style={{ width: 230 }} />
                          {(lidos[m.id!] ?? []).map((x) => (
                            <span key={x} className="inline-flex items-center gap-1 rounded-md bg-stone-100 dark:bg-stone-800 px-2 py-1">{x}
                              <button type="button" title="Tirar o lote" onClick={() => setLidos({ ...lidos, [m.id!]: lidos[m.id!].filter((y) => y !== x) })} className="cursor-pointer text-stone-400 hover:text-rose-600"><X className="w-3 h-3" /></button>
                            </span>
                          ))}
                        </div>
                      )}
                      {m.sai.map((l: Registro) => <div key={l.k} className="tabular-nums">{l.numero_lote === '0' ? '' : `Lote ${l.numero_lote}${l.data_validade ? ` (vence ${dataBr(l.data_validade)})` : ''}, `}{l.localizacao}: {qtd(l.q)}</div>)}
                      {m.falta > 0 && <div className={VERMELHO}>{m.exige_lote && m.disponivel >= m.baixar ? `Leia o lote de ${qtd(m.falta)} ${m.unidade}` : `Faltam ${qtd(m.falta)} ${m.unidade}`}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pedeMotivo && (
              <div className="mt-3 max-w-sm">
                <Campo rotulo="Motivo da baixa acima do previsto"><Escolha obrigatorio valor={motivo} onMuda={setMotivo} vazio="Escolha…" opcoes={motivos} rotulo={(m) => m.descricao} /></Campo>
                {!motivos.some((m) => Number(m.ativo)) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Cadastre antes um motivo do tipo Consumo, em Fábrica › Motivos.</p>}
              </div>
            )}
          </SecaoCrm>
        )}

        {total > 0 && d.subprodutos.length > 0 && (
          <SecaoCrm titulo={`Subprodutos que também entram (${d.subprodutos.length})`}>
            <table className="planilha solta w-full max-w-4xl text-xs">
              <thead><tr className={CABECA}>
                <th className={TH}>Produto</th><th className={`${TH} w-32`}>Tipo</th><th className={`${TH} text-right w-32`}>Previsto</th><th className={`${TH} text-right w-36`}>Entrar</th>{perfis.usa_custos && <th className={`${TH} text-right w-32`}>Valor (R$)</th>}
              </tr></thead>
              <tbody>
                {d.subprodutos.map((x: Registro) => (
                  <tr key={x.chave} className={LINHA}>
                    <td className="px-2 py-1.5">{x.sku} — {comVariante(x)}</td>
                    <td className="px-2">{TIPOS_PRODUCAO[x.tipo]}</td>
                    <td className="px-2 text-right tabular-nums">{qtd(parte(x.total))} {x.unidade}</td>
                    <td className="px-2"><NumberField scale={4} value={ajustes[x.chave] ?? parte(x.total)} onChange={(q) => setAjustes({ ...ajustes, [x.chave]: q })} className={INPUT_CLASS} /></td>
                    {perfis.usa_custos && <td className="px-2 text-right tabular-nums">{moeda((Number(ajustes[x.chave] ?? parte(x.total)) || 0) * x.custo)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </SecaoCrm>
        )}
      </TelaCheia>
      {confirmar && (
        <ConfirmDialog tom="normal" titulo={acimaDoPlanejado ? 'Acima do planejado' : 'Concluir com menos'} confirmar={total ? 'Dar entrada' : 'Concluir a ordem'} desistir="Voltar" onCancelar={() => setConfirmar(false)} onConfirmar={gravar}
          mensagem={[
            acimaDoPlanejado && (d.linhas.length > 1 ? `Passa do planejado: ${d.linhas.filter((l: Registro) => deLinha(l) > Math.max(0, falta(l))).map((l: Registro) => `${l.variante} fica com ${qtd(Number(l.quantidade_produzida) + deLinha(l))} de ${qtd(l.quantidade_planejada)}`).join(', ')}.` : `A ordem fica com ${qtd(antes + total)} ${op.unidade} prontos, acima dos ${qtd(planejada)} planejados.`),
            concluir && !completa && `A ordem será concluída com ${qtd(antes + total)} de ${qtd(planejada)} ${op.unidade}. As requisições em aberto serão canceladas.`,
          ].filter(Boolean).join(' ')} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
