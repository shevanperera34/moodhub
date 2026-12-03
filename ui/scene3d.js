// 3D home preview for the Modes tab. The model is ui/assets/apartment.glb (not included: each user makes their
// own, see docs/MAKE_3D_HOME.md); bulbs and the TV are lit here so any mode colour shows live.
// No model file -> fires "scene3d-missing" and the app shows the "preview your setup" offer instead.
// Phones (touch screens) get a slowly moving eye-level view inside the living room; bigger screens
// get a dollhouse view from above (everything above CUT_H is clipped off). Force one with ?view=eye / ?view=dollhouse.
// setOverview(true) flies the camera up to a straight-down floor-plan view (walls cut at CUT_H) and back.
// setBlinds(open) turns the vertical blinds open/closed; the night view outside (outside.js) shows at eye level.
// setWalk(true) hands the eye-level camera to the user: left thumb = joystick to walk, right thumb (or mouse
// drag, WASD/arrows) = look around; walls and furniture block you.
// Exposes window.Scene3D = { show({lights, tv}), setBulbs, setBlinds(bool), pause(bool), setTurn(n), setOverview(bool),
// setWalk(bool) }
// and fires "scene3d-ready".
import * as THREE from "three";
import { GLTFLoader } from "./vendor/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "./vendor/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "./vendor/addons/environments/RoomEnvironment.js";
import { buildOutside } from "./outside.js";

const canvas = document.getElementById("scene3d");
const VIEW = new URLSearchParams(location.search).get("view")
  || (matchMedia("(pointer: coarse)").matches ? "eye" : "dollhouse");
const CUT_H = 1.6;  // dollhouse: clip walls/ceiling above this height (metres)
// eye level: standing by the TV, near the hall to the bath/bedroom (south-west corner), looking
// Eye-level view: set from the model on load (an object named "eye"), pans slowly from there
const EYE = { at: new THREE.Vector3(0, 1.6, 0), aim: -0.95, pan: 0.35, period: 45 };

