import React, { useEffect, useState } from 'react';
import { Loader2, Rocket, TriangleAlert } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { DateField } from '@/components/DateField';
import { Campo, GradeCampos, INPUT_CLASS, ResumoRegistro, SecaoCrm, TelaCheia } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { BAIXAS } from '@/lib/itens';
import { horas } from '@/lib/ops';
import { comVariante, CustoPadrao, Grade } from './partes';

/** Conferência antes de liberar: o que será gerado, o que falta no estoque e as ordens dos subconjuntos */
export const Liberacao: React.FC<{ op: Registro; onVoltar: () => void; onLiberada: () => void }> = ({ op, onVoltar, onLiberada }) => {
  const { perfis } = useContexto();
  const [d, setD] = useState<any>(null);
  const [filhas, setFilhas] = useState<Registro[]>([]);
  const [validade, setValidade] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api(`/api/ops/${op.id}/liberacao`).then((x) => (setD(x), setFilhas(x.filhas))).catch((e) => setErro(e.message));
  }, [op.id]);

  if (!d) return <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <AvisoErro mensagem={erro} onFechar={onVoltar} /> : <Loader2 className="w-6 h-6 animate-spin" />}</div>;

  const faltam = d.materiais.filter((m: any) => m.baixa !== 'nao_baixa' && m.livre < m.quantidade - 1e-6).length;
  const liberar = async () => {
    setSalvando(true);
    try {
      await api(`/api/ops/${op.id}/liberar`, 'POST', { versao: d.versao, validade, filhas: filhas.map(({ produto_id, variante_id, quantidade }) => ({ produto_id, variante_id, quantidade })) });
      onLiberada();
    } catch (e: any) {
      setErro(e.message);
      setSalvando(false);
    }
  };
  const c = d.custos;

  return (
    <>
      <TelaCheia larga rodape={`Liberação da OP ${op.numero} • ficha revisão ${d.revisao}`} onVoltar={onVoltar} rotuloVoltar="Voltar" salvando={salvando} onSubmit={d.erros.length ? undefined : liberar} rotuloPrincipal="Liberar a ordem" iconePrincipal={<Rocket className="w-4 h-4" />}>
        <ResumoRegistro titulo={`Liberar a OP ${op.numero} • ${qtd(op.quantidade_planejada)} ${op.unidade}`} nome={comVariante(op as Registro)} sku={op.sku} descricao="Depois de liberada, a ordem segue com esta revisão mesmo que a ficha mude." />
        {d.erros.length > 0 && (
          <div className="flex gap-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 p-3 text-xs">
            <TriangleAlert className="w-4 h-4 shrink-0" />
            <div><b>Corrija antes de liberar:</b><ul className="list-disc pl-4 mt-1 space-y-0.5">{d.erros.map((e: string) => <li key={e}>{e}</li>)}</ul></div>
          </div>
        )}
        {d.controla_lote && (
          <GradeCampos><Campo rotulo="Validade do lote" dica="O lote do acabado é criado com o número da ordem"><DateField value={validade} onChange={setValidade} /></Campo></GradeCampos>
        )}
        {filhas.length > 0 && (
          <SecaoCrm titulo="Subconjuntos feitos para estoque">
            <p className="text-xs text-stone-500 mb-2">Cada quantidade abaixo vira uma ordem planejada, filha desta. Zero = usa só o que há no estoque.</p>
            <table className="w-full max-w-4xl text-xs">
              <thead><tr className="text-left text-stone-500 border-b border-stone-200 dark:border-stone-800">
                <th className="py-2 font-semibold">Produto</th><th className="py-2 px-3 font-semibold text-right">Necessário</th><th className="py-2 px-3 font-semibold text-right">Livre no estoque</th><th className="py-2 font-semibold w-40">Produzir</th>
              </tr></thead>
              <tbody>
                {filhas.map((f, i) => (
                  <tr key={`${f.produto_id}|${f.variante_id}`} className="border-b border-stone-100 dark:border-stone-800/60">
                    <td className="py-1.5">{f.sku} — {comVariante(f)}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{qtd(f.necessario)} {f.unidade}</td>
                    <td className="py-1.5 px-3 text-right tabular-nums">{qtd(f.livre)}</td>
                    <td className="py-1.5"><NumberField scale={4} value={f.quantidade} onChange={(quantidade) => setFilhas(filhas.map((x, j) => (j === i ? { ...x, quantidade } : x)))} className={INPUT_CLASS} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SecaoCrm>
        )}
        <SecaoCrm titulo={`Ordens de fabricação (${d.ofs.length})`}>
          <Grade id="op_previa_ofs" linhas={d.ofs} chave="sequencia" vazio="Nenhuma OF." colunas={[
            { key: 'sequencia', label: 'OF', alinhar: 'numero', largura: 60 },
            { key: 'sku', label: 'Código', largura: 120 },
            { key: 'produto', label: 'Produto', largura: 300, render: (r) => <span style={{ paddingLeft: r.nivel * 14 }}>{comVariante(r)}</span> },
            { key: 'departamento', label: 'Setor', largura: 150 },
            { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 110, render: (r) => `${qtd(r.quantidade)} ${r.unidade}` },
            { key: 'operacoes', label: 'Operações', alinhar: 'numero', largura: 90 },
            { key: 'minutos', label: 'Horas previstas', alinhar: 'numero', largura: 120, render: (r) => horas(r.minutos) },
          ]} />
        </SecaoCrm>
        <SecaoCrm titulo={`Materiais (${d.materiais.length})${faltam ? ` • ${faltam} sem saldo suficiente` : ''}`}>
          <Grade id="op_previa_materiais" linhas={d.materiais} chave="chave" vazio="A ficha não tem materiais." colunas={[
            { key: 'sku', label: 'Código', largura: 120 },
            { key: 'produto', label: 'Material', largura: 300, render: comVariante },
            { key: 'baixa', label: 'Baixa', largura: 130, render: (r) => BAIXAS[r.baixa] },
            { key: 'quantidade', label: 'Necessário', alinhar: 'numero', largura: 120, render: (r) => `${qtd(r.quantidade)} ${r.unidade}` },
            { key: 'livre', label: 'Livre no estoque', alinhar: 'numero', largura: 120, render: (r) => (r.baixa === 'nao_baixa' ? '' : qtd(r.livre)) },
            { key: 'falta', label: 'Falta', alinhar: 'numero', largura: 100, render: (r) => (r.baixa !== 'nao_baixa' && r.livre < r.quantidade - 1e-6 ? <span className="font-semibold text-rose-600 dark:text-rose-400">{qtd(r.quantidade - Math.max(0, r.livre))}</span> : '') },
          ]} />
        </SecaoCrm>
        {perfis.usa_custos && (
          <SecaoCrm titulo="Custo padrão">
            <CustoPadrao quantidade={Number(op.quantidade_planejada)} unidade={op.unidade}
              valores={['material', 'mao_obra', 'maquina', 'ggf', 'terceiros', 'credito_subproduto'].map((e) => ({ elemento: e, valor: c[e], horas: ['mao_obra', 'maquina', 'ggf'].includes(e) ? c.horas : null }))} />
          </SecaoCrm>
        )}
      </TelaCheia>
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};
