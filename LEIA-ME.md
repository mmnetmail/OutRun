# OutRun

Corrida entre ti (GPS) e um adversário (na app, «tu» e «ele») que faz o mesmo trajeto dentro dos limites de velocidade.

## No iPhone

Abrir https://mmnetmail.github.io/OutRun/ no Safari e usar Partilhar → Adicionar ao ecrã principal. O endereço é sempre o mesmo e a app atualiza-se sozinha ao abrir.

## Publicar uma versão nova

Subir o número em `version.json`, na `<meta name="version">` e em todos os `?v=N` (o `npm test` confirma que coincidem) e fazer push para `main`.

## Viagens gravadas

- **Gravar viagem**: a gravação começa quando arrancas; no fim, **Terminar** e dar-lhe um nome.
- **Viagens**: escolher uma e carregar em **Play**. O adversário parte contigo e repete a gravação segundo a segundo, faças tu o que fizeres.
- **Regresso**: o adversário parte do ponto de chegada e volta pelo caminho permitido mais perto da viagem gravada, sem contramão, com o ritmo e as paragens dela. No fim podes guardar o teu regresso real, que passa a ser usado da próxima vez.
- No destino podes gravar a viagem de agora por cima da anterior.
- As viagens ficam só no telemóvel. Para obter os limites de velocidade, o trajeto gravado é enviado ao Valhalla.

- Durante uma corrida, tocar no teu carro ou mota permite trazer o adversário para junto de ti (por exemplo, numa área de serviço).

## Regras da corrida até um destino

- A corrida só começa quando arrancas. Os dois carros partem lado a lado.
- Nas opções (roda dentada) escolhes quantos km/h o adversário anda abaixo do limite (10 por omissão) e se para quando tu paras. Não para em semáforos; só abranda em curvas apertadas e rotundas.
- Também nas opções (a miniatura ao lado da roda dentada mostra o teu), «Modelo» escolhe um de três: Normal, Alfa Romeo 147 (`alfa147-*.webp`) ou Virago XV250 com condutor (`virago-piloto-*.webp`). Nos carros, o teu é o cinzento e o do adversário é o vermelho; nas motas, a tua é a vermelha e a do adversário é a preta.
- O tempo ganho acima do limite (com 3 km/h de tolerância) é devolvido como penalização.
- Se virares para outra estrada, o teu caminho é recalculado em poucos segundos, no sentido em que vais; o adversário mantém o dele e a diferença passa a comparar o que falta a cada um. Sem rede, volta a tentar.
- A corrida acaba quando chegas ao pino. Se o adversário estiver a 10 segundos ou menos, espera-se por ele; se estiver mais longe, o tempo dele é calculado. Se estacionares a poucos metros do pino, conta a hora a que paraste.
- A diferença no ecrã compara só a posição dos carros na estrada. As penalizações não se veem durante a corrida; somam-se no fim e aparecem no resultado.
- O sinal de limite é sempre igual ao da estrada. Quando não há dado no mapa, o valor é uma estimativa pelo tipo de estrada (o VoiceOver diz «aproximado»).
- O painel de cima é sempre 50% transparente. As janelas de baixo são só 10% transparentes; ficam opacas se desligares «Janelas transparentes» nas opções. Fica tudo opaco se o iPhone tiver ligado «Reduzir transparência» ou «Aumentar contraste».

## Mapa

- Na partida o mapa está muito perto e os carros aparecem 4x maiores. À medida que se separam, mapa e carros encolhem para caberem os dois, nunca abaixo do tamanho normal. A gravar, encolhem com a velocidade.
- **Casa**: define-se a morada nas opções (ou «Estou em casa: usar a minha posição»). O botão com a casa, ao lado do destino, traça o caminho para lá a partir de onde estiveres. A morada fica guardada só no iPhone; para a procurar e calcular o caminho, é enviada aos serviços de pesquisa e trajetos.
- O botão da localização, ao lado da partida, volta a pôr a partida na tua posição atual.
- **Favoritos** (a estrela, ao lado do destino): guarda o destino escolhido ou a tua posição com um nome; tocar num favorito traça o caminho para lá. Ficam só no iPhone e vão na cópia de segurança. Guardar outra vez o mesmo sítio muda-lhe o nome. Carrega 1 segundo num favorito para editar: três traços para arrastar e mudar a ordem, caixote do lixo para apagar. Um toque fora da lista termina.
- Manter o dedo meio segundo no mapa marca o destino. Com um destino escolhido, um toque no mapa apaga-o, com o trajeto; sem destino, o toque fecha o menu.
- O mapa do trajeto fica guardado no iPhone (opção na roda dentada). De Aveiro a Viseu são cerca de 2 MB.
- O botão do trajeto, por baixo do da localização, enquadra o trajeto escolhido. Durante uma corrida fica por baixo do painel e mostra o trajeto inteiro, com o norte para cima e os dois carros no sítio onde vão. Um toque no mapa volta à vista normal.
- Sol/lua em cima à esquerda: modo dia ou noite.

## Interface

Segue as regras de desenho e acessibilidade de https://github.com/twostraws/swiftui-agent-skill que servem a uma web app: botões com pelo menos 44 px, letra que acompanha o tamanho escolhido no iPhone, nomes para o VoiceOver, formas além da cor, menos movimento e mais contraste quando pedidos nas definições. As medidas comuns estão no início de `style.css`.

## Cópia de segurança

Nas opções, **Guardar cópia** cria um ficheiro `OutRun-copia-AAAA-MM-DD.json` com as viagens, os favoritos, a casa e as opções, para guardar na app Ficheiros. **Repor cópia** junta-o ao que já existe: não apaga viagens e, se a mesma existir nos dois lados, fica a mais recente. As opções e a casa passam a ser as do ficheiro. Serve para remover e voltar a adicionar a app ao ecrã principal (por exemplo, para trocar o ícone).

## Limitações

- O ecrã tem de ficar ligado e o Safari aberto: em segundo plano o iPhone corta o GPS à página.
- Trajetos, pesquisa e mapa usam serviços públicos gratuitos (Valhalla, Photon, OpenFreeMap), que recebem a partida e o destino. Servem para testar; não têm garantia de disponibilidade.

## Ficheiros

`engine.js` motor da corrida · `routing.js` pesquisa e trajetos · `app.js` mapa e interface · `reroute.js` quando pedir um novo caminho · `back.js` regresso sem contramão · `tiles.js` mapa guardado e leitura das estradas · `roads.js` reconhecimento da estrada · `camera.js` enquadramento · `trips.js` viagens gravadas · `backup.js` cópia de segurança · `npm test` testes do motor
