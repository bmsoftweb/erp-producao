import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { api } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Detalhe } from './Detalhe';
import { ListaSeries } from './ListaSeries';

/** Procura por série, lote ou ordem. O que está aberto fica no endereço (?tipo=&id=), para a ordem abrir a série direto aqui */
export default function RastreabilidadePage() {
  const { perfis } = useContexto();
  const [alvo, setAlvo] = useSearchParams();
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<Registro[] | null>(null);
  const [series, setSeries] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [tipo, id] = [alvo.get('tipo'), Number(alvo.get('id'))];
  const aberto = !!tipo && id > 0;

  const recarregar = useCallback(async () => {
    try {
      if (perfis.usa_numero_serie) setSeries(await api('/api/series'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [perfis.usa_numero_serie]);
  useEffect(() => { if (!aberto) void recarregar(); }, [aberto, recarregar]);
  useRefreshDaTela(recarregar);

  const abrir = (t: string, x: number) => setAlvo({ tipo: t, id: String(x) });
  const procurar = async () => {
    if (!busca.trim()) return setAchados(null);
    try {
      const l: Registro[] = await api(`/api/rastreio?busca=${encodeURIComponent(busca.trim())}`);
      if (l.length === 1) return abrir(l[0].tipo, l[0].id!);
      setAchados(l);
      if (!l.length) setErro(`Nada encontrado para "${busca.trim()}". Digite o número inteiro da série, do lote ou da ordem.`);
    } catch (e: any) {
      setErro(e.message);
    }
  };

  if (aberto) return <Detalhe key={`${tipo}${id}`} tipo={tipo} id={id} onAbrir={abrir} onVoltar={() => setAlvo({})} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <form className="flex items-center gap-2 px-4 py-3" onSubmit={(e) => (e.preventDefault(), void procurar())}>
        <input autoFocus aria-label="Número de série, lote ou ordem" placeholder="Leia ou digite a série, o lote ou a OP" maxLength={100} value={busca} onFocus={(e) => e.target.select()} onChange={(e) => (setBusca(e.target.value), e.target.value || setAchados(null))} className={INPUT_CLASS} style={{ width: 340 }} />
        <button type="submit" className="h-9 flex items-center gap-1.5 px-4 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer bg-blue-600 hover:bg-blue-700 text-white"><Search className="w-3.5 h-3.5" /> Rastrear</button>
      </form>
      {achados?.length ? (
        <ListaCrm id="rastreio_achados" className="flex-1" linhas={achados} chave={(r) => `${r.tipo}${r.id}`} buscar={false} paginar={false} onEditar={(r) => abrir(r.tipo, r.id!)} colunas={[
          { key: 'texto', label: 'Encontrado', largura: 220 },
          { key: 'produto', label: 'Produto', largura: 420 },
        ]} />
      ) : perfis.usa_numero_serie ? <ListaSeries id="series" linhas={series} carregando={carregando} vazio="Nenhum número de série ainda: eles nascem na entrada de produção dos itens que controlam série." onAbrir={(x) => abrir('serie', x)} />
        : <p className="px-4 py-2 text-xs text-stone-500">O lote de material mostra em que ordens entrou e para quem o produto foi vendido. O lote de produto mostra também de que lotes foi feito.</p>}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
