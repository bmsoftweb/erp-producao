import express from 'express';
import { createAuthRouter } from './auth.js';
import { conferirModulo } from './moduloLiberado.js';
import { createConfigRouter } from './config.js';
import { createEngenhariaRouter } from './engenharia.js';
import { createFabricaRouter } from './fabrica.js';
import { createFichasRouter } from './fichas.js';
import { createItensRouter } from './itens.js';
import { createOpsRouter } from './ops.js';
import { createPermissoesRouter } from './permissoes.js';
import { createPesquisasRouter } from './pesquisas.js';

/**
 * App Express só com a API (/api/*). Usado pelo servidor local (server.ts), que põe o front-end por cima,
 * e pela função da Vercel (api/index.ts).
 */
export function createApp() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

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

  // API desconhecida: 404 em JSON em vez de cair no index.html
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Rota não encontrada' }));
  return app;
}
