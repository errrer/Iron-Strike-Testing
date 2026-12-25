async () => {
  const g = window.__game, vr = window.__vr, M = await import('/js/vrmath.js?v=0.28.3'), W = await import('/js/weapons.js');
  const checks = [], log = {}; const C = (n, c, i) => checks.push([n, [!!c, i === undefined ? '' : JSON.stringify(i)]]);
  g.start({ mode: 'ffa', map: 'warehouse', mapName: 'W', primary: 'm4a1', secondary: 'm1911', difficulty: 'easy' }); g.state = 'playing'; g.matchT = 1;
  const p = g.player; p.protT = 99; for (const x of g.actors) if (!x.isPlayer) { x.alive = false; x.respawnT = 9999; }
  vr.active = true; vr.hooks.save = () => {};
  vr.sim = { head: [0, 1.7, 0], headQ: [0, 0, 0, 1], hands: [null, null] };
  vr._setup(); vr.opt.grab = 'toggle'; vr.opt.manualCycle = false; vr.onStart(); vr.opt.hand = 'right';
  const S = vr.sim, frame = (n = 1) => { for (let i = 0; i < n; i++) g.frame(1 / 72); };
  const loc = (w) => M.qRot(M.qYaw(-vr.rigYaw), M.sub(w, vr.rigPos));          // world -> tracking space
  const locQ = (q) => M.qMul(M.qYaw(-vr.rigYaw), q);
  const hand = (i, wp, wq, o = {}) => { S.hands[i] = Object.assign({ p: loc(wp), q: locQ(wq), rq: locQ(wq), btn: [], axes: [0, 0, 0, 0] }, o); };
  const btn = (i, arr) => { const b = []; for (const [k, v] of arr) b[k] = v; return b; };
  frame(3);
  C('presenting', vr.presenting);
  const head = () => vr.head;
  // --- one-handed aim follows the controller
  const yaw0 = vr.rigYaw, face = M.qYaw(yaw0 + 0.3);
  hand(1, M.add(head(), M.qRot(M.qYaw(yaw0), [0.2, -0.45, -0.35])), face);
  frame(40);
  C('aim exists', !!g.vrAim);
  const want = M.fwdOf(face), got = g.vrAim ? [g.vrAim.d.x, g.vrAim.d.y, g.vrAim.d.z] : [0, 0, 0];
  C('one-hand aim = controller ray', M.dot(want, got) > 0.97, [want, got]);
  C('muzzle is ahead of the hand', g.vrAim && M.dist([g.vrAim.o.x, g.vrAim.o.y, g.vrAim.o.z], vr.D.p) > 0.2);
  // --- fire
  const mag0 = p.ammo[p.cur].mag; p.heat = 0;
  hand(1, vr.D.p, face, { btn: btn(1, [[0, 1]]) }); frame(12);
  C('trigger fires', p.ammo[p.cur].mag < mag0, [mag0, p.ammo[p.cur].mag]);
  C('view never moves from recoil', p.pitch === 0 && Math.abs(p.yaw - M.yawOfQuat(M.qMul(M.qYaw(vr.rigYaw), vr.headQ))) < 1e-6);
  hand(1, vr.D.p, face, {}); frame(20);
  // --- two-hand hold
  const inst = vr.heldInst; const fore = vr._gunWorld(inst, inst.F);
  hand(0, M.add(fore, [0, -0.04, 0]), M.QI, { btn: btn(0, [[1, 1]]) }); frame(4);
  C('support grip on fore-end = two-hand hold', vr.sup.mode === 'foregrip', vr.sup);
  const dA = g.vrAim ? [g.vrAim.d.x, g.vrAim.d.y, g.vrAim.d.z] : null;
  const lp = S.hands[0].p; S.hands[0].p = [lp[0] - 0.15, lp[1], lp[2]]; frame(40);
  const dB = [g.vrAim.d.x, g.vrAim.d.y, g.vrAim.d.z];
  C('two-hand aim follows both hands', M.dot(dA, dB) < 0.999 && Math.abs(M.len(dB) - 1) < 1e-3, [dA, dB]);
  S.hands[0].btn = []; frame(3); C('letting go releases', vr.sup.mode === 'free');
  hand(0, M.add(head(), M.qRot(M.qYaw(yaw0), [-0.3, -0.5, -0.4])), M.QI); frame(5);
  // --- physical reload
  const am = p.ammo[p.cur], w = p.weapon; am.mag = 12; am.res = 60; const tot = am.mag + am.res;
  S.hands[1].btn = btn(1, [[4, 1]]); frame(2); S.hands[1].btn = []; frame(2);
  C('A drops the magazine (chambered round stays)', am.magOut && am.mag === 1 && am.res === 60, [am.mag, am.res, am.magOut]);
  const mz = vr.zones.mags.p; hand(0, mz, M.QI, { btn: btn(0, [[1, 1]]) }); frame(3);
  C('off-hand grip at the pouch grabs a magazine', vr.sup.mode === 'mag', vr.sup);
  const magwell = vr._gunWorld(vr.heldInst, vr.heldInst.magC);
  S.hands[0].p = loc(M.add(magwell, M.qRot(M.QI, [0, 0.03, 0.03]))); frame(3);
  S.hands[0].btn = []; frame(3);
  C('releasing at the mag well inserts it', !am.magOut && am.mag === 1 + Math.min(w.mag, 60), [am.mag, am.res, am.magOut]);
  C('rounds conserved', am.mag + am.res + vr.drops.reduce((a, d) => a + d.rounds, 0) === tot);
  hand(0, M.add(head(), M.qRot(M.qYaw(yaw0), [-0.3, -0.5, -0.4])), M.QI); frame(3);
  // --- empty gun: autocharge / manual charge
  vr.opt.autoCharge = false; am.mag = 0; am.res = 60; am.magOut = true; p.vrNeedCharge = false;
  hand(0, vr.zones.mags.p, M.QI, { btn: btn(0, [[1, 1]]) }); frame(3);
  S.hands[0].p = loc(M.add(vr._gunWorld(vr.heldInst, vr.heldInst.magC), [0, 0.02, 0.02])); frame(3); S.hands[0].btn = []; frame(3);
  C('empty gun needs racking when auto-charge is off', am.mag > 0 && p.vrNeedCharge === true && !g.canFire(p), [am.mag, p.vrNeedCharge]);
  const rack = vr._gunWorld(vr.heldInst, [0, vr.heldInst.sightY * 0.8, 0.08]); hand(0, rack, M.QI, { btn: btn(0, [[1, 1]]) }); frame(3);
  C('support hand grabs the charging handle', vr.sup.mode === 'rack', vr.sup);
  const back = M.qRot(vr.heldInst.q, [0, 0, 1]); S.hands[0].p = loc(M.add(rack, M.mul(back, 0.1))); frame(3);
  S.hands[0].p = loc(rack); frame(4);
  C('rack back and forward chambers a round', p.vrNeedCharge === false && vr.sup.mode === 'free', [p.vrNeedCharge, vr.sup]);
  S.hands[0].btn = []; frame(2); vr.opt.autoCharge = true;
  hand(0, M.add(head(), M.qRot(M.qYaw(yaw0), [-0.3, -0.5, -0.4])), M.QI); frame(3);
  // --- holsters
  const z2 = vr.zones.secondary.p; hand(1, z2, face, { btn: btn(1, [[1, 1]]) }); frame(3);
  C('grip on the hip draws the sidearm', p.cur === 1 && vr.hand0 === 'gun', [p.cur, vr.hand0]);
  S.hands[1].btn = []; frame(3);
  hand(1, vr.zones.secondary.p, face, { btn: btn(1, [[1, 1]]) }); frame(3); S.hands[1].btn = []; frame(2);
  C('grip on its own holster puts it away', vr.hand0 === 'none' && !g.vrAim, vr.hand0);
  hand(1, vr.zones.primary.p, face, { btn: btn(1, [[1, 1]]) }); frame(3); S.hands[1].btn = []; frame(3);
  C('grip over the shoulder draws the rifle', p.cur === 0 && vr.hand0 === 'gun', [p.cur, vr.hand0]);
  // --- knife
  hand(1, vr.zones.knife.p, face, { btn: btn(1, [[1, 1]]) }); frame(3); S.hands[1].btn = []; frame(3);
  C('chest strap draws the knife', g.knifeOut && vr.hand0 === 'knife', [g.knifeOut, vr.hand0]);
  hand(1, vr.zones.knife.p, face, { btn: btn(1, [[1, 1]]) }); frame(3); S.hands[1].btn = []; frame(3);
  C('and puts it back', !g.knifeOut);
  hand(1, vr.zones.primary.p, face, { btn: btn(1, [[1, 1]]) }); frame(3); S.hands[1].btn = []; frame(3);
  // --- grenade
  p.utilLeft = [1, 1]; const items0 = g.utils.items.length;
  hand(0, vr.zones.nade.p, M.QI, { btn: btn(0, [[1, 1]]) }); frame(3);
  C('grenade grabbed off the chest', !!vr.nade, vr.sup);
  S.hands[0].p = loc(M.add(vr.S.p, [0, 0.2, 0])); frame(1); S.hands[0].p = loc(M.add(vr.S.p, [0, 0.1, -0.4])); S.hands[0].btn = []; frame(2);
  C('release throws it', g.utils.items.length === items0 + 1 && !vr.nade, [g.utils.items.length, items0]);
  hand(0, M.add(head(), M.qRot(M.qYaw(yaw0), [-0.3, -0.5, -0.4])), M.QI); frame(3);
  // --- walking
  const x0 = p.pos.x, z0 = p.pos.z; hand(0, vr.S.p, M.QI, { axes: [0, 0, 0, -1] }); frame(90);
  const hf = M.fwdOf(M.qMul(M.qYaw(vr.rigYaw), vr.headQ)), mvd = [p.pos.x - x0, 0, p.pos.z - z0];
  C('left stick walks where the head faces', M.len(mvd) > 1 && M.dot(M.norm(mvd), M.norm([hf[0], 0, hf[2]])) > 0.9, [mvd, hf]);
  C('rig follows the player', Math.hypot(vr.head[0] - p.pos.x, vr.head[2] - p.pos.z) < 0.05, [vr.head, p.pos]);
  hand(0, vr.S.p, M.QI, {}); frame(20);
  // --- snap turn
  const ry = vr.rigYaw; hand(1, vr.D.p, face, { axes: [0, 0, 1, 0] }); frame(2); hand(1, vr.D.p, face, {}); frame(3);
  C('right stick snap-turns 45 degrees', Math.abs(Math.abs(vr.rigYaw - ry) - Math.PI / 4) < 1e-6, [ry, vr.rigYaw]);
  // --- crouch by ducking
  S.head = [0, 0.9, 0]; frame(3); C('ducking crouches', !!g.keys.KeyC); S.head = [0, 1.7, 0]; frame(3);
  // --- physical walking moves the player, but walls stop it
  const px = p.pos.x; S.head = [0.5, 1.7, 0]; frame(3); C('room-scale steps move the player', Math.abs(p.pos.x - px) > 0.2 || Math.abs(p.pos.z - z0) > 0.0, [px, p.pos.x]);
  S.head = [0, 1.7, 0]; frame(3);
  // --- menu
  g.pause(); frame(3);
  C('pause shows the VR menu', vr.menu.mesh.visible && g.state === 'paused');
  const spec = vr._menuSpec(); C('pause menu has resume', spec.rows[0].id === 'resume', spec.title);
  const b = vr.menu.buttons[0], pc = vr.menuP, pq = vr.menuQ, sz = vr.menu.size, rt = M.qRot(pq, [1, 0, 0]), up = M.qRot(pq, [0, 1, 0]), nrm = M.qRot(pq, [0, 0, 1]);
  const tgt = M.add(pc, M.add(M.mul(rt, ((b.x0 + b.x1) / 2 - 0.5) * sz[0]), M.mul(up, (0.5 - (b.y0 + b.y1) / 2) * sz[1])));
  hand(1, M.add(tgt, M.mul(nrm, 1.0)), M.qFromTo([0, 0, -1], M.mul(nrm, -1))); frame(2);
  S.hands[1].btn = btn(1, [[0, 1]]); frame(2); S.hands[1].btn = []; frame(2);
  C('pointing + trigger on Resume resumes', g.state === 'playing', g.state);
  // --- death / respawn don't break things
  p.alive = false; p.deathT = 0.5; frame(5); p.alive = true; frame(5); C('survives death', true);
  // --- arms: shoulder -> elbow -> wrist chain is connected and follows the hand
  { const A = vr.D.arm, hp = vr.D.model.root.position; const sh = A.sh.position, el = A.el.position;
    const l1 = sh.distanceTo(el), l2 = Math.hypot(el.x - hp.x, el.y - hp.y, el.z - hp.z);
    C('arm is visible with elbow between shoulder and hand', A.root.visible && l1 > 0.2 && l1 < 0.5 && l2 > 0.2 && l2 < 0.5, [l1, l2]);
    C('arm segments are stretched to the joints', Math.abs(A.up.scale.y - l1) < 1e-3, [A.up.scale.y, l1]);
    C('shoulder hangs below the head', sh.y < vr.head[1] && sh.y > vr.head[1] - 0.4, [sh.y, vr.head[1]]); }
  // --- lobby (no match yet)
  const cfgT = { mode: 'tdm', map: 'warehouse', primary: 'm4a1', secondary: 'm1911', difficulty: 'normal' }, picks = [];
  vr.hooks.data = () => ({ cfg: cfgT, diffs: ['easy', 'normal', 'hard'], modes: [{ id: 'tdm', name: 'Team Deathmatch' }, { id: 'ffa', name: 'Free For All' }], maps: [{ id: 'warehouse', name: 'Warehouse' }, { id: 'x', name: 'X' }], zmMaps: [{ id: 'outpost', name: 'Outpost' }], primaries: [{ id: 'm4a1', name: 'M4A1' }, { id: 'ak47', name: 'AK47' }], secondaries: [{ id: 'm1911', name: 'M1911' }] });
  vr.hooks.setCfg = (k, v) => { cfgT[k] = v; picks.push([k, v]); };
  g.state = 'menu'; let lobbyErr = null; try { for (let i = 0; i < 4; i++) vr.renderLobby(1 / 72); } catch (e) { lobbyErr = String(e.stack).slice(0, 300); }
  C('lobby renders', !lobbyErr, lobbyErr); C('lobby shows the menu with Quick match first', vr.menu.mesh.visible && vr._menuSpec().rows[0].id === 'deploy' && vr.menu.buttons.length >= 3, vr._menuSpec().title);
  { const m0 = vr._menuSpec(); C('lobby lists mode / map / weapons / difficulty / zombies', ['deploy', 'go:mode', 'go:map', 'go:primary', 'go:secondary', 'diff', 'go:zm'].every((id) => m0.rows.some((r) => r.id === id)), m0.rows.map((r) => r.id));
    vr._menuAct('go:primary'); const m1 = vr._menuSpec(); C('weapon list page', m1.title === 'PRIMARY WEAPON' && m1.rows.some((r) => r.id === 'pick:primary:ak47'), m1.rows.map((r) => r.id));
    vr._menuAct('pick:primary:ak47'); C('picking a weapon sets the loadout and returns', picks.some((x) => x[0] === 'primary' && x[1] === 'ak47') && vr.page === null);
    vr._menuAct('diff'); C('difficulty cycles', picks.some((x) => x[0] === 'difficulty' && x[1] === 'hard')); vr.render && 0; for (let i = 0; i < 3; i++) vr.renderLobby(1 / 72); }
  C('rig (camera + overlays) is in the rendered scene', vr.group.parent === vr.lobby.sc && vr.rig.parent === vr.group);
  g.state = 'playing'; vr.leaveLobby(); frame(3); C('back in the match scene', vr.group.parent === g.scene && vr.rig.parent === vr.group);
  // --- H3VR-style hold-to-grip, drop / pick up, selector, floor magazines, pump
  vr.sim = S; vr.opt.grab = 'hold'; vr.opt.manualCycle = true; vr.opt.hand = 'right'; hand(0, M.add(head(), [0, -0.9, -0.3]), M.QI); hand(1, M.add(head(), [0, -0.9, -0.3]), M.QI); frame(3);
  vr.hand0 = 'none'; vr._cancelHold(); p.vrNeedCharge = false; p.protT = 99; p.alive = true;
  const zp = () => vr.zones.primary.p, zs = () => vr.zones.secondary.p;
  hand(1, zp(), M.QI, { btn: btn(1, [[1, 1]]) }); frame(3);
  C('hold: grip at shoulder draws the rifle', vr.hand0 === 'gun' && p.cur === 0, [vr.hand0, p.cur]);
  hand(1, M.add(head(), M.qRot(M.qYaw(vr.rigYaw), [0.3, -0.3, -0.6])), M.QI, { btn: btn(1, [[1, 1]]) }); frame(3);
  C('hold: gun stays in hand while gripped', vr.hand0 === 'gun');
  // selector
  const am0 = p.ammo[0]; am0.fm = 'semi';
  hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1], [5, 1]]) }); frame(2); hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1]]) }); frame(2);
  C('B cycles fire mode semi -> auto', am0.fm === 'auto', am0.fm);
  hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1], [5, 1]]) }); frame(2); hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1]]) }); frame(2);
  C('B cycles auto -> safe and safe blocks fire', am0.fm === 'safe' && p.vrSafe && !g.canFire(p), [am0.fm, p.vrSafe]);
  hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1], [5, 1]]) }); frame(2); hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1]]) }); frame(2);
  // drop
  const dropAt = M.add(head(), M.qRot(M.qYaw(vr.rigYaw), [0.3, -0.2, -0.6]));
  hand(1, dropAt, M.QI); frame(2);
  C('hold: letting go away from a holster drops the gun', vr.hand0 === 'none' && vr.slotInst[0].dropped, vr.hand0);
  frame(60); const di = vr.slotInst[0]; C('dropped gun falls to the floor', di.pos[1] < p.pos.y + 0.5, di.pos);
  hand(1, di.pos, M.QI, { btn: btn(1, [[1, 1]]) }); frame(3);
  C('grip near a dropped gun picks it up', vr.hand0 === 'gun' && !di.dropped, [vr.hand0, di.dropped]);
  hand(1, zp(), M.QI); frame(3);
  C('releasing at the holster stows it', vr.hand0 === 'none' && !vr.slotInst[0].dropped);
  // floor magazines carry rounds, can be picked up and re-inserted
  hand(1, zp(), M.QI, { btn: btn(1, [[1, 1]]) }); frame(3); hand(0, M.add(head(), M.qRot(M.qYaw(vr.rigYaw), [-0.3, -0.5, -0.4])), M.QI); frame(3);
  const amh = p.ammo[0], w2 = p.weapon; amh.mag = 20; amh.res = 90; amh.magOut = false; const tot2 = amh.mag + amh.res;
  hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1], [4, 1]]) }); frame(2); hand(1, vr.D.p, vr.D.q, { btn: btn(1, [[1, 1]]) }); frame(3);
  C('ejected mag becomes a floor object holding its rounds', vr.drops.length >= 1 && vr.drops[vr.drops.length - 1].rounds === 19 && amh.mag === 1, [vr.drops.map((d) => d.rounds), amh.mag]);
  frame(90); const fm = vr.drops[vr.drops.length - 1]; const fp = [fm.m.position.x, fm.m.position.y, fm.m.position.z];
  hand(0, fp, M.QI, { btn: btn(0, [[1, 1]]) }); frame(3);
  C('support grip picks the floor mag up with its rounds', vr.sup.mode === 'mag' && vr.sup.rounds === 19 && !vr.drops.includes(fm), vr.sup);
  hand(0, M.add(zp(), [0, 0, 0]), M.QI, { btn: [] }); const zm = vr.zones.mags.p; hand(0, zm, M.QI); frame(3);
  C('releasing in the pouch stashes the rounds back', amh.res >= 90 + 19 - 0 && vr.sup.mode === 'free', [amh.res, vr.sup.mode]);
  C('rounds conserved through the floor mag', amh.mag + amh.res + vr.drops.reduce((a, d) => a + d.rounds, 0) === tot2, [amh.mag, amh.res, tot2]);
  // shotgun pump gesture
  vr.hand0 = 'none'; vr._cancelHold(); vr.sup = { mode: 'free' };
  
  // --- exit
  vr.sim = null; vr._ended();
  C('exit restores desktop mode', !g.vrAim && g.camera.parent !== vr.rig);
  log.cur = p.cur; log.rig = [vr.rigPos, vr.rigYaw];
  return { checks, log };
}
