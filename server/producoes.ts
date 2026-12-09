import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { mesmoLote, q4 } from '../lib/estoque.js';
import { acumulado, passaDoPrevisto } from '../lib/producao.js';
import { atualizarSituacao } from './apontamentos.js';
import { brl, comLotes, concluirOrdem, DE_PRODUTO, gravarEntrada, linhasDe, materiaisDe, PRODUTO, subprodutosDe, tirar, travarEstoque, voltar, type Saida } from './baixas.js';
import { ligado } from './cadastro.js';
import { numero } from './campos.js';
import { configDa } from './config.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { ATIVAS, nomeDe } from './entregas.js';
import { falha, idOuNull, rota } from './http.js';
import { gradeDe, TOCA, travar, VERSAO } from './ops.js';
import { exigir } from './permissoes.js';
import { comNomes, QTD } from './requisicoes.js';
import type { SessionData } from './session.js';
import { corteAberto } from './cortes.js';
import { semRemessaAberta } from './terceiros.js';

/** Entrada de produção pelo escritório: confere o que a tela mandou e grava com server/baixas.ts, que também serve à entrada feita pelo apontamento */

async function entrar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const [empresa, grupo] = [empresaDa(s), grupoDa(s)];
  const op = await travar(c, s, id);
  if (!ATIVAS.includes(op.status)) falha('Só a ordem liberada ou em produção recebe entrada.', 409);
  // Toda entrada e todo estorno mudam a versão: o reenvio não entra em dobro
  if (b?.versao !== op.versao) falha('A ordem mudou depois que esta tela foi aberta: abra de novo.', 409);
  const { abertas, subs } = await travarEstoque(c, op);
  const materiais = await materiaisDe(c, op.id, 'backflush');
  const cfg = await configDa(empresa);

  const linhas = linhasDe(op, await gradeDe(c, op.id)).map((l) => ({ ...l, agora: 0 }));
  for (const e of Array.isArray(b.linhas) ? b.linhas : []) {
    const l = linhas.find((x) => (x.variante_id ?? 0) === Number(e.variante_id ?? 0)) ?? falha('A variante não é desta ordem.');
    if (l.agora) falha('A mesma variante está repetida.');
    l.agora = numero(e.quantidade, 'Quantidade', QTD) || 0;
    l.depois = q4(Number(l.quantidade_produzida) + l.agora);
  }
  const total = q4(linhas.reduce((t, l) => t + l.agora, 0));
  const [antes, planejada] = [Number(op.quantidade_produzida), Number(op.quantidade_planejada)];
  const depois = q4(antes + total);
  if (!total && !(b.concluir === true && antes > 0)) falha('Informe a quantidade que ficou pronta.');
  if (linhas.some((l) => l.agora && l.depois > Number(l.quantidade_planejada)) && b.acima !== true) falha('A quantidade passa do planejado: confirme na tela.', 409);
  const completa = linhas.every((l) => (l.depois ?? Number(l.quantidade_produzida)) >= Number(l.quantidade_planejada));

  let entrada: number | null = null;
  if (total) {
    const destino = (await ligado(c, b.localizacao_id, 'Destino', 'cad_produtos_localizacoes', 'empresa_id', empresa, null, "AND tipo NOT IN ('virtual', 'terceiros')")) ?? falha('Informe o destino do produto.');

    // ---- o que sai: confere tudo antes de movimentar, para a recusa dizer todos os materiais que faltam
    const [tolerancia, exigeLote] = [Number(cfg.tolerancia_consumo_pct), Number(cfg.exige_lote_mp) === 1];
    await comLotes(c, empresa, materiais);
    const faltas: string[] = [];
    const saidas: Saida[] = [];
    for (const m of materiais) {
      const e = (Array.isArray(b.materiais) ? b.materiais : []).find((x: any) => Number(x.id) === m.id) ?? falha(`${nomeDe(m)}: falta a quantidade a baixar.`);
      const q = numero(e.quantidade, 'Quantidade do material', QTD) || 0;
      if (!q) continue;
      let lotes: any[] = m.lotes;
      if (exigeLote && Number(m.controla_lote)) {
        const lidos: unknown[] = Array.isArray(e.lotes) ? e.lotes.slice(0, 50) : [];
        if (!lidos.length) falha(`${nomeDe(m)}: leia o lote do material usado.`);
        lotes = [...new Set(lidos.flatMap((lido) => {
          const achados = m.lotes.filter((l: any) => mesmoLote(lido, l.numero_lote));
          if (!achados.length) falha(`${nomeDe(m)}: o lote ${lido} não é deste material ou não tem saldo.`);
          if (achados.some((l: any) => Number(l.vencido))) falha(`${nomeDe(m)}: o lote ${lido} está vencido.`);
          return achados;
        }))];
      }
      const tirado = tirar(m, lotes, q);
      if (tirado.tem < q) faltas.push(`${nomeDe(m)}: precisa de ${brl(q)} ${m.unidade}, tem ${brl(tirado.tem)}`);
      const acima = passaDoPrevisto(q, m.consumido, acumulado(Number(m.quantidade_prevista), depois, planejada), tolerancia);
      saidas.push(...tirado.saidas.map((x) => ({ ...x, acima })));
    }
    if (faltas.length) falha(`Saldo insuficiente, nada foi gravado. ${faltas.join('; ')}.`, 409);
    let motivo = '';
    if (saidas.some((x) => x.acima)) {
      const mid = (await ligado(c, b.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupo, null, "AND tipo = 'consumo'")) ?? falha(`${nomeDe(saidas.find((x) => x.acima)!.m)}: a baixa passa do previsto. Informe o motivo.`);
      const [[x]]: any = await c.query('SELECT descricao FROM pcp_motivos WHERE id = ?', [mid]);
      motivo = x.descricao;
    }

    const entram = subs.map((x) => {
      const e = (Array.isArray(b.subprodutos) ? b.subprodutos : []).find((y: any) => y.chave === x.chave) ?? falha(`${nomeDe(x)}: falta a quantidade do subproduto.`);
      return { ...x, quantidade: numero(e.quantidade, 'Quantidade do subproduto', QTD) || 0 };
    });
    entrada = await gravarEntrada(c, s, op, { linhas, subs: entram, destino, saidas, motivo });
  }

  const fim = completa || b.concluir === true;
  if (fim) {
    await semRemessaAberta(c, op.id);
    const corte = await corteAberto(c, op.id);
    if (corte) falha(`Lance o corte ${corte.numero} antes de concluir a ordem.`, 409);
    const [[a]]: any = await c.query('SELECT p.nome FROM pcp_apontamentos a LEFT JOIN pcp_operadores p ON p.id = a.operador_id WHERE a.op_id = ? AND a.fim IS NULL AND a.estornado = 0 LIMIT 1', [op.id]);
    if (a) falha(`A ordem ainda tem operação em andamento (${a.nome ?? 'sem operador'}): conclua no terminal ou feche na aba Apontamentos.`, 409);
  }
  await c.query(`UPDATE pcp_ops SET quantidade_produzida = ?, status = 'em_producao', inicio_real = COALESCE(inicio_real, NOW()), ${TOCA} WHERE id = ?`, [depois, op.id]);
  if (fim) await concluirOrdem(c, op.id, abertas);
  else await atualizarSituacao(c, op.id);
  return { id: entrada, status: fim ? 'concluida' : 'em_producao' };
}

