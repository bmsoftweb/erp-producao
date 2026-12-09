import { q4 } from './estoque.js';

/**
 * Conta do MRP, sem banco: liquidação (necessidade bruta → líquida) item a item, nível a nível pelo nível mais baixo.
 * Conferir: npx tsx lib/mrp.check.ts
 */

export interface Parametros { minimo: number; seguranca: number; lote_minimo: number; lote_multiplo: number; lead_time: number }
export const SEM_PARAMETROS: Parametros = { minimo: 0, seguranca: 0, lote_minimo: 0, lote_multiplo: 0, lead_time: 0 };

export type Tipo = 'pedido' | 'previsao' | 'minimo' | 'dependente' | 'op' | 'compra' | 'solicitacao';
export interface Movimento {
  tipo: Tipo;
  /** aaaa-mm-dd; a data passada conta como hoje */
  data: string;
  quantidade: number;
  descricao: string;
  /** OP, item de pedido de compra ou de solicitação (para antecipar) */
  ref?: { tabela: 'pcp_ops' | 'com_pedido_itens' | 'com_solicitacao_itens'; id: number };
}
export interface Planejada {
  acao: 'nova' | 'antecipar' | 'postergar' | 'cancelar';
  quantidade: number;
  necessidade: string;
  liberacao: string;
  projetado: number | null;
  /** Demandas que esta sugestão atende (pegging) */
  demandas: Movimento[];
  /** Na antecipação, postergação e cancelamento: a entrada que já existe */
  entrada?: Movimento;
}

export const somarDias = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** Quantidade a pedir para cobrir a falta: o lote mínimo, arredondado para cima no múltiplo */
export function lote(falta: number, p: Parametros) {
  const q = Math.max(falta, p.lote_minimo);
  return q4(p.lote_multiplo > 0 ? Math.ceil(q4(q / p.lote_multiplo)) * p.lote_multiplo : q);
}

/** Postergar só quando a entrada chega mais de tantos dias antes de ser usada (evita mexer por pouco) */
// ponytail: folga fixa; virar parâmetro da filial se pedirem
export const FOLGA_POSTERGAR = 7;

/**
 * Projeta o saldo dia a dia. As entradas que já existem só são usadas quando o saldo cai abaixo do piso (o maior entre
 * mínimo e segurança), da que chega antes para a que chega depois: a que chega depois da necessidade é antecipada; o que
 * ainda faltar vira ordem nova, liberada lead time dias antes. `usos` = o dia em que cada entrada passou a ser usada
 * (a que não aparece não foi usada no horizonte).
 */
export function liquidar(saldo: number, hoje: string, demandas: Movimento[], entradas: Movimento[], p: Parametros): { planejadas: Planejada[]; final: number; usos: Map<Movimento, string> } {
  const piso = Math.max(p.minimo, p.seguranca);
  const dia = (m: Movimento) => (m.data < hoje ? hoje : m.data);
  const porData = (a: Movimento, b: Movimento) => dia(a).localeCompare(dia(b));
  const ent = [...entradas].sort(porData);
  const dem = [{ tipo: 'minimo' as const, data: hoje, quantidade: 0, descricao: `Estoque abaixo do mínimo (${piso})` }, ...[...demandas].sort(porData)];
  const planejadas: Planejada[] = [];
  let proj = saldo;
  let i = 0;
  const usos = new Map<Movimento, string>();
  let atendidas: Movimento[] = [];
  for (const d of dem) {
    const quando = dia(d);
    proj = q4(proj - d.quantidade);
    if (d.quantidade) atendidas.push(d);
    if (proj >= piso) continue;
    const pegging = atendidas.length ? atendidas : [d];
    const antes = planejadas.length;
    while (proj < piso && i < ent.length) {
      const e = ent[i++];
      proj = q4(proj + e.quantidade);
      usos.set(e, quando);
      if (dia(e) > quando) planejadas.push({ acao: 'antecipar', quantidade: e.quantidade, necessidade: quando, liberacao: somarDias(quando, -p.lead_time), projetado: proj, demandas: pegging, entrada: e });
    }
    if (proj < piso) {
      const q = lote(q4(piso - proj), p);
      proj = q4(proj + q);
      planejadas.push({ acao: 'nova', quantidade: q, necessidade: quando, liberacao: somarDias(quando, -p.lead_time), projetado: proj, demandas: pegging });
    }
    if (planejadas.length > antes) atendidas = [];
  }
  while (i < ent.length) proj += ent[i++].quantidade;
  return { planejadas, final: q4(proj), usos };
}

