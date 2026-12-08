import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { PoolConnection } from 'mysql2/promise';
import { masterPool as pool } from './db.js';
import { ativoDe, cadastro, ligado } from './cadastro.js';
import { flag, numero, obrigatorio, opcao, texto } from './campos.js';
import { grupoDa } from './empresa.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { erroDosTurnos, type Turno } from '../lib/calendario.js';

/** Cadastros da fábrica, por filial: departamentos, calendários, centros de trabalho e operadores */

const NIVEIS = ['setor', 'grupo', 'subgrupo'] as const;
const TIPOS_CENTRO = ['maquina', 'celula', 'linha', 'bancada', 'manual', 'externo'] as const;
const TIPOS_EXCECAO = ['feriado', 'parada', 'hora_extra'] as const;
const PAPEIS = ['operador', 'lider', 'almoxarife', 'inspetor'] as const;
const DINHEIRO = { max: 9999999999, casas: 4 };

/** Recusa a mudança enquanto houver registro ativo apontando para ele */
async function semUso(c: PoolConnection, tabela: 'pcp_departamentos' | 'pcp_centros_trabalho', coluna: string, id: number, mensagem: string) {
  const [l]: any = await c.query(`SELECT codigo, nome FROM ${tabela} WHERE ${coluna} = ? AND ativo = 1 ORDER BY codigo LIMIT 3`, [id]);
  if (l.length) falha(`${mensagem}: ${l.map((x: any) => `${x.codigo} ${x.nome}`).join(', ')}.`, 409);
}

