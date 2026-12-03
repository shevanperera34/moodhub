"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
let cfg = null;
let scenes = [];
let activeMode = null;
// What the plan shows: last known light per bulb, TV on/off, and who answered the last status check.
const house = { lights: {}, tv: null, online: {}, caption: "Pick a mode" };

// ---------- helpers ----------
// Set in config.js; "" means the API is on the same server as this page.
const API = (window.MOODHUB_API || "").replace(/\/$/, "");

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = data.detail || res.statusText;
    if (Array.isArray(msg)) msg = msg.map(d => `${d.loc.slice(1).join(".")}: ${d.msg}`).join("\n");
    throw new Error(msg);
  }
  return data;
}

let toastTimer;
function toast(msg, bad = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("bad", bad);
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), bad ? 5000 : 2500);
}

function tempToHex(k) {
  const t = (k - 2200) / (6500 - 2200);
  const a = [255, 180, 107], b = [223, 232, 255];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("");
}
// Preview colour for WiZ scenes that have one clear tone (others show as generic purple).
const SCENE_GLOW = { "Christmas": "#e0312b", "Candlelight": "#ff9a3c", "Fireplace": "#ff6a1f", "Cozy": "#ff8c3a",
  "Warm white": "#ffc98a", "Golden white": "#ffd27a", "Sunset": "#ff7a45", "Halloween": "#ff7a00" };
function glow(light) {
  if (light.kind === "color") return light.color;
  if (light.kind === "white") return tempToHex(light.temp);
  if (light.kind === "scene") return SCENE_GLOW[light.scene] || "#b08cff";
  return "#555";
}
// A mode can set each bulb separately (per_bulb); bulbs it doesn't list use mode.light.
const lightFor = (m, name) => (m.per_bulb && m.per_bulb[name]) || m.light;
const isSplit = m => !!m.per_bulb && Object.keys(m.per_bulb).length > 0;
const appName = pkg => ({ "com.netflix.ninja": "Netflix", "com.disney.disneyplus": "Disney+",
  "ca.bellmedia.cravetv": "Crave", "com.amazon.avod": "Prime Video", "com.spotify.tv.android": "Spotify",
  "com.amazon.firetv.youtube": "YouTube", "org.smarttube.stable": "SmartTube" })[pkg] || pkg;
// Card colours: first two bulbs' lights for split modes, else the shared light.
function modeGlows(m) {
  if (!isSplit(m)) return [glow(m.light), glow(m.light)];
  const ls = (cfg.bulbs.length ? cfg.bulbs : [{ name: "" }]).map(b => glow(lightFor(m, b.name)));
  return [ls[0], ls[1] || ls[0]];
}
function describe(m) {
  const l = m.light;
  const light = isSplit(m) ? "Each light" : l.kind === "off" ? "Lights off"
    : l.kind === "scene" ? `${l.scene} scene` : `${l.brightness}%`;
  const tv = { play: m.tv.url ? "▶ YouTube" : "TV on", app: m.tv.app ? `▶ ${appName(m.tv.app)}` : "TV on",
    stop: "YouTube off", sleep: "TV off", none: "" }[m.tv.action];
  return [light, tv].filter(Boolean).join(" · ");
}
const getPath = (o, p) => p.split(".").reduce((a, k) => a[k], o);
function setPath(o, p, v) {
  const ks = p.split("."); const last = ks.pop();
  ks.reduce((a, k) => a[k], o)[last] = v;
}

// ---------- house map ----------
function renderHouse() {
  const bulbs = (cfg?.bulbs || []).map(b => ({
    name: b.name, spot: b.spot, online: house.online[b.name] ?? true, light: house.lights[b.name] ?? null,
  }));
  House.show({ bulbs, tv: house.tv }, glow);
  $("#house-caption").textContent = house.caption;
}
// Record what a mode (or a remote change) did, using the server's per-device results.
function recordLights(results, light) {
  for (const l of results) if (l.ok) house.lights[l.name] = light;
}
function recordTv(tv, ok) {
  if (!ok) return;
  if (tv.action === "play" || tv.action === "app") house.tv = "on";
  else if (tv.action === "sleep") house.tv = "off";
}

