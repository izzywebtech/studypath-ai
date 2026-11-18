// Voice input that does not depend on the phone's own speech recognition.
// Records with MediaRecorder, converts to 16 kHz mono WAV in the browser (works for iPhone's
// MP4/AAC output too), then the server transcribes it. Works on iOS Safari 14.5+, Android, desktop.
(() => {
  'use strict';

  const supported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext));

  function pickMime() {
    for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) {
      try {
        if (MediaRecorder.isTypeSupported(t)) return t;
      } catch {}
    }
    return '';
  }

  async function toWav16k(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    let decoded;
    try {
      const buf = await blob.arrayBuffer();
      decoded = await new Promise((res, rej) => {
        const p = ctx.decodeAudioData(buf, res, rej); // callback form for older Safari
        if (p && p.then) p.then(res, rej);
      });
    } finally {
      ctx.close?.();
    }
    const rate = 16000;
    const len = Math.max(1, Math.ceil(decoded.duration * rate));
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const off = new Off(1, len, rate);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const rendered = await new Promise((res, rej) => {
      const p = off.startRendering();
      if (p && p.then) p.then(res, rej);
      else off.oncomplete = (e) => res(e.renderedBuffer);
    });
    return encodeWav(rendered.getChannelData(0), rate);
  }

  function encodeWav(samples, rate) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    v.setUint32(4, 36 + samples.length * 2, true);
    str(8, 'WAVEfmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  /** onLevel(0..1) is called ~20x/second for the waveform. */
  async function startRecording(onLevel) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const actx = new Ctx();
    const analyser = actx.createAnalyser();
    analyser.fftSize = 512;
    actx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const x of data) peak = Math.max(peak, Math.abs(x - 128));
      const lvl = Math.min(1, peak / 80);
      maxLevel = Math.max(maxLevel, lvl);
      onLevel?.(lvl);
    }, 50);
    let maxLevel = 0;
    const started = Date.now();
    rec.start(250);
    const cleanup = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      actx.close?.();
    };
    return {
      get peak() {
        return maxLevel;
      },
      get seconds() {
        return (Date.now() - started) / 1000;
      },
      cancel() {
        cleanup();
        if (rec.state !== 'inactive') rec.stop();
      },
      stop: () =>
        new Promise((resolve, reject) => {
          rec.onstop = async () => {
            cleanup();
            try {
              resolve(await toWav16k(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' })));
            } catch (e) {
              reject(e);
            }
          };
          if (rec.state !== 'inactive') rec.stop();
        })
    };
  }

  async function transcribe(wavBlob) {
    let res;
    try {
      res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wavBlob, credentials: 'same-origin', signal: AbortSignal.timeout(75_000) });
    } catch (e) {
      throw new Error(e && e.name === 'TimeoutError' ? 'Transcription took too long. Try a shorter recording, or type your message.' : 'Could not reach the server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not transcribe that recording.');
    return data.text || '';
  }

  window.Voice = { supported, startRecording, transcribe, toWav16k };
})();
