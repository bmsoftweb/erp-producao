import express, { Router } from 'express';
import { apagar, armazenamentoConfigurado, enderecoNosso, gravar as gravarArquivo } from './arquivos.js';
import type { PoolConnection } from 'mysql2/promise';
import { gravar, hojeSql, masterPool as pool } from './db.js';
import { flag, numero, obrigatorio, opcao, texto } from './campos.js';
import { configDa } from './config.js';
import { empresaDa, grupoDa } from './empresa.js';
import { carregarBase, ehFantasma, explodida, explodir, MAX_NIVEIS, niveisDe, type Db } from './explosao.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { BAIXAS, conferirNasFiliais, detalhesDe } from './itens.js';
import { exigir } from './permissoes.js';
import type { SessionData } from './session.js';

/** Fichas técnicas do grupo: componentes, regras de grade, roteiro, subprodutos, anexos, revisões e aprovação */

/** A aprovada que já passou da vigência aparece como obsoleta, mesmo antes de alguém gravar isso */
const SITUACAO = "IF(f.status = 'aprovada' AND f.vigencia_fim < CURDATE(), 'obsoleta', f.status)";
const QTD = { max: 999999999, casas: 6 };
const MEDIDA = { max: 99999999, casas: 4 };
const dataBr = (d: string) => d.split('-').reverse().join('/');

/** Número que pode ficar vazio (null) */
const opcional = (v: unknown, rotulo: string, limites: Parameters<typeof numero>[2]) => (v === null || v === undefined || v === '' ? null : numero(v, rotulo, limites));
const positivo = (v: unknown, rotulo: string, limites: Parameters<typeof numero>[2]): number => numero(v, rotulo, limites) || falha(`${rotulo}: informe um valor maior que zero.`);
const lista = (v: unknown): any[] => (Array.isArray(v) ? (v.length > 1000 ? falha('A ficha passa de 1.000 linhas.') : v) : []);

async function travar(c: PoolConnection, s: SessionData, id: unknown) {
  const [[f]]: any = await c.query(`SELECT f.*, DATE_FORMAT(f.atualizado_em, '%Y-%m-%d %H:%i:%s') AS versao, ${SITUACAO} AS situacao FROM pcp_fichas f WHERE f.id = ? AND f.grupo_id = ? FOR UPDATE`, [idOuNull(id), grupoDa(s)]);
  return f ?? falha('Ficha não encontrada.', 404);
}

/**
 * Grava as linhas filhas pelo id: exclui as que saíram, altera só as que mudaram e inclui as novas. Assim os gatilhos de
 * pcp_auditoria registram o que mudou de verdade. Devolve os ids na ordem recebida.
 */
async function sincronizar(c: PoolConnection, tabela: 'pcp_ficha_itens' | 'pcp_ficha_operacoes' | 'pcp_ficha_anexos', ficha: number, linhas: { id: number | null; dados: Record<string, any> }[]): Promise<number[]> {
  const [atuais]: any = await c.query(`SELECT * FROM ${tabela} WHERE ficha_id = ? FOR UPDATE`, [ficha]);
  const antes = new Map<number, any>(atuais.map((a: any) => [a.id, a]));
  const ids = linhas.map((l) => l.id).filter((x): x is number => !!x);
  if (ids.some((x) => !antes.has(x)) || new Set(ids).size < ids.length) falha('A ficha foi alterada por outra pessoa: abra de novo.', 409);
  const sairam = [...antes.keys()].filter((x) => !ids.includes(x));
  if (sairam.length) await c.query(`DELETE FROM ${tabela} WHERE id IN (?)`, [sairam]);
  sairam.forEach((x) => antes.delete(x));

  const mesmo = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || (a != null && b != null && (typeof b === 'number' ? Number(a) === b : String(a) === String(b)));
  let mudaram = linhas.filter((l) => l.id && Object.entries(l.dados).some(([k, v]) => !mesmo(antes.get(l.id!)[k], v)));
  // A sequência é única na ficha: grava antes quem vai para um número livre; numa troca, um deles passa por um número temporário
  const ocupada = (l: (typeof linhas)[number]) => l.dados.sequencia !== undefined && [...antes.values()].some((a) => a.id !== l.id && a.sequencia === l.dados.sequencia);
  while (mudaram.length) {
    const l = mudaram.find((x) => !ocupada(x));
    if (l) {
      await c.query(`UPDATE ${tabela} SET ? WHERE id = ?`, [l.dados, l.id]);
      antes.get(l.id!).sequencia = l.dados.sequencia;
      mudaram = mudaram.filter((x) => x !== l);
    } else {
      const a = antes.get(mudaram[0].id!);
      a.sequencia = 60000 + (a.id % 5000);
      await c.query(`UPDATE ${tabela} SET sequencia = ? WHERE id = ?`, [a.sequencia, a.id]);
    }
  }
  const saida: number[] = [];
  for (const l of linhas) saida.push(l.id ?? (await c.query<any>(`INSERT INTO ${tabela} SET ?`, [{ ...l.dados, ficha_id: ficha }]))[0].insertId);
  return saida;
}

