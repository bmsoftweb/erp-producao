import React, { useCallback, useEffect, useState } from 'react';
import { Link2, Loader2, Plus, Trash2, TriangleAlert, Unlink } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, LABEL_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { situacaoSerie } from '@/lib/ops';
import { comVariante } from '@/app/ops/partes';

const COR: Record<string, string> = { compra: 'text-emerald-700 dark:text-emerald-400', venda: 'text-emerald-700 dark:text-emerald-400', fim: 'text-stone-500' };
const BOTAO = 'h-9 flex items-center gap-1.5 px-4 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-default';
const BORDA = 'border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800';

interface Props { tipo: string; id: number; onAbrir: (tipo: string, id: number) => void; onVoltar: () => void }

/** O caminho do lote, da série ou da ordem nos dois sentidos; na série, também o que foi montado nela e a venda */
export const Detalhe: React.FC<Props> = ({ tipo, id, onAbrir, onVoltar }) => {
  const { pode } = useContexto();
  const [d, setD] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const [codigo, setCodigo] = useState('');
  const [gravando, setGravando] = useState(false);
  const [remover, setRemover] = useState<Registro | null>(null);
  const [venda, setVenda] = useState<{ opcoes: Registro[]; id: number | null } | null>(null);
  const [desligar, setDesligar] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    const [x, y] = await Promise.all([api(`/api/rastreio/${tipo}/${id}`), tipo === 'serie' ? api(`/api/series/${id}`) : null]);
    setD(x);
    setS(y);
  }, [tipo, id]);
  useEffect(() => void carregar().catch((e) => setErro(e.message)), [carregar]);
  if (!d) return <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : <Loader2 className="w-6 h-6 animate-spin" />}</div>;

  const anotar = async () => {
    if (!codigo.trim()) return;
    setGravando(true);
    try {
      await api(`/api/series/${id}/componentes`, 'POST', { codigo: codigo.trim() });
      setCodigo('');
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setGravando(false);
    }
  };
  const abrirVendas = async () => {
    try {
      const opcoes: Registro[] = await api(`/api/series/${id}/vendas`);
      setVenda({ opcoes, id: opcoes.length === 1 ? opcoes[0].id! : null });
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const caminho = (titulo: string, lista: string, x: any) => (
    <section className="space-y-1.5">
      <h2 className="text-xs font-semibold">{titulo}</h2>
      <ListaCrm id={lista} linhas={x.linhas.map((l: any, n: number) => ({ ...l, n }))} chave={(r: any) => r.n} ordenavel={false} buscar={false} paginar={false} className="max-h-[60vh]" onEditar={(r: any) => r.id && onAbrir(r.tipo, r.id)} colunas={[
        { key: 'texto', label: 'Caminho', largura: 320, render: (r: any) => <span className={COR[r.tipo] ?? 'text-blue-700 dark:text-blue-400'} style={{ paddingLeft: r.nivel * 18 }}>{r.nivel > 0 && <span className="text-stone-400">└ </span>}{r.texto}</span> },
        { key: 'produto', label: 'Produto', largura: 280 },
        { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 110, render: (r: any) => (r.quantidade === undefined ? '' : `${qtd(r.quantidade)} ${r.unidade}`) },
        { key: 'pessoa', label: 'Fornecedor / cliente', largura: 220 },
        { key: 'data', label: 'Data', alinhar: 'centro', largura: 95, render: (r: any) => dataBr(r.data) },
        { key: 'obs', label: 'Observação', largura: 380, render: (r: any) => (r.repetido ? 'Já aberto acima' : r.obs) },
      ]} />
      {x.cortado && <p className="text-[11px] text-amber-700 dark:text-amber-400">O caminho é maior que isto: mostrando as primeiras {x.linhas.length} linhas. Abra um dos itens para continuar dele.</p>}
    </section>
  );
  const anota = s && pode('pcp.apontar') && ['reservado', 'produzido'].includes(s.status);
  const resumo = s ? [situacaoSerie(s), s.nota && `${s.nota}${s.cliente ? ` (${s.cliente})` : ''}`] : [d.fabricacao && `fabricado em ${dataBr(d.fabricacao)}`, d.validade && `vence em ${dataBr(d.validade)}`];

  return (
    <>
      <TelaCheia larga onVoltar={onVoltar} rodape={s ? `Série ${s.numero_serie} • OP ${s.op} • ficha revisão ${s.revisao}` : d.titulo} acoes={s && pode('pcp.almox.atender') && (
        s.status === 'expedido' ? <button type="button" onClick={() => setDesligar(true)} className={`${BOTAO} ${BORDA}`}><Unlink className="w-3.5 h-3.5" /> Desligar da venda</button>
          : s.status === 'produzido' && !s.montada_em && <button type="button" onClick={abrirVendas} className={`${BOTAO} bg-emerald-600 hover:bg-emerald-700 text-white`}><Link2 className="w-3.5 h-3.5" /> Ligar à venda</button>
      )}>
        <ResumoRegistro titulo={[d.titulo, ...resumo].filter(Boolean).join(' • ')} nome={s?.variante ? `${d.produto} — ${s.variante}` : d.produto} />
        {s && (
          <section className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xs font-semibold">Montado nesta unidade</h2>
              {anota && (
                <form className="flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), void anotar())}>
                  <input aria-label="Série ou lote do componente" placeholder="Série ou lote do componente" maxLength={100} value={codigo} onFocus={(e) => e.target.select()} onChange={(e) => setCodigo(e.target.value)} className={INPUT_CLASS} style={{ width: 260 }} />
                  <button type="submit" disabled={gravando || !codigo.trim()} className={`${BOTAO} ${BORDA}`}><Plus className="w-3.5 h-3.5" /> Anotar</button>
                </form>
              )}
            </div>
            {s.faltam.length > 0 && s.status !== 'sucateado' && (
              <div role="status" className="flex gap-2 max-w-6xl rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                <TriangleAlert className="w-4 h-4 shrink-0" /><p>Falta anotar o número de série de: {s.faltam.map((m: any) => `${qtd(m.falta)} × ${m.sku} — ${m.produto}`).join('; ')}.</p>
              </div>
            )}
            <ListaCrm id="serie_componentes" linhas={s.componentes as Registro[]} chave={(r) => r.id!} buscar={false} paginar={false} className="max-h-[40vh]" vazio="Nada anotado nesta unidade." onEditar={(r) => r.serie_componente_id && onAbrir('serie', r.serie_componente_id)} colunas={[
              { key: 'sku', label: 'Código', largura: 120 },
              { key: 'produto', label: 'Componente', largura: 320, render: comVariante },
              { key: 'numero_serie', label: 'Número de série', largura: 140 },
              { key: 'numero_lote', label: 'Lote', largura: 160 },
            ]} acoes={(r) => (anota ? <BotaoAcao icone={Trash2} titulo="Remover" descricao="Tira o componente desta unidade" tom="perigo" onClick={() => setRemover(r)} /> : <Vazio icone={Trash2} titulo="Remover" />)} />
          </section>
        )}
        {caminho('De onde veio', 'rastreio_tras', d.tras)}
        {caminho('Para onde foi', 'rastreio_frente', d.frente)}
        {s?.operacoes.length > 0 && (
          <section className="space-y-1.5">
            <h2 className="text-xs font-semibold">Quem fez (operações da OP {s.op})</h2>
            <ListaCrm id="serie_operacoes" linhas={s.operacoes.map((o: any, n: number) => ({ ...o, n }))} chave={(r: any) => r.n} ordenavel={false} buscar={false} paginar={false} className="max-h-[40vh]" colunas={[
              { key: 'operacao', label: 'Operação', largura: 280 },
              { key: 'pessoas', label: 'Operadores', largura: 320 },
              { key: 'de', label: 'Início', alinhar: 'centro', largura: 95 },
              { key: 'ate', label: 'Fim', alinhar: 'centro', largura: 95 },
            ]} />
          </section>
        )}
      </TelaCheia>
      {remover && (
        <ConfirmDialog titulo="Remover componente" confirmar="Remover" mensagem={`${remover.sku} — ${remover.produto} (${remover.numero_serie ? `série ${remover.numero_serie}` : `lote ${remover.numero_lote}`}) deixa de constar nesta unidade. O estoque não muda.`} onCancelar={() => setRemover(null)}
          onConfirmar={async () => {
            await api(`/api/series/${id}/componentes/${remover.id}`, 'DELETE');
            setRemover(null);
            await carregar();
          }} />
      )}
      {venda && (
        <ConfirmDialog titulo="Ligar à venda" tom="normal" confirmar="Ligar" mensagem="Vendas com nota deste produto que ainda têm unidade sem número de série." onCancelar={() => setVenda(null)}
          onConfirmar={async () => {
            if (!venda.id) throw new Error(venda.opcoes.length ? 'Escolha a venda.' : 'Nenhuma venda com nota espera número de série deste produto.');
            await api(`/api/series/${id}/venda`, 'POST', { venda_item_id: venda.id });
            setVenda(null);
            await carregar();
          }}>
          <label className={LABEL_CLASS}>Venda</label>
          <div className="mt-1"><Escolha obrigatorio valor={venda.id} onMuda={(x) => setVenda({ ...venda, id: x })} vazio={venda.opcoes.length ? 'Escolha…' : 'Nenhuma venda encontrada'} opcoes={venda.opcoes} rotulo={(v) => `${v.nota} • ${dataBr(v.data_emissao)} • ${v.cliente ?? 'sem cliente'} • ${qtd(v.ligadas)} de ${qtd(v.quantidade)}`} /></div>
        </ConfirmDialog>
      )}
      {desligar && (
        <ConfirmDialog titulo="Desligar da venda" confirmar="Desligar" mensagem={`A série ${s.numero_serie} deixa de constar na ${s.nota} e volta a ficar em estoque aqui. A nota e o saldo não mudam.`} onCancelar={() => setDesligar(false)}
          onConfirmar={async () => {
            await api(`/api/series/${id}/venda`, 'POST', { venda_item_id: null });
            setDesligar(false);
            await carregar();
          }} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
