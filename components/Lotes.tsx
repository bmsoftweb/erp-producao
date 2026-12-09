import React, { useState } from 'react';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { dataBr, qtd } from '@/lib/api';
import { mesmoLote, q4, sugerir } from '@/lib/estoque';

const TH = 'py-1.5 px-2 font-semibold';
const soma = (i: Registro) => q4(i.lotes.reduce((s: number, l: Registro) => s + Number(l.quantidade || 0), 0));

/** Já sugere o lote que vence antes; o item que exige lote espera a leitura */
export const comSugestao = (i: Registro, quantidade: number): Registro => {
  const s = i.exige_lote ? [] : sugerir(i.lotes, quantidade);
  return { ...i, lotes: i.lotes.map((x: Registro, j: number) => ({ ...x, quantidade: s[j] || '', lote_lido: null })) };
};

interface Props {
  /** Material com `lotes`; `falta` vazio = não há quanto falta */
  i: Registro;
  verbo: string;
  coluna: string;
  semSaldo: string;
  foco?: boolean;
  /** Pode passar do que falta (não fica vermelho) */
  livre?: boolean;
  direita?: React.ReactNode;
  onMuda: (lotes: Registro[]) => void;
  onErro: (m: string) => void;
}

/** Lotes de um material que sai: entrega da requisição e remessa a terceiros */
export const LotesDoMaterial: React.FC<Props> = ({ i, verbo, coluna, semSaldo, foco, livre, direita, onMuda, onErro }) => {
  const [lendo, setLendo] = useState('');
  const total = soma(i);
  const temFalta = i.falta !== undefined;
  const ler = () => {
    const lido = lendo.trim();
    if (!lido) return;
    const achados = i.lotes.filter((l: Registro) => mesmoLote(lido, l.numero_lote));
    if (!achados.length) return onErro(`${i.sku} ${i.produto}: o lote ${lido} não é deste material ou não tem saldo.`);
    if (achados.some((l: Registro) => Number(l.vencido))) return onErro(`${i.sku} ${i.produto}: o lote ${lido} está vencido.`);
    onErro('');
    setLendo('');
    const novas = achados.filter((l: Registro) => !l.lote_lido);
    const s = sugerir(novas, Math.max(0, q4(Number(i.falta ?? 0) - total)));
    onMuda(i.lotes.map((l: Registro) => (novas.includes(l) ? { ...l, lote_lido: lido, quantidade: s[novas.indexOf(l)] || '' } : l)));
  };
  return (
    <section className="max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xs font-bold text-stone-800 dark:text-stone-100">{i.sku} — {i.produto}{i.variante ? ` — ${i.variante}` : ''}</h3>
        <div className="flex items-center gap-3">
          <span className={`text-xs tabular-nums ${temFalta && !livre && total > Number(i.falta) ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-stone-500 dark:text-stone-400'}`}>{verbo} {qtd(total)}{temFalta ? ` de ${qtd(i.falta)}` : ''} {i.unidade}</span>
          {direita}
        </div>
      </div>
      {i.exige_lote && i.lotes.length > 0 && (
        <div className="mt-2 w-64">
          <input autoFocus={foco} aria-label={`Lote de ${i.produto}`} placeholder="Leia ou digite o lote e tecle Enter" value={lendo} onFocus={(e) => e.target.select()} onBlur={ler}
            onChange={(e) => setLendo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), ler())} className={INPUT_CLASS} />
        </div>
      )}
      {i.lotes.length ? (
        <table className="planilha solta mt-1 w-full text-xs">
          <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
            <th className={TH}>Lote</th><th className={`${TH} text-center w-44`}>Validade</th><th className={`${TH} w-40`}>Localização</th><th className={`${TH} text-right w-32`}>Disponível</th><th className={`${TH} text-right w-40`}>{coluna}</th>
          </tr></thead>
          <tbody>
            {i.lotes.map((l: Registro) => (
              <tr key={`${l.lote_id}-${l.localizacao_id}`} className="border-b border-stone-100 dark:border-stone-800/60">
                <td className="px-2 py-1.5">{l.numero_lote}</td>
                <td className={`px-2 text-center ${Number(l.vencido) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}`}>{dataBr(l.data_validade)}{Number(l.vencido) ? ' (vencido)' : ''}</td>
                <td className="px-2">{l.localizacao}</td>
                <td className="px-2 text-right tabular-nums">{qtd(l.disponivel)}</td>
                <td className="px-2"><NumberField scale={4} disabled={!!Number(l.vencido) || (i.exige_lote && !l.lote_lido)} value={l.quantidade} onChange={(quantidade) => onMuda(i.lotes.map((y: Registro) => (y === l ? { ...y, quantidade } : y)))} className={INPUT_CLASS} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{semSaldo}</p>}
    </section>
  );
};
