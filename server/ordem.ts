import type { No, OperacaoNo } from './explosao.js';

/**
 * Da árvore para a ordem: OFs, operações, materiais, subconjuntos para estoque e custo padrão. Conta em memória, sem banco
 * (quem lê e grava é o ops.ts). Conferir: npx tsx server/ordem.check.ts
 */

export interface DetOperacao {
  etapa: number;
  centro_trabalho_id: number | null;
  departamento_id: number | null;
  setup_min: number;
  tempo_unitario_min: number;
  custo_externo_unit: number;
  eficiencia_pct: number;
  hora_maquina: number;
  hora_mo: number;
  hora_ggf: number;
}
export interface DetItem {
  operacao_id: number | null;
  departamento_id: number | null;
  subficha_id: number | null;
}
export interface Contexto {
  operacoes: Map<number, DetOperacao>;
  itens: Map<number, DetItem>;
  produto: (id: number) => { politica?: string | null; suprimento: string | null };
  /** Setor (raiz da árvore de departamentos) */
  setor: (departamento: number | null) => number | null;
  porDepartamento: boolean;
  /** Custo médio atual; 0 = sem custo */
  custo: (produto: number, variante: number | null) => number;
  /** Material do cliente: entra sem custo */
  doCliente?: (produto: number, variante: number | null) => boolean;
  /** Soma do rateio dos subprodutos da ficha, em % */
  rateio: (ficha: number) => number;
}

export interface OperacaoOf { ficha_operacao_id: number; chave: string; sequencia: number; etapa: number; descricao: string; tipo: string; centro_trabalho_id: number | null; departamento_id: number | null; quantidade: number; setup: number; tempo: number }
export interface Of { pai: number | null; nivel: number; produto_id: number; variante_id: number | null; ficha_id: number; departamento_id: number | null; quantidade: number; terceirizada: boolean; operacoes: OperacaoOf[] }
export interface Material { of: number; chave_operacao: string | null; item_id: number; departamento_id: number | null; produto_id: number; variante_id: number | null; quantidade: number; perda_pct: number; custo: number }
export interface Custos { material: number; mao_obra: number; maquina: number; ggf: number; terceiros: number; credito_subproduto: number; horas: number; total: number }

/** Soma as árvores das variantes da grade: mesmo caminho e mesma variante viram um nó só; o que é por lote conta uma vez */
export function somarArvores(arvores: No[]): No {
  if (arvores.length === 1) return arvores[0];
  const agrupar = <T extends { chave: string }>(l: T[], extra: (x: T) => unknown = () => '') => {
    const m = new Map<string, T[]>();
    for (const x of l) m.set(`${x.chave}|${extra(x)}`, [...(m.get(`${x.chave}|${extra(x)}`) ?? []), x]);
    return [...m.values()];
  };
  const maior = <T extends { quantidade: number }>(l: T[]) => l.reduce((a, b) => (b.quantidade > a.quantidade ? b : a));
  const soma = (l: { quantidade: number }[]) => l.reduce((s, x) => s + x.quantidade, 0);
  const juntar = (l: No[]): No => {
    if (l.length === 1 || l[0].por_lote) return maior(l);
    return {
      ...l[0],
      quantidade: soma(l),
      operacoes: agrupar(l.flatMap((n) => n.operacoes)).map((o): OperacaoNo => (o[0].por_lote ? maior(o) : { ...o[0], quantidade: soma(o) })),
      filhos: agrupar(l.flatMap((n) => n.filhos), (n) => n.variante_id ?? 0).map(juntar),
    };
  };
  return juntar(arvores);
}

const dono = (chave: string) => chave.slice(0, chave.lastIndexOf('/'));

/** Operações do item; as dos conjuntos fantasma vêm antes das dele, e aí a numeração é refeita */
function roteiro(n: No, x: Contexto): OperacaoOf[] {
  const grupos = new Map<string, OperacaoNo[]>();
  for (const o of n.operacoes) grupos.set(dono(o.chave), [...(grupos.get(dono(o.chave)) ?? []), o]);
  const ordem = [...grupos].sort((a, b) => b[0].split('/').length - a[0].split('/').length).map((g) => g[1]);
  let antes = 0;
  return ordem.flatMap((g) => {
    const base = antes;
    antes += Math.max(...g.map((o) => x.operacoes.get(o.id)!.etapa));
    return g.map((o) => ({ o, etapa: base + x.operacoes.get(o.id)!.etapa }));
  }).map(({ o, etapa }, i) => {
    const d = x.operacoes.get(o.id)!;
    const interna = o.tipo !== 'externa';
    return {
      ficha_operacao_id: o.id, chave: o.chave, sequencia: ordem.length > 1 ? (i + 1) * 10 : o.sequencia, etapa, descricao: o.descricao, tipo: o.tipo, centro_trabalho_id: d.centro_trabalho_id, departamento_id: d.departamento_id,
      quantidade: o.quantidade, setup: interna ? d.setup_min : 0, tempo: interna ? d.setup_min + (o.quantidade * d.tempo_unitario_min) / ((d.eficiencia_pct || 100) / 100) : 0,
    };
  });
}

