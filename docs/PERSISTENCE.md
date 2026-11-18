# Keeping accounts and chats on a free host (Render free plan)

Render's free plan wipes local files whenever the app sleeps, restarts or redeploys. StudyPath fixes this by saving an **encrypted** copy of its database to a **private** GitHub repository and restoring it on start. It is free and needs no new accounts.

## One-time setup (about 5 minutes)
1. On GitHub, create a **new private repository**, for example `studypath-data`. Tick "Add a README file" (the repo needs one commit).
2. GitHub > Settings > Developer settings > Personal access tokens > **Fine-grained tokens** > Generate new token.
   - Repository access: **Only select repositories** > `studypath-data`.
   - Permissions: **Contents: Read and write**.
   - Copy the token.
3. In Render > your service > Environment, add:
   - `BACKUP_GITHUB_TOKEN` = the token
   - `BACKUP_REPO` = `your-username/studypath-data`
   - `BACKUP_KEY` = a long random passphrase (30+ characters). **Save it somewhere safe. Without it the backup cannot be read.**
4. Save. Render redeploys. In the logs you should see `[backup] ...`, and `https://your-app/api/health` shows `"backup":{"enabled":true,"lastOk":...}`.

## How it behaves
- A snapshot is saved about every minute **when something changed**, right after start, and again when the app shuts down.
- On start, if the database file is missing (a fresh container), the newest snapshot is downloaded, decrypted and restored.
- If a backup exists but cannot be read (wrong `BACKUP_KEY`, GitHub down), the app **refuses to start** rather than start empty and overwrite your good backup.
- Only the two newest snapshots are kept, so the repo does not grow.
- Worst case you lose roughly the last minute of activity if the host kills the app abruptly.

## Limits
- This is a rescue for the free plan, not a real database. One running copy of the app only.
- For many users, use a paid plan with a persistent disk instead.
- Never lose `BACKUP_KEY`, and keep the data repo private.
