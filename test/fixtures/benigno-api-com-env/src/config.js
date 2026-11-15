// Configuração lida do ambiente, como manda o 12-factor.
module.exports = {
  chave: process.env.OPENWEATHER_API_KEY,
  porta: Number(process.env.PORT || 3000),
};
