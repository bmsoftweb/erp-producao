import crypto from 'crypto';

/**
 * Senha lembrada no login (o navegador embutido não tem cofre de senhas): a senha cifrada aqui (AES-256-GCM, chave
 * derivada do SESSION_SECRET), presa ao login. O navegador guarda só isto, que não se lê e só serve neste app.
 */
const CHAVE = crypto.createHash('sha256').update(`bm-producao-lembrete:${process.env.SESSION_SECRET || ''}`).digest();

export function cifrarLembrete(login: string, senha: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', CHAVE, iv);
  const dados = Buffer.concat([c.update(`lembrete:${login.trim().toLowerCase()}:${senha}`, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64url');
}

/** A senha do lembrete, se ele for deste login; senão null */
export function abrirLembrete(login: string, lembrete: string): string | null {
  try {
    const b = Buffer.from(lembrete, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', CHAVE, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const t = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    const prefixo = `lembrete:${login.trim().toLowerCase()}:`;
    return t.startsWith(prefixo) ? t.slice(prefixo.length) : null;
  } catch {
    return null;
  }
}
