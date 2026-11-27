# Revisão do layout e do navegador (WebContentsView), 26/11/2026

Pedido do Ygor (áudio transcrito, 26/11). Situação de cada ponto:

| #   | Ponto                                         | Causa encontrada                                                                                                                                                                                                            | Correção                                                                                                                                                    |
| --- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | F12 abre uma janela "DevTools" branca e solta | O dock rodava 2x por abertura (toggle + efeito). No 2º, `setDevToolsWebContents` com o DevTools já aberto é ignorado pelo Chromium e o host novo fica em branco (provado em Electron 33, experimento `single/double/fixed`) | main fecha o DevTools antes de re-encaixar; renderer encaixa uma vez só; "Inspecionar" com ele aberto só inspeciona                                         |
| 2   | Bolinhas da divisória feias                   | círculos soltos ao lado da linha                                                                                                                                                                                            | aba única colada na linha (lado reto na divisória, cantos redondos pro lado do chat) com ‹ ⠿ ›                                                              |
| 3   | Fechou um painel e não acha como reabrir      | a bolinha de reabrir ficava metade sob o site (a view desenha por cima)                                                                                                                                                     | faixa fina e inteira na borda, com aba de reabrir sempre visível                                                                                            |
| 4   | Largura durante o arraste                     | —                                                                                                                                                                                                                           | camada sobre o Preview durante o arraste com a largura em px e a faixa (celular/tablet/desktop)                                                             |
| 5   | Telas diferentes                              | mínimos em % (22%/28%) quebram em janela estreita/larga                                                                                                                                                                     | mínimos em px convertidos pra % pela largura real do grupo                                                                                                  |
| 6   | Logo do canto desalinhada e grande            | desenho 2754×2560 solto numa caixa de 20px, mais colado na borda que no menu                                                                                                                                                | caixa quadrada de 28px (mesma dos botões) com o carcará de 18px no centro; menu Projetos mais perto. (1ª tentativa, alinhar ao eixo do rail, foi rejeitada) |
| 7   | Botão de recolher o rail na barra             | sempre à mostra                                                                                                                                                                                                             | sai da barra; vira item "Recolher barra lateral" em Projetos; só aparece botão quando recolhido                                                             |
| 8   | Pesquisa "metade antes, metade depois"        | lupa redonda com borda (estilo antigo) e paleta grudada no topo como dropdown da barra que não existe mais                                                                                                                  | lupa no estilo dos botões do rail; paleta abre centrada como modal                                                                                          |
| 9   | Links no terminal próprio                     | ShellView exigia Ctrl+clique e TROCAVA a página da aba atual; OSC 8 caía no confirm()+janela nativa                                                                                                                         | mesma regra do terminal do chat: clique abre aba nova no Preview                                                                                            |
| 10  | Site fica ~1 s por cima das Configurações     | a view só sumia DEPOIS da foto (captura assíncrona)                                                                                                                                                                         | tela OPACA cobrindo a view inteira → some na hora, sem foto (28 ms no smoke). Fundo translúcido (paleta) continua com foto                                  |

## Verificação

- vitest: 52 arquivos, 512 testes.
- `node scripts/preview-view-smoke.cjs` (app de verdade, perfil isolado): tudo ok, com os passos
  novos "tela opaca por cima → view some sem esperar foto" e "o DevTools carregou no host".
- Arraste da divisória com a largura: conferido por print (camada "640 px tablet").
- Ainda não visto na tela do Ygor: barra de título nova (o print automático trava com a janela atrás).

## Rodada 2 (27/11): faixas da borda rejeitadas

Feedback: as faixas de reabrir (coluna de 20px na borda) ocupavam espaço e ficavam feias; só
com o chat, sobrava 1px do site (borda preta) na direita.

- Causa do 1px: o Preview recolhido tem largura 0, mas a view (WebContentsView) continuava
  ligada, com largura mínima. Agora `PreviewPanel collapsed` esconde a view e o host do DevTools.
- Faixas removidas. Com um painel recolhido, a divisória some (`hidden`) e o botão de reabrir
  vai pro **cabeçalho** do painel que ficou, do lado por onde o outro volta (ícones
  PanelLeftOpen/PanelRightOpen). Sem projeto aberto, o chat recolhido volta sozinho (o Preview
  não tem cabeçalho nesse caso).
- Smoke: novo passo "Preview recolhido: site e divisória somem" + reabrir pelo cabeçalho.

## Rodada 3 (27/11): botão que muda de lugar rejeitado

Feedback: o botão de reabrir pulava de canto ao clicar. Padrão novo (estilo VS Code): **dois
botões fixos na barra de título**, à direita, na ordem em que os painéis aparecem (chat e
Preview). O mesmo botão abre e fecha, com `aria-pressed` (ligado = fundo marcado), e não deixa
fechar o último painel aberto. A divisória virou só pegador (⠿), sem setas. Os botões de reabrir
no cabeçalho saíram.

Web Interface Guidelines aplicadas nos arquivos mexidos: anel de foco (`focus-visible`) nos
botões e menus da barra e na divisória; `motion-reduce` no menu; `&nbsp;` em "640 px".
Ficou de fora: o pegador "mover Claude" (span com arraste) não tem alternativa de teclado.

Instabilidade vista no smoke (1 de 4 rodadas): no passo de zoom 125%, o Preview apareceu
recolhido (view com 1px). A janela de teste abriu com outro tamanho naquela rodada. Suspeita:
os mínimos em px→% sobem com o zoom e o react-resizable-panels recolhe um painel `collapsible`
que fica abaixo do mínimo. Não reproduziu de novo.