// ---------- tabs ----------
$$("nav button").forEach(b => b.addEventListener("click", () => {
  $$("nav button").forEach(x => x.classList.toggle("on", x === b));
  $$(".tab").forEach(t => t.classList.toggle("active", t.id === "tab-" + b.dataset.tab));
  if (b.dataset.tab === "setup") renderSetup();
  setImmersive(b.dataset.tab === "modes");
  if (b.dataset.tab === "remote") { renderRemoteBulbs(); loadVol(); loadAc(); }
}));

// ---------- modes: swipe pager over the 3D view ----------
let pageIndex = 0;
let panelOpen = false;
let walking = false, walkHintTimer;  // walk mode, see setWalk

function setImmersive(on) {
  document.body.classList.toggle("immersive", on);
  $("#panel-toggle").hidden = !on || document.body.classList.contains("nomodel");
  if (!on && walking) setWalk(false);
  window.Scene3D?.pause(!on);
}

// Walk mode: your fingers move you through the 3D flat; the mode pager steps aside until you tap Done.
function setWalk(on) {
  walking = on;
  $("#stage").classList.toggle("walking", on);
  $("#walk-toggle").textContent = on ? "✓ Done" : "🚶 Walk";
  window.Scene3D?.setWalk(on);
  $("#walk-hint").hidden = !on;
  clearTimeout(walkHintTimer);
  if (on) walkHintTimer = setTimeout(() => $("#walk-hint").hidden = true, 3500);
}
$("#walk-toggle").addEventListener("click", () => setWalk(!walking));

// Blinds (3D preview only; the real ones are manual). Remembered on this device.
let blindsOpen = false;
try { blindsOpen = localStorage.getItem("moodhub.blinds") === "open"; } catch {}
function setBlinds(open) {
  blindsOpen = open;
  $("#blinds-toggle").textContent = open ? "🪟 Close blinds" : "🪟 Open blinds";
  window.Scene3D?.setBlinds(open);
  try { localStorage.setItem("moodhub.blinds", open ? "open" : "closed"); } catch {}
}
$("#blinds-toggle").addEventListener("click", () => setBlinds(!blindsOpen));

// Panel: with 3D, the camera flies up to a top-down floor plan and the modes slide up as a sheet;
// without 3D, the panel is the full-screen 2D floor plan + modes.
function setPanel(open) {
  if (open && walking) setWalk(false);
  panelOpen = open;
  $("#panel").classList.toggle("open", open);
  $("#stage").classList.toggle("overview", open);
  $("#panel-toggle").textContent = open ? "Room view ▴" : "Panel ▾";
  $("#panel-toggle").setAttribute("aria-expanded", open);
  window.Scene3D?.setOverview(open);
}
$("#panel-toggle").addEventListener("click", () => setPanel(!panelOpen));

// Show what the bulbs are actually set to (after a Remote change) on the 3D model.
function previewLights() {
  if (!window.Scene3D) return;
  Scene3D.setBulbs(cfg.bulbs);
  const lights = {};
  for (const b of cfg.bulbs) lights[b.name] = house.lights[b.name] || { kind: "off" };
  Scene3D.show({ lights, tv: null });
}

// Show a mode on the 3D model (preview only; Start sends it to the devices).
function previewMode(m) {
  if (!window.Scene3D || !m) return;
  Scene3D.setBulbs(cfg.bulbs);
  const lights = {};
  for (const b of cfg.bulbs) lights[b.name] = lightFor(m, b.name);
  const a = m.tv.action;
  Scene3D.show({ lights, tv: a === "play" || a === "app" ? true : a === "sleep" || a === "stop" ? false : null });
  Scene3D.setTurn(pageIndex);
}

