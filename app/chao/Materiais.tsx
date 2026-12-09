import React, { useState } from 'react';
import { ArrowLeft, PackagePlus } from 'lucide-react';
import { qtd } from '@/lib/api';
import { q4 } from '@/lib/estoque';
import { Botao, nome, numero, Teclado, texto, Titulo } from './partes';

/** Materiais da operação: o que é baixado ao apontar e o que a OF pede ao almoxarifado, já com o que falta pedir */
export const Materiais: React.FC<{ d: any; podePedir: boolean; onVoltar: () => void; onPedir: (itens: unknown[]) => void }> = ({ d, podePedir, onVoltar, onPedir }) => {
  const { baixa, pedidos } = d.materiais;
  const [q, setQ] = useState<Record<number, number>>(() => Object.fromEntries(pedidos.map((m: any) => [m.id, Number(m.falta)])));
  const [motivo, setMotivo] = useState<Record<number, number>>({});
  const [passo, setPasso] = useState<{ m: any; campo: 'quantidade' | 'motivo' } | null>(null);
  const acima = (m: any, n = q[m.id]) => n > 0 && q4(Number(m.pedido) + n) > Number(m.limite);

  if (passo?.campo === 'quantidade') return (
    <>
      <div className="text-center"><Titulo>Pedir quanto?</Titulo><p className="mt-1">{nome(passo.m)}</p></div>
      <Teclado valor={texto(q[passo.m.id])} tudo={Number(passo.m.falta)} unidade={passo.m.unidade} onVoltar={() => setPasso(null)} onOk={(v) => {
        setQ({ ...q, [passo.m.id]: numero(v) });
        setPasso(acima(passo.m, numero(v)) ? { m: passo.m, campo: 'motivo' } : null);
      }} />
    </>
  );
  if (passo) {
    const motivos = d.motivos.filter((m: any) => m.tipo === 'consumo');
    return (
      <>
        <Titulo>Passa do previsto. Por quê?</Titulo>
        <div className="grid gap-3 sm:grid-cols-2">{motivos.map((m: any) => <Botao key={m.id} cor="ambar" onClick={() => { setMotivo({ ...motivo, [passo.m.id]: m.id }); setPasso(null); }}>{m.descricao}</Botao>)}</div>
        {!motivos.length && <p>Nenhum motivo de consumo cadastrado. Avise o escritório (Fábrica › Motivos).</p>}
        <Botao icone={ArrowLeft} onClick={() => setPasso({ ...passo, campo: 'quantidade' })}>Voltar</Botao>
      </>
    );
  }

  const pedir = pedidos.filter((m: any) => q[m.id] > 0);
  return (
    <>
      {baixa.length > 0 && (
        <>
          <Titulo>Baixa ao apontar</Titulo>
          <div className="grid gap-3">{baixa.map((m: any) => <p key={m.id} className="rounded-2xl bg-stone-800 p-4">{nome(m)}<span className="block text-stone-300">Previsto {qtd(m.previsto)} {m.unidade} • já baixado {qtd(m.saiu)}{m.exige_lote ? ' • leia o lote ao concluir' : ''}</span></p>)}</div>
        </>
      )}
      {pedidos.length > 0 && (
        <>
          <Titulo>Do almoxarifado</Titulo>
          <div className="grid gap-3">
            {pedidos.map((m: any) => (
              <button key={m.id} type="button" disabled={!podePedir} onClick={() => setPasso({ m, campo: 'quantidade' })} className="min-h-20 rounded-2xl border-2 border-stone-500 bg-stone-900 p-4 text-left enabled:active:bg-stone-700 enabled:cursor-pointer">
                {nome(m)}<span className="block text-stone-300">Previsto {qtd(m.previsto)} {m.unidade} • pedido {qtd(m.pedido)} • entregue {qtd(m.entregue)}</span>
                {podePedir && <b className={`block text-2xl ${q[m.id] ? 'text-lime-300' : 'text-stone-300'}`}>{q[m.id] ? `Pedir ${qtd(q[m.id])} ${m.unidade}` : 'Toque para pedir mais'}{acima(m) ? ` (${d.motivos.find((x: any) => x.id === motivo[m.id])?.descricao ?? 'falta o motivo'})` : ''}</b>}
              </button>
            ))}
          </div>
          {podePedir && <div className="grid"><Botao grande cor="verde" icone={PackagePlus} desligado={!pedir.length || pedir.some((m: any) => acima(m) && !motivo[m.id])} onClick={() => onPedir(pedir.map((m: any) => ({ op_material_id: m.id, quantidade: q[m.id], motivo_id: motivo[m.id] ?? null, pedido: m.pedido })))}>Pedir ao almoxarifado</Botao></div>}
        </>
      )}
      {!baixa.length && !pedidos.length && <Titulo>Esta operação não usa material</Titulo>}
      <Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao>
    </>
  );
};
