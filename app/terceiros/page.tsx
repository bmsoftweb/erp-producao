import { useCallback, useEffect, useState } from 'react';
import { Ban, Eye, PackageCheck, Undo2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS } from '@/components/FormCrm';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { api, dataBr, moeda, qtd } from '@/lib/api';
import { useContexto } from '@/lib/contexto';
import { Detalhe, SITUACOES } from './Detalhe';
import { DetalheRecebimento, SITUACOES_CLIENTE } from './DetalheRecebimento';
import { Devolucao } from './Devolucao';
import { FINALIDADES, Nova } from './Nova';
import { Recebimento } from './Recebimento';
import { Retorno } from './Retorno';

const COR: Record<string, string> = {
  enviada: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  aberta: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  retorno_parcial: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  retornada: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  cancelada: 'bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500',
};
const COM_TERCEIRO = ['enviada', 'retorno_parcial'];
const CONOSCO = ['aberta', 'retorno_parcial'];
type Tela = 'nova' | 'detalhe' | 'retorno' | 'recebimento' | 'detalhe_cli' | 'devolucao';
const previsao = (r: Registro) => <span title={Number(r.atrasada) ? 'Atrasada' : undefined} className={Number(r.atrasada) ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}>{dataBr(r.previsao_retorno)}</span>;

