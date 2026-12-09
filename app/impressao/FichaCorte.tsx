import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Registro } from '@/components/Cadastro';
import { api, dataBr, qtd } from '@/lib/api';
import { colunasDe, pecasCortadas } from '@/lib/corte';
import { Papel } from './partes';

const TH = 'py-1 px-1 font-bold border';
const TD = 'py-1.5 px-1 border align-top';
const CAIXA = 'py-1.5 px-1 border h-7 w-20';
const pagina = (n: number) => `@page { size: A4 landscape; margin: 10mm; @bottom-left { content: 'Corte ${Number(n)}'; font: 8pt sans-serif } @bottom-right { content: 'Página ' counter(page) ' de ' counter(pages); font: 8pt sans-serif } }`;

/** Ficha de corte (uma por ordem de corte): enfestos, risco, camadas, peças por variante, consumo previsto e campos para o real e a ponta */
export default function FichaCorte() {
  const { id } = useParams();
  const [d, setD] = useState<Registro | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/cortes/${id}`).then(setD, (e) => setErro(e.message)), [id]);
  useEffect(() => void (d && (document.title = `Ficha de corte ${d.g.numero}`)), [d]);
  if (!d) return <Papel pagina="" erro={erro} carregando />;

  const { g } = d;
  const colunas = colunasDe(d.ops);
  const cortadas = pecasCortadas(d.enfestos);
  const lancado = g.status === 'concluido';
  return (
    <Papel pagina={pagina(g.numero)} erro="" carregando={false} vazio={g.status === 'cancelado' ? 'A ordem de corte está cancelada.' : undefined}>
      <div className="mx-auto my-4 print:my-0 bg-white p-[10mm] print:p-0 text-[10px] shadow print:shadow-none" style={{ width: '297mm' }}>
        <header className="flex items-start justify-between gap-4 pb-2 border-b-2">
          <div>
            <p className="text-[10px]">{g.empresa}</p>
            <h1 className="text-lg font-bold uppercase leading-tight">Ficha de corte {g.numero}</h1>
            <p>{g.descricao}</p>
          </div>
          <div className="text-right">
            {g.data_prevista && <p>Corte previsto para <b>{dataBr(g.data_prevista)}</b></p>}
            <p>OPs <b>{g.ops}</b></p>
          </div>
        </header>

        <table className="mt-3 w-full border-collapse">
          <thead><tr className="text-left"><th className={`${TH} w-12`}>OP</th><th className={TH}>Produto</th><th className={TH}>Grade</th><th className={`${TH} w-24 text-right`}>Quantidade</th><th className={`${TH} w-20 text-center`}>Entrega</th></tr></thead>
          <tbody>
            {d.ops.map((o: Registro) => (
              <tr key={o.id}><td className={TD}>{o.numero}</td><td className={TD}>{o.sku} — {o.produto}</td><td className={TD}>{o.grade.map((x: Registro) => `${x.variante ?? '—'}: ${qtd(x.quantidade_planejada)}`).join(' • ')}</td><td className={`${TD} text-right`}>{qtd(o.quantidade_planejada)} {o.unidade}</td><td className={`${TD} text-center`}>{dataBr(o.entrega_prevista)}</td></tr>
            ))}
          </tbody>
        </table>

        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="text-left">
              <th className={`${TH} w-6`}>#</th><th className={TH}>Tecido</th><th className={`${TH} w-24`}>Rolo</th><th className={`${TH} w-16 text-right`}>Risco</th><th className={`${TH} w-14 text-right`}>Camadas</th>
              {colunas.map((c) => <th key={c.v} className={`${TH} w-14 text-right`}>{c.nome}</th>)}
              <th className={`${TH} w-20 text-right`}>Previsto</th><th className={`${TH} w-20`}>Real</th><th className={`${TH} w-20`}>Ponta</th>
            </tr>
          </thead>
          <tbody>
            {d.enfestos.map((e: Registro) => (
              <tr key={e.id} className="break-inside-avoid">
                <td className={TD}>{e.sequencia}</td>
                <td className={TD}>{e.sku} — {e.produto}{e.variante ? ` — ${e.variante}` : ''}</td>
                <td className={TD}>{e.numero_lote ?? ''}</td>
                <td className={`${TD} text-right`}>{qtd(e.comprimento_risco)}</td>
                <td className={`${TD} text-right font-bold`}>{e.camadas}</td>
                {colunas.map((c) => <td key={c.v} className={`${TD} text-right`}>{e.grade_risco?.[c.v] ? `${e.grade_risco[c.v]} × ${e.camadas}` : ''}</td>)}
                <td className={`${TD} text-right`}>{qtd(e.consumo_previsto)} {e.unidade}</td>
                <td className={`${CAIXA} text-right`}>{lancado ? qtd(e.consumo_real) : ''}</td>
                <td className={`${CAIXA} text-right`}>{lancado && e.ponta_retalho !== null ? qtd(e.ponta_retalho) : ''}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={5} className={`${TD} text-right font-bold`}>Peças cortadas</td>{colunas.map((c) => <td key={c.v} className={`${TD} text-right font-bold`}>{qtd(cortadas.get(c.v) ?? 0)}</td>)}<td colSpan={3} className={TD} /></tr>
            <tr><td colSpan={5} className={`${TD} text-right`}>Peças das OPs</td>{colunas.map((c) => <td key={c.v} className={`${TD} text-right`}>{qtd(c.precisa)}</td>)}<td colSpan={3} className={TD} /></tr>
          </tfoot>
        </table>

        <div className="mt-8 flex gap-16">
          <div className="flex-1 border-t pt-1">Enfestado por</div>
          <div className="flex-1 border-t pt-1">Cortado por</div>
          <div className="w-40 border-t pt-1">Data</div>
        </div>
      </div>
    </Papel>
  );
}
