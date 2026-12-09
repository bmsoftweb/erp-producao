import type { Pool, PoolConnection } from 'mysql2/promise';
import { falha } from './http.js';

/**
 * Explosão da ficha técnica: a única conta de estrutura do módulo (árvore, lista explodida, conferência da aprovação e,
 * nas próximas fases, a liberação da OP e o MRP).
 *   carregarBase() lê as fichas nível a nível (poucas consultas por nível); montar() faz a conta em memória, sem banco.
 */

export type Db = Pool | PoolConnection;
export const MAX_NIVEIS = 10;

export interface Regra {
  variante_pai_id: number | null;
  atributo_valor_id: number | null;
  acao: 'percentual' | 'quantidade' | 'trocar_componente' | 'excluir';
  percentual: number | null;
  quantidade: number | null;
  componente_variante_id: number | null;
}
export interface ItemFicha {
  id: number;
  produto_id: number;
  variante_id: number | null;
  regra_variante: 'fixa' | 'mesma_do_pai' | 'por_regra';
  subficha_id: number | null;
  quantidade: number;
  consumo: 'por_unidade' | 'por_lote';
  perda_pct: number | null;
  fantasma: number;
  opcional: number;
  grupo_alternativo: string | null;
  regras: Regra[];
}
export interface OperacaoFicha {
  id: number;
  sequencia: number;
  descricao: string;
  tipo: 'interna' | 'externa';
  setup_min: number;
  tempo_unitario_min: number;
  custo_externo_unit: number;
  /** Máquina + mão de obra + GGF do centro */
  custo_hora: number;
}
export interface Ficha {
  id: number;
  produto_id: number;
  variante_id: number | null;
  revisao: string;
  quantidade_base: number;
  itens: ItemFicha[];
  operacoes: OperacaoFicha[];
}
export interface Produto {
  id: number;
  sku: string;
  nome: string;
  unidade: string;
  tipo_item: string | null;
  suprimento: string | null;
  politica?: string | null;
  refugo_pct: number;
}
export interface Variante {
  id: number;
  produto_id: number;
  nome: string;
  ativo: number;
  /** cad_produtos_atributos_valores.id */
  valores: number[];
}
export interface Base {
  /** Todas as fichas lidas (vigentes e travadas por subficha_id) */
  fichas: Map<number, Ficha>;
  /** Vigentes na data, por produto */
  vigentes: Map<number, Ficha[]>;
  produtos: Map<number, Produto>;
  variantes: Map<number, Variante>;
  custo: (produto: number, variante: number | null) => number;
}

export interface No {
  /** Caminho de pcp_ficha_itens.id até o item, a partir da ficha da raiz */
  chave: string;
  /** pcp_ficha_itens.id (nulo na raiz) */
  item_id: number | null;
  /** Quantidade fixa por ordem, não por unidade (o item ou o fantasma de onde ele veio) */
  por_lote: boolean;
  nivel: number;
  produto_id: number;
  variante_id: number | null;
  sku: string;
  nome: string;
  variante: string | null;
  unidade: string;
  tipo_item: string | null;
  /** Ficha que abriu este item; nulo = folha */
  ficha_id: number | null;
  revisao: string | null;
  /** Para uma unidade do pai, já com a perda */
  qtd_por_pai: number;
  quantidade: number;
  perda_pct: number;
  custo_unitario: number;
  custo_total: number;
  opcional: boolean;
  /** Substituto de outro do mesmo grupo alternativo: aparece, mas não soma */
  reserva: boolean;
  /** Subconjuntos fantasma de onde o item veio */
  fantasma: string | null;
  aviso: string | null;
  operacoes: OperacaoNo[];
  filhos: No[];
}
export interface OperacaoNo {
  /** Chave do dono + /op + pcp_ficha_operacoes.id */
  chave: string;
  id: number;
  quantidade: number;
  por_lote: boolean;
  sequencia: number;
  descricao: string;
  tipo: string;
  minutos: number;
  custo_total: number;
}

const grupoPor = <T>(l: T[], chave: (x: T) => number): Map<number, T[]> => {
  const m = new Map<number, T[]>();
  for (const x of l) m.set(chave(x), [...(m.get(chave(x)) ?? []), x]);
  return m;
};

