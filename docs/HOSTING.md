# Hosting without Render, and keeping the cost low

Needs: always on (no sleeping), a disk for the SQLite file, HTTPS, your own subdomain, and no third-party branding on error pages.

| Option | Rough cost* | Notes |
|---|---|---|
| **Small VPS + Docker Compose + Caddy** (Hetzner, DigitalOcean, Vultr, Contabo) | about $4-6/month | Cheapest steady option. You own the error page. You do the updates. Setup in `deploy/`. |
| Fly.io | a few $/month | Always-on small machine plus a volume. Needs the `flyctl` tool. |
| Railway | usage based, about $5+/month | Easy, but costs vary with usage. |
| Render Starter + disk | $7+/month | Easiest, config already in `render.yaml`. |
| Oracle Cloud "Always Free" VM | $0 | Free but can be hard to get and accounts have been reclaimed. Fine for a demo, risky for a real product. |

*Prices change. Check each provider's page before you pay.

## VPS steps (about 20 minutes)
1. Create an Ubuntu VPS. Install Docker (`curl -fsSL https://get.docker.com | sh`).
2. Point an A record, e.g. `study.yourdomain.com`, at the server IP.
3. Clone your repo, copy `.env.example` to `.env`, fill in `GEMMA_API_KEY` and `DOMAIN`.
4. `docker compose -f deploy/docker-compose.yml up -d --build`. HTTPS is automatic.
5. Update later with `git pull` then the same command. Back up the `appdata` volume now and then.

## Keeping costs low
- Run one small server; SQLite needs no separate database bill.
- Gemma API usage is billed separately by Google; set a budget alert in Google Cloud.
- The app has per-user rate limits so one person cannot run up your API bill.