export function createFabricaRouter() {
  const r = Router();

  /** Usuários do grupo, para o responsável do departamento e o vínculo do operador */
  r.get('/usuarios', rota(async (_req, _res, s) => {
    const [l] = await pool.query("SELECT id, COALESCE(NULLIF(nome, ''), login) AS nome, login, ativo FROM sys_usuarios WHERE grupo_id = ? ORDER BY nome", [grupoDa(s)]);
    return l;
  }));

  // ---------------------------------------------------------------- departamentos (setor → grupo → subgrupo)
  cadastro(r, {
    caminho: 'departamentos', tabela: 'pcp_departamentos', dono: 'empresa_id', permissao: 'pcp.config',
    repetido: 'Já existe um departamento com esse código (pode estar inativo).',
    listar: async (empresa) => (await pool.query(
      `SELECT d.id, d.pai_id, d.nivel, d.codigo, d.nome, d.centro_custo, d.responsavel_id, d.ordem_impressao, d.ativo,
              COALESCE(NULLIF(u.nome, ''), u.login) AS responsavel
         FROM pcp_departamentos d LEFT JOIN sys_usuarios u ON u.id = d.responsavel_id
        WHERE d.empresa_id = ? ORDER BY d.ordem_impressao, d.codigo`, [empresa]))[0],
    ler: async (b, { c, empresa, grupo, id, antes }) => {
      const pai = await ligado(c, b?.pai_id, 'Departamento pai', 'pcp_departamentos', 'empresa_id', empresa, antes?.pai_id);
      // O nível sai da posição na árvore; mudando o pai, os de baixo acompanham
      const [todos]: any = await c.query('SELECT id, pai_id, nivel FROM pcp_departamentos WHERE empresa_id = ? FOR UPDATE', [empresa]);
      const abaixo: { id: number; profundidade: number }[] = [];
      const descer = (de: number, profundidade: number) => {
        for (const f of todos.filter((d: any) => d.pai_id === de)) {
          abaixo.push({ id: f.id, profundidade });
          descer(f.id, profundidade + 1);
        }
      };
      if (id) descer(id, 1);
      if (pai && (pai === id || abaixo.some((d) => d.id === pai))) falha('Departamento pai: não pode ser ele mesmo nem um que esteja dentro dele.');
      const nivel = pai ? NIVEIS.indexOf(todos.find((d: any) => d.id === pai).nivel) + 1 : 0;
      if (nivel + Math.max(0, ...abaixo.map((d) => d.profundidade)) > 2) falha('A árvore vai até o subgrupo: escolha um pai de nível mais alto.');
      for (const d of abaixo) await c.query('UPDATE pcp_departamentos SET nivel = ? WHERE id = ?', [NIVEIS[nivel + d.profundidade], d.id]);
      return {
        pai_id: pai,
        nivel: NIVEIS[nivel],
        codigo: obrigatorio(b?.codigo, 'Código', 20),
        nome: obrigatorio(b?.nome, 'Nome', 80),
        centro_custo: texto(b?.centro_custo, 'Centro de custo', 30),
        responsavel_id: await ligado(c, b?.responsavel_id, 'Responsável', 'sys_usuarios', 'grupo_id', grupo, antes?.responsavel_id),
        ordem_impressao: numero(b?.ordem_impressao, 'Ordem de impressão', { max: 65535 }),
      };
    },
    aoInativar: async ({ c, id }) => {
      await semUso(c, 'pcp_departamentos', 'pai_id', id, 'Há departamentos ativos dentro deste');
      await semUso(c, 'pcp_centros_trabalho', 'departamento_id', id, 'Há centros de trabalho ativos neste departamento');
    },
  });

  // ---------------------------------------------------------------- calendários
  cadastro(r, {
    caminho: 'calendarios', tabela: 'pcp_calendarios', dono: 'empresa_id', permissao: 'pcp.config',
    repetido: 'Já existe um calendário com esse nome (pode estar inativo).',
    listar: async (empresa) => {
      const [cal]: any = await pool.query('SELECT id, nome, padrao, ativo FROM pcp_calendarios WHERE empresa_id = ? ORDER BY padrao DESC, nome', [empresa]);
      const [turnos]: any = await pool.query(
        `SELECT t.calendario_id, t.dia_semana, t.turno, TIME_FORMAT(t.hora_inicio, '%H:%i') AS hora_inicio, TIME_FORMAT(t.hora_fim, '%H:%i') AS hora_fim, t.intervalo_min
           FROM pcp_calendario_turnos t JOIN pcp_calendarios c ON c.id = t.calendario_id WHERE c.empresa_id = ? ORDER BY t.dia_semana, t.turno`, [empresa]);
      const [excecoes]: any = await pool.query(
        'SELECT x.calendario_id, x.data, x.tipo, x.horas, x.descricao FROM pcp_calendario_excecoes x JOIN pcp_calendarios c ON c.id = x.calendario_id WHERE c.empresa_id = ? ORDER BY x.data, x.tipo', [empresa]);
      const de = (l: any[], id: number) => l.filter((x) => x.calendario_id === id).map(({ calendario_id: _, ...x }) => x);
      return cal.map((k: any) => ({ ...k, turnos: de(turnos, k.id), excecoes: de(excecoes, k.id) }));
    },
    ler: async (b, { c, empresa, id, antes }) => {
      const [outros]: any = await c.query('SELECT id FROM pcp_calendarios WHERE empresa_id = ? AND padrao = 1 AND id <> ? FOR UPDATE', [empresa, id ?? 0]);
      const ativo = ativoDe(b);
      if (antes?.padrao && !flag(b?.padrao)) falha('Este é o calendário padrão: para trocar, marque outro como padrão.');
      // Sempre um padrão por filial: o primeiro calendário já nasce padrão
      const padrao = flag(b?.padrao) || (ativo && !outros.length ? 1 : 0);
      if (padrao && !ativo) falha('O calendário padrão não pode ficar inativo: marque outro como padrão antes.');
      if (padrao && outros.length) await c.query('UPDATE pcp_calendarios SET padrao = 0 WHERE empresa_id = ? AND id <> ?', [empresa, id ?? 0]);
      return { nome: obrigatorio(b?.nome, 'Nome', 60), padrao };
    },
    filhos: async (b, { c, id }) => {
      const hora = (v: unknown): string => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : falha('Turnos: informe o início e o fim (hh:mm).'));
      const turnos: Turno[] = (Array.isArray(b?.turnos) ? b.turnos : []).map((t: any) => ({
        dia_semana: numero(t?.dia_semana, 'Dia da semana', { min: 1, max: 7 }),
        turno: numero(t?.turno, 'Turno', { min: 1, max: 9 }),
        hora_inicio: hora(t?.hora_inicio),
        hora_fim: hora(t?.hora_fim),
        intervalo_min: numero(t?.intervalo_min, 'Intervalo', { max: 1439 }),
      }));
      if (!turnos.length) falha('Informe ao menos um turno.');
      if (new Set(turnos.map((t) => `${t.dia_semana}|${t.turno}`)).size < turnos.length) falha('Há turno repetido no mesmo dia.');
      const erro = erroDosTurnos(turnos);
      if (erro) falha(erro);
      const excecoes: any[][] = (Array.isArray(b?.excecoes) ? b.excecoes : []).map((x: any) => {
        const tipo = opcao(x?.tipo, TIPOS_EXCECAO, 'Exceção');
        // Feriado é o dia inteiro; parada sem horas também
        const horas = tipo === 'feriado' ? null : numero(x?.horas, 'Horas da exceção', { max: 24, casas: 2 }) || null;
        if (tipo === 'hora_extra' && !horas) falha('Hora extra: informe quantas horas.');
        return [id, dataIso(x?.data, 'Data da exceção'), tipo, horas, texto(x?.descricao, 'Descrição da exceção', 80)];
      });
      if (new Set(excecoes.map((x) => `${x[1]}|${x[2]}`)).size < excecoes.length) falha('Há duas exceções do mesmo tipo na mesma data.');
      // Ninguém aponta para as linhas de turno e exceção: regravar tudo é mais simples que comparar
      await c.query('DELETE FROM pcp_calendario_turnos WHERE calendario_id = ?', [id]);
      await c.query('DELETE FROM pcp_calendario_excecoes WHERE calendario_id = ?', [id]);
      await c.query('INSERT INTO pcp_calendario_turnos (calendario_id, dia_semana, turno, hora_inicio, hora_fim, intervalo_min) VALUES ?', [
        turnos.map((t) => [id, t.dia_semana, t.turno, t.hora_inicio, t.hora_fim, t.intervalo_min]),
      ]);
      if (excecoes.length) await c.query('INSERT INTO pcp_calendario_excecoes (calendario_id, data, tipo, horas, descricao) VALUES ?', [excecoes]);
    },
    aoInativar: async ({ c, id, antes }) => {
      if (antes.padrao) falha('O calendário padrão não pode ser excluído: marque outro como padrão antes.', 409);
      await semUso(c, 'pcp_centros_trabalho', 'calendario_id', id, 'Há centros de trabalho ativos neste calendário');
    },
  });

  // ---------------------------------------------------------------- centros de trabalho
  cadastro(r, {
    caminho: 'centros', tabela: 'pcp_centros_trabalho', dono: 'empresa_id', permissao: 'pcp.config',
    repetido: 'Já existe um centro de trabalho com esse código (pode estar inativo).',
    listar: async (empresa) => (await pool.query(
      `SELECT c.id, c.departamento_id, c.pai_id, c.codigo, c.nome, c.tipo, c.calendario_id, c.postos, c.eficiencia_pct, c.setup_padrao_min,
              c.custo_hora_maquina, c.custo_hora_mo, c.taxa_ggf_hora, c.pessoa_id, c.localizacao_id, c.ativo,
              d.nome AS departamento, p.nome AS pai, f.nome AS pessoa
         FROM pcp_centros_trabalho c
         JOIN pcp_departamentos d ON d.id = c.departamento_id
         LEFT JOIN pcp_centros_trabalho p ON p.id = c.pai_id
         LEFT JOIN cad_pessoas f ON f.id = c.pessoa_id
        WHERE c.empresa_id = ? ORDER BY c.codigo`, [empresa]))[0],
    ler: async (b, { c, empresa, grupo, id, antes }) => {
      const tipo = opcao(b?.tipo, TIPOS_CENTRO, 'Tipo');
      const agrupa = tipo === 'celula' || tipo === 'linha';
      const pai = await ligado(c, b?.pai_id, 'Célula ou linha', 'pcp_centros_trabalho', 'empresa_id', empresa, antes?.pai_id, "AND tipo IN ('celula', 'linha')");
      if (pai && (agrupa || tipo === 'externo')) falha('Só máquina, bancada ou posto manual fica dentro de uma célula ou linha.');
      if (id && !agrupa) await semUso(c, 'pcp_centros_trabalho', 'pai_id', id, 'Este centro precisa continuar célula ou linha, porque há outros dentro dele');
      let pessoa: number | null = null;
      if (tipo === 'externo') {
        pessoa = idOuNull(b?.pessoa_id) ?? falha('Centro externo: informe o fornecedor.');
        const [[ok]]: any = await c.query(
          'SELECT 1 FROM cad_pessoas WHERE id = ? AND grupo_id = ? AND (id = ? OR (is_fornecedor = 1 AND COALESCE(ativo, 1) = 1 AND date_delete IS NULL))', [pessoa, grupo, antes?.pessoa_id ?? 0]);
        if (!ok) falha('Fornecedor não encontrado neste grupo.');
      }
      return {
        departamento_id: (await ligado(c, b?.departamento_id, 'Departamento', 'pcp_departamentos', 'empresa_id', empresa, antes?.departamento_id)) ?? falha('Informe o departamento.'),
        pai_id: pai,
        codigo: obrigatorio(b?.codigo, 'Código', 20),
        nome: obrigatorio(b?.nome, 'Nome', 80),
        tipo,
        calendario_id: await ligado(c, b?.calendario_id, 'Calendário', 'pcp_calendarios', 'empresa_id', empresa, antes?.calendario_id),
        postos: numero(b?.postos, 'Postos', { min: 1, max: 9999 }),
        eficiencia_pct: numero(b?.eficiencia_pct, 'Eficiência', { min: 0.01, max: 999.99, casas: 2 }),
        setup_padrao_min: numero(b?.setup_padrao_min, 'Setup padrão', { max: 9999999, casas: 2 }),
        custo_hora_maquina: numero(b?.custo_hora_maquina, 'Custo-hora da máquina', DINHEIRO),
        custo_hora_mo: numero(b?.custo_hora_mo, 'Custo-hora da mão de obra', DINHEIRO),
        taxa_ggf_hora: numero(b?.taxa_ggf_hora, 'GGF por hora', DINHEIRO),
        pessoa_id: pessoa,
        localizacao_id: await ligado(c, b?.localizacao_id, 'Estoque de linha', 'cad_produtos_localizacoes', 'empresa_id', empresa, antes?.localizacao_id, "AND tipo NOT IN ('virtual', 'terceiros')"),
      };
    },
    aoInativar: ({ c, id }) => semUso(c, 'pcp_centros_trabalho', 'pai_id', id, 'Há centros ativos dentro deste'),
  });

  // ---------------------------------------------------------------- operadores
  cadastro(r, {
    caminho: 'operadores', tabela: 'pcp_operadores', dono: 'empresa_id', permissao: 'pcp.config',
    repetido: 'Já existe um operador com esse crachá (pode estar inativo).',
    // O hash do PIN não sai do servidor: a tela só sabe se há PIN
    listar: async (empresa) => {
      const [l]: any = await pool.query(
        `SELECT o.id, o.nome, o.matricula, o.cracha, o.pin_hash IS NOT NULL AS tem_pin, o.usuario_id, o.departamento_id, o.custo_hora, o.papel, o.ativo,
                d.nome AS departamento, u.login AS usuario
           FROM pcp_operadores o LEFT JOIN pcp_departamentos d ON d.id = o.departamento_id LEFT JOIN sys_usuarios u ON u.id = o.usuario_id
          WHERE o.empresa_id = ? ORDER BY o.nome`, [empresa]);
      const [v]: any = await pool.query('SELECT x.operador_id, x.centro_trabalho_id FROM pcp_operador_centros x JOIN pcp_operadores o ON o.id = x.operador_id WHERE o.empresa_id = ?', [empresa]);
      return l.map((o: any) => ({ ...o, centros: v.filter((x: any) => x.operador_id === o.id).map((x: any) => x.centro_trabalho_id) }));
    },
    ler: async (b, { c, empresa, grupo, antes }) => {
      const pin = String(b?.pin ?? '');
      if (pin && !/^\d{4,6}$/.test(pin)) falha('PIN: de 4 a 6 números.');
      return {
        nome: obrigatorio(b?.nome, 'Nome', 80),
        matricula: texto(b?.matricula, 'Matrícula', 20),
        cracha: obrigatorio(b?.cracha, 'Crachá', 40),
        // Em branco mantém o gravado
        ...(pin ? { pin_hash: await bcrypt.hash(pin, 10) } : flag(b?.remover_pin) ? { pin_hash: null } : {}),
        usuario_id: await ligado(c, b?.usuario_id, 'Usuário do ERP', 'sys_usuarios', 'grupo_id', grupo, antes?.usuario_id),
        departamento_id: await ligado(c, b?.departamento_id, 'Departamento', 'pcp_departamentos', 'empresa_id', empresa, antes?.departamento_id),
        // Zero ou vazio = o custo de mão de obra do centro
        custo_hora: numero(b?.custo_hora, 'Custo-hora', DINHEIRO) || null,
        papel: opcao(b?.papel, PAPEIS, 'Papel'),
      };
    },
    filhos: async (b, { c, empresa, id }) => {
      const ids = [...new Set((Array.isArray(b?.centros) ? b.centros : []).map(idOuNull).filter(Boolean))] as number[];
      if (ids.length) {
        const [ok]: any = await c.query('SELECT id FROM pcp_centros_trabalho WHERE empresa_id = ? AND id IN (?)', [empresa, ids]);
        if (ok.length < ids.length) falha('Centro de trabalho não encontrado nesta filial.');
      }
      await c.query('DELETE FROM pcp_operador_centros WHERE operador_id = ?', [id]);
      if (ids.length) await c.query('INSERT INTO pcp_operador_centros (operador_id, centro_trabalho_id) VALUES ?', [ids.map((x) => [id, x])]);
    },
  });

  return r;
}
