# StudyPath landing site

A static, zero-dependency public site (home page, privacy page, sitemap, robots.txt, llms.txt, share image) for Google and people to find StudyPath. The app itself runs separately (for example on Render).

## Deploy on Netlify (free)
1. Netlify -> Add new site -> Import an existing project -> pick the GitHub repo.
2. Set **Base directory** to `landing`. Netlify then reads `landing/netlify.toml` and fills in the build command (`node build.js`) and publish directory (`dist`).
3. Site configuration -> Environment variables -> add:
   - `SITE_URL` and `APP_URL` default to `https://studypath.izzywebtech.com` and `https://app.izzywebtech.com`, so you only set them if you use different addresses
   - `GITHUB_URL` = link to the code; set it to `none` to hide every GitHub link (if the repo is private)
   - `CONTACT_EMAIL` = optional public contact address
4. Domain management -> Add a domain you own: `studypath.izzywebtech.com`, and add the CNAME record Netlify shows at your DNS provider.
5. Deploys -> Trigger deploy. Then open Google Search Console, add the site, and submit `SITE_URL/sitemap.xml`.

## Why two sites
The app needs a server (accounts, chats, AI). The landing page does not, so it stays on free static hosting, loads instantly and is easy for search engines to read. Linking between them is a plain link, so there are no cookie or CORS problems.

## Local preview
    cd landing && SITE_URL=http://localhost:8890 node build.js && npx serve dist
