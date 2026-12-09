import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { api, moeda } from '@/lib/api';
import type { Apuracao } from '@/lib/custo';
import { ELEMENTOS } from '@/lib/ops';

const TH = 'py-2 font-semibold text-right';
const cor = (v: number) => (v > 0.004 ? 'text-red-600 dark:text-red-400' : v < -0.004 ? 'text-emerald-700 dark:text-emerald-400' : '');
export const Variacao: React.FC<{ v: number }> = ({ v }) => <span className={cor(v)}>{v > 0 ? '+' : ''}{moeda(v)}</span>;
export const PARTES = { material_preco: 'Material — preço', material_quantidade: 'Material — quantidade', eficiencia: 'Eficiência (horas)', outras: 'Taxas, terceiros e subprodutos' } as const;

/** Padrão × real por elemento; o real é o de até agora, ou o gravado no encerramento */
export const CustoReal: React.FC<{ op: number; status: string; unidade: string; podeEncerrar: boolean; onMudou: () => void }> = ({ op, status, unidade, podeEncerrar, onMudou }) => {
  const [a, setA] = useState<Apuracao | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/ops/${op}/custo-real`).then(setA).catch((e) => setErro(e.message)), [op, status]);
  if (!a) return erro ? <AvisoErro mensagem={erro} onFechar={() => setErro('')} /> : null;
  const sinal = (e: string, v: number) => (e === 'credito_subproduto' ? -v : v);
  const boa = a.fator ? `${moeda(a.fator * 100)}% do planejado` : 'nada pronto ainda';
  return (
    <div className="space-y-4">
      <table className="w-full max-w-4xl text-xs">
        <thead>
          <tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
            <th className="py-2 font-semibold">Elemento</th><th className={TH}>Padrão (R$)</th><th className={TH} title="Padrão na quantidade que ficou boa">Padrão do feito (R$)</th>
            <th className={TH}>Real (R$)</th><th className={TH}>Variação (R$)</th><th className={TH}>Horas padrão</th><th className={TH}>Horas reais</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {a.linhas.map((l) => (
            <tr key={l.elemento} className="border-b border-stone-100 dark:border-stone-800/60">
              <td className="py-1.5">{ELEMENTOS[l.elemento]}</td>
              <td className="py-1.5 text-right">{moeda(sinal(l.elemento, l.padrao))}</td>
              <td className="py-1.5 text-right">{moeda(sinal(l.elemento, l.previsto))}</td>
              <td className="py-1.5 text-right">{moeda(sinal(l.elemento, l.real))}</td>
              <td className="py-1.5 text-right"><Variacao v={sinal(l.elemento, l.real - l.previsto)} /></td>
              <td className="py-1.5 text-right">{l.horas_padrao != null ? moeda(l.horas_padrao) : ''}</td>
              <td className="py-1.5 text-right">{l.horas_real != null ? moeda(l.horas_real) : ''}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="py-2">Total</td><td className="py-2 text-right">{moeda(a.total.padrao)}</td><td className="py-2 text-right">{moeda(a.total.previsto)}</td>
            <td className="py-2 text-right">{moeda(a.total.real)}</td><td className="py-2 text-right"><Variacao v={a.variacoes.total} /></td><td /><td />
          </tr>
        </tbody>
      </table>
      <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs text-stone-600 dark:text-stone-400">
        <span>Feito: {boa}</span>
        <span>Custo real por {unidade}: <b className="tabular-nums">{a.unitario != null ? moeda(a.unitario) : '—'}</b></span>
        {(Object.keys(PARTES) as (keyof typeof PARTES)[]).map((k) => <span key={k}>{PARTES[k]}: <b className="tabular-nums"><Variacao v={a.variacoes[k]} /></b></span>)}
        <span title="Já está no material e nas horas: é a medida, pelo custo padrão da peça">Refugo apontado: <b className="tabular-nums">{moeda(a.refugo)}</b></span>
      </div>
      <p className="text-xs text-stone-500">
        {status === 'encerrada' ? 'Real gravado no encerramento. ' : 'Real até agora, pelo custo-hora atual dos operadores e centros. '}
        O produto entrou no estoque pelo custo padrão: a variação fica na ordem, sem mexer no custo médio.
      </p>
      {status === 'concluida' && podeEncerrar && (
        <button type="button" onClick={() => setConfirmar(true)} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer bg-blue-600 hover:bg-blue-700 text-white">
          <Lock className="w-4 h-4" /> Encerrar a ordem
        </button>
      )}
      {confirmar && (
        <ConfirmDialog titulo="Encerrar a ordem" tom="normal" confirmar="Encerrar" desistir="Voltar" onCancelar={() => setConfirmar(false)}
          mensagem={`O custo real (${moeda(a.total.real)}) fica gravado e a ordem não aceita mais apontamento, entrada, entrega nem estorno.`}
          onConfirmar={async () => (await api(`/api/ops/${op}/encerrar`, 'POST', {}), setConfirmar(false), onMudou())} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
};
