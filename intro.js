/* VVV intro deck — presentation overlay for the L2/L3 visualization.
 *
 * Contents (10 slides):
 *   00 cover · 01 fractal gallery · 02 decomposition/scaling · 03 dimension derivation
 *   04 dimension spectrum · 05 UK coastline box-counting · 06 statistical self-similarity
 *   07 definition & scale caveat · 08 multifractal bridge · 09 enter visualization
 *
 * Fixed 1920x1080 stage, scaled as a whole (frontend-slides rules).
 * All visualizations are hand-drawn on canvas; no external dependencies.
 */
(() => {
  "use strict";

  // ============================================================
  // 0. CONSTANTS + DOM
  // ============================================================
  const viewport = document.getElementById("introDeck");
  if (!viewport) return;

  const QS = new URLSearchParams(location.search);
  const SHOT = QS.get("shot") === "1"; // static screenshot mode: no reveal/motion delays
  if (SHOT) viewport.classList.add("reveal-instant");

  const stage = document.getElementById("deckStage");
  const slides = Array.from(viewport.querySelectorAll(".slide"));
  const dotsWrap = document.getElementById("deckDots");
  const nowEl = document.getElementById("deckNow");
  const totalEl = document.getElementById("deckTotal");
  const returnBtn = document.getElementById("introReturn");

  const C = {
    ink: "#e8f0f9", dim: "#c9d5e4", muted: "#8593a7", faint: "#4e5c72",
    ice: "#8fd0ff", iceDim: "#5e87ad", coral: "#e0664c", gold: "#e8c07a",
    line: "rgba(124,164,214,0.16)", lineStrong: "rgba(124,164,214,0.30)",
    bg: "#05070d",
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
    let pts = [[0, 0], [1, 0]];
    for (let it = 0; it < level; it++) {
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const ax = x0 + (x1 - x0) / 3, ay = y0 + (y1 - y0) / 3;
        const bx = x0 + 2 * (x1 - x0) / 3, by = y0 + 2 * (y1 - y0) / 3;
        const vx = bx - ax, vy = by - ay;
        const ca = Math.cos(-Math.PI / 3), sa = Math.sin(-Math.PI / 3);
        const px = ax + vx * ca - vy * sa;
        const py = ay + vx * sa + vy * ca;
        out.push([ax, ay], [px, py], [bx, by]);
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    return pts;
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
    const pad = 26;
    const pts = kochPoints(level);
    const scale = Math.min((w - pad * 2) / 1.0, (h - pad * 2) / (h / w));
    const yBase = h * 0.62;
    const xf = (x, y) => [pad + x * (w - pad * 2), yBase - y * (w - pad * 2) * 0.9];
    // faint baseline
    ctx.strokeStyle = "rgba(124,164,214,0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad, yBase); ctx.lineTo(w - pad, yBase); ctx.stroke();
    glowPath(ctx, pts, xf, C.ice, 1.6, 0.14);
    // endpoints
    for (const t of [0, 1]) {
      const p = xf(t, 0);
      ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, Math.PI * 2);
      ctx.fillStyle = C.coral; ctx.fill();
    }
  }

  function sierpinskiTri(ctx, x, y, size, depth, color, alpha = 1) {
    if (depth <= 0) {
      const h = size * Math.sqrt(3) / 2;
      ctx.beginPath();
      ctx.moveTo(x, y - size * 0.57735);
      ctx.lineTo(x - size / 2, y + h - size * 0.57735);
      ctx.lineTo(x + size / 2, y + h - size * 0.57735);
      ctx.closePath();
      ctx.fillStyle = color.replace("ALPHA", alpha);
      ctx.fill();
      ctx.strokeStyle = "rgba(232,240,249,0.16)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
      return;
    }
    const half = size / 2;
    const h = size * Math.sqrt(3) / 2;
    sierpinskiTri(ctx, x, y, half, depth - 1, color, alpha);
    sierpinskiTri(ctx, x - size / 4, y + h / 2, half, depth - 1, color, alpha);
    sierpinskiTri(ctx, x + size / 4, y + h / 2, half, depth - 1, color, alpha);
  }

  function drawSierpCard(canvas, depth) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const size = Math.min(w * 0.80, h * 0.95);
    const x = w / 2, y = (h - size * 0.866) / 2 + size * 0.02;
    sierpinskiTri(ctx, x, y + size * 0.57735, size, depth, "rgba(143,208,255,ALPHA)", 0.16);
  }

  function drawSierpDecomp(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const size = Math.min(w * 0.72, h * 0.95);
    const x = w / 2, y = (h - size * 0.866) / 2 + size * 0.03;
    // big outline
    const hgt = size * Math.sqrt(3) / 2;
    ctx.strokeStyle = "rgba(143,208,255,0.45)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - size / 2, y + hgt);
    ctx.lineTo(x + size / 2, y + hgt);
    ctx.closePath(); ctx.stroke();
    // three half copies, tinted
    const half = size / 2;
    const cols = ["#8fd0ff", "#e8c07a", "#e0664c"];
    const centers = [
      [x, y + size * 0.57735 / 2 - half * 0.57735],
      [x - size / 4, y + hgt / 2 + (half * Math.sqrt(3) / 2) / 2],
      [x + size / 4, y + hgt / 2 + (half * Math.sqrt(3) / 2) / 2],
    ];
    // draw the three half-size triangles explicitly (filled)
    const tri = (cx, cy, s, col) => {
      const hh = s * Math.sqrt(3) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - s * 0.57735);
      ctx.lineTo(cx - s / 2, cy + hh - s * 0.57735);
      ctx.lineTo(cx + s / 2, cy + hh - s * 0.57735);
      ctx.closePath();
      ctx.fillStyle = col + "22"; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1.1; ctx.stroke();
    };
    tri(centers[0][0], centers[0][1], half, cols[0]);
    tri(centers[1][0], centers[1][1], half, cols[1]);
    tri(centers[2][0], centers[2][1], half, cols[2]);
  }

  function drawKochDecomp(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const pad = 28, yBase = h * 0.6;
    const pts = kochPoints(1); // 4 segments
    const cols = ["#8fd0ff", "#e8c07a", "#e0664c", "#9fb0c4"];
    for (let i = 0; i < pts.length - 1; i++) {
      const seg = [pts[i], pts[i + 1]];
      const xf = (x, y) => [pad + x * (w - pad * 2), yBase - y * (w - pad * 2) * 0.9];
      pathFrom(ctx, seg, xf);
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.stroke();
    }
    // full curve faint
    pathFrom(ctx, pts, (x, y) => [pad + x * (w - pad * 2), yBase - y * (w - pad * 2) * 0.9]);
    ctx.strokeStyle = "rgba(232,240,249,0.18)"; ctx.lineWidth = 1; ctx.stroke();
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
    const colors = ["#2a4d74", "#3f6a94", "#5e87ad", "#8fd0ff", "#e8c07a", "#e0664c"];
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
  function drawGallery(depth) {
    drawKochCard(document.getElementById("gKoch"), Math.min(6, depth + 1));
    drawSierpCard(document.getElementById("gSierp"), Math.min(6, depth));
    drawTreeCard(document.getElementById("gTree"), Math.min(8, depth + 2));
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
    const cols = ["#8fd0ff", "#e8c07a"];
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
    const cols = ["#8fd0ff", "#e8c07a", "#e0664c", "#9fb0c4"];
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
      { pts: [top, ur, mid, ul], col: "#8fd0ff" },     // top
      { pts: [ur, lr, bot, mid], col: "#e8c07a" },     // right
      { pts: [ul, mid, bot, ll], col: "#e0664c" },     // left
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

  function drawSierpMassCard(canvas) {
    const c = ctx2d(canvas); if (!c) return;
    const { ctx, w, h } = c;
    const size = Math.min(w * 0.7, h * 0.86);
    const x = w / 2, y = (h - size * 0.866) / 2 + size * 0.02;
    const half = size / 2;
    const hgt = size * Math.sqrt(3) / 2;
    const cols = ["#8fd0ff", "#e8c07a", "#e0664c"];
    const centers = [
      [x, y + size * 0.57735 / 2 - half * 0.57735],
      [x - size / 4, y + hgt / 2 + (half * Math.sqrt(3) / 2) / 2],
      [x + size / 4, y + hgt / 2 + (half * Math.sqrt(3) / 2) / 2],
    ];
    for (let i = 0; i < 3; i++) {
      const [cx, cy] = centers[i];
      const hh = half * Math.sqrt(3) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - half * 0.57735);
      ctx.lineTo(cx - half / 2, cy + hh - half * 0.57735);
      ctx.lineTo(cx + half / 2, cy + hh - half * 0.57735);
      ctx.closePath();
      ctx.fillStyle = cols[i] + "33"; ctx.fill();
      ctx.strokeStyle = cols[i]; ctx.lineWidth = 1.2; ctx.stroke();
    }
    ctx.font = `15px ${FONT_MONO}`; ctx.textAlign = "center";
    ctx.fillStyle = C.muted; ctx.fillText("3 个 · 每个 1/3 质量", w / 2, h - 14);
  }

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
    ctx.strokeStyle = "rgba(124,164,214,0.16)"; ctx.lineWidth = 1;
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
      if (current === 5) { drawCoast(); drawCoastLog(); }
      return;
    }
    fetch("data/uk_coastline.json?v=1", { cache: "force-cache" })
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(d => {
        coastData = d;
        updateCoastReadout();
        if (current === 5) { drawCoast(); drawCoastLog(); }
      })
      .catch(e => {
        coastErr = e;
        if (current === 5) { drawCoast(); drawCoastLog(); }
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
    const pad = 34;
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
    ctx.fillStyle = "rgba(143,208,255,0.085)";
    for (const key of cells) {
      const [ix, iy] = key.split(",").map(Number);
      const x = b.minX + ix * eps, y = b.minY + iy * eps;
      const p = xf(x, y);
      ctx.fillRect(p[0], p[1] - eps * scale, eps * scale, eps * scale);
    }
    // grid lines
    ctx.strokeStyle = "rgba(124,164,214,0.16)";
    ctx.lineWidth = 0.7;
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
    ctx.strokeStyle = "rgba(143,208,255,0.20)"; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = C.ice; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();

    // corner readout
    const row = coastData.rows.find(r => r[0] === k) || coastData.rows[0];
    const N = row ? row[2] : cells.size;
    ctx.font = `13px ${FONT_MONO}`;
    ctx.textAlign = "left";
    ctx.fillStyle = C.iceDim;
    ctx.fillText(`box ε = 2^-${k} = ${eps.toFixed(4)}`, 16, 24);
    ctx.fillStyle = C.ink;
    ctx.font = `22px ${FONT_MONO}`;
    ctx.fillText(`N(ε) = ${N}`, 16, 52);
    ctx.font = `13px ${FONT_MONO}`;
    ctx.fillStyle = C.faint;
    ctx.fillText("touched boxes highlighted", 16, 74);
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
    ctx.strokeStyle = "rgba(124,164,214,0.25)"; ctx.lineWidth = 1;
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
    ctx.strokeStyle = "rgba(224,102,76,0.85)"; ctx.lineWidth = 1.6;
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
      ctx.fillStyle = inFit ? C.ice : "rgba(133,147,167,0.55)";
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
    ctx.fillText(`fit k = ${k0}…${k1}`, w - mr - 150, mt + 38);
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
    ctx.strokeStyle = "rgba(143,208,255,0.18)"; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = C.ice; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
    // frame
    ctx.strokeStyle = "rgba(124,164,214,0.20)"; ctx.lineWidth = 1;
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
      ctx.strokeStyle = "rgba(124,164,214,0.15)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.strokeStyle = C.ice; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      if (i === 0) {
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      } else if (i === 1) {
        // a tube: two horizontal edges + shading
        ctx.fillStyle = "rgba(143,208,255,0.10)";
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
    ctx.strokeStyle = "rgba(124,164,214,0.25)"; ctx.lineWidth = 1;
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
    ctx.strokeStyle = "rgba(232,192,122,0.8)"; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.4; ctx.stroke();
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
    ctx.strokeStyle = "rgba(124,164,214,0.10)";
    for (const r of [R * 1.28, R * 1.55, R * 1.9]) {
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    }
    // snowflake
    const pts = kochSnowflake(4);
    const rot = t * 0.00004;
    const xf = (x, y) => {
      const ca = Math.cos(rot), sa = Math.sin(rot);
      return [cx + (x * ca - y * sa) * R, cy + (x * sa + y * ca) * R];
    };
    pathFrom(ctx, pts, xf);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(143,208,255,0.10)"; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = "rgba(143,208,255,0.42)"; ctx.lineWidth = 1.1; ctx.stroke();
    // inner triangle
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = rot + k * 2 * Math.PI / 3 + Math.PI / 2;
      const x = cx + Math.cos(a) * R * 0.45, y = cy + Math.sin(a) * R * 0.45;
      if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = "rgba(224,102,76,0.35)"; ctx.lineWidth = 1; ctx.stroke();
    // core
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.22);
    g.addColorStop(0, "rgba(143,208,255,0.55)");
    g.addColorStop(1, "rgba(143,208,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2); ctx.fill();
    // small dots
    for (let i = 0; i < 26; i++) {
      const a = i * 2.399, r = R * (0.5 + 0.5 * ((i * 37) % 26) / 26);
      const x = cx + Math.cos(a + rot * 0.6) * r;
      const y = cy + Math.sin(a + rot * 0.6) * r;
      ctx.fillStyle = i % 5 === 0 ? "rgba(232,192,122,0.7)" : "rgba(143,208,255,0.35)";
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

  function enterSlide(i) {
    stopCover();
    if (galleryTimer) { clearInterval(galleryTimer); galleryTimer = null; }
    switch (i) {
      case 0:
        if (SHOT) drawCover(0); else startCover();
        break;
      case 1:
        state.galleryDepth = Number(document.getElementById("galleryDepth").value) || 4;
        document.getElementById("galleryDepthVal").textContent = state.galleryDepth;
        if (SHOT) drawGallery(state.galleryDepth); else animateGallery(state.galleryDepth);
        break;
      case 2:
        drawSierpDecomp(document.getElementById("sierpDecomp"));
        drawKochDecomp(document.getElementById("kochDecomp"));
        break;
      case 3:
        drawDerive();
        break;
      case 4:
        drawSpectrum();
        break;
      case 5:
        updateCoastReadout();
        drawCoast();
        drawCoastLog();
        break;
      case 6:
        drawZoomPanels();
        break;
      case 7:
        drawCoil();
        break;
      case 8:
        drawMF();
        break;
      default:
        break;
    }
  }

  function showSlide(i, { fromUser = true } = {}) {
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
    // let the existing 3D app know it can resume its render loop
    window.dispatchEvent(new CustomEvent("vvv-intro-dismissed"));
  }

  function reopenDeck() {
    viewport.classList.remove("dismissed");
    if (returnBtn) returnBtn.hidden = true;
    showSlide(0);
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
  viewport.querySelectorAll("[data-skip]").forEach(b => b.addEventListener("click", dismissDeck));
  viewport.querySelectorAll(".deck-skip").forEach(b => b.addEventListener("click", dismissDeck));
  const cta = document.getElementById("ctaEnter");
  if (cta) cta.addEventListener("click", dismissDeck);
  if (returnBtn) returnBtn.addEventListener("click", reopenDeck);

  // keyboard
  document.addEventListener("keydown", (e) => {
    if (!isDeckActive()) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.isContentEditable) && e.key.indexOf("Arrow") === 0) return;
    const k = e.key;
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