export function planejar(raiz: No, x: Contexto) {
  const ofs: Of[] = [];
  const materiais: Material[] = [];
  const filhas = new Map<string, { produto_id: number; variante_id: number | null; quantidade: number }>();
  const c: Custos = { material: 0, mao_obra: 0, maquina: 0, ggf: 0, terceiros: 0, credito_subproduto: 0, horas: 0, total: 0 };

  /** Abre as OFs do item e devolve o custo líquido dele */
  const abrir = (n: No, nivel: number, pai: number | null): number => {
    const ops = roteiro(n, x);
    // Uma OF por item, ou uma por setor na ordem do roteiro (a operação sem setor fica com a anterior)
    const partes: { setor: number | null; ops: OperacaoOf[] }[] = [];
    for (const o of ops) {
      const setor = x.porDepartamento ? x.setor(o.departamento_id) ?? partes.at(-1)?.setor ?? null : null;
      const ultima = partes.find((p) => p.setor === setor);
      if (ultima) ultima.ops.push(o);
      else partes.push({ setor, ops: [o] });
    }
    if (!partes.length) partes.push({ setor: null, ops: [] });
    const primeira = ofs.length;
    partes.forEach((p, i) => ofs.push({
      pai: i < partes.length - 1 ? primeira + i + 1 : pai, nivel, produto_id: n.produto_id, variante_id: n.variante_id, ficha_id: n.ficha_id!, quantidade: n.quantidade,
      departamento_id: p.setor ?? p.ops.find((o) => o.departamento_id)?.departamento_id ?? null, terceirizada: x.produto(n.produto_id).suprimento === 'terceirizado', operacoes: p.ops,
    }));

    let custo = 0;
    for (const o of n.operacoes) {
      const d = x.operacoes.get(o.id)!;
      if (o.tipo === 'externa') {
        c.terceiros += d.custo_externo_unit * o.quantidade;
        custo += d.custo_externo_unit * o.quantidade;
        continue;
      }
      const h = (d.setup_min + d.tempo_unitario_min * o.quantidade) / 60;
      c.horas += h;
      c.maquina += h * d.hora_maquina;
      c.mao_obra += h * d.hora_mo;
      c.ggf += h * d.hora_ggf;
      custo += h * (d.hora_maquina + d.hora_mo + d.hora_ggf);
    }
    for (const f of n.filhos) {
      if (f.reserva) continue;
      const it = x.itens.get(f.item_id!)!;
      const chaveOp = it.operacao_id ? `${dono(f.chave)}/op${it.operacao_id}` : null;
      const daOperacao = partes.findIndex((p) => p.ops.some((o) => o.chave === chaveOp));
      const doSetor = partes.findIndex((p) => p.setor !== null && p.setor === x.setor(it.departamento_id));
      const of = primeira + Math.max(0, daOperacao >= 0 ? daOperacao : doSetor);
      // Para estoque (MTS) vira outra OP e aqui é material; a revisão travada só sai na própria ordem
      const paraEstoque = !!f.ficha_id && !it.subficha_id && (x.produto(f.produto_id).politica ?? 'mts') === 'mts';
      if (f.ficha_id && !paraEstoque) {
        custo += abrir(f, nivel + 1, of);
        continue;
      }
      if (paraEstoque) {
        const k = `${f.produto_id}|${f.variante_id ?? 0}`;
        filhas.set(k, { produto_id: f.produto_id, variante_id: f.variante_id, quantidade: (filhas.get(k)?.quantidade ?? 0) + f.quantidade });
      }
      const unit = x.doCliente?.(f.produto_id, f.variante_id) ? 0 : x.custo(f.produto_id, f.variante_id) || f.custo_unitario;
      c.material += unit * f.quantidade;
      custo += unit * f.quantidade;
      const op = ofs[of].operacoes.find((o) => o.chave === chaveOp);
      materiais.push({ of, chave_operacao: op ? chaveOp : null, item_id: f.item_id!, departamento_id: it.departamento_id ?? op?.departamento_id ?? ofs[of].departamento_id, produto_id: f.produto_id, variante_id: f.variante_id, quantidade: f.quantidade, perda_pct: f.perda_pct, custo: unit });
    }
    const credito = (custo * x.rateio(n.ficha_id!)) / 100;
    c.credito_subproduto += credito;
    return custo - credito;
  };
  c.total = abrir(raiz, 0, null);
  return { ofs, materiais, filhas: [...filhas.values()], custos: c };
}
