// Gör eskilstuna.json och skogstorp.json: vägar och hus från OpenStreetMap, packade så att spelet
// kan starta direkt och utan internet, och markens höjder från Open-Meteo (backarna). Kör:
// node verktyg/karta.js [skogstorp]
// Kartdata © OpenStreetMap-bidragsgivare (ODbL). Höjder: Copernicus DEM via Open-Meteo.
"use strict";
const fs = require("fs"), path = require("path");
// Houses, ground and trees as far out as the roads go, so the edge of town is not bare.
const PLACES = { eskilstuna: [59.3712, 16.5094, 4000, 4000], skogstorp: [59.32496, 16.48529, 2500, 2500] };
const NAME = process.argv[2] || "eskilstuna", [LAT, LON, R_ROADS, R_HOUSES] = PLACES[NAME];
const ROADS = "service|motorway|motorway_link|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|trunk_link|primary_link|secondary_link|tertiary_link";
const KEEP = ["highway", "name", "ref", "oneway", "maxspeed", "priority_road", "junction", "motor_vehicle", "motorcar", "access", "area", "crossing", "traffic_calming",
  "service", "bridge", "layer", "lanes", "lanes:forward", "lanes:backward", "turn:lanes", "turn:lanes:forward", "turn:lanes:backward", "width"];
// "ytor" fetches only ground areas; "berika" enriches an existing map with bus stops, building types/colours,
// cycleways, railways and a finer elevation grid without refetching roads/forests.
const MODE = process.argv[3] || "";
const ONLY_LAND = MODE === "ytor";
const ENRICH = MODE === "berika";
// Ground: forest, water, sports pitches, parks and fields, so the map looks like the satellite image;
// then single trees and rows of trees (along streets, in yards), each drawn where the map has it.
const qLand = `[out:json][timeout:300];` +
  `(way["landuse"~"^(forest|grass|meadow|farmland|recreation_ground|cemetery)$"](around:${R_HOUSES},${LAT},${LON});` +
  `way["natural"~"^(wood|water|scrub)$"](around:${R_HOUSES},${LAT},${LON});way["leisure"~"^(pitch|park|playground)$"](around:${R_HOUSES},${LAT},${LON});` +
  `rel["landuse"~"^(forest|meadow|farmland)$"](around:${R_HOUSES},${LAT},${LON});rel["natural"~"^(wood|water)$"](around:${R_HOUSES},${LAT},${LON}););out geom qt;` +
  // Car parks (not underground or in a building) and industrial or shopping areas, so they are not grass.
  `(way["amenity"="parking"]["parking"!~"^(underground|multi-storey|rooftop)$"](around:${R_HOUSES},${LAT},${LON});` +
  `way["landuse"~"^(industrial|commercial|retail)$"](around:${R_HOUSES},${LAT},${LON});rel["landuse"~"^(industrial|commercial|retail)$"](around:${R_HOUSES},${LAT},${LON});` +
  `way["highway"~"^(cycleway|footway)$"](around:${R_HOUSES},${LAT},${LON});way["railway"="rail"](around:${R_HOUSES},${LAT},${LON}););out geom qt;` +
  `node["natural"="tree"](around:${R_HOUSES},${LAT},${LON});out qt;way["natural"="tree_row"](around:${R_HOUSES},${LAT},${LON});out geom qt;`;
const qExtras = `[out:json][timeout:300];` +
  `(node["highway"="bus_stop"](around:${R_ROADS},${LAT},${LON});` +
  `node["public_transport"="platform"]["bus"="yes"](around:${R_ROADS},${LAT},${LON}););out body qt;` +
  `(way["highway"~"^(cycleway|footway)$"](around:${R_HOUSES},${LAT},${LON});` +
  `way["railway"="rail"](around:${R_HOUSES},${LAT},${LON}););out geom qt;`;
