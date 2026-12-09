/** Conferência do custo médio e da sugestão de lote: npx tsx lib/estoque.check.ts */
import assert from 'node:assert/strict';
import { medioEntrada, medioEstorno, mesmoLote, saidaNoMedio, sugerir } from './estoque.js';

// O exemplo aprovado: 100 m a 10,00; entrega 16,5; compra 50 a 12,00; devolve 1,5 a 10,00
assert.deepEqual(saidaNoMedio(100, 10, 16.5), { custo_medio: 10, estoque_valor: 835 });
assert.deepEqual(medioEntrada(83.5, 10, 50, 12), { custo_medio: 10.749064, estoque_valor: 1435 });
assert.deepEqual(medioEntrada(133.5, 10.749064, 1.5, 10), { custo_medio: 10.740741, estoque_valor: 1450 });
// Estornar a devolução volta ao ponto anterior
assert.deepEqual(medioEstorno(135, 10.740741, 1.5, 10), { custo_medio: 10.749064, estoque_valor: 1435 });
// Saldo zerado: a entrada recomeça do custo; a saída que zera mantém o médio
assert.deepEqual(medioEntrada(0, 7, 2, 10), { custo_medio: 10, estoque_valor: 20 });
assert.deepEqual(medioEstorno(2, 10, 2, 9), { custo_medio: 10, estoque_valor: 0 });

const lotes = [{ disponivel: 5, vencido: 1 }, { disponivel: '3.0000', vencido: 0 }, { disponivel: 0, vencido: 0 }, { disponivel: 10, vencido: 0 }];
assert.deepEqual(sugerir(lotes, 4.5), [0, 3, 0, 1.5]);
assert.deepEqual(sugerir(lotes, 50), [0, 3, 0, 10]);
assert.ok(mesmoLote(' ab-1 ', 'AB-1') && !mesmoLote('', 'AB-1'));
console.log('estoque: ok');
