import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { code128, drawingSVG, qrcode } from 'bwip-js/browser';
import type { Registro } from '@/components/Cadastro';
import { api } from '@/lib/api';

/** Peças comuns das páginas de impressão: A4 ou etiqueta pelo navegador (Imprimir ou Ctrl+P, que também salvam em PDF), sem o menu do app */

const svg = (s: string) => s.replace('<svg ', '<svg preserveAspectRatio="none" style="display:block;width:100%;height:100%" ');

/** O QR leva só o código. data-codigo = o que saiu no papel, para contar a impressão. A margem branca de 4 módulos é do padrão */
export const Qr: React.FC<{ codigo: string | null; mm: number }> = ({ codigo, mm }) => {
  const s = useMemo(() => (codigo ? svg(qrcode({ bcid: 'qrcode', text: codigo, eclevel: 'M', paddingwidth: 4, paddingheight: 4, scale: 1 } as any, drawingSVG())) : ''), [codigo]);
  return codigo ? <div data-codigo={codigo} className="shrink-0 bg-white" style={{ width: `${mm}mm`, height: `${mm}mm` }} dangerouslySetInnerHTML={{ __html: s }} /> : null;
};

/** Code 128 com o mesmo texto, para leitor laser; 10 módulos brancos de cada lado */
export const Barras: React.FC<{ codigo: string | null; largura: number; altura: number; texto?: string }> = ({ codigo, largura, altura, texto = 'text-[8px]' }) => {
  const s = useMemo(() => (codigo ? svg(code128({ bcid: 'code128', text: codigo, height: 10, paddingwidth: 10, scale: 1 } as any, drawingSVG())) : ''), [codigo]);
  return codigo ? (
    <div className="shrink-0 text-center">
      <div data-codigo={codigo} className="bg-white" style={{ width: `${largura}mm`, height: `${altura}mm` }} dangerouslySetInnerHTML={{ __html: s }} />
      <div className={`font-mono leading-tight ${texto}`}>{codigo}</div>
    </div>
  ) : null;
};

/** Lê os dados da ordem do endereço e conta a impressão quando o navegador abre a janela de imprimir */
export function useOrdem(titulo: string) {
  const { id } = useParams();
  const [d, setD] = useState<any>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api(`/api/ops/${id}/impressao`).then(setD, (e) => setErro(e.message));
  }, [id]);
  useEffect(() => {
    if (!d) return;
    document.title = `${titulo} ${d.op.numero}`;
    // ponytail: conta ao abrir a janela de imprimir, mesmo que se desista nela (o navegador não diz); serve para saber que já saiu
    const contar = () => void api('/api/impressoes', 'POST', { codigos: [...new Set([...document.querySelectorAll<HTMLElement>('[data-codigo]')].map((e) => e.dataset.codigo))] }).catch(() => {});
    window.addEventListener('beforeprint', contar);
    return () => window.removeEventListener('beforeprint', contar);
  }, [d, titulo]);
  return { id, d, erro };
}

/** Moldura da página: barra de opções (só na tela) e o papel. `aba` só nas páginas da ordem; `pagina` = CSS do @page */
export const Papel: React.FC<{ id?: string; aba?: 'folhas' | 'etiquetas'; pagina: string; erro: string; carregando: boolean; vazio?: string; opcoes?: React.ReactNode; children?: React.ReactNode }> = ({ id, aba, pagina, erro, carregando, vazio, opcoes, children }) => {
  const navegar = useNavigate();
  if (erro) return <p className="p-8 text-sm text-rose-600">{erro}</p>;
  if (carregando) return <p className="p-8 text-sm text-stone-500">Carregando…</p>;
  const botao = (nome: string, k: typeof aba, para: string) => (
    <button type="button" role="tab" aria-selected={aba === k} onClick={() => navegar(para, { replace: true })} className={`h-9 px-3 text-xs font-semibold cursor-pointer ${aba === k ? 'bg-blue-600 text-white' : 'hover:bg-stone-100 dark:hover:bg-stone-800'}`}>{nome}</button>
  );
  return (
    <div className="min-h-screen bg-stone-200 dark:bg-stone-950 print:!bg-white">
      <style>{`${pagina} @media print { html, body { background: #fff !important } }`}</style>
      <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100 border-b border-stone-300 dark:border-stone-700 px-4 py-2 text-sm">
        {aba && <div role="tablist" className="flex rounded-lg overflow-hidden border border-stone-300 dark:border-stone-700">{botao('Folhas A4', 'folhas', `/imprimir-op/${id}`)}{botao('Etiquetas', 'etiquetas', `/etiquetas-op/${id}`)}</div>}
        {opcoes}
        <button type="button" disabled={!!vazio} onClick={() => window.print()} className="h-9 flex items-center gap-2 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer disabled:opacity-40 disabled:cursor-default">
          <Printer className="w-4 h-4" /> Imprimir / salvar PDF
        </button>
      </div>
      {vazio ? <p className="p-8 text-center text-sm text-stone-600 dark:text-stone-300">{vazio}</p> : <div className="text-black [&_*]:border-black">{children}</div>}
    </div>
  );
};

export const nomeDe = (r: Registro) => (r.variante ? `${r.produto} — ${r.variante}` : String(r.produto));

/** Anexos marcados para imprimir: imagem sai no papel; PDF e outros viram link */
export const Anexos: React.FC<{ l: Registro[] }> = ({ l }) => (
  <>{l.map((a) => {
    const imagem = /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(a.url);
    return imagem
      ? <figure key={a.id} className="mt-2 break-inside-avoid"><img src={a.url} alt={a.descricao ?? ''} className="max-w-full max-h-[150mm] object-contain" /><figcaption className="text-[9px]">{a.descricao}</figcaption></figure>
      : <p key={a.id} className="mt-1">Anexo para imprimir à parte: <a href={a.url} target="_blank" rel="noreferrer" className="underline">{a.descricao || a.url}</a></p>;
  })}</>
);
