(() => {
  'use strict';
  const out = document.getElementById('out');
  const id = decodeURIComponent(location.pathname.split('/').pop() || '').toUpperCase();

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function notFound() {
    const box = el('section', 'invalid');
    box.append(el('h1', '', 'Certificate not found'), el('p', '', `No valid StudyPath certificate has the ID "${id.slice(0, 20)}". It may have been mistyped, or the holder deleted it.`));
    const a = el('a', 'btn', 'Go to StudyPath by Izzy');
    a.href = '/';
    box.append(a);
    out.replaceChildren(box);
  }

  async function run() {
    let data;
    try {
      const res = await fetch('/api/verify/' + encodeURIComponent(id));
      if (!res.ok) return notFound();
      data = (await res.json()).certificate;
    } catch {
      out.replaceChildren(el('p', 'loading', 'Could not reach the server. Check your connection.'));
      return;
    }
    document.title = `Certificate ${data.id} · StudyPath by Izzy`;

    const status = el('p', 'status', '✓ Verified: this certificate is genuine and was issued by this StudyPath server');
    const cert = el('article', 'cert');
    cert.append(
      el('p', 'cert-org', 'StudyPath by Izzy'),
      el('h1', '', 'Certificate of Learning'),
      el('p', 'cert-line', 'This certifies that'),
      el('p', 'cert-name', data.name),
      el('p', 'cert-line', 'demonstrated knowledge of'),
      el('p', 'cert-topic', data.topic),
      el('p', 'cert-score', `by scoring ${data.score} out of ${data.total} (${data.percent}%) on a graded assessment`)
    );
    const meta = el('div', 'cert-meta');
    const issued = new Date(data.issued_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    const m1 = el('div');
    m1.append(el('small', '', 'Issued'), el('strong', '', issued));
    const m2 = el('div');
    m2.append(el('small', '', 'Certificate ID'), el('strong', 'mono', data.id));
    meta.append(m1, m2);
    cert.append(meta, el('p', 'cert-note', 'This is a self-paced proof of learning from an AI-generated assessment. It is not an accredited academic qualification. Verify at: ' + location.origin + '/verify/' + data.id));

    const print = el('button', 'btn', '🖨 Print or save as PDF');
    print.type = 'button';
    print.addEventListener('click', () => window.print());
    const home = el('a', 'btn ghost', 'Learn with StudyPath by Izzy');
    home.href = '/';
    const actions = el('div', 'actions');
    actions.append(print, home);
    out.replaceChildren(status, cert, actions);
    if (new URLSearchParams(location.search).get('print') === '1') setTimeout(() => window.print(), 300);
  }

  run();
})();
