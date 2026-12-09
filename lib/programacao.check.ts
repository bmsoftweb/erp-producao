/** Conferência da programação: npx tsx lib/programacao.check.ts */
import assert from 'node:assert/strict';
import type { Turno } from './calendario';
import { agendaDe, Centro, instante, janelasDe, programar, repartir, texto, type Excecao, type OpProg } from './programacao';

const t = (dia_semana: number, hora_inicio: string, hora_fim: string, intervalo_min = 0, turno = 1): Turno => ({ dia_semana, turno, hora_inicio, hora_fim, intervalo_min });
// Segunda a sexta, 8h às 16h sem intervalo = 480 min por posto
const semana = [2, 3, 4, 5, 6].map((d) => t(d, '08:00', '16:00'));
const exc: Excecao[] = [{ data: '2026-12-25', tipo: 'feriado', horas: 0 }, { data: '2026-12-12', tipo: 'hora_extra', horas: 4 }, { data: '2026-12-16', tipo: 'parada', horas: 2 }];
const janelas = janelasDe(semana, exc);
const agenda = agendaDe(semana, exc, 1);
assert.deepEqual(agenda('2026-12-14'), { inicio: 480, janela: 480, capacidade: 480 }); // segunda
assert.equal(agenda('2026-12-13').capacidade, 0); // domingo
assert.equal(agenda('2026-12-25').capacidade, 0); // feriado (sexta)
assert.deepEqual(agenda('2026-12-12'), { inicio: 480, janela: 240, capacidade: 240 }); // sábado com hora extra
assert.deepEqual(janelas('2026-12-16'), [[480, 840]]); // parada de 2 h tira do fim do dia
assert.equal(agendaDe(semana, [], 2)('2026-12-14').capacidade, 960); // 2 postos
// Intervalo no meio do turno: 8h–17h com 60 min = 8h–12h e 13h–17h
assert.deepEqual(janelasDe([t(2, '08:00', '17:00', 60)], [])('2026-12-14'), [[480, 720], [780, 1020]]);

assert.equal(texto({ data: '2026-12-11', minuto: 599.7 }), '2026-12-11 10:00:00');
assert.equal(texto({ data: '2026-12-11', minuto: 1439.6 }), '2026-12-12 00:00:00');

const segunda = { data: '2026-12-14', minuto: 0 };
const ht = (r: { inicio: { data: string; minuto: number }; fim: { data: string; minuto: number } }) => [texto(r.inicio).slice(5, 16), texto(r.fim).slice(5, 16)];
// 600 min a partir de segunda: 480 na segunda (8h–16h) + 120 na terça (8h–10h)
let c = new Centro('C1', janelas);
assert.deepEqual(ht(c.alocar(600, segunda)), ['12-14 08:00', '12-15 10:00']);
// O segundo trabalho espera o primeiro no mesmo posto
assert.deepEqual(ht(c.alocar(60, segunda)), ['12-15 10:00', '12-15 11:00']);
// Começa no meio do dia: 12h
assert.equal(texto(new Centro('C2', janelas).alocar(60, { data: '2026-12-14', minuto: 720 }).inicio), '2026-12-14 12:00:00');
// Pula o intervalo do almoço: 4 h a partir das 10h = 10h–12h + 13h–15h
assert.deepEqual(ht(new Centro('C3', janelasDe([t(2, '08:00', '17:00', 60)], [])).alocar(240, { data: '2026-12-14', minuto: 600 })), ['12-14 10:00', '12-14 15:00']);
// Encaixa no buraco: ocupa 8h–9h e 11h–16h; uma de 60 min cabe às 9h, uma de 3 h só depois
c = new Centro('C4', janelas);
c.alocar(60, { data: '2026-12-14', minuto: 480 });
c.alocar(300, { data: '2026-12-14', minuto: 660 });
assert.deepEqual(ht(c.alocar(60, segunda)), ['12-14 09:00', '12-14 10:00']);
assert.deepEqual(ht(c.alocar(180, segunda)), ['12-15 08:00', '12-15 11:00']);
// Dois postos: a segunda operação vai no outro posto, ao mesmo tempo
c = new Centro('C5', janelas, 2);
assert.deepEqual([ht(c.alocar(120, segunda)), ht(c.alocar(120, segunda))], [['12-14 08:00', '12-14 10:00'], ['12-14 08:00', '12-14 10:00']]);
// Turno da noite: 22h–6h; 10 h a partir de segunda 22h = até terça 6h e de terça 22h a 0h
c = new Centro('Noite', janelasDe([2, 3, 4, 5, 6].map((d) => t(d, '22:00', '06:00')), []));
assert.deepEqual(ht(c.alocar(600, { data: '2026-12-14', minuto: 1200 })), ['12-14 22:00', '12-16 00:00']);
// Sem capacidade nenhuma: recusa
assert.throws(() => new Centro('Vazio', janelasDe([], [])).alocar(10, segunda), /Vazio/);