/** Vigente do produto: a da variante vence a genérica */
export function escolherFicha(base: Pick<Base, 'vigentes'>, produto: number, variante: number | null): Ficha | undefined {
  const l = base.vigentes.get(produto) ?? [];
  return (variante ? l.find((f) => f.variante_id === variante) : undefined) ?? l.find((f) => !f.variante_id);
}

export const ehFantasma = (it: Pick<ItemFicha, 'fantasma'>, p: Pick<Produto, 'tipo_item'>) => !!it.fantasma || p.tipo_item === 'fantasma';

/** Variante e quantidade do componente para a variante do pai; null = a regra exclui o componente */
export function resolverItem(base: Pick<Base, 'variantes'>, it: ItemFicha, variantePai: number | null): { variante: number | null; quantidade: number; aviso: string | null } | null {
  const pai = variantePai ? base.variantes.get(variantePai) : undefined;
  const fixo = { variante: it.variante_id, quantidade: it.quantidade, aviso: null };
  if (it.regra_variante === 'fixa') return fixo;

  if (it.regra_variante === 'mesma_do_pai') {
    const opcoes = [...base.variantes.values()].filter((v) => v.produto_id === it.produto_id && v.ativo);
    if (!opcoes.length) return { ...fixo, variante: null };
    if (!pai) return { ...fixo, variante: null, aviso: 'Escolha a variante do produto para definir a deste componente' };
    // O componente pode ter só parte dos atributos (tecido tem cor, não tamanho): todos os dele têm de bater com os do pai
    const achada = opcoes.filter((v) => v.valores.length && v.valores.every((x) => pai.valores.includes(x))).sort((a, b) => b.valores.length - a.valores.length)[0];
    return achada ? { ...fixo, variante: achada.id } : { ...fixo, variante: null, aviso: `Sem variante igual à do pai (${pai.nome})` };
  }

  if (!pai) return { ...fixo, aviso: it.regras.length ? 'Escolha a variante do produto para aplicar as regras' : null };
  const exatas = it.regras.filter((r) => r.variante_pai_id === pai.id);
  const porAtributo = it.regras.filter((r) => !r.variante_pai_id && r.atributo_valor_id && pai.valores.includes(r.atributo_valor_id));
  // A regra da variante exata vence a de atributo no mesmo assunto (quantidade ou troca); excluir por atributo perde para qualquer exata
  const valem = (acoes: Regra['acao'][]) => {
    const e = exatas.filter((r) => acoes.includes(r.acao));
    return e.length ? e : porAtributo.filter((r) => acoes.includes(r.acao));
  };
  if ((exatas.length ? exatas : porAtributo).some((r) => r.acao === 'excluir')) return null;
  const qtds = valem(['percentual', 'quantidade']);
  const quantidade = Number(qtds.find((r) => r.acao === 'quantidade')?.quantidade ?? it.quantidade);
  const pct = qtds.reduce((s, r) => s + (r.acao === 'percentual' ? Number(r.percentual) : 0), 0);
  return { variante: valem(['trocar_componente'])[0]?.componente_variante_id ?? it.variante_id, quantidade: quantidade * (1 + pct / 100), aviso: null };
}