/** Tudo o que a tela da ficha edita, já na ordem */
async function lerFicha(c: Db, grupo: number, id: unknown) {
  const [[ficha]]: any = await c.query(
    `SELECT f.id, f.produto_id, f.variante_id, f.revisao, f.descricao, ${SITUACAO} AS status, f.vigencia_inicio, f.vigencia_fim, f.quantidade_base, f.refugo_pct, f.ficha_origem_id,
            f.motivo_revisao, f.observacoes, DATE_FORMAT(f.atualizado_em, '%Y-%m-%d %H:%i:%s') AS versao, DATE_FORMAT(f.aprovado_em, '%Y-%m-%d %H:%i') AS aprovado_em,
            COALESCE(NULLIF(u.nome, ''), u.login) AS aprovado_por
       FROM pcp_fichas f LEFT JOIN sys_usuarios u ON u.id = f.aprovado_por WHERE f.id = ? AND f.grupo_id = ?`, [idOuNull(id), grupo]);
  if (!ficha) falha('Ficha não encontrada.', 404);
  // Pasta dos anexos no Blob (a rota de upload confere)
  const [operacoes]: any = await c.query(
    `SELECT o.*, CONCAT(ct.codigo, ' — ', ct.nome) AS centro, CONCAT(d.codigo, ' — ', d.nome) AS departamento, p.nome AS fornecedor
       FROM pcp_ficha_operacoes o LEFT JOIN pcp_centros_trabalho ct ON ct.id = o.centro_trabalho_id LEFT JOIN pcp_departamentos d ON d.id = o.departamento_id
       LEFT JOIN cad_pessoas p ON p.id = o.fornecedor_id WHERE o.ficha_id = ? ORDER BY o.sequencia`, [ficha.id]);
  const [itens]: any = await c.query(
    "SELECT i.*, CONCAT(d.codigo, ' — ', d.nome) AS departamento FROM pcp_ficha_itens i LEFT JOIN pcp_departamentos d ON d.id = i.departamento_id WHERE i.ficha_id = ? ORDER BY i.sequencia", [ficha.id]);
  const [regras]: any = await c.query('SELECT r.* FROM pcp_ficha_item_regras r JOIN pcp_ficha_itens i ON i.id = r.ficha_item_id WHERE i.ficha_id = ? ORDER BY r.id', [ficha.id]);
  const [subprodutos]: any = await c.query('SELECT * FROM pcp_ficha_subprodutos WHERE ficha_id = ? ORDER BY id', [ficha.id]);
  const [anexos]: any = await c.query('SELECT id, operacao_id, tipo, descricao, url, imprimir FROM pcp_ficha_anexos WHERE ficha_id = ? ORDER BY id', [ficha.id]);
  for (const i of itens) i.regras = regras.filter((r: any) => r.ficha_item_id === i.id);
  const produtos = [ficha.produto_id, ...itens.map((i: any) => i.produto_id), ...subprodutos.map((x: any) => x.produto_id), ...operacoes.map((o: any) => o.servico_produto_id)].filter(Boolean);
  return { ficha, operacoes, itens, subprodutos, anexos, produtos: await detalhesDe(c, grupo, [...new Set<number>(produtos)]) };
}

