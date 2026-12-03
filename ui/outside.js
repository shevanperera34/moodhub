// Optional night view out of the windows, built in code (no downloads): sky with city glow, a far-off skyline,
// street lights below and a building across the street. Shown only if the model has an empty named "outside_view".
// Tuned for an upper-floor flat with windows on the +x side; adjust GROUND_Y / EAST for your home.
import * as THREE from "three";

const GROUND_Y = -15;  // metres below our floor
const EAST = 3.8;      // plan x 460 (the window wall) in scene metres

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Small seeded random so the city looks the same on every load.
function rng(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

function sky() {
  const tex = canvasTex(4, 512, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#03040b");
    grad.addColorStop(0.38, "#0b0e22");
    grad.addColorStop(0.49, "#2b2440");   // city glow just above the horizon
    grad.addColorStop(0.5, "#3a2c3e");
    grad.addColorStop(1, "#06070c");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  });
  return new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false }));
}

function skyline() {
  const r = rng(7);
  const tex = canvasTex(4096, 256, (g, w, h) => {
    let x = 0;
    while (x < w) {
      const bw = 14 + r() * 50, bh = 25 + r() ** 2.2 * 190;
      g.fillStyle = `rgb(${12 + r() * 8},${13 + r() * 8},${24 + r() * 10})`;
      g.fillRect(x, h - bh, bw, bh);
      for (let wy = h - bh + 4; wy < h - 3; wy += 5)  // a few lit windows
        for (let wx = x + 2; wx < x + bw - 2; wx += 4)
          if (r() < 0.16) { g.fillStyle = r() < 0.8 ? "#ffcf8a" : "#cfe0ff"; g.fillRect(wx, wy, 1.6, 1.6); }
      if (bh > 150 && r() < 0.6) { g.fillStyle = "#ff3b30"; g.fillRect(x + bw / 2 - 1.5, h - bh - 3, 3, 3); }
      x += bw + r() * 6;
    }
  });
  // a band of buildings ~1.1 km out, all around the east side
  const geo = new THREE.CylinderGeometry(1100, 1100, 170, 96, 1, true, Math.PI * 0.05, Math.PI * 0.9);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.BackSide,
                                                                  depthWrite: false, fog: false }));
  m.position.y = GROUND_Y + 85;
  return m;
}

function ground() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x07080d }));
  floor.position.y = GROUND_Y;
  g.add(floor);
  // street lights and lit windows scattered below and in between
  const r = rng(11), pts = [];
  for (let i = 0; i < 900; i++) {
    const d = 30 + r() ** 1.6 * 900, a = (r() - 0.5) * Math.PI * 0.95;
    pts.push(EAST + Math.cos(a) * d, GROUND_Y + 0.5 + r() * 4, Math.sin(a) * d);
  }
  const geo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffc27a, size: 2, sizeAttenuation: false })));
  return g;
}

// 10 storeys (~30 m), ~45 m wide, its windows facing ours from ~100 m east
function neighbour() {
  const FLOORS = 10, COLS = 18, r = rng(23);
  const facade = canvasTex(512, 384, (g, w, h) => {
    g.fillStyle = "#1a1c25"; g.fillRect(0, 0, w, h);
    const fh = h / FLOORS, cw = w / COLS;
    for (let f = 0; f < FLOORS; f++) {
      g.fillStyle = "#23252f"; g.fillRect(0, f * fh + fh * 0.78, w, fh * 0.12);  // balcony slabs
      for (let c = 0; c < COLS; c++) {
        const lit = r();
        g.fillStyle = lit < 0.3 ? "#ffd49a" : lit < 0.36 ? "#9ab4ff" : lit < 0.42 ? "#e8a860" : "#0b0d15";
        g.fillRect(c * cw + cw * 0.18, f * fh + fh * 0.2, cw * 0.64, fh * 0.5);
      }
    }
  });
  const dark = new THREE.MeshBasicMaterial({ color: 0x14161e });
  const front = new THREE.MeshBasicMaterial({ map: facade });
  const b = new THREE.Mesh(new THREE.BoxGeometry(14, FLOORS * 3, 45), [dark, front, dark, dark, dark, dark]);
  b.position.set(EAST + 100 + 7, GROUND_Y + FLOORS * 1.5, -6);
  const g = new THREE.Group().add(b);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  beacon.position.set(EAST + 100, GROUND_Y + FLOORS * 3 + 0.4, -6);
  return g.add(beacon);
}

export function buildOutside() {
  const g = new THREE.Group();
  g.name = "outside";
  g.add(sky(), skyline(), ground(), neighbour());
  return g;
}
