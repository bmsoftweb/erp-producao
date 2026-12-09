import React, { useState } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import { qtd } from '@/lib/api';
import { mesmoLote, q4 } from '@/lib/estoque';
import { Botao, Leitura, nome as nomeDe, numero, Teclado, texto, Titulo, useLeitor, type Leitor } from './partes';

interface Linha { variante_id: number | null; nome: string; saldo: number; boa: number; refugo: number; motivo_id: number | null }

/** Quantas boas, quanto refugo e por quê; na grade, uma variante de cada vez. No fim: sair, continuar ou terminar com menos */
export const Concluir: React.FC<{ d: any; meus: any[]; leitor: Leitor; onVoltar: () => void; onGravar: (corpo: Record<string, unknown>, confirmar: (m: string) => void) => void }> = ({ d, meus, leitor, onVoltar, onGravar }) => {
  const grade = d.variantes.length > 0;
  const [linhas, setLinhas] = useState<Linha[]>(() =>
    (grade ? d.variantes : [{ variante_id: null, saldo: d.saldo }]).map((v: any) => ({ variante_id: v.variante_id, nome: v.variante ?? '', saldo: Number(v.saldo), boa: 0, refugo: 0, motivo_id: null })));
  const [passo, setPasso] = useState<{ i: number; campo: 'boa' | 'refugo' | 'motivo' } | null>(grade ? null : { i: 0, campo: 'boa' });
  const [acima, setAcima] = useState<{ corpo: Record<string, unknown>; texto: string } | null>(null);
  /** Lotes de material lidos: saem primeiro, e são os únicos que servem ao material que exige lote */
  const [lotes, setLotes] = useState<string[]>([]);
  const ler = (c: string) => {
    const achados = d.materiais.baixa.flatMap((m: any) => m.lotes.filter((l: any) => mesmoLote(c, l.numero)));
    if (!achados.length) return leitor.avisar(`${c} não é lote de material desta operação, ou não tem saldo.`);
    if (achados.some((l: any) => l.vencido)) return leitor.avisar(`O lote ${c} está vencido. Não use.`);
    if (!lotes.some((x) => mesmoLote(x, c))) setLotes([...lotes, achados[0].numero]);
    leitor.leu();
  };
  useLeitor(leitor, ler);
  const muda = (i: number, p: Partial<Linha>) => setLinhas((l) => l.map((x, k) => (k === i ? { ...x, ...p } : x)));

  if (passo) {
    const { i, campo } = passo;
    const l = linhas[i];
    const nome = l.nome ? `${l.nome}: ` : '';
    if (campo === 'motivo') {
      const motivos = d.motivos.filter((m: any) => m.tipo === 'refugo');
      return (
        <>
          <Titulo>{nome}motivo do refugo</Titulo>
          <div className="grid gap-3 sm:grid-cols-2">{motivos.map((m: any) => <Botao key={m.id} cor="ambar" onClick={() => { muda(i, { motivo_id: m.id }); setPasso(null); }}>{m.descricao}</Botao>)}</div>
          {!motivos.length && <p>Nenhum motivo de refugo cadastrado. Avise o escritório (Fábrica › Motivos).</p>}
          <Botao icone={ArrowLeft} onClick={() => setPasso({ i, campo: 'refugo' })}>Voltar</Botao>
        </>
      );
    }
    return (
      <>
        <div className="text-center"><Titulo>{nome}{campo === 'boa' ? 'quantas boas?' : 'quantas de refugo?'}</Titulo></div>
        <Teclado key={`${i}${campo}`} valor={texto(l[campo])} unidade={d.unidade} tudo={campo === 'boa' ? l.saldo : 0}
          onVoltar={() => (campo === 'refugo' ? setPasso({ i, campo: 'boa' }) : grade ? setPasso(null) : onVoltar())}
          onOk={(v) => {
            const n = numero(v);
            muda(i, campo === 'boa' ? { boa: n } : { refugo: n, motivo_id: null });
            setPasso(campo === 'boa' ? { i, campo: 'refugo' } : n ? { i, campo: 'motivo' } : null);
          }} />
      </>
    );
  }

  const total = q4(linhas.reduce((t, l) => t + l.boa + l.refugo, 0));
  const incompleta = linhas.some((l) => l.refugo && !l.motivo_id);
  const externa = d.tipo === 'externa';
  const gravar = (extra: object) => {
    const corpo = { linhas: linhas.filter((l) => l.boa || l.refugo).map(({ variante_id, boa, refugo, motivo_id }) => ({ variante_id, boa, refugo, motivo_id })), visto: meus.at(-1)?.id ?? 0, feito: d.feito, lotes, ...extra };
    onGravar(corpo, (t) => setAcima({ corpo, texto: t }));
  };
  const boas = linhas.some((l) => l.boa > 0);
  const semLote = d.materiais.baixa.filter((m: any) => m.exige_lote && !m.lotes.some((l: any) => lotes.some((x) => mesmoLote(x, l.numero))));
  if (acima) return (
    <>
      <Titulo>{acima.texto}</Titulo>
      <p className="text-2xl">Está certo mesmo assim?</p>
      <div className="flex flex-wrap gap-3">
        <Botao icone={ArrowLeft} onClick={() => setAcima(null)}>Não, corrigir</Botao>
        <Botao cor="ambar" icone={Check} onClick={() => onGravar({ ...acima.corpo, acima: true }, () => {})}>Sim, gravar</Botao>
      </div>
    </>
  );
  return (
    <>
      <Titulo>{grade ? 'Toque na variante para informar' : 'Confira e grave'}</Titulo>
      <div className="grid gap-3">
        {linhas.map((l, i) => (
          <button key={i} type="button" onClick={() => setPasso({ i, campo: 'boa' })} className="min-h-20 rounded-2xl border-2 border-stone-500 bg-stone-900 p-4 text-left active:bg-stone-700 cursor-pointer">
            {l.nome && <span className="block text-2xl font-bold">{l.nome} <span className="text-xl font-normal text-stone-300">para fazer: {qtd(l.saldo)}</span></span>}
            <span className="text-2xl"><b className="text-lime-300">{qtd(l.boa)}</b> boas • <b className="text-amber-300">{qtd(l.refugo)}</b> de refugo{l.refugo > 0 && ` (${d.motivos.find((m: any) => m.id === l.motivo_id)?.descricao ?? 'falta o motivo'})`}</span>
          </button>
        ))}
      </div>
      {boas && d.materiais.baixa.some((m: any) => m.lotes.some((l: any) => l.numero !== '0')) && (
        <div className="space-y-3 rounded-2xl border-2 border-stone-600 p-4">
          <p className="font-bold">Lote do material usado</p>
          {semLote.length > 0 && <p className="text-amber-300">Leia o lote de {semLote.map(nomeDe).join(', ')}. Sem ele, a baixa fica para o escritório.</p>}
          <div className="flex flex-wrap gap-3">{lotes.map((x) => <Botao key={x} icone={X} onClick={() => setLotes(lotes.filter((y) => y !== x))}>{x}</Botao>)}</div>
          <Leitura leitor={leitor} onLer={ler} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Botao grande cor="verde" icone={Check} desligado={incompleta || (externa && !total)} onClick={() => gravar({})}>{externa ? 'Gravar' : total ? 'Gravar e sair' : 'Sair sem quantidade'}</Botao>
        {!externa && total > 0 && meus.some((a) => a.tipo_tempo === 'producao') && <Botao grande cor="azul" desligado={incompleta} onClick={() => gravar({ continuar: true })}>Gravar e continuar</Botao>}
        {d.sem_espera && total < Number(d.saldo) && (total > 0 || !externa) && <Botao cor="ambar" desligado={incompleta} onClick={() => gravar({ encerrar: true })}>Terminar a operação com menos</Botao>}
      </div>
      <Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao>
    </>
  );
};
