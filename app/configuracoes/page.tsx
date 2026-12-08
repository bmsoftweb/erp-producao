import { useCallback, useEffect, useState } from 'react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { Escolha, Opcoes, type Registro } from '@/components/Cadastro';
import { FormCrm, Campo, HINT_CLASS, INPUT_CLASS } from '@/components/FormCrm';
import { AvisoErro } from '@/components/AvisoErro';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api } from '@/lib/api';
import { useContexto, type Perfil } from '@/lib/contexto';
import { Permissoes } from './Permissoes';

const PERFIS: [Perfil, string, string][] = [
  ['usa_revisao_engenharia', 'Revisão de engenharia', 'Ficha técnica com revisões e aprovação'],
  ['usa_terceiros', 'Terceiros', 'Operações externas e material em poder de terceiros'],
  ['usa_custos', 'Custos', 'Custo-hora dos centros e custo da produção'],
  ['usa_grade', 'Grade', 'Cor e tamanho na produção'],
  ['usa_numero_serie', 'Número de série', 'Um número por unidade produzida'],
  ['usa_qualidade', 'Qualidade', 'Inspeções e não conformidades'],
  ['usa_mrp', 'MRP', 'Cálculo das necessidades de material'],
];

const local = (l: Registro) => (l.descricao ? `${l.codigo} — ${l.descricao}` : l.codigo);

/** Configuração da produção da filial (pcp_config) */
const Geral: React.FC = () => {
  const { pode, recarregar } = useContexto();
  const [gravada, setGravada] = useState<Registro | null>(null);
  const [form, setForm] = useState<Registro | null>(null);
  const [locais, setLocais] = useState<Registro[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([api<Registro>('/api/config'), api<Registro[]>('/api/localizacoes')]);
      setGravada(c);
      setForm(c);
      setLocais(l);
    } catch (e: any) {
      setErro(e.message);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (parte: Registro) => setForm((f) => f && { ...f, ...parte });
  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      await api('/api/config', 'PUT', form);
      setOk('Configurações salvas.');
      await Promise.all([carregar(), recarregar()]);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const fisicas = locais.filter((l) => !['virtual', 'terceiros'].includes(l.tipo));
  const deTerceiros = locais.filter((l) => l.tipo === 'terceiros');
  return (
    <>
      {form && (
        <FormCrm id="configuracoes" onSubmit={salvar} onCancel={pode('pcp.config') ? () => setForm(gravada) : undefined} saving={salvando} somenteLeitura={!pode('pcp.config')} rodape="Vale para a filial em que você entrou">
          <Campo rotulo="O que esta filial usa" span={4} dica="O que ficar desligado some das outras telas. Nada é apagado: ligando de novo, os dados voltam.">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 py-1">
              {PERFIS.map(([chave, nome, desc]) => (
                <div key={chave}>
                  <Toggle label={nome} checked={!!Number(form[chave])} onChange={(v) => muda({ [chave]: v })} />
                  <p className={`${HINT_CLASS} mt-0.5 ml-[50px]`}>{desc}</p>
                </div>
              ))}
            </div>
          </Campo>
          <Campo rotulo="Gera OF por" dica="Uma ordem por item, ou uma para cada departamento do roteiro">
            <Opcoes valor={form.gera_of_por} onMuda={(gera_of_por) => muda({ gera_of_por })} opcoes={{ item: 'Item', departamento: 'Departamento' }} />
          </Campo>
          <Campo rotulo="Baixa de material padrão" dica="Sugerida nos itens novos">
            <Opcoes valor={form.baixa_padrao} onMuda={(baixa_padrao) => muda({ baixa_padrao })} opcoes={{ requisicao: 'Requisição', backflush: 'Automática no apontamento' }} />
          </Campo>
          <Campo rotulo="Exige lote da matéria-prima"><Toggle checked={!!Number(form.exige_lote_mp)} onChange={(exige_lote_mp) => muda({ exige_lote_mp })} /></Campo>
          <Campo rotulo="Tolerância de consumo (%)" dica="Quanto o consumo pode passar do previsto">
            <NumberField scale={2} value={form.tolerancia_consumo_pct} onChange={(tolerancia_consumo_pct) => muda({ tolerancia_consumo_pct })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Apontamento retroativo (horas)" dica="Até quantas horas atrás se pode apontar">
            <NumberField value={form.apontamento_retroativo_horas} onChange={(apontamento_retroativo_horas) => muda({ apontamento_retroativo_horas })} className={INPUT_CLASS} />
          </Campo>
          {!!Number(form.usa_mrp) && (
            <Campo rotulo="Horizonte do MRP (dias)"><NumberField required value={form.horizonte_mrp_dias} onChange={(horizonte_mrp_dias) => muda({ horizonte_mrp_dias })} className={INPUT_CLASS} /></Campo>
          )}
          <Campo rotulo="Localização: em processo" span={2}>
            <Escolha valor={form.localizacao_wip_id} onMuda={(localizacao_wip_id) => muda({ localizacao_wip_id })} vazio="— não definida —" opcoes={fisicas} rotulo={local} />
          </Campo>
          <Campo rotulo="Localização: produto acabado" span={2}>
            <Escolha valor={form.localizacao_acabado_id} onMuda={(localizacao_acabado_id) => muda({ localizacao_acabado_id })} vazio="— não definida —" opcoes={fisicas} rotulo={local} />
          </Campo>
          <Campo rotulo="Localização: refugo" span={2}>
            <Escolha valor={form.localizacao_refugo_id} onMuda={(localizacao_refugo_id) => muda({ localizacao_refugo_id })} vazio="— não definida —" opcoes={locais.filter((l) => l.tipo !== 'terceiros')} rotulo={local} />
          </Campo>
          {!!Number(form.usa_terceiros) && (
            <Campo rotulo="Localização: em poder de terceiros" span={2} dica={deTerceiros.length ? undefined : 'Nenhuma localização do tipo Terceiros nesta filial: cadastre no ERP-Estoque.'}>
              <Escolha valor={form.localizacao_terceiros_id} onMuda={(localizacao_terceiros_id) => muda({ localizacao_terceiros_id })} vazio="— não definida —" opcoes={deTerceiros} rotulo={local} />
            </Campo>
          )}
        </FormCrm>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </>
  );
};

export default function ConfiguracoesPage() {
  const { admin } = useContexto();
  const [aba, setAba] = useState<'geral' | 'permissoes'>('geral');
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {admin && (
        <div role="tablist" className="flex shrink-0 bg-stone-100 dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800">
          {([['geral', 'Geral'], ['permissoes', 'Permissões']] as const).map(([k, nome]) => (
            <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)}
              className={`px-4 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${aba === k ? 'bg-white dark:bg-stone-900 text-blue-700 dark:text-blue-400 border-b-blue-600' : 'border-b-transparent text-stone-600 dark:text-stone-400 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'}`}>
              {nome}
            </button>
          ))}
        </div>
      )}
      {aba === 'geral' ? <Geral /> : <Permissoes />}
    </div>
  );
}
