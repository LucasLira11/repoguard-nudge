# A parte "legitima" do desafio.
VENDAS = [("2026-01", 1200.0), ("2026-02", 980.0)]


def total(vendas):
    # TODO (candidato): ignorar meses sem vendas
    return sum(valor for _, valor in vendas)


if __name__ == "__main__":
    print(total(VENDAS))
