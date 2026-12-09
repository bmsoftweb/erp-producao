import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Ban, CornerDownRight, Eye, Lock, LockOpen, PackagePlus, Pencil, Printer, Rocket } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Texto, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { ATIVAS, FECHADAS, IMPRIMIVEL, imprimirOp, SITUACOES_OP } from '@/lib/ops';
import { Entrada } from './Entrada';
import { Liberacao } from './Liberacao';
import { Situacao } from './partes';
import { TelaOp } from './TelaOp';

/** Põe cada OP filha logo abaixo da mãe (as filhas pelo número) e anota o nível; as filhas da recolhida ficam de fora */
function emArvore(linhas: Registro[], recolhidas: Set<number>) {
  const ids = new Set(linhas.map((l) => l.id));
  const filhas = new Map<number, Registro[]>();
  for (const l of linhas) if (ids.has(l.op_pai_id)) filhas.set(l.op_pai_id, [...(filhas.get(l.op_pai_id) ?? []), l]);
  const saida: Registro[] = [];
  const por = (l: Registro, nivel: number) => {
    const minhas = filhas.get(l.id!) ?? [];
    saida.push({ ...l, nivel, filhas: minhas.length });
    if (!recolhidas.has(l.id!)) for (const f of [...minhas].sort((a, b) => a.numero - b.numero)) por(f, nivel + 1);
  };
  for (const l of linhas) if (!ids.has(l.op_pai_id)) por(l, 0);
  // Linha grossa só em volta das mães com filhas: acima delas e acima da mãe que vem depois de um grupo
  return saida.map((l, i) => (!l.nivel && i > 0 && (l.filhas > 0 || saida[i - 1].nivel > 0) ? { ...l, quebra: true } : l));
}

