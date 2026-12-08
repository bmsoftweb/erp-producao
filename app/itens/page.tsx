import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Eye, Network, Pencil } from 'lucide-react';
import { OndeUsado } from '@/components/Arvore';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, semOpcao, type Registro } from '@/components/Cadastro';
import { Campo, FormCrm, INPUT_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { abrirEstoque, BAIXAS, POLITICAS, SUPRIMENTOS, TIPOS } from '@/lib/itens';

const NOVO = { tipo_item: '', suprimento: '', politica: 'mts', controla_serie: 0, baixa: 'padrao', refugo_pct: 0 };
const sugerido = (tipo: string) => (['acabado', 'semiacabado', 'fantasma'].includes(tipo) ? 'fabricado' : 'comprado');

/** Papel industrial dos produtos do grupo (pcp_itens); o cadastro do produto continua no erp-estoque */
export default function ItensPage() {
  const { pode, perfis } = useContexto();
  const podeEditar = pode('pcp.engenharia.editar');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [departamentos, setDepartamentos] = useState<Registro[]>([]);
  const [categorias, setCategorias] = useState<Registro[]>([]);
  const [filtro, setFiltro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Registro | null>(null);
  const [usos, setUsos] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      const [l, d, c] = await Promise.all(['itens', 'departamentos', 'categorias'].map((x) => api<Registro[]>(`/api/${x}`)));
      setLinhas(l);
      setDepartamentos(d);
      setCategorias(c);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const abrir = (r: Registro) => setForm(r.tipo_item ? { ...r } : { ...r, ...NOVO });
  const muda = (parte: Registro) => setForm((f) => f && { ...f, ...parte });
  const salvar = async () => {
    setSalvando(true);
    try {
      await api(`/api/itens/${form!.id}`, 'PUT', form);
      setForm(null);
      await recarregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const aviso = erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />;

  if (usos)
    return (
      <TelaCheia larga onVoltar={() => setUsos(null)} rodape={`Produto #${usos.id} • Onde é usado`}>
        <ResumoRegistro titulo="Onde é usado" nome={usos.nome} sku={usos.sku} id={usos.id} />
        <OndeUsado produtoId={usos.id!} />
      </TelaCheia>
    );

  if (form) {
    // O departamento gravado pode ser de outra filial do grupo
    const deps = !form.departamento_id || departamentos.some((d) => d.id === form.departamento_id) ? departamentos : [...departamentos, { id: form.departamento_id, nome: `${form.departamento} (outra filial)`, ativo: 1 }];
    return (
      <>
        <div className="px-5 pt-5 bg-white dark:bg-stone-900"><ResumoRegistro titulo="Item de produção" nome={form.nome} sku={form.sku} id={form.id} /></div>
        <FormCrm id="itens" onSubmit={salvar} onCancel={() => setForm(null)} saving={salvando} somenteLeitura={!podeEditar} rodape={`Produto #${form.id}`}>
          <Campo rotulo="Tipo do item">
            <select autoFocus required value={form.tipo_item} onChange={(e) => muda({ tipo_item: e.target.value, suprimento: sugerido(e.target.value) })} className={INPUT_CLASS}>
              <option value="">— escolher —</option>
              {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Suprimento" dica="Só o fabricado tem ficha técnica">
            <Opcoes valor={form.suprimento} onMuda={(suprimento) => muda({ suprimento })} opcoes={{ ...(form.suprimento ? {} : { '': '— escolher —' }), ...semOpcao(SUPRIMENTOS, 'terceirizado', perfis.usa_terceiros, form.suprimento) }} />
          </Campo>
          <Campo rotulo="Política"><Opcoes valor={form.politica} onMuda={(politica) => muda({ politica })} opcoes={POLITICAS} /></Campo>
          <Campo rotulo="Baixa do material" dica="Padrão = a da filial, em Configurações"><Opcoes valor={form.baixa} onMuda={(baixa) => muda({ baixa })} opcoes={BAIXAS} /></Campo>
          <Campo rotulo="Refugo (%)" dica="Perda usada na ficha quando o componente não tem a própria"><NumberField scale={2} value={form.refugo_pct} onChange={(refugo_pct) => muda({ refugo_pct })} className={INPUT_CLASS} /></Campo>
          <Campo rotulo="Departamento"><Escolha valor={form.departamento_id} onMuda={(departamento_id) => muda({ departamento_id })} vazio="— nenhum —" opcoes={deps} /></Campo>
          <Campo rotulo="Categoria de impressão"><Escolha valor={form.categoria_impressao_id} onMuda={(categoria_impressao_id) => muda({ categoria_impressao_id })} vazio="— nenhuma —" opcoes={categorias} /></Campo>
          <Campo rotulo="Nível mais baixo" dica="Calculado ao aprovar as fichas"><input disabled value={form.nivel_baixo ?? 0} className={`${INPUT_CLASS} text-right`} /></Campo>
          {perfis.usa_numero_serie && <Campo rotulo="Controla número de série"><Toggle checked={!!Number(form.controla_serie)} onChange={(v) => muda({ controla_serie: v ? 1 : 0 })} /></Campo>}
          <Campo rotulo="Instruções" span={4}><textarea rows={4} maxLength={10000} value={form.instrucoes ?? ''} onChange={(e) => muda({ instrucoes: e.target.value })} className={INPUT_CLASS} /></Campo>
        </FormCrm>
        {aviso}
      </>
    );
  }

  const mostradas = !filtro ? linhas : linhas.filter((l) => (filtro === 'sem' ? !l.tipo_item : l.tipo_item === filtro));
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="itens"
        linhas={mostradas}
        carregando={carregando}
        chave={(r) => r.id!}
        onEditar={abrir}
        vazio={filtro === 'sem' ? 'Todos os produtos estão classificados.' : 'Nenhum produto encontrado.'}
        barraExtra={
          <select aria-label="Classificação" value={filtro} onChange={(e) => setFiltro(e.target.value)} className={INPUT_CLASS} style={{ width: 190 }}>
            <option value="">Todos os itens</option>
            <option value="sem">Sem classificação</option>
            {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        }
        colunas={[
          { key: 'sku', label: 'Código', largura: 120 },
          { key: 'nome', label: 'Produto', largura: 300 },
          { key: 'unidade', label: 'Un.', largura: 60 },
          { key: 'categoria', label: 'Categoria', largura: 150 },
          { key: 'tipo_item', label: 'Tipo do item', largura: 130, render: (r) => (r.tipo_item ? TIPOS[r.tipo_item] : <span className="text-amber-700 dark:text-amber-400">Sem classificação</span>) },
          { key: 'suprimento', label: 'Suprimento', largura: 110, render: (r) => SUPRIMENTOS[r.suprimento] ?? '' },
          { key: 'politica', label: 'Política', largura: 150, render: (r) => POLITICAS[r.politica] ?? '' },
          { key: 'baixa', label: 'Baixa', largura: 160, render: (r) => BAIXAS[r.baixa] ?? '' },
          { key: 'refugo_pct', label: 'Refugo (%)', alinhar: 'numero', largura: 90, render: (r) => (r.tipo_item ? qtd(r.refugo_pct) : '') },
          { key: 'nivel_baixo', label: 'Nível', alinhar: 'numero', largura: 70 },
        ]}
        acoes={(r) => (
          <>
            <BotaoAcao icone={Network} titulo="Onde é usado" rotulo="Usos" descricao="Fichas vigentes que usam este item" onClick={() => setUsos(r)} />
            <BotaoAcao icone={ExternalLink} titulo="Estoque" descricao="Abre os Produtos no erp-estoque" onClick={() => void abrirEstoque().catch((e) => setErro(e.message))} />
            {podeEditar ? <BotaoAcao icone={Pencil} titulo="Editar" descricao="Classifica o item" onClick={() => abrir(r)} /> : <BotaoAcao icone={Eye} titulo="Consultar" descricao="Abre o registro, sem alterar" onClick={() => abrir(r)} />}
          </>
        )}
      />
      {aviso}
    </div>
  );
}
