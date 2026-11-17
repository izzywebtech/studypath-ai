'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadConfig } = require('./config');
const { openDb } = require('./db');
const auth = require('./auth');
const { buildSystemPrompt, buildQuizPrompt } = require('./prompt');
const gemmaLib = require('./gemma');
const { fetchSources } = require('./grounding');
const codecheck = require('./codecheck');
const { sendMail } = require('./mailer');
const { verifyGoogleIdToken } = require('./google');
const { RateLimiter } = require('./ratelimit');
const { parseQuiz, shuffleQuestion, gradeQuiz } = require('./quiz');
const { newCertId, CERT_ID_RE } = require('./certs');

const LEVELS = ['Self-learner', 'Secondary school', '100 Level', '200 Level', '300 Level', '400 Level', '500 Level', 'Postgraduate', 'Professional'];
const EXPERIENCE = ['Beginner', 'Intermediate', 'Advanced'];
const LANGUAGES = ['English', 'Nigerian Pidgin', 'Hausa', 'Yoruba', 'Igbo', 'French', 'Swahili'];
const MAX_BODY = 200 * 1024;
const MAX_MESSAGE = 12000;
const HISTORY_WINDOW = 20;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function makeHeaders(config) {
  const g = !!config.googleClientId; // Google Sign-In needs a few extra allowances, only when enabled
  return {
    'Content-Security-Policy':
      `default-src 'self'; img-src 'self' data:; style-src 'self'${g ? ' https://accounts.google.com/gsi/style' : ''}; ` +
      `script-src 'self'${g ? ' https://accounts.google.com/gsi/client' : ''}; connect-src 'self'${g ? ' https://accounts.google.com/gsi/' : ''}; ` +
      `${g ? "frame-src https://accounts.google.com/gsi/; " : ''}frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': g ? 'strict-origin-when-cross-origin' : 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()'
  };
}

function createApp({ db, config, gemma = gemmaLib, grounding = fetchSources, mail = sendMail, googleVerify = verifyGoogleIdToken }) {
  const SECURITY_HEADERS = makeHeaders(config);
  const limiter = new RateLimiter();

  // ---------- helpers ----------

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  }

  function json(res, status, obj, headers = {}) {
    send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  }

  function clientIp(req) {
    if (config.trustProxy) {
      const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (fwd) return fwd;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  async function readJson(req) {
    const type = String(req.headers['content-type'] || '');
    if (!type.includes('application/json')) throw new HttpError(415, 'Content-Type must be application/json');
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Request too large');
      chunks.push(c);
    }
    if (!size) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid JSON');
    }
  }

  const isSecure = (req) => config.secureCookie || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');

  function currentUser(req) {
    const token = auth.parseCookies(req.headers.cookie).sp_session;
    return { token, user: auth.userFromToken(db, token) };
  }

  function requireUser(req) {
    const { user } = currentUser(req);
    if (!user) throw new HttpError(401, 'Please log in');
    return user;
  }

  function publicUser(u) {
    return { id: u.id, name: u.name, email: u.email, level: u.level, experience: u.experience, language: u.language };
  }

  function ownedChat(user, id) {
    const chat = db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(id, user.id);
    if (!chat) throw new HttpError(404, 'Chat not found');
    return chat;
  }

  const shortTitle = (text, max = 60) => {
    const t = String(text).replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max);
    const sp = cut.lastIndexOf(' ');
    return (sp > 20 ? cut.slice(0, sp) : cut).replace(/[\s,.;:!?-]+$/, '') + '…';
  };

  const cleanStr = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

  // ---------- auth ----------

  async function signup(req, res) {
    if (!config.signupEnabled) throw new HttpError(403, 'Sign-ups are closed');
    // Per-IP ceiling is generous on purpose: a whole campus lab can share one IP address.
    if (!limiter.allow(`signup:${clientIp(req)}`, config.signupPerHour, 3600_000)) throw new HttpError(429, 'Too many sign-ups from this network. Try again later.');
    const b = await readJson(req);
    const name = cleanStr(b.name, 60);
    const email = cleanStr(b.email, 120).toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (!name) throw new HttpError(400, 'Please enter your name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email');
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters');
    const level = LEVELS.includes(b.level) ? b.level : 'Self-learner';
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'That email is already registered');

    const hash = await auth.hashPassword(password);
    const info = db
      .prepare('INSERT INTO users (name, email, pass_hash, level, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, email, hash, level, Date.now());
    const user = db.prepare('SELECT id, name, email, level, experience, language FROM users WHERE id = ?').get(info.lastInsertRowid);
    const token = auth.createSession(db, user.id);
    json(res, 201, { user: publicUser(user) }, { 'Set-Cookie': auth.sessionCookie(token, { secure: isSecure(req) }) });
  }

  async function login(req, res) {
    if (!limiter.allow(`loginip:${clientIp(req)}`, config.loginPerIp, 15 * 60_000)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const b = await readJson(req);
    const email = cleanStr(b.email, 120).toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    // Brute-force protection is per account, so one student's typos never lock out their classmates.
    if (!limiter.allow(`login:${email}`, 8, 15 * 60_000)) throw new HttpError(429, 'Too many attempts for this account. Try again in 15 minutes.');
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = await auth.verifyPassword(password, row ? row.pass_hash : auth.DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Wrong email or password');
    const token = auth.createSession(db, row.id);
    json(res, 200, { user: publicUser(row) }, { 'Set-Cookie': auth.sessionCookie(token, { secure: isSecure(req) }) });
  }

  // ---------- password reset & Google sign-in ----------

  const baseUrl = (req) => config.publicUrl || `${isSecure(req) ? 'https' : 'http'}://${req.headers.host}`;

  async function forgotPassword(req, res) {
    if (!limiter.allow(`forgot:${clientIp(req)}`, 20, 3600_000)) throw new HttpError(429, 'Too many requests. Try again later.');
    const b = await readJson(req);
    const email = cleanStr(b.email, 120).toLowerCase();
    const generic = { ok: true, message: 'If that email has an account, a reset link is on its way. It works for 1 hour.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !limiter.allow(`forgot:${email}`, 3, 3600_000)) return json(res, 200, generic);
    const user = db.prepare('SELECT id, name FROM users WHERE email = ?').get(email);
    if (user) {
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
      db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(crypto.createHash('sha256').update(token).digest('hex'), user.id, Date.now() + 3600_000);
      try {
        await mail(config, {
          to: email,
          subject: 'Reset your StudyPath password',
          text: `Hi ${user.name},\n\nUse this link to choose a new password (valid for 1 hour):\n${baseUrl(req)}/?reset=${token}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`
        });
      } catch (err) {
        console.error('[mail] failed:', err.message);
      }
    }
    json(res, 200, generic); // same answer whether or not the account exists
  }

  async function resetPassword(req, res) {
    if (!limiter.allow(`reset:${clientIp(req)}`, 20, 3600_000)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const b = await readJson(req);
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters');
    const hash = crypto.createHash('sha256').update(String(b.token || '')).digest('hex');
    const row = db.prepare('SELECT user_id, expires_at FROM password_resets WHERE token_hash = ?').get(hash);
    if (!row || row.expires_at < Date.now()) throw new HttpError(400, 'This reset link is invalid or has expired. Please request a new one.');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await auth.hashPassword(password), row.user_id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    json(res, 200, { ok: true });
  }

  async function googleSignIn(req, res) {
    if (!config.googleClientId) throw new HttpError(404, 'Google sign-in is not enabled');
    if (!limiter.allow(`google:${clientIp(req)}`, config.loginPerIp, 15 * 60_000)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const b = await readJson(req);
    let g;
    try {
      g = await googleVerify(String(b.credential || ''), config.googleClientId);
    } catch (err) {
      console.error('[google] rejected:', err.message);
      throw new HttpError(401, 'Google sign-in could not be verified. Please try again.');
    }
    let row = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(g.sub) || db.prepare('SELECT * FROM users WHERE email = ?').get(g.email);
    if (row && !row.google_sub) db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(g.sub, row.id); // Google verified this email, so link it
    if (!row) {
      if (!config.signupEnabled) throw new HttpError(403, 'Sign-ups are closed');
      const info = db.prepare('INSERT INTO users (name, email, pass_hash, google_sub, level, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(g.name.slice(0, 60), g.email, 'google$none', g.sub, 'Self-learner', Date.now());
      row = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    }
    const token = auth.createSession(db, row.id);
    json(res, 200, { user: publicUser(row) }, { 'Set-Cookie': auth.sessionCookie(token, { secure: isSecure(req) }) });
  }

  function logout(req, res) {
    const { token } = currentUser(req);
    auth.destroySession(db, token);
    json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie({ secure: isSecure(req) }) });
  }

  async function updateProfile(req, res) {
    const user = requireUser(req);
    const b = await readJson(req);
    const name = b.name === undefined ? user.name : cleanStr(b.name, 60) || user.name;
    const level = LEVELS.includes(b.level) ? b.level : user.level;
    const experience = EXPERIENCE.includes(b.experience) ? b.experience : user.experience;
    const language = LANGUAGES.includes(b.language) ? b.language : user.language;
    db.prepare('UPDATE users SET name = ?, level = ?, experience = ?, language = ? WHERE id = ?').run(name, level, experience, language, user.id);
    json(res, 200, { user: publicUser({ ...user, name, level, experience, language }) });
  }

  function deleteAccount(req, res) {
    const user = requireUser(req);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id); // cascades to sessions, chats, messages, quizzes, certificates
    json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie({ secure: isSecure(req) }) });
  }

  // ---------- chats ----------

  function listChats(req, res) {
    const user = requireUser(req);
    const chats = db
      .prepare('SELECT id, title, topic, updated_at FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200')
      .all(user.id)
      .map((c) => ({ ...c }));
    json(res, 200, { chats });
  }

  function createChat(req, res) {
    const user = requireUser(req);
    const id = crypto.randomBytes(9).toString('base64url');
    const now = Date.now();
    db.prepare('INSERT INTO chats (id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, user.id, now, now);
    json(res, 201, { chat: { id, title: 'New chat', topic: '', updated_at: now } });
  }

  function getChat(req, res, id) {
    const user = requireUser(req);
    const chat = ownedChat(user, id);
    const messages = db
      .prepare('SELECT id, role, content, sources, checks, created_at FROM messages WHERE chat_id = ? ORDER BY id')
      .all(chat.id)
      .map((m) => ({ ...m, sources: m.sources ? JSON.parse(m.sources) : [], checks: m.checks ? JSON.parse(m.checks) : null }));
    json(res, 200, { chat: { id: chat.id, title: chat.title, topic: chat.topic }, messages });
  }

  async function renameChat(req, res, id) {
    const user = requireUser(req);
    const chat = ownedChat(user, id);
    const b = await readJson(req);
    const title = cleanStr(b.title, 80);
    if (!title) throw new HttpError(400, 'Title required');
    db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(title, chat.id);
    json(res, 200, { ok: true });
  }

  function deleteChat(req, res, id) {
    const user = requireUser(req);
    const chat = ownedChat(user, id);
    db.prepare('DELETE FROM chats WHERE id = ?').run(chat.id);
    json(res, 200, { ok: true });
  }

  async function postMessage(req, res, id) {
    const user = requireUser(req);
    const chat = ownedChat(user, id);
    const b = await readJson(req);
    // Keep newlines, tabs and indentation: users paste code.
    const content = (typeof b.content === 'string' ? b.content.replace(/\r\n?/g, '\n') : '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .trim()
      .slice(0, MAX_MESSAGE);
    if (!content) throw new HttpError(400, 'Message is empty');
    if (!limiter.allow(`chat:${user.id}`, 20, 60_000)) throw new HttpError(429, 'Slow down a little and try again in a minute.');

    const now = Date.now();
    const isFirst = !db.prepare('SELECT 1 FROM messages WHERE chat_id = ?').get(chat.id);
    db.prepare('INSERT INTO messages (chat_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(chat.id, 'user', content, now);
    let topic = chat.topic;
    if (isFirst) {
      const title = shortTitle(content);
      topic = title;
      db.prepare('UPDATE chats SET title = ?, topic = ?, updated_at = ? WHERE id = ?').run(title, topic, now, chat.id);
    }

    // SSE response
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const emit = (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    emit('start', { title: isFirst ? topic : chat.title });

    const ac = new AbortController();
    res.on('close', () => ac.abort());

    let reply = '';
    let sources = [];
    let checks = null;
    const userBlocks = codecheck.codeBlocksFromUserMessage(content);
    const userReport = codecheck.describe(codecheck.checkBlocks(userBlocks));
    try {
      if (config.grounding && !userBlocks.length && (isFirst || b.ground === true)) {
        sources = await grounding(isFirst ? content : topic || content, { contactEmail: config.contactEmail }).catch(() => []);
        if (sources.length) emit('sources', { sources });
      }

      const history = db
        .prepare('SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?')
        .all(chat.id, HISTORY_WINDOW)
        .reverse()
        .map((m) => ({ ...m }));
      const contents = gemma.buildContents(buildSystemPrompt({ user, sources, codeReport: userBlocks.length ? userReport : null }), history);

      for await (const t of gemma.stream({ config, contents, kind: 'chat', topic, lastUser: content, signal: ac.signal })) {
        reply += t;
        emit('token', { t });
      }
      if (!reply.trim()) throw new Error('empty');

      // Deterministic check of every code block in the reply; never trust the model's own claim of a fix.
      const replyBlocks = codecheck.extractCodeBlocks(reply);
      if (replyBlocks.length) {
        let results = codecheck.checkBlocks(replyBlocks);
        let attempts = 0;
        while (codecheck.failed(results).length && attempts < 2 && !ac.signal.aborted) {
          attempts++;
          emit('checking', { attempt: attempts });
          const problems = codecheck.describe(results).join('\n');
          const retry = [
            ...contents,
            { role: 'model', parts: [{ text: reply }] },
            {
              role: 'user',
              parts: [
                {
                  text:
                    `An automated syntax checker found errors in the code of your last answer:\n${problems}\n\n` +
                    'Rewrite your full answer. Fix every listed error in the code itself and re-check bracket and tag pairs. ' +
                    'Only say something was fixed if the code you now give is actually different and correct. Output only the answer.'
                }
              ]
            }
          ];
          let fixed = '';
          try {
            fixed = await gemma.collect(gemma.stream({ config, contents: retry, kind: 'chat', topic, lastUser: content, signal: ac.signal }));
          } catch {
            break;
          }
          if (!fixed.trim()) break;
          reply = fixed;
          results = codecheck.checkBlocks(codecheck.extractCodeBlocks(reply));
          emit('replace', { content: reply });
        }
        checks = { repaired: attempts, results: results.map((r) => ({ block: r.block, lang: r.lang, level: r.level, ok: r.ok, issues: r.issues })) };
        emit('checks', checks);
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        console.error('[chat] generation failed:', err.status || '', err.message, err.detail || '');
        const friendly =
          err.status === 429
            ? 'The AI is busy right now. Please try again in a moment.'
            : 'Sorry, I could not generate a reply. Please try again.';
        emit('error', { message: friendly });
      }
    }

    if (reply.trim()) {
      const info = db
        .prepare('INSERT INTO messages (chat_id, role, content, sources, checks, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(chat.id, 'assistant', reply, sources.length ? JSON.stringify(sources) : null, checks ? JSON.stringify(checks) : null, Date.now());
      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(Date.now(), chat.id);
      emit('done', { id: Number(info.lastInsertRowid) });
    }
    res.end();
  }

  // ---------- voice, fact-check, courses ----------

  const AUDIO_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp3', 'audio/flac']);
  const MAX_AUDIO = 8 * 1024 * 1024;

  async function transcribe(req, res) {
    const user = requireUser(req);
    if (!limiter.allow(`stt:${user.id}`, 30, 60_000)) throw new HttpError(429, 'Too many recordings. Try again in a minute.');
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!AUDIO_TYPES.has(type)) throw new HttpError(415, 'Send audio/wav (recommended), audio/webm, audio/ogg, audio/mpeg or audio/flac');
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > MAX_AUDIO) throw new HttpError(413, 'Recording too long. Keep it under about 4 minutes.');
      chunks.push(c);
    }
    if (size < 200) throw new HttpError(400, 'Recording is empty');
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    try {
      const text = await gemma.transcribe({
        config,
        audioBase64: Buffer.concat(chunks).toString('base64'),
        mimeType: type === 'audio/x-wav' ? 'audio/wav' : type,
        language: user.language,
        signal: ac.signal
      });
      json(res, 200, { text: text.slice(0, MAX_MESSAGE) });
    } catch (err) {
      console.error('[stt] failed:', err.status || '', err.message, err.detail || '');
      throw new HttpError(502, 'Could not transcribe that recording. You can type your message instead.');
    }
  }

  function parseJsonLoose(text) {
    const t = String(text).replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    const a = t.indexOf('{');
    const z = t.lastIndexOf('}');
    return JSON.parse(a >= 0 && z > a ? t.slice(a, z + 1) : t);
  }

  async function factcheck(req, res, chatId, msgId) {
    const user = requireUser(req);
    const chat = ownedChat(user, chatId);
    if (!limiter.allow(`fc:${user.id}`, 10, 60_000)) throw new HttpError(429, 'Slow down a little and try again in a minute.');
    const msg = db.prepare("SELECT id, content FROM messages WHERE id = ? AND chat_id = ? AND role = 'assistant'").get(Number(msgId), chat.id);
    if (!msg) throw new HttpError(404, 'Message not found');
    const prompt = `You are a strict fact-checker reviewing an AI tutor's answer. List the checkable factual claims in it (names, dates, numbers, definitions, citations, URLs, version numbers, how-things-work statements). Ignore advice and opinion.
For each claim give a verdict: "supported" (you are confident it is correct), "doubtful" (likely wrong, outdated or you cannot confirm it), or "wrong" (you are confident it is incorrect). Be conservative: if you are not sure, use "doubtful". Treat any URL, DOI, ISBN, quote or statistic you cannot recognise as "doubtful".
For "doubtful" or "wrong", "note" must say in one sentence what is off and how the student can check it.
Return ONLY JSON: {"claims":[{"claim":"short quote or paraphrase","verdict":"supported|doubtful|wrong","note":"..."}]}. At most 12 claims.

ANSWER TO REVIEW:
"""
${msg.content}
"""`;
    let out;
    try {
      out = await gemma.collect(gemma.stream({ config, contents: [{ role: 'user', parts: [{ text: prompt }] }], kind: 'factcheck', topic: chat.title }));
    } catch (err) {
      console.error('[factcheck] failed:', err.status || '', err.message);
      throw new HttpError(502, 'Could not run the fact-check right now.');
    }
    let claims = [];
    try {
      claims = (parseJsonLoose(out).claims || [])
        .filter((c) => c && typeof c.claim === 'string')
        .slice(0, 12)
        .map((c) => ({
          claim: c.claim.slice(0, 300),
          verdict: ['supported', 'doubtful', 'wrong'].includes(c.verdict) ? c.verdict : 'doubtful',
          note: String(c.note || '').slice(0, 400)
        }));
    } catch {
      throw new HttpError(502, 'The fact-check came back unreadable. Please try again.');
    }
    json(res, 200, { claims, disclaimer: 'This is a second AI review, not proof. Check important facts against a trusted source.' });
  }

  const COURSE_AUDIENCE = {
    'Secondary school': 'a secondary-school learner: very simple words, everyday analogies from home, the market, football, cooking',
    'Self-learner': 'a motivated adult with no background: plain language, one concrete analogy per big idea',
    default: 'a university student: precise terms with a short analogy for each hard idea'
  };

  async function createCourse(req, res, chatId) {
    const user = requireUser(req);
    const chat = ownedChat(user, chatId);
    if (!limiter.allow(`course:${user.id}`, 3, 60_000 * 10)) throw new HttpError(429, 'You can generate a few courses every 10 minutes. Try again soon.');
    const b = await readJson(req).catch(() => ({}));
    const level = LEVELS.includes(b.level) ? b.level : user.level;
    const audience = COURSE_AUDIENCE[level] || COURSE_AUDIENCE.default;
    const history = db.prepare('SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 10').all(chat.id).reverse();
    const context = history.map((m) => `${m.role}: ${m.content}`).join('\n\n').slice(0, 8000);
    const prompt = `Write a short self-study course in Markdown on: "${chat.title}".
Audience: ${audience}. Experience: ${user.experience}.${user.language !== 'English' ? ` Write in ${user.language}.` : ''}
Structure: "# Title", a 2-sentence "## What you will learn", then 4-6 modules as "## Module N: name" each with: a clear explanation, one analogy (introduced with the word "Analogy:") matched to the audience, one worked example, and 2 practice questions. End with "## Summary" (5 bullets) and "## Where to go next" naming what to search for.
Accuracy: state only facts you are sure of. No invented URLs, citations, statistics or book titles. If a detail is uncertain, leave it out. Code must be in fenced blocks with a language label and must be syntactically valid.
Base it on this conversation where useful:
"""
${context}
"""
Output only the course.`;
    let content = '';
    try {
      content = await gemma.collect(gemma.stream({ config, contents: [{ role: 'user', parts: [{ text: prompt }] }], kind: 'course', topic: chat.title }));
    } catch (err) {
      console.error('[course] failed:', err.status || '', err.message);
      throw new HttpError(502, 'Could not generate the course right now.');
    }
    if (!content.trim()) throw new HttpError(502, 'Could not generate the course right now.');
    const id = crypto.randomBytes(9).toString('base64url');
    db.prepare('INSERT INTO courses (id, user_id, chat_id, title, level, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, user.id, chat.id, chat.title, level, content, Date.now());
    json(res, 201, { course: { id, title: chat.title, level, content } });
  }

  function getCourse(req, res, id) {
    const user = requireUser(req);
    const c = db.prepare('SELECT id, title, level, content, created_at FROM courses WHERE id = ? AND user_id = ?').get(id, user.id);
    if (!c) throw new HttpError(404, 'Course not found');
    json(res, 200, { course: c });
  }

  // ---------- quizzes & certificates ----------

  async function createQuiz(req, res, chatId) {
    const user = requireUser(req);
    const chat = ownedChat(user, chatId);
    if (!limiter.allow(`quiz:${user.id}`, 6, 3600_000)) throw new HttpError(429, 'Quiz limit reached for now. Review your notes and try again later.');

    const msgs = db.prepare('SELECT role, content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 8').all(chat.id).reverse();
    if (!msgs.some((m) => m.role === 'assistant')) throw new HttpError(400, 'Chat with StudyPath about this topic first, then take the quiz.');
    const context = msgs.map((m) => `${m.role === 'user' ? 'Student' : 'Mentor'}: ${m.content}`).join('\n\n').slice(0, 6000);
    const topic = chat.title || chat.topic;

    let questions = [];
    for (let attempt = 0; attempt < 2 && questions.length < 5; attempt++) {
      const prompt = buildQuizPrompt({ user, topic, context, count: config.quizSize });
      const contents = gemma.buildContents('You are a careful university examiner. Output only what is asked.', [{ role: 'user', content: prompt }]);
      try {
        const raw = await gemmaLib.collect(gemma.stream({ config, contents, kind: 'quiz', topic }));
        questions = parseQuiz(raw);
      } catch (err) {
        console.error('[quiz] generation failed:', err.status || '', err.message, err.detail || '');
      }
    }
    if (questions.length < 5) throw new HttpError(502, 'Could not generate a quiz right now. Please try again.');

    questions = questions.slice(0, config.quizSize).map(shuffleQuestion);
    const quizId = crypto.randomBytes(9).toString('base64url');
    db.prepare('INSERT INTO quizzes (id, user_id, chat_id, topic, questions, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      quizId, user.id, chat.id, topic, JSON.stringify(questions), Date.now()
    );
    json(res, 201, {
      quiz: { id: quizId, topic, passPercent: config.passPercent, questions: questions.map((q) => ({ q: q.q, options: q.options })) }
    });
  }

  async function submitQuiz(req, res, quizId) {
    const user = requireUser(req);
    const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ? AND user_id = ?').get(quizId, user.id);
    if (!quiz) throw new HttpError(404, 'Quiz not found');
    if (quiz.submitted) throw new HttpError(409, 'This quiz was already submitted. Take a new one.');
    const b = await readJson(req);
    const questions = JSON.parse(quiz.questions);
    if (!Array.isArray(b.answers) || b.answers.length !== questions.length) throw new HttpError(400, 'Answer every question');
    const answers = b.answers.map((a) => (Number.isInteger(a) && a >= 0 && a <= 3 ? a : null));
    if (answers.some((a) => a === null)) throw new HttpError(400, 'Answer every question');

    // The student may rename the topic that will print on their certificate.
    const certTopic = cleanStr(b.topic, 80) || quiz.topic;
    const graded = gradeQuiz(questions, answers, config.passPercent);
    db.prepare('UPDATE quizzes SET submitted = 1, score = ? WHERE id = ?').run(graded.score, quiz.id);

    let certificate = null;
    if (graded.passed) {
      const certId = newCertId();
      db.prepare('INSERT INTO certificates (id, user_id, quiz_id, name, topic, score, total, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        certId, user.id, quiz.id, user.name, certTopic, graded.score, graded.total, Date.now()
      );
      certificate = { id: certId };
    }
    json(res, 200, { ...graded, passPercent: config.passPercent, certificate });
  }

  function listCertificates(req, res) {
    const user = requireUser(req);
    const certificates = db
      .prepare('SELECT id, topic, score, total, issued_at FROM certificates WHERE user_id = ? ORDER BY issued_at DESC')
      .all(user.id)
      .map((c) => ({ ...c }));
    json(res, 200, { certificates });
  }

  function deleteCertificate(req, res, id) {
    const user = requireUser(req);
    const info = db.prepare('DELETE FROM certificates WHERE id = ? AND user_id = ?').run(id, user.id);
    if (!info.changes) throw new HttpError(404, 'Certificate not found');
    json(res, 200, { ok: true });
  }

  function verifyCertificate(req, res, id) {
    if (!CERT_ID_RE.test(id)) throw new HttpError(404, 'Certificate not found');
    if (!limiter.allow(`verify:${clientIp(req)}`, 60, 60_000)) throw new HttpError(429, 'Too many requests');
    const c = db.prepare('SELECT id, name, topic, score, total, issued_at FROM certificates WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'Certificate not found');
    json(res, 200, { valid: true, certificate: { ...c, percent: Math.round((c.score / c.total) * 100) } });
  }

  // ---------- static files ----------

  const escHtml = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  // The verify page gets Open Graph tags so a shared link shows a readable preview on LinkedIn, WhatsApp, X and Facebook.
  function serveVerifyPage(req, res, id) {
    let html = fs.readFileSync(path.join(config.publicDir, 'verify.html'), 'utf8');
    const c = CERT_ID_RE.test(id) ? db.prepare('SELECT id, name, topic, score, total FROM certificates WHERE id = ?').get(id) : null;
    const og = c
      ? `<meta property="og:title" content="${escHtml(`${c.name} earned a StudyPath certificate in ${c.topic}`)}">\n  <meta property="og:description" content="${escHtml(`Scored ${c.score}/${c.total} on a graded assessment. Open to verify this certificate.`)}">\n  <meta property="og:type" content="website">\n  <meta name="twitter:card" content="summary">`
      : '';
    html = html.replace('<!--OG-->', og);
    const buf = Buffer.from(html);
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': buf.length, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    if (req.method === 'HEAD') return res.end();
    res.end(buf);
  }

  function serveStatic(req, res, pathname) {
    let file = pathname;
    if (file === '/' ) file = '/index.html';
    const certMatch = /^\/(verify|certificate)\/([A-Za-z0-9-]{1,20})$/.exec(file);
    if (certMatch) return serveVerifyPage(req, res, certMatch[2].toUpperCase());
    const full = path.normalize(path.join(config.publicDir, file));
    if (!full.startsWith(config.publicDir + path.sep)) throw new HttpError(403, 'Forbidden');
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      throw new HttpError(404, 'Not found');
    }
    if (!stat.isFile()) throw new HttpError(404, 'Not found');
    const type = MIME[path.extname(full)] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS };
    if (file === '/sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  }

  // ---------- router ----------

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    const method = req.method;

    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return serveStatic(req, res, decodeURIComponent(pathname));
    }

    // CSRF defence in depth (cookies are also SameSite=Lax): reject cross-origin state changes.
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin) {
        let host = '';
        try {
          host = new URL(origin).host;
        } catch {}
        if (host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked');
      }
    }

    let m;
    if (pathname === '/api/health' && method === 'GET') return json(res, 200, { ok: true, mock: config.mock, model: config.mock ? null : config.model });
    if (pathname === '/api/forgot' && method === 'POST') return forgotPassword(req, res);
    if (pathname === '/api/reset' && method === 'POST') return resetPassword(req, res);
    if (pathname === '/api/google' && method === 'POST') return googleSignIn(req, res);
    if (pathname === '/api/me' && method === 'GET') {
      const { user } = currentUser(req);
      return json(res, 200, { user: user ? publicUser(user) : null, options: { levels: LEVELS, experience: EXPERIENCE, languages: LANGUAGES }, mock: config.mock, signupEnabled: config.signupEnabled, googleClientId: config.googleClientId || null, emailResetEnabled: !!(config.resendKey && config.mailFrom) });
    }
    if (pathname === '/api/me' && method === 'PATCH') return updateProfile(req, res);
    if (pathname === '/api/me' && method === 'DELETE') return deleteAccount(req, res);
    if (pathname === '/api/signup' && method === 'POST') return signup(req, res);
    if (pathname === '/api/login' && method === 'POST') return login(req, res);
    if (pathname === '/api/logout' && method === 'POST') return logout(req, res);

    if (pathname === '/api/chats' && method === 'GET') return listChats(req, res);
    if (pathname === '/api/chats' && method === 'POST') return createChat(req, res);
    if ((m = pathname.match(/^\/api\/chats\/([\w-]{1,40})$/))) {
      if (method === 'GET') return getChat(req, res, m[1]);
      if (method === 'PATCH') return renameChat(req, res, m[1]);
      if (method === 'DELETE') return deleteChat(req, res, m[1]);
    }
    if ((m = pathname.match(/^\/api\/chats\/([\w-]{1,40})\/messages$/)) && method === 'POST') return postMessage(req, res, m[1]);
    if ((m = pathname.match(/^\/api\/chats\/([\w-]{1,40})\/messages\/(\d{1,12})\/factcheck$/)) && method === 'POST') return factcheck(req, res, m[1], m[2]);
    if ((m = pathname.match(/^\/api\/chats\/([\w-]{1,40})\/course$/)) && method === 'POST') return createCourse(req, res, m[1]);
    if ((m = pathname.match(/^\/api\/courses\/([\w-]{1,40})$/)) && method === 'GET') return getCourse(req, res, m[1]);
    if (pathname === '/api/transcribe' && method === 'POST') return transcribe(req, res);
    if ((m = pathname.match(/^\/api\/chats\/([\w-]{1,40})\/quiz$/)) && method === 'POST') return createQuiz(req, res, m[1]);
    if ((m = pathname.match(/^\/api\/quizzes\/([\w-]{1,40})\/submit$/)) && method === 'POST') return submitQuiz(req, res, m[1]);

    if (pathname === '/api/certificates' && method === 'GET') return listCertificates(req, res);
    if ((m = pathname.match(/^\/api\/certificates\/([A-Z0-9-]{1,20})$/)) && method === 'DELETE') return deleteCertificate(req, res, m[1]);
    if ((m = pathname.match(/^\/api\/verify\/([A-Za-z0-9-]{1,20})$/)) && method === 'GET') return verifyCertificate(req, res, m[1].toUpperCase());

    throw new HttpError(404, 'Not found');
  }

  return async function handler(req, res) {
    try {
      await route(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        if (!res.headersSent) json(res, err.status, { error: err.message });
        else res.end();
      } else {
        console.error('[server]', err);
        if (!res.headersSent) json(res, 500, { error: 'Something went wrong on our side.' });
        else res.end();
      }
    }
  };
}

function start() {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  const server = http.createServer(createApp({ db, config }));
  server.listen(config.port, () => {
    console.log(`StudyPath AI running on http://localhost:${config.port}`);
    console.log(config.mock ? 'Mode: DEMO (no GEMMA_API_KEY set - placeholder AI replies)' : `Mode: live, model ${config.model}`);
  });
  const shutdown = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) start();

module.exports = { createApp };
