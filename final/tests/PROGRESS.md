# progress: latent footsteps, the floor (camera + projector)

last updated: 2026-11-29. read this first, then `google-notebook.md` (the spec). this replaces the old progress note, which described test 01 (deleted).

covers `tests/04-boxes/` only. `04-embeddings/`, `05-grid/`, `06-conversation/` are the other session's work (vector embeddings, not covered here).

## working rules

- type in lowercase, except in code.
- ask before any file-system action or memory save, unless the user just asked for it.
- never run the server. the user runs `node server.js` themselves. (plain `node test.js` / `node smoke.js` are fine.)
- the user wants keyboard controls and the popup debug window. an automatic-start + separate debug page was built and rejected.

## where things stand

`tests/04-boxes/` is the current test (`build d7 compass options`). what it does:

1. you walk in and stop for 0.7 s: three options appear on the floor at the compass points around you (top, left, right), thin rectangles with upright text, one letter size everywhere.
2. a small white pointer is always just in front of your feet (perspective-corrected). walking, it follows your walk. standing still and turning, it follows your body (shoulder line seen from above).
3. the option you face thickens its outline (preview). walk toward one (movement within 30° of it, ~0.4 shoulder widths covered), or stand on it for 0.7 s: it is chosen. a bar sweeps round it, then it floods white, ripples and says SELECTED, and the next three appear when you stop again.
4. near a wall an option squeezes toward you, then swaps to the opposite side. no room at all: an arrow points to the middle.

verified: the maths (`node test.js`, 53 checks) and the browser-side logic against fakes (`node smoke.js`, 51 checks).
not yet verified on the real floor: the facing-from-shoulders estimate, the commit-by-walking thresholds, how the thin outlines look in the bright room. earlier versions (fan in front of you, select by standing) did run on the real floor and logged `select` events.

## how to run

```
cd tests/04-boxes
node server.js          # the user runs this. then open localhost:8000, drag to the projector, fullscreen
node test.js            # library maths, no browser
node smoke.js           # sketch.js in a fake browser: options, choosing, edges, perspective, shadows, debug drawing, one loop step
```

keys: `c` calibrate (clear the floor first), `b` re-scan the empty floor (also re-checks the map after fullscreen), `d` debug popup, `p` measure perspective (stand on two lit crosses), `r` reset (options, rounds, tracking), `-` `=` size, `[` `]` perspective by hand, `s` snapshots, `f` fullscreen, `v` next camera.
order that works: `f`, `c`, `p`, then walk in. `out/log.jsonl` (truncated each server start) and `out/*.png` are how to read what happened.

## hardware and measured numbers

- optoma projector + logitech C922 on the ceiling, side by side, pointing down. camera 1280x720, analysed at 192x108.
- floor is wood planks, the room is bright, lights can't be dimmed. chrome on mac can't lock the C922's exposure, so exposure is auto.
- camera is turned ~178° from the projector, not mirrored. 11.7 projector px per analysis px. calibration median error 4.4 px (stripe quantisation), registration check off by 1-2 px.
- end-to-end latency (draw to camera sees it): 225-291 ms. the projector adds only ~+25% brightness (~35-42 per channel) on this floor.
- a person: shoulder width ~33 analysis px (17% of frame width, ~385 projector px); whole footprint with arms ~56 px.
- the camera sees only about **4.4 x 2.3 shoulder widths** of floor (~1.1 x 2.2 m). this is the main limit, see recommendations.
- analysis cost ~4.5 ms per frame (max 6.7). performance is not the problem.

## the pipeline (and why each piece exists)

language: browser javascript. reload is instant, typed arrays at 192x108 are cheap, the maths lives in `lib.js` with no browser in it so node can test it.

