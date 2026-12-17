// Riktiga vägar: hämtar vägar och hus runt en plats från OpenStreetMap och gör en körning av dem.
// Kartdata © OpenStreetMap-bidragsgivare, fri att använda under ODbL; spelet skriver ut det.
// The drive is the game's usual chain of pieces: a road with the real road's bends and houses, then
// the real junction or roundabout, drawn the game's way (arms at right angles). The next road is
// worked out once the car has left the junction, so a wrong turn goes on along the real road taken.
// Coordinates are metres with x east and y south, as in the game; a heading a points along
// (sin a, -cos a), and u is sideways, plus to the right.
"use strict";
(function () {
  // Public map servers, tried in turn: a busy one answers with an error or not at all.
  // The main one often answers "busy" at once and does fine a moment later, so it is asked twice first.
  var OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  var SEARCH = "https://nominatim.openstreetmap.org/search";
  var ROADS = "service|motorway|motorway_link|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|trunk_link|primary_link|secondary_link|tertiary_link";
  var RANK = { service: -1, motorway: 7, trunk: 6, primary: 5, secondary: 4, tertiary: 3, unclassified: 2, road: 2, residential: 1, living_street: 0 };
  // Service roads (industrial areas, a school's road in) are drivable, but not a house's driveway,
  // a car park's aisles or a private road: those would make a crossing of every gate.
  var NOT_SERVICE = '["service"!~"^(driveway|parking_aisle|drive-through|emergency_access)$"]["access"!~"^(private|no)$"]';
  function skipWay(t) { return t.highway === "service" && (/^(driveway|parking_aisle|drive-through|emergency_access)$/.test(t.service || "") || /^(private|no)$/.test(t.access || "")); }
  function landKind(t) {
    if (!t) return null;
    if (t.natural === "water" || t.water) return "water";
    if (t.amenity === "parking" && !/^(underground|multi-storey|rooftop)$/.test(t.parking || "")) return "parking";
    if (/^(industrial|commercial|retail)$/.test(t.landuse || "")) return "ind";
    if (t.leisure === "pitch") return "pitch";
    if (t.landuse === "forest" || t.natural === "wood") return "forest";
    if (t.natural === "scrub") return "scrub";
    if (t.landuse === "farmland") return "field";
    if (t.leisure === "park" || t.leisure === "playground" || /^(grass|meadow|recreation_ground|cemetery)$/.test(t.landuse || "")) return "park";
    return null;
  }
  function rings(members) {
    var parts = (members || []).filter(function (m) { return m.type === "way" && m.role !== "inner" && m.geometry && m.geometry.length > 1; }).map(function (m) { return m.geometry.slice(); });
    var out = [];
    while (parts.length) {
      var ring = parts.shift(), grew = true;
      var same = function (a, b) { return a.lat === b.lat && a.lon === b.lon; };
      while (grew && !same(ring[0], ring[ring.length - 1])) {
        grew = false;
        for (var i = 0; i < parts.length; i++) {
          var p = parts[i], end = ring[ring.length - 1];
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
  var R_ROADS = 1200, R_HOUSES = 1000, R_DRIVE = 900;    // metres around the place
  var RR = R_ROADS, RD = R_DRIVE;                        // the radii of the area being driven (bigger for a packed map)
  var DW = 2;                                            // the game's bend step (spel.js bendPiece)
  var DEG = Math.PI / 180, RND = Math.random;
  var WORD = { "0": "köra rakt fram", "1": "svänga höger", "-1": "svänga vänster" };
  var HINTS = {
    hoger: "Där gäller högerregeln.", stopp: "Där är det stopplikt, stanna helt vid linjen.", vaj: "Vi har väjningsplikt där.",
    huvud: "De från sidan har väjningsplikt.", ljus: "Där är det trafikljus.",
    utfart: "Vi kör ut från en utfart, så vi har väjningsplikt mot alla."
  };
  var GOOD = ["Bra!", "Snyggt.", "Fint kört."];
  function pick(a) { return a[Math.floor(RND() * a.length)]; }
  function angDiff(a, b) { var d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
  function headingOf(dx, dy) { return Math.atan2(dx, -dy); }
  function r1(v) { return Math.round(v * 10) / 10; }

  // ---------- fetching ----------
  function search(text) {
    var url = SEARCH + "?format=jsonv2&limit=6&countrycodes=se&accept-language=sv&q=" + encodeURIComponent(text);
    return fetch(url).then(function (r) { if (!r.ok) throw new Error("search " + r.status); return r.json(); }).then(function (list) {
      var seen = {};
      return list.map(function (x) {
        var parts = x.display_name.split(", ").filter(function (p) { return !/^\d{3} ?\d{2}$/.test(p) && p !== "Sverige"; });
        return { name: parts.slice(0, 3).join(", "), lat: +x.lat, lon: +x.lon };
      }).filter(function (x) { if (seen[x.name]) return false; seen[x.name] = 1; return true; });
    });
  }
  function overpass(query, i) {
    i = i || 0;
    var ctl = typeof AbortController === "function" ? new AbortController() : null, timer = ctl ? setTimeout(function () { ctl.abort(); }, 60000) : 0;
    return fetch(OVERPASS[i], { method: "POST", body: "data=" + encodeURIComponent(query), headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error("overpass " + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); if (j && j.remark && /error|timed out/i.test(j.remark)) throw new Error("overpass remark"); return j; })
      .catch(function (e) {
        clearTimeout(timer);
        if (i + 1 >= OVERPASS.length) throw e;
        return new Promise(function (ok) { setTimeout(ok, 2000); }).then(function () { return overpass(query, i + 1); });
      });
  }
  function load(lat, lon) {
    var ar = "(around:" + R_ROADS + "," + lat + "," + lon + ")", ah = "(around:" + R_HOUSES + "," + lat + "," + lon + ")";
    var q = '[out:json][timeout:90];way["highway"~"^(' + ROADS + ')$"]' + NOT_SERVICE + ar + ";out body qt;node(w);out body qt;" +
      '(way["building"]' + ah + ';rel["building"]' + ah + ';);out geom qt;' +
      '(way["landuse"~"^(forest|grass|meadow|farmland|recreation_ground|cemetery|industrial|commercial|retail)$"]' + ah + ';' +
      'way["natural"~"^(wood|water|scrub)$"]' + ah + ';way["leisure"~"^(pitch|park|playground)$"]' + ah + ';' +
      'way["amenity"="parking"]["parking"!~"^(underground|multi-storey|rooftop)$"]' + ah + ';' +
      'rel["natural"~"^(wood|water)$"]' + ah + ';way["highway"~"^(cycleway|footway)$"]' + ah + ';way["railway"="rail"]' + ah + ';);out geom qt;' +
      'node["natural"="tree"]' + ah + ';out qt;way["natural"="tree_row"]' + ah + ';out geom qt;' +
      '(node["highway"="bus_stop"]' + ar + ';node["public_transport"="platform"]["bus"="yes"]' + ar + ';);out body qt;';
    // The hills come from another service at the same time and are added to the area when they come
    // (spel.js and spel3d.js read area.hg each frame); the drive does not wait for them, and is flat
    // without them.
    var hp = heights(lat, lon, R_ROADS + 100).catch(function () { return null; });
    return overpass(q).then(function (json) {
      var a = makeArea(json, lat, lon); a.lat0 = lat; a.lon0 = lon;
      hp.then(function (g) { if (g) a.hg = g; });
      return a;
    });
  }

  // ---------- hills ----------
  // Heights on a 120 m grid around the place from Open-Meteo's elevation service (Copernicus 90 m, no
  // key, 100 points a call, one call at a time; a call of 100 points counts as 10 against its limit of
  // 600 a minute, so on a 429 it waits and tries again), smoothed so roofs and treetops in the data do
  // not make bumps, and taken from the middle's height so the place itself is at 0. Kept in
  // localStorage by place, so driving the same place again asks for nothing.
  var H_STEP = 120;
  function heights(lat0, lon0, R) {
    var K = 111320, kx = K * Math.cos(lat0 * DEG), n = Math.ceil(2 * R / H_STEP) + 1, pts = [], i, j;
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) pts.push([lat0 - (-R + j * H_STEP) / K, lon0 + (-R + i * H_STEP) / kx]);
    var out = new Float32Array(pts.length), starts = [], next = 0, key = "korkort-h:" + lat0.toFixed(4) + "," + lon0.toFixed(4) + "," + R;
    var done = function (raw) { return gridOf(raw, n, R, H_STEP); };
    try { var kept = JSON.parse(localStorage.getItem(key) || "null"); if (kept && kept.length === pts.length) return Promise.resolve(done(kept)); } catch (e) {}
    for (i = 0; i < pts.length; i += 100) starts.push(i);
    function one(tries) {
      if (next >= starts.length) return Promise.resolve();
      var b = starts[next], part = pts.slice(b, b + 100);
      var url = "https://api.open-meteo.com/v1/elevation?latitude=" + part.map(function (q) { return q[0].toFixed(5); }).join(",") +
        "&longitude=" + part.map(function (q) { return q[1].toFixed(5); }).join(",");
      return fetch(url).then(function (r) {
        if (r.status === 429 && tries < 4) return new Promise(function (ok) { setTimeout(ok, 15000); }).then(function () { return one(tries + 1); });
        if (!r.ok) throw new Error("elevation " + r.status);
        return r.json().then(function (js) { js.elevation.forEach(function (h, k) { out[b + k] = h; }); next++; return one(0); });
      });
    }
    return one(0).then(function () {
      try { localStorage.setItem(key, JSON.stringify(Array.prototype.map.call(out, function (h) { return Math.round(h * 10) / 10; }))); } catch (e) {}
      return done(out.slice());
    });
  }
  // Raw heights (n by n, rows north to south, R metres out from the middle) into the game's grid:
  // lightly Gaussian-smoothed so roof noise disappears while real hills and valleys stay crisp,
  // and taken from the middle's height. A packed map (verktyg/karta.js) keeps them raw.
  function gridOf(raw, n, R, step) {
    var out = new Float32Array(raw), i, j;
    var src = out.slice();
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      var sum = 0, c = 0;
      for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
        var ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < n && jj < n) {
          var w = (di === 0 && dj === 0) ? 6 : (di === 0 || dj === 0) ? 2 : 1;
          sum += src[jj * n + ii] * w; c += w;
        }
      }
      out[j * n + i] = sum / c;
    }
    var g = { x0: -R, y0: -R, step: step, n: n, h: out };
    var mid = hAt(g, 0, 0);
    for (i = 0; i < out.length; i++) out[i] -= mid;
    return g;
  }
  // The height at game metres (x, y), bilinear between the grid points, the grid's edge beyond it.
  function hAt(g, x, y) {
    var n = g.n, fx = Math.max(0, Math.min(n - 1.001, (x - g.x0) / g.step)), fy = Math.max(0, Math.min(n - 1.001, (y - g.y0) / g.step));
    var i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, h = g.h;
    return (h[j * n + i] * (1 - u) + h[j * n + i + 1] * u) * (1 - v) + (h[(j + 1) * n + i] * (1 - u) + h[(j + 1) * n + i + 1] * u) * v;
  }

  // A map packed with the app (verktyg/karta.js makes it): no waiting for the map servers,
  // and it works without internet. It is unpacked to the shape the servers send.
  function loadFile(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error("map " + r.status); return r.json(); }).then(function (m) {
      var el = [];
      m.n.forEach(function (x) { el.push({ type: "node", id: x[0], lat: x[1], lon: x[2], tags: x[3] }); });
      m.w.forEach(function (x) { el.push({ type: "way", id: x[0], nodes: x[1], tags: x[2] }); });
      m.b.forEach(function (x) {
        var g = [], tags = { building: x[3] || "yes" };
        for (var i = 0; i < x[2].length; i += 2) g.push({ lat: x[2][i], lon: x[2][i + 1] });
        if (x[1]) tags["building:levels"] = String(x[1]);
        if (x[4]) tags["building:colour"] = x[4];
        el.push({ type: "way", id: x[0], tags: tags, geometry: g });
      });
      var area = makeArea({ elements: el }, m.lat, m.lon);
      area.rRoads = m.rRoads; area.rDrive = m.rRoads - 400; area.lat0 = m.lat; area.lon0 = m.lon;
      // Hills: packed with the map (hg: r, step, n, raw heights), else asked for like a fetched place's.
      if (m.hg) area.hg = gridOf(m.hg.h, m.hg.n, m.hg.r, m.hg.step);
      else heights(m.lat, m.lon, m.rRoads + 100).then(function (g) { area.hg = g; }).catch(function () {});
      // Ground: forest, water, pitches, parks and fields, in the game's metres.
      var K = 111320, kx = K * Math.cos(m.lat * DEG);
      area.lands = (m.a || []).map(function (x) {
        var pts = [], bb = [1e9, 1e9, -1e9, -1e9];
        for (var i = 0; i < x[1].length; i += 2) {
          var q = { x: (x[1][i + 1] - m.lon) * kx, y: -(x[1][i] - m.lat) * K };
          pts.push(q); bb[0] = Math.min(bb[0], q.x); bb[1] = Math.min(bb[1], q.y); bb[2] = Math.max(bb[2], q.x); bb[3] = Math.max(bb[3], q.y);
        }
        return { k: x[0], pts: pts, bb: bb };
      });
      // The map's own trees (single ones and rows along streets), by 60 m square like the houses.
      area.treeGrid = {};
      for (var ti = 0; m.t && ti < m.t.length; ti += 2) {
        var tx = (m.t[ti + 1] - m.lon) * kx, ty = -(m.t[ti] - m.lat) * K, tk = Math.floor(tx / 60) + "," + Math.floor(ty / 60);
        (area.treeGrid[tk] = area.treeGrid[tk] || []).push({ x: tx, y: ty, id: ti });
      }
      // Real bus stops from the map, oriented along their nearest street.
      if (m.bs && m.bs.length) {
        m.bs.forEach(function (b, bi) {
          area.busStops.push({ x: (b[1] - m.lon) * kx, y: -(b[0] - m.lat) * K, name: b[2] || "", shelter: !!b[3], id: bi + 1 });
        });
        orientBusStops(area);
      }
      var unpackLines = function (arr) {
        return (arr || []).map(function (x) {
          var pts = [], bb = [1e9, 1e9, -1e9, -1e9], raw = Array.isArray(x[1]) ? x[1] : x, kind = Array.isArray(x[1]) ? x[0] : "rail";
          for (var i = 0; i < raw.length; i += 2) {
            var q = { x: (raw[i + 1] - m.lon) * kx, y: -(raw[i] - m.lat) * K };
            pts.push(q); bb[0] = Math.min(bb[0], q.x); bb[1] = Math.min(bb[1], q.y); bb[2] = Math.max(bb[2], q.x); bb[3] = Math.max(bb[3], q.y);
          }
          return { k: kind, pts: pts, bb: bb };
        });
      };
      area.paths = unpackLines(m.p);
      area.rails = unpackLines(m.r);
      return area;
    });
  }

  // ---------- GPS: the shortest way to a street ----------
  // Every street name on the map, for the list to pick from.
  function streets(area) {
    var seen = {};
    area.edges.forEach(function (e) { var n = nameOf(e.tags); if (n) seen[n] = true; });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, "sv"); });
  }
  // For every way out along a road (a half edge), how far it is from its start to the street, driving
  // only where one may, never straight back the way one came. Dijkstra, run backwards from the street.
  function routeTo(area, name) {
    var dist = {}, heap = [];
    function push(k, d, h) {
      heap.push({ k: k, d: d, h: h });
      for (var i = heap.length - 1; i > 0;) { var p = (i - 1) >> 1; if (heap[p].d <= heap[i].d) break; var t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p; }
    }
    function pop() {
      var top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (var i = 0; ;) {
          var l = 2 * i + 1, r = l + 1, m = i;
          if (l < heap.length && heap[l].d < heap[m].d) m = l;
          if (r < heap.length && heap[r].d < heap[m].d) m = r;
          if (m === i) break; var t = heap[m]; heap[m] = heap[i]; heap[i] = t; i = m;
        }
      }
      return top;
    }
    area.edges.forEach(function (e) {
      if (nameOf(e.tags) !== name) return;
      [true, false].forEach(function (f) { var h = H(e, f); if (okDir(h)) push(hk(h), 0, h); });
    });
    while (heap.length) {
      var it = pop();
      if (dist[it.k] !== undefined) continue;
      dist[it.k] = it.d;
      var v = from(it.h);
      v.edges.forEach(function (e) {
        if (e.a === e.b) return;
        var g = H(e, e.b === v);                 // the half edge that ends at v
        if (!okDir(g) || (e === it.h.e && g.f !== it.h.f)) return;
        var gk = hk(g);
        if (dist[gk] === undefined) push(gk, it.d + e.len, g);
      });
    }
    return dist;
  }
  // Polyline points along the shortest GPS path from (x, y) to destName for drawing on the minimap.
  function routePath(area, x, y, dist, destName, heading) {
    if (!area || !dist) return [];
    var best = null, bd = 1e9;
    area.edges.forEach(function (e) {
      if (e.len < 5) return;
      for (var i = 1; i < e.pts.length; i++) {
        var a = e.pts[i - 1], b = e.pts[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6;
        var f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2));
        var d = Math.hypot(a.x + dx * f - x, a.y + dy * f - y);
        if (d > 45) continue;
        var segA = headingOf(dx, dy);
        [true, false].forEach(function (dirF) {
          var h = H(e, dirF);
          if (!okDir(h) || dist[hk(h)] === undefined) return;
          var pen = heading != null ? Math.abs(angDiff(dirF ? segA : segA + Math.PI, heading)) * 4 : 0;
          if (d + pen < bd) { bd = d + pen; best = h; }
        });
      }
    });
    if (!best) return [];
    var out = [], seen = {}, h = best;
    for (var step = 0; step < 120 && h; step++) {
      var k = hk(h);
      if (seen[k]) break;
      seen[k] = true;
      var L = hline(h);
      for (var pi = 0; pi < L.pts.length; pi++) {
        var pt = L.pts[pi];
        if (!out.length || Math.hypot(pt.x - out[out.length - 1].x, pt.y - out[out.length - 1].y) > 0.5) out.push({ x: pt.x, y: pt.y });
      }
      if (nameOf(h.e.tags) === destName) break;
      var v = to(h), nxt = null, nd = 1e9;
      v.edges.forEach(function (e2) {
        if (e2 === h.e || e2.a === e2.b) return;
        var h2 = H(e2, e2.a === v);
        if (!okDir(h2)) return;
        var d2 = dist[hk(h2)];
        if (d2 === undefined) return;
        var cost = d2 + (e2.service ? 400 : 0);
        if (cost < nd) { nd = cost; nxt = h2; }
      });
      h = nxt;
    }
    return out;
  }
  // Pick 3 reachable, well-spaced street goals for a real-map driving exam.
  function examGoals(area, at) {
    if (!area) return [];
    var ax = at ? at.x : 0, ay = at ? at.y : 0;
    RR = area.rRoads || R_ROADS; RD = area.rDrive || R_DRIVE;
    var live = liveRoads(area), startH = null, bd = 1e9;
    area.edges.forEach(function (e) {
      if (e.len < 20) return;
      for (var i = 1; i < e.pts.length; i++) {
        var a = e.pts[i - 1], b = e.pts[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6;
        var f = Math.max(0, Math.min(1, ((ax - a.x) * dx + (ay - a.y) * dy) / l2)), d = Math.hypot(a.x + dx * f - ax, a.y + dy * f - ay);
        [true, false].forEach(function (dirF) {
          var h = H(e, dirF);
          if (live[hk(h)] && d < bd) { bd = d; startH = h; }
        });
      }
    });
    var byName = {};
    area.edges.forEach(function (e) {
      var n = nameOf(e.tags);
      if (!n || e.service || e.rank < 1 || e.len < 30 || /^Cpl\s/i.test(n)) return;
      if (!(live[e.i * 2] || live[e.i * 2 + 1])) return;
      var mid = e.pts[Math.floor(e.pts.length / 2)], dist = Math.hypot(mid.x - ax, mid.y - ay);
      if (!byName[n] || dist < byName[n].d) byName[n] = { name: n, x: mid.x, y: mid.y, d: dist, rank: e.rank };
    });
    var cands = Object.keys(byName).map(function (k) { return byName[k]; }).filter(function (c) { return c.d >= 350 && c.d <= 1450; });
    if (cands.length < 6) cands = Object.keys(byName).map(function (k) { return byName[k]; }).filter(function (c) { return c.d >= 180; });
    for (var i = cands.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = cands[i]; cands[i] = cands[j]; cands[j] = t; }
    var picked = [];
    for (var ci = 0; ci < cands.length && picked.length < 3; ci++) {
      var c = cands[ci];
      if (picked.some(function (p) { return Math.hypot(p.x - c.x, p.y - c.y) < 280; })) continue;
      if (startH && routeTo(area, c.name)[hk(startH)] === undefined) continue;
      picked.push(c);
    }
    return picked.map(function (p) { return p.name; });
  }
  // The instructor's pick, or with a GPS goal the way that gets there soonest.
  function chooseFor(run, arms, fn) {
    if (!run.dist) return choose(arms, fn);
    var best = null;
    arms.forEach(function (a) {
      var s = fn(a.rel), d = run.dist[hk(a.h)];
      if (!a.ok || s === null || d === undefined) return;
      if (a.h.e.service) d += 400;   // the way there keeps to streets where it can
      if (!best || d < best.d) best = { a: a, s: s, w: 1, d: d };
    });
    return best || choose(arms, fn);
  }

  // ---------- the map as a graph ----------
  function cumOf(pts) {
    var c = [0];
    for (var i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    return c;
  }
  function line(pts) { var c = cumOf(pts); return { pts: pts, cum: c, len: c[c.length - 1] }; }
  function pointAt(L, t) {
    var p = L.pts, c = L.cum, n = p.length;
    if (n === 1) return p[0];
    if (t <= 0) return p[0];
    if (t >= L.len) return p[n - 1];
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (c[m] <= t) lo = m; else hi = m; }
    var f = (t - c[lo]) / (c[lo + 1] - c[lo] || 1e-6);
    return { x: p[lo].x + (p[lo + 1].x - p[lo].x) * f, y: p[lo].y + (p[lo + 1].y - p[lo].y) * f };
  }
  function drivable(t) {
    if (t.area === "yes" || skipWay(t)) return false;
    var mv = t.motor_vehicle || t.motorcar || "";
    if (/^(no|private)$/.test(mv)) return false;
    if (/^(no|private)$/.test(t.access || "") && !/^(yes|destination|permissive)$/.test(mv)) return false;
    return true;
  }
  function makeArea(json, lat0, lon0) {
    var K = 111320, kx = K * Math.cos(lat0 * DEG);
    function P(lat, lon) { return { x: (lon - lon0) * kx, y: -(lat - lat0) * K }; }
    var nodes = {}, ways = [], houses = [], lands = [], treeGrid = {}, paths = [], rails = [], busStops = [], turns = [], treeId = 0, busId = 0;
    function pushTree(x, y) {
      var tk = Math.floor(x / 60) + "," + Math.floor(y / 60);
      (treeGrid[tk] = treeGrid[tk] || []).push({ x: x, y: y, id: (treeId += 2) });
    }
    function polyObj(k, geom) {
      var pts = [], bb = [1e9, 1e9, -1e9, -1e9];
      geom.forEach(function (g) {
        var q = P(g.lat, g.lon);
        pts.push(q); bb[0] = Math.min(bb[0], q.x); bb[1] = Math.min(bb[1], q.y); bb[2] = Math.max(bb[2], q.x); bb[3] = Math.max(bb[3], q.y);
      });
      return { k: k, pts: pts, bb: bb };
    }
    json.elements.forEach(function (e) {
      if (e.type === "node") {
        var p = P(e.lat, e.lon); p.id = e.id; p.tags = e.tags || null; nodes[e.id] = p;
        if (e.tags && e.tags.natural === "tree" && !e.tags.highway) pushTree(p.x, p.y);
        if (e.tags && e.tags.highway === "turning_circle") turns.push({ x: p.x, y: p.y });
        if (e.tags && (e.tags.highway === "bus_stop" || (e.tags.public_transport === "platform" && e.tags.bus === "yes"))) {
          busStops.push({ x: p.x, y: p.y, name: e.tags.name || "", shelter: e.tags.shelter === "yes" || e.tags.bench === "yes", id: ++busId });
        }
        return;
      }
      if (!e.tags) return;
      if (e.type === "relation") {
        if (e.tags.building && e.members) {
          rings(e.members).forEach(function (r, ri) {
            var hs = makeHouse({ id: e.id * 10 + ri, tags: e.tags, geometry: r }, P);
            if (hs) houses.push(hs);
          });
          return;
        }
        var rlk = !e.tags.highway ? landKind(e.tags) : null;
        if (rlk && e.members) rings(e.members).forEach(function (r) { lands.push(polyObj(rlk, r)); });
        return;
      }
      if (e.type !== "way") return;
      if (e.tags.natural === "tree_row" && e.geometry) {
        for (var ti = 1; ti < e.geometry.length; ti++) {
          var ta = P(e.geometry[ti - 1].lat, e.geometry[ti - 1].lon), tb = P(e.geometry[ti].lat, e.geometry[ti].lon);
          var tn = Math.max(1, Math.round(Math.hypot(tb.x - ta.x, tb.y - ta.y) / 8));
          for (var tk = ti === 1 ? 0 : 1; tk <= tn; tk++) pushTree(ta.x + (tb.x - ta.x) * tk / tn, ta.y + (tb.y - ta.y) * tk / tn);
        }
        return;
      }
      if (e.tags.building && e.geometry) { var hs = makeHouse(e, P); if (hs) houses.push(hs); return; }
      if (e.tags.railway === "rail" && e.geometry && e.geometry.length > 1) { rails.push(polyObj("rail", e.geometry)); return; }
      if (/^(cycleway|footway)$/.test(e.tags.highway || "") && e.geometry && e.geometry.length > 1) { paths.push(polyObj(e.tags.highway, e.geometry)); return; }
      if (e.tags.highway && e.nodes && drivable(e.tags)) { ways.push(e); return; }
      var lk = !e.tags.highway ? landKind(e.tags) : null;
      if (lk && e.geometry && e.geometry.length > 3) lands.push(polyObj(lk, e.geometry));
    });
    // If a packed map has motorway_link ramps without any motorway, drop those dead-end ramps.
    var hasMotorway = ways.some(function (w) { return w.tags.highway === "motorway"; });
    if (!hasMotorway) ways = ways.filter(function (w) { return w.tags.highway !== "motorway_link"; });
    // A roundabout's nodes all become one point, at their middle.
    var parent = {};
    function find(a) { if (parent[a] === undefined) parent[a] = a; while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    ways.forEach(function (w) {
      if (!/^(roundabout|circular)$/.test(w.tags.junction || "")) return;
      w.rb = true;
      w.nodes.forEach(function (id) { var a = find(id), b = find(w.nodes[0]); if (a !== b) parent[a] = b; });
    });
    var rbOf = {}, mid = {};
    Object.keys(parent).forEach(function (id) { if (nodes[id]) rbOf[id] = "R" + find(id); });
    Object.keys(nodes).forEach(function (id) { var t = nodes[id].tags; if (t && t.highway === "mini_roundabout" && !rbOf[id]) rbOf[id] = "R" + id; });
    Object.keys(rbOf).forEach(function (id) {
      var m = mid[rbOf[id]] || (mid[rbOf[id]] = { x: 0, y: 0, n: 0 });
      m.x += nodes[id].x; m.y += nodes[id].y; m.n++;
    });
    Object.keys(mid).forEach(function (k) { mid[k].x /= mid[k].n; mid[k].y /= mid[k].n; mid[k].r = 0; });
    // The ring's size: its nodes' mean distance from the middle (a mini roundabout, one node, has none).
    Object.keys(rbOf).forEach(function (id) { var m = mid[rbOf[id]]; if (m.n > 2) m.r += Math.hypot(nodes[id].x - m.x, nodes[id].y - m.y) / m.n; });
    // Every end of a way, and every node shared by ways, is a vertex.
    var use = {};
    ways.forEach(function (w) {
      if (w.rb) return;
      var n = w.nodes.length;
      w.nodes.forEach(function (id, i) { use[id] = (use[id] || 0) + (i === 0 || i === n - 1 ? 2 : 1); });
    });
    var verts = {}, edges = [];
    function vert(id) {
      var key = rbOf[id] || "n" + id, v = verts[key];
      if (!v) { var c = rbOf[id] ? mid[key] : nodes[id]; v = verts[key] = { key: key, x: c.x, y: c.y, rb: !!rbOf[id], rr: rbOf[id] ? c.r : 0, node: rbOf[id] ? null : nodes[id], edges: [] }; }
      return v;
    }
    function addEdge(w, ids) {
      var a = vert(ids[0]), b = vert(ids[ids.length - 1]);
      if (a === b) return;
      var pts = ids.map(function (id) { return nodes[id]; }), dpts = a.rb || b.rb ? pts.slice() : null;
      if (a.rb) pts[0] = { x: a.x, y: a.y };
      if (b.rb) pts[pts.length - 1] = { x: b.x, y: b.y };
      var t = w.tags, ow = /^(yes|true|1)$/.test(t.oneway || "") ? 1 : /^(-1|reverse)$/.test(t.oneway || "") ? -1 : 0;
      var hw = t.highway.replace("_link", ""), L = line(pts);
      if (L.len < 0.5) return;
      var e = { a: a, b: b, pts: pts, tags: t, rank: RANK[hw] != null ? RANK[hw] : 1, ow: ow, seen: 0, len: L.len, lf: L, service: hw === "service" };
      if (dpts) e.dpts = dpts;   // drawn as the map has it: ending at the ring, not at its middle
      e.i = edges.length; edges.push(e); a.edges.push(e); b.edges.push(e);
    }
    ways.forEach(function (w) {
      if (w.rb) return;
      var ids = w.nodes.filter(function (id) { return nodes[id]; }), from = 0;
      for (var i = 1; i < ids.length; i++) {
        if (i === ids.length - 1 || use[ids[i]] >= 2 || rbOf[ids[i]]) { addEdge(w, ids.slice(from, i + 1)); from = i; }
      }
    });
    // A roundabout's ring, only to be drawn (the drive's graph has it as one point).
    var lines = [];
    ways.forEach(function (w) {
      if (!w.rb) return;
      var pts = w.nodes.filter(function (id) { return nodes[id]; }).map(function (id) { return nodes[id]; }), hw = w.tags.highway.replace("_link", "");
      if (pts.length > 1) lines.push({ pts: pts, tags: w.tags, rank: RANK[hw] != null ? RANK[hw] : 1, ring: true });
    });
    var grid = {};
    houses.forEach(function (h) { var k = Math.floor(h.cx / 60) + "," + Math.floor(h.cy / 60); (grid[k] = grid[k] || []).push(h); });
    var area = { ok: edges.some(function (e) { return e.rank >= 1 && e.len > 50; }), verts: verts, edges: edges, lines: lines, grid: grid, houses: houses.length, lands: lands, treeGrid: treeGrid, paths: paths, rails: rails, busStops: busStops, busGrid: {}, turns: turns };
    if (busStops.length) orientBusStops(area);
    return area;
  }
  // Snap each real bus stop to face its nearest road edge and keep it clear of the asphalt.
  function orientBusStops(area) {
    area.busGrid = {};
    var kept = [];
    area.busStops.forEach(function (bs) {
      var best = null, bd = 28;
      for (var ei = 0; ei < area.edges.length; ei++) {
        var e = area.edges[ei], P = e.dpts || e.pts;
        for (var i = 1; i < P.length; i++) {
          var a = P[i - 1], b = P[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6;
          var f = Math.max(0, Math.min(1, ((bs.x - a.x) * dx + (bs.y - a.y) * dy) / l2));
          var px = a.x + dx * f, py = a.y + dy * f, d = Math.hypot(bs.x - px, bs.y - py);
          if (d < bd) { bd = d; best = { e: e, px: px, py: py, hd: headingOf(dx, dy) }; }
        }
      }
      if (!best) return;
      var rx = Math.cos(best.hd), ry = Math.sin(best.hd);
      var side = (bs.x - best.px) * rx + (bs.y - best.py) * ry;
      var sgn = side >= 0 ? 1 : -1;
      var minOff = widthOf(best.e) / 2 + 2.2;
      if (Math.abs(side) < minOff) {
        bs.x = best.px + rx * sgn * minOff;
        bs.y = best.py + ry * sgn * minOff;
      }
      // Shelter heading a: along the street so its open front faces the road (-x in local shelter space when sgn > 0).
      bs.a = sgn >= 0 ? best.hd : best.hd + Math.PI;
      // Named stops on main bus streets usually have shelters even when OSM omits the tag.
      if (!bs.shelter && bs.name && best.e.rank >= 2 && (bs.id % 3 !== 0)) bs.shelter = true;
      // Avoid duplicate stops stacked within 6 m on the same side.
      if (kept.some(function (o) { return Math.hypot(o.x - bs.x, o.y - bs.y) < 6; })) return;
      kept.push(bs);
      var bk = Math.floor(bs.x / 60) + "," + Math.floor(bs.y / 60);
      (area.busGrid[bk] = area.busGrid[bk] || []).push(bs);
    });
    area.busStops = kept;
  }
  function makeHouse(e, P) {
    if (e.tags.building === "roof" && e.tags.amenity !== "fuel") return null;
    var pts = e.geometry.map(function (g) { return P(g.lat, g.lon); });
    if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop();
    if (pts.length < 3) return null;
    var cx = 0, cy = 0;
    pts.forEach(function (q) { cx += q.x; cy += q.y; });
    var lv = parseFloat(e.tags["building:levels"]);
    var bt = e.tags.building || "yes";
    if (e.tags.amenity === "place_of_worship") bt = "church";
    else if (e.tags.amenity === "school" || e.tags.amenity === "kindergarten") bt = "school";
    else if (e.tags.amenity === "fuel") bt = "fuel";
    return { id: e.id, pts: pts, cx: cx / pts.length, cy: cy / pts.length, h: lv > 0 ? Math.min(40, lv * 3 + 1.2) : null, btype: bt, col: e.tags["building:colour"] || e.tags.colour || null };
  }

  // ---------- ways out of a vertex ----------
  function H(e, f) { return { e: e, f: f }; }
  function hk(h) { return h.e.i * 2 + (h.f ? 0 : 1); }
  function from(h) { return h.f ? h.e.a : h.e.b; }
  function to(h) { return h.f ? h.e.b : h.e.a; }
  function okDir(h) { return h.e.ow === 0 || (h.e.ow === 1) === h.f; }
  function hline(h) { return h.f ? h.e.lf : h.e.lr || (h.e.lr = line(h.e.pts.slice().reverse())); }
  function outHeading(h) {
    var L = hline(h), v = from(h), d = v.rb ? Math.max(20, (v.rr || 10) + 14) : 12;
    var q = pointAt(L, Math.min(d, L.len)), p = L.pts[0];
    return headingOf(q.x - p.x, q.y - p.y);
  }
  function inHeading(h) {
    var L = hline(h), v = to(h), d = v.rb ? Math.max(20, (v.rr || 10) + 14) : 12;
    var q = pointAt(L, Math.max(0, L.len - d)), p = L.pts[L.pts.length - 1];
    return headingOf(p.x - q.x, p.y - q.y);
  }
  // Along a road to the next junction, roundabout or end: through points where only two roads meet.
  function legFrom(h) {
    var hs = [h], v = to(h), n = 0;
    while (!v.rb && v.edges.length === 2 && n++ < 80) {
      var last = hs[hs.length - 1], e2 = v.edges[0] === last.e ? v.edges[1] : v.edges[0];
      if (e2 === last.e || hs.some(function (x) { return x.e === e2; })) break;
      var nh = H(e2, e2.a === v);
      hs.push(nh); v = to(nh);
    }
    var far = Math.hypot(v.x, v.y) > RR - 80;
    var kind = far ? "dead" : v.rb ? "round" : v.edges.length >= 3 ? "junction" : "dead";
    var pts = [];
    hs.forEach(function (x) { var p = hline(x).pts; (pts.length ? p.slice(1) : p).forEach(function (q) { pts.push(q); }); });
    // At a real roundabout the road runs straight at its middle for the last stretch, so the game's ring,
    // put straight ahead where the road ends, lands on the real one; a slip road curving in to a big ring
    // (Årbyrondellen) put it 100 m to the side. Only the drive's line: the map still draws the real curve.
    var v0 = from(h);
    if (v.rb && v.rr) pts = straightTo(pts, v);
    if (v0.rb && v0.rr) pts = straightTo(pts.slice().reverse(), v0).reverse();
    return { hs: hs, end: v, kind: kind, line: line(pts) };
  }
  function straightTo(pts, v) {
    // Only clip vertices inside the roundabout ring itself so the real approach/exit curvature outside g.arm is preserved.
    var D = Math.max(8, Math.min(120, v.rr)) + 2;
    for (var i = pts.length - 2; i > 0; i--) if (Math.hypot(pts[i].x - v.x, pts[i].y - v.y) >= D) break;
    return pts.slice(0, i + 1).concat([pts[pts.length - 1]]);
  }
  function joinLegs(a, b) {
    var pts = a.line.pts.concat(b.line.pts.slice(1));
    return { hs: a.hs.concat(b.hs), end: b.end, kind: b.kind, line: line(pts) };
  }
  function armsAt(v, last) {
    var hin = inHeading(last), out = [];
    v.edges.forEach(function (e) {
      [true, false].forEach(function (f) {
        if ((f ? e.a : e.b) !== v) return;
        if (e === last.e && f !== last.f) return;   // back the way we came
        var h = H(e, f);
        out.push({ h: h, rel: angDiff(outHeading(h), hin), ok: okDir(h) });
      });
    });
    return out;
  }
  // A roundabout's size in the game: the ring the cars drive on (the map's ring line is its middle), and how far
  // from the middle the roads in and out start. A mini roundabout gets the game's usual size.
  function rbGeom(v, std, maxArm) {
    var path = v && v.rr ? Math.max(9, Math.min(120, v.rr)) : 10.75;   // up to the very big ones, like Årbyrondellen
    var minArm = Math.ceil(path + 3.25 + 3.2), want = Math.max(Math.min(std, 25), Math.round(path + 3.25 + 11));
    var arm = maxArm != null ? Math.max(minArm, Math.min(want, Math.floor(maxArm))) : want;
    return { path: Math.round(path * 10) / 10, arm: arm };
  }
  // The game's ways: at a junction 0 ahead, 1 right, -1 left; in a roundabout exit 1 right, 2 ahead, 3 left.
  function jsec(rel) { var d = rel / DEG; return Math.abs(d) <= 50 ? 0 : d > 50 && d <= 165 ? 1 : d < -50 && d >= -165 ? -1 : null; }
  function rsec(rel) { var d = rel / DEG; return Math.abs(d) <= 45 ? 2 : d > 45 && d <= 135 ? 1 : d < -45 && d >= -135 ? 3 : null; }
  // A real roundabout may be left by any exit but the way in: straight on gets the same small bonus as at a junction.
  function rall(rel) { var d = Math.abs(rel / DEG); return d <= 45 ? 2 : d <= 172 ? 1 : null; }
  function secMid(fn, s) { return (fn === rsec ? (2 - s) : s) * 90 * DEG; }
  // The roads from which a drive can go on for ever without turning round: every road to a dead end,
  // or into streets that only lead to dead ends, is struck out, again and again until none is left.
  var LIVE = null;
  function liveRoads(area) {
    if (area.live) return area.live;
    var succ = {}, all = [], live = {};
    area.edges.forEach(function (e) {
      [true, false].forEach(function (f) {
        var h = H(e, f);
        if (!okDir(h)) return;
        var leg = legFrom(h), next = [];
        if (leg.kind !== "dead") {
          var fn = leg.kind === "round" ? rall : jsec;
          // Through service roads is no way on for the instructor: only real streets keep a road live.
          armsAt(leg.end, leg.hs[leg.hs.length - 1]).forEach(function (a) { if (a.ok && !a.h.e.service && fn(a.rel) !== null) next.push(hk(a.h)); });
        }
        succ[hk(h)] = next; all.push(hk(h)); live[hk(h)] = true;
      });
    });
    for (var changed = true; changed;) {
      changed = false;
      all.forEach(function (k) { if (live[k] && !succ[k].some(function (n) { return live[n]; })) { live[k] = false; changed = true; } });
    }
    return (area.live = live);
  }
  // The way the instructor picks: new streets first, bigger roads a little more, back towards the
  // middle near the edge of the map, never into a dead end.
  function weight(a, s) {
    if (!a.ok || s === null) return 0;
    if (!LIVE[hk(a.h)]) return 0;
    var leg = legFrom(a.h);
    var seen = 0;
    leg.hs.forEach(function (x) { seen += x.e.seen; });
    if (a.h.e.service) return 0;   // the instructor keeps to streets; only he may turn in (choose falls back when nothing else)
    var w = (1 + 0.25 * a.h.e.rank) / (1 + 2 * seen);
    var dc = Math.hypot(leg.end.x, leg.end.y);
    if (dc > RD - 250) w *= Math.max(0.03, (RD - dc) / 250);
    if (s === 0 || s === 2) w *= 1.4;
    return w;
  }
  function choose(arms, fn) {
    var c = arms.map(function (a) { var s = fn(a.rel); return { a: a, s: s, w: weight(a, s) }; }), tot = 0;
    c.forEach(function (x) { tot += x.w; });
    if (tot <= 0) {
      c = c.filter(function (x) { return x.a.ok && x.s !== null; });
      return c.length ? pick(c) : null;
    }
    var r = RND() * tot;
    for (var i = 0; i < c.length; i++) { r -= c[i].w; if (r <= 0) return c[i]; }
    return c[c.length - 1];
  }
  // One real road for each of the game's ways: the chosen one, else one we may drive, else the nearest.
  function bySector(arms, fn, ch) {
    var out = {};
    arms.forEach(function (a) {
      var s = fn(a.rel);
      if (s === null) return;
      var cur = out[s], m = secMid(fn, s);
      if (ch && ch.a === a) { out[s] = a; return; }
      if (cur && ch && ch.a === cur) return;
      if (!cur || (a.ok && !cur.ok) || (a.ok === cur.ok && Math.abs(angDiff(a.rel, m)) < Math.abs(angDiff(cur.rel, m)))) out[s] = a;
    });
    return out;
  }

  // ---------- one leg as the game's steps ----------
  // A gångfartsområde (OSM living_street, or maxspeed "walk" or 5) means walking pace, whatever else
  // is tagged; the game counts it as 7 km/h, as its E9 sign does.
  var WALK = 7;
  function limitOf(t) {
    var m = t.maxspeed || "";
    if (t.highway === "living_street" || /walk/i.test(m)) return WALK;
    if (/urban/i.test(m)) return 50;
    if (!m && t.highway === "service") return 30;
    if (/rural/i.test(m)) return 70;
    var n = parseInt(m, 10);
    if (n > 0 && n <= WALK) return WALK;
    if (n > 0) return /mph/.test(m) ? Math.round(n * 1.609) : n;
    return null;
  }
  // A road's name as signs show it: the street name, else the road number.
  // A street's carriageway width in metres: the map's own `width` when it has one, else from its
  // lanes (3.25 m each), else by the kind of road. spel.js draws the map around the drive with it too.
  function widthOf(e) {
    var t = e.tags, w = parseFloat(t.width), n = parseInt(t.lanes, 10);
    if (w >= 3 && w <= 30) return w;
    var base = e.rank >= 4 ? 8.5 : e.rank === 3 ? 7 : e.rank === 2 ? 6.2 : e.rank === 0 ? 4.5 : e.rank < 0 ? 4.2 : 5.6;
    if (n >= 1 && n <= 8) return Math.max(n * 3.25, n === 1 ? 3.5 : base);
    return base;
  }
  // The driven road's width: two lanes always fit (the car's lane stays 1.75 m right of the middle, so
  // junctions and roundabouts join as before); a road wider than 9 m waits for real lane counts.
  function driveWidth(e) { return Math.round(Math.max(5.6, Math.min(9, widthOf(e))) * 10) / 10; }
  // Lanes each way when driving edge e forwards (f) or backwards: from `lanes:forward`/`lanes:backward`,
  // else half of `lanes` when it is 4 or more; a one-way road has all its lanes one way. At most 2 each.
  function lanesOf(e, f) {
    var t = e.tags, n = parseInt(t.lanes, 10) || 0, a = parseInt(t["lanes:forward"], 10) || 0, b = parseInt(t["lanes:backward"], 10) || 0;
    if (e.ow !== 0) return { my: Math.min(2, Math.max(1, n)), opp: 0 };
    if (!a && !b && n >= 4) a = b = Math.floor(n / 2);
    if (!f) { var x = a; a = b; b = x; }
    return { my: Math.min(2, Math.max(1, a)), opp: Math.min(2, Math.max(1, b)) };
  }
  // Turn lanes before a crossing (`turn:lanes`, left to right, on the way into it): for a road with two
  // lanes my way, the ways (-1 left, 0 ahead, 1 right) each lane may go; more lanes on the map are
  // shared out, the left half to the left lane. An unmarked lane may go every way. Null when none.
  function turnsOf(h) {
    var t = h.e.tags, v = h.e.ow !== 0 ? t["turn:lanes"] : t[h.f ? "turn:lanes:forward" : "turn:lanes:backward"];
    if (!v) return null;
    var L = v.split("|").map(function (x) {
      var out = [];
      x.split(";").forEach(function (w) {
        w = w.trim();
        if (!w || w === "none") out.push(-1, 0, 1);
        else if (/left|reverse/.test(w) && !/merge/.test(w)) out.push(-1);
        else if (/right/.test(w) && !/merge/.test(w)) out.push(1);
        else out.push(0);
      });
      return out;
    });
    if (L.length < 2) return null;
    var k = Math.floor(L.length / 2), uniq = function (a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); };
    var res = [uniq([].concat.apply([], L.slice(0, k))), uniq([].concat.apply([], L.slice(k)))];
    return res[0].length === 3 && res[1].length === 3 ? null : res;
  }
  // A driven road's edges across it, the car's lane middle at 0 and the middle of the road at -1.75
  // (where junctions expect it). Two lanes my way: the second on the right at 3.5, and on a one-way
  // road on the left at -3.5 instead; oncoming lanes at -3.5 and -7.
  function edgesOf(ln, W) {
    if (ln.my === 2 && ln.opp) return { r: 5.25, l: -1.75 - 3.5 * ln.opp };
    if (ln.my === 2) return { r: 1.75, l: -5.25 };
    if (ln.opp === 0) return { r: Math.max(1.55, W / 2 - 1.25), l: -1.75 - Math.max(2.55, W / 2 - 0.5) };
    return { r: Math.max(1.55, W / 2 - 1.75), l: -1.75 - Math.max(3.0, W / 2) };
  }
  function nameOf(t) { return t.name || (t.ref ? "Väg " + t.ref.split(";")[0] : ""); }
  function snap(v) { return v === WALK ? WALK : Math.max(20, Math.min(110, Math.round(v / 10) * 10)); }
  // Houses along the road, in the road's own terms: w along it, u sideways from the middle of the right lane.
  function housesAlong(run, L, cutS, len, ER, EL) {
    var S = [], cand = {}, out = [];
    for (var w = 0; w <= len; w += 4) {
      var a = pointAt(L, cutS + w - 4), b = pointAt(L, cutS + w + 4), q = pointAt(L, cutS + w), hd = headingOf(b.x - a.x, b.y - a.y);
      S.push({ w: w, x: q.x, y: q.y, c: Math.cos(hd), s: Math.sin(hd) });
      var gx = Math.floor(q.x / 60), gy = Math.floor(q.y / 60);
      for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) (run.area.grid[(gx + i) + "," + (gy + j)] || []).forEach(function (h) { cand[h.id] = h; });
    }
    Object.keys(cand).forEach(function (id) {
      var h = cand[id], best = null, bd = 1e9;
      if (run.prevUsed[id]) return;   // already beside the road before this one
      S.forEach(function (sm) { var d = (h.cx - sm.x) * (h.cx - sm.x) + (h.cy - sm.y) * (h.cy - sm.y); if (d < bd) { bd = d; best = sm; } });
      if (bd > 45 * 45) return;
      var u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
      h.pts.forEach(function (p) {
        var dx = p.x - best.x, dy = p.y - best.y, u = dx * best.c + dy * best.s - 1.75, ww = best.w + dx * best.s - dy * best.c;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, ww); w1 = Math.max(w1, ww);
      });
      // Clear of the road and the pavement: moved out a little if need be, left out if it stands on it.
      var cr = ER + 3.15, cl = EL - 2.95;   // 4.9 and -8.2 on a 7 m road
      if (u0 + u1 > 0) {
        if (u0 < cr) { if (cr - u0 > 6) return; u1 += cr - u0; u0 = cr; }
        u1 = Math.min(u1, u0 + 30);
      } else {
        if (u1 > cl) { if (u1 - cl > 6) return; u0 -= u1 - cl; u1 = cl; }
        u0 = Math.max(u0, u1 - 30);
      }
      w0 = Math.max(w0, 1.5); w1 = Math.min(w1, len - 1.5);
      if (w1 - w0 < 3 || u1 - u0 < 3) return;
      run.used[id] = 1;
      out.push({ t: "house", id: h.id, u: r1(u0), w: r1(w0), len: r1(w1 - w0), dep: r1(u1 - u0), h: h.h });
    });
    return out;
  }
  // Bridges along a leg, as [from, to] in the game road's metres: where the map tags the way as a bridge
  // (a packed map has no such tag), and where the road crosses water on the map.
  function inPoly(pts, x, y) {
    var c = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var a = pts[i], b = pts[j];
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  }
  function bridgesAlong(run, leg, cutS, Lr, len) {
    var on = [], k = len / Lr, t, c = 0;
    var water = (run.area.lands || []).filter(function (l) { return l.k === "water"; });
    leg.hs.forEach(function (x) {
      var b = x.e.tags.bridge;
      if (b && b !== "no") on.push([c, c + x.e.len]);
      c += x.e.len;
    });
    if (water.length) {
      var isWet = function (x, y) { return water.some(function (l) { return x >= l.bb[0] && x <= l.bb[2] && y >= l.bb[1] && y <= l.bb[3] && inPoly(l.pts, x, y); }); };
      // Water on both sides of the road too, out past the pavement: a street along a quay is no bridge,
      // even where the map's water edge overlaps it a little.
      var crosses = function (t0, t1) {
        for (var f = 0.25; f < 0.8; f += 0.25) {
          var tm = t0 + (t1 - t0) * f, a = pointAt(leg.line, tm - 2), b = pointAt(leg.line, tm + 2), m = pointAt(leg.line, tm);
          var dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
          if (isWet(m.x + nx * 12, m.y + ny * 12) && isWet(m.x - nx * 12, m.y - ny * 12)) return true;
        }
        return false;
      };
      var from = null;
      for (t = cutS; t <= cutS + Lr + 2; t += 2) {
        var q = pointAt(leg.line, Math.min(t, cutS + Lr)), wet = t <= cutS + Lr && isWet(q.x, q.y);
        if (wet && from === null) from = t;
        if (!wet && from !== null) { if (crosses(from, t)) on.push([from - 4, t + 2]); from = null; }
      }
    }
    // In the game road's metres, joined where they meet, short ones (a ditch, a culvert) left out.
    var out = [];
    on.map(function (r) { return [Math.max(0, (r[0] - cutS) * k), Math.min(len, (r[1] - cutS) * k)]; })
      .filter(function (r) { return r[1] - r[0] >= 8; }).sort(function (a, b) { return a[0] - b[0]; })
      .forEach(function (r) { var l = out[out.length - 1]; if (l && r[0] <= l[1] + 4) l[1] = Math.max(l[1], r[1]); else out.push([r1(r[0]), r1(r[1])]); });
    return out;
  }
  // P is where the game's road starts (the way out of the junction before, always at right angles in the
  // game, so a little off the real road); null for the first road, which starts on the real one.
  // Whether a road can join pose P to socket E: E far enough ahead, both ends turned less than 70 degrees.
  function socketsFit(P, E) {
    var dx = E.x - P.x, dy = E.y - P.y, d = Math.hypot(dx, dy), h = headingOf(dx, dy);
    return d >= 2 && Math.abs(angDiff(h, P.a)) < 85 * DEG && Math.abs(angDiff(E.a, h)) < 85 * DEG;
  }
  // A smooth curve from pose P to pose E (a cubic Hermite spline), a point every metre.
  function hermite(P, E) {
    var d = Math.hypot(E.x - P.x, E.y - P.y), m = d * 0.6, n = Math.max(2, Math.ceil(d)), out = [];
    var t0 = { x: Math.sin(P.a) * m, y: -Math.cos(P.a) * m }, t1 = { x: Math.sin(E.a) * m, y: -Math.cos(E.a) * m };
    for (var i = 0; i <= n; i++) {
      var s = i / n, s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
      out.push({ x: h00 * P.x + h10 * t0.x + h01 * E.x + h11 * t1.x, y: h00 * P.y + h10 * t0.y + h01 * E.y + h11 * t1.y });
    }
    return out;
  }
  // Gently smooth interior points so tight OSM corners or short blends never fold over themselves.
  function smoothPts(Q) {
    if (Q.length < 4) return Q;
    var cur = Q.map(function (p) { return { x: p.x, y: p.y }; });
    for (var pass = 0; pass < 4; pass++) {
      var next = [cur[0]];
      for (var i = 1; i < cur.length - 1; i++) {
        var a = cur[i - 1], b = cur[i], c = cur[i + 1];
        var h1 = headingOf(b.x - a.x, b.y - a.y), h2 = headingOf(c.x - b.x, c.y - b.y);
        var kink = Math.abs(angDiff(h2, h1));
        var w = kink > 0.25 ? 0.45 : kink > 0.1 ? 0.3 : 0.15;
        next.push({ x: b.x * (1 - w) + (a.x + c.x) * 0.5 * w, y: b.y * (1 - w) + (a.y + c.y) * 0.5 * w });
      }
      next.push(cur[cur.length - 1]);
      cur = next;
    }
    return cur;
  }
  function legSteps(run, leg, startKind, offset, P) {
    var cutS = startKind === "junction" ? run.jh : startKind === "round" ? run.lastArm || run.rbArm : offset || 0;
    // A junction too close for the game's junction to fit before it is driven straight through as part
    // of the road, so closely spaced split intersections stay smooth and never drift off the map.
    for (var guard = 0; leg.kind === "junction" && leg.line.len - cutS - run.jh < 14 && guard < 6; guard++) {
      var a0 = armsAt(leg.end, leg.hs[leg.hs.length - 1]), ch0 = chooseFor(run, a0, jsec);
      var tight = leg.line.len - cutS - run.jh < 4;
      if (!ch0 || (!tight && ch0.s !== 0 && Math.abs(ch0.a.rel) > 35 * DEG)) {
        if (!tight) break;
        var str = a0.filter(function (x) { return x.ok && Math.abs(x.rel) <= 65 * DEG; })
          .sort(function (x, y) { return Math.abs(x.rel) - Math.abs(y.rel); })[0];
        if (!str) break;
        ch0 = { a: str, s: 0 };
      }
      leg = joinLegs(leg, legFrom(ch0.a.h));
    }
    var G_END = leg.kind === "round" ? rbGeom(leg.end, run.rbArm, leg.line.len - cutS - 6) : null;
    var deadArm = leg.kind === "dead" ? Math.max(10, Math.min(14, Math.floor(leg.line.len - cutS - 6))) : 0;
    var cutE = leg.kind === "junction" ? run.jh : G_END ? G_END.arm : deadArm;   // a dead end gets a compact turning circle
    var Lr = leg.line.len - cutS - cutE, len, n, rel = [0], i, start = null, exact = null;
    // The socket the road ends in, as in Euro Truck Simulator: a junction, roundabout or cul-de-sac turning circle
    // sits on its real place and points the real way in, and the road is bent to meet it exactly.
    var E = null;
    if (leg.kind === "junction" || leg.kind === "round" || leg.kind === "dead") {
      var hin = inHeading(leg.hs[leg.hs.length - 1]), V = leg.end;
      E = { x: V.x + 1.75 * Math.cos(hin) - cutE * Math.sin(hin), y: V.y + 1.75 * Math.sin(hin) + cutE * Math.cos(hin), a: hin };
    }
    var canJoin = E && P && (socketsFit(P, E) || (Lr < 12 && Math.hypot(E.x - P.x, E.y - P.y) >= 0.5 && Math.abs(angDiff(headingOf(E.x - P.x, E.y - P.y), P.a)) < 105 * DEG));
    if (Lr >= 12 || canJoin) {
      // The real road's right lane, every metre, its heading taken across 12 m so a corner becomes a curve.
      // The game's road starts where the game is (P) and ends in the socket (E): over the first and last
      // 45 m the real lane is turned and moved onto them, in between it is the real lane itself.
      var Q = [], R0 = null, h0 = 0, da = 0, Lq = Math.max(Lr, 0), RE = null, dae = 0;
      if (E && Lr >= 12) {
        var ta = pointAt(leg.line, cutS + Lr - 6), tb = pointAt(leg.line, cutS + Lr + 6), tq = pointAt(leg.line, cutS + Lr), the = headingOf(tb.x - ta.x, tb.y - ta.y);
        RE = { x: tq.x + Math.cos(the) * 1.75, y: tq.y + Math.sin(the) * 1.75 }; dae = angDiff(E.a, the);
      }
      if (Lr >= 12) {
        for (var w = 0; w <= Lq + 0.001; w += 1) {
          var ww = Math.min(w, Lq);
          var t = cutS + ww, a = pointAt(leg.line, t - 6), b = pointAt(leg.line, t + 6), q = pointAt(leg.line, t);
          var hd = headingOf(b.x - a.x, b.y - a.y), r = { x: q.x + Math.cos(hd) * 1.75, y: q.y + Math.sin(hd) * 1.75 }, o = r;
          if (!R0) { R0 = r; h0 = hd; da = P ? angDiff(P.a, hd) : 0; start = { x: r.x, y: r.y, a: hd }; }
          if (P) {
            var bLen = Math.max(1, Math.min(Lq, Math.abs(da) < 0.35 ? 22 : 45));
            var f = Math.min(1, ww / bLen), g = 1 - f * f * (3 - 2 * f), c = Math.cos(da), sn = Math.sin(da), vx = r.x - R0.x, vy = r.y - R0.y;
            o = { x: (P.x + vx * c - vy * sn) * g + r.x * (1 - g), y: (P.y + vx * sn + vy * c) * g + r.y * (1 - g) };
          }
          if (RE) {
            var fe = Math.min(1, Math.max(0, (ww - Lq + Math.min(Lq, 45)) / Math.max(1, Math.min(Lq, 45)))), ge = fe * fe * (3 - 2 * fe);
            var ce = Math.cos(dae), se = Math.sin(dae), ux = r.x - RE.x, uy = r.y - RE.y;
            o = { x: o.x * (1 - ge) + (E.x + ux * ce - uy * se) * ge, y: o.y * (1 - ge) + (E.y + ux * se + uy * ce) * ge };
          }
          Q.push(o);
          if (w < Lq && w + 1 > Lq && Lq - w > 0.05) w = Lq - 1;
        }
        if (E) { Q[0] = P ? { x: P.x, y: P.y } : Q[0]; Q[Q.length - 1] = { x: E.x, y: E.y }; }
        // If blending folded back on itself near an end, fall back to a clean Hermite spline between P and E.
        var folded = Q.length > 2 && E && Math.abs(angDiff(headingOf(Q[Q.length - 1].x - Q[Q.length - 2].x, Q[Q.length - 1].y - Q[Q.length - 2].y), E.a)) > 75 * DEG;
        if (folded && P && socketsFit(P, E)) Q = hermite(P, E);
        else Q = smoothPts(Q);
      } else {
        Q = hermite(P, E);   // short stretch between two junctions/roundabouts: a clean curve between them
      }
      var QL = line(Q);
      n = Math.max(2, Math.round(QL.len / DW) + 1); len = (n - 1) * DW;
      var k = QL.len / len, prev = P ? P.a : h0;
      exact = [];
      for (i = 0; i < n; i++) { var Pi = pointAt(QL, i * DW * k); exact.push(r1(Pi.x * 10) / 10, r1(Pi.y * 10) / 10); }
      for (i = 1; i < n; i++) {
        var A = pointAt(QL, (i - 1) * DW * k), B = pointAt(QL, Math.min(QL.len, (i + 1) * DW * k));
        var hh = E && i === n - 1 ? E.a : headingOf(B.x - A.x, B.y - A.y);
        rel.push(Math.round((rel[i - 1] + angDiff(hh, prev)) * 1e4) / 1e4);
        prev = hh;
      }
      if (!start) start = { x: Q[0].x, y: Q[0].y, a: P ? P.a : h0 };
    } else {
      len = 12; n = len / DW + 1;
      for (i = 1; i < n; i++) rel.push(0);
      var q0 = pointAt(leg.line, cutS), q1 = pointAt(leg.line, cutS + 6), h1 = headingOf(q1.x - q0.x, q1.y - q0.y);
      start = { x: q0.x + Math.cos(h1) * 1.75, y: q0.y + Math.sin(h1) * 1.75, a: h1 };
    }
    var main = leg.hs.reduce(function (m, x) { return x.e.len > m.e.len ? x : m; });
    var ln = lanesOf(main.e, main.f), ED = edgesOf(ln, driveWidth(main.e));
    var lim = limitOf(main.e.tags), houses = Lr >= 20 ? housesAlong(run, leg.line, cutS, len, ED.r, ED.l) : [];
    var dens = houses.length / Math.max(len, 60) * 100;
    var env = (lim ? lim <= 50 : main.e.rank <= 1 || dens >= 2) || dens >= 3 ? "stad" : "land";
    var limit = snap(lim || (env === "stad" ? 50 : 70));
    var road = { type: "road", len: len, bend: rel, pts: exact, start: start, env: env, limit: limit, real: true, w: Math.round((ED.r - ED.l) * 10) / 10, eR: ED.r, eL: ED.l, street: nameOf(main.e.tags), houses: houses, signs: [], say: [],
      edges: leg.hs.map(function (x) { return x.e.i; }) };
    // A small residential street: no pavement and no centre line, as in a villa area.
    if ((main.e.rank <= 1 && env === "stad") || main.e.service) { road.noWalk = true; road.small = true; }
    if (main.e.rank >= 3) road.arterial = true;
    if (ln.opp === 0) { road.opp = 0; road.center = "none"; }
    // Two lanes my way: both may be driven, with lane lines between (never a small street's look).
    if (ln.my === 2) {
      road.my = 2; road.opp = ln.opp; road.lanes = ln.opp ? [0, 3.5] : [0, -3.5]; road.small = false;
      var tl = turnsOf(leg.hs[leg.hs.length - 1]);
      if (tl) road.turns = tl;
    }
    if (Lr >= 12) {
      road.bridges = bridgesAlong(run, leg, cutS, Lr, len);
      if (road.bridges.length && !run.bridgeSaid) {
        run.bridgeSaid = true;
        road.say.push([Math.max(1, road.bridges[0][0] - 40), "Nu kör vi över en bro. Tänk på att broar kan vara hala när resten av vägen inte är det, de kyls ner både uppifrån och underifrån."]);
      }
    }
    if (run.env && env !== run.env) road.signs.push({ s: 3, code: env === "stad" ? "E5" : "E6" });
    // Walking pace has its own signs: E9 where it starts, E10 where it ends (then 50 unless a sign says else).
    if (limit === WALK && run.limit !== WALK) {
      road.signs.push({ s: 8, code: "E9" });
      road.say.push([4, "Gångfartsområde! Här kör du i gångfart, ungefär 7 km/h, och gående har företräde."]);
    } else if (limit !== WALK && run.limit === WALK) {
      road.signs.push({ s: 2, code: "E10" });
      if (limit !== 50) road.signs.push({ s: 8, speed: limit });
    } else if (limit !== run.limit) road.signs.push({ s: 8, speed: limit });
    var isHuvud = !!(main.e.tags && main.e.tags.priority_road === "designated") && !main.e.service && limit !== WALK;
    if (isHuvud && !run.onHuvud && len > 24) road.signs.push({ s: 15, code: "B4" });
    else if (!isHuvud && run.onHuvud && len > 20) road.signs.push({ s: 15, code: "B5" });
    if (leg.kind === "round" && len > 55) road.signs.push({ s: Math.max(18, len - 38), code: "A30" });
    if (run.dest) {
      // GPS: the street we are going to. On it, we are there.
      if (run.first) road.say.push([0, "Nu kör vi till " + run.dest + ". Följ kartan uppe till höger, så säger jag vart vi ska."]);
      if (run.recalc) { road.say.unshift([0, "Ingen fara, jag räknar om vägen."]); run.recalc = false; }
      if (!run.first && leg.hs.some(function (x) { return nameOf(x.e.tags) === run.dest; })) {
        road.street = run.dest; road.finish = true; road.gps = { to: run.dest, left: 0 };
        road.say.push([0, "Nu är vi på " + run.dest + ". Framme!"]);
        road.say.push([Math.max(5, len - 60), "Stanna vid kanten här, så är vi klara. Bra kört!"]);
        run.first = false;
        return [road];
      }
    } else if (run.first) road.say.push([0, "Nu kör vi på riktiga gator" + (run.name ? " vid " + run.name.split(",")[0] : "") + ". Jag säger vart vi ska."]);
    // Crossings, speed bumps and signals from the map.
    var zeb = null, bumps = [], sig = null, P = leg.line.pts, C = leg.line.cum;
    for (i = 0; i < P.length - 1; i++) {
      var tg = P[i].tags;
      if (!tg) continue;
      var w = C[i] - cutS, toEnd = leg.line.len - C[i];
      if (zeb === null && (tg.highway === "crossing" || tg.crossing) && !/traffic_signals|^no$|unmarked|informal/.test(tg.crossing || "") && w > 18 && w < len - 14) zeb = w;
      if (/^(bump|hump|table|cushion)$/.test(tg.traffic_calming || "") && w > 12 && w < len - 12 && (!bumps.length || w - bumps[bumps.length - 1] > 25)) bumps.push(Math.round(w));
      if (toEnd < 35 && leg.kind === "junction") {
        if (tg.highway === "traffic_signals") sig = "ljus";
        else if (tg.highway === "stop" && sig !== "ljus") sig = "stopp";
        else if (tg.highway === "give_way" && !sig) sig = "vaj";
      }
    }
    if (zeb !== null) { road.zebra = { s: Math.round(zeb), peds: RND() < 0.65 ? [{ side: pick(["right", "left"]) }] : [] }; road.signs.push({ s: Math.round(zeb) - 2, code: "B3" }); }
    if (bumps.length) { road.bumps = bumps; road.say.push([Math.max(1, bumps[0] - 40), "Farthinder framåt, sakta in."]); }
    // A sharp bend on a fast road: the instructor warns.
    if (limit >= 60) {
      for (i = 0; i + 30 < n; i += 5) if (Math.abs(rel[i + 30] - rel[i]) > 1.05) { road.say.push([Math.max(1, i * DW - 70), "Skarp kurva framåt. Sakta in före kurvan."]); break; }
    }
    if (main.e.ow === 0 && len > 55 && RND() < (env === "stad" ? 0.55 : 0.7)) road.oncoming = [Math.round(len * (0.15 + RND() * 0.4))];
    if (env === "stad" && len > 110 && RND() < 0.12) road.ahead = [{ s: 40, v: 17, kind: "bike", ttl: len - 10 }];
    // Real bus stops along the right side of this road: occasionally a city bus pulls out (testing the 50 km/h rule).
    if (run.area.busStops && run.area.busStops.length && limit <= 50 && len > 80 && zeb === null) {
      var foundBus = null;
      for (var bw = 35; bw < len - 32 && !foundBus; bw += 6) {
        var bq = pointAt(leg.line, cutS + bw), bq2 = pointAt(leg.line, cutS + bw + 4), bhd = headingOf(bq2.x - bq.x, bq2.y - bq.y);
        var brx = Math.cos(bhd), bry = Math.sin(bhd);
        var bgx = Math.floor(bq.x / 60), bgy = Math.floor(bq.y / 60);
        for (var bi = -1; bi <= 1 && !foundBus; bi++) for (var bj = -1; bj <= 1 && !foundBus; bj++) {
          var blist = (run.area.busGrid || {})[(bgx + bi) + "," + (bgy + bj)] || [];
          for (var bk = 0; bk < blist.length; bk++) {
            var bs = blist[bk], bdx = bs.x - bq.x, bdy = bs.y - bq.y;
            var bside = bdx * brx + bdy * bry, balong = bdx * Math.sin(bhd) - bdy * Math.cos(bhd);
            if (bside > 1.5 && bside < 11 && Math.abs(balong) < 5) { foundBus = { s: Math.round(bw), name: bs.name || "" }; break; }
          }
        }
      }
      if (foundBus && RND() < 0.35) {
        road.bus = { s: foundBus.s, real: true, name: foundBus.name };
        road.say.push([Math.max(1, foundBus.s - 65), "Buss vid hållplatsen" + (foundBus.name ? " " + foundBus.name : "") + " där framme. Blinkar den ut gäller väjningsplikt i 50 eller lägre."]);
      }
    }
    leg.hs.forEach(function (x) { x.e.seen++; });
    run.first = false; run.env = env; run.limit = limit; run.onHuvud = isHuvud; run.prevUsed = run.used; run.used = {};

    var last = leg.hs[leg.hs.length - 1], steps = [road], jst = null;
    if (leg.kind === "junction") {
      var arms = armsAt(leg.end, last), ch = chooseFor(run, arms, jsec);
      if (ch) {
        var by = bySector(arms, jsec, ch), ctrl = sig || ctrlAt(leg, last, arms), utfart = ctrl === "utfart";
        if (utfart) ctrl = "vaj";   // the game's give-way, without its sign and teeth
        var onlyService = !last.e.service && arms.every(function (a) { return a.h.e.service; });
        var npcs = ctrl === "hoger" ? [{ from: "right", to: "straight" }] : ctrl === "huvud" ? [{ from: "right", to: "straight", prio: false }] :
          ctrl === "ljus" ? [] : [{ from: "left", to: "straight", eta: 1.2 }, { from: "right", to: "straight", eta: 1.6 }];
        // Every street out of the crossing at its real angle (the game's: 0 right, 90 ahead, 180 left),
        // so the car turns into the street chosen even where two go the same way.
        var list = arms.filter(function (a) { return jsec(a.rel) !== null; }).sort(function (x, y) { return y.rel - x.rel; });
        var jx = { arms: list.map(function (a) { return { a: Math.round(90 - a.rel / DEG), dir: jsec(a.rel), ok: a.ok }; }), wantArm: list.indexOf(ch.a) };
        jst = { type: "junction", ctrl: ctrl, utfart: utfart, want: ch.s, right: !!by[1], fwd: !!by[0], left: !!by[-1], good: pick(GOOD), npcs: npcs, jx: jx,
          real: { by: by, list: list, back: H(last.e, !last.f), key: leg.end.key } };
        var bad = [];
        [[1, "right"], [0, "fwd"], [-1, "left"]].forEach(function (x) { if (by[x[0]] && !by[x[0]].ok) bad.push(x[1]); });
        if (bad.length) { jst.noEntry = bad; jst.armSigns = bad.map(function (nm) { return { arm: nm, code: "C1" }; }); }
        var into = nameOf(ch.a.h.e.tags), on = into && into !== road.street ? (ch.s ? " in på " : ", in på ") + into : "";
        // Two streets the same way: say which, by how sharp the turn is.
        var same = list.filter(function (a) { return a.ok && jsec(a.rel) === ch.s; }).length, how = WORD[ch.s];
        if (same > 1) { var dg = ch.a.rel / DEG, side = dg > 0 ? "höger" : "vänster", ad = Math.abs(dg);
          how = ad < 15 ? "köra rakt fram" : ad < 65 ? "svänga halvt " + side : ad < 115 ? "svänga " + side : "svänga skarpt " + side; }
        // Straight past a service road's mouth is not worth a word.
        // Turn lanes: which lane to be in, when only one of the two goes that way.
        var laneHint = "";
        if (road.turns) {
          var okL = road.turns[0].indexOf(ch.s) >= 0, okR = road.turns[1].indexOf(ch.s) >= 0;
          if (okL !== okR) laneHint = " Lägg dig i " + (okL ? "vänstra" : "högra") + " körfältet, pilarna visar vägen.";
        }
        if (road.say.length === 0 && !run.exam) { /* noop */ }
        if (!(onlyService && ch.s === 0)) road.say.push([Math.max(1, len - 90), "I nästa korsning ska vi " + how + on + "." + (run.exam ? "" : laneHint + " " + HINTS[utfart ? "utfart" : ctrl])]);
        if (run.dest) road.gps = { to: run.dest, left: ch.d != null ? len + ch.d : null, turn: ch.s, into: into || "" };
      }
    } else if (leg.kind === "round") {
      run.onHuvud = false;
      // The real roundabout: its exits where they really are, counted in the order they come
      // (anticlockwise, the first on the right), the way back last when the road in is two-way.
      var arms2 = armsAt(leg.end, last), ch2 = chooseFor(run, arms2, rall), G2 = G_END || rbGeom(leg.end, run.rbArm);
      var off = 30 * 10.75 / G2.path, aMin = -90 + 2 * off + 4;
      var exits = arms2.filter(function (a) { return a.ok; }).sort(function (x, y) { return y.rel - x.rel; });
      var back = okDir(H(last.e, !last.f));
      if (ch2 && exits.indexOf(ch2.a) >= 0) {
        var by2 = {}, angs = [];
        exits.forEach(function (a, i) {
          by2[i + 1] = a;
          // The game's angle (0 right, 90 ahead, 180 left, the way in at 270), kept clear of the way in.
          angs.push(r1(Math.max(aMin, Math.min(270 - off, 90 - a.rel / DEG))));
        });
        var k2 = exits.indexOf(ch2.a) + 1;
        run.lastArm = G2.arm;
        jst = { type: "round", want: k2, good: "Bra i cirkulationsplatsen!",
          npcs: exits.length >= 2 && RND() < 0.6 ? [{ fromA: angs[angs.length - 1], toA: angs[0] }] : [],
          rb: { path: G2.path, arm: G2.arm, exits: angs, back: back },
          real: { by: by2, backK: back ? exits.length + 1 : null, back: H(last.e, !last.f), key: leg.end.key } };
        var out2 = nameOf(ch2.a.h.e.tags), nEx = exits.length + (back ? 1 : 0);
        road.say.push([Math.max(1, len - 95), "I cirkulationsplatsen tar vi avfart nummer " + k2 + (out2 && out2 !== road.street ? " mot " + out2 : "") + "." +
          (nEx !== 4 ? " Den har " + nEx + " avfarter." : "") +
          (run.exam ? "" : k2 === 1 ? " Blinka höger redan när du kör in." : " Blinka höger när du har passerat avfarten före.")]);
        if (run.dest) road.gps = { to: run.dest, left: ch2.d != null ? len + ch2.d : null, exit: k2, into: out2 || "" };
      }
    }
    if (!jst && leg.kind === "dead") {
      // The end of a street, or of the map: round a compact turning circle right at the real cul-de-sac end.
      jst = { type: "round", turn: true, want: 4, good: "Snyggt vänt.", npcs: [],
        rb: { path: 6.5, arm: cutE, exits: [0, 90, 180], back: true },
        real: { by: {}, back: H(last.e, !last.f), key: leg.end.key } };
      road.say.push([Math.max(1, len - 80), (leg.end.edges.length <= 1 ? "Gatan tar slut där framme." : "Här tar kartan slut.") +
        " Vi kör runt vändplanen och tillbaka."]);
    }
    if (jst) steps.push(jst);
    else {
      road.finish = true;
      road.say.push([Math.max(1, len - 60), (leg.end.edges.length <= 1 ? "Gatan tar slut här." : "Här tar kartan slut.") + " Stanna vid kanten, så är vi klara. Bra kört!"]);
    }
    return steps;
  }
  // Who goes first where this road meets the others: signals and signs from the map, else the size of the roads.
  function ctrlAt(leg, last, arms) {
    var v = leg.end, mine = last.e.rank, others = -9, sideYields = false, myHuvud = !!(last.e.tags && last.e.tags.priority_road === "designated"), otherHuvud = false, tg = (v.node && v.node.tags) || {};
    // Out of a service road onto a street: an utfart, so we give way to all. Service roads to the side give way to us.
    if (last.e.service && arms.some(function (a) { return !a.h.e.service; })) return "utfart";
    if (!last.e.service && arms.every(function (a) { return a.h.e.service; })) return "huvud";
    arms.forEach(function (a) {
      if (a.h.e.service) return;
      others = Math.max(others, a.h.e.rank);
      if (a.h.e.tags && a.h.e.tags.priority_road === "designated") otherHuvud = true;
      var L = hline(a.h);
      L.pts.forEach(function (q, i) { if (i && L.cum[i] < 35 && q.tags && /^(stop|give_way)$/.test(q.tags.highway || "")) sideYields = true; });
    });
    if (tg.highway === "traffic_signals") return "ljus";
    if (/^(stop|give_way)$/.test(tg.highway || "")) {
      if (myHuvud && !otherHuvud) return "huvud";
      return (mine < others || otherHuvud) ? (tg.highway === "stop" ? "stopp" : "vaj") : "huvud";
    }
    if (myHuvud && !otherHuvud) return "huvud";
    if (!myHuvud && otherHuvud) return "vaj";
    if (sideYields) return "huvud";
    if (mine >= 3 && others <= 2) return "huvud";
    if (mine <= 2 && others >= 3) return "vaj";
    return "hoger";
  }

  // ---------- a drive ----------
  // The steps for a drive in the area: the first road, then one road and junction more each time the
  // car leaves a junction (steps.onExit, called by the course when a junction or roundabout is decided).
  function steps(area, opts) {
    var run = { area: area, jh: opts.jh, rbArm: opts.rbArm, env: null, limit: null, onHuvud: false, used: {}, prevUsed: {}, name: area.name || "", first: !opts.resync, exam: !!opts.exam };
    RR = area.rRoads || R_ROADS; RD = area.rDrive || R_DRIVE;
    if (opts.dest) { run.dest = opts.dest; run.dist = routeTo(area, opts.dest); }
    area.edges.forEach(function (e) { e.seen = 0; });
    LIVE = liveRoads(area);
    // Start on the street nearest the place, or nearest the spot picked on the satellite map (opts.at).
    var ax = opts.at ? opts.at.x : 0, ay = opts.at ? opts.at.y : 0, best = null, bd = 1e9;
    area.edges.forEach(function (e) {
      // A spot picked on the map may start on any drivable road there, service roads (industrial areas)
      // and short bits between junctions too; a place searched for starts on a proper street.
      if ((opts.resync ? e.len < 8 : opts.at ? e.len < 20 : e.rank < 1 || e.len < 60) || !(LIVE[e.i * 2] || LIVE[e.i * 2 + 1])) return;
      for (var i = 1; i < e.pts.length; i++) {
        var a = e.pts[i - 1], b = e.pts[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6;
        var f = Math.max(0, Math.min(1, ((ax - a.x) * dx + (ay - a.y) * dy) / l2)), x = a.x + dx * f, y = a.y + dy * f, d = Math.hypot(x - ax, y - ay);
        if (d < bd) { bd = d; best = { e: e, t: e.lf.cum[i - 1] + Math.sqrt(l2) * f, segA: headingOf(dx, dy) }; }
      }
    });
    var out = [];
    if (!best) return out;
    var dirs = [true, false].filter(function (f) { return LIVE[hk(H(best.e, f))]; }), f = pick(dirs);
    if (opts.heading != null && dirs.length > 1) {
      var dF = Math.abs(angDiff(best.segA, opts.heading)), dB = Math.abs(angDiff(best.segA + Math.PI, opts.heading));
      f = dF <= dB ? true : false;
    }
    var h = H(best.e, f), leg = legFrom(h), off = f ? best.t : best.e.len - best.t;
    var cutE = leg.kind === "junction" ? run.jh : leg.kind === "round" ? rbGeom(leg.end, run.rbArm).arm : 14;
    off = Math.max(0, Math.min(off, leg.line.len - cutE - (opts.resync ? 14 : 40)));
    var v0 = from(h), startCut = !opts.resync ? (v0.rb ? rbGeom(v0, run.rbArm).arm : v0.edges.length >= 3 ? run.jh : 0) : off;
    if (opts.resync || startCut > off || leg.line.len - startCut - cutE < 14) startCut = off;
    legSteps(run, leg, "start", startCut, null).forEach(function (s) { out.push(s); });
    out.start = out[0].start;   // the game's world is the map's: the course starts on the real road
    if (!opts.resync && out.length && out[0].type === "road" && off > startCut + 4) {
      out.startS = Math.max(4, Math.min(Math.max(4, out[0].len - 20), Math.round(off - startCut)));
      if (out[0].say) out[0].say = out[0].say.filter(function (sy) { return sy[0] === 0 || sy[0] >= out.startS - 4; });
    }
    out.onExit = function (pc, course) {
      var r = pc.st.real;
      if (!r) return;
      var k = pc.kind === "round" ? pc.exitK : pc.dir, arm = pc.kind !== "round" && r.list && pc.armIdx != null ? r.list[pc.armIdx] : r.by[k];
      if (!arm && pc.kind === "round" && (r.backK ? k === r.backK : k === 4)) arm = { h: r.back };
      if (!arm) {   // the game let the car out where the map has no road: the nearest real one
        var ks = Object.keys(r.by).map(Number).sort(function (x, y) { return Math.abs(x - k) - Math.abs(y - k); });
        arm = ks.length ? r.by[ks[0]] : { h: r.back };
      }
      if (run.dest && k !== pc.st.want) run.recalc = true;   // a wrong turn: the next road says so
      course.steps.length = course.i;
      legSteps(run, legFrom(arm.h), pc.kind === "round" ? "round" : "junction", 0, course.endP).forEach(function (s) { course.steps.push(s); });
    };
    return out;
  }

  // The drivable street nearest a point, for the start picker: its name (or "") and how far away it is.
  function nearStreet(area, x, y) {
    var best = null, bd = 1e9;
    RR = area.rRoads || R_ROADS; RD = area.rDrive || R_DRIVE;
    var live = liveRoads(area);   // the same roads a drive may start on (steps, with opts.at)
    area.edges.forEach(function (e) {
      if (e.len < 20 || !(live[e.i * 2] || live[e.i * 2 + 1])) return;
      for (var i = 1; i < e.pts.length; i++) {
        var a = e.pts[i - 1], b = e.pts[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6;
        var f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)), d = Math.hypot(a.x + dx * f - x, a.y + dy * f - y);
        if (d < bd) { bd = d; best = e; }
      }
    });
    return best ? { name: nameOf(best.tags), d: bd } : null;
  }

  window.RIKTIG = { heights: heights, hAt: hAt, width: widthOf, search: search, load: load, loadFile: loadFile, streets: streets, routeTo: routeTo, routePath: routePath, examGoals: examGoals, steps: steps, nearStreet: nearStreet };
})();
