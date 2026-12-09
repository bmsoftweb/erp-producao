import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Factory, FileText, LogOut, Package, Pause, Play, QrCode, Users, Wrench } from 'lucide-react';
import type { Registro } from '@/components/Cadastro';
import { dataBr, qtd } from '@/lib/api';
import { ATIVAS, nomeSituacao } from '@/lib/ops';
import { Concluir } from './Concluir';
import { Inspecao } from './Inspecao';
import { Materiais } from './Materiais';
import { Botao, Leitura, nome, Teclado, Titulo, type Leitor } from './partes';
import { Requisicao, SITUACAO } from './Requisicao';
import { Serie } from './Serie';

/** Terminal do chão de fábrica, para tablet ou celular: fora do layout e do login do ERP (server/chao.ts). Uma ação por tela, botões de 64 px para cima */

const OCIOSO = 90_000; // sem tocar na tela, sai do crachá
const OCIOSO_SEPARANDO = 540_000; // quem separa anda entre as prateleiras
type Tela =
  | { t: 'inicio' | 'operacao' | 'parar' | 'turma' | 'concluir' | 'instrucoes' | 'materiais' }
  | { t: 'requisicao'; r: any }
  | { t: 'serie'; s: any }
  | { t: 'inspecao'; d: any }
  | { t: 'pin'; cracha: string; nome: string }
  | { t: 'lista'; titulo: string; linhas: Registro[] };

async function chamar(url: string, corpo?: unknown): Promise<any> {
  // Não usa api(): ela manda para o login do ERP quando a sessão acaba
  const r = await fetch(`/api/chao${url}`, corpo === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }).catch(() => {
    throw new Error('Sem resposta do servidor. Confira a rede e veja se foi gravado antes de repetir.');
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || `Erro ${r.status}`), { codigo: d.codigo });
  return d;
}

let audio: AudioContext | undefined;
/** Bipe agudo = certo; grave e comprido, com vibração = erro */
function bipe(certo: boolean) {
  navigator.vibrate?.(certo ? 60 : [200, 80, 200]);
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    o.frequency.value = certo ? 1200 : 220;
    o.connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + (certo ? 0.1 : 0.5));
  } catch { /* aparelho sem som */ }
}

const relogio = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((x) => String(x).padStart(2, '0')).join(':');
const TEMPOS: Record<string, string> = { setup: 'Setup', producao: 'Produzindo', parada: 'Parado', retrabalho: 'Retrabalho' };

const Cartoes: React.FC<{ linhas: Registro[]; vazio: string; onAbrir: (id: number) => void }> = ({ linhas, vazio, onAbrir }) =>
  linhas.length ? (
    <div className="grid gap-3 lg:grid-cols-2">
      {linhas.map((r) => (
        <button key={r.id} type="button" onClick={() => onAbrir(r.id!)} className="min-h-24 rounded-2xl border-2 border-stone-600 bg-stone-900 p-4 text-left active:bg-stone-700 cursor-pointer">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <b className="text-2xl">OP {r.op} • {r.descricao}</b>
            <span className={r.status === 'em_execucao' ? 'text-lime-300' : r.status === 'pausada' ? 'text-amber-300' : 'text-stone-300'}>{nomeSituacao(r.status)}</span>
          </span>
          <span className="block mt-1">{nome(r)}</span>
          <span className="block mt-1 text-stone-300">
            {qtd(Number(r.quantidade_boa) + Number(r.quantidade_refugo))} de {qtd(r.quantidade_prevista)} {r.unidade}{r.centro ? ` • ${r.centro}` : ''}
            {r.entrega_prevista && <span className={Number(r.atrasada) ? 'text-rose-300 font-bold' : ''}> • entrega {dataBr(r.entrega_prevista)}</span>}
          </span>
        </button>
      ))}
    </div>
  ) : <p className="text-stone-300">{vazio}</p>;

