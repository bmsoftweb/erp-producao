import { useCallback, useEffect, useState } from 'react';
import { Eye, Pencil, Save } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { api, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { SUPRIMENTOS, TIPOS } from '@/lib/itens';

const TH = 'py-1.5 px-2 font-semibold';
const TR = 'text-left text-stone-500 border-b border-stone-200 dark:border-stone-800';
const CAMPOS: [string, string, number][] = [
  ['estoque_minimo', 'Estoque mínimo', 4], ['estoque_seguranca', 'Estoque de segurança', 4], ['lote_minimo', 'Lote mínimo', 4], ['lote_multiplo', 'Lote múltiplo', 4], ['lead_time_dias', 'Prazo (dias)', 0],
];
const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesBr = (p: string) => `${NOMES_MES[Number(p.slice(5, 7)) - 1]}/${p.slice(2, 4)}`;
const ch = (v: unknown) => String(v ?? 0);

interface Dados { produto: Registro; variantes: Registro[]; parametros: Registro[]; previsoes: Registro[]; meses: string[] }

/** Um item: parâmetros (produto e variantes) e previsão mensal */
function TelaItem({ id, onVoltar }: { id: number; onVoltar: (gravou: boolean) => void }) {
  const { pode } = useContexto();
  const edita = pode('pcp.mrp.executar');
  const [d, setD] = useState<Dados | null>(null);
  /** chave da variante (0 = produto) → campos */
  const [par, setPar] = useState<Record<string, Registro>>({});
  /** `variante|período` → quantidade */
  const [prev, setPrev] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    api<Dados>(`/api/planejamento/${id}`).then((x) => {
      setD(x);
      setPar(Object.fromEntries(x.parametros.map((p) => [ch(p.variante_id), p])));
      setPrev(Object.fromEntries(x.previsoes.map((p) => [`${ch(p.variante_id)}|${p.periodo}`, p.quantidade])));
    }).catch((e) => setErro(e.message));
  }, [id]);

  if (!d) return erro ? <AvisoErro mensagem={erro} onFechar={() => onVoltar(false)} /> : null;

  // Variante inativa só aparece se já tem algo gravado
  const usadas = new Set([...Object.keys(par), ...Object.keys(prev).map((k) => k.split('|')[0])]);
  const variantes = d.variantes.filter((v) => Number(v.ativo) || usadas.has(ch(v.id)));
  const linhasPar = [{ id: null, nome: variantes.length ? 'Todas as variantes' : d.produto.nome }, ...variantes];
  const linhasPrev = variantes.length ? variantes : [{ id: null, nome: d.produto.nome }];

  const salvar = async () => {
    setSalvando(true);
    try {
      await api(`/api/planejamento/${id}`, 'PUT', {
        parametros: Object.entries(par).map(([v, p]) => ({ ...p, variante_id: Number(v) || null })),
        previsoes: Object.entries(prev).map(([k, quantidade]) => ({ variante_id: Number(k.split('|')[0]) || null, periodo: k.split('|')[1], quantidade })),
      });
      onVoltar(true);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <TelaCheia larga onVoltar={() => onVoltar(false)} onSubmit={edita ? salvar : undefined} rotuloPrincipal="Salvar" iconePrincipal={<Save className="w-4 h-4" />} salvando={salvando} rodape={`Produto #${id} • quantidades em ${d.produto.unidade}`}>
      <ResumoRegistro titulo={`Planejamento • ${TIPOS[d.produto.tipo_item] ?? ''} ${SUPRIMENTOS[d.produto.suprimento] ? `(${SUPRIMENTOS[d.produto.suprimento].toLowerCase()})` : ''}`} nome={d.produto.nome} sku={d.produto.sku} id={id} />

      <section className="max-w-5xl">
        <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Parâmetros da filial</h3>
        <p className="text-[11px] text-stone-500 dark:text-stone-400">
          {variantes.length ? 'A linha da variante vence a de "Todas as variantes"; deixe a variante zerada para usar a do produto. ' : ''}
          Prazo = dias de fabricação, de compra ou do terceiro. Zerado = sem parâmetro.
        </p>
        <table className="planilha solta mt-1 w-full text-xs">
          <thead><tr className={TR}><th className={TH}>{variantes.length ? 'Variante' : 'Produto'}</th>{CAMPOS.map(([k, n]) => <th key={k} className={`${TH} text-right w-36`}>{n}</th>)}</tr></thead>
          <tbody>
            {linhasPar.map((v) => (
              <tr key={ch(v.id)} className="border-b border-stone-100 dark:border-stone-800/60">
                <td className={`px-2 py-1.5 ${v.id ? '' : 'font-semibold'}`}>{v.nome}</td>
                {CAMPOS.map(([k, n, casas]) => (
                  <td key={k} className="px-2">
                    <NumberField disabled={!edita} scale={casas} value={par[ch(v.id)]?.[k] ?? ''} onChange={(x) => setPar((p) => ({ ...p, [ch(v.id)]: { ...p[ch(v.id)], [k]: x } }))} className={INPUT_CLASS} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">Previsão de vendas (por mês)</h3>
        <p className="text-[11px] text-stone-500 dark:text-stone-400">Entra no MRP como demanda do mês, junto com os pedidos.</p>
        <div className="overflow-x-auto">
          <table className="planilha solta mt-1 text-xs">
            <thead>
              <tr className={TR}>
                <th className={`${TH} min-w-56`}>{variantes.length ? 'Variante' : 'Produto'}</th>
                {d.meses.map((m) => <th key={m} className={`${TH} text-right w-24`}>{mesBr(m)}</th>)}
                <th className={`${TH} text-right w-28`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {linhasPrev.map((v) => (
                <tr key={ch(v.id)} className="border-b border-stone-100 dark:border-stone-800/60">
                  <td className="px-2 py-1.5">{v.nome}</td>
                  {d.meses.map((m) => (
                    <td key={m} className="px-2">
                      <NumberField disabled={!edita} scale={0} value={prev[`${ch(v.id)}|${m}`] ?? ''} onChange={(x) => setPrev((p) => ({ ...p, [`${ch(v.id)}|${m}`]: x }))} className={INPUT_CLASS} />
                    </td>
                  ))}
                  <td className="px-2 text-right tabular-nums">{qtd(d.meses.reduce((t, m) => t + Number(prev[`${ch(v.id)}|${m}`] || 0), 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </TelaCheia>
  );
}

/** Parâmetros de planejamento e previsão de vendas dos itens, por filial (entrada do MRP) */
export default function PlanejamentoPage() {
  const { pode, perfis } = useContexto();
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [aberto, setAberto] = useState<number | null>(null);
  const [filtro, setFiltro] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/planejamento'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  if (aberto) return <TelaItem id={aberto} onVoltar={(gravou) => (setAberto(null), gravou && void recarregar())} />;

  const tem = (l: Registro) => ['estoque_minimo', 'estoque_seguranca', 'lote_minimo', 'lote_multiplo', 'lead_time_dias'].some((k) => Number(l[k])) || Number(l.variantes) > 0;
  const mostradas = filtro === 'com' ? linhas.filter(tem) : filtro === 'sem' ? linhas.filter((l) => !tem(l)) : filtro === 'previsao' ? linhas.filter((l) => Number(l.previsao)) : linhas;
  const num = (k: string) => (r: Registro) => (Number(r[k]) ? qtd(r[k]) : '');
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {!perfis.usa_mrp && (
        <p className="mx-5 mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          O MRP está desligado nesta filial (Configurações › Perfis). Os parâmetros podem ser preenchidos, mas só são usados com ele ligado.
        </p>
      )}
      <ListaCrm
        className="flex-1"
        id="planejamento"
        linhas={mostradas}
        carregando={carregando}
        chave={(r) => r.id!}
        onEditar={(r) => setAberto(r.id!)}
        vazio="Nenhum item classificado. Classifique os produtos em Engenharia › Itens."
        barraExtra={
          <select aria-label="Filtro" value={filtro} onChange={(e) => setFiltro(e.target.value)} className={INPUT_CLASS} style={{ width: 190 }}>
            <option value="">Todos os itens</option>
            <option value="com">Com parâmetros</option>
            <option value="sem">Sem parâmetros</option>
            <option value="previsao">Com previsão</option>
          </select>
        }
        colunas={[
          { key: 'sku', label: 'Código', largura: 120 },
          { key: 'nome', label: 'Produto', largura: 280 },
          { key: 'unidade', label: 'Un.', largura: 60 },
          { key: 'tipo_item', label: 'Tipo do item', largura: 130, render: (r) => TIPOS[r.tipo_item] ?? '' },
          { key: 'suprimento', label: 'Suprimento', largura: 110, render: (r) => SUPRIMENTOS[r.suprimento] ?? '' },
          { key: 'estoque_minimo', label: 'Mínimo', alinhar: 'numero', largura: 95, render: num('estoque_minimo') },
          { key: 'estoque_seguranca', label: 'Segurança', alinhar: 'numero', largura: 95, render: num('estoque_seguranca') },
          { key: 'lote_minimo', label: 'Lote mín.', alinhar: 'numero', largura: 95, render: num('lote_minimo') },
          { key: 'lote_multiplo', label: 'Múltiplo', alinhar: 'numero', largura: 90, render: num('lote_multiplo') },
          { key: 'lead_time_dias', label: 'Prazo (dias)', alinhar: 'numero', largura: 95, render: num('lead_time_dias') },
          { key: 'variantes', label: 'Variantes c/ parâm.', alinhar: 'numero', largura: 120, render: num('variantes') },
          { key: 'previsao', label: 'Previsão 12 meses', alinhar: 'numero', largura: 125, render: num('previsao') },
          { key: 'nivel_baixo', label: 'Nível', alinhar: 'numero', largura: 70 },
        ]}
        acoes={(r) => (pode('pcp.mrp.executar')
          ? <BotaoAcao icone={Pencil} titulo="Editar" descricao="Parâmetros e previsão do item" onClick={() => setAberto(r.id!)} />
          : <BotaoAcao icone={Eye} titulo="Consultar" descricao="Abre o item, sem alterar" onClick={() => setAberto(r.id!)} />)}
      />
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
