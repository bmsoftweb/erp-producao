import React, { useState } from 'react';
import { ArrowLeft, Check, MapPin, PackageCheck, SkipForward } from 'lucide-react';
import { dataBr, qtd } from '@/lib/api';
import { mesmoLote, q4 } from '@/lib/estoque';
import { Botao, Leitura, nome, numero, Teclado, texto, Titulo, useLeitor, type Leitor } from './partes';

export const SITUACAO: Record<string, string> = { aberta: 'Aberta', em_separacao: 'Em separação', parcial: 'Entregue em parte', atendida: 'Entregue', cancelada: 'Cancelada' };
interface Separado { item_id: number; atendida: string; lote_id: number; localizacao_id: number; lote_lido: string | null; quantidade: number }

/** Separação guiada: um material por vez, localização → lote → quantidade. Só grava no fim, com tudo conferido */
const Separacao: React.FC<{ itens: any[]; leitor: Leitor; onVoltar: () => void; onEntregar: (entregas: Separado[]) => void }> = ({ itens, leitor, onVoltar, onEntregar }) => {
  const [i, setI] = useState(0);
  const [feitas, setFeitas] = useState<Separado[]>([]);
  const [local, setLocal] = useState<string | null>(null);
  const [escolhida, setEscolhida] = useState<{ l: any; lido: string | null } | null>(null);
  const item = itens[i];
  const doItem = (id: number) => q4(feitas.filter((f) => f.item_id === id).reduce((t, f) => t + f.quantidade, 0));
  const livre = (l: any) => q4(Number(l.disponivel) - feitas.filter((f) => f.lote_id === l.lote_id && f.localizacao_id === l.localizacao_id).reduce((t, f) => t + f.quantidade, 0));
  const falta = item ? q4(Number(item.falta) - doItem(item.id)) : 0;
  const lotes: any[] = item ? item.lotes.filter((l: any) => !Number(l.vencido) && livre(l) > 0) : [];
  const aqui = lotes.filter((l) => !local || l.localizacao === local);
  const proximo = () => (setI(i + 1), setLocal(null), setEscolhida(null));

  const ler = (c: string) => {
    if (!item || escolhida) return leitor.avisar('Termine a quantidade antes de ler outro código.');
    const lugar = lotes.filter((l) => mesmoLote(c, l.localizacao));
    const lidos = item.lotes.filter((l: any) => mesmoLote(c, l.numero_lote));
    if (lugar.length) {
      setLocal(lugar[0].localizacao);
      if (lugar.length === 1 && !item.exige_lote) setEscolhida({ l: lugar[0], lido: null });
      return leitor.leu();
    }
    if (!lidos.length) return leitor.avisar(`${c} não é localização nem lote deste material.`);
    if (lidos.every((l: any) => Number(l.vencido))) return leitor.avisar(`O lote ${c} está vencido. Não use.`);
    const serve = aqui.filter((l) => mesmoLote(c, l.numero_lote));
    if (!serve.length) return leitor.avisar(local ? `O lote ${c} não tem saldo em ${local}.` : `O lote ${c} não tem mais saldo.`);
    if (serve.length > 1) return leitor.avisar('Este lote está em mais de um lugar: leia antes a localização.');
    setEscolhida({ l: serve[0], lido: c });
    leitor.leu();
  };
  useLeitor(leitor, ler);

  if (!item) return (
    <>
      <Titulo>{feitas.length ? 'Confira e entregue' : 'Nada foi separado'}</Titulo>
      <div className="grid gap-3">
        {itens.map((x) => (
          <p key={x.id} className="rounded-2xl bg-stone-800 p-4">{nome(x)}<b className={`block text-2xl ${doItem(x.id) < Number(x.falta) ? 'text-amber-300' : 'text-lime-300'}`}>{qtd(doItem(x.id))} de {qtd(x.falta)} {x.unidade}</b></p>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Botao grande cor="verde" icone={PackageCheck} desligado={!feitas.length} onClick={() => onEntregar(feitas)}>Entregar</Botao>
        <Botao grande icone={ArrowLeft} onClick={() => { setFeitas([]); setLocal(null); setEscolhida(null); setI(0); }}>Separar de novo</Botao>
      </div>
      <Botao icone={ArrowLeft} onClick={onVoltar}>Sair sem entregar</Botao>
    </>
  );

  if (escolhida) {
    const maximo = Math.min(falta, livre(escolhida.l));
    return (
      <>
        <div className="text-center"><Titulo>Quanto você pegou?</Titulo><p className="mt-1">{nome(item)}</p><p className="text-stone-300">{escolhida.l.localizacao}{escolhida.l.numero_lote !== '0' ? ` • lote ${escolhida.l.numero_lote}` : ''}</p></div>
        <Teclado key={feitas.length} valor={texto(maximo)} tudo={maximo} unidade={item.unidade} onVoltar={() => setEscolhida(null)} onOk={(v) => {
          const [n, { l, lido }] = [numero(v), escolhida];
          if (!n) return leitor.avisar('Informe a quantidade.');
          if (n > livre(l)) return leitor.avisar(`Este lote só tem ${qtd(livre(l))} ${item.unidade}.`);
          if (n > falta) return leitor.avisar(`Passa do pedido: faltam ${qtd(falta)} ${item.unidade}.`);
          const ja = feitas.find((f) => f.item_id === item.id && f.lote_id === l.lote_id && f.localizacao_id === l.localizacao_id);
          setFeitas(ja ? feitas.map((f) => (f === ja ? { ...f, quantidade: q4(f.quantidade + n) } : f)) : [...feitas, { item_id: item.id, atendida: item.quantidade_atendida, lote_id: l.lote_id, localizacao_id: l.localizacao_id, lote_lido: lido, quantidade: n }]);
          if (n === falta) proximo();
          else (setEscolhida(null), setLocal(null));
        }} />
      </>
    );
  }

  return (
    <>
      <div>
        <p className="text-stone-300">Material {i + 1} de {itens.length}</p>
        <Titulo>{nome(item)}</Titulo>
        <p className="mt-1 text-3xl font-bold text-lime-300">Pegar {qtd(falta)} {item.unidade}</p>
      </div>
      {!lotes.length ? <p className="text-2xl font-bold text-amber-300">Sem saldo no almoxarifado.</p> : (
        <>
          <p className="text-2xl">{local ? `Em ${local}: ${item.exige_lote ? 'leia o lote' : 'leia o lote ou toque nele'}` : item.exige_lote ? 'Leia a localização e o lote' : 'Leia a localização ou toque no lote'}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {aqui.map((l, n) => (
              <button key={`${l.lote_id}-${l.localizacao_id}`} type="button" onClick={() => (item.exige_lote ? leitor.avisar('Este material só sai com o lote lido.') : setEscolhida({ l, lido: null }))}
                className={`min-h-20 rounded-2xl border-2 bg-stone-900 p-4 text-left active:bg-stone-700 cursor-pointer ${n ? 'border-stone-600' : 'border-lime-400'}`}>
                <span className="flex items-center gap-2 text-2xl font-bold"><MapPin className="w-7 h-7 shrink-0" />{l.localizacao}</span>
                <span className="block">{l.numero_lote !== '0' ? `Lote ${l.numero_lote} • ` : ''}{qtd(livre(l))} {item.unidade}{l.data_validade ? ` • vence ${dataBr(l.data_validade)}` : ''}</span>
              </button>
            ))}
          </div>
          <Leitura leitor={leitor} onLer={ler} />
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <Botao icone={ArrowLeft} onClick={onVoltar}>Sair sem entregar</Botao>
        {local && <Botao onClick={() => setLocal(null)}>Outra localização</Botao>}
        <Botao icone={SkipForward} onClick={proximo}>{doItem(item.id) ? 'Só isso deste' : 'Pular este'}</Botao>
      </div>
    </>
  );
};

/** Requisição lida no terminal: o almoxarife separa; os outros conferem o que foi entregue */
export const Requisicao: React.FC<{ r: any; leitor: Leitor; onVoltar: () => void; onSeparar: () => Promise<boolean>; onEntregar: (entregas: Separado[]) => Promise<boolean> }> = ({ r, leitor, onVoltar, onSeparar, onEntregar }) => {
  const [separando, setSeparando] = useState(false);
  if (separando && r.separa) return <Separacao itens={r.falta} leitor={leitor} onVoltar={() => setSeparando(false)} onEntregar={(l) => void onEntregar(l).then((ok) => ok && setSeparando(false))} />;
  return (
    <>
      <div>
        <Titulo>{r.tipo === 'devolucao' ? 'Devolução' : 'Requisição'} {r.numero} • {SITUACAO[r.status]}</Titulo>
        <p className="mt-1">{r.op ? `OP ${r.op} — ${r.produto}` : 'Avulsa'}</p>
        <p className="text-stone-300">{[r.almoxarifado, r.departamento && `para ${r.departamento}`, r.centro, r.quem && `pedida por ${r.quem}`].filter(Boolean).join(' • ')}</p>
      </div>
      <div className="grid gap-3">
        {r.itens.map((x: any) => (
          <p key={x.id} className={`rounded-2xl bg-stone-800 p-4 ${x.status === 'cancelado' ? 'opacity-50 line-through' : ''}`}>{nome(x)}
            <b className={`block text-2xl ${Number(x.quantidade_atendida) < Number(x.quantidade_solicitada) ? 'text-amber-300' : 'text-lime-300'}`}>{qtd(x.quantidade_atendida)} de {qtd(x.quantidade_solicitada)} {x.unidade} {r.tipo === 'devolucao' ? 'devolvidos' : 'entregues'}</b>
          </p>
        ))}
      </div>
      {r.separa && <div className="grid"><Botao grande cor="verde" icone={Check} onClick={() => void (r.status === 'aberta' ? onSeparar() : Promise.resolve(true)).then(setSeparando)}>Separar</Botao></div>}
      <Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao>
    </>
  );
};
