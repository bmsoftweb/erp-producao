/**
 * Arquivos enviados (imagens, anexos): na VPS ficam numa pasta servida pelo Caddy; sem a pasta configurada
 * (desenvolvimento local, Vercel), continuam no Vercel Blob. Cópia idêntica em erp-estoque, erp-financ, erp-crm e
 * erp-producao (mudou num, copie para os outros; o erp-lite recebe pelo sincronizar.mjs).
 *
 *  - ARQUIVOS_DIR: pasta raiz (na VPS, C:\erp\erp-storage), comum a todos os módulos.
 *  - ARQUIVOS_URL: endereço público dessa pasta (https://storage.bmsofterp.com.br).
 *
 * Caminho: <grupo>/<empresa>/<arquivo>-<sufixo> (na VPS e no Blob).
 *
 * O nome leva um sufixo aleatório (como o addRandomSuffix do Blob): o endereço é público, mas não se adivinha.
 * Os arquivos antigos continuam no Blob; apagar() remove de onde estiver.
 */
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { del, head, put } from '@vercel/blob';

const pasta = () => process.env.ARQUIVOS_DIR || '';
const base = () => (process.env.ARQUIVOS_URL || '').replace(/\/$/, '');

/** Grava na pasta da VPS (true) ou no Vercel Blob (false) */
export const arquivosNaVps = () => !!pasta() && !!base();

/** Há onde gravar: a pasta da VPS ou o token do Blob */
export const armazenamentoConfigurado = () => arquivosNaVps() || !!process.env.BLOB_READ_WRITE_TOKEN;

/** Só letras, dígitos, ponto, hífen e sublinhado em cada parte do caminho (nada de "..", barra invertida etc.) */
function caminhoSeguro(caminho: string) {
  const partes = caminho.split('/').map((p) => p.replace(/[^A-Za-z0-9._-]/g, '_')).filter((p) => p && p !== '.' && p !== '..');
  if (!partes.length) throw new Error('Caminho de arquivo inválido.');
  return partes;
}

/** De quem é o arquivo: vira a pasta dele */
export interface Dono { grupo: number | string; empresa: number | string }

/** Nome do arquivo sem acento nem caractere estranho (o original fica no banco) */
export const nomeLimpo = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.-]+/g, '_').slice(-120) || 'arquivo';

/** Endereço que veio daqui (pasta da VPS) ou do Blob: os únicos aceitos nos cadastros */
export const enderecoNosso = (u: string) => (!!base() && u.startsWith(`${base()}/`)) || /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(u);

/**
 * Grava e devolve o endereço público, em <grupo>/<empresa>/<nome>-<sufixo aleatório>.
 * fixo: sem sufixo, sobrescreve o que houver (fotos por posição, cache de mídia); cacheSegundos só vale no Blob.
 */
export async function gravar(dono: Dono, nomeOriginal: string, dados: Buffer, contentType: string, op: { fixo?: boolean; cacheSegundos?: number } = {}): Promise<string> {
  const caminho = [dono.grupo, dono.empresa, nomeLimpo(nomeOriginal)].join('/');
  if (!arquivosNaVps()) {
    const extra = op.fixo ? { addRandomSuffix: false, allowOverwrite: true } : { addRandomSuffix: true };
    return (await put(caminho, dados, { access: 'public', contentType, ...extra, ...(op.cacheSegundos ? { cacheControlMaxAge: op.cacheSegundos } : {}) })).url;
  }
  const partes = caminhoSeguro(caminho);
  const nome = partes.pop()!;
  const ext = path.extname(nome);
  const final = op.fixo ? nome : `${nome.slice(0, nome.length - ext.length)}-${crypto.randomBytes(12).toString('hex')}${ext}`;
  const dir = path.join(pasta(), ...partes);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, final), dados, { flag: op.fixo ? 'w' : 'wx' });
  return [base(), ...partes, final].map((p, i) => (i ? encodeURIComponent(p) : p)).join('/');
}

/** Lê um arquivo gravado com nome fixo (null se não existe) */
export async function lerFixo(dono: Dono, nomeOriginal: string): Promise<Buffer | null> {
  const caminho = [dono.grupo, dono.empresa, nomeLimpo(nomeOriginal)].join('/');
  try {
    if (arquivosNaVps()) return await fs.readFile(path.join(pasta(), ...caminhoSeguro(caminho)));
    if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
    const r = await fetch((await head(caminho)).url, { signal: AbortSignal.timeout(15_000) });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Apaga de onde estiver: a pasta da VPS (endereço do ARQUIVOS_URL) ou o Blob (os antigos). Não falha se já sumiu */
export async function apagar(urls: string | string[]) {
  const lista = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  // ?v= (versão para furar o cache) não faz parte do arquivo
  const daVps = base() ? lista.map((u) => u.split('?')[0]).filter((u) => u.startsWith(`${base()}/`)) : [];
  const doBlob = lista.filter((u) => !daVps.includes(u.split('?')[0]) && /\.blob\.vercel-storage\.com\//.test(u));
  for (const u of daVps) {
    const partes = caminhoSeguro(decodeURIComponent(u.slice(base().length + 1)));
    await fs.unlink(path.join(pasta(), ...partes)).catch(() => {});
  }
  if (doBlob.length && process.env.BLOB_READ_WRITE_TOKEN) await del(doBlob).catch((e) => console.error(`Arquivos: não apagou do Blob: ${e.message}`));
}