/** Conta em memória: a árvore da ficha para a variante e a quantidade pedidas */
export function montar(base: Base, raiz: Ficha, variante: number | null, quantidade: number) {
  const abrir = (f: Ficha, varPai: number | null, qtdPai: number, nivel: number, caminho: number[], chavePai: string, fantasmas: string[]): { filhos: No[]; operacoes: OperacaoNo[] } => {
    if (f.itens.length && caminho.length > MAX_NIVEIS) falha(`A estrutura passa de ${MAX_NIVEIS} níveis: ${caminho.map((p) => base.produtos.get(p)?.sku).join(' > ')}.`);
    const filhos: No[] = [];
    const operacoes: OperacaoNo[] = f.operacoes.map((o) => {
      const minutos = o.tipo === 'externa' ? 0 : o.setup_min + o.tempo_unitario_min * qtdPai;
      return { chave: `${chavePai}/op${o.id}`, id: o.id, quantidade: qtdPai, por_lote: false, sequencia: o.sequencia, descricao: o.descricao, tipo: o.tipo, minutos, custo_total: o.tipo === 'externa' ? o.custo_externo_unit * qtdPai : (minutos / 60) * o.custo_hora };
    });
    const usados = new Set<string>();
    for (const it of f.itens) {
      const r = resolverItem(base, it, varPai);
      if (!r) continue;
      const p = base.produtos.get(it.produto_id)!;
      const perda = it.perda_pct ?? p.refugo_pct;
      const qtd = r.quantidade * (it.consumo === 'por_lote' ? 1 : qtdPai / f.quantidade_base) * (1 + perda / 100);
      const reserva = !!it.grupo_alternativo && usados.has(it.grupo_alternativo);
      if (it.grupo_alternativo) usados.add(it.grupo_alternativo);

      const fantasma = ehFantasma(it, p);
      const abre = !reserva && (!!it.subficha_id || fantasma || p.suprimento === 'fabricado' || p.suprimento === 'terceirizado');
      const sub = !abre ? undefined : it.subficha_id ? base.fichas.get(it.subficha_id) : escolherFicha(base, p.id, r.variante);
      if (caminho.includes(p.id)) falha(`Ciclo na estrutura: ${[...caminho, p.id].map((x) => base.produtos.get(x)?.sku).join(' > ')}.`);
      const chave = `${chavePai}/${it.id}`;
      const dentro = sub && abrir(sub, r.variante, qtd, fantasma ? nivel : nivel + 1, [...caminho, p.id], chave, fantasma ? [...fantasmas, p.nome] : []);
      if (fantasma && dentro) {
        // Não vira OF nem estoque: os componentes e as operações dele passam para o pai
        const fixo = it.consumo === 'por_lote';
        filhos.push(...dentro.filhos.map((n) => ({ ...n, por_lote: n.por_lote || fixo, qtd_por_pai: qtdPai ? n.quantidade / qtdPai : 0 })));
        operacoes.push(...dentro.operacoes.map((o) => ({ ...o, por_lote: o.por_lote || fixo })));
        continue;
      }
      const total = reserva ? 0 : dentro ? somar(dentro) : base.custo(p.id, r.variante) * qtd;
      filhos.push({
        chave, item_id: it.id, por_lote: it.consumo === 'por_lote', nivel, produto_id: p.id, variante_id: r.variante, sku: p.sku, nome: p.nome, variante: r.variante ? base.variantes.get(r.variante)?.nome ?? null : null,
        unidade: p.unidade, tipo_item: p.tipo_item, ficha_id: sub?.id ?? null, revisao: sub?.revisao ?? null,
        qtd_por_pai: qtdPai ? qtd / qtdPai : 0, quantidade: qtd, perda_pct: perda,
        custo_unitario: dentro ? (qtd ? total / qtd : 0) : base.custo(p.id, r.variante), custo_total: total,
        opcional: !!it.opcional, reserva, fantasma: fantasmas.join(' > ') || null,
        aviso: r.aviso ?? (abre && !sub && (fantasma || p.suprimento === 'fabricado') ? 'Sem ficha vigente' : null),
        operacoes: dentro?.operacoes ?? [], filhos: dentro?.filhos ?? [],
      });
    }
    return { filhos, operacoes };
  };
  const p = base.produtos.get(raiz.produto_id)!;
  const tudo = abrir(raiz, variante, quantidade, 1, [p.id], String(raiz.id), []);
  const total = somar(tudo);
  const no: No = {
    chave: String(raiz.id), item_id: null, por_lote: false, nivel: 0, produto_id: p.id, variante_id: variante, sku: p.sku, nome: p.nome, variante: variante ? base.variantes.get(variante)?.nome ?? null : null,
    unidade: p.unidade, tipo_item: p.tipo_item, ficha_id: raiz.id, revisao: raiz.revisao, qtd_por_pai: 1, quantidade, perda_pct: 0,
    custo_unitario: quantidade ? total / quantidade : 0, custo_total: total, opcional: false, reserva: false, fantasma: null, aviso: null, ...tudo,
  };
  const operacoes = somarOperacoes(no);
  return { arvore: no, totais: { material: total - operacoes, operacoes, total } };
}