// Ordem: etapas em sequência, mesma etapa em paralelo, OF filha antes da mãe, OP filha antes da mãe; externa com os dias dela
const centros = new Map([[1, new Centro('A', janelas)], [2, new Centro('B', janelas)]]);
const ops: OpProg[] = [
  { id: 10, pai: null, ofs: [{ id: 100, pai: null }, { id: 101, pai: 100 }], operacoes: [
    { id: 1, of: 100, etapa: 1, sequencia: 10, centro: 1, externa: false, minutos: 60 },
    { id: 2, of: 100, etapa: 1, sequencia: 20, centro: 2, externa: false, minutos: 120 },
    { id: 3, of: 100, etapa: 2, sequencia: 30, centro: 1, externa: false, minutos: 60 },
    { id: 4, of: 101, etapa: 1, sequencia: 10, centro: 2, externa: false, minutos: 60 },
  ] },
  { id: 20, pai: 10, ofs: [{ id: 200, pai: null }], operacoes: [{ id: 5, of: 200, etapa: 1, sequencia: 10, centro: 1, externa: true, minutos: 0, dias: 2 }] },
];
const p = programar(ops, centros, { data: '2026-12-14', minuto: 480 });
const h = (id: number) => ht(p.get(id)!);
assert.deepEqual(h(5), ['12-14 08:00', '12-16 08:00']); // OP filha externa: 2 dias corridos
assert.deepEqual(h(4), ['12-16 08:00', '12-16 09:00']); // OF filha, depois da OP filha
assert.deepEqual(h(1), ['12-16 09:00', '12-16 10:00']); // etapa 1 em paralelo…
assert.deepEqual(h(2), ['12-16 09:00', '12-16 11:00']);
assert.deepEqual(h(3), ['12-16 11:00', '12-16 12:00']); // …etapa 2 depois da mais lenta

// Para trás: termina até o começo do dia da entrega (sexta 18/12 → quinta 16h), o mais tarde possível, na ordem inversa
const novos = () => new Map([[1, new Centro('A', janelas)], [2, new Centro('B', janelas)]]);
const tras = programar(ops.map((o) => ({ ...o, entrega: o.pai ? null : '2026-12-18' })), novos(), { data: '2026-12-14', minuto: 480 }, 1, 'tras');
const ht2 = (id: number) => ht(tras.get(id)!);
assert.deepEqual(ht2(3), ['12-17 15:00', '12-17 16:00']); // última etapa termina às 16h de quinta
assert.deepEqual(ht2(2), ['12-17 13:00', '12-17 15:00']); // etapa 1 termina quando a 2 começa
assert.deepEqual(ht2(1), ['12-17 14:00', '12-17 15:00']);
assert.deepEqual(ht2(4), ['12-17 12:00', '12-17 13:00']); // OF filha termina quando a mãe começa
assert.deepEqual(ht2(5), ['12-15 12:00', '12-17 12:00']); // OP filha externa: 2 dias antes
// Não cabe entre agora e a entrega: a árvore toda vai para a frente
const apertada = programar(ops.map((o) => ({ ...o, entrega: o.pai ? null : '2026-12-15' })), novos(), { data: '2026-12-14', minuto: 480 }, 1, 'tras');
assert.deepEqual(ht(apertada.get(3)!), h(3));
// Já começada: para a frente
assert.deepEqual(ht(programar(ops.map((o) => ({ ...o, entrega: '2026-12-18', iniciada: true })), novos(), { data: '2026-12-14', minuto: 480 }, 1, 'tras').get(3)!), h(3));
// Encaixe para trás: ocupado 14h–16h de quinta, uma de 60 min termina às 14h
const cb = new Centro('T', janelas);
cb.alocar(120, { data: '2026-12-17', minuto: 840 });
assert.deepEqual(ht(cb.alocarAte(60, { data: '2026-12-18', minuto: 0 }, segunda)!), ['12-17 13:00', '12-17 14:00']);
assert.equal(cb.alocarAte(600, { data: '2026-12-14', minuto: 600 }, segunda), null); // não cabe depois do piso

// Fixa: a op 1 (etapa 1, centro A) presa na quinta 8h; a 3 (etapa 2, centro A) vem depois da mais lenta da etapa, e as outras se encaixam em volta
const comFixa = (fixa: string) => ops.map((o) => ({ ...o, operacoes: o.operacoes.map((x) => (x.id === 1 ? { ...x, fixa: instante(fixa) } : x)) }));
let conf = new Map();
const fx = programar(comFixa('2026-12-17 08:00'), novos(), { data: '2026-12-14', minuto: 480 }, 1, 'frente', conf);
assert.deepEqual(ht(fx.get(1)!), ['12-17 08:00', '12-17 09:00']);
assert.deepEqual(ht(fx.get(2)!), ['12-16 09:00', '12-16 11:00']); // a da mesma etapa segue no horário dela
assert.deepEqual(ht(fx.get(3)!), ['12-17 09:00', '12-17 10:00']); // a etapa seguinte é empurrada
assert.equal(conf.size, 0);
// Fixa antes de a OF filha ficar pronta (quarta 9h): conflito, com o instante possível
conf = new Map();
programar(comFixa('2026-12-15 08:00'), novos(), { data: '2026-12-14', minuto: 480 }, 1, 'frente', conf);
assert.equal(texto(conf.get(1)), '2026-12-16 09:00:00');
// A fixa ocupa o posto: outra no mesmo horário vai para depois
const cf = new Centro('F', janelas);
cf.fixar(60, { data: '2026-12-14', minuto: 480 });
assert.deepEqual(ht(cf.alocar(60, segunda)), ['12-14 09:00', '12-14 10:00']);

// Carga: 600 min de segunda 8h a terça 10h ficam 480 + 120; fora do expediente, tudo no dia do início
assert.deepEqual([...repartir(600, instante('2026-12-14 08:00'), instante('2026-12-15 10:00'), agenda)], [['2026-12-14', 480], ['2026-12-15', 120]]);
assert.deepEqual([...repartir(30, instante('2026-12-13 10:00'), instante('2026-12-13 11:00'), agenda)], [['2026-12-13', 30]]);

console.log('programacao ok');
