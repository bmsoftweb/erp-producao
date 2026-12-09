import { useCallback, useEffect, useState } from 'react';
import { Ban, Eye, Printer, Scissors } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Lancar } from './Lancar';
import { SITUACOES_CORTE, TelaCorte } from './TelaCorte';

const COR: Record<string, string> = {
  aberto: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  concluido: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  cancelado: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
};

/** Ordens de corte da filial: juntam OPs com grade que usam o mesmo tecido */
export default function CortesPage() {
  const { pode } = useContexto();
  const podeMexer = pode('pcp.op.liberar');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [ver, setVer] = useState('aberto');
  const [tela, setTela] = useState<{ nome: 'corte' | 'lancar'; id: number | null } | null>(null);
  const [cancelar, setCancelar] = useState<Registro | null>(null);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/cortes'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const voltar = () => (setTela(null), void recarregar());
  const ir = (nome: 'corte' | 'lancar', id: number | null) => (setAviso(''), setTela({ nome, id }));
  if (tela?.nome === 'corte') return <TelaCorte key={tela.id ?? 'novo'} id={tela.id} onVoltar={voltar} onAbrir={(id) => ir('corte', id)} onLancar={(id) => ir('lancar', id)} />;
  if (tela?.nome === 'lancar') return <Lancar id={tela.id!} onVoltar={() => ir('corte', tela.id)} onPronto={(r) => (setAviso(`Corte lançado: ${qtd(r.baixado)} de tecido saíram do estoque.`), voltar())} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm id="cortes" className="flex-1" carregando={carregando} chave={(r) => r.id!} onEditar={(r) => ir('corte', r.id!)} vazio="Nenhuma ordem de corte nesta situação."
        onNovo={podeMexer ? () => ir('corte', null) : undefined} rotuloNovo="Nova ordem de corte"
        barraExtra={(
          <select aria-label="Mostrar" value={ver} onChange={(e) => setVer(e.target.value)} className={INPUT_CLASS} style={{ width: 180 }}>
            <option value="aberto">Abertas</option>
            <option value="concluido">Cortadas</option>
            <option value="cancelado">Canceladas</option>
            <option value="">Todas</option>
          </select>
        )}
        linhas={linhas.filter((l) => !ver || l.status === ver)}
        colunas={[
          { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
          { key: 'status', label: 'Situação', alinhar: 'centro', largura: 110, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES_CORTE[r.status]}</span> },
          { key: 'descricao', label: 'Descrição', largura: 200 },
          { key: 'data_prevista', label: 'Previsto para', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_prevista) },
          { key: 'ops', label: 'OPs', largura: 140 },
          { key: 'tecidos', label: 'Tecidos', largura: 220 },
          { key: 'previsto', label: 'Previsto', alinhar: 'numero', largura: 90, render: (r) => qtd(r.previsto) },
          { key: 'consumo_real', label: 'Real', alinhar: 'numero', largura: 90, render: (r) => (r.consumo_real === null ? '' : qtd(r.consumo_real)) },
          { key: 'usuario', label: 'Criada por', largura: 130 },
        ]}
        acoes={(r) => (
          <>
            <BotaoAcao icone={Eye} titulo="Consultar" descricao="OPs, enfestos e peças" onClick={() => ir('corte', r.id!)} />
            {r.status !== 'cancelado' ? <BotaoAcao icone={Printer} titulo="Ficha de corte" descricao="Abre a ficha para imprimir" onClick={() => window.open(`/imprimir-corte/${r.id}`, '_blank')} /> : <Vazio icone={Printer} titulo="Ficha de corte" />}
            {podeMexer && r.status === 'aberto' && r.tecidos ? <BotaoAcao icone={Scissors} titulo="Lançar o corte" descricao="Informa o consumo real: o tecido sai do estoque" tom="verde" onClick={() => ir('lancar', r.id!)} /> : <Vazio icone={Scissors} titulo="Lançar o corte" />}
            {podeMexer && r.status === 'aberto' ? <BotaoAcao icone={Ban} titulo="Cancelar" descricao="As OPs ficam livres para outro corte (pede confirmação)" tom="perigo" onClick={() => setCancelar(r)} /> : <Vazio icone={Ban} titulo="Cancelar" />}
          </>
        )} />
      {cancelar && (
        <ConfirmDialog titulo={`Cancelar a ordem de corte ${cancelar.numero}`} mensagem="As OPs dela ficam livres para outro corte, e o tecido volta a sair pela baixa automática ou pela requisição." confirmar="Cancelar o corte" desistir="Voltar" onCancelar={() => setCancelar(null)}
          onConfirmar={async () => {
            await api(`/api/cortes/${cancelar.id}/cancelar`, 'POST', {});
            setCancelar(null);
            await recarregar();
          }} />
      )}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
