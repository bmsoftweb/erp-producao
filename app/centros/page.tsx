import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Cadastro, Escolha, Opcoes, semOpcao, Texto, type Registro, type Tela } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { NumberField } from '@/components/NumberField';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { moeda, qtd } from '@/lib/api';
import { capacidadePorDia, DIAS, mediaDosDias } from '@/lib/calendario';
import { useContexto } from '@/lib/contexto';

const TIPOS: Record<string, string> = { maquina: 'Máquina', celula: 'Célula', linha: 'Linha', bancada: 'Bancada', manual: 'Posto manual', externo: 'Externo (terceiro)' };

const agrupa = (tipo: string) => tipo === 'celula' || tipo === 'linha';

/** Capacidade de cada dia, pelo calendário do centro ou pelo padrão da filial */
const capacidade = (r: Registro, t: Tela) => {
  const cal = t.apoio.calendarios.find((c) => (r.calendario_id ? c.id === r.calendario_id : Number(c.padrao)));
  return capacidadePorDia(cal?.turnos ?? [], r.postos, r.eficiencia_pct);
};

const Fornecedor: React.FC<{ nome?: string; onMuda: (p: Registro) => void }> = ({ nome, onMuda }) => {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <CampoPesquisa obrigatorio texto={nome} vazio="Escolher o fornecedor…" onAbrir={() => setAberta(true)} />
      {aberta && <PesquisaCatalogo tipo="fornecedores" titulo="Fornecedor" onEscolher={(l) => (onMuda({ pessoa_id: l.id, pessoa: l.nome }), setAberta(false))} onFechar={() => setAberta(false)} />}
    </>
  );
};

