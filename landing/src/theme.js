// Runs before the page paints, so the saved light or dark choice never flashes.
try {
  var t = localStorage.getItem('sp-theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch (e) {}
document.documentElement.classList.add('js');
