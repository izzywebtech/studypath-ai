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
    abort: null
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
        form.replaceChildren(h('p', { text: r.message }), state.emailReset ? null : h('p', { class: 'muted small', text: 'Email sending is not set up on this server yet, so no email will arrive. Ask the site owner to reset it.' }));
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
    return h('div', { class: 'brand' }, h('img', { src: '/icons/icon.svg', alt: '', width: '32', height: '32' }), h('span', { text: 'StudyPath AI' }));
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
      h('button', { onclick: logout }, icon('logout', 18), 'Log out')
    );

    const title = h('h1', { class: 'chat-title', text: 'New chat' });
    const certBtn = h('button', { class: 'btn small cert-btn hidden', onclick: startQuiz }, icon('award', 18), h('span', { text: 'Get certified' }));
    const topbar = h('header', { class: 'topbar' }, h('button', { class: 'icon-btn mobile-only', 'aria-label': 'Open menu', onclick: () => setSidebar(true) }, icon('menu', 22)), title, certBtn);

    const messagesEl = h('div', { class: 'messages', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
    const input = h('textarea', {
      class: 'composer-input',
      rows: '1',
      placeholder: window.innerWidth < 600 ? 'Reply to StudyPath' : 'Reply to StudyPath, or tap the microphone to speak',
      'aria-label': 'Message',
      maxlength: '12000',
      oninput: () => { autosize(); syncSend(); },
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          submitComposer();
        }
      }
    });
    const sendBtn = h('button', { class: 'round primary', type: 'button', 'aria-label': 'Send message', disabled: true, onclick: () => (state.streaming ? stopStreaming() : submitComposer()) }, icon('send'));
    const micBtn = Voice.supported() ? h('button', { class: 'round', type: 'button', 'aria-label': 'Speak your message', onclick: startVoice }, icon('mic')) : null;
    const levelSel = chipSelect('Learning stage', state.options.levels, state.user.level, (v) => saveProfile({ level: v }));
    const langSel = chipSelect('Reply language', state.options.languages, state.user.language, (v) => saveProfile({ language: v }));
    const voiceRow = h('div', { class: 'voice-row hidden' });
    const composerBox = h('div', { class: 'composer-box' }, input, voiceRow, h('div', { class: 'composer-bar' }, levelSel, langSel, h('span', { class: 'grow' }), micBtn, sendBtn));
    const quick = h('div', { class: 'quick-chips' });
    const composer = h('div', { class: 'composer' }, quick, composerBox, h('p', { class: 'fineprint', text: 'StudyPath can make mistakes. Use Fact-check on important answers and verify with trusted sources.' }));

    const scrim = h('div', { class: 'scrim', onclick: () => setSidebar(false) });
    const shell = h('div', { class: 'shell' }, sidebar, scrim, h('main', { class: 'main' }, topbar, messagesEl, composer));
    root.replaceChildren(shell);
    ui = { shell, sidebarList, userBtn, title, certBtn, messagesEl, input, sendBtn, micBtn, menu, composerBox, voiceRow, quick };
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
    ui.sendBtn.disabled = !state.streaming && !ui.input.value.trim();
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
    ui.userBtn.replaceChildren(h('span', { class: 'avatar', text: initial }), h('span', { class: 'user-meta' }, h('strong', { text: state.user.name }), h('small', { text: `${state.user.level} · ${state.user.language}` })));
  }

  function setSidebar(open) {
    ui.shell.classList.toggle('sidebar-open', open);
  }

  function autosize() {
    const el = ui.input;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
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
      state.chatTitle = data.chat.title;
      state.messages = data.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources || [], checks: m.checks || null, hasSuggest: !!m.hasSuggest }));
      renderSidebar();
      renderMessages(true);
    } catch (ex) {
      toast(ex.message);
    }
  }

  function newChat() {
    if (state.streaming) return toast('Wait for the reply to finish, or press stop.');
    state.chatId = null;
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
    ['route', 'Build me a learning path', 'I am a beginner. Give me a learning roadmap for Web Development.'],
    ['code', 'Find the bug in my code', 'I will paste some code. Please find the syntax errors and tell me exactly which line is wrong.'],
    ['book', 'Prepare for a course', 'Help me prepare for LIS 201 (Introduction to Cataloguing).'],
    ['bulb', 'Explain it with an analogy', 'Explain what a database is, using everyday examples and analogies.']
  ];

  const QUICK = [
    ['calendar', '7-day plan', 'Create a practical 7-day study plan for this topic.', false],
    ['search', 'More resources', 'Suggest more resources for learning this topic.', true],
    ['help', 'Practice questions', 'Give me 5 practice questions on this topic. Put the answers at the end under a heading called Answers.', false]
  ];

  function renderMessages(forceBottom = false) {
    if (!ui) return;
    ui.title.textContent = state.chatTitle || 'New chat';
    document.title = state.chatTitle ? `${state.chatTitle} · StudyPath AI` : 'StudyPath AI';
    const hasAssistant = state.messages.some((m) => m.role === 'assistant');
    ui.certBtn.classList.toggle('hidden', !hasAssistant);

    const el = ui.messagesEl;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;

    ui.quick.replaceChildren(
      ...(hasAssistant && !state.streaming
        ? [
            ...QUICK.map(([ic, label, text, ground]) => h('button', { class: 'chip', onclick: () => send(text, { ground }) }, icon(ic, 16), label)),
            h('button', { class: 'chip', onclick: makeCourse }, icon('file', 16), 'Course PDF')
          ]
        : [])
    );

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
          h('div', { class: 'tiles' }, SUGGESTIONS.map(([ic, label, text]) => h('button', { class: 'tile', onclick: () => send(text, { ground: false }) }, icon(ic, 22), h('span', { text: label }))))
        )
      );
      return;
    }

    const nodes = state.messages.map((m) => {
      if (m.role === 'user') return h('div', { class: 'msg user' }, h('div', { class: 'bubble', text: m.content }));
      const body = h('div', { class: 'prose' });
      if (m.content) {
        const md = h('div');
        md.innerHTML = window.renderMarkdown(m.content); // safe: renderer escapes all input
        body.append(md);
      } else if (!m.error) {
        const slow = Date.now() - (m.statusAt || Date.now()) > 12000;
        body.append(h('div', { class: 'working', role: 'status' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), h('span', { class: 'status-text', text: slow ? 'Still working. This one needs a little longer…' : m.status || 'Thinking…' })));
      }
      if (m.error) body.append(h('p', { class: 'msg-error', text: m.error }));
      const col = h('div', { class: 'col' }, body);
      if (m.checking) col.append(h('p', { class: 'checking' }, h('span', { class: 'spinner sm' }), 'A code checker found a problem. Fixing it…'));
      if (m.checks) col.append(checksEl(m.checks));
      if (m.sources?.length) col.append(sourcesEl(m.sources));
      if (m.hasSuggest && m.id) col.append(h('iframe', { class: 'suggest-frame', src: `/api/messages/${m.id}/suggestions`, title: 'Google Search suggestions', sandbox: 'allow-popups allow-popups-to-escape-sandbox', loading: 'lazy' }));
      if (m.id && m.content && !m.streaming) col.append(factEl(m));
      return h('div', { class: 'msg assistant' }, col);
    });
    el.replaceChildren(...nodes);
    if (forceBottom || nearBottom) el.scrollTop = el.scrollHeight;
  }

  function sourcesEl(sources) {
    return h(
      'div',
      { class: 'source-cards' },
      h('p', { class: 'src-head' }, icon('check', 16), `${sources.length} checked source${sources.length === 1 ? '' : 's'}`),
      sources.map((x, i) =>
        h('a', { class: 'source-card', href: x.url, target: '_blank', rel: 'noopener noreferrer' }, h('span', { class: 'src-num', text: String(i + 1) }), h('span', { class: 'src-kind', text: x.kind }), h('span', { class: 'src-title', text: x.title }), x.meta && h('small', { text: x.meta }), icon('chevron', 16))
      )
    );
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

  function submitComposer() {
    const text = ui.input.value.trim();
    if (!text || state.streaming) return;
    ui.input.value = '';
    autosize();
    syncSend();
    send(text, { ground: false });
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

  async function send(text, { ground }) {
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

    state.messages.push({ role: 'user', content: text });
    const reply = { role: 'assistant', content: '', sources: [], streaming: true, status: 'Thinking…', statusAt: Date.now() };
    const tick = setInterval(scheduleRender, 2000);
    state.messages.push(reply);
    setStreaming(true);
    state.abort = new AbortController();
    renderMessages(true);

    try {
      const res = await fetch(`/api/chats/${state.chatId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text, ground }),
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
          else if (ev === 'done') reply.id = data.id;
          else if (ev === 'error') reply.error = data.message;
          scheduleRender();
        }
      }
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

  // ---------- course PDF ----------

  async function makeCourse() {
    if (!state.chatId || state.streaming) return;
    const status = h('p', { class: 'status-text', text: 'Starting…' });
    const bar = h('div', { class: 'bar' }, h('i'));
    const modal = openModal('Course PDF', h('div', { class: 'quiz-loading' }, h('div', { class: 'spinner' }), h('p', { text: `Writing a full curriculum for your level (${state.user.level}). This takes a few minutes because every module is written and checked separately. You can keep this window open.` }), bar, status), { wide: true });
    let closed = false;
    const origClose = modal.close;
    modal.close = () => { closed = true; origClose(); };
    try {
      let { course } = await api(`/chats/${state.chatId}/course`, { method: 'POST', body: { level: state.user.level } });
      while (course.status === 'running' && !closed) {
        await new Promise((r) => setTimeout(r, 3000));
        ({ course } = await api(`/courses/${course.id}`));
        const p = course.progress || {};
        status.textContent = p.stage || 'Working…';
        bar.firstChild.style.width = p.total ? Math.round((p.done / p.total) * 100) + '%' : '5%';
      }
      if (closed) return;
      if (course.status === 'failed') throw new Error('The course could not be finished. Please try again.');
      const view = h('div', { class: 'prose course-view' });
      view.innerHTML = window.renderMarkdown(course.content);
      modal.setBody(h('div', {},
        h('div', { class: 'result-actions' },
          h('button', { class: 'btn primary', onclick: () => printCourse(course) }, icon('download', 18), 'Save as PDF'),
          h('span', { class: 'muted small', text: 'In the print window, choose "Save as PDF" as the printer.' })),
        h('p', { class: 'muted small', text: 'AI-written. Use Fact-check on the chat and verify important facts before relying on them.' }),
        view));
    } catch (ex) {
      modal.setBody(h('div', {}, h('p', { class: 'form-error', text: ex.message }), h('button', { class: 'btn', text: 'Close', onclick: modal.close })));
    }
  }

  function printCourse(course) {
    document.getElementById('print-root')?.remove();
    const root2 = h('div', { id: 'print-root', class: 'prose' });
    root2.innerHTML = window.renderMarkdown(course.content);
    root2.append(h('p', { class: 'print-foot', text: `Generated by StudyPath AI for ${state.user.name} (${course.level}). AI-written study material, not an accredited course.` }));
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
    const err = h('p', { class: 'form-error', role: 'alert' });
    let modal;
    const form = h(
      'form',
      {
        class: 'settings',
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            const { user } = await api('/me', { method: 'PATCH', body: { name: name.value, level: level.value, experience: exp.value, language: lang.value } });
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
    state.user = null;
    state.chats = [];
    state.chatId = null;
    state.messages = [];
    document.title = 'StudyPath AI';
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
      root.replaceChildren(h('div', { class: 'boot-error' }, h('h1', { text: 'StudyPath AI' }), h('p', { text: 'Cannot reach the server. Check your connection and refresh.' })));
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
