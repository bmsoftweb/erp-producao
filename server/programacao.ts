import { Router } from 'express';
import type { Turno } from '../lib/calendario.js';
import { agendaDe, Centro, instante, janelasDe, programar, proximoDia, repartir, texto, type Agenda, type Excecao, type Instante, type Janelas, type OpProg, type Sentido } from '../lib/programacao.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import type { Db } from './explosao.js';
import { falha, idOuNull, rota } from './http.js';
import { prever } from './ops.js';
import { exigir } from './permissoes.js';

/**
 * Programação da fábrica (lib/programacao.ts): as operações abertas das ordens liberadas, em produção e pausadas, por
 * prioridade e entrega, com capacidade finita nos centros, a partir de agora. Grava início/fim previstos e a fila do centro
 * nas operações, início/fim nas OFs e o início da OP (sem mudar a versão dela). A operação arrastada no Gantt fica fixa (`programacao_fixa`).
 */

const VIVAS = "('liberada', 'em_producao', 'pausada')";

/** Ordens vivas com início e fim (das operações) e o atraso em relação à entrega */
async function ordens(c: Db, empresa: number) {
  const [l]: any = await c.query(
    `SELECT o.id, o.numero, o.status, o.prioridade, p.sku, p.nome AS produto, o.quantidade_planejada, o.unidade, DATE_FORMAT(o.entrega_prevista, '%Y-%m-%d') AS entrega_prevista,
            DATE_FORMAT(MIN(x.inicio_previsto), '%Y-%m-%d %H:%i') AS inicio_previsto, DATE_FORMAT(MAX(x.fim_previsto), '%Y-%m-%d %H:%i') AS fim_previsto,
            DATEDIFF(MAX(x.fim_previsto), o.entrega_prevista) AS atraso_dias, SUM(x.status NOT IN ('concluida', 'cancelada') AND x.fim_previsto IS NULL) AS sem_data,
            SUM(x.status NOT IN ('concluida', 'cancelada') AND x.programacao_fixa = 1) AS fixas
       FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id
       LEFT JOIN pcp_ofs f ON f.op_id = o.id LEFT JOIN pcp_of_operacoes x ON x.of_id = f.id
      WHERE o.empresa_id = ? AND o.status IN ${VIVAS} GROUP BY o.id ORDER BY o.prioridade, o.entrega_prevista IS NULL, o.entrega_prevista, o.numero`, [empresa]);
  return l.map((x: any) => ({ ...x, atraso_dias: x.atraso_dias > 0 ? Number(x.atraso_dias) : 0, sem_data: Number(x.sem_data), fixas: Number(x.fixas) }));
}

/** Centros da filial com a agenda (calendário do centro, ou o padrão da filial, com as exceções, × postos) */
type CentroDados = { nome: string; agenda: Agenda; janelas: Janelas; postos: number };
async function centrosDe(c: Db, empresa: number): Promise<Map<number, CentroDados>> {
  const [cts]: any = await c.query(
    `SELECT ct.id, CONCAT(ct.codigo, ' - ', ct.nome) AS nome, ct.postos, COALESCE(ct.calendario_id, (SELECT id FROM pcp_calendarios WHERE empresa_id = ? AND padrao = 1 AND ativo = 1 LIMIT 1)) AS calendario
       FROM pcp_centros_trabalho ct WHERE ct.empresa_id = ?`, [empresa, empresa]);
  const [turnos]: any = await c.query(
    `SELECT t.calendario_id, t.dia_semana, t.turno, TIME_FORMAT(t.hora_inicio, '%H:%i') AS hora_inicio, TIME_FORMAT(t.hora_fim, '%H:%i') AS hora_fim, t.intervalo_min
       FROM pcp_calendario_turnos t JOIN pcp_calendarios c ON c.id = t.calendario_id WHERE c.empresa_id = ?`, [empresa]);
  const [excecoes]: any = await c.query(
    `SELECT e.calendario_id, DATE_FORMAT(e.data, '%Y-%m-%d') AS data, e.tipo, e.horas FROM pcp_calendario_excecoes e JOIN pcp_calendarios c ON c.id = e.calendario_id
      WHERE c.empresa_id = ? AND e.data >= CURDATE()`, [empresa]);
  const centros = new Map<number, CentroDados>();
  for (const x of cts) {
    const meus = (l: any[]) => l.filter((t) => t.calendario_id === x.calendario);
    const [t, e] = [meus(turnos) as Turno[], meus(excecoes).map((e) => ({ ...e, horas: Number(e.horas) })) as Excecao[]];
    const postos = Number(x.postos) || 1;
    centros.set(x.id, { nome: x.nome, agenda: agendaDe(t, e, postos), janelas: janelasDe(t, e), postos });
  }

  return centros;
}

