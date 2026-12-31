// Turns the phone's alpha/beta/gamma into a rotation in the game's axes.
// The sword is modelled in the phone's own axes: blade = +Y, flat face = +Z.
import { Quaternion, Euler, Vector3, MathUtils } from 'three';

const Z = new Vector3(0, 0, 1);
// earth axes (x east, y north, z up) -> game axes (x right, y up, -z forward)
const EARTH_TO_GAME = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

export function deviceQuaternion(a, b, g, out = new Quaternion()) {
  // W3C definition: R = Rz(alpha) * Rx(beta) * Ry(gamma)
  const r = MathUtils.degToRad;
  return out.setFromEuler(new Euler(r(b), r(g), r(a), 'ZXY'));
}

// Compass direction the player is facing. Uses "top edge + back of phone", so it
// works whether the phone is flat or held upright.
export function headingOf(q) {
  const f = new Vector3(0, 1, 0).applyQuaternion(q)
    .add(new Vector3(0, 0, -1).applyQuaternion(q));
  return Math.atan2(-f.x, f.y);
}

// Only the heading is zeroed; tilt stays tied to real gravity.
export function toGame(q, heading, out = new Quaternion()) {
  const yaw = new Quaternion().setFromAxisAngle(Z, -heading);
  return out.copy(EARTH_TO_GAME).multiply(yaw).multiply(q);
}
