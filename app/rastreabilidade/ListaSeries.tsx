import React from 'react';
import type { Registro } from '@/components/Cadastro';
import { ListaCrm } from '@/components/ListaCrm';
import { dataBr } from '@/lib/api';
import { situacaoSerie } from '@/lib/ops';
import { comVariante } from '@/app/ops/partes';

/** Lista de séries: na OP e na Rastreabilidade */
export const ListaSeries: React.FC<{ id: string; linhas: Registro[]; naOp?: boolean; carregando?: boolean; vazio: string; onAbrir: (id: number) => void }> = ({ id, linhas, naOp, carregando, vazio, onAbrir }) => (
  <ListaCrm id={id} linhas={linhas} chave={(r) => r.id!} carregando={carregando} vazio={vazio} buscar={!naOp} paginar={!naOp} className={naOp ? 'max-h-[60vh]' : 'flex-1'} onEditar={(r) => onAbrir(r.id!)} colunas={[
    { key: 'numero_serie', label: 'Número de série', largura: 130 },
    { key: 'situacao', label: 'Situação', largura: 160, render: situacaoSerie },
    ...(naOp ? [{ key: 'variante', label: 'Variante', largura: 140 }] : [
      { key: 'sku', label: 'Código', largura: 110 },
      { key: 'produto', label: 'Produto', largura: 260, render: comVariante },
      { key: 'op', label: 'OP', alinhar: 'numero' as const, largura: 70 },
    ]),
    { key: 'revisao', label: 'Revisão da ficha', alinhar: 'numero', largura: 115 },
    { key: 'lote', label: 'Lote', largura: 130, render: (r) => (r.lote === '0' ? '' : r.lote) },
    { key: 'componentes', label: 'Componentes', alinhar: 'numero', largura: 100 },
    { key: 'produzido_em', label: 'Produção', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.produzido_em) },
    { key: 'nota', label: 'Venda', largura: 100 },
    { key: 'cliente', label: 'Cliente', largura: 200 },
  ]} />
);
