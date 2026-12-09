import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { cadastro } from './cadastro.js';
import { flag, numero, obrigatorio, opcao, texto } from './campos.js';
import { q4 } from '../lib/estoque.js';
import { conforme, julgar, type ItemConta, type Leitura } from '../lib/qualidade.js';
import { abrir, atualizarSituacao } from './apontamentos.js';
import { gravar, masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';
import { proximoNumero } from './numeracao.js';
import { darEntrada } from './rnc.js';
import { exigir } from './permissoes.js';
import { comNomes } from './requisicoes.js';
import type { SessionData } from './session.js';

/** Qualidade: planos de inspeção do grupo (pcp_planos_inspecao + características) */

const TIPOS_ITEM = ['medida', 'atributo', 'visual'] as const;
const LIMITE = { min: -99999999, max: 99999999, casas: 4 };

/** Número opcional (vazio = null) */
const talvez = (v: unknown, rotulo: string) => (v === null || v === undefined || v === '' ? null : numero(v, rotulo, LIMITE));

function lerItens(b: any) {
  const l: any[] = Array.isArray(b?.itens) ? b.itens : [];
  if (!l.length) falha('Informe ao menos uma característica.');
  if (l.length > 200) falha('No máximo 200 características por plano.');
  return l.map((x, n) => {
    const onde = `Característica ${n + 1}`;
    const tipo = opcao(x?.tipo, TIPOS_ITEM, `${onde}, tipo`);
    const medida = tipo === 'medida';
    const [minimo, maximo] = medida ? [talvez(x?.tolerancia_min, `${onde}, mínimo`), talvez(x?.tolerancia_max, `${onde}, máximo`)] : [null, null];
    if (medida && minimo === null && maximo === null) falha(`${onde}: a medida pede o mínimo, o máximo ou os dois.`);
    if (minimo !== null && maximo !== null && minimo > maximo) falha(`${onde}: o mínimo passa do máximo.`);
    return {
      id: idOuNull(x?.id),
      ordem: n + 1,
      caracteristica: obrigatorio(x?.caracteristica, `${onde}, descrição`, 100),
      tipo,
      unidade: medida ? texto(x?.unidade, `${onde}, unidade`, 10) : null,
      nominal: medida ? talvez(x?.nominal, `${onde}, nominal`) : null,
      tolerancia_min: minimo,
      tolerancia_max: maximo,
      instrumento: texto(x?.instrumento, `${onde}, instrumento`, 60),
      critico: flag(x?.critico),
    };
  });
}

/**
 * Grava as características comparando pelo id: o resultado de uma inspeção aponta para a característica, então a que
 * já foi medida não sai do plano (o plano é inativado e outro é criado).
 */
async function gravarItens(c: PoolConnection, plano: number, itens: ReturnType<typeof lerItens>) {
  const [atuais]: any = await c.query('SELECT i.id, i.caracteristica, EXISTS (SELECT 1 FROM pcp_inspecao_resultados r WHERE r.plano_item_id = i.id) AS usada FROM pcp_planos_inspecao_itens i WHERE i.plano_id = ?', [plano]);
  const ficam = new Set(itens.map((x) => x.id).filter(Boolean));
  if (itens.some((x) => x.id && !atuais.some((a: any) => a.id === x.id))) falha('Característica de outro plano: abra o plano de novo.', 409);
  const saem = atuais.filter((a: any) => !ficam.has(a.id));
  const usada = saem.find((a: any) => Number(a.usada));
  if (usada) falha(`“${usada.caracteristica}” já foi medida em inspeções e não sai do plano: inative o plano e crie outro.`, 409);
  if (saem.length) await c.query('DELETE FROM pcp_planos_inspecao_itens WHERE id IN (?)', [saem.map((a: any) => a.id)]);
  // A ordem é única no plano: tira do caminho antes de renumerar
  if (ficam.size) await c.query('UPDATE pcp_planos_inspecao_itens SET ordem = ordem + 10000 WHERE plano_id = ?', [plano]);
  for (const { id, ...x } of itens) {
    if (id) await c.query('UPDATE pcp_planos_inspecao_itens SET ? WHERE id = ?', [x, id]);
    else await c.query('INSERT INTO pcp_planos_inspecao_itens SET ?', [{ ...x, plano_id: plano }]);
  }
}

export function createQualidadeRouter() {
  const r = Router();

  cadastro(r, {
    caminho: 'planos-inspecao', tabela: 'pcp_planos_inspecao', dono: 'grupo_id', permissao: 'pcp.qualidade',
    repetido: 'Já existe um plano com esse código (pode estar inativo).',
    listar: async (_e, grupo) => {
      const [planos]: any = await pool.query(
        'SELECT id, codigo, descricao, tipo, amostra_qtd, amostra_pct, aceita_ate, ativo FROM pcp_planos_inspecao WHERE grupo_id = ? ORDER BY codigo', [grupo]);
      const [itens]: any = planos.length ? await pool.query(
        `SELECT id, plano_id, ordem, caracteristica, tipo, unidade, nominal, tolerancia_min, tolerancia_max, instrumento, critico
           FROM pcp_planos_inspecao_itens WHERE plano_id IN (?) ORDER BY plano_id, ordem`, [planos.map((p: any) => p.id)]) : [[]];
      return planos.map((p: any) => ({ ...p, itens: itens.filter((i: any) => i.plano_id === p.id).map(({ plano_id: _, ...i }: any) => i) }));
    },
    ler: (b) => {
      const tipo = opcao(b?.tipo, ['amostragem', 'total'] as const, 'Tipo');
      const qtd = tipo === 'amostragem' && b?.amostra_qtd ? numero(b.amostra_qtd, 'Amostra (peças)', { min: 1, max: 99999 }) : null;
      const pct = tipo === 'amostragem' && !qtd && b?.amostra_pct ? numero(b.amostra_pct, 'Amostra (%)', { min: 0.01, max: 100, casas: 2 }) : null;
      if (tipo === 'amostragem' && !qtd && !pct) falha('Na amostragem, informe a amostra em peças ou em % do lote.');
      const aceita = numero(b?.aceita_ate, 'Defeitos aceitos', { max: 99999 });
      if (qtd && aceita >= qtd) falha('Defeitos aceitos: tem de ser menor que a amostra.');
      lerItens(b);
      return {
        codigo: obrigatorio(b?.codigo, 'Código', 20),
        descricao: obrigatorio(b?.descricao, 'Descrição', 100),
        tipo, amostra_qtd: qtd, amostra_pct: pct,
        aceita_ate: tipo === 'total' ? 0 : aceita,
      };
    },
    filhos: (b, x) => gravarItens(x.c, x.id, lerItens(b)),
  });

  r.get('/inspecoes', rota((req, _res, s) => (req.query.todas
    ? inspecoes("i.empresa_id = ? AND (i.resultado = 'pendente' OR i.criado_em >= CURDATE() - INTERVAL 90 DAY) ORDER BY i.resultado <> 'pendente', i.id DESC LIMIT 2000", [empresaDa(s)])
    : inspecoes(PENDENTES, [empresaDa(s)]))));
  r.get('/inspecoes/:id', rota((req, _res, s) => inspecao(empresaDa(s), req.params.id)));
  r.post('/inspecoes/:id/resultado', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.qualidade');
    const r = await gravar(s, (c) => registrar(c, s, req.params.id, req.body, null));
    return { ...r, inspecao: await inspecao(empresaDa(s), req.params.id) };
  }));

  return r;
}

