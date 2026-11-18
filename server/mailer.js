'use strict';
// Sends email through Resend's HTTPS API (no SMTP library needed). If it is not configured,
// the message is printed to the server log so you can still test password resets locally.

async function sendMail(config, { to, subject, text }, fetchImpl = fetch) {
  if (!config.resendKey || !config.mailFrom) {
    // On a live site (secure cookies on) never write reset links into logs; locally it is the only way to test.
    if (config.secureCookie) console.log(`[mail not configured] could not send "${subject}" to a user. Set RESEND_API_KEY and MAIL_FROM, or use scripts/reset-password.js.`);
    else console.log(`\n[mail not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return { sent: false };
  }
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.mailFrom, to: [to], subject, text })
  });
  if (!res.ok) throw new Error(`Mail provider error ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return { sent: true };
}

module.exports = { sendMail };
