# ERP-Produção

@../../_claude/web.md

Módulo de Produção (PCP/MES) do ERP BMsoft. Modelo 1 (Vite + React + Express), copiado do erp-compras
(`D:\projetos\erp-compras\code`). Mesmo banco do ERP (`bmerp_000000`, ou o do login: `server/banco.ts`, regras no CLAUDE.md do erp-master), aberto pelo erp-master (sigla `PCP`).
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
- Tabela de digitação: `table.planilha` (`app/globals.css`), igual à entrada de produtos do erp-vendas: o campo ocupa a célula inteira, sem moldura. `solta` = a tabela desenha a própria borda; `td.livre` = célula com campos normais.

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
  lote, senão o lote "0". Na grade há um por variante, com o id dela no fim (`lote_id` nulo na OP); o subproduto leva `-P<produto>`.
  O número não se repete (`numeroLote()`): é o código de barras, e o erp-estoque recusa o mesmo código em dois produtos ou variantes.
- Produto e quantidade só mudam na planejada; a ordem não é excluída, só cancelada, e sem movimento (ou com tudo estornado).
- A liberação não mexe em estoque. Com "Requisitar os materiais agora" (ligado por padrão) ela já cria as requisições; cancelar a ordem cancela as abertas.

## Almoxarifado
- `server/requisicoes.ts`: cadastro de almoxarifados (papel de uma localização do erp-estoque, que leva junto as de dentro dela; um não fica dentro de
  outro), fila e requisições. `server/numeracao.ts`: número dos documentos e etiquetas, também usado pelas ordens.
- Uma requisição por OF + setor + almoxarifado. O almoxarifado sai do tipo do item (papel), com preferência para o do setor que pede; sem nenhum, a
  requisição fica "sem almoxarifado". Quantidade arredondada para cima em 4 casas (o saldo do estoque tem 4; o PCP, 6).
- Pedir acima do previsto + `tolerancia_consumo_pct` exige motivo do tipo consumo. Avulsa = sem ordem, para um departamento.
- Cancelar vale para a requisição em aberto: na parcial cancela só o restante, e o pedido fica igual ao entregue. Requisitar não mexe em estoque.
- `server/estoque.ts` (`movimentar()` e `transferir()`) é o **único** lugar que grava em `est_*`; a conta do custo médio está em `lib/estoque.ts` (igual à do erp-compras).
  Conferir: `npx tsx lib/estoque.check.ts`. Chamar `travarProdutos()` antes de qualquer SELECT sem trava na transação, senão o médio lido pode ser o antigo.
- `server/entregas.ts`: entrega = `producao_saida` pelo médio, que não muda; devolução e estorno usam o custo da entrega e recalculam o médio. Cada linha de
  `pcp_consumos` tem o seu movimento. A devolução é um documento (`pcp_requisicoes` tipo devolucao, com o motivo do tipo consumo); estorno pede motivo do tipo estorno.
- Não há coluna ligando a devolução à entrega: a ligação é a referência do movimento (`pcp_devolucao` e `pcp_estorno` → id em `pcp_consumos`; a entrega usa
  `pcp_requisicao` → id da requisição).
- Recusa saldo insuficiente (quantidade − reservado), lote vencido, inativo ou de outro produto. Com `exige_lote_mp`, o item com `controla_lote` só sai com o lote lido.
- A tela manda o que via (`atendida`, `devolvido`): se mudou, o servidor recusa, e o reenvio não baixa em dobro.

## Entrada de produção
- `server/baixas.ts` tem o que é comum à entrada do escritório e à do apontamento (travas, lotes, gravação, conclusão, estorno). `server/producoes.ts`: "Dar entrada" na ordem liberada, total ou parcial. Numa transação só: o pronto entra pelo `custo_padrao_unit` da OP, os subprodutos da
  ficha pelo rateio e os materiais de baixa automática (`backflush`) saem pelo médio. O que sai por requisição não é baixado de novo. A conta está em
  `lib/producao.ts` (tela e servidor). Conferir: `npx tsx lib/producao.check.ts`.
- A entrada é o id da primeira linha dela em `pcp_producoes`: todos os movimentos levam a referência `pcp_producao` → esse id (não há coluna que os ligue). O
  estorno é da entrada inteira (`pcp_estorno_producao` → `pcp_producoes`; `pcp_estorno` → `pcp_consumos`), pelos mesmos custos, e reabre a ordem.
- A baixa é proporcional ao total pronto, também na grade: se só uma variante ficou pronta, ajustar na tela o material que é só dela. Sugere sempre o previsto até aqui menos o que já saiu
  (`aBaixar()`), então a baixa da operação, a do escritório e a falta de antes se acertam sozinhas. Passar do previsto até aqui + `tolerancia_consumo_pct` pede motivo do tipo consumo, gravado na
  observação do movimento.
- Os lotes são escolhidos pelo servidor (o que vence antes), no almoxarifado do papel do item, de preferência o que não exige requisição; sem nenhum, na filial toda.
  Com `exige_lote_mp`, só os lotes lidos, na ordem da leitura. Faltou saldo, recusa a entrada toda.
