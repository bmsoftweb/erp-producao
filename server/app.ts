import express from 'express';
import { createAuthRouter } from './auth.js';
import { bancoDaSessao } from './session.js';
import { conferirModulo } from './moduloLiberado.js';
import { createConfigRouter } from './config.js';
import { createEngenhariaRouter } from './engenharia.js';
import { createFabricaRouter } from './fabrica.js';
import { createFichasRouter } from './fichas.js';
import { createItensRouter } from './itens.js';
import { createOpsRouter } from './ops.js';
import { createCustosRouter } from './custos.js';
import { createPedidosRouter } from './pedidos.js';
import { createPermissoesRouter } from './permissoes.js';
import { createPesquisasRouter } from './pesquisas.js';
import { createRequisicoesRouter } from './requisicoes.js';
import { createEntregasRouter } from './entregas.js';
import { createProducoesRouter } from './producoes.js';
import { createImpressaoRouter } from './impressao.js';
import { createApontamentosRouter } from './apontamentos.js';
import { createChaoRouter } from './chao.js';
import { createSeriesRouter } from './series.js';
import { createRastreioRouter } from './rastreio.js';
import { createRemessasRouter } from './remessas.js';
import { createClientesRouter } from './clientes.js';
import { createCortesRouter } from './cortes.js';
import { createPlanejamentoRouter } from './planejamento.js';
import { createMrpRouter } from './mrp.js';
import { createQualidadeRouter } from './qualidade.js';
import { createRncRouter } from './rnc.js';
import { createProgramacaoRouter } from './programacao.js';

/**
 * App Express só com a API (/api/*). Usado pelo servidor local (server.ts), que põe o front-end por cima,
 * e pela função da Vercel (api/index.ts).
 */
export function createApp() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', bancoDaSessao);
  app.use('/api', conferirModulo); // módulo liberado para a empresa e o usuário (BM-Master)
  app.use('/api', createAuthRouter());
  app.use('/api', createPermissoesRouter());
  app.use('/api', createPesquisasRouter());
  app.use('/api', createConfigRouter());
  app.use('/api', createEngenhariaRouter());
  app.use('/api', createFabricaRouter());
  app.use('/api', createItensRouter());
  app.use('/api', createFichasRouter());
  app.use('/api', createOpsRouter());
  app.use('/api', createPedidosRouter());
  app.use('/api', createRequisicoesRouter());
  app.use('/api', createEntregasRouter());
  app.use('/api', createProducoesRouter());
  app.use('/api', createImpressaoRouter());
  app.use('/api', createApontamentosRouter());
  app.use('/api', createChaoRouter());
  app.use('/api', createSeriesRouter());
  app.use('/api', createRastreioRouter());
  app.use('/api', createRemessasRouter());
  app.use('/api', createClientesRouter());
  app.use('/api', createCortesRouter());
  app.use('/api', createPlanejamentoRouter());
  app.use('/api', createMrpRouter());
  app.use('/api', createQualidadeRouter());
  app.use('/api', createRncRouter());
  app.use('/api', createCustosRouter());
  app.use('/api', createProgramacaoRouter());

  // API desconhecida: 404 em JSON em vez de cair no index.html
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Rota não encontrada' }));
  return app;
}
