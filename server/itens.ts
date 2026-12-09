import crypto from 'node:crypto';
import { Router } from 'express';
import { refBanco } from './banco.js';
import { gravar, hojeSql, masterPool as pool } from './db.js';
import { flag, numero, opcao, texto } from './campos.js';
import { empresaDa, grupoDa } from './empresa.js';
import { variantesDe, VIGENTE, MAX_NIVEIS, type Db } from './explosao.js';
import { falha, idOuNull, rota } from './http.js';
import { exigir } from './permissoes.js';

/** Itens: o papel industrial (pcp_itens, 1:1) dos produtos do grupo, e onde cada um é usado */

const TIPOS = ['acabado', 'semiacabado', 'materia_prima', 'insumo', 'embalagem', 'servico', 'ferramenta', 'subproduto', 'fantasma'] as const;

export const BAIXAS = ['padrao', 'backflush', 'requisicao', 'nao_baixa'] as const;

/** Ids que existem nas filiais do grupo: a ficha e o item são do grupo, mas centro e departamento são de uma filial */
export async function conferirNasFiliais(c: Db, tabela: 'pcp_departamentos' | 'pcp_centros_trabalho', rotulo: string, ids: (number | null)[], grupo: number) {
  const pedidos = [...new Set(ids.filter(Boolean))];
  if (!pedidos.length) return;
  const [ok]: any = await c.query(`SELECT x.id FROM ${tabela} x JOIN sys_empresas e ON e.id = x.empresa_id WHERE e.grupo_id = ? AND x.id IN (?)`, [grupo, pedidos]);
  if (ok.length < pedidos.length) falha(`${rotulo}: registro não encontrado neste grupo.`);
}

/** O que as grades da ficha mostram de cada produto: unidade, classificação, variantes e revisões aprovadas */
export async function detalhesDe(c: Db, grupo: number, ids: number[]): Promise<Record<number, any>> {
  if (!ids.length) return {};
  const [prods]: any = await c.query(
    `SELECT p.id, p.sku, p.nome, p.ativo, p.servico, COALESCE(u.sigla, 'UN') AS unidade, i.tipo_item, i.suprimento, COALESCE(i.refugo_pct, 0) AS refugo_pct
       FROM cad_produtos p LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_itens i ON i.produto_id = p.id
      WHERE p.grupo_id = ? AND p.id IN (?)`, [grupo, ids]);
  const variantes = await variantesDe(c, ids);
  const [valores]: any = await c.query(
    `SELECT DISTINCT v.produto_id, av.id, CONCAT(a.nome, ' = ', av.valor) AS nome
       FROM cad_produtos_variantes v JOIN cad_produtos_variante_atributos va ON va.variante_id = v.id
       JOIN cad_produtos_atributos_valores av ON av.id = va.atributo_valor_id JOIN cad_produtos_atributos a ON a.id = av.atributo_id
      WHERE v.produto_id IN (?) ORDER BY 3`, [ids]);
  const [fichas]: any = await c.query(
    "SELECT id, produto_id, variante_id, revisao, vigencia_inicio FROM pcp_fichas WHERE grupo_id = ? AND produto_id IN (?) AND status IN ('aprovada', 'obsoleta') ORDER BY vigencia_inicio DESC, id DESC", [grupo, ids]);
  const de = (l: any[], id: number) => l.filter((x) => x.produto_id === id);
  return Object.fromEntries(prods.map((p: any) => [p.id, {
    ...p, variantes: de(variantes, p.id).map(({ id, nome, ativo }) => ({ id, nome, ativo })), valores: de(valores, p.id).map(({ id, nome }) => ({ id, nome })), fichas: de(fichas, p.id),
  }]));
}

