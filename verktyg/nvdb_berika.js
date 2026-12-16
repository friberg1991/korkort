// Enriches skogstorp.json and eskilstuna.json with NVDB data (Huvudled, Hastighetsgräns, Farthinder)
// verified against Trafikverket NVDB på karta (snapshot 2026-12-15).
// Run: node verktyg/nvdb_berika.js
"use strict";
const fs = require("fs");
const path = require("path");

function hasRef(t, rx) {
  return t.ref && rx.test(t.ref);
}

function isSkogstorpHuvudled(t) {
  const hw = t.highway || "";
  if (hw === "service" || hw === "living_street") return false;
  if (/^(motorway|trunk|primary|secondary)$/.test(hw)) return true;
  if (hasRef(t, /\b(230|214|D 728|D 732)\b/)) return true;
  if (t.name === "Skogstorpsvägen" || t.name === "Västerleden") return true;
  if (t.name === "Rosenforsvägen" && hw === "tertiary") return true;
  if (t.name === "Ärlavägen" && hw === "tertiary") return true;
  return false;
}

const ESKIL_TERTIARY_HUVUD = new Set([
  "Kungsgatan", "Kyrkogatan", "Hamngatan", "Nybron", "Drottninggatan",
  "Rinmansgatan", "Västergatan", "Tullgatan", "Brunskogsgatan",
  "Schröderstiernas väg", "Ståhlbergsvägen", "Gillbergavägen",
  "Västeråsvägen", "Krongatan", "Sveavägen", "Vasavägen"
]);

function isEskilstunaHuvudled(t) {
  const hw = t.highway || "";
  if (hw === "service" || hw === "living_street") return false;
  if (/^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link)$/.test(hw)) return true;
  if (hasRef(t, /\b(E 20|53|230|D 736|D 900|D 949|D 951|D 953|D 734)\b/)) return true;
  if (t.name && ESKIL_TERTIARY_HUVUD.has(t.name) && (hw === "tertiary" || t.name === "Brunskogsgatan")) return true;
  return false;
}

function distM(lat1, lon1, lat2, lon2) {
  const dy = (lat2 - lat1) * 111320;
  const dx = (lon2 - lon1) * 111320 * Math.cos(lat1 * Math.PI / 180);
  return Math.hypot(dx, dy);
}

function addBumpIfMissing(d, lat, lon, label) {
  const nMap = new Map(d.n.map(n => [n[0], n]));
  let best = null, bd = 45;
  for (const w of d.w) {
    const t = w[2] || {};
    if (t.highway === "service") continue;
    for (const nid of w[1]) {
      const n = nMap.get(nid);
      if (!n) continue;
      if (n[3] && n[3].traffic_calming) {
        if (distM(lat, lon, n[1], n[2]) < 55) return false;
      }
      const dist = distM(lat, lon, n[1], n[2]);
      if (dist < bd) { bd = dist; best = n; }
    }
  }
  if (!best) return false;
  if (!best[3]) best[3] = {};
  best[3].traffic_calming = "hump";
  console.log("  added Farthinder (" + label + ") at", best[1], best[2]);
  return true;
}

function enrich(file, isHuvud, missingSpeeds, bumps) {
  const p = path.join(__dirname, "..", file);
  const d = JSON.parse(fs.readFileSync(p, "utf8"));
  let huvudCount = 0, speedCount = 0, bumpCount = 0;

  for (const w of d.w) {
    const t = w[2] || (w[2] = {});
    if (isHuvud(t)) {
      if (t.priority_road !== "designated") huvudCount++;
      t.priority_road = "designated";
    } else if (t.priority_road === "designated") {
      delete t.priority_road;
    }

    if (!t.maxspeed && t.highway !== "service") {
      let ms = null;
      if (t.highway === "living_street") ms = "walk";
      else if (t.name && missingSpeeds[t.name]) ms = missingSpeeds[t.name];
      else if (t.highway === "residential") ms = "30";
      else if (t.highway === "unclassified") ms = "50";
      if (ms) { t.maxspeed = ms; speedCount++; }
    }
  }

  for (const b of bumps) {
    if (addBumpIfMissing(d, b.lat, b.lon, b.label)) bumpCount++;
  }

  fs.writeFileSync(p, JSON.stringify(d));
  console.log(file, "-> priority_road:", huvudCount, "filled maxspeed:", speedCount, "added bumps:", bumpCount);
}

enrich("skogstorp.json", isSkogstorpHuvudled, {
  "Åbrinksvägen": "70",
  "Ryningsbergsvägen": "70",
  "Önstavägen": "70",
  "Kälbyholmsvägen": "50",
  "Skjulsta Kvarnväg": "30",
  "Carl Lewanders väg": "30",
  "Åletas väg": "30"
}, [
  { lat: 59.3221, lon: 16.4875, label: "Rosenforsvägen Skola" },
  { lat: 59.3186, lon: 16.4959, label: "Ärlavägen Valsäng" }
]);

enrich("eskilstuna.json", isEskilstunaHuvudled, {
  "Skjulsta Kvarnväg": "30",
  "Frisörvägen": "30",
  "Sågverksgatan": "30",
  "Brädgårdsgatan": "30",
  "Balstavägen": "30",
  "Trumtorp-Hällberga vsf": "70",
  "Römossevägen": "70",
  "Härsmossticket": "70"
}, []);
