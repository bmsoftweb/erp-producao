import mysql from 'mysql2/promise';
import { bancoAtual, poolPorBanco } from './banco.js';
import type { SessionData } from './session.js';

// Banco do ERP BMsoft: o do usuário da requisição (server/banco.ts); fora dela, o padrão (bmerp_000000). Credenciais só pelo .env.
for (const nome of ['MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD']) {
  if (!process.env[nome]) throw new Error(`${nome} não definido no .env.`);
}

export const dbConfig = {
  host: process.env.MYSQL_HOST as string,
  port: parseInt(process.env.MYSQL_PORT || '3306'),
  user: process.env.MYSQL_USER as string,
  // Lido na hora: o login grava na sessão o banco do usuário
  get database() {
    return bancoAtual();
  },
};

export const masterPool = poolPorBanco((database) => {
  const p = mysql.createPool({
    ...dbConfig,
    database,
    password: process.env.MYSQL_PASSWORD,
    // DATE volta como 'aaaa-mm-dd' (sem passar por Date/UTC); DATETIME continua Date
    dateStrings: ['DATE'],
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    connectTimeout: 20000,
    enableKeepAlive: true,
    // O MySQL derruba conexão parada (ECONNRESET): fecha as ociosas antes de serem reaproveitadas
    maxIdle: 0,
    idleTimeout: 20000,
  });
  // O sistema opera no horário de Brasília (UTC-3), qualquer que seja o fuso do servidor MySQL
  p.pool.on('connection', (conn: any) => {
    conn.query("SET time_zone = '-03:00'");
  });
  return p;
});

export default masterPool;

/** Abre, confirma ou desfaz uma transação numa conexão do pool (cópia do davs.ts do erp-vendas) */
export async function transacao<T>(fn: (c: mysql.PoolConnection) => Promise<T>): Promise<T> {
  const c = await masterPool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Hoje pelo relógio do MySQL (sessão em -03:00), em 'aaaa-mm-dd' */
export async function hojeSql(c: Pick<mysql.PoolConnection, 'query'>): Promise<string> {
  const [[{ hoje }]]: any = await c.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje");
  return hoje;
}

export type Origem = 'tela' | 'coletor' | 'api' | 'mrp';

/**
 * Diz aos gatilhos de pcp_auditoria quem está gravando. As variáveis ficam na conexão, que volta ao pool: chamar em
 * TODA gravação em pcp_*, senão a auditoria sai com o usuário da requisição anterior. Nas rotas, use gravar().
 */
export async function comAuditoria(conn: Pick<mysql.PoolConnection, 'query'>, usuarioId: number | null, origem: Origem = 'tela') {
  await conn.query('SET @pcp_usuario_id = ?, @pcp_origem = ?', [usuarioId, origem]);
}

/**
 * Transação para gravar em pcp_*, já com o usuário da sessão na auditoria. Se duas se prenderem uma na outra, o MySQL desfaz uma inteira, e ela é refeita aqui:
 * `fn` pode rodar mais de uma vez, então o que é fora do banco (apagar arquivo, avisar alguém) fica depois do gravar()
 */
export const gravar = async <T>(s: SessionData, fn: (c: mysql.PoolConnection) => Promise<T>, origem: Origem = 'tela', vezes = 4): Promise<T> => {
  try {
    return await gravarUmaVez(s, fn, origem);
  } catch (e: any) {
    if (e?.code !== 'ER_LOCK_DEADLOCK' || vezes <= 1) throw e;
    return gravar(s, fn, origem, vezes - 1);
  }
};
const gravarUmaVez = <T>(s: SessionData, fn: (c: mysql.PoolConnection) => Promise<T>, origem: Origem): Promise<T> =>
  transacao(async (c) => {
    // No terminal o operador pode não ser usuário do ERP: quem foi está no próprio apontamento
    await comAuditoria(c, s.userId ? Number(s.userId) : null, origem);
    return fn(c);
  });
