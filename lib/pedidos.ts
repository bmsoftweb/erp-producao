import { q4 } from './estoque.js';

/** Contas dos pedidos a produzir e da reserva, sem banco. Conferir: npx tsx lib/pedidos.check.ts */

/** Uma OP que atende um item de pedido */
export interface Ligacao {
  op: number;
  item: number;
  variante: number | null;
  /** Parte do pedido que coube a esta OP */
  quantidade: number;
  /** Reservado agora por esta OP, e pelas OPs todas do mesmo item */
  reservado: number;
  reservado_item: number;
  /** O que o pedido ainda vai receber: pedido − já entregue com nota; zero se foi cancelado, baixado ou trocou de variante */
  pendente: number;
}

/** Reparte o que ficou pronto entre os pedidos, na ordem recebida. O que sobra fica livre no estoque */
export const repartir = (ligacoes: Ligacao[], quantidade: number): number[] =>
  ligacoes.map((l) => {
    const parte = Math.max(0, q4(Math.min(quantidade, l.quantidade - l.reservado, l.pendente - l.reservado_item)));
    quantidade = q4(quantidade - parte);
    return parte;
  });

/** De cada item, o reservado e o que ainda vem das OPs abertas (`restante` = falta produzir da OP e variante), repartido como a reserva vai ser */
export function cobrir(ligacoes: Ligacao[], restante: (op: number, variante: number | null) => number): Map<number, number> {
  const coberto = new Map<number, number>();
  for (const l of ligacoes) if (l.pendente) coberto.set(l.item, l.reservado_item);
  const ordens = new Map<string, Ligacao[]>();
  for (const l of ligacoes) ordens.set(`${l.op}|${l.variante ?? 0}`, [...(ordens.get(`${l.op}|${l.variante ?? 0}`) ?? []), l]);
  for (const ls of ordens.values()) {
    const partes = repartir(ls.map((l) => ({ ...l, reservado_item: coberto.get(l.item) ?? 0 })), restante(ls[0].op, ls[0].variante));
    ls.forEach((l, i) => partes[i] && coberto.set(l.item, q4((coberto.get(l.item) ?? 0) + partes[i])));
  }
  return coberto;
}

/** Reserva que o pedido não precisa mais (cancelado, reduzido, ou entregue sem baixar o estoque) */
export const sobra = (l: Pick<Ligacao, 'reservado' | 'reservado_item' | 'pendente'>) => Math.max(0, q4(Math.min(l.reservado, l.reservado_item - l.pendente)));
/** Quanto soltar ao estornar uma entrada: o que passa do que continua produzido e o que falta de saldo livre para ela sair */
export const aSoltar = (reservado: number, produzidoDepois: number, estorno: number, disponivel: number) => Math.max(0, q4(Math.min(reservado, Math.max(reservado - produzidoDepois, estorno - disponivel))));