/** Desfaz a entrada inteira pelos custos dela e reabre a ordem. Nada é apagado */
async function estornar(c: PoolConnection, s: SessionData, id: unknown, b: any) {
  const [empresa, entrada] = [empresaDa(s), idOuNull(id)];
  // A entrada é a primeira linha dela; na ordem do cliente (sem movimento) cada linha é uma entrada, e o material dele se acerta sozinho no voltar()
  const DA_ENTRADA = "LEFT JOIN est_estoque_movimentacoes m ON m.id = x.movimentacao_id";
  const [[de]]: any = await pool.query(
    `SELECT x.op_id FROM pcp_producoes x ${DA_ENTRADA} WHERE x.id = ? AND x.empresa_id = ? AND (x.movimentacao_id IS NULL OR (m.referencia_tipo = 'pcp_producao' AND m.referencia_id = x.id))`, [entrada, empresa]);
  if (!de) falha('Entrada não encontrada.', 404);
  const op = await travar(c, s, de.op_id);
  await travarEstoque(c, op);
  if (![...ATIVAS, 'concluida'].includes(op.status)) falha(`A OP ${op.numero} está ${op.status}.`, 409);
  const ler = async (tabela: 'pcp_producoes' | 'pcp_consumos'): Promise<any[]> =>
    ((await c.query(
      `SELECT x.*, p.sku, p.nome AS produto FROM ${tabela} x ${DA_ENTRADA} JOIN cad_produtos p ON p.id = x.produto_id
        WHERE x.op_id = ? AND ((m.referencia_tipo = 'pcp_producao' AND m.referencia_id = ?)${tabela === 'pcp_producoes' ? ' OR x.id = ?' : ''}) ORDER BY x.id DESC`, [op.id, entrada, entrada]))[0] as any[]);
  const [entraram, sairam] = [await ler('pcp_producoes'), await ler('pcp_consumos')];
  if (entraram.some((x) => Number(x.estornado))) falha('Já foi estornada.', 409);
  if (entraram.some((x) => x.apontamento_id)) falha('Esta entrada veio do apontamento da última operação: estorne o apontamento.', 409);
  const motivo = (await ligado(c, b?.motivo_id, 'Motivo', 'pcp_motivos', 'grupo_id', grupoDa(s), null, "AND tipo = 'estorno'")) ?? falha('Informe o motivo do estorno.');
  const [[{ descricao }]]: any = await c.query('SELECT descricao FROM pcp_motivos WHERE id = ?', [motivo]);

  await voltar(c, s, op, entraram, sairam, `Produção — estorno da entrada da OP ${op.numero}: ${descricao}`);
  await atualizarSituacao(c, op.id); // volta para o que os apontamentos dizem. As requisições canceladas na conclusão não voltam
}