/** Confere e grava a ficha inteira; `b` tem o mesmo formato do lerFicha. As operações novas são citadas pela chave `k` */
async function gravarFicha(c: PoolConnection, grupo: number, f: any, b: any) {
  const [ops, itens, subs, anexos] = [lista(b.operacoes), lista(b.itens), lista(b.subprodutos), lista(b.anexos)];
  const ids = [f.produto_id, ...itens.map((i) => idOuNull(i.produto_id)), ...subs.map((x) => idOuNull(x.produto_id)), ...ops.map((o) => idOuNull(o.servico_produto_id))].filter(Boolean) as number[];
  const produtos = await detalhesDe(c, grupo, [...new Set(ids)]);
  const produtoDe = (v: unknown, onde: string) => produtos[idOuNull(v) ?? 0] ?? falha(`${onde}: escolha o produto.`);
  const varianteDe = (p: any, v: unknown, onde: string) => {
    const id = idOuNull(v);
    return !id || p.variantes.some((x: any) => x.id === id) ? id : falha(`${onde}: a variante não é de ${p.nome}.`);
  };

  // ---- cabeçalho (sempre regrava o atualizado_em: é a versão que a próxima gravação confere)
  const cab = b.ficha ?? {};
  try {
    await c.query('UPDATE pcp_fichas SET ?, atualizado_em = GREATEST(NOW(), atualizado_em + INTERVAL 1 SECOND) WHERE id = ?', [{
      revisao: obrigatorio(cab.revisao, 'Revisão', 10),
      descricao: texto(cab.descricao, 'Descrição', 120),
      vigencia_inicio: cab.vigencia_inicio ? dataIso(cab.vigencia_inicio, 'Início da vigência') : null,
      quantidade_base: positivo(cab.quantidade_base, 'Quantidade base', MEDIDA),
      refugo_pct: numero(cab.refugo_pct, 'Refugo do produto', { max: 999, casas: 4 }),
      motivo_revisao: texto(cab.motivo_revisao, 'Motivo da revisão', 255),
      observacoes: texto(cab.observacoes, 'Observações', 10000),
    }, f.id]);
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY') falha('Já existe uma ficha deste produto com essa revisão.', 409);
    throw e;
  }

  // ---- roteiro
  await conferirNasFiliais(c, 'pcp_centros_trabalho', 'Centro de trabalho', ops.map((o) => idOuNull(o.centro_trabalho_id)), grupo);
  await conferirNasFiliais(c, 'pcp_departamentos', 'Departamento', [...ops, ...itens].map((o) => idOuNull(o.departamento_id)), grupo);
  const doGrupo = async (tabela: 'pcp_operacoes' | 'cad_pessoas', rotulo: string, valores: unknown[]) => {
    const pedidos = [...new Set(valores.map(idOuNull).filter(Boolean))];
    if (!pedidos.length) return;
    const [ok]: any = await c.query(`SELECT id FROM ${tabela} WHERE grupo_id = ? AND id IN (?)`, [grupo, pedidos]);
    if (ok.length < pedidos.length) falha(`${rotulo}: registro não encontrado neste grupo.`);
  };
  await doGrupo('pcp_operacoes', 'Operação padrão', ops.map((o) => o.operacao_id));
  await doGrupo('cad_pessoas', 'Fornecedor', ops.map((o) => o.fornecedor_id));
  // O plano diz o tipo da inspeção; inativo só vale se a operação já o tinha
  const pedidosPlanos = [...new Set(ops.map((o) => idOuNull(o.plano_inspecao_id)).filter(Boolean))];
  const [planos]: any = pedidosPlanos.length ? await c.query('SELECT id, tipo, ativo FROM pcp_planos_inspecao WHERE grupo_id = ? AND id IN (?)', [grupo, pedidosPlanos]) : [[]];
  const [jaTinham]: any = await c.query('SELECT plano_inspecao_id AS id FROM pcp_ficha_operacoes WHERE ficha_id = ? AND plano_inspecao_id IS NOT NULL', [f.id]);
  const planoDe = (v: unknown, onde: string) => {
    const id = idOuNull(v);
    if (!id) return null;
    const p = planos.find((x: any) => x.id === id);
    if (!p || (!Number(p.ativo) && !jaTinham.some((x: any) => x.id === id))) falha(`${onde}: escolha um plano de inspeção ativo.`);
    return p;
  };
  const linhasOps = ops.map((o) => {
    const sequencia = numero(o.sequencia, 'Sequência da operação', { min: 1, max: 59999 });
    const onde = `Operação ${sequencia}`;
    const externa = opcao(o.tipo, ['interna', 'externa'] as const, `${onde}, tipo`) === 'externa';
    if (externa && !(idOuNull(o.fornecedor_id) && idOuNull(o.servico_produto_id))) falha(`${onde}: a operação externa pede o fornecedor e o produto-serviço.`);
    if (!externa && !idOuNull(o.centro_trabalho_id)) falha(`${onde}: informe o centro de trabalho.`);
    if (externa && !produtoDe(o.servico_produto_id, onde).servico) falha(`${onde}: o produto-serviço precisa ser um serviço no cadastro de produtos.`);
    return {
      id: idOuNull(o.id),
      dados: {
        sequencia,
        etapa: numero(o.etapa, `${onde}, etapa`, { min: 1, max: 65535 }),
        operacao_id: idOuNull(o.operacao_id),
        descricao: obrigatorio(o.descricao, `${onde}, descrição`, 120),
        tipo: externa ? 'externa' : 'interna',
        departamento_id: idOuNull(o.departamento_id),
        centro_trabalho_id: idOuNull(o.centro_trabalho_id),
        fornecedor_id: externa ? idOuNull(o.fornecedor_id) : null,
        servico_produto_id: externa ? idOuNull(o.servico_produto_id) : null,
        setup_min: numero(o.setup_min, `${onde}, setup`, { max: 9999999, casas: 2 }),
        tempo_unitario_min: numero(o.tempo_unitario_min, `${onde}, tempo unitário`, MEDIDA),
        unidades_por_ciclo: positivo(o.unidades_por_ciclo, `${onde}, unidades por ciclo`, MEDIDA),
        tempo_espera_min: numero(o.tempo_espera_min, `${onde}, espera`, { max: 9999999, casas: 2 }),
        operadores: numero(o.operadores, `${onde}, operadores`, { max: 999, casas: 2 }),
        custo_externo_unit: externa ? opcional(o.custo_externo_unit, `${onde}, preço do terceiro`, MEDIDA) : null,
        lead_time_externo_dias: externa ? opcional(o.lead_time_externo_dias, `${onde}, prazo do terceiro`, { max: 3650 }) : null,
        ...((p) => ({ plano_inspecao_id: p?.id ?? null, inspecao: p?.tipo ?? 'nenhuma' }))(planoDe(o.plano_inspecao_id, onde)),
        instrucoes: texto(o.instrucoes, `${onde}, instruções`, 10000),
      },
    };
  });
  if (new Set(linhasOps.map((l) => l.dados.sequencia)).size < linhasOps.length) falha('Roteiro: há duas operações com a mesma sequência.');
  const idsOps = await sincronizar(c, 'pcp_ficha_operacoes', f.id, linhasOps);
  const chaves = new Map(ops.map((o, i) => [String(o.k), idsOps[i]]));
  const operacaoDe = (k: unknown, onde: string): number | null => (k === null || k === undefined || k === '' ? null : chaves.get(String(k)) ?? falha(`${onde}: a operação não está no roteiro.`));

  // ---- componentes
  const linhasItens = itens.map((i, n) => {
    const onde = `Componente ${n + 1}`;
    const p = produtoDe(i.produto_id, onde);
    if (p.id === f.produto_id) falha(`${onde}: o produto não pode ser componente dele mesmo.`);
    const subficha = idOuNull(i.subficha_id);
    if (subficha && !p.fichas.some((x: any) => x.id === subficha)) falha(`${onde}: a revisão travada não é de ${p.nome}.`);
    const regra = opcao(i.regra_variante ?? 'fixa', ['fixa', 'mesma_do_pai', 'por_regra'] as const, `${onde}, regra da variante`);
    return {
      id: idOuNull(i.id),
      dados: {
        sequencia: (n + 1) * 10,
        produto_id: p.id,
        variante_id: regra === 'mesma_do_pai' ? null : varianteDe(p, i.variante_id, onde),
        regra_variante: regra,
        subficha_id: subficha,
        quantidade: positivo(i.quantidade, `${onde} (${p.nome}), quantidade`, QTD),
        consumo: opcao(i.consumo, ['por_unidade', 'por_lote'] as const, `${onde}, consumo`),
        pecas: opcional(i.pecas, `${onde}, peças`, MEDIDA),
        comprimento: opcional(i.comprimento, `${onde}, comprimento`, MEDIDA),
        largura: opcional(i.largura, `${onde}, largura`, MEDIDA),
        altura: opcional(i.altura, `${onde}, altura`, MEDIDA),
        perda_pct: opcional(i.perda_pct, `${onde}, perda`, { max: 999, casas: 4 }),
        operacao_id: operacaoDe(i.operacao_k, onde),
        departamento_id: idOuNull(i.departamento_id),
        baixa: opcao(i.baixa, BAIXAS, `${onde}, baixa`),
        fantasma: flag(i.fantasma),
        opcional: flag(i.opcional),
        grupo_alternativo: texto(i.grupo_alternativo, `${onde}, grupo alternativo`, 10),
        observacao: texto(i.observacao, `${onde}, observação`, 255),
      },
    };
  });
  const idsItens = await sincronizar(c, 'pcp_ficha_itens', f.id, linhasItens);
  if (idsItens.length) await c.query('DELETE FROM pcp_ficha_item_regras WHERE ficha_item_id IN (?)', [idsItens]);
  const pai = produtos[f.produto_id];
  const regras = itens.flatMap((i, n) => (linhasItens[n].dados.regra_variante !== 'por_regra' ? [] : lista(i.regras).map((r) => {
    const onde = `Regras do componente ${n + 1}`;
    const p = produtoDe(i.produto_id, onde);
    const [variante, valor] = [varianteDe(pai, r.variante_pai_id, onde), idOuNull(r.atributo_valor_id)];
    if (!variante === !valor) falha(`${onde}: escolha uma variante ou um valor de atributo do produto.`);
    if (valor && !pai.valores.some((x: any) => x.id === valor)) falha(`${onde}: ${pai.nome} não tem esse atributo.`);
    const acao = opcao(r.acao, ['percentual', 'quantidade', 'trocar_componente', 'excluir'] as const, `${onde}, ação`);
    const pct = Number(r.percentual || 0);
    if (acao === 'percentual' && (!pct || pct < -100 || pct > 9999)) falha(`${onde}: informe o percentual (de -100 a 9.999).`);
    return [
      idsItens[n], variante, valor, acao, acao === 'percentual' ? pct : null, acao === 'quantidade' ? positivo(r.quantidade, `${onde}, quantidade`, QTD) : null,
      acao === 'trocar_componente' ? varianteDe(p, r.componente_variante_id, onde) ?? falha(`${onde}: escolha a variante do componente.`) : null,
    ];
  })));
  if (regras.length) await c.query('INSERT INTO pcp_ficha_item_regras (ficha_item_id, variante_pai_id, atributo_valor_id, acao, percentual, quantidade, componente_variante_id) VALUES ?', [regras]);

  // ---- subprodutos e anexos
  const linhasSubs = subs.map((x, n) => {
    const onde = `Subproduto ${n + 1}`;
    const p = produtoDe(x.produto_id, onde);
    return [f.id, p.id, varianteDe(p, x.variante_id, onde), opcao(x.tipo, ['coproduto', 'subproduto', 'retalho', 'sucata'] as const, `${onde}, tipo`), positivo(x.quantidade, `${onde}, quantidade`, QTD),
      numero(x.rateio_custo_pct, `${onde}, rateio do custo`, { max: 100, casas: 4 }), operacaoDe(x.operacao_k, onde)];
  });
  if (linhasSubs.reduce((t, l) => t + Number(l[5]), 0) > 100) falha('Subprodutos: o rateio do custo passa de 100%.');
  await c.query('DELETE FROM pcp_ficha_subprodutos WHERE ficha_id = ?', [f.id]);
  if (linhasSubs.length) await c.query('INSERT INTO pcp_ficha_subprodutos (ficha_id, produto_id, variante_id, tipo, quantidade, rateio_custo_pct, operacao_id) VALUES ?', [linhasSubs]);
  await sincronizar(c, 'pcp_ficha_anexos', f.id, anexos.map((a, n) => {
    const url = obrigatorio(a.url, `Anexo ${n + 1}, endereço`, 500);
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(url)) falha(`Anexo ${n + 1}: o endereço precisa começar com http:// ou https://.`);
    return { id: idOuNull(a.id), dados: { operacao_id: operacaoDe(a.operacao_k, `Anexo ${n + 1}`), tipo: opcao(a.tipo, ['desenho', 'foto', 'instrucao', 'molde', 'outro'] as const, `Anexo ${n + 1}, tipo`), descricao: texto(a.descricao, `Anexo ${n + 1}, descrição`, 120), url, imprimir: flag(a.imprimir) } };
  }));
}

