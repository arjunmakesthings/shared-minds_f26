// the camera and the debug view. everything that thinks is in controller.js (tested against a simulated room, see test.js);
// this file only connects it to the real camera and the real screen.
//
//   index.html (this)  on your own screen: camera + debug view
//   floor.html         on the projector: draws what this page tells it to
// they talk through a BroadcastChannel (same browser, same localhost). nothing to set: no flips, no thresholds.
// the controller finds out by itself how the camera is turned, where the projector is and how long its light takes
// to reach the camera. keys (only if you need them): c calibrate again, n next camera.
// testing without a crowd: 1 2 3 add that many pretend people (they walk along the arrows, or drag them with the mouse
// in this window), 0 removes them, o: pretend people stop / start obeying arrows, s: save a snapshot.

(() => {
  'use strict';
  const CAM_W = 640, CAM_H = 360;   // the camera picture is worked at this size (stretching is fine: calibration absorbs it)

  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const chan = new BroadcastChannel('circle');
  const ctrl = window.CONTROLLER.createController();
  const S = ctrl.S;

  chan.onmessage = (e) => {
    const d = e.data;
    if (d && d.type === 'floor-alive') ctrl.floorInfo({ w: d.w, h: d.h }, performance.now());
  };

  // --- camera -----------------------------------------------------------------------------------

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const grabCanvas = document.createElement('canvas');
  grabCanvas.width = CAM_W; grabCanvas.height = CAM_H;
  const gctx = grabCanvas.getContext('2d', { willReadFrequently: true });
  let stream = null, cams = [], camIndex = 0, camError = '', frames = 0, seenCal = 0, errorStreak = 0;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // --- camera exposure ------------------------------------------------------------------------------
  // the projected light has to stand out from the room light. while the projector is black, the camera picture is brought to a
  // target brightness (settings.md: "camera brightness"), then held there, so the camera's own auto exposure cannot swing when
  // we light the floor. a browser can only use what the camera offers: exposure time, else exposure compensation, else brightness.
  addEventListener('error', (e) => log({ event: 'error', message: e.message, where: (e.filename || '') + ':' + e.lineno }));
  addEventListener('unhandledrejection', (e) => log({ event: 'error', message: 'unhandled: ' + String(e.reason && e.reason.message || e.reason) }));
  const exp = { track: null, caps: null, kind: 'none', cur: null, active: false, lastAt: 0, ok: 0, steps: 0, lowered: 0, offset: 1, note: '', mean: 0 };

  function initExposure() {
    exp.track = stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
    exp.kind = 'none'; exp.note = ''; exp.offset = 1; exp.lowered = 0;
    if (!exp.track || !exp.track.getCapabilities) { exp.note = 'this browser cannot control the camera exposure'; return; }
    const caps = (exp.caps = exp.track.getCapabilities()), st = exp.track.getSettings ? exp.track.getSettings() : {};
    if (caps.exposureTime && caps.exposureMode && caps.exposureMode.includes('manual')) { exp.kind = 'time'; exp.cur = st.exposureTime || (caps.exposureTime.min + caps.exposureTime.max) / 4; }
    else if (caps.exposureCompensation) { exp.kind = 'comp'; exp.cur = st.exposureCompensation || 0; }
    else if (caps.brightness) { exp.kind = 'brightness'; exp.cur = st.brightness || (caps.brightness.min + caps.brightness.max) / 2; }
    else exp.note = 'this camera offers no exposure control to the browser: dim the room lights, or set the exposure in the camera\'s own app';
    restartExposure();
  }

  function restartExposure() {
    if (exp.kind === 'none') return;
    exp.active = true; exp.ok = 0; exp.steps = 0;
    S.holdSettle = true;   // the controller waits for the picture to settle before it calibrates
  }

  function applyExposure(v) {
    const adv = exp.kind === 'time' ? { exposureMode: 'manual', exposureTime: v } : exp.kind === 'comp' ? { exposureCompensation: v } : { brightness: v };
    exp.track.applyConstraints({ advanced: [adv] }).catch((e) => { exp.note = 'the camera refused the exposure setting: ' + e.message; exp.kind = 'none'; exp.active = false; S.holdSettle = false; });
  }

  function exposureStep(mean, now) {
    exp.mean = mean;
    if (!exp.active || S.phase !== 'settling' || now - exp.lastAt < 500) return;   // (only while the projector is black)
    exp.lastAt = now;
    const target = Math.max(30, ctrl.getSettings().brightness * exp.offset), r = target / Math.max(1, mean);
    if (Math.abs(r - 1) < 0.1) { if (++exp.ok >= 3) { exp.active = false; S.holdSettle = false; } return; }
    exp.ok = 0;
    if (++exp.steps > 16) { exp.active = false; S.holdSettle = false; exp.note = 'the exposure did not settle on the target (' + Math.round(mean) + ' against ' + Math.round(target) + ')'; return; }
    const c = exp.caps;
    let v;
    if (exp.kind === 'time') v = clamp(exp.cur * clamp(r, 0.6, 1.6), c.exposureTime.min, c.exposureTime.max);
    else {
      const key = exp.kind === 'comp' ? 'exposureCompensation' : 'brightness', step = Math.max(c[key].step || 0, (c[key].max - c[key].min) / 24);
      v = clamp(exp.cur + (r < 1 ? -step : step), c[key].min, c[key].max);
    }
    exp.cur = v;
    applyExposure(v);
  }

  function changeExposure(factor, why) {   // darker (< 1) or brighter (> 1), then calibrate again
    if (exp.kind === 'none') { exp.note = exp.note || 'no exposure control on this camera'; return false; }
    exp.offset *= factor;
    restartExposure();
    ctrl.recalibrate(performance.now(), why);
    return true;
  }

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
      camError = '';
      initExposure();
      ctrl.recalibrate(performance.now(), 'camera changed');
    } catch (err) {
      camError = 'camera error: ' + err.message;
    }
  }

  function onCameraFrame() {
    gctx.drawImage(video, 0, 0, CAM_W, CAM_H);
    const img = gctx.getImageData(0, 0, CAM_W, CAM_H);
    const t = performance.now();
    frames++;
    let sum = 0, cnt = 0;
    for (let i = 0; i < img.data.length; i += 52) { sum += img.data[i] + img.data[i + 1] + img.data[i + 2]; cnt++; }
    try {
      ctrl.onFrame({ data: img.data, w: CAM_W, h: CAM_H }, t);
      errorStreak = 0;
    } catch (err) {   // whatever went wrong: show nothing, forget everything, and write down what happened
      S.scene = { FW: S.FW, FH: S.FH, shapes: [], gfont: null };
      try { ctrl.tracker.reset(); ctrl.game.reset(); S.lit = []; } catch (e2) { /* ignore */ }
      errorStreak++;
      if (errorStreak <= 3 || errorStreak % 100 === 0) { log({ event: 'error', message: String(err && err.message), stack: String(err && err.stack).slice(0, 900), phase: S.phase, streak: errorStreak }); }
      if (errorStreak === 1) snapshot('error');
      if (errorStreak === 30) ctrl.recalibrate(t, 'repeated errors: calibrating again');   // 1 s of errors in a row: start over
    }
    if (S.calibrations !== seenCal) { seenCal = S.calibrations; restartExposure(); }   // every new calibration re-checks the exposure first
    exposureStep(sum / (3 * cnt), t);
    if (S.needExposure === 'lower') {   // calibration could not see the dots: darken the camera a notch (up to 3 times) and try again
      S.needExposure = null;
      if (exp.lowered < 3 && exp.kind !== 'none') { exp.lowered++; changeExposure(0.75, 'the dots were too faint: camera exposure lowered, calibrating again'); }
    }
    chan.postMessage({ type: 'scene', scene: S.scene });   // tell the projector what to draw: every frame, so it never goes stale
    rawImage = img;
  }

  function pump() {   // one call per new camera picture
    if (video.requestVideoFrameCallback) {
      const cb = () => { if (video.readyState >= 2) onCameraFrame(); video.requestVideoFrameCallback(cb); };
      video.requestVideoFrameCallback(cb);
    } else {
      let last = -1;
      const tick = () => { requestAnimationFrame(tick); if (video.readyState >= 2 && video.currentTime !== last) { last = video.currentTime; onCameraFrame(); } };
      tick();
    }
  }

  // --- debug view -------------------------------------------------------------------------------------

  let rawImage = null;
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = CAM_W; rawCanvas.height = CAM_H;
  const floorCanvas = document.createElement('canvas');
  const COLORS = ['#3ddc84', '#ffb020', '#4aa3ff', '#ff5fa2', '#b388ff', '#2dd4d4'];
  const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const colorOf = (id) => COLORS[(id - 1) % COLORS.length];

  // the floor as the projector draws it, made from the camera: dimmed; blue = ignored (our own light), dark red = differs but
  // is not a person, coloured = the blob of person #id
  function paintFloor() {
    const { FW, FH } = S, n = FW * FH;
    if (floorCanvas.width !== FW || floorCanvas.height !== FH) { floorCanvas.width = FW; floorCanvas.height = FH; }
    const g = floorCanvas.getContext('2d'), out = g.createImageData(FW, FH), o = out.data;
    for (let i = 0; i < n; i++) {
      let r = 0, gg = 0, b = 0;
      if (S.lut.valid[i]) {
        r = S.img[i * 3] * 0.55; gg = S.img[i * 3 + 1] * 0.55; b = S.img[i * 3 + 2] * 0.55;
        const lab = S.labels[i];
        if (lab) { const c = rgb(colorOf(S.compTrack[lab] || 1)); const tr = S.compTrack[lab] ? 0.65 : 0.3; r = r * (1 - tr) + c[0] * tr; gg = gg * (1 - tr) + c[1] * tr; b = b * (1 - tr) + c[2] * tr; }
        else if (S.ignore[i]) { r *= 0.4; gg = gg * 0.4 + 30; b = b * 0.4 + 140; }
        else if (S.weak[i]) { r = r * 0.5 + 90; gg *= 0.5; b *= 0.5; }
      } else { r = gg = b = 24; }
      o[i * 4] = r; o[i * 4 + 1] = gg; o[i * 4 + 2] = b; o[i * 4 + 3] = 255;
    }
    g.putImageData(out, 0, 0);
  }

  function arrow(g, x0, y0, x1, y1, head) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    g.beginPath();
    g.moveTo(x0, y0); g.lineTo(x1, y1);
    g.moveTo(x1, y1); g.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
    g.moveTo(x1, y1); g.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45));
    g.stroke();
  }

  function drawRaw(g, x, y, w, h) {   // the camera picture, with the projector's footprint (the quadrilateral the projector covers)
    if (!rawImage) return;
    rawCanvas.getContext('2d').putImageData(rawImage, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(rawCanvas, x, y, w, h);
    g.strokeStyle = '#555';
    g.strokeRect(x, y, w, h);
    const k = w / CAM_W;
    if (S.hfc) {
      const P = [[0, 0], [S.FW, 0], [S.FW, S.FH], [0, S.FH]].map(([fx, fy]) => window.GEOM.apply(S.hfc, fx, fy));
      g.strokeStyle = '#0ff';
      g.lineWidth = 2;
      g.beginPath();
      P.forEach((p, i) => (i ? g.lineTo(x + p[0] * k, y + p[1] * k) : g.moveTo(x + p[0] * k, y + p[1] * k)));
      g.closePath();
      g.stroke();
      g.fillStyle = '#0ff';
      g.fillText('projector', x + P[0][0] * k + 4, y + P[0][1] * k + 4);
    }
    for (const d of S.dots) {   // calibration dots found in the camera (green) or missed (red, at the expected spot if known)
      if (d.ok) {
        g.strokeStyle = d.inlier === false ? '#f55' : '#3f3';
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x + d.cx * k - 6, y + d.cy * k); g.lineTo(x + d.cx * k + 6, y + d.cy * k);
        g.moveTo(x + d.cx * k, y + d.cy * k - 6); g.lineTo(x + d.cx * k, y + d.cy * k + 6);
        g.stroke();
      }
    }
  }

  let view = null;   // where the floor picture is on this window (for the mouse)

  function drawShapes(g, shapes, X, Y, k) {   // the projected shapes, as the floor page draws them
    for (const s of shapes) {
      g.globalAlpha = s.a === undefined ? 1 : Math.max(0, Math.min(1, s.a));
      g.strokeStyle = g.fillStyle = '#fff';
      g.lineCap = 'round';
      if (s.k === 'ring') { g.lineWidth = Math.max(1.5, s.w * k); g.beginPath(); g.arc(X(s.x), Y(s.y), s.r * k, 0, Math.PI * 2); g.stroke(); }
      else if (s.k === 'line') { g.lineWidth = Math.max(1.5, s.w * k); g.beginPath(); g.moveTo(X(s.x1), Y(s.y1)); g.lineTo(X(s.x2), Y(s.y2)); g.stroke(); }
      else if (s.k === 'arrow') { g.lineWidth = Math.max(2, s.w * k); arrow(g, X(s.x1), Y(s.y1), X(s.x2), Y(s.y2), s.head * k); }
      else if (s.k === 'frame') { g.lineWidth = Math.max(1.5, s.w * k); g.strokeRect(X(s.inset), Y(s.inset), (S.FW - 2 * s.inset) * k, (S.FH - 2 * s.inset) * k); }
      else if (s.k === 'text') {
        g.strokeStyle = 'rgba(255,255,255,0.25)';
        g.lineWidth = 1;
        g.strokeRect(X(s.x - s.hw), Y(s.y - s.hh), 2 * s.hw * k, 2 * s.hh * k);
        g.fillStyle = '#fff';
        g.font = (s.weight || 'bold') + ' ' + Math.max(8, s.size * k) + 'px ' + (s.font || 'Helvetica, Arial, sans-serif');
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        s.lines.forEach((l, i) => g.fillText(l, X(s.x), Y(s.y) + (i - (s.lines.length - 1) / 2) * 1.2 * s.size * k));
        g.font = '13px monospace';
        g.textAlign = 'left';
        g.textBaseline = 'top';
      }
    }
    g.globalAlpha = 1;
  }

  function draw() {
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) { canvas.width = innerWidth; canvas.height = innerHeight; }
    const g = ctx, cw = canvas.width, ch = canvas.height, side = Math.min(380, cw * 0.32);
    g.fillStyle = '#111';
    g.fillRect(0, 0, cw, ch);
    g.font = '13px monospace';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    const areaW = cw - side - 30, areaH = ch - 50, ox = 10, oy = 28;

    if (S.phase === 'tracking' && S.img) {
      paintFloor();
      const k = Math.min(areaW / S.FW, areaH / S.FH), X = (x) => ox + x * k, Y = (y) => oy + y * k;
      g.fillStyle = '#9cf';
      g.fillText('floor, in projector coordinates.  blue = ignored (our own light)   dark red = differs, not a person   colour = a tracked person', ox, 8);
      g.imageSmoothingEnabled = false;
      g.drawImage(floorCanvas, ox, oy, S.FW * k, S.FH * k);
      g.strokeStyle = '#555';
      g.lineWidth = 1;
      g.strokeRect(ox, oy, S.FW * k, S.FH * k);

      for (const tr of ctrl.tracker.tracks) {
        const col = colorOf(tr.id);
        g.lineWidth = 1;
        g.strokeStyle = col + '99';   // trail
        g.beginPath();
        tr.hist.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y))));
        g.stroke();
        if (tr.confirmed && tr.ring) {   // where this person's circle would go (it is only projected when the game shows one)
          g.strokeStyle = 'rgba(255,255,255,0.35)';
          g.lineWidth = 1;
          g.setLineDash([4, 4]);
          g.beginPath();
          g.arc(X(tr.ring.x), Y(tr.ring.y), tr.ring.r * k, 0, Math.PI * 2);
          g.stroke();
          g.setLineDash([]);
        } else {
          g.strokeStyle = col;
          g.setLineDash([3, 4]);
          g.beginPath();
          g.arc(X(tr.x), Y(tr.y), Math.max(tr.r0, 4) * k * 1.4, 0, Math.PI * 2);
          g.stroke();
          g.setLineDash([]);
        }
        // movement over the last 0.4 s, as measured (cyan): speed and direction of the person
        if (tr.speed > 0.05) {
          g.strokeStyle = '#0ff';
          g.lineWidth = 2;
          arrow(g, X(tr.x), Y(tr.y), X(tr.x + tr.vx * 0.6), Y(tr.y + tr.vy * 0.6), 8);
        }
        // the direction we assume (yellow): solid while walking, dashed while held (standing still)
        if (tr.heading !== null) {
          const len = Math.max(30, 1.8 * (tr.ring ? tr.ring.r : 2 * tr.r0));
          g.strokeStyle = '#fd0';
          g.lineWidth = 3;
          g.setLineDash(tr.moving ? [] : [7, 5]);
          arrow(g, X(tr.x), Y(tr.y), X(tr.x + Math.cos(tr.heading) * len), Y(tr.y + Math.sin(tr.heading) * len), 12);
          g.setLineDash([]);
        }
        g.fillStyle = col;
        g.beginPath();
        g.arc(X(tr.x), Y(tr.y), 4, 0, Math.PI * 2);
        g.fill();
        const deg = tr.heading === null ? null : Math.round((tr.heading * 180) / Math.PI);
        g.fillStyle = '#fff';
        g.fillText('#' + tr.id + (tr.confirmed ? '' : ' (checking)') + '  ' + (tr.moving ? 'walking' : 'still') + (deg === null ? '  no direction yet' : '  direction ' + deg + ' deg'), X(tr.x) + 8, Y(tr.y) - 18 - (tr.ring ? tr.ring.r * k : 0));
      }
      // what is being projected right now (white), and the pretend people (pink)
      view = { ox, oy, k };
      drawShapes(g, S.scene.shapes, X, Y, k);
      for (const f of S.fakes) {
        g.strokeStyle = '#f6c';
        g.lineWidth = 2;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.arc(X(f.x), Y(f.y), f.r * k * 0.6, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = '#f6c';
        g.fillText('pretend person', X(f.x) - 40, Y(f.y) - 6);
      }
    } else {
      g.fillStyle = '#9cf';
      g.fillText('camera (' + S.phase + ')', ox, 8);
      const k = Math.min(areaW / CAM_W, areaH / CAM_H);
      drawRaw(g, ox, oy, CAM_W * k, CAM_H * k);
    }

    // sidebar
    const sx = cw - side - 10;
    let y = 8;
    const line = (txt, col) => { g.fillStyle = col || '#ddd'; g.fillText(txt, sx, y); y += 17; };
    const wrap = (txt, col) => { const max = Math.floor(side / 8); for (let i = 0; i < txt.length; i += max) line(txt.slice(i, i + max), col); };
    line('STATE: ' + S.phase.toUpperCase(), S.phase === 'tracking' ? '#6f6' : S.phase === 'failed' ? '#f66' : '#fd0');
    if (S.msg) wrap(S.msg, '#fa5');
    if (camError) wrap(camError, '#f66');
    if (!S.floor.connected) wrap('floor page not open: open floor.html (the open.sh script does it) and put it on the projector', '#fa5');
    y += 6;
    line('calibration (automatic)', '#789');
    const steps = [['settle', S.steps.settle], ['delay', S.steps.delay], ['locate', S.steps.locate], ['scan', S.steps.scan]];
    for (const [, v] of steps) if (v) wrap('ok ' + v, '#6c6'); else wrap('..', '#666');
    if (S.phase === 'locating' && S.dp) wrap('dots ' + S.dp.i + '/' + S.dp.pts.length, '#fd0');
    if (S.phase === 'scanning' && S.bg) wrap('scanning ' + S.bg.count + '/' + S.cfg.scanFrames + ' (keep out of the picture)', '#fd0');
    y += 6;
    line('projector window ' + S.floor.w + 'x' + S.floor.h + '  floor ' + S.FW + 'x' + S.FH, '#789');
    line('camera ' + S.fps.toFixed(0) + ' fps   brightness gain ' + S.gain.map((v) => v.toFixed(2)).join('/'), '#789');
    line('exposure: ' + (exp.kind === 'none' ? 'no control' : exp.kind + ' ' + (exp.cur || 0).toFixed(1) + (exp.active ? ' (adjusting)' : ' (held)')) + '   picture ' + exp.mean.toFixed(0) + ' / target ' + (ctrl.getSettings().brightness * exp.offset).toFixed(0), '#789');
    if (exp.note) wrap(exp.note, '#fa5');
    line('settings.md: ' + (settingsInfo.ok ? settingsInfo.n + ' values read' : 'not found, using defaults'), settingsInfo.ok ? '#789' : '#fa5');
    const gfs = ctrl.getSettings().googleFont;
    if (gfs) { const st = window.FONTS.status({ name: gfs, weight: /^\d+$/.test(ctrl.getSettings().fontWeight) ? +ctrl.getSettings().fontWeight : /bold/i.test(ctrl.getSettings().fontWeight) ? 700 : 400 }); wrap('google font "' + gfs + '": ' + st + (st === 'failed' ? ' (no internet, or no such family: using "' + ctrl.getSettings().font + '")' : ''), st === 'ready' ? '#789' : '#fa5'); }
    if (settingsInfo.unknown.length) wrap('not understood in settings.md: ' + settingsInfo.unknown.join(', '), '#fa5');
    if (S.phase === 'tracking') line('differs from empty floor: ' + (100 * S.fgFrac).toFixed(1) + '%', '#789');
    y += 6;
    line('people', '#789');
    if (S.phase === 'tracking') {
      if (!ctrl.tracker.tracks.length) line('nobody', '#666');
      for (const tr of ctrl.tracker.tracks) {
        const deg = tr.heading === null ? '-' : Math.round((tr.heading * 180) / Math.PI) + ' deg';
        line('#' + tr.id + (tr.confirmed ? '' : ' checking'), colorOf(tr.id));
        line('  at ' + tr.x.toFixed(0) + ',' + tr.y.toFixed(0) + '  body radius ' + tr.r0.toFixed(1), '#ccc');
        line('  speed ' + tr.speed.toFixed(1) + ' radii/s  ' + (tr.moving ? 'WALKING' : 'still ' + Math.round((tr.staticMs || 0) / 1000) + ' s') + '  contrast ' + (tr.contrast === undefined ? '-' : Math.round(tr.contrast)), '#ccc');
        line('  direction ' + deg + '  velocity (' + (tr.vx).toFixed(0) + ',' + (tr.vy).toFixed(0) + ') px/s', '#ccc');
      }
    }
    if (S.phase === 'tracking') {
      y += 6;
      const gi = S.gameInfo || {};
      line('game: ' + (gi.state || 'idle').toUpperCase() + '  (' + S.people.length + ' people' + (S.fakes.length ? ', ' + S.fakes.length + ' pretend' : '') + ')', gi.state === 'question' ? '#6f6' : '#fd0');
      if (gi.state === 'idle') wrap(S.people.length === 1 ? 'one person: showing nothing' : 'waiting for two or more', '#666');
      if (gi.state === 'gather') { wrap('"' + gi.q + '"', '#ccc'); wrap(gi.fit ? 'there is room for the text' : 'no room for the text yet', gi.fit ? '#6c6' : '#fa5'); if (gi.bad && gi.bad.length) wrap('too close: ' + gi.bad.join(', ') + ' (arrows)', '#fa5'); }
      if (gi.state === 'question') { wrap('"' + gi.q + '"', '#fff'); wrap(Math.ceil(gi.remainingMs / 1000) + ' s left', '#ccc'); }
      if (gi.state === 'done') wrap('floor stays blank until everybody has left for 3 s', '#999');
      wrap('questions: ' + window.QUESTIONS.QUESTIONS.length + (questionsFound ? ' from questions.md' : ' (built-in; questions.md not found)'), '#789');
      if (S.refArea) wrap('one person is about ' + Math.round(S.refArea) + ' px (bigger blobs are split)', '#789');
    }
    // the camera, small, with the projector's footprint: lets you see the alignment at a glance
    if (S.phase === 'tracking' && rawImage) {
      const w = side, h = (side * CAM_H) / CAM_W, yy = ch - h - 24;
      g.fillStyle = '#789';
      g.fillText('camera + projector footprint (cyan)', sx, yy - 18);
      drawRaw(g, sx, yy, w, h);
    }
    g.fillStyle = '#566';
    g.textAlign = 'left';
    g.fillText('keys: 1 2 3 pretend people  0 none  o obey arrows ' + (S.obey ? '(on)' : '(off)') + '  drag pink circles  [ ] camera darker / brighter  r reread settings.md  c calibrate again  n next camera  s snapshot', 10, ch - 18);
  }

  // --- what this page records about itself (server.js saves it in out/, so what happened on the real floor can be looked at) ---

  let snapCount = 0, lastSnapAt = -1e9, lastLogAt = 0, lastPhase = '', seenPerson = false;
  const post = (url, body) => { fetch(url, { method: 'POST', body }).catch(() => {}); };
  const log = (o) => post('/log', JSON.stringify(Object.assign({ t: Math.round(performance.now()) }, o)));
  function snapshot(reason) {   // the whole debug view as a picture: out/<reason>-<n>.png
    if (snapCount >= 40) return;
    snapCount++;
    lastSnapAt = performance.now();
    draw();
    post('/snap/' + reason + '-' + String(snapCount).padStart(2, '0'), canvas.toDataURL('image/png'));
    log({ event: 'snapshot', reason, n: snapCount });
  }
  function report(now) {
    while (S.events.length) { const e = S.events.shift(); log(e); if (e.event === 'storm') snapshot('blob-storm'); }
    const tracks = ctrl.tracker.tracks, confirmed = tracks.filter((t) => t.confirmed).length;
    if (S.phase !== lastPhase) {
      lastPhase = S.phase;
      log({ event: 'phase', phase: S.phase, msg: S.msg, steps: S.steps, calErr: S.calErr, lag: S.lag, lagTol: S.lagTol, coverage: S.coverage, inliers: S.inliers, floor: [S.floor.w, S.floor.h], FW: S.FW, FH: S.FH });
      if (S.phase === 'tracking' || S.phase === 'failed') setTimeout(() => snapshot(S.phase === 'tracking' ? 'calibrated' : 'failed'), 600);
    }
    if (S.phase !== 'tracking') return;
    if (confirmed && !seenPerson) { seenPerson = true; setTimeout(() => snapshot('first-person'), 500); }
    if (confirmed >= 2 && now - lastSnapAt > 4000) snapshot('several-people');
    if (tracks.length && now - lastLogAt > 700) {
      lastLogAt = now;
      log({ event: 'tracks', fg: +(100 * S.fgFrac).toFixed(1), blobs: (S.comps || []).length, gain: S.gain.map((v) => +v.toFixed(2)),
        tracks: tracks.map((t) => ({ id: t.id, ok: t.confirmed, x: +t.x.toFixed(0), y: +t.y.toFixed(0), r0: +t.r0.toFixed(1), ext: +t.ext.toFixed(1), speed: +t.speed.toFixed(1), c: t.contrast === undefined ? null : Math.round(t.contrast), still: Math.round((t.staticMs || 0) / 1000), moving: t.moving, dir: t.heading === null ? null : Math.round((t.heading * 180) / Math.PI) })) });
    }
  }

  function loop() {
    requestAnimationFrame(loop);
    draw();
    report(performance.now());
    document.title = 'circle: ' + S.phase + (ctrl.tracker.tracks.some((t) => t.confirmed) ? ' - person' : '');
  }

  addEventListener('keydown', (ev) => {
    if (ev.key === 'c') { seenPerson = false; ctrl.recalibrate(performance.now(), 'calibrating again'); }
    else if (ev.key === 's') snapshot('manual');
    else if ('0123'.includes(ev.key) && ev.key !== '') ctrl.setFakes(Number(ev.key));
    else if (ev.key === 'o') S.obey = !S.obey;
    else if (ev.key === '[') changeExposure(0.8, 'camera exposure lowered');
    else if (ev.key === ']') changeExposure(1.25, 'camera exposure raised');
    else if (ev.key === 'r') { readSettings(); readQuestions(); }
    else if (ev.key === 'n' && cams.length) { camIndex = (camIndex + 1) % cams.length; startCamera(); }
  });

  // drag a pretend person with the mouse
  let dragging = null;
  const toFloor = (e) => view ? [(e.offsetX - view.ox) / view.k, (e.offsetY - view.oy) / view.k] : null;
  canvas.addEventListener('mousedown', (e) => {
    const p = toFloor(e);
    if (!p) return;
    const f = S.fakes.filter((q) => Math.hypot(q.x - p[0], q.y - p[1]) < q.r).sort((a, b) => Math.hypot(a.x - p[0], a.y - p[1]) - Math.hypot(b.x - p[0], b.y - p[1]))[0];
    if (f) { dragging = f.id; ctrl.holdFake(f.id, true); }
  });
  canvas.addEventListener('mousemove', (e) => { const p = toFloor(e); if (dragging !== null && p) ctrl.moveFake(dragging, p[0], p[1]); });
  addEventListener('mouseup', () => { if (dragging !== null) { ctrl.holdFake(dragging, false); dragging = null; } });

  // the look lives in settings.md: read it now, and every 5 s while the floor is quiet, so edits show up. r reads it at once
  let settingsInfo = { n: 0, unknown: [], ok: false }, settingsAt = -1e9, fontStatus = 'none';
  function readSettings() {
    settingsAt = performance.now();
    fetch('settings.md', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((text) => {
      const p = window.SETTINGS.parse(text);
      ctrl.setStyle(p.values);
      fontStatus = p.values.googleFont ? window.FONTS.ensure({ name: p.values.googleFont, weight: /^\d+$/.test(p.values.fontWeight) ? +p.values.fontWeight : /bold/i.test(p.values.fontWeight || 'bold') ? 700 : 400 }, () => { fontStatus = 'changed'; }) : 'none';
      settingsInfo = { n: Object.keys(p.values).length, unknown: p.unknown, ok: !!text };
    }).catch(() => {});
  }
  setInterval(() => { if ((!S.gameInfo || S.gameInfo.state === 'idle') && performance.now() - settingsAt > 5000) readSettings(); }, 1000);
  readSettings();

  // the real width of the question in the chosen font (the floor page draws it in the same font), so that it is laid out to fit
  const measureCtx = document.createElement('canvas').getContext('2d');
  ctrl.setMeasure((text, size) => {
    const st = ctrl.getSettings();
    measureCtx.font = st.fontWeight + ' 100px ' + st.font;
    const m = measureCtx.measureText(text);
    return ((m && m.width) || text.length * 56) * size / 100;
  });

  // the questions live in questions.md: read it now, and again every ~15 s while the floor is quiet, so edits show up
  let questionsFound = 0, questionsAt = -1e9;
  function readQuestions() {
    questionsAt = performance.now();
    fetch('questions.md', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((text) => { questionsFound = window.QUESTIONS.load(text); }).catch(() => {});
  }
  setInterval(() => { if ((!S.gameInfo || S.gameInfo.state === 'idle') && performance.now() - questionsAt > 15000) readQuestions(); }, 2000);
  readQuestions();

  startCamera().then(pump);
  requestAnimationFrame(loop);
})();
