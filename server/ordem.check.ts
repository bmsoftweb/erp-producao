/** Conferência da ordem (OFs, materiais e custo), sem banco: npx tsx server/ordem.check.ts */
import assert from 'node:assert/strict';
import type { No, OperacaoNo } from './explosao.js';
import { planejar, somarArvores, type Contexto, type DetItem, type DetOperacao } from './ordem.js';

const igual = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} <> ${b}`);
const op = (dono: string, id: number, sequencia: number, quantidade: number, o: Partial<OperacaoNo> = {}): OperacaoNo => ({ chave: `${dono}/op${id}`, id, quantidade, por_lote: false, sequencia, descricao: `Op ${id}`, tipo: 'interna', minutos: 0, custo_total: 0, ...o });
const no = (chave: string, produto_id: number, quantidade: number, o: Partial<No> = {}): No => ({
  chave, item_id: Number(chave.split('/').at(-1)), por_lote: false, nivel: 0, produto_id, variante_id: null, sku: '', nome: '', variante: null, unidade: 'UN', tipo_item: null, ficha_id: null, revisao: null, qtd_por_pai: 0, quantidade,
  perda_pct: 0, custo_unitario: 0, custo_total: 0, opcional: false, reserva: false, fantasma: null, aviso: null, operacoes: [], filhos: [], ...o,
});
const det = (o: Partial<DetOperacao> = {}): DetOperacao => ({ etapa: 1, centro_trabalho_id: 1, departamento_id: 1, setup_min: 30, tempo_unitario_min: 3, custo_externo_unit: 0, eficiencia_pct: 50, hora_maquina: 10, hora_mo: 20, hora_ggf: 30, ...o });
const it = (o: Partial<DetItem> = {}): DetItem => ({ operacao_id: null, departamento_id: null, subficha_id: null, ...o });
const ctx = (o: Partial<Contexto>): Contexto => ({ operacoes: new Map(), itens: new Map(), produto: () => ({ politica: 'mto', suprimento: 'fabricado' }), setor: (d) => d, porDepartamento: false, custo: () => 0, rateio: () => 0, ...o });

// ---- Grade P e M da mesma cor: soma; o item por lote conta uma vez; o setup também
{
  const var_ = (v: number, q: number) => no('1', 1, q, { item_id: null, variante_id: v, ficha_id: 1, operacoes: [op('1', 1, 10, q)], filhos: [no('1/5', 5, q * 2, { variante_id: 50 }), no('1/6', 6, 3, { por_lote: true }), no('1/7', 7, q, { variante_id: 70 + v })] });
  const soma = somarArvores([var_(1, 10), var_(2, 20)]);
  assert.deepEqual(soma.filhos.map((f) => [f.produto_id, f.variante_id, f.quantidade]), [[5, 50, 60], [6, null, 3], [7, 71, 10], [7, 72, 20]]);
  const x = ctx({ operacoes: new Map([[1, det()]]), itens: new Map([[5, it({ operacao_id: 1 })], [6, it()], [7, it()]]), custo: (p) => (p === 5 ? 2 : 1), rateio: () => 10 });
  const r = planejar({ ...soma, variante_id: null }, x);
  assert.equal(r.ofs.length, 1);
  igual(r.ofs[0].operacoes[0].tempo, 30 + (30 * 3) / 0.5); // eficiência de 50% dobra o tempo, não o setup
  igual(r.custos.horas, 2); // o custo padrão usa o tempo da ficha: 30 + 30 × 3 = 120 min
  igual(r.custos.material, 120 + 3 + 30);
  igual(r.custos.credito_subproduto, (153 + 120) * 0.1);
  igual(r.custos.total, (153 + 120) * 0.9);
  assert.equal(r.materiais[0].chave_operacao, '1/op1');
}

// ---- Subconjuntos: MTO vira OF, MTS vira material + OP filha, travado vira OF; alternativo reserva fica fora
{
  const raiz = no('1', 1, 5, { item_id: null, ficha_id: 1, filhos: [no('1/2', 2, 5, { ficha_id: 2, filhos: [no('1/2/9', 9, 10)] }), no('1/3', 3, 15, { ficha_id: 3, custo_unitario: 7, filhos: [no('1/3/9', 9, 99)] }), no('1/4', 3, 1, { ficha_id: 4 }), no('1/8', 8, 1, { reserva: true })] });
  const r = planejar(raiz, ctx({ itens: new Map([[2, it()], [3, it()], [4, it({ subficha_id: 4 })], [9, it()], [8, it()]]), produto: (p) => ({ politica: p === 3 ? 'mts' : 'mto', suprimento: 'fabricado' }) }));
  assert.deepEqual(r.ofs.map((o) => [o.produto_id, o.nivel, o.pai]), [[1, 0, null], [2, 1, 0], [3, 1, 0]]);
  assert.deepEqual(r.filhas, [{ produto_id: 3, variante_id: null, quantidade: 15 }]);
  assert.deepEqual(r.materiais.map((m) => [m.produto_id, m.of, m.quantidade]), [[9, 1, 10], [3, 0, 15]]);
  igual(r.custos.material, 15 * 7); // sem custo médio, vale o da ficha
}

// ---- Uma OF por setor: corte (1) → costura (2); material sem operação vai pelo departamento; fantasma vem antes e renumera
{
  const raiz = no('1', 1, 10, { item_id: null, ficha_id: 1, operacoes: [op('1', 1, 10, 10), op('1', 2, 20, 10, { tipo: 'externa' }), op('1', 3, 30, 10), op('1/6', 4, 10, 20)], filhos: [no('1/5', 5, 1), no('1/7', 7, 1)] });
  const r = planejar(raiz, ctx({
    porDepartamento: true, operacoes: new Map([[1, det()], [2, det({ departamento_id: null, etapa: 2, custo_externo_unit: 1.5 })], [3, det({ departamento_id: 2, etapa: 3 })], [4, det({ etapa: 1 })]]), itens: new Map([[5, it({ operacao_id: 3 })], [7, it({ departamento_id: 2 })]]),
  }));
  assert.deepEqual(r.ofs.map((o) => [o.departamento_id, o.pai, o.operacoes.map((p) => [p.ficha_operacao_id, p.sequencia, p.etapa])]), [[1, 1, [[4, 10, 1], [1, 20, 2], [2, 30, 3]]], [2, null, [[3, 40, 4]]]]);
  assert.deepEqual(r.materiais.map((m) => m.of), [1, 1]);
  igual(r.custos.terceiros, 15);
}
console.log('ordem: ok');
