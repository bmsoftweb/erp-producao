# Histórico de versões

Mais recente primeiro. PATCH a cada envio ao GitHub; MAJOR/MINOR só quando pedido.

## 0.1.17 — 2026-12-23

- Fichas técnicas, aba Anexos: o arquivo enviado vai para o armazenamento da VPS (storage.bmsofterp.com.br), até 25 MB; os enviados antes continuam abrindo de onde estavam.
- Envio pelo servidor (POST /api/fichas/:id/anexos/arquivo), sem o envio direto ao Vercel Blob; server/arquivos.ts.

## 0.1.16 — 2026-12-14

- Entrada (login e link do Master): o banco do login é procurado sempre a partir do banco padrão. A sessão antiga do navegador ("Manter Conectado" de um banco que não existe mais, como o bmerp_000000) não derruba mais a entrada com "Banco de dados indisponível".
- Banco padrão do ERP passa a ser o bmerp_000001.

## 0.1.15 — 2026-12-10

- Login: "Manter Conectado" (sessão de 30 dias, até Sair), o último usuário já preenchido e a senha lembrada cifrada pelo servidor (o campo mostra só pontinhos; senha trocada pede de novo). Campos que o navegador reconhece para salvar a senha.
- Saiu o "Lembrar neste dispositivo" (guardava a senha só em base64).

## 0.1.14 — 2026-12-10

- Menu e acesso pelo perfil do BM-Master (perfis por grupo): o operador só vê e abre as opções do menu que o perfil libera; sem o módulo no perfil, não entra.
- Permissões por perfil: só os perfis do grupo da sessão.

## 0.1.13 — 2026-12-10

- Entrada automática (`/api/entrar`): aceita `ir=/<tela>` e abre o módulo direto nela (cards de tela do organograma do Master).

## 0.1.12 — 2026-12-10

- Modo claro/escuro: os Produtos do erp-estoque abrem no mesmo modo da Produção (`comTema` em `lib/api.ts`).

## 0.1.11 — 2026-12-09

- Ligar a uma OP: o que a OP já produziu e está livre no estoque fica reservado para o pedido na hora; o resto vem nas próximas entradas.

## 0.1.10 — 2026-12-09

- Pedidos a produzir: "Ligar a uma OP" faz uma OP aberta do mesmo produto e variante atender o item do pedido, até o livre da OP e a falta do pedido; a reserva vem nas próximas entradas.

## 0.1.9 — 2026-12-09

- Lista de separação da requisição (A4): o que falta entregar, de que localização e lote tirar (o que vence antes primeiro), na ordem das localizações, com o código para o terminal; "Separar" já abre a lista.
- Impressão da ficha técnica (A4): estrutura em árvore em todos os níveis, roteiro com instruções e anexos, subprodutos; escolha da variante e custos opcionais.

## 0.1.8 — 2026-12-09

- Documentação: o pedido do erp-vendas (0.1.28) mostra o item em produção e bloqueia alterar o item que já tem OP.
- Documentação: nada do ERP Delphi é importado (tudo novo) e o producaoLite é um sistema independente.

## 0.1.7 — 2026-12-09

- Qualidade: planos de inspeção por operação (amostragem ou 100%, medidas, atributos e visual) e inspeção em processo, no escritório e no terminal (operador inspetor); o lote pendente ou reprovado fica retido na ordem.
- Não conformidades (RNC): abertas pela inspeção reprovada, pelo refugo com motivo que gera RNC ou à mão (lote em estoque); análise com causa raiz, ação corretiva, responsável e prazo.
- Disposições da RNC: usar como está, refugo, retrabalho (OP de retrabalho já liberada), reclassificar para outro produto ou variante e devolver ao fornecedor (saída do estoque; a NF-e ainda é feita fora).
- Custo real: aba Custos da OP com padrão × real por elemento e as variações (preço e quantidade do material, eficiência, taxas); "Encerrar a ordem" grava o custo real (permissão nova pcp.op.encerrar).
- Relatório Variações de custo das ordens encerradas no período.
- Entrada de dados em formato de planilha sem a barra colorida à esquerda.

## 0.1.6 — 2026-12-09

- Planejamento: parâmetros por item e filial (mínimo, segurança, lote, lead time) e previsão de vendas mensal.
- MRP: calcula a necessidade nível a nível (pedidos, previsão, estoque, OPs e compras em aberto) e sugere produzir, terceirizar, comprar ou antecipar; confirmar gera a OP planejada ou a solicitação de compra.
- Programação da fábrica com capacidade finita pelos turnos e postos de cada centro, para a frente ("o quanto antes") ou para trás ("perto da entrega"), com o prazo das operações externas.
- Gantt por centro: arrastar a barra fixa a operação (com alfinete) e empurra as seguintes; arrastar para outra linha troca o centro no mesmo departamento; "Soltar fixas"; clicar abre a OP.
- Carga semanal por centro, com a carga prevista das OPs planejadas e confirmadas (listrada); grade de linhas no Gantt e na carga.
- "Firmar" passa a se chamar "Confirmar" (OP e sugestões do MRP).