function renderPager() {
  const pager = $("#pager"), dots = $("#pager-dots");
  pager.innerHTML = ""; dots.innerHTML = "";
  if (!cfg.modes.length) {  // fresh install: point to Setup instead of an empty pager
    const s = document.createElement("div");
    s.className = "slide";
    s.innerHTML = `<div class="slide-info empty-slide"><div class="e">✨</div><div class="n">No moods yet</div><button class="go">Create one</button><div class="s">Add your lights and TV in Setup, then make your first mood.</div></div>`;
    $(".go", s).addEventListener("click", () => $('nav button[data-tab="setup"]').click());
    pager.appendChild(s);
    return;
  }
  for (const m of cfg.modes) {
    const s = document.createElement("div");
    s.className = "slide";
    s.innerHTML = `<div class="slide-info"><div class="e"></div><div class="n"></div><button class="go"></button><div class="s"></div></div>`;
    $(".slide-info", s).style.setProperty("--glow", modeGlows(m)[0]);
    $(".e", s).textContent = m.emoji;
    $(".n", s).textContent = m.name;
    $(".s", s).textContent = describe(m);
    const go = $(".go", s);
    go.textContent = m.id === activeMode ? "On now" : "Start";
    go.classList.toggle("on", m.id === activeMode);
    go.addEventListener("click", () => activate(m, go));
    pager.appendChild(s);
    dots.appendChild(document.createElement("i"));
  }
  pageIndex = Math.min(pageIndex, Math.max(cfg.modes.length - 1, 0));
  pager.scrollLeft = pageIndex * pager.clientWidth;
  markDot();
}
function markDot() { $$("#pager-dots i").forEach((d, i) => d.classList.toggle("on", i === pageIndex)); }
function goToPage(i, smooth = true) {
  const pager = $("#pager");
  pager.scrollTo({ left: i * pager.clientWidth, behavior: smooth ? "smooth" : "instant" });
}

let pagerTimer;
$("#pager").addEventListener("scroll", () => {
  clearTimeout(pagerTimer);
  pagerTimer = setTimeout(() => {
    const p = $("#pager"), i = Math.round(p.scrollLeft / p.clientWidth);
    if (i === pageIndex) return;
    pageIndex = i; markDot(); previewMode(cfg.modes[i]);
  }, 90);
});
addEventListener("keydown", e => {
  if (!document.body.classList.contains("immersive") || panelOpen || walking || !cfg) return;
  if (e.key === "ArrowRight") goToPage(Math.min(pageIndex + 1, cfg.modes.length - 1));
  if (e.key === "ArrowLeft") goToPage(Math.max(pageIndex - 1, 0));
});
addEventListener("resize", () => goToPage(pageIndex, false));
addEventListener("scene3d-ready", () => {
  document.body.classList.add("has3d");
  $("#walk-toggle").hidden = false;
  $("#blinds-toggle").hidden = false;
  setBlinds(blindsOpen);
  Scene3D.setOverview(panelOpen);  // panel may have been opened before the model finished loading
  setImmersive(document.body.classList.contains("immersive"));
  previewMode(cfg?.modes[pageIndex]);
});
addEventListener("scene3d-failed", () => { $("#stage").classList.add("flat"); setPanel(true); });
// No 3D model yet (fresh install): offer to make one instead of the floor plan.
addEventListener("scene3d-missing", () => {
  document.body.classList.add("nomodel");
  $("#stage").classList.add("flat");
  $("#preview-cta").hidden = false;
  $("#panel-toggle").hidden = true;
});
// "How to use" video: shown only when config.js sets MOODHUB_GUIDE (a YouTube link or ID).
const guideId = (() => {
  const g = (window.MOODHUB_GUIDE || "").trim();
  const m = g.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/);
  return m ? m[1] : /^[\w-]{11}$/.test(g) ? g : "";
})();
const guideSheet = $("#guide-sheet");
function closeGuide() { guideSheet.hidden = true; $(".guide-frame").innerHTML = ""; }  // stops playback
$$("[data-guide]").forEach(b => {
  b.hidden = !guideId;
  b.addEventListener("click", () => {
    if (!previewSheet.hidden) previewSheet.hidden = true;
    const f = document.createElement("iframe");
    f.src = `https://www.youtube-nocookie.com/embed/${guideId}?autoplay=1&rel=0&playsinline=1`;
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"; f.allowFullscreen = true;
    f.title = "How MoodHub works";
    $(".guide-frame").replaceChildren(f);
    guideSheet.hidden = false;
  });
});
$("#guide-close").addEventListener("click", closeGuide);
guideSheet.addEventListener("click", e => { if (e.target === guideSheet) closeGuide(); });
addEventListener("keydown", e => { if (e.key === "Escape" && !guideSheet.hidden) closeGuide(); });
const previewSheet = $("#preview-sheet");
$("#preview-open").addEventListener("click", () => { previewSheet.hidden = false; $("#preview-close").focus(); });
$("#preview-close").addEventListener("click", () => { previewSheet.hidden = true; $("#preview-open").focus(); });
previewSheet.addEventListener("click", e => { if (e.target === previewSheet) previewSheet.hidden = true; });
addEventListener("keydown", e => { if (e.key === "Escape" && !previewSheet.hidden) previewSheet.hidden = true; });
$("#preview-copy").addEventListener("click", async () => {
  const text = $("#preview-prompt").textContent;
  try { await navigator.clipboard.writeText(text); toast("Copied. Paste it to Claude."); }
  catch {  // clipboard blocked (plain http on some phones): select the text so it can be copied by hand
    const r = document.createRange(); r.selectNodeContents($("#preview-prompt"));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    toast("Press and hold to copy the highlighted text.");
  }
});

