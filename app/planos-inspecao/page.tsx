import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Cadastro, Opcoes, Texto, type Registro } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { qtd } from '@/lib/api';

const TIPOS = { amostragem: 'Por amostragem', total: 'Total (100%)' };
const TIPOS_ITEM = { medida: 'Medida', atributo: 'Atributo', visual: 'Visual' };
const NOVO_ITEM = { caracteristica: '', tipo: 'medida', unidade: '', nominal: null, tolerancia_min: null, tolerancia_max: null, instrumento: '', critico: 0 };
const BOTAO = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer';
// Mesma planilha da ficha técnica (table.planilha + Grade de app/fichas/grades.tsx)
const TH = 'px-1.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 whitespace-nowrap text-left';
const TD = 'px-1.5 py-1';
const BOTAO_X = 'p-1 rounded cursor-pointer text-stone-400 hover:text-blue-600 disabled:opacity-25 disabled:cursor-default';

/** Amostra do plano, para a lista */
export const amostraDe = (p: Registro) =>
  p.tipo === 'total' ? 'Todas as peças' : p.amostra_qtd ? `${p.amostra_qtd} peça(s)` : p.amostra_pct ? `${qtd(p.amostra_pct)}% do lote` : '';

/** Faixa aceita da medida: "60 a 80 µm", "até 1,5 mm", "a partir de 2" */
export const faixaDe = (i: Registro) => {
  if (i.tipo !== 'medida') return '';
  const u = i.unidade ? ` ${i.unidade}` : '';
  const [a, b] = [i.tolerancia_min, i.tolerancia_max].map((v) => (v === null || v === undefined || v === '' ? null : qtd(v)));
  return a !== null && b !== null ? `${a} a ${b}${u}` : b !== null ? `até ${b}${u}` : a !== null ? `a partir de ${a}${u}` : '';
};

