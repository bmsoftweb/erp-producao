// Login: "Manter Conectado", último usuário e senha lembrada. A senha lembrada é a que o servidor devolve no login
// (cifrada por ele, presa ao login): o navegador só guarda isso, nunca a senha em texto.
const P = 'producao';

const ler = (k: string) => {
  try {
    return localStorage.getItem(`${P}_${k}`);
  } catch {
    return null;
  }
};
const gravar = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(`${P}_${k}`);
    else localStorage.setItem(`${P}_${k}`, v);
  } catch {
    // sem storage: vale só até recarregar
  }
};

// Versão antiga guardava usuário e senha (base64) neste navegador: apaga
gravar('lembrar_login', null);

export const manterConectado = () => ler('manter') === '1';
export const escolherManter = (v: boolean) => gravar('manter', v ? '1' : '0');

/** Último usuário que entrou neste navegador: o login já vem com ele */
export const ultimoLogin = () => ler('ultimo_login') || '';
export const guardarLogin = (login: string) => gravar('ultimo_login', login);

export const lembreteDe = (login: string): string => {
  try {
    const l = JSON.parse(ler('lembrete') || 'null') as { login: string; lembrete: string } | null;
    return l && l.login === login.trim().toLowerCase() ? l.lembrete : '';
  } catch {
    return '';
  }
};

export function guardarLembrete(login: string, lembrete: string | null | undefined) {
  gravar('lembrete', lembrete ? JSON.stringify({ login: login.trim().toLowerCase(), lembrete }) : null);
}
