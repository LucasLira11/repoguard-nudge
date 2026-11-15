// Cliente da API pública de previsão do tempo.
async function previsao(cidade, chave) {
  const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(cidade)}&appid=${chave}&units=metric`;
  const resposta = await fetch(url);
  if (!resposta.ok) {
    throw new Error(`falha na consulta: ${resposta.status}`);
  }
  return resposta.json();
}

module.exports = { previsao };