/**
 * Início previsto da OP = o primeiro início das operações dela. Sem mexer em `atualizado_em`: ele é a versão que a tela de
 * edição confere, e a programação não deve recusar quem está alterando a OP
 */
async function inicioDasOps(c: Db, ops: number[]) {
  if (!ops.length) return;
  await c.query(
    `UPDATE pcp_ops o JOIN (SELECT f.op_id, MIN(x.inicio_previsto) AS ini FROM pcp_ofs f JOIN pcp_of_operacoes x ON x.of_id = f.id
                            WHERE f.op_id IN (?) AND x.status <> 'cancelada' GROUP BY f.op_id) x ON x.op_id = o.id
        SET o.inicio_previsto = x.ini, o.atualizado_em = o.atualizado_em WHERE NOT (o.inicio_previsto <=> x.ini)`, [ops]);
}

export async function calcular(c: Db, empresa: number, sentido: Sentido = 'frente') {
  const [[agora]]: any = await c.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d') AS data, HOUR(NOW()) * 60 + MINUTE(NOW()) AS minuto");
  const lista = await ordens(c, empresa);
  const conflitos = new Map<number, Instante>();
  if (!lista.length) return { agora: agora as Instante, feitas: new Map<number, { inicio: Instante; fim: Instante }>(), operacoes: [] as any[], lista, conflitos };
  const ids = lista.map((o: any) => o.id);
  const [pais]: any = await c.query('SELECT id, op_pai_id FROM pcp_ops WHERE id IN (?)', [ids]);
  const [ofs]: any = await c.query('SELECT id, op_id, of_pai_id FROM pcp_ofs WHERE op_id IN (?)', [ids]);
  // O que falta: o setup só se nada foi feito; o resto do tempo na proporção do que falta (o tempo previsto já tem o setup e a eficiência)
  const [operacoes]: any = await c.query(
    `SELECT x.id, x.of_id, f.op_id, x.etapa, x.sequencia, x.centro_trabalho_id, x.status, DATE_FORMAT(x.inicio_previsto, '%Y-%m-%d %H:%i:00') AS inicio_previsto, DATE_FORMAT(x.fim_previsto, '%Y-%m-%d %H:%i:00') AS fim_previsto, x.posicao_fila, x.programacao_fixa,
            x.tipo = 'externa' OR x.status = 'em_terceiro' OR ct.tipo = 'externo' AS externa, COALESCE(NULLIF(fo.lead_time_externo_dias, 0), NULLIF(fp.lead_time_dias, 0)) AS dias,
            IF(x.quantidade_prevista > 0, (x.tempo_previsto_min - x.setup_previsto_min) * GREATEST(x.quantidade_prevista - x.quantidade_boa, 0) / x.quantidade_prevista, 0)
              + IF(x.quantidade_boa = 0 AND x.status IN ('aguardando', 'liberada'), x.setup_previsto_min, 0) AS minutos
       FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id
       LEFT JOIN pcp_ficha_operacoes fo ON fo.id = x.ficha_operacao_id LEFT JOIN cad_pessoas fp ON fp.id = x.fornecedor_id
      WHERE f.op_id IN (?) AND x.status NOT IN ('concluida', 'cancelada') AND f.status NOT IN ('concluida', 'cancelada')`, [ids]);

  const centros = new Map([...(await centrosDe(c, empresa))].map(([id, x]) => [id, new Centro(x.nome, x.janelas, x.postos)]));

  const pai = new Map<number, number | null>(pais.map((p: any) => [p.id, p.op_pai_id]));
  const entrada: OpProg[] = lista.map((o: any) => ({
    id: o.id, pai: pai.get(o.id) ?? null, entrega: o.entrega_prevista, iniciada: o.status !== 'liberada',
    ofs: ofs.filter((f: any) => f.op_id === o.id).map((f: any) => ({ id: f.id, pai: f.of_pai_id })),
    operacoes: operacoes.filter((x: any) => x.op_id === o.id).map((x: any) => ({
      id: x.id, of: x.of_id, etapa: x.etapa, sequencia: x.sequencia, centro: x.centro_trabalho_id, externa: !!Number(x.externa), minutos: Math.max(0, Number(x.minutos)), dias: x.dias == null ? null : Number(x.dias),
      fixa: Number(x.programacao_fixa) && x.inicio_previsto ? instante(x.inicio_previsto) : null,
    })),
  }));
  try {
    return { agora: agora as Instante, feitas: programar(entrada, centros, { data: agora.data, minuto: Number(agora.minuto) }, 1, sentido, conflitos), operacoes, lista, conflitos };
  } catch (e: any) {
    return falha(e.message);
  }
}

