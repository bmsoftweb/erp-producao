import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { horas } from '@/lib/ops';
import { Anexos, Papel } from './partes';

const TH = 'py-1 px-1 font-bold border';
const TD = 'py-1 px-1 border align-top';
const pagina = (t: string) => `@page { size: A4; margin: 10mm; @bottom-left { content: '${t.replace(/'/g, '')}'; font: 8pt sans-serif } @bottom-right { content: 'Página ' counter(page) ' de ' counter(pages); font: 8pt sans-serif } }`;
const SITUACOES: Record<string, string> = { rascunho: 'Rascunho', em_aprovacao: 'Em aprovação', aprovada: 'Aprovada', obsoleta: 'Obsoleta' };
const SUBPRODUTOS: Record<string, string> = { coproduto: 'Coproduto', subproduto: 'Subproduto', retalho: 'Retalho', sucata: 'Sucata' };

/** A árvore em linhas, na ordem da estrutura (cada filho logo abaixo do pai). segue[k] = o galho do nível k continua abaixo desta linha */
const linhasDe = (n: Registro, segue: boolean[] = []): Registro[] => n.filhos.flatMap((f: Registro, i: number, l: Registro[]) => {
  const mais = i < l.length - 1;
  return [{ ...f, segue: [...segue, mais] }, ...linhasDe(f, [...segue, mais])];
});

/** Galhos da árvore desenhados na célula (de borda a borda, para emendar com a linha de cima e a de baixo) */
const PASSO = 12;
const MEIO = 10; // altura do meio da primeira linha de texto
const COR = { borderColor: '#777' };
const Galhos: React.FC<{ segue: boolean[] }> = ({ segue }) => (
  <>
    {segue.map((s, k) => {
      const eu = k === segue.length - 1;
      const x = 10 + k * PASSO;
      return (
        <React.Fragment key={k}>
          {(s || eu) && <span className="absolute top-0 border-l" style={{ ...COR, left: x, ...(s ? { bottom: 0 } : { height: MEIO }) }} />}
          {eu && <span className="absolute border-t" style={{ ...COR, left: x, top: MEIO, width: PASSO - 2 }} />}
        </React.Fragment>
      );
    })}
  </>
);

