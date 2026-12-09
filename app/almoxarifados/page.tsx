import { Cadastro, Escolha, Opcoes, semOpcao } from '@/components/Cadastro';
import { Campo } from '@/components/FormCrm';
import { Toggle } from '@/components/Toggle';
import { useContexto } from '@/lib/contexto';

const PAPEIS: Record<string, string> = {
  materia_prima: 'Matéria-prima', insumo: 'Insumos', embalagem: 'Embalagens', semiacabado: 'Semiacabados', acabado: 'Acabados', wip: 'Em processo', terceiros: 'Em poder de terceiros', refugo: 'Refugo', quarentena: 'Quarentena',
};
/** Mesma regra do servidor: o tipo da localização tem de servir ao papel */
const serve = (papel: string, tipo: string) => (papel === 'terceiros' ? tipo === 'terceiros' : papel === 'refugo' ? tipo !== 'terceiros' : tipo !== 'terceiros' && tipo !== 'virtual');

/** Papel das localizações do erp-estoque na fábrica (pcp_almoxarifados) */
export default function AlmoxarifadosPage() {
  const { perfis } = useContexto();
  return (
    <Cadastro
      id="almoxarifados"
      nome="Almoxarifado"
      permissao="pcp.config"
      novo={{ localizacao_id: null, papel: 'materia_prima', departamento_id: null, responsavel_id: null, exige_requisicao: 1 }}
      apoio={['localizacoes', 'departamentos', 'usuarios']}
      vazio="Nenhum almoxarifado. Escolha as localizações do estoque que guardam matéria-prima, insumos e acabados."
      aviso="não recebe mais requisições. A localização e o saldo dela continuam no estoque."
      colunas={() => [
        { key: 'codigo', label: 'Localização', largura: 120 },
        { key: 'nome', label: 'Nome', largura: 240 },
        { key: 'papel', label: 'Papel', largura: 150, render: (r) => PAPEIS[r.papel] },
        { key: 'departamento', label: 'Setor atendido', largura: 160, render: (r) => r.departamento ?? 'Todos' },
        { key: 'responsavel', label: 'Responsável', largura: 180 },
        { key: 'exige_requisicao', label: 'Exige requisição', alinhar: 'centro', largura: 130, render: (r) => (Number(r.exige_requisicao) ? 'Sim' : 'Não') },
      ]}
      campos={(f, muda, { apoio }) => (
        <>
          <Campo rotulo="Papel"><Opcoes valor={f.papel} onMuda={(papel) => muda({ papel, localizacao_id: serve(papel, apoio.localizacoes.find((l) => l.id === f.localizacao_id)?.tipo) ? f.localizacao_id : null })} opcoes={semOpcao(PAPEIS, 'terceiros', perfis.usa_terceiros, f.papel)} /></Campo>
          <Campo rotulo="Localização" span={2} dica="Do erp-estoque; as localizações de dentro dela vão junto">
            <Escolha obrigatorio valor={f.localizacao_id} onMuda={(localizacao_id) => muda({ localizacao_id })} vazio="Escolha…" opcoes={apoio.localizacoes.filter((l) => serve(f.papel, l.tipo))} rotulo={(l) => `${l.codigo}${l.descricao ? ` — ${l.descricao}` : ''}`} />
          </Campo>
          <Campo rotulo="Setor atendido"><Escolha valor={f.departamento_id} onMuda={(departamento_id) => muda({ departamento_id })} vazio="Todos" opcoes={apoio.departamentos} /></Campo>
          <Campo rotulo="Responsável"><Escolha valor={f.responsavel_id} onMuda={(responsavel_id) => muda({ responsavel_id })} vazio="— nenhum —" opcoes={apoio.usuarios} /></Campo>
          <Campo rotulo="Exige requisição" dica="Desligado, o material sai direto na baixa automática"><Toggle checked={!!Number(f.exige_requisicao)} onChange={(v) => muda({ exige_requisicao: v ? 1 : 0 })} /></Campo>
        </>
      )}
    />
  );
}
