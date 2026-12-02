// WebGL hero: the printed poster as a five-shard slab with living cut lines.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { C, DISPLAY } from './config.ts';
import { homography, type Point } from './homography.ts';
import { computeLayout, paintBack, paintPoster, textWidth, type Layout } from './poster.ts';
import { LANDSCAPE, portraitTopology, type Topology } from './topology.ts';
import { $, clamp, easeInCubic, easeOutBack, prefersReducedMotion, rng, root } from './util.ts';

const V2 = THREE.Vector2, V3 = THREE.Vector3;
type Vec2 = THREE.Vector2;

export interface Hero {
  shatter(done: () => void): void;
  assemble(done: () => void): void;
  fade(out: boolean): void;
  showBack(on: boolean): void;
}

interface Trajectory { x: number; y: number; g: number; z: number; rx: number; ry: number; rz: number }

interface Shard {
  i: number;
  cell: string[];
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial[]>;
  pivot: THREE.Group;
  print: THREE.MeshPhysicalMaterial;
  body: THREE.MeshPhysicalMaterial;
  c: Vec2;
  half: Vec2;
  z: number; vz: number; rx: number; vrx: number; ry: number; vry: number;
  e: number;
  traj: Trajectory;
}

type Phase = 'hero' | 'shatter' | 'gone' | 'assemble';

/** Damped spring (k=170, c=19) on o[key], with velocity in o[`v${key}`]. */
function spring<K extends string>(o: { [P in K | `v${K}`]: number }, key: K, target: number, dt: number): void {
  const vk = `v${key}` as `v${K}`;
  o[vk] += (170 * (target - o[key]) - 19 * o[vk]) * dt;
  o[key] += o[vk] * dt;
}

