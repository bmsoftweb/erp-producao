import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Cadastro, Escolha, Opcoes, semOpcao, Texto, type Registro } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { moeda } from '@/lib/api';
import { useContexto } from '@/lib/contexto';

const PAPEIS: Record<string, string> = { operador: 'Operador', lider: 'Líder', almoxarife: 'Almoxarife', inspetor: 'Inspetor' };

/** PIN do terminal: só entra, nunca volta do servidor; em branco mantém o gravado */
const Pin: React.FC<{ valor: string; temPin: boolean; onMuda: (p: Registro) => void }> = ({ valor, temPin, onMuda }) => {
  const [remover, setRemover] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <input
        type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} pattern="\d{4,6}" value={valor} placeholder={temPin ? 'gravado' : ''}
        onFocus={(e) => e.target.select()} onChange={(e) => onMuda({ pin: e.target.value.replace(/\D/g, '') })} className={INPUT_CLASS}
      />
      {temPin && <button type="button" onClick={() => setRemover(true)} className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0 disabled:opacity-40">Remover</button>}
      {remover && (
        <ConfirmDialog
          titulo="Remover PIN" mensagem="O operador passa a se identificar só pelo crachá. Só vale depois de Salvar." confirmar="Remover"
          onConfirmar={() => (onMuda({ pin: '', remover_pin: true, tem_pin: 0 }), setRemover(false))} onCancelar={() => setRemover(false)}
        />
      )}
    </div>
  );
};

/** Operadores da filial e os centros em que apontam (pcp_operadores, pcp_operador_centros) */
export default function OperadoresPage() {
  const { perfis } = useContexto();
  return (
    <Cadastro
      id="operadores"
      nome="Operador"
      permissao="pcp.config"
      novo={{ nome: '', matricula: '', cracha: '', papel: 'operador', departamento_id: null, usuario_id: null, custo_hora: null, centros: [] }}
      apoio={['departamentos', 'centros', 'usuarios']}
      vazio="Nenhum operador cadastrado."
      aviso="não aponta mais, e os apontamentos que fez continuam no nome dele."
      barraExtra={() => (
        <button type="button" onClick={() => window.open('/imprimir-crachas', '_blank')} className="h-9 flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold cursor-pointer border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800">
          <Printer className="w-3.5 h-3.5" /> Imprimir crachás
        </button>
      )}
      colunas={({ apoio }) => [
        { key: 'nome', label: 'Nome', largura: 240 },
        { key: 'cracha', label: 'Crachá', largura: 120 },
        { key: 'matricula', label: 'Matrícula', largura: 100 },
        { key: 'papel', label: 'Papel', largura: 110, render: (r) => PAPEIS[r.papel] },
        { key: 'departamento', label: 'Departamento', largura: 160 },
        { key: 'centros', label: 'Centros', largura: 220, render: (r) => apoio.centros.filter((c) => r.centros.includes(c.id)).map((c) => c.codigo).join(', ') },
        { key: 'usuario', label: 'Usuário do ERP', largura: 130 },
        { key: 'tem_pin', label: 'PIN', largura: 60, alinhar: 'centro', render: (r) => (Number(r.tem_pin) ? 'Sim' : 'Não') },
        ...(perfis.usa_custos ? [{ key: 'custo_hora', label: 'Custo-hora', alinhar: 'numero' as const, largura: 100, render: (r: Registro) => (r.custo_hora == null ? '' : moeda(r.custo_hora)) }] : []),
      ]}
      campos={(f, muda, { apoio }) => {
        const centros = apoio.centros.filter((c) => Number(c.ativo) || f.centros.includes(c.id));
        return (
          <>
            <Campo rotulo="Nome" span={2}><Texto foco obrigatorio max={80} valor={f.nome} onMuda={(nome) => muda({ nome })} /></Campo>
            <Campo rotulo="Crachá" dica="Código lido no terminal"><Texto obrigatorio max={40} valor={f.cracha} onMuda={(cracha) => muda({ cracha })} /></Campo>
            <Campo rotulo="PIN" dica="Opcional, de 4 a 6 números"><Pin valor={f.pin ?? ''} temPin={!!Number(f.tem_pin)} onMuda={muda} /></Campo>
            <Campo rotulo="Matrícula"><Texto max={20} valor={f.matricula} onMuda={(matricula) => muda({ matricula })} /></Campo>
            <Campo rotulo="Papel"><Opcoes valor={f.papel} onMuda={(papel) => muda({ papel })} opcoes={semOpcao(PAPEIS, 'inspetor', perfis.usa_qualidade, f.papel)} /></Campo>
            <Campo rotulo="Departamento"><Escolha valor={f.departamento_id} onMuda={(departamento_id) => muda({ departamento_id })} vazio="— nenhum —" opcoes={apoio.departamentos} /></Campo>
            <Campo rotulo="Usuário do ERP" dica="Só se ele também entra no sistema">
              <Escolha valor={f.usuario_id} onMuda={(usuario_id) => muda({ usuario_id })} vazio="— nenhum —" opcoes={apoio.usuarios} rotulo={(u) => `${u.nome} (${u.login})`} />
            </Campo>
            {perfis.usa_custos && (
              <Campo rotulo="Custo-hora" dica="Em branco vale o do centro de trabalho"><NumberField scale={2} value={f.custo_hora} onChange={(custo_hora) => muda({ custo_hora })} className={INPUT_CLASS} /></Campo>
            )}
            <Campo rotulo="Centros em que pode apontar" span={4} dica="Sem nenhum marcado, aponta em todos. A célula ou linha vale para as máquinas dentro dela">
              {centros.length ? (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 py-1">
                  {centros.map((c) => (
                    <Toggle key={c.id} size="sm" label={`${c.codigo} — ${c.nome}`} checked={f.centros.includes(c.id)}
                      onChange={(v) => muda({ centros: v ? [...f.centros, c.id] : f.centros.filter((x: number) => x !== c.id) })} />
                  ))}
                </div>
              ) : <p className="text-xs text-stone-500 dark:text-stone-400">Nenhum centro de trabalho cadastrado.</p>}
            </Campo>
          </>
        );
      }}
    />
  );
}
