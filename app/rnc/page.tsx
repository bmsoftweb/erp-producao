import { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCheck, Eye, Plus, Save } from 'lucide-react';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { nomeSituacao } from '@/lib/ops';

const SITUACOES: Record<string, string> = { aberta: 'Aberta', em_analise: 'Em análise', em_tratamento: 'Em tratamento', fechada: 'Fechada', cancelada: 'Cancelada' };
const COR: Record<string, string> = {
  aberta: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  em_analise: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  em_tratamento: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  fechada: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  cancelada: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
};
const DISPOSICOES: Record<string, string> = { pendente: 'Pendente', uso_como_esta: 'Usar como está', refugo: 'Refugo', retrabalho: 'Retrabalho', devolver_fornecedor: 'Devolver ao fornecedor', reclassificar: 'Reclassificar' };
const ORIGENS: Record<string, string> = { processo: 'Refugo no processo', inspecao: 'Inspeção', recebimento: 'Recebimento', cliente: 'Cliente', auditoria: 'Auditoria' };
const EXPLICA: Record<string, string> = {
  uso_como_esta: 'O lote segue na ordem como se tivesse passado (e entra no estoque, se for a última operação). Quem decidiu fica na auditoria.',
  refugo: 'As peças saem da ordem como perda; o custo delas (pelo custo padrão da ordem) fica registrado na RNC.',
  retrabalho: 'Abre uma OP de retrabalho, já liberada, com as operações marcadas; o que ficar pronto entra no mesmo lote da ordem de origem.',
  devolver_fornecedor: 'Tira o lote do estoque pelo custo médio, com o fornecedor na observação do movimento. A NF-e de devolução ainda é feita fora.',
  reclassificar: 'As peças viram outro produto ou variante (segunda linha), pelo mesmo valor: o da fábrica entra pelo custo padrão da ordem; o do estoque sai pelo médio e entra com ele.',
};
const DA_FABRICA = ['inspecao', 'processo'];
const EXPLICA_ESTOQUE: Record<string, string> = {
  uso_como_esta: 'O lote continua no estoque, onde está. Quem decidiu fica na auditoria.',
  refugo: 'O lote vai para a localização de refugo da filial; o custo (pelo médio) fica registrado na RNC.',
};
const TIPOS_MOV: Record<string, string> = { saida: 'Saída (devolução)', transferencia: 'Transferência', producao_saida: 'Saída', producao_entrada: 'Entrada' };