/** Ficha técnica (A4): cabeçalho, estrutura explodida em todos os níveis para a quantidade base, roteiro, subprodutos e anexos. ?custos=1 deixa mostrar os custos */
export default function FichaTecnica() {
  const { id } = useParams();
  const [busca] = useSearchParams();
  const podeCusto = busca.get('custos') === '1';
  const [d, setD] = useState<Registro | null>(null);
  const [a, setA] = useState<Registro | null>(null);
  const [variante, setVariante] = useState('');
  const [custos, setCustos] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/fichas/${id}`).then(setD, (e) => setErro(e.message)), [id]);
  useEffect(() => void api(`/api/fichas/${id}/arvore${variante ? `?variante=${variante}` : ''}`).then(setA, (e) => setErro(e.message)), [id, variante]);
  const f = d?.ficha;
  const p = f && d!.produtos[f.produto_id];
  const nomeVar = (pr: Registro | undefined, v: number | null) => (v ? pr?.variantes.find((x: Registro) => x.id === v)?.nome : null);
  const titulo = f ? `Ficha ${p.sku} rev. ${f.revisao}` : '';
  useEffect(() => void (f && (document.title = titulo)), [f, titulo]);
  if (!d || !a) return <Papel pagina="" erro={erro} carregando />;

  // Produto com grade e ficha geral: a estrutura muda com a variante (regras); escolhe-se uma para ver
  const grade = !f.variante_id && p.variantes.filter((v: Registro) => Number(v.ativo)).length > 0;
  const linhas = linhasDe(a.arvore);
  const imprimir = d.anexos.filter((x: Registro) => Number(x.imprimir));
  const opcoes = (
    <>
      {grade && (
        <label className="flex items-center gap-2 text-xs">Variante
          <select aria-label="Variante" value={variante} onChange={(e) => setVariante(e.target.value)} className={INPUT_CLASS} style={{ width: 180 }}>
            <option value="">— sem variante —</option>
            {p.variantes.filter((v: Registro) => Number(v.ativo)).map((v: Registro) => <option key={v.id} value={v.id}>{v.nome}</option>)}
          </select>
        </label>
      )}
      {podeCusto && <label className="flex items-center gap-2 text-xs cursor-pointer"><input type="checkbox" checked={custos} onChange={(e) => setCustos(e.target.checked)} /> Mostrar custos</label>}
    </>
  );
  return (
    <Papel pagina={pagina(titulo)} erro="" carregando={false} opcoes={opcoes}>
      <div className="mx-auto my-4 print:my-0 bg-white p-[10mm] print:p-0 text-[10px] shadow print:shadow-none" style={{ width: '210mm' }}>
        <header className="pb-2 border-b-2">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide">Ficha técnica</p>
              <h1 className="text-lg font-bold leading-tight">{p.sku} — {p.nome}{nomeVar(p, f.variante_id ?? (Number(variante) || null)) && ` — ${nomeVar(p, f.variante_id ?? Number(variante))}`}</h1>
              {f.descricao && <p>{f.descricao}</p>}
            </div>
            <div className="text-right shrink-0">
              <p className="text-base font-bold">Revisão {f.revisao}</p>
              <p>{SITUACOES[f.status] ?? f.status}{f.vigencia_inicio && <> • vigente desde {dataBr(f.vigencia_inicio)}</>}{f.vigencia_fim && <> até {dataBr(f.vigencia_fim)}</>}</p>
              {f.aprovado_em && <p>Aprovada por {f.aprovado_por} em {dataBr(f.aprovado_em)}</p>}
            </div>
          </div>
          <p className="mt-1">Quantidade base <b>{qtd(f.quantidade_base)} {p.unidade}</b>{Number(f.refugo_pct) > 0 && <> • refugo do produto {qtd(f.refugo_pct)}%</>}{f.motivo_revisao && <> • motivo da revisão: {f.motivo_revisao}</>}</p>
          {f.observacoes && <p className="mt-1 whitespace-pre-line">{f.observacoes}</p>}
        </header>

        <h2 className="mt-3 mb-1 font-bold uppercase">Estrutura</h2>
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-left">
              <th className={`${TH} w-8 text-center`}>Nív.</th><th className={`${TH} w-24`}>Código</th><th className={TH}>Descrição</th><th className={`${TH} w-20 text-right`}>Por unidade</th>
              <th className={`${TH} w-20 text-right`}>Quantidade</th><th className={`${TH} w-8`}>Un</th><th className={`${TH} w-12 text-right`}>Perda %</th>
              {custos && <><th className={`${TH} w-16 text-right`}>Custo un.</th><th className={`${TH} w-20 text-right`}>Custo total</th></>}
            </tr>
          </thead>
          <tbody>
            {linhas.map((n) => (
              <tr key={n.chave} className={`break-inside-avoid ${n.reserva ? 'text-stone-500' : ''} ${n.ficha_id ? 'font-semibold' : ''}`}>
                <td className={`${TD} text-center`}>{n.nivel}</td>
                <td className={TD}>{n.sku}</td>
                <td className={`${TD} relative`} style={{ paddingLeft: 10 + n.segue.length * PASSO + 2 }}>
                  <Galhos segue={n.segue} />{n.nome}{n.variante && ` — ${n.variante}`}
                  {[n.ficha_id && `rev. ${n.revisao}`, n.opcional && 'opcional', n.reserva && 'alternativo (não soma)', n.fantasma && `de ${n.fantasma}`, n.aviso].filter(Boolean).map((t) => <span key={String(t)} className="ml-1 italic font-normal">({t})</span>)}
                </td>
                <td className={`${TD} text-right`}>{qtd(n.qtd_por_pai)}</td>
                <td className={`${TD} text-right`}>{qtd(n.quantidade)}</td>
                <td className={TD}>{n.unidade}</td>
                <td className={`${TD} text-right`}>{Number(n.perda_pct) ? qtd(n.perda_pct) : ''}</td>
                {custos && <><td className={`${TD} text-right`}>{n.ficha_id ? '' : moeda(n.custo_unitario)}</td><td className={`${TD} text-right`}>{n.reserva ? '' : moeda(n.custo_total)}</td></>}
              </tr>
            ))}
            {!linhas.length && <tr><td colSpan={custos ? 9 : 7} className={`${TD} italic`}>Sem componentes.</td></tr>}
          </tbody>
        </table>
        {custos && (
          <p className="mt-1 text-right">Custo padrão de {qtd(f.quantidade_base)} {p.unidade}: material <b>{moeda(a.totais.material)}</b> • operações <b>{moeda(a.totais.operacoes)}</b> • total <b>{moeda(a.totais.total)}</b></p>
        )}

        <h2 className="mt-3 mb-1 font-bold uppercase">Roteiro</h2>
        <table className="w-full border-collapse">
          <thead>
            <tr className="text-left">
              <th className={`${TH} w-8 text-right`}>Seq.</th><th className={`${TH} w-8 text-right`}>Etapa</th><th className={TH}>Operação</th><th className={`${TH} w-40`}>Onde</th>
              <th className={`${TH} w-14 text-right`}>Setup</th><th className={`${TH} w-16 text-right`}>Tempo/un</th><th className={`${TH} w-20`}>Inspeção</th>
            </tr>
          </thead>
          {d.operacoes.map((o: Registro) => (
            <tbody key={o.id} className="break-inside-avoid">
              <tr>
                <td className={`${TD} text-right`}>{o.sequencia}</td>
                <td className={`${TD} text-right`}>{o.etapa}</td>
                <td className={TD}><b>{o.descricao}</b>{o.tipo === 'externa' && <span className="italic"> (externa)</span>}</td>
                <td className={TD}>{o.tipo === 'externa' ? (o.fornecedor ?? 'terceiro') : (o.centro ?? o.departamento ?? '')}</td>
                <td className={`${TD} text-right`}>{o.tipo === 'externa' ? '' : horas(o.setup_min)}</td>
                <td className={`${TD} text-right`}>{o.tipo === 'externa' ? (o.lead_time_externo_dias ? `${o.lead_time_externo_dias} d` : '') : `${qtd(o.tempo_unitario_min)} min`}</td>
                <td className={TD}>{o.inspecao && o.inspecao !== 'nenhuma' ? o.inspecao : ''}</td>
              </tr>
              {(o.instrucoes || imprimir.some((x: Registro) => x.operacao_id === o.id)) && (
                <tr><td className={TD} />
                  <td colSpan={6} className={TD}>
                    {o.instrucoes && <p className="whitespace-pre-line">{o.instrucoes}</p>}
                    <Anexos l={imprimir.filter((x: Registro) => x.operacao_id === o.id)} />
                  </td>
                </tr>
              )}
            </tbody>
          ))}
          {!d.operacoes.length && <tbody><tr><td colSpan={7} className={`${TD} italic`}>Sem roteiro.</td></tr></tbody>}
        </table>

        {d.subprodutos.length > 0 && <>
          <h2 className="mt-3 mb-1 font-bold uppercase">Subprodutos</h2>
          <table className="w-full border-collapse">
            <thead><tr className="text-left"><th className={`${TH} w-24`}>Código</th><th className={TH}>Descrição</th><th className={`${TH} w-20`}>Tipo</th><th className={`${TH} w-20 text-right`}>Quantidade</th><th className={`${TH} w-16 text-right`}>Rateio %</th></tr></thead>
            <tbody>
              {d.subprodutos.map((x: Registro) => {
                const sp = d.produtos[x.produto_id];
                return <tr key={x.id}><td className={TD}>{sp?.sku}</td><td className={TD}>{sp?.nome}{nomeVar(sp, x.variante_id) && ` — ${nomeVar(sp, x.variante_id)}`}</td><td className={TD}>{SUBPRODUTOS[x.tipo] ?? x.tipo}</td><td className={`${TD} text-right`}>{qtd(x.quantidade)} {sp?.unidade}</td><td className={`${TD} text-right`}>{qtd(x.rateio_custo_pct)}</td></tr>;
              })}
            </tbody>
          </table>
        </>}

        {imprimir.some((x: Registro) => !x.operacao_id) && <>
          <h2 className="mt-3 mb-1 font-bold uppercase">Anexos</h2>
          <Anexos l={imprimir.filter((x: Registro) => !x.operacao_id)} />
        </>}
      </div>
    </Papel>
  );
}