export function createHero(): Hero {
  const canvas = $<HTMLCanvasElement>('#stage');
  const ui = $('#heroUI');
  const backBtn = $<HTMLButtonElement>('#backBtn');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  // The print is lit mostly by key + ambient so the brand colors survive; the room env only adds sheen.
  const key = new THREE.DirectionalLight(0xfff4ea, 2.4);
  key.position.set(-0.5, 0.8, 1);
  scene.add(key);
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const rim = new THREE.DirectionalLight(0xff7a45, 1.2);
  rim.position.set(0.9, -0.4, 0.3);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(30, 1, 1, 10000);
  const slab = new THREE.Group();
  scene.add(slab);

  const S = { vw: 0, vh: 0, W: 0, H: 0, s: 1, D: 0, depth: 13, bevel: 2.6, radius: 20, gap: 14, frontZ: 16, portrait: false, tilt: 1 };
  let L: Layout;
  let posterTex: THREE.CanvasTexture | null = null;

  let topo: Topology = LANDSCAPE;

  // Per-shard materials so hover response stays local.
  const shards: Shard[] = LANDSCAPE.cells.map((cell, i) => {
    const print = new THREE.MeshPhysicalMaterial({
      roughness: 0.5, metalness: 0, specularIntensity: 0.15, clearcoat: 0.3, clearcoatRoughness: 0.12,
      envMapIntensity: 0.35, toneMapped: false,
    });
    const body = new THREE.MeshPhysicalMaterial({
      color: 0x1b1b1b, roughness: 0.4, metalness: 0.2, clearcoat: 0.55, clearcoatRoughness: 0.28,
      iridescence: 0.22, iridescenceIOR: 1.3, iridescenceThicknessRange: [180, 360],
      emissive: new THREE.Color(C.orange), emissiveIntensity: 0, envMapIntensity: 1,
    });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), [print, body]);
    const pivot = new THREE.Group();
    pivot.add(mesh); slab.add(pivot);
    return {
      i, cell, mesh, pivot, print, body, c: new V2(), half: new V2(1, 1),
      z: 0, vz: 0, rx: 0, vrx: 0, ry: 0, vry: 0, e: 0,
      traj: { x: 0, y: 0, g: 0, z: 0, rx: 0, ry: 0, rz: 0 },
    };
  });
  const meshes = shards.map((s) => s.mesh);

  // Back shard.
  const backPrint = new THREE.MeshPhysicalMaterial({ roughness: 0.4, specularIntensity: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.15, envMapIntensity: 0.35, toneMapped: false });
  const backBody = new THREE.MeshPhysicalMaterial({ color: 0x1b1b1b, roughness: 0.4, metalness: 0.2, clearcoat: 0.55, emissive: new THREE.Color(C.orange), emissiveIntensity: 0.08 });
  const back = {
    print: backPrint,
    body: backBody,
    mesh: new THREE.Mesh(new THREE.BufferGeometry(), [backPrint, backBody]),
    group: new THREE.Group(),
    a: 0, va: 0, target: 0, hover: 0, hx: 0, hy: 0,
    tex: null as THREE.CanvasTexture | null,
  };
  back.group.add(back.mesh); back.group.visible = false;
  scene.add(back.group);

  // Pointer state.
  const pointer = { x: -1e4, y: -1e4, nx: 0, ny: 0, inside: false, overUI: false };
  const tilt = { x: 0, y: 0 };
  const raycaster = new THREE.Raycaster();
  const ndc = new V2();
  const inv = new THREE.Matrix4();
  const lray = new THREE.Ray();
  const slabPt = new V2(); let slabPtValid = false;
  const push = { J1: new V2(), J2: new V2() };
  const tmp = new V3();
  let hovered = -1;

  let phase: Phase = 'hero';
  let phaseT0 = 0; let phaseDone: (() => void) | null = null;
  let lastBuild = -1;

  addEventListener('pointermove', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true;
    pointer.nx = (e.clientX / S.vw) * 2 - 1; pointer.ny = (e.clientY / S.vh) * 2 - 1;
    pointer.overUI = !!(e.target as Element | null)?.closest?.('a, button, input, select, textarea, .nav, .section');
  }, { passive: true });
  document.addEventListener('pointerleave', () => { pointer.inside = false; });
  addEventListener('blur', () => { pointer.inside = false; });

  backBtn.addEventListener('pointerenter', () => { back.hover = 1; });
  backBtn.addEventListener('pointerleave', () => { back.hover = 0; back.hx = back.hy = 0; });
  backBtn.addEventListener('pointermove', (e) => {
    const r = backBtn.getBoundingClientRect();
    back.hx = ((e.clientX - r.left) / r.width) * 2 - 1;
    back.hy = ((e.clientY - r.top) / r.height) * 2 - 1;
  });

  // ---- geometry
  function ccw(pts: Vec2[]): Vec2[] {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i]!, q = pts[(i + 1) % pts.length]!; a += p.x * q.y - q.x * p.y; }
    return a < 0 ? pts.reverse() : pts;
  }
  function inset(pts: Vec2[], d: number): Vec2[] {
    const n = pts.length, lines: { p: Vec2; dir: Vec2 }[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      const dir = b.clone().sub(a).normalize();
      lines.push({ p: a.clone().addScaledVector(new V2(-dir.y, dir.x), d), dir });
    }
    return lines.map((l2, i) => {
      const l1 = lines[(i - 1 + n) % n]!;
      const cr = l1.dir.x * l2.dir.y - l1.dir.y * l2.dir.x;
      if (Math.abs(cr) < 1e-6) return l2.p.clone();
      const t = ((l2.p.x - l1.p.x) * l2.dir.y - (l2.p.y - l1.p.y) * l2.dir.x) / cr;
      return l1.p.clone().addScaledVector(l1.dir, t);
    });
  }
  function roundedShape(pts: Vec2[], r: number): THREE.Shape {
    const s = new THREE.Shape(), n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i]!, a = pts[(i - 1 + n) % n]!, b = pts[(i + 1) % n]!;
      const rr = Math.min(r, p.distanceTo(a) * 0.45, p.distanceTo(b) * 0.45);
      const p1 = p.clone().add(a.clone().sub(p).setLength(rr));
      const p2 = p.clone().add(b.clone().sub(p).setLength(rr));
      if (i === 0) s.moveTo(p1.x, p1.y); else s.lineTo(p1.x, p1.y);
      s.quadraticCurveTo(p.x, p.y, p2.x, p2.y);
    }
    s.closePath();
    return s;
  }
  // UVs are remapped to slab coordinates so the print stays continuous across seams.
  function extrude(pts: Vec2[], o: { depth: number; bevel: number; radius: number; uvW: number; uvH: number }): THREE.BufferGeometry {
    const g = new THREE.ExtrudeGeometry(roundedShape(pts, o.radius), {
      depth: o.depth, bevelEnabled: true, bevelThickness: o.bevel, bevelSize: o.bevel * 0.8, bevelSegments: 3, curveSegments: 5,
    });
    const pos = g.attributes.position!, uv = g.attributes.uv!;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / o.uvW + 0.5, pos.getY(i) / o.uvH + 0.5);
    uv.needsUpdate = true;
    return g;
  }

  function topology(t: number, animate: boolean): Record<string, Vec2> {
    const P: Record<string, Vec2> = {};
    for (const [k, [u0, v0]] of Object.entries(topo.base)) {
      let u = u0, v = v0;
      const d = topo.drift[k];
      if (d && animate) {
        if (d.u) u += d.u[0] * Math.sin((2 * Math.PI * t) / d.u[1] + d.u[2]);
        if (d.v) v += d.v[0] * Math.sin((2 * Math.PI * t) / d.v[1] + d.v[2]);
      }
      const p = new V2((u - 0.5) * S.W, (0.5 - v) * S.H);
      if (k === 'J1' || k === 'J2') { if (topo.pushKeys.includes(k)) p.add(push[k]); }
      P[k] = p;
    }
    return P;
  }

  function buildShards(t: number): void {
    const P = topology(t, !prefersReducedMotion());
    const opts = { depth: S.depth, bevel: S.bevel, radius: S.radius, uvW: S.W, uvH: S.H };
    for (const sh of shards) {
      let pts = ccw(sh.cell.map((k) => P[k]!.clone()));
      pts = inset(pts, S.gap / 2 + S.bevel * 0.8);
      const c = pts.reduce((acc, p) => acc.add(p), new V2()).multiplyScalar(1 / pts.length);
      let hw = 0, hh = 0;
      for (const p of pts) { hw = Math.max(hw, Math.abs(p.x - c.x)); hh = Math.max(hh, Math.abs(p.y - c.y)); }
      sh.c.copy(c); sh.half.set(hw || 1, hh || 1);
      const old = sh.mesh.geometry;
      sh.mesh.geometry = extrude(pts, opts);
      old.dispose();
      sh.mesh.position.set(-c.x, -c.y, 0);
    }
  }

  function buildTrajectories(): void {
    const r = rng(42);
    for (const sh of shards) {
      const dir = sh.c.clone();
      if (dir.lengthSq() < 1) dir.set(0, 1);
      dir.normalize();
      sh.traj = {
        x: dir.x * S.W * (0.5 + r() * 0.3),
        y: dir.y * S.H * (0.5 + r() * 0.3) + S.H * 0.15,
        g: S.H * (0.7 + r() * 0.4),
        z: S.D * (1.1 + r() * 0.25),
        rx: (r() * 2 - 1) * 2.6, ry: (r() * 2 - 1) * 2.6, rz: (r() * 2 - 1) * 1.4,
      };
    }
  }

  function buildBack(): void {
    const rect = backBtn.getBoundingClientRect();
    if (!rect.width) return;
    const w = rect.width, h = rect.height, s = S.s;
    const pts = [new V2(-w / 2, -h / 2 + 3), new V2(w / 2 - 7, -h / 2), new V2(w / 2, h / 2 - 6), new V2(-w / 2 + 9, h / 2)];
    const old = back.mesh.geometry;
    back.mesh.geometry = extrude(ccw(pts), { depth: 10 * s + 2, bevel: 2, radius: 10, uvW: w, uvH: h });
    old.dispose();
    back.tex?.dispose();
    back.tex = new THREE.CanvasTexture(paintBack(w, h, Math.min(devicePixelRatio || 1, 2) * 1.5));
    back.tex.colorSpace = THREE.SRGBColorSpace;
    back.print.map = back.tex; back.print.needsUpdate = true;
    back.group.position.set(rect.left + w / 2 - S.vw / 2, S.vh / 2 - (rect.top + h / 2), 0);
  }

  function placeSlots(): void {
    ui.style.width = `${L.W}px`; ui.style.height = `${L.H}px`;
    const set = (name: string, x: number, y: number, w: number, h: number, fs: number, lh?: number) => {
      const el = $(`[data-slot="${name}"]`, ui);
      Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, fontSize: `${fs}px`, lineHeight: lh ? `${lh}px` : '' });
    };
    const wm = L.wordmark;
    set('wordmark', wm.x, wm.y, wm.w, wm.h, wm.size, wm.h);
    const hw = textWidth('HTML', `700 ${L.html.size}px ${DISPLAY}`) * 0.97;
    set('html', L.html.x, L.html.base - L.html.size * 0.74, hw, L.html.size * 0.76, L.html.size * 0.95, L.html.size * 0.76);
    const st = L.stack, stTop = st.base - (st.lines.length - 1) * st.lh - st.size * 0.74;
    set('stack', st.x, stTop, st.w + 4, st.base - stTop, st.size, st.lh);
    const bw = textWidth('BLACK.', `700 ${L.black.size}px ${DISPLAY}`) * 0.96;
    set('black', L.black.x, L.black.base - L.black.size * 0.74, bw, L.black.size * 0.76, L.black.size * 0.9, L.black.size * 0.76);
    set('motto', L.motto.x, L.motto.y, L.motto.w, L.motto.lines.length * L.motto.lh, L.motto.size, L.motto.lh);
    set('support', L.support.x, L.support.y, L.support.w, L.support.lines.length * L.support.lh, L.support.size, L.support.lh);
    set('cta1', L.cta1.x, L.cta1.y, L.cta1.w, L.cta1.h, L.cta1.size, L.cta1.h);
    set('cta2', L.cta2.x, L.cta2.y, L.cta2.w, L.cta2.h, L.cta2.size, L.cta2.h);
  }

  function resize(): void {
    // Layout viewport (excludes the scrollbar) — the fixed canvas and overlay live in it.
    const vw = root.clientWidth, vh = root.clientHeight;
    S.vw = vw; S.vh = vh;
    renderer.setSize(vw, vh, false);
    camera.aspect = vw / vh;
    S.D = vh / 2 / Math.tan(THREE.MathUtils.degToRad(15));
    camera.position.set(0, 0, S.D);
    camera.near = 1; camera.far = S.D * 4;
    camera.updateProjectionMatrix();

    const navH = parseFloat(getComputedStyle(root).getPropertyValue('--nav-h')) || 60;
    S.portrait = vh > vw * 1.05;
    const tablet = !S.portrait && vw < 1100;
    S.tilt = S.portrait ? 0.45 : tablet ? 0.65 : 1;
    if (S.portrait) { S.W = Math.round(vw * 0.9); S.H = Math.round(Math.min(vh * 0.8, vh - navH - 20)); }
    else { S.W = Math.round(vw * 0.89); S.H = Math.round(Math.min(vh * 0.83, vh - navH - 28)); }
    S.s = clamp(S.W / 1280, 0.4, 1.3);
    S.depth = 13 * S.s; S.bevel = 2.6 * S.s; S.radius = 20 * S.s;
    S.gap = 14 * S.s * (tablet || S.portrait ? 0.8 : 1);
    S.frontZ = S.depth + S.bevel;
    slab.position.set(0, -navH / 2, 0);

    L = computeLayout(S.W, S.H, S.portrait);
    topo = S.portrait ? portraitTopology((L.black.base + L.support.y) / 2 / S.H) : LANDSCAPE;
    shards.forEach((sh, i) => { sh.cell = topo.cells[i]!; });
    push.J1.set(0, 0); push.J2.set(0, 0);
    const k = Math.min(2, (devicePixelRatio || 1) * 1.25, 4096 / S.W, 4096 / S.H);
    posterTex?.dispose();
    posterTex = new THREE.CanvasTexture(paintPoster(L, k));
    posterTex.colorSpace = THREE.SRGBColorSpace;
    posterTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    for (const sh of shards) { sh.print.map = posterTex; sh.print.needsUpdate = true; }

    buildShards(performance.now() / 1000);
    buildTrajectories();
    placeSlots();
    if (!backBtn.hidden) buildBack();
  }

  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 120); });

  // ---- overlay alignment (homography from the slab's projected front corners)
  const corners = [new V3(), new V3(), new V3(), new V3()];
  const dst: Point[] = [[0, 0], [0, 0], [0, 0], [0, 0]];
  function project(local: THREE.Vector3, out: Point): void {
    tmp.copy(local).applyMatrix4(slab.matrixWorld).project(camera);
    out[0] = (tmp.x + 1) / 2 * S.vw; out[1] = (1 - tmp.y) / 2 * S.vh;
  }
  function syncOverlay(): void {
    const z = S.frontZ;
    corners[0]!.set(-S.W / 2, S.H / 2, z); corners[1]!.set(S.W / 2, S.H / 2, z);
    corners[2]!.set(S.W / 2, -S.H / 2, z); corners[3]!.set(-S.W / 2, -S.H / 2, z);
    corners.forEach((c, i) => project(c, dst[i]!));
    ui.style.transform = homography(S.W, S.H, dst);
  }

  // ---- animation
  function updatePointerOnSlab(): void {
    slabPtValid = false;
    if (!pointer.inside) return;
    ndc.set(pointer.nx, -pointer.ny);
    raycaster.setFromCamera(ndc, camera);
    inv.copy(slab.matrixWorld).invert();
    lray.copy(raycaster.ray).applyMatrix4(inv);
    if (Math.abs(lray.direction.z) < 1e-6) return;
    const t = (S.frontZ - lray.origin.z) / lray.direction.z;
    if (t <= 0) return;
    slabPt.set(lray.origin.x + lray.direction.x * t, lray.origin.y + lray.direction.y * t);
    slabPtValid = true;
  }

  function updateJunctions(t: number, dt: number): void {
    const R = Math.min(S.W, S.H) * 0.28, maxPush = S.W * 0.03;
    const P = topology(t, !prefersReducedMotion());
    for (const k of topo.pushKeys) {
      const target = new V2();
      if (slabPtValid && phase === 'hero' && !prefersReducedMotion()) {
        const base = P[k]!.clone().sub(push[k]);
        const d = base.sub(slabPt);
        const dist = d.length();
        if (dist < R && dist > 1e-3) target.copy(d.normalize().multiplyScalar((1 - dist / R) ** 2 * maxPush));
      }
      push[k].lerp(target, 1 - Math.exp(-dt / 0.35));
    }
  }

  function startPhase(next: Phase, done: () => void): void {
    phase = next; phaseT0 = performance.now() / 1000; phaseDone = done;
  }

  let last = performance.now();
  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 1 / 30); last = now;
    if (document.hidden) return;
    const heroOnScreen = window.scrollY < S.vh * 1.02 || phase !== 'hero';
    if (!heroOnScreen && !back.group.visible) return;
    const t = now / 1000;
    const reduced = prefersReducedMotion();

    // Global tilt with ~0.3s exponential smoothing; neutral pose when the pointer leaves.
    const k = 1 - Math.exp(-dt / 0.3);
    const allowTilt = !reduced && pointer.inside;
    const tY = THREE.MathUtils.degToRad((allowTilt ? pointer.nx * 7 * S.tilt : 0) - 1.2);
    const tX = THREE.MathUtils.degToRad((allowTilt ? -pointer.ny * 5.5 * S.tilt : 0) + 0.8);
    tilt.y += (tY - tilt.y) * k; tilt.x += (tX - tilt.x) * k;
    slab.rotation.set(tilt.x, tilt.y, 0);
    slab.updateMatrixWorld();

    updatePointerOnSlab();

    if (phase === 'hero') {
      updateJunctions(t, dt);
      if (!reduced && t - lastBuild > 1 / 30) { buildShards(t); lastBuild = t; }
      hovered = -1;
      if (pointer.inside && !pointer.overUI) {
        ndc.set(pointer.nx, -pointer.ny);
        raycaster.setFromCamera(ndc, camera);
        const hit = raycaster.intersectObjects(meshes, false)[0];
        hovered = hit ? meshes.indexOf(hit.object as Shard['mesh']) : -1;
      }
    }

    let allDone = true;
    const pt = t - phaseT0;
    for (const sh of shards) {
      const isHot = sh.i === hovered && phase === 'hero';
      let ox = 0, oy = 0;
      if (isHot && slabPtValid) {
        ox = clamp((slabPt.x - sh.c.x) / sh.half.x, -1, 1);
        oy = clamp((slabPt.y - sh.c.y) / sh.half.y, -1, 1);
      }
      spring(sh, 'z', isHot ? 50 * S.s : 0, dt);
      spring(sh, 'rx', isHot ? -oy * 0.24 : 0, dt);
      spring(sh, 'ry', isHot ? ox * 0.24 : 0, dt);

      if (phase === 'shatter') {
        const ti = clamp((pt - 0.08 - sh.i * 0.045) / 0.54, 0, 1);
        sh.e = easeInCubic(ti);
        if (ti < 1) allDone = false;
      } else if (phase === 'assemble') {
        const ti = clamp((pt - (shards.length - 1 - sh.i) * 0.04) / 0.62, 0, 1);
        sh.e = 1 - easeOutBack(ti);
        if (ti < 1) allDone = false;
      } else if (phase === 'gone') sh.e = 1;
      else sh.e = 0;

      const e = sh.e, tr = sh.traj;
      sh.pivot.position.set(sh.c.x + tr.x * e, sh.c.y + tr.y * e - tr.g * e * e, sh.z + tr.z * e);
      sh.pivot.rotation.set(sh.rx + tr.rx * e, sh.ry + tr.ry * e, tr.rz * e);

      const h = clamp(sh.z / (50 * S.s), 0, 1);
      sh.body.emissiveIntensity = 0.28 * h;
      sh.body.clearcoat = 0.55 + 0.3 * h;
      sh.print.clearcoat = 0.35 + 0.4 * h;
    }

    if ((phase === 'shatter' || phase === 'assemble') && allDone) {
      const done = phaseDone;
      if (phase === 'shatter') { phase = 'gone'; slab.visible = false; }
      else { phase = 'hero'; ui.classList.remove('is-out'); }
      phaseDone = null;
      done?.();
    }

    // Back shard: spring in, idle wobble, tip toward the cursor.
    spring(back, 'a', back.target, dt);
    back.group.visible = back.a > 0.01;
    if (back.group.visible) {
      const a = Math.max(0, back.a);
      const wob = reduced ? 0 : 1;
      back.group.scale.setScalar(a);
      back.mesh.rotation.set(
        wob * Math.sin(t * 1.1) * 0.06 - back.hy * 0.32 * back.hover,
        wob * Math.sin(t * 0.8 + 1) * 0.08 + back.hx * 0.32 * back.hover,
        wob * Math.sin(t * 0.6 + 2) * 0.02,
      );
      back.mesh.position.z = 18 * back.hover;
      back.body.emissiveIntensity = 0.08 + 0.22 * back.hover;
    }

    if (phase === 'hero') syncOverlay();
    renderer.render(scene, camera);
  }

  resize();
  syncOverlay();
  requestAnimationFrame(frame);
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  return {
    shatter(done) {
      ui.classList.add('is-out');
      buildTrajectories();
      slab.visible = true;
      startPhase('shatter', done);
    },
    assemble(done) {
      slab.visible = true;
      startPhase('assemble', done);
    },
    fade(out) {
      canvas.classList.toggle('is-faded', out);
      ui.classList.toggle('is-out', out);
      backBtn.classList.toggle('is-plain', out);
    },
    showBack(on) {
      if (prefersReducedMotion()) { backBtn.classList.add('is-plain'); return; }
      backBtn.classList.remove('is-plain');
      if (on) { buildBack(); back.a = 0; back.va = 0; }
      back.target = on ? 1 : 0;
    },
  };
}
