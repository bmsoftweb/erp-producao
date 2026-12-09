import React, { useCallback, useEffect, useState } from 'react';
import { CornerDownRight, Loader2, PackagePlus, Printer, Rocket, Save } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, type Registro } from '@/components/Cadastro';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, LABEL_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { BAIXAS } from '@/lib/itens';
import { ATIVAS, FECHADAS, horas, IMPRIMIVEL, imprimirOp, SITUACOES_OP, TIPOS_OP } from '@/lib/ops';
import { Apontamentos } from './Apontamentos';
import { CustoReal } from './CustoReal';
import { Entradas } from './Entradas';
import { Pedidos } from './Pedidos';
import { Series } from './Series';
import { comVariante, CustoPadrao, Grade, Situacao } from './partes';

const ABAS = { ofs: 'OFs e roteiro', apontamentos: 'Apontamentos', materiais: 'Materiais', entradas: 'Entradas e baixas', series: 'Séries', custos: 'Custos', filhas: 'OPs filhas' } as const;
const FISICA = (l: Registro) => l.tipo !== 'virtual' && l.tipo !== 'terceiros';

interface Props {
  /** null = ordem nova */
  id: number | null;
  onVoltar: () => void;
  onAbrir: (id: number) => void;
  onLiberar: (op: Registro) => void;
  onEntrada: (id: number) => void;
}

