'use strict';
// Zero-dependency build for the public site. Netlify runs:  node build.js   and publishes ./dist
// Settings come from environment variables (set them in Netlify: Site configuration -> Environment variables):
//   SITE_URL       the address of this landing site (default https://studypath.izzywebtech.com)
//   APP_URL        where the app runs (default https://app.izzywebtech.com)
//   OWNER_URL      the maker's own website, linked in the footer (default https://izzywebtech.com)
//   GITHUB_URL     link to the code; set it to none to hide every GitHub link (for example if the repo is private)
//   CONTACT_EMAIL  optional public contact address; leave empty to hide it
const fs = require('node:fs');
const path = require('node:path');

const strip = (u) => String(u || '').trim().replace(/\/+$/, '');
const env = process.env;
// Defaults are the live addresses on izzywebtech.com; set SITE_URL / APP_URL to override (for a fork or a preview).
const site = strip(env.SITE_URL) || 'https://studypath.izzywebtech.com';
const app = strip(env.APP_URL) || 'https://app.izzywebtech.com';
const owner = strip(env.OWNER_URL) || 'https://izzywebtech.com';
const rawGithub = 'GITHUB_URL' in env ? strip(env.GITHUB_URL) : 'https://github.com/izzywebtech/studypath-ai';
const github = /^(none|off|hide)$/i.test(rawGithub) ? '' : rawGithub; // Netlify does not accept empty values, so "none" also hides GitHub links
const contact = String(env.CONTACT_EMAIL || '').trim();
if (contact && !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(contact)) throw new Error('CONTACT_EMAIL does not look like an email address');
for (const [k, v] of [['SITE_URL', site], ['APP_URL', app], ['GITHUB_URL', github], ['OWNER_URL', owner]]) if (v && !/^https?:\/\/[^\s"'<>]+$/.test(v)) throw new Error(`${k} must be a full http(s) address`);

const now = new Date();
const vars = { OWNER_URL: owner, SITE_URL: site, APP_URL: app, GITHUB_URL: github, CONTACT_EMAIL: contact, YEAR: String(now.getFullYear()), DATE: now.toISOString().slice(0, 10) };
const flags = { github: !!github, contact: !!contact };

function render(text) {
  for (const [flag, on] of Object.entries(flags)) {
    text = text.replace(new RegExp(`<!--if:${flag}-->([\\s\\S]*?)<!--/if:${flag}-->`, 'g'), on ? '$1' : '');
  }
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

const root = __dirname;
const out = path.join(root, 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'src'))) {
  const raw = fs.readFileSync(path.join(root, 'src', f), 'utf8');
  fs.writeFileSync(path.join(out, f), /\.(html|xml|txt|css)$/.test(f) ? render(raw) : raw);
}
for (const f of fs.readdirSync(path.join(root, 'assets'))) fs.copyFileSync(path.join(root, 'assets', f), path.join(out, 'assets', f));
const left = fs.readdirSync(out).filter((f) => f.endsWith('.html')).filter((f) => /\{\{[A-Z_]+\}\}/.test(fs.readFileSync(path.join(out, f), 'utf8')));
if (left.length) throw new Error('Unreplaced placeholders in: ' + left.join(', '));
console.log(`[build] ok -> dist/  (site ${site}, app ${app}, github ${github || 'hidden'}, contact ${contact || 'hidden'})`);