// ---------------------------------------------------------------- inspeções

/** Inspeções para a lista e a fila do inspetor. `filtro` é SQL fixo do código */
export async function inspecoes(filtro: string, p: unknown[]): Promise<any[]> {
  const [l]: any = await pool.query(
    `SELECT i.id, i.numero, i.resultado, i.lote_tamanho, i.amostra, i.aprovadas, i.reprovadas, DATE_FORMAT(i.criado_em, '%Y-%m-%d %H:%i') AS criado_em,
            DATE_FORMAT(i.inspecionado_em, '%Y-%m-%d %H:%i') AS inspecionado_em, i.op_id, o.numero AS op, f.produto_id, f.variante_id, pr.sku, pr.nome AS produto, COALESCE(u.sigla, 'UN') AS unidade,
            x.id AS of_operacao_id, x.sequencia, x.descricao AS operacao, x.inspecao AS tipo, ct.codigo AS centro, pl.codigo AS plano, pl.descricao AS plano_descricao, pl.aceita_ate,
            r.id AS rnc_id, r.numero AS rnc, pe.nome AS inspetor
       FROM pcp_inspecoes i JOIN pcp_ops o ON o.id = i.op_id JOIN pcp_of_operacoes x ON x.id = i.of_operacao_id JOIN pcp_ofs f ON f.id = x.of_id
       JOIN cad_produtos pr ON pr.id = f.produto_id LEFT JOIN cad_produtos_unidades_medida u ON u.id = pr.unidade_id JOIN pcp_planos_inspecao pl ON pl.id = i.plano_id
       LEFT JOIN pcp_centros_trabalho ct ON ct.id = x.centro_trabalho_id LEFT JOIN pcp_rnc r ON r.id = i.rnc_id LEFT JOIN pcp_operadores pe ON pe.id = i.inspetor_id
      WHERE ${filtro}`, p);
  return comNomes(l);
}
export const PENDENTES = "i.empresa_id = ? AND i.resultado = 'pendente' ORDER BY o.prioridade, i.id LIMIT 200";