- Chegou ao planejado em todas as variantes, ou "Concluir com menos": a ordem fica `concluida` e o que resta das requisições é cancelado (reabrir não as traz de volta).
- A diferença entre o real e o padrão não entra no médio: fica na ordem, apurada no encerramento (ver Custo real).

## Pedidos e reserva
- `server/pedidos.ts` + `app/pedidos/`: itens de pedido (`ven_davs` aberto ou parcial, só leitura) de produto fabricado ou terceirizado, e a geração das OPs (por item, por produto, por produto com a grade somada).
  A conta está em `lib/pedidos.ts`. Conferir: `npx tsx lib/pedidos.check.ts`. Falta = a entregar − reservado − o que ainda vem das OPs abertas.
- A entregar = pedido − vendas `faturada`. A venda ainda sem nota não conta: o produto dela continua no estoque. `ven_davs` não tem data de entrega: ela é informada ao gerar, e a ordem de atendimento é a emissão do pedido.
- `pcp_op_pedidos.quantidade` = a parte do pedido que coube à OP; `reservado` = o que está reservado **agora** (desce quando a nota sai).
- `server/reservas.ts`: cada entrada reserva para os pedidos da OP, o mais antigo primeiro; o estorno solta só o que precisa. Movimentos `reserva`/`liberacao_reserva` com a referência `pcp_op` → a ordem; é por eles que se sabe o lote e a
  localização. Só mudar com o produto travado.
- Quem solta ao faturar é o erp-vendas (`soltarReserva()` em `server/estoque.ts` de lá), que tira do lote reservado. Mudou a referência ou o sentido de `reservado` aqui, mudar lá. Nota cancelada volta livre, sem refazer a reserva.
- Pedido baixado, item cancelado, reduzido ou com a variante trocada: alerta na OP e na lista ("Com pedido alterado"). A OP não é cancelada sozinha; "Liberar reserva" solta só a sobra.
- "Faturar pedido" abre `VENDAS_URL/faturar` em outra aba, com a sessão que houver lá (o erp-vendas não tem entrada por token).
- No erp-vendas (`emProducao()` e `conferirProducao()` em `server/davs.ts` de lá, só leitura de `pcp_op_pedidos`): o item do pedido em OP não cancelada aparece com o ícone da fábrica e o número da OP, e não sai do pedido,
  não troca de produto nem de variante e não fica com menos do que coube às ordens. Mudou o sentido de `pcp_op_pedidos.quantidade` aqui, mudar lá. Baixar o pedido continua livre (a OP mostra o alerta).
- "Ligar a uma OP" (POST `/pedidos/:item/ligar`, `pcp.op.criar`; `app/pedidos/Ligar.tsx`): o item com falta passa a ser atendido por uma OP aberta (não fechada) do mesmo produto e variante (na grade, a linha dela), tipo normal e sem material do cliente (`opsPara()`).
  Até o livre da OP = o que falta produzir da variante − (quantidade − reservado) das ligações com pedido pendente, e até a falta do item. Mesma OP e item de novo soma na ligação (`uk_pcp_op_pedidos`). Ao ligar, `reservarPronto()` reserva para a ligação o pronto da OP que está sem pedido (entradas não estornadas da variante − o reservado agora para os pedidos dela),
  de onde as entradas foram, até o livre de cada lugar; o resto vem nas próximas entradas.

## Apontamento
- `lib/apontamento.ts` (`situacoes()`) é a conta da situação, sem banco: operações da mesma etapa correm em paralelo, a etapa seguinte só recebe a quantidade boa que passou por
  todas, e a OF que é alimentada por outras espera na proporção. Conferir: `npx tsx lib/apontamento.check.ts`.
- `atualizarSituacao()` (`server/apontamentos.ts`) é o **único** lugar que grava a situação de operação, OF e ordem em andamento (apontamento, entrada parcial e estornos). Só a
  conclusão da ordem (`concluirOrdem()`, em `server/baixas.ts`) e o cancelamento gravam por fora. `fim_real` na operação = terminada, também quando foi com menos.
- Cada linha de `pcp_apontamentos` é um intervalo de uma pessoa (setup, produção, parada, retrabalho); sem `fim` = em andamento. Nada é apagado: o estorno grava o lançamento contrário
  (`estorno_de_id`) e marca o original. Estornar o que a operação seguinte já usou é recusado.
- Não passa do que chegou da operação anterior; na primeira, passar do previsto pede confirmação (código `acima`). Na grade a regra vale também por variante. Operação externa só recebe a
  quantidade que voltou. A tela manda o último intervalo que viu (`visto`): o segundo toque não aponta em dobro (código `mudou`).
- Operador sem centro marcado aponta em todos; a célula ou linha vale para as máquinas dentro dela. O líder inicia por uma turma e para ou conclui por todos da operação.
- Apontar baixa os materiais `backflush` da operação (`aposApontar()`, `server/baixas.ts`): boas × consumo, pelo que vence antes; o material sem operação na ficha sai na última da OF. Referência do
  movimento: `pcp_apontamento` → o apontamento, também em `pcp_consumos.apontamento_id`.
