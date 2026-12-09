/** Conferência dos pedidos a produzir e da reserva: npx tsx lib/pedidos.check.ts */
import assert from 'node:assert/strict';
import { aSoltar, cobrir, repartir, sobra, type Ligacao } from './pedidos.js';

const L = (op: number, item: number, quantidade: number, pendente: number, reservado = 0, reservado_item = reservado): Ligacao => ({ op, item, variante: null, quantidade, pendente, reservado, reservado_item });

// Entraram 8 para dois pedidos de 6: o primeiro fica completo; a sobra acima dos pedidos fica livre
assert.deepEqual(repartir([L(1, 1, 6, 6), L(1, 2, 6, 6)], 8), [6, 2]);
assert.deepEqual(repartir([L(1, 1, 6, 6, 6), L(1, 2, 6, 6, 2)], 10), [0, 4]);
// Reservou 4, faturou 4 (a reserva saiu) e entram os outros 6
assert.deepEqual(repartir([L(1, 1, 10, 6)], 6), [6]);
// Cancelado não reserva; já atendido por outra OP também não
assert.deepEqual(repartir([L(1, 1, 6, 0), L(2, 2, 6, 6, 0, 6), L(1, 3, 3, 3)], 5), [0, 0, 3]);

const falta = (pendente: number, ls: Ligacao[], resta: Record<number, number>) => pendente - (cobrir(ls, (op) => resta[op] ?? 0).get(1) ?? 0);
assert.equal(falta(10, [], {}), 10);
assert.equal(falta(7, [L(1, 1, 7, 7)], { 1: 7 }), 0); // 3 dos 10 já saíram do estoque, sem OP
assert.equal(falta(6, [L(1, 1, 10, 6)], { 1: 6 }), 0); // 4 prontos e faturados
assert.equal(falta(10, [L(1, 1, 10, 10, 8)], {}), 2); // OP concluída com menos
assert.equal(falta(10, [L(1, 1, 6, 10), L(2, 1, 4, 10)], { 1: 6, 2: 4 }), 0);
assert.equal(falta(12, [L(1, 1, 10, 12, 4)], { 1: 6 }), 2); // pedido aumentou depois da OP

assert.deepEqual([sobra(L(1, 1, 10, 6, 10)), sobra(L(1, 1, 10, 0, 10)), sobra(L(1, 1, 6, 10, 6))], [4, 10, 0]);
// 10 prontos, 6 reservados: estornar 4 não mexe na reserva; estornar tudo solta tudo; com 6 faturados, os 4 reservados são os que saem
assert.deepEqual([aSoltar(6, 6, 4, 4), aSoltar(6, 0, 10, 4), aSoltar(4, 6, 4, 0), aSoltar(0, 0, 5, 0)], [0, 6, 4, 0]);
console.log('pedidos: ok');
