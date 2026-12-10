import { useCallback, useEffect, useState } from 'react';
import { Factory, Link2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Gerar } from './Gerar';
import { Ligar } from './Ligar';

/** Itens de pedido do erp-vendas que a fábrica faz, com o que já está coberto por OP */
export default function PedidosPage() {
  const podeCriar = useContexto().pode('pcp.op.criar');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [mostrar, setMostrar] = useState('faltam');
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [gerar, setGerar] = useState(false);
  const [ligar, setLigar] = useState<Registro | null>(null);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      setLinhas(await api('/api/pedidos'));
      setMarcados(new Set());
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const marcar = (id: number) => setMarcados((m) => {
    const n = new Set(m);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  const escolhidos = linhas.filter((l) => marcados.has(l.id!));
  const faltam = linhas.filter((l) => l.falta > 0);
  const BOTAO = 'flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-default';

  if (gerar) return <Gerar itens={escolhidos} onVoltar={() => (setGerar(false), void recarregar())} onPronta={(n) => (setGerar(false), setAviso(`${n.length > 1 ? `OPs ${n.join(', ')} geradas` : `OP ${n[0]} gerada`}: confira e libere em Ordens de produção.`), void recarregar())} />;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="pedidos"
        linhas={mostrar === 'faltam' ? faltam : linhas}
        carregando={carregando}
        chave={(r) => r.id!}
        vazio={mostrar === 'faltam' ? 'Nenhum pedido com produto a produzir.' : 'Nenhum pedido aberto com produto fabricado.'}
        barraExtra={
          <>
            <select aria-label="Mostrar" value={mostrar} onChange={(e) => setMostrar(e.target.value)} className={INPUT_CLASS} style={{ width: 190 }}>
              <option value="faltam">Faltam produzir</option>
              <option value="">Todos os pedidos abertos</option>
            </select>
            {podeCriar && (
              <>
                <button type="button" disabled={!faltam.length} onClick={() => setMarcados(escolhidos.length === faltam.length ? new Set() : new Set(faltam.map((l) => l.id!)))} className={`${BOTAO} border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800`}>
                  {faltam.length > 0 && escolhidos.length === faltam.length ? 'Desmarcar todos' : 'Marcar todos'}
                </button>
                <button type="button" disabled={!escolhidos.length} onClick={() => setGerar(true)} className={`${BOTAO} bg-emerald-600 hover:bg-emerald-700 text-white`}>
                  <Factory className="w-3.5 h-3.5" /> Gerar OP{escolhidos.length > 0 && ` (${escolhidos.length})`}
                </button>
              </>
            )}
          </>
        }
        acoes={podeCriar ? (r) => (r.falta > 0
          ? <BotaoAcao icone={Link2} titulo="Ligar a uma OP" rotulo="Ligar" descricao="Faz uma OP aberta do mesmo produto atender este pedido" onClick={() => setLigar(r)} />
          : <Vazio icone={Link2} titulo="Ligar a uma OP" rotulo="Ligar" />) : undefined}
        colunas={[
          ...(podeCriar ? [{ key: 'marcado', label: 'Produzir', alinhar: 'centro' as const, largura: 75, render: (r: Registro) => <Toggle size="sm" label="" title={r.falta > 0 ? 'Marcar para produzir' : 'Já coberto por OP'} disabled={!r.falta} checked={marcados.has(r.id!)} onChange={() => marcar(r.id!)} /> }] : []),
          { key: 'pedido', label: 'Pedido', alinhar: 'numero', largura: 80 },
          { key: 'data_emissao', label: 'Emissão', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.data_emissao) },
          { key: 'cliente', label: 'Cliente', largura: 150 },
          { key: 'sku', label: 'Código', largura: 90 },
          { key: 'produto', label: 'Produto', largura: 190 },
          { key: 'variante', label: 'Variante', largura: 85 },
          { key: 'quantidade', label: 'Pedido (qtd.)', alinhar: 'numero', largura: 100, render: (r) => `${qtd(r.quantidade)} ${r.unidade}` },
          { key: 'pendente', label: 'A entregar', alinhar: 'numero', largura: 95, render: (r) => qtd(r.pendente) },
          { key: 'coberto', label: 'Coberto por OP', alinhar: 'numero', largura: 115, render: (r) => qtd(r.coberto) },
          { key: 'falta', label: 'Falta produzir', alinhar: 'numero', largura: 110, render: (r) => <b className={r.falta > 0 ? 'text-amber-700 dark:text-amber-400' : 'font-normal text-stone-400'}>{qtd(r.falta)}</b> },
          { key: 'livre', label: 'Livre no estoque', alinhar: 'numero', largura: 120, render: (r) => qtd(r.livre) },
          { key: 'ops', label: 'OPs', largura: 70 },
        ]}
      />
      {ligar && <Ligar item={ligar} onFechar={() => setLigar(null)} onLigada={(n, r) => (setLigar(null), setAviso(`Pedido ${ligar.pedido} ligado à OP ${n}${r > 0 ? `: ${qtd(r)} já reservado no estoque` : ""}.`), void recarregar())} />}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
