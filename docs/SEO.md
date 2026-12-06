# Getting the public site found (SEO and AEO checklist)

The indexable site is `landing/` (for example https://studypath.izzywebtech.com). The app itself is `noindex` on purpose.

## Google Search Console
- A **Domain property** for your root domain covers every subdomain. You do not need a new account or property.
- Sitemaps > submit `https://studypath.izzywebtech.com/sitemap.xml`.
- URL inspection > paste the home page > **Request indexing**. Do the same for /about.html, /install.html, /not-affiliated.html, /learn-from-your-code.html and /compare.html.
- "Discovered, currently not indexed" on a new site usually just means Google has not got round to it. Links from pages Google already trusts (your main site, GitHub, LinkedIn) speed it up most.

## Bing Webmaster Tools
- Sign in at bing.com/webmasters (a Google login works) and choose **Import from Google Search Console**. This brings the site and its sitemap over.
- Bing also supports **IndexNow**. The key file is already published at `/18fb33c9f96b43e842376a89621485bd.txt`. After each deploy, ping the pages:

```powershell
$body = @{ host = 'studypath.izzywebtech.com'; key = '18fb33c9f96b43e842376a89621485bd'; keyLocation = 'https://studypath.izzywebtech.com/18fb33c9f96b43e842376a89621485bd.txt'; urlList = @('https://studypath.izzywebtech.com/','https://studypath.izzywebtech.com/about.html','https://studypath.izzywebtech.com/install.html','https://studypath.izzywebtech.com/learn-from-your-code.html','https://studypath.izzywebtech.com/compare.html','https://studypath.izzywebtech.com/privacy.html') } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://api.indexnow.org/indexnow -ContentType 'application/json; charset=utf-8' -Body $body
```

An empty reply or HTTP 200/202 means it was accepted. IndexNow does not notify Google.

## Favicons
Google shows a favicon per host. The landing site and the app each declare `/favicon.ico` plus PNG and SVG icons. Google can take days or weeks to refresh a favicon after a change.

## Links and mentions
Link the landing page from izzywebtech.com, the GitHub repo description and README, LinkedIn, and any profile you control. Use the words "StudyPath by Izzy" in the link text.

## Google Search Console and Google sign-in branding
- The landing site is verified two ways: an HTML file (`landing/src/googlec65689c418500e50.html`) and a meta tag in `landing/partials/head.html`. Keep both. Google's OAuth branding check relies on the home page URL being a verified property.
- New page in this release: `/not-affiliated.html`. Request indexing for it and re-run the IndexNow ping.