// ---------- modes ----------
function renderModes() {
  renderPager();
  const g = $("#mode-grid");
  g.innerHTML = "";
  if (!cfg.modes.length) { g.innerHTML = '<p class="empty">No modes yet. Add some in Setup.</p>'; return; }
  for (const m of cfg.modes) {
    const b = document.createElement("button");
    b.className = "mode" + (m.id === activeMode ? " active" : "");
    const [g1, g2] = modeGlows(m);
    b.style.setProperty("--glow", g1); b.style.setProperty("--glow2", g2);
    b.innerHTML = `<div class="e"></div><div><div class="n"></div><div class="s"></div></div>`;
    $(".e", b).textContent = m.emoji;
    $(".n", b).textContent = m.name;
    $(".s", b).textContent = describe(m);
    b.addEventListener("click", () => activate(m, b));
    g.appendChild(b);
  }
}

async function activate(m, btn) {
  btn.classList.add("busy");
  try {
    const r = await api(`/api/modes/${m.id}/activate`, { method: "POST" });
    activeMode = m.id;
    for (const l of r.lights) if (l.ok) house.lights[l.name] = lightFor(m, l.name);
    recordTv(m.tv, r.tv.ok);
    house.caption = `${m.emoji} ${m.name}`; renderHouse();
    const badBulbs = r.lights.filter(l => !l.ok).map(l => l.name);
    const problems = [];
    if (!cfg.bulbs.length) problems.push("No bulbs set up yet");
    if (badBulbs.length) problems.push(`No answer: ${badBulbs.join(", ")}`);
    if (!r.tv.ok) problems.push(`TV: ${r.tv.message}`);
    if (r.ac && !r.ac.ok) problems.push(`AC: ${r.ac.message}`);
    problems.length ? toast(`${m.emoji} ${m.name}\n` + problems.join("\n"), true) : toast(`${m.emoji} ${m.name} on`);
  } catch (e) { toast(e.message, true); }
  btn.classList.remove("busy");
  renderModes(); previewMode(m);
}

// ---------- remote ----------
let remoteKind = "color";
function showRemoteKind() {
  $$("#light-kind button").forEach(b => b.classList.toggle("on", b.dataset.kind === remoteKind));
  $$("#tab-remote [data-show]").forEach(r => r.hidden = r.dataset.show !== remoteKind);
}
$$("#light-kind button").forEach(b => b.addEventListener("click", () => { remoteKind = b.dataset.kind; showRemoteKind(); }));

// Which bulbs the Remote controls: empty set = all of them.
const remoteTargets = new Set();
function renderRemoteBulbs() {
  const box = $("#r-bulbs");
  box.innerHTML = "";
  for (const n of [...remoteTargets]) if (!cfg.bulbs.some(b => b.name === n)) remoteTargets.delete(n);
  const chip = (label, on, color, onClick) => {
    const c = document.createElement("button");
    c.innerHTML = "<i></i><span></span>";
    $("span", c).textContent = label;
    c.classList.toggle("on", on);
    if (color) c.style.setProperty("--glow", color); else $("i", c).remove();
    c.addEventListener("click", onClick);
    box.appendChild(c);
  };
  chip("All lights", remoteTargets.size === 0, null, () => { remoteTargets.clear(); renderRemoteBulbs(); });
  for (const b of cfg.bulbs) {
    const l = house.lights[b.name];
    chip(b.name, remoteTargets.has(b.name), l && l.kind !== "off" ? glow(l) : "#3a3548", () => {
      remoteTargets.has(b.name) ? remoteTargets.delete(b.name) : remoteTargets.add(b.name);
      if (remoteTargets.size === cfg.bulbs.length) remoteTargets.clear();
      if (remoteTargets.size === 1) loadRemoteFrom(house.lights[b.name]);
      renderRemoteBulbs();
    });
  }
}
// Pick up a bulb's last known setting so tweaking one light starts from where it is.
function loadRemoteFrom(l) {
  if (!l || l.kind === "off") return;
  remoteKind = l.kind;
  if (l.color) $("#r-color").value = l.color;
  if (l.temp) $("#r-temp").value = l.temp;
  if (l.scene) $("#r-scene").value = l.scene;
  if (l.brightness) $("#r-bright").value = l.brightness;
  showRemoteKind();
}

