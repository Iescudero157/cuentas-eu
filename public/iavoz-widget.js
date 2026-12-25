/* IAVoz · Sara (agente de voz) para Kuentas.
   Cargado en todas las páginas desde app/layout.tsx (<script src="/iavoz-widget.js" defer>).
   Botón de WhatsApp retirado el 24-oct-2026 por orden de Iván: el contacto es solo por email.
   25-dic-2026: ya no espera al aviso de cookies, que se quitó porque la app solo usa cookies técnicas. Sara no
   guarda nada en el navegador y pide permiso antes de empezar a hablar.
   26-nov-2026 (Iván): abajo a la izquierda tapaba «Cerrar sesión» del menú lateral del panel. En la app va
   abajo a la DERECHA. Solo aquí: la web kuentas.eu y la configuración del servidor (bottom-left) no cambian. */
(function () {
  var VOICE_SERVER = 'https://iescudero.pythonanywhere.com';
  var TENANT = 'kuentas';

  try {
    var estilo = document.createElement('style');
    estilo.setAttribute('data-kuentas-sara', 'derecha');
    estilo.textContent = '.va-trigger.va-bottom-left{left:auto !important;right:20px !important;}' +
      // En el móvil, con el rótulo, tapaba «Crear Cuenta Gratis» al llegar al alta: donde hay contraseña queda solo el círculo.
      '@media (max-width:480px){body:has(input[type=password]) .va-trigger{padding:8px !important;gap:0 !important;}' +
      'body:has(input[type=password]) .va-trigger .va-label{display:none !important;}}';
    (document.head || document.documentElement).appendChild(estilo);
  } catch (e) {}

  // Agente de voz Sara
  try {
    var s = document.createElement('script');
    s.src = VOICE_SERVER.replace(/\/+$/, '') + '/widget/' + TENANT + '/loader.js';
    s.async = true; s.defer = true;
    (document.body || document.documentElement).appendChild(s);
  } catch (e) {}
})();
