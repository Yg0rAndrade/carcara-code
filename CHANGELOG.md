# Changelog

Notas de versão do Carcará Code. As versões seguem versionamento semântico
(`MAJOR.MINOR.PATCH`), da mais nova para a mais antiga.

## [Unreleased]

### Corrigido

- **Barras do topo alinhadas:** a busca de arquivos e a faixa de abas do Código agora têm a
  mesma altura da barra de sessões.

## [0.1.20] — 2026-12-12

### Adicionado

- **Zoom próprio no leitor de Markdown:** lupas de aumentar/diminuir e `100%` (e Ctrl +
  roda do mouse em cima do texto) mudam só o `.md`, sem mexer no tamanho do app. O texto
  agora ocupa a largura toda. Fica salvo.
- **Tema próprio no leitor de Markdown:** um botão lê o `.md` no escuro com o app no
  claro (e vice-versa); apertar de novo volta a seguir o tema do app.

### Alterado

- **Tema escuro por padrão** numa instalação nova. Quem já escolheu um tema continua nele.

### Corrigido

- **Site que pede usuário e senha** (login HTTP, a janelinha do navegador) mostrava só o erro
  "Missing username and password" no Preview. Agora o app pergunta, avisa se a senha estiver
  errada e lembra o login até ser fechado, separado por projeto. A chave na barra de URL
  troca o usuário e a senha.
- **Preview em 100% da largura não voltava pela divisória:** com o Chat recolhido a alça
  sumia. Agora a linha fica na borda e arrastá-la pro lado abre o Chat; arrastar de volta
  fecha. Recolhido, a aba da divisória sai de cena (sobrava um pedaço espiando), e com o
  rail ao lado fica uma linha só: a largura do rail se ajusta com o Chat aberto, pela aba
  centrada entre os dois. A aba do rail deixou de ficar com metade atrás do site.
- **Sem projeto aberto, arrastar a divisória fazia a tela piscar** (o app reabria o Chat
  à força enquanto você arrastava). Agora o layout se comporta igual com ou sem projeto.
- **DevTools (F12) abria numa janela "DevTools" branca e solta**, com o painel encaixado
  preto e sem funcionar (motor novo do Preview). Agora abre encaixado ao lado do site, de
  primeira, pelo F12, pelo botão ou pelo "Inspecionar elemento".
- **Nova guia sem site na tela** (app Electron, servidor parado) abria uma aba
  `about:blank` que escondia a tela do projeto, sem jeito de voltar. O botão agora só
  funciona com um site aberto.
- **Instalar as dependências no Node 26** deixava o Electron pela metade, sem avisar, e o
  `npm run start` não achava o `electron` (só para quem roda o código-fonte).

## [0.1.19] — 2026-11-28

### Adicionado

- **Tela própria para projeto que é um app Electron:** o Preview web só mostraria o
  renderer sem o main, então no lugar dele aparecem os scripts do `package.json` como ações
  com nome de gente (abrir o app, modo dev, build, empacotar por sistema). Cada ação roda no
  terminal do painel. O Preview web continua disponível em "Abrir o Preview web mesmo assim".
- **Drael na lista de CLIs de IA:** instalar, atualizar e desinstalar pelo Gerenciar IAs,
  com logo.
- **Largura no arraste da divisória:** enquanto você arrasta, o Preview mostra a largura que
  o site vai ter e a faixa de tela (celular, tablet, desktop). Com o DevTools aberto conta só
  a área do site; no modo aparelho o número não aparece (a largura é a do aparelho).
- **Links no terminal livre** abrem numa aba nova do Preview com um clique (links OSC 8 e
  texto puro), como já acontecia no terminal do Claude.
- **Dica do "selecionar elemento"** ("Clique num elemento para copiar · Esc cancela") volta
  a aparecer, agora dentro da página, como a do recorte do print.

### Mudado

- **Novo motor do Preview:** cada aba do Preview agora é uma `WebContentsView` (a API que o
  próprio Electron recomenda), no lugar do `<webview>`. O site roda como uma aba de primeiro
  nível, igual no Chrome, e não depende mais da página do app pra saber se está visível.
  O motor antigo fica de reserva por uma versão: `"previewEngine": "webview"` no
  `config.json` volta pra ele sem precisar de outra versão.
- **Abrir e fechar o Chat e o Preview** pelos botões fixos da barra de título: o mesmo botão
  abre e fecha e nunca muda de lugar. Painel fechado mostra o ícone tracejado em destaque.
  A divisória entre os dois só arrasta.
- **Preview recolhido:** a divisória fica na borda da janela e arrastá-la traz o navegador
  de volta, além do botão da barra de título.
- **Recolher o rail** virou item do menu Projetos; o botão na barra só aparece com ele
  recolhido.
- **Busca na página (Ctrl+F)** abre dentro da barra de URL, não mais por cima do site.
- **"Foco no site"** (Ctrl +/− zooma o site, não o app) agora acende a barra de URL, em
  vez de uma borda por cima do site.
- **Avisos de "Elemento copiado" e "Print copiado"** viram um selo rápido no meio do header
  do Preview, que some sozinho, em vez de uma faixa por cima do site. As demais notificações
  aparecem do lado do chat, longe do Preview.
- **Recorte do print** acontece dentro da página: a rodinha rola o site de verdade
  (inclusive caixas roláveis internas) enquanto você enquadra.
- **Balão de dica do modo celular** aparece ao lado do aparelho, não mais por cima da tela.
- **Modo celular mais fiel:** o aparelho é emulado como no device mode do Chrome. Página
  sem `<meta name="viewport">` abre com 980 px de largura, como num celular de verdade.
