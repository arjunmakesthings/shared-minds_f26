# progress: embeddings / choices side (tests 04, 05, 06)

separate from `final/tests/PROGRESS.md`, which belongs to the camera and floor-tracking work. read `final/google-notebook.md` for the spec.

last updated: 2026-11-29. current work is in `tests/06-conversation/`. the earlier 04 and 05 folders were deleted (recoverable from git history).

## working rules (from ~/.claude/CLAUDE.md)

- type in lowercase, except in code.
- ask before any file-system action or memory save, unless the user just asked for it.
- never run a dev/local server. the user runs it. the user runs a static server from the test folder, or opens `index.html`.

## what the user wants (in their words, condensed)

- the space is the space of possible conversation topics, what people bond over. started as visual art (maximalism vs minimalism), then widened.
- each person stands on the floor grid. every 5 seconds each person has 3 individual choices in front of them. the choices change as they pick.
- the first choices always come from the topic space, sampled around where the person is seeded.
- later choices are modified by embeddings, based on what other people picked, to connect people.
- not everyone has to land on the same thing, but at least 2 people will.
- the choices must answer a question the person never sees. choices were "arbitrary" before.
- a person can only move one square, so every choice is one square away.
- virtual people are circles. 5 bots simulate other people, one new person can walk in (key `n`).
- keep modifying 06 in place. 04 and 05 were removed on request (still in git history).

## history of the folders (04 and 05 are gone)

- `04-embeddings/`: art-theme space (10 hand-scored axes, 2d map via pca), you and 5 bots pick, in-betweens toward everyone. no embeddings api, no timer.
- `05-grid/`: same art themes on an 8x8 grid, choices expose near you, 5 second rounds, circles. user said it was not done well.
- `06-conversation/`: current. redone from scratch around the user's description above.

## 06 as it works now

files: `topics.js` (64 conversation topics), `questions.js` (40 hidden questions), `embed.js` (fetches embeddings, run `node embed.js`), `vectors.js` and `qvectors.js` (generated, do not edit), `lib.js` (all rules, runs in node), `test.js` (run `node test.js`), `index.html`, `sketch.js`.

- embeddings: `beautyyuyanli/multilingual-e5-large` through the itp replicate proxy, no token needed (same call as the week-2 examples). topics are embedded as plain text, questions with the `query: ` prefix. vectors are mean-centred before cosine.
- topic list and question list are my own, loosely inspired by the closeness prompts in Aron et al. 1997. not from a dataset. the 10 art axes research (Berlyne, Wolfflin, Chatterjee, Palmer & Schloss, Russell, Leder, Hekkert) is only in 04 and 05, and some of it was cited from memory, not re-verified.
- the floor: 8x8, one topic per cell. layout starts from pca of the embeddings, then 40,000 annealed swaps so neighbouring cells hold related topics (mean neighbour similarity 0.11 vs -0.02 for any two topics; food sits next to cooking).
- a person stands on a cell and holds its topic. seeded on a random cell.
- choices: 3 neighbouring cells fanned in one direction (the 3 closest in angle among reachable cells, so edges and corners still give 3). cells you stood on are skipped unless there are not enough, except a cell where someone stands.
- bending toward others: if someone else is on the floor, only fans pointing within 45 degrees of the closest person are allowed. among those, the fan whose 3 topics best answer some question not yet asked to this person wins (question relevance is the cosine, z-scored per topic across questions to remove hub topics like "the internet").
- a round is 5 seconds. you click a choice (can change). bots decide at random moments (700 to 4200 ms). at 0 people step one at a time in the order they decided, so whoever steps onto an occupied cell first lands with them.
- landing: same cell, both with at least 2 moves. landed people stop and stay as a pull. game ends when you land, or after 14 moves (forced end).
- bots pick the choice nearest their own taste vector (small noise), and taste drifts 25% toward the room each round.

keys: click a choice, `enter` lock in now, `n` new person, `o` everybody's choices, `q` reveal the hidden question, `w` hide/show floor words, `r` new game, `?seed=7` replays the same bots.

## test results (node test.js, all passing)

- nobody ever moves more than one square (300 rounds over 60 games).
- the 3 choices score about 1.9 standard deviations above a random topic on their question.
- one choice always steps toward the closest person (100 of 100 games).
- choices change when the people around you are on the other side (62 of 68).
- at least 2 people land in every one of 200 games, whatever you do. you land yourself in 198/200 (first choice or toward someone), 191/200 (random), 144/200 (always walking away from everyone), 3 to 4 steps on average.
- more than one group forms in about 70% of games (not everyone lands on one thing).
- a new person every 2 rounds still lands a pair in 100 of 100 games.

## not verified

- the page has never been opened in a browser by me. layout, animation, the clock and clicking are untested.
- whether the choices now feel non-arbitrary to the user. press `q` to see the question and judge. some questions have odd answers (e.g. "what is hard to explain to other people?" gives secrets, cooking, technology).
- the safety net (14 moves) can end a game without you landing.

## open questions / next

- the user has not said whether the topic list should stay general (current) or be narrowed.
- "where they seed" is read as: seeded on a random cell of the topic space. if the user meant the floor position decides the first choices, that changes.
- 3 choices per round may be too few for exploring, if landing feels too fast.
- connect to the camera side: the camera agent's tracker should call into `Taste` (`optionsFor`, `step`) when someone stands on a choice. nothing is wired yet. all coordinates here are grid cells (col, row), not projector pixels.
- multiple real people at once (tracker follows only the largest blob right now, per the other progress file).
