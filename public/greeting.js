// Time-of-day greeting with a word-by-word slide-in (disabled for reduced motion).
(() => {
  'use strict';
  const POOLS = {
    night: [
      'Burning the midnight oil, {n}? Let’s lock in.',
      'Late night, {n}. What are we working on?',
      'Quiet hours, big focus. What are we learning, {n}?'
    ],
    morning: [
      'Good morning, {n}. Small steps today beat perfect plans.',
      'Morning, {n}. Pick one thing to understand better today.',
      'Fresh day, fresh mind. What do you want to learn, {n}?'
    ],
    afternoon: [
      'Good afternoon, {n}. Ready to make progress?',
      'Afternoon, {n}. What are we tackling next?',
      'Keep the momentum going, {n}. What’s on your list?'
    ],
    evening: [
      'Good evening, {n}. What shall we work through?',
      'Evening, {n}. A focused hour can change a lot.',
      'Let’s make this evening count, {n}.'
    ]
  };
  function period(h) {
    if (h < 5) return 'night';
    if (h < 12) return 'morning';
    if (h < 17) return 'afternoon';
    if (h < 22) return 'evening';
    return 'night';
  }
  window.greetingFor = (name, date = new Date(), rand = Math.random) => {
    const pool = POOLS[period(date.getHours())];
    return pool[Math.floor(rand() * pool.length)].replace('{n}', name);
  };
  window.slideIn = (el, text) => {
    el.textContent = '';
    el.setAttribute('aria-label', text);
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      el.textContent = text;
      return;
    }
    text.split(' ').forEach((w, i, all) => {
      const span = document.createElement('span');
      span.className = 'slide-word';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = w + (i < all.length - 1 ? ' ' : '');
      span.style.animationDelay = i * 70 + 'ms';
      el.append(span);
    });
  };
})();
