import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Hash, Printer } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { api, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { ListaSeries } from '@/app/rastreabilidade/ListaSeries';

const BOTAO = 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800';

/** Séries da ordem. Elas nascem na entrada; aqui podem ser geradas antes, para a etiqueta acompanhar a montagem */
export const Series: React.FC<{ op: number; d: any; bloqueado: boolean; onMudou: () => Promise<void> }> = ({ op, d, bloqueado, onMudou }) => {
  const { pode } = useContexto();
  const navegar = useNavigate();
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const gerar = async () => {
    setGerando(true);
    try {
      await api(`/api/ops/${op}/series`, 'POST', {});
      await onMudou();
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setGerando(false);
    }
  };
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {pode('pcp.op.criar') && d.cabem > 0 && (
          <button type="button" disabled={bloqueado || gerando} title="Para a etiqueta acompanhar a montagem. Sem isto, cada número é criado na entrada no estoque" onClick={gerar} className={BOTAO}>
            <Hash className="w-3.5 h-3.5" /> Gerar {qtd(d.cabem)} {d.cabem === 1 ? 'número' : 'números'} agora
          </button>
        )}
        {d.linhas.some((r: any) => r.status !== 'sucateado') && <button type="button" onClick={() => window.open(`/etiquetas-op/${op}?series=1`, '_blank')} className={BOTAO}><Printer className="w-3.5 h-3.5" /> Etiquetas de série</button>}
      </div>
      <ListaSeries id="op_series" naOp linhas={d.linhas} vazio="Nenhum número ainda: cada unidade recebe o seu na entrada no estoque." onAbrir={(id) => (bloqueado ? setErro('Salve a ordem antes de abrir a série.') : navegar(`/rastreabilidade?tipo=serie&id=${id}`))} />
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </section>
  );
};