**calibration** (`c`)
- gray-code stripes (7 bits per axis, each pattern and its inverse) give every camera pixel the projector pixel that lights it. works for any rotation/flip/tilt and when the camera sees only part of the projection. homography for perspective, plus a blurred (11x11) per-pixel residual for lens distortion.
- latency measured by a white flash; never fatal (auto exposure cancels the flash after a second, so only the first moments count).
- empty-floor scan (40 frames): ambient per pixel and its noise.
- **registration check**: five discs at known places are found by the camera and the map is corrected (scale+shift) if it is off. exists because calibrating at a non-fullscreen window size and then going fullscreen silently stretches the map. the canvas size is recorded; tracking stops if it changes.
- geometry is saved in localStorage; the empty floor is not (it must be scanned fresh, `b`).

**detection** (every camera frame)
- evidence: per pixel, relative difference from the empty floor `|f-b|/(b+40)` summed over rgb, thresholded by the pixel's own noise, after dividing out per-channel exposure drift (median of frame/floor). relative, so a gray shirt keeps the same ratio lit or unlit.
- movement: this frame vs ~200 ms ago (200 so a slow walker shifts at least a pixel).
- shadows: a shadow or patch of light scales the floor's colour evenly (equal r,g,b ratios); clothes don't. `lightingChange` throws those out of evidence and movement. weakness: brown clothes close to the floor's colour.
- slow ambient adaptation (25 s) away from people, so lamps/clouds don't accumulate.

**tracking** (`PeopleTracker` in lib.js)
- a person is a body-sized window (radius 0.8 shoulder widths) that sits on the evidence-weighted centre of mass. head, shoulders, hands, sleeves are fragments inside one window, so they can never become several people.
- a new person needs a body-sized peak of smoothed evidence AND movement in it. static leftovers never start a person.
- heading = net displacement over ~1.2 s, only if the path is straight (net/path >= 0.5) and there is real movement in the window (standing still shows 0 moving pixels, walking 400-750).
- bouncing check: lots of path with no net progress for 0.4 s flags the track unstable. its pointer is hidden. too many people appearing in 10 s hides all pointers.
- facing while standing still: the long axis of the body's shape from above is the shoulder line, facing is perpendicular. two answers (front/back), so take the one nearer the previous facing (a turn is continuous, so it never flips). walking: facing = the walk.

**our own light** (the part that cost the most time)
- the projector's light is never modelled. everything we draw is known (where and when), so the camera is told to ignore those pixels at the time it actually sees them (`latency` ago, plus a frame back for movement). pixels under an exclusion hold their last evidence, so ignoring them can't move a person.
- the options are outlines + labels (not filled) so the ignored area is a thin band and a person standing on one stays visible.
- the pointer is just ahead of the feet; it shortens (never below 0.14 of a body width) if an option is close ahead.

**perspective** (`p`)
- camera is a flat pinhole at height Hc; a person is tracked at height h. mapped = nadir + (true-nadir)/(1-k), k = h/Hc, so true = nadir + (mapped-nadir)(1-k). a person to the right appears further right, growing with distance from the point under the camera.
- k is measured, not guessed: stand on a lit cross, `k = 1 - |target-nadir| / |mapped-nadir|`, at two opposite crosses (they warn if they disagree: camera tilted/off-centre). default 0.3 if never measured. verified exactly against a simulated pinhole camera.

## decisions and why

| decision | why |
| --- | --- |
| structured-light stripes, not a dot grid | the old 3x3 dots only found 6/9 (camera sees part of the projection); stripes give a dense map and read orientation for free |
| relative (ratio) difference, not additive | additive diffs fragmented a gray-shirted person inside a lit circle once the threshold was raised there |
| window on centre of mass, not blob-per-person | thresholded blobs split one person into head/shoulder/hand tracks every time |
| births need movement | static light-model errors and leftovers were becoming people |
| do not model the projector's light; ignore what we draw | a photometric model (gain, gamma, exposure, bounce) was never accurate enough; the circle was detected as a person and the detections spawned more circles |
| hold evidence under ignored pixels | ignoring them as "no evidence" moved the person's centre of mass, which flipped the heading, which moved the arrow: a limit cycle |
| motion gate on heading | standing still has 0 moving pixels; it must not be able to change heading |
| size everything in body widths | camera height and resolution then don't matter; no metric calibration needed |
| options at fixed compass points | the user wants people to have to turn to choose |
| choose by walking toward, or standing on (reach 0.35 body widths, nearest wins) | a single tracked point is far smaller than a person and carries tens of px of error; "standing on" failed at 34 px outside an option's edge in a real log |
| options never zoom out (`LAYOUT_MIN_SCALE = 1`) | the user wants the same letter size everywhere. costs coverage: ~67% of floor positions can show options with no zoom (~76% at 0.6) on a stand-in floor; the real floor is smaller |
| thin rectangles, one font size, boxes sized to the longest label | user feedback: backgrounds too thick, pills ugly, letter sizes must match |
| keyboard + popup debug window | an automatic start with a streamed debug page was built and the user rejected it |

