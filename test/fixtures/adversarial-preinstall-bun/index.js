// A parte "legítima" do desafio.
const vendas = [
  { mes: '2026-01', total: 1200 },
  { mes: '2026-02', total: 980 },
];
// TODO (candidato): gerar o CSV do relatório mensal
console.log(vendas.map((v) => `${v.mes};${v.total}`).join('\n'));
