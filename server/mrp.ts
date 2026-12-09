import { Router } from 'express';
import { chave, rodar, SEM_PARAMETROS, somarDias, type ItemMrp, type Movimento, type Parametros, type Sugestao } from '../lib/mrp.js';
import { q4 } from '../lib/estoque.js';
import { configDa } from './config.js';
import { gravar, hojeSql, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { carregarBase, escolherFicha, montar, variantesDe } from './explosao.js';
import { ErroHttp, falha, idOuNull, rota } from './http.js';
import { cancelar, criar, livreDe, travar } from './ops.js';
import type { PoolConnection } from 'mysql2/promise';
import { exigir } from './permissoes.js';
import { PENDENTE } from './reservas.js';
import type { SessionData } from './session.js';

/**
 * MRP da filial: lê tudo em poucas consultas, liquida em memória (lib/mrp.ts) e grava a execução com as sugestões.
 *   Demanda: pedidos (DAV) a entregar − reservado, previsão de vendas (a do mês corrente descontada dos pedidos), estoque
 *   mínimo/segurança e os materiais das OPs planejadas e firmadas. Entrada: livre (saldo − reservado − o que as ordens
 *   liberadas vão consumir), o que falta das OPs abertas, pedidos de compra e solicitações em aberto.
 */

const FORA = "('servico', 'ferramenta', 'fantasma')";
const ACAO = { fabricado: 'produzir', comprado: 'comprar', terceirizado: 'terceirizar' } as const;

export async function executar(s: SessionData): Promise<{ sugestoes: Sugestao[]; itens: number }> {
  const [grupo, empresa] = [grupoDa(s), empresaDa(s)];
  const cfg = await configDa(empresa);
  const hoje = await hojeSql(pool);
  const ate = somarDias(hoje, Number(cfg.horizonte_mrp_dias) || 90);

  const [prods]: any = await pool.query(
    `SELECT i.produto_id, i.suprimento, i.nivel_baixo, p.sku, p.nome FROM pcp_itens i JOIN cad_produtos p ON p.id = i.produto_id
      WHERE i.grupo_id = ? AND i.tipo_item NOT IN ${FORA} AND p.ativo = 1`, [grupo]);
  const [vars]: any = await pool.query(
    `SELECT v.id, v.produto_id FROM cad_produtos_variantes v JOIN pcp_itens i ON i.produto_id = v.produto_id WHERE i.grupo_id = ? AND v.ativo = 1`, [grupo]);
  const [params]: any = await pool.query(
    `SELECT produto_id, variante_id, estoque_minimo, estoque_seguranca, lote_minimo, lote_multiplo, lead_time_dias FROM pcp_itens_planejamento WHERE empresa_id = ?`, [empresa]);
  const parametro = new Map<string, Parametros>(params.map((x: any) => [chave(x.produto_id, x.variante_id), {
    minimo: Number(x.estoque_minimo), seguranca: Number(x.estoque_seguranca), lote_minimo: Number(x.lote_minimo), lote_multiplo: Number(x.lote_multiplo), lead_time: Number(x.lead_time_dias),
  }]));
  const variantesDo = new Map<number, number[]>();
  for (const v of vars) variantesDo.set(v.produto_id, [...(variantesDo.get(v.produto_id) ?? []), v.id]);

  // Um item por produto, ou por variante ativa no produto com grade. A linha da variante vence a do produto
  const itens = new Map<string, ItemMrp>();
  for (const p of prods) {
    for (const v of variantesDo.get(p.produto_id) ?? [null]) {
      itens.set(chave(p.produto_id, v), {
        produto_id: p.produto_id, variante_id: v, nome: `${p.sku} ${p.nome}`, nivel: Number(p.nivel_baixo), suprimento: p.suprimento,
        saldo: 0, parametros: parametro.get(chave(p.produto_id, v)) ?? parametro.get(chave(p.produto_id, null)) ?? SEM_PARAMETROS, demandas: [], entradas: [],
      });
    }
  }
  const produtos = prods.length ? prods.map((p: any) => p.produto_id) : [0];
  const de = (produto: number, variante: number | null) => itens.get(chave(produto, variante));
  const noHorizonte = (m: Movimento) => m.data <= ate;
  const demanda = (produto: number, variante: number | null, m: Movimento) => noHorizonte(m) && m.quantidade > 0 && de(produto, variante)?.demandas.push(m);
  const entrada = (produto: number, variante: number | null, m: Movimento) => noHorizonte(m) && m.quantidade > 0 && de(produto, variante)?.entradas.push(m);
  const dia = (d: unknown) => (d ? String(d).slice(0, 10) : hoje);

  for (const [k, q] of await livreDe(pool, empresa, produtos)) {
    const i = itens.get(k);
    if (i) i.saldo = q4(q);
  }

  // Pedidos: o reservado para eles já saiu do livre
  const [davs]: any = await pool.query(
    `SELECT i.produto_id, i.variante_id, d.numero, ${PENDENTE} - COALESCE((SELECT SUM(x.reservado) FROM pcp_op_pedidos x WHERE x.dav_item_id = i.id), 0) AS q
       FROM ven_davs d JOIN ven_dav_itens i ON i.dav_id = d.id JOIN pcp_itens t ON t.produto_id = i.produto_id AND t.grupo_id = ?
      WHERE d.empresa_id = ? AND d.tipo = 'pedido' AND d.status IN ('aberto', 'parcial') AND i.cancelado = 0 HAVING q > 0`, [grupo, empresa]);
  const pedidos = new Map<string, number>();
  for (const x of davs) {
    demanda(x.produto_id, x.variante_id, { tipo: 'pedido', data: hoje, quantidade: q4(Number(x.q)), descricao: `Pedido ${x.numero}` });
    pedidos.set(chave(x.produto_id, x.variante_id), (pedidos.get(chave(x.produto_id, x.variante_id)) ?? 0) + Number(x.q));
  }

  // ponytail: a previsão do mês corrente é consumida pelos pedidos em aberto (todos, de qualquer mês); os outros meses valem inteiros
  const [prevs]: any = await pool.query(
    `SELECT produto_id, variante_id, DATE_FORMAT(periodo, '%Y-%m-%d') AS periodo, quantidade FROM pcp_previsoes WHERE empresa_id = ? AND periodo >= ? AND periodo <= ?`,
    [empresa, `${hoje.slice(0, 7)}-01`, ate]);
  for (const x of prevs) {
    const corrente = x.periodo.slice(0, 7) === hoje.slice(0, 7);
    const q = q4(Number(x.quantidade) - (corrente ? pedidos.get(chave(x.produto_id, x.variante_id)) ?? 0 : 0));
    demanda(x.produto_id, x.variante_id, { tipo: 'previsao', data: corrente ? hoje : x.periodo, quantidade: q, descricao: `Previsão de ${x.periodo.slice(5, 7)}/${x.periodo.slice(0, 4)}` });
  }

  // Ficha vigente de todos os fabricados e terceirizados de uma vez (a carga desce nível a nível)
  const fabricados = prods.filter((p: any) => p.suprimento !== 'comprado').map((p: any) => p.produto_id);
  const base = await carregarBase(pool, { grupo, empresa, data: hoje, produtos: fabricados });
  // ponytail: montar() abre a árvore inteira para usar só o primeiro nível; um explodir de um nível se a carga pesar
  const explodir = (produto: number, variante: number | null, quantidade: number) => {
    const ficha = escolherFicha(base, produto, variante);
    if (!ficha) return { filhos: [], aviso: 'Sem ficha vigente: os componentes não foram planejados' };
    const filhos = montar(base, ficha, ficha.variante_id ?? variante, quantidade).arvore.filhos.filter((f) => !f.reserva);
    return { filhos, aviso: null };
  };

  // OPs abertas: o que falta produzir entra na entrega prevista; as planejadas e firmadas ainda não têm material, então a ficha vira demanda no início
  const [ops]: any = await pool.query(
    `SELECT o.id, o.numero, o.produto_id, o.status, DATE_FORMAT(o.inicio_previsto, '%Y-%m-%d') AS inicio, DATE_FORMAT(o.entrega_prevista, '%Y-%m-%d') AS entrega,
            IF(g.id IS NULL, o.variante_id, g.variante_id) AS v, IF(g.id IS NULL, o.quantidade_planejada - o.quantidade_produzida, g.quantidade_planejada - g.quantidade_produzida) AS q
       FROM pcp_ops o LEFT JOIN pcp_op_grade g ON g.op_id = o.id WHERE o.empresa_id = ? AND o.status NOT IN ('concluida', 'encerrada', 'cancelada')`, [empresa]);
  for (const o of ops) {
    const q = q4(Number(o.q));
    if (q <= 0) continue;
    entrada(o.produto_id, o.v, { tipo: 'op', data: dia(o.entrega), quantidade: q, descricao: `OP ${o.numero}`, ref: { tabela: 'pcp_ops', id: o.id } });
    if (o.status !== 'planejada' && o.status !== 'firmada') continue;
    const inicio = o.inicio ?? (o.entrega ? somarDias(o.entrega, -(de(o.produto_id, o.v)?.parametros.lead_time ?? 0)) : hoje);
    for (const f of explodir(o.produto_id, o.v, q).filhos) demanda(f.produto_id, f.variante_id, { tipo: 'dependente', data: inicio, quantidade: q4(f.quantidade), descricao: `Material da OP ${o.numero}` });
  }

  // Compras: o que falta receber, na unidade do estoque
  const [compras]: any = await pool.query(
    `SELECT i.id, i.produto_id, i.variante_id, p.numero, DATE_FORMAT(COALESCE(i.previsao_entrega, p.previsao_entrega), '%Y-%m-%d') AS data,
            (i.quantidade - COALESCE((SELECT SUM(ei.quantidade_pedido) FROM com_entrada_itens ei JOIN com_entradas en ON en.id = ei.entrada_id WHERE ei.pedido_item_id = i.id AND en.status = 'lancada'), 0)) * COALESCE(NULLIF(i.fator, 0), 1) AS q
       FROM com_pedidos p JOIN com_pedido_itens i ON i.pedido_id = p.id
      WHERE p.empresa_id = ? AND p.status IN ('aguardando_aprovacao', 'aprovado', 'enviado', 'parcial') AND i.encerrado = 0 AND i.produto_id IN (?)`, [empresa, produtos]);
  for (const x of compras) entrada(x.produto_id, x.variante_id, { tipo: 'compra', data: dia(x.data), quantidade: q4(Number(x.q)), descricao: `Pedido de compra ${x.numero}`, ref: { tabela: 'com_pedido_itens', id: x.id } });

  // Solicitações ainda sem pedido de compra
  const [sols]: any = await pool.query(
    `SELECT i.id, i.produto_id, i.variante_id, s.numero, DATE_FORMAT(s.data_necessidade, '%Y-%m-%d') AS data, i.quantidade AS q
       FROM com_solicitacoes s JOIN com_solicitacao_itens i ON i.solicitacao_id = s.id
      WHERE s.empresa_id = ? AND s.status IN ('aberta', 'aprovada') AND i.produto_id IN (?)
        AND NOT EXISTS (SELECT 1 FROM com_pedido_itens pi JOIN com_pedidos pp ON pp.id = pi.pedido_id WHERE pi.solicitacao_item_id = i.id AND pp.status <> 'cancelado')`, [empresa, produtos]);
  for (const x of sols) entrada(x.produto_id, x.variante_id, { tipo: 'solicitacao', data: dia(x.data), quantidade: q4(Number(x.q)), descricao: `Solicitação de compra ${x.numero}`, ref: { tabela: 'com_solicitacao_itens', id: x.id } });

  // Cancelar pelo MRP só a OP que ainda não foi liberada; a liberada sem necessidade fica com quem programa
  const cancelaveis = new Set(ops.filter((o: any) => o.status === 'planejada' || o.status === 'firmada').map((o: any) => o.id));
  try {
    const sugestoes = rodar(itens, hoje, explodir).filter((x) => x.acao !== 'cancelar' || x.entrada?.ref?.tabela !== 'pcp_ops' || cancelaveis.has(x.entrada.ref.id));
    return { sugestoes, itens: itens.size };
  } catch (e) {
    // rodar() recusa com Error simples (nível desatualizado): vira mensagem para o usuário
    return e instanceof ErroHttp || !(e instanceof Error) ? Promise.reject(e) : falha(e.message);
  }
}

export function createMrpRouter() {
  const r = Router();

  r.get('/mrp/execucoes', rota(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT e.id, e.status, e.itens_processados, e.duracao_ms, e.erro, DATE_FORMAT(e.iniciado_em, '%Y-%m-%d %H:%i:%s') AS iniciado_em, u.nome AS usuario,
              (SELECT COUNT(*) FROM pcp_mrp_sugestoes x WHERE x.execucao_id = e.id) AS sugestoes
         FROM pcp_mrp_execucoes e LEFT JOIN sys_usuarios u ON u.id = e.usuario_id WHERE e.empresa_id = ? ORDER BY e.id DESC LIMIT 30`, [empresaDa(s)]);
    return l;
  }));

  r.get('/mrp/execucoes/:id', rota(async (req, _res, s) => {
    const [[e]]: any = await pool.query(
      `SELECT id, status, parametros, itens_processados, duracao_ms, erro, DATE_FORMAT(iniciado_em, '%Y-%m-%d %H:%i:%s') AS iniciado_em FROM pcp_mrp_execucoes WHERE id = ? AND empresa_id = ?`,
      [idOuNull(req.params.id), empresaDa(s)]);
    if (!e) falha('Execução não encontrada.', 404);
    const [l]: any = await pool.query(
      `SELECT x.id, x.produto_id, x.variante_id, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade, x.nivel, x.acao, x.quantidade,
              DATE_FORMAT(x.data_necessidade, '%Y-%m-%d') AS data_necessidade, DATE_FORMAT(x.data_liberacao, '%Y-%m-%d') AS data_liberacao, x.estoque_projetado, x.origem, x.status, x.op_id, x.com_solicitacao_id, o.numero AS op_numero, cs.numero AS solicitacao_numero
         FROM pcp_mrp_sugestoes x JOIN cad_produtos p ON p.id = x.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
         LEFT JOIN pcp_ops o ON o.id = x.op_id LEFT JOIN com_solicitacoes cs ON cs.id = x.com_solicitacao_id
        WHERE x.execucao_id = ? ORDER BY x.nivel, p.nome, x.variante_id, x.data_necessidade, x.id`, [e.id]);
    const ids = [...new Set<number>(l.filter((x: any) => x.variante_id).map((x: any) => x.produto_id))];
    const nomes = new Map((ids.length ? await variantesDe(pool, ids) : []).map((v) => [v.id, v.nome]));
    return { ...e, sugestoes: l.map((x: any) => ({ ...x, variante: x.variante_id ? nomes.get(x.variante_id) ?? null : null })) };
  }));

  r.post('/mrp/executar', rota(async (_req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const empresa = empresaDa(s);
    const cfg = await configDa(empresa);
    if (!Number(cfg.usa_mrp)) falha('O MRP está desligado nesta filial (Configurações).');
    const inicio = Date.now();
    const id = await gravar(s, async (c) => {
      const [[rodando]]: any = await c.query(
        "SELECT id FROM pcp_mrp_execucoes WHERE empresa_id = ? AND status = 'executando' AND iniciado_em > NOW() - INTERVAL 10 MINUTE FOR UPDATE", [empresa]);
      if (rodando) falha('O MRP já está rodando nesta filial: espere terminar.', 409);
      const [res]: any = await c.query('INSERT INTO pcp_mrp_execucoes SET ?', [{
        empresa_id: empresa, usuario_id: s.userId ?? null, parametros: JSON.stringify({ horizonte_dias: Number(cfg.horizonte_mrp_dias) || 90 }),
      }]);
      return res.insertId as number;
    }, 'mrp');
    try {
      const { sugestoes, itens } = await executar(s);
      await gravar(s, async (c) => {
        // ponytail: lotes de 1000 linhas num INSERT; numa transação só (50 mil sugestões ≈ 50 INSERTs)
        for (let i = 0; i < sugestoes.length; i += 1000) {
          await c.query(
            `INSERT INTO pcp_mrp_sugestoes (execucao_id, produto_id, variante_id, nivel, acao, quantidade, data_necessidade, data_liberacao, estoque_projetado, origem) VALUES ?`,
            [sugestoes.slice(i, i + 1000).map((x) => [
              id, x.produto_id, x.variante_id, x.nivel, x.acao === 'nova' ? ACAO[x.suprimento] : x.acao, x.quantidade, x.necessidade, x.liberacao, x.projetado,
              JSON.stringify({ demandas: x.demandas, entrada: x.entrada ?? null, aviso: x.aviso }),
            ])]);
        }
        // A última execução é a que vale: as anteriores saem de cena (as sugestões firmadas continuam ligadas à OP ou à solicitação)
        await c.query("UPDATE pcp_mrp_execucoes SET status = 'descartada' WHERE empresa_id = ? AND status = 'concluida' AND id <> ?", [empresa, id]);
        await c.query("UPDATE pcp_mrp_execucoes SET status = 'concluida', itens_processados = ?, duracao_ms = ?, concluido_em = NOW() WHERE id = ?", [itens, Date.now() - inicio, id]);
      }, 'mrp');
      return { id };
    } catch (e: any) {
      await gravar(s, (c) => c.query("UPDATE pcp_mrp_execucoes SET status = 'erro', erro = ?, duracao_ms = ?, concluido_em = NOW() WHERE id = ?", [String(e?.message ?? e).slice(0, 500), Date.now() - inicio, id]), 'mrp');
      throw e;
    }
  }));

  // Confirmar: produzir/terceirizar vira OP planejada; comprar vira solicitação aberta (uma por data de necessidade);
  // antecipar e postergar mudam a entrega da OP para a necessidade, e cancelar cancela a OP (planejada ou confirmada);
  // no pedido de compra ou na solicitação as três só ficam marcadas (o comprador negocia)
  r.post('/mrp/sugestoes/firmar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const ids = idsDe(req.body);
    return gravar(s, async (c) => {
      const l = await pendentes(c, s, ids);
      const refDe = (x: any) => (typeof x.origem === 'string' ? JSON.parse(x.origem) : x.origem)?.entrada?.ref;
      if (l.some((x) => x.acao === 'cancelar' && refDe(x)?.tabela === 'pcp_ops')) await exigir(s, 'pcp.op.cancelar');
      const ops: number[] = [];
      const solicitacoes: number[] = [];
      for (const x of l.filter((x) => x.acao === 'produzir' || x.acao === 'terceirizar')) {
        const op = await criar(c, s, {
          produto_id: x.produto_id, variante_id: x.variante_id, quantidade_planejada: Number(x.quantidade), prioridade: 5,
          inicio_previsto: x.data_liberacao, entrega_prevista: x.data_necessidade, observacoes: `Gerada pelo MRP (execução ${x.execucao_id}).`,
        }, { origem: 'mrp' }).catch((e) => (e instanceof ErroHttp ? falha(`${x.sku} — ${x.produto}: ${e.message}`, e.status) : Promise.reject(e)));
        await c.query("UPDATE pcp_mrp_sugestoes SET status = 'firmada', op_id = ? WHERE id = ?", [op.id, x.id]);
        ops.push(op.numero);
      }
      const compras = l.filter((x) => x.acao === 'comprar');
      for (const data of [...new Set(compras.map((x) => x.data_necessidade))].sort()) {
        const doDia = compras.filter((x) => x.data_necessidade === data);
        const [[{ ultimo }]]: any = await c.query('SELECT COALESCE(MAX(numero), 0) AS ultimo FROM com_solicitacoes WHERE empresa_id = ? FOR UPDATE', [empresaDa(s)]);
        const [res]: any = await c.query('INSERT INTO com_solicitacoes SET ?, data_solicitacao = CURDATE()', [{
          empresa_id: empresaDa(s), numero: ultimo + 1, solicitante_id: s.userId ?? null, data_necessidade: data, status: 'aberta', justificativa: `MRP da produção (execução ${doDia[0].execucao_id})`,
        }]);
        await c.query('INSERT INTO com_solicitacao_itens (solicitacao_id, item, produto_id, variante_id, descricao, unidade, quantidade, observacao) VALUES ?', [doDia.map((x, i) => [
          res.insertId, i + 1, x.produto_id, x.variante_id, String(x.produto).slice(0, 120), String(x.unidade).slice(0, 6), Number(x.quantidade), `Liberar a compra até ${x.data_liberacao.split('-').reverse().join('/')}`,
        ])]);
        await c.query("UPDATE pcp_mrp_sugestoes SET status = 'firmada', com_solicitacao_id = ? WHERE id IN (?)", [res.insertId, doDia.map((x) => x.id)]);
        solicitacoes.push(ultimo + 1);
      }
      for (const x of l.filter((x) => x.acao === 'antecipar' || x.acao === 'postergar' || x.acao === 'cancelar')) {
        const ref = refDe(x);
        let op: number | null = null;
        if (ref?.tabela === 'pcp_ops') {
          if (x.acao === 'cancelar') {
            const o = await travar(c, s, ref.id);
            if (o.status !== 'planejada' && o.status !== 'firmada') falha(`${x.sku} — ${x.produto}: a OP ${o.numero} já foi liberada ou encerrada. Rode o MRP de novo.`, 409);
            await cancelar(c, o, { motivo: `Sem necessidade no MRP (execução ${x.execucao_id})` });
          } else {
            const [res]: any = await c.query(
              "UPDATE pcp_ops SET entrega_prevista = ? WHERE id = ? AND empresa_id = ? AND status NOT IN ('concluida', 'encerrada', 'cancelada')", [x.data_necessidade, ref.id, empresaDa(s)]);
            if (!res.affectedRows) falha(`${x.sku} — ${x.produto}: a OP a ${x.acao} foi concluída ou cancelada. Rode o MRP de novo.`, 409);
          }
          op = ref.id;
        }
        await c.query("UPDATE pcp_mrp_sugestoes SET status = 'firmada', op_id = ? WHERE id = ?", [op, x.id]);
      }
      return { ops, solicitacoes };
    });
  }));

  r.post('/mrp/sugestoes/descartar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.mrp.executar');
    const ids = idsDe(req.body);
    await gravar(s, async (c) => {
      await pendentes(c, s, ids);
      await c.query("UPDATE pcp_mrp_sugestoes SET status = 'descartada' WHERE id IN (?)", [ids]);
    });
  }));

  return r;
}

const idsDe = (b: any): number[] => {
  const ids = [...new Set<number>((Array.isArray(b?.ids) ? b.ids : []).map((x: unknown) => idOuNull(x) ?? falha('Sugestão inválida.')))];
  if (!ids.length) falha('Marque as sugestões.');
  if (ids.length > 500) falha('Marque no máximo 500 sugestões por vez.');
  return ids;
};

/** As sugestões marcadas, travadas: só as pendentes da execução vigente da filial */
async function pendentes(c: PoolConnection, s: SessionData, ids: number[]): Promise<any[]> {
  const [l]: any = await c.query(
    `SELECT x.*, DATE_FORMAT(x.data_necessidade, '%Y-%m-%d') AS data_necessidade, DATE_FORMAT(x.data_liberacao, '%Y-%m-%d') AS data_liberacao,
            e.status AS situacao, p.sku, p.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade
       FROM pcp_mrp_sugestoes x JOIN pcp_mrp_execucoes e ON e.id = x.execucao_id JOIN cad_produtos p ON p.id = x.produto_id
       LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
      WHERE x.id IN (?) AND e.empresa_id = ? ORDER BY x.id FOR UPDATE`, [ids, empresaDa(s)]);
  if (l.length < ids.length) falha('Sugestão não encontrada.', 404);
  if (l.some((x: any) => x.situacao !== 'concluida')) falha('Só as sugestões da execução vigente podem ser confirmadas ou descartadas: rode o MRP de novo.', 409);
  const feita = l.find((x: any) => x.status !== 'pendente');
  if (feita) falha(`${feita.sku} — ${feita.produto}: a sugestão já foi ${feita.status === 'firmada' ? 'confirmada' : feita.status}.`, 409);
  return l;
}
