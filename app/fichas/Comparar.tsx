import React, { useEffect, useState } from 'react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS, ResumoRegistro, SecaoCrm, TelaCheia } from '@/components/FormCrm';
import { api, qtd } from '@/lib/api';
import { SITUACOES } from './TelaFicha';
import type { DadosFicha, Linha } from './grades';

/** Duas revisões lado a lado: o que entrou, o que saiu e o que mudou */

interface Lado { nome: string; valor: string; resto: string }
interface Par { chave: string; a?: Lado; b?: Lado }

/** Junta as linhas das duas revisões pela chave; a repetida (mesmo produto em duas linhas) casa pela ordem */
function juntar(a: Linha[], b: Linha[], chave: (l: Linha) => string, lado: (l: Linha, x: 'a' | 'b') => Lado): Par[] {
  const m = new Map<string, Par>();
  for (const [x, linhas] of [['a', a], ['b', b]] as const) {
    const vezes = new Map<string, number>();
    for (const l of linhas) {
      const n = (vezes.get(chave(l)) ?? 0) + 1;
      vezes.set(chave(l), n);
      const k = `${chave(l)}#${n}`;
      m.set(k, { ...m.get(k), chave: k, [x]: lado(l, x) });
    }
  }
  return [...m.values()];
}

const COR = {
  incluido: ['Incluído', 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'],
  excluido: ['Excluído', 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'],
  valor: ['', 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'],
  outro: ['Outros campos alterados', 'bg-amber-50/50 dark:bg-amber-950/20'],
  igual: ['', ''],
} as const;

const Quadro: React.FC<{ pares: Par[]; rotulos: [string, string]; valor: string; alterado: string }> = ({ pares, rotulos, valor, alterado }) => {
  const td = 'px-2 py-1.5';
  return (
    <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
      <table className="w-full text-xs">
        <thead className="bg-stone-50 dark:bg-stone-950 text-[10px] uppercase tracking-wider text-stone-500">
          <tr>{rotulos.map((r) => <React.Fragment key={r}><th className={`${td} text-left`}>{r}</th><th className={`${td} text-right`}>{valor}</th></React.Fragment>)}<th className={`${td} text-left`}>Diferença</th></tr>
        </thead>
        <tbody>
          {pares.map(({ chave, a, b }) => {
            const tipo = !a ? 'incluido' : !b ? 'excluido' : a.valor !== b.valor ? 'valor' : a.resto !== b.resto ? 'outro' : 'igual';
            return (
              <tr key={chave} className={`border-t border-stone-100 dark:border-stone-800 ${COR[tipo][1]}`}>
                {[a, b].map((x, i) => <React.Fragment key={i}><td className={`${td} ${i ? 'border-l border-stone-200 dark:border-stone-700' : ''}`}>{x?.nome ?? '—'}</td><td className={`${td} text-right tabular-nums`}>{x?.valor}</td></React.Fragment>)}
                <td className={`${td} font-semibold`}>{tipo === 'valor' ? alterado : COR[tipo][0]}</td>
              </tr>
            );
          })}
          {!pares.length && <tr><td colSpan={5} className="p-6 text-center text-stone-400">Nada a comparar.</td></tr>}
        </tbody>
      </table>
    </div>
  );
};

/** `fichas`: as revisões do mesmo produto e variante, da mais nova para a mais antiga */
export const Comparar: React.FC<{ fichas: Registro[]; inicial: number; onVoltar: () => void }> = ({ fichas, inicial, onVoltar }) => {
  const i = fichas.findIndex((f) => f.id === inicial);
  const [ids, setIds] = useState<[number, number]>(fichas[i + 1] ? [fichas[i + 1].id!, inicial] : [inicial, fichas[i - 1].id!]);
  const [dados, setDados] = useState<[DadosFicha, DadosFicha] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    Promise.all(ids.map((x) => api<DadosFicha>(`/api/fichas/${x}`))).then((l) => vivo && setDados(l as [DadosFicha, DadosFicha])).catch((e) => vivo && setErro(e.message));
    return () => void (vivo = false);
  }, [ids]);

  const rotulo = (f: Registro) => `Revisão ${f.revisao} (${SITUACOES[f.status]})`;
  const resto = (l: Linha, campos: string[]) => JSON.stringify(campos.map((c) => (l[c] === null || l[c] === '' ? null : l[c])));
  const de = (x: 'a' | 'b') => dados![x === 'a' ? 0 : 1];
  const operacaoDe = (l: Linha, x: 'a' | 'b') => de(x).operacoes.find((o) => o.k === l.operacao_k)?.sequencia;
  const rotulos = dados?.map(({ ficha }) => `Revisão ${ficha.revisao} • base ${qtd(ficha.quantidade_base)}`) as [string, string];

  return (
    <TelaCheia larga onVoltar={onVoltar} rodape="Comparação de revisões">
      <ResumoRegistro titulo="Comparar revisões" nome={`${fichas[0].produto}${fichas[0].variante ? ` — ${fichas[0].variante}` : ''}`} sku={fichas[0].sku} />
      <div className="grid grid-cols-2 gap-4 max-w-2xl">
        {ids.map((id, n) => (
          <select key={n} aria-label={n ? 'Revisão da direita' : 'Revisão da esquerda'} value={id} onChange={(e) => setIds(n ? [ids[0], Number(e.target.value)] : [Number(e.target.value), ids[1]])} className={INPUT_CLASS}>
            {fichas.map((f) => <option key={f.id} value={f.id}>{rotulo(f)}</option>)}
          </select>
        ))}
      </div>
      {dados && (
        <>
          <SecaoCrm titulo="Componentes">
            <Quadro rotulos={rotulos} valor="Quantidade" alterado="Quantidade alterada"
              pares={juntar(dados[0].itens, dados[1].itens, (l) => `${l.produto_id}|${l.variante_id ?? 0}`, (l, x) => {
                const p = de(x).produtos[l.produto_id];
                const v = p.variantes.find((y: any) => y.id === l.variante_id)?.nome;
                const regras = l.regras.map((r: any) => [r.variante_pai_id, r.atributo_valor_id, r.acao, r.percentual, r.quantidade, r.componente_variante_id]);
                return {
                  nome: `${p.sku} — ${p.nome}${v ? ` — ${v}` : ''}`, valor: `${qtd(l.quantidade)} ${p.unidade}`,
                  resto: resto(l, ['regra_variante', 'subficha_id', 'consumo', 'pecas', 'comprimento', 'largura', 'altura', 'perda_pct', 'departamento_id', 'baixa', 'fantasma', 'opcional', 'grupo_alternativo', 'observacao']) + JSON.stringify(regras) + operacaoDe(l, x),
                };
              })} />
          </SecaoCrm>
          <SecaoCrm titulo="Roteiro">
            <Quadro rotulos={rotulos} valor="Setup + tempo unit. (min)" alterado="Tempo alterado"
              pares={juntar(dados[0].operacoes, dados[1].operacoes, (l) => String(l.sequencia), (l) => ({
                nome: `${l.sequencia} — ${l.descricao}`, valor: l.tipo === 'externa' ? 'externa' : `${qtd(l.setup_min)} + ${qtd(l.tempo_unitario_min)}`,
                resto: resto(l, ['etapa', 'operacao_id', 'descricao', 'tipo', 'departamento_id', 'centro_trabalho_id', 'fornecedor_id', 'servico_produto_id', 'unidades_por_ciclo', 'tempo_espera_min', 'operadores', 'custo_externo_unit', 'lead_time_externo_dias', 'inspecao', 'plano_inspecao_id', 'instrucoes']),
              }))} />
          </SecaoCrm>
        </>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </TelaCheia>
  );
};
