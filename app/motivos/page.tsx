import { useState } from 'react';
import { ListPlus } from 'lucide-react';
import { Cadastro, Opcoes, semOpcao, Texto, type Tela } from '@/components/Cadastro';
import { Campo } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Toggle } from '@/components/Toggle';
import { api } from '@/lib/api';
import { useContexto } from '@/lib/contexto';

const TIPOS: Record<string, string> = { refugo: 'Refugo', parada: 'Parada', retrabalho: 'Retrabalho', nao_conformidade: 'Não conformidade', estorno: 'Estorno', consumo: 'Consumo' };

/** Motivos do grupo por tipo (pcp_motivos) */
export default function MotivosPage() {
  const { perfis } = useContexto();
  const [sugerir, setSugerir] = useState(false);

  const sugeridos = (t: Tela) =>
    t.podeEditar && !t.linhas.length ? (
      <>
        <button type="button" onClick={() => setSugerir(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer whitespace-nowrap">
          <ListPlus className="w-3.5 h-3.5" /> Carregar motivos sugeridos
        </button>
        {sugerir && (
          <ConfirmDialog
            titulo="Carregar motivos sugeridos"
            mensagem="Inclui 3 motivos de refugo (dimensão fora, defeito de material, erro de operação) e 4 de parada (setup, falta de material, manutenção, almoço). Depois você pode alterar e excluir à vontade."
            confirmar="Carregar"
            tom="normal"
            onConfirmar={async () => {
              await api('/api/motivos/sugeridos', 'POST');
              setSugerir(false);
              await t.recarregar();
            }}
            onCancelar={() => setSugerir(false)}
          />
        )}
      </>
    ) : null;

  return (
    <Cadastro
      id="motivos"
      nome="Motivo"
      permissao="pcp.config"
      novo={{ tipo: 'refugo', codigo: '', descricao: '', gera_rnc: 0, planejada: 0 }}
      vazio="Nenhum motivo cadastrado."
      aviso="some da escolha nos apontamentos novos, e os que já o usam continuam com ele."
      barraExtra={sugeridos}
      colunas={() => [
        { key: 'tipo', label: 'Tipo', largura: 150, render: (r) => TIPOS[r.tipo] },
        { key: 'codigo', label: 'Código', largura: 90 },
        { key: 'descricao', label: 'Descrição', largura: 320 },
        { key: 'planejada', label: 'Parada planejada', alinhar: 'centro', largura: 130, render: (r) => (r.tipo !== 'parada' ? '' : Number(r.planejada) ? 'Sim' : 'Não') },
        ...(perfis.usa_qualidade ? [{ key: 'gera_rnc', label: 'Gera RNC', alinhar: 'centro' as const, largura: 90, render: (r: any) => (Number(r.gera_rnc) ? 'Sim' : 'Não') }] : []),
      ]}
      campos={(f, muda) => (
        <>
          <Campo rotulo="Tipo"><Opcoes valor={f.tipo} onMuda={(tipo) => muda({ tipo })} opcoes={semOpcao(TIPOS, 'nao_conformidade', perfis.usa_qualidade, f.tipo)} /></Campo>
          <Campo rotulo="Código"><Texto foco obrigatorio max={10} valor={f.codigo} onMuda={(codigo) => muda({ codigo })} /></Campo>
          <Campo rotulo="Descrição" span={2}><Texto obrigatorio max={80} valor={f.descricao} onMuda={(descricao) => muda({ descricao })} /></Campo>
          {f.tipo === 'parada' && (
            <Campo rotulo="Parada planejada" dica="Prevista na rotina (setup, almoço): não conta como perda de disponibilidade">
              <Toggle checked={!!Number(f.planejada)} onChange={(planejada) => muda({ planejada })} />
            </Campo>
          )}
          {perfis.usa_qualidade && (
            <Campo rotulo="Gera RNC" dica="Abre um registro de não conformidade ao ser apontado">
              <Toggle checked={!!Number(f.gera_rnc)} onChange={(gera_rnc) => muda({ gera_rnc })} />
            </Campo>
          )}
        </>
      )}
    />
  );
}