const CartoesInspecao: React.FC<{ linhas: any[]; onAbrir: (id: number) => void }> = ({ linhas, onAbrir }) =>
  linhas.length ? (
    <div className="grid gap-3 lg:grid-cols-2">
      {linhas.map((r) => (
        <button key={r.id} type="button" onClick={() => onAbrir(r.id)} className="min-h-24 rounded-2xl border-2 border-stone-600 bg-stone-900 p-4 text-left active:bg-stone-700 cursor-pointer">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="text-2xl">OP {r.op} • {r.operacao}</b><span className="text-amber-300">Inspeção {r.numero}</span></span>
          <span className="block mt-1">{nome(r)}</span>
          <span className="block mt-1 text-stone-300">Lote de {qtd(r.lote_tamanho)} {r.unidade} • {r.tipo === 'total' ? 'total' : `amostra de ${qtd(r.amostra)}`} • plano {r.plano}{r.centro ? ` • ${r.centro}` : ''}</span>
        </button>
      ))}
    </div>
  ) : <p className="text-stone-300">Nenhuma inspeção pendente.</p>;

const CartoesRequisicao: React.FC<{ linhas: any[]; onAbrir: (id: number) => void }> = ({ linhas, onAbrir }) =>
  linhas.length ? (
    <div className="grid gap-3 lg:grid-cols-2">
      {linhas.map((r) => (
        <button key={r.id} type="button" onClick={() => onAbrir(r.id)} className="min-h-24 rounded-2xl border-2 border-stone-600 bg-stone-900 p-4 text-left active:bg-stone-700 cursor-pointer">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="text-2xl">Requisição {r.numero}</b><span className={r.status === 'aberta' ? 'text-stone-300' : 'text-amber-300'}>{SITUACAO[r.status]}</span></span>
          <span className="block mt-1">{r.op ? `OP ${r.op} — ${r.produto}` : 'Avulsa'}</span>
          <span className="block mt-1 text-stone-300">{[r.almoxarifado, r.departamento, `${r.itens} ${r.itens === 1 ? 'item' : 'itens'}`].filter(Boolean).join(' • ')}{r.data_necessidade && <span className={Number(r.atrasada) ? 'text-rose-300 font-bold' : ''}> • para {dataBr(r.data_necessidade)}</span>}</span>
        </button>
      ))}
    </div>
  ) : <p className="text-stone-300">Nenhuma requisição em aberto.</p>;

