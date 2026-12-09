import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Escolha, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LABEL_CLASS } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { TIPOS_PRODUCAO } from '@/lib/ops';
import { comVariante } from './partes';

/** Sem movimento de estoque = ordem do cliente: o material é dele e o produto fica pronto para devolver */
const movimento = (r: Registro) => {
  if (r.tipo === 'devolucao') return 'Volta ao saldo do cliente';
  if (r.tipo === 'backflush') return Number(r.sem_estoque) ? 'Baixa do material do cliente' : 'Baixa de material';
  return Number(r.sem_estoque) ? 'Pronto para o cliente' : `Entrada de ${TIPOS_PRODUCAO[r.tipo].toLowerCase()}`;
};

/** Entradas da ordem, tudo o que cada uma movimentou e as baixas das operações. O estorno é da entrada inteira, na primeira linha dela; o que veio do apontamento volta estornando o apontamento */
export const Entradas: React.FC<{ linhas: Registro[]; motivos: Registro[]; fechada: boolean; onMudou: () => Promise<void> }> = ({ linhas, motivos, fechada, onMudou }) => {
  const { pode, perfis } = useContexto();
  const [estornar, setEstornar] = useState<{ r: Registro; motivo: number | null } | null>(null);
  const opcoes = motivos.filter((m) => m.tipo === 'estorno');
  const riscada = (r: Registro, v: React.ReactNode) => <span className={Number(r.estornado) ? 'line-through text-stone-400 dark:text-stone-500' : ''}>{v}</span>;

  return (
    <>
      <ListaCrm id="op_entradas" linhas={linhas} chave={(r) => r.chave} buscar={false} paginar={false} className="max-h-[60vh]" vazio="Nada entrou nem foi baixado nesta ordem." colunas={[
        { key: 'numero', label: 'Entrada', alinhar: 'numero', largura: 70 },
        { key: 'quando', label: 'Data', alinhar: 'centro', largura: 145 },
        { key: 'tipo', label: 'Movimento', largura: 210, render: (r) => `${movimento(r)}${Number(r.estornado) ? ' (estornada)' : ''}` },
        { key: 'operacao', label: 'Pela operação', largura: 150 },
        { key: 'produto', label: 'Produto', largura: 260, render: (r) => `${r.sku} — ${comVariante(r)}` },
        { key: 'numero_lote', label: 'Lote', largura: 110 },
        { key: 'localizacao', label: 'Localização', largura: 100 },
        { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 110, render: (r) => riscada(r, `${r.tipo === 'backflush' ? '−' : r.tipo === 'devolucao' ? '+' : ''}${qtd(r.quantidade)} ${r.unidade}`) },
        ...(perfis.usa_custos && linhas.some((r) => !Number(r.sem_estoque)) ? [
          { key: 'custo_unitario', label: 'Custo un. (R$)', alinhar: 'numero' as const, largura: 110, render: (r: Registro) => Number(r.custo_unitario).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) },
          { key: 'valor', label: 'Valor (R$)', alinhar: 'numero' as const, largura: 100, render: (r: Registro) => riscada(r, moeda(Number(r.quantidade) * Number(r.custo_unitario))) },
        ] : []),
        { key: 'usuario', label: 'Por', largura: 130 },
      ]} acoes={(r) => (pode('pcp.estornar') && !fechada && r.primeira && !r.apontamento_id && !Number(r.estornado)
        ? <BotaoAcao icone={RotateCcw} titulo="Estornar" descricao="Desfaz a entrada inteira no estoque (pede o motivo)" tom="perigo" onClick={() => setEstornar({ r, motivo: null })} />
        : <Vazio icone={RotateCcw} titulo="Estornar" />)} />
      {estornar && (
        <ConfirmDialog titulo={`Estornar a entrada ${estornar.r.numero}`} confirmar="Estornar" desistir="Voltar" onCancelar={() => setEstornar(null)}
          mensagem={Number(estornar.r.sem_estoque) ? 'O produto deixa de constar como pronto para o cliente, o material dele volta ao saldo do recebimento e o nosso volta aos lotes de onde saiu. A ordem reabre.' : 'O que entrou sai do estoque e os materiais baixados voltam aos lotes de onde saíram, pelos mesmos custos. A ordem reabre; as requisições canceladas na conclusão não voltam.'}
          onConfirmar={async () => {
            await api(`/api/producoes/${estornar.r.entrada}/estornar`, 'POST', { motivo_id: estornar.motivo });
            setEstornar(null);
            await onMudou();
          }}>
          <label className={LABEL_CLASS}>Motivo</label>
          <div className="mt-1"><Escolha obrigatorio valor={estornar.motivo} onMuda={(motivo) => setEstornar({ ...estornar, motivo })} vazio="Escolha…" opcoes={opcoes} rotulo={(m) => m.descricao} /></div>
          {!opcoes.some((m) => Number(m.ativo)) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Cadastre antes um motivo do tipo Estorno, em Fábrica › Motivos.</p>}
        </ConfirmDialog>
      )}
    </>
  );
};