// Service roads, but not driveways, car park aisles or private roads (riktig.js NOT_SERVICE).
const NOT_SERVICE = '["service"!~"^(driveway|parking_aisle|drive-through|emergency_access)$"]["access"!~"^(private|no)$"]';
const qRoads = `[out:json][timeout:300];way["highway"~"^(${ROADS})$"]${NOT_SERVICE}(around:${R_ROADS},${LAT},${LON});out body qt;node(w);out body qt;`;
const qHouses = `[out:json][timeout:300];(way["building"](around:${R_HOUSES},${LAT},${LON});rel["building"](around:${R_HOUSES},${LAT},${LON}););out geom qt;`;
// What kind of ground an area is, as the game draws it.
function landKind(t) {
  if (!t) return null;
  if (t.natural === "water" || t.water) return "water";
  if (t.amenity === "parking") return "parking";
  if (/^(industrial|commercial|retail)$/.test(t.landuse || "")) return "ind";
  if (t.leisure === "pitch") return "pitch";
  if (t.landuse === "forest" || t.natural === "wood") return "forest";
  if (t.natural === "scrub") return "scrub";
  if (t.landuse === "farmland") return "field";
  if (t.leisure === "park" || t.leisure === "playground" || /^(grass|meadow|recreation_ground|cemetery)$/.test(t.landuse || "")) return "park";
  return null;
}
// A relation's outer ways joined end to end into closed rings.
function rings(members) {
  const parts = members.filter(m => m.type === "way" && m.role !== "inner" && m.geometry && m.geometry.length > 1).map(m => m.geometry.slice());
  const out = [];
  while (parts.length) {
    let ring = parts.shift(), grew = true;
    const same = (a, b) => a.lat === b.lat && a.lon === b.lon;
    while (grew && !same(ring[0], ring[ring.length - 1])) {
      grew = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i], end = ring[ring.length - 1];
        if (same(p[0], end)) ring = ring.concat(p.slice(1));
        else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice(0, -1).reverse());
        else continue;
        parts.splice(i, 1); grew = true; break;
      }
    }
    if (ring.length > 3) out.push(ring);
  }
  return out;
}
const r5 = v => Math.round(v * 1e5) / 1e5;
function tagsOf(t) { if (!t) return null; const o = {}; let any = false; KEEP.forEach(k => { if (t[k] != null) { o[k] = t[k]; any = true; } }); return any ? o : null; }
(async () => {
  const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass-api.de/api/interpreter"];
  // In three parts (roads, houses, ground and trees), each tried on the servers in turn: a big town in
  // one go is too much for them.
  const ask = async q => {
    for (let round = 0; round < 6; round++) for (const url of SERVERS) {
      if (round) await new Promise(ok => setTimeout(ok, 20000));   // busy servers: a short wait between rounds
      const res = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(q),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "korkort-spel-kartbygge" } }).catch(() => null);
      if (res && res.ok) { const j = await res.json().catch(() => null); if (j && !(j.remark && /error|timed out/i.test(j.remark))) return j; }
      console.log(url, res ? res.status : "inget svar", "- provar nästa");
    }
    throw new Error("overpass: inget svar");
  };
  const parts = ONLY_LAND ? [qLand] : ENRICH ? [qExtras, qHouses] : [qRoads, qHouses, qLand, qExtras];
  const json = { elements: [] };
  for (const q of parts) { const j = await ask(q); json.elements = json.elements.concat(j.elements); json.osm3s = json.osm3s || j.osm3s; console.log("del klar:", j.elements.length, "saker"); }
  const out = { lat: LAT, lon: LON, rRoads: R_ROADS, rHouses: R_HOUSES, date: json.osm3s && json.osm3s.timestamp_osm_base, n: [], w: [], b: [], a: [], t: [], p: [], r: [], bs: [] };
  const flat = geo => { const g = []; geo.forEach(p => { g.push(r5(p.lat), r5(p.lon)); }); return g; };
  const bInfo = t => {
    let bt = t.building && t.building !== "yes" ? t.building : "";
    if (t.amenity === "place_of_worship" || bt === "church" || bt === "chapel") bt = "church";
    else if (t.amenity === "school" || t.amenity === "kindergarten") bt = "school";
    else if (t.amenity === "hospital") bt = "hospital";
    else if (t.amenity === "fuel") bt = "fuel";
    const lv = parseFloat(t["building:levels"]) || (parseFloat(t.height) > 0 ? Math.max(1, Math.round(parseFloat(t.height) / 3)) : 0);
    const col = (t["building:colour"] || t.colour || "").trim();
    return { bt, lv, col };
  };
  const pushBuilding = (id, t, geo) => {
    if (t.building === "roof" && t.amenity !== "fuel") return;
    const info = bInfo(t);
    const row = [id, info.lv, flat(geo)];
    if (info.bt || info.col) row.push(info.bt || "");
    if (info.col) row.push(info.col);
    out.b.push(row);
  };
  const seenBus = new Set();
  // A tree row becomes a tree every 8 m along it.
  const rowTrees = geo => {
    for (let i = 1; i < geo.length; i++) {
      const a = geo[i - 1], b = geo[i], m = Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * Math.cos(LAT * Math.PI / 180)), n = Math.max(1, Math.round(m / 8));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) out.t.push(r5(a.lat + (b.lat - a.lat) * k / n), r5(a.lon + (b.lon - a.lon) * k / n));
    }
  };
  json.elements.forEach(e => {
    if (e.type === "node" && e.tags && (e.tags.highway === "bus_stop" || (e.tags.public_transport === "platform" && e.tags.bus === "yes"))) {
      const key = r5(e.lat) + "," + r5(e.lon);
      if (!seenBus.has(key)) {
        seenBus.add(key);
        const sh = e.tags.shelter === "yes" ? 1 : e.tags.shelter === "no" ? 0 : (e.tags.bench === "yes" ? 1 : 0);
        out.bs.push([r5(e.lat), r5(e.lon), e.tags.name || "", sh]);
      }
      return;
    }
    if (e.type === "node" && e.tags && e.tags.natural === "tree" && !e.tags.highway) { out.t.push(r5(e.lat), r5(e.lon)); return; }
    if (e.type === "way" && e.tags && e.tags.natural === "tree_row" && e.geometry) { rowTrees(e.geometry); return; }
    if (e.type === "relation" && e.tags && e.tags.building && e.members) {
      rings(e.members).forEach((r, ri) => pushBuilding(e.id * 10 + ri, e.tags, r));
      return;
    }
    if (e.type === "way" && e.tags && e.tags.railway === "rail" && e.geometry && e.geometry.length > 1) { out.r.push(flat(e.geometry)); return; }
    if (e.type === "way" && e.tags && /^(cycleway|footway)$/.test(e.tags.highway || "") && e.geometry && e.geometry.length > 1) { out.p.push([e.tags.highway, flat(e.geometry)]); return; }
    const lk = (e.type === "way" || e.type === "relation") && !(e.tags && (e.tags.building || e.tags.highway)) ? landKind(e.tags) : null;
    if (lk) {
      if (e.type === "way" && e.geometry && e.geometry.length > 3) out.a.push([lk, flat(e.geometry)]);
      else if (e.type === "relation" && e.members) rings(e.members).forEach(r => out.a.push([lk, flat(r)]));
      return;
    }
    if (e.type === "node") { const t = tagsOf(e.tags); out.n.push(t ? [e.id, r5(e.lat), r5(e.lon), t] : [e.id, r5(e.lat), r5(e.lon)]); }
    else if (e.type === "way" && e.tags && e.tags.building) {
      if (!e.geometry) return;
      pushBuilding(e.id, e.tags, e.geometry);
    } else if (e.type === "way" && e.tags && e.tags.highway && e.nodes) out.w.push([e.id, e.nodes, tagsOf(e.tags)]);
  });
  const file = path.join(__dirname, "..", NAME + ".json");
  const old = (ONLY_LAND || ENRICH) && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  if (old && old.hg) {
    out.hg = old.hg;
    console.log("behåller befintliga höjder:", out.hg.h.length, "punkter (steg " + out.hg.step + " m)");
  } else {
    // Hills: finer grid (75 m for Skogstorp, 100 m for Eskilstuna) from Copernicus DEM via Open-Meteo.
    const HS = R_ROADS <= 2600 ? 75 : 100, HR = R_ROADS + 100, HN = Math.ceil(2 * HR / HS) + 1, K = 111320, KX = K * Math.cos(LAT * Math.PI / 180), hpts = [];
    for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) hpts.push([LAT - (-HR + j * HS) / K, LON + (-HR + i * HS) / KX]);
    const hs = [];
    for (let b = 0; b < hpts.length; b += 100) {
      const part = hpts.slice(b, b + 100);
      const url = "https://api.open-meteo.com/v1/elevation?latitude=" + part.map(q => q[0].toFixed(5)).join(",") + "&longitude=" + part.map(q => q[1].toFixed(5)).join(",");
      for (let tries = 0; ; tries++) {
        const res = await fetch(url).catch(() => null);
        if (res && res.ok) { (await res.json()).elevation.forEach(h => hs.push(Math.round(h * 10) / 10)); break; }
        if (tries >= 5) throw new Error("höjder: inget svar");
        console.log("höjder:", res ? res.status : "inget svar", "- väntar en minut");
        await new Promise(ok => setTimeout(ok, 60000));
      }
    }
    out.hg = { r: HR, step: HS, n: HN, h: hs };
    console.log("höjder klara:", hs.length, "punkter (steg " + HS + " m),", Math.min(...hs), "till", Math.max(...hs), "m");
  }
  if (old) {
    out.n = old.n; out.w = old.w;
    if (ONLY_LAND) { out.b = old.b; out.bs = old.bs || []; }
    if (ENRICH) { out.a = old.a; out.t = old.t; }
  }
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(file, (fs.statSync(file).size / 1e6).toFixed(2) + " MB", out.w.length + " vägar", out.b.length + " hus", out.a.length + " ytor", out.t.length / 2 + " träd", out.bs.length + " busshållplatser", out.p.length + " gång/cykel", out.r.length + " järnväg");
})().catch(e => { console.error(e); process.exit(1); });