export default function Chao() {
  const [e, setE] = useState<any>(null);
  const [semAtivar, setSemAtivar] = useState('');
  const [tela, setTela] = useState<Tela>({ t: 'inicio' });
  const [d, setD] = useState<any>(null);
  const [lidoEm, setLidoEm] = useState(0);
  const [aviso, setAviso] = useState<{ texto: string; certo: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [turma, setTurma] = useState<number[]>([]);
  const [, girar] = useState(0);
  const trava = useRef(false);
  /** Tela que usa o leitor para outra coisa (lote, localização) */
  const leitorDaTela = useRef<((c: string) => void) | null>(null);

  const avisar = (texto: string, certo = false) => (bipe(certo), setAviso({ texto, certo }));
  const leitor: Leitor = { avisar, leu: () => (bipe(true), setAviso(null)), daTela: leitorDaTela };
  const inicio = useCallback(async () => {
    setE(await chamar(''));
    setD(null);
    setTela({ t: 'inicio' });
  }, []);

  /** Uma chamada por vez; trata aparelho desligado e crachá vencido */
  const fazer = useCallback(async (fn: () => Promise<void>) => {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setAviso(null);
    try {
      await fn();
    } catch (x: any) {
      if (x.codigo === 'ativar') setSemAtivar(x.message);
      else {
        avisar(x.message);
        if (x.codigo === 'cracha') await inicio().catch(() => {});
      }
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }, [inicio]);

  const mostrar = (x: any) => (setD(x), setLidoEm(Date.now()), setTela({ t: 'operacao' }));
  const abrir = (id: number) => fazer(async () => mostrar(await chamar(`/operacoes/${id}`)));
  const sair = useCallback(() => fazer(async () => {
    await chamar('/sair', {});
    await inicio();
  }), [fazer, inicio]);

  const ler = (c: string) => {
    if (!c.trim()) return;
    if (leitorDaTela.current) return leitorDaTela.current(c.trim());
    void fazer(async () => {
      const r = await chamar('/ler', { codigo: c.trim() });
      if (r.tipo === 'pin') {
        // Enquanto o PIN não é digitado, ninguém está identificado
        setE(await chamar(''));
        setTela({ t: 'pin', cracha: r.cracha, nome: r.nome });
      } else if (r.tipo === 'operador') await inicio();
      else if (r.tipo === 'operacao') mostrar(await chamar(`/operacoes/${r.id}`));
      else if (r.tipo === 'requisicao') setTela({ t: 'requisicao', r: await chamar(`/requisicoes/${r.id}`) });
      else if (r.tipo === 'serie') setTela({ t: 'serie', s: await chamar(`/series/${r.id}`) });
      else setTela({ t: 'lista', titulo: r.titulo, linhas: r.linhas });
      bipe(true);
    });
  };
  const lerAgora = useRef(ler);
  lerAgora.current = ler;

  // Abre o terminal; com #ativar=… no endereço, ativa este aparelho antes
  const abriu = useRef(false);
  useEffect(() => {
    if (abriu.current) return;
    abriu.current = true;
    document.title = 'Chão de fábrica';
    document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: '/manifest.webmanifest' }));
    const token = /^#ativar=([\w-]+)$/.exec(window.location.hash)?.[1];
    if (token) window.history.replaceState(null, '', '/chao');
    void fazer(async () => {
      if (token) await chamar('/ativar', { token });
      await inicio();
    });
  }, [fazer, inicio]);

  // Leitor de código de barras funciona como teclado: digita rápido e termina com Enter
  useEffect(() => {
    let lido = '';
    let ultima = 0;
    const tecla = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if (Date.now() - ultima > 300) lido = '';
      ultima = Date.now();
      if (ev.key === 'Enter' && lido.length > 1) {
        lerAgora.current(lido);
        lido = '';
      } else if (ev.key.length === 1) lido += ev.key;
      else return;
      ev.preventDefault();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, []);

  const operador = e?.operador;
  const comGente = !!operador || tela.t === 'pin';
  const requisicaoAberta = tela.t === 'requisicao' ? tela.r.id : null;
  const espera = requisicaoAberta ? OCIOSO_SEPARANDO : OCIOSO;
  // A separação não fala com o servidor até entregar: renova o crachá enquanto ela está aberta
  useEffect(() => {
    if (!requisicaoAberta) return;
    const t = setInterval(() => void chamar(`/requisicoes/${requisicaoAberta}`).catch(() => {}), 240_000);
    return () => clearInterval(t);
  }, [requisicaoAberta]);
  useEffect(() => {
    if (!comGente) return;
    let ultimo = Date.now();
    const tocou = () => { ultimo = Date.now(); };
    const t = setInterval(() => {
      girar((n) => n + 1);
      if (Date.now() - ultimo > espera) {
        tocou();
        void sair();
      }
    }, 1000);
    window.addEventListener('pointerdown', tocou);
    window.addEventListener('keydown', tocou);
    return () => {
      clearInterval(t);
      window.removeEventListener('pointerdown', tocou);
      window.removeEventListener('keydown', tocou);
    };
  }, [comGente, sair, espera]);

  useEffect(() => {
    if (!aviso) return;
    // Some no próximo toque, para não cobrir os botões de baixo; o de erro fica até lá
    const some = () => setAviso(null);
    const t = aviso.certo ? setTimeout(some, aviso.texto.length > 60 ? 10_000 : 4000) : undefined;
    window.addEventListener('pointerdown', some);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', some);
    };
  }, [aviso]);

  const agir = (acao: string, corpo: unknown, texto: string) => fazer(async () => {
    mostrar(await chamar(`/operacoes/${d.id}/${acao}`, corpo));
    avisar(texto, true);
  });

  const moldura = (conteudo: React.ReactNode) => (
    <div className="min-h-screen bg-stone-950 text-white text-xl select-none">
      <header className="sticky top-0 z-10 flex items-center gap-4 border-b-2 border-stone-700 bg-stone-950 px-4 py-2 min-h-20">
        <Factory className="w-9 h-9 text-lime-400 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-bold truncate">{operador?.nome ?? 'Chão de fábrica'}</p>
          {e && <p className="text-stone-300 truncate">{e.terminal}{e.centro ? ` • ${e.centro.codigo} — ${e.centro.nome}` : ''}</p>}
        </div>
        {operador && <Botao icone={LogOut} onClick={() => void sair()}>Sair</Botao>}
      </header>
      {aviso && (
        <button type="button" role="alert" onClick={() => setAviso(null)} className={`fixed inset-x-4 bottom-4 z-20 min-h-16 rounded-2xl p-4 text-2xl font-bold text-left shadow-2xl ${aviso.certo ? 'bg-lime-400 text-black' : 'bg-rose-700 text-white'}`}>{aviso.texto}</button>
      )}
      <main aria-busy={ocupado} className={`mx-auto max-w-5xl space-y-5 p-4 pb-32 ${ocupado ? 'pointer-events-none opacity-60' : ''}`}>{conteudo}</main>
    </div>
  );
  const voltar = (para: () => void) => <Botao icone={ArrowLeft} onClick={para}>Voltar</Botao>;
  const aoInicio = () => void fazer(inicio);

  if (semAtivar) return moldura(<><Titulo>Aparelho não ativado</Titulo><p>{semAtivar}</p><p className="text-stone-300">No ERP, em Fábrica › Terminais, gere o código e abra o endereço neste aparelho.</p></>);
  if (!e) return moldura(aviso ? <Botao cor="verde" onClick={aoInicio}>Tentar de novo</Botao> : <p>Carregando…</p>);

  if (tela.t === 'pin') return moldura(
    <>
      <div className="text-center"><Titulo>{tela.nome}: digite o PIN</Titulo></div>
      <Teclado key={tela.cracha} segredo onVoltar={aoInicio} onOk={(pin) => void fazer(async () => {
        await chamar('/pin', { cracha: tela.cracha, pin });
        await inicio();
        bipe(true);
      })} />
    </>);

  const leitura = <Leitura leitor={leitor} onLer={ler} />;
  if (!operador) return moldura(
    <div className="flex flex-col items-center gap-6 pt-12 text-center">
      <QrCode className="w-32 h-32 text-lime-400" />
      <Titulo>Leia o seu crachá</Titulo>
      {leitura}
    </div>);

  if (tela.t === 'lista') return moldura(<><Titulo>{tela.titulo}</Titulo><Cartoes linhas={tela.linhas} vazio="Nenhuma operação na fila." onAbrir={(id) => void abrir(id)} />{voltar(aoInicio)}</>);
  if (tela.t === 'serie') return moldura(
    <Serie s={tela.s} leitor={leitor} onVoltar={aoInicio} onAnotar={(codigo) => void fazer(async () => {
      setTela({ t: 'serie', s: await chamar(`/series/${tela.s.id}/componentes`, { codigo }) });
      avisar('Componente anotado.', true);
    })} />);
  if (tela.t === 'requisicao') {
    const { id } = tela.r;
    const gravar = async (acao: string, corpo: unknown, texto: string) => {
      let certo = false;
      await fazer(async () => {
        setTela({ t: 'requisicao', r: await chamar(`/requisicoes/${id}/${acao}`, corpo) });
        certo = true;
        avisar(texto, true);
      });
      return certo;
    };
    return moldura(<Requisicao key={id} r={tela.r} leitor={leitor} onVoltar={aoInicio} onSeparar={() => gravar('separar', {}, 'Em separação.')} onEntregar={(entregas) => gravar('entregar', { entregas }, 'Entrega gravada.')} />);
  }
  if (tela.t === 'inspecao') return moldura(
    <Inspecao key={tela.d.id} d={tela.d} onVoltar={aoInicio} onGravar={(corpo) => void fazer(async () => {
      const r = await chamar(`/inspecoes/${tela.d.id}/resultado`, corpo);
      await inicio();
      avisar(r.aviso, r.resultado !== 'reprovado');
    })} />);
  if (tela.t === 'inicio' || !d) return moldura(
    <>
      {operador.papel === 'inspetor' && <><Titulo>Inspeções pendentes</Titulo><CartoesInspecao linhas={e.inspecoes} onAbrir={(id) => void fazer(async () => setTela({ t: 'inspecao', d: await chamar(`/inspecoes/${id}`) }))} /></>}
      {operador.papel === 'almoxarife' && <><Titulo>Requisições para separar</Titulo><CartoesRequisicao linhas={e.requisicoes} onAbrir={(id) => void fazer(async () => setTela({ t: 'requisicao', r: await chamar(`/requisicoes/${id}`) }))} /></>}
      {e.andamento.length > 0 && <><Titulo>Em andamento</Titulo><Cartoes linhas={e.andamento} vazio="" onAbrir={(id) => void abrir(id)} /></>}
      <Titulo>{e.centro ? `Fila de ${e.centro.nome}` : operador.papel === 'almoxarife' ? 'Ou leia o código' : 'Leia o código da operação'}</Titulo>
      {leitura}
      {e.centro && <Cartoes linhas={e.fila} vazio="Nada na fila deste centro." onAbrir={(id) => void abrir(id)} />}
    </>);

  const naOperacao = () => setTela({ t: 'operacao' });
  const meus = d.abertos.filter((a: any) => a.meu);
  if (tela.t === 'concluir') return moldura(
    <Concluir d={d} meus={meus} leitor={leitor} onVoltar={naOperacao} onGravar={(corpo, confirmar) => void fazer(async () => {
      let texto: string;
      try {
        const x = await chamar(`/operacoes/${d.id}/concluir`, corpo);
        mostrar(x);
        texto = x.aviso;
      } catch (x: any) {
        if (x.codigo === 'acima') {
          bipe(false);
          return confirmar(x.message);
        }
        if (x.codigo === 'mudou') mostrar(await chamar(`/operacoes/${d.id}`));
        throw x;
      }
      if (!corpo.continuar) await inicio();
      avisar(`Gravado. ${texto ?? ''}`, true);
    })} />);
  if (tela.t === 'parar') {
    const motivos = d.motivos.filter((m: any) => m.tipo === 'parada');
    return moldura(
      <>
        <Titulo>Por que parou?</Titulo>
        <div className="grid gap-3 sm:grid-cols-2">{motivos.map((m: any) => <Botao key={m.id} cor="ambar" onClick={() => void agir('pausar', { motivo_id: m.id }, 'Parada registrada.')}>{m.descricao}</Botao>)}</div>
        {!motivos.length && <p>Nenhum motivo de parada cadastrado. Avise o escritório (Fábrica › Motivos).</p>}
        {voltar(naOperacao)}
      </>);
  }
  if (tela.t === 'turma') return moldura(
    <>
      <Titulo>Quem vai trabalhar?</Titulo>
      <div className="grid gap-3 sm:grid-cols-2">
        {d.equipe.map((p: any) => {
          const marcado = turma.includes(p.id);
          return <Botao key={p.id} marcado={marcado} cor={marcado ? 'verde' : 'cinza'} icone={marcado ? Check : undefined} onClick={() => setTurma(marcado ? turma.filter((x) => x !== p.id) : [...turma, p.id])}>{p.nome}</Botao>;
        })}
      </div>
      <div className="flex flex-wrap gap-3">
        {voltar(naOperacao)}
        <Botao icone={Wrench} desligado={!turma.length} onClick={() => void agir('iniciar', { tipo: 'setup', operadores: turma }, 'Setup iniciado.')}>Iniciar setup</Botao>
        <Botao icone={Play} cor="verde" desligado={!turma.length || d.status === 'aguardando'} onClick={() => void agir('iniciar', { tipo: 'producao', operadores: turma }, 'Produção iniciada.')}>Iniciar produção</Botao>
      </div>
    </>);
  if (tela.t === 'materiais') return moldura(
    <Materiais d={d} podePedir={ATIVAS.includes(d.op_status)} onVoltar={naOperacao} onPedir={(itens) => void fazer(async () => {
      try {
        const x = await chamar(`/operacoes/${d.id}/pedir`, { itens });
        mostrar(x);
        avisar(x.aviso, true);
      } catch (x: any) {
        if (x.codigo === 'mudou') mostrar(await chamar(`/operacoes/${d.id}`));
        throw x;
      }
    })} />);
  if (tela.t === 'instrucoes') return moldura(
    <>
      <Titulo>Instruções</Titulo>
      {d.instrucoes && <p className="whitespace-pre-wrap text-2xl">{d.instrucoes}</p>}
      {d.anexos.map((a: any) => <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-stone-500 px-5 font-bold"><FileText className="w-7 h-7 shrink-0" />{a.descricao || 'Anexo'}</a>)}
      {voltar(naOperacao)}
    </>);

  const externa = d.tipo === 'externa';
  const aberta = ATIVAS.includes(d.op_status) && !['concluida', 'cancelada'].includes(d.status);
  const tem = (tipo: string) => meus.some((a: any) => a.tipo_tempo === tipo);
  const passou = Math.max(0, Math.floor((Date.now() - lidoEm) / 1000));
  return moldura(
    <>
      <div>
        <Titulo>OP {d.op} • {d.sequencia} {d.descricao}</Titulo>
        <p className="mt-1">{nome(d)}</p>
        <p className="text-stone-300">{nomeSituacao(d.status)}{d.centro ? ` • ${d.centro}` : ''}{d.entrega_prevista ? ` • entrega ${dataBr(d.entrega_prevista)}` : ''}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([['Previsto', d.quantidade_prevista], ['Boas', d.quantidade_boa], ['Refugo', d.quantidade_refugo], ['Para fazer agora', d.saldo]] as const).map(([n, v]) => (
          <div key={n} className="rounded-2xl bg-stone-800 p-3"><dt className="text-stone-300">{n}</dt><dd className="text-3xl font-bold tabular-nums">{qtd(v)}</dd></div>
        ))}
      </dl>
      {d.abertos.map((a: any) => (
        <p key={a.id} className={`flex flex-wrap justify-between gap-x-4 rounded-2xl p-4 font-bold text-black ${a.tipo_tempo === 'parada' ? 'bg-amber-300' : 'bg-lime-300'}`}>
          <span>{a.operador}: {TEMPOS[a.tipo_tempo]}{a.motivo && a.tipo_tempo === 'parada' ? ` (${a.motivo})` : ''}</span><span className="tabular-nums">{relogio(Number(a.segundos) + passou)}</span>
        </p>
      ))}
      {!aberta ? <p className="text-2xl font-bold text-amber-300">Esta operação não aceita mais apontamento.</p>
        : !d.pode ? <p className="text-2xl font-bold text-amber-300">Você não está liberado para este centro de trabalho.</p>
        : externa ? <Botao grande cor="verde" icone={Check} onClick={() => setTela({ t: 'concluir' })}>Apontar o que voltou</Botao> : (
          <div className="grid gap-3 sm:grid-cols-2">
            {!tem('producao') && d.status !== 'aguardando' && <Botao grande cor="verde" icone={Play} onClick={() => void agir('iniciar', { tipo: 'producao' }, 'Produção iniciada.')}>{tem('parada') ? 'Retomar' : 'Iniciar produção'}</Botao>}
            {!meus.length && <Botao grande icone={Wrench} onClick={() => void agir('iniciar', { tipo: 'setup' }, 'Setup iniciado.')}>Iniciar setup</Botao>}
            {(tem('producao') || tem('setup')) && <Botao grande cor="ambar" icone={Pause} onClick={() => setTela({ t: 'parar' })}>Parar</Botao>}
            {meus.length > 0 && <Botao grande cor="azul" icone={Check} onClick={() => setTela({ t: 'concluir' })}>Concluir</Botao>}
          </div>
        )}
      {aberta && d.status === 'aguardando' && <p className="text-amber-300">Ainda não chegou nada da operação anterior{externa ? '.' : ': só dá para fazer o setup.'}</p>}
      <div className="flex flex-wrap gap-3">
        {voltar(aoInicio)}
        {aberta && !externa && d.equipe.length > 0 && <Botao icone={Users} onClick={() => { setTurma([]); setTela({ t: 'turma' }); }}>Turma</Botao>}
        {(d.materiais.baixa.length > 0 || d.materiais.pedidos.length > 0) && <Botao icone={Package} onClick={() => setTela({ t: 'materiais' })}>Materiais</Botao>}
        {(d.instrucoes || d.anexos.length > 0) && <Botao icone={FileText} onClick={() => setTela({ t: 'instrucoes' })}>Instruções</Botao>}
      </div>
    </>);
}
