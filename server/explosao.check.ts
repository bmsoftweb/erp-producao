/** Conferência da explosão, sem banco: npx tsx server/explosao.check.ts */
import assert from 'node:assert/strict';
import type { Base, Ficha, ItemFicha, Produto, Regra, Variante } from './explosao.js';

process.env.SESSION_SECRET ||= 'x'.repeat(32); // o http.ts importa a sessão, que exige o segredo
const { montar, explodida, niveisDe } = await import('./explosao.js');

let seq = 0;
const item = (produto_id: number, quantidade: number, o: Partial<ItemFicha> = {}): ItemFicha => ({
  id: ++seq, produto_id, quantidade, variante_id: null, regra_variante: 'fixa', subficha_id: null, consumo: 'por_unidade', perda_pct: null, fantasma: 0, opcional: 0, grupo_alternativo: null, regras: [], ...o,
});
const regra = (o: Partial<Regra>): Regra => ({ variante_pai_id: null, atributo_valor_id: null, acao: 'percentual', percentual: null, quantidade: null, componente_variante_id: null, ...o });
const ficha = (produto_id: number, itens: ItemFicha[], o: Partial<Ficha> = {}): Ficha => ({ id: 1000 + ++seq, produto_id, variante_id: null, revisao: '00', quantidade_base: 1, itens, operacoes: [], ...o });
const prod = (id: number, suprimento: string, o: Partial<Produto> = {}): Produto => ({ id, sku: `P${id}`, nome: `Produto ${id}`, unidade: 'UN', tipo_item: null, suprimento, refugo_pct: 0, ...o });
const montarBase = (produtos: Produto[], fichas: Ficha[], variantes: Variante[] = [], custos: Record<number, number> = {}): Base => ({
  fichas: new Map(fichas.map((f) => [f.id, f])),
  vigentes: new Map(produtos.map((p) => [p.id, fichas.filter((f) => f.produto_id === p.id)])),
  produtos: new Map(produtos.map((p) => [p.id, p])),
  variantes: new Map(variantes.map((v) => [v.id, v])),
  custo: (p) => custos[p] ?? 0,
});
const igual = (a: number, b: number, m?: string) => assert.ok(Math.abs(a - b) < 1e-9, `${m ?? ''} ${a} <> ${b}`);

// ---- 3 níveis com fantasma: 1 (final) → 2 (conjunto) e 3 (fantasma) → 4 (chapa) e 5 (tinta, por lote)
{
  const f1 = ficha(1, [item(2, 2), item(3, 1)], { operacoes: [{ id: 1, sequencia: 10, descricao: 'Montar', tipo: 'interna', setup_min: 30, tempo_unitario_min: 6, custo_externo_unit: 0, custo_hora: 60 }] });
  const f2 = ficha(2, [item(4, 3, { perda_pct: 10 }), item(5, 0.5, { consumo: 'por_lote' })], { quantidade_base: 2 });
  const f3 = ficha(3, [item(4, 4)], { operacoes: [{ id: 2, sequencia: 10, descricao: 'Galvanizar', tipo: 'externa', setup_min: 0, tempo_unitario_min: 0, custo_externo_unit: 1.5, custo_hora: 0 }] });
  const base = montarBase([prod(1, 'fabricado'), prod(2, 'fabricado'), prod(3, 'fabricado', { tipo_item: 'fantasma' }), prod(4, 'comprado', { refugo_pct: 5 }), prod(5, 'comprado')], [f1, f2, f3], [], { 4: 10, 5: 20 });
  const { arvore, totais } = montar(base, f1, null, 10);
  assert.deepEqual(arvore.filhos.map((n) => [n.produto_id, n.nivel]), [[2, 1], [4, 1]], 'o fantasma sai e o filho dele sobe para o nível 1');
  igual(arvore.filhos[0].quantidade, 20);
  igual(arvore.filhos[0].filhos[0].quantidade, 33); // 3 × 20/2 × 1,10
  igual(arvore.filhos[0].filhos[1].quantidade, 0.5); // por lote não multiplica
  igual(arvore.filhos[1].quantidade, 42); // 4 × 10 × 1,05 (perda do item)
  igual(arvore.filhos[1].qtd_por_pai, 4.2);
  assert.equal(arvore.filhos[1].fantasma, 'Produto 3');
  igual(totais.material, 33 * 10 + 0.5 * 20 + 42 * 10);
  igual(totais.operacoes, 90 + 15); // (30 + 6 × 10) min a 60/h, e 10 × 1,50 do fantasma
  igual(arvore.custo_total, totais.total);
  const plana = explodida(arvore);
  igual(plana.find((x) => x.produto_id === 4)!.quantidade, 75);
  assert.equal(plana.find((x) => x.produto_id === 2)!.folha, false);
  igual(plana.filter((x) => x.folha).reduce((s, x) => s + x.custo_total, 0), totais.material, 'as folhas somam o material');
}