/** Remessas a terceiros da filial, o material de clientes em nosso poder e o saldo dos dois lados */
export default function TerceirosPage() {
  const { pode, perfis } = useContexto();
  const podeMexer = pode('pcp.terceiros');
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [recebidos, setRecebidos] = useState<Registro[]>([]);
  const [saldo, setSaldo] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [ver, setVer] = useState('abertas');
  const [tela, setTela] = useState<{ nome: Tela; id?: number } | null>(null);
  const [cancelar, setCancelar] = useState<Registro | null>(null);
  const [cancelarCli, setCancelarCli] = useState<Registro | null>(null);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');

  const recarregar = useCallback(async () => {
    try {
      const [l, s, x] = await Promise.all([api('/api/remessas'), api('/api/remessas/saldo'), api('/api/recebimentos')]);
      setLinhas(l);
      setRecebidos(x);
      setSaldo(s);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  useRefreshDaTela(recarregar);

  const voltar = () => (setTela(null), void recarregar());
  if (tela?.nome === 'nova') return <Nova onVoltar={voltar} onPronta={(n) => (setAviso(`Remessa ${n} enviada. A nota fiscal dela ainda não sai por aqui.`), voltar())} />;
  if (tela?.nome === 'detalhe') return <Detalhe id={tela.id!} onVoltar={voltar} />;
  if (tela?.nome === 'recebimento') return <Recebimento onVoltar={voltar} onPronto={(n) => (setAviso(`Recebimento ${n} lançado. O material fica fora do estoque e já pode ser escolhido na liberação das ordens do cliente.`), voltar())} />;
  if (tela?.nome === 'detalhe_cli') return <DetalheRecebimento id={tela.id!} onVoltar={voltar} />;
  if (tela?.nome === 'devolucao') return <Devolucao id={tela.id!} onVoltar={voltar} onPronto={(x) => (setAviso(x.status === 'retornada' ? 'Tudo devolvido ao cliente.' : 'Devolução lançada; parte continua conosco. A nota fiscal ainda não sai por aqui.'), voltar())} />;
  if (tela?.nome === 'retorno') return <Retorno id={tela.id!} onVoltar={voltar} onPronto={(x) => (setAviso([x.status === 'retornada' ? 'Remessa retornada por inteiro.' : 'Retorno lançado; parte continua com o terceiro.', x.aviso].filter(Boolean).join('\n')), voltar())} />;

  // O aviso da ação anterior não volta a aparecer depois da outra tela
  const ir = (nome: Tela, id?: number) => (setAviso(''), setTela({ nome, id }));
  const abrir = (id: number) => ir('detalhe', id);
  const clientes = ver.startsWith('cli');
  const abrirSaldo = (i: Registro) => ir(i.direcao === 'envio' ? 'detalhe' : 'detalhe_cli', i.remessa_id);
  const comum = {
    className: 'flex-1',
    carregando,
    onNovo: podeMexer && perfis.usa_terceiros ? () => ir(clientes ? 'recebimento' : 'nova') : undefined,
    rotuloNovo: clientes ? 'Novo recebimento' : 'Nova remessa',
    barraExtra: (
      <select aria-label="Mostrar" value={ver} onChange={(e) => setVer(e.target.value)} className={INPUT_CLASS} style={{ width: 230 }}>
        <option value="abertas">Remessas em aberto</option>
        <option value="atrasadas">Remessas atrasadas</option>
        <option value="retornada">Remessas retornadas</option>
        <option value="cancelada">Remessas canceladas</option>
        <option value="">Todas as remessas</option>
        <option value="cli_abertos">Material de clientes conosco</option>
        <option value="cli_atrasados">Material de clientes atrasado</option>
        <option value="cli_todos">Todos os recebimentos de clientes</option>
        <option value="saldo">Saldo com terceiros e de clientes</option>
      </select>
    ),
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {!perfis.usa_terceiros && <p className="px-4 pt-3 text-xs text-amber-700 dark:text-amber-400">O perfil Terceiros está desligado nesta filial: ligue em Configurações para enviar.</p>}
      {ver === 'saldo' ? (
        <ListaCrm {...comum} key="saldo" id="remessas_saldo" linhas={saldo} chave={(i) => i.id!} onEditar={(i) => abrirSaldo(i)} vazio="Nada com terceiros nem de clientes."
          colunas={[
            { key: 'direcao', label: 'Lado', largura: 120, render: (i) => (i.direcao === 'envio' ? 'Nosso, com ele' : 'Do cliente, conosco') },
            { key: 'pessoa', label: 'Terceiro ou cliente', largura: 200 },
            { key: 'numero', label: 'Documento', alinhar: 'numero', largura: 90 },
            { key: 'op', label: 'OP', alinhar: 'numero', largura: 60 },
            { key: 'sku', label: 'Código', largura: 100 },
            { key: 'produto', label: 'Item', largura: 210, render: (i) => `${i.produto}${i.variante ? ` — ${i.variante}` : ''}` },
            { key: 'numero_lote', label: 'Lote', largura: 110, render: (i) => (i.numero_lote === '0' ? '' : i.numero_lote ?? 'Em produção') },
            { key: 'saldo', label: 'Saldo', alinhar: 'numero', largura: 100, render: (i) => `${qtd(i.saldo)} ${i.unidade}` },
            { key: 'valor', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (i) => moeda(i.valor) },
            { key: 'data_envio', label: 'Desde', alinhar: 'centro', largura: 100, render: (i) => dataBr(i.data_envio) },
            { key: 'dias', label: 'Dias', alinhar: 'numero', largura: 60 },
            { key: 'previsao_retorno', label: 'Previsão', alinhar: 'centro', largura: 100, render: previsao },
          ]}
          acoes={(i) => <BotaoAcao icone={Eye} titulo="Consultar" descricao="Itens e retornos do documento" onClick={() => abrirSaldo(i)} />} />
      ) : clientes ? (
        <ListaCrm {...comum} key="recebimentos" id="recebimentos" chave={(r) => r.id!} onEditar={(r) => ir('detalhe_cli', r.id!)} vazio="Nenhum recebimento de cliente nesta situação."
          linhas={recebidos.filter((l) => (ver === 'cli_abertos' ? CONOSCO.includes(l.status) : ver === 'cli_atrasados' ? Number(l.atrasada) : true))}
          colunas={[
            { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
            { key: 'status', label: 'Situação', alinhar: 'centro', largura: 140, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES_CLIENTE[r.status]}</span> },
            { key: 'pessoa', label: 'Cliente', largura: 230 },
            { key: 'data_envio', label: 'Recebido em', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_envio) },
            { key: 'previsao_retorno', label: 'Devolver até', alinhar: 'centro', largura: 100, render: previsao },
            { key: 'nfe_chave_terceiro', label: 'NF do cliente', alinhar: 'numero', largura: 100, render: (r) => (r.nfe_chave_terceiro ? Number(r.nfe_chave_terceiro.slice(25, 34)) : '') },
            { key: 'finalidade', label: 'Finalidade', largura: 120, render: (r) => FINALIDADES[r.finalidade] },
            { key: 'valor_total', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (r) => moeda(r.valor_total) },
            { key: 'usuario', label: 'Lançado por', largura: 130 },
          ]}
          acoes={(r) => (
            <>
              <BotaoAcao icone={Eye} titulo="Consultar" descricao="Material, ordens, produto pronto e devoluções" onClick={() => ir('detalhe_cli', r.id!)} />
              {podeMexer && CONOSCO.includes(r.status) ? <BotaoAcao icone={Undo2} titulo="Devolver" descricao="Devolve ao cliente o produto pronto e o material que sobrou" tom="verde" onClick={() => ir('devolucao', r.id)} /> : <Vazio icone={Undo2} titulo="Devolver" />}
              {podeMexer && r.status === 'aberta' ? <BotaoAcao icone={Ban} titulo="Cancelar" descricao="Só se nenhuma ordem usou o material (pede confirmação)" tom="perigo" onClick={() => setCancelarCli(r)} /> : <Vazio icone={Ban} titulo="Cancelar" />}
            </>
          )} />
      ) : (
        <ListaCrm {...comum} key="remessas" id="remessas" chave={(r) => r.id!} onEditar={(r) => abrir(r.id!)} vazio="Nenhuma remessa nesta situação."
          linhas={linhas.filter((l) => (ver === 'abertas' ? COM_TERCEIRO.includes(l.status) : ver === 'atrasadas' ? Number(l.atrasada) : !ver || l.status === ver))}
          colunas={[
            { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
            { key: 'status', label: 'Situação', alinhar: 'centro', largura: 130, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${COR[r.status]}`}>{SITUACOES[r.status]}</span> },
            { key: 'pessoa', label: 'Terceiro', largura: 210 },
            { key: 'data_envio', label: 'Enviada em', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_envio) },
            { key: 'previsao_retorno', label: 'Previsão', alinhar: 'centro', largura: 100, render: previsao },
            { key: 'op', label: 'OP', alinhar: 'numero', largura: 60 },
            { key: 'operacao', label: 'Operação', largura: 150 },
            { key: 'produto', label: 'Produto da ordem', largura: 200 },
            { key: 'finalidade', label: 'Finalidade', largura: 120, render: (r) => FINALIDADES[r.finalidade] },
            { key: 'valor_total', label: 'Valor (R$)', alinhar: 'numero', largura: 100, render: (r) => moeda(r.valor_total) },
            { key: 'usuario', label: 'Enviada por', largura: 130 },
          ]}
          acoes={(r) => (
            <>
              <BotaoAcao icone={Eye} titulo="Consultar" descricao="Itens, retornos e estorno" onClick={() => abrir(r.id!)} />
              {podeMexer && COM_TERCEIRO.includes(r.status) ? <BotaoAcao icone={PackageCheck} titulo="Receber" descricao="Lança o retorno, total ou parcial" tom="verde" onClick={() => ir('retorno', r.id)} /> : <Vazio icone={PackageCheck} titulo="Receber" />}
              {podeMexer && r.status === 'enviada' ? <BotaoAcao icone={Ban} titulo="Cancelar" descricao="O material volta para onde estava (pede confirmação)" tom="perigo" onClick={() => setCancelar(r)} /> : <Vazio icone={Ban} titulo="Cancelar" />}
            </>
          )} />
      )}
      {cancelar && (
        <ConfirmDialog titulo={`Cancelar a remessa ${cancelar.numero}`} mensagem={`O material volta para a localização de onde saiu${cancelar.op ? ` e a operação da OP ${cancelar.op} deixa de constar no terceiro` : ''}.`} confirmar="Cancelar a remessa" desistir="Voltar" onCancelar={() => setCancelar(null)}
          onConfirmar={async () => {
            await api(`/api/remessas/${cancelar.id}/cancelar`, 'POST', {});
            setCancelar(null);
            await recarregar();
          }} />
      )}
      {cancelarCli && (
        <ConfirmDialog titulo={`Cancelar o recebimento ${cancelarCli.numero}`} mensagem="O material deixa de constar como do cliente conosco." confirmar="Cancelar o recebimento" desistir="Voltar" onCancelar={() => setCancelarCli(null)}
          onConfirmar={async () => {
            await api(`/api/recebimentos/${cancelarCli.id}/cancelar`, 'POST', {});
            setCancelarCli(null);
            await recarregar();
          }} />
      )}
      {aviso && <AvisoErro tom="sucesso" mensagem={aviso} onFechar={() => setAviso('')} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
