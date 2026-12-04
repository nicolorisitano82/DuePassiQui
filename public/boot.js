// Eseguito prima di tutto il resto (script classico, non modulo).
// 1. Senza HTTPS il browser blocca posizione, cifratura e installazione. Altervista ignora il
//    redirect del .htaccess, quindi lo si fa qui.
if (location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
  location.replace('https://' + location.host + location.pathname + location.search + location.hash)
}
// 2. Clickjacking: un altro sito potrebbe mostrare l'app dentro un riquadro trasparente e far
//    toccare pulsanti senza che l'utente se ne accorga. Il server non può impedirlo con le
//    intestazioni (Altervista le ignora), quindi la pagina esce dal riquadro o si nasconde.
if (window.top !== window.self) {
  try {
    window.top.location.href = window.self.location.href
  } catch (e) {
    document.documentElement.style.display = 'none'
  }
}