- Na última etapa da OF principal, o que passou por ela e ainda não entrou (apontado − produzida) entra no estoque, com os subprodutos, uma entrada por variante; destino = o da OP ou o da configuração. Se o
  escritório já deu a entrada, não entra em dobro.
- Falta de saldo, lote exigido não lido ou destino vazio não param a fábrica: baixa o que tem, o produto não entra e o aviso aparece no terminal. Resolve-se em "Dar entrada" ou no próximo apontamento da última operação.
- A ordem conclui sozinha quando tudo terminou e entrou. Com requisição em aberto, ou material por requisição que nunca foi entregue, fica para o escritório (Dar entrada › Concluir a ordem).
- Estornar o apontamento desfaz a baixa e a entrada ligadas a ele e reabre a ordem; a entrada que veio do apontamento só volta por ele. É recusado se o estoque ficar com mais do que foi apontado, ou com produto sem o material dele.
- Almoxarifado no terminal: ler a requisição abre, para o operador de papel `almoxarife`, a separação guiada (localização → lote → quantidade, gravada só no fim pela mesma `entregar()`); os outros só consultam o que foi
  entregue (não há coluna para confirmar o recebimento). Em Materiais, na operação, o operador pede o que a OF precisa (origem `qrcode`, `operador_id`).
- Terminal: `server/chao.ts` + `app/chao/`, em `/chao`, fora do `LayoutApp` e do login. Cookie próprio (`bm_producao_chao`), que não entra no resto da API. O aparelho é ativado em Fábrica ›
  Terminais por um código que serve uma vez (só o hash fica em `pcp_dispositivos.token_hash`, com `ultimo_uso_em` nulo até ativar); gerar outro desliga o aparelho atual.
- O cookie é `Secure`: o terminal só funciona em HTTPS ou em `localhost`, não pelo IP da rede em HTTP. Sem modo offline.
- O crachá identifica o operador, com PIN se tiver (5 erros travam 5 min); sai com 90 s sem toque na tela (9 min com uma requisição aberta), ou 10 min no servidor. Origem `coletor` na auditoria, sem usuário quando o operador não é do ERP.
- Leitor = teclado que termina com Enter; a tela que usa a leitura para outra coisa (lote, localização) toma o leitor com `useLeitor()`; a câmera só aparece onde há `BarcodeDetector` (Android). Botões de 64 px ou mais e letra de 20 px ou mais.
- Escritório: aba Apontamentos da ordem (lançar, fechar o que ficou aberto, estornar). Início mais antigo que `apontamento_retroativo_horas` pede `pcp.apontar.retroativo`.
- `/imprimir-crachas` e `/imprimir-placas` (botões em Operadores e Centros): A4 com o código que o terminal lê. A etiqueta do centro é criada ao imprimir a placa.

## Terceiros
- `server/remessas.ts` + `app/terceiros/`: remessa (`pcp_remessas`, direção `envio`) de uma operação externa ou avulsa, retorno total ou parcial, cancelamento e estorno. Criar já é enviar. A conta está em
  `lib/remessas.ts`. Conferir: `npx tsx lib/remessas.check.ts`. Ainda sem nota fiscal.
- Item **com lote** = material nosso: `transferir()` (`server/estoque.ts`) leva para a `localizacao_terceiros_id` da configuração, sem mudar o custo médio. Item **sem lote** = peças em produção, sem movimento de estoque, até o que
  chegou na operação e ainda não está fora. Na primeira operação só vai material, e o retorno traz as peças até o que falta do previsto.
- Retorno: as peças viram apontamento da operação (origem `api`; a ligação é a observação `Retorno de terceiro <id>`, `marcaDoRetorno()`, porque não há coluna: não mudar o texto). Cada material volta para a localização de onde saiu,
  ou sai como consumo da ordem (usado e perda); na avulsa só volta ou se perde. O valor do serviço soma em `pcp_op_custos` (`terceiros`, real).
- Referência dos movimentos: `pcp_remessa`, `pcp_retorno`, `pcp_estorno_remessa`, `pcp_estorno_retorno`; o consumo estornado usa `pcp_estorno`, como os outros.
- Com remessa em aberto (`server/terceiros.ts`) a operação fica `em_terceiro`, não recebe apontamento direto e a ordem não conclui nem é cancelada. O apontamento que veio de um retorno só é estornado pelo retorno.
- O que foi na remessa soma em `quantidade_requisitada`. Com `usa_terceiros` e a localização configurada, a liberação não requisita os materiais da operação externa: eles vão na remessa.
- Material `backflush`: se o terceiro usou menos que o previsto para as peças que voltaram, a baixa automática tira a diferença do nosso estoque.
- `components/Lotes.tsx` é a tabela de lotes da entrega de requisição e da remessa.

