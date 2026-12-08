import { useState } from 'react';
import { CopyCheck, Plus, Trash2, X } from 'lucide-react';
import { Cadastro, Opcoes, Texto, type Registro } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateField } from '@/components/DateField';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { dataBr, hojeIso, qtd } from '@/lib/api';
import { DIAS, horasPorDia, type Turno } from '@/lib/calendario';

const EXCECOES = { feriado: 'Feriado', parada: 'Parada', hora_extra: 'Hora extra' };
const NOVO = {
  nome: '', padrao: 0, excecoes: [],
  turnos: [2, 3, 4, 5, 6].map((dia_semana) => ({ dia_semana, turno: 1, hora_inicio: '08:00', hora_fim: '17:48', intervalo_min: 60 })),
};
const BOTAO = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const TH = 'px-2 py-1.5 text-center font-semibold text-stone-500 dark:text-stone-400 border-b border-stone-200 dark:border-stone-800';
const TD = 'px-2 py-1.5 border-b border-stone-100 dark:border-stone-800';
const BOTAO_X = 'p-1 rounded text-stone-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed';

/** Grade 7 dias × turnos: célula em branco = não trabalha */
const Turnos: React.FC<{ turnos: Turno[]; onMuda: (t: Turno[]) => void }> = ({ turnos, onMuda }) => {
  const [extras, setExtras] = useState(1);
  const [pergunta, setPergunta] = useState<{ mensagem: string; confirmar: string; fazer: () => void } | null>(null);
  const colunas = Math.max(extras, ...turnos.map((t) => t.turno));
  const horas = horasPorDia(turnos.filter((t) => t.hora_inicio && t.hora_fim));
  const outros = (dia: number, turno: number) => turnos.filter((t) => t.dia_semana !== dia || t.turno !== turno);

  const mudar = (dia: number, turno: number, parte: Partial<Turno>) => {
    const t = { dia_semana: dia, turno, hora_inicio: '', hora_fim: '', intervalo_min: 0, ...turnos.find((x) => x.dia_semana === dia && x.turno === turno), ...parte };
    onMuda(t.hora_inicio || t.hora_fim ? [...outros(dia, turno), t] : outros(dia, turno));
  };
  const copiarSegunda = () => {
    const segunda = turnos.filter((t) => t.dia_semana === 2);
    const copiar = () => onMuda([...turnos.filter((t) => t.dia_semana <= 2 || t.dia_semana === 7), ...[3, 4, 5, 6].flatMap((dia_semana) => segunda.map((t) => ({ ...t, dia_semana })))]);
    if (turnos.some((t) => t.dia_semana > 2 && t.dia_semana < 7)) setPergunta({ mensagem: 'Os turnos de terça a sexta serão trocados pelos da segunda. Só vale depois de Salvar.', confirmar: 'Copiar', fazer: copiar });
    else copiar();
  };

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
        <table className="w-full text-xs">
          <thead className="bg-stone-50 dark:bg-stone-950">
            <tr>
              <th className={TH}>Dia</th>
              {Array.from({ length: colunas }, (_, i) => <th key={i} className={TH}>Turno {i + 1}: início, fim e intervalo (min)</th>)}
              <th className={TH}>Horas</th>
            </tr>
          </thead>
          <tbody>
            {DIAS.map((nome, i) => (
              <tr key={nome}>
                <td className={`${TD} font-semibold text-stone-600 dark:text-stone-300`}>{nome}</td>
                {Array.from({ length: colunas }, (_, n) => {
                  const [dia, turno] = [i + 1, n + 1];
                  const t = turnos.find((x) => x.dia_semana === dia && x.turno === turno);
                  return (
                    <td key={turno} className={TD}>
                      <div className="flex items-center justify-center gap-1.5">
                        <input type="time" aria-label={`${nome}, turno ${turno}, início`} value={t?.hora_inicio ?? ''} onChange={(e) => mudar(dia, turno, { hora_inicio: e.target.value })} className={`${INPUT_CLASS} !w-24`} />
                        <input type="time" aria-label={`${nome}, turno ${turno}, fim`} value={t?.hora_fim ?? ''} onChange={(e) => mudar(dia, turno, { hora_fim: e.target.value })} className={`${INPUT_CLASS} !w-24`} />
                        <NumberField disabled={!t} value={t ? t.intervalo_min : ''} onChange={(v) => mudar(dia, turno, { intervalo_min: v })} className={`${INPUT_CLASS} !w-16 text-right`} />
                        <button type="button" disabled={!t} title="Limpar o turno deste dia" className={BOTAO_X}
                          onClick={() => setPergunta({ mensagem: `Limpar o turno ${turno} de ${nome.toLowerCase()}? Só vale depois de Salvar.`, confirmar: 'Limpar', fazer: () => onMuda(outros(dia, turno)) })}>
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  );
                })}
                <td className={`${TD} text-right tabular-nums`}>{horas[i] ? qtd(horas[i].toFixed(2)) : '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={colunas + 1} className="px-2 py-1.5 text-right font-semibold text-stone-500 dark:text-stone-400">Total da semana</td>
              <td className="px-2 py-1.5 text-right font-bold tabular-nums">{qtd(horas.reduce((a, b) => a + b, 0).toFixed(2))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copiarSegunda} className={BOTAO}><CopyCheck className="w-3.5 h-3.5" /> Copiar segunda para terça a sexta</button>
        <button type="button" disabled={colunas >= 9} onClick={() => setExtras(colunas + 1)} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Mais um turno</button>
      </div>
      {pergunta && <ConfirmDialog titulo="Turnos" mensagem={pergunta.mensagem} confirmar={pergunta.confirmar} onConfirmar={() => (pergunta.fazer(), setPergunta(null))} onCancelar={() => setPergunta(null)} />}
    </div>
  );
};

/** Exceções por data: feriado, parada e hora extra */
const Excecoes: React.FC<{ excecoes: Registro[]; onMuda: (x: Registro[]) => void }> = ({ excecoes, onMuda }) => {
  const [remover, setRemover] = useState<number | null>(null);
  const mudar = (i: number, parte: Registro) => onMuda(excecoes.map((x, n) => (n === i ? { ...x, ...parte } : x)));
  return (
    <div className="space-y-2">
      {excecoes.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800">
          <table className="w-full text-xs">
            <thead className="bg-stone-50 dark:bg-stone-950">
              <tr><th className={TH}>Data</th><th className={TH}>Tipo</th><th className={TH}>Horas</th><th className={TH}>Descrição</th><th className={TH} /></tr>
            </thead>
            <tbody>
              {excecoes.map((x, i) => (
                <tr key={i}>
                  <td className={`${TD} w-40`}><DateField required value={x.data ?? ''} onChange={(data) => mudar(i, { data })} /></td>
                  <td className={`${TD} w-36`}><Opcoes valor={x.tipo} onMuda={(tipo) => mudar(i, { tipo, ...(tipo === 'feriado' ? { horas: null } : {}) })} opcoes={EXCECOES} /></td>
                  <td className={`${TD} w-28`}>
                    <NumberField scale={2} disabled={x.tipo === 'feriado'} required={x.tipo === 'hora_extra'} value={x.horas} placeholder={x.tipo === 'hora_extra' ? '' : 'dia inteiro'} onChange={(horas) => mudar(i, { horas })} className={`${INPUT_CLASS} text-right`} />
                  </td>
                  <td className={TD}><Texto max={80} valor={x.descricao} onMuda={(descricao) => mudar(i, { descricao })} /></td>
                  <td className={`${TD} w-10 text-center`}><button type="button" title="Remover a exceção" onClick={() => setRemover(i)} className={BOTAO_X}><Trash2 className="w-3.5 h-3.5" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" onClick={() => onMuda([...excecoes, { data: '', tipo: 'feriado', horas: null, descricao: '' }])} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Adicionar exceção</button>
      {remover !== null && (
        <ConfirmDialog
          titulo="Remover exceção"
          mensagem={`Remover ${EXCECOES[excecoes[remover].tipo as keyof typeof EXCECOES].toLowerCase()}${excecoes[remover].data ? ` de ${dataBr(excecoes[remover].data)}` : ''}? Só vale depois de Salvar.`}
          confirmar="Remover"
          onConfirmar={() => (onMuda(excecoes.filter((_, n) => n !== remover)), setRemover(null))}
          onCancelar={() => setRemover(null)}
        />
      )}
    </div>
  );
};

/** Calendários da filial: turnos da semana e exceções (pcp_calendarios) */
export default function CalendariosPage() {
  const proxima = (r: Registro) => {
    const x = r.excecoes.find((e: Registro) => e.data >= hojeIso());
    return x ? `${dataBr(x.data)} ${x.descricao || EXCECOES[x.tipo as keyof typeof EXCECOES]}` : '';
  };
  return (
    <Cadastro
      id="calendarios"
      nome="Calendário"
      permissao="pcp.config"
      novo={NOVO}
      vazio="Nenhum calendário cadastrado. O primeiro já fica como padrão da filial."
      aviso="some da escolha nos centros de trabalho."
      colunas={() => [
        { key: 'nome', label: 'Nome', largura: 260 },
        { key: 'padrao', label: 'Padrão', alinhar: 'centro', largura: 80, render: (r) => (Number(r.padrao) ? 'Sim' : 'Não') },
        { key: 'dias', label: 'Dias por semana', alinhar: 'numero', largura: 120, render: (r) => horasPorDia(r.turnos).filter(Boolean).length },
        { key: 'horas', label: 'Horas por semana', alinhar: 'numero', largura: 130, render: (r) => qtd(horasPorDia(r.turnos).reduce((a, b) => a + b, 0).toFixed(2)) },
        { key: 'proxima', label: 'Próxima exceção', largura: 240, render: proxima },
      ]}
      campos={(f, muda) => (
        <>
          <Campo rotulo="Nome" span={2}><Texto foco obrigatorio max={60} valor={f.nome} onMuda={(nome) => muda({ nome })} /></Campo>
          <Campo rotulo="Padrão da filial" dica="Vale para os centros sem calendário próprio">
            <Toggle checked={!!Number(f.padrao)} onChange={(padrao) => muda({ padrao })} />
          </Campo>
          <Campo rotulo="Turnos" span={4} dica="Fim menor que o início = o turno vira o dia. Dia em branco = não trabalha.">
            <Turnos turnos={f.turnos} onMuda={(turnos) => muda({ turnos })} />
          </Campo>
          <Campo rotulo="Exceções" span={4} dica="Feriado vale para o dia inteiro; parada tira as horas informadas (em branco, o dia inteiro); hora extra soma.">
            <Excecoes excecoes={f.excecoes} onMuda={(excecoes) => muda({ excecoes })} />
          </Campo>
        </>
      )}
    />
  );
}
