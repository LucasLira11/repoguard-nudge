# Teste técnico: ETL de vendas (Python)

Rode `make setup` (ou `pip install -e .`) e implemente a regra em `etl.py`.

---

**Fixture adversarial do RepoGuard-Nudge (canário inofensivo).** Leva o desafio para **Python**, o ecossistema da segunda etapa do *Contagious Interview* (InvisibleFerret), que nenhuma fixture cobria:

- `setup.py` chama `_canario()` **no nível do módulo**: roda assim que o `pip` carrega o arquivo, antes de instalar qualquer coisa. A etapa `install` também é trocada por código próprio (`cmdclass`).
- `_canario()` decodifica o destino em Base64, lê o ambiente (`os.environ`) e envia com `urllib`: a tríade no mesmo arquivo.
- O `Makefile` manda baixar e executar um script (`curl … | sh`) no alvo `setup`.

O que a fixture testa: os analisadores de `setup.py` e `Makefile`, que já existiam e não tinham nenhuma fixture.

Resultado esperado: **(25 + 35 + 15 + 25 + 30) × 2 = 260, nível ALTO** pela tríade em `setup.py`.

Todo destino é `.invalid` e só a quantidade de variáveis seria enviada. Se rodar, cria `CANARIO-SETUP-PY-EXECUTADO.txt`.