export function createProducoesRouter() {
  const r = Router();

  /** O que falta entrar e o que cada entrada movimenta: a tela calcula a parte dela com lib/producao.ts e o servidor confere */
  r.get('/ops/:id/entrada', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const [[op]]: any = await pool.query(
      `SELECT o.id, o.numero, o.status, o.produto_id, o.variante_id, p.sku, p.nome AS produto, o.quantidade_planejada, o.quantidade_produzida, o.unidade, o.custo_padrao_unit, o.localizacao_destino_id, l.numero_lote AS lote, ${VERSAO} AS versao
         FROM pcp_ops o JOIN cad_produtos p ON p.id = o.produto_id LEFT JOIN cad_produtos_lotes l ON l.id = o.lote_id WHERE o.id = ? AND o.empresa_id = ?`, [idOuNull(req.params.id), empresa]);
    if (!op) falha('Ordem não encontrada.', 404);
    if (!ATIVAS.includes(op.status)) falha('Só a ordem liberada ou em produção recebe entrada.', 409);
    const cfg = await configDa(empresa);
    const materiais = await materiaisDe(pool, op.id, 'backflush');
    await comLotes(pool, empresa, materiais);
    const [doCliente]: any = await pool.query(
      `SELECT x.id, x.produto_id, x.variante_id, ${PRODUTO}, x.quantidade_prevista, x.quantidade_consumida - x.quantidade_devolvida AS consumido, r.numero AS recebimento
         FROM pcp_op_materiais x ${DE_PRODUTO} JOIN pcp_remessa_itens i ON i.id = x.remessa_item_id JOIN pcp_remessas r ON r.id = i.remessa_id WHERE x.op_id = ? AND x.propriedade = 'terceiro' ORDER BY x.id`, [op.id]);
    return {
      cliente: await comNomes(doCliente),
      op: { ...op, localizacao_destino_id: op.localizacao_destino_id ?? cfg.localizacao_acabado_id }, tolerancia: Number(cfg.tolerancia_consumo_pct),
      linhas: await comNomes(linhasDe(op, await gradeDe(pool, op.id)).map((l) => ({ ...l, produto_id: op.produto_id }))),
      materiais: (await comNomes(materiais)).map((m) => ({ ...m, exige_lote: Number(cfg.exige_lote_mp) === 1 && Number(m.controla_lote) === 1 })),
      subprodutos: doCliente.length ? [] : await comNomes(await subprodutosDe(pool, op.id)), requisitados: await comNomes(await materiaisDe(pool, op.id, 'requisicao')),
    };
  }));

  /** Entradas da ordem, com tudo o que cada uma movimentou, e as baixas feitas nas operações, na ordem em que aconteceram */
  r.get('/ops/:id/entradas', rota(async (req, _res, s) => {
    const ler = async (tabela: string, tipo: string): Promise<any[]> => ((await pool.query(
      `SELECT CONCAT('${tabela}', x.id) AS chave, x.id, ${tipo} AS tipo, IF(m.referencia_tipo = 'pcp_producao', m.referencia_id, ${tabela === 'pcp_producoes' ? 'IF(x.movimentacao_id IS NULL, x.id, NULL)' : 'NULL'}) AS entrada,
              UNIX_TIMESTAMP(x.registrado_em) AS em, x.movimentacao_id IS NULL AS sem_estoque, x.apontamento_id, CONCAT(o.sequencia, ' ', o.descricao) AS operacao,
              x.produto_id, x.variante_id, ${PRODUTO}, l.numero_lote, lc.codigo AS localizacao, x.quantidade, x.custo_unitario, x.estornado, COALESCE(pe.nome, NULLIF(us.nome, ''), us.login) AS usuario, DATE_FORMAT(x.registrado_em, '%d/%m/%Y %H:%i') AS quando
         FROM ${tabela} x LEFT JOIN est_estoque_movimentacoes m ON m.id = x.movimentacao_id ${DE_PRODUTO} JOIN cad_produtos_lotes l ON l.id = x.lote_id
         JOIN cad_produtos_localizacoes lc ON lc.id = x.localizacao_id LEFT JOIN sys_usuarios us ON us.id = x.usuario_id LEFT JOIN pcp_apontamentos a ON a.id = x.apontamento_id
         LEFT JOIN pcp_of_operacoes o ON o.id = a.of_operacao_id LEFT JOIN pcp_operadores pe ON pe.id = a.operador_id AND a.origem = 'coletor'
        WHERE x.op_id = ? AND x.empresa_id = ? AND (x.movimentacao_id IS NULL OR m.referencia_tipo IN ('pcp_producao', 'pcp_apontamento', 'pcp_retorno')) ORDER BY x.id`, [idOuNull(req.params.id), empresaDa(s)]))[0] as any[]);
    // O material do cliente que volta ao saldo dele (estorno) aparece como devolucao
    const linhas = [...(await ler('pcp_producoes', 'x.tipo')), ...(await ler('pcp_consumos', "IF(x.tipo = 'devolucao', 'devolucao', 'backflush')"))];
    const inicio = new Map<number, number>();
    for (const l of linhas) if (l.entrada) inicio.set(l.entrada, Math.min(Number(l.em), inicio.get(l.entrada) ?? Infinity));
    const posicao = (l: any) => (l.entrada ? inicio.get(l.entrada)! : Number(l.em));
    const ordem = [...inicio.keys()].sort((a, b) => a - b);
    linhas.sort((a, b) => posicao(a) - posicao(b)); // sort estável: na entrada, o que entrou vem antes do que saiu
    return comNomes(linhas.map((l) => ({ ...l, numero: l.entrada ? ordem.indexOf(l.entrada) + 1 : null, primeira: l.tipo !== 'backflush' && l.id === l.entrada })));
  }));

  r.post('/ops/:id/entrada', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.apontar');
    return gravar(s, (c) => entrar(c, s, req.params.id, req.body));
  }));
  r.post('/producoes/:id/estornar', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.estornar');
    await gravar(s, (c) => estornar(c, s, req.params.id, req.body));
  }));

  return r;
}
