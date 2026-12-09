import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { api } from '@/lib/api';

export type Permissao = 'pcp.engenharia.editar' | 'pcp.engenharia.aprovar' | 'pcp.op.criar' | 'pcp.op.liberar' | 'pcp.op.cancelar' | 'pcp.op.encerrar' | 'pcp.almoxarifado.requisitar' | 'pcp.almox.atender' | 'pcp.apontar' | 'pcp.apontar.retroativo' | 'pcp.terceiros' | 'pcp.estornar' | 'pcp.config' | 'pcp.mrp.executar' | 'pcp.qualidade';
export type Perfil = 'usa_grade' | 'usa_numero_serie' | 'usa_revisao_engenharia' | 'usa_qualidade' | 'usa_mrp' | 'usa_terceiros' | 'usa_custos';

interface Dados {
  permissoes: Permissao[];
  admin: boolean;
  /** Perfis ligados na filial (Configurações); desligado esconde os campos dele nas telas */
  perfis: Record<Perfil, boolean>;
}

const Ctx = createContext<(Dados & { pode: (p: Permissao) => boolean; recarregar: () => Promise<void> }) | null>(null);

/** Permissões do usuário e perfis da filial, lidos uma vez ao entrar (o servidor confere de novo em cada gravação) */
export const ProvedorContexto: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(async () => {
    try {
      setDados(await api<Dados>('/api/contexto'));
    } catch (e: any) {
      setErro(e.message);
    }
  }, []);
  useEffect(() => void recarregar(), [recarregar]);
  return (
    <>
      {dados ? (
        <Ctx.Provider value={{ ...dados, pode: (p) => dados.permissoes.includes(p), recarregar }}>{children}</Ctx.Provider>
      ) : (
        <div className="flex-1 flex items-center justify-center text-stone-400">{erro ? <p className="text-sm">Não foi possível carregar. Atualize a página.</p> : <Loader2 className="w-6 h-6 animate-spin" />}</div>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};

export const useContexto = () => useContext(Ctx)!;
