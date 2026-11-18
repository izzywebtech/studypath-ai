# Security: where StudyPath AI stands

## In place
- Passwords are hashed with scrypt. Reset links are single-use, expire in 1 hour, and are stored only as hashes.
- Sessions use random tokens stored hashed, in HttpOnly, SameSite cookies (Secure on HTTPS).
- Your API keys live only on the server (Render environment variables), never in the browser or the repository.
- Strict Content-Security-Policy, escaped markdown (no HTML injection), CSRF origin check on every write.
- Login throttling per account and per address, signup limits, reset limits, per-user chat limits.
- Cost protection: a daily message cap per user (`DAILY_MESSAGE_CAP`), a daily web-search cap per user and a monthly search cap for the whole site, so nobody can run up your Google bill.
- Reset links are never written to server logs on a live site.
- Backups are encrypted (AES-256-GCM) before leaving the server and go to a private repo.
- No dependencies, so there is no third-party package supply chain to attack.

## Not in place yet (honest list)
- **No email verification at signup.** Anyone can register with someone else's address. Google sign-in avoids this.
- **No bot protection.** A determined script can create accounts. Adding Cloudflare Turnstile is the next step if abuse appears.
- **No two-factor login.**
- **Rate-limit counters live in memory** and reset when the app restarts. Fine for one instance.
- **Prompt injection cannot be fully prevented.** Web pages and pasted text can try to steer the AI. The app treats search results as data and the AI has no tools that take real actions, so the worst case is a wrong or odd answer, not a breach. This is why answers show their sources and have a Fact-check button.
- **The AI can still be wrong.** Sources and checks reduce this; they do not remove it.
- Free-plan hosting: the backup can lose roughly the last minute of activity, and only one app copy may run.

## What you should do
1. Keep `.env` out of git and rotate any key that was ever committed.
2. Set a budget alert in Google Cloud for the Gemini API.
3. Keep `BACKUP_KEY` safe and the data repo private.
4. Add `PUBLIC_URL` and email sending (Resend) so password resets work.
5. Report problems you find to the contact email you set in `CONTACT_EMAIL`.
