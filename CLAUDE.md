# ERP-Produção

@../../_claude/web.md

Módulo de Produção (PCP/MES) do ERP BMsoft. Modelo 1 (Vite + React + Express), copiado do erp-compras
(`D:\projetos\erp-compras\code`). Mesmo banco do ERP (`bmerp_000000`), aberto pelo erp-master (sigla `PCP`).
Escopo: `../extras/Escopo erp-producao.pdf`; roteiro da Fase 1: `../extras/PROMPT_CLAUDE_CODE.md`.

## Estrutura
- `server.ts` sobe o Express local (Vite em dev, `dist/` em produção); `api/index.ts` serve a Vercel. Um router por
  recurso em `server/*.ts`, montado em `server/app.ts` (`createApp()`). Banco `mysql2` em `server/db.ts` (sessão em
  `-03:00`; datas gravadas com `NOW()` do MySQL, nunca `toISOString()`).
- `server/http.ts`: `rota()` (sessão obrigatória, erro em `{ error }`), `falha()`, `dataIso()`, `idOuNull()`.
- Telas em `app/`, rotas em `App.tsx` (react-router), casca em `components/LayoutApp.tsx` (títulos na tabela `TELAS`),
  menu em `components/Sidebar.tsx`. Listas e formulários com `ListaCrm`/`FormCrm` (cópias do erp-compras). Preferências
  em `sys_usuarios.config_listas`, chaves `producao_listas` e `producao_grid`.
- Pesquisas de produto e pessoa: `server/pesquisas.ts` + `server/pesquisaCatalogo.ts` (cópia idêntica do erp-vendas,
  erp-compras, erp-financ e erp-master: mudou num, copie para os outros) e `components/PesquisaCatalogo.tsx`.

## Cadastros
- `server/cadastro.ts` (`cadastro(r, {...})`) monta listar, incluir, alterar e excluir (que só inativa) com dono, permissão e
  auditoria; `ligado()` confere o id de outro cadastro no mesmo dono. Campos lidos com `server/campos.ts`.
  Usado em `server/engenharia.ts` (operações e motivos, por grupo) e `server/fabrica.ts` (os demais, por filial).
- `components/Cadastro.tsx` é o par na tela: lista + formulário + exclusão. `campos` devolve um fragmento só com `<Campo>`.
  Sem a permissão a tela vira consulta (`somenteLeitura` do `FormCrm`).
- `lib/contexto.tsx` (`useContexto()`): `pode(chave)`, `admin` e `perfis` da filial (`pcp_config`). Perfil desligado esconde o
  campo, mas o valor gravado fica.
- `lib/calendario.ts`: horas, capacidade e sobreposição dos turnos (tela e servidor). Conferir: `npx tsx lib/calendario.check.ts`.

## Itens e fichas
- `server/explosao.ts` é a **única** conta de estrutura (árvore, explodida, aprovação e, depois, OP e MRP): `carregarBase()` lê o
  banco nível a nível, `montar()` calcula em memória. Conferir: `npx tsx server/explosao.check.ts`. Variante exata vence atributo;
  do grupo alternativo só o primeiro soma; opcional soma; o refugo da própria ficha e as unidades por ciclo não entram na conta.
- `server/itens.ts`: classificação (`pcp_itens`), onde é usado, detalhe dos produtos para a ficha e link do erp-estoque.
- `server/fichas.ts`: a ficha é gravada inteira num PUT, só em rascunho. As filhas são comparadas pelo id (altera só o que mudou)
  para a `pcp_auditoria` ficar fiel; excluir em cascata não dispara gatilho, por isso itens e operações saem antes da ficha.
  `versao` (= `atualizado_em`) recusa quem gravar por cima de outro. Linhas novas do roteiro são citadas pela chave `k`.
- Aprovação (`aprovar`): uma por vez no grupo; exige componentes classificados e com ficha vigente, encerra a anterior na véspera e
  recalcula `nivel_baixo`. Com início futuro a anterior fica `aprovada` até a data; as consultas mostram `obsoleta` por `SITUACAO`.
- Sem `usa_revisao_engenharia` a ficha é aprovada direto do rascunho e o motivo da revisão é opcional.
- Telas em `app/fichas/` (`TelaFicha`, `grades`, `Comparar`); `components/Arvore.tsx` serve a ficha e Itens. Anexos no Vercel Blob
  (`producao/<grupo>/fichas/<id>/`) ou por link; as revisões copiadas dividem o arquivo, apagado só quando nenhuma o usa.

