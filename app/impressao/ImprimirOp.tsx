import React, { useState } from 'react';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { Toggle } from '@/components/Toggle';
import { dataBr, qtd } from '@/lib/api';
import { BAIXAS } from '@/lib/itens';
import { horas } from '@/lib/ops';
import { Barras, nomeDe, Papel, Qr, useOrdem } from './partes';

const DOCS = { op: 'OP', ofs: 'OFs por setor', processo: 'Folha de processo' } as const;
/** O número da ordem no rodapé identifica as páginas de continuação */
const pagina = (op: number) => `@page { size: A4 portrait; margin: 10mm 10mm 14mm; @bottom-left { content: 'OP ${Number(op)}'; font: 8pt sans-serif } @bottom-right { content: 'Página ' counter(page) ' de ' counter(pages); font: 8pt sans-serif } }`;
const INSPECAO: Record<string, string> = { amostragem: 'por amostragem', total: 'de todas as peças' };
const TH = 'py-1 pr-2 font-bold';
const TD = 'py-1 pr-2 align-top';

/** Soma as linhas do mesmo material */
function somar(l: Registro[]): Registro[] {
  const m = new Map<string, Registro>();
  for (const x of l) {
    const k = `${x.produto_id}|${x.variante_id ?? 0}`;
    const a = m.get(k);
    m.set(k, a ? { ...a, quantidade_prevista: Number(a.quantidade_prevista) + Number(x.quantidade_prevista) } : x);
  }
  return [...m.values()];
}

const medidas = (m: Registro) => {
  const lados = [m.comprimento, m.largura, m.altura].filter((x) => Number(x)).map(qtd).join(' × ');
  return [Number(m.pecas) && `${qtd(m.pecas)} peça(s) por unidade`, lados && `medidas ${lados}`, m.observacao].filter(Boolean).join(' • ');
};