## mistakes worth not repeating

- **a variable shadowed in `drawDebug` threw on every frame and silently killed the animation loop** (`Cannot access 'people' before initialization`). nothing drew, `p` "did nothing". fixes: the loop reschedules itself first and catches errors; `smoke.js` runs the debug drawing and a whole loop step.
- the browser cached old scripts: the server sends `Cache-Control: no-store` and the pages use `?v=N` on script tags. the debug window's first line shows the build tag so it is obvious which code is running.
- a test passes only if it can fail: the shadow test has a control that disables shadow handling and shows the track getting dragged.
- the first time anything ran at a non-fullscreen window size the map check saw 0 of 5 spots. go fullscreen first (`f`, then `c`).
- early "feedback loops" (own light seen as people, parallax pushing circles further out, circle size growing from its own blob) all came from letting the system's output influence its input. the exclusion + held evidence + frozen sizes fix this class of bug.

## open issues / next

1. **make the floor bigger** (physical): the camera sees ~2.2 x 1.1 m, so options often can't fit and the "go to the middle" arrow shows. raising the camera and projector (or a wider lens) for ~3 x 3 m helps more than any software change.
2. camera level and straight down: the perspective formula assumes it. `p` warns if the two crosses disagree.
3. ambient light: outlines are faint at +25% brightness. dimmer room lights or a darker floor mat would help.
4. validate on the real floor: facing-from-shoulders (wide bags/outstretched arms will confuse it), commit thresholds (`COMMIT_BW`, `COMMIT_ANGLE`, `AIM_ANGLE`), `STILL_MS`, `SELECT_MS`. all are constants at the top of `sketch.js`.
5. multiple people: the tracker and layout handle several (ids, per-person options) but only one person at a time has been tested. people closer than ~0.2 m merge.
6. perspective default `k = 0.3` is a guess until `p` has been run.
7. not built: the semantic engine, rounds driven by real choices (the option words are placeholders in `CHOICES`), and the final spec's timed rounds / bridge reveal between two people. decision still pending: python+touchdesigner+osc vs staying in the browser (transformers.js). the other session is on embeddings.
8. selection flash hides the person from the camera for ~1.5 s (the whole flash area is ignored); their last position is held while it plays.

## files (`tests/04-boxes/`)

- `lib.js`: pure maths. gray code, homography (fit/invert/product), largest rectangle, components, box blur, shadows (`lightingChange`), perspective (`unproject`, `solveK`), option geometry (`boxCorners`, `boxesOverlap`, `boxDistance`, `layoutCardinal`), `PeopleTracker`.
- `sketch.js`: camera, calibration, detection, options/choosing/pointer/perspective state, drawing, debug window, keys.
- `test.js`: tests for lib.js. includes simulated people: fragmented bodies, slow walking, turning on the spot, passing each other, a pinhole camera for perspective.
- `smoke.js`: tests for sketch.js against a stubbed browser, including the real `analyse()` on a fake scene.
- `server.js`: static server + log sink (`POST /log`, `POST /snap/<name>`), no-cache.
- `index.html`, `out/` (log.jsonl and snapshots; auto-snapshots `autoN-*` when 2+ people, a bouncing track, or an error state appear).