/** Cada linha cita a operação pela chave k (a da linha gravada é o próprio id) */
const comChaves = (d: Awaited<ReturnType<typeof lerFicha>>) => {
  for (const o of d.operacoes) o.k = String(o.id);
  for (const x of [...d.itens, ...d.subprodutos, ...d.anexos]) x.operacao_k = x.operacao_id ? String(x.operacao_id) : null;
  return d;
};

/** 00 → 01; A → B; outro formato → o número de revisões que já existem */
function proximaRevisao(atual: string, existentes: string[]): string {
  let r = atual;
  do {
    r = /^\d+$/.test(r) ? String(Number(r) + 1).padStart(r.length, '0') : /^[A-Y]$/.test(r) ? String.fromCharCode(r.charCodeAt(0) + 1) : String(existentes.length).padStart(2, '0');
  } while (/^(\d+|[A-Y])$/.test(r) && existentes.includes(r));
  return r;
}

/** Arquivos enviados (pasta da VPS ou Blob, deste grupo) que saíram da ficha e que nenhuma outra revisão usa */
async function apagarArquivos(grupo: number, urls: string[]) {
  // <grupo>/... (pasta da VPS e Blob novo) ou producao/<grupo>/... (Blob antigo)
  const doGrupo = (u: string) => enderecoNosso(u) && [`/${grupo}/`, `/producao/${grupo}/`].some((p) => new URL(u).pathname.startsWith(p));
  const nossos = urls.filter(doGrupo);
  if (!nossos.length) return;
  const [usados]: any = await pool.query('SELECT url FROM pcp_ficha_anexos WHERE url IN (?)', [nossos]);
  const livres = nossos.filter((u) => !usados.some((x: any) => x.url === u));
  // Falha aqui não desfaz a gravação: só fica o arquivo órfão
  if (livres.length) await apagar(livres);
}