/** Materiais agrupados pela categoria de impressão do item (a lista já vem nessa ordem) */
const Materiais: React.FC<{ linhas: Registro[]; comOperacao?: boolean }> = ({ linhas, comOperacao }) => {
  const categorias = [...new Set(linhas.map((m) => m.categoria ?? null))];
  return (
    <table className="w-full border-collapse">
      <thead><tr className="border-b text-left">
        {comOperacao && <th className={`${TH} w-12`}>Oper.</th>}<th className={`${TH} w-28`}>Código</th><th className={TH}>Material</th><th className={`${TH} w-24`}>Baixa</th><th className={`${TH} w-28 text-right`}>Quantidade</th><th className={`${TH} w-24 text-center`}>Conferido</th>
      </tr></thead>
      {categorias.map((c) => (
        <tbody key={c ?? ''}>
          {categorias.length > 1 && <tr><td colSpan={6} className="pt-2 font-bold uppercase text-[9px]">{c ?? 'Outros'}</td></tr>}
          {linhas.filter((m) => (m.categoria ?? null) === c).map((m) => (
            <tr key={m.id} className="border-b !border-stone-400 break-inside-avoid">
              {comOperacao && <td className={TD}>{m.operacao}</td>}<td className={`${TD} font-mono`}>{m.sku}</td>
              <td className={TD}>{nomeDe(m)}{comOperacao && medidas(m) && <div className="text-[9px]">{medidas(m)}</div>}</td>
              <td className={TD}>{BAIXAS[m.baixa]}</td><td className={`${TD} text-right font-bold`}>{qtd(m.quantidade_prevista)} {m.unidade}</td><td className={TD}><div className="mx-auto w-4 h-4 border" /></td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
};

/** Documentos A4 da ordem: cada folha escolhida começa em página nova. Sem custo: vai para o chão de fábrica */
export default function ImprimirOp() {
  const { id, d, erro } = useOrdem('OP');
  const [docs, setDocs] = useState({ op: true, ofs: true, processo: false });
  const [setor, setSetor] = useState('');
  if (!d) return <Papel aba="folhas" pagina="" erro={erro} carregando />;

  const op = d.op;
  /** Setor = raiz da árvore de departamentos; a ordem é a de impressão do cadastro */
  const raiz = (dep: number | null): number => {
    const pai = d.departamentos.find((x: Registro) => x.id === dep)?.pai_id;
    return pai ? raiz(pai) : dep ?? 0;
  };
  const usados = new Set<number>([...d.operacoes, ...d.materiais, ...d.ofs.filter((f: Registro) => !d.operacoes.some((o: Registro) => o.of_id === f.id))].map((x: Registro) => raiz(x.departamento_id)));
  const setores: { id: number; nome: string }[] = [...d.departamentos.filter((x: Registro) => usados.has(x.id!)), ...(usados.has(0) ? [{ id: 0, nome: 'Sem setor' }] : [])];
  const escolhidos = setores.filter((s) => !setor || s.id === Number(setor));
  const doSetor = (l: Registro[], s: number) => l.filter((x) => raiz(x.departamento_id) === s);
  const subsetor = (dep: number | null) => (dep && raiz(dep) !== dep ? d.departamentos.find((x: Registro) => x.id === dep)?.nome : null);

  const Cabeca: React.FC<{ titulo: string; numero: string; codigo: string | null; children?: React.ReactNode }> = ({ titulo, numero, codigo, children }) => (
    <header className="flex items-start justify-between gap-4 pb-2 border-b-2">
      <div className="min-w-0">
        <p className="text-[10px]">{op.empresa}</p>
        <h1 className="text-lg font-bold uppercase leading-tight">{titulo}</h1>
        <p className="text-3xl font-bold leading-tight">{numero}</p>
        {children}
      </div>
      <div className="flex items-center gap-2 shrink-0"><Barras codigo={codigo} largura={50} altura={13} texto="text-[10px]" /><Qr codigo={codigo} mm={27} /></div>
    </header>
  );
  const Dado: React.FC<{ n: string; v: React.ReactNode }> = ({ n, v }) => (v ? <div className="min-w-0"><p className="text-[9px] uppercase">{n}</p><p className="font-bold">{v}</p></div> : null);
  const grade = d.linhas.length > 1 && (
    <table className="mt-2 border-collapse"><tbody>
      <tr>{d.linhas.map((l: Registro) => <th key={l.variante_id} className="border px-2 py-0.5 text-[10px]">{l.variante}</th>)}<th className="border px-2 py-0.5 text-[10px]">Total</th></tr>
      <tr>{d.linhas.map((l: Registro) => <td key={l.variante_id} className="border px-2 py-0.5 text-center font-bold text-sm">{qtd(l.quantidade_planejada)}</td>)}<td className="border px-2 py-0.5 text-center font-bold text-sm">{qtd(op.quantidade_planejada)}</td></tr>
      {d.linhas.some((l: Registro) => l.lote) && <tr>{d.linhas.map((l: Registro) => <td key={l.variante_id} className="border px-2 py-0.5 text-center font-mono text-[9px]">{l.lote?.numero_lote}</td>)}<td className="border px-2 py-0.5 text-[9px]">Lote</td></tr>}
    </tbody></table>
  );
  const prazos = [op.inicio_previsto && `início ${dataBr(op.inicio_previsto)}`, op.entrega_prevista && `entrega ${dataBr(op.entrega_prevista)}`, `prioridade ${op.prioridade}`].filter(Boolean).join(' • ');

  const folhas: React.ReactNode[] = [];
  if (docs.op) folhas.push(
    <React.Fragment key="op">
      <Cabeca titulo="Ordem de produção" numero={`OP ${op.numero}`} codigo={op.codigo}>{op.op_pai && <p>Filha da OP {op.op_pai}</p>}</Cabeca>
      <div className="py-2 border-b">
        <p className="text-base font-bold">{op.sku} — {nomeDe(op)}</p>
        <div className="mt-1 grid grid-cols-4 gap-x-4 gap-y-1">
          <Dado n="Quantidade" v={`${qtd(op.quantidade_planejada)} ${op.unidade}`} /><Dado n="Ficha" v={`Revisão ${op.revisao}`} /><Dado n="Lote" v={d.linhas.length === 1 && d.linhas[0].lote?.numero_lote} /><Dado n="Prioridade" v={op.prioridade} />
          <Dado n="Emissão" v={dataBr(op.data_emissao)} /><Dado n="Início previsto" v={dataBr(op.inicio_previsto)} /><Dado n="Entrega prevista" v={dataBr(op.entrega_prevista)} /><Dado n="Destino" v={op.destino} />
        </div>
        <div className="mt-1"><Dado n="Cliente" v={op.cliente ?? (op.pedidos ? 'Vários' : 'Para estoque')} /></div>
        {op.pedidos && <div className="mt-1"><Dado n="Pedidos" v={op.pedidos} /></div>}
        {grade}
        {op.observacoes && <p className="mt-2 whitespace-pre-line"><b>Observações:</b> {op.observacoes}</p>}
      </div>
      <h2 className="mt-3 font-bold uppercase">Ordens de fabricação</h2>
      <table className="w-full border-collapse">
        <thead><tr className="border-b text-left"><th className={`${TH} w-10`}>OF</th><th className={`${TH} w-28`}>Código</th><th className={TH}>Item</th><th className={`${TH} w-36`}>Setores</th><th className={`${TH} w-24 text-right`}>Quantidade</th><th className={`${TH} w-16 text-right`}>Horas</th><th className={`${TH} w-16`}>Alimenta</th></tr></thead>
        <tbody>{d.ofs.map((f: Registro) => {
          const ops = d.operacoes.filter((o: Registro) => o.of_id === f.id);
          return (
            <tr key={f.id} className="border-b !border-stone-400 break-inside-avoid">
              <td className={`${TD} font-bold`}>{f.sequencia}</td><td className={`${TD} font-mono`}>{f.sku}</td><td className={TD} style={{ paddingLeft: f.nivel * 10 }}>{nomeDe(f)}{Number(f.terceirizada) ? ' (terceirizada)' : ''}</td>
              <td className={TD}>{setores.filter((s) => (ops.length ? doSetor(ops, s.id).length : raiz(f.departamento_id) === s.id)).map((s) => s.nome).join(', ')}</td><td className={`${TD} text-right`}>{qtd(f.quantidade)} {f.unidade}</td>
              <td className={`${TD} text-right`}>{horas(ops.reduce((t: number, o: Registro) => t + Number(o.tempo_previsto_min), 0))}</td><td className={TD}>{f.alimenta ? `OF ${f.alimenta}` : ''}</td>
            </tr>
          );
        })}</tbody>
      </table>
      {setores.filter((s) => doSetor(d.materiais, s.id).length).map((s) => (
        <section key={s.id} className="mt-3"><h2 className="font-bold uppercase break-after-avoid">Materiais — {s.nome}</h2><Materiais linhas={somar(doSetor(d.materiais, s.id))} /></section>
      ))}
      {d.filhas.length > 0 && <p className="mt-3"><b>Subconjuntos feitos em outras ordens:</b> {d.filhas.map((f: Registro) => `OP ${f.numero} (${f.sku} ${f.produto}, ${qtd(f.quantidade_planejada)} ${f.unidade})`).join('; ')}</p>}
    </React.Fragment>,
  );

  if (docs.ofs) for (const s of escolhidos) for (const f of d.ofs) {
    const todas = d.operacoes.filter((o: Registro) => o.of_id === f.id);
    const ops = doSetor(todas, s.id);
    const mats = doSetor(d.materiais.filter((m: Registro) => m.of_id === f.id), s.id);
    if (!ops.length && !mats.length && (todas.length || raiz(f.departamento_id) !== s.id)) continue;
    folhas.push(
      <React.Fragment key={`of${s.id}-${f.id}`}>
        <Cabeca titulo={`Ordem de fabricação — ${s.nome}`} numero={`OP ${op.numero} / OF ${f.sequencia}`} codigo={f.codigo} />
        <div className="py-2 border-b">
          <p className="text-base font-bold">{f.sku} — {nomeDe(f)}</p>
          <p><b className="text-sm">{qtd(f.quantidade)} {f.unidade}</b> • {f.revisao != null && `revisão ${f.revisao} • `}{prazos}{f.alimenta ? ` • alimenta a OF ${f.alimenta}` : ''}</p>
          {f.nivel > 0 && <p>Para {op.sku} — {nomeDe(op)}</p>}
          {f.nivel === 0 && grade}
        </div>
        {ops.map((o) => (
          <section key={o.id} className="py-2 border-b break-inside-avoid">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold">{o.sequencia} — {o.descricao}</p>
                <p>{[subsetor(o.departamento_id), o.onde].filter(Boolean).join(' • ')}</p>
                <p>{qtd(o.quantidade_prevista)} {f.unidade}{o.tipo === 'externa' ? ' • serviço externo' : ` • preparação ${horas(o.setup_previsto_min)} • total ${horas(o.tempo_previsto_min)}`}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0"><Barras codigo={o.codigo} largura={52} altura={10} /><Qr codigo={o.codigo} mm={17} /></div>
            </div>
            <table className="mt-1 w-full border-collapse table-fixed text-[9px]"><tbody>
              <tr>{['Data', 'Operador', 'Início', 'Fim', 'Boas', 'Refugo', 'Motivo'].map((x) => <td key={x} className="border px-1">{x}</td>)}</tr>
              {[0, 1].map((n) => <tr key={n}>{[0, 1, 2, 3, 4, 5, 6].map((x) => <td key={x} className="border h-[7mm]" />)}</tr>)}
            </tbody></table>
          </section>
        ))}
        {mats.length > 0 && <section className="mt-3"><h2 className="font-bold uppercase break-after-avoid">Materiais do setor</h2><Materiais linhas={mats} comOperacao /></section>}
      </React.Fragment>,
    );
  }

  if (docs.processo) for (const f of d.ofs) {
    const ops = d.operacoes.filter((o: Registro) => o.of_id === f.id && escolhidos.some((s) => raiz(o.departamento_id) === s.id));
    if (!ops.length) continue;
    const Anexos: React.FC<{ l: Registro[] }> = ({ l }) => (
      <>{l.map((a) => {
        const imagem = /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(a.url);
        return imagem
          ? <figure key={a.id} className="mt-2 break-inside-avoid"><img src={a.url} alt={a.descricao ?? ''} className="max-w-full max-h-[150mm] object-contain" /><figcaption className="text-[9px]">{a.descricao}</figcaption></figure>
          : <p key={a.id} className="mt-1">Anexo para imprimir à parte: <a href={a.url} target="_blank" rel="noreferrer" className="underline">{a.descricao || a.url}</a></p>;
      })}</>
    );
    folhas.push(
      <React.Fragment key={`fp${f.id}`}>
        <Cabeca titulo="Folha de processo" numero={`OP ${op.numero} / OF ${f.sequencia}`} codigo={f.codigo} />
        <div className="py-2 border-b">
          <p className="text-base font-bold">{f.sku} — {nomeDe(f)}</p>
          <p><b className="text-sm">{qtd(f.quantidade)} {f.unidade}</b> • revisão {f.revisao}</p>
          {f.instrucoes && <p className="mt-1 whitespace-pre-line">{f.instrucoes}</p>}
          <Anexos l={d.anexos.filter((a: Registro) => !a.operacao_id && a.ficha_id === f.ficha_id)} />
        </div>
        {ops.map((o: Registro) => (
          <section key={o.id} className="py-2 border-b">
            <div className="flex items-start justify-between gap-3 break-inside-avoid">
              <div className="min-w-0">
                <p className="text-sm font-bold">{o.sequencia} — {o.descricao}</p>
                <p>{[setores.find((s) => s.id === raiz(o.departamento_id))?.nome, subsetor(o.departamento_id), o.onde].filter(Boolean).join(' • ')}</p>
                <p>{o.tipo === 'externa' ? 'Serviço externo' : [`preparação ${horas(o.setup_previsto_min)}`, `total ${horas(o.tempo_previsto_min)}`, Number(o.operadores) > 1 && `${qtd(o.operadores)} operadores`, Number(o.tempo_espera_min) > 0 && `espera ${horas(o.tempo_espera_min)} depois`].filter(Boolean).join(' • ')}</p>
                {d.usa_qualidade && INSPECAO[o.inspecao] && <p className="font-bold">Inspeção {INSPECAO[o.inspecao]}</p>}
              </div>
              <Qr codigo={o.codigo} mm={17} />
            </div>
            {o.instrucoes && <p className="mt-1 whitespace-pre-line text-[12px]">{o.instrucoes}</p>}
            <Anexos l={d.anexos.filter((a: Registro) => a.operacao_id && a.operacao_id === o.ficha_operacao_id)} />
          </section>
        ))}
      </React.Fragment>,
    );
  }

  return (
    <Papel id={id} aba="folhas" pagina={pagina(op.numero)} erro={erro} carregando={false} vazio={folhas.length ? undefined : 'Nada para imprimir: ligue um dos documentos acima.'} opcoes={
      <>
        {(Object.keys(DOCS) as (keyof typeof DOCS)[]).map((k) => <Toggle key={k} label={DOCS[k]} checked={docs[k]} onChange={(v) => setDocs({ ...docs, [k]: v })} />)}
        {setores.length > 1 && (docs.ofs || docs.processo) && (
          <select aria-label="Setor" value={setor} onChange={(e) => setSetor(e.target.value)} className={INPUT_CLASS} style={{ width: 180 }}>
            <option value="">Todos os setores</option>
            {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
        )}
      </>
    }>
      {folhas.map((f, i) => <article key={i} className="mx-auto my-6 print:my-0 w-[210mm] max-w-full print:w-full bg-white p-[10mm] print:p-0 shadow print:shadow-none text-[11px] leading-snug break-after-page last:break-after-auto">{f}</article>)}
    </Papel>
  );
}
