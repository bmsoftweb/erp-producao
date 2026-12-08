import { useCallback, useEffect, useState } from 'react';
import { Columns2, CopyPlus, Eye, Pencil, Trash2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Texto, type Registro } from '@/components/Cadastro';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Campo, FormCrm, INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { api, dataBr } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Comparar } from './Comparar';
import { SITUACOES, TelaFicha } from './TelaFicha';

const COR: Record<string, string> = {
  rascunho: 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300',
  em_aprovacao: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  aprovada: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  obsoleta: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
};

/** Fichas técnicas do grupo, por produto e revisão */
export default function FichasPage() {
  const { pode, perfis } = useContexto();
  const podeEditar = pode('pcp.engenharia.editar');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [situacao, setSituacao] = useState('');
  const [aberta, setAberta] = useState<number | null>(null);
  const [comparar, setComparar] = useState<Registro | null>(null);
  const [nova, setNova] = useState<Registro | null>(null);
  const [pesquisa, setPesquisa] = useState(false);
  const [revisao, setRevisao] = useState<{ ficha: Registro; motivo: string } | null>(null);
  const [excluir, setExcluir] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/fichas'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const voltar = () => (setAberta(null), setComparar(null), void recarregar());
  const irmas = (r: Registro) => linhas.filter((l) => l.produto_id === r.produto_id && l.variante_id === r.variante_id);
  const criar = async () => {
    if (!nova?.produto_id) return setErro('Escolha o produto.');
    setSalvando(true);
    try {
      const { id } = await api('/api/fichas', 'POST', nova);
      setNova(null);
      setAberta(id);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };
  const muda = (parte: Registro) => setNova((n) => n && { ...n, ...parte });

  if (aberta) return <TelaFicha key={aberta} id={aberta} onVoltar={voltar} />;
  if (comparar) return <Comparar fichas={irmas(comparar)} inicial={comparar.id!} onVoltar={voltar} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {nova ? (
        <FormCrm onSubmit={criar} onCancel={() => setNova(null)} saving={salvando} rodape="Nova ficha técnica">
          <Campo rotulo="Produto" span={2} dica="Precisa estar como fabricado em Itens"><CampoPesquisa autoFocus obrigatorio texto={nova.produto} vazio="Escolher o produto…" onAbrir={() => setPesquisa(true)} /></Campo>
          {perfis.usa_grade && nova.variantes?.length > 0 && <Campo rotulo="Variante" dica="Escolha só se esta variante tem ficha própria"><Escolha valor={nova.variante_id} onMuda={(variante_id) => muda({ variante_id })} vazio="— todas —" opcoes={nova.variantes} /></Campo>}
          <Campo rotulo={`Quantidade base${nova.unidade ? ` (${nova.unidade})` : ''}`} dica="As quantidades dos componentes são para esta produção"><NumberField required scale={4} value={nova.quantidade_base} onChange={(quantidade_base) => muda({ quantidade_base })} className={INPUT_CLASS} /></Campo>
          <Campo rotulo="Descrição" span={4}><Texto max={120} valor={nova.descricao} onMuda={(descricao) => muda({ descricao })} /></Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="fichas"
          linhas={situacao ? linhas.filter((l) => l.status === situacao) : linhas}
          carregando={carregando}
          chave={(r) => r.id!}
          onNovo={podeEditar ? () => setNova({ quantidade_base: 1 }) : undefined}
          rotuloNovo="Nova ficha"
          onEditar={(r) => setAberta(r.id!)}
          vazio="Nenhuma ficha técnica. Classifique os produtos fabricados em Itens e crie a primeira."
          barraExtra={
            <select aria-label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)} className={INPUT_CLASS} style={{ width: 170 }}>
              <option value="">Todas as situações</option>
              {Object.entries(SITUACOES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          }
          colunas={[
            { key: 'sku', label: 'Código', largura: 120 },
            { key: 'produto', label: 'Produto', largura: 280 },
            ...(perfis.usa_grade ? [{ key: 'variante', label: 'Variante', largura: 130 }] : []),
            { key: 'revisao', label: 'Revisão', alinhar: 'centro', largura: 80 },
            { key: 'status', label: 'Situação', alinhar: 'centro', largura: 120, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES[r.status]}</span> },
            { key: 'vigencia_inicio', label: 'Início', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.vigencia_inicio) },
            { key: 'vigencia_fim', label: 'Fim', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.vigencia_fim) },
            { key: 'componentes', label: 'Componentes', alinhar: 'numero', largura: 100 },
            { key: 'operacoes', label: 'Operações', alinhar: 'numero', largura: 90 },
            { key: 'descricao', label: 'Descrição', largura: 200 },
            { key: 'aprovado_por', label: 'Aprovada por', largura: 130 },
          ]}
          acoes={(r) => (
            <>
              {irmas(r).length > 1 ? <BotaoAcao icone={Columns2} titulo="Comparar" descricao="Compara com outra revisão do produto" onClick={() => setComparar(r)} /> : <Vazio icone={Columns2} titulo="Comparar" />}
              {podeEditar && r.status === 'aprovada' ? <BotaoAcao icone={CopyPlus} titulo="Nova revisão" rotulo="Revisar" descricao="Copia a ficha inteira para um rascunho" onClick={() => setRevisao({ ficha: r, motivo: '' })} /> : <Vazio icone={CopyPlus} titulo="Nova revisão" rotulo="Revisar" />}
              {podeEditar && r.status === 'rascunho' ? <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre a ficha para edição" onClick={() => setAberta(r.id!)} /> : <BotaoAcao icone={Eye} titulo="Consultar" descricao="Abre a ficha" onClick={() => setAberta(r.id!)} />}
              {podeEditar && r.status === 'rascunho' ? <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Apaga o rascunho (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} /> : <Vazio icone={Trash2} titulo="Excluir" />}
            </>
          )}
        />
      )}
      {pesquisa && (
        <PesquisaCatalogo tipo="produtos" titulo="Produto da ficha" filtros="servico=0" onFechar={() => setPesquisa(false)}
          onEscolher={async (l) => {
            setPesquisa(false);
            try {
              const p = (await api(`/api/itens/detalhe?ids=${l.id}`))[l.id];
              if (p.suprimento !== 'fabricado') return setErro(`${p.nome} não está como fabricado: classifique em Itens antes de criar a ficha.`);
              muda({ produto_id: p.id, produto: `${p.sku} — ${p.nome}`, unidade: p.unidade, variantes: p.variantes, variante_id: null });
            } catch (e: any) {
              setErro(e.message);
            }
          }} />
      )}
      {revisao && (
        <ConfirmDialog titulo="Nova revisão" mensagem={`Copia a revisão ${revisao.ficha.revisao} de “${revisao.ficha.produto}” para um rascunho. A atual continua valendo até a nova ser aprovada.`} confirmar="Criar revisão" tom="normal" onCancelar={() => setRevisao(null)}
          onConfirmar={async () => {
            const { id } = await api(`/api/fichas/${revisao.ficha.id}/revisao`, 'POST', { motivo: revisao.motivo });
            setRevisao(null);
            setAberta(id);
          }}>
          <label className={LABEL_CLASS}>Motivo da revisão</label>
          <div className="mt-1"><Texto foco obrigatorio={perfis.usa_revisao_engenharia} max={255} valor={revisao.motivo} onMuda={(motivo) => setRevisao({ ...revisao, motivo })} /></div>
        </ConfirmDialog>
      )}
      {excluir && (
        <ConfirmDialog titulo="Excluir ficha" mensagem={`Excluir o rascunho da revisão ${excluir.revisao} de “${excluir.produto}”? Ele é apagado de vez.`} confirmar="Excluir" onCancelar={() => setExcluir(null)}
          onConfirmar={async () => {
            await api(`/api/fichas/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await recarregar();
          }} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