async function aprovar(c: PoolConnection, s: SessionData, f: any) {
  const [grupo, hoje] = [grupoDa(s), await hojeSql(c)];
  // Uma aprovação por vez no grupo: duas ao mesmo tempo poderiam fechar um ciclo sem que nenhuma visse
  await c.query('SELECT id FROM pcp_fichas WHERE grupo_id = ? FOR UPDATE', [grupo]);
  const inicio: string = f.vigencia_inicio ?? hoje;

  const [[depois]]: any = await c.query(
    "SELECT revisao, vigencia_inicio FROM pcp_fichas WHERE grupo_id = ? AND produto_id = ? AND variante_chave = ? AND status = 'aprovada' AND id <> ? AND vigencia_inicio > ? LIMIT 1", [grupo, f.produto_id, f.variante_chave, f.id, inicio]);
  if (depois) falha(`A vigência precisa começar em ${dataBr(depois.vigencia_inicio)} ou depois: é quando começa a revisão ${depois.revisao}, já aprovada.`);

  const base = await carregarBase(c, { grupo, empresa: empresaDa(s), data: inicio, fichaId: f.id });
  const minha = base.fichas.get(f.id)!;
  if (!minha.itens.length && !minha.operacoes.length) falha('A ficha está vazia: inclua os componentes ou o roteiro.');
  const [semFicha, semClasse] = [new Set<string>(), new Set<string>()];
  for (const ficha of base.fichas.values())
    for (const it of ficha.itens) {
      const p = base.produtos.get(it.produto_id)!;
      if (!p.tipo_item) semClasse.add(`${p.sku} ${p.nome}`);
      if (!it.subficha_id && (p.suprimento === 'fabricado' || ehFantasma(it, p)) && !base.vigentes.get(p.id)?.length) semFicha.add(`${p.sku} ${p.nome}`);
    }
  if (semClasse.size) falha(`Classifique estes componentes em Itens antes de aprovar: ${[...semClasse].join('; ')}.`);
  if (semFicha.size) falha(`Faltam fichas aprovadas e vigentes em ${dataBr(inicio)} para: ${[...semFicha].join('; ')}.`);

  // A anterior termina na véspera; se a nova já vale, vira obsoleta agora (com início futuro, a situação muda sozinha na data)
  await c.query(
    `UPDATE pcp_fichas SET vigencia_fim = ? - INTERVAL 1 DAY, status = IF(? <= ?, 'obsoleta', status)
      WHERE grupo_id = ? AND produto_id = ? AND variante_chave = ? AND status = 'aprovada' AND id <> ? AND (vigencia_fim IS NULL OR vigencia_fim >= ?)`,
    [inicio, inicio, hoje, grupo, f.produto_id, f.variante_chave, f.id, inicio]);
  await c.query("UPDATE pcp_fichas SET status = 'aprovada', vigencia_inicio = ?, vigencia_fim = NULL, aprovado_por = ?, aprovado_em = NOW() WHERE id = ?", [inicio, s.userId, f.id]);
  await recalcularNiveis(c, grupo, hoje);
}