const sentidoDe = (b: any): Sentido => (b?.sentido === 'tras' ? 'tras' : 'frente');

/** Um planejador por vez: a segunda programação (ou arrasto) espera a primeira */
const travar = (c: Db, empresa: number) =>
  c.query(`SELECT id FROM pcp_ops WHERE empresa_id = ? AND status IN ${VIVAS} ORDER BY id FOR UPDATE`, [empresa]);

/** Programa a fábrica e grava só o que mudou (cada UPDATE vira uma linha na auditoria): operações, OFs e o início das OPs */
async function reprogramar(c: Db, empresa: number, sentido: Sentido) {
  const { feitas, operacoes, conflitos } = await calcular(c, empresa, sentido);
  // Fila de cada centro pela ordem do início
  const fila = new Map<number, number>();
  const ordem = operacoes.filter((x: any) => feitas.has(x.id))
    .sort((a: any, b: any) => texto(feitas.get(a.id)!.inicio).localeCompare(texto(feitas.get(b.id)!.inicio)));
  let mudaram = 0;
  for (const x of ordem) {
    const p = feitas.get(x.id)!;
    const posicao = x.centro_trabalho_id ? (fila.set(x.centro_trabalho_id, (fila.get(x.centro_trabalho_id) ?? 0) + 1), fila.get(x.centro_trabalho_id)!) : null;
    const [ini, fim] = [texto(p.inicio), texto(p.fim)];
    if (x.inicio_previsto === ini && x.fim_previsto === fim && x.posicao_fila === posicao) continue;
    await c.query('UPDATE pcp_of_operacoes SET inicio_previsto = ?, fim_previsto = ?, posicao_fila = ? WHERE id = ?', [ini, fim, posicao, x.id]);
    mudaram++;
  }
  const ofs = [...new Set<number>(operacoes.map((x: any) => x.of_id))];
  if (ofs.length) {
    await c.query(
      `UPDATE pcp_ofs f JOIN (SELECT of_id, MIN(inicio_previsto) AS ini, MAX(fim_previsto) AS fim FROM pcp_of_operacoes WHERE of_id IN (?) AND status NOT IN ('concluida', 'cancelada') GROUP BY of_id) x ON x.of_id = f.id
          SET f.inicio_previsto = x.ini, f.fim_previsto = x.fim WHERE NOT (f.inicio_previsto <=> x.ini AND f.fim_previsto <=> x.fim)`, [ofs]);
    await inicioDasOps(c, [...new Set<number>(operacoes.map((x: any) => x.op_id))]);
  }
  return { operacoes: ordem.length, mudaram, conflitos, dados: operacoes };
}

