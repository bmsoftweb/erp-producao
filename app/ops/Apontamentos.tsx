import React, { useEffect, useState } from 'react';
import { Clock, RotateCcw } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { Escolha, Opcoes, type Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, hojeIso, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { horas } from '@/lib/ops';
import { comVariante } from './partes';

const TIPOS: Record<string, string> = { producao: 'Produção', setup: 'Setup', parada: 'Parada', retrabalho: 'Retrabalho' };
const hora = (v?: string | null) => (v ? `${dataBr(v)} ${v.slice(11, 16)}` : '');
/** Campo de data e hora (aaaa-mm-ddThh:mm) → servidor (aaaa-mm-dd hh:mm) */
const paraApi = (v: string) => v.slice(0, 16).replace('T', ' ');
const agora = () => `${hojeIso()}T${new Date().toTimeString().slice(0, 5)}`;

const Linha: React.FC<{ rotulo: string; children: React.ReactNode }> = ({ rotulo, children }) => <div><div className={LABEL_CLASS}>{rotulo}</div><div className="mt-1">{children}</div></div>;

interface Props { linhas: Registro[]; operacoes: Registro[]; ofs: Registro[]; variantes: Registro[]; motivos: Registro[]; aberta: boolean; concluida: boolean; onMudou: () => Promise<void> }

/** O que foi apontado no terminal e no escritório. Aqui se lança o que faltou, fecha o que alguém esqueceu aberto e estorna */
export const Apontamentos: React.FC<Props> = ({ linhas, operacoes, ofs, variantes, motivos, aberta, concluida, onMudou }) => {
  const { pode } = useContexto();
  const [novo, setNovo] = useState<Registro | null>(null);
  const [acima, setAcima] = useState('');
  const [aviso, setAviso] = useState('');
  const [operadores, setOperadores] = useState<Registro[]>([]);
  const [fechar, setFechar] = useState<{ r: Registro; fim: string } | null>(null);
  const [estornar, setEstornar] = useState<{ r: Registro; motivo: number | null } | null>(null);
  const abrindo = !!novo;
  useEffect(() => {
    if (abrindo) api('/api/operadores').then(setOperadores, () => setOperadores([]));
  }, [abrindo]);

  const riscada = (r: Registro, v: React.ReactNode) => <span className={Number(r.estornado) ? 'line-through text-stone-400 dark:text-stone-500' : ''}>{v}</span>;
  const podeApontar = aberta && pode('pcp.apontar');
  const muda = (p: Registro) => {
    setAcima('');
    setNovo((n) => n && { ...n, ...p });
  };
  const doTipo = (tipo: string) => motivos.filter((m) => m.tipo === tipo);
  const operacao = operacoes.find((o) => o.id === novo?.of_operacao_id);
  const comGrade = variantes.length > 0 && !!operacao && !!Number(operacao.com_grade);
  const produz = novo?.tipo_tempo === 'producao';

  return (
    <>
      <ListaCrm id="op_apontamentos" linhas={linhas} chave={(r) => r.id!} buscar={false} paginar={false} className="max-h-[60vh]" vazio="Nenhum apontamento nesta ordem."
        onNovo={podeApontar ? () => { setAcima(''); setNovo({ of_operacao_id: null, operador_id: null, tipo_tempo: 'producao', inicio: agora(), fim: agora(), boa: 0, refugo: 0 }); } : undefined} rotuloNovo="Lançar"
        colunas={[
          { key: 'of_sequencia', label: 'OF', alinhar: 'numero', largura: 50 },
          { key: 'operacao', label: 'Operação', largura: 210, render: (r) => `${r.sequencia} ${r.operacao}` },
          { key: 'centro', label: 'Centro', largura: 90 },
          { key: 'operador', label: 'Operador', largura: 150 },
          { key: 'tipo_tempo', label: 'Tipo', largura: 150, render: (r) => `${TIPOS[r.tipo_tempo]}${Number(r.estornado) ? ' (estornado)' : !r.fim ? ' (em andamento)' : ''}` },
          ...(variantes.length ? [{ key: 'variante', label: 'Variante', largura: 130, render: (r: Registro) => r.variante ?? '' }] : []),
          { key: 'quantidade_boa', label: 'Boas', alinhar: 'numero', largura: 80, render: (r) => riscada(r, qtd(r.quantidade_boa)) },
          { key: 'quantidade_refugo', label: 'Refugo', alinhar: 'numero', largura: 80, render: (r) => riscada(r, qtd(r.quantidade_refugo)) },
          { key: 'inicio', label: 'Início', alinhar: 'centro', largura: 145, render: (r) => hora(r.inicio) },
          { key: 'fim', label: 'Fim', alinhar: 'centro', largura: 145, render: (r) => hora(r.fim) },
          { key: 'minutos', label: 'Tempo', alinhar: 'numero', largura: 70, render: (r) => riscada(r, horas(r.minutos)) },
          { key: 'motivo', label: 'Motivo', largura: 150 },
          { key: 'por', label: 'Por', largura: 150, render: (r) => `${r.por ?? ''}${Number(r.retroativo) ? ' (fora do prazo)' : ''}` },
          { key: 'observacao', label: 'Observação', largura: 180 },
        ]}
        acoes={(r) => (
          <>
            {podeApontar && !r.fim && !Number(r.estornado)
              ? <BotaoAcao icone={Clock} titulo="Fechar" descricao="Encerra o que ficou aberto por esquecimento, na hora que você informar" onClick={() => setFechar({ r, fim: agora() })} />
              : <Vazio icone={Clock} titulo="Fechar" />}
            {(aberta || concluida) && pode('pcp.estornar') && r.fim && !Number(r.estornado)
              ? <BotaoAcao icone={RotateCcw} titulo="Estornar" descricao="Tira o tempo e a quantidade, e desfaz a baixa e a entrada que vieram dele (pede o motivo)" tom="perigo" onClick={() => setEstornar({ r, motivo: null })} />
              : <Vazio icone={RotateCcw} titulo="Estornar" />}
          </>
        )} />

      {novo && (
        <ConfirmDialog tom="normal" titulo="Lançar apontamento" confirmar={acima ? 'Gravar mesmo assim' : 'Gravar'} onCancelar={() => setNovo(null)}
          mensagem={acima ? <span className="font-semibold text-amber-700 dark:text-amber-400">{acima}</span> : 'Para o que não foi apontado no terminal.'}
          onConfirmar={async () => {
            try {
              setAviso((await api('/api/apontamentos', 'POST', { ...novo, inicio: paraApi(novo.inicio), fim: paraApi(novo.fim), variante_id: comGrade ? novo.variante_id : null, acima: !!acima })).aviso);
            } catch (e: any) {
              if (e.codigo === 'acima') setAcima(e.message);
              throw e;
            }
            setNovo(null);
            await onMudou();
          }}>
          <div className="space-y-3">
            <Linha rotulo="Operação"><Escolha obrigatorio valor={novo.of_operacao_id} onMuda={(of_operacao_id) => muda({ of_operacao_id, variante_id: null })} vazio="Escolha…" opcoes={operacoes.filter((o) => !['concluida', 'cancelada'].includes(o.status))} rotulo={(o) => `OF ${ofs.find((f) => f.id === o.of_id)?.sequencia} • ${o.sequencia} ${o.descricao}`} /></Linha>
            <div className="grid grid-cols-2 gap-3">
              <Linha rotulo="Operador"><Escolha obrigatorio={operacao?.tipo !== 'externa'} valor={novo.operador_id} onMuda={(operador_id) => muda({ operador_id })} vazio={operacao?.tipo === 'externa' ? '— nenhum —' : 'Escolha…'} opcoes={operadores} /></Linha>
              <Linha rotulo="Tipo"><Opcoes valor={novo.tipo_tempo} onMuda={(tipo_tempo) => muda({ tipo_tempo, motivo_id: null, encerrar: false })} opcoes={TIPOS} /></Linha>
            </div>
            <Linha rotulo="Início"><DateField withTime required value={novo.inicio} onChange={(inicio) => muda({ inicio })} /></Linha>
            <Linha rotulo="Fim"><DateField withTime required value={novo.fim} onChange={(fim) => muda({ fim })} /></Linha>
            {produz && comGrade && <Linha rotulo="Variante"><Escolha obrigatorio valor={novo.variante_id} onMuda={(variante_id) => muda({ variante_id })} vazio="Escolha…" opcoes={variantes} /></Linha>}
            {produz && (
              <div className="grid grid-cols-2 gap-3">
                <Linha rotulo="Boas"><NumberField scale={4} value={novo.boa} onChange={(boa) => muda({ boa })} className={INPUT_CLASS} /></Linha>
                <Linha rotulo="Refugo"><NumberField scale={4} value={novo.refugo} onChange={(refugo) => muda({ refugo })} className={INPUT_CLASS} /></Linha>
              </div>
            )}
            {(novo.tipo_tempo === 'parada' || (produz && Number(novo.refugo) > 0)) && (
              <Linha rotulo={produz ? 'Motivo do refugo' : 'Motivo da parada'}><Escolha obrigatorio valor={novo.motivo_id} onMuda={(motivo_id) => muda({ motivo_id })} vazio="Escolha…" opcoes={doTipo(produz ? 'refugo' : 'parada')} rotulo={(m) => m.descricao} /></Linha>
            )}
            <Linha rotulo="Observação"><input maxLength={255} value={novo.observacao ?? ''} onFocus={(e) => e.target.select()} onChange={(e) => muda({ observacao: e.target.value })} className={INPUT_CLASS} /></Linha>
            {produz && <Toggle size="sm" label="Terminar a operação com o que tem" checked={!!novo.encerrar} onChange={(encerrar) => muda({ encerrar })} />}
          </div>
        </ConfirmDialog>
      )}

      {fechar && (
        <ConfirmDialog tom="normal" titulo="Fechar apontamento" confirmar="Fechar" onCancelar={() => setFechar(null)}
          mensagem={`${fechar.r.operador ?? 'Sem operador'} começou em ${hora(fechar.r.inicio)} e não concluiu. Fecha só o tempo: se houve produção, lance a quantidade depois.`}
          onConfirmar={async () => {
            await api(`/api/apontamentos/${fechar.r.id}/fechar`, 'POST', { fim: paraApi(fechar.fim) });
            setFechar(null);
            await onMudou();
          }}>
          <Linha rotulo="Parou em"><DateField withTime required value={fechar.fim} onChange={(fim) => setFechar({ ...fechar, fim })} /></Linha>
        </ConfirmDialog>
      )}

      {estornar && (
        <ConfirmDialog titulo="Estornar apontamento" confirmar="Estornar" desistir="Voltar" onCancelar={() => setEstornar(null)}
          mensagem={`${estornar.r.sequencia} ${estornar.r.operacao}${estornar.r.variante ? ` (${comVariante(estornar.r)})` : ''}: saem ${horas(estornar.r.minutos)} h, ${qtd(estornar.r.quantidade_boa)} boas e ${qtd(estornar.r.quantidade_refugo)} de refugo. O material baixado e o produto que entrou por ele voltam atrás no estoque${concluida ? ', e a ordem reabre' : ''}. O registro continua na lista, riscado.`}
          onConfirmar={async () => {
            await api(`/api/apontamentos/${estornar.r.id}/estornar`, 'POST', { motivo_id: estornar.motivo });
            setEstornar(null);
            await onMudou();
          }}>
          <Linha rotulo="Motivo"><Escolha obrigatorio valor={estornar.motivo} onMuda={(motivo) => setEstornar({ ...estornar, motivo })} vazio="Escolha…" opcoes={doTipo('estorno')} rotulo={(m) => m.descricao} /></Linha>
          {!doTipo('estorno').some((m) => Number(m.ativo)) && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Cadastre antes um motivo do tipo Estorno, em Fábrica › Motivos.</p>}
        </ConfirmDialog>
      )}
      {aviso && <AvisoErro tom={/não entrou|sem baixar|só conclui/.test(aviso) ? 'alerta' : 'sucesso'} mensagem={aviso} onFechar={() => setAviso('')} />}
    </>
  );
};
