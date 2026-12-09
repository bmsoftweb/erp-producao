import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Registro } from '@/components/Cadastro';
import { api, dataBr, qtd } from '@/lib/api';
import { Barras, nomeDe, Papel, Qr } from './partes';

const TH = 'py-1 px-1 font-bold border';
const TD = 'py-1 px-1 border align-top';
const pagina = (n: number) => `@page { size: A4; margin: 10mm; @bottom-left { content: 'Requisição ${Number(n)}'; font: 8pt sans-serif } @bottom-right { content: 'Página ' counter(page) ' de ' counter(pages); font: 8pt sans-serif } }`;

interface Pega { localizacao: string; numero_lote: string; validade: string | null; quantidade: number }
/** O que pegar de cada lote, na ordem do servidor (o que vence antes primeiro); o vencido fica de fora */
export function sugerir(falta: number, lotes: Registro[]): { pegar: Pega[]; sobra: number } {
  const pegar: Pega[] = [];
  let resto = falta;
  for (const l of lotes) {
    if (resto <= 0.00005) break;
    if (Number(l.vencido)) continue;
    const q = Math.min(resto, Number(l.disponivel));
    pegar.push({ localizacao: l.localizacao, numero_lote: l.numero_lote, validade: l.data_validade, quantidade: q });
    resto -= q;
  }
  return { pegar, sobra: Math.max(0, Math.round(resto * 10000) / 10000) };
}

/** Lista de separação da requisição (A4): por item, de que localização e lote tirar; caixas para anotar o separado. O código abre a separação no terminal */
export default function Separacao() {
  const { id } = useParams();
  const [d, setD] = useState<Registro | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/requisicoes/${id}/separacao`).then(setD, (e) => setErro(e.message)), [id]);
  useEffect(() => {
    if (!d) return;
    document.title = `Separação ${d.numero}`;
    const contar = () => void (d.codigo && api('/api/impressoes', 'POST', { codigos: [d.codigo] }).catch(() => {}));
    window.addEventListener('beforeprint', contar);
    return () => window.removeEventListener('beforeprint', contar);
  }, [d]);
  if (!d) return <Papel pagina="" erro={erro} carregando />;

  // Na ordem das localizações, para o almoxarife andar uma vez só
  const itens = d.itens.map((i: Registro) => ({ ...i, ...sugerir(Number(i.falta), i.lotes) }))
    .sort((a: any, b: any) => String(a.pegar[0]?.localizacao ?? '~').localeCompare(String(b.pegar[0]?.localizacao ?? '~'), 'pt-BR', { numeric: true }) || a.item - b.item);
  const destino = [d.op && `OP ${d.op}${d.of_sequencia ? ` / OF ${d.of_sequencia}` : ''}`, d.departamento, d.centro].filter(Boolean).join(' • ');
  return (
    <Papel pagina={pagina(d.numero)} erro="" carregando={false} vazio={d.aberta ? (itens.length ? undefined : 'Não falta entregar nada nesta requisição.') : 'A requisição não está em aberto: não há o que separar.'}>
      <div className="mx-auto my-4 print:my-0 bg-white p-[10mm] print:p-0 text-[10px] shadow print:shadow-none" style={{ width: '210mm' }}>
        <header className="flex items-start justify-between gap-4 pb-2 border-b-2">
          <div className="min-w-0">
            <p>{d.empresa}</p>
            <h1 className="text-lg font-bold uppercase leading-tight">Separação — requisição {d.numero}</h1>
            <p>Almoxarifado <b>{d.almoxarifado ?? 'sem almoxarifado (filial toda)'}</b></p>
            {destino && <p>Para <b>{destino}</b>{d.produto && <> — {d.sku} {d.produto}</>}</p>}
            <p>Pedida por {d.quem ?? '—'} em {dataBr(d.criado_em)} {String(d.criado_em).slice(11, 16)}{d.data_necessidade && <> • necessária em <b>{dataBr(d.data_necessidade)}</b></>} • prioridade <b>{d.prioridade}</b> (1 = a mais urgente)</p>
            {d.observacao && <p className="mt-1">Obs.: {d.observacao}</p>}
          </div>
          <div className="flex items-end gap-2">
            <Qr codigo={d.codigo} mm={20} />
            <Barras codigo={d.codigo} largura={45} altura={10} />
          </div>
        </header>

        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="text-left">
              <th className={`${TH} w-6 text-right`}>#</th><th className={TH}>Material</th><th className={`${TH} w-20 text-right`}>A separar</th>
              <th className={`${TH} w-20`}>Localização</th><th className={`${TH} w-24`}>Lote</th><th className={`${TH} w-16 text-center`}>Validade</th><th className={`${TH} w-20 text-right`}>Pegar</th><th className={`${TH} w-20`}>Separado</th>
            </tr>
          </thead>
          {itens.map((i: any) => {
            const linhas = Math.max(1, i.pegar.length) + (i.sobra && i.pegar.length ? 1 : 0);
            return (
              <tbody key={i.id} className="break-inside-avoid">
                {(i.pegar.length ? i.pegar : [null]).map((p: Pega | null, k: number) => (
                  <tr key={k}>
                    {k === 0 && <>
                      <td rowSpan={linhas} className={`${TD} text-right`}>{i.item}</td>
                      <td rowSpan={linhas} className={TD}><b>{i.sku}</b> {nomeDe(i)}{i.exige_lote && <div className="italic">Ler o lote na entrega</div>}</td>
                      <td rowSpan={linhas} className={`${TD} text-right font-bold`}>{qtd(i.falta)} {i.unidade}</td>
                    </>}
                    {p ? <>
                      <td className={`${TD} font-bold`}>{p.localizacao}</td><td className={TD}>{p.numero_lote}</td><td className={`${TD} text-center`}>{dataBr(p.validade)}</td><td className={`${TD} text-right`}>{qtd(p.quantidade)}</td>
                    </> : <td colSpan={4} className={`${TD} italic`}>Sem saldo no almoxarifado</td>}
                    <td className={TD} />
                  </tr>
                ))}
                {i.sobra > 0 && i.pegar.length > 0 && <tr><td colSpan={4} className={`${TD} italic`}>Faltam {qtd(i.sobra)} {i.unidade}: sem saldo no almoxarifado</td><td className={TD} /></tr>}
              </tbody>
            );
          })}
        </table>

        <footer className="mt-10 grid grid-cols-3 gap-8 text-center break-inside-avoid">
          {['Separado por', 'Entregue a', 'Data e hora'].map((t) => <div key={t} className="border-t pt-1">{t}</div>)}
        </footer>
      </div>
    </Papel>
  );
}
