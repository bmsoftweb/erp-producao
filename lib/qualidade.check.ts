/** Conferência da inspeção: npx tsx lib/qualidade.check.ts */
import assert from 'node:assert/strict';
import { amostraDe, conforme, julgar, type ItemConta, type PlanoConta } from './qualidade.js';

const P = (x: Partial<PlanoConta>): PlanoConta => ({ tipo: 'amostragem', amostra_qtd: null, amostra_pct: null, aceita_ate: 0, ...x });

// Amostra: fixa (no máximo o lote), % arredondado para cima (no mínimo 1), total = o lote
assert.equal(amostraDe(P({ amostra_qtd: 5 }), 3), 3);
assert.equal(amostraDe(P({ amostra_qtd: 5 }), 40), 5);
assert.equal(amostraDe(P({ amostra_pct: 10 }), 41), 5);
assert.equal(amostraDe(P({ amostra_pct: 1 }), 7), 1);
assert.equal(amostraDe(P({ amostra_qtd: 5 }), 2.5), 3);
assert.equal(amostraDe(P({ tipo: 'total' }), 12), 12);
assert.equal(amostraDe(P({ amostra_qtd: 5 }), 0), 0);

const itens: ItemConta[] = [
  { id: 1, tipo: 'medida', tolerancia_min: 60, tolerancia_max: 80, critico: true },
  { id: 2, tipo: 'medida', tolerancia_min: null, tolerancia_max: 1.5, critico: false },
  { id: 3, tipo: 'visual', tolerancia_min: null, tolerancia_max: null, critico: false },
];
assert.equal(conforme(itens[0], { plano_item_id: 1, valor: 80 }), true);
assert.equal(conforme(itens[0], { plano_item_id: 1, valor: 80.01 }), false);
assert.equal(conforme(itens[1], { plano_item_id: 2, valor: -3 }), true);
assert.equal(conforme(itens[2], { plano_item_id: 3 }), true);
assert.equal(conforme(itens[2], { plano_item_id: 3, conforme: false }), false);

const boa = () => [{ plano_item_id: 1, valor: 70 }, { plano_item_id: 2, valor: 1 }, { plano_item_id: 3, conforme: true }];
const ruim = (item: number) => boa().map((l) => (l.plano_item_id !== item ? l : item === 3 ? { ...l, conforme: false } : { ...l, valor: 99 }));

// Amostragem: tudo bom passa o lote todo; defeito não crítico dentro do Ac = condicional; acima do Ac ou crítico reprova o lote
let r = julgar(P({ amostra_qtd: 3 }), itens, 40, [boa(), boa(), boa()]);
assert.deepEqual([r.resultado, r.aprovadas, r.reprovadas, r.passa, r.retida], ['aprovado', 3, 0, 40, 0]);
r = julgar(P({ amostra_qtd: 3, aceita_ate: 1 }), itens, 40, [boa(), ruim(3), boa()]);
assert.deepEqual([r.resultado, r.passa], ['aprovado_condicional', 40]);
r = julgar(P({ amostra_qtd: 3, aceita_ate: 1 }), itens, 40, [ruim(2), ruim(3), boa()]);
assert.deepEqual([r.resultado, r.reprovadas, r.passa, r.retida], ['reprovado', 2, 0, 40]);
r = julgar(P({ amostra_qtd: 3, aceita_ate: 2 }), itens, 40, [ruim(1), boa(), boa()]);
assert.equal(r.resultado, 'reprovado');

// Total: só as defeituosas são lidas; a mesma peça com dois defeitos conta uma vez
r = julgar(P({ tipo: 'total' }), itens, 10, []);
assert.deepEqual([r.resultado, r.aprovadas, r.passa], ['aprovado', 10, 10]);
r = julgar(P({ tipo: 'total' }), itens, 10, [ruim(1).map((l) => (l.plano_item_id === 3 ? { ...l, conforme: false } : l)), ruim(2)]);
assert.deepEqual([r.resultado, r.aprovadas, r.reprovadas, r.passa, r.retida], ['aprovado_condicional', 8, 2, 8, 2]);
r = julgar(P({ tipo: 'total' }), itens, 2, [ruim(1), ruim(3)]);
assert.deepEqual([r.resultado, r.passa, r.retida], ['reprovado', 0, 2]);

console.log('qualidade ok');