/** A inspeção com as características do plano e, depois de registrada, as leituras de cada peça */
export async function inspecao(empresa: number, id: unknown) {
  const [i] = await inspecoes('i.id = ? AND i.empresa_id = ?', [idOuNull(id), empresa]);
  if (!i) falha('Inspeção não encontrada.', 404);
  const [itens]: any = await pool.query(
    `SELECT it.id, it.ordem, it.caracteristica, it.tipo, it.unidade, it.nominal, it.tolerancia_min, it.tolerancia_max, it.instrumento, it.critico
       FROM pcp_planos_inspecao_itens it JOIN pcp_inspecoes i ON i.plano_id = it.plano_id WHERE i.id = ? ORDER BY it.ordem`, [i.id]);
  const [leituras]: any = await pool.query('SELECT amostra_n, plano_item_id, valor_medido AS valor, conforme FROM pcp_inspecao_resultados WHERE inspecao_id = ? ORDER BY amostra_n, plano_item_id', [i.id]);
  const pecas: any[][] = [];
  for (const x of leituras) (pecas[x.amostra_n - 1] ??= []).push({ plano_item_id: x.plano_item_id, valor: x.valor === null ? null : Number(x.valor), conforme: !!Number(x.conforme) });
  return { ...i, itens: itens.map((x: any) => ({ ...x, critico: !!Number(x.critico) })), pecas: pecas.filter(Boolean) };
}

const br = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/**
 * Registra o resultado: valida as leituras, julga (lib/qualidade.ts), grava, abre a RNC do que ficou retido e recalcula a situação. Na última operação
 * da OF principal, o que passou entra no estoque como no apontamento. `lote` = o que a tela via: o estorno pode ter mudado a inspeção.
 */
