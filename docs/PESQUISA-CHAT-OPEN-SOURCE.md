# Pesquisa: chat open source com Claude + Codex para embutir no Carcará

Data: 14/12/2026. Situação: pesquisa feita, **nada instalado nem executado**; falta o Ygor escolher.
Dados de estrelas/licença/atividade: API do GitHub em 14/12/2026. O restante veio da leitura
do código e dos docs de cada repo (T3 Code no commit `ed917ee4`).

Complementa `docs/superpowers/specs/2026-10-22-chat-nativo-multi-ia-design.md` (chat nativo,
aprovado em outubro, `electron/chat/` ainda não existe).

## Apps prontos

| Projeto                                              | Estrelas | Licença    | Claude / Codex           | Observação                                                              |
| ---------------------------------------------------- | -------- | ---------- | ------------------------ | ----------------------------------------------------------------------- |
| [T3 Code](https://github.com/pingdotgg/t3code)       | 100 mil  | MIT        | Agent SDK / app-server   | Servidor local + web. Também Antigravity, OpenCode, Cursor, Grok. pt-BR |
| [AionUi](https://github.com/iOfficeAI/AionUi)        | 35 mil   | Apache-2.0 | sim / sim                | App completo; sem push desde 05/11                                      |
| [CloudCLI](https://github.com/siteboon/claudecodeui) | 15 mil   | AGPL-3.0   | sim / sim                | AGPL conflita com o Carcará MIT se o código for incorporado             |
| [1Code](https://github.com/21st-dev/1code)           | 5,5 mil  | Apache-2.0 | sim / sim                | Arquivado                                                               |
| [Modex](https://github.com/TypeSafeAI/modex)         | 7        | MIT        | `claude -p` / app-server | Electron + React                                                        |
| [Carbon](https://github.com/Achour/carbon)           | 1        | MIT        | Agent SDK / Codex SDK    | Electron + React; distribuído só para macOS                             |

## Peças para montar

- [acp-components](https://github.com/zvzuola/acp-components) (MIT, 71 estrelas, v0.1.0): componentes
  React de chat para o protocolo ACP: permissão, diff, sessões, temas.
- [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp) e
  [codex-acp](https://github.com/agentclientprotocol/codex-acp) (Apache-2.0): deixam Claude e Codex
  falando o mesmo protocolo. Usam o Agent SDK e o Codex CLI.
- [assistant-ui](https://github.com/assistant-ui/assistant-ui) (MIT, 13,6 mil): já usamos (0.14.26; a atual é 0.15.40).

## T3 Code: como embutir

- `t3` (npm) sobe servidor HTTP/WebSocket e a interface web. Flags úteis: `--port`, `--host`,
  `--no-browser`, `--base-dir` (dados separados), `--auto-bootstrap-project-from-cwd`, `--bootstrap-fd`.
- **iframe não funciona**: o HTML vai com `X-Frame-Options: DENY` e `frame-ancestors 'none'`
  (`apps/server/src/http.ts`). Abrir como página principal de um `WebContentsView`, que o Carcará
  já usa no Preview, não é afetado por esses cabeçalhos.
- O acesso exige pareamento por token (`t3 auth`, rota `/pair`): o Carcará teria de fazer isso sozinho.
- Temas e CSS customizado existem; importa sessões existentes do Claude e do Codex (tela de boas-vindas).
- Telemetria ligada por padrão: subir com `DO_NOT_TRACK=1`.
- Marca: o MIT não cobre nome e logo. Distribuir versão modificada exige trocar a marca e deixar
  claro que não é oficial (`TRADEMARK.md`).
- Riscos: versão 0.1.x com mudanças rápidas; interface de app inteiro (barra lateral, projetos, git)
  que repete parte do Carcará; ponte com abas, Kanban e "mandar para o chat" teria de ser criada.

## Assinatura (vale para TODAS as opções com Claude)

- Uso pelo Agent SDK e `claude -p` continua saindo do limite do plano
  ([suporte](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)).
- A Anthropic não permite que terceiros ofereçam login do claude.ai nos próprios apps, inclusive
  com o Agent SDK ([SDK](https://code.claude.com/docs/en/agent-sdk/overview)), mas não impede o usuário
  de entrar no binário **sem modificação** do Claude Code com a própria assinatura
  ([legal](https://code.claude.com/docs/en/legal-and-compliance)).
- Um app aberto que só aciona o `claude` do usuário **não é tratado de forma explícita**: zona cinzenta.
  O terminal atual é o caminho mais seguro e deve continuar como padrão.
- Codex: o [app-server](https://learn.chatgpt.com/docs/app-server) é documentado para integração em
  produto próprio.

## Opções

|                                         | Prós                                                             | Contras                                                       |
| --------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| **A. T3 Code embutido**                 | Chat pronto e mantido por terceiros; Claude, Codex e Antigravity | Interface repetida, marca, pareamento, pouco controle         |
| **B. acp-components + adaptadores ACP** | Um protocolo só; visual nosso; fica dentro do React              | Biblioteca 0.1.0 e pequena; traz i18next e dependências novas |
| **C. Chat nativo (spec de outubro)**    | Controle total; integra com abas e Kanban                        | Mais trabalho; Codex só na fase 4                             |

## Recomendação

Testar A como plugin local opcional (contrato em `electron/plugins/README.md`), sem mexer no chat
atual. Critérios: sobe sozinho no projeto certo, pareia sem ação do usuário, aceita o tema, a conversa
sobrevive à troca de projeto, e a interface repetida não incomoda. Se reprovar, seguir com C usando os
adaptadores ACP no lugar de um adaptador próprio por IA, e o T3 Code como referência de código (MIT).

Nesta máquina: `claude` 2.1.346 instalado; `codex` não está no PATH, precisa instalar para testar.
