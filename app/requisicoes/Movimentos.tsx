import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Undo2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { api, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { q4 } from '@/lib/estoque';

/** Entregas e devoluções da requisição, com a devolução de sobra e o estorno */
export const Movimentos: React.FC<{ id: number; onMudou: () => void }> = ({ id, onMudou }) => {
  const { pode } = useContexto();
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [motivos, setMotivos] = useState<Registro[]>([]);
  const [acao, setAcao] = useState<{ tipo: 'devolver' | 'estornar'; k: Registro; quantidade: string; motivo: number | null } | null>(null);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(async () => {
    try {
      const [l, m] = await Promise.all([api(`/api/requisicoes/${id}/movimentos`), api('/api/motivos')]);
      setLinhas(l);
      setMotivos(m);
    } catch (e: any) {
      setErro(e.message);
    }
  }, [id]);
  useEffect(() => void recarregar(), [recarregar]);
  useEffect(() => {
    if (acao) document.querySelector<HTMLElement>('[role=dialog] input, [role=dialog] select')?.focus();
  }, [acao?.tipo, acao?.k.id]);
  if (!linhas.length) return erro ? <AvisoErro mensagem={erro} onFechar={() => setErro('')} /> : null;

  const resta = (k: Registro) => q4(Number(k.quantidade) - Number(k.devolvido));
  const abrir = (tipo: 'devolver' | 'estornar', k: Registro) => setAcao({ tipo, k, quantidade: '', motivo: null });
  const devolvendo = acao?.tipo === 'devolver';
  const tipoMotivo = devolvendo ? 'consumo' : 'estorno';
  const opcoes = motivos.filter((m) => m.tipo === tipoMotivo);
  const riscada = (k: Registro, v: React.ReactNode) => <span className={Number(k.estornado) ? 'line-through text-stone-400 dark:text-stone-500' : ''}>{v}</span>;

  return (
    <section>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">Entregas e devoluções</h3>
      <ListaCrm id="requisicao_movimentos" linhas={linhas} chave={(k) => k.id!} buscar={false} paginar={false} className="max-h-[45vh]" colunas={[
        { key: 'quando', label: 'Data', alinhar: 'centro', largura: 120 },
        { key: 'tipo', label: 'Movimento', largura: 160, render: (k) => `${k.tipo === 'devolucao' ? `Devolução ${k.documento}` : 'Entrega'}${Number(k.estornado) ? ' (estornada)' : ''}` },
        { key: 'produto', label: 'Material', largura: 210, render: (k) => `${k.sku} — ${k.produto}${k.variante ? ` — ${k.variante}` : ''}` },
        { key: 'numero_lote', label: 'Lote', largura: 100 },
        { key: 'localizacao', label: 'Localização', largura: 100 },
        { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 95, render: (k) => riscada(k, `${qtd(k.quantidade)} ${k.unidade}`) },
        { key: 'custo_unitario', label: 'Custo un. (R$)', alinhar: 'numero', largura: 110, render: (k) => Number(k.custo_unitario).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) },
        { key: 'valor', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (k) => riscada(k, moeda(Number(k.quantidade) * Number(k.custo_unitario))) },
        { key: 'motivo', label: 'Motivo', largura: 150 },
        { key: 'usuario', label: 'Por', largura: 120 },
      ]} acoes={(k) => (
        <>
          {pode('pcp.almox.atender') && k.tipo === 'requisicao' && !Number(k.estornado) && resta(k) > 0 ? <BotaoAcao icone={Undo2} titulo="Devolver" descricao="A sobra volta ao lote e à localização de onde saiu" onClick={() => abrir('devolver', k)} /> : <Vazio icone={Undo2} titulo="Devolver" />}
          {pode('pcp.estornar') && !Number(k.estornado) && !Number(k.devolvido) ? <BotaoAcao icone={RotateCcw} titulo="Estornar" descricao="Desfaz este movimento no estoque (pede o motivo)" tom="perigo" onClick={() => abrir('estornar', k)} /> : <Vazio icone={RotateCcw} titulo="Estornar" />}
        </>
      )} />
      {acao && (
        <ConfirmDialog titulo={devolvendo ? 'Devolver sobra' : `Estornar a ${acao.k.tipo === 'devolucao' ? 'devolução' : 'entrega'}`} tom={devolvendo ? 'normal' : 'perigo'} confirmar={devolvendo ? 'Devolver' : 'Estornar'} desistir="Voltar" onCancelar={() => setAcao(null)}
          mensagem={devolvendo
            ? `${acao.k.produto}, lote ${acao.k.numero_lote}: volta para ${acao.k.localizacao} pelo custo da entrega. Pode devolver até ${qtd(resta(acao.k))} ${acao.k.unidade}.`
            : `${qtd(acao.k.quantidade)} ${acao.k.unidade} de ${acao.k.produto}, lote ${acao.k.numero_lote}: ${acao.k.tipo === 'devolucao' ? `sai de novo de ${acao.k.localizacao}` : `volta para ${acao.k.localizacao} e a requisição reabre`}.`}
          onConfirmar={async () => {
            if (devolvendo) await api(`/api/requisicoes/${id}/devolver`, 'POST', { motivo_id: acao.motivo, itens: [{ consumo_id: acao.k.id, quantidade: acao.quantidade, devolvido: acao.k.devolvido }] });
            else await api(`/api/consumos/${acao.k.id}/estornar`, 'POST', { motivo_id: acao.motivo });
            setAcao(null);
            await recarregar();
            onMudou();
          }}>
          <div className="space-y-3">
            {devolvendo && <div><label className={LABEL_CLASS}>Quantidade ({acao.k.unidade})</label><div className="mt-1"><NumberField required scale={4} value={acao.quantidade} onChange={(quantidade) => setAcao({ ...acao, quantidade })} className={INPUT_CLASS} /></div></div>}
            <div>
              <label className={LABEL_CLASS}>Motivo</label>
              <div className="mt-1"><Escolha obrigatorio valor={acao.motivo} onMuda={(motivo) => setAcao({ ...acao, motivo })} vazio="Escolha…" opcoes={opcoes} rotulo={(m) => m.descricao} /></div>
              {!opcoes.some((m) => Number(m.ativo)) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Cadastre antes um motivo do tipo {devolvendo ? 'Consumo' : 'Estorno'}, em Fábrica › Motivos.</p>}
            </div>
          </div>
        </ConfirmDialog>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </section>
  );
};