/** Ordens de produção da filial */
export default function OpsPage() {
  const { pode } = useContexto();
  const podeCriar = pode('pcp.op.criar');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [situacao, setSituacao] = useState('abertas');
  /** Ordem aberta: id ou 'nova' */
  // ?abrir=<id> abre a OP direto (Gantt da programação); com &volta=<rota>, Voltar retorna para lá
  const [busca] = useSearchParams();
  const navegar = useNavigate();
  const [aberta, setAberta] = useState<number | 'nova' | null>(() => Number(busca.get('abrir')) || null);
  const [liberar, setLiberar] = useState<Registro | null>(null);
  /** Ordem que recebe a entrada de produção */
  const [entrada, setEntrada] = useState<number | null>(null);
  const [cancelar, setCancelar] = useState<{ op: Registro; motivo: string } | null>(null);
  const [erro, setErro] = useState('');
  /** OPs com as filhas recolhidas */
  const [recolhidas, setRecolhidas] = useState<Set<number>>(new Set());

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/ops'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const voltar = () => (busca.get('volta')?.startsWith('/') ? navegar(busca.get('volta')!) : (setAberta(null), void recarregar()));
  const acao = async (r: Registro, nome: 'firmar' | 'desfirmar') => {
    try {
      await api(`/api/ops/${r.id}/${nome}`, 'POST', {});
    } catch (e: any) {
      setErro(e.message);
    }
    await recarregar();
  };

  if (liberar) return <Liberacao op={liberar} onVoltar={() => setLiberar(null)} onLiberada={() => (setAberta(liberar.id!), setLiberar(null), void recarregar())} />;
  if (entrada) return <Entrada id={entrada} onVoltar={() => setEntrada(null)} onPronta={() => (setAberta(entrada), setEntrada(null), void recarregar())} />;
  if (aberta) return <TelaOp key={aberta} id={aberta === 'nova' ? null : aberta} onVoltar={voltar} onAbrir={setAberta} onLiberar={setLiberar} onEntrada={setEntrada} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="ops"
        linhas={emArvore(linhas.filter((l) => (situacao === 'abertas' ? !FECHADAS.includes(l.status) : situacao === 'pedido' ? Number(l.pedido_mudou) : !situacao || l.status === situacao)), recolhidas)}
        carregando={carregando}
        chave={(r) => r.id!}
        expansivel={(r) => r.filhas > 0}
        sinais
        quebra={(r) => !!r.quebra}
        aberta={(r) => !recolhidas.has(r.id!)}
        onAlternar={(r) => setRecolhidas((x) => { const n = new Set(x); if (!n.delete(r.id!)) n.add(r.id!); return n; })}
        onNovo={podeCriar ? () => setAberta('nova') : undefined}
        rotuloNovo="Nova OP"
        onEditar={(r) => setAberta(r.id!)}
        vazio="Nenhuma ordem de produção nesta situação."
        barraExtra={
          <select aria-label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)} className={INPUT_CLASS} style={{ width: 170 }}>
            <option value="abertas">Abertas</option>
            <option value="pedido">Com pedido alterado</option>
            <option value="">Todas as situações</option>
            {Object.entries(SITUACOES_OP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        }
        colunas={[
          { key: 'numero', label: 'OP', alinhar: 'numero', largura: 80 },
          { key: 'status', label: 'Situação', alinhar: 'centro', largura: 110, render: (r) => <Situacao s={r.status} /> },
          { key: 'pedidos', label: 'Pedidos', largura: 80, render: (r) => <span title={Number(r.pedido_mudou) ? 'O pedido mudou depois da ordem: abra para ver' : undefined} className={Number(r.pedido_mudou) ? 'font-semibold text-amber-700 dark:text-amber-400' : ''}>{Number(r.pedido_mudou) ? '⚠ ' : ''}{r.pedidos}</span> },
          { key: 'prioridade', label: 'Prior.', alinhar: 'numero', largura: 65 },
          { key: 'sku', label: 'Código', largura: 110 },
          { key: 'produto', label: 'Produto', largura: 260, render: (r) => r.nivel ? (
            <span className="inline-flex items-center gap-1" style={{ paddingLeft: r.nivel * 12 }} title={`Gerada pela OP ${r.op_pai}`}>
              <CornerDownRight size={14} className="shrink-0 text-stone-400" />{r.produto}
            </span>
          ) : r.produto },
          { key: 'variante', label: 'Variante', largura: 130, render: (r) => r.variante ?? (r.grade ? `Grade (${r.grade})` : '') },
          { key: 'quantidade_planejada', label: 'Quantidade', alinhar: 'numero', largura: 110, render: (r) => `${qtd(r.quantidade_planejada)} ${r.unidade}` },
          { key: 'quantidade_produzida', label: 'Produzida', alinhar: 'numero', largura: 95, render: (r) => qtd(r.quantidade_produzida) },
          { key: 'inicio_previsto', label: 'Início', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.inicio_previsto) },
          { key: 'entrega_prevista', label: 'Entrega', alinhar: 'centro', largura: 95, render: (r) => <span title={Number(r.atrasada) ? 'Entrega atrasada' : undefined} className={Number(r.atrasada) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{dataBr(r.entrega_prevista)}</span> },
          { key: 'cliente', label: 'Cliente', largura: 180 },
          { key: 'revisao', label: 'Revisão', alinhar: 'centro', largura: 80 },
          { key: 'op_pai', label: 'Filha da OP', alinhar: 'numero', largura: 95 },
          { key: 'data_emissao', label: 'Emissão', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.data_emissao) },
        ]}
        acoes={(r) => {
          const planejada = r.status === 'planejada';
          return (
            <>
              {podeCriar && r.status === 'firmada'
                ? <BotaoAcao icone={LockOpen} titulo="Voltar para planejada" rotulo="Voltar" descricao="Libera produto e quantidade para alteração" onClick={() => acao(r, 'desfirmar')} />
                : podeCriar && planejada ? <BotaoAcao icone={Lock} titulo="Confirmar ordem" rotulo="Confirmar" descricao="Produto e quantidade deixam de mudar" onClick={() => acao(r, 'firmar')} />
                : IMPRIMIVEL.includes(r.status) ? <BotaoAcao icone={Printer} titulo="Imprimir" descricao="OP, OFs por setor, folha de processo e etiquetas" onClick={() => imprimirOp(r.id!)} /> : <Vazio icone={Lock} titulo="Confirmar ordem" />}
              {pode('pcp.op.liberar') && (planejada || r.status === 'firmada') ? <BotaoAcao icone={Rocket} titulo="Liberar" descricao="Confere e gera as OFs, o roteiro e os materiais" tom="verde" onClick={() => setLiberar(r)} />
                : pode('pcp.apontar') && ATIVAS.includes(r.status) ? <BotaoAcao icone={PackagePlus} titulo="Dar entrada" rotulo="Entrada" descricao="O que ficou pronto entra no estoque" tom="verde" onClick={() => setEntrada(r.id!)} /> : <Vazio icone={Rocket} titulo="Liberar" />}
              {podeCriar && !FECHADAS.includes(r.status) ? <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre a ordem" onClick={() => setAberta(r.id!)} /> : <BotaoAcao icone={Eye} titulo="Consultar" descricao="Abre a ordem" onClick={() => setAberta(r.id!)} />}
              {pode('pcp.op.cancelar') && !FECHADAS.includes(r.status) ? <BotaoAcao icone={Ban} titulo="Cancelar" descricao="Cancela a ordem (pede o motivo)" tom="perigo" onClick={() => setCancelar({ op: r, motivo: '' })} /> : <Vazio icone={Ban} titulo="Cancelar" />}
            </>
          );
        }}
      />
      {cancelar && (
        <ConfirmDialog titulo={`Cancelar a OP ${cancelar.op.numero}`} mensagem={`Cancelar a ordem de “${cancelar.op.produto}”? Não dá para desfazer. As ordens filhas, se houver, continuam abertas.`} confirmar="Cancelar a ordem" desistir="Voltar" onCancelar={() => setCancelar(null)}
          onConfirmar={async () => {
            await api(`/api/ops/${cancelar.op.id}/cancelar`, 'POST', { motivo: cancelar.motivo });
            setCancelar(null);
            await recarregar();
          }}>
          <label className={LABEL_CLASS}>Motivo</label>
          <div className="mt-1"><Texto foco obrigatorio max={255} valor={cancelar.motivo} onMuda={(motivo) => setCancelar({ ...cancelar, motivo })} /></div>
        </ConfirmDialog>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