/** nivel_baixo de todos os itens do grupo, pelas fichas aprovadas (vigentes e futuras); recusa ciclo e estrutura funda demais */
async function recalcularNiveis(c: PoolConnection, grupo: number, hoje: string) {
  const [linhas]: any = await c.query(
    `SELECT DISTINCT f.id, f.produto_id AS pai, i.produto_id AS filho, i.subficha_id, (f.status = 'aprovada' AND (f.vigencia_fim IS NULL OR f.vigencia_fim >= ?)) AS vale
       FROM pcp_fichas f JOIN pcp_ficha_itens i ON i.ficha_id = f.id WHERE f.grupo_id = ? AND f.status IN ('aprovada', 'obsoleta')`, [hoje, grupo]);
  // Valem as aprovadas e, em qualquer profundidade, as revisões travadas nelas (o Set cresce durante o laço)
  const valem = new Set<number>(linhas.filter((l: any) => l.vale).map((l: any) => l.id));
  for (const id of valem) for (const l of linhas) if (l.id === id && l.subficha_id) valem.add(l.subficha_id);
  const arestas = linhas.filter((l: any) => valem.has(l.id));
  const { niveis, ciclo } = niveisDe(arestas);
  if (!niveis) {
    const p = await detalhesDe(c, grupo, [...new Set(ciclo)]);
    return falha(`Não dá para aprovar, a estrutura fecha um ciclo: ${ciclo.map((x) => `${p[x].sku} ${p[x].nome}`).join(' > ')}.`);
  }
  if (Math.max(0, ...niveis.values()) > MAX_NIVEIS) falha(`Não dá para aprovar: a estrutura passaria de ${MAX_NIVEIS} níveis.`);
  const porNivel = new Map<number, number[]>();
  for (const [p, n] of niveis) if (n) porNivel.set(n, [...(porNivel.get(n) ?? []), p]);
  const fora = [...porNivel.values()].flat();
  await c.query('UPDATE pcp_itens SET nivel_baixo = 0 WHERE grupo_id = ? AND nivel_baixo <> 0 AND produto_id NOT IN (?)', [grupo, fora.length ? fora : [0]]);
  for (const [n, ids] of porNivel) await c.query('UPDATE pcp_itens SET nivel_baixo = ? WHERE grupo_id = ? AND nivel_baixo <> ? AND produto_id IN (?)', [n, grupo, n, ids]);
}

