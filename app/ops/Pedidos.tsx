import React, { useState } from 'react';
import { PackageOpen, Receipt, TriangleAlert } from 'lucide-react';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';

const SITUACOES: Record<string, string> = { aberto: 'Aberto', parcial: 'Faturado em parte', faturado: 'Faturado', baixado: 'Baixado' };
const mudanca = (r: Registro) =>
  !r.mudou ? (r.sobra > 0 ? 'Reservado além do que o pedido precisa' : '') : r.situacao === 'baixado' ? 'O pedido foi baixado' : r.cancelado ? 'O item foi cancelado no pedido' : r.trocou ? 'A variante mudou no pedido' : `O pedido agora é de ${qtd(r.pedida)}`;

/** Pedidos que a ordem atende, com a reserva de cada um e o alerta do que mudou no erp-vendas depois dela */
export const Pedidos: React.FC<{ op: number; linhas: Registro[]; faturar: string | null; bloqueado: boolean; onMudou: () => Promise<void> }> = ({ op, linhas, faturar, bloqueado, onMudou }) => {
  const { pode } = useContexto();
  const [liberar, setLiberar] = useState<Registro | null>(null);
  const alertas = linhas.filter(mudanca);
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xs font-semibold">Pedidos atendidos</h2>
        <span title={faturar ? 'Abre Faturar pedidos no erp-vendas' : 'Configure VENDAS_URL no .env'}>
          <button type="button" disabled={!faturar} onClick={() => window.open(faturar!, '_blank', 'noopener')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800">
            <Receipt className="w-3.5 h-3.5" /> Faturar pedido
          </button>
        </span>
      </div>
      {alertas.length > 0 && (
        <div role="alert" className="flex gap-2 max-w-6xl rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          <TriangleAlert className="w-4 h-4 shrink-0" />
          <div>{alertas.map((r) => <p key={r.id}><b>Pedido {r.pedido}:</b> {mudanca(r)}. {r.sobra > 0 ? `Há ${qtd(r.sobra)} reservados que podem ser liberados.` : 'A ordem continua como está: ajuste ou cancele, se for o caso.'}</p>)}</div>
        </div>
      )}
      <ListaCrm id="op_pedidos" linhas={linhas} chave={(r) => r.id!} buscar={false} paginar={false} className="max-h-[40vh]" colunas={[
        { key: 'pedido', label: 'Pedido', alinhar: 'numero', largura: 80 },
        { key: 'data_emissao', label: 'Emissão', alinhar: 'centro', largura: 95, render: (r) => dataBr(r.data_emissao) },
        { key: 'cliente', label: 'Cliente', largura: 240 },
        { key: 'variante', label: 'Variante', largura: 120 },
        { key: 'pedida', label: 'No pedido', alinhar: 'numero', largura: 95, render: (r) => qtd(r.pedida) },
        { key: 'quantidade', label: 'Nesta OP', alinhar: 'numero', largura: 95, render: (r) => qtd(r.quantidade) },
        { key: 'reservado', label: 'Reservado', alinhar: 'numero', largura: 95, render: (r) => qtd(r.reservado) },
        { key: 'pendente', label: 'A entregar', alinhar: 'numero', largura: 95, render: (r) => qtd(r.pendente) },
        { key: 'situacao', label: 'Situação', alinhar: 'centro', largura: 130, render: (r) => (r.cancelado ? 'Item cancelado' : SITUACOES[r.situacao] ?? r.situacao) },
      ]} acoes={(r) => (pode('pcp.op.criar') && !bloqueado && r.sobra > 0
        ? <BotaoAcao icone={PackageOpen} titulo="Liberar reserva" rotulo="Liberar" descricao="O que o pedido não precisa mais volta a ficar livre" onClick={() => setLiberar(r)} />
        : <Vazio icone={PackageOpen} titulo="Liberar reserva" />)} />
      {liberar && (
        <ConfirmDialog titulo="Liberar reserva" confirmar="Liberar" tom="normal" desistir="Voltar" onCancelar={() => setLiberar(null)} mensagem={`${qtd(liberar.sobra)} reservados para o pedido ${liberar.pedido} voltam a ficar livres para outra venda.`}
          onConfirmar={async () => {
            await api(`/api/ops/${op}/pedidos/${liberar.id}/liberar`, 'POST', {});
            setLiberar(null);
            await onMudou();
          }} />
      )}
    </section>
  );
};
