import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm, type ColunaLista } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api } from '@/lib/api';
import { useContexto, type Permissao } from '@/lib/contexto';

/** Linha de um cadastro, como vem da API (cada tela conhece as colunas da sua tabela) */
export type Registro = { id?: number } & Record<string, any>;

/** O que os campos e as colunas de cada tela recebem */
export interface Tela {
  linhas: Registro[];
  /** Listas de apoio pedidas em `apoio` (ex.: apoio.departamentos) */
  apoio: Record<string, Registro[]>;
  podeEditar: boolean;
  abrir: (r: Registro) => void;
  recarregar: () => Promise<void>;
}

interface Props {
  /** Rota da API (/api/<id>) e chave das preferências da lista e do formulário */
  id: string;
  /** Nome no singular, para o rodapé e a exclusão (ex.: "Operação") */
  nome: string;
  permissao: Permissao;
  novo: Registro;
  colunas: (t: Tela) => ColunaLista<Registro>[];
  /** Fragmento com os <Campo> do formulário (o Ativo entra sozinho no fim) */
  campos: (f: Registro, muda: (parte: Registro) => void, t: Tela) => React.ReactElement<{ children: React.ReactNode }>;
  /** Consequência da exclusão, depois da pergunta */
  aviso: string;
  vazio: string;
  apoio?: string[];
  /** Linhas na ordem da tela (ex.: árvore já achatada) */
  preparar?: (linhas: Registro[]) => Registro[];
  acoesExtras?: (r: Registro, t: Tela) => React.ReactNode;
  barraExtra?: (t: Tela) => React.ReactNode;
  /** Lista em árvore: sem ordenar, buscar nem paginar */
  arvore?: boolean;
}

/** Cadastro da fábrica: lista, formulário e exclusão (que só inativa). Sem a permissão, vira consulta */
export const Cadastro: React.FC<Props> = ({ id, nome, permissao, novo, colunas, campos, aviso, vazio, apoio: nomesApoio = [], preparar, acoesExtras, barraExtra, arvore }) => {
  const podeEditar = useContexto().pode(permissao);
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [apoio, setApoio] = useState<Record<string, Registro[]>>(() => Object.fromEntries(nomesApoio.map((n) => [n, []])));
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState<Registro | null>(null);

  const chaveApoio = nomesApoio.join(',');
  const recarregar = useCallback(async () => {
    const nomes = chaveApoio ? chaveApoio.split(',') : [];
    try {
      const [l, ...listas] = await Promise.all([id, ...nomes].map((n) => api<Registro[]>(`/api/${n}`)));
      setLinhas(l);
      setApoio(Object.fromEntries(nomes.map((n, i) => [n, listas[i]])));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [id, chaveApoio]);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const abrir = (r: Registro) => (setErro(''), setForm({ ...r }));
  const t: Tela = { linhas, apoio, podeEditar, abrir, recarregar };

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      await api(form.id ? `/api/${id}/${form.id}` : `/api/${id}`, form.id ? 'PATCH' : 'POST', form);
      setForm(null);
      await recarregar();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm id={id} onSubmit={salvar} onCancel={() => setForm(null)} saving={salvando} somenteLeitura={!podeEditar} rodape={form.id ? `${nome} #${form.id}` : 'Inclusão'}>
          {campos(form, (parte) => setForm((f) => f && { ...f, ...parte }), t).props.children}
          <Campo rotulo="Ativo">
            <Toggle checked={!!Number(form.ativo)} onChange={(v) => setForm((f) => f && { ...f, ativo: v })} />
          </Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id={id}
          linhas={preparar ? preparar(linhas) : linhas}
          carregando={carregando}
          chave={(r) => r.id!}
          onNovo={podeEditar ? () => abrir({ ativo: 1, ...novo }) : undefined}
          onEditar={abrir}
          vazio={vazio}
          ordenavel={!arvore}
          buscar={!arvore}
          paginar={!arvore}
          barraExtra={barraExtra?.(t)}
          colunas={[...colunas(t), { key: 'ativo', label: 'Ativo', alinhar: 'centro', largura: 70, render: (r) => (Number(r.ativo) ? 'Sim' : 'Não') }]}
          acoes={(r) =>
            podeEditar ? (
              <>
                {acoesExtras?.(r, t)}
                <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o registro para edição" onClick={() => abrir(r)} />
                {Number(r.ativo) ? <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Inativa o registro (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} /> : <Vazio icone={Trash2} titulo="Excluir" />}
              </>
            ) : (
              <BotaoAcao icone={Eye} titulo="Consultar" descricao="Abre o registro, sem alterar" onClick={() => abrir(r)} />
            )
          }
        />
      )}
      {excluir && (
        <ConfirmDialog
          titulo={`Excluir ${nome.toLowerCase()}`}
          mensagem={`Excluir “${excluir.nome ?? excluir.descricao}”? O registro fica inativo: ${aviso}`}
          confirmar="Excluir"
          tom="perigo"
          onConfirmar={async () => {
            await api(`/api/${id}/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await recarregar();
          }}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
};

/** Campo de texto de uma linha */
export const Texto: React.FC<{ valor: unknown; onMuda: (v: string) => void; max: number; obrigatorio?: boolean; foco?: boolean }> = ({ valor, onMuda, max, obrigatorio, foco }) => (
  <input autoFocus={foco} required={obrigatorio} maxLength={max} value={String(valor ?? '')} onFocus={(e) => e.target.select()} onChange={(e) => onMuda(e.target.value)} className={INPUT_CLASS} />
);

/** Escolha de um registro de outro cadastro: os ativos e o que já estava gravado */
export const Escolha: React.FC<{ valor: unknown; onMuda: (id: number | null) => void; opcoes: Registro[]; rotulo?: (r: Registro) => string; vazio: string; obrigatorio?: boolean }> = ({
  valor, onMuda, opcoes, rotulo = (r) => (r.codigo ? `${r.codigo} — ${r.nome}` : r.nome), vazio, obrigatorio,
}) => (
  <select required={obrigatorio} value={String(valor ?? '')} onChange={(e) => onMuda(Number(e.target.value) || null)} className={INPUT_CLASS}>
    <option value="">{vazio}</option>
    {opcoes.filter((o) => Number(o.ativo) || o.id === valor).map((o) => <option key={o.id} value={o.id}>{rotulo(o)}{Number(o.ativo) ? '' : ' (inativo)'}</option>)}
  </select>
);

/** Escolha numa lista fixa { valor: rótulo } */
export const Opcoes: React.FC<{ valor: string; onMuda: (v: string) => void; opcoes: Record<string, string> }> = ({ valor, onMuda, opcoes }) => (
  <select required value={valor} onChange={(e) => onMuda(e.target.value)} className={INPUT_CLASS}>
    {Object.entries(opcoes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
  </select>
);

/** Lista fixa sem a opção do perfil desligado, a não ser que ela já esteja gravada */
export const semOpcao = (opcoes: Record<string, string>, chave: string, ligado: boolean, atual: string): Record<string, string> =>
  ligado || atual === chave ? opcoes : Object.fromEntries(Object.entries(opcoes).filter(([k]) => k !== chave));
