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
