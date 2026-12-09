import assert from 'node:assert/strict';
import { percorrer, type No } from './rastreio.js';

// Conferência: npx tsx lib/rastreio.check.ts
const GRAFO: Record<string, string[]> = { a: ['b', 'c'], b: ['d'], c: ['d', 'a'], d: [] };
const abertos: string[] = [];
const no = (k: string): No<{ k: string }> => ({ chave: k, linha: { k }, filhos: async () => (abertos.push(k), GRAFO[k].map(no)) });
const ver = (l: { k: string; nivel: number; repetido: boolean }[]) => l.map((x) => `${x.nivel}${x.k}${x.repetido ? '*' : ''}`).join(' ');

// O repetido aparece, mas não é aberto de novo: nem o círculo (c → a) prende
const r = await percorrer([no('a')]);
assert.equal(ver(r.linhas), '0a 1b 2d 1c 2d* 2a*');
assert.equal(abertos.join(''), 'abdc');
assert.equal(r.cortado, false);
// Sem chave nunca é repetido
assert.equal(ver((await percorrer([{ chave: null, linha: { k: 'n' } }, { chave: null, linha: { k: 'n' } }])).linhas), '0n 0n');
// O limite corta e avisa; no limite exato, não
const tres = ['x', 'y', 'z'].map((k) => ({ chave: k, linha: { k } }));
assert.deepEqual([(await percorrer(tres, 2)).cortado, (await percorrer(tres, 2)).linhas.length, (await percorrer(tres, 3)).cortado], [true, 2, false]);
console.log('rastreio: ok');
