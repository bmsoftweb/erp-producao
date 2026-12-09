import assert from 'node:assert/strict';
import { daquiEmDiante, situacoes, type OperacaoConta } from './apontamento.js';

const op = (id: number, of_id: number, etapa: number, previsto: number, boa = 0, refugo = 0, x: Partial<OperacaoConta> = {}): OperacaoConta => ({ id, of_id, etapa, previsto, boa, refugo, iniciada: boa + refugo > 0, ...x });
// OF 1 (10 máquinas) montada com a OF 2 (20 válvulas, 2 por máquina); a OF 1 tem duas operações em paralelo e o acabamento
const ofs = [{ id: 1, pai: null, quantidade: 10 }, { id: 2, pai: 1, quantidade: 20 }];
const st = (l: OperacaoConta[]) => { const s = situacoes(ofs, l); return [...l.map((o) => s.operacoes.get(o.id)!.status), ...ofs.map((f) => s.ofs.get(f.id)!.status)].join(' '); };

// Nada apontado: só a válvula pode começar
assert.equal(st([op(21, 2, 1, 20), op(11, 1, 1, 10), op(12, 1, 1, 10), op(13, 1, 2, 10)]), 'liberada aguardando aguardando aguardando aguardando liberada');
// 8 válvulas boas e 1 refugada liberam 4 máquinas
let l = [op(21, 2, 1, 20, 8, 1), op(11, 1, 1, 10), op(12, 1, 1, 10), op(13, 1, 2, 10)];
assert.equal(st(l), 'liberada liberada liberada aguardando liberada em_producao');
assert.deepEqual([situacoes(ofs, l).operacoes.get(11)!.chegou, situacoes(ofs, l).operacoes.get(21)!.saldo], [4, 11]);
// O acabamento espera as duas paralelas: vale a que fez menos
l = [op(21, 2, 1, 20, 8, 1), op(11, 1, 1, 10, 4), op(12, 1, 1, 10, 3), op(13, 1, 2, 10)];
assert.equal(situacoes(ofs, l).operacoes.get(13)!.chegou, 3);
assert.equal(situacoes(ofs, l).operacoes.get(11)!.status, 'aguardando'); // fez tudo o que chegou, mas a válvula não terminou
// Válvula terminada com 18 boas: só 9 máquinas, e a seguinte termina com 9
l = [op(21, 2, 1, 20, 18, 2), op(11, 1, 1, 10, 9), op(12, 1, 1, 10, 9), op(13, 1, 2, 10, 8, 1)];
assert.equal(st(l), 'concluida concluida concluida concluida concluida concluida');
// Sem nada bom na anterior, não há o que fazer na seguinte
assert.equal(st([op(21, 2, 1, 20, 0, 20), op(11, 1, 1, 10), op(12, 1, 1, 10), op(13, 1, 2, 10)]), 'concluida concluida concluida concluida concluida concluida');
// Terminada com menos por decisão; quem está rodando ou parado não é dado como pronto
assert.equal(st([op(21, 2, 1, 20, 10, 0, { encerrada: true }), op(11, 1, 1, 10, 5, 0, { rodando: true }), op(12, 1, 1, 10, 2, 0, { parada: true }), op(13, 1, 2, 10)]), 'concluida em_execucao pausada liberada em_producao concluida');
// OF sem roteiro passa adiante o que chegou das filhas dela, e sozinha não segura ninguém
const tres = [{ id: 1, pai: null, quantidade: 10 }, { id: 2, pai: 1, quantidade: 10 }, { id: 3, pai: 2, quantidade: 5 }];
assert.equal(situacoes(tres, [op(31, 3, 1, 5, 2), op(11, 1, 1, 10)]).operacoes.get(11)!.chegou, 4);
assert.equal(situacoes([ofs[0], ofs[1]], [op(11, 1, 1, 10)]).operacoes.get(11)!.status, 'liberada');
assert.deepEqual([...daquiEmDiante(ofs, l, 21)].sort(), [11, 12, 13, 21]);
assert.deepEqual([...daquiEmDiante(ofs, l, 12)].sort(), [12, 13]);
// Inspeção: a seguinte só recebe o que passou; com lote esperando, a anterior fica em inspeção e pode chegar mais
const uma = [{ id: 1, pai: null, quantidade: 10 }];
let x = situacoes(uma, [op(11, 1, 1, 10, 10, 0, { passa: 6, retida: true }), op(12, 1, 2, 10, 6)]);
assert.deepEqual([x.operacoes.get(11)!.status, x.operacoes.get(12)!.chegou, x.operacoes.get(12)!.status, x.ofs.get(1)!.terminou], ['em_inspecao', 6, 'aguardando', false]);
x = situacoes(uma, [op(11, 1, 1, 10, 10, 0, { passa: 10 }), op(12, 1, 2, 10, 10)]);
assert.deepEqual([x.operacoes.get(11)!.status, x.operacoes.get(12)!.status, x.ofs.get(1)!.feito], ['concluida', 'concluida', 10]);
console.log('apontamento: ok');