## Material de clientes
- `server/clientes.ts` + `app/terceiros/` (Recebimento, DetalheRecebimento, Devolucao): o recebimento é `pcp_remessas` direção `recebimento` (aberta → retorno_parcial → retornada, ou cancelada), `fornecedor_id` = o cliente.
  Cada item ganha um lote (o do cliente ou "0"). Nada entra no `est_*`: o material e o pronto do cliente ficam fora do nosso estoque (decidido em 09/12/2026).
- Livre do cliente = saldo do item − o que as ordens vivas (liberada, em produção, pausada) ainda vão consumir dele (`livresDoCliente()`).
- Liberação: a chave "Do cliente" por material (padrão = ligado quando o livre cobre). O material vai em linhas `propriedade='terceiro'` com `remessa_item_id`, `baixa='backflush'` e custo 0, repartido entre os itens do
  mais antigo para o mais novo (`repartirCliente()`, `lib/remessas.ts`); o custo padrão da OP não conta esse material (`doCliente` no `planejar()`). Faltou do cliente, recusa.
- Na entrada (escritório ou apontamento) da OP com material do cliente o pronto não entra no estoque (sem reserva, série nem subproduto): `pcp_producoes` sem movimento, uma entrada por linha.
  `acertarCliente()` deixa o consumo do cliente igual ao previsto até aqui, com `pcp_consumos` sem movimento (`backflush` ou `devolucao`) e `quantidade_consumida` no item; chamada também no estorno.
- Pronto do cliente = entradas − o que foi devolvido, por (primeiro item do recebimento na OP, produto, variante). Devolução = `pcp_remessa_retornos` com linhas de produto (`quantidade_produto`) e de
  material (`quantidade`, `quantidade_perda`); o estorno marca cancelado e desconta. Estornar a entrada cujo pronto já foi devolvido é recusado.
- Ainda sem nota fiscal de retorno.

## Ordem de corte
- `server/cortes.ts` + `app/cortes/` + `app/impressao/FichaCorte.tsx` (`/imprimir-corte/:id`, A4 deitado): `pcp_agrupamentos` tipo `ordem_corte` (aberto → concluido, ou cancelado) com os enfestos em
  `pcp_agrupamento_enfestos` (tecido e cor, rolo opcional, risco, camadas e `grade_risco` = variante do produto → peças por camada). A conta está em `lib/corte.ts`. Conferir: `npx tsx lib/corte.check.ts`.
- Só entra OP liberada, com grade, fora de outro corte vivo (decidido em 09/12/2026). O tecido do enfesto tem de ser material das OPs. Gravar substitui as OPs e os enfestos inteiros (`versao` = `atualizado_em`).
- O tecido de um enfesto não sai pela baixa automática das OPs do corte (`DO_CORTE` em `materiaisDe()`), nem antes nem depois do lançamento. A OP com corte aberto não conclui nem é cancelada (`corteAberto()`).
- Lançar (decidido em 09/12/2026: o real vira a baixa): o consumo real de cada tecido é rateado entre as OPs pelo previsto, menos o que já saiu delas (requisição), nunca devolvendo. Sai do rolo do enfesto,
  ou do que vence antes no almoxarifado do papel do item; faltou saldo, nada é gravado. `pcp_consumos` tipo `ajuste`, movimento com a referência `pcp_corte` → o corte. A ponta só é anotada (fica no rolo).
- Estornar volta o tecido pelos mesmos custos (`voltar()`, referência `pcp_estorno`) e reabre o corte; recusado se alguma OP já concluiu. Cancelar só o aberto: as OPs ficam livres para outro corte.

## Séries e rastreabilidade
- `server/series.ts`: um número por unidade (`<filial>-000001`) do item com `controla_serie`, na filial com `usa_numero_serie`. Nasce na entrada do estoque ou antes, em Séries › Gerar números (`reservado` = "Na fábrica");
  a entrada usa os já gerados, do menor para o maior. Só quantidade inteira: o escritório recusa, o terminal avisa e o produto não entra.
- Estorno da entrada devolve o número para `reservado`, com os componentes anotados, e a próxima entrada o usa de novo; recusado se a série foi vendida ou montada em outra. Cancelar a OP inutiliza (`sucateado`) e solta os componentes.
- Componentes (série de subconjunto ou lote) são anotados pela leitura, no escritório ou no terminal (ler a etiqueta da série abre a tela dela), e só os materiais daquela OP. O que não foi anotado aparece pela ordem toda (`pcp_consumos`).
- Ligação com a venda é manual ("Ligar à venda"), só com venda `faturada` do mesmo produto e variante com unidade sobrando: o erp-vendas não escolhe a série ao faturar. Grava só em `pcp_series`.
- `server/rastreio.ts` + `app/rastreabilidade/`: de onde veio e para onde foi, por série, lote ou OP. O caminho é percorrido por `lib/rastreio.ts` (até 500 linhas; o nó repetido não abre de novo). Conferir: `npx tsx lib/rastreio.check.ts`.
  O lote "0" encerra o caminho. O lote da venda é o que o sistema baixou, não um lido.
- Travar `pcp_series` sempre pelo id: achar antes com `pool`. Travar por outro índice deu deadlock.