function start() {
  let dpr = Math.min(devicePixelRatio, 1.5);  // full Retina res is too slow on phones; adapt() lowers it further if needed
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 1.5, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  // everything above clip.constant metres is cut away: just above the ceiling at eye level (no effect),
  // CUT_H in the dollhouse and floor-plan views
  const LIVE_CLIP = VIEW === "dollhouse" ? CUT_H : 2.6;
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), LIVE_CLIP);
  renderer.localClippingEnabled = true;  // set per material on the flat only, so the outside isn't cut off
  // Lamp shadows: nothing in the flat moves, so the shadow maps are drawn once after load, not every frame.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  // faint studio reflections so floors and furniture read as real materials (it's night, keep it low)
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.12;
  const camera = new THREE.PerspectiveCamera(VIEW === "eye" ? 88 : 32, 1, 0.05, 2000);  // eye: wide, phones are narrow
  // Fill light stands in for light bouncing off the white walls: it follows the lamps (colour and power) and
  // the TV, so with everything off the flat goes dark except for a little city glow through the windows.
  const fill = new THREE.HemisphereLight(0x000000, 0x000000, 1);
  scene.add(fill);
  const CITY = new THREE.Color(0x5a6390), fillSky = new THREE.Color(), fillGround = new THREE.Color(), tmpC = new THREE.Color();
  const TV_GLOW = new THREE.Color(0x8fa8ff);

  const bulbs = {};      // bulb name -> { light, mesh, target colour/intensity, current }
  let tv = null;         // { light, mesh, on }
  let paused = false, turn = 0, turnNow = 0, bounds = null;
  const TARGET = new THREE.Vector3(0, 0, 0);

  new GLTFLoader().load("assets/apartment.glb", gltf => {
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const statics = new Map();  // material -> [geometry in world space], merged below to cut draw calls
    root.traverse(o => {
      if (!o.isMesh) return;
      const role = o.userData.role;
      o.material.side = THREE.DoubleSide;  // clipped walls show their inside, not a hole
      if (!role) {
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(k)) g.deleteAttribute(k);
        if (!statics.has(o.material)) statics.set(o.material, []);
        statics.get(o.material).push({ g, src: o });
        return;
      }
      o.material = o.material.clone();
      if (role === "glass") Object.assign(o.material, { transparent: true, opacity: 0.18, depthWrite: false });
      if (role === "curtain") Object.assign(o.material, { side: THREE.DoubleSide });
      if (role === "blinds") { o.visible = false; blindSpots.push(new THREE.Box3().setFromObject(o)); }
      o.receiveShadow = role === "ceiling";
      if (role === "bulb") {
        const light = new THREE.PointLight(0xffffff, 0, 0, 1.6);
        light.position.copy(o.position).add(new THREE.Vector3(0, -0.12, 0));
        light.castShadow = true;
        light.shadow.mapSize.set(512, 512);
        light.shadow.bias = -0.002;
        light.shadow.normalBias = 0.03;
        light.shadow.camera.near = 0.1;
        root.add(light);
        bulbs[o.userData.bulb] = { light, mesh: o, color: new THREE.Color(0x000000), want: new THREE.Color(0x000000),
                                   power: 0, wantPower: 0, scene: false };
      }
      if (role === "tv_screen") {
        const light = new THREE.PointLight(0x9fc0ff, 0, 0, 1.8);
        light.position.copy(o.position).add(new THREE.Vector3(0.5, 0, 0));
        root.add(light);
        tv = { light, mesh: o, power: 0, want: 0 };
      }
    });
    // swap the plain furniture/wall meshes for one mesh per material (far fewer draw calls)
    for (const [material, items] of statics) {
      const same = items.every(i => !!i.g.index === !!items[0].g.index && !!i.g.attributes.uv === !!items[0].g.attributes.uv);
      const merged = same && items.length > 1 ? mergeGeometries(items.map(i => i.g)) : null;
      if (!merged) { for (const i of items) Object.assign(i.src, { castShadow: true, receiveShadow: true }); continue; }
      for (const i of items) i.src.visible = false;
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
    renderer.shadowMap.needsUpdate = true;  // draw the shadows once
    scene.add(root);
    for (const box of blindSpots) scene.add(makeBlinds(box));
    scene.traverse(o => {  // the height cut (dollhouse / floor plan) applies to the flat only
      for (const m of [o.material].flat()) if (m) m.clippingPlanes = [clip];
    });
    scene.add(outside);
    scene.updateMatrixWorld(true);
    scene.traverseVisible(o => {  // what you bump into when walking (merged furniture/walls, curtain, TV...)
      if (o.isMesh && !["bulb", "glass", "ceiling"].includes(o.userData.role) && !o.userData.outside) colliders.push(o);
    });
    bounds = new THREE.Box3().setFromObject(root);
    if (VIEW === "dollhouse") bounds.max.y = Math.min(bounds.max.y, CUT_H);
    bounds.getCenter(TARGET);
    showOutside = !!root.getObjectByName("outside_view");
    // Eye-level start: an object named "eye" in the model (standing spot), else the middle of the home.
    const eye = root.getObjectByName("eye");
    if (eye) eye.getWorldPosition(EYE.at); else EYE.at.set(TARGET.x, 0, TARGET.z);
    EYE.at.y = 1.6;
    if (eye && EYE.at.distanceTo(new THREE.Vector3(TARGET.x, 1.6, TARGET.z)) > 0.3)
      EYE.aim = Math.atan2(TARGET.z - EYE.at.z, TARGET.x - EYE.at.x);
    resize();
    bulbMat = Object.values(bulbs)[0]?.mesh.material ?? null;
    window.Scene3D = { show, setBulbs, setWalk, setBlinds, pause: p => { paused = p; }, setTurn: n => { turn = n; },
                       setOverview: on => { ovWant = on ? 1 : 0; } };
    dispatchEvent(new Event("scene3d-ready"));
  }, undefined, err => {
    console.error("3D model failed to load", err);
    dispatchEvent(new Event("scene3d-failed"));
  });

  // ---------- blinds and the view outside ----------
  const blindSpots = [], blinds = [];  // Box3s from the model; { mesh, count, ... } per window
  const blind = { open: 0, want: 0 };
  const SLAT_W = 0.089, SLAT_GAP = 0.082, OPEN_ANGLE = 1.3;  // vertical slats, overlapping a little when shut
  const blindMat = new THREE.MeshStandardMaterial({ color: 0xece8e0, roughness: 0.9, side: THREE.DoubleSide });
  let showOutside = false;  // night city outside the windows: only if the model asks for it (empty named "outside_view")
  const outside = buildOutside();
  outside.traverse(o => { o.userData.outside = true; });
  const slatM = new THREE.Matrix4(), slatQ = new THREE.Quaternion(), slatP = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
  const UP = new THREE.Vector3(0, 1, 0);
  function makeBlinds(box) {  // the window wall runs along z; slats hang from a headrail just inside the glass
    const len = box.max.z - box.min.z, h = box.max.y - box.min.y, x = (box.min.x + box.max.x) / 2;
    const count = Math.max(2, Math.round(len / SLAT_GAP));
    const g = new THREE.Group();
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.004, h - 0.05, SLAT_W), blindMat, count);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, len + 0.04), blindMat);
    rail.position.set(x, box.max.y - 0.025, (box.min.z + box.max.z) / 2);
    g.add(mesh, rail);
    blinds.push({ mesh, count, x, y: box.min.y + (h - 0.05) / 2, z0: box.min.z + (len - (count - 1) * SLAT_GAP) / 2 });
    placeSlats(blinds.at(-1));
    return g;
  }
  function placeSlats(b) {
    slatQ.setFromAxisAngle(UP, blind.open * OPEN_ANGLE);
    for (let i = 0; i < b.count; i++) {
      slatM.compose(slatP.set(b.x, b.y, b.z0 + i * SLAT_GAP), slatQ, ONE);
      b.mesh.setMatrixAt(i, slatM);
    }
    b.mesh.instanceMatrix.needsUpdate = true;
  }
  function setBlinds(open) { blind.want = open ? 1 : 0; }

  // Bulbs added in Setup that have no lamp in the model get a ceiling light at their room's spot on the generic
  // plan in house.js (40..460 x 30..445), stretched over the model's footprint.
  let bulbMat = null;
  function setBulbs(list) {
    const want = new Set();
    for (const b of list) {
      const spot = window.House && (House.ROOM_SPOTS[b.spot] || House.ROOM_SPOTS.living);
      if (!spot || !bounds || (bulbs[b.name] && !bulbs[b.name].extra)) continue;
      want.add(b.name);
      const pos = new THREE.Vector3(bounds.min.x + (spot.x - 40) / 420 * (bounds.max.x - bounds.min.x),
        Math.min(2.3, bounds.max.y - 0.2), bounds.min.z + (spot.y - 30) / 415 * (bounds.max.z - bounds.min.z));
      if (bulbs[b.name]) { bulbs[b.name].light.position.copy(pos); bulbs[b.name].mesh.position.copy(pos); continue; }
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 8),
        bulbMat ? bulbMat.clone() : new THREE.MeshStandardMaterial({ color: 0xffffff }));
      mesh.material.clippingPlanes = [clip];  // clone() copies the plane; share the live one
      mesh.position.copy(pos);
      const light = new THREE.PointLight(0xffffff, 0, 0, 1.6);  // no shadow: shadows are drawn once at load
      light.position.copy(pos);
      scene.add(mesh, light);
      bulbs[b.name] = { light, mesh, extra: true, color: new THREE.Color(0x000000), want: new THREE.Color(0x000000),
                        power: 0, wantPower: 0, scene: false };
    }
    for (const [name, b] of Object.entries(bulbs)) if (b.extra && !want.has(name)) {
      scene.remove(b.mesh, b.light); b.mesh.geometry.dispose(); b.mesh.material.dispose(); delete bulbs[name];
    }
  }

  // lights: { "Living Room": {kind, color, temp, brightness, ...}, ... } ; tvOn: true/false/null (null = unchanged)
  function show({ lights, tv: tvOn }) {
    for (const [name, b] of Object.entries(bulbs)) {
      const l = lights[name];
      const on = l && l.kind !== "off";
      b.scene = on && l.kind === "scene";
      b.wantPower = on ? 0.25 + 0.75 * ((l.brightness ?? 80) / 100) : 0;
      if (on) b.want.set(window.glow ? window.glow(l) : "#ffffff");
    }
    if (tv && tvOn !== null && tvOn !== undefined) tv.want = tvOn ? 1 : 0;
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    setLiveOffset();
    camera.updateProjectionMatrix();
    if (VIEW === "dollhouse") camera.userData.dist = fitDistance();
    fitTop();
  }
  function setLiveOffset() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (VIEW === "dollhouse") camera.setViewOffset(w, h, 0, h * 0.14, w, h);  // shift the picture up, clear of the mode card
    else camera.clearViewOffset();
  }

  // Floor-plan pose: straight down, north up, the whole flat fitting in the strip between the header
  // and the modes sheet (top ~8% to ~50% of the screen, see .panel in style.css).
  const TOP = { pos: new THREE.Vector3(), quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), fov: 30 };
  function fitTop() {
    if (!bounds) return;
    const top = 0.09, bottom = 0.50;                 // screen strip for the plan (fractions from the top)
    const want = { x: 0, y: 1 - (top + bottom) };    // strip centre in NDC (y up)
    const cam = camera.clone();
    cam.fov = TOP.fov; cam.clearViewOffset(); cam.quaternion.copy(TOP.quat); cam.updateProjectionMatrix();
    const corners = [];
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, Math.min(bounds.max.y, CUT_H)])
      for (const z of [bounds.min.z, bounds.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const mid = bounds.getCenter(new THREE.Vector3());
    const extent = () => {
      cam.updateMatrixWorld();
      const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
      for (const c of corners) {
        const v = c.clone().project(cam);
        b.x0 = Math.min(b.x0, v.x); b.x1 = Math.max(b.x1, v.x); b.y0 = Math.min(b.y0, v.y); b.y1 = Math.max(b.y1, v.y);
      }
      return b;
    };
    cam.position.set(mid.x, 30, mid.z);
    for (let i = 0; i < 4; i++) {
      // scale: height so the plan fills 92% of the width or of the strip, whichever is tighter
      const b = extent();
      const k = Math.max((b.x1 - b.x0) / 1.84, (b.y1 - b.y0) / (2 * (bottom - top) * 0.92));
      cam.position.y *= k;
      // centre: move the camera so the plan's middle lands on the strip's middle
      const b2 = extent(), visH = 2 * cam.position.y * Math.tan(THREE.MathUtils.degToRad(TOP.fov / 2));
      cam.position.x += ((b2.x0 + b2.x1) / 2 - want.x) * visH * cam.aspect / 2;
      cam.position.z -= ((b2.y0 + b2.y1) / 2 - want.y) * visH / 2;
    }
    TOP.pos.copy(cam.position);
  }
  new ResizeObserver(resize).observe(canvas);

  // Dollhouse: camera sits on a tilted orbit around the flat; azimuth turns a little per mode.
  function place(az, d) {
    camera.position.set(TARGET.x + Math.sin(az) * d * 0.5, TARGET.y + d * 0.87, TARGET.z + Math.cos(az) * d * 0.5);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
  }
  // Smallest distance at which every corner of the model is on screen (with room for the card below).
  function fitDistance() {
    if (!bounds) return 20;
    const corners = [];
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y])
      for (const z of [bounds.min.z, bounds.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const fits = d => {
      for (const az of [0.12, 0.45]) {           // check both ends of the swing
        place(az, d);
        for (const c of corners) {
          const v = c.clone().project(camera);
          if (Math.abs(v.x) > 0.96 || v.y > 0.78 || v.y < -0.42) return false;  // keep clear of header and card
        }
      }
      return true;
    };
    let lo = 2, hi = 200;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; fits(mid) ? hi = mid : lo = mid; }
    return hi;
  }

  // Eye level: slow pan across the living room at standing height, drifting a little.
  const look = new THREE.Vector3();
  function placeEye(t) {
    const yaw = EYE.aim + Math.sin((t / EYE.period) * Math.PI * 2) * EYE.pan;
    camera.position.set(EYE.at.x + Math.sin(t * 0.07) * 0.12,
                        EYE.at.y + Math.sin(t * 0.5) * 0.01,
                        EYE.at.z + Math.sin(t * 0.05) * 0.2);
    look.set(Math.cos(yaw), -0.2 + Math.sin(t * 0.21) * 0.03, Math.sin(yaw)).add(camera.position);
    camera.lookAt(look);
  }

  // ---------- walk mode ----------
  const colliders = [];
  const walk = { on: false, yaw: 0, pitch: -0.1, move: new THREE.Vector2(), keys: new Set() };
  const ray = new THREE.Raycaster();
  const stick = document.getElementById("walk-stick");
  const RADIUS = 0.22, SPEED = 1.3;  // body radius (m), walking speed (m/s)

  function setWalk(on) {
    if (on === walk.on) return;
    walk.on = on;
    if (on) {  // start from wherever the camera is looking now
      const d = new THREE.Vector3(); camera.getWorldDirection(d);
      walk.yaw = Math.atan2(d.z, d.x); walk.pitch = Math.max(-0.6, Math.min(0.6, Math.asin(d.y)));
      if (VIEW !== "eye") { camera.position.copy(EYE.at); walk.yaw = EYE.aim; walk.pitch = -0.1; }  // step in by the TV
    }
    walk.move.set(0, 0); walk.keys.clear(); stick.hidden = true;
  }
  // true if a body at `pos` moving along unit `dir` would hit something within `dist`
  const tmpO = new THREE.Vector3();
  function blocked(pos, dir, dist) {
    for (const h of [0.25, 0.9, 1.5]) {  // shins, waist, head
      ray.set(tmpO.set(pos.x, h, pos.z), dir); ray.far = dist + RADIUS;
      if (ray.intersectObjects(colliders, false).length) return true;
    }
    return false;
  }
  const stepDir = new THREE.Vector3();
  function stepWalk(dt) {
    let f = walk.move.y, r = walk.move.x;  // forward / right, -1..1
    const k = walk.keys;
    if (k.has("w") || k.has("arrowup")) f = 1;
    if (k.has("s") || k.has("arrowdown")) f = -1;
    if (k.has("d")) r = 1;
    if (k.has("a")) r = -1;
    if (k.has("arrowleft")) walk.yaw -= 1.8 * dt;
    if (k.has("arrowright")) walk.yaw += 1.8 * dt;
    const cy = Math.cos(walk.yaw), sy = Math.sin(walk.yaw);
    const dx = (cy * f - sy * r) * SPEED * dt, dz = (sy * f + cy * r) * SPEED * dt;
    // move along x and z separately so you slide along walls instead of sticking to them
    for (const [ax, d] of [["x", dx], ["z", dz]]) {
      if (Math.abs(d) < 1e-5) continue;
      stepDir.set(ax === "x" ? Math.sign(d) : 0, 0, ax === "z" ? Math.sign(d) : 0);
      if (!blocked(camera.position, stepDir, Math.abs(d))) camera.position[ax] += d;
    }
    camera.position.y = EYE.at.y;
    look.set(Math.cos(walk.yaw) * Math.cos(walk.pitch), Math.sin(walk.pitch), Math.sin(walk.yaw) * Math.cos(walk.pitch))
      .add(camera.position);
    camera.lookAt(look);
  }

  // touches: the first one on the left half drives the joystick, any other finger looks around
  const touches = new Map();  // id -> { kind: "stick" | "look", x0, y0, x, y }
  const STICK_R = 50;  // px of thumb travel for full speed
  canvas.addEventListener("pointerdown", e => {
    if (!walk.on) return;
    canvas.setPointerCapture(e.pointerId);
    const stickFree = ![...touches.values()].some(t => t.kind === "stick");
    const kind = e.pointerType === "touch" && stickFree && e.clientX < innerWidth / 2 ? "stick" : "look";
    touches.set(e.pointerId, { kind, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY });
    if (kind === "stick") {
      stick.hidden = false;
      stick.style.left = e.clientX + "px"; stick.style.top = e.clientY + "px";
      stick.firstElementChild.style.transform = "";
    }
  });
  canvas.addEventListener("pointermove", e => {
    const t = touches.get(e.pointerId);
    if (!t || !walk.on) return;
    if (t.kind === "look") {
      walk.yaw += (e.clientX - t.x) * 0.006;
      walk.pitch = Math.max(-0.9, Math.min(0.9, walk.pitch - (e.clientY - t.y) * 0.006));
    } else {
      let vx = e.clientX - t.x0, vy = e.clientY - t.y0;
      const len = Math.hypot(vx, vy);
      if (len > STICK_R) { vx *= STICK_R / len; vy *= STICK_R / len; }
      walk.move.set(vx / STICK_R, -vy / STICK_R);
      stick.firstElementChild.style.transform = `translate(${vx}px, ${vy}px)`;
    }
    t.x = e.clientX; t.y = e.clientY;
  });
  const lift = e => {
    const t = touches.get(e.pointerId);
    touches.delete(e.pointerId);
    if (t?.kind === "stick") { walk.move.set(0, 0); stick.hidden = true; }
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  addEventListener("keydown", e => { if (walk.on) walk.keys.add(e.key.toLowerCase()); });
  addEventListener("keyup", e => walk.keys.delete(e.key.toLowerCase()));

  // Drop resolution if the phone can't keep ~45 fps.
  let frames = 0, slowSum = 0, last = performance.now();
  function adapt() {
    const now = performance.now(), dt = now - last;
    last = now;
    if (dt > 200) return;  // tab was hidden or paused; ignore the gap
    slowSum += dt; frames++;
    if (frames < 90) return;
    if (slowSum / frames > 22 && dpr > 1) {
      dpr = Math.max(1, dpr - 0.25);
      renderer.setPixelRatio(dpr);
      resize();
    }
    frames = 0; slowSum = 0;
  }

  // overview blend: 0 = live view (eye or dollhouse), 1 = floor plan; eased over ~1.2 s
  let ovWant = 0, ov = 0, ovLastT = 0;
  if (new URLSearchParams(location.search).get("plan") === "1") ovWant = ov = 1;  // open straight in floor plan (testing)
  const livePos = new THREE.Vector3(), liveQuat = new THREE.Quaternion();
  const ease = x => x * x * (3 - 2 * x);

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    if (paused || document.hidden) return;
    adapt();
    const t = clock.getElapsedTime(), k = 0.08;
    for (const b of Object.values(bulbs)) {
      if (b.scene) b.want.setHSL((t * 0.08 + b.mesh.position.x * 0.05) % 1, 0.8, 0.6);
      b.color.lerp(b.want, k);
      b.power += (b.wantPower - b.power) * k;
      b.light.color.copy(b.color);
      b.light.intensity = b.power * 14;
      b.mesh.material.emissive.copy(b.color);
      b.mesh.material.emissiveIntensity = b.power * 4;
    }
    // bounce + city glow: sum the light sources into the fill (dark when everything is off)
    const city = (VIEW === "eye" || walk.on ? 0.035 : 0.06) + 0.07 * blind.open;
    fillSky.copy(CITY).multiplyScalar(city);
    for (const b of Object.values(bulbs)) fillSky.add(tmpC.copy(b.color).multiplyScalar(b.power * 0.42));
    if (tv) fillSky.add(tmpC.copy(TV_GLOW).multiplyScalar(tv.power * 0.12));
    fill.color.copy(fillSky);
    fill.groundColor.copy(fillGround.copy(fillSky).multiplyScalar(0.35));
    scene.environmentIntensity = 0.02 + Math.min(0.1, (fillSky.r + fillSky.g + fillSky.b) * 0.05);
    if (tv) {
      tv.power += (tv.want - tv.power) * k;
      tv.light.intensity = tv.power * 2.5 * (0.85 + 0.15 * Math.sin(t * 3.1) * Math.sin(t * 1.7));
      tv.mesh.material.emissive.setRGB(0.55, 0.65, 0.95);
      tv.mesh.material.emissiveIntensity = tv.power * 1.4;
    }
    const dt = Math.min(0.1, t - ovLastT); ovLastT = t;
    if (blind.open !== blind.want) {  // turn the slats over ~0.8 s
      blind.open = blind.want > blind.open ? Math.min(blind.want, blind.open + dt * 1.25) : Math.max(blind.want, blind.open - dt * 1.25);
      for (const b of blinds) placeSlats(b);
    }
    ov = Math.max(0, Math.min(1, ov + Math.sign(ovWant - ov) * dt / 1.2));
    if (walk.on) {
      camera.fov = VIEW === "eye" ? 88 : 70;
      stepWalk(dt);
    } else if (VIEW === "eye") {
      camera.fov = 88;
      placeEye(t);
    } else {
      camera.fov = 32;
      // slow drift, plus a small turn per mode so swiping feels like moving around the flat
      turnNow += (turn - turnNow) * 0.05;
      const swing = Math.max(0, Math.min(1, turnNow / 4));  // 0..1 across the first five modes
      const az = 0.12 + swing * 0.3 + Math.sin(t * 0.12) * 0.02;
      place(az, camera.userData.dist || 20);
    }
    if (ov > 0) {
      // fly from wherever the live camera is up to the floor-plan pose; cut the ceiling off right away
      const e = ease(ov);
      livePos.copy(camera.position); liveQuat.copy(camera.quaternion);
      camera.position.lerpVectors(livePos, TOP.pos, e);
      camera.quaternion.slerpQuaternions(liveQuat, TOP.quat, e);
      camera.fov += (TOP.fov - camera.fov) * e;
      camera.clearViewOffset();
      clip.constant = LIVE_CLIP + (CUT_H - LIVE_CLIP) * Math.min(1, ov * 6);
    } else if (walk.on) {
      camera.clearViewOffset();
      clip.constant = 2.6;  // keep the ceiling, even on a big screen
    } else {
      setLiveOffset();
      clip.constant = LIVE_CLIP;
    }
    outside.visible = showOutside && (VIEW === "eye" || walk.on) && ov < 0.02;  // from above it would just clutter the dollhouse
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  });
}

// No model yet (fresh install): tell the app so it can offer to make one, instead of showing an error.
fetch("assets/apartment.glb", { method: "HEAD", cache: "no-store" }).then(r => {
  if (!r.ok) { dispatchEvent(new Event("scene3d-missing")); return; }
  try { start(); } catch (e) {
    console.error("WebGL unavailable", e);
    dispatchEvent(new Event("scene3d-failed"));
  }
}, () => dispatchEvent(new Event("scene3d-missing")));
