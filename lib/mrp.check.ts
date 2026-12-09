/** Conferência do MRP: npx tsx lib/mrp.check.ts */
import assert from 'node:assert/strict';
import { chave, liquidar, lote, rodar, SEM_PARAMETROS, somarDias, type ItemMrp, type Movimento, type Parametros } from './mrp.js';

const P = (x: Partial<Parametros> = {}): Parametros => ({ ...SEM_PARAMETROS, ...x });
const D = (data: string, quantidade: number, tipo: Movimento['tipo'] = 'pedido'): Movimento => ({ tipo, data, quantidade, descricao: `${tipo} ${data}` });
const hoje = '2026-12-09';

assert.equal(somarDias('2026-12-31', 1), '2027-01-01');
assert.equal(somarDias('2026-03-01', -1), '2026-02-28');

// Lote: mínimo e múltiplo (sem erro de ponto flutuante)
assert.equal(lote(3, P({ lote_minimo: 10 })), 10);
assert.equal(lote(23, P({ lote_minimo: 10, lote_multiplo: 12 })), 24);
assert.equal(lote(0.3, P({ lote_multiplo: 0.1 })), 0.3);

// Estoque cobre: nada a fazer
assert.deepEqual(liquidar(10, hoje, [D('2026-12-20', 6)], [], P()).planejadas, []);

// Falta 4 no dia 20; lead time 5 → libera no dia 15; o pedido atrasado conta como hoje
let r = liquidar(10, hoje, [D('2026-12-20', 14), D('2026-12-01', 0)], [], P({ lead_time: 5 }));
assert.equal(r.planejadas.length, 1);
assert.deepEqual([r.planejadas[0].quantidade, r.planejadas[0].necessidade, r.planejadas[0].liberacao], [4, '2026-12-20', '2026-12-15']);

// Segurança: só o estoque abaixo do piso já pede, hoje, com o lote mínimo
r = liquidar(2, hoje, [], [], P({ seguranca: 5, lote_minimo: 10 }));
assert.deepEqual([r.planejadas[0].quantidade, r.planejadas[0].necessidade, r.planejadas[0].demandas[0].tipo, r.final], [10, hoje, 'minimo', 12]);

// Entrada que chega a tempo cobre; a que chega depois é antecipada antes de criar ordem nova
r = liquidar(0, hoje, [D('2026-12-20', 10)], [D('2026-12-15', 10, 'op')], P());
assert.deepEqual(r.planejadas, []);
r = liquidar(0, hoje, [D('2026-12-20', 15)], [D('2026-12-28', 10, 'compra')], P());
assert.deepEqual(r.planejadas.map((x) => [x.acao, x.quantidade, x.necessidade]), [['antecipar', 10, '2026-12-20'], ['nova', 5, '2026-12-20']]);
assert.equal(r.final, 0);

// Pegging: a sugestão leva as demandas desde a anterior
r = liquidar(5, hoje, [D('2026-12-10', 3), D('2026-12-11', 4), D('2026-12-12', 2)], [], P());
assert.deepEqual(r.planejadas.map((x) => [x.quantidade, x.demandas.length]), [[2, 2], [2, 1]]);

// Nível a nível: a ordem do acabado vira demanda do componente na liberação dele
const item = (produto: number, nivel: number, suprimento: ItemMrp['suprimento'], x: Partial<ItemMrp> = {}): ItemMrp =>
  ({ produto_id: produto, variante_id: null, nome: `P${produto}`, nivel, suprimento, saldo: 0, parametros: P(), demandas: [], entradas: [], ...x });
const itens = new Map([
  [chave(1, null), item(1, 0, 'fabricado', { demandas: [D('2026-12-20', 10)], parametros: P({ lead_time: 3 }) })],
  [chave(2, null), item(2, 1, 'comprado', { saldo: 5, parametros: P({ lead_time: 2 }) })],
]);
const s = rodar(itens, hoje, (_p, _v, q) => ({ filhos: [{ produto_id: 2, variante_id: null, quantidade: q * 2 }, { produto_id: 99, variante_id: null, quantidade: 1 }], aviso: null }));
assert.deepEqual(s.map((x) => [x.produto_id, x.quantidade, x.necessidade, x.liberacao]), [[1, 10, '2026-12-20', '2026-12-17'], [2, 15, '2026-12-17', '2026-12-15']]);

// Nível errado (o componente já foi liquidado) é recusado
const errado = new Map([[chave(1, null), item(1, 1, 'fabricado', { demandas: [D(hoje, 1)] })], [chave(2, null), item(2, 0, 'comprado')]]);
assert.throws(() => rodar(errado, hoje, () => ({ filhos: [{ produto_id: 2, variante_id: null, quantidade: 1 }], aviso: null })), /desatualizado/);

console.log('mrp ok');