export async function registrar(c: PoolConnection, s: SessionData, id: unknown, b: any, inspetor: number | null) {
  const empresa = empresaDa(s);
  const [[de]]: any = await c.query('SELECT of_operacao_id FROM pcp_inspecoes WHERE id = ? AND empresa_id = ?', [idOuNull(id), empresa]);
  if (!de) falha('Inspeção não encontrada.', 404);
  const aberta = await abrir(c, s, de.of_operacao_id, { estoque: true });
  const { op, estoque } = aberta;
  const [[i]]: any = await c.query('SELECT i.*, x.inspecao, p.codigo AS plano, p.aceita_ate FROM pcp_inspecoes i JOIN pcp_of_operacoes x ON x.id = i.of_operacao_id JOIN pcp_planos_inspecao p ON p.id = i.plano_id WHERE i.id = ? FOR UPDATE', [idOuNull(id)]);
  if (i.resultado !== 'pendente') falha('Esta inspeção já foi registrada.', 409);
  if (q4(Number(b?.lote)) !== q4(Number(i.lote_tamanho))) falha('O lote desta inspeção mudou depois que a tela foi aberta (estorno do apontamento): abra de novo.', 409, 'mudou');
  const [itens]: any = await c.query('SELECT id, ordem, caracteristica, tipo, unidade, tolerancia_min, tolerancia_max, critico FROM pcp_planos_inspecao_itens WHERE plano_id = ? ORDER BY ordem', [i.plano_id]);
  const conta: ItemConta[] = itens.map((x: any) => ({ id: x.id, tipo: x.tipo, tolerancia_min: x.tolerancia_min === null ? null : Number(x.tolerancia_min), tolerancia_max: x.tolerancia_max === null ? null : Number(x.tolerancia_max), critico: !!Number(x.critico) }));
  const total = i.inspecao === 'total';
  const lote = Number(i.lote_tamanho);

  const lidas: any[] = Array.isArray(b?.pecas) ? b.pecas : [];
  if (!total && lidas.length !== Number(i.amostra)) falha(`Meça as ${br(Number(i.amostra))} peças da amostra.`);
  if (total && lidas.length > Math.ceil(lote)) falha(`O lote tem ${br(lote)} peças.`);
  const pecas: Leitura[][] = lidas.map((p, n) => conta.map((it) => {
    const x = (Array.isArray(p) ? p : []).find((y: any) => Number(y?.plano_item_id) === it.id);
    const nome = `Peça ${n + 1}, ${itens.find((y: any) => y.id === it.id).caracteristica}`;
    if (it.tipo !== 'medida') return { plano_item_id: it.id, conforme: x?.conforme !== false };
    if (x?.valor === null || x?.valor === undefined || x.valor === '') falha(`${nome}: informe a medida.`);
    return { plano_item_id: it.id, valor: numero(x.valor, nome, LIMITE) };
  }));
  if (total) {
    const sem = pecas.findIndex((p) => p.every((l) => conforme(conta.find((it) => it.id === l.plano_item_id)!, l)));
    if (sem >= 0) falha(`Peça ${sem + 1}: na inspeção total só entram as peças com defeito, e esta está toda conforme.`);
  }
  const plano = { tipo: total ? 'total' as const : 'amostragem' as const, amostra_qtd: null, amostra_pct: null, aceita_ate: Number(i.aceita_ate) };
  const j = julgar(plano, conta, lote, pecas);

  if (pecas.length) await c.query('INSERT INTO pcp_inspecao_resultados (inspecao_id, plano_item_id, amostra_n, valor_medido, conforme) VALUES ?', [pecas.flatMap((p, n) => p.map((l) => [
    i.id, l.plano_item_id, n + 1, l.valor ?? null, conforme(conta.find((it) => it.id === l.plano_item_id)!, l) ? 1 : 0,
  ]))]);
  let rnc: { id: number; numero: number } | null = null;
  if (j.retida > 0) {
    // O que ficou fora, por característica: "Espessura (2 peças: 85; 90 µm)"
    const fora = itens.map((it: any) => {
      const ruins = pecas.map((p) => p.find((l) => l.plano_item_id === it.id)!).filter((l) => !conforme(conta.find((x) => x.id === it.id)!, l));
      const valores = ruins.filter((l) => l.valor !== undefined).map((l) => br(l.valor!));
      return ruins.length ? `${it.caracteristica} (${ruins.length} peça${ruins.length > 1 ? 's' : ''}${valores.length ? `: ${valores.join('; ')}${it.unidade ? ` ${it.unidade}` : ''}` : ''})` : '';
    }).filter(Boolean);
    const [[f]]: any = await c.query('SELECT f.produto_id, f.variante_id FROM pcp_ofs f WHERE f.id = ?', [aberta.o.of_id]);
    const numeroRnc = await proximoNumero(c, empresa, 'rnc');
    const [res]: any = await c.query('INSERT INTO pcp_rnc SET ?', [{
      empresa_id: empresa, numero: numeroRnc, origem: 'inspecao', op_id: op.id, of_operacao_id: i.of_operacao_id, inspecao_id: i.id, produto_id: f.produto_id, variante_id: f.variante_id,
      quantidade: j.retida, aberta_por: s.userId ?? null,
      descricao: `Inspeção ${i.numero} (plano ${i.plano}), OP ${op.numero}, operação ${aberta.o.sequencia} — ${aberta.o.descricao}: ${total ? `${br(j.reprovadas)} de ${br(lote)} peças com defeito` : `lote de ${br(lote)} reprovado (${j.reprovadas} de ${pecas.length} peças da amostra com defeito)`}. Fora: ${fora.join(', ')}.`,
    }]);
    rnc = { id: res.insertId, numero: numeroRnc };
  }
  await c.query('UPDATE pcp_inspecoes SET resultado = ?, aprovadas = ?, reprovadas = ?, inspetor_id = ?, rnc_id = ?, inspecionado_em = NOW() WHERE id = ?', [j.resultado, j.aprovadas, j.reprovadas, inspetor, rnc?.id ?? null, i.id]);

  const aviso = j.passa > 0 ? await darEntrada(c, s, op, estoque, i.of_operacao_id) : (await atualizarSituacao(c, op.id), '');
  const texto = { aprovado: 'Aprovado', aprovado_condicional: total ? 'Aprovado em parte' : 'Aprovado com defeito dentro do aceito', reprovado: 'Reprovado' }[j.resultado];
  return { resultado: j.resultado, aviso: [`${texto}${j.passa > 0 && j.retida > 0 ? `: ${br(j.passa)} seguem` : ''}.`, rnc ? `RNC ${rnc.numero} aberta para ${br(j.retida)}.` : '', aviso].filter(Boolean).join(' ') };
}