export function createItensRouter() {
  const r = Router();

  // ponytail: traz todos os produtos do grupo e a lista pagina na tela; passar a paginar aqui se um grupo chegar a dezenas de milhares
  r.get('/itens', rota(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT p.id, p.sku, p.nome, p.ativo, COALESCE(u.sigla, 'UN') AS unidade, c.nome AS categoria,
              i.tipo_item, i.suprimento, i.politica, i.controla_serie, i.baixa, i.refugo_pct, i.nivel_baixo, i.departamento_id, i.categoria_impressao_id, i.instrucoes,
              d.nome AS departamento
         FROM cad_produtos p
         LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
         LEFT JOIN cad_produtos_categorias c ON c.id = p.categoria_id
         LEFT JOIN pcp_itens i ON i.produto_id = p.id
         LEFT JOIN pcp_departamentos d ON d.id = i.departamento_id
        WHERE p.grupo_id = ? AND (p.ativo = 1 OR i.produto_id IS NOT NULL) ORDER BY p.nome`, [grupoDa(s)]);
    return l;
  }));

  r.get('/categorias', rota(async (_req, _res, s) => {
    const [l] = await pool.query('SELECT id, nome, ativo FROM cad_produtos_categorias WHERE grupo_id = ? ORDER BY nome', [grupoDa(s)]);
    return l;
  }));

  r.get('/itens/detalhe', rota(async (req, _res, s) =>
    detalhesDe(pool, grupoDa(s), String(req.query.ids ?? '').split(',').map(idOuNull).filter((x): x is number => !!x).slice(0, 500))));

  /** Classifica o produto: inclui ou atualiza a linha dele em pcp_itens (o nivel_baixo é da aprovação da ficha) */
  r.put('/itens/:id', rota(async (req, _res, s) => {
    await exigir(s, 'pcp.engenharia.editar');
    const [b, grupo, id] = [req.body ?? {}, grupoDa(s), idOuNull(req.params.id)];
    await gravar(s, async (c) => {
      const [[p]]: any = await c.query('SELECT id FROM cad_produtos WHERE id = ? AND grupo_id = ?', [id, grupo]);
      if (!p) falha('Produto não encontrado.', 404);
      const categoria = idOuNull(b.categoria_impressao_id);
      if (categoria) {
        const [[ok]]: any = await c.query('SELECT 1 FROM cad_produtos_categorias WHERE id = ? AND grupo_id = ?', [categoria, grupo]);
        if (!ok) falha('Categoria de impressão não encontrada.');
      }
      const departamento = idOuNull(b.departamento_id);
      await conferirNasFiliais(c, 'pcp_departamentos', 'Departamento', [departamento], grupo);
      const dados = {
        tipo_item: opcao(b.tipo_item, TIPOS, 'Tipo do item'),
        suprimento: opcao(b.suprimento, ['fabricado', 'comprado', 'terceirizado'] as const, 'Suprimento'),
        politica: opcao(b.politica, ['mts', 'mto', 'eto'] as const, 'Política'),
        controla_serie: flag(b.controla_serie),
        baixa: opcao(b.baixa, BAIXAS, 'Baixa'),
        refugo_pct: numero(b.refugo_pct, 'Refugo', { max: 999, casas: 4 }),
        departamento_id: departamento,
        categoria_impressao_id: categoria,
        instrucoes: texto(b.instrucoes, 'Instruções', 10000),
      };
      await c.query('INSERT INTO pcp_itens SET ? ON DUPLICATE KEY UPDATE ?', [{ ...dados, produto_id: id, grupo_id: grupo }, dados]);
    });
  }));

  /** Árvore invertida pelas fichas vigentes: cada nó é um produto que usa o de cima */
  r.get('/itens/:id/onde-usado', rota(async (req, _res, s) => {
    const [grupo, raiz, hoje] = [grupoDa(s), idOuNull(req.params.id) ?? falha('Produto inválido.'), await hojeSql(pool as any)];
    const usos: any[] = [];
    const lidos = new Set<number>();
    let nivel = [raiz];
    while (nivel.length) {
      nivel.forEach((x) => lidos.add(x));
      const [l]: any = await pool.query(
        `SELECT i.id, i.produto_id AS componente, f.id AS ficha_id, f.revisao, f.quantidade_base, f.produto_id, f.variante_id, i.quantidade, i.consumo, p.sku, p.nome,
                COALESCE(u.sigla, 'UN') AS unidade, pi.tipo_item
           FROM pcp_ficha_itens i JOIN pcp_fichas f ON f.id = i.ficha_id JOIN cad_produtos p ON p.id = f.produto_id
           LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id LEFT JOIN pcp_itens pi ON pi.produto_id = p.id
          WHERE i.produto_id IN (?) AND f.grupo_id = ? AND ${VIGENTE} ORDER BY p.nome, f.id, i.sequencia`, [nivel, grupo, hoje, hoje]);
      usos.push(...l);
      nivel = [...new Set<number>(l.map((x: any) => x.produto_id))].filter((x) => !lidos.has(x));
    }
    const subir = (produto: number, caminho: number[]): any[] =>
      caminho.length > MAX_NIVEIS ? [] : usos.filter((u) => u.componente === produto && !caminho.includes(u.produto_id)).map(({ componente: _, ...u }) => ({
        ...u, chave: [...caminho, u.id].join('/'), nivel: caminho.length, quantidade: Number(u.quantidade), quantidade_base: Number(u.quantidade_base), filhos: subir(u.produto_id, [...caminho, u.produto_id]),
      }));
    const detalhe = (await detalhesDe(pool, grupo, [raiz]))[raiz] ?? falha('Produto não encontrado.', 404);
    return { produto: { id: raiz, sku: detalhe.sku, nome: detalhe.nome, unidade: detalhe.unidade }, usos: subir(raiz, [raiz]) };
  }));

  /** Link para abrir os Produtos do erp-estoque já logado, na mesma filial (token de 5 min, como no erp-vendas) */
  r.get('/estoque-link', rota(async (_req, _res, s) => {
    const [url, segredo] = [process.env.ESTOQUE_URL, process.env.ESTOQUE_SECRET || ''];
    if (!url || segredo.length < 32) falha('Integração com o erp-estoque não configurada (ESTOQUE_URL e ESTOQUE_SECRET no .env).', 503);
    const corpo = Buffer.from(JSON.stringify({ uid: refBanco(Number(s.userId)), emp: empresaDa(s), exp: Date.now() + 5 * 60_000 })).toString('base64url');
    const sso = `${corpo}.${crypto.createHmac('sha256', segredo).update(corpo).digest('base64url')}`;
    return {
      url: `${url!.replace(/\/$/, '')}/api/entrar?${new URLSearchParams({ sso, ir: 'produtos' })}`,
      masters: (process.env.MASTER_URL || '').split(',').map((m) => m.trim()).filter(Boolean).map((m) => new URL(m).origin),
    };
  }));

  return r;
}
