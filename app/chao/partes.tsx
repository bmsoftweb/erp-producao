import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, Check, Delete, Keyboard, type LucideIcon } from 'lucide-react';
import { qtd } from '@/lib/api';

const CORES = {
  verde: 'bg-lime-400 text-black border-lime-400 active:bg-lime-200',
  azul: 'bg-sky-400 text-black border-sky-400 active:bg-sky-200',
  ambar: 'bg-amber-300 text-black border-amber-300 active:bg-amber-100',
  cinza: 'bg-stone-900 text-white border-stone-500 active:bg-stone-700',
};

/** Botão do terminal: no mínimo 64 px, para usar de luva */
export const Botao: React.FC<{ onClick?: () => void; cor?: keyof typeof CORES; icone?: LucideIcon; grande?: boolean; submit?: boolean; desligado?: boolean; marcado?: boolean; children: React.ReactNode }> = ({ onClick, cor = 'cinza', icone: Icone, grande, submit, desligado, marcado, children }) => (
  <button type={submit ? 'submit' : 'button'} disabled={desligado} aria-pressed={marcado} onClick={onClick} className={`flex items-center justify-center gap-3 rounded-2xl border-2 px-5 font-bold cursor-pointer disabled:opacity-30 ${grande ? 'min-h-28 text-3xl' : 'min-h-16'} ${CORES[cor]}`}>
    {Icone && <Icone className={`${grande ? 'w-10 h-10' : 'w-7 h-7'} shrink-0`} />}{children}
  </button>
);

export const Titulo: React.FC<{ children: React.ReactNode }> = ({ children }) => <h1 className="text-3xl font-bold first-letter:uppercase">{children}</h1>;

export const nome = (r: any) => `${r.sku} — ${r.variante ? `${r.produto} — ${r.variante}` : r.produto}`;
/** Número do teclado ("1,5") e de volta */
export const numero = (v: string) => Number(v.replace(',', '.')) || 0;
export const texto = (n: number) => (n ? String(n).replace('.', ',') : '');

/** O que as telas usam do leitor: avisar (com bipe de erro), `leu` (bipe de certo, e some o erro anterior) e `daTela`, que recebe os códigos enquanto a tela estiver aberta */
export interface Leitor { avisar: (texto: string) => void; leu: () => void; daTela: React.MutableRefObject<((c: string) => void) | null> }
export function useLeitor({ daTela }: Leitor, fn: (c: string) => void) {
  const atual = useRef(fn);
  atual.current = fn;
  useEffect(() => {
    daTela.current = (c) => atual.current(c);
    return () => { daTela.current = null; };
  }, [daTela]);
}

