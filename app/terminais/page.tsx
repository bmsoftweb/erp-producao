import { lazy, Suspense, useState } from 'react';
import { QrCode } from 'lucide-react';
import { Cadastro, Escolha, Texto, type Registro } from '@/components/Cadastro';
import { Campo } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api } from '@/lib/api';

// O gerador de QR só é baixado quando o código aparece
const Qr = lazy(() => import('../impressao/partes').then((m) => ({ default: m.Qr })));

/** Tablets e celulares do chão de fábrica (pcp_dispositivos). Cada um entra em /chao com um código que serve uma vez */
export default function TerminaisPage() {
  const [gerar, setGerar] = useState<{ r: Registro; recarregar: () => Promise<void> } | null>(null);
  const [endereco, setEndereco] = useState('');
  const fechar = () => {
    void gerar?.recarregar();
    setGerar(null);
    setEndereco('');
  };
  return (
    <>
      <Cadastro
        id="dispositivos"
        nome="Terminal"
        permissao="pcp.config"
        novo={{ nome: '', centro_trabalho_id: null }}
        apoio={['centros']}
        vazio="Nenhum terminal cadastrado. Cadastre um para cada tablet ou celular do chão de fábrica."
        aviso="o aparelho para de funcionar na hora."
        colunas={() => [
          { key: 'nome', label: 'Nome', largura: 240 },
          { key: 'centro', label: 'Centro de trabalho', largura: 240 },
          { key: 'ultimo_uso', label: 'Último uso', alinhar: 'centro', largura: 140, render: (r) => r.ultimo_uso ?? 'Não ativado' },
        ]}
        campos={(f, muda, { apoio }) => (
          <>
            <Campo rotulo="Nome" span={2} dica="Onde o aparelho fica, por exemplo Corte 1"><Texto foco obrigatorio max={60} valor={f.nome} onMuda={(nome) => muda({ nome })} /></Campo>
            <Campo rotulo="Centro de trabalho" span={2} dica="Mostra a fila deste centro ao operador"><Escolha valor={f.centro_trabalho_id} onMuda={(centro_trabalho_id) => muda({ centro_trabalho_id })} vazio="— nenhum —" opcoes={apoio.centros.filter((c) => c.tipo !== 'externo')} /></Campo>
          </>
        )}
        acoesExtras={(r, t) => (Number(r.ativo)
          ? <BotaoAcao icone={QrCode} titulo="Ativar aparelho" rotulo="Ativar" descricao="Gera o código para abrir o terminal no tablet" onClick={() => setGerar({ r, recarregar: t.recarregar })} />
          : <Vazio icone={QrCode} titulo="Ativar aparelho" rotulo="Ativar" />)}
      />
      {gerar && !endereco && (
        <ConfirmDialog tom="normal" titulo={`Ativar ${gerar.r.nome}`} confirmar="Gerar código" onCancelar={fechar}
          mensagem={gerar.r.ultimo_uso ? 'O aparelho que usa este terminal hoje é desligado e só volta com o código novo.' : 'O código serve uma vez só, no aparelho que o abrir primeiro.'}
          onConfirmar={async () => setEndereco(`${window.location.origin}/chao#ativar=${(await api(`/api/dispositivos/${gerar.r.id}/codigo`, 'POST', {})).token}`)} />
      )}
      {gerar && endereco && (
        <ConfirmDialog key="codigo" tom="normal" semCancelar titulo={`Ativar ${gerar.r.nome}`} confirmar="Fechar" onConfirmar={fechar} onCancelar={fechar}
          mensagem="Leia com a câmera do tablet ou abra o endereço nele. O código serve uma vez e não aparece de novo.">
          <div className="flex flex-col items-center gap-3">
            <Suspense fallback={<div style={{ height: '60mm' }} />}><Qr codigo={endereco} mm={60} /></Suspense>
            <p className="text-[11px] break-all select-all text-stone-600 dark:text-stone-300">{endereco}</p>
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}
