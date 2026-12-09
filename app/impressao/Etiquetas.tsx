import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Registro } from '@/components/Cadastro';
import { INPUT_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { dataBr, qtd } from '@/lib/api';
import { q4 } from '@/lib/estoque';
import { repartir } from '@/lib/producao';
import { Barras, Papel, Qr, useOrdem } from './partes';

/** Rolo: uma etiqueta por página do tamanho dela. A4: 21 por folha (63,5 × 38,1 mm, margens 15,1 e 7,2 mm, 2,5 mm entre colunas) */
const MODELOS = {
  r100: { nome: 'Rolo 100 × 50 mm', l: 100, a: 50, qr: 29, barra: [80, 11], fonte: 'text-[10px]', forte: 'text-[14px]' },
  r60: { nome: 'Rolo 60 × 40 mm', l: 60, a: 40, qr: 18, barra: [54, 9], fonte: 'text-[7.5px]', forte: 'text-[10px]' },
  a4: { nome: 'Folha A4, 21 etiquetas', l: 63.5, a: 38.1, qr: 17, barra: [54, 8], fonte: 'text-[7.5px]', forte: 'text-[10px]' },
} as const;
type Modelo = keyof typeof MODELOS;
const CHAVE = 'producao_etiqueta';
const MAXIMO = 1000;

/** Etiquetas do produto da ordem, com o código do lote ou, sem lote, o da OP; ou uma por número de série, com o código dela */
export default function Etiquetas() {
  const { id, d, erro } = useOrdem('Etiquetas da OP');
  // O modelo depende da impressora deste computador: fica guardado nele, não no usuário
  const [modelo, setModelo] = useState<Modelo>(() => { const m = localStorage.getItem(CHAVE) as Modelo; return m in MODELOS ? m : 'r100'; });
  const [porEtiqueta, setPorEtiqueta] = useState<any>(1);
  const [porSerie, setPorSerie] = useState(useSearchParams()[0].has('series'));
  const [soNovas, setSoNovas] = useState(true);
  /** Quantidade digitada por variante; sem digitar, a produzida ou, antes da primeira entrada, a planejada */
  const [quantidades, setQuantidades] = useState<Record<string, any>>({});
  if (!d) return <Papel aba="etiquetas" pagina="" erro={erro} carregando />;

  const op = d.op;
  const m = MODELOS[modelo];
  const algumaPronta = Number(op.quantidade_produzida) > 0;
  const quantidade = (l: Registro) => quantidades[l.variante_id ?? 0] ?? (algumaPronta ? l.quantidade_produzida : l.quantidade_planejada);
  const cada = Number(porEtiqueta) || 0;
  const series: Registro[] = porSerie ? d.series.filter((s: any) => !soNovas || !Number(s.impressoes)) : [];
  const n = porSerie ? series.length : cada ? d.linhas.reduce((t: number, l: Registro) => t + Math.ceil(q4((Number(quantidade(l)) || 0) / cada)), 0) : 0;
  const vazio = porSerie && !d.series.length ? 'A ordem ainda não tem números de série: gere na aba Séries dela.' : porSerie && !n ? 'Todas as etiquetas de série já saíram. Para repetir, desligue "Só as que não saíram".' : !porSerie && !cada ? 'Informe quantas unidades vão em cada etiqueta.' : !n ? 'Informe a quantidade.' : n > MAXIMO ? `São ${qtd(n)} etiquetas, e o limite é ${qtd(MAXIMO)} por vez${porSerie ? '.' : ': aumente as unidades por etiqueta ou diminua a quantidade.'}` : undefined;
  const etiquetas: { l: Registro; q: number; s?: Registro }[] = vazio ? [] : porSerie ? series.map((s) => ({ s, q: 1, l: d.linhas.find((l: Registro) => (l.variante_id ?? null) === (s.variante_id ?? null)) ?? d.linhas[0] })) : d.linhas.flatMap((l: Registro) => repartir(Number(quantidade(l)) || 0, cada).map((q) => ({ l, q })));

  const etiqueta = ({ l, q, s }: { l: Registro; q: number; s?: Registro }, i: number) => {
    const codigo = s?.codigo ?? l.lote?.codigo ?? op.codigo;
    return (
      <div key={i} className={`bg-white overflow-hidden flex flex-col justify-between leading-tight ${m.fonte} ${modelo === 'a4' ? '' : 'mx-auto my-3 print:m-0 shadow print:shadow-none break-after-page last:break-after-auto'}`} style={{ width: `${m.l}mm`, height: `${m.a}mm`, padding: '2mm' }}>
        <div className="flex gap-[1.5mm] min-h-0">
          <Qr codigo={codigo} mm={m.qr} />
          <div className="min-w-0 flex-1">
            <p className={`font-bold ${m.forte} truncate`}>{op.sku}</p>
            <p className="font-bold line-clamp-2">{op.produto}</p>
            {l.variante && <p className="font-bold truncate">{l.variante}</p>}
            <p>OP {op.numero}{l.lote ? ` • Lote ${l.lote.numero_lote}` : ''}</p>
            {l.lote && <p>{[l.lote.data_fabricacao && `Fab. ${dataBr(l.lote.data_fabricacao)}`, l.lote.data_validade && `Val. ${dataBr(l.lote.data_validade)}`].filter(Boolean).join(' • ')}</p>}
            <p className={`font-bold ${m.forte}`}>{s ? `Série ${s.numero_serie}` : `${qtd(q)} ${op.unidade}`}</p>
          </div>
        </div>
        <div className="flex justify-center"><Barras codigo={codigo} largura={m.barra[0]} altura={m.barra[1]} texto={m.fonte} /></div>
      </div>
    );
  };
  const folhas = Array.from({ length: Math.ceil(etiquetas.length / 21) }, (_, i) => etiquetas.slice(i * 21, i * 21 + 21));
  const campo = (rotulo: string, valor: any, muda: (v: string) => void) => (
    <label key={rotulo} className="flex items-center gap-2 text-xs"><span className="max-w-40 truncate" title={rotulo}>{rotulo}</span><span className="w-28"><NumberField scale={4} value={valor} onChange={muda} className={INPUT_CLASS} /></span></label>
  );

  return (
    <Papel id={id} aba="etiquetas" pagina={modelo === 'a4' ? '@page { size: A4 portrait; margin: 0 }' : `@page { size: ${m.l}mm ${m.a}mm; margin: 0 }`} erro={erro} carregando={false} vazio={vazio} opcoes={
      <>
        <select aria-label="Modelo da etiqueta" value={modelo} onChange={(e) => (setModelo(e.target.value as Modelo), localStorage.setItem(CHAVE, e.target.value))} className={INPUT_CLASS} style={{ width: 200 }}>
          {Object.entries(MODELOS).map(([k, v]) => <option key={k} value={k}>{v.nome}</option>)}
        </select>
        {(d.series.length > 0 || porSerie) && <Toggle size="sm" label="Uma por número de série" checked={porSerie} onChange={setPorSerie} />}
        {porSerie && <Toggle size="sm" label="Só as que não saíram" checked={soNovas} onChange={setSoNovas} />}
        {!porSerie && d.linhas.map((l: Registro) => campo(l.variante && d.linhas.length > 1 ? l.variante : `Quantidade (${op.unidade})`, quantidade(l), (q) => setQuantidades({ ...quantidades, [l.variante_id ?? 0]: q })))}
        {!porSerie && campo('Por etiqueta', porEtiqueta, setPorEtiqueta)}
        <span className="text-xs tabular-nums">{qtd(n)} etiqueta(s)</span>
      </>
    }>
      {modelo !== 'a4' ? etiquetas.map(etiqueta) : folhas.map((f, i) => (
        <div key={i} className="mx-auto my-6 print:m-0 bg-white shadow print:shadow-none grid content-start break-after-page last:break-after-auto" style={{ width: '210mm', height: '296.5mm', padding: '15.1mm 7.2mm 0', gridTemplateColumns: 'repeat(3, 63.5mm)', columnGap: '2.5mm', gridAutoRows: '38.1mm' }}>{f.map(etiqueta)}</div>
      ))}
    </Papel>
  );
}
