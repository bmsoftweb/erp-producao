import { useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderPlus } from 'lucide-react';
import { Cadastro, Escolha, Texto, type Registro } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';

const NIVEIS = ['setor', 'grupo', 'subgrupo'];
const NOME_NIVEL: Record<string, string> = { setor: 'Setor', grupo: 'Grupo', subgrupo: 'Subgrupo' };
const NOVO = { pai_id: null, codigo: '', nome: '', centro_custo: '', responsavel_id: null, ordem_impressao: 0 };

/** Ids do registro e de tudo o que está dentro dele (não podem ser o pai dele) */
const ramo = (linhas: Registro[], id?: number): number[] => (id ? [id, ...linhas.filter((l) => l.pai_id === id).flatMap((l) => ramo(linhas, l.id))] : []);

/** Departamentos da filial em árvore: setor → grupo → subgrupo (pcp_departamentos) */
export default function DepartamentosPage() {
  const [fechados, setFechados] = useState<Set<number>>(new Set());
  const alternar = (id: number) => setFechados((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  const achatar = (linhas: Registro[]): Registro[] => {
    const descer = (pai: number | null): Registro[] =>
      linhas.filter((l) => (l.pai_id ?? null) === pai).flatMap((l) => [l, ...(fechados.has(l.id!) ? [] : descer(l.id!))]);
    return descer(null);
  };

  const celula = (r: Registro, linhas: Registro[]) => {
    const filhos = linhas.filter((l) => l.pai_id === r.id).length;
    const fechado = fechados.has(r.id!);
    return (
      <div className="flex items-center gap-2" style={{ paddingLeft: NIVEIS.indexOf(r.nivel) * 28 }}>
        {filhos ? (
          <button type="button" onClick={(e) => (e.stopPropagation(), alternar(r.id!))} title={fechado ? 'Expandir' : 'Recolher'} className="p-0.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded cursor-pointer">
            {fechado ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
        ) : <div className="w-[18px]" />}
        <span className={r.pai_id ? 'text-stone-600 dark:text-stone-300' : 'font-semibold'}>{r.nome}</span>
        {filhos > 0 && fechado && <span className="px-1.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 text-[9px] font-bold">{filhos}</span>}
      </div>
    );
  };

  return (
    <Cadastro
      id="departamentos"
      nome="Departamento"
      permissao="pcp.config"
      novo={NOVO}
      apoio={['usuarios']}
      arvore
      preparar={achatar}
      vazio="Nenhum departamento cadastrado. Comece pelos setores (ex.: Corte, Montagem, Pintura)."
      aviso="some da escolha nos centros e operadores novos."
      barraExtra={({ linhas }) => {
        const pais = linhas.filter((l) => linhas.some((f) => f.pai_id === l.id)).map((l) => l.id!);
        const recolhido = fechados.size > 0;
        return pais.length ? (
          <button type="button" onClick={() => setFechados(new Set(recolhido ? [] : pais))} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap">
            {recolhido ? <ChevronsUpDown className="w-3.5 h-3.5" /> : <ChevronsDownUp className="w-3.5 h-3.5" />} {recolhido ? 'Expandir tudo' : 'Recolher tudo'}
          </button>
        ) : null;
      }}
      acoesExtras={(r, t) =>
        r.nivel !== 'subgrupo' && Number(r.ativo)
          ? <BotaoAcao icone={FolderPlus} titulo="Novo dentro deste" descricao={r.nivel === 'setor' ? 'Inclui um grupo neste setor' : 'Inclui um subgrupo neste grupo'} onClick={() => t.abrir({ ...NOVO, ativo: 1, pai_id: r.id })} />
          : <Vazio icone={FolderPlus} titulo="Novo dentro deste" rotulo="Novo" />
      }
      colunas={({ linhas }) => [
        { key: 'nome', label: 'Nome', largura: 320, render: (r) => celula(r, linhas) },
        { key: 'codigo', label: 'Código', largura: 110 },
        { key: 'nivel', label: 'Nível', largura: 100, render: (r) => NOME_NIVEL[r.nivel] },
        { key: 'centro_custo', label: 'Centro de custo', largura: 130 },
        { key: 'responsavel', label: 'Responsável', largura: 180 },
        { key: 'ordem_impressao', label: 'Ordem de impressão', alinhar: 'numero', largura: 140 },
      ]}
      campos={(f, muda, { linhas, apoio }) => {
        const proibidos = ramo(linhas, f.id);
        const pai = linhas.find((l) => l.id === f.pai_id);
        return (
          <>
            <Campo rotulo="Código"><Texto foco obrigatorio max={20} valor={f.codigo} onMuda={(codigo) => muda({ codigo })} /></Campo>
            <Campo rotulo="Nome" span={2}><Texto obrigatorio max={80} valor={f.nome} onMuda={(nome) => muda({ nome })} /></Campo>
            <Campo rotulo="Nível" dica="Vem da posição na árvore">
              <input disabled value={NOME_NIVEL[NIVEIS[pai ? NIVEIS.indexOf(pai.nivel) + 1 : 0]]} className={INPUT_CLASS} />
            </Campo>
            <Campo rotulo="Dentro de" span={2}>
              <Escolha valor={f.pai_id} onMuda={(pai_id) => muda({ pai_id })} vazio="— nenhum (é um setor) —" opcoes={linhas.filter((l) => l.nivel !== 'subgrupo' && !proibidos.includes(l.id!))} />
            </Campo>
            <Campo rotulo="Responsável"><Escolha valor={f.responsavel_id} onMuda={(responsavel_id) => muda({ responsavel_id })} vazio="— nenhum —" opcoes={apoio.usuarios} /></Campo>
            <Campo rotulo="Centro de custo"><Texto max={30} valor={f.centro_custo} onMuda={(centro_custo) => muda({ centro_custo })} /></Campo>
            <Campo rotulo="Ordem de impressão" dica="Ordem das OFs e relatórios por departamento">
              <NumberField value={f.ordem_impressao} onChange={(ordem_impressao) => muda({ ordem_impressao })} className={INPUT_CLASS} />
            </Campo>
          </>
        );
      }}
    />
  );
}
