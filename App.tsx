import React, { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Login from './app/page';
import Itens from './app/itens/page';
import Fichas from './app/fichas/page';
import Pedidos from './app/pedidos/page';
import Ops from './app/ops/page';
import Rastreabilidade from './app/rastreabilidade/page';
import Terceiros from './app/terceiros/page';
import Cortes from './app/cortes/page';
import Planejamento from './app/planejamento/page';
import Mrp from './app/mrp/page';
import Programacao from './app/programacao/page';
import Requisicoes from './app/requisicoes/page';
import Almoxarifados from './app/almoxarifados/page';
import Operacoes from './app/operacoes/page';
import PlanosInspecao from './app/planos-inspecao/page';
import Inspecoes from './app/inspecoes/page';
import Rnc from './app/rnc/page';
import Custos from './app/custos/page';
import Departamentos from './app/departamentos/page';
import Centros from './app/centros/page';
import Calendarios from './app/calendarios/page';
import Operadores from './app/operadores/page';
import Terminais from './app/terminais/page';
import Motivos from './app/motivos/page';
import Configuracoes from './app/configuracoes/page';
import { LayoutApp } from '@/components/LayoutApp';

// Só quem imprime baixa o gerador de QR e código de barras
const ImprimirOp = lazy(() => import('./app/impressao/ImprimirOp'));
const FichaCorte = lazy(() => import('./app/impressao/FichaCorte'));
const Separacao = lazy(() => import('./app/impressao/Separacao'));
const FichaTecnica = lazy(() => import('./app/impressao/FichaTecnica'));
const Etiquetas = lazy(() => import('./app/impressao/Etiquetas'));
const Crachas = lazy(() => import('./app/impressao/Crachas'));
const Chao = lazy(() => import('./app/chao/page'));

/** Uma rota por tela */
export const App: React.FC = () => (
  <Routes>
    <Route path="/" element={<Login />} />
    <Route path="/imprimir-op/:id" element={<Suspense><ImprimirOp /></Suspense>} />
    <Route path="/imprimir-corte/:id" element={<Suspense><FichaCorte /></Suspense>} />
    <Route path="/imprimir-separacao/:id" element={<Suspense><Separacao /></Suspense>} />
    <Route path="/imprimir-ficha/:id" element={<Suspense><FichaTecnica /></Suspense>} />
    <Route path="/etiquetas-op/:id" element={<Suspense><Etiquetas /></Suspense>} />
    <Route path="/imprimir-crachas" element={<Suspense><Crachas tipo="crachas" /></Suspense>} />
    <Route path="/imprimir-placas" element={<Suspense><Crachas tipo="placas" /></Suspense>} />
    <Route path="/chao" element={<Suspense><Chao /></Suspense>} />
    <Route element={<LayoutApp />}>
      <Route path="/itens" element={<Itens />} />
      <Route path="/fichas" element={<Fichas />} />
      <Route path="/pedidos" element={<Pedidos />} />
      <Route path="/ops" element={<Ops />} />
      <Route path="/requisicoes" element={<Requisicoes />} />
      <Route path="/cortes" element={<Cortes />} />
      <Route path="/planejamento" element={<Planejamento />} />
      <Route path="/mrp" element={<Mrp />} />
      <Route path="/programacao" element={<Programacao />} />
      <Route path="/terceiros" element={<Terceiros />} />
      <Route path="/rastreabilidade" element={<Rastreabilidade />} />
      <Route path="/almoxarifados" element={<Almoxarifados />} />
      <Route path="/operacoes" element={<Operacoes />} />
      <Route path="/planos-inspecao" element={<PlanosInspecao />} />
      <Route path="/inspecoes" element={<Inspecoes />} />
      <Route path="/rnc" element={<Rnc />} />
      <Route path="/custos" element={<Custos />} />
      <Route path="/departamentos" element={<Departamentos />} />
      <Route path="/centros" element={<Centros />} />
      <Route path="/calendarios" element={<Calendarios />} />
      <Route path="/operadores" element={<Operadores />} />
      <Route path="/terminais" element={<Terminais />} />
      <Route path="/motivos" element={<Motivos />} />
      <Route path="/configuracoes" element={<Configuracoes />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
);