## Ordens de produção
- `server/ordem.ts` é a conta da liberação, sem banco: `somarArvores()` junta as variantes da grade e `planejar()` tira da árvore as OFs, o
  roteiro, os materiais e o custo padrão. Conferir: `npx tsx server/ordem.check.ts`. `server/ops.ts` lê, confere e grava.
- `prever()` serve à conferência (GET `/ops/:id/liberacao`) e à liberação, que refaz a conta: nada do que a tela mostrou é gravado sem recalcular.
- Subconjunto MTS vira material desta ordem e OP filha (planejada, quantidade sugerida = necessário − livre); MTO, ETO ou revisão
  travada viram OF da mesma ordem. Com `gera_of_por = departamento`, uma OF por setor do roteiro.
- Livre = saldo físico da filial − reservado − o que as outras ordens liberadas ainda vão consumir. Faltar material não impede liberar.
- Ficha é do grupo e centro é da filial: centro e departamento de outra filial valem pelo mesmo código nesta; sem ele, não libera.
- Com grade a ficha é uma só: variante com ficha própria sai em outra OP. Lote do acabado: `OP<filial>-<número>` se o produto controla
  lote (um por variante na grade, `lote_id` nulo na OP), senão o lote "0".
- Produto e quantidade só mudam na planejada; a ordem não é excluída, só cancelada, e sem movimento (ou com tudo estornado).
- A liberação não mexe em estoque nem gera requisição.

## Acesso
- Entrada pelo Master em `/api/entrar?user=…&e=…&g=…&tema=…&volta=…` (`server/auth.ts`); erro volta para o Master com
  `?erro=`. `volta` só é aceito do `MASTER_URL` do `.env` (sem ele, localhost). Aberto pelo Master (`master=1`), Sair
  fecha a aba dele (`lib/origemMaster.ts`).
- Sessão `iron-session`, cookie `bm_producao_sessao`. Grupo com a edição Lite não entra.
- Permissões em `server/permissoes.ts`, no mecanismo do erp-financ (`sys_permissoes` módulo `PCP` +
  `sys_perfil_permissao`): `pcp.engenharia.editar`, `pcp.engenharia.aprovar`, `pcp.op.criar`, `pcp.op.liberar`, `pcp.op.cancelar`, `pcp.config`. Admin e super podem tudo.
  Toda rota que grava chama `exigir(s, chave)`; consultar é livre.
- Ícone e cor iguais ao card do Master (`erp-master/code/src/utils/apps.ts`): `Factory` em verde-limão (`lime-600`).

## Banco
- O app **nunca** cria nem altera tabela: todo DDL é script datado em `../extras/` com o par `_reversao.sql`.
  Aplicados em 08/12/2026: `2026-12-08_localizacao_terceiros.sql` e `2026-12-08_producao_tabelas.sql`.
- Engenharia por `grupo_id` (itens, fichas, operações, motivos); fábrica e documentos por `empresa_id`. O código 0 é
  válido (grupo e empresa de demonstração).
- Toda gravação em `pcp_*` passa por `gravar(s, fn)` (`server/db.ts`): transação com `comAuditoria()`, que faz o
  `SET @pcp_usuario_id, @pcp_origem` lido pelos gatilhos de `pcp_auditoria`.
- `pcp_auditoria` só aceita INSERT; `pcp_apontamentos`, `pcp_consumos` e `pcp_producoes` recusam DELETE.
- Não alterar `cad_*`, `est_*`, `ven_*` nem `com_*`. O kit de venda (`cad_produtos_composicao`) não é ficha técnica.
- Localização `terceiros`: conta no custo médio e no valor do estoque, fora do disponível e da localização padrão.

## Fora do escopo por enquanto
A Fase 2 vai por etapas, cada uma conferida pelo usuário: ordens de produção (pronta), almoxarifado, consumo e entrada de produção, impressão.
Depois dela: apontamento, terceiros, MRP, qualidade e custo real (as tabelas já existem).
Não usar nada de `D:\projetos\producaoLite` sem perguntar.

## Decisões para as próximas fases
- Etiquetas (Fase 2): PDF pelo navegador, como os relatórios A4; sem ZPL nem printControl/printWeb (decidido em 08/12/2026).
