import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Login from './app/page';
import Itens from './app/itens/page';
import Fichas from './app/fichas/page';
import Ops from './app/ops/page';
import Operacoes from './app/operacoes/page';
import Departamentos from './app/departamentos/page';
import Centros from './app/centros/page';
import Calendarios from './app/calendarios/page';
import Operadores from './app/operadores/page';
import Motivos from './app/motivos/page';
import Configuracoes from './app/configuracoes/page';
import { LayoutApp } from '@/components/LayoutApp';

/** Uma rota por tela */
export const App: React.FC = () => (
  <Routes>
    <Route path="/" element={<Login />} />
    <Route element={<LayoutApp />}>
      <Route path="/itens" element={<Itens />} />
      <Route path="/fichas" element={<Fichas />} />
      <Route path="/ops" element={<Ops />} />
      <Route path="/operacoes" element={<Operacoes />} />
      <Route path="/departamentos" element={<Departamentos />} />
      <Route path="/centros" element={<Centros />} />
      <Route path="/calendarios" element={<Calendarios />} />
      <Route path="/operadores" element={<Operadores />} />
      <Route path="/motivos" element={<Motivos />} />
      <Route path="/configuracoes" element={<Configuracoes />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
);