// ---- Grade 2 cores × 3 tamanhos: GG +15% de tecido; Preto troca o zíper; tecido na cor do pai
{
  const [PRETO, BRANCO, P, G, GG] = [1, 2, 3, 4, 5];
  const v = (id: number, produto_id: number, nome: string, valores: number[]): Variante => ({ id, produto_id, nome, valores, ativo: 1 });
  const camisas = [[11, PRETO, P], [12, PRETO, G], [13, PRETO, GG], [14, BRANCO, P], [15, BRANCO, G], [16, BRANCO, GG]].map(([id, c, t]) => v(id, 1, `${c}/${t}`, [c, t]));
  const variantes = [...camisas, v(21, 2, 'Tecido preto', [PRETO]), v(22, 2, 'Tecido branco', [BRANCO]), v(31, 3, 'Zíper preto', [PRETO]), v(32, 3, 'Zíper cru', [])];
  const tecido = item(2, 2, { regra_variante: 'mesma_do_pai' });
  const forro = item(4, 2, { regra_variante: 'por_regra', regras: [regra({ atributo_valor_id: GG, percentual: 15 }), regra({ atributo_valor_id: PRETO, percentual: 5 }), regra({ variante_pai_id: 16, percentual: 50 }), regra({ atributo_valor_id: P, acao: 'excluir' })] });
  const ziper = item(3, 1, { variante_id: 32, regra_variante: 'por_regra', regras: [regra({ atributo_valor_id: PRETO, acao: 'trocar_componente', componente_variante_id: 31 })] });
  const f = ficha(1, [tecido, forro, ziper]);
  const base = montarBase([prod(1, 'fabricado'), prod(2, 'comprado'), prod(3, 'comprado'), prod(4, 'comprado')], [f], variantes);
  const de = (variante: number | null) => Object.fromEntries(montar(base, f, variante, 1).arvore.filhos.map((n) => [n.produto_id, n]));
  assert.equal(de(13)[2].variante_id, 21);
  assert.equal(de(15)[2].variante_id, 22);
  igual(de(13)[4].quantidade, 2.4); // GG 15% + Preto 5% somam
  igual(de(16)[4].quantidade, 3); // a variante exata (+50%) vence o atributo
  igual(de(15)[4].quantidade, 2); // sem regra para Branco/G
  assert.equal(de(11)[4], undefined, 'tamanho P exclui');
  assert.equal(de(12)[3].variante_id, 31);
  assert.equal(de(15)[3].variante_id, 32);
  assert.match(de(null)[2].aviso!, /Escolha a variante/);
  // ficha da variante vence a genérica
  const doGG = ficha(1, [item(4, 9)], { variante_id: 13 });
  const pai = ficha(9, [item(1, 1, { variante_id: 13 }), item(1, 1, { variante_id: 12 })]);
  const b2 = montarBase([...base.produtos.values(), prod(9, 'fabricado')], [f, doGG, pai], variantes);
  assert.deepEqual(montar(b2, pai, null, 1).arvore.filhos.map((n) => n.ficha_id), [doGG.id, f.id]);
}

// ---- Alternativo não soma, ciclo e limite de níveis
{
  const f = ficha(1, [item(2, 1, { grupo_alternativo: 'A' }), item(3, 1, { grupo_alternativo: 'A' })]);
  const { arvore } = montar(montarBase([prod(1, 'fabricado'), prod(2, 'comprado'), prod(3, 'comprado')], [f], [], { 2: 5, 3: 7 }), f, null, 1);
  assert.deepEqual(arvore.filhos.map((n) => n.reserva), [false, true]);
  igual(arvore.custo_total, 5);
  assert.equal(explodida(arvore).length, 1);

  const a = ficha(1, [item(2, 1)]);
  assert.throws(() => montar(montarBase([prod(1, 'fabricado'), prod(2, 'fabricado')], [a, ficha(2, [item(1, 1)])]), a, null, 1), /Ciclo na estrutura: P1 > P2 > P1/);

  const cadeia = (n: number) => {
    const ps = Array.from({ length: n + 1 }, (_, i) => prod(i + 1, i < n ? 'fabricado' : 'comprado'));
    const fs = Array.from({ length: n }, (_, i) => ficha(i + 1, [item(i + 2, 1)]));
    return () => montar(montarBase(ps, fs), fs[0], null, 1);
  };
  assert.doesNotThrow(cadeia(10));
  assert.throws(cadeia(11), /passa de 10 níveis/);
}

// ---- Nível mais baixo: 1 → 2 → 3 e 1 → 3 (vale o maior); ciclo 1 → 2 → 1
{
  const a = (pai: number, filho: number) => ({ pai, filho });
  assert.deepEqual([...niveisDe([a(1, 3), a(1, 2), a(2, 3), a(9, 2)]).niveis!].sort((x, y) => x[0] - y[0]), [[1, 0], [2, 1], [3, 2], [9, 0]]);
  assert.deepEqual(niveisDe([a(1, 2), a(2, 1)]).ciclo, [2, 1, 2]);
}
console.log('explosao: ok');
