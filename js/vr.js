// VR support (WebXR): Quest / Pico / Index / any headset with a WebXR browser.
//  * Weapons live in your hands. One hand holds the gun, the other grabs the fore-end for a two-handed hold that steadies and aims it like the real thing;
//    bullets leave the muzzle along the barrel (no crosshair), and the gun kicks in your hands.
//  * Body holsters: primary over the shoulder, secondary on the hip, knife on the chest strap. Squeeze the grip on a holster to draw, squeeze again on it to put away.
//  * Physical reloads: press A to drop the magazine, grab a fresh one from your belt pouch with the other hand's grip, push it into the gun and let go.
//    (Racking the charging handle is automatic unless you turn that off; shotguns, bolt guns and revolvers are loaded one round at a time.)
//  * Grenades come off the chest rig: grab, throw with real velocity. Knife: stab / slash with the controller.
//  * Wrist panel (ammo, health, score) on the off hand, floating prompts, comfort vignette, snap / smooth turn, in-VR pause + lobby menu, hand tracking (pinch = trigger).
// Everything is driven from game.js through a handful of hooks (preUpdate / render / vrAim); the desktop game is untouched when no headset is in use.
import * as THREE from 'three';
import * as M from './vrmath.js?v=0.28.3';
import { buildGun } from './gunmodels.js?v=0.28.3';

export const VR_DEFAULTS = { hand: 'right', turn: 'snap', moveRel: 'head', reload: 'physical', autoCharge: true, grab: 'hold', manualCycle: true, comfort: true, quality: 'perf', haptics: true };
const MAG_CLASS_NONE = (w) => w.cls === 'shotgun' || w.cls === 'sniper' || w.id === 'magnum';        // loaded one round at a time
const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const GLOVE = 0x23271f, SLEEVE = 0x3b4a3a;

// ---------------------------------------------------------------------------------------------- hands
function makeHand(left) {
  const mir = left ? -1 : 1, root = new THREE.Group(), gm = new THREE.MeshStandardMaterial({ color: GLOVE, roughness: 0.85 }), sm = new THREE.MeshStandardMaterial({ color: SLEEVE, roughness: 0.95 });
  const box = (w, h, d, mat, x, y, z, par = root) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); par.add(m); return m; };
  box(0.03, 0.085, 0.095, gm, 0, 0, 0.004);                                                            // palm: normal points at -x (right hand) / +x (left hand), fingers along -z
  box(0.034, 0.05, 0.05, gm, mir * -0.002, 0.0, 0.06);                                                 // heel of the hand
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.07, 10), gm); cuff.rotation.x = Math.PI / 2; cuff.position.set(0, 0, 0.1); root.add(cuff);
  const fingers = [], L = [[0.034, 0.024, 0.02], [0.037, 0.026, 0.021], [0.034, 0.024, 0.019], [0.028, 0.019, 0.016]];
  [0.032, 0.011, -0.01, -0.03].forEach((y, i) => {
    const base = new THREE.Group(); base.position.set(0, y, -0.047); root.add(base);
    let par = base; const segs = [];
    for (let s = 0; s < 3; s++) { const l = L[i][s], g = new THREE.Group(); if (s) g.position.z = -L[i][s - 1]; par.add(g); box(0.016, 0.017, l, gm, 0, 0, -l / 2, g); segs.push(g); par = g; }
    fingers.push(segs);
  });
  const th = new THREE.Group(); th.position.set(mir * -0.012, 0.04, -0.012); th.rotation.set(0, mir * 0.25, 0); root.add(th);
  const t1 = new THREE.Group(); th.add(t1); box(0.017, 0.018, 0.034, gm, 0, 0, -0.017, t1);
  const t2 = new THREE.Group(); t2.position.z = -0.034; t1.add(t2); box(0.015, 0.016, 0.026, gm, 0, 0, -0.013, t2);
  const hand = { root, left, curl: [0, 0, 0, 0, 0] };
  hand.setCurl = (c) => {                                                                              // c = [thumb, index, middle, ring, pinky], 0 open .. 1 closed
    for (let i = 0; i < 4; i++) { const k = Math.max(0, Math.min(1, c[i + 1])) * -mir; fingers[i][0].rotation.y = 1.25 * k; fingers[i][1].rotation.y = 1.45 * k; fingers[i][2].rotation.y = 0.95 * k; }
    const k = Math.max(0, Math.min(1, c[0])) * -mir; t1.rotation.y = 0.55 * k; t1.rotation.z = mir * 0.35 * Math.max(0, Math.min(1, c[0])); t2.rotation.y = 0.7 * k;
    hand.curl = c;
  };
  hand.setCurl([0.2, 0.2, 0.2, 0.2, 0.2]);
  return hand;
}

// A full arm: shoulder ball, upper arm, elbow joint, forearm. Solved with two-bone IK from the shoulder to the wrist each frame.
function makeArm() {
  const sm = new THREE.MeshStandardMaterial({ color: SLEEVE, roughness: 0.95 }), dk = new THREE.MeshStandardMaterial({ color: 0x2a3228, roughness: 0.9 });
  const root = new THREE.Group(), cyl = (r1, r2, mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, 1, 12), mat); root.add(m); return m; }, ball = (r, mat) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat); root.add(m); return m; };
  return { root, up: cyl(0.05, 0.043, sm), fore: cyl(0.042, 0.034, sm), sh: ball(0.056, sm), el: ball(0.047, dk), cuff: cyl(0.038, 0.037, dk) };
}
const _Y = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion();
function place(mesh, a, b) {                                                                          // stretch a unit-height cylinder between two points
  _a.set(a[0], a[1], a[2]); _b.set(b[0], b[1], b[2]); const d = _b.clone().sub(_a), l = d.length() || 1e-4;
  mesh.position.copy(_a).addScaledVector(d, 0.5); mesh.quaternion.copy(_q.setFromUnitVectors(_Y, d.multiplyScalar(1 / l))); mesh.scale.set(1, l, 1);
}

// ---------------------------------------------------------------------------------------------- floating canvas panels
class Panel {
  constructor(w, h, px) {
    this.size = [w, h]; this.cv = document.createElement('canvas'); this.cv.width = px; this.cv.height = Math.round(px * h / w); this.ctx = this.cv.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.cv); if (THREE.SRGBColorSpace) this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    this.mesh.renderOrder = 20; this.buttons = [];
  }
  draw(fn) { const c = this.ctx; c.clearRect(0, 0, this.cv.width, this.cv.height); fn(c, this.cv.width, this.cv.height); this.tex.needsUpdate = true; }
  place(pos, q) { this.mesh.position.set(pos[0], pos[1], pos[2]); this.mesh.quaternion.set(q[0], q[1], q[2], q[3]); this.pos = pos; this.q = q; }
}
function rrect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
const FONT = "'Bahnschrift Condensed','Roboto Condensed','Arial Narrow',Arial,sans-serif";

// ---------------------------------------------------------------------------------------------- the VR system
export class VR {
  constructor(game, opt) {
    this.g = game; this.opt = Object.assign({}, VR_DEFAULTS, opt || {}); this.active = false; this.session = null; this.sim = null;
    this.hooks = {}; this.rigPos = [0, 0, 0]; this.rigYaw = 0; this.headL = [0, 1.65, 0]; this.headQ = [0, 0, 0, 1]; this.head = [0, 1.65, 0]; this.headYaw = 0; this.bodyYaw = 0; this.stand = 1.65;
    this.group = new THREE.Group(); this.rig = new THREE.Group(); this.lobbyScene = null;
    this.H = [this._mkHand(0), this._mkHand(1)]; this.hand0 = 'gun'; this.sup = { mode: 'free' }; this.nade = null; this.drops = []; this.toasts = []; this.needSnap = true;
    this.rk = { z: 0, vz: 0, rx: 0, vrx: 0, rz: 0, vrz: 0 }; this.gunQ = null; this.holdQ = M.QI; this.gunCache = {}; this.shotT = -9; this.adsK = 0; this.turnLatch = false; this.menuMode = null; this.hover = null;
    this.prevHp = 100; this.dmg = 0; this.blockT = 0; this.fade = 0; this.lastPos = null; this.wasSwing = 0; this.knifeV = 0; this.stickUp = false; this.tick = 0;
  }
  _mkHand(i) { return { i, hand: i ? 'right' : 'left', src: null, ctrl: null, grip: null, on: false, p: [0, 0, 0], q: M.QI, rp: [0, 0, 0], rq: M.QI, v: [0, 0, 0], btn: [], axes: [0, 0, 0, 0], edge: {}, prev: {}, sel: false, sq: false, model: null, zone: null, pinch: 0 }; }
  get presenting() { return !!(this.active && (this.sim || (this.g.renderer.xr && this.g.renderer.xr.isPresenting))); }
  static async supported() { try { return !!(navigator.xr && (await navigator.xr.isSessionSupported('immersive-vr'))); } catch (e) { return false; } }
  get D() { return this.H.find((h) => h.hand === this.opt.hand) || this.H[this.opt.hand === 'left' ? 0 : 1]; }      // the gun hand (controllers are matched by the handedness they report)
  get S() { const d = this.D; return this.H[0] === d ? this.H[1] : this.H[0]; }
  get side() { return this.opt.hand === 'left' ? -1 : 1; }