const somar = (x: { filhos: No[]; operacoes: OperacaoNo[] }) => [...x.filhos, ...x.operacoes].reduce((s, y) => s + y.custo_total, 0);
const somarOperacoes = (n: No): number => n.operacoes.reduce((s, o) => s + o.custo_total, 0) + n.filhos.reduce((s, f) => s + somarOperacoes(f), 0);

export type Explodido = Pick<No, 'produto_id' | 'variante_id' | 'sku' | 'nome' | 'variante' | 'unidade' | 'tipo_item' | 'quantidade' | 'custo_total' | 'custo_unitario'> & { chave: string; folha: boolean };

/** Lista plana: o total de cada produto + variante em todos os níveis (os subconjuntos também, com folha = false) */
export function explodida(raiz: No): Explodido[] {
  const m = new Map<string, Explodido>();
  const descer = (n: No) => {
    for (const f of n.filhos.filter((x) => !x.reserva)) {
      const chave = `${f.produto_id}|${f.variante_id ?? 0}`;
      const x = m.get(chave) ?? { chave, produto_id: f.produto_id, variante_id: f.variante_id, sku: f.sku, nome: f.nome, variante: f.variante, unidade: f.unidade, tipo_item: f.tipo_item, quantidade: 0, custo_total: 0, custo_unitario: 0, folha: !f.ficha_id };
      x.quantidade += f.quantidade;
      x.custo_total += f.custo_total;
      x.custo_unitario = x.quantidade ? x.custo_total / x.quantidade : f.custo_unitario;
      m.set(chave, x);
      descer(f);
    }
  };
  descer(raiz);
  return [...m.values()].sort((a, b) => a.sku.localeCompare(b.sku, 'pt-BR', { numeric: true }));
}

const num = (o: any, campos: string[]) => {
  for (const c of campos) if (o[c] !== null) o[c] = Number(o[c]);
  return o;
};

/** Vigente na data: aprovada, ou já obsoleta se a data pedida é do tempo em que valia */
export const VIGENTE = "f.status IN ('aprovada', 'obsoleta') AND f.vigencia_inicio <= ? AND (f.vigencia_fim IS NULL OR f.vigencia_fim >= ?)";