async function sendLight(light) {
  try {
    const bulbs = remoteTargets.size ? [...remoteTargets] : null;
    const r = await api("/api/lights", { method: "POST", body: { light, bulbs } });
    activeMode = null; renderModes();
    recordLights(r.lights, light); house.caption = "Custom lights"; renderHouse(); renderRemoteBulbs();
    previewLights();
    const bad = r.lights.filter(l => !l.ok).map(l => l.name);
    if (!r.lights.length) toast("No bulbs set up yet", true);
    else bad.length ? toast(`No answer: ${bad.join(", ")}`, true) : toast("Lights set");
  } catch (e) { toast(e.message, true); }
}
$("#r-apply").addEventListener("click", () => sendLight({
  kind: remoteKind, color: $("#r-color").value, temp: +$("#r-temp").value,
  scene: $("#r-scene").value, speed: 100, brightness: +$("#r-bright").value,
}));
$("#r-off").addEventListener("click", () => sendLight({ kind: "off" }));

$("#r-play").addEventListener("click", async () => {
  const url = $("#r-url").value.trim();
  if (!url) return toast("Paste a YouTube link first", true);
  toast("Sending to TV…");
  try { await api("/api/tv/play", { method: "POST", body: { url } }); toast("Playing on TV"); }
  catch (e) { toast(e.message, true); }
});
// Volume: taps made while a request is in flight are added up and sent as one step afterwards,
// so nothing queues on the TV and the volume stops when you stop tapping.
let volPending = 0, volBusy = false, volLevel = null;
function showVol() { $("#vol-level").textContent = volLevel == null ? "–" : volLevel + (volPending ? (volPending > 0 ? " ↑" : " ↓") : ""); }
async function volFlush() {
  if (volBusy || !volPending) return;
  const delta = volPending; volPending = 0; volBusy = true;
  try { const r = await api("/api/tv/volume/step", { method: "POST", body: { delta } }); if (r.level != null) volLevel = r.level; }
  catch (e) { toast(e.message, true); }
  volBusy = false; showVol(); volFlush();
}
function volTap(step) { volPending = Math.max(-50, Math.min(50, volPending + step)); showVol(); volFlush(); }
$("#vol-up").addEventListener("click", () => volTap(2));
$("#vol-down").addEventListener("click", () => volTap(-2));
$("#vol-mute").addEventListener("click", async () => {
  try { await api("/api/tv/key", { method: "POST", body: { key: "mute" } }); toast("Mute toggled"); }
  catch (e) { toast(e.message, true); }
});
async function loadVol() {
  try { volLevel = (await api("/api/tv/volume")).level; } catch { volLevel = null; }
  showVol();
}

$$("[data-key]").forEach(b => b.addEventListener("click", async () => {
  try { await api("/api/tv/key", { method: "POST", body: { key: b.dataset.key } }); }
  catch (e) { toast(e.message, true); }
}));

