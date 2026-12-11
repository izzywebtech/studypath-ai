# StudyPath by Izzy 🎓

**A free, open-source AI mentor for anyone who wants to learn.** Ask about any topic, get a course built for your level, or bring your own code, notes and photos and learn from them. Answers show numbered sources, and the tutor remembers how you like to learn.

It works on a phone, installs like an app, and runs on a single small server with no npm dependencies.

Website: **https://studypath.izzywebtech.com** · Made by [Israel Odeh](https://izzywebtech.com/israel) · MIT licence

![Chat](docs/screenshots/chat.png)

## Why it exists

I first came across coding in a class, when a lecturer mentioned it in one of my courses. I was curious, so I started learning on my own. I had no structured curriculum and no clear walkthrough, only curiosity, and I pieced things together from many sources until I got where I am. StudyPath is what I wish I had: a patient mentor that gives anyone who is learning a structured path, adapts to them, and shows its work.

Many learners, especially in Africa, study on a phone with limited data and nobody to ask. Generic chatbots help, but they sound equally sure when they are wrong, invent links, and forget who you are.

## What it does

- **Learns from your material.** Paste code, attach files, a folder or a zip of a project, or photograph your notes. It finds bugs, suggests improvements and explains how a project fits together.
- **Live web search with sources.** For factual questions it searches the web and puts numbered links next to claims. A Fact-check button gives a second review.
- **Real code checks.** JavaScript, JSON, HTML and CSS go through real parsers, and the tutor never claims a fix that did not change the code.
- **Memory you control.** An optional learner profile and recall of earlier chats. Read, edit, clear or switch it off in Settings.
- **Deep-dive teaching in any stack.** Nothing is assumed: every term is explained, with two analogies, worked examples, common mistakes and practice. It covers many languages and frameworks, not only HTML, CSS and JavaScript.
- **Courses, quizzes and certificates.** Turn a chat into a level-matched course and export it as **PDF or Word (.docx)**, take a graded quiz, and share a certificate with a public verify link (proof of a passed quiz, not an accredited qualification).
- **Voice, pictures and seven reply languages:** English, Nigerian Pidgin, Hausa, Yoruba, Igbo, French and Swahili (quality outside English depends on the model).
- **Honest by design.** Links and citation numbers that do not match a real source are removed before an answer is saved, and the tutor says "I can't verify this" instead of guessing. This lowers the chance of made-up facts; it cannot remove it, so check anything important.
- **Smart follow-ups.** After an answer it may offer one or two next steps (practice, a roadmap, more sources, a course), only when they fit. Personal messages are answered kindly, as a person would, and are never sent to web search.
- **Installable PWA**, mobile-first, light and dark themes. See [how to install](https://studypath.izzywebtech.com/install.html).
- **Model fallbacks.** If one AI model hits its quota, the next answers at once.
- **Zero npm dependencies.** Node 22.13+ with built-in SQLite. Easy to audit and easy to host.

## Quick start

```bash
git clone https://github.com/izzywebtech/studypath-ai.git
cd studypath-ai
cp .env.example .env        # add your GEMMA_API_KEY (free from Google AI Studio)
npm run check-gemma         # verifies your key and model name
npm start                   # http://localhost:3000
```

No key? Leave `GEMMA_API_KEY` empty and the app runs in **demo mode** with placeholder replies so you can explore every screen. Run the tests with `npm test`.

## Configuration

Copy [`.env.example`](.env.example) and read the comments. The main groups:

| Setting | Purpose |
|---|---|
| `GEMMA_API_KEY`, `GEMMA_MODEL`, `FALLBACK_MODELS` | The AI models and their fallbacks |
| `TAVILY_API_KEY`, `BRAVE_API_KEY` | Live web search (either or both; see [docs/SEARCH.md](docs/SEARCH.md)) |
| `RESEND_API_KEY`, `MAIL_FROM`, `PUBLIC_URL` | "Forgot password" emails |
| `GOOGLE_CLIENT_ID` | "Continue with Google" (see [docs/AUTH.md](docs/AUTH.md)) |
| `DB_PATH`, `BACKUP_*` | Where data lives and encrypted backups ([docs/PERSISTENCE.md](docs/PERSISTENCE.md)) |

## Deploy

The app is one Node process plus one SQLite file. See [docs/DEPLOY.md](docs/DEPLOY.md) and [docs/HOSTING.md](docs/HOSTING.md). A Dockerfile is included.

The public website lives in [`landing/`](landing/) and deploys separately as a static site.

## Architecture

```
public/              vanilla JS single-page app (no build step), service worker
server/index.js      HTTP server: routing, auth, SSE chat streaming, quizzes, certificates
server/gemma.js      model streaming, per-model cooldowns and fallbacks, voice transcription
server/websearch.js  Tavily and Brave search with failover and caching
server/grounding.js  Open Library, OpenAlex and Wikipedia lookups
server/project.js    attached projects: filtering, secret masking, context building
server/memory.js     learner profile and recall of earlier chats
server/docx.js       Word (.docx) export with no dependencies
server/codecheck.js  real-parser checks for JS, JSON, HTML and CSS
server/prompt.js     system prompt and rules
server/db.js         SQLite schema
landing/             static public website (zero-dependency build)
test/                node:test suite, the AI and network calls are injected
```

### How the honesty guarantees work

1. **Sources first.** The model may only link to sources fetched for that message plus a short allow-list of trusted learning platforms.
2. **Parser checks.** Code in replies is checked by real parsers and sent back for repair if broken.
3. **Quiz answers stay on the server** until you submit.
4. **Certificates are labelled honestly** and can be checked at their verify link.

See [docs/SECURITY.md](docs/SECURITY.md) for the security notes.

## Known limitations

- An AI can still be wrong. Sources reduce invented facts but do not guarantee correct explanations.
- Quizzes are AI-generated and not proctored, so certificates are proof of a passed quiz, not credentials.
- Sessions and rate limits are single-node. Scaling beyond one server needs a shared store.
- TypeScript and JSX can be read and explained but do not get the parser check.

## Roadmap

Good first contributions are listed in [CONTRIBUTING.md](CONTRIBUTING.md):

- [ ] Email verification
- [ ] Learning-pace tracking that adapts study plans
- [ ] Spaced-repetition flashcards from chats
- [ ] Past-question practice mode
- [ ] Telegram / WhatsApp front end
- [ ] On-device models for fully offline use

## About the maker

Created by [Israel Odeh](https://izzywebtech.com/israel) ([LinkedIn](https://www.linkedin.com/in/israel-odeh-765301405/)). See [docs/IMPACT.md](docs/IMPACT.md) for the thinking behind the project.

## Licence

[MIT](LICENSE). Use it, fork it, improve it.

## Not affiliated with other "StudyPath" products

StudyPath by Izzy is a solo, open-source project by [Israel Odeh](https://izzywebtech.com/israel). It has no connection to Your Study Path (yourstudypath.com), studypath.ng, Izzy Study or IELTS with Izzy. See https://studypath.izzywebtech.com/not-affiliated.html.