export interface ItemMrp {
  produto_id: number;
  variante_id: number | null;
  nome: string;
  nivel: number;
  suprimento: 'fabricado' | 'comprado' | 'terceirizado';
  saldo: number;
  parametros: Parametros;
  demandas: Movimento[];
  entradas: Movimento[];
}
export interface Sugestao extends Planejada { produto_id: number; variante_id: number | null; nivel: number; suprimento: ItemMrp['suprimento']; aviso: string | null }
export type Explodir = (produto: number, variante: number | null, quantidade: number) => { filhos: { produto_id: number; variante_id: number | null; quantidade: number }[]; aviso: string | null };

export const chave = (produto: number, variante: number | null) => `${produto}|${variante ?? 0}`;

/**
 * Roda nível a nível: quando um item é liquidado, toda a demanda dele já chegou (os pais têm nível menor). A ordem nova
 * de item fabricado ou terceirizado vira demanda dos componentes na data de liberação. Componente fora de `itens` não é planejado.
 */
export function rodar(itens: Map<string, ItemMrp>, hoje: string, explodir: Explodir): Sugestao[] {
  const feitos = new Set<string>();
  const sugestoes: Sugestao[] = [];
  // Entradas que já existem, juntadas pelo documento (a OP com grade tem uma linha por variante)
  const docs = new Map<string, { item: ItemMrp; e: Movimento; uso?: string }[]>();
  for (const [k, item] of [...itens].sort((a, b) => a[1].nivel - b[1].nivel)) {
    feitos.add(k);
    const r = liquidar(item.saldo, hoje, item.demandas, item.entradas, item.parametros);
    for (const e of item.entradas) {
      if (!e.ref) continue;
      const d = `${e.ref.tabela}|${e.ref.id}`;
      docs.set(d, [...(docs.get(d) ?? []), { item, e, uso: r.usos.get(e) }]);
    }
    for (const x of r.planejadas) {
      let aviso: string | null = null;
      if (x.acao === 'nova' && item.suprimento !== 'comprado') {
        const e = explodir(item.produto_id, item.variante_id, x.quantidade);
        aviso = e.aviso;
        for (const f of e.filhos) {
          const filho = itens.get(chave(f.produto_id, f.variante_id));
          if (!filho || !f.quantidade) continue;
          if (feitos.has(chave(f.produto_id, f.variante_id))) throw new Error(`O nível de ${filho.nome} está desatualizado (é componente de ${item.nome}): aprove a ficha de novo ou recalcule os níveis.`);
          filho.demandas.push({ tipo: 'dependente', data: x.liberacao, quantidade: f.quantidade, descricao: `${item.nome}: ordem de ${x.quantidade} para ${x.necessidade}` });
        }
      }
      sugestoes.push({ ...x, produto_id: item.produto_id, variante_id: item.variante_id, nivel: item.nivel, suprimento: item.suprimento, aviso });
    }
  }
  // O documento que ninguém usa no horizonte é cancelado; o que chega mais de FOLGA_POSTERGAR dias antes do primeiro uso é adiado para ele
  for (const linhas of docs.values()) {
    const chega = linhas.map((l) => (l.e.data < hoje ? hoje : l.e.data)).sort()[0];
    const uso = linhas.map((l) => l.uso).filter((u): u is string => !!u).sort()[0];
    if (uso && uso <= somarDias(chega, FOLGA_POSTERGAR)) continue;
    const { item, e } = linhas[0];
    sugestoes.push({
      acao: uso ? 'postergar' : 'cancelar', quantidade: q4(linhas.reduce((t, l) => t + l.e.quantidade, 0)),
      necessidade: uso ?? chega, liberacao: uso ? somarDias(uso, -item.parametros.lead_time) : chega, projetado: null, demandas: [], entrada: e,
      produto_id: item.produto_id, variante_id: linhas.length > 1 ? null : item.variante_id, nivel: item.nivel, suprimento: item.suprimento,
      aviso: uso ? null : 'Nenhuma necessidade no horizonte do MRP',
    });
  }
  return sugestoes;
}