## 0.1.5 — 2026-12-09

- Tela da OP, aba OPs filhas: traz também as netas, cada uma abaixo da mãe, com recuo e seta no produto.

## 0.1.4 — 2026-12-09

- Tela da OP: a OF filha vem recuada por inteiro (cabeçalho e operações), com seta, mais recuo a cada nível.

## 0.1.3 — 2026-12-09

- Ordens de produção: + e − na 1ª coluna para recolher e abrir as OPs filhas, e linha dupla separando cada OP mãe com as filhas.

## 0.1.2 — 2026-12-09

- Ordens de produção: a OP filha aparece logo abaixo da OP que a gerou, com recuo e seta no produto (mais recuo a cada nível).

## 0.1.1 — 2026-12-09

- Almoxarifados e requisições de material: geradas na liberação da ordem, pedidas depois ou avulsas (sem ordem), em fila por prioridade e data, com o disponível de cada item.
- Entrega das requisições com baixa no estoque pelo custo médio, por lote (o que vence antes primeiro; o vencido é recusado), total ou parcial; devolução de sobra e estorno pelo custo da entrega, com motivo.
- Entrada de produção pelo escritório, total ou parcial: o pronto entra pelo custo padrão, os subprodutos pelo rateio e os materiais de baixa automática saem pelo custo médio; conclusão da ordem e estorno da entrada inteira.
- Apontamento no escritório e no terminal do chão de fábrica (`/chao`, ativado em Fábrica › Terminais, com crachá e PIN): situação das operações por etapa, baixa automática ao apontar, entrada do pronto na última operação, estorno e separação de requisições pelo almoxarife.
- Pedidos a produzir: itens dos pedidos de venda que a fábrica faz, geração das OPs e reserva do pronto para o pedido, com alerta de pedido alterado.
- Números de série e rastreabilidade (de onde veio e para onde foi, por série, lote ou OP); impressão da OP, OFs por setor, folha de processo, etiquetas, crachás e placas.
- Terceiros: remessa de peças e material para fora, retorno total ou parcial (o serviço soma no custo da ordem), cancelamento, estorno e saldo com cada terceiro. Ainda sem nota fiscal.
- Material de clientes em nosso poder: recebimento, uso na liberação das ordens sem custo, produto pronto fora do estoque e devolução ao cliente, com estorno.
- Ordens de corte: junta OPs com grade que usam o mesmo tecido; enfestos com rolo, risco, camadas e peças por tamanho; ficha de corte impressa; o consumo real baixa o tecido, repartido entre as OPs, com estorno.

## 0.1.0 — 2026-12-08

- Esqueleto do módulo, a partir do erp-compras: entrada pelo BM-Master, menu (Engenharia, Fábrica e Configurações), permissões por perfil e usuário da sessão na auditoria (`pcp_auditoria`).
- Cadastros da fábrica: departamentos em árvore, calendários (turnos e exceções), centros de trabalho com a capacidade por dia, operadores (crachá, PIN e centros), operações padrão e motivos, com a lista de motivos sugeridos.
- Configurações da filial: o que ela usa (o desligado some das telas), tolerâncias e localizações padrão; aba Permissões, por perfil, para administradores.
- Itens: classificação industrial dos produtos do grupo (tipo, suprimento, política, baixa e refugo), filtro "sem classificação", onde é usado e atalho para o erp-estoque.
- Fichas técnicas por revisão: componentes com regras de grade, roteiro, subprodutos e anexos; aprovação com conferência de ciclo e de fichas faltantes; comparação de revisões.
- Árvore do produto com quantidades e custos, lista explodida com exportação em CSV e onde é usado.
- Ordens de produção: inclusão manual, com grade; firmar, liberar e cancelar. A liberação mostra antes o que será gerado e o que falta no estoque, e cria as OFs, o roteiro, os materiais, o custo padrão, o lote do acabado e as ordens dos subconjuntos feitos para estoque.
- Acesso por módulo: o login, a entrada pelo BM-Master e a sessão já aberta conferem se o módulo está liberado para a empresa (`sys_empresas_modulos`, no BM-Master) e, para o operador, também para o usuário (`sys_usuarios_modulos`). Nada marcado = liberado; o super sempre entra.
