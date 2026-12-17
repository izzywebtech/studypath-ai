(() => {
  'use strict';

  const root = document.getElementById('app');
  const state = {
    user: null,
    options: { levels: [], experience: [], languages: [] },
    mock: false,
    signupEnabled: true,
    googleClientId: null,
    emailReset: false,
    chats: [],
    chatId: null,
    chatTitle: '',
    messages: [],
    streaming: false,
    abort: null,
    pasted: [], // long pasted texts staged in the composer
    pendingProject: null, // files staged in the composer (zip, folder or loose files)
    project: null, // project already attached to the open chat: {name, files, bytes}
    pending: [] // pictures staged in the composer: {url (preview), b64 (upload), thumb (device copy)}
  };
  let ui = null; // refs to persistent shell elements

  // ---------- tiny DOM helpers ----------

  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch('/api' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg) {
    document.querySelector('.toast')?.remove();
    const t = h('div', { class: 'toast', role: 'status', text: msg });
    document.body.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 3500);
  }

  const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

  // ---------- modal ----------

  function openModal(title, body, { wide = false } = {}) {
    const prevFocus = document.activeElement;
    const backdrop = h('div', { class: 'modal-backdrop' });
    const bodyWrap = h('div', { class: 'modal-body' }, body);
    const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('close'));
    const modal = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'modal-head' }, h('h2', { text: title }), closeBtn), bodyWrap);
    backdrop.append(modal);
    backdrop.addEventListener('mousedown', (e) => e.target === backdrop && close());
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      prevFocus?.focus?.();
    }
    document.addEventListener('keydown', onKey);
    document.body.append(backdrop);
    closeBtn.focus();
    return { close, setBody: (el) => bodyWrap.replaceChildren(el) };
  }

  // ---------- auth screen ----------

  function renderAuth(mode = 'login') {
    ui = null;
    const isSignup = mode === 'signup';
    const err = h('p', { class: 'form-error', role: 'alert' });
    const name = h('input', { id: 'f-name', type: 'text', autocomplete: 'name', required: true, maxlength: '60' });
    const email = h('input', { id: 'f-email', type: 'email', autocomplete: 'email', required: true });
    const pass = h('input', { id: 'f-pass', type: 'password', autocomplete: isSignup ? 'new-password' : 'current-password', required: true, minlength: isSignup ? '8' : null });
    const googleBox = h('div', { class: 'google-box' });
    const level = h('select', { id: 'f-level' }, state.options.levels.map((l) => h('option', { value: l, selected: l === 'Self-learner', text: l })));
    const submit = h('button', { class: 'btn primary block', type: 'submit', text: isSignup ? 'Create account' : 'Log in' });

    const form = h(
      'form',
      {
        class: 'auth-form',
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          submit.disabled = true;
          try {
            const body = isSignup ? { name: name.value, email: email.value, password: pass.value, level: level.value } : { email: email.value, password: pass.value };
            const { user } = await api(isSignup ? '/signup' : '/login', { method: 'POST', body });
            state.user = user;
            await enterApp();
          } catch (ex) {
            err.textContent = ex.message;
            submit.disabled = false;
          }
        }
      },
      isSignup && field('Your name', name),
      field('Email', email),
      passwordField(isSignup ? 'Password (at least 8 characters)' : 'Password', pass),
      !isSignup && h('button', { class: 'link-btn forgot', type: 'button', text: 'Forgot password?', onclick: () => renderForgot(email.value) }),
      isSignup && field('Your learning stage', level),
      err,
      submit
    );

    const switchLink = h('button', {
      class: 'link-btn',
      type: 'button',
      text: isSignup ? 'Already have an account? Log in' : 'New here? Create a free account',
      onclick: () => renderAuth(isSignup ? 'login' : 'signup')
    });

    root.replaceChildren(
      h(
        'div',
        { class: 'auth-page' },
        h(
          'section',
          { class: 'auth-hero' },
          logo(),
          h('h1', { text: 'Turn curiosity into a clear learning path.' }),
          h('p', { text: 'StudyPath is a free, open-source AI learning mentor for anyone who wants to learn. Chat about any topic, get code checked by a real parser, get sources you can verify, and earn certificates anyone can check.' }),
          h('ul', { class: 'hero-points' }, h('li', { text: 'Chats saved to your account' }), h('li', { text: 'Code checked, facts flagged, sources verified' }), h('li', { text: 'Verifiable proof of learning' }))
        ),
        h(
          'section',
          { class: 'auth-card' },
          h('h2', { text: isSignup ? 'Create your account' : 'Welcome back' }),
          state.mock && h('p', { class: 'demo-note', text: 'Demo mode: AI replies are placeholders until an API key is set.' }),
          isSignup && !state.signupEnabled ? h('p', { class: 'form-error', text: 'Sign-ups are currently closed.' }) : form,
          state.googleClientId && h('div', { class: 'or' }, h('span', { text: 'or' })),
          googleBox,
          state.signupEnabled && switchLink
        )
      )
    );
    (isSignup ? name : email).focus();
    mountGoogle(googleBox);
  }

  function passwordField(label, input) {
    const toggle = h('button', { class: 'pw-toggle', type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false' }, icon('eye', 20));
    toggle.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      toggle.setAttribute('aria-pressed', String(show));
      toggle.replaceChildren(icon(show ? 'eyeoff' : 'eye', 20));
    });
    return h('div', { class: 'field' }, h('label', { for: input.id, text: label }), h('div', { class: 'pw-wrap' }, input, toggle));
  }

  function mountGoogle(box) {
    if (!state.googleClientId) return;
    const init = () => {
      window.google.accounts.id.initialize({
        client_id: state.googleClientId,
        callback: async ({ credential }) => {
          try {
            const { user } = await api('/google', { method: 'POST', body: { credential } });
            state.user = user;
            await enterApp();
          } catch (ex) {
            toast(ex.message);
          }
        }
      });
      window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'continue_with', width: Math.min(360, box.clientWidth || 320) });
    };
    if (window.google?.accounts?.id) return init();
    const sc = h('script', { src: 'https://accounts.google.com/gsi/client', async: true });
    sc.onload = init;
    sc.onerror = () => box.remove();
    document.head.append(sc);
  }

  function authShell(title, ...children) {
    root.replaceChildren(
      h('div', { class: 'auth-page' },
        h('section', { class: 'auth-hero' }, logo(), h('h1', { text: 'Turn curiosity into a clear learning path.' })),
        h('section', { class: 'auth-card' }, h('h2', { text: title }), ...children))
    );
  }

  function renderForgot(prefill = '') {
    ui = null;
    const err = h('p', { class: 'form-error', role: 'alert' });
    const email = h('input', { id: 'fg-email', type: 'email', autocomplete: 'email', required: true, value: prefill });
    const submit = h('button', { class: 'btn primary block', type: 'submit', text: 'Send reset link' });
    const form = h('form', { class: 'auth-form', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      err.textContent = '';
      try {
        const r = await api('/forgot', { method: 'POST', body: { email: email.value } });
        form.replaceChildren(...[h('p', { text: r.message }), state.emailReset ? null : h('p', { class: 'muted small', text: 'Email sending is not set up on this server yet, so no email will arrive. Ask the site owner to reset it.' })].filter(Boolean));
      } catch (ex) {
        err.textContent = ex.message;
        submit.disabled = false;
      }
    } }, h('p', { class: 'muted', text: 'Enter your account email and we will send a link to choose a new password.' }), field('Email', email), err, submit);
    authShell('Reset your password', form, h('button', { class: 'link-btn', type: 'button', text: 'Back to log in', onclick: () => renderAuth('login') }));
    email.focus();
  }

  function renderReset(token) {
    ui = null;
    const err = h('p', { class: 'form-error', role: 'alert' });
    const pass = h('input', { id: 'rs-pass', type: 'password', autocomplete: 'new-password', required: true, minlength: '8' });
    const submit = h('button', { class: 'btn primary block', type: 'submit', text: 'Save new password' });
    const form = h('form', { class: 'auth-form', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      err.textContent = '';
      try {
        await api('/reset', { method: 'POST', body: { token, password: pass.value } });
        history.replaceState(null, '', '/');
        toast('Password changed. Please log in.');
        renderAuth('login');
      } catch (ex) {
        err.textContent = ex.message;
        submit.disabled = false;
      }
    } }, passwordField('New password (at least 8 characters)', pass), err, submit);
    authShell('Choose a new password', form);
    pass.focus();
  }

  function field(label, input) {
    return h('div', { class: 'field' }, h('label', { for: input.id, text: label }), input);
  }

  function logo() {
    return h('div', { class: 'brand' }, h('img', { src: '/icons/icon.svg', alt: '', width: '32', height: '32' }), h('span', { text: 'StudyPath by Izzy' }));
  }

  // ---------- app shell ----------

  async function enterApp() {
    await refreshChats();
    state.chatId = null;
    state.messages = [];
    state.chatTitle = '';
    buildShell();
    renderSidebar();
    renderMessages();
  }

  async function refreshChats() {
    try {
      state.chats = (await api('/chats')).chats;
    } catch (ex) {
      if (ex.status === 401) return logoutLocal();
      toast(ex.message);
    }
  }

  function buildShell() {
    const sidebarList = h('nav', { class: 'chat-list', 'aria-label': 'Your chats' });
    const menu = h('div', { class: 'user-menu hidden' });
    const userBtn = h('button', { class: 'user-btn', 'aria-haspopup': 'true', onclick: () => menu.classList.toggle('hidden') });
    const sidebar = h(
      'aside',
      { class: 'sidebar' },
      h('div', { class: 'sidebar-top' }, logo(), h('button', { class: 'icon-btn mobile-only', 'aria-label': 'Close menu', onclick: () => setSidebar(false) }, icon('close'))),
      h('button', { class: 'btn new-chat', onclick: () => { newChat(); setSidebar(false); } }, icon('plus', 18), 'New chat'),
      sidebarList,
      h('div', { class: 'sidebar-foot' }, menu, userBtn)
    );

    menu.append(
      h('button', { onclick: () => { menu.classList.add('hidden'); openCertificates(); } }, icon('award', 18), 'My certificates'),
      h('button', { onclick: () => { menu.classList.add('hidden'); openSettings(); } }, icon('settings', 18), 'Settings'),
      h('button', { onclick: () => { menu.classList.add('hidden'); openReport(); } }, icon('flag', 18), 'Report a problem'),
      h('button', { onclick: logout }, icon('logout', 18), 'Log out')
    );

    const title = h('h1', { class: 'chat-title', text: 'New chat', title: 'Tap to rename this chat', onclick: () => { const c = state.chats.find((x) => x.id === state.chatId); if (c) renameChat(c); } });
    const certBtn = h('button', { class: 'btn small cert-btn hidden', onclick: startQuiz }, icon('award', 18), h('span', { text: 'Get certified' }));
    const courseBtn = h('button', { class: 'btn small course-btn', type: 'button', title: 'Build a downloadable course', onclick: () => makeCourse() }, icon('book', 18), h('span', { text: 'Build course' }));
    const topbar = h('header', { class: 'topbar' }, h('button', { class: 'icon-btn mobile-only', 'aria-label': 'Open menu', onclick: () => setSidebar(true) }, icon('menu', 22)), title, courseBtn, certBtn);

    const messagesEl = h('div', { class: 'messages', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
    const input = h('textarea', {
      class: 'composer-input',
      rows: '1',
      placeholder: window.innerWidth < 600 ? 'Reply to StudyPath' : 'Reply to StudyPath, or tap the microphone to speak',
      'aria-label': 'Message',
      onpaste: onComposerPaste,
      oninput: () => { autosize(); syncSend(); },
      onkeydown: (e) => {
        // On phones and tablets the Return key adds a new line; only the send button sends.
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch()) {
          e.preventDefault();
          submitComposer();
        }
      },
      onpaste: (e) => {
        const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (files.length) {
          e.preventDefault();
          addImages(files);
        }
      }
    });
    const fileInput = h('input', { type: 'file', multiple: true, class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
    const dirInput = h('input', { type: 'file', multiple: true, class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
    dirInput.setAttribute('webkitdirectory', '');
    const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
    const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden', 'aria-hidden': 'true', tabindex: '-1', onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; } });
    const menuItem = (iconName, label, input) => h('button', { type: 'button', role: 'menuitem', onclick: () => { attachMenu.classList.add('hidden'); input.click(); } }, icon(iconName, 18), h('span', {}, label));
    const attachMenu = h('div', { class: 'attach-menu hidden', role: 'menu' },
      menuItem('image', 'Photos', photoInput),
      isTouch() && menuItem('camera', 'Take a photo', cameraInput),
      menuItem('clip', 'Files or a zip', fileInput),
      !isTouch() && menuItem('folder', 'A whole folder', dirInput),
      h('button', { type: 'button', role: 'menuitem', onclick: () => { attachMenu.classList.add('hidden'); if (!state.messages.some((m) => m.role === 'assistant')) return toast('Chat about a topic first, then I can build a course around it.'); makeCourse(); } }, icon('file', 18), h('span', {}, 'Build a course'))
    );
    const attachBtn = h('button', { class: 'round attach-plus', type: 'button', 'aria-label': 'Add photos, files or a project', 'aria-haspopup': 'menu', title: 'Add photos, files or a project', onclick: (e) => { e.stopPropagation(); attachMenu.classList.toggle('hidden'); } }, icon('plus', 20));
    document.addEventListener('click', () => attachMenu.classList.add('hidden'));
    const attachRow = h('div', { class: 'attach-row hidden' });
    const sendBtn = h('button', { class: 'round primary', type: 'button', 'aria-label': 'Send message', disabled: true, onclick: () => (state.streaming ? stopStreaming() : submitComposer()) }, icon('send'));
    const micBtn = Voice.supported() ? h('button', { class: 'round', type: 'button', 'aria-label': 'Speak your message', onclick: startVoice }, icon('mic')) : null;
    const levelSel = chipSelect('Learning stage', state.options.levels, state.user.level, (v) => saveProfile({ level: v }));
    const langSel = chipSelect('Reply language', state.options.languages, state.user.language, (v) => saveProfile({ language: v }));
    const voiceRow = h('div', { class: 'voice-row hidden' });
    const composerBox = h('div', { class: 'composer-box' }, attachRow, input, voiceRow, h('div', { class: 'composer-bar' }, fileInput, dirInput, photoInput, cameraInput, h('span', { class: 'attach-wrap' }, attachBtn, attachMenu), levelSel, langSel, h('span', { class: 'grow' }), micBtn, sendBtn));
    const quick = h('div', { class: 'quick-chips' });
    const projectBar = h('div', { class: 'project-bar hidden' });
    const composer = h('div', { class: 'composer' }, projectBar, quick, composerBox, h('p', { class: 'fineprint', text: 'StudyPath can make mistakes. Use Fact-check on important answers and verify with trusted sources.' }));

    const jumpBtn = h('button', { class: 'jump hidden', type: 'button', 'aria-label': 'Scroll to the latest message', onclick: () => messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' }) }, icon('down', 20));
    messagesEl.addEventListener('scroll', () => jumpBtn.classList.toggle('hidden', messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 240), { passive: true });
    const scrim = h('div', { class: 'scrim', onclick: () => setSidebar(false) });
    const shell = h('div', { class: 'shell' }, sidebar, scrim, h('main', { class: 'main' }, topbar, h('div', { class: 'msgs-wrap' }, messagesEl, jumpBtn), composer));
    root.replaceChildren(shell);
    ui = { shell, sidebarList, userBtn, title, certBtn, messagesEl, input, sendBtn, micBtn, menu, composerBox, voiceRow, quick, attachRow, jumpBtn, projectBar };
    document.addEventListener('click', (e) => {
      if (ui && !ui.menu.contains(e.target) && !ui.userBtn.contains(e.target)) ui.menu.classList.add('hidden');
    });
    renderUserBtn();
  }

  function chipSelect(label, options, value, onchange) {
    const sel = h('select', { class: 'chip-select', 'aria-label': label, onchange: (e) => onchange(e.target.value) }, options.map((o) => h('option', { value: o, selected: o === value, text: o })));
    return sel;
  }

  async function saveProfile(patch) {
    try {
      const { user } = await api('/me', { method: 'PATCH', body: patch });
      state.user = user;
      renderUserBtn();
    } catch (ex) {
      toast(ex.message);
    }
  }

  function syncSend() {
    if (!ui) return;
    ui.sendBtn.disabled = !state.streaming && !ui.input.value.trim() && !state.pending.length && !state.pendingProject && !state.pasted.length;
  }

  // ---------- voice ----------

  async function startVoice() {
    if (state.streaming || !ui) return;
    let rec;
    const bars = Array.from({ length: 36 }, () => h('i'));
    const time = h('span', { class: 'rec-time', text: '0:00' });
    const wave = h('div', { class: 'wave', 'aria-hidden': 'true' }, bars);
    let tick;
    const finish = () => {
      clearInterval(tick);
      ui.voiceRow.classList.add('hidden');
      ui.voiceRow.replaceChildren();
      ui.input.classList.remove('hidden');
    };
    try {
      rec = await Voice.startRecording((lvl) => {
        bars.push(bars.shift());
        const b = bars[bars.length - 1];
        b.style.height = 4 + Math.round(lvl * 30) + 'px';
      });
    } catch (ex) {
      return toast(ex && ex.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in your browser settings, or type instead.' : 'Voice input is not available here. Voice needs HTTPS or localhost.');
    }
    const cancel = h('button', { class: 'round', type: 'button', 'aria-label': 'Cancel recording', onclick: () => { rec.cancel(); finish(); } }, icon('close'));
    const stop = h('button', { class: 'round primary', type: 'button', 'aria-label': 'Stop and transcribe', onclick: async () => {
      stop.disabled = true;
      time.textContent = 'Transcribing…';
      try {
        const quiet = rec.peak < 0.04;
        const wav = await rec.stop();
        if (quiet) {
          finish();
          return toast('I could not hear anything. Check that your microphone is not muted, then try again.');
        }
        const text = await Voice.transcribe(wav);
        finish();
        if (!text) return toast('I could not hear any speech. Try again a little closer to the microphone.');
        ui.input.value = (ui.input.value ? ui.input.value + ' ' : '') + text;
        autosize();
        syncSend();
        ui.input.focus();
        toast('Check the text, fix any word, then press send.');
      } catch (ex) {
        finish();
        toast(ex.message || 'Could not transcribe. You can type instead.');
      }
    } }, icon('stop'));
    ui.input.classList.add('hidden');
    ui.voiceRow.classList.remove('hidden');
    ui.voiceRow.replaceChildren(cancel, h('span', { class: 'rec-dot' }), time, wave, stop);
    tick = setInterval(() => {
      if (!stop.disabled) {
        const sec = Math.floor(rec.seconds);
        time.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
        if (sec >= 240) stop.click();
      }
    }, 250);
  }

  function renderUserBtn() {
    const initial = (state.user.name || '?').trim().charAt(0).toUpperCase();
    const av = state.user.avatar ? h('img', { class: 'avatar', src: state.user.avatar, alt: '', referrerpolicy: 'no-referrer', width: '34', height: '34', onerror: (e) => e.currentTarget.replaceWith(h('span', { class: 'avatar', text: initial })) }) : h('span', { class: 'avatar', text: initial });
    ui.userBtn.replaceChildren(av, h('span', { class: 'user-meta' }, h('strong', { text: state.user.name }), h('small', { text: `${state.user.level} · ${state.user.language}` })));
  }

  function setSidebar(open) {
    ui.shell.classList.toggle('sidebar-open', open);
  }

  function autosize() {
    const el = ui.input;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, Math.max(120, Math.round(window.innerHeight * 0.4))) + 'px';
    el.style.overflowY = el.scrollHeight > el.clientHeight + 1 ? 'auto' : 'hidden';
  }

  // ---------- sidebar ----------

  function groupChats(chats) {
    const now = Date.now();
    const day = 86400000;
    const groups = [['Today', []], ['Previous 7 days', []], ['Older', []]];
    for (const c of chats) {
      const age = now - c.updated_at;
      groups[age < day ? 0 : age < 7 * day ? 1 : 2][1].push(c);
    }
    return groups.filter(([, items]) => items.length);
  }

  function renderSidebar() {
    if (!ui) return;
    if (!state.chats.length) {
      ui.sidebarList.replaceChildren(h('p', { class: 'empty-list', text: 'Your chats will appear here.' }));
      return;
    }
    const nodes = [];
    for (const [label, items] of groupChats(state.chats)) {
      nodes.push(h('h3', { class: 'group-label', text: label }));
      for (const c of items) {
        nodes.push(
          h(
            'div',
            { class: 'chat-item' + (c.id === state.chatId ? ' active' : '') },
            h('button', { class: 'chat-open', title: c.title, text: c.title, onclick: () => { openChat(c.id); setSidebar(false); } }),
            h('button', { class: 'chat-act', 'aria-label': `Rename ${c.title}`, title: 'Rename', onclick: () => renameChat(c) }, icon('pencil', 16)),
            h('button', { class: 'chat-act', 'aria-label': `Delete ${c.title}`, title: 'Delete', onclick: () => deleteChat(c) }, icon('trash', 16))
          )
        );
      }
    }
    ui.sidebarList.replaceChildren(...nodes);
  }

  async function openChat(id) {
    if (state.streaming) return toast('Wait for the reply to finish, or press stop.');
    try {
      const data = await api(`/chats/${id}`);
      state.chatId = id;
      state.project = data.project || null;
      renderProjectBar();
      state.chatTitle = data.chat.title;
      state.messages = data.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources || [], checks: m.checks || null, nexts: m.nexts || [], hasSuggest: !!m.hasSuggest }));
      renderSidebar();
      renderMessages(true);
      const withPics = state.messages.filter((m) => m.role === 'user' && splitPics(m.content).n > 0);
      if (withPics.length) {
        const found = await loadThumbs(withPics.map((m) => m.id));
        if (state.chatId === id && found.size) {
          for (const m of withPics) m.thumbs = found.get(m.id);
          renderMessages();
        }
      }
    } catch (ex) {
      toast(ex.message);
    }
  }

  function newChat() {
    if (state.streaming) return toast('Wait for the reply to finish, or press stop.');
    state.chatId = null;
    state.project = null;
    state.pendingProject = null;
    renderProjectBar();
    renderPending();
    state.chatTitle = '';
    state.messages = [];
    renderSidebar();
    renderMessages(true);
    ui.input.focus();
  }

  async function renameChat(c) {
    const title = window.prompt('Rename chat', c.title);
    if (!title || !title.trim()) return;
    try {
      await api(`/chats/${c.id}`, { method: 'PATCH', body: { title } });
      c.title = title.trim().slice(0, 80);
      if (c.id === state.chatId) state.chatTitle = c.title;
      renderSidebar();
      renderMessages();
    } catch (ex) {
      toast(ex.message);
    }
  }

  async function deleteChat(c) {
    if (!window.confirm(`Delete "${c.title}"? This cannot be undone.`)) return;
    try {
      await api(`/chats/${c.id}`, { method: 'DELETE' });
      state.chats = state.chats.filter((x) => x.id !== c.id);
      if (c.id === state.chatId) newChat();
      else renderSidebar();
    } catch (ex) {
      toast(ex.message);
    }
  }

  // ---------- messages ----------

  const SUGGESTIONS = [
    ['route', 'Build me a learning path', 'path'],
    ['code', 'Find the bug in my code', 'bug'],
    ['book', 'Prepare for a course', 'course'],
    ['bulb', 'Explain it with an analogy', 'analogy']
  ];

  /** Follow-up suggestions travel inside the reply as <next>…</next>; hide them (even half-streamed) from the text. */
  function stripNext(t) {
    return String(t).replace(/<next>[\s\S]*?<\/next>/gi, '').replace(/<next>[\s\S]*$/i, '').replace(/<(n(e(x(t)?)?)?)?$/i, '');
  }

  function nextChips() {
    const last = [...state.messages].reverse().find((m) => m.role === 'assistant');
    if (!last || last.streaming || last.error || !last.nexts?.length) return [];
    return last.nexts.map((t) => {
      const course = /^course:\s*(.+)$/i.exec(t);
      return course
        ? h('button', { class: 'chip', type: 'button', onclick: () => makeCourse({ topic: course[1].trim() }) }, icon('file', 16), `Build a course: ${course[1].trim().slice(0, 50)}`)
        : h('button', { class: 'chip', type: 'button', onclick: () => send(t) }, t.length > 70 ? t.slice(0, 68) + '…' : t);
    });
  }

  function renderMessages(forceBottom = false) {
    if (!ui) return;
    ui.title.textContent = state.chatTitle || 'New chat';
    document.title = state.chatTitle ? `${state.chatTitle} · StudyPath by Izzy` : 'StudyPath by Izzy';
    const hasAssistant = state.messages.some((m) => m.role === 'assistant');
    ui.certBtn.classList.toggle('hidden', !hasAssistant);

    const el = ui.messagesEl;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;

    ui.quick.replaceChildren(...(hasAssistant && !state.streaming ? nextChips() : []));

    if (!state.messages.length) {
      const greet = h('h2', { class: 'greeting' });
      window.slideIn(greet, window.greetingFor(state.user.name.split(' ')[0]));
      el.replaceChildren(
        h(
          'div',
          { class: 'empty' },
          greet,
          h('p', { class: 'sub', text: 'Ask about any topic, paste code to debug, or tap the microphone and speak.' }),
          state.mock && h('p', { class: 'demo-note', text: 'Demo mode: replies are placeholders until GEMMA_API_KEY is set on the server.' }),
          h('div', { class: 'tiles' }, SUGGESTIONS.map(([ic, label, starter]) => h('button', { class: 'tile', onclick: () => send(label, { ground: false, starter }) }, icon(ic, 22), h('span', { text: label }))), h('button', { class: 'tile tile-course', type: 'button', onclick: () => makeCourse() }, icon('book', 22), h('span', { text: 'Build me a full course (PDF or Word)' })))
        )
      );
      return;
    }

    const nodes = state.messages.map((m) => {
      if (m.role === 'user') return userMsgEl(m);
      const body = h('div', { class: 'prose' });
      if (m.content) {
        const md = h('div');
        md.innerHTML = window.renderMarkdown(stripNext(m.content).replace(/^⟦course:[\w-]+⟧/, '')); // safe: renderer escapes all input
        if (m.sources?.length) addCitations(md, m.sources);
        body.append(md);
      } else if (!m.error) {
        const slow = Date.now() - (m.statusAt || Date.now()) > 12000;
        body.append(h('div', { class: 'working', role: 'status' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), h('span', { class: 'status-text', text: slow ? 'Still working. This one needs a little longer…' : m.status || 'Thinking…' })));
      }
      if (m.error) body.append(h('p', { class: 'msg-error', text: m.error }), !m.streaming && h('button', { class: 'chip', type: 'button', onclick: retryLast }, icon('send', 16), 'Try again'));
      const col = h('div', { class: 'col' }, body);
      if (m.checking) col.append(h('p', { class: 'checking' }, h('span', { class: 'spinner sm' }), 'A code checker found a problem. Fixing it…'));
      if (m.checks) col.append(checksEl(m.checks));
      const cm = /^⟦course:([\w-]{1,40})⟧/.exec(m.content || '');
      if (cm) col.append(courseCardEl(cm[1]));
      if (m.sources?.length) col.append(sourcesEl(m.sources, m));
      if (m.hasSuggest && m.id) col.append(h('iframe', { class: 'suggest-frame', src: `/api/messages/${m.id}/suggestions`, title: 'Google Search suggestions', sandbox: 'allow-popups allow-popups-to-escape-sandbox', loading: 'lazy' }));
      if (m.id && m.content && !m.streaming) col.append(factEl(m));
        return h('div', { class: 'msg assistant' }, col);
    });
    el.replaceChildren(...nodes);
    if (forceBottom || nearBottom) el.scrollTop = el.scrollHeight;
  }

  const KIND = { web: 'Web', overview: 'Overview', book: 'Book', paper: 'Paper', course: 'Course' };
  const hostOf = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };

  /** Compact "Sources" row: closed by default, one line per source when opened. */
  function sourcesEl(sources, m) {
    const d = h('details', { class: 'srcs' }, h('summary', {}, icon('link', 16), `${sources.length} source${sources.length === 1 ? '' : 's'}`), h('ol', {}, sources.map((x) => h('li', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, h('span', { class: 'src-title', text: x.title }), h('small', { text: [KIND[x.kind] || x.kind, hostOf(x.url)].filter(Boolean).join(' · ') }))))));
    if (m?.srcOpen) d.open = true;
    d.addEventListener('toggle', () => { if (m) m.srcOpen = d.open; });
    return d;
  }

  /** Turn [1] or [1, 2] in the answer into small link chips that open a card showing where the claim came from. */
  function addCitations(root, sources) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/.test(n.nodeValue) && !n.parentElement.closest('pre, code, a')) nodes.push(n);
    for (const node of nodes) {
      const frag = document.createDocumentFragment();
      let last = 0;
      const re = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g;
      let mt;
      let changed = false;
      while ((mt = re.exec(node.nodeValue))) {
        const nums = mt[1].split(',').map((x) => Number(x.trim()));
        if (!nums.every((x) => x >= 1 && x <= sources.length)) continue;
        frag.append(node.nodeValue.slice(last, mt.index));
        const wrap = h('span', { class: 'cites' });
        for (const num of nums) wrap.append(h('button', { class: 'cite', type: 'button', 'aria-label': `Source ${num}: ${sources[num - 1].title}`, onclick: (e) => showCite(e.currentTarget, sources[num - 1], num) }, String(num)));
        frag.append(wrap);
        last = mt.index + mt[0].length;
        changed = true;
      }
      if (!changed) continue;
      frag.append(node.nodeValue.slice(last));
      node.replaceWith(frag);
    }
  }

  let citePop = null;
  function closeCite() {
    citePop?.remove();
    citePop = null;
  }
  function showCite(btn, src, num) {
    const key = `${num}:${src.url}`;
    const same = citePop && citePop.dataset.key === key;
    closeCite();
    if (same) return;
    const pop = h('div', { class: 'cite-pop', role: 'dialog', 'aria-label': `Source ${num}` }, h('small', { class: 'cite-kind', text: [`Source ${num}`, KIND[src.kind] || src.kind].filter(Boolean).join(' · ') }), h('strong', { text: src.title }), h('small', { text: hostOf(src.url) }), h('a', { class: 'btn small primary', href: src.url, target: '_blank', rel: 'noopener noreferrer' }, icon('link', 16), 'Open source'));
    pop.dataset.key = key;
    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const hgt = pop.offsetHeight;
    pop.style.left = Math.max(12, Math.min(r.left - 8, window.innerWidth - w - 12)) + 'px';
    pop.style.top = (r.bottom + hgt + 16 > window.innerHeight ? Math.max(12, r.top - hgt - 8) : r.bottom + 8) + 'px';
    citePop = pop;
  }
  document.addEventListener('click', (e) => {
    if (citePop && !citePop.contains(e.target) && !e.target.closest?.('.cite')) closeCite();
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeCite());
  window.addEventListener('resize', closeCite);

  const isTouch = () => window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const PIC_NOTE = /\n\n\[(\d) pictures? attached\]$/;
  const PROJ_NOTE = /\n\n\[project: ([^\]\n]{1,100}) \((\d{1,4}) files?\)\]$/;
  const splitPics = (content) => {
    let text = content;
    let project = null;
    const pm = PROJ_NOTE.exec(text);
    if (pm) {
      project = { name: pm[1], count: Number(pm[2]) };
      text = text.slice(0, pm.index);
    }
    const m = PIC_NOTE.exec(text);
    return m ? { text: text.slice(0, m.index), n: Number(m[1]), project } : { text, n: 0, project };
  };

  const MAX_SEND = 290000;
  const PASTE_AT = 3000;
  const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
  function splitPasted(t) {
    const pasted = [];
    const text = t.replace(/⟦pasted⟧([\s\S]*?)(?:⟦\/pasted⟧|$)/g, (_, body) => { pasted.push(body); return ''; }).trim();
    return { text, pasted };
  }
  function onComposerPaste(e) {
    const t = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!t || (t.length < PASTE_AT && t.split('\n').length < 40)) return;
    e.preventDefault();
    state.pasted.push(t);
    renderPending();
    syncSend();
  }
  function openReport() {
    const body = h('div', { class: 'report' },
      h('p', { text: 'Something wrong, confusing or broken? Tell me. I am one person building this, and I read every report.' }),
      h('p', { class: 'muted', text: 'The assistant in the chat cannot pass messages on to me, so please use one of these.' }),
      h('a', { class: 'btn', href: 'mailto:izzyforapp@gmail.com?subject=StudyPath%20problem', text: 'Email me' }),
      h('a', { class: 'btn ghost', href: 'https://github.com/izzywebtech/studypath-ai/issues/new', target: '_blank', rel: 'noopener', text: 'Open a GitHub issue' }));
    openModal('Report a problem', body);
  }

  function userMsgEl(m) {
    const split = splitPics(m.content);
    const { n, project } = split;
    const parts = splitPasted(split.text);
    const text = parts.text;
    const long = text.length > 520 || text.split('\n').length > 8;
    const clamped = long && !m.expanded;
    const col = h('div', { class: 'ucol' });
    if (n) {
      const have = m.thumbs || [];
      col.append(h('div', { class: 'thumbs' }, have.length ? have.map((u) => h('img', { class: 'thumb', src: u, alt: 'Attached picture' })) : h('span', { class: 'pic-note' }, icon('image', 14), `${n} picture${n === 1 ? '' : 's'} (not saved on this device)`)));
    }
    if (project) col.append(h('div', { class: 'file-chip' }, icon('folder', 16), h('span', { text: `${project.name} · ${project.count} file${project.count === 1 ? '' : 's'}` })));
    parts.pasted.forEach((t) => {
      const open = h('details', { class: 'paste-card' }, h('summary', {}, icon('file', 16), h('span', { text: `Pasted text · ${wordCount(t).toLocaleString()} words` })), h('pre', { text: t }));
      col.append(open);
    });
    if (text) col.append(h('div', { class: 'bubble' + (clamped ? ' clamp' : ''), text }));
    if (long) col.append(h('button', { class: 'linkbtn', type: 'button', onclick: () => { m.expanded = !m.expanded; renderMessages(); } }, m.expanded ? 'Show less' : 'Read more'));
    return h('div', { class: 'msg user' }, col);
  }

  function retryLast() {
    if (state.streaming) return;
    const n = state.messages.length;
    const reply = state.messages[n - 1];
    const ask = state.messages[n - 2];
    if (!reply || reply.role !== 'assistant' || !reply.error || !ask || ask.role !== 'user') return;
    state.messages.splice(n - 2, 2);
    send(splitPics(ask.content).text, { ground: false, retry: true, starter: ask.starter, images: ask.payload || [] });
  }

  // ---------- pictures ----------
  // A picture is redrawn on a canvas and re-encoded as JPEG before it leaves the phone. That removes hidden data
  // and metadata, shrinks it, and means only pixels are ever uploaded. Nothing is stored on the server.

  function loadBitmap(file) {
    if (window.createImageBitmap) return createImageBitmap(file);
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  function drawJpeg(src, maxSide, quality) {
    const w = src.width;
    const hh = src.height;
    const k = Math.min(1, maxSide / Math.max(w, hh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(hh * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }
  async function prepareImage(file) {
    if (!file.type.startsWith('image/')) throw new Error('Only pictures can be attached.');
    const bmp = await loadBitmap(file);
    let url = drawJpeg(bmp, 1280, 0.82);
    if (url.length > 1_300_000) url = drawJpeg(bmp, 1024, 0.65);
    const thumb = drawJpeg(bmp, 480, 0.7);
    bmp.close?.();
    return { url, b64: url.slice(url.indexOf(',') + 1), thumb };
  }
  async function addImages(files) {
    for (const f of files) {
      if (state.pending.length >= 3) return toast('You can attach up to 3 pictures at a time.');
      try {
        state.pending.push(await prepareImage(f));
      } catch {
        toast('That picture could not be read. Try a JPEG or PNG.');
      }
    }
    renderPending();
  }
  function renderPending() {
    if (!ui) return;
    const pp = state.pendingProject;
    ui.attachRow.classList.toggle('hidden', !state.pending.length && !pp && !state.pasted.length);
    const projChip = pp && h('div', { class: 'pending file' }, icon('folder', 20), h('div', { class: 'file-info' }, h('strong', { text: pp.name }), h('small', { text: `${pp.files.size} file${pp.files.size === 1 ? '' : 's'} · ${kb([...pp.files.values()].reduce((n, t) => n + t.length, 0))}${pp.skipped ? ` · ${pp.skipped} left out` : ''}` }), pp.notes.size ? h('small', { class: 'left-out', text: `Left out: ${[...pp.notes].join(', ')}` }) : null), h('button', { type: 'button', class: 'x', 'aria-label': 'Remove attached files', onclick: () => { state.pendingProject = null; renderPending(); } }, icon('close', 14)));
    const pasteChips = state.pasted.map((t, i) => h('div', { class: 'pending file paste' }, icon('file', 20), h('div', { class: 'file-info' }, h('strong', { text: 'Pasted text' }), h('small', { text: `${wordCount(t).toLocaleString()} words · ${kb(t.length)}` })), h('button', { type: 'button', class: 'x', 'aria-label': 'Remove pasted text', onclick: () => { state.pasted.splice(i, 1); renderPending(); syncSend(); } }, icon('close', 14))));
    ui.attachRow.replaceChildren(...pasteChips, ...(projChip ? [projChip] : []), ...state.pending.map((p, i) => h('div', { class: 'pending' }, h('img', { src: p.url, alt: `Picture ${i + 1} to send` }), h('button', { type: 'button', class: 'x', 'aria-label': 'Remove picture', onclick: () => { state.pending.splice(i, 1); renderPending(); } }, icon('close', 14)))));
    syncSend();
  }

  // Device-only history of pictures (IndexedDB). If the device is full or storage is blocked we simply skip saving.
  const IMG_DB = 'studypath-pictures';
  function idb() {
    return new Promise((res, rej) => {
      try {
        const rq = indexedDB.open(IMG_DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('m');
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
      } catch (e) {
        rej(e);
      }
    });
  }
  async function saveThumbs(messageId, thumbs) {
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction('m', 'readwrite');
        tx.objectStore('m').put(thumbs, String(messageId));
        tx.oncomplete = res;
        tx.onerror = tx.onabort = () => rej(tx.error);
      });
      db.close();
    } catch {}
  }
  async function loadThumbs(ids) {
    const out = new Map();
    try {
      const db = await idb();
      await Promise.all(ids.map((id) => new Promise((res) => {
        const rq = db.transaction('m').objectStore('m').get(String(id));
        rq.onsuccess = () => { if (rq.result) out.set(id, rq.result); res(); };
        rq.onerror = () => res();
      })));
      db.close();
    } catch {}
    return out;
  }
  async function clearThumbs() {
    try {
      const db = await idb();
      db.transaction('m', 'readwrite').objectStore('m').clear();
      db.close();
    } catch {}
  }

  // ---------- projects (files, folders, zip) ----------
  // Everything is opened in the browser. Only readable text files are sent; binaries, dependencies, lock files and
  // anything that looks like a secrets file (.env, keys) are left out here, and the server masks key-like values again.

  const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.cache', '__pycache__', 'venv', '.venv', 'env', 'vendor', 'coverage', 'target', '.idea', '.gradle', 'bower_components', '.parcel-cache']);
  const SKIP_FILE = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|id_rsa[^/]*|id_ed25519[^/]*|[^/]*\.(pem|key|p12|pfx|keystore|jks)|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|[^/]*\.min\.(js|css)|[^/]*\.map)$/i;
  const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|icns|svg|heic|avif|pdf|docx?|xlsx?|pptx?|zip|gz|tgz|rar|7z|tar|woff2?|ttf|otf|eot|mp3|mp4|mov|avi|mkv|wav|ogg|webm|exe|dll|so|dylib|class|jar|war|pyc|o|a|bin|dat|db|sqlite3?|wasm|psd|ai|sketch|apk|ipa|iso|dmg)$/i;
  const MAX_FILE = 150_000;
  const MAX_TOTAL = 560_000;
  const MAX_COUNT = 400;
  const KEY_NAME = /^(readme|package\.json|manifest|index\.|main\.|app\.|server\.|sw\.|service-worker|config|requirements\.txt|pyproject|dockerfile|docker-compose|vite\.config|webpack\.config|tsconfig|style)/i;

  function newProject() {
    return { name: '', files: new Map(), skipped: 0, secretsFiles: 0, notes: new Set() };
  }
  function leftOut(proj, why) {
    proj.skipped++;
    if (why) proj.notes.add(why);
  }
  function addTextFile(proj, path, text) {
    const clean = String(path).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
    const segs = clean.split('/');
    if (!clean || segs.some((s) => s === '..')) return leftOut(proj);
    if (segs.slice(0, -1).some((d) => SKIP_DIRS.has(d))) return leftOut(proj, 'dependencies and build folders');
    if (/(^|\/)\.env(\.|$)/i.test(clean) && !/\.(example|sample|template)$/i.test(clean)) return leftOut(proj, 'secret files (.env)');
    if (SKIP_FILE.test(clean)) return leftOut(proj, 'lock files, keys and minified files');
    if (BINARY_EXT.test(clean)) return leftOut(proj, 'images and other non-text files');
    if (text.length > MAX_FILE) return leftOut(proj, 'files over 150 KB');
    if (text.includes('\u0000')) return leftOut(proj, 'images and other non-text files');
    proj.files.set(clean, text);
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  async function readTextFile(file) {
    if (file.size > MAX_FILE * 2) return null;
    try {
      return decoder.decode(await file.arrayBuffer());
    } catch {
      return null;
    }
  }

  /** Minimal zip reader (stored + deflate). Skips folders we do not want before unpacking them. */
  async function readZip(file, proj) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open zip files. Update it, or attach the files or folder directly.');
    const buf = await file.arrayBuffer();
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65535); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('That does not look like a valid zip file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    if (count === 0xffff || p === 0xffffffff) throw new Error('This zip uses a format that is too large (zip64). Try a smaller zip or attach a folder.');
    if (count > 6000) throw new Error('That zip holds too many files. Zip only your source code.');
    let budget = 25_000_000;
    const utf = new TextDecoder('utf-8');
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = utf.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (name.endsWith('/')) continue;
      const segs = name.split('/');
      // quick refusals before any unpacking
      if (flags & 1) { leftOut(proj, 'password-protected files'); continue; }
      if (segs.slice(0, -1).some((d) => SKIP_DIRS.has(d)) || SKIP_FILE.test(name) || BINARY_EXT.test(name) || /(^|\/)(__MACOSX)\//.test(name) || /(^|\/)\.DS_Store$/.test(name)) { if (!/__MACOSX|\.DS_Store/.test(name)) addTextFile(proj, name, ''); continue; }
      if (usize > MAX_FILE) { leftOut(proj, 'files over 150 KB'); continue; }
      budget -= usize;
      if (budget < 0) throw new Error('That zip unpacks to far too much data. Zip only your source code.');
      if (dv.getUint32(off, true) !== 0x04034b50) continue;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const raw = u8.subarray(start, start + csize);
      let data;
      if (method === 0) data = raw;
      else if (method === 8) {
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else { leftOut(proj); continue; }
      if (data.length > MAX_FILE) { leftOut(proj, 'files over 150 KB'); continue; }
      let text;
      try { text = decoder.decode(data); } catch { leftOut(proj, 'images and other non-text files'); continue; }
      addTextFile(proj, name, text);
    }
  }

  /** Trim to what the server accepts, keeping the most useful files (shallow, entry points, readmes). */
  function fitProject(proj) {
    let list = [...proj.files.entries()];
    const total = () => list.reduce((n, [, t]) => n + t.length, 0);
    if (list.length > MAX_COUNT || total() > MAX_TOTAL) {
      const rank = ([path, text]) => (KEY_NAME.test(path.split('/').pop()) ? -100 : 0) + path.split('/').length * 10 + text.length / 5000;
      list.sort((a, b) => rank(a) - rank(b));
      const keep = [];
      let used = 0;
      for (const e of list) {
        if (keep.length >= MAX_COUNT || used + e[1].length > MAX_TOTAL) { leftOut(proj, 'files that did not fit the size limit'); continue; }
        keep.push(e);
        used += e[1].length;
      }
      list = keep;
    }
    return list.map(([path, content]) => ({ path, content }));
  }

  async function addFiles(files) {
    const pics = [];
    const rest = [];
    for (const f of files) (f.type && f.type.startsWith('image/') ? pics : rest).push(f);
    if (pics.length) await addImages(pics);
    if (!rest.length) return;
    const proj = state.pendingProject || newProject();
    let failed = false;
    try {
      for (const f of rest) {
        const isZip = /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
        if (isZip) {
          await readZip(f, proj);
          proj.name = proj.name || f.name;
        } else {
          const path = f.webkitRelativePath || f.name;
          if (f.webkitRelativePath && !proj.name) proj.name = f.webkitRelativePath.split('/')[0];
          const text = await readTextFile(f);
          if (text === null) leftOut(proj, BINARY_EXT.test(f.name) ? 'images and other non-text files' : 'files that are not plain text or are too large');
          else addTextFile(proj, path, text);
        }
      }
    } catch (e) {
      failed = true;
      toast(e.message || 'Could not read those files.');
    }
    if (!proj.files.size) {
      if (!failed) toast(proj.skipped ? 'No readable text files were found. Pictures can be attached as pictures.' : 'No files were added.');
      state.pendingProject = null;
    } else {
      if (!proj.name) proj.name = proj.files.size === 1 ? [...proj.files.keys()][0] : 'Attached files';
      state.pendingProject = proj;
    }
    renderPending();
  }
  const projectPayload = (proj) => ({ name: proj.name, files: fitProject(proj) });
  const kb = (n) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);

  function onProjectAttached(info) {
    state.project = { name: info.name, files: info.count, bytes: null };
    renderProjectBar();
    if (info.redacted) toast(`${info.redacted} secret-looking value${info.redacted === 1 ? ' was' : 's were'} hidden before reading. Keep keys out of your code.`);
  }
  function renderProjectBar() {
    if (!ui) return;
    const p = state.project;
    ui.projectBar.classList.toggle('hidden', !p);
    if (!p) return ui.projectBar.replaceChildren();
    ui.projectBar.replaceChildren(icon('folder', 18), h('span', { class: 'pb-text' }, h('strong', { text: p.name }), ` · ${p.files} file${p.files === 1 ? '' : 's'} kept for this chat`), h('button', { type: 'button', class: 'linkbtn', onclick: removeProject }, 'Remove'));
  }
  async function removeProject() {
    if (!state.chatId || !confirm('Remove the attached code from this chat? The tutor will no longer see it.')) return;
    try {
      await api(`/chats/${state.chatId}/project`, { method: 'DELETE' });
      state.project = null;
      renderProjectBar();
    } catch (e) {
      toast(e.message);
    }
  }

  function checksEl(c) {
    const res = c.results || [];
    const bad = res.filter((r) => !r.ok && r.level !== 'skipped');
    const checked = res.filter((r) => r.level !== 'skipped');
    if (!checked.length) return h('span');
    if (!bad.length) {
      const how = checked.every((r) => r.level === 'brackets') ? 'brackets and quotes balanced (full syntax not checked for this language)' : 'syntax checked by a parser';
      return h('p', { class: 'check ok' }, icon('check', 16), `${c.repaired ? 'Fixed automatically, then re-checked: ' : 'Code checked: '}${how}.`);
    }
    return h('div', { class: 'check bad' }, h('p', {}, icon('alert', 16), 'This code still has problems the checker found. Do not trust it until fixed:'), h('ul', {}, bad.flatMap((r) => r.issues.map((i) => h('li', { text: `Block ${r.block}, line ${i.line || '?'}: ${i.message}` })))));
  }

  function factEl(m) {
    const box = h('div', { class: 'fact' });
    const btn = h('button', { class: 'chip', onclick: async () => {
      btn.disabled = true;
      btn.replaceChildren(h('span', { class: 'spinner sm' }), 'Checking claims…');
      try {
        const r = await api(`/chats/${state.chatId}/messages/${m.id}/factcheck`, { method: 'POST' });
        m.fact = r;
        renderFact();
      } catch (ex) {
        toast(ex.message);
        btn.disabled = false;
        btn.replaceChildren(icon('shield', 16), 'Fact-check this answer');
      }
    } }, icon('shield', 16), 'Fact-check this answer');
    const labels = { supported: 'Looks right', doubtful: 'Doubtful', wrong: 'Likely wrong' };
    function renderFact() {
      box.replaceChildren(
        h('ul', { class: 'claims' }, (m.fact.claims.length ? m.fact.claims : [{ claim: 'No checkable factual claims found.', verdict: 'supported', note: '' }]).map((c) => h('li', { class: 'claim ' + c.verdict }, h('span', { class: 'verdict', text: labels[c.verdict] }), h('span', { text: c.claim }), c.note && h('small', { text: c.note })))),
        m.fact.sources?.length ? h('div', { class: 'source-cards' }, m.fact.sources.map((x, i) => h('a', { class: 'source-card', href: x.url, target: '_blank', rel: 'noopener noreferrer' }, h('span', { class: 'src-num', text: String(i + 1) }), h('span', { class: 'src-title', text: x.title }), icon('chevron', 16)))) : null,
        h('p', { class: 'muted small', text: m.fact.disclaimer })
      );
    }
    if (m.fact) renderFact();
    else box.append(btn);
    return box;
  }

  // ---------- sending / streaming ----------

  const COURSE_REQ = /\b(build|make|create|write|generate|prepare|give|design)\b[^.?!\n]{0,40}\b(course|curriculum|study guide|pdf|word doc(ument)?)\b/i;
  const images0 = () => state.pending.length > 0;
  const isCourseRequest = (t) => t.length < 300 && COURSE_REQ.test(t);
  function courseTopicFrom(t) {
    return t.replace(COURSE_REQ, ' ').replace(/\b(me|us|a|an|the|full|complete|dedicated|downloadable|my|please|pls|on|about|for|in|to|of|with)\b/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  function courseChoice(text) {
    const topic = courseTopicFrom(text);
    const modal = openModal('How should we do this?', h('div', { class: 'course-choice' },
      h('p', { text: 'I can do this two ways. Pick what suits you.' }),
      h('button', { class: 'tile', type: 'button', onclick: () => { modal.close(); ui.input.value = ''; autosize(); send(text, { ground: false }); } }, h('strong', { text: 'Chat through it here' }), h('span', { class: 'muted small', text: 'I teach it step by step in this conversation and you can ask questions as we go.' })),
      h('button', { class: 'tile', type: 'button', onclick: () => { modal.close(); ui.input.value = ''; autosize(); makeCourse({ topic }); } }, h('strong', { text: 'Build a downloadable course' }), h('span', { class: 'muted small', text: 'A full course written from live research, saved here and downloadable as PDF or Word. It stays in this chat so you can ask about it later.' }))
    ), { wide: false });
  }

  function submitComposer() {
    const text = ui.input.value.trim();
    if ((!text && !state.pending.length && !state.pendingProject && !state.pasted.length) || state.streaming) return;
    const pastedBlocks = state.pasted.splice(0);
    const total = text.length + pastedBlocks.reduce((n, t) => n + t.length, 0);
    if (total > MAX_SEND) { state.pasted = pastedBlocks; return toast('That is more than about 50,000 words in one message. Split it into two parts and send them one after the other.'); }
    if (!images0() && !pastedBlocks.length && !state.pendingProject && isCourseRequest(text)) return courseChoice(text);
    const full = [text, ...pastedBlocks.map((t) => `⟦pasted⟧${t}⟦/pasted⟧`)].filter(Boolean).join('\n\n');
    const images = state.pending.splice(0);
    const proj = state.pendingProject;
    state.pendingProject = null;
    ui.input.value = '';
    autosize();
    renderPending();
    send(full, { ground: false, images, project: proj });
  }

  function stopStreaming() {
    state.abort?.abort();
  }

  function setStreaming(on) {
    state.streaming = on;
    ui.sendBtn.replaceChildren(icon(on ? 'stop' : 'send'));
    ui.sendBtn.setAttribute('aria-label', on ? 'Stop generating' : 'Send message');
    ui.sendBtn.classList.toggle('stop', on);
    if (ui.micBtn) ui.micBtn.disabled = on;
    syncSend();
  }

  let raf = 0;
  const scheduleRender = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      renderMessages();
    });
  };

  async function send(text, { ground, starter, retry, images = [], project } = {}) {
    if (state.streaming) return;
    try {
      if (!state.chatId) {
        const { chat } = await api('/chats', { method: 'POST' });
        state.chatId = chat.id;
        state.chats.unshift(chat);
      }
    } catch (ex) {
      return toast(ex.message);
    }

    const payload = project ? projectPayload(project) : null;
    const shownText = text || (images.length ? 'Please look at the attached picture and help me with it.' : payload ? 'Please read the attached files and tell me what they do and anything wrong with them.' : '');
    let shown = images.length ? `${shownText}\n\n[${images.length} picture${images.length === 1 ? '' : 's'} attached]` : shownText;
    if (payload) shown += `\n\n[project: ${payload.name.replace(/[\[\]\n]/g, ' ')} (${payload.files.length} file${payload.files.length === 1 ? '' : 's'})]`;
    const userMsg = { role: 'user', content: shown, thumbs: images.map((p) => p.thumb), starter, payload: images };
    state.messages.push(userMsg);
    const reply = { role: 'assistant', content: '', sources: [], streaming: true, status: 'Thinking…', statusAt: Date.now() };
    const tick = setInterval(scheduleRender, 2000);
    state.messages.push(reply);
    setStreaming(true);
    state.abort = new AbortController();
    let gotDone = false;
    renderMessages(true);
    try {
      const res = await fetch(`/api/chats/${state.chatId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text, ground, starter: starter || undefined, retry: retry || undefined, images: images.length ? images.map((p) => ({ data: p.b64 })) : undefined, project: payload || undefined }),
        signal: state.abort.signal,
        credentials: 'same-origin'
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const ev = /^event: (.+)$/m.exec(block)?.[1];
          const raw = /^data: (.+)$/m.exec(block)?.[1];
          if (!ev || !raw) continue;
          const data = JSON.parse(raw);
          if (ev === 'start') {
            if (data.userMessageId) {
              userMsg.id = data.userMessageId;
              if (images.length) saveThumbs(data.userMessageId, images.map((p) => p.thumb));
            }
            state.chatTitle = data.title;
            const c = state.chats.find((x) => x.id === state.chatId);
            if (c) c.title = data.title;
            renderSidebar();
          } else if (ev === 'sources') reply.sources = data.sources;
          else if (ev === 'token') reply.content += data.t;
          else if (ev === 'status') { reply.status = data.text; reply.statusAt = Date.now(); }
          else if (ev === 'checking') reply.checking = true;
          else if (ev === 'replace') { reply.content = data.content; reply.checking = false; }
          else if (ev === 'checks') { reply.checks = data; reply.checking = false; }
          else if (ev === 'next') reply.nexts = data.options || [];
          else if (ev === 'project') onProjectAttached(data);
          else if (ev === 'done') { reply.id = data.id; gotDone = true; }
          else if (ev === 'error') { reply.error = data.message; gotDone = true; }
          scheduleRender();
        }
      }
      // The stream ended without a final event: the connection dropped (for example the server restarted).
      if (!gotDone && !state.abort?.signal.aborted) reply.error = reply.content ? 'The reply was cut off because the connection dropped.' : 'The connection dropped before a reply arrived.';
    } catch (ex) {
      if (ex.name !== 'AbortError') {
        if (ex.status === 401) return logoutLocal();
        reply.error = ex.status ? ex.message : 'Connection lost. Check your internet and try again.';
      }
    } finally {
      clearInterval(tick);
      reply.streaming = false;
      reply.checking = false;
      setStreaming(false);
      state.abort = null;
      if (!reply.content && !reply.error) state.messages.pop(); // stopped before any output
      const c = state.chats.find((x) => x.id === state.chatId);
      if (c) {
        c.updated_at = Date.now();
        state.chats.sort((a, b) => b.updated_at - a.updated_at);
      }
      renderSidebar();
      renderMessages(true);
      ui.input.focus();
      watchTitle(state.chatId);
    }
  }

  /** The AI names a chat after two replies. It happens a moment after the reply, so look for the new title twice. */
  function watchTitle(chatId) {
    if (!chatId || state.messages.filter((m) => m.role === 'assistant').length < 2) return;
    for (const ms of [3500, 9000]) {
      setTimeout(async () => {
        try {
          const prev = state.chats.find((c) => c.id === chatId)?.title;
          const list = (await api('/chats')).chats;
          const now = list.find((c) => c.id === chatId);
          if (!now || now.title === prev) return;
          state.chats = list;
          if (state.chatId === chatId) {
            state.chatTitle = now.title;
            ui.title.textContent = now.title;
            document.title = `${now.title} · StudyPath by Izzy`;
          }
          renderSidebar();
        } catch { /* try again on the next tick */ }
      }, ms);
    }
  }

  // ---------- graded quiz & certificates ----------

  async function startQuiz() {
    if (state.streaming) return toast('Wait for the reply to finish first.');
    if (!state.chatId) return;
    const modal = openModal('Graded quiz', h('div'), { wide: true });
    const run = async (count) => {
      modal.setBody(h('div', { class: 'quiz-loading' }, h('div', { class: 'spinner' }), h('p', { text: `Preparing a ${count}-question quiz from everything you studied in this chat…` })));
      try {
        const { quiz } = await api(`/chats/${state.chatId}/quiz`, { method: 'POST', body: { count } });
        modal.setBody(quizForm(quiz, modal));
      } catch (ex) {
        modal.setBody(h('div', {}, h('p', { class: 'form-error', text: ex.message }), h('button', { class: 'btn', text: 'Close', onclick: modal.close })));
      }
    };
    const opt = (n, title, text) => h('button', { class: 'tile', type: 'button', onclick: () => run(n) }, h('strong', { text: title }), h('span', { class: 'muted small', text: text }));
    modal.setBody(h('div', {}, h('p', { text: 'The quiz covers what you studied in this chat. You need 70% to earn a certificate. Choose how thorough it should be:' }), h('div', { class: 'tiles' }, opt(8, 'Quick check', '8 questions, about 5 minutes'), opt(15, 'Standard', '15 questions, about 12 minutes'), opt(20, 'Full assessment', '20 questions, about 20 minutes'))));
  }

  function quizForm(quiz, modal) {
    const answers = Array(quiz.questions.length).fill(null);
    const topicInput = h('input', { id: 'q-topic', type: 'text', value: quiz.topic, maxlength: '80' });
    const submit = h('button', { class: 'btn primary', type: 'submit', text: 'Submit answers', disabled: true });
    const progress = h('span', { class: 'quiz-progress', text: `0 / ${quiz.questions.length} answered` });
    const update = () => {
      const n = answers.filter((a) => a !== null).length;
      progress.textContent = `${n} / ${answers.length} answered`;
      submit.disabled = n !== answers.length;
    };
    const form = h(
      'form',
      {
        class: 'quiz',
        onsubmit: async (e) => {
          e.preventDefault();
          submit.disabled = true;
          try {
            const result = await api(`/quizzes/${quiz.id}/submit`, { method: 'POST', body: { answers, topic: topicInput.value } });
            modal.setBody(quizResult(quiz, answers, result, modal));
          } catch (ex) {
            toast(ex.message);
            submit.disabled = false;
          }
        }
      },
      h('p', { class: 'quiz-intro', text: `Score ${quiz.passPercent}% or more to earn a verifiable certificate.` }),
      field('Topic printed on your certificate (you can edit it)', topicInput),
      quiz.questions.map((q, qi) =>
        h(
          'fieldset',
          { class: 'q' },
          h('legend', { text: `${qi + 1}. ${q.q}` }),
          q.options.map((opt, oi) =>
            h('label', { class: 'opt' }, h('input', { type: 'radio', name: `q${qi}`, value: String(oi), onchange: () => { answers[qi] = oi; update(); } }), h('span', { text: opt }))
          )
        )
      ),
      h('div', { class: 'quiz-foot' }, progress, submit)
    );
    return form;
  }

  function quizResult(quiz, answers, r, modal) {
    const head = h(
      'div',
      { class: 'result-head ' + (r.passed ? 'pass' : 'fail') },
      h('div', { class: 'score', text: `${r.score}/${r.total}` }),
      h('div', {}, h('strong', { text: r.passed ? `Passed with ${r.percent}%` : `${r.percent}%. Not quite yet` }), h('p', { text: r.passed ? 'Your certificate is ready. Anyone can verify it with its ID.' : `You need ${r.passPercent}% to earn a certificate. Review the explanations, chat more, and try a fresh quiz.` }))
    );
    const actions = h('div', { class: 'result-actions' });
    if (r.certificate) {
      actions.append(h('button', { class: 'btn primary', onclick: () => { modal.close(); openCertDialog(r.certificate.id); } }, icon('award', 18), 'View certificate'));
    } else {
      actions.append(h('button', { class: 'btn primary', text: 'Try a new quiz', onclick: () => { modal.close(); startQuiz(); } }));
    }
    actions.append(h('button', { class: 'btn', text: 'Back to chat', onclick: modal.close }));

    const review = quiz.questions.map((q, i) => {
      const res = r.results[i];
      return h(
        'div',
        { class: 'review ' + (res.correct ? 'ok' : 'bad') },
        h('p', { class: 'review-q', text: `${res.correct ? '✓' : '✗'} ${i + 1}. ${q.q}` }),
        h('p', { class: 'review-a', text: `Your answer: ${q.options[answers[i]]}` }),
        !res.correct && h('p', { class: 'review-a good', text: `Correct answer: ${q.options[res.answer]}` }),
        res.explanation && h('p', { class: 'review-e', text: res.explanation })
      );
    });
    return h('div', {}, head, actions, h('div', { class: 'reviews' }, review));
  }

  async function openCertificates() {
    const body = h('div', {}, h('div', { class: 'spinner' }));
    const modal = openModal('My certificates', body, { wide: true });
    try {
      const { certificates } = await api('/certificates');
      const render = (list) => {
        if (!list.length) return modal.setBody(h('p', { class: 'muted', text: 'No certificates yet. Chat about a topic, then take a graded quiz and score 70% or more.' }));
        modal.setBody(
          h(
            'ul',
            { class: 'cert-list' },
            list.map((c) =>
              h(
                'li',
                {},
                h('div', {}, h('strong', { text: c.topic }), h('small', { text: `${c.score}/${c.total} · ${fmtDate(c.issued_at)} · ${c.id}` })),
                h('div', { class: 'cert-actions' },
                  h('button', { class: 'btn small', text: 'Open & share', onclick: () => { modal.close(); openCertDialog(c.id); } }),
                  h('button', { class: 'btn small danger', text: 'Delete', onclick: async () => {
                    if (!window.confirm('Delete this certificate? Its verify link will stop working.')) return;
                    try { await api(`/certificates/${c.id}`, { method: 'DELETE' }); render(list.filter((x) => x.id !== c.id)); } catch (ex) { toast(ex.message); }
                  } })
                )
              )
            )
          )
        );
      };
      render(certificates);
    } catch (ex) {
      modal.setBody(h('p', { class: 'form-error', text: ex.message }));
    }
  }

  // ---------- certificate dialog ----------

  async function openCertDialog(id) {
    const body = h('div', {}, h('div', { class: 'spinner' }));
    const modal = openModal('Your certificate', body, { wide: true });
    let c;
    try {
      c = (await api('/verify/' + encodeURIComponent(id))).certificate;
    } catch (ex) {
      return modal.setBody(h('p', { class: 'form-error', text: ex.message }));
    }
    const L = CertTools.shareLinks(c);
    const copy = async () => {
      try { await navigator.clipboard.writeText(L.url); toast('Link copied'); } catch { toast(L.url); }
    };
    const open = (u) => window.open(u, '_blank', 'noopener,noreferrer');
    const paper = h('div', { class: 'cert-paper' },
      h('div', { class: 'seal' }, icon('award', 28)),
      h('p', { class: 'cert-org', text: 'STUDYPATH AI' }),
      h('h3', { text: 'Certificate of Learning' }),
      h('p', { class: 'cert-sub', text: 'This certifies that' }),
      h('p', { class: 'cert-name', text: c.name }),
      h('p', { class: 'cert-sub', text: 'showed knowledge of' }),
      h('p', { class: 'cert-topic', text: c.topic }),
      h('p', { text: `by scoring ${c.score} out of ${c.total} (${c.percent}%) on a graded assessment` }),
      h('p', { class: 'cert-id', text: `${c.id} · ${fmtDate(c.issued_at)}` }),
      h('p', { class: 'cert-note', text: 'Self-paced proof of learning from an AI-generated assessment. Not an accredited qualification.' })
    );
    const side = h('div', { class: 'cert-side' },
      h('section', {}, h('h4', { text: 'Download' }), h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => open(`/certificate/${c.id}?print=1`) }, icon('download', 18), 'PDF'),
        h('button', { class: 'btn', onclick: async () => {
          const blob = await CertTools.drawPng(c);
          const a = h('a', { href: URL.createObjectURL(blob), download: `studypath-${c.id}.png` });
          document.body.append(a); a.click(); a.remove();
        } }, icon('image', 18), 'Image'))),
      h('section', {}, h('h4', { text: 'Share' }),
        h('p', { class: 'share-text', text: `${L.text} ${L.url}` }),
        h('div', { class: 'grid2' },
          h('button', { class: 'btn', text: 'Add to LinkedIn', onclick: () => open(L.linkedin) }),
          h('button', { class: 'btn', text: 'WhatsApp', onclick: () => open(L.whatsapp) }),
          h('button', { class: 'btn', text: 'X', onclick: () => open(L.x) }),
          h('button', { class: 'btn', text: 'Facebook', onclick: () => open(L.facebook) })),
        navigator.share ? h('button', { class: 'btn block', onclick: async () => {
          try {
            const blob = await CertTools.drawPng(c);
            const file = new File([blob], `studypath-${c.id}.png`, { type: 'image/png' });
            const data = { title: 'StudyPath certificate', text: L.text, url: L.url };
            if (navigator.canShare && navigator.canShare({ files: [file] })) data.files = [file];
            await navigator.share(data);
          } catch {}
        } }, icon('share', 18), 'Share from your phone') : null,
        h('button', { class: 'btn block', onclick: copy }, icon('link', 18), 'Copy verify link')),
      h('p', { class: 'muted small', text: 'Your name shows on the public verify page. You can delete this certificate any time and the link will stop working.' }));
    modal.setBody(h('div', { class: 'cert-dialog' }, paper, side));
  }

  // ---------- export (Word and PDF) ----------
  async function downloadDocx(title, content) {
    const res = await fetch('/api/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ title, content }) });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Could not create the Word file.');
    }
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: `${(title || 'studypath').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'studypath'}.docx` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  function printMarkdown(markdown, foot) {
    document.getElementById('print-root')?.remove();
    const root2 = h('div', { id: 'print-root', class: 'prose' });
    root2.innerHTML = window.renderMarkdown(markdown);
    root2.append(h('p', { class: 'print-foot', text: foot }));
    document.body.append(root2);
    const done = () => { root2.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  function exportEl(m) {
    const title = (state.chats.find((c) => c.id === state.chatId)?.title) || 'StudyPath notes';
    const word = h('button', { class: 'chip', type: 'button', onclick: async () => {
      word.disabled = true;
      try { await downloadDocx(title, m.content); } catch (ex) { toast(ex.message); } finally { word.disabled = false; }
    } }, icon('download', 16), 'Word');
    const pdf = h('button', { class: 'chip', type: 'button', onclick: () => printMarkdown(`# ${title}\n\n${m.content}`, `Generated by StudyPath by Izzy for ${state.user.name}. AI-written study material. Verify important facts.`) }, icon('download', 16), 'PDF');
    return h('div', { class: 'export-row' }, word, pdf);
  }

  // ---------- course PDF ----------

  const COURSE_STYLE_OPTIONS = [
    ['steps', 'Step by step, with worked examples'],
    ['short', 'Short facts and quick wins'],
    ['beginner', "Gentle, as if I'm completely new"],
    ['project', 'Learn by building a project'],
    ['exam', 'Exam preparation']
  ];

  /** Asks what the course is really for, then builds it. Not every chat is about learning, so nothing starts without this step. */
  async function makeCourse(opts = {}) {
    if (state.streaming) return;
    if (!state.chatId) {
      try {
        const { chat } = await api('/chats', { method: 'POST' });
        state.chatId = chat.id;
        state.chats.unshift(chat);
      } catch (ex) { return toast(ex.message); }
    }
    const topicIn = h('input', { type: 'text', maxlength: '120', value: opts.topic || state.chatTitle || '', placeholder: 'For example: Python for beginners', 'aria-label': 'What the course is about' });
    const styleSel = h('select', { 'aria-label': 'How you want to learn' }, COURSE_STYLE_OPTIONS.map(([v, t]) => h('option', { value: v, text: t })));
    const modal = openModal('Build a course', h('div', { class: 'course-intake' },
      h('p', { text: 'A course is built around what you actually want to learn, using your chat as context. Tell me what it should cover and how you like to learn.' }),
      h('label', { class: 'field' }, h('span', { text: 'What should the course teach?' }), topicIn),
      h('label', { class: 'field' }, h('span', { text: 'How do you want to learn it?' }), styleSel),
      h('p', { class: 'muted small', text: `Level: ${state.user.level}. Change it in the box under the chat.` }),
      h('button', { class: 'btn primary', type: 'button', text: 'Build my course', onclick: () => { const topic = topicIn.value.trim(); if (topic.length < 3) return toast('Tell me what the course should teach.'); buildCourse(modal, { topic, style: styleSel.value }); } })
    ), { wide: false });
    setTimeout(() => topicIn.focus(), 50);
  }

  async function buildCourse(modal, { topic, style }) {
    const status = h('p', { class: 'status-text', text: 'Starting…' });
    const bar = h('div', { class: 'bar' }, h('i'));
    modal.setBody(h('div', { class: 'quiz-loading' }, h('div', { class: 'spinner' }), h('p', { text: `Researching and writing your course on "${topic}". Modules are written side by side, so this takes a few minutes. You can keep this window open.` }), bar, status));
    let closed = false;
    const origClose = modal.close;
    modal.close = () => { closed = true; origClose(); };
    try {
      let { course } = await api(`/chats/${state.chatId}/course`, { method: 'POST', body: { level: state.user.level, topic, style } });
      while (course.status === 'running' && !closed) {
        await new Promise((r) => setTimeout(r, 3000));
        ({ course } = await api(`/courses/${course.id}`));
        const p = course.progress || {};
        status.textContent = p.stage || 'Working…';
        bar.firstChild.style.width = p.total ? Math.round((p.done / p.total) * 100) + '%' : '5%';
      }
      if (closed) return;
      if (course.status === 'failed') throw new Error('The course could not be finished. Please try again.');
      if (state.chatId) openChat(state.chatId).catch(() => {});
      const view = h('div', { class: 'prose course-view' });
      view.innerHTML = window.renderMarkdown(course.content);
      modal.setBody(h('div', {},
        h('div', { class: 'result-actions' },
          h('button', { class: 'btn primary', onclick: () => printCourse(course) }, icon('download', 18), 'Save as PDF'),
          h('button', { class: 'btn', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await downloadDocx(course.title, course.content); } catch (ex) { toast(ex.message); } finally { b.disabled = false; } } }, icon('download', 18), 'Download Word (.docx)'),
          h('span', { class: 'muted small', text: 'In the print window, choose "Save as PDF" as the printer.' })),
        h('p', { class: 'muted small', text: 'AI-written. Use Fact-check on the chat and verify important facts before relying on them.' }),
        view));
    } catch (ex) {
      modal.setBody(h('div', {}, h('p', { class: 'form-error', text: ex.message }), h('button', { class: 'btn', text: 'Close', onclick: modal.close })));
    }
  }

  function courseCardEl(id) {
    const get = async () => (await api(`/courses/${id}`)).course;
    const guard = (fn) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(await get()); } catch (ex) { toast(ex.message || 'Could not open the course.'); } finally { b.disabled = false; } };
    return h('div', { class: 'course-card' },
      h('button', { class: 'chip', type: 'button', onclick: guard((c) => { const view = h('div', { class: 'prose course-view' }); view.innerHTML = window.renderMarkdown(c.content); openModal(c.title || 'Your course', view, { wide: true }); }) }, icon('book', 16), 'Open course'),
      h('button', { class: 'chip', type: 'button', onclick: guard((c) => printCourse(c)) }, icon('download', 16), 'Download PDF'),
      h('button', { class: 'chip', type: 'button', onclick: guard((c) => downloadDocx(c.title, c.content)) }, icon('download', 16), 'Download Word'));
  }

  function printCourse(course) {
    document.getElementById('print-root')?.remove();
    const root2 = h('div', { id: 'print-root', class: 'prose' });
    root2.innerHTML = window.renderMarkdown(course.content);
    root2.append(h('p', { class: 'print-foot', text: `Generated by StudyPath by Izzy for ${state.user.name} (${course.level}). AI-written study material, not an accredited course.` }));
    document.body.append(root2);
    const done = () => { root2.remove(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  // ---------- settings ----------

  function openSettings() {
    const u = state.user;
    const sel = (id, opts, val) => h('select', { id }, opts.map((o) => h('option', { value: o, selected: o === val, text: o })));
    const name = h('input', { id: 's-name', type: 'text', value: u.name, maxlength: '60' });
    const level = sel('s-level', state.options.levels, u.level);
    const exp = sel('s-exp', state.options.experience, u.experience);
    const lang = sel('s-lang', state.options.languages, u.language);
    const memOn = h('input', { type: 'checkbox', id: 's-mem', checked: u.memoryOn !== false });
    const profile = h('textarea', { id: 's-profile', rows: '5', maxlength: '1200', placeholder: 'Nothing noted yet. It fills in as you learn.' });
    profile.value = u.profile || '';
    const err = h('p', { class: 'form-error', role: 'alert' });
    let modal;
    const form = h(
      'form',
      {
        class: 'settings',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const { user } = await api('/me', { method: 'PATCH', body: { name: name.value, level: level.value, experience: exp.value, language: lang.value, memoryOn: memOn.checked, profile: profile.value } });
            state.user = user;
            renderUserBtn();
            renderMessages();
            modal.close();
            toast('Settings saved');
          } catch (ex) {
            err.textContent = ex.message;
          }
        }
      },
      field('Name (shown on certificates)', name),
      field('Learning stage', level),
      field('Your usual experience with new topics', exp),
      field('Reply language', lang),
      h('p', { class: 'muted small', text: 'Non-English replies depend on how well the AI model knows that language; quality varies.' }),
      h('div', { class: 'field memory-box' },
        h('label', { class: 'check-row' }, memOn, h('span', { text: 'Remember how I learn across my chats' })),
        h('p', { class: 'muted small', text: 'StudyPath keeps a short profile built only from your own messages and can look back at your earlier chats when you ask. You can read, edit or clear it here. Turn this off to stop all of it.' }),
        h('label', { for: 's-profile', text: 'What StudyPath has noted about you' }),
        profile,
        h('button', { class: 'btn small', type: 'button', text: 'Clear profile', onclick: () => { profile.value = ''; } })
      ),
      err,
      h('div', { class: 'quiz-foot' },
        h('button', { class: 'btn danger', type: 'button', text: 'Delete my account', onclick: async () => {
          if (!window.confirm('Permanently delete your account, chats, and certificates? This cannot be undone.')) return;
          try { await api('/me', { method: 'DELETE' }); modal.close(); logoutLocal(); } catch (ex) { toast(ex.message); }
        } }),
        h('button', { class: 'btn primary', type: 'submit', text: 'Save' })
      )
    );
    modal = openModal('Settings', form);
  }

  // ---------- session ----------

  function logoutLocal() {
    clearThumbs();
    state.pending = [];
    state.pasted = [];
    state.pendingProject = null;
    state.project = null;
    state.user = null;
    state.chats = [];
    state.chatId = null;
    state.messages = [];
    document.title = 'StudyPath by Izzy';
    renderAuth('login');
  }

  async function logout() {
    try {
      await api('/logout', { method: 'POST' });
    } catch {}
    logoutLocal();
  }

  async function boot() {
    try {
      const me = await api('/me');
      state.user = me.user;
      state.options = me.options;
      state.mock = me.mock;
      state.signupEnabled = me.signupEnabled;
      state.googleClientId = me.googleClientId;
      state.emailReset = me.emailResetEnabled;
    } catch {
      root.replaceChildren(h('div', { class: 'boot-error' }, h('h1', { text: 'StudyPath by Izzy' }), h('p', { text: 'Cannot reach the server. Check your connection and refresh.' })));
      return;
    }
    const resetToken = new URLSearchParams(location.search).get('reset');
    if (resetToken && !state.user) return renderReset(resetToken);
    if (state.user) await enterApp();
    else renderAuth('login');
  }

  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  boot();
})();
