import { Box, Boxes, Cog, Ghost, Hammer, Package, PackageOpen, Recycle, Tag, Wrench, type LucideIcon } from 'lucide-react';
import { api, comTema } from '@/lib/api';

/** Classificação industrial (pcp_itens): rótulos e ícones usados em Itens, na ficha e na árvore */
export const TIPOS: Record<string, string> = {
  acabado: 'Acabado', semiacabado: 'Semiacabado', materia_prima: 'Matéria-prima', insumo: 'Insumo', embalagem: 'Embalagem', servico: 'Serviço', ferramenta: 'Ferramenta', subproduto: 'Subproduto', fantasma: 'Fantasma',
};
export const ICONES: Record<string, LucideIcon> = {
  acabado: Package, semiacabado: Cog, materia_prima: Boxes, insumo: Box, embalagem: PackageOpen, servico: Wrench, ferramenta: Hammer, subproduto: Recycle, fantasma: Ghost, '': Tag,
};
export const SUPRIMENTOS: Record<string, string> = { fabricado: 'Fabricado', comprado: 'Comprado', terceirizado: 'Terceirizado' };
export const POLITICAS: Record<string, string> = { mts: 'Para estoque (MTS)', mto: 'Sob pedido (MTO)', eto: 'Sob projeto (ETO)' };
export const BAIXAS: Record<string, string> = { padrao: 'Padrão', backflush: 'Automática (backflush)', requisicao: 'Por requisição', nao_baixa: 'Não baixa' };

/** Abre os Produtos do erp-estoque já logado; dentro do Master, numa aba dele (como no erp-vendas) */
export async function abrirEstoque() {
  const link = () => api<{ url: string; masters: string[] }>('/api/estoque-link');
  if (window.parent !== window) {
    const { url, masters } = await link();
    if (masters.length) {
      for (const m of masters) window.parent.postMessage({ tipo: 'bm:abrir-modulo', sigla: 'EST', titulo: 'Estoque', url }, m);
      return;
    }
  }
  // A aba abre no clique, para o navegador não bloquear
  const aba = window.open('', '_blank');
  if (aba) aba.opener = null;
  try {
    const url = comTema((await link()).url);
    if (aba) aba.location.href = url;
    else throw new Error('O navegador bloqueou a nova aba: libere as janelas pop-up deste endereço.');
  } catch (e) {
    aba?.close();
    throw e;
  }
}