export function createFichasRouter() {
  const r = Router();

  r.get('/fichas', rota(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT f.id, f.produto_id, f.variante_id, p.sku, p.nome AS produto, v.valores AS variante, f.revisao, f.descricao, ${SITUACAO} AS status, f.vigencia_inicio, f.vigencia_fim,
              (SELECT COUNT(*) FROM pcp_ficha_itens i WHERE i.ficha_id = f.id) AS componentes, (SELECT COUNT(*) FROM pcp_ficha_operacoes o WHERE o.ficha_id = f.id) AS operacoes,
              COALESCE(NULLIF(u.nome, ''), u.login) AS aprovado_por, DATE_FORMAT(f.aprovado_em, '%Y-%m-%d') AS aprovado_em, f.motivo_revisao
         FROM pcp_fichas f JOIN cad_produtos p ON p.id = f.produto_id LEFT JOIN sys_usuarios u ON u.id = f.aprovado_por
         LEFT JOIN (SELECT cv.id, COALESCE(GROUP_CONCAT(av.valor ORDER BY av.atributo_id SEPARATOR ' / '), cv.nome_adicional, cv.sku_variante) AS valores
                      FROM cad_produtos_variantes cv LEFT JOIN cad_produtos_variante_atributos va ON va.variante_id = cv.id LEFT JOIN cad_produtos_atributos_valores av ON av.id = va.atributo_valor_id
                     WHERE cv.id IN (SELECT variante_id FROM pcp_fichas WHERE grupo_id = ?) GROUP BY cv.id) v ON v.id = f.variante_id
        WHERE f.grupo_id = ? ORDER BY p.nome, f.variante_chave, f.id DESC`, [grupoDa(s), grupoDa(s)]);
    return l;
  }));

  r.get('/fichas/:id', rota(async (req, _res, s) => comChaves(await lerFicha(pool, grupoDa(s), req.params.id))));

  /** Primeira ficha do produto (ou da variante); as seguintes são revisões */
  r.post('/fichas', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.engenharia.editar');
    const [b, grupo] = [req.body ?? {}, grupoDa(s)];
    return gravar(s, async (c) => {
      const produto = idOuNull(b.produto_id) ?? falha('Escolha o produto.');
      const p = (await detalhesDe(c, grupo, [produto]))[produto] ?? falha('Produto não encontrado.', 404);
      if (p.suprimento !== 'fabricado') falha(`${p.nome} não está como fabricado: classifique em Itens antes de criar a ficha.`);
      const variante = idOuNull(b.variante_id);
      if (variante && !p.variantes.some((v: any) => v.id === variante)) falha('A variante não é deste produto.');
      const [[ja]]: any = await c.query('SELECT revisao FROM pcp_fichas WHERE grupo_id = ? AND produto_id = ? AND variante_chave = ? LIMIT 1', [grupo, produto, variante ?? 0]);
      if (ja) falha(`${p.nome} já tem ficha: abra a que existe ou use "Nova revisão" na aprovada.`, 409);
      const [res]: any = await c.query('INSERT INTO pcp_fichas SET ?', [{
        grupo_id: grupo, produto_id: produto, variante_id: variante, descricao: texto(b.descricao, 'Descrição', 120), quantidade_base: positivo(b.quantidade_base, 'Quantidade base', MEDIDA), criado_por: s.userId,
      }]);
      return { id: res.insertId };
    });
  }));

  r.put('/fichas/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.engenharia.editar');
    const [b, grupo] = [req.body ?? {}, grupoDa(s)];
    const [antes]: any = await pool.query('SELECT url FROM pcp_ficha_anexos a JOIN pcp_fichas f ON f.id = a.ficha_id WHERE f.id = ? AND f.grupo_id = ?', [idOuNull(req.params.id), grupo]);
    await gravar(s, async (c) => {
      const f = await travar(c, s, req.params.id);
      if (f.status !== 'rascunho') falha('Só se edita a ficha em rascunho.', 409);
      if (b.ficha?.versao !== f.versao) falha('A ficha foi alterada por outra pessoa enquanto você editava: abra de novo.', 409);
      await gravarFicha(c, grupo, f, b);
    });
    const ficaram = lista(b.anexos).map((a) => a.url);
    await apagarArquivos(grupo, antes.map((a: any) => a.url).filter((u: string) => !ficaram.includes(u)));
  }));

  /** Só o rascunho se exclui. As filhas saem antes: a exclusão em cascata não dispara os gatilhos da auditoria */
  r.delete('/fichas/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.engenharia.editar');
    const urls = await gravar(s, async (c) => {
      const f = await travar(c, s, req.params.id);
      if (f.status !== 'rascunho') falha('Só se exclui a ficha em rascunho.', 409);
      const [a]: any = await c.query('SELECT url FROM pcp_ficha_anexos WHERE ficha_id = ?', [f.id]);
      for (const t of ['pcp_ficha_itens', 'pcp_ficha_operacoes', 'pcp_fichas']) await c.query(`DELETE FROM ${t} WHERE ${t === 'pcp_fichas' ? 'id' : 'ficha_id'} = ?`, [f.id]);
      return a.map((x: any) => x.url as string);
    });
    await apagarArquivos(grupoDa(s), urls);
  }));

  /** Cópia inteira da ficha aprovada, em rascunho */
  r.post('/fichas/:id/revisao', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.engenharia.editar');
    const grupo = grupoDa(s);
    const motivo = (await configDa(empresaDa(s))).usa_revisao_engenharia ? obrigatorio(req.body?.motivo, 'Motivo da revisão', 255) : texto(req.body?.motivo, 'Motivo da revisão', 255);
    return gravar(s, async (c) => {
      const f = await travar(c, s, req.params.id);
      if (f.situacao !== 'aprovada') falha('A nova revisão sai da ficha aprovada.', 409);
      const [todas]: any = await c.query('SELECT revisao, status FROM pcp_fichas WHERE grupo_id = ? AND produto_id = ? AND variante_chave = ? FOR UPDATE', [grupo, f.produto_id, f.variante_chave]);
      const aberta = todas.find((x: any) => x.status === 'rascunho' || x.status === 'em_aprovacao');
      if (aberta) falha(`A revisão ${aberta.revisao} deste produto ainda está em andamento.`, 409);
      const [res]: any = await c.query('INSERT INTO pcp_fichas SET ?', [{
        grupo_id: grupo, produto_id: f.produto_id, variante_id: f.variante_id, revisao: proximaRevisao(f.revisao, todas.map((x: any) => x.revisao)), descricao: f.descricao, quantidade_base: f.quantidade_base,
        refugo_pct: f.refugo_pct, ficha_origem_id: f.id, motivo_revisao: motivo, observacoes: f.observacoes, criado_por: s.userId,
      }]);
      const nova: number = res.insertId;
      const copiar = async (tabela: string, extra: (x: any) => Record<string, unknown> = () => ({})) => {
        const [l]: any = await c.query(`SELECT * FROM ${tabela} WHERE ficha_id = ? ORDER BY id`, [f.id]);
        const ids = new Map<number, number>();
        for (const { id, criado_em: _, ...x } of l) ids.set(id, (await c.query<any>(`INSERT INTO ${tabela} SET ?`, [{ ...x, ficha_id: nova, ...extra(x) }]))[0].insertId);
        return ids;
      };
      const ops = await copiar('pcp_ficha_operacoes');
      const operacao = (x: any) => ({ operacao_id: x.operacao_id ? ops.get(x.operacao_id) : null });
      const itens = await copiar('pcp_ficha_itens', operacao);
      await copiar('pcp_ficha_subprodutos', operacao);
      await copiar('pcp_ficha_anexos', operacao);
      const [regras]: any = await c.query('SELECT r.* FROM pcp_ficha_item_regras r JOIN pcp_ficha_itens i ON i.id = r.ficha_item_id WHERE i.ficha_id = ? ORDER BY r.id', [f.id]);
      for (const { id: _, ...x } of regras) await c.query('INSERT INTO pcp_ficha_item_regras SET ?', [{ ...x, ficha_item_id: itens.get(x.ficha_item_id) }]);
      return { id: nova };
    });
  }));

  /** rascunho → em_aprovacao → aprovada; "devolver" volta ao rascunho. Sem revisão de engenharia na filial, aprova direto do rascunho */
  r.post('/fichas/:id/:acao(enviar|devolver|aprovar)', rota(async (req, _res, s) => {
    const { acao } = req.params;
    if (acao !== 'devolver') await exigir(s, acao === 'aprovar' ? 'pcp.engenharia.aprovar' : 'pcp.engenharia.editar');
    // Devolve quem edita (desistiu de enviar) ou quem aprova (recusou)
    else await exigir(s, 'pcp.engenharia.editar').catch(() => exigir(s, 'pcp.engenharia.aprovar'));
    const comRevisao = !!(await configDa(empresaDa(s))).usa_revisao_engenharia;
    await gravar(s, async (c) => {
      const f = await travar(c, s, req.params.id);
      const de = acao === 'enviar' ? ['rascunho'] : acao === 'devolver' || comRevisao ? ['em_aprovacao'] : ['rascunho', 'em_aprovacao'];
      if (!de.includes(f.status)) falha(acao === 'aprovar' ? 'Envie a ficha para aprovação antes de aprovar.' : 'A situação da ficha mudou: abra de novo.', 409);
      if (acao === 'aprovar') return aprovar(c, s, f);
      if (acao === 'enviar') {
        const [[n]]: any = await c.query('SELECT (SELECT COUNT(*) FROM pcp_ficha_itens WHERE ficha_id = ?) + (SELECT COUNT(*) FROM pcp_ficha_operacoes WHERE ficha_id = ?) AS n', [f.id, f.id]);
        if (!n.n) falha('A ficha está vazia: inclua os componentes ou o roteiro.');
      }
      await c.query('UPDATE pcp_fichas SET status = ? WHERE id = ?', [acao === 'enviar' ? 'em_aprovacao' : 'rascunho', f.id]);
    });
  }));

  /** ?variante=&qtd=&data= (padrões: a da ficha, a quantidade base e hoje); ?visao=explodida devolve a lista somada */
  r.get('/fichas/:id/arvore', rota(async (req, _res, s) => {
    const [[f]]: any = await pool.query('SELECT id, quantidade_base FROM pcp_fichas WHERE id = ? AND grupo_id = ?', [idOuNull(req.params.id), grupoDa(s)]);
    if (!f) falha('Ficha não encontrada.', 404);
    const { arvore, totais } = await explodir(pool, {
      grupo: grupoDa(s), empresa: empresaDa(s), fichaId: f.id, varianteId: idOuNull(req.query.variante), quantidade: positivo(req.query.qtd || f.quantidade_base, 'Quantidade', MEDIDA),
      data: req.query.data ? dataIso(req.query.data, 'Data') : await hojeSql(pool as any),
    });
    return req.query.visao === 'explodida' ? { itens: explodida(arvore), totais } : { arvore, totais };
  }));

  /** Recebe o arquivo do anexo (corpo bruto, até 25 MB; nome na query) e devolve o endereço; o registro vai junto ao salvar a ficha */
  r.post('/fichas/:id/anexos/arquivo', express.raw({ type: () => true, limit: 25 * 1024 * 1024 }), rota(async (req, _res, s) => {
    if (!armazenamentoConfigurado()) falha('Envio de arquivos não configurado (ARQUIVOS_DIR e ARQUIVOS_URL, ou BLOB_READ_WRITE_TOKEN): use o endereço do arquivo.', 503);
    await exigir(s, 'pcp.engenharia.editar');
    const [[f]]: any = await pool.query("SELECT id FROM pcp_fichas WHERE id = ? AND grupo_id = ? AND status = 'rascunho'", [idOuNull(req.params.id), grupoDa(s)]);
    if (!f) falha('Ficha não encontrada ou já aprovada.', 404);
    if (!Buffer.isBuffer(req.body) || !req.body.length) falha('Arquivo vazio.');
    const tipo = String(req.query.tipo ?? '').slice(0, 100) || 'application/octet-stream';
    return { url: await gravarArquivo({ grupo: grupoDa(s), empresa: empresaDa(s) }, String(req.query.nome ?? '') || 'anexo', req.body, tipo) };
  }));

  return r;
}