// ---------- AC ----------
const AC_DEFAULT = { action: "none", mode: "cool", target: 22, fan: "auto" };
let ac = null;  // last state from /api/ac
function renderAc() {
  $("#ac-card").hidden = !ac?.paired;
  if (!ac?.paired) return;
  $("#ac-target").textContent = ac.power ? `${ac.target}°` : "Off";
  $("#ac-label").textContent = ac.power ? "Set to" : "AC";
  $("#ac-room").textContent = ac.indoor != null ? `· room ${ac.indoor}°` : "";
  $("#ac-power").textContent = ac.power ? "⏻ Turn off" : "⏻ Turn on";
  $("#ac-power").classList.toggle("on", ac.power);
  $$("[data-acmode]").forEach(b => b.classList.toggle("on", ac.power && b.dataset.acmode === ac.mode));
  $$("[data-acfan]").forEach(b => b.classList.toggle("on", ac.power && b.dataset.acfan === ac.fan));
}
async function loadAc() {
  try { ac = await api("/api/ac"); } catch { ac = ac && { ...ac }; }
  renderAc();
}
// Temperature taps made while a change is on its way are merged into one, like the TV volume.
let acWant = null, acBusy = false;
async function acSend(change) {
  try { ac = await api("/api/ac", { method: "POST", body: change }); }
  catch (e) { toast(e.message, true); }
  renderAc();
}
async function acTemp(delta) {
  if (!ac?.paired) return;
  acWant = Math.max(ac.min, Math.min(ac.max, (acWant ?? ac.target) + delta));
  $("#ac-target").textContent = `${acWant}°`;
  if (acBusy) return;
  acBusy = true;
  let sent;
  while (acWant !== sent) { sent = acWant; await acSend({ power: true, target: sent }); }
  acBusy = false; acWant = null;
}
$("#ac-up").addEventListener("click", () => acTemp(1));
$("#ac-down").addEventListener("click", () => acTemp(-1));
$("#ac-power").addEventListener("click", () => acSend({ power: !ac?.power }));
$$("[data-acmode]").forEach(b => b.addEventListener("click", () => acSend({ power: true, mode: b.dataset.acmode })));
$$("[data-acfan]").forEach(b => b.addEventListener("click", () => acSend({ power: true, fan: b.dataset.acfan })));

// ---------- setup ----------
function renderSetup() {
  // bulbs
  const bl = $("#bulb-list");
  bl.innerHTML = cfg.bulbs.length ? "" : '<p class="empty">No bulbs yet. Tap “Find bulbs” when on home WiFi.</p>';
  cfg.bulbs.forEach((b, i) => {
    const row = document.createElement("div");
    row.className = "bulb";
    row.innerHTML = `<input placeholder="Name"><input placeholder="IP" inputmode="decimal"><select></select><button class="x">✕</button>`;
    const [n, ip] = $$("input", row);
    n.value = b.name; ip.value = b.ip;
    const room = spotSelect($("select", row), b.spot || "");
    room.addEventListener("input", () => b.spot = room.value);
    let oldName = b.name;
    n.addEventListener("input", () => b.name = n.value);
    n.addEventListener("change", () => {  // carry this bulb's per-mode lights over to its new name
      for (const m of cfg.modes) if (m.per_bulb && oldName in m.per_bulb) {
        m.per_bulb[b.name] = m.per_bulb[oldName]; delete m.per_bulb[oldName];
      }
      oldName = b.name;
    });
    ip.addEventListener("input", () => b.ip = ip.value.trim());
    $(".x", row).addEventListener("click", () => {
      cfg.bulbs.splice(i, 1);
      for (const m of cfg.modes) if (m.per_bulb) delete m.per_bulb[b.name];
      renderSetup();
    });
    bl.appendChild(row);
  });

  // tv
  $("#s-tv-ip").value = cfg.tv.ip;
  $("#s-tv-pkg").value = cfg.tv.youtube_package;
  $("#s-tv-adb").value = cfg.tv.adb_path;

  // modes
  const me = $("#mode-editors");
  me.innerHTML = "";
  cfg.modes.forEach((m, i) => me.appendChild(modeEditor(m, i)));
}

// Editor for one light object (kind, colour, warmth, scene, brightness); edits it in place.
function lightEditor(light, title, onChange) {
  const el = $("#tpl-light-ed").content.firstElementChild.cloneNode(true);
  const name = $(".light-name", el);
  if (title) name.textContent = title; else name.remove();
  const sceneSel = $('[data-l="scene"]', el);
  scenes.forEach(s => sceneSel.add(new Option(s, s)));
  const refresh = () => {
    name.style.setProperty("--glow", glow(light));
    $$("[data-when]", el).forEach(r => r.hidden = !r.dataset.when.split(" ").includes(light.kind));
  };
  $$("[data-l]", el).forEach(inp => {
    const k = inp.dataset.l;
    inp.value = light[k] ?? "";
    inp.addEventListener("input", () => {
      light[k] = inp.type === "range" ? +inp.value : inp.value;
      refresh(); onChange();
    });
  });
  refresh();
  return el;
}

