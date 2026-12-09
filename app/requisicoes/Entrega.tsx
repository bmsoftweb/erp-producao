import React, { useEffect, useState } from 'react';
import { Loader2, PackageCheck } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ResumoRegistro, TelaCheia } from '@/components/FormCrm';
import { comSugestao, LotesDoMaterial } from '@/components/Lotes';
import { api } from '@/lib/api';

/** Entrega da requisição: já vem com o lote que vence antes; o item que exige lote só libera a linha do lote lido */
export const Entrega: React.FC<{ r: Registro; onVoltar: () => void; onPronta: (status: string) => void }> = ({ r, onVoltar, onPronta }) => {
  const [itens, setItens] = useState<Registro[] | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api(`/api/requisicoes/${r.id}/entrega`).then((l: Registro[]) => setItens(l.map((i) => comSugestao(i, Number(i.falta))))).catch((e) => setErro(e.message));
  }, [r.id]);

  const salvar = async () => {
    setSalvando(true);
    try {
      const entregas = itens!.flatMap((i) => i.lotes.filter((l: Registro) => Number(l.quantidade)).map((l: Registro) => ({ item_id: i.id, atendida: i.quantidade_atendida, lote_id: l.lote_id, localizacao_id: l.localizacao_id, lote_lido: l.lote_lido, quantidade: l.quantidade })));
      onPronta((await api(`/api/requisicoes/${r.id}/entregar`, 'POST', { entregas })).status);
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };

  return (
    <>
      <TelaCheia larga rodape={`Entrega da requisição ${r.numero} • baixa o estoque pelo custo médio`} onVoltar={onVoltar} salvando={salvando || !itens} onSubmit={salvar} rotuloPrincipal="Entregar" iconePrincipal={<PackageCheck className="w-4 h-4" />}>
        <ResumoRegistro titulo={`Entregar a requisição ${r.numero}`} nome={r.op ? `OP ${r.op} — ${r.produto}` : `Avulsa — ${r.departamento}`} descricao={[r.almoxarifado ?? 'Sem almoxarifado: mostra o saldo da filial toda', r.departamento && `para ${r.departamento}`, r.centro].filter(Boolean).join(' • ')} />
        {!itens && <Loader2 className="w-5 h-5 animate-spin text-stone-400" />}
        {itens?.map((i, n) => (
          <LotesDoMaterial key={i.id} i={i} verbo="Entregando" coluna="Entregar" semSaldo="Sem saldo disponível no almoxarifado." foco={n === itens.findIndex((x) => x.exige_lote && x.lotes.length)} onErro={setErro}
            onMuda={(lotes) => setItens((l) => l!.map((x) => (x.id === i.id ? { ...x, lotes } : x)))} />
        ))}
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
