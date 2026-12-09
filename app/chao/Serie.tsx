import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { dataBr } from '@/lib/api';
import { situacaoSerie } from '@/lib/ops';
import { Botao, Leitura, nome, Titulo, useLeitor, type Leitor } from './partes';

/** Série lida: o que foi montado nela e quem fez. Com ela aberta, ler a série ou o lote de um componente anota na unidade */
export const Serie: React.FC<{ s: any; leitor: Leitor; onAnotar: (codigo: string) => void; onVoltar: () => void }> = ({ s, leitor, onAnotar, onVoltar }) => {
  const anota = ['reservado', 'produzido'].includes(s.status);
  const ler = (c: string) => (anota ? onAnotar(c) : leitor.avisar('Esta unidade não recebe mais componentes. Toque em Voltar para ler outra coisa.'));
  useLeitor(leitor, ler);
  const linha = 'rounded-2xl bg-stone-800 p-4';
  return (
    <>
      <div>
        <Titulo>Série {s.numero_serie}</Titulo>
        <p className="mt-1">{nome(s)}</p>
        <p className="text-stone-300">{[situacaoSerie(s), `OP ${s.op}`, `revisão ${s.revisao}`, s.produzido_em && `produzida em ${dataBr(s.produzido_em)}`, s.nota].filter(Boolean).join(' • ')}</p>
      </div>
      <Titulo>Montado nesta unidade</Titulo>
      {s.componentes.map((x: any) => <p key={x.id} className={linha}>{nome(x)}<b className="block">{x.numero_serie ? `Série ${x.numero_serie}` : `Lote ${x.numero_lote}`}</b></p>)}
      {!s.componentes.length && <p className="text-stone-300">Nada anotado.</p>}
      {s.status !== 'sucateado' && s.faltam.map((m: any) => <p key={m.sku} className="rounded-2xl border-2 border-amber-300 p-4 text-amber-300">Falta ler a série de {m.falta} × {m.sku} — {m.produto}</p>)}
      {anota && <><p>Leia a série ou o lote do componente para anotar nesta unidade.</p><Leitura leitor={leitor} onLer={ler} /></>}
      {s.operacoes.length > 0 && <Titulo>Quem fez</Titulo>}
      {s.operacoes.map((o: any, i: number) => <p key={i} className={linha}><b>{o.operacao}</b><span className="block text-stone-300">{[o.pessoas, o.ate && o.ate !== o.de ? `${o.de} a ${o.ate}` : o.de].filter(Boolean).join(' • ')}</span></p>)}
      <div className="flex"><Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao></div>
    </>
  );
};