- **Recarregar (F5)** volta a ser um recarregar normal, que mantém o voltar/avançar.
- **Ícone novo** (flat, logo espelhada), com `.ico` próprio na janela do Windows e splash
  no mesmo desenho.

### Corrigido

- **Perda de configurações (projetos e sessões) com o disco cheio:** o `config.json` agora
  é gravado de forma atômica, num arquivo temporário que só substitui o bom quando foi
  escrito inteiro, e a versão anterior fica num `.bak`. Se o arquivo aparecer vazio ou
  cortado, o app recupera do `.bak`.
- **Conversa duplicada em duas abas:** quando um config antigo tinha a mesma conversa em
  duas abas, retomar punha dois CLIs no mesmo histórico e as abas se misturavam. Agora a
  segunda abre uma cópia com id próprio.
- **Animações congeladas no Preview depois de minimizar ou encobrir a janela (Windows):**
  sites com GSAP/`requestAnimationFrame` voltavam sem nenhum quadro de animação e com
  textos invisíveis. Com o novo motor e o rastreio nativo de oclusão de janela do Chromium
  desligado no Windows (`CalculateNativeWinOcclusion`), o site volta animando: medido em
  3 de 3 ciclos de minimizar/restaurar.
- **Link clicado no terminal do Claude** abria uma janela solta por cima do app, depois de
  um aviso em inglês ("This link could potentially be dangerous"). Agora abre numa aba nova
  do Preview do projeto, como o botão do meio num link do site.
- **Link clicado antes de o servidor subir** escondia o site do projeto para sempre: a aba
  do localhost agora é criada quando o servidor fica pronto.
- **Chat à direita prendia o site como uma foto** (sem clique e sem rolagem).
- **DevTools (F12)** abria em branco; agora encaixa de primeira. No motor de reserva
  (`webview`) ele não abria; e com o Preview recolhido não aparece mais por cima do chat.
- **Erro dentro do Preview** deixava as abas do site por cima do aviso de erro (e tocando
  áudio). Agora elas são fechadas junto.
- **App Electron com o "Preview web mesmo assim" falhando no boot:** o log do erro sumia na
  hora; agora fica à mostra.
- **Botão do chat sem projeto aberto** piscava e voltava; agora fica desabilitado.
- **Caminho de desinstalação do Drael** aparecia sem a barra (`%LOCALAPPDATA%\Drael`).

## [0.1.18] — 2026-11-13

### Adicionado

- **Preview em aparelhos de verdade:** o modo celular virou um simulador. A página é montada
  na largura e na altura reais do aparelho e encolhida pra caber inteira no painel, dentro de
  uma moldura desenhada pelo app (cantos, câmera — ilha, notch ou furinho — e botões
  laterais). Embaixo aparecem o nome do aparelho e as medidas da área do site.
- **Grade de aparelhos:** o botão embaixo do celular abre uma grade com miniaturas, busca e
  um modelo por item — iPhone primeiro (do 11 ao 18 Pro Max, Air e Duo), depois Galaxy,
  Xiaomi, Motorola e Pixel —, mais o **Personalizado** (largura × altura digitadas). Na
  primeira vez, um balão de dica aponta pro botão.
- **Barras do sistema:** barra de status com hora, sinal, Wi-Fi e bateria no desenho do iOS
  e do Android, na cor do topo do site (como o Safari 26 faz). No iPhone, a barra do Safari
  embaixo fica grande no início da página e compacta depois de rolar, e empurra o site em
  vez de cobrir — menus fixos no rodapé continuam clicáveis.
- **Sem barra de rolagem no celular:** some no modo aparelho, como num celular de verdade.
- **Temas AMOLED:** o terminal também vai pro preto puro nos temas de fundo preto.

### Alterado

- **Seletor de tamanho de tela:** agora só **Computador** e **Celular**; a escolha do aparelho
  mora na grade embaixo do celular. Tablets saíram.
- **Card do QR** fica ao lado do aparelho, junto da nova composição.

### Corrigido

- **Quinas brancas e fio branco** em volta da página no modo celular.
- **Barras na cor do tema** nos temas claros coloridos (Menta, Céu, Lavanda, Coral).
- **Erro ao abrir o Preview no modo celular** antes de a página terminar de carregar.
- **Contraste AA em todo o app:** textos e ícones legíveis em todos os temas, claros e
  escuros. As cores de status (erro, sucesso, alerta, informação) passaram a acompanhar o
  tema, e o texto dos botões preenchidos (vermelho e o destaque de Céu, Menta e Coral)
  ficou legível.

## [0.1.17] — 2026-11-12

### Adicionado

- **Abrir no celular:** botão de QR Code na barra do Preview abre o site do projeto na rede local e
  mostra um QR Code para escanear (o celular precisa estar no mesmo Wi-Fi). Funciona com qualquer
  servidor (Vite, Next, PHP...) sem reiniciá-lo, e a recarga ao vivo continua funcionando no
  celular. Desliga sozinho quando o servidor para ou o app fecha. Na primeira vez, o firewall do
  Windows pode pedir para liberar o Carcará.
- **Card do celular ao lado da moldura:** no modo celular/tablet do Preview, o espaço vazio ao lado
  mostra o convite para gerar o QR ou, se já estiver aberto, o próprio QR com o endereço.