## Impressão
- `server/impressao.ts` lê tudo numa rota (GET `/ops/:id/impressao`); o papel é montado em `app/impressao/`, em aba própria, fora do `LayoutApp`:
  `/imprimir-op/:id` (OP, OFs por setor e folha de processo, A4) e `/etiquetas-op/:id` (rolo 100 × 50, rolo 60 × 40 ou A4 com 21). Sai pelo navegador, que também salva em PDF; sem ZPL nem printControl/printWeb (decidido em 08/12/2026).
- Só da ordem liberada em diante (antes não há OF nem código); a cancelada não imprime. Sem custo: o papel vai para o chão de fábrica.
- QR e Code 128 levam o mesmo texto: o código de `pcp_etiquetas` (OP, OF e operação) ou, na etiqueta do produto com lote, o código do lote. Gerados na tela
  com `bwip-js`, carregado só nessas páginas. Todo código desenhado leva `data-codigo`.
- Ao abrir a janela de imprimir (`beforeprint`), POST `/impressoes` soma em `pcp_etiquetas.impressoes` e grava `pcp_ofs.impressa_em`, mesmo que se desista nela. Não pede permissão.
- Setor = raiz da árvore de departamentos, na `ordem_impressao`. Na folha de processo entram os anexos da ficha marcados para imprimir: imagem sai no papel; PDF e outros viram link.
- O modelo da etiqueta fica no navegador (`localStorage`), porque depende da impressora do computador. Imprimir em escala 100%, sem margens.
- Etiqueta por número de série: `/etiquetas-op/:id?series=1`, com o código de `pcp_etiquetas` tipo serie; "Só as que não saíram" tira as já impressas.
- Lista de separação (`/imprimir-separacao/:id`, A4, `app/impressao/Separacao.tsx`; GET `/requisicoes/:id/separacao`): o que falta entregar da requisição em aberto, com a localização e o lote de onde tirar
  (`paraEntregar()`: o que vence antes primeiro, sem os vencidos, `sugerir()` na tela), na ordem das localizações, e o código da requisição (o terminal abre a separação guiada). Só sugestão: nada é reservado.
  "Separar" na fila já abre a lista; depois, a mesma posição vira "Lista de separação". As requisições da demonstração não têm etiqueta (só as novas ganham o código).
- Ficha técnica (`/imprimir-ficha/:id`, A4, `app/impressao/FichaTecnica.tsx`; botão Imprimir na tela da ficha): cabeçalho, estrutura em árvore (galhos desenhados na célula, `Galhos`) em todos os níveis para a quantidade base (a mesma `/fichas/:id/arvore` da aba Árvore),
  roteiro com instruções e os anexos marcados para imprimir (`Anexos` de `partes.tsx`, também usado na folha de processo) e subprodutos. Produto com grade e ficha geral escolhe a variante na barra.
  Custos só com `?custos=1` (a tela manda quando o perfil `usa_custos` está ligado) e a opção "Mostrar custos" marcada. Não conta impressão (a ficha não tem etiqueta).
- A ficha de corte está em Ordem de corte.

## Planejamento e MRP
- `server/planejamento.ts` + `app/planejamento/`: parâmetros por filial (`pcp_itens_planejamento`; a linha da variante vence a do produto) e previsão mensal (`pcp_previsoes`, 12 meses).
- `lib/mrp.ts` é a conta, sem banco (`liquidar()` item a item, `rodar()` nível a nível pelo `nivel_baixo`). Conferir: `npx tsx lib/mrp.check.ts`. `server/mrp.ts` lê, roda e grava
  `pcp_mrp_execucoes` + `pcp_mrp_sugestoes` (a última concluída vale; as anteriores viram `descartada`). Permissão `pcp.mrp.executar`; só com `usa_mrp`.
- Piso = maior entre mínimo e segurança. As entradas que já existem só são usadas quando o saldo cai abaixo dele, da que chega antes para a que chega depois: a que chega depois da necessidade é antecipada;
  o resto vira ordem nova no lote mínimo/múltiplo, liberada lead time dias antes. Por documento (a OP com grade junta as variantes): sem uso no horizonte = cancelar (OP só planejada ou confirmada;
  compras sempre); primeiro uso mais de `FOLGA_POSTERGAR` (7) dias depois da chegada = postergar para ele. A quantidade não é reduzida (a entrada usada em parte fica inteira).
  A ordem nova de fabricado ou terceirizado vira demanda dos componentes (ficha vigente, `montar()`) na liberação.
- Livre = `livreDe()` (já sem o que as ordens liberadas vão consumir). Pedido = a entregar − reservado em `pcp_op_pedidos`, na data de hoje. A previsão do mês corrente é descontada dos pedidos.
  OPs abertas entram na entrega prevista; as planejadas e firmadas também viram demanda dos materiais no início. Compras: pedido em aberto (− recebido, × fator) e solicitação sem pedido.
