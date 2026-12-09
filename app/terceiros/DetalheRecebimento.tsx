import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { nomeSituacao } from '@/lib/ops';
import { FINALIDADES } from './Nova';

export const SITUACOES_CLIENTE: Record<string, string> = { aberta: 'Conosco', retorno_parcial: 'Devolvido em parte', retornada: 'Devolvido', cancelada: 'Cancelado' };
const TITULO = 'mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400';
const comVariante = (x: Registro) => `${x.produto}${x.variante ? ` — ${x.variante}` : ''}`;

/** Recebimento de material do cliente: itens, ordens que o usam, produto pronto e devoluções */
export const DetalheRecebimento: React.FC<{ id: number; onVoltar: () => void }> = ({ id, onVoltar }) => {
  const { pode } = useContexto();
  const [d, setD] = useState<Registro | null>(null);
  const [estornar, setEstornar] = useState<Registro | null>(null);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(() => api(`/api/recebimentos/${id}`).then(setD).catch((e) => setErro(e.message)), [id]);
  useEffect(() => void recarregar(), [recarregar]);
  const r = d?.r;
  const linhas: Registro[] = (d?.devolucoes ?? []).flatMap((t: Registro) => t.linhas.map((l: Registro, i: number) => ({ ...l, t, primeira: i === 0 })));
  const riscada = (l: Registro, v: React.ReactNode) => <span className={l.t.status === 'cancelado' ? 'line-through text-stone-400 dark:text-stone-500' : ''}>{v}</span>;
  const oque = (l: Registro) => (l.quantidade_produto !== null ? `Produto pronto ${qtd(l.quantidade_produto)}` : [Number(l.quantidade) && `Devolvido ${qtd(l.quantidade)}`, Number(l.quantidade_perda) && `Perda de ${qtd(l.quantidade_perda)}`].filter(Boolean).join(' e '));

  return (
    <>
      <TelaCheia larga rodape={r ? `Recebimento ${r.numero} • ${SITUACOES_CLIENTE[r.status]} • lançado por ${r.usuario ?? '—'}` : 'Recebimento'} onVoltar={onVoltar}>
        {!d ? <Loader2 className="w-5 h-5 animate-spin text-stone-400" /> : (
          <>
            <ResumoRegistro titulo={`Recebimento ${r.numero} • ${SITUACOES_CLIENTE[r.status]}`} nome={r.pessoa}
              descricao={[`recebido em ${dataBr(r.data_envio)}`, FINALIDADES[r.finalidade], r.nfe_chave_terceiro && `NF ${Number(r.nfe_chave_terceiro.slice(25, 34))}`, r.previsao_retorno && `devolução prevista para ${dataBr(r.previsao_retorno)}`, r.observacoes].filter(Boolean).join(' • ')} />
            <section>
              <h3 className={TITULO}>Material recebido</h3>
              <ListaCrm id="recebimento_itens" linhas={d.itens as Registro[]} chave={(i) => i.id!} buscar={false} paginar={false} className="max-h-[40vh]" colunas={[
                { key: 'sku', label: 'Código', largura: 100 },
                { key: 'produto', label: 'Material', largura: 220, render: comVariante },
                { key: 'numero_lote', label: 'Lote', largura: 100, render: (i) => (i.numero_lote === '0' ? '' : i.numero_lote) },
                { key: 'quantidade', label: 'Recebido', alinhar: 'numero', largura: 100, render: (i) => `${qtd(i.quantidade)} ${i.unidade}` },
                { key: 'quantidade_consumida', label: 'Usado', alinhar: 'numero', largura: 80, render: (i) => qtd(i.quantidade_consumida) },
                { key: 'quantidade_retornada', label: 'Devolvido', alinhar: 'numero', largura: 85, render: (i) => qtd(i.quantidade_retornada) },
                { key: 'quantidade_perda', label: 'Perda', alinhar: 'numero', largura: 80, render: (i) => qtd(i.quantidade_perda) },
                { key: 'saldo', label: 'Conosco', alinhar: 'numero', largura: 90, render: (i) => (r.status === 'cancelada' ? '' : <b>{qtd(i.saldo)}</b>) },
                { key: 'livre', label: 'Fora das ordens', alinhar: 'numero', largura: 115, render: (i) => (r.status === 'cancelada' ? '' : qtd(i.livre)) },
                { key: 'valor', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (i) => moeda(Number(i.quantidade) * Number(i.valor_unitario)) },
              ]} />
            </section>
            {d.ordens.length > 0 && (
              <section>
                <h3 className={TITULO}>Ordens que usam este material</h3>
                <ListaCrm id="recebimento_ordens" linhas={d.ordens as Registro[]} chave={(o) => o.id!} buscar={false} paginar={false} colunas={[
                  { key: 'numero', label: 'OP', alinhar: 'numero', largura: 70 },
                  { key: 'produto', label: 'Produto', largura: 260 },
                  { key: 'status', label: 'Situação', largura: 110, render: (o) => nomeSituacao(o.status) },
                  { key: 'quantidade_produzida', label: 'Pronto', alinhar: 'numero', largura: 120, render: (o) => `${qtd(o.quantidade_produzida)} de ${qtd(o.quantidade_planejada)} ${o.unidade}` },
                ]} />
              </section>
            )}
            {d.prontos.length > 0 && (
              <section>
                <h3 className={TITULO}>Produto feito com este material</h3>
                <ListaCrm id="recebimento_prontos" linhas={d.prontos as Registro[]} chave={(p) => p.chave} buscar={false} paginar={false} colunas={[
                  { key: 'sku', label: 'Código', largura: 100 },
                  { key: 'produto', label: 'Produto', largura: 260, render: comVariante },
                  { key: 'feito', label: 'Feito', alinhar: 'numero', largura: 100, render: (p) => `${qtd(p.feito)} ${p.unidade}` },
                  { key: 'devolvido', label: 'Devolvido', alinhar: 'numero', largura: 100, render: (p) => qtd(p.devolvido) },
                  { key: 'pronto', label: 'Pronto para devolver', alinhar: 'numero', largura: 150, render: (p) => <b>{qtd(p.pronto)}</b> },
                ]} />
              </section>
            )}
            {linhas.length > 0 && (
              <section>
                <h3 className={TITULO}>Devoluções</h3>
                <ListaCrm id="recebimento_devolucoes" linhas={linhas} chave={(l) => l.id!} buscar={false} paginar={false} className="max-h-[45vh]" colunas={[
                  { key: 'devolucao', label: 'Devolução', largura: 110, render: (l) => `${l.t.numero}${l.t.status === 'cancelado' ? ' (estornada)' : ''}` },
                  { key: 'data', label: 'Data', alinhar: 'centro', largura: 95, render: (l) => dataBr(l.t.data) },
                  { key: 'produto', label: 'Item', largura: 240, render: (l) => `${l.sku} — ${comVariante(l)}` },
                  { key: 'oque', label: 'O que voltou', largura: 190, render: (l) => riscada(l, oque(l)) },
                  { key: 'valor_servico', label: 'Serviço (R$)', alinhar: 'numero', largura: 100, render: (l) => (l.primeira ? riscada(l, moeda(l.t.valor_servico)) : '') },
                  { key: 'usuario', label: 'Por', largura: 120, render: (l) => l.t.usuario },
                ]} acoes={(l) => (pode('pcp.estornar') && l.primeira && l.t.status === 'concluido' ? <BotaoAcao icone={RotateCcw} titulo="Estornar" descricao="Desfaz a devolução inteira (pede confirmação)" tom="perigo" onClick={() => setEstornar(l.t)} /> : <Vazio icone={RotateCcw} titulo="Estornar" />)} />
              </section>
            )}
          </>
        )}
      </TelaCheia>
      {estornar && (
        <ConfirmDialog titulo={`Estornar a devolução ${estornar.numero}`} confirmar="Estornar" desistir="Voltar" onCancelar={() => setEstornar(null)}
          mensagem="Desfaz a devolução inteira: o material e o produto voltam a constar conosco."
          onConfirmar={async () => {
            await api(`/api/devolucoes/${estornar.id}/estornar`, 'POST', {});
            setEstornar(null);
            await recarregar();
          }} />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