/** Produto e variante numa linha só: pesquisa o produto e, se tiver variantes, pede uma */
const ProdutoVariante: React.FC<{ valor: Registro; onMuda: (p: Registro) => void; vazio: string }> = ({ valor, onMuda, vazio }) => {
  const [pesquisa, setPesquisa] = useState(false);
  const [erro, setErro] = useState('');
  return (
    <>
      <Campo rotulo="Produto" span={2}><CampoPesquisa obrigatorio texto={valor.produto} vazio={vazio} onAbrir={() => setPesquisa(true)} /></Campo>
      {valor.variantes?.length > 0 && <Campo rotulo="Variante"><Escolha obrigatorio valor={valor.variante_id} onMuda={(variante_id) => onMuda({ ...valor, variante_id })} vazio="Escolha…" opcoes={valor.variantes} rotulo={(v) => v.nome} /></Campo>}
      {pesquisa && <PesquisaCatalogo tipo="produtos" titulo="Produto" filtros="servico=0" onFechar={() => setPesquisa(false)} onEscolher={async (l) => {
        setPesquisa(false);
        try {
          const p = (await api(`/api/itens/detalhe?ids=${l.id}`))[l.id];
          onMuda({ produto_id: Number(l.id), produto: `${p.sku} — ${p.nome}`, variantes: p.variantes.filter((v: Registro) => Number(v.ativo)), variante_id: null });
        } catch (e: any) {
          setErro(e.message);
        }
      }} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};

/** RNC à mão, de um lote com saldo na filial */
const Nova: React.FC<{ onVoltar: () => void; onPronta: (numero: number, id: number) => void }> = ({ onVoltar, onPronta }) => {
  const [f, setF] = useState<Registro>({ origem: 'recebimento', quantidade: '', descricao: '' });
  const [prod, setProd] = useState<Registro>({});
  const [lotes, setLotes] = useState<Registro[]>([]);
  const [motivos, setMotivos] = useState<Registro[]>([]);
  const [fornecedor, setFornecedor] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  useEffect(() => void api('/api/motivos').then((l: Registro[]) => setMotivos(l.filter((m) => ['nao_conformidade', 'refugo'].includes(m.tipo)))).catch((e) => setErro(e.message)), []);
  const pronto = prod.produto_id && (!prod.variantes?.length || prod.variante_id);
  useEffect(() => {
    if (!pronto) return setLotes([]);
    api(`/api/rnc-lotes?produto=${prod.produto_id}&variante=${prod.variante_id ?? ''}`).then((l) => (setLotes(l), muda({ lote_id: l.length === 1 ? l[0].id : null }))).catch((e) => setErro(e.message));
  }, [pronto, prod.produto_id, prod.variante_id]);
  const lote = lotes.find((l) => l.id === f.lote_id);

  const gravar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    try {
      const r = await api('/api/rnc', 'POST', { ...f, produto_id: prod.produto_id, variante_id: prod.variante_id });
      onPronta(r.numero, r.id);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  return (
    <TelaCheia onVoltar={onVoltar} onSubmit={gravar} rotuloPrincipal="Abrir a RNC" iconePrincipal={<Plus className="w-4 h-4" />} salvando={salvando} rodape="RNC de um lote em estoque nesta filial">
      <GradeCampos>
        <Campo rotulo="Origem"><select value={f.origem} onChange={(e) => muda({ origem: e.target.value })} className={INPUT_CLASS}><option value="recebimento">Recebimento (fornecedor)</option><option value="cliente">Cliente</option><option value="auditoria">Auditoria</option></select></Campo>
        {f.origem === 'recebimento' && <Campo rotulo="Fornecedor" span={2}><CampoPesquisa autoFocus texto={f.fornecedor} vazio="Escolher o fornecedor…" onAbrir={() => setFornecedor(true)} onLimpar={() => muda({ fornecedor_id: null, fornecedor: '' })} /></Campo>}
        <ProdutoVariante valor={prod} onMuda={setProd} vazio="Escolher o produto…" />
        {pronto && (
          <Campo rotulo="Lote" dica={lote ? `Saldo ${qtd(lote.saldo)}${lote.validade ? ` • validade ${dataBr(lote.validade)}` : ''}` : lotes.length ? undefined : 'Nenhum lote com saldo nesta filial'}>
            <Escolha obrigatorio valor={f.lote_id} onMuda={(lote_id) => muda({ lote_id })} vazio="Escolha…" opcoes={lotes.map((l) => ({ ...l, ativo: 1 }))} rotulo={(l) => `${l.numero_lote} (${qtd(l.saldo)})`} />
          </Campo>
        )}
        <Campo rotulo="Quantidade"><NumberField scale={4} required value={f.quantidade} onChange={(quantidade) => muda({ quantidade })} className={`${INPUT_CLASS} text-right`} /></Campo>
        <Campo rotulo="Motivo"><Escolha valor={f.motivo_id} onMuda={(motivo_id) => muda({ motivo_id })} vazio="— nenhum —" opcoes={motivos} rotulo={(m) => `${m.codigo} — ${m.descricao}`} /></Campo>
        <Campo rotulo="Descrição da não conformidade" span={4}><textarea required rows={3} maxLength={4000} value={f.descricao} onChange={(e) => muda({ descricao: e.target.value })} className={INPUT_CLASS} /></Campo>
      </GradeCampos>
      {fornecedor && <PesquisaCatalogo tipo="fornecedores" titulo="Fornecedor" onFechar={() => setFornecedor(false)} onEscolher={(l) => (muda({ fornecedor_id: l.id, fornecedor: l.nome }), setFornecedor(false))} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </TelaCheia>
  );
};
const TH = 'px-1.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 whitespace-nowrap text-left';

const Detalhe: React.FC<{ id: number; pode: boolean; usuarios: Registro[]; onVoltar: () => void; onMudou: () => void }> = ({ id, pode, usuarios, onVoltar, onMudou }) => {
  const [r, setR] = useState<Registro | null>(null);
  const [f, setF] = useState<Registro>({});
  const [disposicao, setDisposicao] = useState('');
  const [operacoes, setOperacoes] = useState<number[]>([]);
  const [extra, setExtra] = useState<Registro>({});
  const [destino, setDestino] = useState<Registro>({});
  const [fornecedor, setFornecedor] = useState(false);
  const [confirmar, setConfirmar] = useState<'dispor' | 'fechar' | 'cancelar' | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const carregar = useCallback((x: Registro) => {
    setR(x);
    setF({ causa_raiz: x.causa_raiz ?? '', acao_corretiva: x.acao_corretiva ?? '', responsavel_id: x.responsavel_id, prazo: x.prazo ?? '', custo: x.custo ?? '' });
    // Retrabalho: por padrão, da operação onde apareceu em diante
    const daqui = x.operacoes.find((o: Registro) => Number(o.daqui));
    setExtra({ localizacao_id: x.saldos[0]?.id ?? null });
    setOperacoes(x.operacoes.filter((o: Registro) => daqui && (o.etapa > daqui.etapa || o.id === daqui.id)).map((o: Registro) => o.id));
  }, []);
  useEffect(() => void api(`/api/rnc/${id}`).then(carregar).catch((e) => setErro(e.message)), [id, carregar]);
  if (!r) return erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : null;

  const viva = ['aberta', 'em_analise', 'em_tratamento'].includes(r.status);
  const edita = pode && viva;
  const decide = pode && r.disposicao === 'pendente' && ['aberta', 'em_analise'].includes(r.status);
  const muda = (p: Registro) => setF((x) => ({ ...x, ...p }));
  const chamar = async (url: string, metodo: 'POST' | 'PUT', corpo: unknown, ok: string) => {
    setSalvando(true);
    try {
      const x = await api(url, metodo, corpo);
      carregar(x.rnc);
      setAviso(x.aviso || ok);
      onMudou();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
      setConfirmar(null);
    }
  };
  const fabrica = DA_FABRICA.includes(r.origem);
  const explica = (d: string) => (!fabrica && EXPLICA_ESTOQUE[d]) || EXPLICA[d];
  const falta = !disposicao || (disposicao === 'retrabalho' && !operacoes.length) || (!fabrica && disposicao !== 'uso_como_esta' && !extra.localizacao_id)
    || (disposicao === 'devolver_fornecedor' && !extra.fornecedor_id) || (disposicao === 'reclassificar' && (!destino.produto_id || (destino.variantes?.length > 0 && !destino.variante_id)));
  const salvar = (e: React.FormEvent) => (e.preventDefault(), void chamar(`/api/rnc/${id}`, 'PUT', f, 'Análise gravada.'));

  return (
    <TelaCheia larga onVoltar={onVoltar} onSubmit={edita ? salvar : undefined} rotuloPrincipal="Salvar análise" iconePrincipal={<Save className="w-4 h-4" />} salvando={salvando}
      rodape={`RNC ${r.numero} • ${SITUACOES[r.status]} • aberta${r.aberta_por ? ` por ${r.aberta_por}` : ''} em ${dataBr(r.criado_em)}${r.fechada_em ? ` • ${r.status === 'cancelada' ? 'cancelada' : 'fechada'} em ${dataBr(r.fechada_em)}` : ''}`}
      acoes={pode && (
        <>
          {r.status === 'em_tratamento' && <button type="button" onClick={() => setConfirmar('fechar')} className="flex items-center gap-1.5 px-3 h-9 rounded-md border border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400 text-sm font-medium cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950/40"><CheckCheck className="w-4 h-4" /> Fechar a RNC</button>}
          {decide && r.origem !== 'inspecao' && <button type="button" onClick={() => setConfirmar('cancelar')} className="flex items-center gap-1.5 px-3 h-9 rounded-md border border-rose-300 text-rose-700 dark:border-rose-800 dark:text-rose-400 text-sm font-medium cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40"><Ban className="w-4 h-4" /> Cancelar a RNC</button>}
        </>
      )}>
      <ResumoRegistro titulo={`RNC ${r.numero} • ${SITUACOES[r.status]} • ${ORIGENS[r.origem]}${r.disposicao !== 'pendente' ? ` • ${DISPOSICOES[r.disposicao]}` : ''}`} nome={r.variante ? `${r.produto} — ${r.variante}` : r.produto} sku={r.sku}
        descricao={[`${qtd(r.quantidade)} ${r.unidade}`, r.lote && `lote ${r.lote}`, r.op && `OP ${r.op} (${nomeSituacao(r.op_status)})`, r.sequencia && `operação ${r.sequencia} — ${r.operacao}`, r.inspecao && `inspeção ${r.inspecao}`, r.motivo, r.retrabalho && `retrabalho na OP ${r.retrabalho} (${nomeSituacao(r.retrabalho_status)})`].filter(Boolean).join(' • ')} />
      <p className="text-sm text-stone-700 dark:text-stone-300 whitespace-pre-line">{r.descricao}</p>
      <fieldset disabled={!edita} className="min-w-0">
        <GradeCampos>
          <Campo rotulo="Causa raiz" span={2}><textarea rows={3} maxLength={5000} value={f.causa_raiz} onChange={(e) => muda({ causa_raiz: e.target.value })} className={INPUT_CLASS} /></Campo>
          <Campo rotulo="Ação corretiva" span={2}><textarea rows={3} maxLength={5000} value={f.acao_corretiva} onChange={(e) => muda({ acao_corretiva: e.target.value })} className={INPUT_CLASS} /></Campo>
          <Campo rotulo="Responsável"><Escolha valor={f.responsavel_id} onMuda={(responsavel_id) => muda({ responsavel_id })} vazio="— ninguém —" opcoes={usuarios} rotulo={(u) => u.nome} /></Campo>
          <Campo rotulo="Prazo"><DateField value={f.prazo} onChange={(prazo) => muda({ prazo })} /></Campo>
          <Campo rotulo="Custo (R$)" dica={r.disposicao === 'refugo' ? 'Preenchido com o custo padrão das peças' : undefined}><NumberField scale={2} value={f.custo} onChange={(custo) => muda({ custo })} className={`${INPUT_CLASS} text-right`} /></Campo>
        </GradeCampos>
      </fieldset>

      {decide && (
        <div className="space-y-3 rounded-lg border border-stone-200 dark:border-stone-800 p-4">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">Disposição</div>
          <div className="flex flex-wrap gap-2">
            {r.pode.filter((d: string) => d !== 'retrabalho' || r.operacoes.length).map((d: string) => (
              <button key={d} type="button" aria-pressed={disposicao === d} onClick={() => setDisposicao(d)}
                className={`px-3 h-9 rounded-md border text-sm font-medium cursor-pointer ${disposicao === d ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300' : 'border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800'}`}>
                {DISPOSICOES[d]}
              </button>
            ))}
          </div>
          {disposicao && <p className="text-xs text-stone-500">{explica(disposicao)}</p>}
          {disposicao && (!fabrica || disposicao === 'reclassificar') && (
            <GradeCampos>
              {!fabrica && disposicao !== 'uso_como_esta' && (
                <Campo rotulo="Sai de" dica={r.saldos.length ? undefined : 'O lote não tem saldo nesta filial'}>
                  <Escolha obrigatorio valor={extra.localizacao_id} onMuda={(localizacao_id) => setExtra((x) => ({ ...x, localizacao_id }))} vazio="Escolha…" opcoes={r.saldos.map((l: Registro) => ({ ...l, ativo: 1 }))} rotulo={(l) => `${l.codigo}${l.descricao ? ` — ${l.descricao}` : ''} (${qtd(l.quantidade)})`} />
                </Campo>
              )}
              {disposicao === 'devolver_fornecedor' && <Campo rotulo="Fornecedor" span={2}><CampoPesquisa obrigatorio texto={extra.fornecedor} vazio="Escolher o fornecedor…" onAbrir={() => setFornecedor(true)} /></Campo>}
              {disposicao === 'reclassificar' && <ProdutoVariante valor={destino} onMuda={setDestino} vazio="Vira qual produto…" />}
            </GradeCampos>
          )}
          {disposicao === 'retrabalho' && (
            <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800 max-w-3xl">
              <table className="planilha w-full text-xs">
                <thead><tr><th className={`${TH} !text-center w-20`}>Refazer</th><th className={`${TH} !text-right w-16`}>Seq.</th><th className={TH}>Operação</th><th className={TH}>Centro</th></tr></thead>
                <tbody>
                  {r.operacoes.map((o: Registro) => (
                    <tr key={o.id} className={Number(o.daqui) ? 'bg-rose-50/60 dark:bg-rose-950/30' : ''}>
                      <td className="px-1.5 py-1 text-center"><Toggle size="sm" label="" checked={operacoes.includes(o.id!)} onChange={(v) => setOperacoes((l) => (v ? [...l, o.id!] : l.filter((x) => x !== o.id)))} /></td>
                      <td className="px-1.5 py-1 text-right">{o.sequencia}</td>
                      <td className="px-1.5 py-1">{o.descricao}{Number(o.daqui) ? <span className="ml-2 text-rose-600">(onde apareceu)</span> : ''}</td>
                      <td className="px-1.5 py-1">{o.centro}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" disabled={falta} onClick={() => setConfirmar('dispor')}
            className="px-4 h-9 rounded-md bg-blue-600 text-white text-sm font-medium cursor-pointer hover:bg-blue-700 disabled:opacity-40 disabled:cursor-default">Aplicar a disposição</button>
        </div>
      )}

      {confirmar === 'dispor' && (
        <ConfirmDialog titulo={`${DISPOSICOES[disposicao]} — RNC ${r.numero}`} mensagem={`${explica(disposicao)}${disposicao === 'reclassificar' ? ` Destino: ${destino.produto}${destino.variante_id ? ` — ${destino.variantes.find((v: Registro) => v.id === destino.variante_id)?.nome}` : ''}.` : ''} A disposição não pode ser trocada depois.`} confirmar="Aplicar" desistir="Voltar" onCancelar={() => setConfirmar(null)}
          onConfirmar={() => chamar(`/api/rnc/${id}/dispor`, 'POST', { disposicao, operacoes, ...extra, produto_id: destino.produto_id, variante_id: destino.variante_id }, 'Disposição aplicada.')} />
      )}
      {confirmar === 'fechar' && (
        <ConfirmDialog titulo={`Fechar a RNC ${r.numero}`} mensagem="Grave antes a análise, se mudou alguma coisa: depois de fechada a RNC não é mais alterada." confirmar="Fechar" desistir="Voltar" onCancelar={() => setConfirmar(null)}
          onConfirmar={() => chamar(`/api/rnc/${id}/fechar`, 'POST', {}, 'RNC fechada.')} />
      )}
      {confirmar === 'cancelar' && (
        <ConfirmDialog titulo={`Cancelar a RNC ${r.numero}`} mensagem="Use quando a RNC foi aberta por engano. Ela sai da lista em aberto e não é mais alterada." confirmar="Cancelar a RNC" desistir="Voltar" onCancelar={() => setConfirmar(null)}
          onConfirmar={() => chamar(`/api/rnc/${id}/cancelar`, 'POST', {}, 'RNC cancelada.')} />
      )}
      {r.movimentos.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">Movimentos de estoque</div>
          <ListaCrm id="rnc_movimentos" linhas={r.movimentos as Registro[]} chave={(m) => m.id!} buscar={false} paginar={false} colunas={[
            { key: 'quando', label: 'Quando', alinhar: 'centro', largura: 130, render: (m) => `${dataBr(m.quando)} ${m.quando.slice(11, 16)}` },
            { key: 'tipo', label: 'Tipo', largura: 140, render: (m) => TIPOS_MOV[m.tipo] ?? m.tipo },
            { key: 'produto', label: 'Produto', largura: 260, render: (m) => `${m.sku} — ${m.produto}` },
            { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (m) => qtd(m.quantidade) },
            { key: 'custo_unitario', label: 'Custo unit.', alinhar: 'numero', largura: 110, render: (m) => Number(m.custo_unitario).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) },
            { key: 'de', label: 'De', largura: 90 },
            { key: 'para', label: 'Para', largura: 90 },
            { key: 'observacao', label: 'Observação', largura: 300 },
          ]} />
        </div>
      )}
      {fornecedor && <PesquisaCatalogo tipo="fornecedores" titulo="Fornecedor" onFechar={() => setFornecedor(false)} onEscolher={(l) => (setExtra((x) => ({ ...x, fornecedor_id: l.id, fornecedor: l.nome })), setFornecedor(false))} />}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </TelaCheia>
  );
};

/** Não conformidades da filial: as em aberto e, com "Todas", as do último ano */
export default function RncPage() {
  const { pode } = useContexto();
  const podeTratar = pode('pcp.qualidade');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [usuarios, setUsuarios] = useState<Registro[]>([]);
  const [todas, setTodas] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [aberta, setAberta] = useState<number | null>(null);
  const [nova, setNova] = useState(false);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      const [l, u] = await Promise.all([api(`/api/rnc${todas ? '?todas=1' : ''}`), api('/api/usuarios')]);
      setLinhas(l);
      setUsuarios(u);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [todas]);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  if (nova) return <Nova onVoltar={() => setNova(false)} onPronta={(n, id) => (setNova(false), setAviso(`RNC ${n} aberta.`), setAberta(id), void recarregar())} />;
  if (aberta) return <Detalhe key={aberta} id={aberta} pode={podeTratar} usuarios={usuarios} onVoltar={() => (setAberta(null), void recarregar())} onMudou={() => void recarregar()} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="rnc"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id!}
        onEditar={(r) => setAberta(r.id!)}
        onNovo={podeTratar ? () => setNova(true) : undefined}
        rotuloNovo="Nova RNC"
        vazio={todas ? 'Nenhuma RNC no último ano.' : 'Nenhuma RNC em aberto.'}
        barraExtra={
          <select aria-label="Situação" value={todas ? 'todas' : ''} onChange={(e) => setTodas(!!e.target.value)} className={INPUT_CLASS} style={{ width: 200 }}>
            <option value="">Em aberto</option>
            <option value="todas">Todas (último ano)</option>
          </select>
        }
        colunas={[
          { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
          { key: 'status', label: 'Situação', alinhar: 'centro', largura: 120, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES[r.status]}</span> },
          { key: 'criado_em', label: 'Aberta em', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.criado_em) },
          { key: 'origem', label: 'Origem', largura: 130, render: (r) => ORIGENS[r.origem] },
          { key: 'disposicao', label: 'Disposição', largura: 130, render: (r) => DISPOSICOES[r.disposicao] },
          { key: 'op', label: 'OP', alinhar: 'numero', largura: 70 },
          { key: 'produto', label: 'Produto', largura: 240, render: (r) => (r.variante ? `${r.produto} — ${r.variante}` : r.produto) },
          { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (r) => `${qtd(r.quantidade)} ${r.unidade}` },
          { key: 'operacao', label: 'Operação', largura: 180, render: (r) => (r.sequencia ? `${r.sequencia} — ${r.operacao}` : '') },
          { key: 'responsavel', label: 'Responsável', largura: 130 },
          { key: 'prazo', label: 'Prazo', alinhar: 'centro', largura: 95, render: (r) => <span className={Number(r.atrasada) && !['fechada', 'cancelada'].includes(r.status) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{dataBr(r.prazo)}</span> },
          { key: 'retrabalho', label: 'OP retrab.', alinhar: 'numero', largura: 85 },
          { key: 'custo', label: 'Custo', alinhar: 'numero', largura: 100, render: (r) => (r.custo === null ? '' : Number(r.custo).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) },
        ]}
        acoes={(r) => (
          <>
            {podeTratar && ['aberta', 'em_analise', 'em_tratamento'].includes(r.status) ? <BotaoAcao icone={Save} titulo="Tratar" descricao="Análise, disposição e fechamento" tom="verde" onClick={() => setAberta(r.id!)} /> : <Vazio icone={Save} titulo="Tratar" />}
            <BotaoAcao icone={Eye} titulo="Consultar" descricao="Descrição, análise e disposição" onClick={() => setAberta(r.id!)} />
          </>
        )}
      />
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