/** Lê tudo o que a explosão precisa a partir de uma ficha (em qualquer situação) ou do produto */
export async function carregarBase(c: Db, p: { grupo: number; empresa: number; data: string; fichaId?: number; produtoId?: number; produtos?: number[] }): Promise<Base> {
  const fichas = new Map<number, Ficha>();
  const vigentes = new Map<number, Ficha[]>();
  const lidos = new Set<number>();
  const ids = new Set<number>(p.produtoId ? [p.produtoId] : p.produtos ?? []);
  let produtos = [...ids];
  let travadas: number[] = p.fichaId ? [p.fichaId] : [];

  while (produtos.length || travadas.length) {
    const [novas]: any = await c.query(
      `SELECT f.id, f.produto_id, f.variante_id, f.revisao, f.quantidade_base, (${VIGENTE}) AS vigente
         FROM pcp_fichas f WHERE f.grupo_id = ? AND (f.id IN (?) OR (f.produto_id IN (?) AND ${VIGENTE}))
        ORDER BY f.vigencia_inicio DESC, f.id DESC`,
      [p.data, p.data, p.grupo, travadas.length ? travadas : [0], produtos.length ? produtos : [0], p.data, p.data],
    );
    for (const x of produtos) lidos.add(x);
    const abrir: Ficha[] = [];
    for (const n of novas) {
      if (!fichas.has(n.id)) {
        const f: Ficha = { id: n.id, produto_id: n.produto_id, variante_id: n.variante_id, revisao: n.revisao, quantidade_base: Number(n.quantidade_base), itens: [], operacoes: [] };
        fichas.set(f.id, f);
        ids.add(f.produto_id);
        abrir.push(f);
      }
      if (n.vigente && produtos.includes(n.produto_id)) vigentes.set(n.produto_id, [...(vigentes.get(n.produto_id) ?? []), fichas.get(n.id)!]);
    }
    if (!abrir.length) break;
    const doNivel = abrir.map((f) => f.id);
    const [itens]: any = await c.query(
      `SELECT id, ficha_id, produto_id, variante_id, regra_variante, subficha_id, quantidade, consumo, perda_pct, fantasma, opcional, grupo_alternativo
         FROM pcp_ficha_itens WHERE ficha_id IN (?) ORDER BY ficha_id, sequencia`, [doNivel]);
    const [regras]: any = await c.query(
      'SELECT r.* FROM pcp_ficha_item_regras r JOIN pcp_ficha_itens i ON i.id = r.ficha_item_id WHERE i.ficha_id IN (?) ORDER BY r.id', [doNivel]);
    const [ops]: any = await c.query(
      `SELECT o.id, o.ficha_id, o.sequencia, o.descricao, o.tipo, o.setup_min, o.tempo_unitario_min, COALESCE(o.custo_externo_unit, 0) AS custo_externo_unit,
              COALESCE(ct.custo_hora_maquina + ct.custo_hora_mo + ct.taxa_ggf_hora, 0) AS custo_hora
         FROM pcp_ficha_operacoes o LEFT JOIN pcp_centros_trabalho ct ON ct.id = o.centro_trabalho_id
        WHERE o.ficha_id IN (?) ORDER BY o.ficha_id, o.sequencia`, [doNivel]);
    const regrasDe = grupoPor<any>(regras, (r) => r.ficha_item_id);
    for (const i of itens) {
      fichas.get(i.ficha_id)!.itens.push({ ...num(i, ['quantidade', 'perda_pct']), regras: (regrasDe.get(i.id) ?? []).map((r) => num(r, ['percentual', 'quantidade'])) });
      ids.add(i.produto_id);
    }
    for (const o of ops) fichas.get(o.ficha_id)!.operacoes.push(num(o, ['setup_min', 'tempo_unitario_min', 'custo_externo_unit', 'custo_hora']));
    // Próximo nível: só o que ainda não foi lido (um ciclo não prende o laço; quem acusa é o montar)
    produtos = [...new Set<number>(itens.map((i: any) => i.produto_id))].filter((x) => !lidos.has(x));
    travadas = [...new Set<number>(itens.map((i: any) => i.subficha_id).filter(Boolean))].filter((x) => !fichas.has(x));
  }

  const todos = ids.size ? [...ids] : [0];
  const [prods]: any = await c.query(
    `SELECT p.id, p.sku, p.nome, COALESCE(u.sigla, 'UN') AS unidade, p.preco_custo, i.tipo_item, i.suprimento, i.politica, COALESCE(i.refugo_pct, 0) AS refugo_pct
       FROM cad_produtos p LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_itens i ON i.produto_id = p.id
      WHERE p.grupo_id = ? AND p.id IN (?)`, [p.grupo, todos]);
  const variantes = await variantesDe(c, todos);
  const custos = await custosDe(c, p.empresa, todos);
  const precoProduto = new Map<number, number>(prods.map((x: any) => [x.id, Number(x.preco_custo)]));
  return {
    fichas, vigentes,
    produtos: new Map(prods.map((x: any) => [x.id, num(x, ['refugo_pct'])])),
    variantes: new Map(variantes.map((v) => [v.id, v])),
    custo: (prod, v) => custos.get(`${prod}|${v ?? 0}`) ?? ((v && variantes.find((x) => x.id === v)?.preco_custo) || precoProduto.get(prod) || 0),
  };
}

