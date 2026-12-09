/** Conferência do custo real: npx tsx lib/custo.check.ts */
import assert from 'node:assert/strict';
import { apurar, type EntradaCusto } from './custo.js';

const base: EntradaCusto = {
  planejada: 10, boa: 8, custo_padrao_unit: 30, refugo: 2, terceiros: 15, credito: 5,
  // Padrão de 10 peças: material 200, 5 h a 10 + 4 + 6 = 20/h
  padrao: [{ elemento: 'material', valor: 200, horas: null }, { elemento: 'mao_obra', valor: 50, horas: 5 }, { elemento: 'maquina', valor: 20, horas: 5 }, { elemento: 'ggf', valor: 30, horas: 5 }, { elemento: 'terceiros', valor: 10, horas: null }, { elemento: 'credito_subproduto', valor: 0, horas: null }],
  materiais: [{ id: 1, previsto: 20, custo: 10 }],
  // 18 entregues a 11, 2 devolvidas a 11, 1 avulsa a 7
  consumos: [{ material: 1, quantidade: 18, custo: 11, devolucao: false }, { material: 1, quantidade: 2, custo: 11, devolucao: true }, { material: null, quantidade: 1, custo: 7, devolucao: false }],
  // 4 h de produção (operador a 12), 1 h de parada (operador sem custo: o do centro, 10)
  tempos: [{ tipo: 'producao', minutos: 240, hora_operador: 12, hora_mo: 10, hora_maquina: 4, hora_ggf: 6 }, { tipo: 'parada', minutos: 60, hora_operador: 0, hora_mo: 10, hora_maquina: 4, hora_ggf: 6 }],
};
const a = apurar(base);
const de = (e: string) => a.linhas.find((l) => l.elemento === e)!;
assert.equal(de('material').real, 183); // 16 × 11 + 7
assert.equal(de('material').previsto, 160); // 200 × 0,8
assert.equal(de('mao_obra').real, 58); // 4 × 12 + 1 × 10
assert.equal(de('maquina').real, 16); // a parada não conta
assert.equal(de('ggf').real, 24);
assert.equal(de('ggf').horas_real, 4);
assert.equal(a.total.padrao, 310); // 200 + 50 + 20 + 30 + 10
assert.equal(a.total.real, 291); // 183 + 58 + 16 + 24 + 15 − 5
assert.equal(a.total.previsto, 248);
assert.equal(a.unitario, 36.375);
assert.equal(a.variacoes.material_preco, 16); // 16 × (11 − 10)
assert.equal(a.variacoes.material_quantidade, 7); // (16 − 16) × 10 + 7 avulsa
assert.equal(a.variacoes.eficiencia, 0); // 4 h = 5 × 0,8
assert.equal(a.variacoes.total, 43);
assert.equal(a.variacoes.outras, 20); // taxa (58 + 16 + 24 − 80 = 18) + terceiros (15 − 8 = 7) − crédito (5)
assert.equal(a.refugo, 60);
// Nada bom: sem unitário, previsto zero
const z = apurar({ ...base, boa: 0 });
assert.equal(z.unitario, null);
assert.equal(z.total.previsto, 0);
// Encerrada: vale o gravado; a eficiência usa as horas gravadas
const e = apurar({ ...base, gravado: { reais: { material: 100, mao_obra: 40, maquina: 10, ggf: 10, terceiros: 0, credito_subproduto: 0 }, horas: 3 } });
assert.equal(e.total.real, 160);
assert.equal(e.variacoes.eficiencia, -20); // (3 − 4) × 20
console.log('custo: ok');
