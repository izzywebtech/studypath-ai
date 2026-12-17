# Live web search

When a question needs current facts, StudyPath searches the web and shows numbered sources next to the claims they support.

## How it works
1. **Tavily** and **Brave Search** are tried in the order set by `SEARCH_PROVIDERS` (default `tavily,brave`). Each one is used only if its key is set.
2. If a provider is out of credits, rate-limited or down, the app skips it for a while and the next one answers.
3. If no search provider works (or none is configured), it falls back to Google Search through Gemini, which uses your Gemini quota.
4. If nothing is found, the tutor says so instead of claiming it cannot browse.
5. Repeat searches are cached for `SEARCH_CACHE_SEC` seconds (default 600).

What is sent: the learner's message text as search words. Not their name or email.

## Set up
1. **Tavily:** sign up at https://app.tavily.com, copy the API key from the dashboard, and set `TAVILY_API_KEY`.
2. **Brave:** sign up at https://brave.com/search/api/, choose the free plan, create a subscription token, and set `BRAVE_API_KEY`.
3. Redeploy. With `HEALTH_TOKEN` set, `/api/health?token=...` lists which providers are active.

Free plans have monthly limits that can change, so check each provider's pricing page. `RESEARCH_MONTHLY_CAP` and `RESEARCH_PER_USER_DAY` cap how many searches the app makes so you stay inside them.

## v7.1: when it searches, and the link reader

- **Search only when needed** (`server/searchpolicy.js`). Greetings, thanks, pure maths, personal questions and evergreen teaching are answered without searching. Explicit asks (latest, news, find, resources, prices, roadmaps, "who is") search.
- **Trusted first.** For learning questions, search looks at an allowlist of learning sites first (Wikipedia, MDN, freeCodeCamp, Khan Academy, university and open courseware, official docs). If fewer than two results come back, it falls back to the open web with a blocklist of low-quality sites. People, news and prices use the open web. 5 to 8 sources.
- **Link reader** (`server/fetchurl.js`). Up to 3 pasted links are read per message, and the text is passed to the model as untrusted data, never as instructions. Safety: only http/https on ports 80/443; no credentials in the URL; localhost, `.local`, `.internal` and single-label hosts are refused; private, loopback, link-local, CGNAT, metadata and IPv6 ranges are blocked, and addresses are re-checked at connect time; redirects are followed manually and re-validated; 1.5 MB and 10 s caps; 12-per-minute rate limit per user.
- **Long pastes.** No small prompt limit. Text over about 3,000 characters becomes a "Pasted text" card. The practical ceiling is about 50,000 words per message (the model's own window).

## v7.2: library search and YouTube scout

`server/research.js` gathers evidence for a topic in parallel: Wikipedia, Open Library and OpenAlex (`grounding.js`), trusted-first web search, and a YouTube scout. The scout searches youtube.com only (`only: ['youtube.com']` in `websearch.search`), guesses the channel from each video title, and counts how many web pages also name that channel. Notes tell the model which channels are repeated; the model adds its own knowledge and must label each pick "seen in the sources" or "from my own knowledge". Only real result URLs are linked, plus a safe YouTube search link. Used by the course builder and by chat questions about resources, courses or YouTube.
