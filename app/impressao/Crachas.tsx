import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Barras, Papel, Qr } from './partes';

interface Cartao { id: number; titulo: string; nome: string; codigo: string }

const MODELOS = {
  // Tamanho de cartão (85,6 × 54 mm), 10 por folha
  crachas: { titulo: 'Crachás', l: 85.6, a: 54, qr: 30, barra: [78, 10], forte: 'text-[15px]', vazio: 'Nenhum operador ativo.' },
  placas: { titulo: 'Placas dos centros', l: 92, a: 88, qr: 52, barra: [84, 12], forte: 'text-[22px]', vazio: 'Nenhum centro de trabalho ativo.' },
} as const;

/** Crachás dos operadores e placas dos centros de trabalho, em A4, com o código que o terminal lê */
export default function Crachas({ tipo }: { tipo: keyof typeof MODELOS }) {
  const m = MODELOS[tipo];
  const [l, setL] = useState<Cartao[] | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    document.title = m.titulo;
    (tipo === 'placas'
      ? api<Cartao[]>('/api/centros/placas', 'POST', {})
      : api<any[]>('/api/operadores').then((x) => x.filter((p) => Number(p.ativo)).map((p) => ({ id: p.id, titulo: p.nome, nome: [p.matricula && `Matrícula ${p.matricula}`, p.departamento].filter(Boolean).join(' • '), codigo: p.cracha })))
    ).then(setL, (e) => setErro(e.message));
  }, [tipo, m.titulo]);

  return (
    <Papel pagina="@page { size: A4; margin: 10mm }" erro={erro} carregando={!l} vazio={l?.length ? undefined : m.vazio}>
      <div className="mx-auto my-4 print:my-0 box-content flex flex-wrap content-start gap-[1mm] bg-white p-[5mm] print:p-0" style={{ width: '190mm' }}>
        {l?.map((x) => (
          <div key={x.id} className="flex flex-col justify-between overflow-hidden border border-dashed p-[3mm] break-inside-avoid" style={{ width: `${m.l}mm`, height: `${m.a}mm` }}>
            <div className={`flex min-h-0 gap-[2mm] ${tipo === 'placas' ? 'flex-col items-center text-center' : ''}`}>
              <Qr codigo={x.codigo} mm={m.qr} />
              <div className="min-w-0">
                <p className={`font-bold leading-tight line-clamp-2 ${m.forte}`}>{x.titulo}</p>
                <p className="text-[11px] line-clamp-2">{x.nome}</p>
              </div>
            </div>
            {/* O Code 128 só aceita letras sem acento; o crachá é digitado no cadastro */}
            {/^[\x20-\x7e]+$/.test(x.codigo) && <div className="flex justify-center"><Barras codigo={x.codigo} largura={m.barra[0]} altura={m.barra[1]} /></div>}
          </div>
        ))}
      </div>
    </Papel>
  );
}
