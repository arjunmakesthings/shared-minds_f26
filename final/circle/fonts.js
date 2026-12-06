// loads a font from Google Fonts (fonts.google.com) into a page, so that the canvas can draw with it. both pages use it:
// the floor page draws the question with it, this page measures the question with it. needs internet the first time.
// FONTS.ensure({name: 'Space Grotesk', weight: 700}, onChange) -> 'loading' | 'ready' | 'failed'  (onChange is called when it changes)

(function (root) {
  'use strict';
  const state = {};   // "name|weight" -> 'loading' | 'ready' | 'failed'

  function ensure(g, onChange) {
    if (!g || !g.name || typeof document === 'undefined') return 'none';
    const key = g.name + '|' + g.weight;
    if (state[key]) return state[key];
    state[key] = 'loading';
    const w = g.weight || 400, fam = encodeURIComponent(g.name.trim()).replace(/%20/g, '+');
    const done = (s) => { state[key] = s; if (onChange) onChange(); };
    const check = () => document.fonts.load(w + ' 24px "' + g.name + '"').then((faces) => done(faces && faces.length ? 'ready' : 'failed')).catch(() => done('failed'));
    const add = (url, onError) => {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = url;
      l.onload = check; l.onerror = onError;
      document.head.appendChild(l);
    };
    // ask for the weight we need (and the regular one); if that family has no such weight Google answers with an error: then plain
    const weights = w === 400 ? '400' : '400;' + w;
    add('https://fonts.googleapis.com/css2?family=' + fam + ':wght@' + weights + '&display=swap', () => add('https://fonts.googleapis.com/css2?family=' + fam + '&display=swap', () => done('failed')));
    return 'loading';
  }

  const status = (g) => (g && g.name ? state[g.name + '|' + g.weight] || 'loading' : 'none');

  const api = { ensure, status };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FONTS = api;
})(typeof window !== 'undefined' ? window : globalThis);
