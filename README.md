# StudyPath AI 🎓

**A free, open-source AI study mentor for university students.** Chat about any topic or course, get a personalised learning path with *verified* resources, keep your chat history, and earn **proof-of-learning certificates that anyone can verify online**. Powered by Gemma.

> Built for the *Build with Gemma: AI for Africa* hackathon (GDG on Campus FUTMinna), **AI for Social Impact** track.

![Chat](docs/screenshots/chat.png)

## The problem

Students are surrounded by information but lack a *path* through it. The result is scattered resources, wasted time, and no way to show what they learned. Generic chatbots help, but they invent book titles and links, forget you between sessions, and issue nothing you can show an employer or lecturer.

## What StudyPath does differently

| | Generic chatbot | StudyPath AI |
|---|---|---|
| Resources | Often invented | Pulled live from Open Library, OpenAlex and Wikipedia, plus a short allow-list of trusted free platforms. The model may only link to those |
| Personalisation | Re-explain yourself every time | Academic level, experience and reply language saved in your profile |
| Memory | Varies | Every chat saved to your account |
| Proof of learning | None | Graded quiz built from *your* conversation, then a certificate with a public verify link |
| Cost to student | Often paid | Free, self-hostable, runs on a small server |

## Features

- **ChatGPT-style chat** with streaming replies, markdown, sidebar history grouped by date, rename and delete
- **Accounts**: email and password (scrypt hashing, HttpOnly session cookies); delete your account and all data any time
- **Verified sources** attached to answers (books, open-access papers, overviews) with working links
- **Study actions**: 7-day plan, more resources, practice questions
- **Graded quiz → verifiable certificate**: pass mark 70% (configurable); unique ID such as `SP-7K2M9-XQ4RT`; public page at `/verify/<ID>`; print or save as PDF; holder can revoke
- **Replies in** English, Nigerian Pidgin, Hausa, Yoruba, Igbo, French, Swahili (quality depends on the model)
- **Installable PWA** whose interface loads offline; mobile-first, light and dark themes
- **Attach pictures, files or a whole project**: pictures are redrawn in the browser and used for one reply (never stored on the server; a small copy can stay on the user's device). A zip, folder or loose files are opened in the browser; only readable text is sent, secrets files are left out and key-like values are masked. The tutor can find bugs, suggest improvements or teach the architecture, and real parsers check the JS/JSON/HTML/CSS first
- **Memory you control**: optional learner profile and recall from earlier chats; read, edit, clear or switch off in Settings
- **Model fallbacks**: if one model hits its quota the next answers immediately (see `.env.example`)
- **Zero npm dependencies**: just Node 22.13+ (built-in SQLite). Easy to audit, easy to host

## Quick start

```bash
git clone https://github.com/izzywebtech/studypath-ai.git
cd studypath-ai
cp .env.example .env        # add your GEMMA_API_KEY (free from Google AI Studio)
npm run check-gemma         # verifies your key and model name
npm start                   # http://localhost:3000
```

No key? Leave `GEMMA_API_KEY` empty and the app runs in **demo mode** with placeholder replies, so you can explore every screen.

Requires **Node 22.13 or newer**. Run the tests with `npm test`.

## Deploy

The app is one Node process plus one SQLite file.

- **Docker**: `docker build -t studypath . && docker run -p 3000:3000 -v studypath-data:/data -e GEMMA_API_KEY=... studypath`
- **Render / Railway / Fly.io / any VPS**: start command `npm start`. Attach a **persistent disk** and set `DB_PATH` to a path on it. Set `COOKIE_SECURE=1` and `TRUST_PROXY=1` behind HTTPS.
- Back up by copying the `.db` file (SQLite runs in WAL mode; stop the server or use `sqlite3 .backup` for a consistent copy).

## Configuration

See [`.env.example`](.env.example). Key variables: `GEMMA_API_KEY`, `GEMMA_MODEL`, `DB_PATH`, `PASS_PERCENT`, `QUIZ_SIZE`, `SIGNUP_ENABLED`, `GROUNDING`.

## Architecture

```
public/            vanilla JS single-page app (no build step), service worker, certificate page
server/index.js    HTTP server: routing, auth, SSE chat streaming, quizzes, certificates, static files
server/gemma.js    Gemma streaming client (+ demo mode), skips "thought" parts
server/grounding.js  Open Library / OpenAlex / Wikipedia lookups (best effort, 4 s timeout)
server/prompt.js   system prompt: profile, resource rules, trusted-platform allow-list
server/quiz.js     strict quiz JSON validation, answer shuffling, grading
server/db.js       SQLite schema (users, sessions, chats, messages, quizzes, certificates)
test/              API, auth, quiz/certificate, markdown-safety tests (node:test)
```

### How the honesty guarantees work

1. **Grounding**: on a new topic, the server fetches real sources and passes them to Gemma as the *only* deep links it may cite. Platform home pages come from a fixed allow-list.
2. **Answers never reach the browser early**: quiz answer keys stay on the server until you submit.
3. **Certificates are labelled honestly**: "self-paced proof of learning from an AI-generated assessment, not an accredited qualification". Each can be checked at its verify link.

### Security notes

Passwords hashed with scrypt; session tokens stored as SHA-256 hashes; HttpOnly + SameSite=Lax cookies; strict Content-Security-Policy (no inline scripts or styles); model output is HTML-escaped before the small markdown renderer touches it; cross-origin writes rejected; per-account login throttling (per-IP limits are deliberately generous because campus Wi-Fi shares one IP); request size limits. Please report vulnerabilities privately to the maintainer rather than in a public issue.

## Known limitations (honest list)

- AI can still be wrong. The app says so, and grounding reduces invented links but does not guarantee correct explanations.
- It has no university syllabus database. For a course code it gives general guidance and invites students to paste their outline.
- Quizzes are AI-generated and not independently proctored, so certificates are proof of learning, not credentials.
- Rate limits and sessions are in-memory or single-node. Scaling beyond one server needs a shared store.
- No password reset or email verification yet (needs an email provider). See the roadmap.

## Roadmap

Good first contributions are tagged in [CONTRIBUTING.md](CONTRIBUTING.md):

- [ ] Password reset and email verification
- [ ] Community-maintained course and curriculum dataset (Nigerian universities first)
- [ ] Spaced-repetition flashcards from chats
- [ ] Past-question practice mode
- [ ] Telegram / WhatsApp bot front end
- [ ] On-device Gemma for fully offline use
- [ ] Lecturer / librarian dashboard with verified resource lists
- [ ] Admin export of anonymised learning-outcome statistics

## Why this exists

Created by [Israel Odeh](https://github.com/izzywebtech), a Library and Information Science student at FUT Minna. Libraries exist to help people discover, organise and trust knowledge. StudyPath applies that idea with AI: less information overload, more verified path.

See [docs/IMPACT.md](docs/IMPACT.md) for the impact thesis and a student pilot plan.

## License

[MIT](LICENSE). Use it, fork it, deploy it for your own campus.


## New in this version
- **Code you can trust:** every code block in a reply is checked by a real parser (JavaScript, JSON, HTML, CSS; bracket balance for other languages). Broken code is sent back for repair up to twice, and if it is still broken the app says so. It never claims a fix it did not verify.
- **Fact-check button:** a second AI pass lists claims as looks right / doubtful / likely wrong. It is a review, not proof.
- **Voice input:** records in the browser (works on iPhone Safari), converts to WAV, and the server transcribes it with `TRANSCRIBE_MODEL` (default `gemini-flash-latest`). Audio is sent to Google for transcription and not stored. Needs HTTPS (or localhost).
- **Course PDF:** level-based course with analogies; "Save as PDF" uses the browser print dialog.
- **Certificates:** download PDF or PNG, share to LinkedIn, WhatsApp, X, Facebook; share previews use Open Graph tags.
- Time-of-day greeting with a sliding-text animation.
- See `docs/INTEGRATION.md` for the FUTMxStore / Aboki collaboration proposal.

Honest limits: no AI can promise zero hallucinations. This app reduces them (low temperature, source grounding, parser checks, fact-check) and makes doubt visible.

## Accounts
Show/hide password, "Forgot password?" by email (set `RESEND_API_KEY`, `MAIL_FROM`, `PUBLIC_URL`), and optional "Continue with Google" (set `GOOGLE_CLIENT_ID`). See `.env.example`. Hosting options and costs: `docs/HOSTING.md`.

## Hosting on a free plan, security and limits
See `docs/PERSISTENCE.md` (keep accounts on Render free), `docs/SECURITY.md`, `docs/HOSTING.md`, `docs/COLLABORATION_BRIEF.md`.


## Public website
The marketing and SEO site lives in `landing/` and deploys separately (for example on Netlify) from the app. See `landing/README.md`.
