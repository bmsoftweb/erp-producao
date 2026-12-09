import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Eye, Plus, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { conforme, julgar, type ItemConta, type Leitura } from '@/lib/qualidade';
import { faixaDe } from '../planos-inspecao/page';

export const RESULTADOS: Record<string, string> = { pendente: 'Pendente', aprovado: 'Aprovado', aprovado_condicional: 'Aprovado c/ condição', reprovado: 'Reprovado' };
const COR: Record<string, string> = {
  pendente: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  aprovado: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  aprovado_condicional: 'bg-lime-100 text-lime-800 dark:bg-lime-950 dark:text-lime-300',
  reprovado: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
};
const TH = 'px-1.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 whitespace-nowrap text-left align-top';

/** Casas da medida = as do limite mais preciso (60 a 80 → inteiro; até 1,5 → uma casa) */
export const casasDe = (i: Registro) => Math.max(0, ...[i.tolerancia_min, i.tolerancia_max, i.nominal].filter((v) => v !== null && v !== undefined).map((v) => (String(Number(v)).split('.')[1] ?? '').length));
export const paraConta = (i: Registro): ItemConta => ({ id: i.id!, tipo: i.tipo, tolerancia_min: i.tolerancia_min === null ? null : Number(i.tolerancia_min), tolerancia_max: i.tolerancia_max === null ? null : Number(i.tolerancia_max), critico: !!i.critico });
export const pecaNova = (itens: Registro[]): Leitura[] => itens.map((i) => (i.tipo === 'medida' ? { plano_item_id: i.id!, valor: null } : { plano_item_id: i.id!, conforme: true }));
/** O que a tela mostra enquanto mede: o resultado que sairia com o que já foi lido */
export const previa = (d: Registro, pecas: Leitura[][]) => {
  const itens: ItemConta[] = d.itens.map(paraConta);
  const lidas = pecas.every((p) => p.every((l) => l.valor !== null));
  return lidas ? julgar({ tipo: d.tipo, amostra_qtd: null, amostra_pct: null, aceita_ate: Number(d.aceita_ate) }, itens, Number(d.lote_tamanho), pecas) : null;
};
export const textoResultado = (d: Registro, j: NonNullable<ReturnType<typeof previa>>) =>
  `${RESULTADOS[j.resultado]}: ${j.passa > 0 ? `${qtd(j.passa)} seguem` : 'nada segue'}${j.retida > 0 ? `, ${qtd(j.retida)} ${d.unidade} vão para a RNC` : ''}.`;