- Confirmar (na tela; no banco e no código é `firmar`/`firmada`; só a execução vigente, só pendentes): produzir/terceirizar vira OP planejada (`criar()`, origem `mrp`, início = liberação, entrega = necessidade);
  comprar vira `com_solicitacoes` aberta, uma por data de necessidade (número = maior da filial + 1; decidido em 09/12/2026: o erp-compras ainda não tem a tela);
  antecipar e postergar mudam a `entrega_prevista` da OP e cancelar cancela a OP (`cancelar()` de `server/ops.ts`, pede `pcp.op.cancelar`); no pedido de compra ou solicitação as três só marcam a sugestão
  (o comprador negocia). Descartar só muda o status. O material das OPs mexidas só se acerta no próximo MRP.
- Programação: `lib/programacao.ts` (conta, sem banco; conferir: `npx tsx lib/programacao.check.ts`) + `server/programacao.ts` + `app/programacao/`. Para a frente, a partir de agora,
  com capacidade finita: cada centro tem um posto por linha (`postos`), cada um com as suas ocupações; a operação roda num posto só, nas janelas dos turnos (o intervalo fica no meio do turno;
  parada tira do fim do dia; hora extra vem depois do último turno), atravessa noite e fim de semana sem ser interrompida por outra e entra no primeiro buraco em que cabe, no posto que termina antes.
  A eficiência já está no `tempo_previsto_min`. Por prioridade e entrega, filhas antes da mãe (OP e OF), etapas em sequência e a mesma etapa em paralelo.
  Externa (ou centro externo, ou em terceiro) leva `pcp_ficha_operacoes.lead_time_externo_dias`, senão o `cad_pessoas.lead_time_dias` do fornecedor, senão 1 dia corrido; sem centro, só o tempo dela.
  Grava `inicio_previsto`, `fim_previsto` e `posicao_fila` das operações (só o que mudou: cada UPDATE vai para a auditoria), o início/fim das OFs e o `inicio_previsto` da OP (sem mexer em
  `atualizado_em`, que é a versão da tela de edição). Alerta = fim > entrega.
  O botão pergunta o sentido ("O quanto antes" ou "Perto da entrega", lembrado no navegador). Para trás: cada árvore (OP e OPs filhas) termina até o começo do dia da entrega, o mais tarde
  possível, na ordem inversa; sem entrega, já começada ou sem caber entre agora e a entrega, a árvore toda vai para a frente (e fica com o alerta).
- Gantt (`app/programacao/Gantt.tsx`, React puro; GET `/programacao/gantt?dias=`): uma linha por centro, barra por operação programada. A régua do dia vai do primeiro turno ao último
  de todos os centros (24 h se algum vira o dia). Dia pintado de vermelho = carga > capacidade (`repartir()`: os minutos da operação pelos dias entre início e fim, na proporção da capacidade).
- Arrastar (PUT `/programacao/operacoes/:id`, só operação que não começou ou pausada, início no futuro, de 15 em 15 min) grava o novo início com `programacao_fixa` = 1 e programa a fábrica de novo
  no sentido escolhido por último: as fixas entram primeiro, no horário delas (o fim sai dos turnos), e as outras se encaixam em volta; a etapa seguinte é empurrada. Recusa (e desfaz) se a fixa da
  mesma OP começaria antes de a etapa anterior, a OF filha ou a OP filha ficar pronta (`conflitos` do `programar()`). Para trás, a árvore com fixa que não cabe vai para a frente.
  Arrastar para outra linha troca o centro: só ativo, do mesmo departamento, nunca externo, e não para operação externa ou sem centro. O tempo previsto e o custo da OP não são recalculados.
  "Soltar fixas" (POST `/programacao/soltar`) zera as fixas da filial e programa de novo. Clicar na barra abre a OP (`/ops?abrir=<id>&volta=/programacao`); a fixa tem alfinete.
- Carga semanal (`app/programacao/Carga.tsx`): os mesmos números do Gantt (`/programacao/gantt?dias=`, até 91) somados de segunda a domingo; a primeira semana começa hoje. Verde até 85%, âmbar até 100%, vermelho acima.
  Com `&previstas=1` entra a carga prevista (listrada) das OPs planejadas e firmadas: o roteiro que a liberação geraria (`prever()` de `server/ops.ts`, só leitura, 6 de cada vez, até 300 OPs), espalhado do início
  previsto (ou hoje) até o começo do dia da entrega pela capacidade (`repartir()`); sem entrega, tudo no primeiro dia. É carga sem limite de capacidade (não disputa com as programadas). OP sem roteiro é listada no rodapé.

## Qualidade
- `server/qualidade.ts` + `app/planos-inspecao/`: planos de inspeção do grupo (`pcp_planos_inspecao` + características), permissão `pcp.qualidade`. Amostragem em peças ou % do lote, com os
  defeitos aceitos (Ac), ou total. Medida = mínimo e/ou máximo absolutos (o nominal é só referência); atributo e visual = conforme ou não. Crítica = reprovada segura a etapa seguinte.
