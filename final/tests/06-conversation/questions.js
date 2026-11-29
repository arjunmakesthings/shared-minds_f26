// questions.js: the hidden questions. a person never sees one. each round the 3 choices on the floor are 3 answers to
// a question picked for them, so the choices hang together instead of being three random topics.
// my own list, written so that a single topic from topics.js is a natural answer. run `node embed.js` after editing.

(function (root) {
  const QUESTIONS = [
    'what could you talk about for hours?',
    'what was the best part of your childhood?',
    'what keeps you up at night?',
    'what helps you feel at home anywhere?',
    'how would you spend an unexpected free day?',
    'what do you secretly love?',
    'what do you miss most about where you grew up?',
    'what makes a stranger feel like a friend?',
    'what is hard to explain to other people?',
    'what do you do when nobody is watching?',
    'what changed the way you see the world?',
    'what do you wish you had learned earlier?',
    'what do you turn to when you feel low?',
    'what makes you laugh the most?',
    'what do you want more of in your life?',
    'what do you want less of in your life?',
    'what is worth getting up early for?',
    'how do you celebrate?',
    'what do you go to for comfort?',
    'what makes a place feel alive?',
    'what do you believe that most people do not?',
    'what do you think about on a long trip?',
    'what feels like a different world to you?',
    'what makes you lose track of time?',
    'what do you want to be remembered for?',
    'what do you and your friends always end up discussing?',
    'what do you avoid thinking about?',
    'what is the strangest thing you find beautiful?',
    'what do you wish people asked you about?',
    'what excites or scares you about the future?',
    'what did you inherit from your family?',
    'how do you unwind at the end of the day?',
    'what taught you the most?',
    'what brings people together?',
    'what is hard for you to let go of?',
    'what do you keep, collect or save?',
    'what does a perfect weekend look like?',
    'what do you daydream about?',
    'what is your guilty pleasure?',
    'what do you wish there was more of in your city?',
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = QUESTIONS;
  else root.QUESTIONS = QUESTIONS;
})(typeof self !== 'undefined' ? self : this);