/** Medição: uma linha por peça, uma coluna por característica */
const Medir: React.FC<{ d: Registro; pode: boolean; onVoltar: () => void; onPronta: (aviso: string) => void }> = ({ d, pode, onVoltar, onPronta }) => {
  const total = d.tipo === 'total';
  const registrada = d.resultado !== 'pendente' || !pode;
  const [pecas, setPecas] = useState<Leitura[][]>(registrada ? d.pecas : total ? [] : Array.from({ length: Number(d.amostra) }, () => pecaNova(d.itens)));
  const [remover, setRemover] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const itens: ItemConta[] = d.itens.map(paraConta);
  const j = previa(d, pecas);
  const mudar = (n: number, id: number, l: Partial<Leitura>) => setPecas((p) => p.map((x, k) => (k === n ? x.map((y) => (y.plano_item_id === id ? { ...y, ...l } : y)) : x)));

  const gravar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    try {
      const r = await api(`/api/inspecoes/${d.id}/resultado`, 'POST', { lote: Number(d.lote_tamanho), pecas });
      onPronta(r.aviso);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <TelaCheia larga onVoltar={onVoltar} onSubmit={registrada ? undefined : gravar} rotuloPrincipal="Registrar" iconePrincipal={<BadgeCheck className="w-4 h-4" />} salvando={salvando}
      rodape={`Inspeção ${d.numero} • ${RESULTADOS[d.resultado]}${d.inspetor ? ` • ${d.inspetor}` : ''}${d.inspecionado_em ? ` em ${dataBr(d.inspecionado_em)} ${d.inspecionado_em.slice(11, 16)}` : ''}`}>
      <ResumoRegistro titulo={`Inspeção ${d.numero} • ${RESULTADOS[d.resultado]}`} nome={`OP ${d.op} — ${d.variante ? `${d.produto} — ${d.variante}` : d.produto}`}
        descricao={[`Operação ${d.sequencia} — ${d.operacao}`, d.centro, `plano ${d.plano} (${d.plano_descricao})`, `lote de ${qtd(d.lote_tamanho)} ${d.unidade}`, total ? 'inspeção total: lance só as peças com defeito' : `amostra de ${qtd(d.amostra)} peça(s), aceita até ${d.aceita_ate} com defeito`, d.rnc && `RNC ${d.rnc}`].filter(Boolean).join(' • ')} />
      <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
        <table className="planilha w-full text-xs">
          <thead>
            <tr>
              <th className={`${TH} !text-right w-14`}>Peça</th>
              {d.itens.map((i: Registro) => (
                <th key={i.id} className={`${TH} ${i.tipo === 'medida' ? '!text-right' : '!text-center'}`}>
                  {i.caracteristica}{i.critico ? ' *' : ''}
                  <div className="font-normal normal-case tracking-normal text-stone-400">{i.tipo === 'medida' ? faixaDe(i) : i.tipo === 'visual' ? 'visual' : 'atributo'}</div>
                </th>
              ))}
              {total && !registrada && <th className={`${TH} !text-center w-px sticky right-0 bg-stone-50 dark:bg-stone-950`}>Ações</th>}
            </tr>
          </thead>
          <tbody>
            {pecas.map((p, n) => (
              <tr key={n}>
                <td className="px-1.5 py-1 text-right text-stone-500">{n + 1}</td>
                {p.map((l) => {
                  const it = itens.find((x) => x.id === l.plano_item_id)!;
                  const ruim = (it.tipo !== 'medida' || l.valor !== null) && !conforme(it, l);
                  const i: Registro = d.itens.find((x: Registro) => x.id === it.id);
                  return (
                    <td key={l.plano_item_id} className={`px-1.5 py-1 ${it.tipo === 'medida' ? 'text-right' : 'text-center'} ${ruim ? 'bg-rose-50 dark:bg-rose-950/40' : ''}`}>
                      {it.tipo === 'medida'
                        ? registrada ? <span className={ruim ? 'font-semibold text-rose-600' : ''}>{qtd(l.valor)}</span>
                          : <NumberField scale={casasDe(i)} allowNegative value={l.valor ?? ''} onChange={(v) => mudar(n, it.id, { valor: v === '' ? null : Number(v) })} className={`${INPUT_CLASS} text-right ${ruim ? '!text-rose-600 font-semibold' : ''}`} />
                        : <Toggle size="sm" disabled={registrada} checked={l.conforme !== false} onChange={(v) => mudar(n, it.id, { conforme: v })} label={l.conforme !== false ? 'Conforme' : <span className="text-rose-600 font-semibold">Não conforme</span>} />}
                    </td>
                  );
                })}
                {total && !registrada && (
                  <td className="px-1.5 sticky right-0 bg-white dark:bg-stone-900 text-center">
                    <button type="button" title="Remover a peça" onClick={() => setRemover(n)} className="p-1 rounded cursor-pointer text-stone-400 hover:text-rose-600"><Trash2 className="w-4 h-4" /></button>
                  </td>
                )}
              </tr>
            ))}
            {!pecas.length && <tr><td colSpan={d.itens.length + 2} className="p-6 text-center text-stone-400">{d.resultado === 'pendente' && registrada ? 'Ainda não inspecionada.' : registrada ? 'Nenhuma peça com defeito.' : 'Nenhuma peça com defeito lançada: registrar aprova o lote inteiro.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {total && !registrada && (
        <button type="button" onClick={() => setPecas((p) => [...p, pecaNova(d.itens)])} disabled={pecas.length >= Math.ceil(Number(d.lote_tamanho))}
          className="self-start flex items-center gap-1.5 px-3 h-8 rounded-md border border-stone-200 dark:border-stone-700 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer disabled:opacity-40">
          <Plus className="w-4 h-4" /> Peça com defeito
        </button>
      )}
      {d.itens.some((i: Registro) => i.critico) && <p className="text-[11px] text-stone-500">* Característica crítica: um defeito nela reprova o lote.</p>}
      {!registrada && <p className={`text-sm font-semibold ${!j ? 'text-stone-400' : j.resultado === 'reprovado' ? 'text-rose-600' : j.resultado === 'aprovado' ? 'text-emerald-600' : 'text-lime-700'}`}>{j ? textoResultado(d, j) : 'Lance todas as medidas para ver o resultado.'}</p>}
      {remover !== null && (
        <ConfirmDialog titulo="Remover a peça" mensagem={`Remover a peça ${remover + 1} da lista de defeituosas?`} confirmar="Remover" onCancelar={() => setRemover(null)}
          onConfirmar={() => (setPecas((p) => p.filter((_, k) => k !== remover)), setRemover(null))} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </TelaCheia>
  );
};

/** Inspeções em processo da filial: a fila das pendentes e, com "Todas", as dos últimos 90 dias */
export default function InspecoesPage() {
  const { pode } = useContexto();
  const podeInspecionar = pode('pcp.qualidade');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [todas, setTodas] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [aberta, setAberta] = useState<Registro | null>(null);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api(`/api/inspecoes${todas ? '?todas=1' : ''}`));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [todas]);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const abrir = async (r: Registro) => {
    try {
      setAberta(await api(`/api/inspecoes/${r.id}`));
    } catch (e: any) {
      setErro(e.message);
    }
  };

  if (aberta) return <Medir key={aberta.id} d={aberta} pode={podeInspecionar} onVoltar={() => (setAberta(null), void recarregar())} onPronta={(a) => (setAberta(null), setAviso(a), void recarregar())} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="inspecoes"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id!}
        onEditar={(r) => void abrir(r)}
        vazio={todas ? 'Nenhuma inspeção nos últimos 90 dias.' : 'Nenhuma inspeção pendente.'}
        barraExtra={
          <select aria-label="Situação" value={todas ? 'todas' : ''} onChange={(e) => setTodas(!!e.target.value)} className={INPUT_CLASS} style={{ width: 200 }}>
            <option value="">Pendentes</option>
            <option value="todas">Todas (90 dias)</option>
          </select>
        }
        colunas={[
          { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
          { key: 'resultado', label: 'Resultado', alinhar: 'centro', largura: 140, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.resultado]}`}>{RESULTADOS[r.resultado]}</span> },
          { key: 'criado_em', label: 'Apontada em', alinhar: 'centro', largura: 110, render: (r) => `${dataBr(r.criado_em)} ${r.criado_em?.slice(11, 16) ?? ''}` },
          { key: 'op', label: 'OP', alinhar: 'numero', largura: 70 },
          { key: 'produto', label: 'Produto', largura: 240, render: (r) => (r.variante ? `${r.produto} — ${r.variante}` : r.produto) },
          { key: 'operacao', label: 'Operação', largura: 200, render: (r) => `${r.sequencia} — ${r.operacao}` },
          { key: 'centro', label: 'Centro', largura: 110 },
          { key: 'plano', label: 'Plano', largura: 110 },
          { key: 'lote_tamanho', label: 'Lote', alinhar: 'numero', largura: 90, render: (r) => `${qtd(r.lote_tamanho)} ${r.unidade}` },
          { key: 'amostra', label: 'Amostra', alinhar: 'numero', largura: 80, render: (r) => (r.tipo === 'total' ? 'Total' : qtd(r.amostra)) },
          { key: 'reprovadas', label: 'Defeitos', alinhar: 'numero', largura: 80, render: (r) => (r.resultado === 'pendente' ? '' : qtd(r.reprovadas)) },
          { key: 'rnc', label: 'RNC', alinhar: 'numero', largura: 70 },
          { key: 'inspetor', label: 'Inspetor', largura: 130 },
          { key: 'inspecionado_em', label: 'Inspecionada em', alinhar: 'centro', largura: 120, render: (r) => dataBr(r.inspecionado_em) },
        ]}
        acoes={(r) => (
          <>
            {r.resultado === 'pendente' && podeInspecionar ? <BotaoAcao icone={BadgeCheck} titulo="Inspecionar" descricao="Lança as medidas e registra o resultado" tom="verde" onClick={() => void abrir(r)} /> : <Vazio icone={BadgeCheck} titulo="Inspecionar" />}
            <BotaoAcao icone={Eye} titulo="Consultar" descricao="Medidas e resultado" onClick={() => void abrir(r)} />
          </>
        )}
      />
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
