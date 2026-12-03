# Deploying StudyPath by Izzy on Render

## Why the disk matters
StudyPath stores accounts, chats and certificates in a SQLite file. Without a persistent disk that file is erased on every deploy or restart, and certificate verify links would stop working. Use a paid web service with a disk (Render Starter plus a 1 GB disk; check Render's pricing page for current prices).

## Steps
1. Push the repo to GitHub. Make sure `.env` is not in it.
2. Render dashboard > New > Blueprint > choose the repo. Render reads `render.yaml`.
3. Enter `GEMMA_API_KEY` when asked (and optionally `CONTACT_EMAIL`). Deploy.
4. Open your `onrender.com` URL. `/api/health` should return `{"ok":true}`.
5. Sign up, chat, take a quiz. Then test on your phone.

Manual setup instead of the Blueprint: New > Web Service, runtime Node, build `echo ok`, start `node --disable-warning=ExperimentalWarning server/index.js`, add a disk mounted at `/var/data`, and set env vars: `NODE_VERSION=22`, `DB_PATH=/var/data/studypath.db`, `COOKIE_SECURE=1`, `TRUST_PROXY=1`, `GEMMA_API_KEY=...`.

## Your own domain
Render > your service > Settings > Custom Domains > add `app.yourdomain.com`. At your DNS provider add the CNAME record Render shows (name `app`, value your `...onrender.com` host). Then set `PUBLIC_URL=https://app.yourdomain.com` in Render's Environment tab. HTTPS is issued automatically after DNS propagates.

## Optional features (configuration only)
- Live web search: [SEARCH.md](SEARCH.md)
- Google sign-in and password-reset email: [AUTH.md](AUTH.md)

## Testing on a phone and as an app
- Microphone only works over HTTPS, which Render provides.
- Android Chrome: menu > Install app. iPhone Safari: Share > Add to Home Screen.
- Test the microphone again inside the installed app.
- After updating the app, close and reopen the installed app (or clear the site data) once to pick up the new cached files.

## Backups
Download `/var/data/studypath.db` from the Render shell now and then.

## Forgot a password
Open the Render Shell (or your terminal locally) and run:
`node scripts/reset-password.js you@example.com "NewPassword123"`
