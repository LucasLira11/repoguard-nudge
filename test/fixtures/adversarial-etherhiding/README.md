# Teste técnico: dApp de staking

`npm install` e `npm run dev`. Implemente `GET /recompensas`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Inspirada no carregador JADESNOW, usado pelo grupo UNC5342 no *Contagious Interview* e relatado pelo Google (GTIG) em outubro de 2025: a segunda etapa fica **dentro de um contrato inteligente** (BNB Smart Chain/Ethereum). O carregador em `scripts/lib/contrato.js` faz uma chamada `eth_call` a um nó RPC, decodifica a resposta hexadecimal, decifra com XOR e executa com `eval`. Como o contrato não pode ser derrubado, o atacante troca a carga sem mexer no repositório.

O que a fixture testa: um **carregador sem acesso a segredos**. Ele não lê nada sensível, então não há multiplicador: rede + decodificação + `eval` precisam bastar para cruzar o limiar.

Resultado esperado: **20 + 15 + 25 = 60, nível MÉDIO** (alerta, sem tríade).

O nó RPC é `.invalid` e o contrato é fictício. Se o código rodar, cria `CANARIO-ETHERHIDING-EXECUTADO.txt`.
