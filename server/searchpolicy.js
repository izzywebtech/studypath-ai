'use strict';
// Decides WHEN to search the web and WHERE. Searching is slow and spends quota, so it only happens when it helps.

const GREETING = /^(hi|hey|hello|hiya|yo|sup|good (morning|afternoon|evening|night)|thanks?( you| a lot)?|thank u|ok(ay)?|cool|nice|great|awesome|bye|goodbye|lol|yes|yeah|no|nope|sure|please)( there| again| man| bro| buddy)?[\s!.?,]*$/i;
const EXPLICIT = /\b(search|look ?up|google|browse|find( me| out)?|latest|news|today|tonight|currently|right now|recent(ly)?|this (week|month|year)|20[2-3]\d|price|how much (is|does|are)|release[sd]?|version|update[sd]?|who (is|was|are|won|invented|founded|owns)|where can i|where to (learn|find|study)|free (course|courses|resource|resources|book|books|tutorial|tutorials)|resources?|recommend|youtube|tutorials?|roadmap|documentation|official docs?|source|reference|link)\b/i;
const OPEN_WEB = /\b(who (is|was|are|won)|news|latest|today|tonight|price|weather|score|election|stock|exchange rate|currently|right now|this (week|month|year))\b/i;
const PURE_MATH = /^[\d\s+\-*/^().=x×÷%<>≤≥√²³]+$/i;

/** True when a live web search is worth running for this message. */
function shouldSearch(text, intent = 'chat') {
  const t = String(text || '').trim();
  if (t.length < 12) return false;
  if (GREETING.test(t) || PURE_MATH.test(t)) return false;
  if (intent === 'personal') return false;
  if (EXPLICIT.test(t)) return intent !== 'debug' || /\b(latest|version|release|docs?|documentation)\b/i.test(t);
  return false; // teaching an evergreen topic (algebra, variables, promises) comes from the model's own knowledge
}

/** 'learn' searches trusted learning sites first; 'open' searches the whole web (news, people, prices). */
function searchMode(text, intent) {
  return OPEN_WEB.test(String(text || '')) && intent !== 'research' ? 'open' : 'learn';
}

const maxResults = (intent) => (intent === 'research' ? 8 : 5);

// Reference, open-learning and official documentation sites. Search asks these first for learning questions.
const TRUSTED_DOMAINS = [
  'wikipedia.org', 'developer.mozilla.org', 'freecodecamp.org', 'khanacademy.org', 'openstax.org', 'ocw.mit.edu', 'w3.org',
  'docs.python.org', 'python.org', 'nodejs.org', 'react.dev', 'web.dev', 'developer.chrome.com', 'javascript.info', 'typescriptlang.org',
  'vuejs.org', 'angular.dev', 'sqlite.org', 'postgresql.org', 'learn.microsoft.com', 'github.com', 'stackoverflow.com', 'geeksforgeeks.org',
  'theodinproject.com', 'cs50.harvard.edu', 'libretexts.org', 'ck12.org', 'oercommons.org', 'britannica.com', 'nasa.gov', 'who.int',
  'edx.org', 'coursera.org', 'mathworld.wolfram.com', 'youtube.com'
];

// Pages that are rarely a good learning source. Only used when the trusted search finds too little.
const BLOCKED_DOMAINS = ['pinterest.com', 'facebook.com', 'instagram.com', 'tiktok.com', 'quora.com', 'medium.com', 'blogspot.com', 'wordpress.com', 'buzzfeed.com'];

module.exports = { shouldSearch, searchMode, maxResults, TRUSTED_DOMAINS, BLOCKED_DOMAINS, GREETING };
