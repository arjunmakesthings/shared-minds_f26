// test a: a ceiling camera and a projector on the floor.
// the person gets a white circle round them, and STOP in front of them (the way they are walking).
//
// serve this folder from localhost (the camera needs it), e.g. `python3 -m http.server` inside test-a/, open it in chrome
// on your laptop screen and press f: the debug window opens on the laptop screen and this page goes fullscreen on the
// projector (chrome asks once to let the page see your displays: allow). no dragging.
// the camera must see the projected picture edge to edge: the camera picture is stretched over the whole window,
// with no calibration.
//
// keys: d debug window (opens on the laptop screen)   b scan the empty floor again   h / v flip the picture
//       n next camera   f fullscreen on the projector (and opens the debug window)
// the main window shows nothing but the circle and the word. status is in the debug window and the tab title.

(() => {
  'use strict';
  const T = window.TRACK;

  const PW = 320, PH = 180, N = PW * PH;   // the size the camera picture is worked at
  const CFG = {
    thresh: 40,          // colour distance from the empty floor that counts as "something is here"
    minBlob: 120,        // smallest blob (in pixels at 320x180) that is a person
    scanFrames: 45,      // camera frames averaged for the empty floor
    countdownMs: 3000,   // time to step out of the way before the scan
    lagFrames: 6,        // our light stays ignored this many camera frames (camera + projector delay)
    bgAlpha: 0.02,       // empty floor keeps learning slowly (lighting drifts)
    bgAlphaFg: 0.0004,   // ...and a person who stands still is absorbed even more slowly
  };

  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;

  const small = document.createElement('canvas');
  small.width = PW; small.height = PH;
  const sctx = small.getContext('2d', { willReadFrequently: true });

  let flipH = false, flipV = false;
  let phase = 'no camera';            // no camera | countdown | scanning | tracking
  let phaseSince = 0, scanCount = 0;
  const bg = new Float32Array(N * 3);
  const gain = [1, 1, 1];
  const fg = new Uint8Array(N);       // pixels that differ from the empty floor (after removing our own light)
  let ignored = new Uint8Array(N);    // pixels where we ourselves recently lit the floor
  let blobMask = new Uint8Array(N);   // the blob that is tracked
  let litHist = [];                   // the lit mask of each of the last few camera frames
  let blob = null, current = null;    // current = what we draw now (scene or null)
  let frameImg = null, lastTime = -1, fps = 0, lastFrameAt = 0;
  const tracker = T.createTracker();

  // --- camera -----------------------------------------------------------------------------

  let stream = null, cams = [], camIndex = 0;

  async function startCamera() {
    try {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      const id = cams[camIndex] && cams[camIndex].deviceId;
      stream = await navigator.mediaDevices.getUserMedia({
        video: Object.assign({ width: { ideal: 1280 }, height: { ideal: 720 } }, id ? { deviceId: { exact: id } } : {}),
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      rescan();
    } catch (err) {
      phase = 'no camera';
      status = 'camera error: ' + err.message;
    }
  }
  let status = '';

  function rescan() {
    phase = 'countdown';
    phaseSince = performance.now();
    scanCount = 0;
    bg.fill(0);
    litHist = [];
    current = null;
    blob = null;
    blobMask.fill(0);
    tracker.reset();
  }

  // --- one camera frame -------------------------------------------------------------------

  function grab() {
    sctx.save();
    sctx.translate(flipH ? PW : 0, flipV ? PH : 0);
    sctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    sctx.drawImage(video, 0, 0, PW, PH);
    sctx.restore();
    frameImg = sctx.getImageData(0, 0, PW, PH);
    return frameImg.data;
  }

  // lighting changes on the whole floor (auto exposure) must not look like a person:
  // the median of "pixel / empty floor" over the pixels that are not foreground tells how much brighter everything got
  function estimateGain(px) {
    const ratios = [[], [], []];
    for (let i = 0; i < N; i += 11) {
      if (fg[i] || ignored[i]) continue;
      for (let c = 0; c < 3; c++) {
        const b = bg[i * 3 + c];
        if (b > 20) ratios[c].push(px[i * 4 + c] / b);
      }
    }
    for (let c = 0; c < 3; c++) {
      if (ratios[c].length < 50) continue;
      ratios[c].sort((a, b) => a - b);
      const m = Math.min(2, Math.max(0.5, ratios[c][ratios[c].length >> 1]));
      gain[c] += (m - gain[c]) * 0.2;
    }
  }

  function step(px, now) {
    if (phase === 'countdown') {
      if (now - phaseSince >= CFG.countdownMs) { phase = 'scanning'; phaseSince = now; scanCount = 0; }
      return;
    }
    if (phase === 'scanning') {
      for (let i = 0; i < N; i++) {
        bg[i * 3] += px[i * 4]; bg[i * 3 + 1] += px[i * 4 + 1]; bg[i * 3 + 2] += px[i * 4 + 2];
      }
      if (++scanCount >= CFG.scanFrames) {
        for (let i = 0; i < bg.length; i++) bg[i] /= CFG.scanFrames;
        phase = 'tracking';
      }
      return;
    }

    // 1. what we lit over the last few frames is ignored (one pixel wider, for the blur at the edge)
    const union = new Uint8Array(N);
    for (const m of litHist) for (let i = 0; i < N; i++) if (m[i]) union[i] = 1;
    ignored = T.grow(union, PW, PH);

    // 2. what differs from the empty floor
    estimateGain(px);
    const t2 = CFG.thresh * CFG.thresh;
    for (let i = 0; i < N; i++) {
      const dr = px[i * 4] - bg[i * 3] * gain[0];
      const dg = px[i * 4 + 1] - bg[i * 3 + 1] * gain[1];
      const db = px[i * 4 + 2] - bg[i * 3 + 2] * gain[2];
      fg[i] = !ignored[i] && dr * dr + dg * dg + db * db > t2 ? 1 : 0;
    }

    // 3. the person = the largest blob; track it
    const cleaned = T.clean(fg, PW, PH);
    blob = T.largestBlob(cleaned, PW, PH, CFG.minBlob);
    blobMask.fill(0);
    if (blob) for (const i of blob.pix) blobMask[i] = 1;
    tracker.update(blob, now);

    // 4. the empty floor keeps learning, except where our own light is (or the old spot would look like a person later)
    for (let i = 0; i < N; i++) {
      if (ignored[i]) continue;
      const a = cleaned[i] ? CFG.bgAlphaFg : CFG.bgAlpha;
      for (let c = 0; c < 3; c++) bg[i * 3 + c] += (px[i * 4 + c] / gain[c] - bg[i * 3 + c]) * a;
    }

    // 5. what we draw next, and remember where, so the next frames ignore it
    current = T.scene(tracker.state);
    litHist.push(current ? T.litMask(current, PW, PH) : new Uint8Array(N));
    while (litHist.length > CFG.lagFrames) litHist.shift();
  }

  // --- the floor ----------------------------------------------------------------------------

  function drawScene(g, sc) {
    g.strokeStyle = '#fff';
    g.lineWidth = sc.line;
    g.beginPath();
    g.arc(sc.x, sc.y, sc.R, 0, Math.PI * 2);
    g.stroke();
    const b = sc.banner;
    if (b) {
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.angle);
      g.fillStyle = '#fff';
      g.font = 'bold ' + b.size + 'px Helvetica, Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('STOP', 0, 0);
      g.restore();
    }
  }

  function drawFloor() {
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) { canvas.width = innerWidth; canvas.height = innerHeight; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (phase !== 'tracking' || !current) return;
    ctx.setTransform(canvas.width / PW, 0, 0, canvas.height / PH, 0, 0);
    drawScene(ctx, current);
  }

  // --- debug window -----------------------------------------------------------------------

  let dbg = null;
  const dimg = document.createElement('canvas');
  dimg.width = PW; dimg.height = PH;
  const dctx = dimg.getContext('2d');

  // which screen is which (chrome's window management api; the first time it asks permission to see your displays).
  // operator screen = the laptop's own display (else the primary one); projector = any other.
  let screens = null;
  async function findScreens() {
    if (screens || !window.getScreenDetails) return screens;
    try {
      const d = await window.getScreenDetails();
      screens = d.screens;
      d.addEventListener('screenschange', () => { screens = d.screens; });
    } catch (err) {
      status = 'could not read the screens (allow "window management"): ' + err.message;
    }
    return screens;
  }
  const operatorScreen = () => screens && (screens.find((s) => s.isInternal) || screens.find((s) => s.isPrimary) || screens[0]);
  const projectorScreen = () => { const o = operatorScreen(); return (screens && screens.find((s) => s !== o)) || null; };

  function toggleDebug() {
    if (dbg && !dbg.win.closed) { dbg.win.close(); dbg = null; return; }
    const o = operatorScreen();   // open on the operator screen, not wherever the main window (the projector) is
    const w = o ? Math.min(1100, o.availWidth - 40) : 1100, h = o ? Math.min(640, o.availHeight - 40) : 640;
    const where = o ? ',left=' + (o.availLeft + 20) + ',top=' + (o.availTop + 20) : '';
    const win = window.open('', 'test-a-debug', 'width=' + w + ',height=' + h + where);
    if (!win) { status = 'popup blocked: allow popups for this page, then press d again'; return; }
    win.document.title = 'test a debug';
    win.document.body.innerHTML = '';
    win.document.body.style.cssText = 'margin:0;background:#111;overflow:hidden';
    const cv = win.document.createElement('canvas');
    win.document.body.appendChild(cv);
    win.addEventListener('keydown', onKey);
    dbg = { win, cv, g: cv.getContext('2d') };
  }

  // the camera picture, with: red = differs from the empty floor, blue = ignored (our own light), green = the blob we track
  function paintDebugImage() {
    if (!frameImg) return;
    const out = dctx.createImageData(PW, PH), o = out.data, px = frameImg.data;
    const tracking = phase === 'tracking';
    for (let i = 0; i < N; i++) {
      let r = px[i * 4] * 0.55, g = px[i * 4 + 1] * 0.55, b = px[i * 4 + 2] * 0.55;
      if (tracking) {
        if (blobMask[i]) { r = 40; g = 230; b = 90; }
        else if (ignored[i]) { r = r * 0.4; g = g * 0.4 + 30; b = b * 0.4 + 150; }
        else if (fg[i]) { r = 230; g = 50; b = 50; }
      }
      o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = 255;
    }
    dctx.putImageData(out, 0, 0);
  }

  function arrow(g, x0, y0, x1, y1, head) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    g.beginPath();
    g.moveTo(x0, y0); g.lineTo(x1, y1);
    g.moveTo(x1, y1); g.lineTo(x1 - head * Math.cos(a - 0.4), y1 - head * Math.sin(a - 0.4));
    g.moveTo(x1, y1); g.lineTo(x1 - head * Math.cos(a + 0.4), y1 - head * Math.sin(a + 0.4));
    g.stroke();
  }

  function drawDebug() {
    if (!dbg) return;
    if (dbg.win.closed) { dbg = null; return; }
    const cw = dbg.win.innerWidth, ch = dbg.win.innerHeight, g = dbg.g;
    if (dbg.cv.width !== cw || dbg.cv.height !== ch) { dbg.cv.width = cw; dbg.cv.height = ch; }
    g.fillStyle = '#111';
    g.fillRect(0, 0, cw, ch);
    g.font = '12px monospace';
    g.textBaseline = 'top';

    const k = Math.max(1, Math.min((cw * 0.66) / PW, (ch - 40) / PH)), ox = 10, oy = 26;
    g.fillStyle = '#9cf';
    g.fillText('camera.  red = differs from empty floor   blue = ignored (our own light)   green = the blob we track', ox, 6);
    g.imageSmoothingEnabled = false;
    g.drawImage(dimg, ox, oy, PW * k, PH * k);
    g.strokeStyle = '#555';
    g.strokeRect(ox, oy, PW * k, PH * k);

    const s = tracker.state, X = (x) => ox + x * k, Y = (y) => oy + y * k;
    if (phase === 'tracking' && s.pos) {
      if (current) {   // what the projector is drawing, as outlines
        g.strokeStyle = 'rgba(255,255,255,0.7)';
        g.lineWidth = 1;
        g.beginPath();
        g.arc(X(current.x), Y(current.y), current.R * k, 0, Math.PI * 2);
        g.stroke();
        const b = current.banner;
        if (b) {
          g.save();
          g.translate(X(b.x), Y(b.y));
          g.rotate(b.angle);
          g.strokeRect(-b.halfW * k, -b.halfH * k, 2 * b.halfW * k, 2 * b.halfH * k);
          g.fillStyle = 'rgba(255,255,255,0.7)';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText('STOP', 0, 0);
          g.restore();
          g.textAlign = 'left';
          g.textBaseline = 'top';
        }
      }
      g.strokeStyle = 'rgba(0,255,255,0.5)';   // where it has been, the last half second
      g.lineWidth = 1;
      g.beginPath();
      s.hist.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
      g.stroke();
      if (s.disp && s.hist.length > 1) {   // the movement over that half second (what direction is measured from)
        g.strokeStyle = '#0ff';
        g.lineWidth = 2;
        arrow(g, X(s.hist[0].x), Y(s.hist[0].y), X(s.pos.x), Y(s.pos.y), 6);
      }
      if (blob) {   // the raw centre of the blob, and the smoothed position
        g.fillStyle = '#fff';
        g.fillRect(X(blob.cx) - 2, Y(blob.cy) - 2, 4, 4);
      }
      g.fillStyle = '#0f0';
      g.beginPath();
      g.arc(X(s.pos.x), Y(s.pos.y), 3, 0, Math.PI * 2);
      g.fill();
      if (s.heading) {   // the direction we assume: solid while walking, dashed while held (standing still)
        g.strokeStyle = '#fd0';
        g.lineWidth = 3;
        g.setLineDash(s.moving ? [] : [6, 5]);
        const len = Math.max(current ? current.R * 1.7 : 0, 20);
        arrow(g, X(s.pos.x), Y(s.pos.y), X(s.pos.x + s.heading.x * len), Y(s.pos.y + s.heading.y * len), 10);
        g.setLineDash([]);
      }
    }

    const tx = ox + PW * k + 18;
    const deg = s.heading ? Math.round((Math.atan2(s.heading.y, s.heading.x) * 180) / Math.PI) : null;
    const lines = [
      ['phase', phase + (phase === 'countdown' ? '  (step out of view: ' + Math.max(0, Math.ceil((CFG.countdownMs - (performance.now() - phaseSince)) / 1000)) + ' s)' : '') + (phase === 'scanning' ? '  ' + scanCount + '/' + CFG.scanFrames : '')],
      ['fps (camera)', fps.toFixed(0)],
      ['blob', blob ? blob.area + ' px' : 'none'],
      ['body radius r0', s.r0 ? s.r0.toFixed(1) + ' px' : '-'],
      ['position', s.pos ? s.pos.x.toFixed(1) + ', ' + s.pos.y.toFixed(1) : '-'],
      ['moved in 0.5 s', s.disp ? Math.hypot(s.disp.x, s.disp.y).toFixed(1) + ' px  (walking needs ' + (0.8 * s.r0).toFixed(1) + ')' : '-'],
      ['speed', s.pos ? s.speed.toFixed(2) + ' body radii/s' : '-'],
      ['moving', s.pos ? (s.moving ? 'yes' : 'no (direction held)') : '-'],
      ['direction we assume', s.heading ? '(' + s.heading.x.toFixed(2) + ', ' + s.heading.y.toFixed(2) + ')  ' + deg + ' deg' : 'none yet (needs a walk)'],
      ['exposure gain', gain.map((x) => x.toFixed(2)).join(' / ')],
      ['flip h / v', (flipH ? 'on' : 'off') + ' / ' + (flipV ? 'on' : 'off')],
    ];
    g.textBaseline = 'top';
    lines.forEach(([a, b], i) => {
      g.fillStyle = '#789';
      g.fillText(a, tx, 26 + i * 34);
      g.fillStyle = '#eee';
      g.fillText(b, tx, 26 + i * 34 + 14);
    });
    g.fillStyle = '#789';
    g.fillText('keys (click the main window first): b rescan  h v flip  n next camera  f fullscreen', ox, oy + PH * k + 10);
    if (status) { g.fillStyle = '#fa5'; g.fillText(status, ox, oy + PH * k + 28); }
  }

  // --- loop and keys -------------------------------------------------------------------------

  function loop(now) {
    requestAnimationFrame(loop);
    if (video.readyState >= 2 && video.currentTime !== lastTime) {   // a new camera frame
      lastTime = video.currentTime;
      if (lastFrameAt) fps += (1000 / (now - lastFrameAt) - fps) * 0.1;
      lastFrameAt = now;
      step(grab(), now);
      if (dbg) paintDebugImage();
    }
    drawFloor();
    drawDebug();
    document.title = 'test a: ' + phase + (tracker.state.pos ? (tracker.state.moving ? ', walking' : ', still') : '') + (status ? ' | ' + status : '');
  }

  // f: debug window onto the operator screen first, then this page fullscreen on the projector
  async function toggleFullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    await findScreens();
    if (!dbg) toggleDebug();
    const p = projectorScreen();
    try {
      await document.documentElement.requestFullscreen(p ? { screen: p } : undefined);
    } catch (err) {
      status = 'fullscreen failed: ' + err.message + ' (press f again)';
    }
  }

  async function onKey(ev) {
    if (!screens) findScreens();   // the first key press asks for permission to see the displays
    if (ev.key === 'd') { await findScreens(); toggleDebug(); }
    else if (ev.key === 'b') rescan();
    else if (ev.key === 'h') { flipH = !flipH; rescan(); }
    else if (ev.key === 'v') { flipV = !flipV; rescan(); }
    else if (ev.key === 'n') { if (cams.length) { camIndex = (camIndex + 1) % cams.length; startCamera(); } }
    else if (ev.key === 'f') toggleFullscreen();
  }
  addEventListener('keydown', onKey);

  startCamera();
  requestAnimationFrame(loop);
})();
