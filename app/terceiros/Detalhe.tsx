import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LABEL_CLASS, ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { FINALIDADES } from './Nova';

export const SITUACOES: Record<string, string> = { enviada: 'Com o terceiro', retorno_parcial: 'Voltou em parte', retornada: 'Retornada', cancelada: 'Cancelada' };
const TITULO = 'mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400';

/** O que aconteceu em cada linha do retorno. Sem movimento de estoque = peça em produção */
const destino = (l: Registro) => {
  const [q, perda, feita] = [l.quantidade, l.quantidade_perda, l.quantidade_produto].map(Number);
  if (l.movimento === 'transferencia') return `Voltou ${qtd(q)}`;
  if (l.movimento) return q ? `Usado ${qtd(q)}` : `Perda de ${qtd(perda)}`;
  return [(q || feita) && `${qtd(q || feita)} boas`, perda && `${qtd(perda)} de refugo`].filter(Boolean).join(' e ') || 'Só refugo';
};

/** Remessa: itens, retornos e o estorno de cada um */
export const Detalhe: React.FC<{ id: number; onVoltar: () => void }> = ({ id, onVoltar }) => {
  const { pode } = useContexto();
  const [d, setD] = useState<Registro | null>(null);
  const [motivos, setMotivos] = useState<Registro[]>([]);
  const [acao, setAcao] = useState<{ t: Registro; motivo: number | null } | null>(null);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(async () => {
    try {
      const [x, m] = await Promise.all([api(`/api/remessas/${id}`), api('/api/motivos')]);
      setD(x);
      setMotivos(m.filter((y: Registro) => y.tipo === 'estorno'));
    } catch (e: any) {
      setErro(e.message);
    }
  }, [id]);
  useEffect(() => void recarregar(), [recarregar]);
  useEffect(() => {
    if (acao) document.querySelector<HTMLElement>('[role=dialog] select')?.focus();
  }, [acao?.t.id]);
  const r = d?.r;
  // Uma linha por item; a nota, o valor e o estorno são do retorno inteiro e ficam na primeira dele
  const linhas: Registro[] = (d?.retornos ?? []).flatMap((t: Registro) => t.linhas.map((l: Registro, i: number) => ({ ...l, t, primeira: i === 0 })));
  const riscada = (l: Registro, v: React.ReactNode) => <span className={l.t.status === 'cancelado' ? 'line-through text-stone-400 dark:text-stone-500' : ''}>{v}</span>;

  return (
    <>
      <TelaCheia larga rodape={r ? `Remessa ${r.numero} • ${SITUACOES[r.status]} • enviada por ${r.usuario ?? '—'} em ${dataBr(r.data_envio)}` : 'Remessa'} onVoltar={onVoltar}>
        {!d ? <Loader2 className="w-5 h-5 animate-spin text-stone-400" /> : (
          <>
            <ResumoRegistro titulo={`Remessa ${r.numero} • ${SITUACOES[r.status]}`} nome={r.pessoa}
              descricao={[r.op ? `OP ${r.op} — ${r.produto} — ${r.operacao}` : 'Avulsa', FINALIDADES[r.finalidade], r.previsao_retorno && `volta prevista para ${dataBr(r.previsao_retorno)}`, r.observacoes].filter(Boolean).join(' • ')} />
            <section>
              <h3 className={TITULO}>Itens enviados</h3>
              <ListaCrm id="remessa_itens" linhas={d.itens as Registro[]} chave={(i) => i.id!} buscar={false} paginar={false} className="max-h-[40vh]" colunas={[
                { key: 'sku', label: 'Código', largura: 100 },
                { key: 'produto', label: 'Item', largura: 220, render: (i) => `${i.produto}${i.variante ? ` — ${i.variante}` : ''}` },
                { key: 'numero_lote', label: 'Lote', largura: 110, render: (i) => i.numero_lote ?? 'Em produção' },
                { key: 'origem', label: 'Saiu de', largura: 90 },
                { key: 'quantidade', label: 'Enviado', alinhar: 'numero', largura: 100, render: (i) => `${qtd(i.quantidade)} ${i.unidade}` },
                { key: 'quantidade_retornada', label: 'Voltou', alinhar: 'numero', largura: 80, render: (i) => qtd(i.quantidade_retornada) },
                { key: 'quantidade_consumida', label: 'Usado', alinhar: 'numero', largura: 80, render: (i) => qtd(i.quantidade_consumida) },
                { key: 'quantidade_perda', label: 'Perda', alinhar: 'numero', largura: 80, render: (i) => qtd(i.quantidade_perda) },
                { key: 'saldo', label: 'Com o terceiro', alinhar: 'numero', largura: 115, render: (i) => (r.status === 'cancelada' ? '' : <b>{qtd(i.saldo)}</b>) },
                { key: 'valor', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (i) => moeda(Number(i.quantidade) * Number(i.valor_unitario)) },
              ]} />
            </section>
            {linhas.length > 0 && (
              <section>
                <h3 className={TITULO}>Retornos</h3>
                <ListaCrm id="remessa_retornos" linhas={linhas} chave={(l) => l.id!} buscar={false} paginar={false} className="max-h-[45vh]" colunas={[
                  { key: 'retorno', label: 'Retorno', largura: 110, render: (l) => `${l.t.numero}${l.t.status === 'cancelado' ? ' (estornado)' : ''}` },
                  { key: 'data', label: 'Data', alinhar: 'centro', largura: 95, render: (l) => dataBr(l.t.data) },
                  { key: 'produto', label: 'Item', largura: 230, render: (l) => `${l.sku} — ${l.produto}${l.variante ? ` — ${l.variante}` : ''}` },
                  { key: 'numero_lote', label: 'Lote', largura: 90 },
                  { key: 'destino', label: 'O que aconteceu', largura: 170, render: (l) => riscada(l, destino(l)) },
                  { key: 'numero_nf', label: 'Nota', alinhar: 'numero', largura: 80, render: (l) => (l.primeira ? l.t.numero_nf ?? (l.t.nfe_chave_terceiro ? Number(l.t.nfe_chave_terceiro.slice(25, 34)) : '') : '') },
                  { key: 'valor_servico', label: 'Serviço (R$)', alinhar: 'numero', largura: 100, render: (l) => (l.primeira ? riscada(l, moeda(l.t.valor_servico)) : '') },
                  { key: 'usuario', label: 'Por', largura: 120, render: (l) => l.t.usuario },
                ]} acoes={(l) => (pode('pcp.estornar') && l.primeira && l.t.status === 'concluido' ? <BotaoAcao icone={RotateCcw} titulo="Estornar" descricao="Desfaz o retorno inteiro (pede o motivo)" tom="perigo" onClick={() => setAcao({ t: l.t, motivo: null })} /> : <Vazio icone={RotateCcw} titulo="Estornar" />)} />
              </section>
            )}
          </>
        )}
      </TelaCheia>
      {acao && (
        <ConfirmDialog titulo={`Estornar o retorno ${acao.t.numero}`} confirmar="Estornar" desistir="Voltar" onCancelar={() => setAcao(null)}
          mensagem={`Desfaz o retorno inteiro: tudo volta a constar com o terceiro${r?.op ? `, e o apontamento, a entrada e o consumo dele na OP ${r.op} são estornados` : ''}.`}
          onConfirmar={async () => {
            await api(`/api/retornos/${acao.t.id}/estornar`, 'POST', { motivo_id: acao.motivo });
            setAcao(null);
            await recarregar();
          }}>
          <label className={LABEL_CLASS}>Motivo</label>
          <div className="mt-1"><Escolha obrigatorio valor={acao.motivo} onMuda={(motivo) => setAcao({ ...acao, motivo })} vazio="Escolha…" opcoes={motivos} rotulo={(m) => m.descricao} /></div>
          {!motivos.some((m) => Number(m.ativo)) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Cadastre antes um motivo do tipo Estorno, em Fábrica › Motivos.</p>}
        </ConfirmDialog>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