export const TelaOp: React.FC<Props> = ({ id, onVoltar, onAbrir, onLiberar, onEntrada }) => {
  const { pode, perfis } = useContexto();
  /** A grade da tela é { variante: quantidade } */
  const [f, setF] = useState<Registro | null>(null);
  const [produto, setProduto] = useState<any>(null);
  const [d, setD] = useState<any>(null);
  const [salvo, setSalvo] = useState('');
  const [locais, setLocais] = useState<Registro[]>([]);
  const [aba, setAba] = useState<keyof typeof ABAS>('ofs');
  const [pesquisa, setPesquisa] = useState<'produtos' | 'clientes' | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [sair, setSair] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    let op: Registro;
    if (id) {
      const [x, entradas, apontamentos, motivos, comSerie] = await Promise.all([api(`/api/ops/${id}`), api(`/api/ops/${id}/entradas`), api(`/api/ops/${id}/apontamentos`), api('/api/motivos'), api(`/api/ops/${id}/series`)]);
      op = { ...x.op, grade: Object.fromEntries(x.op.grade.map((g: any) => [g.variante_id, g.quantidade_planejada])) };
      if (!x.op.grade.length && op.variante_id) op.grade = { [op.variante_id]: op.quantidade_planejada };
      setProduto(x.produto);
      setD({ ...x, entradas, apontamentos, motivos, comSerie, series: comSerie.linhas });
    } else {
      op = { status: 'planejada', tipo: 'normal', prioridade: 5, grade: {}, localizacao_destino_id: (await api('/api/config')).localizacao_acabado_id };
    }
    setF(op);
    setSalvo(JSON.stringify(op));
  }, [id]);
  useEffect(() => {
    carregar().catch((e) => setErro(e.message));
    api('/api/localizacoes').then((l) => setLocais(l.filter(FISICA))).catch((e) => setErro(e.message));
  }, [carregar]);

  const pendente = !!f && JSON.stringify(f) !== salvo;
  useEffect(() => {
    if (!pendente) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [pendente]);

  if (!f) return <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : <Loader2 className="w-6 h-6 animate-spin" />}</div>;

  const podeCriar = pode('pcp.op.criar');
  const editavel = podeCriar && !FECHADAS.includes(f.status);
  const planejada = f.status === 'planejada';
  const bloqueado = !editavel || salvando;
  const fixo = bloqueado || !planejada;
  const muda = (parte: Registro) => setF((x) => x && { ...x, ...parte });
  const variantes: Registro[] = (produto?.variantes ?? []).filter((v: any) => Number(v.ativo) || v.id in f.grade || v.id === f.variante_id);
  const comGrade = variantes.length > 0 && (perfis.usa_grade || Object.keys(f.grade).length > 1);
  const total = comGrade ? Object.values<any>(f.grade).reduce((t, q) => t + Number(q || 0), 0) : f.quantidade_planejada;

  const salvar = async () => {
    if (!f.produto_id) return setErro('Escolha o produto.');
    setSalvando(true);
    try {
      const corpo = { ...f, grade: comGrade ? Object.entries(f.grade).map(([v, q]) => ({ variante_id: Number(v), quantidade_planejada: q })) : [], ...(comGrade ? { variante_id: null, quantidade_planejada: 0 } : {}) };
      if (id) {
        await api(`/api/ops/${id}`, 'PUT', corpo);
        await carregar();
      } else onAbrir((await api('/api/ops', 'POST', corpo)).id);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };
  const data = (campo: string, trava: boolean) =>
    trava ? <input disabled value={dataBr(f[campo])} className={`${INPUT_CLASS} text-center`} /> : <DateField value={f[campo] ?? ''} onChange={(v) => muda({ [campo]: v || null })} />;

  const liberada = !!d?.ofs.length;
  const abas = (Object.keys(ABAS) as (keyof typeof ABAS)[]).filter((a) => (a === 'custos' ? perfis.usa_custos : a !== 'series' || d?.comSerie.controla || d?.series.length));

  return (
    <>
      <TelaCheia
        larga
        rodape={id ? `OP ${f.numero} • ${SITUACOES_OP[f.status]} • emitida em ${dataBr(f.data_emissao)}${f.liberada_em ? ` • liberada em ${dataBr(f.liberada_em)}` : ''}${pendente ? ' • alterações não salvas' : ''}` : 'Nova ordem de produção'}
        onVoltar={() => (pendente ? setSair(true) : onVoltar())}
        salvando={salvando}
        onSubmit={editavel ? salvar : undefined}
        rotuloPrincipal="Salvar"
        iconePrincipal={<Save className="w-4 h-4" />}
        acoes={<>
          {id && IMPRIMIVEL.includes(f.status) && (
            <button type="button" onClick={() => imprimirOp(id)} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800">
              <Printer className="w-3.5 h-3.5" /> Imprimir
            </button>
          )}
          {id && pode('pcp.op.liberar') && ['planejada', 'firmada'].includes(f.status) && (
          <span title={pendente ? 'Salve a ordem antes' : undefined}>
            <button type="button" disabled={pendente || salvando} onClick={() => onLiberar({ ...f, sku: produto.sku, produto: produto.nome, variante: variantes.find((v) => v.id === f.variante_id)?.nome })} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default bg-emerald-600 hover:bg-emerald-700 text-white">
              <Rocket className="w-3.5 h-3.5" /> Liberar
            </button>
          </span>
        ) || id && pode('pcp.apontar') && ATIVAS.includes(f.status) && (
          <span title={pendente ? 'Salve a ordem antes' : undefined}>
            <button type="button" disabled={pendente || salvando} onClick={() => onEntrada(id)} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default bg-emerald-600 hover:bg-emerald-700 text-white">
              <PackagePlus className="w-3.5 h-3.5" /> Dar entrada
            </button>
          </span>
        )}
        </>}
      >
        {id && <ResumoRegistro titulo={`OP ${f.numero} • ${SITUACOES_OP[f.status]}${Number(f.quantidade_produzida) ? ` • ${qtd(f.quantidade_produzida)} de ${qtd(f.quantidade_planejada)} prontos` : ''} • ficha revisão ${f.revisao}${f.lote && f.lote !== '0' ? ` • lote ${f.lote}` : ''}${f.op_pai ? ` • filha da OP ${f.op_pai}` : ''}`} nome={produto.nome} sku={produto.sku} id={produto.id} />}
        <div className="min-w-0 max-w-6xl space-y-4">
          <fieldset disabled={fixo} className="min-w-0 space-y-4">
            <GradeCampos>
              <Campo rotulo="Produto" span={2} dica="Precisa ter ficha técnica aprovada e vigente"><CampoPesquisa autoFocus={!id} obrigatorio texto={produto ? `${produto.sku} — ${produto.nome}` : ''} vazio="Escolher o produto…" onAbrir={() => setPesquisa('produtos')} /></Campo>
              {variantes.length > 0 && !comGrade && <Campo rotulo="Variante"><Escolha obrigatorio valor={f.variante_id} onMuda={(variante_id) => muda({ variante_id })} vazio="Escolha…" opcoes={variantes} /></Campo>}
              <Campo rotulo={`Quantidade${produto ? ` (${produto.unidade})` : ''}`} dica={comGrade ? 'Soma da grade' : undefined}>
                <NumberField required scale={4} disabled={comGrade} value={total} onChange={(quantidade_planejada) => muda({ quantidade_planejada })} className={INPUT_CLASS} />
              </Campo>
              <Campo rotulo="Tipo"><Opcoes valor={f.tipo} onMuda={(tipo) => muda({ tipo })} opcoes={TIPOS_OP} /></Campo>
              <Campo rotulo="Cliente" span={2}><CampoPesquisa texto={f.cliente} vazio={d?.pedidos.length ? 'Vários' : 'Para estoque'} onAbrir={() => setPesquisa('clientes')} onLimpar={fixo ? undefined : () => muda({ cliente_id: null, cliente: null })} /></Campo>
              <Campo rotulo="Destino do acabado"><Escolha valor={f.localizacao_destino_id} onMuda={(localizacao_destino_id) => muda({ localizacao_destino_id })} vazio="O padrão da configuração" opcoes={locais} rotulo={(l) => `${l.codigo}${l.descricao ? ` — ${l.descricao}` : ''}`} /></Campo>
            </GradeCampos>
            {comGrade && (
              <div>
                <div className={LABEL_CLASS}>Quantidade por variante</div>
                <div className="mt-1 grid gap-3 grid-cols-[repeat(auto-fill,minmax(130px,1fr))]">
                  {variantes.map((v) => (
                    <label key={v.id} className="min-w-0">
                      <span className="block text-[11px] text-stone-500 truncate" title={v.nome}>{v.nome}</span>
                      <NumberField scale={4} value={f.grade[v.id!] ?? ''} onChange={(q) => muda({ grade: { ...f.grade, [v.id!]: q } })} className={INPUT_CLASS} />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </fieldset>
          <fieldset disabled={bloqueado} className="min-w-0">
            <GradeCampos>
              <Campo rotulo="Prioridade" dica="1 é a mais urgente, 9 a menos"><NumberField required value={f.prioridade} onChange={(prioridade) => muda({ prioridade })} className={INPUT_CLASS} /></Campo>
              <Campo rotulo="Início previsto">{data('inicio_previsto', bloqueado)}</Campo>
              <Campo rotulo="Entrega prevista">{data('entrega_prevista', bloqueado)}</Campo>
              <Campo rotulo="Observações" span={4}><textarea rows={2} maxLength={10000} value={f.observacoes ?? ''} onChange={(e) => muda({ observacoes: e.target.value })} className={INPUT_CLASS} /></Campo>
            </GradeCampos>
          </fieldset>
        </div>

        {id && d?.pedidos.length > 0 && <Pedidos op={id} linhas={d.pedidos} faturar={d.faturar} bloqueado={pendente || salvando} onMudou={carregar} />}

        {liberada && (
          <>
            <div role="tablist" className="flex gap-1 border-b border-stone-200 dark:border-stone-800 overflow-x-auto overflow-y-hidden">
              {abas.map((a) => (
                <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)} className={`px-4 py-2 text-xs font-semibold border-b-2 -mb-px whitespace-nowrap cursor-pointer ${aba === a ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-transparent text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`}>
                  {ABAS[a]}{a !== 'custos' && d[a].length > 0 && <span className="ml-1.5 text-stone-400 tabular-nums">{d[a].length}</span>}
                </button>
              ))}
            </div>
            {aba === 'ofs' && d.ofs.map((of: Registro) => (
              <section key={of.id} className="space-y-1.5" style={{ paddingLeft: of.nivel * 12 }}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {of.nivel > 0 && <CornerDownRight size={14} className="shrink-0 -mr-2 text-stone-400" />}<b>OF {of.sequencia}</b> <span>{of.sku} — {comVariante(of)}</span> <span className="tabular-nums">{qtd(of.quantidade)} {of.unidade}</span>
                  <span className="text-stone-500">{[of.departamento, `revisão ${of.revisao}`, of.alimenta && `alimenta a OF ${of.alimenta}`, Number(of.terceirizada) && 'terceirizada'].filter(Boolean).join(' • ')}</span> <Situacao s={of.status} />
                </div>
                <Grade id="op_roteiro" linhas={d.operacoes.filter((o: any) => o.of_id === of.id)} chave="id" vazio="Sem operações." colunas={[
                  { key: 'sequencia', label: 'Seq.', alinhar: 'numero', largura: 60 },
                  { key: 'etapa', label: 'Etapa', alinhar: 'numero', largura: 60 },
                  { key: 'descricao', label: 'Operação', largura: 240 },
                  { key: 'onde', label: 'Centro / terceiro', largura: 220 },
                  { key: 'quantidade_prevista', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (r) => qtd(r.quantidade_prevista) },
                  { key: 'setup_previsto_min', label: 'Setup', alinhar: 'numero', largura: 80, render: (r) => (r.tipo === 'externa' ? '' : horas(r.setup_previsto_min)) },
                  { key: 'tempo_previsto_min', label: 'Tempo total', alinhar: 'numero', largura: 100, render: (r) => (r.tipo === 'externa' ? '' : horas(r.tempo_previsto_min)) },
                  { key: 'quantidade_boa', label: 'Boas', alinhar: 'numero', largura: 80, render: (r) => qtd(r.quantidade_boa) },
                  { key: 'quantidade_refugo', label: 'Refugo', alinhar: 'numero', largura: 80, render: (r) => qtd(r.quantidade_refugo) },
                  { key: 'tempo_real_min', label: 'Tempo real', alinhar: 'numero', largura: 90, render: (r) => (r.tipo === 'externa' ? '' : horas(r.tempo_real_min)) },
                  { key: 'status', label: 'Situação', alinhar: 'centro', largura: 110, render: (r) => <Situacao s={r.status} /> },
                ]} />
              </section>
            ))}
            {aba === 'apontamentos' && (
              <Apontamentos linhas={d.apontamentos} operacoes={d.operacoes} ofs={d.ofs} motivos={d.motivos} variantes={d.op.grade.length ? variantes.filter((v) => v.id! in f.grade) : []} aberta={!pendente && ATIVAS.includes(f.status)} concluida={!pendente && f.status === 'concluida'} onMudou={carregar} />
            )}
            {aba === 'materiais' && (
              <Grade id="op_materiais" linhas={d.materiais} chave="id" vazio="A ordem não tem materiais." colunas={[
                { key: 'of_sequencia', label: 'OF', alinhar: 'numero', largura: 50 },
                { key: 'operacao', label: 'Operação', alinhar: 'numero', largura: 80 },
                { key: 'sku', label: 'Código', largura: 120 },
                { key: 'produto', label: 'Material', largura: 280, render: comVariante },
                { key: 'departamento', label: 'Setor', largura: 130 },
                { key: 'baixa', label: 'Baixa', largura: 120, render: (r) => (r.propriedade === 'terceiro' ? 'Com o pronto' : BAIXAS[r.baixa]) },
                { key: 'recebimento', label: 'De onde', largura: 150, render: (r) => (r.propriedade === 'terceiro' ? `Cliente, recebimento ${r.recebimento}` : 'Estoque') },
                { key: 'quantidade_prevista', label: 'Previsto', alinhar: 'numero', largura: 110, render: (r) => `${qtd(r.quantidade_prevista)} ${r.unidade}` },
                { key: 'consumido', label: 'Consumido', alinhar: 'numero', largura: 100, render: (r) => qtd(r.consumido) },
                ...(perfis.usa_custos ? [{ key: 'custo_total', label: 'Custo padrão', alinhar: 'numero' as const, largura: 110, render: (r: Registro) => moeda(r.custo_total) }] : []),
              ]} />
            )}
            {aba === 'entradas' && <Entradas linhas={d.entradas} motivos={d.motivos} fechada={pendente || ['encerrada', 'cancelada'].includes(f.status)} onMudou={carregar} />}
            {aba === 'series' && <Series op={id!} d={d.comSerie} bloqueado={pendente || salvando} onMudou={carregar} />}
            {aba === 'custos' && d.custos.length > 0 && [...ATIVAS, 'concluida', 'encerrada'].includes(f.status) && <CustoReal op={id!} status={f.status} unidade={f.unidade} podeEncerrar={pode('pcp.op.encerrar')} onMudou={carregar} />}
            {aba === 'custos' && !(d.custos.length > 0 && [...ATIVAS, 'concluida', 'encerrada'].includes(f.status)) && <CustoPadrao quantidade={Number(f.quantidade_planejada)} unidade={f.unidade} valores={d.custos.map((c: any) => ({ elemento: c.elemento, valor: Number(c.valor_padrao), horas: c.horas_padrao }))} />}
            {aba === 'filhas' && (
              <Grade id="op_filhas" linhas={d.filhas} chave="id" vazio="Nenhuma ordem filha." onEditar={(r) => (pendente ? setErro('Salve a ordem antes de abrir a filha.') : onAbrir(r.id!))} colunas={[
                { key: 'numero', label: 'OP', alinhar: 'numero', largura: 80 },
                { key: 'sku', label: 'Código', largura: 120 },
                { key: 'produto', label: 'Produto', largura: 300, render: (r) => (
                  <span className="inline-flex items-center gap-1" style={{ paddingLeft: r.nivel * 12 }} title={`Gerada pela OP ${r.op_pai}`}>
                    <CornerDownRight size={14} className="shrink-0 text-stone-400" />{r.produto}
                  </span>
                ) },
                { key: 'quantidade_planejada', label: 'Quantidade', alinhar: 'numero', largura: 110, render: (r) => `${qtd(r.quantidade_planejada)} ${r.unidade}` },
                { key: 'entrega_prevista', label: 'Entrega', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.entrega_prevista) },
                { key: 'status', label: 'Situação', alinhar: 'centro', largura: 110, render: (r) => <Situacao s={r.status} /> },
              ]} />
            )}
          </>
        )}
      </TelaCheia>

      {pesquisa === 'produtos' && (
        <PesquisaCatalogo tipo="produtos" titulo="Produto da ordem" filtros="servico=0" onFechar={() => setPesquisa(null)}
          onEscolher={async (l) => {
            setPesquisa(null);
            try {
              const p = (await api(`/api/itens/detalhe?ids=${l.id}`))[l.id];
              if (!['fabricado', 'terceirizado'].includes(p.suprimento)) return setErro(`${p.nome} não está como fabricado em Itens.`);
              setProduto(p);
              muda({ produto_id: p.id, variante_id: null, grade: {} });
            } catch (e: any) {
              setErro(e.message);
            }
          }} />
      )}
      {pesquisa === 'clientes' && <PesquisaCatalogo tipo="clientes" titulo="Cliente da ordem" onFechar={() => setPesquisa(null)} onEscolher={(l) => (setPesquisa(null), muda({ cliente_id: l.id, cliente: l.nome }))} />}
      {sair && <ConfirmDialog titulo="Sair sem salvar" mensagem="As alterações desta ordem serão perdidas." confirmar="Sair sem salvar" onConfirmar={onVoltar} onCancelar={() => setSair(false)} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
