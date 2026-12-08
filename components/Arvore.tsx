import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Loader2, Search, TriangleAlert, Wrench } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { ICONES, TIPOS } from '@/lib/itens';
import type { Explodido, No, OperacaoNo } from '../server/explosao';

/** Árvore do produto, lista explodida e onde é usado (contas em server/explosao.ts) */

type Totais = { material: number; operacoes: number; total: number };
interface Uso { chave: string; nivel: number; produto_id: number; sku: string; nome: string; unidade: string; tipo_item: string | null; revisao: string; quantidade: number; quantidade_base: number; consumo: string; filhos: Uso[] }

const TH = 'px-2 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 whitespace-nowrap border-b border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-950';
const TD = 'px-2 py-1.5 border-b border-stone-100 dark:border-stone-800 whitespace-nowrap';
const NUM = `${TD} text-right tabular-nums`;
const BOTAO = 'flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-40';

const Tabela: React.FC<{ colunas: [string, 'esq' | 'dir' | 'centro'][]; children: React.ReactNode }> = ({ colunas, children }) => (
  <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
    <table className="w-full text-xs">
      <thead><tr>{colunas.map(([r, a]) => <th key={r} className={`${TH} ${a === 'dir' ? 'text-right' : a === 'centro' ? 'text-center' : 'text-left'}`}>{r}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

const Icone: React.FC<{ tipo: string | null }> = ({ tipo }) => {
  const I = ICONES[tipo ?? ''] ?? ICONES[''];
  return <span title={TIPOS[tipo ?? ''] ?? 'Sem classificação'} className="shrink-0"><I className={`w-3.5 h-3.5 ${tipo ? 'text-lime-600 dark:text-lime-500' : 'text-stone-400'}`} /></span>;
};

/** Primeira célula: recuo pelo nível, abre/fecha, ícone e código */
const Codigo: React.FC<{ nivel: number; aberto?: boolean; onAlternar?: () => void; icone: React.ReactNode; children: React.ReactNode }> = ({ nivel, aberto, onAlternar, icone, children }) => (
  <td className={TD}>
    <div className="flex items-center gap-1.5" style={{ paddingLeft: nivel * 18 }}>
      {onAlternar ? (
        <button type="button" onClick={onAlternar} title={aberto ? 'Fechar' : 'Abrir'} aria-expanded={aberto} className="p-0.5 rounded text-stone-500 hover:bg-stone-200 dark:hover:bg-stone-700 cursor-pointer">
          {aberto ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
      ) : <span className="w-[18px]" />}
      {icone}
      <span className="font-mono">{children}</span>
    </div>
  </td>
);

/** Chaves abertas; sem escolha, tudo aberto */
const useAbertos = () => {
  const [fechados, setFechados] = useState<Set<string>>(new Set());
  return {
    aberto: (k: string) => !fechados.has(k),
    alternar: (k: string) => setFechados((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }),
    abrir: (ks: string[]) => setFechados((s) => new Set([...s].filter((k) => !ks.includes(k)))),
    fecharSo: (ks: string[]) => setFechados(new Set(ks)),
  };
};

const descendentes = <T extends { chave: string; filhos: T[] }>(n: T): T[] => [n, ...n.filhos.flatMap(descendentes)];

const Busca: React.FC<{ valor: string; onMuda: (v: string) => void }> = ({ valor, onMuda }) => (
  <div className="relative w-64">
    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-stone-400 pointer-events-none" />
    <input value={valor} onFocus={(e) => e.target.select()} onChange={(e) => onMuda(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} placeholder="Localizar na estrutura…" className={INPUT_CLASS} style={{ paddingLeft: 34 }} />
  </div>
);

const acha = (n: { sku: string; nome: string }, t: string) => !!t && `${n.sku} ${n.nome}`.toLowerCase().includes(t);
const ACHADO = 'bg-amber-100 dark:bg-amber-900/40';

/** Nós acima dos que a busca encontrou: precisam estar abertos para eles aparecerem */
function caminhos<T extends { chave: string; sku: string; nome: string; filhos: T[] }>(raizes: T[], t: string): string[] {
  const ks: string[] = [];
  const descer = (n: T): boolean => {
    const dentro = n.filhos.map(descer).some(Boolean);
    if (dentro) ks.push(n.chave);
    return dentro || acha(n, t);
  };
  raizes.forEach(descer);
  return ks;
}

const Aviso: React.FC<{ texto: string }> = ({ texto }) => <span title={texto} className="text-amber-600 shrink-0"><TriangleAlert className="w-3.5 h-3.5" /></span>;
const Marca: React.FC<{ children: React.ReactNode; dica: string }> = ({ children, dica }) => <span title={dica} className="px-1.5 rounded bg-stone-100 dark:bg-stone-800 text-[10px] text-stone-500 dark:text-stone-400">{children}</span>;

/** Material comprado e operações de cada nível (o custo do subconjunto está nos níveis de dentro dele): a soma é o total da ficha */
function porNivel(raiz: No) {
  const m = new Map<number, { itens: number; material: number; operacoes: number }>();
  for (const n of descendentes(raiz)) {
    const de = (nivel: number) => m.get(nivel) ?? m.set(nivel, { itens: 0, material: 0, operacoes: 0 }).get(nivel)!;
    const x = de(n.nivel);
    x.itens++;
    if (!n.ficha_id) x.material += n.custo_total;
    x.operacoes += n.operacoes.reduce((s, o) => s + o.custo_total, 0);
  }
  return [...m].sort((a, b) => a[0] - b[0]);
}

/** Texto do CSV: aspas dobradas, e apóstrofo antes do que o Excel leria como fórmula */
const csv = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

interface Props {
  ficha: { id: number; produto_id: number; variante_id: number | null; revisao: string; quantidade_base: string | number };
  produto: { sku: string; unidade: string; variantes: { id: number; nome: string; ativo: number }[] };
  /** A ficha tem alteração não salva: a árvore mostra o que está gravado */
  pendente?: boolean;
}

export const Arvore: React.FC<Props> = ({ ficha, produto, pendente }) => {
  const { usa_custos: custos } = useContexto().perfis;
  const [visao, setVisao] = useState<'arvore' | 'explodida' | 'usado'>('arvore');
  const [variante, setVariante] = useState(String(ficha.variante_id ?? ''));
  const [quantidade, setQuantidade] = useState(String(ficha.quantidade_base));
  const [dados, setDados] = useState<{ arvore?: No; itens?: Explodido[]; totais: Totais } | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const { aberto, alternar, abrir, fecharSo } = useAbertos();

  useEffect(() => {
    if (visao === 'usado' || !Number(quantidade)) return;
    let vivo = true;
    const t = setTimeout(async () => {
      setCarregando(true);
      try {
        const d = await api(`/api/fichas/${ficha.id}/arvore?${new URLSearchParams({ variante, qtd: quantidade, visao })}`);
        if (vivo) setDados(d);
      } catch (e: any) {
        if (vivo) (setDados(null), setErro(e.message));
      } finally {
        if (vivo) setCarregando(false);
      }
    }, 300);
    return () => (clearTimeout(t), void (vivo = false));
  }, [ficha.id, variante, quantidade, visao]);

  const t = busca.trim().toLowerCase();
  const buscar = (v: string) => {
    setBusca(v);
    if (v.trim() && dados?.arvore) abrir(caminhos([dados.arvore], v.trim().toLowerCase()));
  };

  const exportar = () => {
    const n = (v: number, casas: number) => v.toFixed(casas).replace('.', ',');
    const linhas = dados!.itens!.map((i) => [csv(i.sku), csv(i.nome), csv(i.variante ?? ''), csv(TIPOS[i.tipo_item ?? ''] ?? ''), csv(i.unidade), n(i.quantidade, 4), i.folha ? 'Não' : 'Sim', ...(custos ? [n(i.custo_unitario, 4), n(i.custo_total, 2)] : [])].join(';'));
    const cab = ['Código', 'Descrição', 'Variante', 'Tipo', 'Unidade', 'Quantidade', 'Subconjunto', ...(custos ? ['Custo unitário', 'Custo total'] : [])].join(';');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${[cab, ...linhas].join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `explodida_${produto.sku}_rev${ficha.revisao}.csv`.replace(/[^\w.-]+/g, '_');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const linhaOperacao = (o: OperacaoNo, nivel: number) => (
    <tr key={o.chave} className="text-stone-500 dark:text-stone-400">
      <td className={`${TD} text-center`} />
      <Codigo nivel={nivel} icone={<span title={o.tipo === 'externa' ? 'Operação externa' : 'Operação'}><Wrench className="w-3.5 h-3.5 text-stone-400" /></span>}>{o.sequencia}</Codigo>
      <td className={TD}>{o.descricao}</td>
      <td className={NUM} /><td className={NUM}>{o.tipo === 'externa' ? '' : qtd(o.minutos)}</td><td className={TD}>{o.tipo === 'externa' ? '' : 'min'}</td><td className={NUM} />
      {custos && <><td className={NUM} /><td className={NUM}>{moeda(o.custo_total)}</td></>}
    </tr>
  );
  const linha = (n: No): React.ReactNode[] => {
    const temDentro = n.filhos.length + n.operacoes.length > 0;
    return [
      <tr key={n.chave} className={`${acha(n, t) ? ACHADO : ''} ${n.reserva ? 'opacity-50' : ''} ${n.nivel ? '' : 'font-semibold'}`}>
        <td className={`${TD} text-center tabular-nums`}>{n.nivel}</td>
        <Codigo nivel={n.nivel} aberto={aberto(n.chave)} onAlternar={temDentro ? () => alternar(n.chave) : undefined} icone={<Icone tipo={n.tipo_item} />}>{n.sku}</Codigo>
        <td className={TD}>
          <div className="flex items-center gap-1.5">
            {n.nome}{n.variante && ` — ${n.variante}`}
            {n.revisao && <Marca dica="Revisão da ficha usada">rev. {n.revisao}</Marca>}
            {n.fantasma && <Marca dica="Veio deste conjunto fantasma, que não vira ordem nem estoque">{n.fantasma}</Marca>}
            {n.opcional && <Marca dica="Componente opcional, contado na soma">opcional</Marca>}
            {n.reserva && <Marca dica="Substituto do primeiro do grupo alternativo: não entra na soma">alternativo</Marca>}
            {n.aviso && <Aviso texto={n.aviso} />}
          </div>
        </td>
        <td className={NUM}>{n.nivel ? qtd(n.qtd_por_pai) : ''}</td>
        <td className={NUM}>{qtd(n.quantidade)}</td>
        <td className={TD}>{n.unidade}</td>
        <td className={NUM}>{n.perda_pct ? qtd(n.perda_pct) : ''}</td>
        {custos && <><td className={NUM}>{qtd(n.custo_unitario)}</td><td className={NUM}>{moeda(n.custo_total)}</td></>}
      </tr>,
      ...(aberto(n.chave) ? [...n.operacoes.map((o) => linhaOperacao(o, n.nivel + 1)), ...n.filhos.flatMap(linha)] : []),
    ];
  };

  const VISOES = { arvore: 'Árvore', explodida: 'Explodida', usado: 'Onde é usado' } as const;
  const comCusto: [string, 'dir'][] = custos ? [['Custo unit.', 'dir'], ['Custo total', 'dir']] : [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-stone-300 dark:border-stone-700 overflow-hidden">
          {(Object.keys(VISOES) as (keyof typeof VISOES)[]).map((v) => (
            <button key={v} type="button" aria-pressed={visao === v} onClick={() => (setDados(null), setVisao(v))} className={`px-3 py-2 text-xs font-semibold cursor-pointer ${visao === v ? 'bg-blue-600 text-white' : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'}`}>{VISOES[v]}</button>
          ))}
        </div>
        {visao !== 'usado' && (
          <>
            {!ficha.variante_id && produto.variantes.length > 0 && (
              <select aria-label="Variante" value={variante} onChange={(e) => setVariante(e.target.value)} className={INPUT_CLASS} style={{ width: 200 }}>
                <option value="">— sem variante —</option>
                {produto.variantes.filter((v) => Number(v.ativo)).map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
              </select>
            )}
            <div className="flex items-center gap-1.5 text-xs text-stone-500">
              <span>Quantidade</span>
              <div className="w-32"><NumberField scale={4} value={quantidade} onChange={setQuantidade} className={INPUT_CLASS} /></div>
              <span>{produto.unidade}</span>
            </div>
          </>
        )}
        {visao === 'arvore' && (
          <>
            <Busca valor={busca} onMuda={buscar} />
            <button type="button" className={BOTAO} onClick={() => fecharSo([])}>Abrir tudo</button>
            <button type="button" className={BOTAO} disabled={!dados?.arvore} onClick={() => fecharSo(descendentes(dados!.arvore!).filter((n) => n.nivel > 0).map((n) => n.chave))}>Fechar tudo</button>
          </>
        )}
        {visao === 'explodida' && <button type="button" className={BOTAO} disabled={!dados?.itens?.length} onClick={exportar}><Download className="w-3.5 h-3.5" /> Exportar CSV</button>}
        {carregando && <Loader2 className="w-4 h-4 animate-spin text-stone-400" />}
      </div>
      {pendente && <p className="text-xs text-amber-700 dark:text-amber-400">A ficha tem alterações não salvas. Salve para atualizar esta visão.</p>}

      {visao === 'usado' && <OndeUsado produtoId={ficha.produto_id} />}

      {visao === 'arvore' && dados?.arvore && (
        <>
          <Tabela colunas={[['Nível', 'centro'], ['Código', 'esq'], ['Descrição', 'esq'], ['Qtd. por pai', 'dir'], ['Qtd. total', 'dir'], ['Un.', 'esq'], ['Perda (%)', 'dir'], ...comCusto]}>{linha(dados.arvore)}</Tabela>
          {custos && (
            <div className="max-w-xl">
              <Tabela colunas={[['Nível', 'centro'], ['Itens', 'dir'], ['Material', 'dir'], ['Operações', 'dir'], ['Total', 'dir']]}>
                {porNivel(dados.arvore).map(([n, x]) => (
                  <tr key={n}><td className={`${TD} text-center`}>{n}</td><td className={NUM}>{x.itens}</td><td className={NUM}>{moeda(x.material)}</td><td className={NUM}>{moeda(x.operacoes)}</td><td className={NUM}>{moeda(x.material + x.operacoes)}</td></tr>
                ))}
                <tr className="font-semibold"><td className={`${TD} text-center`}>Ficha</td><td className={NUM} /><td className={NUM}>{moeda(dados.totais.material)}</td><td className={NUM}>{moeda(dados.totais.operacoes)}</td><td className={NUM}>{moeda(dados.totais.total)}</td></tr>
              </Tabela>
            </div>
          )}
        </>
      )}

      {visao === 'explodida' && dados?.itens && (
        <Tabela colunas={[['Código', 'esq'], ['Descrição', 'esq'], ['Tipo', 'esq'], ['Qtd. total', 'dir'], ['Un.', 'esq'], ...comCusto]}>
          {dados.itens.map((i) => (
            <tr key={i.chave}>
              <Codigo nivel={0} icone={<Icone tipo={i.tipo_item} />}>{i.sku}</Codigo>
              <td className={TD}>{i.nome}{i.variante && ` — ${i.variante}`} {!i.folha && <Marca dica="O custo dele já está nos componentes, que também estão na lista">subconjunto</Marca>}</td>
              <td className={TD}>{TIPOS[i.tipo_item ?? ''] ?? '—'}</td>
              <td className={NUM}>{qtd(i.quantidade)}</td><td className={TD}>{i.unidade}</td>
              {custos && <><td className={NUM}>{qtd(i.custo_unitario)}</td><td className={NUM}>{moeda(i.custo_total)}</td></>}
            </tr>
          ))}
          {!dados.itens.length && <tr><td colSpan={7} className="p-6 text-center text-stone-400">A ficha não tem componentes.</td></tr>}
        </Tabela>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
};

/** Árvore invertida: quem usa o produto, direto e nos níveis acima, pelas fichas vigentes */
export const OndeUsado: React.FC<{ produtoId: number }> = ({ produtoId }) => {
  const [dados, setDados] = useState<{ produto: { sku: string; nome: string; unidade: string }; usos: Uso[] } | null>(null);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const { aberto, alternar, abrir } = useAbertos();
  useEffect(() => {
    let vivo = true;
    api(`/api/itens/${produtoId}/onde-usado`).then((d) => vivo && setDados(d)).catch((e) => vivo && setErro(e.message));
    return () => void (vivo = false);
  }, [produtoId]);
  const t = busca.trim().toLowerCase();
  const total = useMemo(() => new Set(dados?.usos.flatMap(descendentes).map((u) => u.produto_id)).size, [dados]);

  const linha = (u: Uso): React.ReactNode[] => [
    <tr key={u.chave} className={acha(u, t) ? ACHADO : ''}>
      <td className={`${TD} text-center tabular-nums`}>{u.nivel}</td>
      <Codigo nivel={u.nivel - 1} aberto={aberto(u.chave)} onAlternar={u.filhos.length ? () => alternar(u.chave) : undefined} icone={<Icone tipo={u.tipo_item} />}>{u.sku}</Codigo>
      <td className={TD}>{u.nome}</td>
      <td className={`${TD} text-center`}>{u.revisao}</td>
      <td className={NUM}>{qtd(u.quantidade)}</td>
      <td className={TD}>{u.consumo === 'por_lote' ? 'por lote' : `para ${qtd(u.quantidade_base)} ${u.unidade}`}</td>
    </tr>,
    ...(aberto(u.chave) ? u.filhos.flatMap(linha) : []),
  ];
  return (
    <div className="space-y-3">
      {dados && !!dados.usos.length && (
        <div className="flex items-center gap-3">
          <Busca valor={busca} onMuda={(v) => (setBusca(v), v.trim() && abrir(caminhos(dados.usos, v.trim().toLowerCase())))} />
          <span className="text-xs text-stone-500">{total === 1 ? '1 produto usa este item' : `${total} produtos usam este item`}, direto ou por dentro de outro.</span>
        </div>
      )}
      {!dados && !erro && <Loader2 className="w-5 h-5 animate-spin text-stone-400" />}
      {dados && (dados.usos.length
        ? <Tabela colunas={[['Nível', 'centro'], ['Código', 'esq'], ['Usado em', 'esq'], ['Revisão', 'centro'], ['Quantidade', 'dir'], ['Base', 'esq']]}>{dados.usos.flatMap(linha)}</Tabela>
        : <p className="text-xs text-stone-400">Nenhuma ficha vigente usa este item.</p>)}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
};
