# OutRun

Corrida entre o teu carro (cinzento, GPS) e um carro vermelho que faz o mesmo trajeto dentro dos limites de velocidade.

## Experimentar no Mac

    python3 -m http.server 8123 --bind 127.0.0.1

Abrir http://localhost:8123, escolher partida e destino e carregar em **Simular em casa**.
No iPhone, o Safari só dá acesso ao GPS se a página estiver num endereço `https`.

## Regras

- A corrida só começa quando arrancas. Os dois carros partem lado a lado.
- Quando paras, o vermelho para. Quando arrancas, ele arranca.
- O tempo ganho acima do limite (com 3 km/h de tolerância) é devolvido como penalização.
- Se saíres do trajeto, o teu caminho é recalculado; o vermelho mantém o dele.
- A diferença compara o tempo que falta a cada um até ao destino.
- Sinal de limite tracejado: não há dado no mapa, é uma estimativa pelo tipo de estrada.

## Limitações

- O ecrã tem de ficar ligado e o Safari aberto: em segundo plano o iPhone corta o GPS à página.
- Trajetos, pesquisa e mapa usam serviços públicos gratuitos (Valhalla, Photon, OpenFreeMap), que recebem a partida e o destino. Servem para testar; não têm garantia de disponibilidade.

## Ficheiros

`engine.js` motor da corrida · `routing.js` pesquisa e trajetos · `app.js` mapa e interface · `npm test` testes do motor