function modeEditor(m, i) {
  const el = $("#tpl-mode-editor").content.firstElementChild.cloneNode(true);
  m.per_bulb = m.per_bulb || {};
  m.ac = { ...AC_DEFAULT, ...m.ac };
  const renderLights = () => {
    const box = $(".light-eds", el);
    box.innerHTML = "";
    const split = isSplit(m);
    $$("[data-split]", el).forEach(b => b.classList.toggle("on", (b.dataset.split === "each") === split));
    if (!split) return box.appendChild(lightEditor(m.light, "", refresh));
    for (const b of cfg.bulbs) {
      if (!m.per_bulb[b.name]) m.per_bulb[b.name] = structuredClone(m.light);
      box.appendChild(lightEditor(m.per_bulb[b.name], b.name, refresh));
    }
  };
  $$("[data-split]", el).forEach(btn => btn.addEventListener("click", () => {
    if (btn.dataset.split === "each") {
      if (!cfg.bulbs.length) return toast("Add bulbs first", true);
      for (const b of cfg.bulbs) m.per_bulb[b.name] = m.per_bulb[b.name] || structuredClone(m.light);
    } else {
      m.per_bulb = {};
    }
    renderLights(); refresh();
  }));
  const refresh = () => {
    $(".t", el).textContent = `${m.emoji} ${m.name}`;
    const [g1, g2] = modeGlows(m);
    $(".sw", el).style.setProperty("--glow", g1); $(".sw", el).style.setProperty("--glow2", g2);
    $$("[data-tv]", el).forEach(r => r.hidden = !r.dataset.tv.split(" ").includes(m.tv.action));
    $$("[data-ac]", el).forEach(r => r.hidden = r.dataset.ac !== m.ac.action);
  };
  $$("[data-f]", el).forEach(inp => {
    const p = inp.dataset.f;
    const v = getPath(m, p);
    inp.value = v ?? "";
    if (p === "tv.app" && v && ![...inp.options].some(o => o.value === v)) inp.add(new Option(v, v));
    inp.addEventListener("input", () => {
      let val = inp.value;
      if (inp.type === "range" || p === "ac.target") val = +val;
      if (p === "tv.volume") val = val === "" ? null : Math.max(0, Math.min(100, +val));
      setPath(m, p, val);
      refresh();
    });
  });
  renderLights();
  $('[data-act="del"]', el).addEventListener("click", () => {
    if (confirm(`Delete “${m.name}”?`)) { cfg.modes.splice(i, 1); renderSetup(); renderModes(); }
  });
  refresh();
  return el;
}

// Rooms a bulb can sit in (matches SPOTS in moodhub/config.py); "" = the original lamps, placed by name.
const SPOT_NAMES = { "": "Room…", living: "Living room", office: "Office", dining: "Dining", kitchen: "Kitchen", entry: "Entry" };
function spotSelect(sel, value) {
  for (const [k, label] of Object.entries(SPOT_NAMES)) sel.add(new Option(label, k));
  sel.value = value;
  return sel;
}

$("#s-add-bulb").addEventListener("click", () => {
  cfg.bulbs.push({ name: `Bulb ${cfg.bulbs.length + 1}`, ip: "", mac: "", spot: "" });
  renderSetup();
});

// Find bulbs -> Blink to see which one it is -> name it, pick its room -> Add (saved straight away).
$("#s-discover").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget, f = $("#found");
  btn.disabled = true; btn.textContent = "Searching…";
  try {
    const { found } = await api("/api/lights/discover", { method: "POST" });
    cfg = await api("/api/config");  // discovery may have fixed a moved bulb's IP
    renderSetup();
    const fresh = found.filter(b => !b.added_as);
    f.innerHTML = !found.length
      ? '<p class="empty">None found. Check: same WiFi, “Allow local communication” on in the WiZ app.</p>'
      : fresh.length ? "" : `<p class="empty">No new bulbs. Already added: ${found.map(b => b.added_as).join(", ")}.</p>`;
    for (const b of fresh) {
      const row = document.createElement("div");
      row.className = "found";
      row.innerHTML = `<div class="found-id"><b>New bulb</b><span></span></div>
        <div class="found-add"><input placeholder="Name it, e.g. Kitchen"><select></select>
        <button class="blink">💡 Blink</button><button class="add">Add</button></div>`;
      $("span", row).textContent = b.ip;
      const name = $("input", row), room = spotSelect($("select", row), "");
      $(".blink", row).addEventListener("click", async (e) => {
        e.currentTarget.disabled = true;
        try { await api("/api/lights/identify", { method: "POST", body: { ip: b.ip } }); }
        catch (err) { toast(err.message, true); }
        e.currentTarget.disabled = false;
      });
      $(".add", row).addEventListener("click", async () => {
        const n = name.value.trim();
        if (!n) return toast("Give the bulb a name", true), name.focus();
        if (cfg.bulbs.some(x => x.name === n)) return toast("That name is taken", true);
        if (!room.value) return toast("Pick the room it's in", true);
        cfg.bulbs.push({ name: n, ip: b.ip, mac: b.mac, spot: room.value });
        try {
          await save();
          renderSetup(); renderRemoteBulbs();
          row.innerHTML = `<p class="empty">✓ Added “${n.replace(/[<&]/g, "")}”. Set its colour per mode below, or from the Remote.</p>`;
        } catch (e) { cfg.bulbs.pop(); toast(e.message, true); }
      });
      f.appendChild(row);
    }
  } catch (e) { toast(e.message, true); }
  btn.disabled = false; btn.textContent = "🔍 Find bulbs";
});

