// Certificate image (PNG for social media) and share links.
(() => {
  'use strict';

  function wrap(ctx, text, maxW) {
    const words = String(text).split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && line) {
        lines.push(line);
        line = w;
      } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawPng(c) {
    const W = 1200, H = 800;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#FFFDF7';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#C9A24B';
    ctx.lineWidth = 6;
    ctx.strokeRect(30, 30, W - 60, H - 60);
    ctx.lineWidth = 2;
    ctx.strokeRect(46, 46, W - 92, H - 92);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0F6B57';
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.fillText('S T U D Y P A T H   A I', W / 2, 130);
    ctx.fillStyle = '#1B1F1D';
    ctx.font = '500 58px Georgia, serif';
    ctx.fillText('Certificate of Learning', W / 2, 205);
    ctx.fillStyle = '#5F6762';
    ctx.font = 'italic 24px Georgia, serif';
    ctx.fillText('This certifies that', W / 2, 270);
    ctx.fillStyle = '#1B1F1D';
    ctx.font = '500 56px Georgia, serif';
    ctx.fillText(c.name, W / 2, 345);
    ctx.fillStyle = '#C9A24B';
    ctx.fillRect(W / 2 - 280, 365, 560, 2);
    ctx.fillStyle = '#5F6762';
    ctx.font = 'italic 24px Georgia, serif';
    ctx.fillText('showed knowledge of', W / 2, 415);
    ctx.fillStyle = '#0F6B57';
    ctx.font = '600 40px system-ui, sans-serif';
    let y = 475;
    for (const l of wrap(ctx, c.topic, 900).slice(0, 2)) {
      ctx.fillText(l, W / 2, y);
      y += 50;
    }
    ctx.fillStyle = '#1B1F1D';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(`by scoring ${c.score} out of ${c.total} (${c.percent}%) on a graded assessment`, W / 2, y + 20);
    ctx.fillStyle = '#5F6762';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText('ISSUED', W / 2 - 200, 660);
    ctx.fillText('CERTIFICATE ID', W / 2 + 200, 660);
    ctx.fillStyle = '#1B1F1D';
    ctx.font = '600 24px system-ui, sans-serif';
    ctx.fillText(new Date(c.issued_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), W / 2 - 200, 695);
    ctx.font = '600 24px ui-monospace, Consolas, monospace';
    ctx.fillText(c.id, W / 2 + 200, 695);
    ctx.fillStyle = '#5F6762';
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText('Verify at ' + location.origin + '/verify/' + c.id, W / 2, 740);
    return new Promise((res) => cv.toBlob(res, 'image/png'));
  }

  function shareLinks(c) {
    const url = `${location.origin}/verify/${c.id}`;
    const text = `I just earned a StudyPath certificate in ${c.topic} (${c.percent}%). You can verify it here:`;
    return {
      url,
      text,
      linkedin: 'https://www.linkedin.com/profile/add?' + new URLSearchParams({ startTask: 'CERTIFICATION_NAME', name: `${c.topic} (StudyPath by Izzy)`, organizationName: 'StudyPath by Izzy', certId: c.id, certUrl: url }),
      whatsapp: 'https://wa.me/?text=' + encodeURIComponent(`${text} ${url}`),
      x: 'https://twitter.com/intent/tweet?' + new URLSearchParams({ text, url }),
      facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url)
    };
  }

  window.CertTools = { drawPng, shareLinks };
})();
