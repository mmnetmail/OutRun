# OutRun

Corrida entre o teu carro (cinzento, GPS) e um carro vermelho que faz o mesmo trajeto dentro dos limites de velocidade.

## No iPhone

Abrir https://mmnetmail.github.io/OutRun/ no Safari e usar Partilhar → Adicionar ao ecrã principal. O endereço é sempre o mesmo e a app atualiza-se sozinha ao abrir.

## Publicar uma versão nova

Subir o número em `version.json`, na `<meta name="version">` e em todos os `?v=N` (o `npm test` confirma que coincidem) e fazer push para `main`.

## Viagens gravadas

- **Gravar viagem**: a gravação começa quando arrancas; no fim, **Terminar** e dar-lhe um nome.
- **As minhas viagens**: escolher uma e carregar em **Play**. O vermelho parte contigo e repete a gravação segundo a segundo, faças tu o que fizeres.
- **Regresso**: o vermelho parte do ponto de chegada e faz a gravação ao contrário. No fim podes guardar o teu regresso real, que passa a ser usado da próxima vez.
- No destino podes gravar a viagem de agora por cima da anterior.
- As viagens ficam só no telemóvel. Para obter os limites de velocidade, o trajeto gravado é enviado ao Valhalla.

## Regras da corrida até um destino

- A corrida só começa quando arrancas. Os dois carros partem lado a lado.
- Nas opções (roda dentada) escolhes quantos km/h o vermelho anda abaixo do limite (10 por omissão) e se para quando tu paras. Não para em semáforos; só abranda em curvas apertadas e rotundas.
- O tempo ganho acima do limite (com 3 km/h de tolerância) é devolvido como penalização.
- Se saíres do trajeto, o teu caminho é recalculado; o vermelho mantém o dele.
- A diferença compara o tempo que falta a cada um até ao destino.
- Sinal de limite tracejado: não há dado no mapa, é uma estimativa pelo tipo de estrada.

## Limitações

- O ecrã tem de ficar ligado e o Safari aberto: em segundo plano o iPhone corta o GPS à página.
- Trajetos, pesquisa e mapa usam serviços públicos gratuitos (Valhalla, Photon, OpenFreeMap), que recebem a partida e o destino. Servem para testar; não têm garantia de disponibilidade.

## Ficheiros

`engine.js` motor da corrida · `routing.js` pesquisa e trajetos · `app.js` mapa e interface · `trips.js` viagens gravadas · `npm test` testes do motor
