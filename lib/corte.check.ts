import assert from 'node:assert/strict';
import { aBaixarNoCorte, pecasCortadas, previstoDo, ratear } from './corte.js';

assert.equal(previstoDo({ comprimento_risco: '2.35', camadas: 40 }), 94);

// Dois enfestos: P e M no primeiro, M e G no segundo
const pecas = pecasCortadas([{ camadas: 40, grade_risco: { 11: 2, 12: 1 } }, { camadas: '10', grade_risco: { 12: '1', 13: 2 } }]);
assert.deepEqual([...pecas], [[11, 80], [12, 50], [13, 20]]);

// 100 m reais para previstos de 60 e 30: 66,6667 + 33,3333; o resto vai para o último
assert.deepEqual(ratear(100, [60, 30]), [66.6667, 33.3333]);
assert.deepEqual(ratear(10, [1, 1, 1]), [3.3333, 3.3333, 3.3334]);
assert.deepEqual(ratear(5, [0, 0]), [0, 5]);

// Já saiu 70 por requisição no primeiro: não baixa mais nele, nem devolve
assert.deepEqual(aBaixarNoCorte([66.6667, 33.3333], [70, 0]), [0, 33.3333]);
assert.deepEqual(aBaixarNoCorte([66.6667, 33.3333], [10, 5]), [56.6667, 28.3333]);

console.log('corte: ok');
