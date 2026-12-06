# progress: circle (floor projection that brings strangers together)

last updated 2026-12-06. read this first when picking the work up again.

## what this is

a ceiling camera and a projector pointing at the same floor. nothing is shown for one person. when two or more people are on the
floor it shows a thin frame round the space and the smallest circle round each person. circles that touch (or leave no room for
the text) get an arrow on each person, pointing the way to move. once there is room, one question is written on the floor and a
line joins it to every circle. it fades, everything is removed, and the floor stays blank until everybody has left and come back.
the idea: get strangers to stand a few steps apart and talk to each other.

## how to run

```
cd final/circle
node server.js        # terminal 1 (you start it; claude never does)
./open.sh             # terminal 2: debug page on the mac screen, circle page on the projector. then click the projector page, press f
```

- `open.sh` needs the displays EXTENDED (not mirrored): system settings > displays > use as extended display.
- calibration is automatic (about 20 s, keep the floor empty and keep out of the camera picture). it starts again by itself when the
  projector window changes size (fullscreen).
- keys in the debug window: `1 2 3` pretend people (they walk along the arrows; drag them with the mouse), `0` none, `o` obey arrows
  on/off, `[` `]` camera darker / brighter, `r` re-read settings.md and questions.md, `c` calibrate again, `n` next camera, `s` snapshot.
- the page saves snapshots (`out/*.png`) and a log (`out/log.jsonl`) when calibration finishes or fails, when the first person
  appears, when 2+ people are confirmed, on a "blob storm", on an error, and on `s`. claude can read these to see what happened on
  the real floor: that is the way to debug without a screen.

## files (all in `final/circle/`)

| file | what it does |
|---|---|
| `index.html`, `sketch.js` | the camera page and debug view: camera, exposure, settings/questions loading, debug drawing, snapshots, log |
| `floor.html` | the projector page: draws whatever shapes it is sent (ring, line, arrow, text, frame, dot, fill); loads the google font |
| `controller.js` | the whole system as a state machine: settling, delay measurement, projector location, floor scan, tracking, ghosts, storm guard |
| `geom.js` | homography fitting (RANSAC), lookup table from floor space to camera pixels |
| `vision.js` | warp, empty-floor model, difference with clipping handling, morphology, blobs, merge, split, rasterising shapes |
| `tracker.js` | follows people from frame to frame: confirmation, coasting, direction (regression), stillness, contrast |
| `game.js` | idle / gather / question / done, arrows, text placement, lines, fades |
| `questions.js`, `questions.md` | the questions (edit `questions.md`; `questions.js` is only the built-in fallback) |
| `settings.js`, `settings.md` | the look and a few thresholds (edit `settings.md`) |
| `fonts.js` | loads a google font into a page |
| `server.js` | static server on 127.0.0.1:8000 plus `/snap` and `/log` endpoints (writes `out/`) |
| `open.sh`, `screens.swift` | opens each page on the right display (reads the display layout each time) |
| `sim.js` | a simulated room (floor, projector with delay, camera, people, patches) used by the tests |
| `test.js`, `test-game.js`, `test-flow.js`, `smoke.js` | tracker/feedback, game logic, end-to-end with the game, browser code in a fake browser |

## how it works (the parts that matter)

