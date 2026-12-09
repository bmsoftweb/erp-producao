import React, { useState } from 'react';
import { ArrowLeft, BadgeCheck, Plus, Trash2 } from 'lucide-react';
import { qtd } from '@/lib/api';
import { conforme, type ItemConta, type Leitura } from '@/lib/qualidade';
import { paraConta, pecaNova, previa, textoResultado } from '../inspecoes/page';
import { faixaDe } from '../planos-inspecao/page';
import { Botao, nome, numero, Teclado, texto, Titulo } from './partes';

/** Inspeção no terminal: cada peça é um cartão; a medida abre o teclado, o atributo alterna conforme / não conforme com um toque */
export const Inspecao: React.FC<{ d: any; onVoltar: () => void; onGravar: (corpo: Record<string, unknown>) => void }> = ({ d, onVoltar, onGravar }) => {
  const total = d.tipo === 'total';
  const itens: ItemConta[] = d.itens.map(paraConta);
  const [pecas, setPecas] = useState<Leitura[][]>(() => (total ? [] : Array.from({ length: Number(d.amostra) }, () => pecaNova(d.itens))));
  const [medir, setMedir] = useState<{ n: number; id: number } | null>(null);
  const [remover, setRemover] = useState<number | null>(null);
  const mudar = (n: number, id: number, l: Partial<Leitura>) => setPecas((p) => p.map((x, k) => (k === n ? x.map((y) => (y.plano_item_id === id ? { ...y, ...l } : y)) : x)));
  const j = previa(d, pecas);

  if (medir) {
    const i = d.itens.find((x: any) => x.id === medir.id);
    const l = pecas[medir.n].find((x) => x.plano_item_id === medir.id)!;
    return (
      <>
        <div className="text-center"><Titulo>Peça {medir.n + 1}: {i.caracteristica}</Titulo><p className="text-2xl text-stone-300">{faixaDe(i)}{i.instrumento ? ` • ${i.instrumento}` : ''}</p></div>
        <Teclado key={`${medir.n}-${medir.id}`} valor={l.valor === null || l.valor === undefined ? '' : texto(l.valor)} unidade={i.unidade ?? ''} onVoltar={() => setMedir(null)}
          onOk={(v) => {
            mudar(medir.n, medir.id, { valor: v === '' ? null : numero(v) });
            // Segue para a próxima medida sem valor, na mesma peça e depois nas seguintes
            const proxima = pecas.flatMap((p, n) => p.map((x) => ({ n, x }))).find(({ n, x }) => (n > medir.n || (n === medir.n && x.plano_item_id !== medir.id && itens.findIndex((y) => y.id === x.plano_item_id) > itens.findIndex((y) => y.id === medir.id)))
              && itens.find((y) => y.id === x.plano_item_id)!.tipo === 'medida' && (x.valor === null || x.valor === undefined));
            setMedir(proxima ? { n: proxima.n, id: proxima.x.plano_item_id } : null);
          }} />
      </>
    );
  }
  if (remover !== null) return (
    <>
      <Titulo>Tirar a peça {remover + 1} da lista de defeituosas?</Titulo>
      <div className="grid grid-cols-2 gap-3"><Botao icone={ArrowLeft} onClick={() => setRemover(null)}>Voltar</Botao><Botao cor="ambar" icone={Trash2} onClick={() => { setPecas((p) => p.filter((_, k) => k !== remover)); setRemover(null); }}>Tirar</Botao></div>
    </>
  );

  return (
    <>
      <div>
        <Titulo>Inspeção {d.numero} • OP {d.op}</Titulo>
        <p className="text-xl">{nome(d)}</p>
        <p className="text-xl text-stone-300">Operação {d.sequencia} — {d.operacao} • lote de {qtd(d.lote_tamanho)} {d.unidade} • {total ? 'inspeção total: lance só as peças com defeito' : `amostra de ${qtd(d.amostra)} peça(s), aceita até ${d.aceita_ate} com defeito`}</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {pecas.map((p, n) => (
          <div key={n} className="rounded-2xl border-2 border-stone-600 bg-stone-900 p-4 space-y-3">
            <div className="flex items-center justify-between"><b className="text-2xl">Peça {n + 1}</b>{total && <button type="button" aria-label="Tirar a peça" onClick={() => setRemover(n)} className="p-3 rounded-xl text-stone-300 active:bg-stone-700 cursor-pointer"><Trash2 className="w-7 h-7" /></button>}</div>
            {p.map((l) => {
              const it = itens.find((x) => x.id === l.plano_item_id)!;
              const i = d.itens.find((x: any) => x.id === it.id);
              const lida = it.tipo !== 'medida' || (l.valor !== null && l.valor !== undefined);
              const ruim = lida && !conforme(it, l);
              return (
                <button key={it.id} type="button" onClick={() => (it.tipo === 'medida' ? setMedir({ n, id: it.id }) : mudar(n, it.id, { conforme: l.conforme === false }))}
                  className={`w-full min-h-16 flex items-center justify-between gap-3 rounded-xl border-2 px-4 text-left text-xl cursor-pointer ${ruim ? 'border-rose-400 bg-rose-950 text-rose-200' : lida ? 'border-lime-500 bg-stone-800' : 'border-stone-500 bg-stone-800'}`}>
                  <span>{i.caracteristica}{i.critico ? ' *' : ''}<span className="block text-base text-stone-400">{it.tipo === 'medida' ? faixaDe(i) : 'toque para trocar'}</span></span>
                  <b className="text-2xl tabular-nums">{it.tipo === 'medida' ? (lida ? `${qtd(l.valor)}${i.unidade ? ` ${i.unidade}` : ''}` : 'medir') : l.conforme === false ? 'Não conforme' : 'Conforme'}</b>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {total && <Botao icone={Plus} desligado={pecas.length >= Math.ceil(Number(d.lote_tamanho))} onClick={() => setPecas((p) => [...p, pecaNova(d.itens)])}>Peça com defeito</Botao>}
      {d.itens.some((i: any) => i.critico) && <p className="text-stone-300">* Característica crítica: um defeito nela reprova o lote.</p>}
      <p className={`text-2xl font-bold ${!j ? 'text-stone-400' : j.resultado === 'reprovado' ? 'text-rose-300' : 'text-lime-300'}`}>{j ? textoResultado(d, j) : 'Meça todas as peças para ver o resultado.'}</p>
      <div className="grid grid-cols-2 gap-3">
        <Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao>
        <Botao cor="verde" icone={BadgeCheck} desligado={!j} onClick={() => onGravar({ lote: Number(d.lote_tamanho), pecas })}>Registrar</Botao>
      </div>
    </>
  );
};
