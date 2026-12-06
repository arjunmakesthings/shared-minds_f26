// questions for strangers standing a few steps apart. one flat list; the page reads questions.md (edit that file), and these
// are only the built-in ones, used if questions.md is missing or empty.
// written in my own words, in the spirit of games made to bring strangers closer: Arthur Aron's "fast friends" questions
// (Aron et al. 1997, "The experimental generation of interpersonal closeness") and the card game We're Not Really Strangers.
// kept short: they are read from the floor and answered standing up.

(function (root) {
  'use strict';

  const DEFAULTS = [
    'favorite visual artist?',
    'favorite song right now?',
    'last thing that made you laugh?',
    'best meal you ever had?',
    'a skill you wish you had?',
    'your comfort movie?',
    'a place you would move to tomorrow?',
    'who would be your dream dinner guest?',
    'morning person or night owl?',
    'one word for your week?',
    'what do you do to unwind?',
    'what would a perfect day look like?',
    'an object you would save from a fire?',
    'your go-to karaoke song?',
    'a book you keep recommending?',
    'what are you obsessed with lately?',
    'a smell that takes you back?',
    'something you are weirdly good at?',

    'worst fear?',
    'what are you most grateful for?',
    'something you are proud of?',
    'what is your earliest memory?',
    'a risk you are glad you took?',
    'best advice you were ever given?',
    'what do you daydream about?',
    'what would you do if you could not fail?',
    'what do you want to get better at?',
    'a stranger who once made your day?',
    'what do people get wrong about you?',
    'a moment you would live again?',
    'what is something you miss?',
    'what makes you feel most like yourself?',

    'when did you last cry?',
    'what do you value most in a friend?',
    'what is your most treasured memory?',
    'who are you afraid of disappointing?',
    'what is something you rarely admit?',
    'what would you change about how you grew up?',
    'what do you regret not saying?',
    'what are you still figuring out?',
    'what does home mean to you?',
    'what do you need to forgive yourself for?',
  ];

  const QUESTIONS = DEFAULTS.slice();   // the list in use: the built-in one until questions.md is read (it is changed in place)

  // questions.md -> [question]. every line that starts with "- " (or "* ", or "1. ") is one question; everything else is ignored.
  function parseMarkdown(text) {
    const out = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const m = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw.trim());
      if (m) { const q = m[1].replace(/`/g, '').trim(); if (q && q.length <= 160) out.push(q); }
    }
    return out;
  }

  // use the questions of questions.md (nothing changes if it has none). returns how many were found
  function load(text) {
    const list = parseMarkdown(text);
    if (list.length) { QUESTIONS.length = 0; QUESTIONS.push(...list); }
    return list.length;
  }

  // a random question that has not been asked yet; when all have been asked, they start again
  function pickQuestion(rng, used) {
    let pool = QUESTIONS.filter((x) => !used.includes(x));
    if (!pool.length) { used.length = 0; pool = QUESTIONS.slice(); }
    const pick = pool[Math.floor(rng() * pool.length)];
    used.push(pick);
    return pick;
  }

  const api = { QUESTIONS, DEFAULTS, parseMarkdown, load, pickQuestion };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QUESTIONS = api;
})(typeof window !== 'undefined' ? window : globalThis);