- **Logs do celular:** card recolhido embaixo do QR com cada requisição (status, método, caminho,
  tempo), as conexões de recarga ao vivo e os erros, com contador de erros no cabeçalho.
- **Barra de título própria:** logo do Carcará, menus **Projetos** e **Configurações**, botão de
  mostrar/esconder a barra de projetos e seletor de tema. Os botões da janela ficam por cima, com
  fundo transparente.
- **Seletor de tema na barra de título:** ícone de paleta abre todos os temas numa lista rolável,
  com miniatura de cada um.
- **10 temas novos:** Céu, Menta, Lavanda e Coral (claros); Oceano, Mata, Ipê, Pitanga, Cerrado e
  Noite (escuros). São 15 no total.
- **Cor nas pastas da barra de projetos:** botão direito na pasta › Cor. A cor pinta a pasta
  fechada e o grupo aberto.
- **Fechar todas as outras sessões:** botão direito na aba.
- **Recarregar ao trocar de dispositivo no Preview:** a página não fica presa no layout anterior.

### Alterado

- **Pasta aberta vira um grupo com borda:** os projetos aparecem dentro de um bloco com borda e
  fundo, com uma seta para recolher, em vez do anel em volta dos ícones. Abrir e fechar ficou com
  animação suave.
- **Confirmar fechamento de sessões numa janela:** "Fechar todas as sessões" e "Fechar todas as
  outras" mostram os nomes das abas que vão fechar (e qual continua aberta), em vez do segundo
  clique no menu.
- **Cores no menu do projeto:** Configurações em azul, Reiniciar em verde, Parar em âmbar e Remover
  em vermelho.
- **Visual de chat via plugin desligado:** as abas do Claude voltam sempre ao terminal. A opção saiu
  das Configurações.

### Corrigido

- **Aba nova herdava o nome de outra sessão:** a aba nova do Claude agora nasce com o id da
  conversa fixado (`claude --session-id`), em vez de adivinhar pelo primeiro arquivo novo no disco.
  Isso também evita retomar a conversa errada ao reabrir o app.
- **Aba nova sem terminal:** com o visual de plugin ligado, a aba nova abria em branco.

## [0.1.16] — 2026-11-08

### Adicionado

- **Fechar todas as sessões:** menu **⋯** no cabeçalho do chat. Como isso derruba o que estiver
  rodando, pede um segundo clique ("Confirmar: fechar N sessões"). O projeto nunca fica sem sessão:
  uma nova abre antes de as antigas fecharem.
- **Fechar todas as abas de arquivo:** botão na barra de abas da aba Código. Aba com edição não
  salva continua aberta, para nada se perder sem querer.
- **Menu do botão direito na aba de arquivo:** Atualizar, Revelar na árvore, Fechar e Fechar todas.
  O **Atualizar** relê o arquivo do disco e cobre também imagem, PDF e mídia, que o recarregamento
  automático não alcança. Fica desabilitado se a aba tem edição não salva.
- **Plugins locais (experimental):** suporte a plugins em `electron/plugins/<id>/`, com visual de
  chat alternativo para as abas do Claude, ativado nas Configurações. Os chats de plugin moram numa
  camada fixa, então trocar de projeto não recarrega a sessão, e o título aparece na aba.
- **Logo em SVG e PNG** e documento de cores do projeto, na pasta `brand/`.

### Alterado

- **Paleta de comandos mais larga:** de 560 px para 640 px.

### Corrigido

- **Instalação com npm 12:** os scripts de instalação que o npm 12 bloqueia por padrão (Electron,
  `node-pty`, `ssh2` e outros) agora estão liberados no `package.json`.

## [0.1.15] — 2026-10-01

### Adicionado

- **Preview do servidor remoto (SSH):** projeto remoto agora tem a aba **Preview**. Ela lista as
  portas que estao em escuta NA VPS (`ss`/`netstat`, com o nome do processo) ou aceita a porta
  digitada, abre um tunel por cima da conexao SSH que o projeto ja mantem — o mesmo que o `ssh -L` —
  e mostra a pagina aqui como se fosse local: abas, barra de URL, DevTools, print, tudo igual. O
  tunel escuta so em `127.0.0.1` (a porta da VPS nunca fica exposta na sua rede) e fecha ao remover
  o projeto ou sair do app. Um chip na barra diz qual porta de la esta do outro lado e deixa trocar.
- **Recarregar a arvore de arquivos:** item **Atualizar** no menu do botao direito da arvore. Importa principalmente no projeto
  remoto, que nao tem observador de arquivos (o SFTP nao avisa quando algo muda) e por isso nao
  atualizava sozinho — nao havia sequer onde por o botao, porque o cabecalho da arvore so existia
  em projeto local. Recarrega tambem as abas abertas que nao tem edicao pendente.
- **Aba IA nas configuracoes do projeto:** clicar no icone do projeto › Configuracoes agora tem
  **Geral** e **IA**. A escolha das CLIs daquele projeto passa a estar onde a pessoa ja esta
  olhando, em vez de so em Configuracoes › IA por projeto (que continua funcionando).

- **Tamanho do texto:** Configuracoes › Aparencia ganhou um controle que aumenta so a letra (chat,
  arvore de arquivos, editor e terminais), sem mexer no tamanho do resto da interface. Da pra
  deixar a tela em 100% e ler maior.
- **Arvore de arquivos no outro lado:** arraste a alca de seis pontinhos no cabecalho da arvore para
  a metade esquerda ou direita da aba Codigo, igual ao gesto que ja troca o chat e a barra de lado.
