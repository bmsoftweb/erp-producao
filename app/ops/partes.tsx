import React from 'react';
import { ListaCrm, type ColunaLista } from '@/components/ListaCrm';
import type { Registro } from '@/components/Cadastro';
import { moeda } from '@/lib/api';
import { COR_SITUACAO, ELEMENTOS, nomeSituacao } from '@/lib/ops';

export const Situacao: React.FC<{ s: string }> = ({ s }) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR_SITUACAO[s]}`}>{nomeSituacao(s)}</span>;

/** Lista só de leitura dentro da tela da ordem */
export const Grade: React.FC<{ id: string; linhas: Registro[]; chave: string; colunas: ColunaLista<Registro>[]; vazio: string; detalhe?: (r: Registro) => React.ReactNode; onEditar?: (r: Registro) => void }> = ({ id, linhas, chave, colunas, vazio, detalhe, onEditar }) => (
  <ListaCrm id={id} linhas={linhas} chave={(r) => r[chave]} colunas={colunas} vazio={vazio} detalhe={detalhe} onEditar={onEditar} buscar={false} paginar={false} className="max-h-[60vh]" />
);

export const comVariante = (r: Registro) => (r.variante ? `${r.produto} — ${r.variante}` : r.produto);

/** Custo padrão por elemento; o crédito dos subprodutos abate */
export const CustoPadrao: React.FC<{ valores: { elemento: string; valor: number; horas?: number | null }[]; quantidade: number; unidade: string }> = ({ valores, quantidade, unidade }) => {
  const total = valores.reduce((t, v) => t + (v.elemento === 'credito_subproduto' ? -v.valor : v.valor), 0);
  return (
    <table className="w-full max-w-xl text-xs">
      <thead>
        <tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
          <th className="py-2 font-semibold">Elemento</th><th className="py-2 font-semibold text-right">Horas</th><th className="py-2 font-semibold text-right">Custo padrão (R$)</th><th className="py-2 font-semibold text-right">Por {unidade} (R$)</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {valores.map((v) => (
          <tr key={v.elemento} className="border-b border-stone-100 dark:border-stone-800/60">
            <td className="py-1.5">{ELEMENTOS[v.elemento]}</td>
            <td className="py-1.5 text-right">{v.horas != null ? moeda(v.horas) : ''}</td>
            <td className="py-1.5 text-right">{v.elemento === 'credito_subproduto' && v.valor ? '−' : ''}{moeda(v.valor)}</td>
            <td className="py-1.5 text-right">{moeda(v.valor / (quantidade || 1))}</td>
          </tr>
        ))}
        <tr className="font-semibold"><td className="py-2">Total</td><td /><td className="py-2 text-right">{moeda(total)}</td><td className="py-2 text-right">{moeda(total / (quantidade || 1))}</td></tr>
      </tbody>
    </table>
  );
};