  // ------------------------------------------------------------------ session
  async enter() {
    const g = this.g, r = g.renderer;
    if (this.active) return true;
    let session;
    try { session = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking', 'bounded-floor'] }); }
    catch (e) { session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'local', 'hand-tracking'] }); }   // headsets that refuse a required local-floor
    r.xr.enabled = true; r.xr.setReferenceSpaceType('local-floor');
    r.xr.setFramebufferScaleFactor(this.opt.quality === 'high' ? 1.0 : 0.85);
    this.saved = { shadows: r.shadowMap.enabled, bloom: g.gfxQ && g.gfxQ.bloom, autoClear: r.autoClear, fov: g.camera.fov };
    if (this.opt.quality !== 'high') { r.shadowMap.enabled = false; if (g.gfxQ) g.gfxQ.bloom = false; } else if (g.gfxQ) g.gfxQ.bloom = false;
    r.autoClear = true;
    try { await r.xr.setSession(session); } catch (e) { try { session.end(); } catch (e2) { /* ignore */ } r.xr.enabled = false; r.autoClear = false; throw e; }
    this.session = session; this.active = true;
    this._setup();
    session.addEventListener('end', () => this._ended());
    r.setAnimationLoop((t) => { try { this.hooks.step && this.hooks.step(t); } catch (e) { console.error(e); } });
    this.toast('VR ready: squeeze a grip on a holster to draw', 4);
    return true;
  }
  exit() { if (this.session) { try { this.session.end(); } catch (e) { this._ended(); } } else this._ended(); }
  _ended() {
    const g = this.g, r = g.renderer; if (!this.active) return;
    this.active = false; this.session = null; r.setAnimationLoop(null);
    if (r.xr) { r.xr.enabled = false; }
    if (this.saved) { r.shadowMap.enabled = this.saved.shadows; if (g.gfxQ && this.saved.bloom !== undefined) g.gfxQ.bloom = this.saved.bloom; r.autoClear = false; g.camera.fov = this.saved.fov; }
    if (g.camera.parent === this.rig) this.rig.remove(g.camera);
    if (this.vig) { g.camera.remove(this.vig); g.camera.remove(this.flash); }
    g.camera.position.set(0, 0, 0); g.camera.rotation.set(0, 0, 0); g.camera.updateProjectionMatrix();
    if (this.group.parent) this.group.parent.remove(this.group);
    g.vrAim = null; g.joy.x = g.joy.y = 0; g.fireHeld = false; g.adsHeld = false; g.keys = {};
    const p = g.player; if (p) { p.vrNeedCharge = false; p.vrSafe = false; p.vrSemi = false; p.pitch = 0; }
    g.resize(); if (g.scene && g.player) g.setPlayerVm();
    if (this.hooks.raf) this.hooks.raf();
  }
  _setup() {
    const g = this.g, r = g.renderer;
    this.rig.add(g.camera);
    for (let i = 0; i < 2; i++) {
      const H = this.H[i], c = r.xr.getController(i), gr = r.xr.getControllerGrip(i); H.ctrl = c; H.grip = gr; this.rig.add(c); this.rig.add(gr);
      c.addEventListener('connected', (e) => { H.src = e.data; H.hand = e.data.handedness === 'left' ? 'left' : e.data.handedness === 'right' ? 'right' : H.hand; });
      c.addEventListener('disconnected', () => { H.src = null; H.on = false; });
      c.addEventListener('selectstart', () => { H.sel = true; }); c.addEventListener('selectend', () => { H.sel = false; });
      c.addEventListener('squeezestart', () => { H.sq = true; }); c.addEventListener('squeezeend', () => { H.sq = false; });
      const hd = r.xr.getHand ? r.xr.getHand(i) : null; if (hd) { H.hd = hd; this.rig.add(hd); }
    }
    this.laser = []; for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 1), new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.7, depthTest: false })); m.renderOrder = 30; m.visible = false; this.laser.push(m); }
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false })); this.dot.renderOrder = 31; this.dot.visible = false;
    this.wrist = new Panel(0.17, 0.115, 512); this.msg = new Panel(0.7, 0.14, 768); this.menu = new Panel(1.6, 1.2, 1280);
    this.vig = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: this._vigTex(), transparent: true, depthTest: false, depthWrite: false, opacity: 0 })); this.vig.position.set(0, 0, -0.35); this.vig.renderOrder = 100; g.camera.add(this.vig);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthTest: false, depthWrite: false, opacity: 0 })); this.flash.position.set(0, 0, -0.3); this.flash.renderOrder = 101; g.camera.add(this.flash);
    this.needSnap = true; this._buildScene(g.scene);
  }
  _vigTex() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256; const c = cv.getContext('2d'), gr = c.createRadialGradient(128, 128, 40, 128, 128, 128);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.0)'); gr.addColorStop(1, 'rgba(0,0,0,1)'); c.fillStyle = gr; c.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(cv);
  }
  _buildScene(scene) {                                                                                // (re)attach every VR object to the current match scene
    const grp = this.group; while (grp.children.length) grp.remove(grp.children[0]);
    grp.add(this.rig);                                                                                  // camera, controllers and the comfort overlays live under the rig, which must be in the rendered scene
    if (this.H[0].model) { /* hands persist */ }
    for (const H of this.H) { if (!H.model) H.model = makeHand(H.i === 0); grp.add(H.model.root); }
    for (const m of this.laser) grp.add(m); grp.add(this.dot); grp.add(this.wrist.mesh); grp.add(this.msg.mesh); grp.add(this.menu.mesh);
    this.slotInst = [null, null]; this.knifeInst = null; this.heldMag = null; this.pouch = null; this.drops = [];
    for (const H of this.H) { H.arm = makeArm(); grp.add(H.arm.root); }
    if (scene) scene.add(grp);
  }
  onStart() { this.needSnap = true; this.hand0 = this.opt.grab === 'hold' ? 'none' : 'gun'; if (this.opt.grab === 'hold') this.toast('GRIP ON YOUR HIP OR SHOULDER TO DRAW', 4); this.sup = { mode: 'free' }; this.nade = null; this.menuMode = null; if (this.group.parent !== this.g.scene) this._buildScene(this.g.scene); const p = this.g.player; if (p) p.vrNeedCharge = false; }
  toast(text, secs = 1.6) { this.toasts.push({ text, t: secs }); if (this.toasts.length > 3) this.toasts.shift(); this.msgDirty = true; }
  buzz(H, amp = 0.5, ms = 40) {
    if (!this.opt.haptics || !H || !H.src || !H.src.gamepad) return;
    try { const gp = H.src.gamepad, a = gp.hapticActuators && gp.hapticActuators[0]; if (a && a.pulse) a.pulse(amp, ms); else if (gp.vibrationActuator && gp.vibrationActuator.playEffect) gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: amp, weakMagnitude: amp }); } catch (e) { /* no haptics */ }
  }

  // ------------------------------------------------------------------ tracking -> world
  _poseWorld(lp, lq) { return [M.add(this.rigPos, M.qRot(M.qYaw(this.rigYaw), lp)), M.qMul(M.qYaw(this.rigYaw), lq)]; }
  _readTracking(dt) {
    const r = this.g.renderer;
    if (this.sim) { const s = this.sim; this.headL = s.head.slice(); this.headQ = s.headQ.slice(); }
    else {
      let got = false;
      try { const fr = r.xr.getFrame && r.xr.getFrame(), ref = r.xr.getReferenceSpace(), vp = fr && ref && fr.getViewerPose(ref); if (vp) { const t = vp.transform; this.headL = [t.position.x, t.position.y, t.position.z]; this.headQ = [t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w]; got = true; } } catch (e) { /* fall back */ }
      if (!got) { const c = this.g.camera; this.headL = [c.position.x, c.position.y, c.position.z]; this.headQ = [c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w]; }
    }
    for (const H of this.H) {
      const old = H.on ? H.p : null;
      if (this.sim) { const s = this.sim.hands[H.i]; H.on = !!s; if (s) { H.lp = s.p.slice(); H.lq = s.q.slice(); H.rlq = (s.rq || s.q).slice(); H.btn = (s.btn || []).slice(); H.axes = (s.axes || [0, 0, 0, 0]).slice(); H.sel = !!s.sel; H.sq = !!s.sq; } }
      else {
        const gr = H.grip, ct = H.ctrl; H.on = !!(H.src && gr && (gr.visible || (H.hd && H.hd.visible) || (ct && ct.visible)));
        if (H.on) {
          const use = gr.visible ? gr : ct; H.lp = [use.position.x, use.position.y, use.position.z]; H.lq = [use.quaternion.x, use.quaternion.y, use.quaternion.z, use.quaternion.w];
          H.rlq = [ct.quaternion.x, ct.quaternion.y, ct.quaternion.z, ct.quaternion.w];
          const gp = H.src.gamepad; H.btn = gp ? gp.buttons.map((b) => b.value) : []; H.axes = gp ? gp.axes.slice() : [0, 0, 0, 0];
          if (H.src.hand && H.hd) { H.pinch = this._pinch(H); }
        }
      }
      if (!H.on) { H.pressed = {}; continue; }
      const [wp, wq] = this._poseWorld(H.lp, H.lq); H.p = wp; H.q = wq; H.rq = M.qMul(M.qYaw(this.rigYaw), H.rlq);
      if (old && dt > 0) H.v = M.lerp3(H.v, M.mul(M.sub(wp, old), 1 / dt), M.damp(25, dt));
      const b = (i) => (H.btn[i] || 0), ax = H.axes.length >= 4 ? [H.axes[2], H.axes[3]] : [H.axes[0] || 0, H.axes[1] || 0];
      const cur = { trig: Math.max(b(0), H.sel ? 1 : 0), grip: Math.max(b(1), H.sq ? 1 : 0), stickBtn: b(3) > 0.5, a: b(4) > 0.5, b: b(5) > 0.5 }, pd = H.pd || {};
      H.trig = cur.trig; H.gripV = cur.grip; H.ax = M.stick(ax[0], ax[1]); H.rawAx = ax;
      const dn = { grip: cur.grip > (pd.grip ? 0.35 : 0.6), trig: cur.trig > (pd.trig ? 0.35 : 0.55), stickBtn: cur.stickBtn, a: cur.a, b: cur.b };
      H.edge = {}; for (const k in dn) H.edge[k] = dn[k] && !pd[k] ? 1 : !dn[k] && pd[k] ? -1 : 0;
      H.pd = dn; H.down = dn;
    }
  }
  _pinch(H) {                                                                                        // hand tracking: thumb-index pinch = trigger, thumb-middle pinch = grip
    try { const j = H.hd.joints, d = (a, b) => (j[a] && j[b] ? Math.hypot(j[a].position.x - j[b].position.x, j[a].position.y - j[b].position.y, j[a].position.z - j[b].position.z) : 1);
      H.sel = d('thumb-tip', 'index-finger-tip') < 0.025; H.sq = d('thumb-tip', 'middle-finger-tip') < 0.03; return H.sel ? 1 : 0; } catch (e) { return 0; }
  }
  _fingerCurl(H) {
    if (!(H.src && H.src.hand && H.hd && H.hd.joints)) return null;
    try { const j = H.hd.joints, pos = (n) => (j[n] ? [j[n].position.x, j[n].position.y, j[n].position.z] : null), w = pos('wrist'); if (!w) return null;
      const f = (k) => { const a = pos(k + '-metacarpal') || pos(k + '-phalanx-proximal'), t = pos(k + '-tip'); return a && t ? M.curlFromJoints(w, a, t) : 0.3; };
      const th = pos('thumb-tip'), ib = pos('index-finger-metacarpal'); return [th && ib ? M.clamp(1 - M.dist(th, pos('index-finger-phalanx-proximal') || ib) / 0.07, 0, 1) : 0.3, f('index-finger'), f('middle-finger'), f('ring-finger'), f('pinky-finger')]; } catch (e) { return null; }
  }

  // ------------------------------------------------------------------ before the game's update: read the controllers, drive the player
  preUpdate(dt) {
    const g = this.g, p = g.player; if (!p || !this.presenting) return;
    this._readTracking(dt); this.fresh = true;
    // --- rig follows the player; physical walking is absorbed into the player (with collisions)
    const hw = () => M.add(this.rigPos, M.qRot(M.qYaw(this.rigYaw), this.headL));
    if (this.needSnap || (this.lastPos && Math.hypot(p.pos.x - this.lastPos[0], p.pos.z - this.lastPos[1]) > 3 && !p.mantle)) {
      const hy = M.yawOfQuat(this.headQ); this.rigYaw = p.yaw - hy; this.bodyYaw = p.yaw;
      const hl = M.qRot(M.qYaw(this.rigYaw), [this.headL[0], 0, this.headL[2]]); this.rigPos = [p.pos.x - hl[0], p.pos.y, p.pos.z - hl[2]]; this.needSnap = false; this.stand = Math.max(1.5, this.headL[1]);
    }
    let head = hw();
    const dx = head[0] - p.pos.x, dz = head[2] - p.pos.z;
    if (p.alive && (Math.abs(dx) > 0.004 || Math.abs(dz) > 0.004) && !p.mantle) {
      const ok = (x, z) => !g.col.overlaps(x, p.pos.y + 0.05, z, p.hw || 0.3, 1.0);
      if (ok(head[0], head[2])) { p.pos.x = head[0]; p.pos.z = head[2]; this.blockT = Math.max(0, this.blockT - dt * 4); }
      else if (ok(head[0], p.pos.z)) { p.pos.x = head[0]; this.blockT += dt; }
      else if (ok(p.pos.x, head[2])) { p.pos.z = head[2]; this.blockT += dt; }
      else this.blockT += dt;
    } else this.blockT = Math.max(0, this.blockT - dt * 3);
    if (Math.hypot(dx, dz) > 1.6) { const hl = M.qRot(M.qYaw(this.rigYaw), [this.headL[0], 0, this.headL[2]]); this.rigPos = [p.pos.x - hl[0], p.pos.y, p.pos.z - hl[2]]; this.blockT = 0; }
    this.rigPos[1] = p.pos.y; head = hw(); this.head = head; this.headYaw = M.yawOfQuat(M.qMul(M.qYaw(this.rigYaw), this.headQ));
    this.pBefore = [p.pos.x, p.pos.z];
    // torso yaw trails the head a little so the holsters stay where your hands expect them
    let dy = this.headYaw - this.bodyYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.bodyYaw += dy * M.damp(3.5, dt);
    this.stand = Math.max(1.35, Math.min(2.1, Math.max(this.stand - dt * 0.0005, this.headL[1])));
    // --- stick turning
    const T = this.D;                                                                                 // the turn stick is on the gun hand, the move stick on the other
    const tx = T.on ? T.ax[0] : 0, ty = T.on ? T.ax[1] : 0;
    if (this.opt.turn === 'snap') {
      if (Math.abs(tx) > 0.7 && !this.turnLatch) { this._turn(-Math.sign(tx) * Math.PI / 4); this.turnLatch = true; this.turnPulse = 0.18; }
      else if (Math.abs(tx) < 0.35) this.turnLatch = false;
    } else if (this.opt.turn === 'smooth' && Math.abs(tx) > 0.1) { this._turn(-tx * dt * 1.9); this.turnPulse = 0.1; }
    // --- movement
    const L = this.S, mv = L.on ? L.ax : [0, 0];
    if (p.alive) {
      const yawSrc = this.opt.moveRel === 'hand' && L.on ? M.yawOfQuat(L.rq) : this.headYaw;
      p.yaw = yawSrc; p.pitch = 0;
      g.joy.x = mv[0]; g.joy.y = mv[1];
      if (L.edge.stickBtn === 1 && !(T.on && T.down && T.down.stickBtn)) this.sprintLatch = !this.sprintLatch;
      if (Math.hypot(mv[0], mv[1]) < 0.2 || mv[1] > -0.2) this.sprintLatch = false;
      g.keys.ShiftLeft = !!this.sprintLatch;
      const jump = !!(this.D.on && this.D.down && this.D.down.stickBtn && !(L.on && L.down && L.down.stickBtn)); g.keys.Space = jump;
      g.keys.KeyC = this.headL[1] < Math.min(1.15, this.stand * 0.62);
      const use = !!(L.on && L.btn[4] > 0.5); g.keys.KeyE = use; g.playerUsing = g.playerUsing || use;
      if (use !== !!this.useHeld) { this.useHeld = use; if (g.zm) g.zm.localUse(use); else if (g.br) g.br.localUse(use); }
      if (T.on && ty < -0.85 && !this.stickUp) { this.stickUp = true; const s = g.streaks && !g.net && g.streaks.ready && Object.keys(g.streaks.ready).find((k) => g.streaks.ready[k] > 0); if (s) g.streaks.use(s); } else if (ty > -0.4) this.stickUp = false;
      if (L.edge.b === 1) { g.pause(); }
      if (T.on && L.on && L.down && T.down && L.down.stickBtn && T.down.stickBtn && (T.edge.stickBtn === 1 || L.edge.stickBtn === 1)) { this.stand = this.headL[1]; this.toast('HEIGHT CALIBRATED', 1.2); }   // click both sticks to recalibrate standing height
    }
    this.moveMag = Math.hypot(mv[0], mv[1]);
    if (p.alive && g.state === 'playing') this._hands(dt); else { g.fireHeld = false; g.adsHeld = false; g.vrAim = null; }
    this.lastPos = [p.pos.x, p.pos.z];
  }
  _turn(a) {                                                                                         // rotate the rig about the head so the view doesn't swing
    const head = M.add(this.rigPos, M.qRot(M.qYaw(this.rigYaw), this.headL));
    this.rigYaw += a; const hl = M.qRot(M.qYaw(this.rigYaw), this.headL); this.rigPos = [head[0] - hl[0], this.rigPos[1], head[2] - hl[2]];
    this.bodyYaw += a;
  }

  // ------------------------------------------------------------------ weapons / holsters / mags / grenades
  _zones(s) {                                                                                         // body-frame zones: [right, up(m at 1.7 m tall), back], radius
    const m = this.side, z = { primary: [[0.2 * m, 1.38, 0.13], 0.26], secondary: [[0.25 * m, 0.9, 0.02], 0.2], knife: [[-0.2 * m, 1.42, -0.02], 0.16], mags: [[-0.2 * m, 0.98, -0.1], 0.26], nade: [[-0.12 * m, 1.2, -0.14], 0.17] };
    const out = {}; for (const k in z) { const pt = M.bodyPoint(this.head, this.bodyYaw, s, z[k][0]); pt[1] += this.rigPos[1]; out[k] = { p: pt, r: z[k][1] * Math.max(0.85, s) }; } return out;
  }
  _gunInst(slot) {                                                                                    // an instance of the weapon in loadout slot `slot`
    const p = this.g.player, w = slot === 'knife' ? this.g.knifeW() : p.weapons[slot], key = `${w.id}:${w.attMask || 0}`;
    const cur = slot === 'knife' ? this.knifeInst : this.slotInst[slot];
    if (cur && cur.key === key) return cur;
    if (cur) this.group.remove(cur.root);
    const inst = this._makeGun(w, key); this.group.add(inst.root); if (slot === 'knife') this.knifeInst = inst; else this.slotInst[slot] = inst; return inst;
  }
  _makeGun(w, key) {
    const gun = buildGun(w), u = Object.assign({ grip: { x: 0, y: -0.05, z: 0.06 }, fore: { x: 0, y: -0.03, z: -0.2 }, muzzle: { x: 0, y: 0.02, z: -0.4 } }, gun.userData || {}), root = new THREE.Group(); root.add(gun); root.visible = false;
    const mags = [], slides = [], bolts = [], pumps = [];
    gun.traverse((o) => { const d = o.userData; if (!d || o === gun) return; const e = { m: o, p: o.position.clone() }; if (d.mag) mags.push(e); if (d.slide) slides.push(e); if (d.bolt) bolts.push(e); if (d.pump) pumps.push(e); });
    let mc = [0, -0.04, 0];
    if (mags.length) { mc = [0, 0, 0]; for (const e of mags) { const gm = e.m.geometry; if (gm && !gm.boundingBox && typeof gm.computeBoundingBox === 'function') gm.computeBoundingBox(); const bb = gm && gm.boundingBox; mc[0] += e.p.x + (bb ? (bb.min.x + bb.max.x) / 2 : 0); mc[1] += e.p.y + (bb ? (bb.min.y + bb.max.y) / 2 : 0); mc[2] += e.p.z + (bb ? (bb.min.z + bb.max.z) / 2 : 0); } mc = M.mul(mc, 1 / mags.length); }
    const flash = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), new THREE.MeshBasicMaterial({ map: this.g.flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); const mz = u.muzzle || { x: 0, y: 0, z: -0.4 };
    flash.position.set(mz.x, mz.y, mz.z); flash.visible = false; gun.add(flash);
    const inst = { key, w, root, gun, u, mags, slides, bolts, pumps, flash, magC: mc, G: [u.grip.x, u.grip.y, u.grip.z], F: [u.fore.x, u.fore.y, u.fore.z], MZ: [mz.x, mz.y, mz.z], pistol: !!u.pistol, sightY: u.sightY || 0.06 };
    inst.noMag = MAG_CLASS_NONE(w) || !mags.length;
    if (w.scope) this._scopeLens(inst);
    return inst;
  }
  _scopeLens(inst) {                                                                                  // picture-in-picture scope: a zoomed second view shown in the eyepiece
    const g = this.g, rt = new THREE.WebGLRenderTarget(384, 384), cam = new THREE.PerspectiveCamera(10, 1, 0.05, 400);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0165, 24), new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false }));
    lens.position.set(0, inst.sightY, 0.1725); lens.rotation.y = 0; inst.gun.add(lens); lens.visible = true;
    const me = this; lens.onBeforeRender = (renderer) => {
      if (!lens.visible || !g.scene || me.scopeBusy) return; me.scopeBusy = true;
      const xr = renderer.xr.enabled, sh = renderer.shadowMap.autoUpdate, ac = renderer.autoClear, tgt = renderer.getRenderTarget();
      try {
        const wp = lens.getWorldPosition(new THREE.Vector3()), q = lens.getWorldQuaternion(new THREE.Quaternion()), fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
        cam.position.copy(wp).addScaledVector(fwd, 0.04); cam.up.copy(up); cam.lookAt(cam.position.clone().add(fwd)); cam.fov = 70 / (inst.w.zoom || 4); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
        renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false; renderer.autoClear = true; renderer.setRenderTarget(rt); renderer.render(g.scene, cam);
      } catch (e) { /* scope view unavailable */ } finally { renderer.setRenderTarget(tgt); renderer.xr.enabled = xr; renderer.shadowMap.autoUpdate = sh; renderer.autoClear = ac; me.scopeBusy = false; }
    };
    inst.lens = lens;
  }
  _gunWorld(inst, localPt) { const q = inst.q || M.QI; return M.add(inst.pos || [0, 0, 0], M.qRot(q, localPt)); }
  _haptic(H, a, ms) { this.buzz(H, a, ms); }

  _hands(dt) {
    const g = this.g, p = g.player, D = this.D, S = this.S, s = this.stand / 1.7, zones = this._zones(s), zone = (H) => { let best = null, bd = 9; for (const k of (H === D ? ['primary', 'secondary', 'knife'] : ['mags', 'nade'])) { const d = M.dist(H.p, zones[k].p); if (d < zones[k].r && d < bd) { bd = d; best = k; } } return best; };
    this.zones = zones;
    for (const H of [D, S]) { const z = H.on ? zone(H) : null; if (z && z !== H.zone) this.buzz(H, 0.15, 18); H.zone = z; }
    const w = p.weapon, kd = g.knifeOut;
    // ---- gun-hand: grip = draw / hold / drop / holster (hold-to-grip like H3VR, or tap-to-toggle)
    const hold = this.opt.grab === 'hold';
    if (D.on) {
      if (D.edge.grip === 1) this._gripPress(D, p, hold);
      else if (hold && this.hand0 !== 'none' && !(this.nade && this.nade.hand === D) && (D.edge.grip === -1 || !D.down.grip)) this._gripRelease(D, p);
    }
    if (kd && this.hand0 !== 'knife') this.hand0 = 'knife'; if (!kd && this.hand0 === 'knife') this.hand0 = 'gun';
    const inst = this.hand0 === 'gun' ? this._gunInst(p.cur) : this.hand0 === 'knife' ? this._gunInst('knife') : null; this.heldInst = inst;
    // ---- pose the held item
    if (inst && D.on) this._poseHeld(inst, D, S, dt, p, w);
    else { g.vrAim = null; g.fireHeld = false; g.adsHeld = false; if (this.sup.mode === 'foregrip') this.sup = { mode: 'free' }; }
    // ---- support hand
    this._support(S, D, inst, dt, p, w, S.zone);
    this._grenade(S, D, dt, p);
    // ---- gun-hand buttons: A = drop magazine / (assisted) reload
    if (D.on && D.edge.a === 1 && inst && this.hand0 === 'gun') this._eject(inst, p);
    this._updateDrops(dt, p);
    // ---- recoil spring
    const R = this.rk, two = this.sup.mode === 'foregrip', damp = two ? 26 : 19;
    R.vz += (-170 * R.z - damp * R.vz) * dt; R.z += R.vz * dt; R.vrx += (-190 * R.rx - damp * 1.1 * R.vrx) * dt; R.rx += R.vrx * dt; R.vrz += (-150 * R.rz - damp * R.vrz) * dt; R.rz += R.vrz * dt;
  }
  _gripPress(D, p, hold) {
    const g = this.g, z = D.zone, kd = g.knifeOut;
    if (this.nade && this.nade.hand === D) return;
    if (z === 'primary' || z === 'secondary') {
      const idx = z === 'primary' ? 0 : 1; if (kd) g.stowKnife();
      if (!hold && this.hand0 === 'gun' && p.cur === idx) { this.hand0 = 'none'; this._cancelHold(); this.buzz(D, 0.3, 30); g.sound.cue && g.sound.cue('rustle'); return; }
      const inst = this.slotInst[idx]; if (inst) inst.dropped = null;
      if (p.cur !== idx) { g.switchWeapon(p, idx); p.switchT = Math.min(p.switchT, 0.16); }
      this.hand0 = 'gun'; this._cancelHold(); this.buzz(D, 0.5, 40); g.sound.switchGun();
    } else if (z === 'knife') {
      if (kd) { g.stowKnife(); this.hand0 = 'none'; } else { if (this.hand0 === 'gun') this._cancelHold(); g.toggleKnife(); this.hand0 = 'knife'; }
      this.buzz(D, 0.4, 40);
    } else if (this.hand0 === 'none') {                                                                // pick a dropped gun up off the floor
      let best = -1, bd = 0.35; for (let i = 0; i < 2; i++) { const it = this.slotInst[i]; if (it && it.dropped) { const d = M.dist(D.p, it.pos); if (d < bd) { bd = d; best = i; } } }
      if (best >= 0) { this.slotInst[best].dropped = null; if (p.cur !== best) { g.switchWeapon(p, best); p.switchT = Math.min(p.switchT, 0.16); } this.hand0 = 'gun'; this.buzz(D, 0.5, 40); g.sound.switchGun(); }
    }
  }
  _gripRelease(D, p) {                                                                                 // let go of what the gun hand holds: back into its holster if you are there, otherwise it falls
    const g = this.g;
    if (this.hand0 === 'knife') { g.stowKnife(); this.hand0 = 'none'; return; }
    const idx = p.cur, zz = this.zones[idx === 0 ? 'primary' : 'secondary'], inst = this.slotInst[idx];
    this._cancelHold(); this.hand0 = 'none';
    if (M.dist(D.p, zz.p) < zz.r * 1.25 || !inst) { this.buzz(D, 0.3, 30); g.sound.cue && g.sound.cue('rustle'); return; }
    inst.dropped = { v: M.mul(D.v, 0.9), w: [(Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6], t: 0 };
    if (this.sup.mode === 'foregrip') this.sup = { mode: 'free' };
  }
  _cancelHold() { const sup = this.sup; if (sup.mode === 'mag' || sup.mode === 'round' || sup.mode === 'rack') this.sup = { mode: 'free' }; }

  _poseHeld(inst, D, S, dt, p, w) {
    const g = this.g, side = this.side, G = inst.G, F = inst.F, Dg = M.add(G, [0, 0, 0.03]);
    // one-handed: the gun follows the controller's pointing ray
    let q = M.qMul(D.rq, M.qAxis([1, 0, 0], this.opt.gunTilt || 0));
    const two = this.sup.mode === 'foregrip' && S.on && !(inst.w.cls === 'melee');
    if (two) {
      const Sg = inst.pistol ? M.add(G, [-0.045 * side, 0, 0.005]) : M.add(F, [0, -0.04, 0]), lv = M.sub(Sg, Dg), wv = M.sub(S.p, D.p);
      if (M.len(lv) > 0.12 && M.len(wv) > 0.1) q = M.twoHandQuat(lv, wv, M.upOf(D.rq));
      else q = M.qSlerp(this.holdQ, q, 0.5);
    }
    const k = M.damp(two ? 55 : 32, dt); this.holdQ = this.holdQ === M.QI ? q : M.qSlerp(this.holdQ, q, k);
    let fq = this.holdQ;
    // recoil in the hands
    const R = this.rk, rq = M.qMul(M.qAxis([0, 0, 1], R.rz * 0.5), M.qAxis([1, 0, 0], R.rx)); fq = M.qMul(fq, rq);
    const pos = M.sub(D.p, M.qRot(fq, Dg)), kick = M.qRot(fq, [0, 0, R.z]);
    inst.pos = M.add(pos, kick); inst.q = fq;
    // aim
    const mz = this._gunWorld(inst, inst.MZ), dir = M.qRot(fq, [0, 0, -1]), head = this.head;
    // the muzzle must not be inside a wall: fire from where the gun is, but not through geometry between your head and it
    const hd = M.sub(mz, head), hl = M.len(hd); let blocked = false;
    if (hl > 0.05 && g.col) { const t = g.col.ray(head[0], head[1], head[2], hd[0] / hl, hd[1] / hl, hd[2] / hl, hl, true); blocked = t < hl - 0.02; }
    this.blocked = blocked;
    g.vrAim = { o: new THREE.Vector3(mz[0], mz[1], mz[2]), d: new THREE.Vector3(dir[0], dir[1], dir[2]), hand: D, blocked };
    // sight alignment -> aim-down-sights (tighter spread, slower walking) when the sights are at your eye
    const sight = this._gunWorld(inst, [0, inst.sightY, 0.03]), de = M.dist(sight, head), along = M.dot(M.norm(M.sub(sight, head)), M.fwdOf(M.qMul(M.qYaw(this.rigYaw), this.headQ)));
    const adsK = two && de < 0.36 && along > 0.85 ? 1 : (!two && de < 0.28 && along > 0.9 ? 0.6 : 0);
    g.adsHeld = adsK > 0.5; this.adsK = adsK;
    // fire selector / safety (B: bolt release when the slide is locked back, otherwise cycles SEMI / AUTO / SAFE)
    if (this.hand0 === 'gun') {
      const am = p.ammo[p.cur]; if (!am.fm) am.fm = w.auto ? 'auto' : 'semi'; p.vrSafe = am.fm === 'safe'; p.vrSemi = am.fm === 'semi' && !!w.auto;
      if (D.edge.b === 1) {
        if (p.vrNeedCharge && !this._manual(w)) this._chamber(p);
        else { const list = w.auto ? ['semi', 'auto', 'safe'] : ['semi', 'safe']; am.fm = list[(list.indexOf(am.fm) + 1) % list.length]; p.vrSafe = am.fm === 'safe'; p.vrSemi = am.fm === 'semi' && !!w.auto; this.toast('FIRE MODE: ' + am.fm.toUpperCase(), 1.2); g.sound.click(); this.buzz(D, 0.3, 25); this.wristForce = true; }
      }
    } else { p.vrSafe = false; p.vrSemi = false; }
    // trigger
    if (this.hand0 === 'gun') {
      const fire = D.down.trig && !blocked && this.sup.mode !== 'mag' && !(this.nade);
      if (fire && !D.prevFire) g.fireEdge = true; D.prevFire = fire; g.fireHeld = fire;
      if (!(p.ammo[p.cur].mag > 0) && D.edge.trig === 1 && !blocked) { g.sound.click(); }
    } else {                                                                                       // knife
      g.fireHeld = false; const sp = M.len(D.v);
      const swing = (sp > 2.6 && this.knifeV <= 2.6) || D.edge.trig === 1; this.knifeV = sp;
      if (swing && !g.swing && g.knifeOut) { g.startSwing('slash'); this.buzz(D, 0.7, 60); }
    }
    // hand curl on the grip
    const tc = this.hand0 === 'gun' ? 0.25 + 0.55 * D.trig : 0.8;
    D.curlT = [0.8, tc, 0.85, 0.9, 0.9];
  }

  _support(S, D, inst, dt, p, w, zone) {
    const g = this.g, sup = this.sup;
    // free-hand curl follows the controller's buttons; the hand model is set up in render()
    if (!S.on) { if (sup.mode === 'mag' || sup.mode === 'round') this.sup = { mode: 'free' }; return; }
    const rel = S.edge.grip === -1, press = S.edge.grip === 1;
    if (press) {
      const nearFore = inst && this.hand0 === 'gun' && this._nearFore(inst, S), nearRack = inst && this.hand0 === 'gun' && this._nearRack(inst, S), fm = this._floorMagNear(S, w);
      if (zone === 'mags' && inst && this.hand0 === 'gun' && !p.reloading && !nearFore) {
        const am = p.ammo[p.cur], none = inst.noMag;
        if (am.res > 0 && (none ? am.mag < w.mag : true)) { const take = none ? 1 : Math.min(w.mag, am.res); am.res -= take; this.sup = { mode: none ? 'round' : 'mag', rounds: take, wid: w.id }; this.buzz(S, 0.3, 30); g.sound.cue && g.sound.cue('rustle'); }
        else this.toast(am.res > 0 ? 'FULL' : 'NO AMMO', 1);
      } else if (nearRack && p.vrNeedCharge && w.cls !== 'shotgun') { this.sup = { mode: 'rack', z0: this._rackZ(inst, S) }; }
      else if (nearFore) { this.sup = { mode: 'foregrip' }; if (w.cls === 'shotgun') { const z = this._foreZ(inst, S); this.sup.zlo = z; this.sup.zhi = z; } this.buzz(S, 0.25, 25); }
      else if (fm) { this.drops.splice(this.drops.indexOf(fm), 1); this.group.remove(fm.m); this.sup = { mode: 'mag', rounds: fm.rounds, wid: fm.wid }; this.buzz(S, 0.3, 30); g.sound.cue && g.sound.cue('rustle'); }
    }
    if (this.sup.mode === 'foregrip' && inst && w.cls === 'shotgun' && p.vrNeedCharge) {                // pump: slide the fore-end back, then forward
      const sp = this.sup, z = this._foreZ(inst, S); this.pumpOff = Math.max(0, Math.min(0.1, z - sp.zlo));
      if (!sp.pulled) { sp.zlo = Math.min(sp.zlo, z); if (z - sp.zlo > 0.07) { sp.pulled = true; sp.zhi = z; g.sound.cue && g.sound.cue('boltback'); this.buzz(S, 0.35, 30); } }
      else { sp.zhi = Math.max(sp.zhi, z); if (sp.zhi - z > 0.05) { this._chamber(p); sp.pulled = false; sp.zlo = z; sp.zhi = z; } }
    } else this.pumpOff = 0;
    if (this.sup.mode !== 'rack') this.rackOff = 0;
    if (this.sup.mode === 'foregrip') { if (S.down.grip === false || !inst || this.hand0 !== 'gun' || (!inst.pistol && M.dist(S.p, this._gunWorld(inst, inst.F)) > 0.5) || (inst.pistol && M.dist(S.p, this._gunWorld(inst, inst.G)) > 0.5)) this.sup = { mode: 'free' }; }
    else if (this.sup.mode === 'rack') {
      const z = this._rackZ(inst, S); this.rackOff = Math.max(0, Math.min(0.08, z - this.sup.z0));
      if (z - this.sup.z0 > 0.07) this.sup.pulled = true;
      if (this.sup.pulled && z - this.sup.z0 < 0.02) { this._chamber(p); this.sup = { mode: 'free' }; }
      if (rel) this.sup = { mode: 'free' };
    } else if (this.sup.mode === 'mag' || this.sup.mode === 'round') {
      if (rel) this._release(inst, S, p, w);
    }
    // the off hand squeezing near the gun's mag well with no magazine in it while the gun is empty also grabs from the pouch automatically in assisted mode
  }
  _manual(w) { return this.opt.manualCycle && (w.cls === 'shotgun' || w.cls === 'sniper'); }                // pump / bolt actions the player cycles by hand
  _foreZ(inst, S) { return M.dot(M.sub(S.p, inst.pos), M.qRot(inst.q, [0, 0, 1])); }
  _nearFore(inst, S) { return M.dist(S.p, this._gunWorld(inst, inst.pistol ? inst.G : inst.F)) < (inst.pistol ? 0.16 : 0.2); }
  _nearRack(inst, S) { return M.dist(S.p, this._gunWorld(inst, [0, inst.sightY * 0.8, 0.08])) < 0.14; }
  _rackZ(inst, S) { const q = inst.q, b = M.qRot(q, [0, 0, 1]); return M.dot(M.sub(S.p, inst.pos), b); }
  _chamber(p) { p.vrNeedCharge = false; this.g.sound.cue && this.g.sound.cue('boltfwd'); this.buzz(this.S, 0.4, 40); this.slideT = 1; }
  _release(inst, S, p, w) {                                                                           // the off hand lets go while holding a mag / round
    const g = this.g, am = p.ammo[p.cur], sup = this.sup, mode = sup.mode, rounds = sup.rounds || 0, wid = sup.wid || w.id; this.sup = { mode: 'free' };
    const near = inst && this.hand0 === 'gun' && wid === w.id, hold = this._holdPos(S, mode);
    if (near && M.dist(hold, mode === 'mag' ? this._gunWorld(inst, inst.magC) : this._gunWorld(inst, [0, 0.01, -0.02])) < (mode === 'mag' ? 0.16 : 0.2)) {
      if (mode === 'mag') {
        if (!am.magOut) { const ch = am.mag > 0 ? 1 : 0, out = Math.max(0, am.mag - ch); am.mag = ch; this._dropMag(inst, out, this._gunWorld(inst, inst.magC), M.mul(M.qRot(inst.q, [0, -1, 0]), 1.2)); }   // swapping a magazine that is still in the gun: the old one drops (with its rounds)
        const had = am.mag, cap = w.mag + (had > 0 ? 1 : 0), put = Math.min(rounds, cap - had); am.mag += put; am.res += rounds - put; am.magOut = false;
        if (had === 0 && !this.opt.autoCharge) { p.vrNeedCharge = true; this.toast('RACK THE CHARGING HANDLE', 2.2); } else if (!this._manual(w)) p.vrNeedCharge = false;
        g.sound.cue && g.sound.cue('magin'); this.buzz(this.D, 0.5, 60); this.buzz(S, 0.5, 60); this.slideT = had === 0 ? 1 : 0;
      } else if (am.mag < w.mag) { am.mag += rounds; g.sound.cue && g.sound.cue('shell'); this.buzz(S, 0.35, 30); if (!this._manual(w)) p.vrNeedCharge = false; }
      else am.res += rounds;
      return;
    }
    const z = this.zones && this.zones.mags;
    if (z && M.dist(hold, z.p) < z.r * 0.9) { const slot = Math.max(0, p.weapons.findIndex((x) => x && x.id === wid)); p.ammo[slot].res += rounds; g.sound.cue && g.sound.cue('rustle'); this.buzz(S, 0.2, 20); return; }    // back into the pouch
    this._dropMag(inst || this.heldInst || this._gunInst(p.cur), rounds, hold, M.mul(S.v, 0.8), wid, mode === 'round');
  }
  _holdPos(S, mode) { return M.add(S.p, M.qRot(S.q, [0, 0.03, -0.03])); }
  _eject(inst, p) {
    const g = this.g, am = p.ammo[p.cur], w = p.weapon;
    if (p.reloading) return;
    if (this.opt.reload === 'assisted') { if (am.mag < w.mag && am.res > 0) { g.startReload(p); this._dropMag(inst, 0, this._gunWorld(inst, inst.magC), [0, -1, 0]); this.slideT = 1; g.sound.cue && g.sound.cue('magout'); } return; }
    if (inst.noMag) { this.buzz(this.D, 0.2, 20); return; }
    if (am.magOut) return;
    const ch = am.mag > 0 ? 1 : 0, out = Math.max(0, am.mag - ch); am.mag = ch; am.magOut = true; if (!ch) p.vrNeedCharge = false;
    this._dropMag(inst, out, this._gunWorld(inst, inst.magC), M.mul(M.qRot(inst.q, [0, -1, 0]), 1.2)); g.sound.cue && g.sound.cue('release'); this.buzz(this.D, 0.5, 40);
  }
  _dropMag(inst, rounds, at, vel, wid, isRound) {                                                      // a physical magazine (it keeps its rounds) that falls and can be picked up again
    if (!inst) return; const m = isRound ? new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.055, 8), new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: 0.8, roughness: 0.3 })) : this._magMesh(inst); if (!m) return;
    m.position.set(at[0], at[1], at[2]); m.quaternion.set(...(inst.q || M.QI)); this.group.add(m);
    const v = vel || [0, -0.3, 0];
    this.drops.push({ m, v: [v[0] + (Math.random() - 0.5) * 0.5, v[1], v[2] + (Math.random() - 0.5) * 0.5], w: [Math.random() * 6 - 3, Math.random() * 3, Math.random() * 6 - 3], t: 0, rounds, wid: wid || inst.w.id, round: !!isRound });
    while (this.drops.length > 12) this._returnDrop(this.drops.shift());
  }
  _returnDrop(d) { this.group.remove(d.m); const p = this.g.player; if (!p || !d.rounds) return; const slot = p.weapons.findIndex((x) => x && x.id === d.wid); if (slot >= 0 && p.ammo[slot]) p.ammo[slot].res += d.rounds; }
  _floorMagNear(S, w) { let best = null, bd = 0.24; for (const d of this.drops) { if (d.wid !== w.id) continue; const dd = M.dist(S.p, [d.m.position.x, d.m.position.y, d.m.position.z]); if (dd < bd) { bd = dd; best = d; } } return best; }
  _magMesh(inst) {
    if (!inst.mags.length) { if (inst.noMag) return null; return new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.1, 0.05), new THREE.MeshStandardMaterial({ color: 0x222222 })); }
    const grp = new THREE.Group(); for (const e of inst.mags) { const c = e.m.clone(); c.position.set(e.p.x - inst.magC[0], e.p.y - inst.magC[1], e.p.z - inst.magC[2]); c.visible = true; grp.add(c); } return grp;
  }
  _updateDrops(dt, p) {
    for (const d of this.drops) {
      d.t += dt; const m = d.m, floor = p.pos.y + 0.04;
      if (!d.rest) {
        d.v[1] -= 9.8 * dt; m.position.x += d.v[0] * dt; m.position.y += d.v[1] * dt; m.position.z += d.v[2] * dt;
        if (m.position.y < floor) { m.position.y = floor; d.v[1] *= -0.25; d.v[0] *= 0.5; d.v[2] *= 0.5; d.w = d.w.map((x) => x * 0.4); if (Math.hypot(d.v[0], d.v[1], d.v[2]) < 0.25) d.rest = true; }
        m.rotation.x += d.w[0] * dt; m.rotation.y += d.w[1] * dt; m.rotation.z += d.w[2] * dt;
      }
    }
    for (let i = this.drops.length - 1; i >= 0; i--) if (this.drops[i].t > 60) { this._returnDrop(this.drops[i]); this.drops.splice(i, 1); }
  }
  _grenade(S, D, dt, p) {
    const g = this.g;
    if (!this.nade) {
      if (S.on && S.edge.grip === 1 && S.zone === 'nade' && this.sup.mode === 'free' && g.utils && p.alive) {
        const slot = (p.utilLeft && p.utilLeft[0]) ? 0 : (p.utilLeft && p.utilLeft[1]) ? 1 : -1;
        if (slot < 0) { this.toast('NO GRENADES', 1); return; }
        const id = (g.utilIds || ['frag', 'flash'])[slot] || 'frag';
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 9), new THREE.MeshStandardMaterial({ color: id === 'frag' ? 0x3c5a2a : id === 'flash' ? 0xcfd4da : 0x8a9096, metalness: 0.5, roughness: 0.5 }));
        this.group.add(mesh); this.nade = { mesh, hand: S, slot, id }; this.buzz(S, 0.4, 40); g.sound.beep && g.sound.beep(false);
      }
      return;
    }
    const n = this.nade, H = n.hand;
    if (!H.on) { this.group.remove(n.mesh); this.nade = null; return; }
    const pos = M.add(H.p, M.qRot(H.q, [0, 0.0, -0.02])); n.mesh.position.set(pos[0], pos[1], pos[2]);
    if (H.edge.grip === -1) {
      const v = M.mul(H.v, 1.15); this.group.remove(n.mesh); this.nade = null;
      if (g.utils && g.utils.throwFrom) { g.utils.throwFrom(n.slot, { x: pos[0], y: pos[1], z: pos[2] }, { x: v[0], y: v[1], z: v[2] }); }
      this.buzz(H, 0.5, 50);
    }
  }

  // ------------------------------------------------------------------ called by game.js
  onShot(w) {                                                                                         // recoil in the hands + haptics (the bullet itself was fired by game.js from vrAim)
    const two = this.sup.mode === 'foregrip', f = two ? 0.62 : 1, peak = M.clamp((w.recoil || 0.005) * 520, 0.012, 0.15) * f, R = this.rk;
    R.vz += (0.05 + peak * 3.2) * f * (w.cls === 'pistol' ? 1.2 : 1); R.vrx += peak * 15; R.vrz += (Math.random() - 0.5) * peak * 14; this.slideT = 1; this.shotT = this.g.time;
    this.buzz(this.D, M.clamp(0.35 + peak * 5, 0.3, 1), 55); if (two) this.buzz(this.S, 0.35, 40);
    if (this._manual(w) && this.g.player.ammo[this.g.player.cur].mag > 0) { this.g.player.vrNeedCharge = true; if (!this.hinted) { this.hinted = true; this.toast(w.cls === 'shotgun' ? 'PUMP THE FORE-END' : 'WORK THE BOLT', 2.5); } }
  }
  onHit() { this.buzz(this.D, 0.15, 14); }

  // ------------------------------------------------------------------ drawing
  _syncHands(dt, p) {
    const g = this.g, D = this.D, S = this.S, alive = p.alive, side = this.side;
    for (const H of this.H) {
      const m = H.model; m.root.visible = alive && H.on;
      if (!H.on) continue;
      let pos = H.p, q = H.q, cur = null;
      const inst = this.heldInst;
      if (H === D && inst && this.hand0 !== 'none') { pos = H.p; q = H.q; cur = H.curlT; }
      if (H === S) {
        if (this.sup.mode === 'foregrip' && inst) {
          if (inst.pistol) { pos = this._gunWorld(inst, M.add(inst.G, [-0.045 * side, 0, 0.0])); q = inst.q; }
          else { pos = this._gunWorld(inst, M.add(inst.F, [0, -0.04, 0])); const b = side > 0 ? [[0, 1, 0], [0, 0, -1], [-1, 0, 0]] : [[0, -1, 0], [0, 0, -1], [1, 0, 0]]; q = M.qMul(inst.q, M.qFromBasis(b[0], b[1], b[2])); }
          cur = [0.7, 0.85, 0.85, 0.85, 0.85];
        } else if (this.sup.mode === 'mag' || this.sup.mode === 'round' || this.nade) cur = [0.7, 0.8, 0.9, 0.9, 0.9];
      }
      if (!cur) { const fc = this._fingerCurl(H); cur = fc || [M.clamp(H.gripV, 0, 1) * 0.7, H.trig, H.gripV, H.gripV, H.gripV]; }
      const k = M.damp(22, dt), oc = m.curl; m.setCurl(oc.map((v, i) => v + (cur[i] - v) * k));
      m.root.position.set(pos[0], pos[1], pos[2]); m.root.quaternion.set(q[0], q[1], q[2], q[3]);
    }
    // the held gun
    for (let i = 0; i < 2; i++) if (p.weapons[i]) this._gunInst(i);
    const body = this.zones || this._zones(this.stand / 1.7);
    for (let i = 0; i < 2; i++) {
      const inst = this.slotInst[i]; if (!inst) continue;
      const held = this.hand0 === 'gun' && this.heldInst === inst && D.on;
      inst.root.visible = alive;
      if (inst.dropped && !held) { if (!inst.pos) inst.pos = [0, 0, 0]; this._dropGun(inst, dt, p); continue; }
      if (held) { inst.root.position.set(inst.pos[0], inst.pos[1], inst.pos[2]); inst.root.quaternion.set(...inst.q); this._animateGun(inst, dt, p, true); }
      else {                                                                                       // holstered: primary slung across the back, secondary on the hip
        const z = i === 0 ? body.primary : body.secondary, yaw = this.bodyYaw, q = i === 0 ? M.qMul(M.qYaw(yaw), M.qMul(M.qAxis([0, 0, 1], -0.5 * side), M.qAxis([1, 0, 0], 1.3))) : M.qMul(M.qYaw(yaw), M.qAxis([1, 0, 0], -0.15));
        const off = M.qRot(q, i === 0 ? [0, 0.1, 0.0] : [0, 0.02, 0.0]);
        inst.pos = M.add(z.p, off); inst.q = q; inst.root.position.set(inst.pos[0], inst.pos[1], inst.pos[2]); inst.root.quaternion.set(q[0], q[1], q[2], q[3]); this._animateGun(inst, dt, p, false);
      }
    }
    if (this.knifeInst) { const ki = this.knifeInst, held = this.hand0 === 'knife' && D.on && alive; ki.root.visible = held; if (held) { ki.root.position.set(ki.pos[0], ki.pos[1], ki.pos[2]); ki.root.quaternion.set(...ki.q); } }
    // held mag / round
    if (this.sup.mode === 'mag' || this.sup.mode === 'round') {
      const inst = this.heldInst; if (inst && S.on) {
        if (!this.heldMag || this.heldMag.userData.kind !== this.sup.mode + inst.key) {
          if (this.heldMag) this.group.remove(this.heldMag);
          this.heldMag = this.sup.mode === 'mag' ? (this._magMesh(inst) || new THREE.Group()) : new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.06, 8), new THREE.MeshStandardMaterial({ color: 0xc9a14a, metalness: 0.8, roughness: 0.3 }));
          this.heldMag.userData.kind = this.sup.mode + inst.key; this.group.add(this.heldMag);
        }
        const hp = this._holdPos(S, this.sup.mode); this.heldMag.position.set(hp[0], hp[1], hp[2]); this.heldMag.quaternion.set(S.q[0], S.q[1], S.q[2], S.q[3]); this.heldMag.visible = true;
      }
    } else if (this.heldMag) this.heldMag.visible = false;
    this._arms(alive, this.bodyYaw);
    // visible mag pouch + grenade on the rig so you can find them
    this._pouchVis(p, body);
    if (this.nade && this.nade.mesh) this.nade.mesh.visible = alive;
  }
  _arms(alive, yaw) {                                                                                 // shoulders hang off the head; elbows are solved so the whole arm follows the hands
    const s = Math.max(0.85, this.stand / 1.7), L1 = 0.31 * s, L2 = 0.29 * s, head = this.head, by = yaw, rt = [Math.cos(by), 0, -Math.sin(by)], bk = [Math.sin(by), 0, Math.cos(by)];
    for (const H of this.H) {
      const a = H.arm; if (!a) continue; const on = alive && H.on && H.model.root.visible; a.root.visible = on; if (!on) continue;
      const sd = H.hand === 'left' ? -1 : 1, neck = [head[0] + bk[0] * 0.05, head[1] - 0.2 * s, head[2] + bk[2] * 0.05];
      const sh = [neck[0] + rt[0] * 0.2 * s * sd, neck[1] - 0.02, neck[2] + rt[2] * 0.2 * s * sd];
      const hq = [H.model.root.quaternion.x, H.model.root.quaternion.y, H.model.root.quaternion.z, H.model.root.quaternion.w], hp = [H.model.root.position.x, H.model.root.position.y, H.model.root.position.z];
      const wr = M.add(hp, M.qRot(hq, [0, 0, 0.075]));
      let d = M.sub(wr, sh), dist = M.len(d); const dir = M.norm(d), reach = L1 + L2;
      let l1 = L1, l2 = L2; if (dist > reach * 0.995) { const k = dist / (reach * 0.995); l1 *= k; l2 *= k; dist = reach * 0.995 * k; }
      const aa = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, l1 * l1 - aa * aa));
      let pole = [rt[0] * sd * 0.55 + bk[0] * 0.45, -1, rt[2] * sd * 0.55 + bk[2] * 0.45]; const pd = M.dot(pole, dir); pole = M.norm([pole[0] - dir[0] * pd, pole[1] - dir[1] * pd, pole[2] - dir[2] * pd]);
      const el = M.add(M.add(sh, M.mul(dir, aa)), M.mul(pole, hh));
      place(a.up, sh, el); place(a.fore, el, wr); a.sh.position.set(sh[0], sh[1], sh[2]); a.el.position.set(el[0], el[1], el[2]);
      const w2 = M.add(wr, M.mul(M.norm(M.sub(el, wr)), -0.0)); place(a.cuff, M.add(wr, M.mul(M.norm(M.sub(wr, el)), -0.05)), M.add(wr, M.mul(M.norm(M.sub(wr, el)), 0.03)));
    }
  }
  _pouchVis(p, body) {
    if (!this.pouch) {
      const grp = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: 0x2b2f26, roughness: 0.9 }), mm = new THREE.MeshStandardMaterial({ color: 0x15170f, roughness: 0.6, metalness: 0.4 });
      for (let i = 0; i < 2; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.03), mat); b.position.set(-0.028 + i * 0.056, 0, 0); grp.add(b); const t = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.04, 0.02), mm); t.position.set(-0.028 + i * 0.056, 0.05, 0); grp.add(t); }
      this.pouch = grp; this.group.add(grp);
      const nd = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), new THREE.MeshStandardMaterial({ color: 0x3c5a2a, metalness: 0.4, roughness: 0.6 })); this.nadeVis = nd; this.group.add(nd);
      const kn = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.012, 0.13), new THREE.MeshStandardMaterial({ color: 0x777c82, metalness: 0.9, roughness: 0.3 })); this.knifeVis = kn; this.group.add(kn);
    }
    const yq = M.qYaw(this.bodyYaw), alive = p.alive;
    this.pouch.visible = alive && this.hand0 !== 'none' || alive; this.pouch.position.set(body.mags.p[0], body.mags.p[1], body.mags.p[2]); this.pouch.quaternion.set(yq[0], yq[1], yq[2], yq[3]);
    const hasN = !!(p.utilLeft && (p.utilLeft[0] || p.utilLeft[1])) && !this.nade; this.nadeVis.visible = alive && hasN; this.nadeVis.position.set(body.nade.p[0], body.nade.p[1], body.nade.p[2]);
    this.knifeVis.visible = alive && !this.g.knifeOut; this.knifeVis.position.set(body.knife.p[0], body.knife.p[1], body.knife.p[2]); this.knifeVis.quaternion.set(yq[0], yq[1], yq[2], yq[3]);
  }
  _animateGun(inst, dt, p, held) {
    const am = p.ammo[p.cur], since = this.g.time - this.shotT, kick = held && since < 0.12 ? Math.sin(Math.PI * Math.min(1, since / 0.12)) : 0;
    const locked = held && am.mag === 0 && inst === this.heldInst, rack = held ? (this.rackOff || 0) / 0.07 : 0, k = Math.max(kick, locked ? 1 : 0, p.vrNeedCharge && held && this.opt.manualCycle ? 0 : 0, rack);
    for (const e of inst.slides) e.m.position.z = e.p.z + 0.028 * k; for (const e of inst.bolts) e.m.position.z = e.p.z + 0.02 * Math.max(k, p.vrNeedCharge && held && inst.w.cls === 'sniper' ? 0.6 : 0);
    const pk = held ? (this.pumpOff || 0) / 0.08 : 0; for (const e of inst.pumps) e.m.position.z = e.p.z + 0.07 * pk;
    for (const e of inst.mags) e.m.visible = !(held && am.magOut && inst === this.heldInst);
    if (held) { inst.flash.visible = this.g.flashT > 0 && this.hand0 === 'gun'; if (inst.flash.visible) { inst.flash.rotation.z = Math.random() * 6.28; } }
    else inst.flash.visible = false;
    if (inst.lens) inst.lens.visible = held && this.adsK > 0 || (held && M.dist(this.head, inst.pos) < 0.6);
  }
  _dropGun(inst, dt, p) {                                                                              // a dropped gun falls, bounces and lies there; after 10 s it goes back to its holster
    const d = inst.dropped; d.t += dt; if (!d.rest) {
      d.v[1] -= 9.8 * dt; inst.pos = M.add(inst.pos, M.mul(d.v, dt)); const floor = p.pos.y + 0.05;
      if (inst.pos[1] < floor) { inst.pos[1] = floor; d.v[1] *= -0.2; d.v[0] *= 0.55; d.v[2] *= 0.55; d.w = d.w.map((x) => x * 0.35); if (Math.hypot(d.v[0], d.v[1], d.v[2]) < 0.3) d.rest = true; }
      const wl = Math.hypot(d.w[0], d.w[1], d.w[2]); if (wl > 1e-3) inst.q = M.qNorm(M.qMul(M.qAxis(d.w, wl * dt), inst.q));
    }
    if (d.t > 10) inst.dropped = null;
    inst.root.position.set(inst.pos[0], inst.pos[1], inst.pos[2]); inst.root.quaternion.set(inst.q[0], inst.q[1], inst.q[2], inst.q[3]); this._animateGun(inst, dt, p, false);
  }

  // ------------------------------------------------------------------ HUD panels
  _wrist(p) {
    const g = this.g, S = this.S; if (!S.on || !p.alive) { this.wrist.mesh.visible = false; return; }
    const sd = this.side, m = this.wrist.mesh; m.visible = true;
    const off = [-sd * 0.052, 0.0, 0.13], q = M.qMul(S.q, M.qYaw(sd > 0 ? -Math.PI / 2 : Math.PI / 2));                  // (support hand is the opposite side of the gun hand)
    const pos = M.add(S.p, M.qRot(S.q, off)); this.wrist.place(pos, q);
    const t = this.tick;
    if (t % 6 !== 0 && !this.wristForce) return; this.wristForce = false;
    const el = (id) => { const e = document.getElementById(id); return e ? e.textContent : ''; };
    const w = p.weapon, am = p.ammo[p.cur], hp = Math.max(0, Math.round(p.hp));
    this.wrist.draw((c, W, H) => {
      c.fillStyle = 'rgba(8,10,8,0.72)'; rrect(c, 4, 4, W - 8, H - 8, 18); c.fill(); c.strokeStyle = 'rgba(242,169,59,0.9)'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#c9c6b8'; c.font = `600 26px ${FONT}`; c.textAlign = 'left'; c.fillText((g.knifeOut ? g.knifeW().name : w.name || '').toUpperCase(), 22, 40); if (!g.knifeOut && am.fm) { c.textAlign = 'right'; c.fillStyle = am.fm === 'safe' ? '#ff5a3d' : '#ffc462'; c.fillText(am.fm.toUpperCase(), W - 22, 40); c.textAlign = 'left'; }
      c.fillStyle = am.mag <= Math.ceil(w.mag * 0.25) ? '#ff5a3d' : '#fff'; c.font = `700 96px ${FONT}`; c.fillText(String(am.mag), 22, 132); const mw = c.measureText(String(am.mag)).width;
      c.fillStyle = '#b8b5a8'; c.font = `600 44px ${FONT}`; c.fillText('/ ' + am.res, 34 + mw, 132);
      c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(22, 150, W - 44, 14); c.fillStyle = hp < 35 ? '#ff5a3d' : '#7dffa0'; c.fillRect(22, 150, (W - 44) * Math.max(0, Math.min(1, hp / 100)), 14);
      c.fillStyle = '#fff'; c.font = `700 36px ${FONT}`; c.textAlign = 'right'; c.fillText(String(hp), W - 22, 132);
      c.fillStyle = '#e9e6da'; c.font = `600 28px ${FONT}`; c.textAlign = 'left'; c.fillText(`${el('sbL')}  ${el('timer')}  ${el('sbR')}`.trim(), 22, 206);
      const nades = (p.utilLeft ? p.utilLeft[0] + p.utilLeft[1] : 0); c.fillStyle = '#a29f92'; c.font = `600 24px ${FONT}`; c.textAlign = 'right'; c.fillText(`GRENADES ${nades}`, W - 22, 206);
      if (p.vrNeedCharge) { c.fillStyle = '#ffc462'; c.textAlign = 'left'; c.font = `700 28px ${FONT}`; c.fillText('RACK THE CHARGING HANDLE', 22, 236); }
    });
  }
  _toast(p, dt) {
    for (const t of this.toasts) t.t -= dt; const before = this.toasts.length; this.toasts = this.toasts.filter((t) => t.t > 0); if (before !== this.toasts.length) this.msgDirty = true;
    const hudMsg = document.getElementById('msg'), hm = hudMsg && hudMsg.classList.contains('show') ? hudMsg.textContent : '';
    const lines = this.toasts.map((t) => t.text).concat(hm ? [hm] : []); const key = lines.join('|');
    const m = this.msg.mesh; m.visible = lines.length > 0 && p.alive;
    if (!m.visible) return;
    const fq = M.qYaw(this.headYaw), pos = M.add(this.head, M.qRot(fq, [0, -0.12, -1.3]));
    this.msgPos = this.msgPos ? M.lerp3(this.msgPos, pos, M.damp(4, dt)) : pos; this.msg.place(this.msgPos, fq);
    if (key !== this.msgKey) { this.msgKey = key; this.msg.draw((c, W, H) => { c.fillStyle = 'rgba(0,0,0,0.45)'; rrect(c, 6, 6, W - 12, H - 12, 16); c.fill(); c.fillStyle = '#fff'; c.font = `700 ${lines.length > 1 ? 44 : 60}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; lines.slice(-2).forEach((l, i, a) => c.fillText(l, W / 2, H / 2 + (i - (a.length - 1) / 2) * 56)); }); }
  }

  // ------------------------------------------------------------------ menus (lobby / pause / results) drawn on a panel; pointed at with the controllers
  _menuSpec() {
    const g = this.g, h = this.hooks, d = h.data ? h.data() : null, st = g.state, pg = this.page, nm = (list, id) => { const f = (list || []).find((x) => x.id === id); return f ? f.name : id; };
    if (pg === 'settings') return { title: 'VR SETTINGS', rows: [
      { id: 'turn', label: 'Turning', val: { snap: 'Snap 45\u00b0', smooth: 'Smooth', off: 'Off' }[this.opt.turn] },
      { id: 'moveRel', label: 'Move direction', val: this.opt.moveRel === 'head' ? 'Head' : 'Controller' },
      { id: 'reload', label: 'Reloading', val: this.opt.reload === 'physical' ? 'Physical' : 'Assisted (A)' },
      { id: 'autoCharge', label: 'Auto charging handle', val: this.opt.autoCharge ? 'On' : 'Off' },
      { id: 'grab', label: 'Grabbing', val: this.opt.grab === 'hold' ? 'Hold grip (H3VR)' : 'Tap to toggle' },
      { id: 'manualCycle', label: 'Pump / bolt by hand', val: this.opt.manualCycle ? 'On' : 'Off' },
      { id: 'hand', label: 'Gun hand', val: this.opt.hand === 'left' ? 'Left' : 'Right' },
      { id: 'comfort', label: 'Comfort vignette', val: this.opt.comfort ? 'On' : 'Off' },
      { id: 'quality', label: 'Quality', val: this.opt.quality === 'high' ? 'High (shadows)' : 'Performance' },
      { id: 'haptics', label: 'Vibration', val: this.opt.haptics ? 'On' : 'Off' },
      { id: 'back', label: 'Back', cta: true }] };
    if (pg && pg.startsWith('pick:') && d) {                                                            // a paged list of choices
      const key = pg.slice(5), lists = { mode: d.modes, map: d.maps, primary: d.primaries, secondary: d.secondaries, zm: d.zmMaps }, titles = { mode: 'GAME MODE', map: 'MAP', primary: 'PRIMARY WEAPON', secondary: 'SECONDARY WEAPON', zm: 'ZOMBIES MAP' };
      const list = lists[key] || [], per = 6, pages = Math.max(1, Math.ceil(list.length / per)); this.pg = Math.max(0, Math.min(pages - 1, this.pg || 0));
      const rows = list.slice(this.pg * per, this.pg * per + per).map((it) => ({ id: 'pick:' + key + ':' + it.id, label: it.name, val: d.cfg[key] === it.id ? 'selected' : '', cta: d.cfg[key] === it.id }));
      if (pages > 1) { if (this.pg < pages - 1) rows.push({ id: 'next', label: `Next page (${this.pg + 2}/${pages})` }); if (this.pg > 0) rows.push({ id: 'prev', label: `Previous page (${this.pg}/${pages})` }); }
      rows.push({ id: 'back', label: 'Back' }); return { title: titles[key] || 'CHOOSE', rows };
    }
    if (st === 'paused') return { title: 'PAUSED', rows: [{ id: 'resume', label: 'Resume', cta: true }, { id: 'settings', label: 'VR settings' }, { id: 'quit', label: 'Quit to lobby' }, { id: 'exit', label: 'Exit VR' }] };
    if (st === 'ended' || g.ended) return { title: 'MATCH OVER', sub: document.getElementById('endTitle') ? document.getElementById('endTitle').textContent : '', rows: [{ id: 'again', label: 'Play again', cta: true }, { id: 'quit', label: 'Back to lobby' }, { id: 'exit', label: 'Exit VR' }] };
    const c = d ? d.cfg : {};
    return { title: 'IRON STRIKE', sub: d ? `${nm(d.modes, c.mode)}  \u00b7  ${nm(d.maps, c.map)}  \u00b7  ${nm(d.primaries, c.primary)} + ${nm(d.secondaries, c.secondary)}` : 'VR', rows: [
      { id: 'deploy', label: 'Play', cta: true },
      { id: 'go:mode', label: 'Game mode', val: d ? nm(d.modes, c.mode) : '' }, { id: 'go:map', label: 'Map', val: d ? nm(d.maps, c.map) : '' },
      { id: 'go:primary', label: 'Primary weapon', val: d ? nm(d.primaries, c.primary) : '' }, { id: 'go:secondary', label: 'Secondary weapon', val: d ? nm(d.secondaries, c.secondary) : '' },
      { id: 'diff', label: 'Difficulty', val: c.difficulty || '' }, { id: 'go:zm', label: 'Play zombies' },
      { id: 'settings', label: 'VR settings' }, { id: 'exit', label: 'Exit VR' }] };
  }
  _menuAct(id) {
    const g = this.g, h = this.hooks, o = this.opt, cyc = (k, list) => { o[k] = list[(list.indexOf(o[k]) + 1) % list.length]; h.save && h.save(o); };
    if (id.startsWith('go:')) { this.page = 'pick:' + id.slice(3); this.pg = 0; this.menuKey = null; return; }
    if (id.startsWith('pick:')) { const [, key, val] = id.split(':'); this.page = null; if (key === 'zm') h.zombies && h.zombies(val); else h.setCfg && h.setCfg(key, val); this.menuKey = null; return; }
    switch (id) {
      case 'next': this.pg++; break; case 'prev': this.pg--; break;
      case 'diff': { const d = h.data && h.data(); if (d) { const i = d.diffs.indexOf(d.cfg.difficulty); h.setCfg('difficulty', d.diffs[(i + 1) % d.diffs.length]); } break; }
      case 'resume': g.resume(); break; case 'settings': this.page = 'settings'; break; case 'back': this.page = null; break;
      case 'exit': this.exit(); break; case 'quit': this.page = null; h.menu && h.menu(); break;
      case 'deploy': case 'again': this.page = null; h.deploy && h.deploy(); break; case 'zombies': this.page = null; h.zombies && h.zombies(); break;
      case 'turn': cyc('turn', ['snap', 'smooth', 'off']); break; case 'moveRel': cyc('moveRel', ['head', 'hand']); break; case 'reload': cyc('reload', ['physical', 'assisted']); break;
      case 'grab': cyc('grab', ['hold', 'toggle']); break; case 'manualCycle': o.manualCycle = !o.manualCycle; h.save && h.save(o); break;
      case 'autoCharge': o.autoCharge = !o.autoCharge; h.save && h.save(o); break; case 'hand': cyc('hand', ['right', 'left']); this.holdQ = M.QI; break;
      case 'comfort': o.comfort = !o.comfort; h.save && h.save(o); break; case 'quality': cyc('quality', ['perf', 'high']); this.toast('Quality applies next time you enter VR', 2.5); break; case 'haptics': o.haptics = !o.haptics; h.save && h.save(o); break;
    }
    this.menuKey = null;
  }
  _menu(dt, show) {
    const g = this.g, m = this.menu; m.mesh.visible = show;
    for (const l of this.laser) l.visible = false; this.dot.visible = false;
    if (!show) { this.menuMode = null; this.page = null; return; }
    const spec = this._menuSpec(), key = spec.title + (this.page || '') + (spec.sub || '') + spec.rows.map((r) => r.id + r.label + (r.val || '')).join('|') + (this.hover || '');
    if (this.menuMode !== g.state) {                                                                     // (re)place the panel in front of the head
      this.menuMode = g.state; const fq = M.qYaw(this.headYaw); this.menuQ = fq; this.menuP = M.add(this.head, M.qRot(fq, [0, -0.05, -1.5])); this.menuKey = null; m.place(this.menuP, fq);
    }
    // pointer rays
    let hov = null;
    for (const H of this.H) {
      const l = this.laser[H.i]; if (!H.on) continue;
      const o = H.p, d = M.fwdOf(H.rq), hit = M.panelHit(this.menuP, this.menuQ, m.size, o, d);
      l.visible = true; const len = hit ? hit.t : 2.5; const mid = M.add(o, M.mul(d, len / 2)); l.position.set(mid[0], mid[1], mid[2]); l.quaternion.set(H.rq[0], H.rq[1], H.rq[2], H.rq[3]); l.scale.set(1, 1, len);
      if (hit) {
        const hp = M.add(o, M.mul(d, hit.t)); this.dot.visible = true; this.dot.position.set(hp[0], hp[1], hp[2]);
        const btn = (m.buttons || []).find((b) => hit.u >= b.x0 && hit.u <= b.x1 && hit.v >= b.y0 && hit.v <= b.y1); if (btn) { hov = btn.id; if (H.edge.trig === 1) { this.buzz(H, 0.3, 25); this._menuAct(btn.id); } }
      }
    }
    if (hov !== this.hover) { this.hover = hov; this.menuKey = null; }
    if (key !== this.menuKey) {
      this.menuKey = key; const rows = spec.rows, n = rows.length; m.buttons = [];
      m.draw((c, W, H) => {
        c.fillStyle = 'rgba(10,11,9,0.92)'; rrect(c, 6, 6, W - 12, H - 12, 24); c.fill(); c.fillStyle = '#f2a93b'; c.fillRect(6, 6, W - 12, 8);
        c.fillStyle = '#ece9df'; c.textAlign = 'left'; c.font = `700 84px ${FONT}`; c.fillText(spec.title, 60, 120);
        if (spec.sub) { c.fillStyle = '#a29f92'; c.font = `600 38px ${FONT}`; c.fillText(spec.sub, 62, 168); }
        const top = spec.sub ? 215 : 170, bh = Math.min(92, (H - top - 40) / n - 10);
        rows.forEach((r, i) => {
          const y = top + i * (bh + 10), x = 60, w = W - 120, hv = this.hover === r.id;
          c.fillStyle = hv ? 'rgba(242,169,59,0.55)' : r.cta ? 'rgba(242,169,59,0.92)' : 'rgba(255,255,255,0.17)'; c.fillRect(x, y, w, bh); c.fillStyle = r.cta && !hv ? '#17110a' : '#ece9df'; c.fillRect(x, y, 6, bh);
          c.font = `700 ${Math.round(bh * 0.56)}px ${FONT}`; c.fillStyle = r.cta && !hv ? '#17110a' : '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(r.label.toUpperCase(), x + 28, y + bh / 2 + 2);
          if (r.val) { c.textAlign = 'right'; c.fillStyle = r.cta && !hv ? '#17110a' : '#ffc462'; c.fillText(r.val.toUpperCase(), x + w - 28, y + bh / 2 + 2); }
          m.buttons.push({ id: r.id, x0: x / W, x1: (x + w) / W, y0: y / H, y1: (y + bh) / H });
        });
        c.textBaseline = 'alphabetic';
      });
    }
  }

  // ------------------------------------------------------------------ comfort / damage overlays
  _overlays(p, dt) {
    if (!this.vig) return;
    let v = 0; if (this.opt.comfort) v = Math.min(0.75, this.moveMag * 0.5 + (this.turnPulse > 0 ? 0.45 : 0)); this.turnPulse = Math.max(0, (this.turnPulse || 0) - dt);
    this.vigV = (this.vigV || 0) + (v - (this.vigV || 0)) * M.damp(7, dt); this.vig.material.opacity = this.vigV; this.vig.visible = this.vigV > 0.01;
    if (p.hp < this.prevHp - 0.5) this.dmg = Math.min(0.6, this.dmg + (this.prevHp - p.hp) / 80); this.prevHp = p.hp; this.dmg = Math.max(0, this.dmg - dt * 0.7);
    const wall = Math.min(1, this.blockT * 2.2), dead = !p.alive ? Math.min(0.85, p.deathT * 0.6) : 0;
    const f = this.flash.material;
    if (wall > 0.02) { f.color.setHex(0x000000); f.opacity = wall; } else if (dead > 0) { f.color.setHex(0x300000); f.opacity = dead; } else { f.color.setHex(0xa00000); f.opacity = this.dmg * 0.7; }
    this.flash.visible = f.opacity > 0.01;
  }

  // ------------------------------------------------------------------ per frame render (replaces Game.render while presenting)
  render(dt) {
    const g = this.g, p = g.player, r = g.renderer; this.tick++;
    if (!this.presenting) return;
    if (this.group.parent !== g.scene) this._buildScene(g.scene);
    if (!this.fresh) this._readTracking(dt); this.fresh = false;
    // rig follows what the game's physics did this frame
    if (this.pBefore) { this.rigPos[0] += p.pos.x - this.pBefore[0]; this.rigPos[2] += p.pos.z - this.pBefore[1]; this.pBefore = [p.pos.x, p.pos.z]; }
    this.rigPos[1] = p.pos.y;
    this.rig.position.set(this.rigPos[0], this.rigPos[1], this.rigPos[2]); this.rig.rotation.set(0, this.rigYaw, 0); this.rig.updateMatrixWorld(true);
    const head = M.add(this.rigPos, M.qRot(M.qYaw(this.rigYaw), this.headL)); this.head = head;
    g.world.update(dt, new THREE.Vector3(head[0], head[1], head[2]));
    if (g.flashLight) g.flashLight.intensity = 0;
    g.vmRoot.visible = false;
    for (const a of g.actors) if (a.isPlayer && a.mesh) a.mesh.root.visible = false;
    const paused = g.state !== 'playing' || g.ended;
    this._syncHands(dt, p);
    this._wrist(p); this._toast(p, dt); this._menu(dt, paused);
    this._overlays(p, dt);
    r.render(g.scene, g.camera);
  }
  // the lobby: used when no match scene exists yet (state 'menu')
  renderLobby(dt) {
    const g = this.g, r = g.renderer; this.tick++;
    if (!this.lobby) {
      const sc = new THREE.Scene(); sc.background = new THREE.Color(0x0b0c0a); sc.fog = new THREE.Fog(0x0b0c0a, 6, 30);
      sc.add(new THREE.HemisphereLight(0xbfd0ff, 0x222218, 1.2));
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x1b1d18, roughness: 1 })); floor.rotation.x = -Math.PI / 2; sc.add(floor);
      const grid = new THREE.GridHelper ? new THREE.GridHelper(40, 40, 0xf2a93b, 0x30332b) : null; if (grid) { grid.position.y = 0.01; sc.add(grid); }
      this.lobby = { sc, ready: false };
    }
    const L = this.lobby; if (!this.lobbyBuilt || this.group.parent !== L.sc) { this._buildScene(L.sc); this.lobbyBuilt = true; this.menuMode = null; }
    this._readTracking(dt);
    if (!this.lobbySnap) { this.rigPos = [0, 0, 0]; this.rigYaw = 0; this.lobbySnap = true; }
    this.rig.position.set(this.rigPos[0], 0, this.rigPos[2]); this.rig.rotation.set(0, this.rigYaw, 0); this.rig.updateMatrixWorld(true);
    this.head = M.add(this.rigPos, M.qRot(M.qYaw(this.rigYaw), this.headL)); this.headYaw = M.yawOfQuat(M.qMul(M.qYaw(this.rigYaw), this.headQ));
    for (const H of this.H) { const m = H.model; m.root.visible = H.on; if (H.on) { m.root.position.set(H.p[0], H.p[1], H.p[2]); m.root.quaternion.set(H.q[0], H.q[1], H.q[2], H.q[3]); m.setCurl([H.gripV * 0.7, H.trig, H.gripV, H.gripV, H.gripV]); } }
    this.bodyYaw = this.headYaw; this._arms(true, this.bodyYaw);
    this.wrist.mesh.visible = false; this.msg.mesh.visible = false; if (this.pouch) { this.pouch.visible = false; this.nadeVis.visible = false; this.knifeVis.visible = false; }
    for (const i of this.slotInst) if (i) i.root.visible = false;
    this._menu(dt, true);
    this.flash.visible = false; this.vig.visible = false;
    r.render(L.sc, g.camera);
  }
  leaveLobby() { this.lobbySnap = false; this.lobbyBuilt = false; this.needSnap = true; }
}
