'use strict';
const path = require('node:path');

const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

const list = (v, d) => (v === undefined ? d : String(v).split(',').map((x) => x.trim()).filter(Boolean));

function loadConfig(env = process.env) {
  return {
    port: int(env.PORT, 3000),
    apiKey: env.GEMMA_API_KEY || '',
    model: env.GEMMA_MODEL || 'gemma-4-26b-a4b-it',
    // minimal = fastest (recommended). high = slower, deeper reasoning. off = send no thinking setting.
    fallbackModels: list(env.FALLBACK_MODELS, ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemma-3-27b-it']),
    fallbackBaseUrl: env.FALLBACK_BASE_URL || '',
    fallbackApiKey: env.FALLBACK_API_KEY || '',
    fallbackModel: env.FALLBACK_MODEL || '',
    thinking: ['minimal', 'low', 'medium', 'high', 'off'].includes(String(env.GEMMA_THINKING || '').toLowerCase()) ? String(env.GEMMA_THINKING).toLowerCase() : 'minimal',
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    resendKey: env.RESEND_API_KEY || '',
    mailFrom: env.MAIL_FROM || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    backupToken: env.BACKUP_GITHUB_TOKEN || '',
    backupRepo: env.BACKUP_REPO || '',
    backupKey: env.BACKUP_KEY || '',
    backupIntervalSec: int(env.BACKUP_INTERVAL_SEC, 60),
    // Real web search APIs (free tiers). Either one, or both: if one is out of credits the other answers.
    tavilyKey: env.TAVILY_API_KEY || '',
    braveKey: env.BRAVE_API_KEY || '',
    searchProviders: list(env.SEARCH_PROVIDERS, ['tavily', 'brave']),
    searchCacheMs: int(env.SEARCH_CACHE_SEC, 600) * 1000,
    healthToken: env.HEALTH_TOKEN || '', // optional: lets you see backup status at /api/health?token=...
    research: env.WEB_RESEARCH !== '0',
    researchModel: env.RESEARCH_MODEL || 'gemini-flash-latest',
    researchMonthlyCap: int(env.RESEARCH_MONTHLY_CAP, 4000),
    researchPerUserDay: int(env.RESEARCH_PER_USER_DAY, 40),
    dailyMessageCap: int(env.DAILY_MESSAGE_CAP, 300),
    transcribeModel: env.TRANSCRIBE_MODEL || 'gemini-flash-latest',
    transcribeFallbackModels: list(env.TRANSCRIBE_FALLBACK_MODELS, ['gemini-flash-lite-latest']),
    researchFallbackModels: list(env.RESEARCH_FALLBACK_MODELS, ['gemini-flash-lite-latest']),
    // No key (or MOCK_GEMMA=1) => built-in demo responses so the app still runs end to end.
    mock: env.MOCK_GEMMA === '1' || !env.GEMMA_API_KEY,
    dbPath: env.DB_PATH || path.join(__dirname, '..', 'data', 'studypath.db'),
    publicDir: path.join(__dirname, '..', 'public'),
    secureCookie: env.COOKIE_SECURE === '1',
    trustProxy: env.TRUST_PROXY === '1',
    signupEnabled: env.SIGNUP_ENABLED !== '0',
    passPercent: int(env.PASS_PERCENT, 70),
    quizSize: int(env.QUIZ_SIZE, 8),
    contactEmail: env.CONTACT_EMAIL || '', // sent to OpenAlex "polite pool" if set
    grounding: env.GROUNDING !== '0',
    signupPerHour: int(env.SIGNUP_PER_HOUR, 60),
    loginPerIp: int(env.LOGIN_PER_IP, 200)
  };
}

module.exports = { loadConfig };
