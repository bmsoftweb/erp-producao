import assert from 'node:assert/strict';
import { chaveValida, repartirCliente, saldoDe, usadoPara } from './remessas.js';

assert.equal(saldoDe({ quantidade: '10.000000', quantidade_retornada: 2, quantidade_consumida: '5.5', quantidade_perda: 0.5 }), 2);
// Dois lotes do mesmo material: o primeiro acaba antes; o que não há com o terceiro não é inventado
const itens = [{ material: 'a', por_peca: 2, saldo: 5 }, { material: 'b', por_peca: 0.3, saldo: 100 }, { material: 'a', por_peca: 2, saldo: 20 }];
assert.deepEqual(usadoPara(itens, 4), [5, 1.2, 3]);
assert.deepEqual(usadoPara(itens, 20), [5, 6, 20]);
assert.deepEqual(usadoPara(itens, 0), [0, 0, 0]);
// Chave do exemplo de cálculo do manual da NF-e
assert.equal(chaveValida('52060433009911002506550120000007800267301615'), true);
assert.equal(chaveValida('52060433009911002506550120000007800267301616'), false);
assert.equal(chaveValida('123'), false);
// Material do cliente: o recebimento mais antigo acaba antes, e a linha seguinte da ordem não usa o mesmo
const recebidos = [{ id: 1, livre: 3 }, { id: 2, livre: 10 }];
assert.deepEqual(repartirCliente(recebidos, 5), [{ item: 1, q: 3 }, { item: 2, q: 2 }]);
assert.deepEqual(repartirCliente(recebidos, 8), [{ item: 2, q: 8 }]);
assert.equal(repartirCliente(recebidos, 0.5), null);
assert.deepEqual(recebidos, [{ id: 1, livre: 0 }, { id: 2, livre: 0 }]);
console.log('remessas: ok');