- As características são gravadas pelo id: a já medida (`pcp_inspecao_resultados`) não sai do plano (inativar o plano e criar outro).
- Na ficha, o plano é escolhido na operação do roteiro; `inspecao` da operação = o tipo do plano (`nenhuma` sem plano). A liberação copia os dois para `pcp_of_operacoes`.
- Inspeção em processo (`server/inspecoes.ts` + `registrar()` em `server/qualidade.ts`; conta em `lib/qualidade.ts`, conferir: `npx tsx lib/qualidade.check.ts`): com `usa_qualidade`, cada apontamento com boas numa operação
  com plano (`terminar()`: terminal, escritório e retorno de terceiro) cria uma `pcp_inspecoes` pendente do lote. A etapa seguinte (e a entrada no estoque, na última da OF principal) só recebe o que a inspeção
  deixou passar (`passa`/`retida` em `OperacaoConta`): segura o lote pendente e o reprovado (amostragem: o lote todo; total: as peças com defeito). Com algo retido a operação terminada fica `em_inspecao`.
  O que foi apontado antes de haver inspeção passa livre. Na grade a inspeção não tem variante: cada uma passa na proporção.
- Registrar (escritório em Qualidade › Inspeções, `pcp.qualidade`; terminal, operador de papel `inspetor`): amostragem mede a amostra toda; total lança só as peças com defeito. Grava `pcp_inspecao_resultados`,
  e o que ficou retido abre uma `pcp_rnc` (origem inspecao, aberta). O que passou na última operação entra no estoque como no apontamento (`aposApontar()` com o último apontamento bom). A tela manda o lote que via (`mudou`).
- Estornar o apontamento tira a quantidade das inspeções pendentes da operação, da mais nova para a mais antiga (a que zera é apagada); recusa se as já inspecionadas passarem da boa que fica.
  A inspeção não guarda o apontamento: supõe que o estornado é recente.
- RNC (`server/rnc.ts` + `app/rnc/`, `pcp.qualidade`): nasce da inspeção reprovada e do refugo apontado com motivo `gera_rnc` (`rncDoRefugo()` em `terminar()`, origem processo, com o apontamento).
  aberta → em análise (gravar causa raiz, ação corretiva, responsável = usuário do ERP, prazo, custo) → em tratamento (disposição aplicada, não muda mais) → fechada (pede a causa raiz e a OP de retrabalho terminada).
  Cancelar só a aberta por engano, sem disposição e que não é de inspeção.
- Disposições: usar como está (só da inspeção) libera o lote na ordem e dá a entrada se for a última operação (`darEntrada()`); refugo tira da ordem e grava no custo da RNC o custo padrão das peças (sem movimento de
  estoque: as peças nunca entraram); retrabalho cria a OP `tipo retrabalho`, `origem rnc`, já liberada, com uma OF e as operações escolhidas da OF onde apareceu, sem material, no lote e pelo custo padrão da ordem de origem.
  Só a disposição pendente segura a ordem (`retencoes()`); a ordem de origem conclui com menos pelo escritório.
- Reclassificar (segunda linha, outro produto ou variante, pelo mesmo valor): da fábrica, entra no estoque pelo custo padrão da OP (o médio, se a RNC é de um subconjunto), no destino da OP ou o acabado da configuração, no lote da OP
  (`loteDe()`); do estoque, sai pelo médio (`producao_saida`) e entra no produto novo com esse custo, na mesma localização, no lote `<lote>-RNC<filial>-<número>` (ou "0" sem controle de lote).
- RNC à mão (Nova RNC, decidido em 09/12/2026): de um lote com saldo na filial, origem recebimento (fornecedor na descrição), cliente ou auditoria. Disposições: usar como está (só marca), refugo (`transferir()` para a
  `localizacao_refugo_id` da configuração; custo pelo médio na RNC), devolver ao fornecedor (recebimento e auditoria: movimento `saida` pelo médio, o fornecedor na observação; decidido em 09/12/2026: o erp-compras não tem
  devolução, e a NF-e fica para depois) e reclassificar. A localização de onde sai é escolhida na disposição (a RNC não guarda). Movimentos com a referência `pcp_rnc` → a RNC.

## Custo real
- `lib/custo.ts` (`apurar()`) é a conta, sem banco; conferir: `npx tsx lib/custo.check.ts`. `server/custos.ts` lê várias ordens de uma vez (`apuracoes()`), encerra e monta o relatório.
- Real: material = `pcp_consumos` não estornados (devolução abate), pelo custo de cada movimento; mão de obra = minutos apontados × custo-hora do operador (senão o do centro), parada inclusa;
  máquina e GGF = minutos de setup, produção e retrabalho × custo-hora do centro (o do apontamento, senão o da operação). O estornado e o lançamento contrário ficam fora. Terceiros = o real que o retorno
  já soma em `pcp_op_custos`; crédito = entradas de coproduto, subproduto, retalho e sucata. Duas pessoas na mesma máquina contam a máquina duas vezes.
- O padrão é o da liberação (quantidade planejada); a comparação usa o padrão × boa ÷ planejada. Variações: material preço (custo pago − padrão, na quantidade usada), material quantidade
  (usado − previsto, pelo padrão; consumo fora dos materiais da ordem é todo quantidade), eficiência (horas − padrão, pelo custo-hora padrão de MO + máquina + GGF) e o resto (taxas, terceiros, crédito).
  Refugo = refugo apontado × custo padrão unitário, só como medida (já está no material e nas horas).
