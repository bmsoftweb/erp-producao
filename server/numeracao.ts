import crypto from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';

/** Próximo número do documento na filial (com `n`, o último dos n reservados); a linha fica travada até o fim da transação */
export async function proximoNumero(c: PoolConnection, empresa: number, tipo: 'op' | 'agrupamento' | 'requisicao' | 'serie' | 'remessa' | 'inspecao' | 'rnc', n = 1): Promise<number> {
  await c.query('INSERT INTO pcp_numeracao (empresa_id, tipo, ultimo) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE ultimo = ultimo + VALUES(ultimo)', [empresa, tipo, n]);
  const [[x]]: any = await c.query('SELECT ultimo FROM pcp_numeracao WHERE empresa_id = ? AND tipo = ?', [empresa, tipo]);
  return x.ultimo;
}

/** Código lido no QR/barras: 10 caracteres ao acaso, sem os que se confundem (0/O, 1/I/L) */
const LETRAS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const codigo = () => Array.from({ length: 10 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join('');

/** Cria a etiqueta (código de leitura) de cada documento */
export const criarEtiquetas = (c: PoolConnection, empresa: number, l: ['op' | 'of' | 'operacao' | 'requisicao' | 'centro' | 'serie', number][]) =>
  c.query('INSERT INTO pcp_etiquetas (empresa_id, codigo, tipo, referencia_id) VALUES ?', [l.map(([tipo, id]) => [empresa, codigo(), tipo, id])]);
