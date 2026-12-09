import { useCallback, useEffect, useState } from 'react';
import { Ban, ClipboardList, Eye, Loader2, PackageCheck, Printer } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Entrega } from './Entrega';
import { Movimentos } from './Movimentos';
import { Nova } from './Nova';

const SITUACOES: Record<string, string> = { aberta: 'Aberta', em_separacao: 'Em separação', parcial: 'Parcial', atendida: 'Atendida', cancelada: 'Cancelada' };
const COR: Record<string, string> = {
  aberta: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  em_separacao: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  parcial: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  atendida: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  cancelada: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
};
const TIPOS: Record<string, string> = { requisicao: 'Ordem', avulsa: 'Avulsa', devolucao: 'Devolução' };
const EM_ABERTO = ['aberta', 'em_separacao', 'parcial'];
const imprimirSeparacao = (r: Registro) => void window.open(`/imprimir-separacao/${r.id}`, '_blank');

const Detalhe: React.FC<{ r: Registro; onVoltar: () => void; onMudou: () => void }> = ({ r, onVoltar, onMudou }) => {
  const [itens, setItens] = useState<Registro[] | null>(null);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(() => void api(`/api/requisicoes/${r.id}/itens`).then(setItens).catch((e) => setErro(e.message)), [r.id]);
  useEffect(recarregar, [recarregar]);
  return (
    <>
      <TelaCheia larga rodape={`Requisição ${r.numero} • ${SITUACOES[r.status]} • pedida por ${r.usuario ?? '—'} em ${dataBr(r.criado_em)}`} onVoltar={onVoltar}>
        <ResumoRegistro titulo={`Requisição ${r.numero} • ${SITUACOES[r.status]}`} nome={r.op ? `OP ${r.op} — ${r.produto}` : `Avulsa — ${r.departamento}`}
          descricao={[r.almoxarifado ?? 'Sem almoxarifado', r.departamento && `para ${r.departamento}`, r.centro, r.data_necessidade && `necessário em ${dataBr(r.data_necessidade)}`, r.observacao].filter(Boolean).join(' • ')} />
        {itens ? (
          <ListaCrm id="requisicao_itens" linhas={itens} chave={(i) => i.id!} buscar={false} paginar={false} className="max-h-[45vh]" colunas={[
            { key: 'item', label: 'Item', alinhar: 'numero', largura: 60 },
            { key: 'sku', label: 'Código', largura: 120 },
            { key: 'produto', label: 'Material', largura: 300, render: (i) => (i.variante ? `${i.produto} — ${i.variante}` : i.produto) },
            { key: 'quantidade_solicitada', label: 'Pedido', alinhar: 'numero', largura: 120, render: (i) => `${qtd(i.quantidade_solicitada)} ${i.unidade}` },
            { key: 'quantidade_atendida', label: 'Entregue', alinhar: 'numero', largura: 100, render: (i) => qtd(i.quantidade_atendida) },
            { key: 'disponivel', label: 'Disponível', alinhar: 'numero', largura: 110, render: (i) => <span className={EM_ABERTO.includes(r.status) && Number(i.disponivel) < Number(i.quantidade_solicitada) - Number(i.quantidade_atendida) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{qtd(i.disponivel)}</span> },
            { key: 'motivo', label: 'Motivo', largura: 200 },
          ]} />
        ) : <Loader2 className="w-5 h-5 animate-spin text-stone-400" />}
        <Movimentos id={r.id!} onMudou={() => (recarregar(), onMudou())} />
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};

/** Fila de requisições da filial, por prioridade e data de necessidade */
export default function RequisicoesPage() {
  const { pode } = useContexto();
  const podePedir = pode('pcp.almoxarifado.requisitar');
  const podeAtender = pode('pcp.almox.atender');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [almox, setAlmox] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [situacao, setSituacao] = useState('abertas');
  const [local, setLocal] = useState('');
  const [nova, setNova] = useState(false);
  const [aberta, setAberta] = useState<Registro | null>(null);
  const [entregar, setEntregar] = useState<Registro | null>(null);
  const [cancelar, setCancelar] = useState<Registro | null>(null);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([api('/api/requisicoes'), api('/api/almoxarifados')]);
      setLinhas(l);
      setAlmox(a);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  if (nova) return <Nova onVoltar={() => setNova(false)} onPronta={(n) => (setNova(false), setAviso(n.length > 1 ? `Requisições ${n.join(', ')} criadas, uma por OF, setor e almoxarifado.` : `Requisição ${n[0]} criada.`), void recarregar())} />;
  if (entregar) return <Entrega r={entregar} onVoltar={() => (setEntregar(null), void recarregar())} onPronta={(st) => (setEntregar(null), setAviso(`Requisição ${entregar.numero} ${st === 'atendida' ? 'atendida' : 'entregue em parte'}.`), void recarregar())} />;
  if (aberta) return <Detalhe r={linhas.find((l) => l.id === aberta.id) ?? aberta} onVoltar={() => (setAberta(null), void recarregar())} onMudou={() => void recarregar()} />;

  /** Separar já abre a lista de separação para imprimir (a aba abre antes da chamada, senão o navegador bloqueia) */
  const separar = async (r: Registro) => {
    imprimirSeparacao(r);
    try {
      await api(`/api/requisicoes/${r.id}/separar`, 'POST', {});
      setAviso(`Requisição ${r.numero} em separação.`);
      await recarregar();
    } catch (e: any) {
      setErro(e.message);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="requisicoes"
        linhas={linhas.filter((l) => (situacao === 'abertas' ? EM_ABERTO.includes(l.status) : !situacao || l.status === situacao) && (!local || (local === 'sem' ? !l.almoxarifado_id : l.almoxarifado_id === Number(local))))}
        carregando={carregando}
        chave={(r) => r.id!}
        onNovo={podePedir ? () => setNova(true) : undefined}
        rotuloNovo="Nova requisição"
        onEditar={setAberta}
        vazio="Nenhuma requisição nesta situação."
        barraExtra={
          <>
            <select aria-label="Almoxarifado" value={local} onChange={(e) => setLocal(e.target.value)} className={INPUT_CLASS} style={{ width: 200 }}>
              <option value="">Todos os almoxarifados</option>
              {almox.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
              <option value="sem">Sem almoxarifado</option>
            </select>
            <select aria-label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)} className={INPUT_CLASS} style={{ width: 170 }}>
              <option value="abertas">Em aberto</option>
              <option value="">Todas as situações</option>
              {Object.entries(SITUACOES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </>
        }
        colunas={[
          { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
          { key: 'status', label: 'Situação', alinhar: 'centro', largura: 110, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES[r.status]}</span> },
          { key: 'prioridade', label: 'Prior.', alinhar: 'numero', largura: 65 },
          { key: 'data_necessidade', label: 'Necessário', alinhar: 'centro', largura: 100, render: (r) => <span title={Number(r.atrasada) ? 'Atrasada' : undefined} className={Number(r.atrasada) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{dataBr(r.data_necessidade)}</span> },
          { key: 'almoxarifado', label: 'Almoxarifado', largura: 170, render: (r) => r.almoxarifado ?? <span className="text-amber-700 dark:text-amber-400">Sem almoxarifado</span> },
          { key: 'tipo', label: 'Tipo', largura: 90, render: (r) => TIPOS[r.tipo] },
          { key: 'op', label: 'OP', alinhar: 'numero', largura: 70 },
          { key: 'of_sequencia', label: 'OF', alinhar: 'numero', largura: 50 },
          { key: 'produto', label: 'Produto da ordem', largura: 220 },
          { key: 'departamento', label: 'Setor', largura: 130 },
          { key: 'centro', label: 'Centro', largura: 130 },
          { key: 'itens', label: 'Itens', alinhar: 'numero', largura: 60 },
          { key: 'usuario', label: 'Pedida por', largura: 130 },
          { key: 'criado_em', label: 'Criada em', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.criado_em) },
        ]}
        acoes={(r) => (
          <>
            <BotaoAcao icone={Eye} titulo="Consultar" descricao="Itens, entregas, devolução e estorno" onClick={() => setAberta(r)} />
            {podeAtender && r.status === 'aberta' ? <BotaoAcao icone={ClipboardList} titulo="Separar" descricao="Avisa que o material está sendo separado e abre a lista de separação" onClick={() => void separar(r)} />
              : r.tipo !== 'devolucao' && EM_ABERTO.includes(r.status) ? <BotaoAcao icone={Printer} titulo="Lista de separação" rotulo="Lista" descricao="De que localização e lote tirar cada material" onClick={() => imprimirSeparacao(r)} /> : <Vazio icone={ClipboardList} titulo="Separar" />}
            {podeAtender && EM_ABERTO.includes(r.status) ? <BotaoAcao icone={PackageCheck} titulo="Entregar" descricao="Escolhe os lotes e baixa o estoque" tom="verde" onClick={() => setEntregar(r)} /> : <Vazio icone={PackageCheck} titulo="Entregar" />}
            {podePedir && EM_ABERTO.includes(r.status) ? <BotaoAcao icone={Ban} titulo="Cancelar" descricao="Cancela o que não foi entregue (pede confirmação)" tom="perigo" onClick={() => setCancelar(r)} /> : <Vazio icone={Ban} titulo="Cancelar" />}
          </>
        )}
      />
      {cancelar && (
        <ConfirmDialog titulo={`Cancelar a requisição ${cancelar.numero}`} mensagem={cancelar.status === 'parcial' ? `O que já foi entregue continua valendo e o pedido fica com essa quantidade; só o restante é cancelado${cancelar.op ? ` e volta a ficar "a requisitar" na OP ${cancelar.op}` : ''}.` : cancelar.op ? `O material volta a ficar "a requisitar" na OP ${cancelar.op}.` : 'O pedido sai da fila do almoxarifado.'} confirmar="Cancelar a requisição" desistir="Voltar" onCancelar={() => setCancelar(null)}
          onConfirmar={async () => {
            await api(`/api/requisicoes/${cancelar.id}/cancelar`, 'POST', {});
            setCancelar(null);
            await recarregar();
          }} />
      )}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