- **Itens ignorados pelo git em cinza:** na arvore, o que o `.gitignore` (e os excludes do git)
  ignora fica esmaecido, como no Explorer do VS Code — `.env`, `*.log`, `dist/` saem do caminho do olho.

### Corrigido

- **Soltar um projeto numa pasta vazia da barra nao fazia nada:** a pasta criada pelo `+` nasce
  vazia e era descartada pela limpeza de pastas vazias antes de receber o projeto, entao o drop virava
  um no-op silencioso. Agora so some a pasta que acabou de perder o ultimo filho.
- **Digitacao menos travada no terminal remoto:** a conexao SSH passa a desligar o algoritmo de
  Nagle (`setNoDelay`). Sem isso, cada tecla — um pacote de 1 byte — ficava retida no sistema
  esperando ter o que juntar, somando atraso ao eco em cima da latencia que ja existe ate a VPS.

## [0.1.14] — 2026-09-04

### Adicionado

- **Comando de run por projeto:** a aba **Projetos** ganhou, por projeto, a escolha entre
  **Automático** e **Personalizado** para o comando que sobe o Preview, mais um interruptor de
  **abrir o Preview automaticamente**. Antes o comando era adivinhado do `package.json` e ninguém
  podia interferir, o que travava todo projeto cujo "rodar" não é um servidor web. O caso gritante
  era abrir o próprio Carcará dentro do Carcará: o comando de dev dele sobe o Electron, não um site,
  e o Preview ficava para sempre procurando a porta. No modo Automático a tela agora mostra qual
  comando a detecção resolveu. No Personalizado você escreve a linha, e pode pôr `{port}` onde a
  porta entra (ela também continua chegando em `PORT`).
- **Escolha da IA ao adicionar um projeto:** depois de selecionar a pasta, o app pergunta quais IAs
  aquele projeto vai usar, já marcando as que estão instaladas na máquina. Antes todo projeto novo
  nascia em Claude Code por padrão, e quem não tem o Claude instalado só descobria isso quando a
  primeira aba tentava subir um comando que não existe.
- **Arrastar uma tarefa do Kanban para o chat:** passar o mouse num card mostra uma alça; arraste
  por ela e solte no terminal do chat que o título e o corpo da tarefa colam no prompt, do mesmo
  jeito que arrastar um arquivo já colava o caminho. Mover o card entre colunas continua igual.
- **Antigravity sem pedir permissão:** um interruptor novo em Configurações › IAs sobe o Antigravity
  com o `--dangerously-skip-permissions` dele. Ligado, o `agy` aprova sozinho cada pedido de
  ferramenta em vez de parar a cada um esperando um sim. Vem desligado e vale para as próximas abas
  que subirem o Antigravity, não para as que já estão abertas.

### Corrigido

- **Arrastar um projeto para dentro do outro virava reordenação:** ao parar no centro de um ícone
  para criar ou entrar numa pasta, a barra deslizava o projeto arrastado para aquela posição antes
  da hora. O ícone de destino saía de baixo do cursor e a pasta nunca abria. Agora, com o cursor no
  centro de um alvo, o deslize espera.
- **Barra de projetos que não rolava durante o arraste:** em lista longa, arrastar um projeto para
  um lugar fora da parte visível era impossível. Encostar no topo ou no fim da barra durante o
  arraste agora rola sozinho. Trocar de projeto pela busca também traz o ícone ativo para o campo de
  visão.
- **Anel do projeto ativo cortado no primeiro ícone:** o anel laranja é desenhado por fora do ícone e
  o primeiro da lista ficava colado no limite da área de rolagem, perdendo um pedaço em cima.
- **Não dava para copiar texto do markdown na aba Código:** ao apertar Ctrl, a seleção sumia e o
  Ctrl+C não copiava nada, obrigando a abrir o arquivo em outro editor. O preview de markdown era
  reconstruído do zero a cada re-render da tela, e o navegador descarta a seleção quando os
  elementos somem. Agora o preview é remendado no lugar, a seleção fica de pé e o Ctrl+C copia.
- **Conversas do Codex voltando em branco para quem atualizou o Codex:** as versões novas do Codex
  mudaram o jeito de anotar a sua mensagem no arquivo de histórico. O Carcará procurava a anotação
  antiga, não achava nenhuma, e concluía que a aba estava vazia. Reabria do zero mesmo com a
  conversa inteira salva no computador. Agora ele pergunta ao próprio Codex qual é a conversa de
  cada aba, e o leitor de reserva, usado quando essa pergunta não é possível, entende as duas
  formas de anotação. Conferido de ponta a ponta contra o Codex 0.153.3, abrindo uma conversa de
  verdade, fechando na marra e reabrindo.
- **Aba de Codex que nunca ganhava nome nem voltava depois de fechada:** quando o Codex abria um
  subagente junto com a conversa principal, o Carcará via duas conversas nascendo ao mesmo tempo,
  não sabia qual era a da aba e desistia de identificar. Agora ele reconhece subagente e cópia de
  conversa, e fica com a principal.
- **"Falha ao atualizar" ao procurar novas versões:** a publicação da 0.1.13 foi interrompida no
  meio por uma instabilidade momentânea do GitHub, e o instalador do Windows acabou não sendo
  anexado à página da versão. Com isso, todo mundo que clicava em **Verificar atualizações** recebia
  um erro — o app procurava um arquivo que não existia. Os arquivos foram republicados: quem está na
  0.1.12 já consegue atualizar normalmente.

### Alterado