- **floor space** = projector pixels scaled to 320 wide. everything (tracking, circles, debug picture) is in floor space.
- **calibration**: black floor reference, flash white/black to measure the delay of our own light, 24 dots located in the camera
  (only light that was ADDED counts, compared with the previous dot's picture), RANSAC homography. finds flips/rotation/partial view
  by itself. then 40 frames of the empty floor (mean and noise per pixel).
- **feedback**: every shape we project is rasterised into a mask and the camera ignores it for the measured delay (plus jitter).
  without this our own circle is taken for a second person (the test shows a ghost blob in 230 of 235 frames).
- **tracking**: pixels that differ from the empty floor (hysteresis thresholds, clipping-aware, global gain), open/close, blobs,
  small pieces near a big blob join it (arms), blobs of similar size never join, a blob about twice the size of one person is split
  (the size of one person is learned from whoever walks in alone), tracker confirms after 5 frames, coasts up to 1.5 s.
- **direction**: straight line through the last 0.4 s of positions; walking above 0.8 body radii/s, held when still.
- **circle**: sized from the radius that 95% of the body is inside, times `circle size` (65% in your settings now), min just
  outside the body core. line widths etc. from `settings.md` (projector pixels).
- **game**: `game.js`. text always upright for the floor's bottom edge. text spot = free spot nearest the centre where the box clears
  every circle AND no line to a circle crosses another person's circle. after 20 s with no fit but circles not touching it shows
  the question anyway in the freest spot. duration = `question seconds` + `seconds per word`. leaving: a person whose blob has been
  gone 6 frames is treated as gone at once; everybody gone mid-question fades in 0.8 s; back to idle after `reset seconds` with
  nobody real on the floor (pretend people do not hold it open); never blank for more than 60 s.
- **error prevention**: (1) "blob storm": 7+ blobs in a frame or 5+ new people in 2 s is an error not a crowd: project nothing, forget
  everything, second time within 20 s re-learn the floor. (2) ghosts: a new person must differ from the floor by `person contrast`
  (70) on average; a faint blob that does not move for 6 s, or any blob that does not move AT ALL (within 2 px) for `still seconds`
  (20 s, 2.5x while a round is on) is forgotten and the floor is learned there. (3) when nobody is tracked the floor model re-learns
  quickly (4% a frame); under a person hardly at all. (4) an exception in a frame blanks the projector and logs it. (5) 6 consecutive
  failures / bad states re-calibrate.

## what happened on the real floor (lessons)

- calibration failed because the camera could not see the projected dots against a bright wood floor in room light, and a person
  moving in the picture was mistaken for the dot (all 24 "dots" in one spot). fixes: only added light counts, compare with the previous
  dot, exposure control (`[ ]`, auto toward `camera brightness`, retry darker up to 3 times), clear failure messages.
- the camera has NO exposure control available to the browser ("exposure: no control" in the sidebar). its auto exposure drifts when
  people walk in and out, and bright boards react unevenly. that makes ghost "people": rectangular patches that follow the planks,
  never move, and (because the floor under a tracked blob was frozen) never faded. the game then waited for "everybody has left"
  for ever, which looked like a crash. fixed by the ghost rules above. best real fix is still to lock the camera exposure outside
  the browser, or try another camera (`n`), or dim the room.
- the displays were mirrored at one point (mac saw the projector as master mirror); `open.sh` then sees one screen. extended mode needed.
- first version took each arm for a person and fed back through our own circles ("multiple people, goes crazy"). fixed by joining small
  pieces to the big blob and ignoring our own light.

## decisions made with the user

- one person: nothing at all. two or more: the game. late arrivals join until the question is up; then nobody is added.
- one flat list of questions in `questions.md`; no rounds, no levels. questions are theirs to edit.
- one copy of the text, fixed to the floor (upright for the bottom edge).
- question time depends on its length (about 10 s for a three-word one).
- after the question everything is removed; people must leave and come back.
- the user runs the server and the pages; claude does not run servers. claude may run the tests.

## test status (simulated room; nothing replaces the real floor)

see the section "test run" at the bottom: it is updated after each full run.

known stale/loose expectations: the ring-size checks in `test.js` were updated for the smaller circle (default circle size 85%
in the code defaults, 65% in the user's settings.md); the sim persons sway 2.2 px when standing (real people do).

## next / ideas

- confirm on the real floor: ghosts gone after people leave, game snaps back to idle, smaller circle looks right, fonts/strokes,
  google font loads (needs internet).
- lock the camera exposure outside the browser (a webcam settings app) or use a camera that exposes exposure to the browser.
- outdoors / public space: daylight can wash out the projector (calibration dots and flashes may not be visible), moving shadows
  look like people. run calibration there and read `out/` snapshots. consider a person-contrast and still-seconds retune.
- consent: nothing is stored about people (no photos in this version), only the debug snapshots in `out/` (they show the floor).
- possible: fade circles in, arrows animation, a count of how many pairs talked, per-venue settings files.

## test run

(not yet filled in: a full run was started when this note was written)
