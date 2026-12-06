// the look and feel, read from settings.md (edit that file; this only says what the settings are and parses the file).
// sizes are in PROJECTOR pixels (what you see on the floor), whatever size the camera picture is worked at.

(function (root) {
  'use strict';

  // [name in settings.md, key, default, min, max]  (a string default means text)
  const SPEC = [
    ['circle size', 'circleSize', 85, 30, 250],          // percent. 100 = just clear of the arms and the body. less cuts in, more is looser
    ['circle width', 'circleWidth', 3, 1, 60],           // the white circle round a person
    ['line width', 'lineWidth', 2, 1, 60],               // the lines from the circles to the question
    ['arrow width', 'arrowWidth', 4, 1, 60],
    ['arrow size', 'arrowSize', 16, 4, 120],             // the arrow head
    ['frame width', 'frameWidth', 3, 1, 60],             // the border round the space
    ['frame inset', 'frameInset', 14, 0, 200],           // how far in from the edge of the projection the border is
    ['font', 'font', 'Helvetica, Arial, sans-serif'],      // any font installed on this computer (also used if the google font cannot load)
    ['google font', 'googleFont', ''],                      // a family from fonts.google.com, e.g. Space Grotesk (needs internet; empty = none)
    ['font size', 'fontSize', 44, 8, 400],               // the question
    ['font weight', 'fontWeight', 'bold'],               // bold or normal
    ['question seconds', 'questionBase', 8, 1, 120],     // how long the question stays: this many seconds...
    ['seconds per word', 'perWord', 0.8, 0, 10],         // ...plus this many for every word in it
    ['reset seconds', 'resetSeconds', 1, 0, 60],           // after a question, how long the floor must be empty before the next round can start
    ['still seconds', 'stillSeconds', 20, 4, 600],       // a blob that has not moved at all (not even a sway) for this long is a ghost, not a person
    ['person contrast', 'minContrast', 70, 20, 250],     // how different from the empty floor something must be (on average) to count as a person
    ['camera brightness', 'brightness', 105, 40, 200],   // how bright the camera picture is made (0-255) when the projector is black
  ];

  const DEFAULTS = {};
  for (const s of SPEC) DEFAULTS[s[1]] = s[2];

  // settings.md -> {key: value} for the settings written in it. lines look like:  - circle size = 70   # a comment
  // returns {values, unknown: [names we did not understand]}
  function parse(text) {
    const values = {}, unknown = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const m = /^\s*[-*+]\s+([^=:]+?)\s*[=:]\s*(.*?)\s*$/.exec(raw);
      if (!m) continue;
      const name = m[1].toLowerCase().replace(/\s+/g, ' ');
      const spec = SPEC.find((s) => s[0] === name);
      if (!spec) { unknown.push(name); continue; }
      const val = m[2].replace(/(^|\s+)#.*$/, '').replace(/^["']|["']$/g, '').trim();   // (a # starts a note, even right after the =)
      if (typeof spec[2] === 'number') {
        const n = parseFloat(val);
        if (isFinite(n)) values[spec[1]] = Math.min(spec[4], Math.max(spec[3], n));
      } else if (val) values[spec[1]] = val;
    }
    return { values, unknown };
  }

  const api = { SPEC, DEFAULTS, parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SETTINGS = api;
})(typeof window !== 'undefined' ? window : globalThis);
