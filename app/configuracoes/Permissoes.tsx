import { useCallback, useEffect, useState } from 'react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api } from '@/lib/api';

interface Perfil { id: number; nome: string; usuarios: number; chaves: string[] }
interface Dados { itens: { chave: string; nome: string }[]; perfis: Perfil[] }

/** Permissões da produção por perfil do Master; cada toggle grava na hora. Só administradores chegam aqui */
export const Permissoes: React.FC = () => {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(() => api<Dados>('/api/permissoes').then(setD, (e) => setErro(e.message)), []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const alternar = async (p: Perfil, chave: string, liberada: boolean) => {
    try {
      await api(`/api/permissoes/${p.id}`, 'PUT', { chave, liberada });
      setOk(`Perfil ${p.nome} atualizado.`);
    } catch (e: any) {
      setErro(e.message);
    }
    await carregar();
  };

  return (
    <>
      <p className="px-4 py-2.5 text-xs text-stone-500 dark:text-stone-400 border-b border-stone-200 dark:border-stone-800">
        Administradores podem tudo e não dependem daqui. Os perfis são os do Master e valem para todos os grupos: o que você liberar vale para todos os usuários do perfil. Consultar é livre.
      </p>
      <ListaCrm
        className="flex-1"
        id="permissoes"
        linhas={d?.perfis ?? []}
        carregando={!d && !erro}
        chave={(r) => r.id}
        vazio="Nenhum perfil. Crie os perfis no Master e volte aqui."
        colunas={[
          { key: 'nome', label: 'Perfil', largura: 200 },
          { key: 'usuarios', label: 'Usuários do grupo', alinhar: 'numero', largura: 130 },
          ...(d?.itens ?? []).map((i) => ({
            key: i.chave, label: i.nome, alinhar: 'centro' as const, largura: 250,
            render: (r: Perfil) => <Toggle size="sm" checked={r.chaves.includes(i.chave)} onChange={(v) => void alternar(r, i.chave, v)} />,
          })),
        ]}
      />
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </>
  );
};
