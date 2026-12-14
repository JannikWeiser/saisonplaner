// Darstellung (automatisch / hell / dunkel) pro Gerät – früh im <head>, damit nichts aufblitzt.
(function () {
  var t = null;
  try { t = localStorage.getItem('planer:theme'); } catch (e) { /* privat */ }
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
})();
