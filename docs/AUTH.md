# Google sign-in and password-reset email

Both are optional and need only environment variables, no code changes.

## Continue with Google
1. Google Cloud Console > create a project > **APIs & Services > OAuth consent screen**: choose External, fill in the app name and emails, add your privacy page link and authorised domain, then **Publish app**.
2. **Credentials > Create credentials > OAuth client ID**, type **Web application**. Under **Authorized JavaScript origins** add your app address (for example `https://app.yourdomain.com`). No redirect URI is needed.
3. Copy the client ID and set `GOOGLE_CLIENT_ID`. The button appears after a redeploy.

## Forgot password by email
1. Create an account at https://resend.com and add your domain under **Domains**. Add the DNS records it shows, then verify.
2. Create an API key.
3. Set `RESEND_API_KEY`, `MAIL_FROM` (for example `StudyPath <no-reply@yourdomain.com>`) and `PUBLIC_URL`.

Until this is set, an admin can reset a password with `node scripts/reset-password.js user@example.com "NewPassword123"`.