- Encerrar (aba Custos da OP, `pcp.op.encerrar`): só a concluída, sem remessa com terceiro e sem RNC sem disposição. Grava `valor_real`/`horas_real` por elemento (e a linha `refugo`), `custo_real_unit`
  e `encerrada_em`. A encerrada não aceita lançamento (as gravações só aceitam ordem ativa ou concluída) e mostra o real gravado; não há reabrir. A variação não vai para o médio do estoque.
- Relatório: Produção › Variações de custo (`/custos`), ordens encerradas no período.
- O crédito de subprodutos é positivo (abate); as ordens da demonstração o têm negativo, por isso o `Math.abs` na leitura.

## Acesso
- Entrada pelo Master em `/api/entrar?user=…&e=…&g=…&tema=…&volta=…` (`server/auth.ts`); erro volta para o Master com
  `?erro=`. `volta` só é aceito do `MASTER_URL` do `.env` (sem ele, localhost). Aberto pelo Master (`master=1`), Sair
  fecha a aba dele (`lib/origemMaster.ts`).
- Sessão `iron-session`, cookie `bm_producao_sessao`. Grupo com a edição Lite não entra.
- Permissões em `server/permissoes.ts`, no mecanismo do erp-financ (`sys_permissoes` módulo `PCP` +
  `sys_perfil_permissao`): `pcp.engenharia.editar`, `pcp.engenharia.aprovar`, `pcp.op.criar`, `pcp.op.liberar`, `pcp.op.cancelar`, `pcp.op.encerrar`, `pcp.almoxarifado.requisitar`, `pcp.almox.atender`, `pcp.apontar`, `pcp.apontar.retroativo`, `pcp.terceiros`, `pcp.estornar`, `pcp.config`, `pcp.mrp.executar`, `pcp.qualidade`. Admin e super podem tudo.
  Toda rota que grava chama `exigir(s, chave)`; consultar é livre.
- Ícone e cor iguais ao card do Master (`erp-master/code/src/utils/apps.ts`): `Factory` em verde-limão (`lime-600`).

## Banco
- O app **nunca** cria nem altera tabela: todo DDL é script datado em `../extras/` com o par `_reversao.sql`.
  Aplicados em 08/12/2026: `2026-12-08_localizacao_terceiros.sql` e `2026-12-08_producao_tabelas.sql`.
- Engenharia por `grupo_id` (itens, fichas, operações, motivos); fábrica e documentos por `empresa_id`. O código 0 é
  válido (grupo e empresa de demonstração).
- Toda gravação em `pcp_*` passa por `gravar(s, fn)` (`server/db.ts`): transação com `comAuditoria()`, que faz o
  `SET @pcp_usuario_id, @pcp_origem` lido pelos gatilhos de `pcp_auditoria`. Em deadlock ela repete a função (até 4 vezes): o que não é banco vai depois dela.
- `pcp_auditoria` só aceita INSERT; `pcp_apontamentos`, `pcp_consumos` e `pcp_producoes` recusam DELETE.
- Não alterar `cad_*`, `est_*`, `ven_*` nem `com_*`. O kit de venda (`cad_produtos_composicao`) não é ficha técnica.
- Localização `terceiros`: conta no custo médio e no valor do estoque, fora do disponível e da localização padrão.

## Fora do escopo por enquanto
As Fases 2 e 3 estão prontas (apontamento, baixa automática e coletor, pedidos e reserva, séries e rastreabilidade).
Fase 4 em andamento: envio e retorno de terceiros, material de clientes e ordem de corte prontos; falta a NF-e de remessa e de retorno (pelo erp-nfe; CFOP e natureza com o contador).
Qualidade e custo real prontos; falta a NF-e de devolução ao fornecedor (RNC) e levar a variação ao custo médio (pede um movimento de ajuste de custo no erp-estoque).
Não usar nada de `D:\projetos\producaoLite`: é um sistema independente (decidido em 09/12/2026). Nada do ERP Delphi é importado: aqui é tudo novo.
- Perfil do BM-Master (`sys_perfis.acessos`, só para nível user): libera módulos (`server/moduloLiberado.ts`) e opções do menu (`opcoesDoPerfil`, vai em `opcoes` no `/api/user`; `components/Sidebar.tsx` esconde e `LayoutApp.tsx` redireciona). Perfis são por grupo: `server/permissoes.ts` lista e grava só os do grupo da sessão.
- Login: "Manter Conectado" (`producao_manter`; ligado, cookie e selo da sessão de 30 dias via `abrirSessao(..., manter)`), último usuário (`producao_ultimo_login`) e senha lembrada: o login devolve `lembrete` (senha cifrada AES-GCM por `server/lembrete.ts`, chave do `SESSION_SECRET`, presa ao login), guardado em `producao_lembrete` e enviado no lugar da `senha`. Sair não apaga os dois últimos.
