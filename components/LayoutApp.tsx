import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import Sidebar from '@/components/Sidebar';
import { TelaHeader } from '@/components/TelaHeader';
import { RodapeSistema } from '@/components/RodapeSistema';
import { ProvedorContexto } from '@/lib/contexto';

/**
 * Casca das telas logadas, como no Romaneio e no crmWeb: menu, cabeçalho e barra de status ficam aqui, uma vez só,
 * e não são refeitos ao trocar de opção. Cada tela desenha apenas o conteúdo; o título vem da rota.
 */

const TELAS: Record<string, { titulo: string; subtitulo: string; semCabecalho?: boolean }> = {
  '/requisicoes': { titulo: 'Requisições', subtitulo: 'Pedidos de material ao almoxarifado, por prioridade e data de necessidade' },
  '/almoxarifados': { titulo: 'Almoxarifados', subtitulo: 'Papel de cada localização do estoque e setor atendido' },
  '/itens': { titulo: 'Itens', subtitulo: 'Papel industrial dos produtos do grupo: tipo, suprimento, política e baixa' },
  '/fichas': { titulo: 'Fichas técnicas', subtitulo: 'Componentes, roteiro e árvore do produto, por revisão' },
  '/pedidos': { titulo: 'Pedidos a produzir', subtitulo: 'Itens dos pedidos de venda que a fábrica faz e o que já está coberto por ordem' },
  '/ops': { titulo: 'Ordens de produção', subtitulo: 'Planejamento, liberação e acompanhamento das ordens da filial' },
  '/programacao': { titulo: 'Programação', subtitulo: 'Início e fim das ordens pela capacidade dos centros, com o alerta de atraso na entrega' },
  '/mrp': { titulo: 'MRP', subtitulo: 'Sugestões de produção e compra a partir dos pedidos, da previsão e do estoque mínimo' },
  '/planejamento': { titulo: 'Parâmetros e previsão', subtitulo: 'Estoque mínimo, lotes, prazos e previsão de vendas dos itens da filial, usados pelo MRP' },
  '/cortes': { titulo: 'Ordens de corte', subtitulo: 'OPs com grade que usam o mesmo tecido: enfestos, ficha de corte e consumo real' },
  '/terceiros': { titulo: 'Terceiros', subtitulo: 'Envio de peças e material para fora, material de clientes conosco, retornos, devoluções e saldo' },
  '/rastreabilidade': { titulo: 'Rastreabilidade', subtitulo: 'De que cada lote ou número de série foi feito e para onde foi' },
  '/operacoes': { titulo: 'Operações padrão', subtitulo: 'Catálogo de operações do grupo, usado nos roteiros' },
  '/custos': { titulo: 'Variações de custo', subtitulo: 'Ordens encerradas: custo real × padrão (material, eficiência e taxas)' },
  '/rnc': { titulo: 'Não conformidades (RNC)', subtitulo: 'Análise, disposição (usar como está, refugo, retrabalho, reclassificar, devolver) e fechamento' },
  '/inspecoes': { titulo: 'Inspeções', subtitulo: 'Lotes apontados nas operações com plano: medir, aprovar ou reprovar' },
  '/planos-inspecao': { titulo: 'Planos de inspeção', subtitulo: 'Amostragem, características e tolerâncias, ligados às operações do roteiro' },
  '/departamentos': { titulo: 'Departamentos', subtitulo: 'Setor, grupo e subgrupo da fábrica' },
  '/centros': { titulo: 'Centros de trabalho', subtitulo: 'Máquinas, células, linhas e terceiros, com capacidade e custo-hora' },
  '/calendarios': { titulo: 'Calendários', subtitulo: 'Turnos por dia da semana e exceções por data' },
  '/operadores': { titulo: 'Operadores', subtitulo: 'Crachá, papel e centros em que cada um pode apontar' },
  '/terminais': { titulo: 'Terminais', subtitulo: 'Tablets e celulares que apontam no chão de fábrica' },
  '/motivos': { titulo: 'Motivos', subtitulo: 'Motivos de refugo, parada, retrabalho e estorno do grupo' },
  '/configuracoes': { titulo: 'Configurações', subtitulo: 'Perfis ligados, tolerâncias e localizações padrão da filial' },
};

/** O botão de recarregar do cabeçalho chama o que a tela ativa registrou */
const RefreshCtx = createContext<{ registrar: (fn: (() => void) | null) => void }>({ registrar: () => {} });

/** A tela registra como se recarrega (o botão só aparece nas que registram) */
export function useRefreshDaTela(fn: () => void) {
  const { registrar } = useContext(RefreshCtx);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    registrar(() => ref.current());
    return () => registrar(null);
  }, [registrar]);
}

export const LayoutApp: React.FC = () => {
  const { pathname } = useLocation();
  const [empresa, setEmpresa] = useState<string | undefined>();
  const [nome, setNome] = useState('');
  const [opcoes, setOpcoes] = useState<string[] | null>(null); // opções do perfil (null = todas)
  const [pronto, setPronto] = useState(false);
  const [refresh, setRefresh] = useState<(() => void) | null>(null);
  const registrar = useCallback((fn: (() => void) | null) => setRefresh(() => fn), []);

  useEffect(() => {
    fetch('/api/user')
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => {
        if (!u) return;
        setNome(u.userName || '');
        setEmpresa(u.empresaNome);
        setOpcoes(u.opcoes ?? null);
      })
      .catch(() => {})
      .finally(() => setPronto(true));
  }, []);

  const tela = TELAS[pathname] ?? { titulo: '', subtitulo: '' };
  // Opção do menu fora do perfil (endereço direto): vai para a primeira liberada
  const raiz = '/' + pathname.split('/')[1];
  const bloqueada = !!opcoes && raiz in TELAS && !opcoes.includes(raiz);
  if (bloqueada) {
    const primeira = Object.keys(TELAS).find((k) => opcoes!.includes(k));
    if (primeira) return <Navigate to={primeira} replace />;
  }
  return (
    <RefreshCtx.Provider value={{ registrar }}>
      <div className="min-h-screen bg-elegant-bg font-sans text-elegant-text">
        <Sidebar userName={nome || 'Admin'} opcoes={opcoes} />
        <div className="lg:ml-[var(--larg-menu)] h-screen flex flex-col min-w-0 overflow-hidden">
          {!tela.semCabecalho && <TelaHeader titulo={tela.titulo} subtitulo={tela.subtitulo} empresaNome={empresa} onRefresh={refresh ?? undefined} />}
          <div className="flex-1 min-h-0 flex flex-col">
            {bloqueada ? <div className="p-8 text-sm text-stone-500">Nenhuma opção deste módulo liberada para o seu perfil.</div> : pronto && <ProvedorContexto><Outlet /></ProvedorContexto>}
          </div>
          <RodapeSistema />
        </div>
      </div>
    </RefreshCtx.Provider>
  );
};
