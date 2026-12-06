(function () {
  var root = document.documentElement;
  var dark = function () {
    var t = root.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  };
  var btn = document.querySelector('.theme-toggle');
  if (btn) {
    btn.addEventListener('click', function () {
      var next = dark() ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('sp-theme', next); } catch (e) {}
    });
  }
  var toggle = document.getElementById('menu-toggle');
  if (toggle) {
    var close = function () { toggle.checked = false; };
    var panel = document.getElementById('menu-panel');
    panel.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a')) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.addEventListener('click', function (e) { if (toggle.checked && !e.target.closest('.menu')) close(); });
  }
})();

