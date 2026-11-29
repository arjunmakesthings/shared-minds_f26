// topics.js: the space of possible conversation topics, the kind of thing strangers bond over.
// my own list, informed by the closeness-generating prompts in Aron et al. 1997 ("The experimental generation of
// interpersonal closeness") and common icebreaker categories: not derived from a dataset. edit freely, then run
// `node embed.js` to fetch embeddings for any new topic.

(function (root) {
  const TOPICS = [
    'childhood', 'growing up', 'hometowns', 'family', 'friendship', 'love', 'loneliness', 'belonging',
    'home', 'roommates', 'migration', 'travel', 'cities', 'nature', 'the ocean', 'weather',
    'food', 'cooking', 'coffee', 'mornings', 'night', 'sleep', 'dreams', 'ghosts',
    'music', 'dance', 'books', 'movies', 'stories', 'art', 'fashion', 'taste',
    'video games', 'sports', 'hobbies', 'gardening', 'pets', 'weekends', 'festivals', 'rituals',
    'work', 'school', 'money', 'ambition', 'failure', 'mistakes', 'regrets', 'luck',
    'fear', 'humor', 'secrets', 'silence', 'memory', 'nostalgia', 'time', 'death',
    'religion', 'politics', 'technology', 'artificial intelligence', 'the internet', 'outer space', 'the body', 'language',
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = TOPICS;
  else root.TOPICS = TOPICS;
})(typeof self !== 'undefined' ? self : this);