/** Variantes dos produtos com os valores de atributo; o nome junta os valores (Preto / GG) */
export async function variantesDe(c: Db, produtos: number[]): Promise<(Variante & { preco_custo: number })[]> {
  const [l]: any = await c.query(
    `SELECT v.id, v.produto_id, v.ativo, v.preco_custo, v.sku_variante, v.nome_adicional,
            GROUP_CONCAT(av.id ORDER BY av.atributo_id SEPARATOR ',') AS ids, GROUP_CONCAT(av.valor ORDER BY av.atributo_id SEPARATOR ' / ') AS valores
       FROM cad_produtos_variantes v
       LEFT JOIN cad_produtos_variante_atributos va ON va.variante_id = v.id
       LEFT JOIN cad_produtos_atributos_valores av ON av.id = va.atributo_valor_id
      WHERE v.produto_id IN (?) GROUP BY v.id ORDER BY v.id`, [produtos]);
  return l.map((v: any) => ({ id: v.id, produto_id: v.produto_id, ativo: v.ativo, preco_custo: Number(v.preco_custo) || 0, nome: v.valores || v.nome_adicional || v.sku_variante, valores: v.ids ? v.ids.split(',').map(Number) : [] }));
}

/** Custo médio do último movimento na filial; sem movimento, o preço de custo do lote mais novo. Chave: produto|variante */
async function custosDe(c: Db, empresa: number, produtos: number[]): Promise<Map<string, number>> {
  const [lotes]: any = await c.query(
    `SELECT l.produto_id, COALESCE(l.variante_id, 0) AS v, l.preco_custo AS custo FROM cad_produtos_lotes l
       JOIN (SELECT MAX(id) AS id FROM cad_produtos_lotes WHERE produto_id IN (?) AND preco_custo > 0 GROUP BY produto_id, COALESCE(variante_id, 0)) u ON u.id = l.id`, [produtos]);
  const [movs]: any = await c.query(
    `SELECT m.produto_id, COALESCE(m.variante_id, 0) AS v, m.custo_medio AS custo FROM est_estoque_movimentacoes m
       JOIN (SELECT MAX(id) AS id FROM est_estoque_movimentacoes WHERE empresa_id = ? AND produto_id IN (?) AND custo_medio IS NOT NULL GROUP BY produto_id, COALESCE(variante_id, 0)) u ON u.id = m.id`, [empresa, produtos]);
  return new Map([...lotes, ...movs].map((x: any) => [`${x.produto_id}|${x.v}`, Number(x.custo)]));
}

/** Explosão completa: pela ficha (mesmo rascunho) ou pela vigente do produto na data */
export async function explodir(c: Db, p: { grupo: number; empresa: number; data: string; quantidade: number; varianteId?: number | null; fichaId?: number; produtoId?: number }) {
  const base = await carregarBase(c, p);
  const ficha = (p.fichaId ? base.fichas.get(p.fichaId) : escolherFicha(base, p.produtoId!, p.varianteId ?? null)) ?? falha('Ficha técnica não encontrada.', 404);
  const variante = ficha.variante_id ?? p.varianteId ?? null;
  if (variante && base.variantes.get(variante)?.produto_id !== ficha.produto_id) falha('A variante não é deste produto.');
  return montar(base, ficha, variante, p.quantidade);
}

/**
 * Nível mais baixo de cada produto (low-level code): o maior nível em que ele aparece em qualquer estrutura; quem não é
 * componente de ninguém fica em 0. Havendo ciclo, devolve o caminho dele em vez dos níveis.
 */
export function niveisDe(arestas: { pai: number; filho: number }[]): { niveis: Map<number, number>; ciclo?: undefined } | { ciclo: number[]; niveis?: undefined } {
  const pais = grupoPor(arestas, (a) => a.filho);
  const niveis = new Map<number, number>();
  const caminho: number[] = [];
  let ciclo: number[] | undefined;
  const nivel = (p: number): number => {
    const pronto = niveis.get(p);
    if (pronto !== undefined || ciclo) return pronto ?? 0;
    if (caminho.includes(p)) {
      // O caminho sobe do filho para o pai: invertido, sai na ordem da estrutura
      ciclo = [...caminho.slice(caminho.indexOf(p)), p].reverse();
      return 0;
    }
    caminho.push(p);
    const n = Math.max(0, ...(pais.get(p) ?? []).map((a) => nivel(a.pai) + 1));
    caminho.pop();
    niveis.set(p, n);
    return n;
  };
  for (const a of arestas) nivel(a.filho), nivel(a.pai);
  return ciclo ? { ciclo } : { niveis };
}
