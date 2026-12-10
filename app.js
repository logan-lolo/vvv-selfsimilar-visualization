/* VVV void q-weight interactive viewer (L2 / L3).
 *
 * Data: data/meta.json        L3 particle-cell field (l = 5<l>), curves, LUT
 *       data/L3_l5_cells.bin  float32 [x, y, z, p] x N
 *       data/L2_meta.json     L2 particle-cell field (exact; CIC fallback)
 *       data/L2_l5_cells.bin
 *
 * Selection at q: w_i = p_i^q; the brightest cells carrying 50% of the total
 * weight are drawn as Gaussian light sources, linked to their spatial
 * neighbours by glowing filaments (screen-space fat lines).
 */
(() => {
  "use strict";

  const V = 12; // asset/data cache-bust
  const LEVELS = {
    L2: { meta: `data/L2_meta.json?v=${V}`, bin: `data/L2_l5_cells.bin?v=${V}` },
    L3: { meta: `data/meta.json?v=${V}`, bin: `data/L3_l5_cells.bin?v=${V}` },
  };
  const params = new URLSearchParams(location.search);
  const SHOT_MODE = params.get("shot") === "1";
  let currentLevel = params.get("level") === "L2" ? "L2" : "L3";
  const levelCache = new Map();
  const levelPending = new Map();
  let mountSeq = 0;

  const COL_RED = "#C23A32";

  const state = {
    q: 1.25, a: 2.202, f: 2.153, vmin: -3,
    refN50: null, refLum: null, gain: 1, totalW: 0,
  };
  const stats = { n50: 5280, neff: 317 };
  const SWEEP_SECONDS = 18;
  let sweepOn = false, sweepRAF = null, sweepStartMs = 0, sweepLastMs = 0;

  let meta = null, N = 0;
  let Q_MIN = 0.25, Q_MAX = 1.25;
  let X0 = 2.05, X1 = 3.15, Y0 = 2.0, Y1 = 3.0, TICK = 0.2;
  let FRH = 1.85;          // orthographic frustum height (world units)
  let scaleBarWorld = 0.2;
  let FIL_R = 0.06;        // neighbour radius (Mpc/h), ~3 cell lengths

  let bX, bY, bZ, pArr, lnpS, order, workW;
  let alphaLocal = null;
  let lut = null;
  const _pickMat = new THREE.Matrix4();

  // three.js
  let renderer = null, scene = null, camera = null, controls = null;
  let cineDive = null; // { pending, start, from, to, dur } — p19 god-view dive
  const refLines = []; // box + wire-sphere reference frame (hidden in p19 mode)
  let selPosAttr, selColAttr, selPos, selCol, selMat, selGlowMat;
  let selCoreGeo, selGlowGeo, selCoreSizeAttr, selGlowSizeAttr;
  let coreSizeArr, glowSizeArr;

  // filaments (fat screen-space lines)
  const FIL_K = 2;
  const FIL_SEG = 6;         // segments per edge
  const FIL_MAXSEG = 120000;
  const FIL_CFG = {
    thin: {
      core: 1.25, glow: 4.0, coreOp: 0.95, glowOp: 0.08, gain: 1.7,
      prof: (t) => 0.78 + 0.22 * Math.pow(Math.abs(t - 0.5) * 2, 1.2),
    },
    bow: {
      core: 1.9, glow: 6.0, coreOp: 0.90, glowOp: 0.09, gain: 1.9,
      prof: (t) => 0.08 + 0.92 * Math.pow(Math.abs(t - 0.5) * 2, 1.45),
    },
    thick: {
      core: 2.7, glow: 8.5, coreOp: 0.80, glowOp: 0.10, gain: 1.35,
      prof: (t) => 0.78 + 0.22 * Math.pow(Math.abs(t - 0.5) * 2, 1.2),
    },
  };
  let filOn = params.get("fil") !== "0";
  let filVariant = ["bow", "thick"].includes(params.get("fil"))
    ? params.get("fil") : "thin";
  let filGeo = null, filCore = null, filGlow = null;
  let filCoreMat = null, filGlowMat = null;

  // volume rendering
  let VOL_RES = 80;
  const STEPS = 96;
  let volOn = params.get("vol") === "1";
  let volTex = null, volMesh = null, volMat = null, volData = null;
  let fieldA = null, fieldB = null, splIdx = null, splW = null;
  let alphaLut = null, volLast = 0, volTimer = null, volPending = null;

  // chart
  const fc = document.getElementById("fchart");
  const cctx = fc.getContext("2d");
  const lay = { W: 0, H: 0, ml: 44, mr: 12, mt: 12, mb: 34 };

  const $ = (id) => document.getElementById(id);
  const fmt = (v) => Math.round(v).toLocaleString("en-US");

  // fast log10 (volume build)
  const _fbuf = new Float32Array(1);
  const _ibuf = new Int32Array(_fbuf.buffer);
  const _log2L = new Float32Array(2048);
  for (let i = 0; i < 2048; i++) _log2L[i] = Math.log2(1 + i / 2048);
  function fastLog10(x) {
    _fbuf[0] = x;
    const b = _ibuf[0];
    const e = ((b >>> 23) & 0xff) - 127;
    const m = (b >>> 12) & 2047;
    return (e + _log2L[m]) * 0.3010299956639812;
  }

  init();

  async function init() {
    setupStaticUI();
    try {
      await loadAndMount(currentLevel);
      animate();
    } catch (err) {
      showError(err);
    }
  }

  // ------------------------------------------------------- level plumbing
  async function fetchLevelData(name) {
    const lvl = LEVELS[name] ? name : "L3";
    const ld = LEVELS[lvl];
    let entry = levelCache.get(lvl);
    if (!entry) {
      // share one in-flight download between the viewer and the deck preview
      if (!levelPending.has(lvl)) {
        levelPending.set(lvl, Promise.all([
          fetch(ld.meta, { cache: "no-cache" }).then((r) => {
            if (!r.ok) throw new Error(ld.meta + " " + r.status);
            return r.json();
          }),
          fetch(ld.bin, { cache: "no-cache" }).then((r) => {
            if (!r.ok) throw new Error(ld.bin + " " + r.status);
            return r.arrayBuffer();
          }),
        ]).then(([m, buf]) => {
          const e = { meta: m, buf };
          levelCache.set(lvl, e);
          levelPending.delete(lvl);
          return e;
        }).catch((err) => {
          levelPending.delete(lvl);
          throw err;
        }));
      }
      entry = await levelPending.get(lvl);
    }
    return entry;
  }

  async function loadAndMount(name) {
    const lvl = LEVELS[name] ? name : "L3";
    const seq = ++mountSeq;
    $("loading").classList.remove("error");
    $("loading").classList.remove("hide");
    const entry = await fetchLevelData(lvl);
    if (seq !== mountSeq) return; // a newer mount request superseded this one
    mountLevel(lvl, entry.meta, entry.buf);
    $("loading").classList.add("hide");
  }

  function mountLevel(name, m, buf) {
    stopSweep();
    hidePick();
    teardown();
    cineDive = null;
    currentLevel = name;
    meta = m;
    lut = new Uint8Array(meta.cividis.flat());
    Q_MIN = meta.q_min ?? 0.25;
    Q_MAX = meta.q_max ?? 1.25;
    const ch = meta.chart || {};
    X0 = ch.x0 ?? 2.05;
    X1 = ch.x1 ?? 3.15;
    Y0 = ch.y0 ?? 2.0;
    Y1 = ch.y1 ?? 3.0;
    TICK = ch.tick ?? 0.2;
    FRH = meta.frh ?? 2.3125 * meta.lim;
    scaleBarWorld = meta.scalebar ?? 0.2;
    FIL_R = meta.fil_r ?? 3 * meta.l_eq;
    VOL_RES = meta.vol_res ?? 80;
    prepareCells(new Float32Array(buf));
    buildScene();
    layoutChart();
    drawChart();
    buildCbar();
    state.refN50 = null;
    state.refLum = null;
    state.gain = 1;
    const q0 = meta.q_fix ?? 1.25;
    setQ(q0, meta.a_fix, meta.f_fix, true);
    applySelection(q0);
    updateLevelUI();
    syncURL();
    window.__l3 = {
      state, stats, lut, scene, controls, camera, renderer, volMat, volMesh,
      updateVolume, updateFilaments, fastLog10, pickAt, hidePick,
      get selCoreGeo() { return selCoreGeo; },
      get volData() { return volData; },
      get volDims() { return [VOL_RES, VOL_RES, VOL_RES]; },
      get level() { return currentLevel; },
      get meta() { return meta; },
    };
  }

  function teardown() {
    if (volTimer) {
      clearTimeout(volTimer);
      volTimer = null;
      volPending = null;
    }
    if (scene) {
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          for (const mm of ms) {
            if (mm.map) mm.map.dispose();
            if (mm.dispose) mm.dispose();
          }
        }
      });
      scene = null;
    }
    if (volTex) { volTex.dispose(); volTex = null; }
    if (controls) { controls.dispose(); controls = null; }
    camera = null;
    selPosAttr = selColAttr = null;
    selPos = selCol = null;
    selMat = null;
    selGlowMat = null;
    selCoreGeo = selGlowGeo = null;
    selCoreSizeAttr = selGlowSizeAttr = null;
    coreSizeArr = glowSizeArr = null;
    filGeo = filCore = filGlow = filCoreMat = filGlowMat = null;
    volMesh = volMat = null;
    volData = null;
    fieldA = fieldB = splIdx = splW = null;
    refLines.length = 0;
  }

  function setRefVisible(on) {
    for (const o of refLines) o.visible = on;
  }

  function updateLevelUI() {
    const lv = meta.level || currentLevel;
    $("kicker").textContent = `VVV · Cosmic Web Survey — Void ${lv}`;
    $("title").textContent = `${lv} 空洞 · q 加权格点分布`;
    $("sub").textContent =
      `ℓ = 5⟨ℓ⟩ = ${meta.l_eq.toFixed(4)} Mpc h⁻¹ · ${fmt(N)} cells · ` +
      `${(meta.n_particles / 1e6).toFixed(1)}M particles`;
    $("tag-f").textContent = `${lv} · ℓ=5⟨ℓ⟩`;
    $("foot").innerHTML =
      `VVV void1 · ${lv} — ${fmt(meta.n_particles)} particles → ${fmt(N)} cells<br>` +
      `ℓ = ${meta.l_eq.toFixed(4)} Mpc h⁻¹ ≈ 5⟨ℓ⟩ · r ≤ 1.2 R<sub>void</sub>` +
      (meta.approx ? " · CIC 128³ 近似" : "");
    $("ov-title").textContent = `VOID ${lv} · CELL FIELD`;
    $("ov-unit").textContent =
      `坐标单位 Mpc h⁻¹ · 立方体 ${(2 * meta.lim).toFixed(meta.lim < 2 ? 1 : 0)}`;
    $("scaleblank").textContent = `${scaleBarWorld} Mpc h⁻¹`;
    $("loadtext").textContent = `LOADING ${fmt(N)} CELLS…`;
    document.title = `${lv} VOID · q-weighted cell field — VVV`;
    const qi = $("qinput");
    qi.min = Q_MIN;
    qi.max = Q_MAX;
    const qs = $("qslider");
    qs.min = Q_MIN;
    qs.max = Q_MAX;
    document.querySelectorAll("#levelseg button").forEach((b) => {
      b.classList.toggle("on", b.dataset.level === lv);
    });
    const sh = $("sweephint");
    if (sh) {
      sh.textContent =
        `${Q_MIN.toFixed(3)} → ${Q_MAX.toFixed(3)} · ${SWEEP_SECONDS} s`;
    }
  }

  function syncURL() {
    // Keep non-view params (intro / shot / slide) so deck bookmarks and
    // screenshot URLs survive a reload; only rewrite the 3D state keys.
    const p = new URLSearchParams(location.search);
    p.delete("level");
    p.delete("fil");
    p.delete("vol");
    if (currentLevel !== "L3") p.set("level", currentLevel);
    if (!filOn) p.set("fil", "0");
    else if (filVariant !== "thin") p.set("fil", filVariant);
    if (volOn) p.set("vol", "1");
    const qs = p.toString();
    history.replaceState(null, "", qs ? "?" + qs : location.pathname);
  }

  function showError(err) {
    const el = $("loading");
    el.classList.add("error");
    el.classList.remove("hide");
    el.innerHTML =
      "<p>数据加载失败：<br>" + String(err && err.message ? err.message : err) +
      "<br><br>请通过本地服务器打开，例如：<br>" +
      "<code>cd web/l3_qweight && python -m http.server 8010</code></p>";
    console.error(err);
  }

  // ---------------------------------------------------------------- data
  function prepareCells(f32) {
    N = meta.N;
    bX = new Float32Array(N);
    bY = new Float32Array(N);
    bZ = new Float32Array(N);
    pArr = new Float64Array(N);
    const amp = meta.l_eq; // jitter inside each own cell
    for (let i = 0; i < N; i++) {
      bX[i] = f32[4 * i] + (Math.random() - 0.5) * amp;
      bY[i] = f32[4 * i + 1] + (Math.random() - 0.5) * amp;
      bZ[i] = f32[4 * i + 2] + (Math.random() - 0.5) * amp;
      let p = f32[4 * i + 3];
      if (p <= 0) p = 1e-30;
      pArr[i] = p;
    }
    // local singularity exponent: alpha_i = ln(p_i / M_box) / ln(l / L_box)
    alphaLocal = new Float32Array(N);
    const lnRatio = Math.log(meta.l_eq / (meta.l_box || 1));
    const lnS = Math.log(meta.mass_frac || 1);
    if (lnRatio !== 0) {
      for (let i = 0; i < N; i++) {
        alphaLocal[i] = (Math.log(pArr[i]) + lnS) / lnRatio;
      }
    }
    order = new Uint32Array(N);
    for (let i = 0; i < N; i++) order[i] = i;
    order.sort((a, b) => pArr[b] - pArr[a]); // q > 0 keeps this order
    lnpS = new Float64Array(N);
    for (let k = 0; k < N; k++) lnpS[k] = Math.log(pArr[order[k]]);
    workW = new Float64Array(N);
  }

  // ---------------------------------------------------------------- q-min preview
  // A compact, deterministic sample of the raw L2 cell field for the deck's
  // last slide. Positions are normalised to [-1, 1]; colours follow the
  // scientific cividis LUT so the preview matches the 3D cell field.
  let qminSampleCache = null;

  function quantilesFromHist(vals, n, fracs) {
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    const B = 512;
    const hist = new Uint32Array(B);
    const span = Math.max(mx - mn, 1e-9);
    for (let i = 0; i < n; i++) {
      let b = Math.floor(((vals[i] - mn) / span) * B);
      if (b < 0) b = 0;
      else if (b >= B) b = B - 1;
      hist[b]++;
    }
    const out = new Float64Array(fracs.length);
    let need = fracs[0] * n, cum = 0, fi = 0;
    for (let b = 0; b < B && fi < fracs.length; b++) {
      cum += hist[b];
      while (fi < fracs.length && cum >= fracs[fi] * n) {
        out[fi] = mn + ((b + 0.5) / B) * span;
        fi++;
      }
    }
    while (fi < fracs.length) out[fi++] = mx;
    return out;
  }

  async function qminSample(maxN = 46000) {
    maxN = Math.max(4000, Math.min(320000, maxN | 0));
    if (qminSampleCache && qminSampleCache.n <= maxN) return qminSampleCache;
    const entry = await fetchLevelData("L2");
    const m = entry.meta;
    const f32 = new Float32Array(entry.buf);
    const nAll = m.N | 0;
    const lim = m.lim || 7.5;
    const want = Math.min(maxN, nAll);

    // log-mass history -> robust display range and bright-cell threshold
    const lnp = new Float32Array(nAll);
    for (let i = 0; i < nAll; i++) {
      const p = f32[4 * i + 3];
      lnp[i] = Math.log(p > 0 ? p : 1e-30);
    }
    const qt = quantilesFromHist(lnp, nAll, [0.04, 0.90, 0.9995]);
    const lo = qt[0], thr = qt[1], hi = Math.max(qt[2], lo + 1e-6);
    const span = Math.max(hi - lo, 1e-6);
    const lut = new Uint8Array(m.cividis.flat());

    const pos = new Float32Array(want * 3);
    const col = new Uint8Array(want * 3);
    const lum = new Float32Array(want);
    // deterministic in-cell jitter (same idea as the 3D view): cell centres
    // alone produce a visible lattice/moiré when hundreds of thousands of
    // regular grid cells are projected to screen space.
    const cellJit = (m.l_eq || 0.02) / lim;
    const hash = (i, salt) => {
      let x = (Math.imul(i + 1, 0x9E3779B1) ^ Math.imul(salt + 1, 0x85EBCA77)) >>> 0;
      x ^= x >>> 15;
      x = Math.imul(x, 0x7FEB352D);
      x ^= x >>> 16;
      return (x >>> 0) / 4294967296 - 0.5;
    };
    let k = 0;
    const put = (i) => {
      pos[3 * k] = f32[4 * i] / lim + hash(i, 0) * cellJit;
      pos[3 * k + 1] = f32[4 * i + 1] / lim + hash(i, 1) * cellJit;
      pos[3 * k + 2] = f32[4 * i + 2] / lim + hash(i, 2) * cellJit;
      let t = (lnp[i] - lo) / span;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      t = Math.pow(t, 0.9);
      lum[k] = t;
      const li = Math.min(255, Math.max(0, Math.round(16 + t * 239))) * 3;
      col[3 * k] = lut[li];
      col[3 * k + 1] = lut[li + 1];
      col[3 * k + 2] = lut[li + 2];
      k++;
    };

    if (want >= nAll) {
      // full field (p19 hero model): every cell exactly once
      for (let i = 0; i < nAll; i++) put(i);
    } else {
      // all bright cells above the 90th percentile, capped at ~34% of the sample
      const nBrightCap = Math.max(1000, Math.round(want * 0.34));
      for (let i = 0; i < nAll && k < nBrightCap; i++) {
        if (lnp[i] >= thr) put(i);
      }
      // uniform fill from the remaining faint cells (deterministic jitter)
      const nTail = want - k;
      for (let j = 0; j < nTail; j++) {
        const f = (j + 0.5) / nTail;
        const jit = ((((j * 2654435761) >>> 0) / 4294967296) - 0.5) * (nAll / Math.max(1, nTail));
        let i = Math.floor(f * nAll + jit);
        if (i < 0) i = 0;
        else if (i >= nAll) i = nAll - 1;
        put(i);
      }
    }

    qminSampleCache = {
      n: k,
      pos, col, lum,
      q: m.q_min ?? 0.25,
      lim, l_eq: m.l_eq, level: m.level || "L2",
    };
    return qminSampleCache;
  }

  // Warm the L2 mount while the deck's preview is on screen so the click
  // transition is not interrupted by the 292k-cell sort.
  let qminReady = null;
  async function prepareQminView() {
    if (currentLevel === "L2" && meta && meta.level === "L2") return;
    if (!qminReady) {
      qminReady = loadAndMount("L2").finally(() => { qminReady = null; });
    }
    await qminReady;
  }

  // Jump straight into the L2 q-min field, scene-only full page.
  async function enterQminView() {
    await prepareQminView();
    setRefVisible(false);
    const q = Q_MIN;
    const pt = pointAtQ(q);
    setQ(q, pt.a, pt.f, true);
    applySelection(q);
    if (controls) {
      controls.autoRotate = true;
      controls.autoRotateSpeed = 1.05;
    }
    const spin = $("spin");
    if (spin) spin.classList.add("on");
    setExpanded(true);
    // dive from a wide god-view into the cell field when the deck clears
    if (camera) {
      camera.zoom = 0.62;
      camera.updateProjectionMatrix();
      cineDive = { pending: true, start: 0, from: 0.62, to: 1.06, dur: 2400 };
    }
    return { level: currentLevel, q };
  }

  // ---------------------------------------------------------------- scene
  function buildScene() {
    const wrap = $("scene-wrap");
    const canvas = $("scene");
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setClearColor(0x060606, 1);
    }
    scene = new THREE.Scene();
    const aspect = wrap.clientWidth / Math.max(wrap.clientHeight, 1);
    camera = new THREE.OrthographicCamera(
      (-FRH * aspect) / 2, (FRH * aspect) / 2,
      FRH / 2, -FRH / 2, 0.05, 100,
    );
    camera.up.set(0, 0, 1);

    controls = new THREE.OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.9;
    controls.zoomSpeed = 1.0;
    controls.minZoom = 0.55;
    controls.maxZoom = 9;
    controls.autoRotateSpeed = 1.2;

    const lim = meta.lim;
    const PR = Math.min(window.devicePixelRatio || 1, 2);
    const gauss = gaussTexture();

    // selected cells: weight-dependent splats (nodes larger) + depth fade
    selPos = new Float32Array(N * 3);
    selCol = new Float32Array(N * 3);
    selPosAttr = new THREE.BufferAttribute(selPos, 3).setUsage(THREE.DynamicDrawUsage);
    selColAttr = new THREE.BufferAttribute(selCol, 3).setUsage(THREE.DynamicDrawUsage);
    coreSizeArr = new Float32Array(N);
    glowSizeArr = new Float32Array(N);

    const disc = discTexture();
    const dmin = 4.0 * lim - 1.8 * lim;
    const dmax = 4.0 * lim + 1.8 * lim;

    const makeSplatMat = (map, opacity) => new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uOpacity: { value: opacity },
        uPixelRatio: { value: PR },
        uDepth: { value: new THREE.Vector2(dmin, dmax) },
        uFade: { value: new THREE.Vector2(1.05, 0.72) },
      },
      vertexShader: `
        attribute vec3 color;
        attribute float aSize;
        uniform vec2 uDepth;
        uniform vec2 uFade;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vFade;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = -mv.z;
          float t = clamp((d - uDepth.x) / max(uDepth.y - uDepth.x, 1e-6), 0.0, 1.0);
          vFade = mix(uFade.x, uFade.y, t);
          gl_PointSize = aSize * uPixelRatio;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vFade;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a;
          gl_FragColor = vec4(vColor * a * uOpacity * vFade, 1.0);
        }
      `,
      transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    selGlowMat = makeSplatMat(gauss, 0.10);
    selGlowGeo = new THREE.BufferGeometry();
    selGlowGeo.setAttribute("position", selPosAttr);
    selGlowGeo.setAttribute("color", selColAttr);
    selGlowSizeAttr = new THREE.BufferAttribute(glowSizeArr, 1).setUsage(THREE.DynamicDrawUsage);
    selGlowGeo.setAttribute("aSize", selGlowSizeAttr);
    selGlowGeo.setDrawRange(0, 0);
    const selGlow = new THREE.Points(selGlowGeo, selGlowMat);
    selGlow.frustumCulled = false;
    selGlow.renderOrder = 2;
    scene.add(selGlow);

    selMat = makeSplatMat(disc, 0.9);
    selCoreGeo = new THREE.BufferGeometry();
    selCoreGeo.setAttribute("position", selPosAttr);
    selCoreGeo.setAttribute("color", selColAttr);
    selCoreSizeAttr = new THREE.BufferAttribute(coreSizeArr, 1).setUsage(THREE.DynamicDrawUsage);
    selCoreGeo.setAttribute("aSize", selCoreSizeAttr);
    selCoreGeo.setDrawRange(0, 0);
    const sel = new THREE.Points(selCoreGeo, selMat);
    sel.frustumCulled = false;
    sel.renderOrder = 3;
    scene.add(sel);

    buildFilamentObjects();
    addWireSphere(meta.r_void);
    addBox(lim);

    if (renderer.capabilities.isWebGL2) {
      buildVolume(lim);
      volMesh.visible = volOn;
    } else {
      volOn = false;
      $("volbtn").style.display = "none";
    }
    $("volbtn").classList.toggle("on", volOn);
    $("filbtn").classList.toggle("on", filOn);

    setView("default");
    resizeScene();
  }

  function buildFilamentObjects() {
    filGeo = new THREE.LineSegmentsGeometry();
    const cfg = FIL_CFG[filVariant] || FIL_CFG.thin;
    const w = $("scene-wrap").clientWidth || 1;
    const h = $("scene-wrap").clientHeight || 1;
    filCoreMat = new THREE.LineMaterial({
      color: 0xffffff, vertexColors: true, worldUnits: false,
      linewidth: cfg.core, transparent: true, opacity: cfg.coreOp,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    filGlowMat = new THREE.LineMaterial({
      color: 0xffffff, vertexColors: true, worldUnits: false,
      linewidth: cfg.glow, transparent: true, opacity: cfg.glowOp,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    filCoreMat.resolution.set(w, h);
    filGlowMat.resolution.set(w, h);
    filGlow = new THREE.LineSegments2(filGeo, filGlowMat);
    filCore = new THREE.LineSegments2(filGeo, filCoreMat);
    filGlow.frustumCulled = false;
    filCore.frustumCulled = false;
    filGlow.renderOrder = 2.4;
    filCore.renderOrder = 2.5;
    filGlow.visible = false;
    filCore.visible = false;
    scene.add(filGlow, filCore);
  }

  function addBox(lim) {
    const corners = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      corners.push([sx * lim, sy * lim, sz * lim]);
    }
    const edges = [[0,1],[0,2],[0,4],[1,3],[1,5],[2,3],[2,6],[3,7],[4,5],[4,6],[5,7],[6,7]];
    const ev = [];
    for (const [i, j] of edges) ev.push(...corners[i], ...corners[j]);
    const bgeo = new THREE.BufferGeometry();
    bgeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ev), 3));
    const box = new THREE.LineSegments(bgeo, new THREE.LineBasicMaterial({
      color: 0x1E3A5F, transparent: true, opacity: 0.8,
    }));
    scene.add(box);
    refLines.push(box);
  }

  function discTexture() {
    const s = 64;
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0.0, "rgba(255,255,255,1)");
    g.addColorStop(0.55, "rgba(255,255,255,1)");
    g.addColorStop(0.8, "rgba(255,255,255,0.6)");
    g.addColorStop(1.0, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  function gaussTexture() {
    const s = 128;
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(s, s);
    const sigma = s / 6.0; // tighter than a fuzzy halo
    const ctr = (s - 1) / 2;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const dx = x - ctr, dy = y - ctr;
        const a = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
        const o = (y * s + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = 255;
        img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(255 * a);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  function addWireSphere(r) {
    const mat = new THREE.LineBasicMaterial({
      color: 0x2A5E8F, transparent: true, opacity: 0.30, depthWrite: false,
    });
    const seg = 96;
    const ring = (pts) => {
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
      scene.add(ln);
      refLines.push(ln);
    };
    for (let k = 0; k < 6; k++) {
      const az = (k * Math.PI) / 6;
      const pts = [];
      for (let i = 0; i <= seg; i++) {
        const th = (i / seg) * 2 * Math.PI;
        pts.push(new THREE.Vector3(
          r * Math.sin(th) * Math.cos(az),
          r * Math.sin(th) * Math.sin(az),
          r * Math.cos(th),
        ));
      }
      ring(pts);
    }
    for (let e = -2; e <= 2; e++) {
      const el = (e * Math.PI) / 6;
      const rr = r * Math.cos(el), z = r * Math.sin(el);
      const pts = [];
      for (let i = 0; i <= seg; i++) {
        const ph = (i / seg) * 2 * Math.PI;
        pts.push(new THREE.Vector3(rr * Math.cos(ph), rr * Math.sin(ph), z));
      }
      ring(pts);
    }
  }

  // ---------------------------------------------------------------- volume
  function buildVolume(lim) {
    const R = VOL_RES, n3 = R * R * R;
    fieldA = new Float32Array(n3);
    fieldB = new Float32Array(n3);
    volData = new Uint8Array(n3 * 4);
    splIdx = new Uint32Array(N * 8);
    splW = new Float32Array(N * 8);
    alphaLut = new Float32Array(256);
    // steeper transfer: mid densities stay dim, only knots glow
    for (let i = 0; i < 256; i++) alphaLut[i] = Math.pow(i / 255, 2.2);

    const sc = (R - 1) / (2 * lim);
    const R2 = R * R;
    for (let i = 0; i < N; i++) {
      const gx = (bX[i] + lim) * sc;
      const gy = (bY[i] + lim) * sc;
      const gz = (bZ[i] + lim) * sc;
      const ix = Math.min(R - 2, Math.max(0, Math.floor(gx)));
      const iy = Math.min(R - 2, Math.max(0, Math.floor(gy)));
      const iz = Math.min(R - 2, Math.max(0, Math.floor(gz)));
      const fx = Math.min(1, Math.max(0, gx - ix));
      const fy = Math.min(1, Math.max(0, gy - iy));
      const fz = Math.min(1, Math.max(0, gz - iz));
      let c = 0;
      for (let dz = 0; dz < 2; dz++) {
        const wz = dz ? fz : 1 - fz;
        for (let dy = 0; dy < 2; dy++) {
          const wy = dy ? fy : 1 - fy;
          for (let dx = 0; dx < 2; dx++) {
            const wx = dx ? fx : 1 - fx;
            splIdx[i * 8 + c] = (ix + dx) + (iy + dy) * R + (iz + dz) * R2;
            splW[i * 8 + c] = wx * wy * wz;
            c++;
          }
        }
      }
    }

    volTex = new THREE.Data3DTexture(volData, R, R, R);
    volTex.format = THREE.RGBAFormat;
    volTex.type = THREE.UnsignedByteType;
    volTex.minFilter = THREE.LinearFilter;
    volTex.magFilter = THREE.LinearFilter;
    volTex.wrapS = volTex.wrapT = volTex.wrapR = THREE.ClampToEdgeWrapping;
    volTex.unpackAlignment = 1;
    volTex.needsUpdate = true;

    volMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        vol: { value: volTex },
        camDir: { value: new THREE.Vector3(0, 0, -1) },
        halfBox: { value: lim },
        opacity: { value: 10.0 },
      },
      vertexShader: `
        out vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        precision highp sampler3D;
        uniform sampler3D vol;
        uniform vec3 camDir;
        uniform float halfBox;
        uniform float opacity;
        in vec3 vPos;
        out vec4 fragColor;

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec3 rd = normalize(camDir);
          vec3 ro = vPos - rd * (4.0 * halfBox);
          vec3 invd = 1.0 / rd;
          vec3 t0 = (-halfBox - ro) * invd;
          vec3 t1 = ( halfBox - ro) * invd;
          vec3 tmin = min(t0, t1);
          vec3 tmax = max(t0, t1);
          float tn = max(max(tmin.x, tmin.y), tmin.z);
          float tf = min(min(tmax.x, tmax.y), tmax.z);
          if (tf <= tn) discard;
          tn = max(tn, 0.0);
          const int STEPS = ${STEPS};
          float dt = (tf - tn) / float(STEPS);
          float jit = hash12(gl_FragCoord.xy);
          vec3 acc = vec3(0.0);
          float trans = 1.0;
          for (int i = 0; i < STEPS; i++) {
            float t = tn + (float(i) + jit) * dt;
            vec3 p = ro + rd * t;
            vec3 uvw = p / (2.0 * halfBox) + 0.5;
            vec4 s = texture(vol, uvw);
            float w = s.a * opacity * dt;
            acc += trans * s.rgb * w;
            trans *= exp(-w * 1.4);
            if (trans < 0.015) break;
          }
          fragColor = vec4(acc, 1.0);
        }
      `,
      side: THREE.BackSide,
      transparent: false,
      depthWrite: false,
    });

    volMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2 * lim, 2 * lim, 2 * lim), volMat,
    );
    volMesh.renderOrder = 0;
    volMesh.frustumCulled = false;
    scene.add(volMesh);
  }

  function blurAxis(src, dst, axis) {
    const R = VOL_RES, R2 = R * R;
    for (let z = 0; z < R; z++) {
      for (let y = 0; y < R; y++) {
        const row = y * R + z * R2;
        for (let x = 0; x < R; x++) {
          const i = row + x;
          const im = axis === 0 ? (x > 0 ? i - 1 : i)
            : (axis === 1 ? (y > 0 ? i - R : i) : (z > 0 ? i - R2 : i));
          const ip = axis === 0 ? (x < R - 1 ? i + 1 : i)
            : (axis === 1 ? (y < R - 1 ? i + R : i) : (z < R - 1 ? i + R2 : i));
          dst[i] = 0.25 * src[im] + 0.5 * src[i] + 0.25 * src[ip];
        }
      }
    }
  }

  function updateVolume(q, vmin) {
    if (!volTex) return;
    const R = VOL_RES, n3 = R * R * R;
    const lnp0 = lnpS[0];

    fieldA.fill(0);
    for (let k = 0; k < N; k++) {
      const j = order[k];
      const w = Math.exp(q * (lnpS[k] - lnp0));
      const base = j * 8;
      for (let c = 0; c < 8; c++) {
        fieldA[splIdx[base + c]] += w * splW[base + c];
      }
    }
    blurAxis(fieldA, fieldB, 0);
    blurAxis(fieldB, fieldA, 1);
    blurAxis(fieldA, fieldB, 2);

    let maxf = 0;
    for (let i = 0; i < n3; i++) if (fieldB[i] > maxf) maxf = fieldB[i];
    const invMax = maxf > 0 ? 1 / maxf : 0;
    const span = -vmin;
    for (let i = 0; i < n3; i++) {
      const f = fieldB[i] * invMax;
      let u = 0;
      if (f > 1e-8) u = (fastLog10(f) - vmin) / span;
      u = u < 0 ? 0 : (u > 1 ? 1 : u);
      // gamma on colour: keep the shell/medium blue, yellow only at the peaks
      const uC = Math.pow(u, 1.5);
      const uiA = (u * 255 + 0.5) | 0;
      const li = ((uC * 255 + 0.5) | 0) * 3;
      const o = i * 4;
      volData[o] = lut[li];
      volData[o + 1] = lut[li + 1];
      volData[o + 2] = lut[li + 2];
      volData[o + 3] = Math.round(alphaLut[uiA] * 255);
    }
    volTex.needsUpdate = true;
  }

  function scheduleVolume(q, vmin) {
    volPending = { q, vmin };
    if (volTimer) return;
    const now = performance.now();
    const dt = 150 - (now - volLast);
    if (dt <= 0) {
      volPending = null;
      volLast = now;
      updateVolume(q, vmin);
    } else {
      volTimer = setTimeout(() => {
        volTimer = null;
        if (!volPending) return;
        const p = volPending;
        volPending = null;
        volLast = performance.now();
        updateVolume(p.q, p.vmin);
      }, dt);
    }
  }

  function volOpacity(n50) {
    const ref = state.refN50 || n50;
    return Math.min(14, Math.max(4, 10 * Math.pow(ref / n50, 0.6)));
  }

  // ------------------------------------------------------------ filaments
  function gkey(ix, iy, iz) {
    return (ix + 128) + (iy + 128) * 256 + (iz + 128) * 65536;
  }

  // Each bright cell is linked to its FIL_K nearest bright neighbours within
  // FIL_R. Edges are drawn as screen-space fat lines (core + glow) with
  // per-vertex colours following the variant profile.
  function updateFilaments(q, vmin, n50) {
    if (!filGeo) return;
    if (!filOn || volOn) {
      filCore.visible = false;
      filGlow.visible = false;
      return;
    }
    const cfg = FIL_CFG[filVariant] || FIL_CFG.thin;
    filCoreMat.linewidth = cfg.core;
    filGlowMat.linewidth = cfg.glow;
    filCoreMat.opacity = cfg.coreOp;
    filGlowMat.opacity = cfg.glowOp;

    const nUse = Math.min(n50, 6000);
    if (nUse < 2) {
      filCore.visible = false;
      filGlow.visible = false;
      return;
    }

    const inv99 = 1 / Math.LN10;
    const lnp0 = lnpS[0];
    const span = -vmin;
    const R = FIL_R;
    const P = new Float32Array(nUse * 3);
    const U = new Float32Array(nUse);
    const C = new Uint8Array(nUse * 3);
    const grid = new Map();
    for (let k = 0; k < nUse; k++) {
      const j = order[k];
      const x = bX[j], y = bY[j], z = bZ[j];
      P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = z;
      const v = q * (lnpS[k] - lnp0) * inv99;
      const u = Math.max(0, Math.min(1, (v - vmin) / span));
      U[k] = u;
      const li = Math.round(u * 255) * 3;
      C[3 * k] = lut[li];
      C[3 * k + 1] = lut[li + 1];
      C[3 * k + 2] = lut[li + 2];
      const key = gkey(Math.floor(x / R), Math.floor(y / R), Math.floor(z / R));
      let arr = grid.get(key);
      if (!arr) { arr = []; grid.set(key, arr); }
      arr.push(k);
    }

    const posArr = new Float32Array(FIL_MAXSEG * 6);
    const colArr = new Float32Array(FIL_MAXSEG * 6);
    let seg = 0;

    outer:
    for (let a = 0; a < nUse; a++) {
      const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
      const ix = Math.floor(ax / R);
      const iy = Math.floor(ay / R);
      const iz = Math.floor(az / R);
      const cand = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const arr = grid.get(gkey(ix + dx, iy + dy, iz + dz));
            if (!arr) continue;
            for (let n = 0; n < arr.length; n++) {
              const b = arr[n];
              if (b <= a) continue;
              const ddx = P[3 * b] - ax;
              const ddy = P[3 * b + 1] - ay;
              const ddz = P[3 * b + 2] - az;
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 <= R * R) cand.push([d2, b]);
            }
          }
        }
      }
      if (!cand.length) continue;
      cand.sort((p, r) => p[0] - r[0]);
      const kk = Math.min(FIL_K, cand.length);
      for (let e = 0; e < kk; e++) {
        const d2 = cand[e][0];
        const b = cand[e][1];
        const bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2];
        const edge = (0.30 + 0.70 * Math.min(U[a], U[b]))
          * Math.exp(-1.6 * d2 / (R * R)) * cfg.gain * state.gain;
        const cr = ((C[3 * a] + C[3 * b]) / 510) * edge;
        const cg = ((C[3 * a + 1] + C[3 * b + 1]) / 510) * edge;
        const cb = ((C[3 * a + 2] + C[3 * b + 2]) / 510) * edge;
        for (let s = 0; s < FIL_SEG; s++) {
          if (seg >= FIL_MAXSEG) break outer;
          const t0 = s / FIL_SEG;
          const t1 = (s + 1) / FIL_SEG;
          const f0 = cfg.prof(t0);
          const f1 = cfg.prof(t1);
          const o = seg * 6;
          posArr[o] = ax + (bx - ax) * t0;
          posArr[o + 1] = ay + (by - ay) * t0;
          posArr[o + 2] = az + (bz - az) * t0;
          posArr[o + 3] = ax + (bx - ax) * t1;
          posArr[o + 4] = ay + (by - ay) * t1;
          posArr[o + 5] = az + (bz - az) * t1;
          colArr[o] = cr * f0;
          colArr[o + 1] = cg * f0;
          colArr[o + 2] = cb * f0;
          colArr[o + 3] = cr * f1;
          colArr[o + 4] = cg * f1;
          colArr[o + 5] = cb * f1;
          seg++;
        }
      }
    }

    if (!seg) {
      filCore.visible = false;
      filGlow.visible = false;
      return;
    }
    filGeo.setPositions(posArr.subarray(0, seg * 6));
    filGeo.setColors(colArr.subarray(0, seg * 6));
    filCore.visible = true;
    filGlow.visible = true;
  }

  // ---------------------------------------------------------------- selection
  function applySelection(q) {
    const lnp0 = lnpS[0];
    const w = workW;
    let total = 0, sumsq = 0;
    for (let k = 0; k < N; k++) {
      const v = Math.exp(q * (lnpS[k] - lnp0));
      w[k] = v;
      total += v;
      sumsq += v * v;
    }
    const half = 0.5 * total;
    let cum = 0, n50 = N;
    for (let k = 0; k < N; k++) {
      cum += w[k];
      if (cum >= half) { n50 = k + 1; break; }
    }
    const inv99 = 1 / Math.LN10;
    const vcut = q * (lnpS[n50 - 1] - lnp0) * inv99;
    const vmin = Math.min(-0.4, Math.max(-4, vcut));
    const span = -vmin;
    state.vmin = vmin;

    let avgLum = 0;
    for (let k = 0; k < n50; k++) {
      const j = order[k];
      selPos[3 * k] = bX[j];
      selPos[3 * k + 1] = bY[j];
      selPos[3 * k + 2] = bZ[j];
      const v = q * (lnpS[k] - lnp0) * inv99;
      const u = Math.max(0, Math.min(1, (v - vmin) / span));
      const idx = Math.round(u * 255) * 3;
      const r = lut[idx] / 255, g = lut[idx + 1] / 255, b = lut[idx + 2] / 255;
      selCol[3 * k] = r;
      selCol[3 * k + 1] = g;
      selCol[3 * k + 2] = b;
      avgLum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // kernel footprint grows with local weight: dense knots read bigger
      coreSizeArr[k] = 2.6 + 3.0 * u;
      glowSizeArr[k] = 6.0 + 8.0 * u;
    }
    avgLum = Math.max(avgLum / n50, 1e-3);

    // global gain keeps (N50 x mean colour luminance) roughly constant over q
    if (!state.refN50) {
      state.refN50 = n50;
      state.refLum = avgLum;
    }
    const ratio = (state.refN50 * state.refLum) / (n50 * avgLum);
    const dg = meta.display_gain ?? 1;
    const gain = Math.min(25, Math.max(0.02, dg * Math.pow(ratio, 0.70)));
    state.gain = gain;
    for (let k = 0; k < n50 * 3; k++) selCol[k] *= gain;

    selCoreGeo.setDrawRange(0, n50);
    selGlowGeo.setDrawRange(0, n50);
    selPosAttr.needsUpdate = true;
    selColAttr.needsUpdate = true;
    selCoreSizeAttr.needsUpdate = true;
    selGlowSizeAttr.needsUpdate = true;
    drawCbar(vmin);
    selMat.uniforms.uOpacity.value = 0.9;
    selGlowMat.uniforms.uOpacity.value = 0.10;

    if (volOn) {
      scheduleVolume(q, vmin);
      volMat.uniforms.opacity.value =
        volOpacity(n50) * Math.min(2, Math.max(0.3, gain));
    } else {
      updateFilaments(q, vmin, n50);
    }

    stats.n50 = n50;
    stats.neff = (total * total) / sumsq;
    state.totalW = total;
    updateStats();
  }

  function updateStats() {
    $("st-a").textContent = state.a.toFixed(2);
    $("st-f").textContent = state.f.toFixed(2);
    $("st-n50").textContent = fmt(stats.n50);
    $("st-neff").textContent = fmt(stats.neff);
    $("st-frac").textContent = ((100 * stats.n50) / N).toFixed(1) + "%";
    $("st-n").textContent = fmt(N);
  }

  // ---------------------------------------------------------------- q control
  let pending = false;
  function scheduleApply() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      applySelection(state.q);
    });
  }

  function pointAtQ(q) {
    const c = meta.curve_main;
    const qs = c.q;
    if (q <= qs[0]) return { a: c.a[0], f: c.f[0] };
    if (q >= qs[qs.length - 1]) return { a: c.a.at(-1), f: c.f.at(-1) };
    let i = 0;
    while (i < qs.length - 2 && q > qs[i + 1]) i++;
    const t = (q - qs[i]) / (qs[i + 1] - qs[i]);
    return {
      a: c.a[i] + t * (c.a[i + 1] - c.a[i]),
      f: c.f[i] + t * (c.f[i + 1] - c.f[i]),
    };
  }

  function setQ(q, a, f, init) {
    q = Math.min(Q_MAX, Math.max(Q_MIN, q));
    if (a === undefined) ({ a, f } = pointAtQ(q));
    state.q = q;
    state.a = a;
    state.f = f;
    const qi = $("qinput");
    if (document.activeElement !== qi) qi.value = q.toFixed(3);
    $("qval").textContent = q.toFixed(3);
    $("qslider").value = q;
    hidePick();
    drawChart();
    if (!init) scheduleApply();
  }

  // ---- automatic q sweep (min -> max)
  function setSweepUI(on) {
    $("sweepbtn").classList.toggle("on", on);
    $("sweeptext").textContent = on ? "暂停" : "自动扫描";
  }

  function stopSweep() {
    if (sweepRAF) {
      cancelAnimationFrame(sweepRAF);
      sweepRAF = null;
    }
    if (sweepOn) {
      sweepOn = false;
      setSweepUI(false);
    }
  }

  function startSweep() {
    stopSweep();
    sweepOn = true;
    setSweepUI(true);
    const p0 = pointAtQ(Q_MIN);
    setQ(Q_MIN, p0.a, p0.f);
    sweepStartMs = performance.now();
    sweepLastMs = 0;
    const step = (now) => {
      if (!sweepOn) return;
      const t = Math.min(1, (now - sweepStartMs) / (SWEEP_SECONDS * 1000));
      if (now - sweepLastMs > 40 || t >= 1) {
        sweepLastMs = now;
        const q = Q_MIN + (Q_MAX - Q_MIN) * t;
        const pt = pointAtQ(q);
        setQ(q, pt.a, pt.f);
      }
      if (t >= 1) { stopSweep(); return; }
      sweepRAF = requestAnimationFrame(step);
    };
    sweepRAF = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- f(alpha)
  function layoutChart() {
    const w = fc.clientWidth, h = fc.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    fc.width = Math.round(w * dpr);
    fc.height = Math.round(h * dpr);
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lay.W = w;
    lay.H = h;
    lay.ml = 44;
    lay.mr = 12;
    lay.mt = 12;
    lay.mb = 34;
  }

  const x2p = (a) => lay.ml + ((a - X0) / (X1 - X0)) * (lay.W - lay.ml - lay.mr);
  const y2p = (f) => lay.mt + ((Y1 - f) / (Y1 - Y0)) * (lay.H - lay.mt - lay.mb);

  function ticksIn(lo, hi, step) {
    const out = [];
    const start = Math.ceil(lo / step - 1e-9) * step;
    for (let v = start; v <= hi + 1e-9; v += step) {
      out.push(Math.round(v * 1e6) / 1e6);
    }
    return out;
  }

  function polyline(ctx, a, f) {
    ctx.beginPath();
    for (let i = 0; i < a.length; i++) {
      const x = x2p(a[i]), y = y2p(f[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }

  function drawChart() {
    if (!lay.W) return;
    const ctx = cctx;
    const pw = lay.W - lay.ml - lay.mr;
    const ph = lay.H - lay.mt - lay.mb;
    ctx.clearRect(0, 0, lay.W, lay.H);
    const xt = ticksIn(X0, X1, TICK);
    const yt = ticksIn(Y0, Y1, TICK);

    ctx.strokeStyle = "rgba(74, 134, 192, 0.10)";
    ctx.lineWidth = 1;
    for (const v of xt) {
      ctx.beginPath();
      ctx.moveTo(x2p(v), lay.mt);
      ctx.lineTo(x2p(v), lay.mt + ph);
      ctx.stroke();
    }
    for (const v of yt) {
      ctx.beginPath();
      ctx.moveTo(lay.ml, y2p(v));
      ctx.lineTo(lay.ml + pw, y2p(v));
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(74, 134, 192, 0.22)";
    ctx.strokeRect(lay.ml + 0.5, lay.mt + 0.5, pw, ph);

    // f = alpha guide
    const d0 = Math.max(X0, Y0), d1 = Math.min(X1, Y1);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = "rgba(169, 167, 158, 0.35)";
    ctx.beginPath();
    ctx.moveTo(x2p(d0), y2p(d0));
    ctx.lineTo(x2p(d1), y2p(d1));
    ctx.stroke();

    // per-scale curves, then the l = 5<l> one on top
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(194, 58, 50, 0.22)";
    ctx.lineWidth = 1;
    for (const c of meta.curves) polyline(ctx, c.a, c.f);
    ctx.strokeStyle = "#C23A32";
    ctx.lineWidth = 1.9;
    polyline(ctx, meta.curve_main.a, meta.curve_main.f);

    // guides at the current point
    const px = x2p(state.a), py = y2p(state.f);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "rgba(194, 58, 50, 0.55)";
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, lay.mt + ph);
    ctx.moveTo(px, py);
    ctx.lineTo(lay.ml, py);
    ctx.stroke();
    ctx.setLineDash([]);

    // current point
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, 2 * Math.PI);
    ctx.fillStyle = "rgba(194, 58, 50, 0.16)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px, py, 4.6, 0, 2 * Math.PI);
    ctx.fillStyle = COL_RED;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#111214";
    ctx.stroke();

    // q label, flipping side near the right edge
    ctx.font = '9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = COL_RED;
    ctx.textAlign = "left";
    let lx = px + 9;
    if (px > lay.ml + pw - 56) {
      ctx.textAlign = "right";
      lx = px - 9;
    }
    const ly = Math.min(py + 15, lay.mt + ph - 6);
    ctx.fillText("q=" + state.q.toFixed(2), lx, ly);

    // ticks + axis labels
    const fmtT = (v) => (Math.abs(v) < 1e-9 ? "0" : v.toFixed(1));
    ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = "#A9A79E";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const v of xt) ctx.fillText(fmtT(v), x2p(v), lay.mt + ph + 7);
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const v of yt) ctx.fillText(fmtT(v), lay.ml - 7, y2p(v));
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#E6E1D4";
    ctx.font = 'italic 12px "Segoe UI", Georgia, serif';
    ctx.fillText("α", lay.ml + pw / 2, lay.H - 8);
    ctx.save();
    ctx.translate(12, lay.mt + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText("f(α)", 0, 0);
    ctx.restore();
  }

  // ---------------------------------------------------------------- chart drag
  let dragging = false;

  function evtPx(e) {
    const r = fc.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function nearestOnCurve(x, y) {
    const c = meta.curve_main;
    let best = { d2: Infinity, i: 0, t: 0 };
    for (let i = 0; i < c.q.length - 1; i++) {
      const x1 = x2p(c.a[i]), y1 = y2p(c.f[i]);
      const x2 = x2p(c.a[i + 1]), y2 = y2p(c.f[i + 1]);
      const dx = x2 - x1, dy = y2 - y1;
      const t = Math.max(0, Math.min(1,
        ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      const qx = x1 + t * dx, qy = y1 + t * dy;
      const d2 = (x - qx) ** 2 + (y - qy) ** 2;
      if (d2 < best.d2) best = { d2, i, t };
    }
    const { i, t } = best;
    const q = c.q[i] + t * (c.q[i + 1] - c.q[i]);
    const a = c.a[i] + t * (c.a[i + 1] - c.a[i]);
    const f = c.f[i] + t * (c.f[i + 1] - c.f[i]);
    return { q, a, f };
  }

  function inPlot(x, y) {
    return x >= lay.ml - 12 && x <= lay.W - lay.mr + 12 &&
           y >= lay.mt - 12 && y <= lay.H - lay.mb + 12;
  }

  // ---------------------------------------------------------------- colorbar
  let cbarCtx = null, cbarW = 0, cbarH = 0;

  function buildCbar() {
    const cv = $("cbar");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cbarW = cv.clientWidth;
    cbarH = cv.clientHeight;
    cv.width = Math.round(cbarW * dpr);
    cv.height = Math.round(cbarH * dpr);
    cbarCtx = cv.getContext("2d");
    cbarCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCbar(state.vmin);
  }

  function drawCbar(vmin) {
    const ctx = cbarCtx;
    if (!ctx) return;
    const w = cbarW;
    ctx.clearRect(0, 0, w, cbarH);
    const left = 6, right = w - 16, top = 6, barH = 12;
    const grad = ctx.createLinearGradient(left, 0, right, 0);
    for (let i = 0; i <= 8; i++) {
      const idx = Math.round((i / 8) * 255) * 3;
      grad.addColorStop(i / 8, `rgb(${lut[idx]},${lut[idx + 1]},${lut[idx + 2]})`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(left, top, right - left, barH);
    ctx.strokeStyle = "rgba(74, 134, 192, 0.22)";
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, right - left, barH);

    ctx.font = '9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = "#A9A79E";
    ctx.textBaseline = "top";
    const n = 4;
    for (let i = 0; i <= n; i++) {
      const x = left + (i / n) * (right - left);
      const v = vmin * (1 - i / n);
      ctx.textAlign = i === 0 ? "left" : (i === n ? "right" : "center");
      ctx.fillText(v.toFixed(1), x, top + barH + 4);
    }
  }

  // ---------------------------------------------------------------- view
  const VIEWS = {
    default: { elev: 20, azim: 32 },
    front: { elev: 10, azim: 0 },
    side: { elev: 10, azim: 90 },
    top: { elev: 89, azim: 32 },
  };

  function setView(name) {
    if (!camera) return;
    const v = VIEWS[name] || VIEWS.default;
    // keep the orbit camera outside the data box at every level
    const R = 4.0 * (meta ? meta.lim : 0.8);
    const e = (v.elev * Math.PI) / 180;
    const a = (v.azim * Math.PI) / 180;
    camera.position.set(
      R * Math.cos(e) * Math.cos(a),
      R * Math.cos(e) * Math.sin(a),
      R * Math.sin(e),
    );
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    camera.lookAt(0, 0, 0);
    controls.update();
  }

  function resizeScene() {
    const wrap = $("scene-wrap");
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h || !camera || !renderer) return;
    renderer.setSize(w, h, false);
    const a = w / h;
    camera.left = (-FRH * a) / 2;
    camera.right = (FRH * a) / 2;
    camera.top = FRH / 2;
    camera.bottom = -FRH / 2;
    camera.updateProjectionMatrix();
    if (filCoreMat) {
      filCoreMat.resolution.set(w, h);
      filGlowMat.resolution.set(w, h);
    }
    hidePick();
  }

  // Enter / leave the left-view "zoom" mode (scene only, whole page).
  function setExpanded(on) {
    const wrap = $("scene-wrap");
    if (!wrap) return false;
    const want = on === undefined ? !wrap.classList.contains("expanded") : !!on;
    wrap.classList.toggle("expanded", want);
    const fs = $("fsbtn");
    if (fs) fs.classList.toggle("expanded", want);
    requestAnimationFrame(resizeScene);
    return want;
  }

  // ------------------------------------------------------------ hover pick
  function hidePick() {
    const tip = $("picktip");
    const ring = $("pickring");
    if (tip) tip.hidden = true;
    if (ring) ring.hidden = true;
  }

  function pickAt(clientX, clientY) {
    const wrap = $("scene-wrap");
    const rect = wrap.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    if (mx < 0 || my < 0 || mx > rect.width || my > rect.height) {
      hidePick();
      return;
    }
    if (!camera || !meta || !alphaLocal || !stats.n50 || controls.autoRotate) {
      hidePick();
      return;
    }
    camera.updateMatrixWorld();
    _pickMat.multiplyMatrices(camera.projectionMatrix,
      camera.matrixWorldInverse);
    const e = _pickMat.elements;
    const w = rect.width, h = rect.height;
    const thr2 = 15 * 15;
    let best = -1, bestD2 = thr2;
    for (let k = 0; k < stats.n50; k++) {
      const j = order[k];
      const x = bX[j], y = bY[j], z = bZ[j];
      const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (cw <= 0) continue;
      const cx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const cy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const sx = (cx / cw * 0.5 + 0.5) * w;
      const sy = (0.5 - cy / cw * 0.5) * h;
      const dx = sx - mx, dy = sy - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = k;
      }
    }
    if (best < 0) {
      hidePick();
      return;
    }
    const j = order[best];
    const p = pArr[j];
    const a = alphaLocal[j];
    const wn = state.totalW ? workW[best] / state.totalW : 0;
    $("pick-p").textContent = p.toExponential(2);
    $("pick-a").textContent = Number.isFinite(a) ? a.toFixed(2) : "—";
    const pct = wn * 100;
    $("pick-w").textContent = wn.toExponential(2) +
      " (" + (pct >= 0.01 ? pct.toPrecision(2) : pct.toExponential(1)) + "%)";

    const tip = $("picktip");
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let lx = mx + 14, ly = my + 14;
    if (lx + tw > w - 6) lx = mx - tw - 14;
    if (ly + th > h - 6) ly = my - th - 14;
    tip.style.left = lx + "px";
    tip.style.top = ly + "px";
    const ring = $("pickring");
    ring.hidden = false;
    ring.style.left = mx + "px";
    ring.style.top = my + "px";
  }

  // ---------------------------------------------------------------- ui hookup
  function setupStaticUI() {
    document.querySelectorAll(".viewbar [data-view]").forEach((b) => {
      b.addEventListener("click", () => {
        setView(b.dataset.view);
        if (controls) controls.autoRotate = false;
        $("spin").classList.remove("on");
        document.querySelectorAll(".viewbar [data-view]").forEach((x) => {
          x.classList.toggle("on", x === b);
        });
      });
    });

    $("spin").addEventListener("click", () => {
      if (!controls) return;
      controls.autoRotate = !controls.autoRotate;
      $("spin").classList.toggle("on", controls.autoRotate);
    });

    $("volbtn").addEventListener("click", () => {
      if (!volMesh) return;
      volOn = !volOn;
      $("volbtn").classList.toggle("on", volOn);
      volMesh.visible = volOn;
      if (volOn) {
        updateVolume(state.q, state.vmin);
        volMat.uniforms.opacity.value = volOpacity(stats.n50);
        if (filCore) {
          filCore.visible = false;
          filGlow.visible = false;
        }
      } else {
        updateFilaments(state.q, state.vmin, stats.n50);
      }
      syncURL();
    });

    $("filbtn").addEventListener("click", () => {
      filOn = !filOn;
      $("filbtn").classList.toggle("on", filOn);
      updateFilaments(state.q, state.vmin, stats.n50);
      syncURL();
    });

    const wrapEl = $("scene-wrap");
    const fsBtn = $("fsbtn");
    fsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setExpanded();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && wrapEl.classList.contains("expanded")) {
        setExpanded(false);
      }
    });

    $("levelseg").addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-level]");
      if (!b || b.dataset.level === currentLevel) return;
      try {
        await loadAndMount(b.dataset.level);
      } catch (err) {
        showError(err);
      }
    });

    $("sweepbtn").addEventListener("click", () => {
      if (sweepOn) stopSweep();
      else startSweep();
    });

    $("qslider").addEventListener("input", (e) => {
      stopSweep();
      setQ(parseFloat(e.target.value));
    });

    $("qinput").addEventListener("change", () => {
      stopSweep();
      const el = $("qinput");
      let v = parseFloat(el.value);
      if (!isFinite(v)) { el.value = state.q.toFixed(3); return; }
      v = Math.min(Q_MAX, Math.max(Q_MIN, v));
      const p = pointAtQ(v);
      setQ(v, p.a, p.f);
      el.value = v.toFixed(3);
    });
    $("qinput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); $("qinput").blur(); }
    });

    fc.addEventListener("pointerdown", (e) => {
      const { x, y } = evtPx(e);
      if (!inPlot(x, y)) return;
      stopSweep();
      dragging = true;
      fc.setPointerCapture(e.pointerId);
      const r = nearestOnCurve(x, y);
      setQ(r.q, r.a, r.f);
    });
    fc.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const { x, y } = evtPx(e);
      const r = nearestOnCurve(x, y);
      setQ(r.q, r.a, r.f);
    });
    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try { fc.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
    };
    fc.addEventListener("pointerup", stopDrag);
    fc.addEventListener("pointercancel", stopDrag);

    const sceneCanvas = $("scene");
    let lastPickMs = 0;
    sceneCanvas.addEventListener("pointermove", (e) => {
      if (e.buttons !== 0) {
        hidePick();
        return;
      }
      const now = performance.now();
      if (now - lastPickMs < 50) return;
      lastPickMs = now;
      pickAt(e.clientX, e.clientY);
    });
    sceneCanvas.addEventListener("pointerleave", hidePick);
    sceneCanvas.addEventListener("pointerdown", hidePick);
    sceneCanvas.addEventListener("wheel", hidePick, { passive: true });

    new ResizeObserver(resizeScene).observe($("scene-wrap"));
    window.addEventListener("resize", () => {
      layoutChart();
      drawChart();
      buildCbar();
    });
  }

  // ---------------------------------------------------------------- loop
  const scaleBarEl = $("scalebarbar");

  function animate() {
    const intro = document.getElementById("introDeck");
    const introActive = !!(intro && !intro.classList.contains("dismissed"));
    // Static screenshot mode pauses entirely so headless virtual time can settle.
    if (introActive && SHOT_MODE) {
      window.addEventListener("vvv-intro-dismissed",
        () => requestAnimationFrame(animate), { once: true });
      return;
    }
    // Keep the loop alive and simply skip expensive rendering while the intro
    // deck is on screen. This self-heals: dismissing the deck resumes drawing on
    // the very next frame, with no event-ordering race.
    requestAnimationFrame(animate);
    if (introActive) return;
    if (!scene || !camera) return;
    if (cineDive) {
      const now = performance.now();
      if (cineDive.pending) {
        cineDive.pending = false;
        cineDive.start = now;
      }
      const u = Math.min(1, (now - cineDive.start) / cineDive.dur);
      const e = 1 - Math.pow(1 - u, 3);
      camera.zoom = cineDive.from + (cineDive.to - cineDive.from) * e;
      camera.updateProjectionMatrix();
      if (u >= 1) cineDive = null;
    }
    controls.update();
    if (volOn && volMat) {
      camera.getWorldDirection(volMat.uniforms.camDir.value);
    }
    if (scaleBarEl) {
      const h = $("scene-wrap").clientHeight || 1;
      const worldPerPx = FRH / camera.zoom / h;
      scaleBarEl.style.width = Math.round(scaleBarWorld / worldPerPx) + "px";
    }
    renderer.render(scene, camera);
  }

  // ---------------------------------------------------------------- deck api
  window.__vvv = Object.assign(window.__vvv || {}, {
    qminSample,
    prepareQminView,
    enterQminView,
    setExpanded,
  });
  Object.defineProperty(window.__vvv, "level", {
    get() { return currentLevel; },
    configurable: true,
  });
})();
