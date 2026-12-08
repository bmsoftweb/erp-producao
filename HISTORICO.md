# Histórico de versões

Mais recente primeiro. PATCH a cada envio ao GitHub; MAJOR/MINOR só quando pedido.

## 0.1.0 — 2026-12-08

- Esqueleto do módulo, a partir do erp-compras: entrada pelo BM-Master, menu (Engenharia, Fábrica e Configurações), permissões por perfil e usuário da sessão na auditoria (`pcp_auditoria`).
- Cadastros da fábrica: departamentos em árvore, calendários (turnos e exceções), centros de trabalho com a capacidade por dia, operadores (crachá, PIN e centros), operações padrão e motivos, com a lista de motivos sugeridos.
- Configurações da filial: o que ela usa (o desligado some das telas), tolerâncias e localizações padrão; aba Permissões, por perfil, para administradores.
- Itens: classificação industrial dos produtos do grupo (tipo, suprimento, política, baixa e refugo), filtro "sem classificação", onde é usado e atalho para o erp-estoque.
- Fichas técnicas por revisão: componentes com regras de grade, roteiro, subprodutos e anexos; aprovação com conferência de ciclo e de fichas faltantes; comparação de revisões.
- Árvore do produto com quantidades e custos, lista explodida com exportação em CSV e onde é usado.
- Ordens de produção: inclusão manual, com grade; firmar, liberar e cancelar. A liberação mostra antes o que será gerado e o que falta no estoque, e cria as OFs, o roteiro, os materiais, o custo padrão, o lote do acabado e as ordens dos subconjuntos feitos para estoque.
- Acesso por módulo: o login, a entrada pelo BM-Master e a sessão já aberta conferem se o módulo está liberado para a empresa (`sys_empresas_modulos`, no BM-Master) e, para o operador, também para o usuário (`sys_usuarios_modulos`). Nada marcado = liberado; o super sempre entra.