for (const [id, key] of [["#s-tv-ip", "ip"], ["#s-tv-pkg", "youtube_package"], ["#s-tv-adb", "adb_path"]]) {
  $(id).addEventListener("input", e => cfg.tv[key] = e.target.value.trim());
}

$("#s-add-mode").addEventListener("click", () => {
  cfg.modes.push({
    id: "mode-" + Date.now().toString(36), name: "New mode", emoji: "✨",
    light: { kind: "color", color: "#00c8a0", temp: 2700, scene: "Relax", speed: 100, brightness: 50 },
    tv: { action: "play", url: "", volume: null }, ac: { ...AC_DEFAULT },
  });
  renderSetup();
  $("#mode-editors").lastElementChild.open = true;
});

async function save() {
  await api("/api/config", { method: "PUT", body: { bulbs: cfg.bulbs, tv: cfg.tv, modes: cfg.modes } });
  renderModes(); refreshStatus();
}
$("#s-save").addEventListener("click", async () => {
  try { await save(); toast("Saved"); } catch (e) { toast(e.message, true); }
});
$("#s-tv-connect").addEventListener("click", async () => {
  try {
    await save();
    toast("Connecting… check TV for a popup");
    await api("/api/tv/connect", { method: "POST" });
    toast("TV connected ✓");
  } catch (e) { toast(e.message, true); }
});

// ---------- status ----------
let sawStatus = false;
async function refreshStatus() {
  try {
    const s = await api("/api/status");
    const d = $("#dots");
    d.innerHTML = "";
    for (const b of s.bulbs) {
      const dot = document.createElement("span");
      dot.className = "dot " + (b.online ? "ok" : "bad");
      dot.title = `${b.name}: ${b.online ? (b.on ? "on" : "off") : "offline"}`;
      d.appendChild(dot);
    }
    for (const b of s.bulbs) {
      house.online[b.name] = b.online;
      if (b.online && !b.on) house.lights[b.name] = { kind: "off" };  // turned off elsewhere (wall switch, WiZ app)
    }
    if (s.active_mode !== activeMode) {
      activeMode = s.active_mode;
      const i = cfg.modes.findIndex(x => x.id === activeMode);
      if (!sawStatus && i >= 0) { pageIndex = i; previewMode(cfg.modes[i]); }  // open on the mode that's on
      renderModes();
      const m = cfg.modes.find(x => x.id === activeMode);
      if (m) {
        for (const b of s.bulbs) if (b.online && b.on) house.lights[b.name] = lightFor(m, b.name);
        recordTv(m.tv, true); house.caption = `${m.emoji} ${m.name}`;
      }
    }
    renderHouse();
    sawStatus = true;
  } catch { /* server down */ }
}

// ---------- boot ----------
(async () => {
  try {
    cfg = await api("/api/config");
    scenes = cfg.scenes; delete cfg.scenes;
    scenes.forEach(s => $("#r-scene").add(new Option(s, s)));
    House.mount($("#house")); renderHouse();
    const i = cfg.modes.findIndex(m => m.id === activeMode);
    if (i >= 0) pageIndex = i;
    setImmersive(true);
    renderModes(); previewMode(cfg.modes[pageIndex]); showRemoteKind(); refreshStatus();
    setInterval(() => document.visibilityState === "visible" && refreshStatus(), 15000);
  } catch (e) { toast("Cannot reach server: " + e.message, true); }
})();
