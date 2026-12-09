/** Caminho da rastreabilidade em lista: cada linha com o nível dela. Sem banco, quem diz os filhos é o servidor */

export interface No<T> {
  /** Identifica o lote, a série ou a ordem: aparece de novo no caminho, mas só é aberto na primeira vez. null = nunca se repete */
  chave: string | null;
  linha: T;
  filhos?: () => Promise<No<T>[]>;
}

export async function percorrer<T extends object>(raiz: No<T>[], maximo = 500) {
  const linhas: (T & { nivel: number; repetido: boolean })[] = [];
  const vistos = new Set<string>();
  let cortado = false;
  const abrir = async (nos: No<T>[], nivel: number) => {
    for (const n of nos) {
      if (linhas.length >= maximo) return void (cortado = true);
      const repetido = !!n.chave && vistos.has(n.chave);
      linhas.push({ ...n.linha, nivel, repetido });
      if (n.chave) vistos.add(n.chave);
      if (!repetido && n.filhos) await abrir(await n.filhos(), nivel + 1);
    }
  };
  await abrir(raiz, 0);
  return { linhas, cortado };
}
