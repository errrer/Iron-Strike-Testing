// Plain-number vector / quaternion helpers for the VR code (no Three.js, so they can be unit-tested headless).
// Vectors are [x, y, z], quaternions are [x, y, z, w]. World space: +Y up, -Z is "forward" for a quaternion with no rotation.
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const damp = (k, dt) => 1 - Math.exp(-k * dt);                            // frame-rate independent smoothing factor

export const QI = [0, 0, 0, 1];
export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qNorm = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
export function qRot(q, v) {                                                    // rotate vector v by quaternion q
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
export function qAxis(axis, ang) { const s = Math.sin(ang / 2), a = norm(axis); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(ang / 2)]; }
export const qYaw = (yaw) => qAxis([0, 1, 0], yaw);
export function qFromTo(a, b) {                                                 // shortest rotation taking direction a onto direction b
  a = norm(a); b = norm(b);
  const d = dot(a, b);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) { let ax = cross([1, 0, 0], a); if (len(ax) < 1e-4) ax = cross([0, 1, 0], a); return qAxis(ax, Math.PI); }
  const c = cross(a, b); return qNorm([c[0], c[1], c[2], 1 + d]);
}
export function qSlerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], bb = b;
  if (d < 0) { d = -d; bb = [-b[0], -b[1], -b[2], -b[3]]; }
  if (d > 0.9995) return qNorm([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t]);
  const th = Math.acos(d), s = Math.sin(th), w1 = Math.sin((1 - t) * th) / s, w2 = Math.sin(t * th) / s;
  return [a[0] * w1 + bb[0] * w2, a[1] * w1 + bb[1] * w2, a[2] * w1 + bb[2] * w2, a[3] * w1 + bb[3] * w2];
}
export const fwdOf = (q) => qRot(q, [0, 0, -1]);
export const upOf = (q) => qRot(q, [0, 1, 0]);
export const yawOfDir = (f) => Math.atan2(-f[0], -f[2]);                       // world yaw (game convention: forward = (-sin yaw, -cos yaw)) of a direction
export const yawOfQuat = (q) => { const f = fwdOf(q); if (Math.hypot(f[0], f[2]) < 0.2) { const u = upOf(q); return yawOfDir([-u[0], 0, -u[2]]); } return yawOfDir(f); };   // looking straight up/down: fall back to the head's "up" vector
export const dirOf = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

// Orient a gun so that the vector from the trigger hand to the support hand (local `lv`, in gun space) lines up with the real vector between the hands `w`,
// then spin it about that axis so the gun's up follows `upHint` (the trigger controller's up). Returns the gun's world quaternion.
export function twoHandQuat(lv, w, upHint) {
  const q1 = qFromTo(lv, w), axis = norm(w);
  const up1 = qRot(q1, [0, 1, 0]);
  const proj = (u) => { const d = dot(u, axis); return norm([u[0] - axis[0] * d, u[1] - axis[1] * d, u[2] - axis[2] * d]); };
  const a = proj(up1), b = proj(upHint);
  const ang = Math.atan2(dot(axis, cross(a, b)), dot(a, b));
  return qNorm(qMul(qAxis(axis, ang), q1));
}

// Thumbstick: radial dead zone with a soft curve.
export function stick(x, y, dead = 0.15) {
  const m = Math.hypot(x, y); if (m < dead) return [0, 0];
  const t = Math.min(1, (m - dead) / (1 - dead)), k = t * (0.3 + 0.7 * t) / m; return [x * k, y * k];
}

// The body frame follows the head: origin below the head, yawed with the (smoothed) torso. `local` is [right, up, back] in metres (up measured from the floor, scaled by height).
export function bodyPoint(head, yaw, scale, local) {
  const r = [Math.cos(yaw), 0, -Math.sin(yaw)], b = [Math.sin(yaw), 0, Math.cos(yaw)];       // right / back axes for a body facing `yaw`
  return [head[0] + r[0] * local[0] + b[0] * local[2], local[1] * scale, head[2] + r[2] * local[0] + b[2] * local[2]];
}

// Where on a flat panel a ray lands. Panel: centre c, orientation q (panel faces +Z of its own frame), size [w, h]. Returns {u, v (0..1, v down), t} or null.
export function panelHit(c, q, size, o, d) {
  const n = qRot(q, [0, 0, 1]), den = dot(n, d);
  if (Math.abs(den) < 1e-5) return null;
  const t = dot(n, sub(c, o)) / den; if (t < 0) return null;
  const p = add(o, mul(d, t)), rel = sub(p, c), rx = qRot(q, [1, 0, 0]), ry = qRot(q, [0, 1, 0]);
  const x = dot(rel, rx), y = dot(rel, ry);
  if (Math.abs(x) > size[0] / 2 || Math.abs(y) > size[1] / 2) return null;
  return { u: x / size[0] + 0.5, v: 0.5 - y / size[1], t };
}

// Crude finger curl from hand-tracking joints (0 = straight, 1 = fist): how much closer the fingertip is to the wrist than a straight finger would be.
export function curlFromJoints(wrist, knuckle, tip) {
  const full = dist(wrist, knuckle) + 0.075, now = dist(wrist, tip);
  return clamp((full - now) / (full * 0.55), 0, 1);
}

// Quaternion from three orthonormal axes (the images of the x, y and z axes).
export function qFromBasis(x, y, z) {
  const m00 = x[0], m01 = y[0], m02 = z[0], m10 = x[1], m11 = y[1], m12 = z[1], m20 = x[2], m21 = y[2], m22 = z[2], tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
  return qNorm(q);
}
