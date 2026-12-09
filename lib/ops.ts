/** Rótulos e cores das ordens de produção (OP, OF e operação usam as mesmas cores) */

const CINZA = 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300';
const APAGADO = 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500';
const AZUL = 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300';
const VERDE = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300';
const AMBAR = 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';

export const SITUACOES_OP: Record<string, string> = {
  planejada: 'Planejada', firmada: 'Confirmada', liberada: 'Liberada', em_producao: 'Em produção', pausada: 'Pausada', concluida: 'Concluída', encerrada: 'Encerrada', cancelada: 'Cancelada',
};
const OUTRAS: Record<string, string> = { aguardando: 'Aguardando', em_execucao: 'Em execução', em_terceiro: 'No terceiro', em_inspecao: 'Em inspeção' };
export const nomeSituacao = (s: string) => SITUACOES_OP[s] ?? OUTRAS[s] ?? s;
export const COR_SITUACAO: Record<string, string> = {
  planejada: CINZA, aguardando: CINZA, firmada: AZUL, liberada: VERDE, em_producao: VERDE, em_execucao: VERDE, pausada: AMBAR, em_terceiro: AMBAR, em_inspecao: AMBAR, concluida: APAGADO, encerrada: APAGADO, cancelada: APAGADO,
};

export const FECHADAS = ['concluida', 'encerrada', 'cancelada'];
/** Ordem que recebe entrada de produção */
export const ATIVAS = ['liberada', 'em_producao', 'pausada'];
/** Liberada ou adiante: já tem OFs e códigos de leitura */
export const IMPRIMIVEL = [...ATIVAS, 'concluida', 'encerrada'];
export const imprimirOp = (id: number) => void window.open(`/imprimir-op/${id}`, '_blank');
export const TIPOS_PRODUCAO: Record<string, string> = { acabado: 'Acabado', semiacabado: 'Semiacabado', coproduto: 'Coproduto', subproduto: 'Subproduto', retalho: 'Retalho', sucata: 'Sucata' };
export const SITUACOES_SERIE: Record<string, string> = { reservado: 'Na fábrica', produzido: 'Em estoque', expedido: 'Vendida', devolvido: 'Devolvida', sucateado: 'Inutilizada' };
export const situacaoSerie = (r: any): string => (r.montada_em ? `Montada na ${r.montada_em}` : r.status === 'expedido' && r.venda_status !== 'faturada' ? 'Venda cancelada' : SITUACOES_SERIE[r.status]);
export const TIPOS_OP: Record<string, string> = { normal: 'Normal', amostra: 'Amostra' };

export const ELEMENTOS: Record<string, string> = { material: 'Material', mao_obra: 'Mão de obra', maquina: 'Máquina', ggf: 'Gastos gerais (GGF)', terceiros: 'Terceiros', refugo: 'Refugo', credito_subproduto: 'Crédito de subprodutos' };

export const horas = (minutos: unknown) => {
  const m = Math.round(Number(minutos || 0));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
