import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ExternalLink, ListTree, Loader2, Paperclip, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, semOpcao, Texto, type Registro } from '@/components/Cadastro';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Campo, GradeCampos, INPUT_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { BAIXAS } from '@/lib/itens';

/** Abas editáveis da ficha: cada uma é uma grade com os campos principais e o resto no detalhe da linha */

/** Linha das grades: `k` identifica também as que ainda não foram gravadas */
export type Linha = Registro & { k: string };
export interface DadosFicha {
  ficha: Registro;
  operacoes: Linha[];
  itens: Linha[];
  subprodutos: Linha[];
  anexos: Linha[];
  produtos: Record<number, any>;
}
export interface PropsAba {
  d: DadosFicha;
  muda: (parte: Partial<DadosFicha>) => void;
  bloqueado: boolean;
  apoio: Record<string, Registro[]>;
}

let contador = 0;
export const novaChave = () => `n${++contador}`;

const BOTAO = 'flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-40';
const num = (valor: unknown, onMuda: (v: string) => void, scale = 0, extra: { required?: boolean; placeholder?: string; allowNegative?: boolean } = {}) => (
  <NumberField scale={scale} value={valor as string} onChange={onMuda} className={INPUT_CLASS} {...extra} />
);
/** O registro gravado pode ser de outra filial do grupo e não vir na lista desta */
const comAtual = (opcoes: Registro[], id: unknown, nome: unknown): Registro[] => (!id || opcoes.some((o) => o.id === id) ? opcoes : [...opcoes, { id: Number(id), nome: `${nome ?? `#${id}`} (outra filial)`, ativo: 1 }]);

const BotaoLinha: React.FC<{ icone: LucideIcon; titulo: string; onClick: () => void; disabled?: boolean; perigo?: boolean; ativo?: boolean }> = ({ icone: I, titulo, onClick, disabled, perigo, ativo }) => (
  <button type="button" title={titulo} aria-label={titulo} disabled={disabled} onClick={onClick}
    className={`p-1 rounded cursor-pointer disabled:opacity-25 disabled:cursor-default ${ativo ? 'text-blue-600' : 'text-stone-400'} ${perigo ? 'hover:text-rose-600' : 'hover:text-blue-600'}`}>
    <I className="w-4 h-4" />
  </button>
);

interface Coluna { label: string; largura: number; dir?: boolean; render: (l: Linha, muda: (p: Registro) => void, i: number) => React.ReactNode }
interface PropsGrade {
  linhas: Linha[];
  onMuda: (l: Linha[]) => void;
  colunas: Coluna[];
  /** Campos menos usados, abertos pela seta da linha */
  detalhe?: (l: Linha, muda: (p: Registro) => void) => React.ReactNode;
  acoes?: (l: Linha) => React.ReactNode;
  /** Setas de subir e descer (a ordem vale: o primeiro de um grupo alternativo é o usado) */
  ordenar?: boolean;
  bloqueado: boolean;
  nome: (l: Linha) => string;
  incluir: React.ReactNode;
  vazio: string;
}

const Grade: React.FC<PropsGrade> = ({ linhas, onMuda, colunas, detalhe, acoes, ordenar, bloqueado, nome, incluir, vazio }) => {
  const [abertas, setAbertas] = useState<string[]>([]);
  const [remover, setRemover] = useState<Linha | null>(null);
  // Linha incluída: o foco vai para o primeiro campo obrigatório vazio dela
  const corpo = useRef<HTMLTableSectionElement>(null);
  const quantas = useRef(linhas.length);
  useEffect(() => {
    if (linhas.length > quantas.current) [...(corpo.current?.lastElementChild?.querySelectorAll<HTMLInputElement>('input[required], select[required]') ?? [])].find((c) => !c.value)?.focus();
    quantas.current = linhas.length;
  }, [linhas.length]);
  const mudaLinha = (k: string) => (p: Registro) => onMuda(linhas.map((l) => (l.k === k ? { ...l, ...p } : l)));
  const mover = (i: number, para: number) => {
    const n = [...linhas];
    n.splice(para, 0, ...n.splice(i, 1));
    onMuda(n);
  };
  const th = 'px-1.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 whitespace-nowrap';
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
        <table className="planilha w-full text-xs">
          <thead>
            <tr>
              {detalhe && <th className="w-8" />}
              {colunas.map((c) => <th key={c.label} style={{ minWidth: c.largura }} className={`${th} ${c.dir ? 'text-right' : 'text-left'}`}>{c.label}</th>)}
              <th className={`${th} text-center w-px sticky right-0 bg-stone-50 dark:bg-stone-950`}>Ações</th>
            </tr>
          </thead>
          <tbody ref={corpo}>
            {linhas.map((l, i) => {
              const aberta = abertas.includes(l.k);
              return (
                <React.Fragment key={l.k}>
                  <tr>
                    {detalhe && (
                      <td className="text-center"><BotaoLinha icone={aberta ? ChevronDown : ChevronRight} titulo={aberta ? 'Fechar os detalhes' : 'Mais campos'} onClick={() => setAbertas((a) => (aberta ? a.filter((k) => k !== l.k) : [...a, l.k]))} /></td>
                    )}
                    {colunas.map((c) => <td key={c.label} className={`px-1.5 py-1 ${c.dir ? 'text-right' : ''}`}><fieldset disabled={bloqueado} className="min-w-0">{c.render(l, mudaLinha(l.k), i)}</fieldset></td>)}
                    <td className="px-1.5 whitespace-nowrap sticky right-0 bg-white dark:bg-stone-900">
                      <div className="flex items-center justify-center gap-0.5">
                        {acoes?.(l)}
                        {ordenar && <><BotaoLinha icone={ArrowUp} titulo="Subir" disabled={bloqueado || !i} onClick={() => mover(i, i - 1)} /><BotaoLinha icone={ArrowDown} titulo="Descer" disabled={bloqueado || i === linhas.length - 1} onClick={() => mover(i, i + 1)} /></>}
                        <BotaoLinha icone={Trash2} titulo="Remover" perigo disabled={bloqueado} onClick={() => setRemover(l)} />
                      </div>
                    </td>
                  </tr>
                  {detalhe && aberta && (
                    <tr className="bg-stone-50/60 dark:bg-stone-950/40">
                      <td /><td colSpan={colunas.length + 1} className="livre px-3 py-3"><fieldset disabled={bloqueado} className="min-w-0 max-w-5xl"><GradeCampos>{detalhe(l, mudaLinha(l.k))}</GradeCampos></fieldset></td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {!linhas.length && <tr><td colSpan={colunas.length + 2} className="p-8 text-center text-stone-400">{vazio}</td></tr>}
          </tbody>
        </table>
      </div>
      {!bloqueado && <div className="flex gap-2">{incluir}</div>}
      {remover && (
        <ConfirmDialog titulo="Remover da ficha" mensagem={`Remover “${nome(remover)}”? A remoção só vale depois de salvar a ficha.`} confirmar="Remover" onConfirmar={() => (onMuda(linhas.filter((l) => l.k !== remover.k)), setRemover(null))} onCancelar={() => setRemover(null)} />
      )}
    </div>
  );
};

/** Pesquisa de produto que já traz unidade, variantes e revisões dele para a ficha */
const useProduto = ({ d, muda }: PropsAba) => {
  const [pedido, setPedido] = useState<{ filtros?: string; fim: (id: number, produtos: Record<number, any>) => Partial<DadosFicha> } | null>(null);
  const [erro, setErro] = useState('');
  const janela = (
    <>
      {pedido && (
        <PesquisaCatalogo tipo="produtos" titulo="Produto" filtros={pedido.filtros} onFechar={() => setPedido(null)}
          onEscolher={async (l) => {
            const fim = pedido.fim;
            setPedido(null);
            try {
              const produtos = { ...d.produtos, ...(await api(`/api/itens/detalhe?ids=${l.id}`)) };
              muda({ ...fim(l.id, produtos), produtos });
            } catch (e: any) {
              setErro(e.message);
            }
          }}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
  return { pesquisar: (fim: (id: number) => Partial<DadosFicha>, filtros?: string) => setPedido({ fim, filtros }), janela };
};

const nomeDe = (d: DadosFicha, id: unknown) => { const p = d.produtos[Number(id)]; return p ? `${p.sku} — ${p.nome}` : ''; };
const trocar = (l: Linha[], k: string, p: Registro) => l.map((x) => (x.k === k ? { ...x, ...p } : x));

const Variante: React.FC<{ produto: any; valor: unknown; onMuda: (v: number | null) => void; vazio?: string }> = ({ produto, valor, onMuda, vazio = '— sem variante —' }) =>
  produto?.variantes.length ? <Escolha valor={valor} onMuda={onMuda} vazio={vazio} opcoes={produto.variantes} /> : <span className="px-2 text-stone-400">Sem variantes</span>;

const Operacao: React.FC<{ d: DadosFicha; valor: unknown; onMuda: (k: string | null) => void }> = ({ d, valor, onMuda }) => (
  <select aria-label="Operação" value={String(valor ?? '')} onChange={(e) => onMuda(e.target.value || null)} className={INPUT_CLASS}>
    <option value="">— nenhuma —</option>
    {d.operacoes.map((o) => <option key={o.k} value={o.k}>{o.sequencia} — {o.descricao}</option>)}
  </select>
);

// ---------------------------------------------------------------- Componentes

const REGRAS: Record<string, string> = { fixa: 'Fixa', mesma_do_pai: 'Mesma do pai', por_regra: 'Por regras' };

export const Componentes: React.FC<PropsAba> = (p) => {
  const { d, muda, bloqueado, apoio } = p;
  const { perfis } = useContexto();
  const { pesquisar, janela } = useProduto(p);
  const [regras, setRegras] = useState<string | null>(null);
  const emRegras = d.itens.find((i) => i.k === regras);
  const novo = (produto_id: number): Linha => ({
    k: novaChave(), produto_id, variante_id: null, regra_variante: 'fixa', subficha_id: null, quantidade: '', consumo: 'por_unidade', perda_pct: null, operacao_k: null, departamento_id: null, baixa: 'padrao',
    fantasma: 0, opcional: 0, grupo_alternativo: '', observacao: '', regras: [],
  });
  return (
    <>
      <Grade
        linhas={d.itens} onMuda={(itens) => muda({ itens })} bloqueado={bloqueado} ordenar nome={(l) => nomeDe(d, l.produto_id)} vazio="Nenhum componente na ficha."
        colunas={[
          { label: 'Componente', largura: 230, render: (l) => <CampoPesquisa obrigatorio texto={nomeDe(d, l.produto_id)} vazio="Escolher o produto…" onAbrir={() => pesquisar((produto_id) => ({ itens: trocar(d.itens, l.k, { produto_id, variante_id: null, subficha_id: null, regras: [] }) }))} /> },
          ...(perfis.usa_grade ? [{
            label: 'Variante', largura: 250,
            render: (l: Linha, m: (x: Registro) => void) => (
              <div className="flex">
                <div className="w-32 shrink-0"><Opcoes valor={l.regra_variante} onMuda={(regra_variante) => m({ regra_variante })} opcoes={REGRAS} /></div>
                {l.regra_variante !== 'mesma_do_pai' && <div className="flex-1 min-w-0 self-center"><Variante produto={d.produtos[l.produto_id]} valor={l.variante_id} onMuda={(variante_id) => m({ variante_id })} /></div>}
              </div>
            ),
          }] : []),
          { label: 'Quantidade', largura: 110, dir: true, render: (l, m) => num(l.quantidade, (quantidade) => m({ quantidade }), 4, { required: true }) },
          { label: 'Un.', largura: 40, render: (l) => d.produtos[l.produto_id]?.unidade },
          { label: 'Consumo', largura: 130, render: (l, m) => <Opcoes valor={l.consumo} onMuda={(consumo) => m({ consumo })} opcoes={{ por_unidade: 'Por unidade', por_lote: 'Por lote' }} /> },
          { label: 'Perda (%)', largura: 90, dir: true, render: (l) => (l.perda_pct === null ? <span title="A do item. Para mudar só nesta ficha, abra os detalhes da linha" className="text-stone-400 tabular-nums">{qtd(d.produtos[l.produto_id]?.refugo_pct)}</span> : <span className="font-semibold tabular-nums">{qtd(l.perda_pct)}</span>) },
          { label: 'Operação de consumo', largura: 180, render: (l, m) => <Operacao d={d} valor={l.operacao_k} onMuda={(operacao_k) => m({ operacao_k })} /> },
        ]}
        acoes={(l) => perfis.usa_grade && <BotaoLinha icone={ListTree} titulo={l.regra_variante === 'por_regra' ? `Regras (${l.regras.length})` : 'Regras: escolha a variante "Por regras"'} ativo={l.regra_variante === 'por_regra' && l.regras.length > 0} disabled={l.regra_variante !== 'por_regra'} onClick={() => setRegras(l.k)} />}
        detalhe={(l, m) => (
          <>
            <Campo rotulo="Perda própria nesta ficha" dica="Desligada, vale a perda do item"><Toggle checked={l.perda_pct !== null} onChange={(v) => m({ perda_pct: v ? d.produtos[l.produto_id]?.refugo_pct ?? 0 : null })} /></Campo>
            {l.perda_pct !== null && <Campo rotulo="Perda (%)">{num(l.perda_pct, (v) => m({ perda_pct: v || 0 }), 2)}</Campo>}
            <Campo rotulo="Baixa"><Opcoes valor={l.baixa} onMuda={(baixa) => m({ baixa })} opcoes={{ ...BAIXAS, padrao: 'A do item' }} /></Campo>
            <Campo rotulo="Departamento"><Escolha valor={l.departamento_id} onMuda={(departamento_id) => m({ departamento_id })} vazio="— nenhum —" opcoes={comAtual(apoio.departamentos, l.departamento_id, l.departamento)} /></Campo>
            <Campo rotulo="Peças">{num(l.pecas, (v) => m({ pecas: v || null }), 4)}</Campo>
            <Campo rotulo="Comprimento">{num(l.comprimento, (v) => m({ comprimento: v || null }), 4)}</Campo>
            <Campo rotulo="Largura">{num(l.largura, (v) => m({ largura: v || null }), 4)}</Campo>
            <Campo rotulo="Altura">{num(l.altura, (v) => m({ altura: v || null }), 4)}</Campo>
            <Campo rotulo="Fantasma" dica="Os componentes dele passam direto para este produto"><Toggle checked={!!Number(l.fantasma)} onChange={(v) => m({ fantasma: v ? 1 : 0 })} /></Campo>
            <Campo rotulo="Opcional"><Toggle checked={!!Number(l.opcional)} onChange={(v) => m({ opcional: v ? 1 : 0 })} /></Campo>
            <Campo rotulo="Grupo alternativo" dica="Mesmo grupo = um substitui o outro; vale o primeiro"><Texto max={10} valor={l.grupo_alternativo} onMuda={(grupo_alternativo) => m({ grupo_alternativo })} /></Campo>
            <Campo rotulo="Revisão travada" dica="Vazio = a vigente na data">
              <Escolha valor={l.subficha_id} onMuda={(subficha_id) => m({ subficha_id })} vazio="— a vigente —" rotulo={(f) => `${f.revisao} (desde ${dataBr(f.vigencia_inicio)})`} opcoes={(d.produtos[l.produto_id]?.fichas ?? []).map((f: any) => ({ ...f, ativo: 1 }))} />
            </Campo>
            <Campo rotulo="Observação" span={4}><Texto max={255} valor={l.observacao} onMuda={(observacao) => m({ observacao })} /></Campo>
          </>
        )}
        incluir={<button type="button" className={BOTAO} onClick={() => pesquisar((id) => ({ itens: [...d.itens, novo(id)] }))}><Plus className="w-3.5 h-3.5" /> Incluir componente</button>}
      />
      {emRegras && <Regras pai={d.produtos[d.ficha.produto_id]} componente={d.produtos[emRegras.produto_id]} regras={emRegras.regras} bloqueado={bloqueado} onMuda={(r) => muda({ itens: trocar(d.itens, emRegras.k, { regras: r }) })} onFechar={() => setRegras(null)} />}
      {janela}
    </>
  );
};

/** Regras da grade de um componente: para qual variante (ou valor de atributo) do produto, o que muda */
const Regras: React.FC<{ pai: any; componente: any; regras: Registro[]; bloqueado: boolean; onMuda: (r: Registro[]) => void; onFechar: () => void }> = ({ pai, componente, regras, bloqueado, onMuda, onFechar }) => {
  // As chaves ficam só nesta janela; a regra não guarda nada além dos campos da tabela
  const linhas: Linha[] = regras.map((r, i) => ({ ...r, k: String(r.k ?? r.id ?? i) }));
  return createPortal(
    <div className="fixed inset-0 z-[55] flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-stone-950/70" onClick={onFechar} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Regras da grade" className="relative w-full max-w-4xl max-h-[85vh] overflow-y-auto bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl shadow-2xl p-5 space-y-4 text-stone-800 dark:text-stone-100">
        <div>
          <h3 className="text-base font-bold">Regras de {componente?.nome}</h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">A regra da variante exata vence a do atributo. Percentuais de atributos diferentes se somam.</p>
        </div>
        {!pai?.variantes.length && <p className="text-xs text-amber-700 dark:text-amber-400">{pai?.nome} não tem variantes no cadastro: não há para o que criar regra.</p>}
        <Grade
          linhas={linhas} onMuda={onMuda} bloqueado={bloqueado} nome={() => 'esta regra'} vazio="Nenhuma regra: a quantidade e a variante são as da linha do componente."
          colunas={[
            {
              label: 'Quando o produto é', largura: 240, render: (l, m) => (
                <select required value={l.variante_pai_id ? `v${l.variante_pai_id}` : l.atributo_valor_id ? `a${l.atributo_valor_id}` : ''} className={INPUT_CLASS}
                  onChange={(e) => m({ variante_pai_id: e.target.value[0] === 'v' ? Number(e.target.value.slice(1)) : null, atributo_valor_id: e.target.value[0] === 'a' ? Number(e.target.value.slice(1)) : null })}>
                  <option value="">— escolher —</option>
                  <optgroup label="Atributo">{pai?.valores.map((v: any) => <option key={v.id} value={`a${v.id}`}>{v.nome}</option>)}</optgroup>
                  <optgroup label="Variante exata">{pai?.variantes.filter((v: any) => Number(v.ativo) || v.id === l.variante_pai_id).map((v: any) => <option key={v.id} value={`v${v.id}`}>{v.nome}</option>)}</optgroup>
                </select>
              ),
            },
            { label: 'Então', largura: 190, render: (l, m) => <Opcoes valor={l.acao} onMuda={(acao) => m({ acao })} opcoes={{ percentual: 'Aumentar ou reduzir (%)', quantidade: 'Usar a quantidade', trocar_componente: 'Trocar a variante para', excluir: 'Não usar' }} /> },
            {
              label: 'Valor', largura: 200, render: (l, m) =>
                l.acao === 'percentual' ? num(l.percentual, (percentual) => m({ percentual }), 2, { required: true, allowNegative: true })
                : l.acao === 'quantidade' ? num(l.quantidade, (quantidade) => m({ quantidade }), 4, { required: true })
                : l.acao === 'trocar_componente' ? <Variante produto={componente} valor={l.componente_variante_id} onMuda={(componente_variante_id) => m({ componente_variante_id })} vazio="— escolher —" /> : null,
            },
          ]}
          incluir={<button type="button" className={BOTAO} onClick={() => onMuda([...linhas, { k: novaChave(), variante_pai_id: null, atributo_valor_id: null, acao: 'percentual', percentual: '', quantidade: '', componente_variante_id: null }])}><Plus className="w-3.5 h-3.5" /> Incluir regra</button>}
        />
        <div className="flex justify-end"><button type="button" onClick={onFechar} className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer">Concluir</button></div>
      </div>
    </div>,
    document.body,
  );
};

// ---------------------------------------------------------------- Roteiro

export const Roteiro: React.FC<PropsAba> = (p) => {
  const { d, muda, bloqueado, apoio } = p;
  const { perfis } = useContexto();
  const { pesquisar, janela } = useProduto(p);
  const [fornecedor, setFornecedor] = useState<string | null>(null);
  const incluir = () => {
    const maior = (campo: string) => Math.max(0, ...d.operacoes.map((o) => Number(o[campo])));
    const nova: Linha = {
      k: novaChave(), sequencia: Math.floor(maior('sequencia') / 10) * 10 + 10, etapa: maior('etapa') + 1, operacao_id: null, descricao: '', tipo: 'interna', departamento_id: null, centro_trabalho_id: null, fornecedor_id: null,
      servico_produto_id: null, setup_min: 0, tempo_unitario_min: 0, unidades_por_ciclo: 1, tempo_espera_min: 0, operadores: 1, inspecao: 'nenhuma', instrucoes: '',
    };
    muda({ operacoes: [...d.operacoes, nova] });
  };
  /** Operação removida sai também das linhas que a citavam */
  const gravar = (operacoes: Linha[]) => {
    const limpar = (l: Linha[]) => l.map((x) => (x.operacao_k && !operacoes.some((o) => o.k === x.operacao_k) ? { ...x, operacao_k: null } : x));
    muda(operacoes.length < d.operacoes.length ? { operacoes, itens: limpar(d.itens), subprodutos: limpar(d.subprodutos), anexos: limpar(d.anexos) } : { operacoes });
  };
  const centros = (l: Linha) => comAtual(apoio.centros, l.centro_trabalho_id, l.centro);
  const temExterna = d.operacoes.some((o) => o.tipo === 'externa');
  return (
    <>
      <Grade
        linhas={d.operacoes} onMuda={gravar} bloqueado={bloqueado} nome={(l) => `${l.sequencia} — ${l.descricao}`} vazio="Nenhuma operação no roteiro."
        colunas={[
          { label: 'Seq.', largura: 65, dir: true, render: (l, m) => num(l.sequencia, (sequencia) => m({ sequencia }), 0, { required: true }) },
          { label: 'Etapa', largura: 60, dir: true, render: (l, m) => num(l.etapa, (etapa) => m({ etapa }), 0, { required: true }) },
          {
            label: 'Operação padrão', largura: 190, render: (l, m) => (
              <Escolha valor={l.operacao_id} vazio="— avulsa —" opcoes={apoio.operacoes} rotulo={(o) => `${o.codigo} — ${o.descricao}`}
                onMuda={(operacao_id) => {
                  const o = apoio.operacoes.find((x) => x.id === operacao_id);
                  m({ operacao_id, ...(o ? { descricao: o.descricao, tipo: o.tipo, instrucoes: l.instrucoes || o.instrucoes } : {}) });
                }} />
            ),
          },
          { label: 'Descrição', largura: 190, render: (l, m) => <Texto obrigatorio max={120} valor={l.descricao} onMuda={(descricao) => m({ descricao })} /> },
          ...(perfis.usa_terceiros || temExterna ? [{ label: 'Tipo', largura: 100, render: (l: Linha, m: (x: Registro) => void) => <Opcoes valor={l.tipo} onMuda={(tipo) => m({ tipo })} opcoes={{ interna: 'Interna', externa: 'Externa' }} /> }] : []),
          {
            label: temExterna ? 'Centro ou fornecedor' : 'Centro de trabalho', largura: 200, render: (l, m) =>
              l.tipo === 'externa' ? <CampoPesquisa obrigatorio texto={l.fornecedor} vazio="Escolher o fornecedor…" onAbrir={() => setFornecedor(l.k)} /> : (
                <Escolha obrigatorio valor={l.centro_trabalho_id} vazio="— escolher —" opcoes={centros(l)}
                  onMuda={(centro_trabalho_id) => {
                    const c = apoio.centros.find((x) => x.id === centro_trabalho_id);
                    m({ centro_trabalho_id, ...(c ? { departamento_id: c.departamento_id, setup_min: Number(l.setup_min) ? l.setup_min : c.setup_padrao_min } : {}) });
                  }} />
              ),
          },
          { label: 'Setup (min)', largura: 90, dir: true, render: (l, m) => (l.tipo === 'externa' ? null : num(l.setup_min, (setup_min) => m({ setup_min }), 2)) },
          { label: 'Tempo unit. (min)', largura: 110, dir: true, render: (l, m) => (l.tipo === 'externa' ? null : num(l.tempo_unitario_min, (tempo_unitario_min) => m({ tempo_unitario_min }), 4)) },
        ]}
        detalhe={(l, m) => (
          <>
            {l.tipo === 'externa' && (
              <>
                <Campo rotulo="Produto-serviço" span={2}><CampoPesquisa obrigatorio texto={nomeDe(d, l.servico_produto_id)} vazio="Escolher o serviço…" onAbrir={() => pesquisar((servico_produto_id) => ({ operacoes: trocar(d.operacoes, l.k, { servico_produto_id }) }), 'servico=1')} /></Campo>
                <Campo rotulo="Preço do terceiro por unidade">{num(l.custo_externo_unit, (v) => m({ custo_externo_unit: v || null }), 4)}</Campo>
                <Campo rotulo="Prazo do terceiro (dias)">{num(l.lead_time_externo_dias, (v) => m({ lead_time_externo_dias: v || null }))}</Campo>
              </>
            )}
            <Campo rotulo="Unidades por ciclo">{num(l.unidades_por_ciclo, (unidades_por_ciclo) => m({ unidades_por_ciclo }), 4, { required: true })}</Campo>
            <Campo rotulo="Espera (min)" dica="Secagem, cura, resfriamento">{num(l.tempo_espera_min, (tempo_espera_min) => m({ tempo_espera_min }), 2)}</Campo>
            <Campo rotulo="Operadores">{num(l.operadores, (operadores) => m({ operadores }), 2)}</Campo>
            <Campo rotulo="Departamento"><Escolha valor={l.departamento_id} onMuda={(departamento_id) => m({ departamento_id })} vazio="— nenhum —" opcoes={comAtual(apoio.departamentos, l.departamento_id, l.departamento)} /></Campo>
            {(perfis.usa_qualidade || !!l.plano_inspecao_id) && (
              <Campo rotulo="Plano de inspeção" dica="Inspeciona cada lote apontado nesta operação; a etapa seguinte recebe só o aprovado">
                <Escolha valor={l.plano_inspecao_id} onMuda={(plano_inspecao_id) => m({ plano_inspecao_id })} vazio="— sem inspeção —" opcoes={apoio['planos-inspecao'] ?? []} rotulo={(r) => `${r.codigo} — ${r.descricao} (${r.tipo === 'total' ? '100%' : 'amostragem'})`} />
              </Campo>
            )}
            <Campo rotulo="Instruções" span={4}><textarea rows={3} maxLength={10000} value={l.instrucoes ?? ''} onChange={(e) => m({ instrucoes: e.target.value })} className={INPUT_CLASS} /></Campo>
          </>
        )}
        incluir={<button type="button" className={BOTAO} onClick={incluir}><Plus className="w-3.5 h-3.5" /> Incluir operação</button>}
      />
      <p className="text-[11px] text-stone-400">Operações com a mesma etapa correm em paralelo.{temExterna && ' Na externa, o produto-serviço fica nos detalhes da linha.'}</p>
      {fornecedor && <PesquisaCatalogo tipo="fornecedores" titulo="Fornecedor" onFechar={() => setFornecedor(null)} onEscolher={(f) => (muda({ operacoes: trocar(d.operacoes, fornecedor, { fornecedor_id: f.id, fornecedor: f.nome }) }), setFornecedor(null))} />}
      {janela}
    </>
  );
};

// ---------------------------------------------------------------- Subprodutos

export const Subprodutos: React.FC<PropsAba> = (p) => {
  const { d, muda, bloqueado } = p;
  const { perfis } = useContexto();
  const { pesquisar, janela } = useProduto(p);
  return (
    <>
      <Grade
        linhas={d.subprodutos} onMuda={(subprodutos) => muda({ subprodutos })} bloqueado={bloqueado} nome={(l) => nomeDe(d, l.produto_id)} vazio="Nenhum subproduto: a produção só gera o produto da ficha."
        colunas={[
          { label: 'Produto', largura: 300, render: (l) => <CampoPesquisa obrigatorio texto={nomeDe(d, l.produto_id)} vazio="Escolher o produto…" onAbrir={() => pesquisar((produto_id) => ({ subprodutos: trocar(d.subprodutos, l.k, { produto_id, variante_id: null }) }))} /> },
          ...(perfis.usa_grade ? [{ label: 'Variante', largura: 160, render: (l: Linha, m: (x: Registro) => void) => <Variante produto={d.produtos[l.produto_id]} valor={l.variante_id} onMuda={(variante_id) => m({ variante_id })} /> }] : []),
          { label: 'Tipo', largura: 140, render: (l, m) => <Opcoes valor={l.tipo} onMuda={(tipo) => m({ tipo })} opcoes={{ coproduto: 'Coproduto', subproduto: 'Subproduto', retalho: 'Retalho', sucata: 'Sucata' }} /> },
          { label: 'Quantidade', largura: 120, dir: true, render: (l, m) => num(l.quantidade, (quantidade) => m({ quantidade }), 4, { required: true }) },
          { label: 'Un.', largura: 40, render: (l) => d.produtos[l.produto_id]?.unidade },
          { label: 'Rateio do custo (%)', largura: 130, dir: true, render: (l, m) => num(l.rateio_custo_pct, (rateio_custo_pct) => m({ rateio_custo_pct }), 2) },
          { label: 'Sai na operação', largura: 180, render: (l, m) => <Operacao d={d} valor={l.operacao_k} onMuda={(operacao_k) => m({ operacao_k })} /> },
        ]}
        incluir={<button type="button" className={BOTAO} onClick={() => pesquisar((produto_id) => ({ subprodutos: [...d.subprodutos, { k: novaChave(), produto_id, variante_id: null, tipo: 'subproduto', quantidade: '', rateio_custo_pct: 0, operacao_k: null }] }))}><Plus className="w-3.5 h-3.5" /> Incluir subproduto</button>}
      />
      {janela}
    </>
  );
};

// ---------------------------------------------------------------- Anexos

export const Anexos: React.FC<PropsAba> = ({ d, muda, bloqueado }) => {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const arquivo = useRef<HTMLInputElement>(null);
  const incluir = (url: string, descricao: string, tipo = 'desenho') => muda({ anexos: [...d.anexos, { k: novaChave(), tipo, descricao, url, operacao_k: null, imprimir: 0 }] });

  // ponytail: quem envia o arquivo e sai sem salvar deixa um órfão no Blob; limpar por rotina se isso pesar
  const enviar = async (f: File) => {
    setEnviando(true);
    try {
      const { upload } = await import('@vercel/blob/client');
      const nome = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-120) || 'anexo';
      const blob = await upload(`${d.ficha.pasta}${nome}`, f, { access: 'public', handleUploadUrl: `/api/fichas/${d.ficha.id}/anexos/upload`, multipart: f.size > 5 * 1024 * 1024 });
      incluir(blob.url, f.name.slice(0, 120), f.type.startsWith('image/') ? 'foto' : 'desenho');
    } catch (e: any) {
      setErro(e.message || 'Não foi possível anexar.');
    } finally {
      setEnviando(false);
      if (arquivo.current) arquivo.current.value = '';
    }
  };
  return (
    <>
      <Grade
        linhas={d.anexos} onMuda={(anexos) => muda({ anexos })} bloqueado={bloqueado} nome={(l) => l.descricao || l.url} vazio="Nenhum anexo."
        colunas={[
          { label: 'Tipo', largura: 120, render: (l, m) => <Opcoes valor={l.tipo} onMuda={(tipo) => m({ tipo })} opcoes={{ desenho: 'Desenho', foto: 'Foto', instrucao: 'Instrução', molde: 'Molde', outro: 'Outro' }} /> },
          { label: 'Descrição', largura: 220, render: (l, m) => <Texto max={120} valor={l.descricao} onMuda={(descricao) => m({ descricao })} /> },
          { label: 'Endereço', largura: 300, render: (l, m) => <input type="url" required maxLength={500} placeholder="https://…" value={l.url} onFocus={(e) => e.target.select()} onChange={(e) => m({ url: e.target.value })} className={INPUT_CLASS} /> },
          { label: 'Operação', largura: 180, render: (l, m) => <Operacao d={d} valor={l.operacao_k} onMuda={(operacao_k) => m({ operacao_k })} /> },
          { label: 'Imprimir na ordem', largura: 120, render: (l, m) => <Toggle checked={!!Number(l.imprimir)} onChange={(v) => m({ imprimir: v ? 1 : 0 })} /> },
        ]}
        acoes={(l) => <BotaoLinha icone={ExternalLink} titulo="Abrir" disabled={!/^https?:\/\//i.test(l.url)} onClick={() => window.open(l.url, '_blank', 'noopener')} />}
        incluir={
          <>
            <button type="button" disabled={enviando} className={BOTAO} onClick={() => arquivo.current?.click()}>{enviando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Paperclip className="w-3.5 h-3.5" />} Enviar arquivo</button>
            <button type="button" className={BOTAO} onClick={() => incluir('', '')}><Plus className="w-3.5 h-3.5" /> Incluir link</button>
          </>
        }
      />
      <input ref={arquivo} type="file" className="hidden" onChange={(e) => e.target.files?.[0] && void enviar(e.target.files[0])} />
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
