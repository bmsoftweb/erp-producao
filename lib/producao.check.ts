/** Conferência da entrada de produção: npx tsx lib/producao.check.ts */
import assert from 'node:assert/strict';
import { centavos, medioEntrada, medioEstorno } from './estoque.js';
import { aBaixar, custoSubprodutos, limiteDe, parcela, passaDoPrevisto, repartir } from './producao.js';

// O exemplo aprovado: OP de 10 jaquetas, material 185,00 + 115,00 de fabricação − 6,00 do retalho (2%) = 29,40 cada
const unit = (185 + 115 - 6) / 10;
assert.equal(unit, 29.4);
const p1 = medioEntrada(5, 28, 4, unit);
assert.deepEqual(p1, { custo_medio: 28.622222, estoque_valor: 257.6 });
const p2 = medioEntrada(9, p1.custo_medio, 6, unit);
assert.deepEqual(p2, { custo_medio: 28.933333, estoque_valor: 434 });
assert.deepEqual(medioEstorno(15, p2.custo_medio, 6, unit), p1);
// Entrada de 4: 16 dos 40 botões a 0,50 e 0,4 kg de retalho a 6,00
assert.equal(parcela(40, 0, 4, 10), 16);
const [retalho] = custoSubprodutos([{ total: 1, rateio: 2, material: 185 }], 6);
assert.equal(retalho, 6);
assert.equal(centavos(parcela(1, 0, 4, 10) * retalho), 2.4);

// Três entradas de 1 em 3 fecham o total, e acima do planejado segue a proporção
assert.equal(Math.round((parcela(10, 0, 1, 3) + parcela(10, 1, 2, 3) + parcela(10, 2, 3, 3)) * 1e4) / 1e4, 10);
assert.equal(parcela(10, 10, 12, 10), 2);
assert.equal(limiteDe(16, 5), 16.8);
// Baixa pelo que já saiu: 4 de 10 = 16 dos 40 botões; só havia 10, e a próxima leva completa; o que a operação já baixou não sai de novo na entrada
assert.equal(aBaixar(40, 4, 10, 0), 16);
assert.equal(aBaixar(40, 10, 10, 10), 30);
assert.equal(aBaixar(40, 4, 10, 40), 0);
assert.equal(aBaixar(40, 4, 0, 0), 0);
assert.deepEqual([passaDoPrevisto(16.8, 0, 16, 5), passaDoPrevisto(16.9, 0, 16, 5), passaDoPrevisto(6, 10, 16, 0), passaDoPrevisto(7, 10, 16, 0), passaDoPrevisto(0, 50, 16, 0)], [false, true, false, true, false]);
assert.equal([1, 2, 3].reduce((saiu, n) => saiu + aBaixar(10, n, 3, saiu), 0).toFixed(4), '10.0000');
// Duas OFs com subproduto: o crédito total se conserva; rateio zero entra sem custo
const c = custoSubprodutos([{ total: 2, rateio: 2, material: 100 }, { total: 4, rateio: 1, material: 50 }, { total: 1, rateio: 0, material: 50 }], 10);
assert.deepEqual(c, [4, 0.5, 0]);
assert.deepEqual(repartir(25, 10), [10, 10, 5]);
assert.deepEqual(repartir(0.9, 0.3), [0.3, 0.3, 0.3]);
assert.deepEqual(repartir(0, 10), []);
console.log('producao: ok');