/** Leitura pela câmera, onde o navegador tem o leitor nativo (Android) */
const temCamera = 'BarcodeDetector' in window && !!navigator.mediaDevices;
const LerCamera: React.FC<{ onLer: (c: string) => void; onErro: (m: string) => void }> = ({ onLer, onErro }) => {
  const video = useRef<HTMLVideoElement>(null);
  const fns = useRef({ onLer, onErro });
  fns.current = { onLer, onErro };
  useEffect(() => {
    let fluxo: MediaStream | undefined;
    let vivo = true;
    (async () => {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!vivo) return s.getTracks().forEach((t) => t.stop());
      fluxo = s;
      video.current!.srcObject = s;
      await video.current!.play();
      const leitor = new (window as any).BarcodeDetector({ formats: ['qr_code', 'code_128'] });
      while (vivo) {
        const [c] = await leitor.detect(video.current).catch(() => []);
        if (c && vivo) return fns.current.onLer(c.rawValue);
        await new Promise((r) => setTimeout(r, 150));
      }
    })().catch(() => vivo && fns.current.onErro('Não consegui abrir a câmera: confira a permissão no navegador.'));
    return () => {
      vivo = false;
      fluxo?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return <video ref={video} muted playsInline className="w-full max-h-[65vh] rounded-2xl bg-black object-cover" />;
};

/** Para quem não tem leitor: câmera ou digitação, no mesmo lugar */
export const Leitura: React.FC<{ leitor: Leitor; onLer: (c: string) => void }> = ({ leitor, onLer }) => {
  const [modo, setModo] = useState<'camera' | 'digitar' | null>(null);
  const [codigo, setCodigo] = useState('');
  const leu = (c: string) => {
    if (!c.trim()) return;
    setModo(null);
    setCodigo('');
    onLer(c.trim());
  };
  if (modo === 'digitar') return (
    <form className="w-full space-y-3" onSubmit={(ev) => { ev.preventDefault(); leu(codigo); }}>
      <input autoFocus autoComplete="off" maxLength={64} value={codigo} onChange={(ev) => setCodigo(ev.target.value)} onFocus={(ev) => ev.target.select()} aria-label="Código" className="h-20 w-full rounded-2xl border-2 border-stone-500 px-5 text-3xl font-mono" style={{ background: '#1c1917', color: '#fff' }} />
      <div className="flex gap-3"><Botao icone={ArrowLeft} onClick={() => setModo(null)}>Voltar</Botao><Botao submit cor="verde" icone={Check}>Confirmar</Botao></div>
    </form>
  );
  if (modo === 'camera') return (
    <div className="w-full space-y-3">
      <LerCamera onLer={leu} onErro={(m) => { setModo(null); leitor.avisar(m); }} />
      <Botao icone={ArrowLeft} onClick={() => setModo(null)}>Voltar</Botao>
    </div>
  );
  return (
    <div className="flex flex-wrap gap-3">
      {temCamera && <Botao icone={Camera} onClick={() => setModo('camera')}>Ler com a câmera</Botao>}
      <Botao icone={Keyboard} onClick={() => setModo('digitar')}>Digitar o código</Botao>
    </div>
  );
};

/** Teclado de números na tela. Quantidade com vírgula e até 4 casas; `segredo` = PIN */
export const Teclado: React.FC<{ onOk: (v: string) => void; onVoltar: () => void; segredo?: boolean; valor?: string; tudo?: number; unidade?: string }> = ({ onOk, onVoltar, segredo, valor = '', tudo = 0, unidade }) => {
  const [v, setV] = useState(valor);
  const certo = segredo ? /^\d{0,6}$/ : /^\d{0,9}(,\d{0,4})?$/;
  const poe = (c: string) => setV((x) => {
    const n = c === ',' && !x ? '0,' : x + c;
    return certo.test(n) ? n : x;
  });
  const tecla = 'h-18 rounded-2xl bg-stone-800 text-4xl font-bold active:bg-stone-600 cursor-pointer flex items-center justify-center disabled:opacity-30';
  return (
    <div className="mx-auto max-w-md space-y-3">
      <output className="flex h-18 items-center justify-end rounded-2xl border-2 border-stone-500 bg-stone-900 px-5 text-5xl font-bold tabular-nums">{segredo ? '•'.repeat(v.length) : v || '0'}{unidade && <span className="ml-3 text-2xl text-stone-300">{unidade}</span>}</output>
      {tudo > 0 && <div className="grid"><Botao onClick={() => setV(String(tudo).replace('.', ','))}>Tudo ({qtd(tudo)})</Botao></div>}
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => <button key={n} type="button" className={tecla} onClick={() => poe(n)}>{n}</button>)}
        <button type="button" className={tecla} disabled={segredo} aria-label="vírgula" onClick={() => poe(',')}>,</button>
        <button type="button" className={tecla} onClick={() => poe('0')}>0</button>
        <button type="button" className={tecla} aria-label="apagar" onClick={() => setV((x) => x.slice(0, -1))}><Delete className="w-9 h-9" /></button>
      </div>
      <div className="grid grid-cols-2 gap-3"><Botao icone={ArrowLeft} onClick={onVoltar}>Voltar</Botao><Botao cor="verde" icone={Check} onClick={() => onOk(v)}>OK</Botao></div>
    </div>
  );
};
