import { Cadastro, Opcoes, semOpcao, Texto } from '@/components/Cadastro';
import { Campo, INPUT_CLASS } from '@/components/FormCrm';
import { useContexto } from '@/lib/contexto';

const TIPOS = { interna: 'Interna', externa: 'Externa (terceiro)' };

/** Operações padrão do grupo (pcp_operacoes) */
export default function OperacoesPage() {
  const { perfis } = useContexto();
  return (
    <Cadastro
      id="operacoes"
      nome="Operação"
      permissao="pcp.engenharia.editar"
      novo={{ codigo: '', descricao: '', tipo: 'interna', instrucoes: '' }}
      vazio="Nenhuma operação padrão cadastrada."
      aviso="some da escolha nos roteiros novos, e os que já a usam continuam com ela."
      colunas={() => [
        { key: 'codigo', label: 'Código', largura: 120 },
        { key: 'descricao', label: 'Descrição', largura: 320 },
        { key: 'tipo', label: 'Tipo', largura: 140, render: (r) => TIPOS[r.tipo as keyof typeof TIPOS] },
        { key: 'instrucoes', label: 'Instruções', largura: 320 },
      ]}
      campos={(f, muda) => (
        <>
          <Campo rotulo="Código"><Texto foco obrigatorio max={20} valor={f.codigo} onMuda={(codigo) => muda({ codigo })} /></Campo>
          <Campo rotulo="Descrição" span={2}><Texto obrigatorio max={80} valor={f.descricao} onMuda={(descricao) => muda({ descricao })} /></Campo>
          <Campo rotulo="Tipo"><Opcoes valor={f.tipo} onMuda={(tipo) => muda({ tipo })} opcoes={semOpcao(TIPOS, 'externa', perfis.usa_terceiros, f.tipo)} /></Campo>
          <Campo rotulo="Instruções" span={4} dica="Sugeridas ao usar a operação num roteiro">
            <textarea rows={6} maxLength={10000} value={f.instrucoes ?? ''} onChange={(e) => muda({ instrucoes: e.target.value })} className={INPUT_CLASS} />
          </Campo>
        </>
      )}
    />
  );
}