/** Centros de trabalho da filial (pcp_centros_trabalho) */
export default function CentrosPage() {
  const { perfis, pode } = useContexto();
  return (
    <Cadastro
      id="centros"
      nome="Centro de trabalho"
      permissao="pcp.config"
      novo={{
        codigo: '', nome: '', tipo: 'maquina', departamento_id: null, pai_id: null, calendario_id: null, postos: 1, eficiencia_pct: 100, setup_padrao_min: 0,
        custo_hora_maquina: 0, custo_hora_mo: 0, taxa_ggf_hora: 0, pessoa_id: null, localizacao_id: null,
      }}
      apoio={['departamentos', 'calendarios', 'localizacoes']}
      vazio="Nenhum centro de trabalho cadastrado. Cadastre antes os departamentos e o calendário."
      aviso="some da escolha nos roteiros e operadores novos."
      barraExtra={() => pode('pcp.config') && (
        <button type="button" onClick={() => window.open('/imprimir-placas', '_blank')} className="h-9 flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold cursor-pointer border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800">
          <Printer className="w-3.5 h-3.5" /> Imprimir placas
        </button>
      )}
      colunas={(t) => [
        { key: 'codigo', label: 'Código', largura: 100 },
        { key: 'nome', label: 'Nome', largura: 240 },
        { key: 'tipo', label: 'Tipo', largura: 130, render: (r) => TIPOS[r.tipo] },
        { key: 'departamento', label: 'Departamento', largura: 170 },
        { key: 'pai', label: 'Célula ou linha', largura: 150 },
        { key: 'postos', label: 'Postos', alinhar: 'numero', largura: 70 },
        { key: 'eficiencia_pct', label: 'Eficiência (%)', alinhar: 'numero', largura: 110, render: (r) => moeda(r.eficiencia_pct) },
        { key: 'capacidade', label: 'Capacidade (h/dia)', alinhar: 'numero', largura: 140, render: (r) => moeda(mediaDosDias(capacidade(r, t))) },
        ...(perfis.usa_custos ? [{ key: 'custo', label: 'Custo-hora total', alinhar: 'numero' as const, largura: 130, render: (r: Registro) => moeda(Number(r.custo_hora_maquina) + Number(r.custo_hora_mo) + Number(r.taxa_ggf_hora)) }] : []),
        ...(perfis.usa_terceiros ? [{ key: 'pessoa', label: 'Fornecedor', largura: 200 }] : []),
      ]}
      campos={(f, muda, t) => {
        const horas = capacidade(f, t);
        return (
          <>
            <Campo rotulo="Código"><Texto foco obrigatorio max={20} valor={f.codigo} onMuda={(codigo) => muda({ codigo })} /></Campo>
            <Campo rotulo="Nome" span={2}><Texto obrigatorio max={80} valor={f.nome} onMuda={(nome) => muda({ nome })} /></Campo>
            <Campo rotulo="Tipo">
              <Opcoes
                valor={f.tipo}
                opcoes={semOpcao(TIPOS, 'externo', perfis.usa_terceiros, f.tipo)}
                onMuda={(tipo) => muda({ tipo, ...(agrupa(tipo) || tipo === 'externo' ? { pai_id: null } : {}), ...(tipo === 'externo' ? {} : { pessoa_id: null, pessoa: '' }) })}
              />
            </Campo>
            <Campo rotulo="Departamento" span={2}><Escolha obrigatorio valor={f.departamento_id} onMuda={(departamento_id) => muda({ departamento_id })} vazio="— escolher —" opcoes={t.apoio.departamentos} /></Campo>
            {f.tipo === 'externo' && <Campo rotulo="Fornecedor" span={2}><Fornecedor nome={f.pessoa} onMuda={muda} /></Campo>}
            {f.tipo !== 'externo' && !agrupa(f.tipo) && (
              <Campo rotulo="Célula ou linha" span={2} dica="Se esta máquina ou posto fica dentro de uma">
                <Escolha valor={f.pai_id} onMuda={(pai_id) => muda({ pai_id })} vazio="— nenhuma —" opcoes={t.linhas.filter((l) => agrupa(l.tipo) && l.id !== f.id)} />
              </Campo>
            )}
            <Campo rotulo="Calendário"><Escolha valor={f.calendario_id} onMuda={(calendario_id) => muda({ calendario_id })} vazio="— padrão da filial —" opcoes={t.apoio.calendarios} /></Campo>
            <Campo rotulo="Postos" dica="Quantos trabalham ao mesmo tempo"><NumberField required value={f.postos} onChange={(postos) => muda({ postos })} className={INPUT_CLASS} /></Campo>
            <Campo rotulo="Eficiência (%)"><NumberField required scale={2} value={f.eficiencia_pct} onChange={(eficiencia_pct) => muda({ eficiencia_pct })} className={INPUT_CLASS} /></Campo>
            <Campo rotulo="Setup padrão (min)"><NumberField scale={2} value={f.setup_padrao_min} onChange={(setup_padrao_min) => muda({ setup_padrao_min })} className={INPUT_CLASS} /></Campo>
            <Campo rotulo="Capacidade por dia" span={4} dica={t.apoio.calendarios.length ? 'Horas do calendário × postos × eficiência, sem contar as exceções' : 'Cadastre um calendário para ver a capacidade'}>
              <div className="flex flex-wrap gap-2">
                {DIAS.map((d, i) => (
                  <div key={d} className="px-3 py-1.5 rounded-lg bg-stone-50 dark:bg-stone-800/60 text-center min-w-[74px]">
                    <div className="text-[10px] text-stone-500 dark:text-stone-400">{d}</div>
                    <div className="text-xs font-semibold tabular-nums">{horas[i] ? `${qtd(horas[i].toFixed(2))} h` : '—'}</div>
                  </div>
                ))}
              </div>
            </Campo>
            {perfis.usa_custos && <Campo rotulo="Custo-hora da máquina"><NumberField scale={2} value={f.custo_hora_maquina} onChange={(custo_hora_maquina) => muda({ custo_hora_maquina })} className={INPUT_CLASS} /></Campo>}
            {perfis.usa_custos && <Campo rotulo="Custo-hora da mão de obra"><NumberField scale={2} value={f.custo_hora_mo} onChange={(custo_hora_mo) => muda({ custo_hora_mo })} className={INPUT_CLASS} /></Campo>}
            {perfis.usa_custos && <Campo rotulo="GGF por hora" dica="Gastos gerais de fabricação"><NumberField scale={2} value={f.taxa_ggf_hora} onChange={(taxa_ggf_hora) => muda({ taxa_ggf_hora })} className={INPUT_CLASS} /></Campo>}
            <Campo rotulo="Estoque de linha" dica="Localização do material junto ao centro">
              <Escolha valor={f.localizacao_id} onMuda={(localizacao_id) => muda({ localizacao_id })} vazio="— nenhum —" rotulo={(l) => (l.descricao ? `${l.codigo} — ${l.descricao}` : l.codigo)}
                opcoes={t.apoio.localizacoes.filter((l) => !['virtual', 'terceiros'].includes(l.tipo))} />
            </Campo>
          </>
        );
      }}
    />
  );
}
