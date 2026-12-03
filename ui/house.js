"use strict";
// Simple home plan (used when there's no 3D model and 3D isn't available). A bulb glows at its room spot
// (bulb.spot, picked in Setup).

const BULB_SPOTS = {};  // bulbs are placed by the room picked in Setup (bulb.spot)
// A generic home layout (not anyone's real floor plan). Keys match SPOTS in moodhub/config.py. Also used by scene3d.js.
const ROOM_SPOTS = {
  living: { x: 330, y: 330, room: "clip-living" },
  office: { x: 380, y: 110, room: "clip-office" },
  dining: { x: 160, y: 330, room: "clip-living" },
  kitchen: { x: 150, y: 110, room: "clip-kitchen" },
  entry: { x: 270, y: 200, room: "clip-living" },
};
const spotOf = b => ROOM_SPOTS[b.spot] || BULB_SPOTS[b.name] || ROOM_SPOTS.living;

const HOUSE_SVG = `
<svg viewBox="30 20 450 436" role="img" aria-label="Home plan with lights and TV">
  <defs>
    <filter id="h-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="26"/></filter>
    <clipPath id="clip-living"><rect x="40" y="200" width="420" height="245"/></clipPath>
    <clipPath id="clip-office"><rect x="260" y="30" width="200" height="170"/></clipPath>
    <clipPath id="clip-kitchen"><rect x="40" y="30" width="220" height="170"/></clipPath>
  </defs>
  <rect x="40" y="30" width="420" height="415" fill="var(--h-floor)"/>
  <g id="h-glows"></g>
  <g fill="none" stroke="var(--h-wall)" stroke-linecap="square">
    <path stroke-width="6" d="M40 30H460V445H40Z"/>
    <path stroke-width="4" d="M40 200H200M240 200H300M340 200H460M260 30V200"/>
  </g>
  <g id="h-tv">
    <rect class="h-tv-glow" x="40" y="270" width="90" height="130" filter="url(#h-blur)"/>
    <rect class="h-tv-screen" x="44" y="280" width="10" height="110" rx="2"/>
  </g>
  <g id="h-bulbs"></g>
  <g class="h-label">
    <text x="120" y="70">Kitchen</text><text x="330" y="70">Office</text><text x="300" y="420">Living room</text>
  </g>
</svg>`;

const House = (() => {
  let root;
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  function mount(container) {
    container.innerHTML = HOUSE_SVG;
    root = container.querySelector("svg");
  }

  // bulbs: [{name, online, light}] where light is a mode light ({kind, color, brightness, ...}) or null if unknown.
  // tv: "on" | "off" | null (unknown). colorOf(light) gives the display colour.
  function show({ bulbs, tv }, colorOf) {
    if (!root) return;
    const glows = root.querySelector("#h-glows"), dots = root.querySelector("#h-bulbs");
    glows.innerHTML = ""; dots.innerHTML = "";
    for (const b of bulbs) {
      const spot = spotOf(b);
      if (!spot) continue;
      const lit = b.online && b.light && b.light.kind !== "off";
      const color = lit ? colorOf(b.light) : "var(--h-wall)";
      if (lit) {
        const g = el("circle", { cx: spot.x, cy: spot.y, r: 150, fill: color, filter: "url(#h-blur)",
          "clip-path": `url(#${spot.room})`, class: "h-glow" + (b.light.kind === "scene" ? " pulse" : "") });
        g.style.opacity = 0.25 + 0.55 * ((b.light.brightness ?? 80) / 100);
        glows.appendChild(g);
      }
      const dot = el("circle", { cx: spot.x, cy: spot.y, r: 9, fill: lit ? color : "var(--h-floor)",
        stroke: b.online ? "var(--h-wall)" : "var(--bad)", "stroke-width": 2 });
      dot.appendChild(el("title", {})).textContent = `${b.name}: ${!b.online ? "offline" : lit ? "on" : "off"}`;
      dots.appendChild(dot);
    }
    root.querySelector("#h-tv").classList.toggle("on", tv === "on");
  }

  return { mount, show, ROOM_SPOTS };
})();