- **A publicação de uma versão nova agora insiste antes de desistir:** se o GitHub falhar por alguns
  segundos no meio do envio, a automação tenta de novo (até cinco vezes, com espera crescente) em vez
  de parar na primeira tentativa. No fim, ela ainda **confere na própria página da versão** que todos
  os arquivos chegaram; se faltar qualquer um, a publicação falha na hora, em vez de deixar uma versão
  pela metade quebrando a atualização de todo mundo.
- **O erro de atualização agora diz o motivo:** antes a tela mostrava só "Falha ao atualizar". Agora
  aparece embaixo a causa real (arquivo não encontrado, sem conexão, etc.), tanto no aviso do canto
  quanto na aba **Sobre**.

## [0.1.13] — 2026-08-17

### Adicionado

- **Versão para macOS funcionando de verdade:** o Carcará agora sai em `.dmg` nativo por
  processador — um para **Apple Silicon** (M1 em diante) e outro para **Macs Intel** —, com o
  mesmo aplicativo completo do Windows e do Linux, sem versão reduzida. A automação recompila os
  componentes nativos (como o terminal) para o processador certo, confere que o app **abre** e que
  **nenhum binário** ficou com a arquitetura errada; se algo não bater, a publicação é interrompida
  em vez de sair um pacote quebrado. As instruções de instalação (inclusive o "clique com Control →
  Abrir" da primeira vez) estão no README. Contribuição de
  [@manoelnetodev](https://github.com/manoelnetodev) ([#12](https://github.com/Yg0rAndrade/carcara-code/pull/12)).
- **Vários terminais no mesmo projeto:** o terminal livre virou abas, com divisão de tela — dá pra
  deixar o servidor rodando num, os comandos de git noutro, e fechar cada um separadamente.
- **O painel do Git mostra a qual repositório o projeto está ligado:** o endereço aparece como link
  (abre no navegador) e dá pra **trocar** ou **desvincular** o repositório ali mesmo. Desvincular
  mexe só na ligação — histórico e arquivos ficam intactos.
- **"Pegar elemento" no Preview agora aponta o arquivo de origem:** ao capturar um elemento da
  página, o pacote copiado inclui o arquivo e a linha de onde ele veio em projetos Vue, React,
  Astro e Svelte, então a IA já sabe onde mexer.

### Corrigido

- **macOS — app que não abria com acento no caminho:** o nome técnico do pacote passou a ser ASCII
  (`CarcaraCode`); o nome que você vê continua **Carcará Code**.
- **macOS — erro de atualização logo na abertura:** o verificador de novas versões ficava dando erro
  no Mac porque ainda não existe canal de atualização automática para as duas arquiteturas. No Mac
  ele fica desligado por ora (a atualização é baixando o `.dmg` novo); Windows e Linux seguem
  atualizando sozinhos.

## [0.1.12] — 2026-08-13

### Corrigido

- **Conversas do Codex sumindo ao fechar e reabrir o app:** as abas de Codex voltavam em branco
  (as do Claude, não). O Carcará dependia de uma dica que o Codex só escreve na tela quando você
  sai dele pelo teclado — fechando o app, ela nunca aparecia. Agora o Carcará acompanha o próprio
  histórico do Codex no computador, então a aba volta na mesma conversa mesmo se o app for fechado
  no meio, travar ou desligar.
- **Abas de Codex eternamente "Untitled":** a aba agora ganha nome sozinha, a partir do que você
  pediu na conversa — igual às do Claude.
- **Modo chat (bolhas) esquecendo a conversa ao reabrir:** o mesmo problema por outro caminho; o
  ponto de retomada agora é guardado junto com a aba.

## [0.1.11] — 2026-08-06

### Adicionado

- **Um terminal de verdade dentro do "Gerenciar IAs":** a aba agora tem um terminal completo — o
  mesmo shell do seu computador, com **Ctrl+V pra colar**, Ctrl+C pra copiar a seleção, histórico
  de rolagem e links clicáveis. Dá pra rodar qualquer comando ali, não só o da receita.
- **Link pra documentação oficial de cada IA:** ao lado de cada comando, um atalho direto pra
  página do fornecedor — se algo mudar do lado deles, a fonte da verdade está a um clique.

### Alterado

- **Instalar e atualizar IAs virou "rode este comando", não um botão mágico:** em vez de o app
  executar o instalador escondido, ele **mostra o comando oficial** num campo que você pode
  **editar**, com "Copiar" e "Colar no terminal" (a linha entra no terminal e **você** aperta
  Enter). Nada roda sem alguém ter lido. É mais simples, a falha fica visível, e se um fornecedor
  mudar o instalador você ajusta a linha na hora, sem esperar uma atualização do Carcará.

### Corrigido

- **O OpenCode "sumindo" do computador:** atualizar o OpenCode pelo npm podia deixar a instalação
  quebrada — as versões novas do npm bloqueiam a etapa que baixa o programa de verdade, e o
  resultado era o app dizer, corretamente, que a IA não estava instalada. A receita do Carcará
  agora libera essa etapa, então atualizar não quebra mais.
- **Botões de instalar/atualizar que travavam em "Instalando…" pra sempre:** em muitos computadores
  o instalador embutido não tinha como rodar (dependia de um programa que o Windows não traz), e a
  falha acontecia em silêncio, sem mensagem nenhuma. Esse caminho foi removido.
- **Texto ilegível quando o tema do terminal era diferente do tema do app:** com o terminal no
  escuro e o Carcará no claro (ou o contrário), a tela de "Escolha a IA desta aba" e o fundo do
  chat ficavam com texto quase invisível. Agora a área do terminal leva junto as cores certas.
- **Botão do terminal mostrando `settings.aiTerminalClear`:** faltava a tradução do botão "Limpar"
  em todos os idiomas.
- **Preview subindo sozinho depois de você mandar parar:** apertar "Parar" e ver o servidor voltar
  no susto, às vezes em loop. O servidor agora só sobe sozinho na primeira vez que o projeto é
  aberto — depois disso, quem manda é você.
- **Botões do site que abriam nada:** links com `target="_blank"` e telas abertas por
  `window.open` (por exemplo um PDF gerado pelo próprio site) voltaram a abrir como aba interna
  do Preview, em vez de simplesmente não acontecer nada.
- **Linux — ícone solto na dock do GNOME:** o app abria com um ícone genérico e sem nome, em vez
  de mesclar com o ícone fixado na dock. O identificador do app no Linux passou a ser ASCII sem
  espaço, que é o que o GNOME Shell consegue casar. Contribuição de
  [@guelfi](https://github.com/guelfi) ([#11](https://github.com/Yg0rAndrade/carcara-code/pull/11)).

## [0.1.10] — 2026-07-24

### Adicionado

- **Temas novos — Brasa, Carvão e Papel:** além do claro e do escuro, três temas de verdade —
  **Brasa** (escuro com o laranja do carcará em brasa), **Carvão** (preto puro, ideal pra telas
  AMOLED) e **Papel/Sépia** (tom creme, leitura mais suave). O seletor mostra um **preview de cada
  tema** (mini-janela com as cores reais), pra escolher no olho.
- **Kanban em Markdown — um quadro que é um arquivo:** aba **"Kanban"** que transforma o
  `tarefas.md` do projeto num board (colunas = etapas, cartões = tarefas). Arrastar um cartão entre
  colunas reescreve o Markdown na hora — a fonte da verdade continua sendo o arquivo, então o Claude
  Code lê e entende o estado do quadro.
- **Portas abertas do projeto — ver e fechar:** na aba **Projetos**, chips com as portas que o
  projeto está usando (varredura sob demanda) e um **✕ pra encerrar a porta** (com confirmação).
  Motor nativo, sem dependência externa (netstat/lsof + consulta de processos do sistema).
- **Visualizador de HTML com a barra do navegador:** abrir um `.html` na aba **Código** agora traz a
  mesma barra enxuta do Preview — **seletor de elementos (grabber)**, **dispositivo**
  (computador/tablet/celular), **recarregar** e **zoom da página**. Um `.html` é um site, então ganha
  as mesmas ferramentas.
- **Atalho pra começar do zero:** o assistente de projeto novo sugere a skill **/start** pra quem não
  sabe qual tecnologia usar — responde três perguntas simples e o projeto é montado.

### Alterado

- **Configurações mais organizadas:** hierarquia e tamanhos revistos, com **esqueleto de carregamento**
  enquanto a lista de projetos carrega; a aba **Notificações** virou um cartão dentro da aba Código.
- **Kanban saiu da barra:** o acesso ao quadro foi pro **menu de ferramentas** (dropdown), deixando a
  barra principal mais limpa.

### Corrigido

- **A "bolinha" que vazava pra fora do Preview — resolvida de vez:** no modo celular/tablet, um cursor
  de toque (bolinha cinza) escapava do site e ficava por cima da interface do app. Rastreando a fundo,
  a causa era o **emulador de toque do próprio Chromium**, que valia pra janela inteira. A correção
  parou de usar esse emulador; o modo celular continua sem `:hover` (reescrevendo o CSS da página),
  agora sem o efeito colateral.
- **Preview travava em "procurando a porta…" com apps pesados (Next.js):** projetos cujo primeiro
  carregamento demora mais de ~1,5s nunca abriam no Preview — ficava só o terminal repetindo `GET /`.
  Agora a checagem de "está pronto?" é mais leve e paciente (não empilha requisições no servidor e
  espera até 8s), com uma rede de segurança que abre o Preview assim que o servidor anuncia que subiu.
- **Botão "Parar" do Preview não parava (só reiniciava) e sumia durante o boot:** na inicialização o
  botão ficava desabilitado, então só dava pra Reiniciar (que reocupava a porta); e o "parar" retornava
  antes de o servidor morrer de fato. Agora o **Parar fica disponível durante o boot** e **encerra a
  árvore inteira do servidor** (liberando a porta) antes de qualquer relance.

## [0.1.9] — 2026-07-16

### Adicionado

- **Carcará Code AI** — uma IA embutida, **isolada e aditiva**, com **visualização amigável (chat HTML, não-terminal)** por cima do motor **OpenCode** rodando headless (`opencode serve`, dirigido por HTTP/SSE). Entra como **mais uma opção na escolha de IA** (não altera o Claude Code nem o terminal). Fase 1 validada ponta a ponta no app:
  - **Chat com streaming** (texto em tempo real, sem eco da pergunta) e **cards de ferramenta**;
  - **Edição de arquivo com aprovação** — card "Editar &lt;arquivo&gt;" com **diff visual** (linhas verdes/vermelhas, rolável) → Aceitar/Rejeitar, cravando um **checkpoint** antes de gravar;
  - Config do modelo em `~/.carcara/provider.json` (arquivo > env > default, **não depende de variável de ambiente herdada**);
  - Skills/MCP herdados da config do OpenCode; registrada como CLI de 1ª classe (sem terminal Claude oculto), com ícone próprio e tratada como sempre disponível nas Configurações.
  - _Ainda pendente (próximas fases):_ modelo real de fábrica (o teste usa um modelo local), gateway da Fase 2.
- Chat em HTML: **respostas renderizadas em markdown** (títulos, listas, tabelas, `código inline`, blocos de código com realce de sintaxe, citações, links) nos dois chats — o da Carcará e o do Claude Code. As mensagens do usuário continuam em texto puro. Reusa o mesmo renderizador do "Novidades" (GFM + highlight), carregado sob demanda pra não pesar o boot
- **Seletor de shell do terminal:** escolha qual shell as novas sessões usam em Configurações → Terminal — no Windows, PowerShell, PowerShell 7, Prompt de Comando, Git Bash e WSL (só aparecem os que você tem instalado); no Mac/Linux, zsh, bash, fish e sh. Contribuição de [@Korinku](https://github.com/Korinku) ([#10](https://github.com/Yg0rAndrade/carcara-code/pull/10))
- **Carcará Code AI — anexar imagem:** cole (Ctrl+V), arraste-e-solte ou use o botão de clipe para
  enviar imagens no chat; múltiplas por mensagem, com miniaturas e remoção. As imagens grandes são
  reduzidas automaticamente antes do envio.
- **Recolher o Preview:** além de recolher o chat, agora dá pra recolher o webview (Preview) e ficar
  só com o chat/Código — útil em projetos que são só pasta, sem app pra servir. Botão na divisória e
  bolinha pra reabrir, simétrico ao colapso do chat que já existia.
- **WhatsApp em "Sobre & créditos":** mais um jeito de falar comigo, ao lado das outras redes.

### Alterado

- **Carcará Code AI temporariamente oculto:** a IA embutida saiu da escolha de IA por ora — o motor
  precisa de uma chave de API pra funcionar e, sem ela, o chat quebraria. O código continua no app;
  a opção volta assim que a chave estiver disponível.
- **Configurações → aba "IA por projeto" virou "Projetos":** o rótulo agora reflete que a aba faz
  mais que escolher IA (tem também a porta fixa por projeto e cia.). Renomeada nos 18 idiomas e com
  ícone de pasta no lugar do robô.

### Corrigido

- **Bolinha de reabrir o Preview no lugar certo:** o Preview é recolhido pela bolinha **de baixo** da
  divisória, mas a bolinha de reabrir aparecia no **topo**; agora reabre embaixo, simétrico à do chat.
- **Print não recortava no modo celular/tablet:** arrastar pra selecionar a área não fazia nada e a
  foto saía sempre com a tela inteira. A emulação de toque continuava ligada durante o print e o
  Electron convertia mouse→toque, então o arraste virava um toque sem movimento.
- **Rolar a página durante o print:** a camada que captura o recorte cobria o site e engolia a
  rodinha do mouse — agora dá pra rolar e enquadrar antes de recortar. Valia para todos os modos,
  computador incluído.
- **Bolinha do modo celular ficava grudada:** ao tirar o ponteiro do site (indo pro rail, para a
  barra de endereço ou para a moldura cinza), a bolinha de "dedo" continuava aparecendo na borda.
  Agora ela some assim que o ponteiro sai e volta quando ele entra de novo.
- Editor: abas locais **não-sujas recarregam do disco** quando o arquivo muda por fora (ex.: a Carcará grava um arquivo) — antes o editor mostrava o conteúdo em cache mesmo com o `dist` novo no disco (edições não salvas são preservadas).

## [0.1.8] — 2026-07-08

### Features

- Preview: **anotar o print antes de copiar** — capturar uma região abre um editor (Fabric.js) com caneta, seta, retângulo e texto; só depois copia a imagem anotada pro clipboard (antes copiava direto). Carregado sob demanda pra não pesar o boot
- Preview: **atalhos de print** — `Ctrl+P` seleciona área e `Ctrl+Shift+P` captura a tela toda (funcionam com o foco na app ou dentro do site, barrando o "imprimir" do navegador); o menu da câmera mostra os atalhos em cada linha
- Preview: **hard reload** — `Ctrl+F5`, `Ctrl+Shift+R` e `Ctrl+Click` no botão recarregam ignorando o cache; segurar `Ctrl` deixa a setinha laranja avisando
- Preview: **cursor de "toque" no modo celular** — no preview de iPhone o cursor vira uma bolinha de dedo e o clique mostra o marcador de tap, espelhando o seletor de elementos (injeção na página)
- Preview: **sem `:hover` em celular/tablet** — esses modos agora emulam toque de verdade (via CDP, igual ao "device mode" do Chrome/Brave): o mouse vira toque, então nenhum efeito de hover dispara (telas de toque não têm hover). Convive com o DevTools embutido (solta e reata o debugger sozinho)
- Código: **"Abrir no Explorador"** também no menu de contexto dos resultados da busca de arquivos (antes só na árvore)
- Código: **seleção por arrastar (marquee)** — clicar e arrastar na área vazia da árvore seleciona vários arquivos de uma vez, estilo Chrome/desktop
- Configurações: aba **"Novidades"** com as notas de versão (este arquivo) renderizadas no app; abre sozinha na primeira vez após atualizar
- Configurações → IA por projeto: **barra de busca**, **ordenação por nome** (padrão/A→Z/Z→A) e ícone dos projetos maior, pra achar o projeto rápido numa lista longa
- Sobre: seção **"Contribuir"** com link pro repositório público, convidando a abrir Pull Requests
- Erros: **copiar o erro** de forma consistente (código + mensagem + stack) — payload compartilhado no card de erro e ação "Copiar" nos avisos de erro
- Idiomas: **16 novos idiomas na interface** além de português e inglês — espanhol, francês, alemão, italiano, chinês, japonês, coreano, tailandês, russo, árabe, hindi, indonésio, turco, vietnamita, holandês e polonês. Seletor em Configurações → Idioma com **bandeira (SVG inline, renderiza em qualquer SO)** e nome nativo; o idioma inicial segue o do sistema. Só pt/en entram no bundle de boot; os outros idiomas são **chunks carregados sob demanda** (só o idioma escolhido), mantendo a inicialização leve. Fonte única em `src/lib/languages.js` — adicionar idioma = uma entrada + um `locales/<code>.json` + o bloco nativo do processo main

### Correções

- Preview → anotador do print: **o recorte aparecia dobrado no canto** — só ~1/4 da captura (o quadrante inferior-direito) era mostrado no canto superior-esquerdo do canvas, o resto em branco. Causa: o Fabric.js 6+ trocou o `origin` padrão dos objetos de canto (`left`/`top`) para centro (`center`), então a imagem de fundo entrava centrada em (0,0). Corrigido fixando o `origin` no canto (também alinha retângulo e texto ao cursor)
- Código → editor de `.env`: **uma variável sumia ao colar uma chave com espaço/símbolo** (ex.: colar "Token value" no campo da chave virava `Token value=`, que o parser tratava como linha crua e escondia no editor mascarado). Agora a chave é normalizada pro formato válido (`Token_value`) e a linha continua visível; valores multilinha colados também não quebram mais em linhas extras
- Git: `push`/`pull` falhavam com **"Use of GIT_ASKPASS is not permitted"** quando o app subia de um terminal que injeta `GIT_ASKPASS` (ex.: Claude Code) — o git 2.54+ passou a recusar. Removido do ambiente do git (como já era feito com `GIT_EDITOR`/`GIT_CONFIG_*`); o app usa o credential manager do sistema
- Sessões: **trocar a IA do projeto nas Configurações não valia pra próxima aba nova** até reabrir o projeto — o painel de chat guardava a IA em cache e só relia ao trocar de projeto. Agora o `ai:set` avisa o renderer (`ai:changed`) e o cache é atualizado na hora. O tooltip do botão "+" deixou de citar "Claude Code" (agora "Nova sessão", já que pode ser qualquer IA)

### Interno

- macOS: distribuição em **dois `.dmg` nativos** — Intel (`x64`) e Apple Silicon (`arm64`) — em vez de um "universal". Cada um builda no runner nativo da sua arquitetura; o universal com `npmRebuild:false` deixava os módulos nativos (node-pty/canvas/cpu-features) idênticos nas duas metades e o `@electron/universal` quebrava um a um
- Robustez: se um painel lazy (Git/API/MCP/Quadro/Código) falha ao carregar o chunk porque o `dist/` foi reconstruído embaixo da janela aberta (hash mudou), o app **recarrega sozinho uma vez** (via `vite:preloadError`) em vez de mostrar "Failed to fetch dynamically imported module". Throttle evita loop
- Lógica pura extraída e testada (vitest): `errorReport`, `projectFilter`, `changelog`, `marquee`
- i18n em paridade (pt/en) para todos os textos novos, incluindo o fluxo de anotação
- Fabric.js isolado em chunk próprio (code-split), fora do bundle de boot

## [0.1.7] — 2026-07-08

### Features

- macOS: suporte a build (`dmg` universal) e camada de plataforma canônica — login shell no pty e `fix-path` no boot pra herdar o PATH, menu nativo e reabrir janela pelo dock, runtime PHP aditivo (Windows intacto)
- Preview: mostra o favicon da página nas abas do WebView (cai no globo se faltar)

### Fixes

- Terminal: o PTY passa a adotar a grade do xterm recriado (reload/janela nova) — some o conteúdo cortado/empurrado pra baixo em janela estreita (PR #9)
- Código: abas isoladas por projeto (não vazam entre projetos)
- Terminal: soltar um arquivo cola o caminho (drag-and-drop com `copyMove`)

### Interno

- Módulos do processo main reorganizados em `electron/`; raiz enxuta

## [0.1.5] — 2026-07-01

### Features

- Preview: múltiplas abas no navegador embutido — tira estilo VS Code que só aparece com 2+ páginas abertas; abas por projeto, botão "+", fechar por ✕/botão do meio, e links que abririam nova janela viram aba interna (68aa34b)
- Editor de código: opção de quebra de linha (word wrap) (cc2ab21)

### Fixes

- Código: o realce da árvore de arquivos não some ao arrastar e soltar no mesmo lugar — o `dragend` e o `onDrop` da linha agora limpam a moldura do painel (81cdb49)
- Preview: abas de fundo voltam a re-tentar carregar quando o load falha, e o estado de voltar/avançar deixa de re-renderizar por navegação de outra aba (37b8125)
- Preview (segurança): aba não abre esquemas perigosos (`file:`, `ms-msdt:`, etc.) via `window.open` (aec4402)

## [0.1.4] — 2026-06-30

### Features

- Preview: seletor de tamanho de tela (computador/tablet/celular) — botão único na barra, com dropdown, que redimensiona a moldura do site pra testar o layout responsivo (0d2b2d0)
- Rail: rodapé fixo com adicionar projeto, configurações e versão sempre visíveis; só a lista de projetos rola (998bbea)
