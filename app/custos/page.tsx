import { useCallback, useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { DateField } from '@/components/DateField';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { api, dataBr, hojeIso, moeda, qtd } from '@/lib/api';
import { PARTES, Variacao } from '@/app/ops/CustoReal';

const diasAtras = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const SOMAR = ['previsto', 'real', 'total', ...Object.keys(PARTES)] as const;

/** Variações das ordens encerradas no período: real × padrão na quantidade que ficou boa */
export default function CustosPage() {
  const navegar = useNavigate();
  const [periodo, setPeriodo] = useState({ de: diasAtras(90), ate: hojeIso() });
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    if (!periodo.de || !periodo.ate) return;
    setCarregando(true);
    try {
      setLinhas(await api(`/api/custos/variacoes?de=${periodo.de}&ate=${periodo.ate}`));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [periodo]);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);
  const soma = Object.fromEntries(SOMAR.map((k) => [k, linhas.reduce((t, l) => t + Number(l[k] ?? 0), 0)]));
  const abrir = (r: Registro) => navegar(`/ops?abrir=${r.id}&volta=/custos`);
  const v = (k: string) => ({ key: k, label: PARTES[k as keyof typeof PARTES], alinhar: 'numero' as const, largura: 130, render: (r: Registro) => <Variacao v={Number(r[k])} /> });

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="custos_variacoes"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id!}
        onEditar={abrir}
        vazio="Nenhuma ordem encerrada no período."
        barraExtra={
          <div className="flex items-center gap-2 text-xs">
            <span className="text-stone-500">Encerradas de</span>
            <div style={{ width: 150 }}><DateField required value={periodo.de} onChange={(de) => setPeriodo((p) => ({ ...p, de }))} /></div>
            <span className="text-stone-500">até</span>
            <div style={{ width: 150 }}><DateField required value={periodo.ate} onChange={(ate) => setPeriodo((p) => ({ ...p, ate }))} /></div>
            {linhas.length > 0 && (
              <span className="ml-3 tabular-nums text-stone-600 dark:text-stone-400">
                Padrão {moeda(soma.previsto)} • Real {moeda(soma.real)} • Variação <b><Variacao v={soma.total} /></b>
              </span>
            )}
          </div>
        }
        colunas={[
          { key: 'numero', label: 'OP', alinhar: 'numero', largura: 70 },
          { key: 'encerrada_em', label: 'Encerrada', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.encerrada_em) },
          { key: 'sku', label: 'Código', largura: 110 },
          { key: 'produto', label: 'Produto', largura: 240 },
          { key: 'boa', label: 'Feito', alinhar: 'numero', largura: 100, render: (r) => `${qtd(r.boa)} ${r.unidade}` },
          { key: 'previsto', label: 'Padrão', alinhar: 'numero', largura: 110, render: (r) => moeda(r.previsto) },
          { key: 'real', label: 'Real', alinhar: 'numero', largura: 110, render: (r) => moeda(r.real) },
          { key: 'unitario', label: 'Real unit.', alinhar: 'numero', largura: 100, render: (r) => (r.unitario == null ? '' : moeda(r.unitario)) },
          { key: 'total', label: 'Variação', alinhar: 'numero', largura: 110, render: (r) => <Variacao v={Number(r.total)} /> },
          v('material_preco'), v('material_quantidade'), v('eficiencia'), v('outras'),
          { key: 'refugo', label: 'Refugo', alinhar: 'numero', largura: 100, render: (r) => moeda(r.refugo) },
        ]}
        acoes={(r) => <BotaoAcao icone={Eye} titulo="Abrir a OP" descricao="Custos da ordem, por elemento" onClick={() => abrir(r)} />}
      />
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
