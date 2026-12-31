// Position from the laptop webcam: follows one brightly coloured object in the
// player's hand. Left/right and up/down from where it is, near/far from its size.
const W = 160, H = 120;
const video = document.createElement('video');
const view = document.createElement('canvas');
view.width = W; view.height = H;
view.style.cssText = 'position:fixed;left:12px;bottom:12px;width:320px;height:240px;' +
  'border:2px solid #3b6cf6;border-radius:8px;cursor:crosshair;display:none';
document.body.appendChild(view);
const ctx = view.getContext('2d', { willReadFrequently: true });

let target = null;          // picked colour {h, s}
let zero = null, now = null;
let note = () => {};
export const camera = { on: false, offset: { x: 0, y: 0, z: 0 }, seen: false };

function hsv(r, g, b) {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max / 255 };
}

export async function toggleCamera(onNote) {
  note = onNote;
  if (camera.on) {
    camera.on = camera.seen = false;
    video.srcObject.getTracks().forEach(t => t.stop());
    view.style.display = 'none';
    return note('x y z: وب‌کم خاموش شد');
  }
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    await video.play();
  } catch (e) {
    return note('وب‌کم باز نشد: ' + e.message);
  }
  camera.on = true;
  target = zero = now = null;
  view.style.display = 'block';
  note('روی جسم رنگی داخل تصویر کلیک کن');
  requestAnimationFrame(track);
}

view.onclick = e => {
  const x = Math.floor(e.offsetX / view.clientWidth * W), y = Math.floor(e.offsetY / view.clientHeight * H);
  ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, W, H); ctx.restore();
  const p = ctx.getImageData(x, y, 1, 1).data;
  const c = hsv(p[0], p[1], p[2]);
  if (c.s < 0.35 || c.v < 0.25) return note('این رنگ کم‌رنگ یا تیره است؛ یک جسم پررنگ‌تر بگیر');
  target = c;
  zero = now = null;
};

export function recenterCamera() { if (now) zero = { ...now }; }

function track() {
  if (!camera.on) return;
  requestAnimationFrame(track);
  ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1);     // mirror, like looking at yourself
  ctx.drawImage(video, 0, 0, W, H);
  ctx.restore();
  if (!target) return;
  const d = ctx.getImageData(0, 0, W, H).data;
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < d.length; i += 4) {
    const c = hsv(d[i], d[i + 1], d[i + 2]);
    const dh = Math.abs(c.h - target.h);
    if (Math.min(dh, 360 - dh) < 14 && c.s > target.s * 0.6 && c.v > 0.2) {
      sx += (i / 4) % W; sy += Math.floor(i / 4 / W); n++;
    }
  }
  camera.seen = n > 25;
  if (!camera.seen) return note('x y z: جسم رنگی دیده نمی‌شود');
  const p = { x: sx / n, y: sy / n, size: Math.sqrt(n) };
  ctx.strokeStyle = '#fff';
  ctx.strokeRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  // smooth the jitter of the pixel count
  now = now ? { x: now.x + (p.x - now.x) * 0.5, y: now.y + (p.y - now.y) * 0.5,
                size: now.size + (p.size - now.size) * 0.25 } : p;
  zero ??= { ...now };
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const o = camera.offset;
  o.x = clamp((now.x - zero.x) / W * 3.5, -1.8, 1.8);
  o.y = clamp((zero.y - now.y) / H * 2.6, -1.0, 1.2);
  o.z = clamp((zero.size / now.size - 1) * 2.0, -2.0, 1.0);   // bigger = closer to screen = forward
  note(`CAM x ${o.x.toFixed(2)}  y ${o.y.toFixed(2)}  z ${o.z.toFixed(2)}`);
}
