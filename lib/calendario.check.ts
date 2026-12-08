/** Conferência das contas do calendário: npx tsx lib/calendario.check.ts */
import assert from 'node:assert/strict';
import { capacidadePorDia, erroDosTurnos, horasPorDia, mediaDosDias, type Turno } from './calendario';

const t = (dia_semana: number, turno: number, hora_inicio: string, hora_fim: string, intervalo_min = 0): Turno => ({ dia_semana, turno, hora_inicio, hora_fim, intervalo_min });

const semana = [2, 3, 4, 5, 6].map((d) => t(d, 1, '08:00', '17:48', 60));
assert.deepEqual(horasPorDia(semana).map((h) => h.toFixed(2)), ['0.00', '8.80', '8.80', '8.80', '8.80', '8.80', '0.00']);
assert.equal(capacidadePorDia(semana, 2, 85)[1].toFixed(2), '14.96'); // 8,8 h × 2 postos × 85%
assert.equal(mediaDosDias([0, 8, 8, 4, 0, 0, 0]).toFixed(4), '6.6667');
assert.equal(mediaDosDias([]), 0);
assert.equal(horasPorDia([t(2, 1, '22:00', '06:00', 60)])[1], 7); // vira o dia

assert.equal(erroDosTurnos(semana), null);
assert.equal(erroDosTurnos([]), null);
assert.equal(erroDosTurnos([t(2, 1, '06:00', '14:00'), t(2, 2, '14:00', '22:00'), t(2, 3, '22:00', '06:00'), t(3, 1, '06:00', '14:00')]), null); // 3 turnos colados
assert.match(erroDosTurnos([t(2, 1, '08:00', '08:00')])!, /fim é igual/);
assert.match(erroDosTurnos([t(2, 1, '08:00', '09:00', 60)])!, /intervalo/);
assert.match(erroDosTurnos([t(2, 1, '08:00', '12:00'), t(2, 2, '11:00', '15:00')])!, /sobrepõe/);
assert.match(erroDosTurnos([t(2, 1, '22:00', '06:00'), t(3, 1, '05:00', '12:00')])!, /sobrepõe/); // na virada do dia
assert.match(erroDosTurnos([t(7, 1, '22:00', '06:00'), t(1, 1, '05:00', '12:00')])!, /sobrepõe/); // de sábado para domingo
console.log('calendario: ok');
