# questions

this file is read by the page while it runs: edit it, save, and the next question uses your changes (it is re-read about every
15 seconds while nobody is on the floor, and the debug window says how many it found).

how it works: write one question per line, each line starting with a dash and a space. every such line is a question, and
anything else (like this text) is ignored, so do not start your own notes with a dash. it is one flat list: a random one that has
not been asked yet is picked each time, and when all have been asked they start again.

write them short: they are read off the floor, standing up. long ones are wrapped and made smaller. the question stays on the
floor for about 8 seconds plus a bit for every word (about 10 seconds for "favorite visual artist?"), so a longer question is
automatically up for longer.

if the file is missing or has no questions, the built-in list in `questions.js` is used.

where these started: the structure of Arthur Aron's "fast friends" questions (Aron et al. 1997, "The experimental generation of
interpersonal closeness") and the card game We're Not Really Strangers. written freshly, not copied. change them as you like.

- favorite visual artist?
- favorite song right now?
- what show / film did you watch last?
- last thing that made you laugh?
- comfort food?
- what skill do you feel least confident in?
- comfort movie?
- your dream place to move to?
- one word for your week?
- what do you do to unwind?
- what do you want to do after itp?
- worst fear?
- riskiest thing you ever did?
- best advice ever given to you?
- what do people get wrong about you?
- what is something you miss?
- who are you afraid of disappointing?
- celebrity crush right now?