export function createProgramacaoRouter() {
  const r = Router();

  r.get('/programacao', rota(async (_req, _res, s) => ordens(pool, empresaDa(s))));

  r.post('/programacao', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const empresa = empresaDa(s);
    return gravar(s, async (c) => {
      await travar(c, empresa);
      const r = await reprogramar(c, empresa, sentidoDe(req.body));
      return { operacoes: r.operacoes, mudaram: r.mudaram };
    });
  }));

  // Solta as operações fixadas no Gantt e programa de novo
  r.post('/programacao/soltar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const empresa = empresaDa(s);
    return gravar(s, async (c) => {
      await travar(c, empresa);
      const [u]: any = await c.query(
        `UPDATE pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id SET x.programacao_fixa = 0
          WHERE o.empresa_id = ? AND o.status IN ${VIVAS} AND x.programacao_fixa = 1`, [empresa]);
      const r = await reprogramar(c, empresa, sentidoDe(req.body));
      return { soltas: u.affectedRows, operacoes: r.operacoes, mudaram: r.mudaram };
    });
  }));

  // Gantt: centros (linhas) com a capacidade de cada dia, as operações programadas no período e a carga de cada dia
  r.get('/programacao/gantt', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const dias = Math.min(Math.max(Number(req.query.dias) || 14, 1), 91);
    const [[agora]]: any = await pool.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i') AS agora, DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje");
    const datas = [agora.hoje];
    while (datas.length < dias) datas.push(proximoDia(datas.at(-1)!));
    const centros = await centrosDe(pool, empresa);
    const [ops]: any = await pool.query(
      `SELECT x.id, x.centro_trabalho_id AS centro, x.sequencia, x.etapa, x.descricao, x.status, x.tipo, x.posicao_fila, o.id AS op_id, o.numero, o.prioridade, p.sku, p.nome AS produto,
              DATE_FORMAT(x.inicio_previsto, '%Y-%m-%d %H:%i') AS inicio, DATE_FORMAT(x.fim_previsto, '%Y-%m-%d %H:%i') AS fim, DATE_FORMAT(o.entrega_prevista, '%Y-%m-%d') AS entrega,
              x.tempo_previsto_min AS minutos, x.programacao_fixa = 1 AS fixa
         FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id JOIN cad_produtos p ON p.id = f.produto_id
        WHERE o.empresa_id = ? AND o.status IN ${VIVAS} AND x.status NOT IN ('concluida', 'cancelada') AND x.inicio_previsto IS NOT NULL
          AND x.fim_previsto >= ? AND x.inicio_previsto < ? ORDER BY x.inicio_previsto`, [empresa, agora.hoje, `${proximoDia(datas.at(-1)!)} 00:00`]);
    // ponytail: a carga usa o tempo previsto inteiro da operação, também da que já começou
    const carga = new Map<number, Map<string, number>>();
    for (const o of ops) {
      const c = o.centro && centros.get(o.centro);
      if (!c || o.tipo === 'externa') continue;
      const m = carga.get(o.centro) ?? new Map<string, number>();
      for (const [d, min] of repartir(Number(o.minutos), instante(o.inicio), instante(o.fim), c.agenda)) m.set(d, (m.get(d) ?? 0) + min);
      carga.set(o.centro, m);
    }
    // Carga semanal: as OPs planejadas e firmadas (sem operações ainda) entram como "prevista", pelo roteiro que a liberação geraria,
    // espalhado do início previsto (ou hoje) até a entrega, na proporção da capacidade de cada dia
    const prevista = new Map<number, Map<string, number>>();
    const semRoteiro: string[] = [];
    if (req.query.previstas) {
      const [naoLiberadas]: any = await pool.query(
        `SELECT o.*, DATE_FORMAT(GREATEST(COALESCE(o.inicio_previsto, CURDATE()), CURDATE()), '%Y-%m-%d') AS de, DATE_FORMAT(o.entrega_prevista, '%Y-%m-%d') AS ate
           FROM pcp_ops o WHERE o.empresa_id = ? AND o.status IN ('planejada', 'firmada') AND (o.entrega_prevista IS NULL OR o.entrega_prevista >= CURDATE() - INTERVAL 30 DAY)
          ORDER BY o.entrega_prevista LIMIT 300`, [empresa]);
      // ponytail: uma conta da liberação por OP (algumas consultas cada), 6 de cada vez; até 300 OPs
      const planos: any[] = [];
      for (let i = 0; i < naoLiberadas.length; i += 6) {
        planos.push(...(await Promise.all(naoLiberadas.slice(i, i + 6).map((op: any) => prever(pool, s, op).then((x) => x.plano, () => null)))));
      }
      for (const [k, op] of naoLiberadas.entries()) {
        const plano = planos[k];
        if (!plano) {
          semRoteiro.push(String(op.numero));
          continue;
        }
        const inicio = instante(`${op.de} 00:00`);
        // Até o começo do dia da entrega; sem entrega (ou já vencida), tudo no primeiro dia
        const fim = op.ate && op.ate > op.de ? instante(`${op.ate} 00:00`) : instante(`${op.de} 23:59`);
        for (const o of plano.ofs.flatMap((f: any) => f.operacoes) as any[]) {
          const c = o.centro_trabalho_id && centros.get(o.centro_trabalho_id);
          if (!c || o.tipo === 'externa' || !o.tempo) continue;
          const m = prevista.get(o.centro_trabalho_id!) ?? new Map<string, number>();
          for (const [d, min] of repartir(o.tempo, inicio, fim, c.agenda)) m.set(d, (m.get(d) ?? 0) + min);
          prevista.set(o.centro_trabalho_id!, m);
        }
      }
    }
    const usados = new Set(ops.map((o: any) => o.centro));
    return {
      agora: agora.agora, datas, semRoteiro,
      centros: [...centros].map(([id, c]) => ({
        id, nome: c.nome, usado: usados.has(id),
        dias: datas.map((d) => {
          const a = c.agenda(d);
          return { capacidade: Math.round(a.capacidade), carga: Math.round(carga.get(id)?.get(d) ?? 0), prevista: Math.round(prevista.get(id)?.get(d) ?? 0), inicio: a.inicio, janela: a.janela };
        }),
      })),
      operacoes: ops.map((o: any) => ({ ...o, atrasa: !!o.entrega && o.fim.slice(0, 10) > o.entrega })),
    };
  }));

  // Arrastar no Gantt: a operação fica fixa no novo início (e no novo centro, do mesmo departamento) e a fábrica é programada de novo,
  // com as outras em volta. Recusa se ela começaria antes de a etapa anterior (ou o que a alimenta) ficar pronta
  r.put('/programacao/operacoes/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const id = idOuNull(req.params.id);
    const empresa = empresaDa(s);
    const inicio = String(req.body?.inicio ?? '');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(inicio)) falha('Início inválido.');
    const centro = req.body?.centro == null ? null : idOuNull(req.body.centro);
    return gravar(s, async (c) => {
      await travar(c, empresa);
      const [[x]]: any = await c.query(
        `SELECT x.id, f.op_id, o.numero, x.sequencia, x.tipo, x.centro_trabalho_id, ct.departamento_id, ct.tipo AS tipo_centro, x.status, x.inicio_previsto IS NULL AS sem_data,
                ? < DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i') AS passado
           FROM pcp_of_operacoes x JOIN pcp_ofs f ON f.id = x.of_id JOIN pcp_ops o ON o.id = f.op_id LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id
          WHERE x.id = ? AND o.empresa_id = ? AND o.status IN ${VIVAS} FOR UPDATE`, [inicio, id, empresa]);
      if (!x) falha('Operação não encontrada ou a ordem não está liberada.', 404);
      if (Number(x.sem_data)) falha('A operação ainda não foi programada: clique em Programar.');
      if (!['aguardando', 'liberada', 'pausada'].includes(x.status)) falha('Só a operação que ainda não começou (ou pausada) muda de horário.');
      if (Number(x.passado)) falha('O novo início já passou.');
      let novoCentro = x.centro_trabalho_id;
      if (centro && centro !== x.centro_trabalho_id) {
        if (!x.centro_trabalho_id || x.tipo === 'externa' || x.tipo_centro === 'externo') falha('Operação externa ou sem centro não muda de centro.');
        const [[d]]: any = await c.query('SELECT id, nome, departamento_id, tipo, ativo FROM pcp_centros_trabalho WHERE id = ? AND empresa_id = ?', [centro, empresa]);
        if (!d || !Number(d.ativo)) falha('Centro não encontrado ou inativo.');
        if (d.tipo === 'externo') falha('A operação não vai para um centro externo.');
        if (d.departamento_id !== x.departamento_id) falha(`O centro ${d.nome} é de outro departamento: a operação só muda para um centro do mesmo departamento.`);
        novoCentro = centro;
      }
      // O custo da OP não é recalculado: o centro novo pode ter outro custo-hora
      await c.query('UPDATE pcp_of_operacoes SET inicio_previsto = ?, centro_trabalho_id = ?, programacao_fixa = 1 WHERE id = ?', [`${inicio}:00`, novoCentro, x.id]);
      const r = await reprogramar(c, empresa, sentidoDe(req.body));
      const ruim = [...r.conflitos].find(([k]) => r.dados.find((o: any) => o.id === k)?.op_id === x.op_id);
      if (ruim) {
        const o = r.dados.find((o: any) => o.id === ruim[0]);
        const t = texto(ruim[1]);
        falha(`A operação ${o.sequencia} da OP ${x.numero} começaria antes de a etapa anterior (ou o que a alimenta) ficar pronta, em ${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11, 16)}.`);
      }
      return { mudaram: r.mudaram };
    });
  }));

  return r;
}