/** Características do plano: a ordem da tabela é a ordem da inspeção */
const Caracteristicas: React.FC<{ itens: Registro[]; onMuda: (l: Registro[]) => void }> = ({ itens, onMuda }) => {
  const [remover, setRemover] = useState<number | null>(null);
  const mudar = (i: number, parte: Registro) => onMuda(itens.map((x, n) => (n === i ? { ...x, ...parte } : x)));
  const mover = (i: number, d: number) => {
    const l = [...itens];
    [l[i], l[i + d]] = [l[i + d], l[i]];
    onMuda(l);
  };
  return (
    <div className="space-y-2">
      {itens.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
          <table className="planilha w-full text-xs">
            <thead>
              <tr>
                <th className={TH}>Característica</th><th className={TH}>Tipo</th><th className={TH}>Un.</th><th className={`${TH} !text-right`}>Nominal</th>
                <th className={`${TH} !text-right`}>Mínimo</th><th className={`${TH} !text-right`}>Máximo</th><th className={TH}>Instrumento</th><th className={`${TH} !text-center`}>Crítica</th>
                <th className={`${TH} !text-center w-px sticky right-0 bg-stone-50 dark:bg-stone-950`}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {itens.map((x, i) => {
                const medida = x.tipo === 'medida';
                const num = (campo: string) => medida && (
                  <NumberField scale={4} allowNegative value={x[campo]} onChange={(v) => mudar(i, { [campo]: v === '' ? null : v })} className={`${INPUT_CLASS} text-right`} />
                );
                return (
                  <tr key={x.k ?? x.id}>
                    <td className={`${TD} min-w-56`}><Texto obrigatorio foco={!x.id && !x.caracteristica} max={100} valor={x.caracteristica} onMuda={(caracteristica) => mudar(i, { caracteristica })} /></td>
                    <td className={`${TD} w-44`}><Opcoes valor={x.tipo} onMuda={(tipo) => mudar(i, { tipo })} opcoes={TIPOS_ITEM} /></td>
                    <td className={`${TD} w-20`}>{medida ? <Texto max={10} valor={x.unidade} onMuda={(unidade) => mudar(i, { unidade })} /> : null}</td>
                    <td className={`${TD} w-28`}>{num('nominal')}</td>
                    <td className={`${TD} w-28`}>{num('tolerancia_min')}</td>
                    <td className={`${TD} w-28`}>{num('tolerancia_max')}</td>
                    <td className={`${TD} w-44`}><Texto max={60} valor={x.instrumento} onMuda={(instrumento) => mudar(i, { instrumento })} /></td>
                    <td className={`${TD} w-20 text-center`}>
                      <span title="Crítica" data-dica-desc="Reprovada, a quantidade não segue para a etapa seguinte até a RNC decidir"><Toggle size="sm" label="" checked={!!Number(x.critico)} onChange={(critico) => mudar(i, { critico })} /></span>
                    </td>
                    <td className={`${TD} whitespace-nowrap sticky right-0 bg-white dark:bg-stone-900 text-center`}>
                      <button type="button" title="Subir" disabled={!i} onClick={() => mover(i, -1)} className={BOTAO_X}><ArrowUp className="w-4 h-4" /></button>
                      <button type="button" title="Descer" disabled={i === itens.length - 1} onClick={() => mover(i, 1)} className={BOTAO_X}><ArrowDown className="w-4 h-4" /></button>
                      <button type="button" title="Remover a característica" onClick={() => setRemover(i)} className={`${BOTAO_X} hover:!text-rose-600`}><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" onClick={() => onMuda([...itens, { ...NOVO_ITEM, k: `n${Date.now()}` }])} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Adicionar característica</button>
      {remover !== null && (
        <ConfirmDialog
          titulo="Remover característica"
          mensagem={`Remover “${itens[remover].caracteristica || 'sem descrição'}”? Só vale depois de Salvar. A que já foi medida em inspeções não sai do plano.`}
          confirmar="Remover"
          onConfirmar={() => (onMuda(itens.filter((_, n) => n !== remover)), setRemover(null))}
          onCancelar={() => setRemover(null)}
        />
      )}
    </div>
  );
};

/** Planos de inspeção do grupo (pcp_planos_inspecao): ligados às operações do roteiro na ficha técnica */
export default function PlanosInspecaoPage() {
  return (
    <Cadastro
      id="planos-inspecao"
      nome="Plano de inspeção"
      permissao="pcp.qualidade"
      novo={{ codigo: '', descricao: '', tipo: 'amostragem', amostra_qtd: null, amostra_pct: null, aceita_ate: 0, itens: [{ ...NOVO_ITEM, k: 'n0' }] }}
      vazio="Nenhum plano de inspeção cadastrado."
      aviso="some da escolha nos roteiros novos, e os que já o usam continuam com ele."
      colunas={() => [
        { key: 'codigo', label: 'Código', largura: 120 },
        { key: 'descricao', label: 'Descrição', largura: 320 },
        { key: 'tipo', label: 'Tipo', largura: 130, render: (r) => TIPOS[r.tipo as keyof typeof TIPOS] },
        { key: 'amostra', label: 'Amostra', largura: 140, render: amostraDe },
        { key: 'aceita_ate', label: 'Defeitos aceitos', alinhar: 'numero', largura: 120, render: (r) => (r.tipo === 'total' ? '' : r.aceita_ate) },
        { key: 'caracteristicas', label: 'Características', alinhar: 'numero', largura: 120, render: (r) => r.itens.length },
        { key: 'criticas', label: 'Críticas', alinhar: 'numero', largura: 90, render: (r) => r.itens.filter((i: Registro) => Number(i.critico)).length },
      ]}
      campos={(f, muda) => {
        const amostragem = f.tipo === 'amostragem';
        return (
          <>
            <Campo rotulo="Código"><Texto foco obrigatorio max={20} valor={f.codigo} onMuda={(codigo) => muda({ codigo })} /></Campo>
            <Campo rotulo="Descrição" span={3}><Texto obrigatorio max={100} valor={f.descricao} onMuda={(descricao) => muda({ descricao })} /></Campo>
            <Campo rotulo="Tipo"><Opcoes valor={f.tipo} onMuda={(tipo) => muda({ tipo })} opcoes={TIPOS} /></Campo>
            <Campo rotulo="Amostra (peças)" dica="Tamanho fixo da amostra; em branco, vale o %">
              <NumberField scale={0} disabled={!amostragem} value={amostragem ? f.amostra_qtd : ''} onChange={(v) => muda({ amostra_qtd: v === '' ? null : v, ...(Number(v) ? { amostra_pct: null } : {}) })} className={`${INPUT_CLASS} text-right`} />
            </Campo>
            <Campo rotulo="Amostra (% do lote)" dica="Arredondada para cima, no mínimo uma peça">
              <NumberField scale={2} disabled={!amostragem || !!Number(f.amostra_qtd)} value={amostragem && !Number(f.amostra_qtd) ? f.amostra_pct : ''} onChange={(v) => muda({ amostra_pct: v === '' ? null : v })} className={`${INPUT_CLASS} text-right`} />
            </Campo>
            <Campo rotulo="Defeitos aceitos" dica="Peças com defeito aceitas na amostra (Ac); acima disso, o lote é reprovado">
              <NumberField scale={0} disabled={!amostragem} value={amostragem ? f.aceita_ate : ''} onChange={(v) => muda({ aceita_ate: v || 0 })} className={`${INPUT_CLASS} text-right`} />
            </Campo>
            <Campo rotulo="Características" span={4} dica="Medida compara o valor lido com o mínimo e o máximo; atributo e visual são conforme ou não conforme.">
              <Caracteristicas itens={f.itens} onMuda={(itens) => muda({ itens })} />
            </Campo>
          </>
        );
      }}
    />
  );
}
