/* VVV intro deck — presentation overlay for the L2/L3 visualization.
 *
 * Group-meeting deck (21 slides):
 *   00 cover · 01 gallery (Koch/Sierpinski/tree/dragon) · 02 dimension derivation
 *   03 continuous dimension spectrum · 04 UK coastline box counting
 *   05 two coastlines (UK 1.21 vs Norway 1.52) · 06 sea-surface dimension
 *   07 cosmic-web zoom · 08 section title
 *   09 why f(α) · 10 core formulas · 11 physical derivation chain · 12 q as the knob
 *   13 α and f(α) · 14 how to read f(α) · 15 simulation parameters
 *   16 f(α) overview · 17 f(α) at l=5⟨l⟩ · 18 f(α) 3D portal
 *   19 joint constraints · 20 Leviathan spiral / Thanks
 *
 * Fixed 1920x1080 stage, scaled as a whole (frontend-slides rules).
 * Canvas drawings + light "paper" figure cards; no external dependencies.
 */
(() => {
  "use strict";

  // ============================================================
  // 0. CONSTANTS + DOM
  // ============================================================
  const viewport = document.getElementById("introDeck");
  if (!viewport) return;

  const QS = new URLSearchParams(location.search);
  const BUILD = "v23 · 2026-12-10";
  console.info("[VVV intro] build " + BUILD + " — fullscreen presentation · particle-only p19 · p21 Thanks");
  const SHOT = QS.get("shot") === "1"; // static screenshot mode: no reveal/motion delays
  if (SHOT) viewport.classList.add("reveal-instant");

  const stage = document.getElementById("deckStage");
  const slides = Array.from(viewport.querySelectorAll(".slide"));
  const dotsWrap = document.getElementById("deckDots");
  const nowEl = document.getElementById("deckNow");
  const totalEl = document.getElementById("deckTotal");
  const returnBtn = document.getElementById("introReturn");

  const C = {
    ink: "#FFFBF0", dim: "#E6E1D4", muted: "#A9A79E", faint: "#6E6C64",
    ice: "#4A86C0", iceDim: "#3C78B4", coral: "#C23A32", gold: "#E5D7BD",
    line: "rgba(74,134,192,0.20)", lineStrong: "rgba(74,134,192,0.40)",
    bg: "#060606",
  };
  const FONT_SERIF = 'Georgia, "Times New Roman", "Microsoft YaHei", serif';
  const FONT_SANS = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
  const FONT_MONO = '"Cascadia Mono", Consolas, "Cambria Math", monospace';
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let current = 0;
  let coverRAF = null;
  let coverAngle = 0;
  let lastNav = 0;
  let galleryTimer = null;
  let state = { galleryDepth: 4, coastK: 6 };
  let coastData = null;
  let coastErr = null;

  // canvas cache (per canvas, store layout size)
  const cssSize = new WeakMap();

  // ============================================================
  // 1. STAGE SCALING
  // ============================================================
  function fitStage() {
    const f = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    const x = (window.innerWidth - 1920 * f) / 2;
    const y = (window.innerHeight - 1080 * f) / 2;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${f})`;
  }
  fitStage();
  window.addEventListener("resize", fitStage);

  // Presentation fullscreen: cover "开始", the deck controls button, or F.
  function inFullscreen() { return !!document.fullscreenElement; }
  function requestDeckFullscreen() {
    if (inFullscreen()) return;
    const el = document.documentElement;
    if (el && el.requestFullscreen) el.requestFullscreen().catch(() => { /* denied */ });
  }
  function toggleDeckFullscreen() {
    if (inFullscreen()) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => { /* noop */ });
    } else {
      requestDeckFullscreen();
    }
  }
  document.addEventListener("fullscreenchange", fitStage);

  // ============================================================
  // 2. CANVAS HELPERS
  // ============================================================
  function ctx2d(canvas) {
    if (!canvas) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = canvas.offsetWidth, h = canvas.offsetHeight;
    if (!w || !h) {
      const c = cssSize.get(canvas);
      if (c) { w = c.w; h = c.h; }
    } else {
      cssSize.set(canvas, { w, h });
    }
    if (!w || !h) return null;
    const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw; canvas.height = bh;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function pathFrom(ctx, pts, xf) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = xf(pts[i][0], pts[i][1], i);
      if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
    }
  }

  function glowPath(ctx, pts, xf, color, width, alpha = 0.16) {
    pathFrom(ctx, pts, xf);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = width * 4.5; ctx.stroke();
    ctx.globalAlpha = 1; ctx.lineWidth = width; ctx.stroke();
  }

  // seeded PRNG for reproducible rough curves
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ============================================================
  // 3. FRACTAL GEOMETRY
  // ============================================================
  function kochPoints(level) {
    // Standard Koch curve in math coords (y up): each segment is replaced by
    // four segments with an outward 60° bump.
    let pts = [[0, 0], [1, 0]];
    for (let it = 0; it < level; it++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const ax = x0 + (x1 - x0) / 3, ay = y0 + (y1 - y0) / 3;
        const bx = x0 + 2 * (x1 - x0) / 3, by = y0 + 2 * (y1 - y0) / 3;
        const vx = bx - ax, vy = by - ay;
        const ca = Math.cos(Math.PI / 3), sa = Math.sin(Math.PI / 3);
        const px = ax + vx * ca - vy * sa;
        const py = ay + vx * sa + vy * ca;
        // A, bump apex, B, and the segment end — omitting the end point
        // would drop every original vertex and flatten the curve's peaks.
        out.push([ax, ay], [px, py], [bx, by], [x1, y1]);
      }
      pts = out;
    }
    return pts;
  }

  // Fit a point set into a canvas by its bounding box, preserving aspect and
  // centring both axes. Flips y so math-up becomes screen-up.
  function fitPoints(pts, w, h, padX = 26, padY = 22) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const dw = Math.max(maxX - minX, 1e-9), dh = Math.max(maxY - minY, 1e-9);
    const s = Math.min((w - padX * 2) / dw, (h - padY * 2) / dh);
    const ox = (w - dw * s) / 2, oy = (h - dh * s) / 2;
    return {
      scale: s,
      xf: (x, y) => [ox + (x - minX) * s, oy + (maxY - y) * s],
    };
  }

  // Koch snowflake = three Koch curves around an equilateral triangle
  function kochSnowflake(level) {
    const V = [0, 1, 2].map(k => [
      Math.cos(Math.PI / 2 + k * 2 * Math.PI / 3),
      Math.sin(Math.PI / 2 + k * 2 * Math.PI / 3),
    ]);
    const out = [[V[0][0], V[0][1]]];
    function rec(a, b, it) {
      if (it === 0) { out.push([b[0], b[1]]); return; }
      const ax = a[0] + (b[0] - a[0]) / 3, ay = a[1] + (b[1] - a[1]) / 3;
      const bx = a[0] + 2 * (b[0] - a[0]) / 3, by = a[1] + 2 * (b[1] - a[1]) / 3;
      const vx = bx - ax, vy = by - ay;
      // The vertices run counter-clockwise, so the outward bump is a −60°
      // rotation of the middle third (+60° would fold every bump inward).
      const ca = Math.cos(-Math.PI / 3), sa = Math.sin(-Math.PI / 3);
      const px = ax + vx * ca - vy * sa, py = ay + vx * sa + vy * ca;
      rec(a, [ax, ay], it - 1);
      rec([ax, ay], [px, py], it - 1);
      rec([px, py], [bx, by], it - 1);
      rec([bx, by], b, it - 1);
    }
    for (let k = 0; k < 3; k++) rec(V[k], V[(k + 1) % 3], level);
    return out;
  }

  function drawKochCard(canvas, level) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const pts = kochPoints(level);
    const { xf } = fitPoints(pts, w, h, 30, 26);
    glowPath(ctx, pts, xf, C.ice, 1.7, 0.15);
    for (const p of [pts[0], pts[pts.length - 1]]) {
      const q = xf(p[0], p[1]);
      ctx.beginPath(); ctx.arc(q[0], q[1], 3.2, 0, Math.PI * 2);
      ctx.fillStyle = C.coral; ctx.fill();
    }
  }

  function midPoint(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

  function triPath(ctx, A, B, C) {
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(B[0], B[1]);
    ctx.lineTo(C[0], C[1]);
    ctx.closePath();
  }

  // Equilateral triangle centred by its bounding box; returns corner and
  // edge-midpoint vertices for the three half-size copies.
  function sierpinskiVertices(w, h, frac = 0.80) {
    const side = Math.min(w * frac, h * frac * 2 / Math.sqrt(3));
    const H = side * Math.sqrt(3) / 2;
    const cx = w / 2, cy = h / 2;
    return {
      side,
      A: [cx, cy - H / 2],
      B: [cx - side / 2, cy + H / 2],
      C: [cx + side / 2, cy + H / 2],
      AB: [cx - side / 4, cy],
      AC: [cx + side / 4, cy],
      BC: [cx, cy + H / 2],
    };
  }

  function sierpinskiRec(ctx, A, B, C, depth, fill, stroke) {
    if (depth <= 0) {
      triPath(ctx, A, B, C);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      ctx.strokeStyle = stroke || "rgba(255, 251, 240,0.15)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
      return;
    }
    const AB = midPoint(A, B), AC = midPoint(A, C), BC = midPoint(B, C);
    sierpinskiRec(ctx, A, AB, AC, depth - 1, fill, stroke);
    sierpinskiRec(ctx, AB, B, BC, depth - 1, fill, stroke);
    sierpinskiRec(ctx, AC, BC, C, depth - 1, fill, stroke);
  }

  function drawSierpCard(canvas, depth) {
    const c = ctx2d(canvas); if (!c) return;
    const V = sierpinskiVertices(c.w, c.h, 0.80);
    sierpinskiRec(c.ctx, V.A, V.B, V.C, depth,
      "rgba(194, 58, 50, 0.32)", "rgba(229, 215, 189, 0.34)");
  }

  // Three 1/2-size corner copies; the central inverted triangle is the hole.
  function drawSierpCopies(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx } = c;
    const V = sierpinskiVertices(c.w, c.h, 0.80);
    const { A, B, C, AB, AC, BC } = V;
    triPath(ctx, A, B, C);
    ctx.strokeStyle = "rgba(74, 134, 192,0.45)";
    ctx.lineWidth = 1.2; ctx.stroke();
    triPath(ctx, AB, AC, BC);
    ctx.strokeStyle = "rgba(74, 134, 192,0.22)";
    ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
    const copies = [
      [[A, AB, AC], "#4A86C0"],
      [[AB, B, BC], "#E5D7BD"],
      [[AC, BC, C], "#C23A32"],
    ];
    for (const [tri, col] of copies) {
      triPath(ctx, tri[0], tri[1], tri[2]);
      ctx.fillStyle = col + "33"; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke();
      sierpinskiRec(ctx, tri[0], tri[1], tri[2], 2, null, col + "55");
    }
  }

  function drawSierpDecomp(canvas) { drawSierpCopies(canvas); }

  function drawKochDecomp(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const pts = kochPoints(2); // 16 segments = four arms of four segments
    const { xf } = fitPoints(pts, w, h, 34, 30);
    const cols = ["#4A86C0", "#E5D7BD", "#C23A32", "#7FA6C9"];
    // Each arm (4 segments) is a level-1 Koch curve scaled by 1/3.
    for (let arm = 0; arm < 4; arm++) {
      const a = arm * 4, b = a + 4;
      pathFrom(ctx, pts.slice(a, b + 1), xf);
      ctx.strokeStyle = cols[arm];
      ctx.lineWidth = 3.2; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.stroke();
    }
    pathFrom(ctx, pts, xf);
    ctx.strokeStyle = "rgba(74, 134, 192,0.12)"; ctx.lineWidth = 1; ctx.stroke();
  }

  function pythagorasSquares(depth, angleDeg) {
    const squares = [];
    const ang = angleDeg * Math.PI / 180;
    function rec(x0, y0, x1, y1, d) {
      const dx = x1 - x0, dy = y1 - y0;
      const nx = dy, ny = -dx; // normal pointing "up" in screen coords
      const x2 = x1 + nx, y2 = y1 + ny;
      const x3 = x0 + nx, y3 = y0 + ny;
      squares.push({ d, poly: [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] });
      if (d >= depth) return;
      const ex = x2 - x3, ey = y2 - y3;
      const bl = Math.hypot(ex, ey);
      const hgt = Math.tan(ang) * bl / 2;
      const ux = ey / bl, uy = -ex / bl;
      const mx = (x3 + x2) / 2, my = (y3 + y2) / 2;
      const ax = mx + ux * hgt, ay = my + uy * hgt;
      rec(x3, y3, ax, ay, d + 1);
      rec(ax, ay, x2, y2, d + 1);
    }
    rec(-0.5, 0.5, 0.5, 0.5, 0);
    return squares;
  }

  function drawTreeCard(canvas, depth) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const squares = pythagorasSquares(depth, 45);
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const s of squares) for (const [x, y] of s.poly) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const pad = 22;
    const scale = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxY - minY));
    const ox = (w - (maxX - minX) * scale) / 2 - minX * scale;
    const oy = (h - (maxY - minY) * scale) / 2 - minY * scale;
    const colors = ["#0E2237", "#1B3550", "#2A5E8F", "#4A86C0", "#C23A32", "#E5D7BD"];
    for (const s of squares) {
      const col = colors[Math.min(s.d, colors.length - 1)];
      ctx.beginPath();
      s.poly.forEach(([x, y], i) => {
        const px = ox + x * scale, py = oy + y * scale;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = col + (s.d ? "26" : "38");
      ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 0.9; ctx.stroke();
    }
  }

  // ============================================================
  // 4. GALLERY SLIDE
  // ============================================================
  // Heighway dragon via the classic L-system: axiom FX, X → X+YF+, Y → −FX−Y.
  function dragonPoints(level) {
    let s = "FX";
    const n = Math.max(0, Math.min(12, level));
    for (let i = 0; i < n; i++) {
      let out = "";
      for (const ch of s) {
        if (ch === "X") out += "X+YF+";
        else if (ch === "Y") out += "-FX-Y";
        else out += ch;
      }
      s = out;
    }
    let x = 0, y = 0, dir = 0;
    const pts = [[0, 0]];
    for (const ch of s) {
      if (ch === "F") {
        x += Math.cos(dir * Math.PI / 2);
        y += Math.sin(dir * Math.PI / 2);
        pts.push([x, y]);
      } else if (ch === "+") dir++;
      else if (ch === "-") dir--;
    }
    return pts;
  }

  function drawDragonCard(canvas, level) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const pts = dragonPoints(level);
    const { xf } = fitPoints(pts, w, h, 30, 26);
    glowPath(ctx, pts, xf, C.gold, 1.6, 0.15);
  }

  function drawGallery(depth) {
    drawKochCard(document.getElementById("gKoch"), Math.min(6, depth + 1));
    drawSierpCard(document.getElementById("gSierp"), Math.min(6, depth));
    drawTreeCard(document.getElementById("gTree"), Math.min(8, depth + 2));
    drawDragonCard(document.getElementById("gDragon"), Math.min(11, depth + 5));
  }

  function animateGallery(target) {
    clearInterval(galleryTimer);
    if (REDUCED) { drawGallery(target); return; }
    let d = 0;
    const step = () => {
      drawGallery(d);
      if (d >= target) { clearInterval(galleryTimer); galleryTimer = null; return; }
      d++;
    };
    step();
    galleryTimer = setInterval(step, 360);
  }

  // ============================================================
  // 5. DERIVATION CARDS
  // ============================================================
  function drawLineCard(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const y = h * 0.56, x0 = w * 0.12, x1 = w * 0.88;
    const cols = ["#4A86C0", "#E5D7BD"];
    for (let i = 0; i < 2; i++) {
      const a = x0 + (x1 - x0) * i / 2, b = x0 + (x1 - x0) * (i + 1) / 2;
      ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(b, y);
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.stroke();
      ctx.fillStyle = cols[i];
      ctx.beginPath(); ctx.arc(a, y, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(b, y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.font = `15px ${FONT_MONO}`; ctx.textAlign = "center";
    ctx.fillStyle = C.muted; ctx.fillText("2 段 · 每段 1/2", w / 2, h * 0.78);
  }

  function drawSquareCard(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const s = Math.min(w, h) * 0.62, x = (w - s) / 2, y = (h - s) / 2;
    const cols = ["#4A86C0", "#E5D7BD", "#C23A32", "#7FA6C9"];
    for (let i = 0; i < 4; i++) {
      const cx = x + (i % 2) * s / 2, cy = y + Math.floor(i / 2) * s / 2;
      ctx.fillStyle = cols[i] + "33";
      ctx.fillRect(cx, cy, s / 2, s / 2);
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 1.2;
      ctx.strokeRect(cx, cy, s / 2, s / 2);
    }
    ctx.font = `15px ${FONT_MONO}`; ctx.textAlign = "center";
    ctx.fillStyle = C.muted; ctx.fillText("4 块 · 每块 1/4", w / 2, y + s + 30);
  }

  function drawCubeCard(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const cx = w / 2, cy = h / 2 + 8, s = Math.min(w, h) * 0.34;
    // isometric cube silhouette
    const top = [cx, cy - s];
    const ur = [cx + s * 0.866, cy - s * 0.5];
    const lr = [cx + s * 0.866, cy + s * 0.5];
    const bot = [cx, cy + s];
    const ll = [cx - s * 0.866, cy + s * 0.5];
    const ul = [cx - s * 0.866, cy - s * 0.5];
    const mid = [cx, cy];
    const faces = [
      { pts: [top, ur, mid, ul], col: "#4A86C0" },     // top
      { pts: [ur, lr, bot, mid], col: "#E5D7BD" },     // right
      { pts: [ul, mid, bot, ll], col: "#C23A32" },     // left
    ];
    for (const f of faces) {
      ctx.beginPath();
      f.pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.closePath();
      ctx.fillStyle = f.col + "22"; ctx.fill();
      ctx.strokeStyle = f.col; ctx.lineWidth = 1.2; ctx.stroke();
      // 2x2 subdivisions on each face
      const [a, b, cc, d] = f.pts;
      const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const m1 = lerp(a, b, 0.5), m2 = lerp(d, cc, 0.5);
      const n1 = lerp(a, d, 0.5), n2 = lerp(b, cc, 0.5);
      ctx.strokeStyle = f.col + "88"; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(m1[0], m1[1]); ctx.lineTo(m2[0], m2[1]); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(n1[0], n1[1]); ctx.lineTo(n2[0], n2[1]); ctx.stroke();
    }
    ctx.font = `15px ${FONT_MONO}`; ctx.textAlign = "center";
    ctx.fillStyle = C.muted; ctx.fillText("8 块 · 每块 1/8", w / 2, cy + s + 34);
  }

  function drawSierpMassCard(canvas) { drawSierpCopies(canvas); }

  function drawDerive() {
    drawLineCard(document.getElementById("dLine"));
    drawSquareCard(document.getElementById("dSquare"));
    drawCubeCard(document.getElementById("dCube"));
    drawSierpMassCard(document.getElementById("dSierp"));
  }

  // ============================================================
  // 6. ROUGH CURVES (fBm-like, midpoint displacement)
  // ============================================================
  function fbmLine(n, H, seed) {
    const rand = mulberry32(seed);
    const N = (1 << n) + 1;
    const y = new Float64Array(N);
    y[0] = 0.5; y[N - 1] = 0.5;
    let step = N - 1, scale = 0.5;
    while (step > 1) {
      const half = step >> 1;
      for (let i = half; i < N; i += step) {
        y[i] = (y[i - half] + y[i + half]) / 2 + (rand() - 0.5) * scale;
      }
      step = half;
      scale *= Math.pow(2, -H);
    }
    // normalize
    let mn = 1e9, mx = -1e9;
    for (const v of y) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
    const out = new Array(N);
    for (let i = 0; i < N; i++) out[i] = (y[i] - mn) / (mx - mn || 1);
    return out;
  }

  function drawRoughCard(canvas, H, seed) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const pts = fbmLine(9, H, seed);
    const pad = 14;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = pad + (w - pad * 2) * i / (pts.length - 1);
      const y = pad + (h - pad * 2) * (1 - pts[i]);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = H > 0.6 ? C.iceDim : H > 0.3 ? C.ice : C.coral;
    ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.stroke();
    // baseline
    ctx.strokeStyle = "rgba(74, 134, 192,0.12)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, h - pad); ctx.lineTo(w - pad, h - pad); ctx.stroke();
  }

  function drawSpectrum() {
    drawRoughCard(document.getElementById("rough1"), 0.82, 11);
    drawRoughCard(document.getElementById("rough2"), 0.5, 22);
    drawRoughCard(document.getElementById("rough3"), 0.18, 33);
  }

  // ============================================================
  // 7. COASTLINE + BOX COUNTING
  // ============================================================
  function loadCoast() {
    // data is also shipped as a synchronous script (uk_coastline.js) so the
    // deck has no fetch race; JSON stays available for reference.
    if (window.__UK_COAST__) {
      coastData = window.__UK_COAST__;
      updateCoastReadout();
      if (current === 4) { drawCoast(); drawCoastLog(); }
      return;
    }
    fetch("data/uk_coastline.json?v=1", { cache: "force-cache" })
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(d => {
        coastData = d;
        updateCoastReadout();
        if (current === 4) { drawCoast(); drawCoastLog(); }
      })
      .catch(e => {
        coastErr = e;
        if (current === 4) { drawCoast(); drawCoastLog(); }
      });
  }

  function coastBounds() {
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const [x, y] of coastData.points) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return { minX, maxX, minY, maxY };
  }

  function coastCells(eps) {
    const b = coastBounds();
    const cells = new Set();
    const P = coastData.points;
    const step = eps / 3;
    for (let i = 0; i < P.length - 1; i++) {
      const [x0, y0] = P[i], [x1, y1] = P[i + 1];
      const L = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.max(1, Math.ceil(L / step));
      for (let j = 0; j <= n; j++) {
        const t = j / n;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        const ix = Math.floor((x - b.minX) / eps);
        const iy = Math.floor((y - b.minY) / eps);
        cells.add(ix + "," + iy);
      }
    }
    return cells;
  }

  function drawCoast() {
    const canvas = document.getElementById("coastCanvas");
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    if (!coastData) {
      ctx.font = `18px ${FONT_MONO}`; ctx.fillStyle = C.faint;
      ctx.textAlign = "center";
      ctx.fillText(coastErr ? "coastline data failed to load" : "loading coastline…", w / 2, h / 2);
      return;
    }
    const b = coastBounds();
    const pad = 18;
    const scale = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxY - b.minY));
    const ox = (w - (b.maxX - b.minX) * scale) / 2 - b.minX * scale;
    const oy = (h - (b.maxY - b.minY) * scale) / 2 - b.minY * scale;
    const xf = (x, y) => [ox + x * scale, h - (oy + y * scale)];

    const k = state.coastK;
    const eps = Math.pow(2, -k);
    const cells = coastCells(eps);

    // grid + touched cells
    const nx = Math.ceil((b.maxX - b.minX) / eps);
    const ny = Math.ceil((b.maxY - b.minY) / eps);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + b.minX * scale, h - (oy + b.maxY * scale), (b.maxX - b.minX) * scale, (b.maxY - b.minY) * scale);
    ctx.clip();
    // fills first
    ctx.fillStyle = "rgba(74, 134, 192,0.24)";
    for (const key of cells) {
      const [ix, iy] = key.split(",").map(Number);
      const x = b.minX + ix * eps, y = b.minY + iy * eps;
      const p = xf(x, y);
      ctx.fillRect(p[0], p[1] - eps * scale, eps * scale, eps * scale);
    }
    // grid lines
    ctx.strokeStyle = "rgba(74,134,192,0.22)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let i = 0; i <= nx; i++) {
      const x = b.minX + i * eps;
      const p = xf(x, b.minY), q = xf(x, b.maxY);
      ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
    }
    for (let j = 0; j <= ny; j++) {
      const y = b.minY + j * eps;
      const p = xf(b.minX, y), q = xf(b.maxX, y);
      ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    // coastline
    pathFrom(ctx, coastData.points, xf);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(74, 134, 192,0.30)"; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = C.ice; ctx.lineWidth = 2.0; ctx.stroke();
    ctx.restore();

  }

  function drawCoastLog() {
    const canvas = document.getElementById("coastLogCanvas");
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    if (!coastData) {
      ctx.font = `16px ${FONT_MONO}`; ctx.fillStyle = C.faint;
      ctx.textAlign = "center"; ctx.fillText("waiting for data…", w / 2, h / 2);
      return;
    }
    const rows = coastData.rows; // [k, eps, N]
    const fit = coastData.fit;
    const ml = 58, mr = 22, mt = 26, mb = 42;
    const X = rows.map(r => r[0]); // x = k, since log2(1/eps)=k
    const Y = rows.map(r => Math.log10(r[2]));
    const xmin = 2, xmax = 10.4, ymin = 0.8, ymax = 4.3;
    const px = k => ml + (w - ml - mr) * (k - xmin) / (xmax - xmin);
    const py = y => h - mb - (h - mt - mb) * (y - ymin) / (ymax - ymin);

    // axes
    ctx.strokeStyle = "rgba(74, 134, 192,0.25)"; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ml, h - mb); ctx.lineTo(w - mr, h - mb);
    ctx.moveTo(ml, h - mb); ctx.lineTo(ml, mt);
    ctx.stroke();
    // ticks
    ctx.font = `12px ${FONT_MONO}`; ctx.fillStyle = C.faint;
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (let k = 3; k <= 10; k += 1) {
      const x = px(k);
      ctx.beginPath(); ctx.moveTo(x, h - mb); ctx.lineTo(x, h - mb + 5); ctx.stroke();
      ctx.fillText(String(k), x, h - mb + 8);
    }
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let y = 1; y <= 4; y++) {
      const yy = py(y);
      ctx.beginPath(); ctx.moveTo(ml - 5, yy); ctx.lineTo(ml, yy); ctx.stroke();
      ctx.fillText(String(y), ml - 8, yy);
    }
    // fit line over k = fit.kmin .. fit.kmax.
    // Python fit: y = ln N, x = ln(1/eps) = k ln2  →  log10 N = (d ln2/ln10) k + b/ln10
    const slope = fit.slope;
    const chartSlope = slope * Math.LN2 / Math.LN10;
    const b = fit.intercept / Math.LN10;
    const k0 = fit.kmin, k1 = fit.kmax;
    ctx.strokeStyle = "rgba(194,58,50,0.85)"; ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px(k0), py(chartSlope * k0 + b));
    ctx.lineTo(px(k1), py(chartSlope * k1 + b));
    ctx.stroke();
    // points
    for (const r of rows) {
      const k = r[0], y = Math.log10(r[2]);
      const x = px(k), yy = py(y);
      const inFit = k >= k0 && k <= k1;
      ctx.beginPath(); ctx.arc(x, yy, inFit ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = inFit ? C.ice : "rgba(169, 167, 158,0.55)";
      ctx.fill();
    }
    // labels
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.font = `12px ${FONT_MONO}`; ctx.fillStyle = C.muted;
    ctx.fillText("log₁₀ N(ε)", ml - 46, mt + 2);
    ctx.fillText("box size k = log₂(1/ε)", w / 2 - 40, h - 10);
    ctx.fillStyle = C.coral; ctx.font = `15px ${FONT_MONO}`;
    ctx.fillText(`slope = ${slope.toFixed(3)}`, w - mr - 150, mt + 18);
    ctx.fillStyle = C.faint; ctx.font = `12px ${FONT_MONO}`;
    ctx.fillText(`fit k = ${k0}–${k1}`, w - mr - 150, mt + 38);
  }

  function updateCoastReadout() {
    const eps = Math.pow(2, -state.coastK);
    const e = document.getElementById("coastEpsVal");
    if (e) e.textContent = eps.toFixed(4);
    const n = document.getElementById("coastNVal");
    if (n) {
      if (coastData) {
        const row = coastData.rows.find(r => r[0] === state.coastK);
        n.textContent = row ? String(row[2]) : "—";
      } else {
        n.textContent = "—";
      }
    }
    const f = document.getElementById("coastFitVal");
    if (f && coastData) f.textContent = coastData.fit.slope.toFixed(3);
  }

  // Two-coast slide: outlines extracted from the group-meeting PPT image,
  // rendered with a faint box-counting grid (same language as the UK slide).
  function drawCoastOutline(canvas, key, color) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const polys = ((window.__UK_NO_COAST__ || {})[key] || []).filter(p => p.length > 1);
    if (!polys.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of polys) for (const [x, y] of p) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const pad = 22;
    const s = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxY - minY));
    const ox = (w - (maxX - minX) * s) / 2 - minX * s;
    const oy = (h - (maxY - minY) * s) / 2 - minY * s;
    const xf = (x, y) => [ox + x * s, oy + y * s];

    const cell = Math.min(w, h) / 24;
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
    const touched = new Set();
    for (const p of polys) {
      for (let i = 1; i < p.length; i++) {
        const a = xf(p[i - 1][0], p[i - 1][1]);
        const b = xf(p[i][0], p[i][1]);
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(1, Math.ceil(L / (cell / 2)));
        for (let j = 0; j <= n; j++) {
          const t = j / n;
          const x = a[0] + (b[0] - a[0]) * t;
          const y = a[1] + (b[1] - a[1]) * t;
          const ix = Math.floor(x / cell), iy = Math.floor(y / cell);
          if (ix >= 0 && iy >= 0 && ix < cols && iy < rows) touched.add(ix + "," + iy);
        }
      }
    }
    ctx.fillStyle = "rgba(74, 134, 192,0.04)";
    for (const k of touched) {
      const [ix, iy] = k.split(",").map(Number);
      ctx.fillRect(ix * cell, iy * cell, cell, cell);
    }
    ctx.strokeStyle = "rgba(74, 134, 192,0.12)";
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let i = 0; i <= cols; i++) { ctx.moveTo(i * cell, 0); ctx.lineTo(i * cell, h); }
    for (let j = 0; j <= rows; j++) { ctx.moveTo(0, j * cell); ctx.lineTo(w, j * cell); }
    ctx.stroke();
    for (const p of polys) glowPath(ctx, p, xf, color, 1.6, 0.16);
  }

  function drawTwoCoasts() {
    drawCoastOutline(document.getElementById("coastUK"), "uk", C.ice);
    drawCoastOutline(document.getElementById("coastNO"), "no", C.coral);
  }

  // ============================================================
  // 8. ZOOM PANELS (statistical self-similarity)
  // ============================================================
  function drawZoomPanel(canvas, half, cx, cy) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    if (!coastData) {
      ctx.font = `15px ${FONT_MONO}`; ctx.fillStyle = C.faint;
      ctx.textAlign = "center"; ctx.fillText("waiting for data…", w / 2, h / 2);
      return;
    }
    const scale = Math.min(w, h) / (2 * half);
    const ox = w / 2 - cx * scale;
    const oy = h / 2 + cy * scale; // flip y
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    ctx.beginPath();
    const P = coastData.points;
    for (let i = 0; i < P.length; i++) {
      const x = ox + P[i][0] * scale;
      const y = oy - P[i][1] * scale;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = "rgba(74, 134, 192,0.18)"; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = C.ice; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
    // frame
    ctx.strokeStyle = "rgba(74, 134, 192,0.20)"; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }

  function drawZoomPanels() {
    // full island, then a dense stretch of the west coast of Scotland at ×10 / ×100
    drawZoomPanel(document.getElementById("zoom1"), 0.5, 0, 0);
    drawZoomPanel(document.getElementById("zoom2"), 0.05, -0.174, 0.199);
    drawZoomPanel(document.getElementById("zoom3"), 0.01, -0.130, -0.4505);
  }

  // ============================================================
  // 9. COIL SCALE CAVEAT
  // ============================================================
  function drawCoil() {
    const c = ctx2d(document.getElementById("coilCanvas")); if (!c) return;
    const { ctx, w, h } = c;
    const rows = [
      { label: "远看 · 1 维", sub: "碰到的方块数 ∝ 长度" },
      { label: "中景 · 2 维", sub: "管壁碰到的方块数 ∝ 面积" },
      { label: "近看 · 1 维", sub: "细丝碰到的方块数 ∝ 长度" },
    ];
    const rowH = h / 3;
    for (let i = 0; i < 3; i++) {
      const y = rowH * i + rowH / 2;
      const x0 = w * 0.10, x1 = w * 0.66;
      // baseline
      ctx.strokeStyle = "rgba(74, 134, 192,0.15)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.strokeStyle = C.ice; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      if (i === 0) {
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      } else if (i === 1) {
        // a tube: two horizontal edges + shading
        ctx.fillStyle = "rgba(74, 134, 192,0.10)";
        ctx.fillRect(x0, y - 13, x1 - x0, 26);
        ctx.beginPath(); ctx.moveTo(x0, y - 13); ctx.lineTo(x1, y - 13); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x0, y + 13); ctx.lineTo(x1, y + 13); ctx.stroke();
      } else {
        // tightly wound coil
        ctx.beginPath();
        const turns = 46;
        for (let t = 0; t <= turns * 12; t++) {
          const u = t / (turns * 12);
          const x = x0 + (x1 - x0) * u;
          const yy = y + Math.sin(u * turns * Math.PI * 2) * 13;
          if (t) ctx.lineTo(x, yy); else ctx.moveTo(x, yy);
        }
        ctx.stroke();
      }
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.font = `17px ${FONT_MONO}`; ctx.fillStyle = i === 1 ? C.gold : C.ink;
      ctx.fillText(rows[i].label, w * 0.70, y - 9);
      ctx.font = `12px ${FONT_MONO}`; ctx.fillStyle = C.faint;
      ctx.fillText(rows[i].sub, w * 0.70, y + 13);
    }
  }

  // ============================================================
  // 10. MULTIFRACTAL SCHEMATIC
  // ============================================================
  function drawMF() {
    const c = ctx2d(document.getElementById("mfCanvas")); if (!c) return;
    const { ctx, w, h } = c;
    const ml = 62, mr = 26, mt = 30, mb = 48;
    const px = q => ml + (w - ml - mr) * q / 4;
    const py = d => h - mb - (h - mt - mb) * (d - 0.8) / (2.2 - 0.8);
    // axes
    ctx.strokeStyle = "rgba(74, 134, 192,0.25)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ml, h - mb); ctx.lineTo(w - mr, h - mb);
    ctx.moveTo(ml, h - mb); ctx.lineTo(ml, mt); ctx.stroke();
    ctx.font = `13px ${FONT_MONO}`; ctx.fillStyle = C.faint;
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (let q = 0; q <= 4; q++) {
      const x = px(q);
      ctx.beginPath(); ctx.moveTo(x, h - mb); ctx.lineTo(x, h - mb + 5); ctx.stroke();
      ctx.fillText(String(q), x, h - mb + 8);
    }
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let d = 1; d <= 2; d += 0.5) {
      const y = py(d);
      ctx.beginPath(); ctx.moveTo(ml - 5, y); ctx.lineTo(ml, y); ctx.stroke();
      ctx.fillText(d.toFixed(1), ml - 8, y);
    }
    // clip both schematic curves to the plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(ml, mt, w - ml - mr, h - mt - mb);
    ctx.clip();
    // D_q curve (schematic, decreasing)
    ctx.beginPath();
    for (let i = 0; i <= 200; i++) {
      const q = 4 * i / 200;
      const d = 2.0 - 0.75 * (1 - Math.exp(-0.9 * q)) - 0.03 * q;
      const x = px(q), y = py(d);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = C.ice; ctx.lineWidth = 2; ctx.stroke();
    // τ(q) = (q-1)D_q, dashed
    ctx.beginPath();
    for (let i = 0; i <= 200; i++) {
      const q = 4 * i / 200;
      const d = 2.0 - 0.75 * (1 - Math.exp(-0.9 * q)) - 0.03 * q;
      const tau = (q - 1) * d;
      const x = px(q), y = py(1 + tau / 3.2);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = "rgba(74, 134, 192,0.8)"; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.4; ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    // markers D_0, D_1
    const d0 = 2.0, d1 = 2.0 - 0.75 * (1 - Math.exp(-0.9)) - 0.03;
    for (const [q, d, lab] of [[0, d0, "D₀"], [1, d1, "D₁"]]) {
      const x = px(q), y = py(d);
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = C.coral; ctx.fill();
      ctx.font = `13px ${FONT_MONO}`; ctx.fillStyle = C.coral;
      ctx.textAlign = "left"; ctx.textBaseline = "bottom";
      ctx.fillText(lab, x + 7, y - 4);
    }
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.font = `13px ${FONT_MONO}`; ctx.fillStyle = C.ice;
    ctx.fillText("D_q", ml + 6, mt + 14);
    ctx.fillStyle = C.gold;
    ctx.fillText("τ(q) = (q−1)D_q  (scaled)", ml + 60, mt + 14);
    ctx.fillStyle = C.muted;
    ctx.fillText("q", w - mr - 10, h - mb - 8);
    ctx.fillStyle = C.faint;
    ctx.fillText("schematic — not to scale", ml + 6, h - 14);
  }

  // ============================================================
  // 11. COVER ART
  // ============================================================
  function drawCover(t) {
    const canvas = document.getElementById("coverCanvas");
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const cx = w * 0.73, cy = h * 0.46, R = h * 0.33;
    // faint orbital rings
    ctx.strokeStyle = "rgba(74,134,192,0.12)";
    for (const r of [R * 1.28, R * 1.55, R * 1.9]) {
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    }
    // the real snowflake photograph is the DOM `.cover-snow` layer; keep the
    // faint orbit stage, core light and drifting data dots behind it.
    const rot = t * 0.00004;
    // core
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.22);
    g.addColorStop(0, "rgba(74,134,192,0.55)");
    g.addColorStop(1, "rgba(74,134,192,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2); ctx.fill();
    // small dots
    for (let i = 0; i < 26; i++) {
      const a = i * 2.399, r = R * (0.5 + 0.5 * ((i * 37) % 26) / 26);
      const x = cx + Math.cos(a + rot * 0.6) * r;
      const y = cy + Math.sin(a + rot * 0.6) * r;
      ctx.fillStyle = i % 5 === 0 ? "rgba(229,215,189,0.7)" : "rgba(74,134,192,0.35)";
      ctx.beginPath(); ctx.arc(x, y, i % 5 === 0 ? 1.6 : 0.9, 0, Math.PI * 2); ctx.fill();
    }
  }

  function startCover() {
    if (REDUCED) { drawCover(0); return; }
    if (coverRAF) cancelAnimationFrame(coverRAF);
    const tick = (t) => {
      drawCover(t);
      coverRAF = requestAnimationFrame(tick);
    };
    coverRAF = requestAnimationFrame(tick);
  }
  function stopCover() {
    if (coverRAF) { cancelAnimationFrame(coverRAF); coverRAF = null; }
  }

  // ============================================================
  // 11.5 P19 — L2 q-min deep field (particle preview + warp)
  // ============================================================
  const QW = 960, QH = 540;
  const qmin = {
    data: null, loading: false, retry: null, prepareTimer: null,
    raf: null, running: false, visible: false,
    lastDraw: 0, phase: "idle", warpStart: 0, warpProg: 0,
    enterDone: false, enterFailed: false, finishing: false,
  };
  let qminCanvas = null, qminCtx = null, qminImg = null, qminBuf = null, qminBg = null;

  function qminSetup() {
    if (qminCtx) return;
    qminCanvas = document.getElementById("qminCanvas");
    if (!qminCanvas) return;
    qminCanvas.width = QW;
    qminCanvas.height = QH;
    qminCtx = qminCanvas.getContext("2d");
    qminImg = qminCtx.createImageData(QW, QH);
    qminBuf = qminImg.data;

    // deterministic star field + dust band (no per-frame allocation)
    let seed = 0x9e3779b9;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const stars = [];
    for (let i = 0; i < 660; i++) {
      const tint = rand();
      const b = 0.16 + Math.pow(rand(), 2.6) * 0.95;
      stars.push({
        x: Math.floor(rand() * QW),
        y: Math.floor(rand() * QH),
        b, tw: 0.35 + rand() * 1.8, ph: rand() * Math.PI * 2,
        c: tint < 0.07 ? [194, 58, 50] : tint < 0.52 ? [255, 251, 240] : [74, 134, 192],
        s: rand() < 0.06 ? 2 : 1,
      });
    }
    for (let i = 0; i < 340; i++) {
      const u = rand();
      stars.push({
        x: Math.floor(QW * (0.06 + u * 0.88) + (rand() - 0.5) * QW * 0.14),
        y: Math.floor(QH * (0.90 - u * 0.76) + (rand() - 0.5) * QH * 0.18),
        b: 0.08 + Math.pow(rand(), 3) * 0.42,
        tw: 0.25 + rand() * 1.1, ph: rand() * Math.PI * 2,
        c: [74, 134, 192], s: 1, dust: true,
      });
    }
    qminBg = stars;
  }

  function loadQminData() {
    if (qmin.data || qmin.loading) return;
    if (!window.__vvv || !window.__vvv.qminSample) {
      clearTimeout(qmin.retry);
      qmin.retry = setTimeout(loadQminData, 300); // app.js loads after intro.js
      return;
    }
    qmin.loading = true;
    window.__vvv.qminSample(210000).then((d) => {
      qmin.data = d;
      qmin.loading = false;
      if (qminCanvas) qminCanvas.dataset.ready = "1";
      if (qmin.visible && (SHOT || REDUCED)) drawQminFrame(2200, true);
    }).catch((err) => {
      qmin.loading = false;
      console.warn("[VVV intro] q-min sample unavailable", err);
    });
  }

  // Mount L2 while the preview is visible so the click never waits on the
  // 292k-cell sort. Wait for app.js if intro.js booted first (?slide=19).
  function scheduleQminPrepare(delay) {
    clearTimeout(qmin.prepareTimer);
    qmin.prepareTimer = setTimeout(() => {
      if (!qmin.visible) return;
      const api = window.__vvv && window.__vvv.prepareQminView;
      if (!api) {
        qmin.prepareTimer = setTimeout(() => scheduleQminPrepare(0), 300);
        return;
      }
      Promise.resolve().then(api).catch(() => { /* retried on click */ });
    }, delay);
  }

  function startQminPreview() {
    qminSetup();
    const slide = document.getElementById("slideQmin");
    if (slide) slide.classList.remove("warping");
    qmin.visible = true;
    if (!qmin.data) loadQminData();
    if (!SHOT) scheduleQminPrepare(180);
    if (SHOT || REDUCED) {
      drawQminFrame(2200, true);
      return;
    }
    if (qmin.running) return;
    qmin.running = true;
    qmin.lastDraw = 0;
    const tick = (now) => {
      if (!qmin.visible) {
        qmin.running = false;
        qmin.raf = null;
        return;
      }
      qmin.raf = requestAnimationFrame(tick);
      if (now - qmin.lastDraw < 30) return;
      qmin.lastDraw = now;
      drawQminFrame(now, false);
    };
    qmin.raf = requestAnimationFrame(tick);
  }

  function stopQminPreview() {
    qmin.visible = false;
    qmin.running = false;
    if (qmin.raf) cancelAnimationFrame(qmin.raf);
    qmin.raf = null;
    clearTimeout(qmin.retry);
    clearTimeout(qmin.prepareTimer);
  }

  function addPx(buf, x, y, r, g, b, a) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= QW || y >= QH) return;
    const k = (y * QW + x) << 2;
    buf[k] += r;
    buf[k + 1] += g;
    buf[k + 2] += b;
    buf[k + 3] += a;
  }

  function qminDrawStars(t, warpP = 0) {
    const buf = qminBuf;
    const cx = QW * 0.625, cy = QH * 0.50;
    const ease = warpP * warpP;
    const zoom = 1 + 2.8 * ease * ease;
    for (let i = 0; i < qminBg.length; i++) {
      const s = qminBg[i];
      const a = s.b * (0.64 + 0.36 * Math.sin(t * s.tw + s.ph));
      const cr = s.c[0] * a * 0.62, cg = s.c[1] * a * 0.62, cb = s.c[2] * a * 0.62;
      const al = 110 * a;
      if (warpP > 0) {
        for (let k = 1; k <= 3; k++) {
          const f = 1 + (zoom - 1) * (k / 3);
          addPx(buf, cx + (s.x - cx) * f, cy + (s.y - cy) * f,
            cr, cg, cb, al * (0.55 - 0.11 * k));
        }
      } else {
        addPx(buf, s.x, s.y, cr, cg, cb, al);
        if (s.s > 1) {
          addPx(buf, s.x + 1, s.y, cr * 0.45, cg * 0.45, cb * 0.45, al * 0.45);
          addPx(buf, s.x, s.y + 1, cr * 0.45, cg * 0.45, cb * 0.45, al * 0.45);
        }
      }
    }
  }

  function qminFinishWarp() {
    if (qmin.finishing || qmin.phase !== "warp") return;
    qmin.finishing = true;
    qmin.phase = "finishing";
    stopQminPreview();
    const veil = document.getElementById("warpVeil");
    if (veil) {
      veil.classList.remove("done");
      veil.classList.add("on");
    }
    setTimeout(() => { dismissDeck(); }, 90);
    setTimeout(() => {
      if (veil) {
        veil.classList.remove("on");
        veil.classList.add("done");
      }
    }, 650);
    setTimeout(() => {
      if (veil) veil.classList.remove("on", "done");
      const slide = document.getElementById("slideQmin");
      if (slide) slide.classList.remove("warping");
      qmin.phase = "idle";
      qmin.finishing = false;
      qmin.warpProg = 0;
    }, 2000);
  }

  function enterQmin3D() {
    if (!isDeckActive()) return;
    if (REDUCED || SHOT) {
      const api = window.__vvv && window.__vvv.enterQminView;
      if (!api) return;
      Promise.resolve().then(api).then(() => dismissDeck())
        .catch((err) => console.error("[VVV intro] enter q-min failed", err));
      return;
    }
    if (qmin.phase !== "idle" || qmin.finishing) return;
    qmin.phase = "warp";
    qmin.warpStart = performance.now();
    qmin.warpProg = 0;
    qmin.enterDone = false;
    qmin.enterFailed = false;
    const slide = document.getElementById("slideQmin");
    if (slide) slide.classList.add("warping");
    const api = window.__vvv && window.__vvv.enterQminView;
    if (!api) {
      qmin.enterFailed = true;
      qmin.phase = "idle";
      return;
    }
    Promise.resolve().then(api).then(() => { qmin.enterDone = true; })
      .catch((err) => {
        console.error("[VVV intro] enter q-min failed", err);
        qmin.enterFailed = true;
      });
    if (!qmin.running) startQminPreview();
  }

  function drawQminFrame(now, staticDraw) {
    if (!qminCtx) return;
    const buf = qminBuf;
    buf.fill(0);
    const t = now / 1000;

    let warpP = 0;
    if (!staticDraw && qmin.phase === "warp") {
      warpP = Math.min(1, (now - qmin.warpStart) / 1100);
      qmin.warpProg = warpP;
    }
    qminDrawStars(t, warpP);
    const easeW = warpP * warpP;

    const d = qmin.data;
    let cx = 0, cy = 0;
    if (d) {
      const dive = easeW * warpP;
      const yaw = 0.42 + t * 0.12 + dive * 1.9;
      const pitch = 0.88 - 0.78 * dive + Math.sin(t * 0.13) * 0.035;
      const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const S = QH * 0.30 * (1 + 3.2 * dive);
      cx = QW * 0.64;
      cy = QH * 0.50;
      const n = d.n;
      const pos = d.pos, col = d.col, lum = d.lum;
      const radial = 1 + 2.4 * easeW;
      for (let i = 0; i < n; i++) {
        const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
        // inline projection (no per-point object allocation in this hot loop)
        const x1 = x * cyaw - y * syaw;
        const y1 = x * syaw + y * cyaw;
        const y2 = y1 * cp - z * sp;
        const z2 = y1 * sp + z * cp;
        const pers = 1 + 0.09 * z2;
        let depth = (z2 + 1.45) / 2.9;
        depth = depth < 0.12 ? 0.12 : depth > 1 ? 1 : depth;
        const tt = lum[i];
        const iamp = (0.28 + 0.88 * tt) * depth * (1 + 0.6 * easeW);
        const alpha = (24 + 150 * tt) * depth * (1 + 0.5 * easeW);
        const cr = col[3 * i] * iamp;
        const cg = col[3 * i + 1] * iamp;
        const cb = col[3 * i + 2] * iamp;
        const ox = x1 * S * pers;
        const oy = -y2 * S * pers;
        if (warpP > 0) {
          for (let s = 1; s <= 3; s++) {
            const f = 1 + (radial - 1) * (s / 3);
            addPx(buf, cx + ox * f, cy + oy * f, cr, cg, cb, alpha * (0.62 - 0.13 * s));
          }
        } else {
          const sx = cx + ox;
          const sy = cy + oy;
          const ix = sx | 0, iy = sy | 0;
          if (ix >= 0 && iy >= 0 && ix < QW && iy < QH) {
            const o = (iy * QW + ix) << 2;
            buf[o] += cr;
            buf[o + 1] += cg;
            buf[o + 2] += cb;
            buf[o + 3] += alpha;
          }
          if (tt > 0.50) {
            addPx(buf, sx + 1, sy, cr * 0.30, cg * 0.30, cb * 0.30, alpha * 0.24);
            addPx(buf, sx - 1, sy, cr * 0.30, cg * 0.30, cb * 0.30, alpha * 0.24);
            addPx(buf, sx, sy + 1, cr * 0.30, cg * 0.30, cb * 0.30, alpha * 0.24);
            addPx(buf, sx, sy - 1, cr * 0.30, cg * 0.30, cb * 0.30, alpha * 0.24);
            if (tt > 0.80) {
              addPx(buf, sx + 2, sy, cr * 0.14, cg * 0.14, cb * 0.14, alpha * 0.12);
              addPx(buf, sx - 2, sy, cr * 0.14, cg * 0.14, cb * 0.14, alpha * 0.12);
              addPx(buf, sx, sy + 2, cr * 0.14, cg * 0.14, cb * 0.14, alpha * 0.12);
              addPx(buf, sx, sy - 2, cr * 0.14, cg * 0.14, cb * 0.14, alpha * 0.12);
            }
          }
        }
      }
    }

    qminCtx.putImageData(qminImg, 0, 0);

    if (!staticDraw && qmin.phase === "warp" && qmin.warpProg >= 1) {
      if (qmin.enterFailed) {
        qmin.phase = "idle";
        qmin.warpProg = 0;
        const slide = document.getElementById("slideQmin");
        if (slide) slide.classList.remove("warping");
      } else if (qmin.enterDone) {
        qminFinishWarp();
      }
    }
  }

  // ============================================================
  // 11.8 P21 — Leviathan spiral finale
  // ============================================================
  const LEV_W = 1600, LEV_H = 900;
  const lev = { raf: null, running: false, visible: false, start: 0, stars: null, parts: null };
  let levCanvas = null, levCtx = null;

  function levSetup() {
    if (levCtx) return;
    levCanvas = document.getElementById("levCanvas");
    if (!levCanvas) return;
    levCanvas.width = LEV_W;
    levCanvas.height = LEV_H;
    levCtx = levCanvas.getContext("2d");
    let seed = 0x1f123bb5;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    lev.stars = [];
    for (let i = 0; i < 280; i++) {
      lev.stars.push({
        x: rand() * LEV_W, y: rand() * LEV_H,
        b: 0.10 + Math.pow(rand(), 2.4) * 0.85,
        tw: 0.25 + rand() * 1.6, ph: rand() * Math.PI * 2,
        c: rand() < 0.06 ? [194, 58, 50] : rand() < 0.5 ? [255, 251, 240] : [74, 134, 192],
      });
    }
    lev.parts = [];
    for (let i = 0; i < 300; i++) {
      const arm = rand() < 0.70 ? 0 : 1 + Math.floor(rand() * 3);
      lev.parts.push({
        arm,
        phase: rand() * Math.PI * 2 * 2.25,
        speed: 0.10 + rand() * 0.45,
        size: 0.6 + Math.pow(rand(), 2) * 2.4,
        kind: rand(),
      });
    }
  }

  function levSmooth(x) {
    x = x < 0 ? 0 : x > 1 ? 1 : x;
    return x * x * (3 - 2 * x);
  }

  function levRadius(theta, thetaMax, Rmax, b) {
    return 8 + Rmax * (Math.exp(b * theta) - 1) / (Math.exp(b * thetaMax) - 1);
  }

  function levPt(theta, off, time, cx, cy, thetaMax, Rmax, b) {
    const r = levRadius(theta, thetaMax, Rmax, b) *
      (1 + 0.018 * Math.sin(theta * 6 + time * 0.55 + off * 3));
    const a = theta + off + time * 0.020;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  }

  function levArmPath(ctx, off, thetaEnd, time, cx, cy, thetaMax, Rmax, b, steps) {
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const th = thetaEnd * (i / steps);
      const [x, y] = levPt(th, off, time, cx, cy, thetaMax, Rmax, b);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
  }

  function drawLeviathan(life, staticDraw) {
    if (!levCtx) return;
    const ctx = levCtx;
    const W = LEV_W, H = LEV_H;
    const cx = W * 0.605, cy = H * 0.50;
    const Rmax = H * 0.445;
    const thetaMax = Math.PI * 2 * 2.25;
    const b = 0.205;
    const time = staticDraw ? 9.6 : life;
    const g = staticDraw ? 1 : levSmooth(time / 8.6);
    const thetaEnd = thetaMax * g;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#030405";
    ctx.fillRect(0, 0, W, H);
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Rmax * 1.95);
    bg.addColorStop(0, "rgba(1, 62, 117, 0.24)");
    bg.addColorStop(0.46, "rgba(1, 62, 117, 0.07)");
    bg.addColorStop(1, "rgba(1, 62, 117, 0)");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // star field
    for (const s of lev.stars) {
      const a = s.b * (0.62 + 0.38 * Math.sin(time * s.tw + s.ph));
      ctx.fillStyle = `rgba(${s.c[0]},${s.c[1]},${s.c[2]},${(a * 0.42).toFixed(3)})`;
      ctx.fillRect(s.x, s.y, 1.35, 1.35);
    }

    const steps = Math.max(3, Math.floor(430 * g));
    const arms = [
      { off: 0.0, glow: 0.060, core: 0.68, w: 2.2, col: [255, 251, 240] },
      { off: Math.PI * 0.52, glow: 0.032, core: 0.30, w: 1.3, col: [74, 134, 192] },
      { off: Math.PI * 1.04, glow: 0.026, core: 0.24, w: 1.1, col: [74, 134, 192] },
      { off: Math.PI * 1.56, glow: 0.022, core: 0.20, w: 1.0, col: [60, 120, 180] },
    ];
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // faint companion arms
    for (let ai = arms.length - 1; ai >= 1; ai--) {
      const A = arms[ai];
      levArmPath(ctx, A.off, thetaEnd, time, cx, cy, thetaMax, Rmax, b, steps);
      ctx.strokeStyle = `rgba(74,134,192,${A.glow.toFixed(3)})`;
      ctx.lineWidth = 14;
      ctx.stroke();
      ctx.strokeStyle = `rgba(${A.col[0]},${A.col[1]},${A.col[2]},${A.core.toFixed(3)})`;
      ctx.lineWidth = A.w;
      ctx.stroke();
    }

    // dominant leviathan spine: broad glow + ivory core + offset filaments
    const D = arms[0];
    levArmPath(ctx, D.off, thetaEnd, time, cx, cy, thetaMax, Rmax, b, steps);
    ctx.strokeStyle = "rgba(74,134,192,0.070)";
    ctx.lineWidth = 22;
    ctx.stroke();
    ctx.strokeStyle = "rgba(229,215,189,0.10)";
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,251,240,0.62)";
    ctx.lineWidth = D.w;
    ctx.stroke();

    // feathered filaments around the spine
    for (let k = 1; k <= 3; k++) {
      const dir = k % 2 ? 1 : -1;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const th = thetaEnd * (i / steps);
        const [x, y] = levPt(th, D.off, time, cx, cy, thetaMax, Rmax, b);
        const [x2, y2] = levPt(th + 0.01, D.off, time, cx, cy, thetaMax, Rmax, b);
        const dx = x2 - x, dy = y2 - y, dl = Math.hypot(dx, dy) || 1;
        const off = dir * (4 + k * 5) * Math.sin(th * 3 + time * 0.5 + k);
        const px = x + (-dy / dl) * off, py = y + (dx / dl) * off;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.strokeStyle = `rgba(74,134,192,${(0.15 - k * 0.028).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // vertebrae / fin rays along the dominant arm
    ctx.beginPath();
    for (let i = 6; i < steps; i += 11) {
      const th = thetaEnd * (i / steps);
      const [x, y] = levPt(th, D.off, time, cx, cy, thetaMax, Rmax, b);
      const [x2, y2] = levPt(th + 0.012, D.off, time, cx, cy, thetaMax, Rmax, b);
      const dx = x2 - x, dy = y2 - y, dl = Math.hypot(dx, dy) || 1;
      const nx = -dy / dl, ny = dx / dl;
      const l1 = 5 + 6 * Math.sin(i * 0.7 + time);
      const l2 = 3 + 4 * Math.cos(i * 0.5 + time * 0.8);
      ctx.moveTo(x + nx * l1, y + ny * l1);
      ctx.lineTo(x - nx * l2, y - ny * l2);
      if (i % 44 === 6) {
        ctx.moveTo(x + nx * (l1 + 2), y + ny * (l1 + 2));
        ctx.lineTo(x + nx * (l1 + 5), y + ny * (l1 + 5));
      }
    }
    ctx.strokeStyle = "rgba(229,215,189,0.26)";
    ctx.lineWidth = 0.85;
    ctx.stroke();

    // bioluminescent beads on the spine
    for (let i = 18; i < steps; i += 38) {
      const th = thetaEnd * (i / steps);
      const [x, y] = levPt(th, D.off, time, cx, cy, thetaMax, Rmax, b);
      const pulse = 0.55 + 0.45 * Math.sin(time * 1.7 + i * 0.2);
      ctx.fillStyle = `rgba(194,58,50,${(0.30 + 0.35 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, 2.2 + 1.4 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,251,240,${(0.25 * pulse).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // swimming particles follow the arms, only where the spiral exists
    for (const p of lev.parts) {
      const A = arms[p.arm] || D;
      let th = (p.phase + time * p.speed) % thetaMax;
      if (th > thetaEnd) continue;
      const [x, y] = levPt(th, A.off, time, cx, cy, thetaMax, Rmax, b);
      const isRed = p.kind > 0.94;
      const isGold = p.kind > 0.72 && p.kind <= 0.94;
      const col = isRed ? [194, 58, 50] : isGold ? [229, 215, 189] : [140, 190, 230];
      const al = (0.25 + p.size * 0.22);
      ctx.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${Math.min(0.8, al).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // central eye
    const pulse = 0.5 + 0.5 * Math.sin(time * 1.3);
    const eye = ctx.createRadialGradient(cx, cy, 0, cx, cy, 70 + 12 * pulse);
    eye.addColorStop(0, `rgba(255,251,240,${(0.55 + 0.15 * pulse).toFixed(3)})`);
    eye.addColorStop(0.22, "rgba(74,134,192,0.28)");
    eye.addColorStop(1, "rgba(1,62,117,0)");
    ctx.fillStyle = eye;
    ctx.beginPath();
    ctx.arc(cx, cy, 90, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(194,58,50,0.45)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(cx, cy, 12 + 4 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,251,240,0.9)";
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // growth head: bright seed at the drawing frontier
    if (g > 0.015 && g < 0.998) {
      const [hx, hy] = levPt(thetaEnd, D.off, time, cx, cy, thetaMax, Rmax, b);
      const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, 34);
      hg.addColorStop(0, "rgba(255,251,240,0.85)");
      hg.addColorStop(0.24, "rgba(74,134,192,0.35)");
      hg.addColorStop(1, "rgba(1,62,117,0)");
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(hx, hy, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,251,240,0.95)";
      ctx.beginPath();
      ctx.arc(hx, hy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // a living bead keeps travelling once fully grown
    if (g >= 0.998) {
      const th = (time * 0.32) % thetaMax;
      const [tx, ty] = levPt(th, D.off, time, cx, cy, thetaMax, Rmax, b);
      const tg = ctx.createRadialGradient(tx, ty, 0, tx, ty, 26);
      tg.addColorStop(0, "rgba(255,251,240,0.75)");
      tg.addColorStop(0.3, "rgba(74,134,192,0.30)");
      tg.addColorStop(1, "rgba(1,62,117,0)");
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.arc(tx, ty, 26, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function startLeviathan() {
    levSetup();
    lev.visible = true;
    lev.start = performance.now();
    if (SHOT || REDUCED) {
      drawLeviathan(9.6, true);
      return;
    }
    if (lev.running) return;
    lev.running = true;
    const tick = (now) => {
      if (!lev.visible) {
        lev.running = false;
        lev.raf = null;
        return;
      }
      lev.raf = requestAnimationFrame(tick);
      drawLeviathan((now - lev.start) / 1000, false);
    };
    lev.raf = requestAnimationFrame(tick);
  }

  function stopLeviathan() {
    lev.visible = false;
    lev.running = false;
    if (lev.raf) cancelAnimationFrame(lev.raf);
    lev.raf = null;
  }

  // ============================================================
  // 12. SLIDE CONTROLLER
  // ============================================================
  function buildDots() {
    dotsWrap.innerHTML = "";
    slides.forEach((s, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", `slide ${i + 1}`);
      b.addEventListener("click", () => showSlide(i));
      dotsWrap.appendChild(b);
    });
  }

  function updateDots() {
    Array.from(dotsWrap.children).forEach((b, i) => b.classList.toggle("on", i === current));
  }

  function restartCosmicZoom() {
    const img = document.getElementById("cosmicImg");
    if (!img || SHOT || REDUCED) return;
    img.style.animation = "none";
    void img.offsetWidth;
    img.style.animation = "";
  }

  function enterSlide(i) {
    stopCover();
    if (galleryTimer) { clearInterval(galleryTimer); galleryTimer = null; }
    if (i === 18) startQminPreview();
    else stopQminPreview();
    if (i === 20) startLeviathan();
    else stopLeviathan();
    switch (i) {
      case 0:
        if (SHOT) drawCover(0); else startCover();
        break;
      case 1:
        state.galleryDepth = Number(document.getElementById("galleryDepth").value) || 2;
        document.getElementById("galleryDepthVal").textContent = state.galleryDepth;
        if (SHOT) drawGallery(state.galleryDepth); else animateGallery(state.galleryDepth);
        break;
      case 2:
        drawDerive();
        break;
      case 3:
        drawSpectrum();
        break;
      case 4:
        updateCoastReadout();
        drawCoast();
        drawCoastLog();
        break;
      case 5:
        drawTwoCoasts();
        break;
      case 6:
        break; // sea surface — static images
      case 7:
        restartCosmicZoom();
        break;
      default:
        break;
    }
  }

  // Page numbers are derived from the live slide count so adding/removing
  // slides never leaves a stale "NN / 10" behind.
  function fillPageNumbers() {
    const total = String(slides.length).padStart(2, "0");
    slides.forEach((s, i) => {
      const n = String(i + 1).padStart(2, "0");
      s.querySelectorAll(".slide-foot .accent, .pageno").forEach(el => {
        el.textContent = n + " / " + total;
      });
    });
  }

  function showSlide(i, { fromUser = true } = {}) {
    if (qmin.phase === "warp") return; // commit to the jump once started
    i = Math.max(0, Math.min(slides.length - 1, i));
    current = i;
    slides.forEach((s, idx) => {
      const on = idx === i;
      s.classList.toggle("active", on);
      s.classList.toggle("visible", on);
      s.setAttribute("aria-hidden", on ? "false" : "true");
    });
    if (nowEl) nowEl.textContent = String(i + 1).padStart(2, "0");
    if (totalEl) totalEl.textContent = String(slides.length).padStart(2, "0");
    updateDots();
    enterSlide(i);
    try {
      const u = new URL(location.href);
      u.searchParams.set("slide", String(i + 1));
      history.replaceState(null, "", u.toString());
    } catch (e) { /* ignore */ }
  }

  function nextSlide() { if (current < slides.length - 1) showSlide(current + 1); }
  function prevSlide() { if (current > 0) showSlide(current - 1); }

  function isDeckActive() { return !viewport.classList.contains("dismissed"); }

  function dismissDeck() {
    if (!isDeckActive()) return;
    viewport.classList.add("dismissed");
    if (returnBtn) returnBtn.hidden = false;
    stopCover();
    stopQminPreview();
    stopLeviathan();
    // let the existing 3D app know it can resume its render loop
    window.dispatchEvent(new CustomEvent("vvv-intro-dismissed"));
  }

  function reopenDeck() {
    // Resume where the deck was dismissed — the talk enters the 3D view
    // mid-deck (slide 18) and must come back to the same place.
    viewport.classList.remove("dismissed");
    if (returnBtn) returnBtn.hidden = true;
    showSlide(current);
  }

  // ============================================================
  // 13. EVENTS
  // ============================================================
  buildDots();
  if (totalEl) totalEl.textContent = String(slides.length).padStart(2, "0");

  // nav buttons + dots
  viewport.querySelectorAll("[data-dir]").forEach(b => {
    b.addEventListener("click", () => {
      const d = Number(b.getAttribute("data-dir"));
      if (d > 0) nextSlide(); else prevSlide();
    });
  });
  viewport.querySelectorAll("[data-next]").forEach(b => b.addEventListener("click", nextSlide));
  const cta = document.getElementById("ctaEnter");
  if (cta) cta.addEventListener("click", (e) => {
    e.stopPropagation();
    enterQmin3D();
  });
  if (returnBtn) returnBtn.addEventListener("click", reopenDeck);
  const coverStart = document.querySelector(".cover-start");
  if (coverStart) coverStart.addEventListener("click", requestDeckFullscreen);
  const deckFs = document.getElementById("deckFs");
  if (deckFs) deckFs.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleDeckFullscreen();
  });

  // keyboard
  document.addEventListener("keydown", (e) => {
    if (!isDeckActive()) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.isContentEditable) && e.key.indexOf("Arrow") === 0) return;
    const k = e.key;
    if (t && t.id === "ctaEnter" && (k === "Enter" || k === " ")) return;
    if (k === "f" || k === "F") {
      e.preventDefault();
      toggleDeckFullscreen();
      return;
    }
    if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"].includes(k)) {
      e.preventDefault();
      if (k === "Enter" && e.target && e.target.tagName === "INPUT") return;
      nextSlide();
    } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(k)) {
      e.preventDefault(); prevSlide();
    } else if (k === "Home") {
      e.preventDefault(); showSlide(0);
    } else if (k === "End") {
      e.preventDefault(); showSlide(slides.length - 1);
    } else if (k === "Escape") {
      e.preventDefault(); dismissDeck();
    }
  });

  // wheel
  let wheelAcc = 0, wheelLock = 0;
  viewport.addEventListener("wheel", (e) => {
    if (!isDeckActive()) return;
    e.preventDefault();
    const now = performance.now();
    if (now < wheelLock) return;
    wheelAcc += e.deltaY;
    if (Math.abs(wheelAcc) > 60) {
      if (wheelAcc > 0) nextSlide(); else prevSlide();
      wheelAcc = 0;
      wheelLock = now + 650;
    }
  }, { passive: false });

  // touch
  let touchX = 0, touchY = 0, touchT = 0;
  viewport.addEventListener("touchstart", (e) => {
    if (!isDeckActive()) return;
    const t = e.changedTouches[0];
    touchX = t.clientX; touchY = t.clientY; touchT = performance.now();
  }, { passive: true });
  viewport.addEventListener("touchend", (e) => {
    if (!isDeckActive()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchX, dy = t.clientY - touchY;
    const dt = performance.now() - touchT;
    if (dt > 900) return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) nextSlide(); else prevSlide();
    } else if (Math.abs(dy) > 60) {
      if (dy < 0) nextSlide(); else prevSlide();
    }
  }, { passive: true });

  // gallery depth slider
  const gDepth = document.getElementById("galleryDepth");
  if (gDepth) {
    gDepth.addEventListener("input", () => {
      state.galleryDepth = Number(gDepth.value);
      document.getElementById("galleryDepthVal").textContent = state.galleryDepth;
      if (galleryTimer) { clearInterval(galleryTimer); galleryTimer = null; }
      drawGallery(state.galleryDepth);
    });
  }

  // coastline box slider
  const cEps = document.getElementById("coastEps");
  if (cEps) {
    cEps.addEventListener("input", () => {
      state.coastK = Number(cEps.value);
      updateCoastReadout();
      drawCoast();
    });
  }

  // ============================================================
  // 14. BOOT
  // ============================================================
  loadCoast();
  fillPageNumbers();

  const params = QS;
  const skipIntro = params.get("intro") === "0";

  const startAt = Math.max(0, Math.min(slides.length - 1, (Number(params.get("slide")) || 1) - 1));
  showSlide(startAt);

  if (skipIntro) {
    // dismiss without transition flash (bookmarked entry to the 3D view)
    viewport.classList.add("dismissed");
    if (returnBtn) returnBtn.hidden = false;
    stopCover();
  } else {
    if (returnBtn) returnBtn.hidden = true;
  }

  // If the user came back from the 3D view via the header button, the deck
  // reopens at slide 0 (reopenDeck handles it).
  window.addEventListener("vvv-intro-reopen", reopenDeck);
})();
