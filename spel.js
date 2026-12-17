// Övningskörning: a small top-down driving game with a driving instructor.
// The world is in metres. A heading a points along (sin a, -cos a), so 0 is up
// on the screen and a right turn adds PI/2. The player's car follows the
// course (a chain of pieces) along its distance s; d is its sideways offset
// from the centre of its lane, plus to the right. Pieces are built ahead of
// the car; at a junction the next piece is built once the car picks a way.
"use strict";
(function () {
  var COL = {
    grass: "#5e8242", grassDark: "#4e7037", walk: "#c6c2b8", curb: "#aaa69c", asph: "#4c5056", paint: "#f6f7f2",
    red: "#e03832", blue: "#286ee0", yellow: "#f8c628", silver: "#b0b4ba", grey: "#787c82", white: "#eceef0",
    green: "#2e9660", orange: "#ffa61e", glass: "#303a4a", tree: "#365e2a", treeLight: "#487838",
    houses: ["#9c3b32", "#d9be78", "#e0dbd0", "#a85d46", "#8c9ea8", "#cbb99f", "#e6e3da", "#9aa893"],
    roofs: ["#7a3c2c", "#3a3f46", "#8c4a33", "#2f343b", "#5c3b32"]
  };
  var HW = 3.5;            // half width of a two-lane road; a lane is 3.5 m
  var RC = 6;              // corner radius at junctions
  var JH = HW + RC;        // half size of a junction square
  var ARM = 95;            // length drawn of a junction's side roads
  var RB = { outer: 14, island: 7.5, path: 10.75, arm: 36 };  // roundabout
  var DEG = Math.PI / 180;
  var KMH = 3.6;
  var CAR = { hl: 2.25, hw: 0.95 };

  // ---------- small helpers ----------
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function toG(P, u, w) {
    var c = Math.cos(P.a), s = Math.sin(P.a);
    return { x: P.x + u * c + w * s, y: P.y + u * s - w * c };
  }
  function headingOf(dx, dy) { return Math.atan2(dx, -dy); }
  function angDiff(a, b) { var d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
  function rng(seed) { var x = ((seed * 9301 + 49297) % 233280 + 233280) % 233280; return function () { x = (x * 9301 + 49297) % 233280; return x / 233280; }; }
  function rot(p, deg) { var c = Math.cos(deg * DEG), s = Math.sin(deg * DEG); return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }; }

  // A polyline with distances, in world or local coordinates.
  function Poly(pts) {
    pts = pts.filter(function (q, i) { return i === 0 || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 1e-3; });
    this.pts = pts; this.cum = [0];
    for (var i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    this.len = this.cum[this.cum.length - 1];
  }
  Poly.prototype.at = function (t) {
    var p = this.pts, c = this.cum, n = p.length, i;
    if (t <= 0) i = 0;
    else if (t >= this.len) i = n - 2;
    else { var lo = 0, hi = n - 1; while (hi - lo > 1) { var m = (lo + hi) >> 1; if (c[m] <= t) lo = m; else hi = m; } i = lo; }
    var seg = c[i + 1] - c[i] || 1e-6, f = (t - c[i]) / seg;
    var dx = p[i + 1].x - p[i].x, dy = p[i + 1].y - p[i].y;
    return { x: p[i].x + dx * f, y: p[i].y + dy * f, a: headingOf(dx, dy) };
  };
  // Local (u right, w forward) points to world, around pose C.
  function polyG(C, local) { return new Poly(local.map(function (q) { return toG(C, q.x, q.y); })); }
  function arcPts(cx, cy, r, a0, a1, step) {
    var out = [], n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (step || 6)));
    for (var i = 0; i <= n; i++) { var a = (a0 + (a1 - a0) * i / n) * DEG; out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }); }
    return out;
  }
  function bez(p0, c, p1, n) {
    var out = [];
    for (var i = 1; i < n; i++) { var t = i / n, k = 1 - t; out.push({ x: k * k * p0.x + 2 * k * t * c.x + t * t * p1.x, y: k * k * p0.y + 2 * k * t * c.y + t * t * p1.y }); }
    return out;
  }

  // ---------- junction and roundabout paths (local: u right, w forward) ----------
  // Through a junction for traffic entering from the bottom arm in the right lane.
  function turnLocal(turn, lead, tail) {
    var pts = [{ x: 1.75, y: -JH - lead }];
    if (turn === 0) { pts.push({ x: 1.75, y: -JH }, { x: 1.75, y: JH }, { x: 1.75, y: JH + tail }); }
    else if (turn === 1) { pts = pts.concat(arcPts(JH, -JH, JH - 1.75, 180, 90, 10).map(function (q) { return q; })); pts.push({ x: JH + tail, y: -1.75 }); }
    else { pts = pts.concat(arcPts(-JH, -JH, JH + 1.75, 0, 90, 6)); pts.push({ x: -JH - tail, y: 1.75 }); }
    return pts;
  }
  // The same path for traffic from arm alpha (degrees, local math angle: 0 right, 90 ahead, 180 left, 270 back).
  function turnFromArm(alpha, turn, lead, tail) {
    return turnLocal(turn, lead, tail).map(function (q) { return rot(q, alpha - 270); });
  }
  // Through a real crossing (st.jx): from arm ain to arm aout at any angles, a smooth curve from the
  // right lane in to the right lane out.
  function jxLocal(ain, aout, lead, tail) {
    var p1 = laneIn(ain, JH), p2 = laneOut(aout, JH), k = Math.max(2, 0.45 * Math.hypot(p2.x - p1.x, p2.y - p1.y));
    var c1 = { x: p1.x - Math.cos(ain * DEG) * k, y: p1.y - Math.sin(ain * DEG) * k }, c2 = { x: p2.x - Math.cos(aout * DEG) * k, y: p2.y - Math.sin(aout * DEG) * k };
    var pts = [laneIn(ain, JH + lead), p1];
    for (var i = 1; i <= 12; i++) {
      var t = i / 12, m = 1 - t;
      pts.push({ x: m * m * m * p1.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t * t * t * p2.x, y: m * m * m * p1.y + 3 * m * m * t * c1.y + 3 * m * t * t * c2.y + t * t * t * p2.y });
    }
    pts.push(laneOut(aout, JH + tail));
    return pts;
  }
  // Roundabout path from arm ain to arm aout (degrees), traffic going anticlockwise as seen from above.
  function laneIn(a, t) { return { x: t * Math.cos(a * DEG) - 1.75 * Math.sin(a * DEG), y: t * Math.sin(a * DEG) + 1.75 * Math.cos(a * DEG) }; }
  function laneOut(a, t) { return { x: t * Math.cos(a * DEG) + 1.75 * Math.sin(a * DEG), y: t * Math.sin(a * DEG) - 1.75 * Math.cos(a * DEG) }; }
  // g: the roundabout's size (RB, or a real one's from the map: rbGeom). off: the angle the way in and
  // out take to join the ring, the same length of curve whatever the size.
  function rbGeom(st) {
    if (!st || !st.rb) return RB;
    var path = st.rb.path;
    return { path: path, outer: path + 3.25, island: Math.max(2, path - 3.25), arm: st.rb.arm, off: 30 * RB.path / path };
  }
  function rbOff(g) { return g.off || 30; }
  function ringAt(th, g) { g = g || RB; return { x: g.path * Math.cos(th * DEG), y: g.path * Math.sin(th * DEG) }; }
  function roundLocal(ain, thEnd, aout, lead, tail, g) {
    g = g || RB;
    var off = rbOff(g), th0 = ain + off, o3 = g.outer + 3, p0 = g.path + 0.25;
    var pts = [laneIn(ain, g.arm + lead), laneIn(ain, o3)];
    pts = pts.concat(bez(laneIn(ain, o3), laneIn(ain, p0), ringAt(th0, g), 5));
    pts = pts.concat(arcPts(0, 0, g.path, th0, thEnd, Math.min(5, 5 * RB.path / g.path)));
    if (aout !== null) {
      pts = pts.concat(bez(ringAt(thEnd, g), laneOut(aout, p0), laneOut(aout, o3), 5));
      pts.push(laneOut(aout, o3), laneOut(aout, g.arm + tail));
    }
    return pts;
  }
  function ringEnd(ain, aout, g) { var off = rbOff(g || RB), th = aout - off; while (th <= ain + off) th += 360; return th; }

  // ---------- the course ----------
  function Course(steps, game) {
    this.steps = steps; this.i = 0; this.game = game;
    this.pieces = []; this.signs = []; this.feats = [];
    this.endS = 0; this.endP = steps.start ? { x: steps.start.x, y: steps.start.y, a: steps.start.a } : { x: 0, y: 0, a: 0 }; this.pending = null;
    this.env = "stad"; this.limit = 50;
  }
  Course.prototype.build = function () {
    while (!this.pending && this.i < this.steps.length) {
      var st = this.steps[this.i++];
      if (st.decide) {
        if (this.a0 == null) this.a0 = this.pieces.length ? this.pieces[0].P.a : this.endP.a;
        chooseWay(st, Math.round(angDiff(this.endP.a, this.a0) / (Math.PI / 2)));
      }
      var pc = makePiece(st, this, this.steps[this.i]);
      pc.index = this.pieces.length;
      this.pieces.push(pc);
      if (pc.open) { this.pending = pc; break; }
      this.endS += pc.len; this.endP = pc.endPose();
    }
  };
  Course.prototype.close = function (pc) {
    this.pending = null; this.endS = pc.s0 + pc.len; this.endP = pc.endPose();
    if (this.steps.onExit) this.steps.onExit(pc, this);
    this.build();
    if (typeof updateGpsPath === "function" && G && G.gps) updateGpsPath();
  };
  Course.prototype.pieceAt = function (s) {
    for (var i = this.pieces.length - 1; i >= 0; i--) if (s >= this.pieces[i].s0) return this.pieces[i];
    return this.pieces[0];
  };
  Course.prototype.poseAt = function (s) { var pc = this.pieceAt(s); return pc.poseAt(s - pc.s0); };
  Course.prototype.addSign = function (s, sg, env) {
    var pc = this.pieces.length ? this.pieceAt(s) : null;
    if (pc && (pc.kind === "junction" || pc.kind === "round") && pc.index > 0) pc = this.pieces[pc.index - 1];
    var er = pc && pc.kind === "road" ? eR(pc) + (pc.parking ? 2.5 : 0) : 1.75;
    var baseU = env === "stad" ? 3.3 : env === "mv" ? 6.2 : 4.4;
    var u = sg.u != null ? sg.u : Math.max(baseU, er + (env === "stad" ? 1.25 : 2.35));
    if (!sg.pos) {
      var clash = this.signs.some(function (o) { return !o.pos && Math.abs(o.s - s) < 3.8 && Math.abs(o.u - u) < 1.1; });
      if (clash) s += (pc && pc.kind === "road" && s + 4.5 > pc.s0 + pc.len - 3) ? -4.5 : 4.5;
    }
    this.signs.push({ s: s, code: sg.code, speed: sg.speed, u: u, img: sg.code ? signImg(sg.code) : null, pos: sg.pos || null });
  };

  function basePiece(st, course, kind) {
    var pc = {
      kind: kind, st: st, course: course, s0: course.endS, P: course.endP, env: st.env || course.env, limit: st.limit || course.limit,
      lanes: st.lanes || [0], said: {}, faultsAt: 0
    };
    course.env = pc.env; course.limit = pc.limit;
    pc.poseAt = function (t) { var q = toG(pc.P, 0, t); return { x: q.x, y: q.y, a: pc.P.a }; };
    pc.endPose = function () { return pc.poseAt(pc.len); };
    pc.at = function (u, w) { var q = toG(pc.P, u, w); q.a = pc.P.a; return q; };
    (st.signs || []).forEach(function (sg) { course.addSign(pc.s0 + sg.s, sg, pc.env); });
    return pc;
  }

  function makePiece(st, course, next) {
    if (st.type === "junction") return makeJunction(st, course);
    if (st.type === "round") return makeRound(st, course);
    var pc = basePiece(st, course, st.type === "mv" ? "mv" : "road");
    pc.len = st.len;
    if (st.bend) bendPiece(pc, st.bend, st.pts);
    else { var rel = autoBend(st, pc); if (rel) bendPiece(pc, rel); }
    pc.center = st.center || (pc.env === "stad" && st.small ? "none" : "dash");
    pc.warnEnd = next && (next.type === "junction" || next.type === "round");
    pc.solid = st.solid || [];
    pc.isSolid = function (t) { for (var i = 0; i < pc.solid.length; i++) if (t >= pc.solid[i][0] && t <= pc.solid[i][1]) return true; return pc.center === "solid"; };
    // Real houses are placed when first needed, so the junction after the road is there to keep clear of.
    if (st.real) Object.defineProperty(pc, "decor", { configurable: true,
      get: function () { return this._decor || (this._decor = realDecor(this)); }, set: function (v) { this._decor = v; } });
    else pc.decor = makeDecor(pc);
    if (st.zebra) course.feats.push({ kind: "zebra", s: pc.s0 + st.zebra.s, pc: pc, peds: st.zebra.peds || [], started: false, bike: !!st.zebra.bike });
    if (st.rail) course.feats.push({ kind: "rail", s: pc.s0 + st.rail.s, pc: pc, state: "open", t: 0 });
    if (st.bus) course.feats.push({ kind: "bus", s: pc.s0 + st.bus.s, pc: pc });
    (st.bumps || []).forEach(function (b) { course.feats.push({ kind: "bump", s: pc.s0 + b, pc: pc }); });
    if (st.parking) pc.parking = st.parking;
    return pc;
  }

  // Made-up roads bend too, a new way every time: a sum of smooth waves that starts and ends
  // pointing straight ahead (so junctions after it sit as planned) and never turns sharper than
  // a real road of that kind would (about 120 m radius on a country road, 300 m on a motorway).
  // The first stretch (the road also shown behind the start) and stretches built for exact
  // manoeuvres (parking, ramps, road works, bus stops) stay straight.
  function autoBend(st, pc) {
    var L = st.len, env = pc.env;
    if (!pc.course.pieces.length || !L || L < 90 || st.park || st.parking || st.acc || st.dec || st.pocket || st.works || st.bus || st.tram || st.brakeTest || st.finish) return null;
    var R = Math.random, mv = pc.kind === "mv", stad = env === "stad";
    if (R() < (mv ? 0.35 : stad ? 0.45 : 0.1)) return null;
    var rMin = mv ? 300 : stad ? 90 : 120, want = mv ? 0.09 : stad ? 0.14 : 0.5;
    var waves = [], kMax = L > 250 && !mv ? 3 : L > 150 ? 2 : 1, k;
    for (k = 1; k <= kMax; k++) waves.push({ k: k, a: (R() * 2 - 1) * want / k });
    var n = Math.round(L / 2) + 1, rel = [], i, maxCurve = 0;
    for (i = 0; i < n; i++) {
      var x = i / (n - 1), v = 0;
      waves.forEach(function (w) { v += w.a * Math.sin(Math.PI * w.k * x); });
      rel.push(v * Math.sin(Math.PI * x));
    }
    for (i = 1; i < n; i++) maxCurve = Math.max(maxCurve, Math.abs(rel[i] - rel[i - 1]) / 2);
    var scale = maxCurve > 1 / rMin ? 1 / (rMin * maxCurve) : 1;
    if (maxCurve * scale < 0.0006) return null;   // too slight to see: keep it straight
    return rel.map(function (v) { return v * scale; });
  }
  // A road with real bends: st.bend holds its heading every 2 m, from the start (riktig.js makes them).
  // A real road may carry its exact points too (pts: x, y every 2 m, ending in the next junction's socket),
  // used as they are so the road lands exactly; adding up the headings would drift a little.
  function bendPiece(pc, rel, pts) {
    var DW = 2, n = rel.length, P = pc.P, xs = [P.x], ys = [P.y], as = [P.a], i;
    if (pts && pts.length !== n * 2) pts = null;
    for (i = 1; i < n; i++) {
      var am = P.a + (rel[i - 1] + rel[i]) / 2;
      if (pts) { xs.push(pts[i * 2]); ys.push(pts[i * 2 + 1]); }
      else { xs.push(xs[i - 1] + Math.sin(am) * DW); ys.push(ys[i - 1] - Math.cos(am) * DW); }
      as.push(P.a + rel[i]);
    }
    pc.len = (n - 1) * DW;
    pc.poseAt = function (t) {
      var f = clamp(t, 0, pc.len) / DW, k = Math.min(n - 2, Math.floor(f)); f -= k;
      var q = { x: xs[k] + (xs[k + 1] - xs[k]) * f, y: ys[k] + (ys[k + 1] - ys[k]) * f, a: as[k] + (as[k + 1] - as[k]) * f };
      var e = t < 0 ? t : t > pc.len ? t - pc.len : 0;   // past the ends the road goes on straight
      if (e) { q.x += Math.sin(q.a) * e; q.y -= Math.cos(q.a) * e; }
      return q;
    };
    pc.at = function (u, w) { var q = pc.poseAt(w); return { x: q.x + u * Math.cos(q.a), y: q.y + u * Math.sin(q.a), a: q.a }; };
    // It is drawn in straight bits, a new one each time the road has turned about four degrees.
    var segs = [0];
    for (i = 1; i < n; i++) {
      var k0 = segs[segs.length - 1];
      if (i === n - 1 || Math.abs(rel[i] - rel[k0]) > 0.07 || (i - k0) * DW >= 40) segs.push(i);
    }
    pc.segs = segs.map(function (k) { return k * DW; });
  }
  // ---------- the real map around the car: every street and house, not only the road driven ----------
  // So nothing seems to appear out of nowhere: side streets, the roads past a junction and all the
  // houses are there from the start. The houses are the map's own shapes; only those the game's
  // road would run over are left out.
  function mapArea() { return G && G.lesson.real && realArea && realArea.grid ? realArea : null; }
  function edgeBox(e) {
    if (!e.bb) { var b = [1e9, 1e9, -1e9, -1e9]; (e.dpts || e.pts).forEach(function (q) { b[0] = Math.min(b[0], q.x); b[1] = Math.min(b[1], q.y); b[2] = Math.max(b[2], q.x); b[3] = Math.max(b[3], q.y); }); e.bb = b; }
    return e.bb;
  }
  // The real streets the game's road already lays (it may lie a little beside the map's line just
  // after a junction): drawing both would show two roads side by side.
  function mapDriven() {
    var set = {};
    G.course.pieces.forEach(function (pc) { (pc.st.edges || []).forEach(function (i) { set[i] = true; }); });
    return set;
  }
  function mapEdgesNear(A, x, y, r, all) {
    var drv = all ? {} : mapDriven();
    return (A.allE || (A.allE = A.edges.concat(A.lines || []))).filter(function (e) { var b = edgeBox(e); return !(e.i != null && drv[e.i]) && b[2] > x - r && b[0] < x + r && b[3] > y - r && b[1] < y + r; });
  }
  function mapHousesNear(A, x, y, r, all) {
    var out = [], gx0 = Math.floor((x - r) / 60), gx1 = Math.floor((x + r) / 60), gy0 = Math.floor((y - r) / 60), gy1 = Math.floor((y + r) / 60);
    for (var gx = gx0; gx <= gx1; gx++) for (var gy = gy0; gy <= gy1; gy++) (A.grid[gx + "," + gy] || []).forEach(function (h) { if (all || !h.hide) out.push(h); });
    return out;
  }
  function mapRoadWidth(e) { return e.w || (e.w = Math.round(Math.max(5.6, Math.min(9, window.RIKTIG.width(e))) * 10) / 10); }
  // A road piece's edges across it, the car's lane middle at 0: 1.75 and -5.25 on the game's own 7 m
  // roads; a real street (st.eR, st.eL from its width and lanes on the map) keeps the lanes and moves the edges.
  // The ground's height under game metres (x, y) on a real map with hills (0 elsewhere), and the
  // slope along the car's heading (0.08 is 8 % uphill), kept within 15 %.
  function hAt(x, y) { var A = mapArea(); return A && A.hg ? window.RIKTIG.hAt(A.hg, x, y) : 0; }
  function slopeAt(p) {
    var A = mapArea();
    if (!A || !A.hg) return 0;
    var fx = Math.sin(p.a), fy = -Math.cos(p.a);
    return clamp((hAt(p.x + fx * 4, p.y + fy * 4) - hAt(p.x - fx * 4, p.y - fy * 4)) / 8, -0.15, 0.15);
  }
  function eR(pc) { return pc.st && pc.st.eR != null ? pc.st.eR : 1.75; }
  function eL(pc) { return pc.st && pc.st.eL != null ? pc.st.eL : -5.25; }
  // The two lanes my way on a road with st.my 2, left one first: the second is on the right of the
  // car's lane (two-way road) or on its left (one-way road).
  function laneDs(pc) { return pc.st.opp ? [0, 3.5] : [-3.5, 0]; }
  // A painted lane arrow at u across, w along (pointing ahead), with a head for each way it allows.
  function laneArrow(u, w, ways) {
    ctx.strokeStyle = COL.paint; ctx.fillStyle = COL.paint; ctx.lineWidth = 0.25; ctx.lineCap = "butt";
    var y0 = -(w - 2.4), y1 = -(w + 0.6);
    ctx.beginPath(); ctx.moveTo(u, y0); ctx.lineTo(u, y1); ctx.stroke();
    var head = function (x, y, dx, dy) {
      ctx.beginPath(); ctx.moveTo(x + dx * 0.9, y + dy * 0.9); ctx.lineTo(x - dy * 0.45, y + dx * 0.45); ctx.lineTo(x + dy * 0.45, y - dx * 0.45); ctx.closePath(); ctx.fill();
    };
    if (ways.indexOf(0) >= 0) { ctx.beginPath(); ctx.moveTo(u, y1); ctx.lineTo(u, y1 - 0.6); ctx.stroke(); head(u, y1 - 0.6, 0, -1); }
    [1, -1].forEach(function (s) {
      if (ways.indexOf(s) < 0) return;
      ctx.beginPath(); ctx.moveTo(u, y1 + 0.3); ctx.lineTo(u + s * 0.7, y1 + 0.3); ctx.stroke(); head(u + s * 0.7, y1 + 0.3, s, 0);
    });
  }
  // Pavement only along bigger town streets; rural roads (60+) have none, small residential streets have a narrow gravel edge.
  function mapWalk(e) {
    var ms = parseInt((e.tags && e.tags.maxspeed) || "", 10) || 0;
    if (e.rank >= 6 || ms >= 60) return 0;
    return e.rank >= 2 ? 5.2 : 1.2;
  }
  // Whether point q is inside house h, or closer to its walls than m.
  function nearHouse(h, q, m) {
    var P = h.pts, n = P.length, inside = false, i, j;
    if (!h.bb) { h.bb = [1e9, 1e9, -1e9, -1e9]; P.forEach(function (a) { h.bb[0] = Math.min(h.bb[0], a.x); h.bb[1] = Math.min(h.bb[1], a.y); h.bb[2] = Math.max(h.bb[2], a.x); h.bb[3] = Math.max(h.bb[3], a.y); }); }
    if (q.x < h.bb[0] - m || q.x > h.bb[2] + m || q.y < h.bb[1] - m || q.y > h.bb[3] + m) return false;
    for (i = 0, j = n - 1; i < n; j = i++) {
      var a = P[i], b = P[j];
      if ((a.y > q.y) !== (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
      var dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-6, f = clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / l2, 0, 1);
      if (Math.hypot(a.x + dx * f - q.x, a.y + dy * f - q.y) < m) return true;
    }
    return inside;
  }
  function hideMapHouses(A, pts, margin, treeMargin) {
    var m = margin != null ? margin : 2.2, tm = treeMargin != null ? treeMargin : 1.0;
    pts.forEach(function (q) {
      mapHousesNear(A, q.x, q.y, 60).forEach(function (h) { if (!h.hide && nearHouse(h, q, m)) { h.hide = true; A.hideVer = (A.hideVer || 0) + 1; } });
      mapTreesNear(A, q.x, q.y, 8).forEach(function (t) { if (!t.hide && Math.hypot(t.x - q.x, t.y - q.y) < t.r * 0.45 + tm) t.hide = true; });
    });
  }
  // Street segments by 60 m square, for asking quickly whether a spot is on a street.
  function segGrid(A) {
    if (A.segs) return A.segs;
    var g = A.segs = {};
    A.edges.concat(A.lines || []).forEach(function (e) {
      var rw = mapRoadWidth(e) / 2, w = rw + mapWalk(e) / 2, P = e.dpts || e.pts;
      for (var i = 1; i < P.length; i++) {
        var a = P[i - 1], b = P[i], sg = { a: a, b: b, w: w, rw: rw };
        var x0 = Math.floor((Math.min(a.x, b.x) - 10) / 60), x1 = Math.floor((Math.max(a.x, b.x) + 10) / 60);
        var y0 = Math.floor((Math.min(a.y, b.y) - 10) / 60), y1 = Math.floor((Math.max(a.y, b.y) + 10) / 60);
        for (var gx = x0; gx <= x1; gx++) for (var gy = y0; gy <= y1; gy++) (g[gx + "," + gy] = g[gx + "," + gy] || []).push(sg);
      }
    });
    return g;
  }
  function onStreet(A, x, y, m) {
    return (segGrid(A)[Math.floor(x / 60) + "," + Math.floor(y / 60)] || []).some(function (s) {
      var dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l2 = dx * dx + dy * dy || 1e-6, f = clamp(((x - s.a.x) * dx + (y - s.a.y) * dy) / l2, 0, 1);
      return Math.hypot(s.a.x + dx * f - x, s.a.y + dy * f - y) < s.w + m;
    });
  }
  function onRealAsphalt(A, x, y, m) {
    var pad = m || 0;
    return (segGrid(A)[Math.floor(x / 60) + "," + Math.floor(y / 60)] || []).some(function (s) {
      var dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l2 = dx * dx + dy * dy || 1e-6, f = clamp(((x - s.a.x) * dx + (y - s.a.y) * dy) / l2, 0, 1);
      return Math.hypot(s.a.x + dx * f - x, s.a.y + dy * f - y) < s.rw + pad;
    });
  }
  function pickSpecies(r, forestBias) {
    var v = r();
    if (forestBias) return v < 0.48 ? "spruce" : v < 0.72 ? "pine" : v < 0.86 ? "birch" : "leaf";
    return v < 0.14 ? "spruce" : v < 0.26 ? "pine" : v < 0.56 ? "birch" : "leaf";
  }
  function cellTrees(A, k) {
    var T = A.trees || (A.trees = {});
    if (T[k]) return T[k];
    var out = T[k] = [];
    (A.grid[k] || []).forEach(function (h) {
      var r = rng(h.id % 100000 + 7), rad = 0;
      h.pts.forEach(function (q) { rad = Math.max(rad, Math.hypot(q.x - h.cx, q.y - h.cy)); });
      if (rad > 48) return;
      var n = rad > 25 ? (r() < 0.25 ? 1 : r() < 0.65 ? 2 : 3) : (r() < 0.2 ? 1 : r() < 0.55 ? 2 : r() < 0.85 ? 3 : 4);
      for (var i = 0; i < n; i++) {
        var ang = r() * Math.PI * 2, d = rad + 2.5 + r() * 9, kind = pickSpecies(r, false);
        var t = { x: h.cx + Math.cos(ang) * d, y: h.cy + Math.sin(ang) * d, r: 1.7 + r() * 1.6, kind: kind, sp: kind === "spruce", id: h.id * 3 + i };
        if (onStreet(A, t.x, t.y, t.r + 0.4)) continue;
        if (mapHousesNear(A, t.x, t.y, 20, true).some(function (o) { return nearHouse(o, t, t.r * 0.65); })) continue;
        out.push(t);
      }
      // Garden bushes & shrubs near house corners for lush Swedish yards.
      var nb = rad > 25 ? 1 : 2 + Math.floor(r() * 2);
      for (var bi = 0; bi < nb; bi++) {
        var bang = r() * Math.PI * 2, bd = rad + 1.4 + r() * 5.5;
        var b = { x: h.cx + Math.cos(bang) * bd, y: h.cy + Math.sin(bang) * bd, r: 0.75 + r() * 0.65, kind: "bush", id: h.id * 5 + bi + 100 };
        if (onStreet(A, b.x, b.y, b.r + 0.5)) continue;
        if (mapHousesNear(A, b.x, b.y, 16, true).some(function (o) { return nearHouse(o, b, b.r * 0.45); })) continue;
        out.push(b);
      }
    });
    forestTrees(A, k, out);
    // The map's own trees, where it has them (street trees, tree rows, single trees in yards).
    ((A.treeGrid || {})[k] || []).forEach(function (q) {
      var r = rng(q.id + 11), kind = pickSpecies(r, false);
      var t = { x: q.x, y: q.y, r: 1.9 + r() * 1.4, kind: kind, sp: kind === "spruce", id: 900000 + q.id };
      if (onStreet(A, t.x, t.y, 0.25)) return;
      if (mapHousesNear(A, t.x, t.y, 20, true).some(function (o) { return nearHouse(o, t, 0.4); })) return;
      out.push(t);
    });
    return out;
  }
  function inPoly(P, x, y) {
    for (var i = 0, j = P.length - 1, c = false; i < P.length; j = i++) {
      if ((P[i].y > y) !== (P[j].y > y) && x < (P[j].x - P[i].x) * (y - P[i].y) / (P[j].y - P[i].y) + P[i].x) c = !c;
    }
    return c;
  }
  function landsNear(A, x0, y0, x1, y1) { return (A.lands || []).filter(function (l) { return l.bb[2] > x0 && l.bb[0] < x1 && l.bb[3] > y0 && l.bb[1] < y1; }); }
  var LAND = { ind: "#95988e", forest: "#3f632e", scrub: "#53763e", park: "#658c48", field: "#a8b068", parking: "#585d64", water: "#1d3c4a", pitch: "#4d8e3e" };
  function drawLands(A, x, y, r) {
    var ls = landsNear(A, x - r, y - r, x + r, y + r);
    ["ind", "field", "park", "scrub", "forest", "parking", "water", "pitch"].forEach(function (k) {
      ls.forEach(function (l) {
        if (l.k !== k) return;
        var tracePoly = function () { ctx.beginPath(); l.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.closePath(); };
        tracePoly();
        var fillC = G_SNOW ? (k === "water" ? LAND.water : k === "parking" ? "#686e75" : k === "ind" ? "#b6bbc0" : k === "forest" ? "#4b6250" : "#dde3e8") : LAND[k];
        ctx.fillStyle = fillC; ctx.fill();
        if (k === "pitch") {
          ctx.save(); ctx.clip();
          var P2 = l.pts, bL2 = 0, ang2 = 0;
          for (var p2i = 0; p2i < P2.length; p2i++) {
            var p2a = P2[p2i], p2b = P2[(p2i + 1) % P2.length], p2dx = p2b.x - p2a.x, p2dy = p2b.y - p2a.y, p2l = Math.hypot(p2dx, p2dy);
            if (p2l > bL2) { bL2 = p2l; ang2 = Math.atan2(p2dy, p2dx); }
          }
          var p2cx = (l.bb[0] + l.bb[2]) * 0.5, p2cy = (l.bb[1] + l.bb[3]) * 0.5;
          var ca2 = Math.cos(ang2), sa2 = Math.sin(ang2), fu0 = 1e9, fu1 = -1e9, fv0 = 1e9, fv1 = -1e9;
          for (var q2i = 0; q2i < P2.length; q2i++) {
            var q2dx = P2[q2i].x - p2cx, q2dy = P2[q2i].y - p2cy;
            var fu = q2dx * ca2 + q2dy * sa2, fv = -q2dx * sa2 + q2dy * ca2;
            if (fu < fu0) fu0 = fu; if (fu > fu1) fu1 = fu; if (fv < fv0) fv0 = fv; if (fv > fv1) fv1 = fv;
          }
          if (fu1 - fu0 > 24 && fv1 - fv0 > 14 && !G_SNOW) {
            ctx.translate(p2cx, p2cy); ctx.rotate(ang2);
            var pw = fu1 - fu0 - 4, ph = fv1 - fv0 - 4, uc = (fu0 + fu1) * 0.5, vc = (fv0 + fv1) * 0.5;
            ctx.strokeStyle = "rgba(255,255,255,0.78)"; ctx.lineWidth = 0.25;
            ctx.strokeRect(uc - pw / 2, vc - ph / 2, pw, ph);
            ctx.beginPath();
            ctx.moveTo(uc, vc - ph / 2); ctx.lineTo(uc, vc + ph / 2);
            ctx.moveTo(uc + Math.min(7.5, ph * 0.16), vc);
            ctx.arc(uc, vc, Math.min(7.5, ph * 0.16), 0, Math.PI * 2);
            ctx.stroke();
            var boxD = Math.min(13, pw * 0.16), boxW = Math.min(28, ph * 0.45);
            ctx.strokeRect(uc - pw / 2, vc - boxW / 2, boxD, boxW);
            ctx.strokeRect(uc + pw / 2 - boxD, vc - boxW / 2, boxD, boxW);
          }
          ctx.restore();
          tracePoly();
          ctx.strokeStyle = "rgba(255,255,255,0.7)"; ctx.lineWidth = 0.35; ctx.stroke();
        }
        if (k === "water") {
          ctx.save(); ctx.clip();
          var rx0 = Math.max(l.bb[0], x - r), rx1 = Math.min(l.bb[2], x + r), ry0 = Math.max(l.bb[1], y - r), ry1 = Math.min(l.bb[3], y + r);
          ctx.strokeStyle = "rgba(195,222,240,0.08)"; ctx.lineWidth = 0.28; ctx.beginPath();
          for (var wy = Math.floor(ry0 / 3.5) * 3.5; wy <= ry1; wy += 3.5) {
            var offW = (Math.round(wy / 3.5) % 2) * 5.5;
            for (var wx = Math.floor(rx0 / 11) * 11 + offW; wx <= rx1; wx += 11) {
              ctx.moveTo(wx, wy); ctx.lineTo(wx + 6.5, wy);
            }
          }
          ctx.stroke(); ctx.restore();
          tracePoly();
          ctx.strokeStyle = G_SNOW ? "#9ea4aa" : "#8e8c84"; ctx.lineWidth = 1.4; ctx.stroke();
        }
        if (k === "parking") {
          ctx.save(); ctx.clip();
          if (painting3d) { ctx.fillStyle = asphPattern(ctx, G.weather); ctx.fillRect(Math.max(l.bb[0], x - r), Math.max(l.bb[1], y - r), Math.min(l.bb[2], x + r) - Math.max(l.bb[0], x - r), Math.min(l.bb[3], y + r) - Math.max(l.bb[1], y - r)); }
          var bestL = 0, ang = 0, P = l.pts;
          for (var pi = 0; pi < P.length; pi++) {
            var pa = P[pi], pb = P[(pi + 1) % P.length], pdx = pb.x - pa.x, pdy = pb.y - pa.y, pl = Math.hypot(pdx, pdy);
            if (pl > bestL) { bestL = pl; ang = Math.atan2(pdy, pdx); }
          }
          var pcx = (l.bb[0] + l.bb[2]) * 0.5, pcy = (l.bb[1] + l.bb[3]) * 0.5;
          var ca = Math.cos(ang), sa = Math.sin(ang), u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
          for (var qi = 0; qi < P.length; qi++) {
            var qdx = P[qi].x - pcx, qdy = P[qi].y - pcy;
            var qu = qdx * ca + qdy * sa, qv = -qdx * sa + qdy * ca;
            if (qu < u0) u0 = qu; if (qu > u1) u1 = qu; if (qv < v0) v0 = qv; if (qv > v1) v1 = qv;
          }
          if (u1 - u0 > 8 && v1 - v0 > 8 && !G_SNOW) {
            ctx.translate(pcx, pcy); ctx.rotate(ang);
            ctx.strokeStyle = "rgba(244,244,238,0.42)"; ctx.lineWidth = 0.14; ctx.beginPath();
            var stepV = 11.5;
            for (var vr = Math.ceil(v0 / stepV) * stepV; vr < v1 - 2.5; vr += stepV) {
              ctx.moveTo(u0, vr); ctx.lineTo(u1, vr);
              for (var ur = Math.ceil(u0 / 2.7) * 2.7; ur <= u1; ur += 2.7) {
                ctx.moveTo(ur, vr); ctx.lineTo(ur, vr + 5.0);
              }
            }
            ctx.stroke();
          }
          ctx.restore();
          tracePoly();
          ctx.strokeStyle = G_SNOW ? "#c2c7cd" : "#aba8a0"; ctx.lineWidth = 0.55; ctx.stroke();
        }
      });
    });
  }
  // Trees in forests, scrub and parks: on a loose grid inside the area, never on a street or in a house;
  // and scattered Swedish trees on verges, lawns and between blocks.
  function forestTrees(A, k, out) {
    var xy = k.split(",").map(Number), x0 = xy[0] * 60, y0 = xy[1] * 60;
    var all = landsNear(A, x0, y0, x0 + 60, y0 + 60), ls = all.filter(function (l) { return l.k === "forest" || l.k === "scrub" || l.k === "park"; });
    var r = rng(xy[0] * 7919 + xy[1] * 104729 + 3);
    // Grass the map says nothing about (verges, yards, between blocks): lush trees and shrubs off the streets.
    for (var sx = 0; sx < 60; sx += 14) for (var sy = 0; sy < 60; sy += 14) {
      var roll = r();
      if (roll > 0.52) continue;
      var isBush = roll > 0.36;
      var skind = isBush ? "bush" : pickSpecies(r, false);
      var st = { x: x0 + sx + r() * 13, y: y0 + sy + r() * 13, r: isBush ? (0.8 + r() * 0.65) : (1.7 + r() * 1.6), kind: skind, sp: skind === "spruce", id: Math.floor(r() * 1e6) };
      if (all.some(function (q) { return inPoly(q.pts, st.x, st.y); }) || onStreet(A, st.x, st.y, st.r + (isBush ? 1.6 : 2.4))) continue;
      if (mapHousesNear(A, st.x, st.y, 20, true).some(function (o) { return nearHouse(o, st, st.r + 0.7); })) continue;
      out.push(st);
    }
    if (!ls.length) return;
    for (var gx = 0; gx < 60; gx += 9) for (var gy = 0; gy < 60; gy += 9) {
      var tx = x0 + gx + r() * 8, ty = y0 + gy + r() * 8;
      var l = ls.find(function (q) { return inPoly(q.pts, tx, ty) && q.k !== "park"; }) || ls.find(function (q) { return inPoly(q.pts, tx, ty); });
      if (!l || (l.k === "scrub" && r() < 0.45) || (l.k === "park" && r() < 0.7)) continue;
      var tkind = pickSpecies(r, l.k === "forest");
      var t = { x: tx, y: ty, r: 1.8 + r() * 1.7, kind: tkind, sp: tkind === "spruce", id: Math.floor(r() * 1e6) };
      if (onStreet(A, t.x, t.y, t.r * 0.8)) continue;
      if (mapHousesNear(A, t.x, t.y, 20, true).some(function (o) { return nearHouse(o, t, t.r * 0.55); })) continue;
      out.push(t);
    }
  }
  function mapTreesNear(A, x, y, r) {
    var out = [];
    for (var gx = Math.floor((x - r) / 60); gx <= Math.floor((x + r) / 60); gx++)
      for (var gy = Math.floor((y - r) / 60); gy <= Math.floor((y + r) / 60); gy++) cellTrees(A, gx + "," + gy).forEach(function (t) { out.push(t); });
    return out;
  }
  // Parked cars placed neatly inside real parking lots so car parks look alive in 2D and 3D.
  var PARK_COLS = ["#d8dce2", "#3a404a", "#2b5c9e", "#9e3333", "#6d747e", "#2d6a4f", "#c99b3b", "#1f2328"];
  function cellParked(A, k) {
    var P = A.parked || (A.parked = {});
    if (P[k]) return P[k];
    var out = P[k] = [];
    var xy = k.split(",").map(Number), x0 = xy[0] * 60, y0 = xy[1] * 60;
    var lots = landsNear(A, x0, y0, x0 + 60, y0 + 60).filter(function (l) { return l.k === "parking"; });
    if (!lots.length) return out;
    var r = rng(xy[0] * 3571 + xy[1] * 104729 + 19);
    lots.forEach(function (lot) {
      var bestL = 0, ang = 0;
      for (var i = 1; i < lot.pts.length; i++) {
        var dx = lot.pts[i].x - lot.pts[i - 1].x, dy = lot.pts[i].y - lot.pts[i - 1].y, l = Math.hypot(dx, dy);
        if (l > bestL) { bestL = l; ang = headingOf(dx, dy); }
      }
      var ca = Math.cos(ang), sa = Math.sin(ang);
      for (var gx = x0 + 4; gx < x0 + 60; gx += 7.5) for (var gy = y0 + 4; gy < y0 + 60; gy += 7.5) {
        if (r() > 0.42) continue;
        var px = gx + (r() - 0.5) * 1.4, py = gy + (r() - 0.5) * 1.4;
        if (!inPoly(lot.pts, px, py)) continue;
        // Keep all four corners strictly inside the parking lot polygon so cars never overhang onto grass.
        var okLot = true;
        [[-1.1, -2.3], [1.1, -2.3], [-1.1, 2.3], [1.1, 2.3]].forEach(function (c) {
          if (!inPoly(lot.pts, px + c[0] * ca + c[1] * sa, py + c[0] * sa - c[1] * ca)) okLot = false;
        });
        if (!okLot) continue;
        if (onStreet(A, px, py, 3.0)) continue;
        if (mapHousesNear(A, px, py, 16, true).some(function (o) { return nearHouse(o, { x: px, y: py }, 2.6); })) continue;
        out.push({ x: px, y: py, a: ang + (r() < 0.5 ? 0 : Math.PI), color: PARK_COLS[Math.floor(r() * PARK_COLS.length)], id: Math.floor(r() * 1e6) });
      }
    });
    return out;
  }
  function mapParkedNear(A, x, y, r) {
    var out = [];
    for (var gx = Math.floor((x - r) / 60); gx <= Math.floor((x + r) / 60); gx++)
      for (var gy = Math.floor((y - r) / 60); gy <= Math.floor((y + r) / 60); gy++) cellParked(A, gx + "," + gy).forEach(function (c) { out.push(c); });
    return out;
  }
  function mapBusStopsNear(A, x, y, r) {
    if (!A || !A.busGrid) return [];
    var out = [];
    for (var gx = Math.floor((x - r) / 60); gx <= Math.floor((x + r) / 60); gx++)
      for (var gy = Math.floor((y - r) / 60); gy <= Math.floor((y + r) / 60); gy++) (A.busGrid[gx + "," + gy] || []).forEach(function (b) { out.push(b); });
    return out;
  }
  function drawMap(x, y, r, all, part) {
    var A = mapArea();
    if (!A) return;
    if (!part || part === "ground") {
      drawLands(A, x, y, r);
      if (A.paths && A.paths.length) {
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        A.paths.forEach(function (p) {
          if (p.bb[2] < x - r || p.bb[0] > x + r || p.bb[3] < y - r || p.bb[1] > y + r) return;
          ctx.beginPath(); p.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
          if (p.k === "cycleway") {
            ctx.strokeStyle = G_SNOW ? "#c8cdd3" : "#8a8d86"; ctx.lineWidth = 2.8; ctx.stroke();
            ctx.strokeStyle = G_SNOW ? "#7a8088" : "#6c6160"; ctx.lineWidth = 2.2; ctx.stroke();
          } else {
            ctx.strokeStyle = G_SNOW ? "#d5dbe0" : "#b8b3a6"; ctx.lineWidth = 1.7; ctx.stroke();
          }
        });
      }
      if (A.rails && A.rails.length) {
        ctx.lineCap = "butt"; ctx.lineJoin = "round";
        A.rails.forEach(function (rl) {
          if (rl.bb[2] < x - r || rl.bb[0] > x + r || rl.bb[3] < y - r || rl.bb[1] > y + r) return;
          ctx.strokeStyle = "#8a8074"; ctx.lineWidth = 4.2;
          ctx.beginPath(); rl.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.stroke();
        });
      }
      // Urban paved stone aprons around town/commercial buildings and driveways for residential villas.
      var watAreas = landsNear(A, x - r, y - r, x + r, y + r).filter(function (l) { return l.k === "water"; });
      mapHousesNear(A, x, y, r, all).forEach(function (h) {
        if (h.hide && !all) return;
        var P = h.pts, n = P.length;
        if (h._area == null) {
          var ar = 0;
          for (var hi = 0; hi < n; hi++) { var ha = P[hi], hb = P[(hi + 1) % n]; ar += ha.x * hb.y - hb.x * ha.y; }
          h._area = Math.abs(ar) / 2; h._sgn = ar > 0 ? 1 : -1;
        }
        var big = h._area, bt = h.btype || "";
        var isUrban = big >= 220 || /^(apartments|office|school|hospital|public|commercial|retail|industrial|warehouse|supermarket)$/.test(bt);
        if (isUrban) {
          ctx.beginPath();
          for (var vi = 0; vi < n; vi++) {
            var vx = P[vi].x - h.cx, vy = P[vi].y - h.cy, vd = Math.hypot(vx, vy) || 1;
            var px = P[vi].x + vx / vd * 3.0, py = P[vi].y + vy / vd * 3.0;
            if (vi) ctx.lineTo(px, py); else ctx.moveTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = G_SNOW ? "#d8dde2" : "#b4b1a9"; ctx.fill();
          ctx.strokeStyle = G_SNOW ? "#c2c7cd" : "#9b9890"; ctx.lineWidth = 0.35; ctx.stroke();
        } else if (big >= 55 && !/^(garage|garages|shed|carport|outbuilding|church|chapel)$/.test(bt)) {
          var bestE = null, maxL = 0;
          for (var ei = 0; ei < n; ei++) {
            var ea = P[ei], eb = P[(ei + 1) % n], edx = eb.x - ea.x, edy = eb.y - ea.y, el = Math.hypot(edx, edy);
            if (el > maxL) { maxL = el; bestE = { mx: (ea.x + eb.x) * 0.5, my: (ea.y + eb.y) * 0.5, ang: Math.atan2(edy, edx), ox: edy / (el || 1) * h._sgn, oy: -edx / (el || 1) * h._sgn }; }
          }
          if (bestE && !watAreas.some(function (w) { return inPoly(w.pts, bestE.mx + bestE.ox * 3, bestE.my + bestE.oy * 3); })) {
            var dy0 = bestE.ox * -Math.sin(bestE.ang) + bestE.oy * Math.cos(bestE.ang) > 0 ? 0 : -4.5;
            var dvCols = G_SNOW ? ["#cfd5db", "#c8ced4", "#bcc2c8"] : ["#9c8d82", "#a0a29e", "#7e8082"];
            ctx.save(); ctx.translate(bestE.mx, bestE.my); ctx.rotate(bestE.ang);
            ctx.fillStyle = dvCols[h.id % 3];
            ctx.fillRect(-1.7, dy0, 3.4, 4.5);
            ctx.strokeStyle = G_SNOW ? "#b6bcc2" : "#6c6962"; ctx.lineWidth = 0.14;
            ctx.strokeRect(-1.7, dy0, 3.4, 4.5);
            ctx.restore();
          }
        }
      });
    }
    var es = part === "things" ? [] : mapEdgesNear(A, x, y, r, all);
    var activeRbs = all ? [] : G.course.pieces.filter(function (pc) { return pc.kind === "round" && !pc.st.turn; });
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    [[COL.walk, 1], [COL.asph, 0]].forEach(function (pass) {
      if (part && (part === "ground") !== (pass[1] === 1)) return;
      ctx.strokeStyle = pass[0];
      es.forEach(function (e) {
        // Roundabout rings drawn by drawRound should not have OSM sidewalks or ring asphalt cutting across them.
        if (e.ring && (pass[1] === 1 || activeRbs.some(function (rb) { return e.pts.some(function (q) { return Math.hypot(q.x - rb.C.x, q.y - rb.C.y) < rb.g.outer + 28; }); }))) return;
        var wk = mapWalk(e);
        if (pass[1] && !wk) return;
        ctx.lineWidth = mapRoadWidth(e) + pass[1] * wk; ctx.beginPath();
        (e.dpts || e.pts).forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.stroke();
      });
      if (A.turns && A.turns.length) {
        A.turns.forEach(function (tn) {
          if (tn.x < x - r - 10 || tn.x > x + r + 10 || tn.y < y - r - 10 || tn.y > y + r + 10) return;
          disc(pass[1] ? (G_SNOW ? "#c8cdd3" : "#96948c") : COL.asph, tn.x, tn.y, pass[1] ? 8.4 : 7.8);
        });
      }
    });
    ctx.lineCap = "butt"; ctx.lineJoin = "miter";
    if (part && part !== "things") return;
    if (A.rails && A.rails.length) {
      ctx.save(); ctx.lineCap = "butt"; ctx.lineJoin = "round";
      A.rails.forEach(function (rl) {
        if (rl.bb[2] < x - r || rl.bb[0] > x + r || rl.bb[3] < y - r || rl.bb[1] > y + r) return;
        ctx.beginPath(); rl.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.setLineDash([0.45, 0.95]); ctx.strokeStyle = "#6b5440"; ctx.lineWidth = 2.6; ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = "#2f3338"; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.strokeStyle = "#7c766c"; ctx.lineWidth = 1.0; ctx.stroke();
      });
      ctx.restore();
    }
    if (!store.view3d || all) {
      mapParkedNear(A, x, y, r).forEach(function (c) {
        ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.a);
        ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.fillRect(-0.82, -2.05, 1.85, 4.3);
        ctx.fillStyle = c.color; rr(-0.9, -2.1, 1.8, 4.2, 0.45); ctx.fill();
        ctx.fillStyle = COL.glass; ctx.fillRect(-0.7, -0.95, 1.4, 1.6);
        ctx.restore();
      });
    }
    var path = function (h, dx, dy, k) {
      ctx.beginPath();
      h.pts.forEach(function (q, i) { var px = h.cx + (q.x - h.cx) * k + dx, py = h.cy + (q.y - h.cy) * k + dy; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
      ctx.closePath();
    };
    if (painting3d) {
      if (!G_NIGHT && G.weather !== "rain") {
        var sx = -0.68, sy = -0.37;
        ctx.fillStyle = "rgba(10,18,14,0.24)";
        mapHousesNear(A, x, y, r, all).forEach(function (h) {
          if (h.hide && !all) return;
          var big = h._area || 150, hEst = h.h || (big >= 240 ? 9.5 : 4.8), shL = Math.min(9.5, hEst * 0.55);
          path(h, sx * shL, sy * shL, 1); ctx.fill();
        });
        ctx.fillStyle = "rgba(10,18,12,0.23)";
        var shAng = Math.atan2(sy, sx);
        mapTreesNear(A, x, y, r).forEach(function (t) {
          if (t.hide && !all) return;
          ctx.beginPath();
          ctx.ellipse(t.x + sx * t.r * 0.65, t.y + sy * t.r * 0.65, t.r * 1.15, t.r * 0.88, shAng, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    } else {
      mapHousesNear(A, x, y, r, all).forEach(function (h) {
        var roof = COL.roofs[Math.floor(h.id / 7) % COL.roofs.length];
        path(h, 0.9, 1.1, 1); ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.fill();
        path(h, 0, 0, 1); ctx.fillStyle = COL.houses[h.id % COL.houses.length]; ctx.fill();
        path(h, 0, 0, 0.86); ctx.fillStyle = roof; ctx.fill();
        path(h, -0.25, -0.25, 0.5); ctx.fillStyle = "rgba(255,255,255,0.10)"; ctx.fill();
      });
      mapTreesNear(A, x, y, r).forEach(function (t) {
        if (t.hide && !all) return;
        var c1 = t.kind === "spruce" ? "#294f2e" : t.kind === "pine" ? "#355e36" : t.kind === "birch" ? "#548a42" : COL.tree;
        var c2 = t.kind === "spruce" ? "#38683b" : t.kind === "pine" ? "#457544" : t.kind === "birch" ? "#72ad58" : COL.treeLight;
        disc("rgba(0,0,0,0.18)", t.x + 0.5, t.y + 0.7, t.r); disc(c1, t.x, t.y, t.r); disc(c2, t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.55);
      });
    }
    mapBusStopsNear(A, x, y, r).forEach(function (b) {
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a);
      if (b.shelter) {
        ctx.fillStyle = "rgba(0,0,0,0.2)"; ctx.fillRect(-0.65, -2.05, 1.5, 4.3);
        ctx.fillStyle = "#3a4048"; ctx.fillRect(-0.75, -2.1, 1.5, 4.2);
        ctx.fillStyle = "#7cb5d6"; ctx.fillRect(-0.55, -1.8, 1.1, 3.6);
      }
      disc("#1d5cb8", -0.5, -2.5, 0.55); disc("#f8c628", -0.5, -2.5, 0.34);
      ctx.restore();
    });
  }
  // Houses from the map, and trees where there is room.
  function realDecor(pc) {
    var MA = realArea && realArea.grid ? realArea : null;
    var st = pc.st, r = rng(pc.s0 * 7 + 13), out = (MA ? [] : st.houses || []).map(function (d) {
      var o = Object.assign({}, d);
      o.c = COL.houses[d.id % COL.houses.length]; o.roof = COL.roofs[Math.floor(d.id / 7) % COL.roofs.length];
      return o;
    });
    var busy = function (u, w) { return out.some(function (d) { return d.t === "house" && u > d.u - 3 && u < d.u + d.dep + 3 && w > d.w - 3 && w < d.w + d.len + 3; }); };
    // On a real map, all trees come deterministically from the 500 m tiled map layer (cellTrees/forestTrees),
    // so never spawn extra per-piece trees here that would pop in when crossing a junction.
    if (!MA) {
      var n = pc.env === "stad" ? (out.length > 2 ? 0 : pc.len / 30) : pc.len / 10;
      for (var i = 0; i < n; i++) {
        var side = r() < 0.5 ? 1 : -1, w = 6 + r() * (pc.len - 12), u = side > 0 ? 7 + r() * 22 : -11 - r() * 22;
        if (!busy(u, w)) out.push({ t: "tree", u: u, w: w, r: 1.6 + r() * 1.8 });
      }
    }
    // Nothing may stand on another road: real junctions are drawn with straight arms, so a house
    // beside one real street can land on another street's arm, or on a house already there.
    var pts = roadPoints(pc), homes = [];
    pc.course.pieces.forEach(function (q) { if (q !== pc && q._decor) q._decor.forEach(function (d) { if (d.t === "house" && !d.gone) homes.push(houseFrame(q, d)); }); });
    out = out.filter(function (d) {
      if (d.t === "tree") {
        var q = pc.at(d.u, d.w);
        return !pts.some(function (p) { return Math.hypot(p.x - q.x, p.y - q.y) < d.r + 5; });
      }
      var f = houseFrame(pc, d);
      if (pts.some(function (p) { return inFrame2(f, p, 6); })) return false;
      return !homes.some(function (h) { return f.corners.some(function (c) { return inFrame2(h, c, 0.3); }) || h.corners.some(function (c) { return inFrame2(f, c, 0.3); }); });
    });
    // The new road, and the junction after it, clear away houses placed earlier that they run over.
    var mine = [], roadEdges = [];
    for (var t = 0; t <= pc.len; t += 3) {
      mine.push(pc.at(-1.75, t));
      roadEdges.push(pc.at(0, t), pc.at(eR(pc), t), pc.at(eL(pc), t));
    }
    pc.course.pieces.forEach(function (q) {
      if (q.index > pc.index) {
        mine = mine.concat(piecePoints(q));
        if (MA && q.kind === "junction") roadEdges.push(q.C);
      }
    });
    if (MA) {
      hideMapHouses(MA, roadEdges, 0.85, 0.25);
      hideMapHouses(MA, mine, 1.85, 1.15);
    }
    pc.course.pieces.forEach(function (q) {
      if (q === pc || !q._decor) return;
      q._decor.forEach(function (d) {
        if (d.t !== "house" || d.gone) return;
        var f = houseFrame(q, d);
        if (mine.some(function (p) { return inFrame2(f, p, 6); })) { d.gone = true; if (d.obj) d.obj.visible = false; }
      });
    });
    // On a winding road nothing may stand on another part of it.
    if (pc.segs) out = out.filter(function (d) {
      var w0 = d.w, w1 = d.w + (d.len || 0), pts = d.t === "house" ? [[d.u, w0], [d.u + d.dep, w0], [d.u, w1], [d.u + d.dep, w1], [d.u + d.dep / 2, (w0 + w1) / 2]] : [[d.u, d.w]];
      pts = pts.map(function (k) { return pc.at(k[0], k[1]); });
      for (var t = 0; t <= pc.len; t += 3) {
        if (t > w0 - 12 && t < w1 + 12) continue;
        var c = pc.poseAt(t);
        for (var j = 0; j < pts.length; j++) if (Math.hypot(pts[j].x - c.x, pts[j].y - c.y) < 7.5) return false;
      }
      return true;
    });
    return out;
  }
  function houseFrame(pc, d) {
    var q = pc.at(d.u + d.dep / 2, d.w + d.len / 2), f = { x: q.x, y: q.y, a: q.a, hu: d.dep / 2, hw: d.len / 2 };
    f.corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].map(function (k) { return toG(q, k[0] * f.hu, k[1] * f.hw); });
    return f;
  }
  function inFrame2(f, p, m) {
    var dx = p.x - f.x, dy = p.y - f.y, c = Math.cos(f.a), s = Math.sin(f.a);
    return Math.abs(dx * c + dy * s) < f.hu + m && Math.abs(dx * s - dy * c) < f.hw + m;
  }
  // Points every 3 m along the roads laid near a piece: other road pieces, junctions with their arms, roundabouts.
  function roadPoints(pc) {
    var out = [];
    pc.course.pieces.forEach(function (q) {
      if (q !== pc && Math.hypot(q.P.x - pc.P.x, q.P.y - pc.P.y) < 450 + (q.len || 0) + pc.len) out = out.concat(piecePoints(q));
    });
    return out;
  }
  function piecePoints(q) {
    var out = [], t, r;
    if (q.kind === "road" || q.kind === "mv") for (t = 0; t <= q.len; t += 3) out.push(q.at(-1.75, t));
    else if (q.kind === "junction") {
      var jArm = q.st.real ? 4 : ARM;
      (q.st.jx ? [270].concat(q.st.jx.arms.map(function (a) { return a.a; })) : [270, 0, 90, 180]).forEach(function (al) {
        if (!q.st.jx && al !== 270 && !q.arms[al]) return;
        for (r = 0; r <= JH + (al === 270 ? 0 : jArm); r += 3) out.push(toG(q.C, Math.cos(al * DEG) * r, Math.sin(al * DEG) * r));
      });
    } else if (q.kind === "round") {
      var rArm = q.st.real ? 2 : ARM;
      q.armList.concat([270]).forEach(function (al) {
        for (r = 0; r <= q.g.arm + (al === 270 ? 0 : rArm); r += 3) out.push(toG(q.C, Math.cos(al * DEG) * r, Math.sin(al * DEG) * r));
      });
      for (r = 0; r < 36; r++) out.push(toG(q.C, Math.cos(r * 10 * DEG) * q.g.outer, Math.sin(r * 10 * DEG) * q.g.outer));
    }
    return out;
  }
  function makeDecor(pc) {
    var r = rng(pc.s0 * 7 + 13), out = [];
    if (pc.kind === "mv") {
      for (var w = 10; w < pc.len - 5; w += 14 + r() * 30) out.push({ t: "tree", u: 16 + r() * 22, w: w, r: 2 + r() * 2 });
      for (w = 10; w < pc.len - 5; w += 14 + r() * 30) out.push({ t: "tree", u: -30 - r() * 20, w: w, r: 2 + r() * 2 });
      return out;
    }
    var margin = 16;
    if (pc.env === "stad") {
      [1, -1].forEach(function (side) {
        var w = margin;
        while (w < pc.len - margin - 8) {
          var len = 10 + r() * 12; if (w + len > pc.len - margin) break;
          if (pc.st.tram && w < pc.st.tram.s + 8 && w + len > pc.st.tram.s - 8) { w = pc.st.tram.s + 9; continue; }
          var dep = 8 + r() * 6, off = (side > 0 ? 1.75 + 2.6 + (pc.parking ? 2.5 : 0) : 5.25 + 2.6) + 1.5 + r() * 2;
          out.push({ t: "house", u: side > 0 ? off : -off - dep, w: w, len: len, dep: dep, c: COL.houses[Math.floor(r() * COL.houses.length)], roof: COL.roofs[Math.floor(r() * COL.roofs.length)] });
          w += len + 2 + r() * 6;
        }
      });
    } else {
      for (var i = 0; i < pc.len / 9; i++) {
        var side = r() < 0.5 ? 1 : -1, ww = margin + r() * (pc.len - 2 * margin);
        out.push({ t: "tree", u: side > 0 ? 7 + r() * 22 : -11 - r() * 22, w: ww, r: 1.6 + r() * 1.8 });
      }
      if (r() < 0.5) out.push({ t: "field", u: 12 + r() * 6, w: margin + 10, len: Math.max(20, pc.len - 2 * margin - 20), dep: 40 });
    }
    return out;
  }

  // A crossroads or T-junction. Its path is set when the car reaches its edge.
  function makeJunction(st, course) {
    var pc = basePiece(st, course, "junction");
    pc.open = true; pc.len = 0;
    pc.arms = { 0: st.right !== false, 90: st.fwd !== false, 180: st.left !== false };
    pc.C = (function () { var q = toG(pc.P, -1.75, JH); return { x: q.x, y: q.y, a: pc.P.a }; })();
    pc.ctrl = st.ctrl;
    pc.want = st.want || 0;
    pc.npcs = [];
    pc.spawned = false;
    if (pc.ctrl === "ljus") pc.light = { ph: "green", t: 0, triggered: false };
    pc.poseAt = function (t) {
      if (pc.poly) return pc.poly.at(t);
      var q = toG(pc.P, 0, t); return { x: q.x, y: q.y, a: pc.P.a };
    };
    pc.endPose = function () { return pc.poly.at(pc.poly.len); };
    if (st.ctrl === "stopp") course.addSign(pc.s0 - 1, { code: "B2" }, pc.env);
    if (st.ctrl === "vaj" && !st.utfart) course.addSign(pc.s0 - 1, { code: "B1" }, pc.env);
    // Signs for one arm: they stand where that road starts and face the cars turning into it.
    (st.armSigns || []).forEach(function (as) {
      var al = armOf(as.arm);
      if (st.jx) { var ai = -1, dd = { right: 1, fwd: 0, left: -1 }[as.arm], bd = 1e9, mid = al;
        st.jx.arms.forEach(function (a, i) { var d = Math.abs(angDiff(a.a * DEG, mid * DEG)); if (a.dir === dd && !a.ok && d < bd) { bd = d; ai = i; } });
        if (ai >= 0) al = st.jx.arms[ai].a; }
      var dir = { x: Math.cos(al * DEG), y: Math.sin(al * DEG) }, rn = { x: dir.y, y: -dir.x };
      var q = toG(pc.C, dir.x * (JH + 1.5) + rn.x * (HW + 1.6), dir.y * (JH + 1.5) + rn.y * (HW + 1.6));
      course.addSign(pc.s0, { code: as.code, pos: { x: q.x, y: q.y, a: pc.C.a + (90 - al) * DEG } }, pc.env);
    });
    return pc;
  }

  function makeRound(st, course) {
    var pc = basePiece(st, course, "round");
    pc.open = true;
    pc.want = st.want || 2;
    var g = pc.g = rbGeom(st);
    pc.C = (function () { var q = toG(pc.P, -1.75, g.arm); return { x: q.x, y: q.y, a: pc.P.a }; })();
    var th0 = 270 + rbOff(g);
    // The exits in the order they come (a real roundabout's from the map, else right, ahead, left), then
    // the way back. Exit k is the k-th; past the last the count goes on round the second lap.
    pc.armList = st.rb ? st.rb.exits.slice() : [0, 90, 180];
    if (!st.rb || st.rb.back) pc.armList.push(270);
    pc.nExits = pc.armList.length;
    // Before an exit is chosen the path goes round twice.
    pc.loop = polyG(pc.C, roundLocal(270, th0 + 720, null, 0, 0, g));
    pc.poly = pc.loop; pc.len = pc.loop.len;
    pc.joinT = new Poly(roundLocal(270, th0 + 1, null, 0, 0, g)).len;
    pc.exitAt = [];
    for (var k = 1; k < pc.nExits * 2; k++) {
      var a = pc.armList[(k - 1) % pc.nExits], th = a - rbOff(g);
      while (th <= th0) th += 360;
      if (k > pc.nExits) th += 360;
      pc.exitAt.push({ k: k, a: a, th: th, t: new Poly(roundLocal(270, th, null, 0, 0, g)).len });
    }
    pc.npcs = []; pc.spawned = false;
    pc.poseAt = function (t) { return pc.poly.at(t); };
    pc.endPose = function () { return pc.poly.at(pc.poly.len); };
    if (st.turn) return pc;   // a turning circle at the end of a street (real roads): no signs
    var prevPc = course.pieces[course.pieces.length - 1];
    var rEdge = prevPc && prevPc.kind === "road" ? eR(prevPc) + (prevPc.parking ? 2.5 : 0) : 1.75;
    var uB1 = Math.max(pc.env === "stad" ? 3.3 : 4.4, rEdge + (pc.env === "stad" ? 1.25 : 2.35));
    var sSign = pc.s0 + Math.min(g.arm - g.outer - 3.5, g.arm - 15);
    course.addSign(sSign, { code: "B1", u: uB1 }, pc.env);
    course.addSign(sSign, { code: "D3", u: uB1 + 1.4 }, pc.env);
    return pc;
  }

  // ---------- sign pictures ----------
  var imgCache = {};
  function signImg(code) {
    if (!imgCache[code]) { var im = new Image(); im.src = "signs/" + code + ".png"; imgCache[code] = im; }
    return imgCache[code];
  }

  // ---------- vehicles and walkers ----------
  var nextId = 1;
  function PathCar(o) {
    this.id = nextId++; this.mode = "path"; this.kind = o.kind || "car"; this.s = o.s; this.d = o.d || 0; this.td = this.d;
    this.dir = o.dir || 1; this.v = o.v != null ? o.v : 0; this.vt = o.vt != null ? o.vt : this.v; this.color = o.color || pickColor();
    this.vtAt = o.vtAt || null; this.blink = 0; this.siren = this.kind === "amb"; this.parked = !!o.parked; this.ttl = o.ttl || 0;
    var dims = { car: [2.2, 0.9], bus: [6, 1.25], truck: [7.5, 1.25], amb: [2.8, 1.0], tractor: [2.0, 1.1], bike: [0.9, 0.35], horse: [1.2, 0.4], police: [2.3, 0.92], cone: [0.25, 0.25] }[this.kind];
    this.yaw = o.yaw || 0; if (o.blink) this.blink = o.blink;
    this.hl = dims[0]; this.hw = dims[1];
  }
  function PolyCar(o) {
    this.id = nextId++; this.mode = "poly"; this.kind = o.kind || "car"; this.poly = o.poly; this.t = o.t; this.v = o.v; this.vt = o.vt;
    this.color = o.color || pickColor(); this.prio = !!o.prio; this.canGo = o.canGo || function () { return true; };
    this.stopT = o.stopT; this.blink = o.blink || 0; this.hl = 2.2; this.hw = 0.9; this.owner = o.owner || null;
  }
  function Walker(o) {
    this.id = nextId++; this.mode = "walk"; this.kind = o.kind || "ped"; this.s = o.s; this.u = o.u; this.vu = o.vu || 0; this.vs = o.vs || 0; this.go = false;
    this.color = o.color || ["#d1495b", "#2e86ab", "#f18f01", "#6a4c93", "#3d9970"][this.id % 5];
    this.hl = this.kind === "moose" ? 1.4 : 0.35; this.hw = this.kind === "moose" ? 0.55 : 0.3;
    this.owner = o.owner || null; this.trigger = o.trigger; this.ttl = 0;
  }
  var palette = [COL.blue, COL.yellow, COL.silver, COL.white, "#2d6a4f", COL.grey, "#5a4fcf"];
  function pickColor() { return palette[Math.floor(Math.random() * palette.length)]; }

  // ---------- the game ----------
  var cv = document.getElementById("cv"), ctx = cv.getContext("2d");
  var W = 0, H = 0, DPR = 1;
  var G = null;                 // the running lesson
  var keys = { gas: false, brake: false, left: false, right: false };
  var touchUI = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
  var store = loadStore();

  function loadStore() {
    try { var o = JSON.parse(localStorage.getItem("korkort-spel") || "{}"); o.best = o.best || {}; return o; }
    catch (e) { return { best: {} }; }
  }
  function saveStore() { try { localStorage.setItem("korkort-spel", JSON.stringify(store)); } catch (e) { /* private mode */ } }

  var G_NIGHT = false, G_SNOW = false, painting3d = false;
  var BASE_COL = { grass: COL.grass, grassDark: COL.grassDark, walk: COL.walk, tree: COL.tree, treeLight: COL.treeLight, asph: COL.asph };
  function setWeather(w) {
    var snow = w === "snow" || w === "ice", prevSnow = G_SNOW;
    G_NIGHT = w === "night"; G_SNOW = snow;
    COL.grass = snow ? "#e6ebee" : BASE_COL.grass; COL.grassDark = snow ? "#d5dce0" : BASE_COL.grassDark;
    COL.walk = snow ? "#dfe3e6" : BASE_COL.walk; COL.treeLight = snow ? "#f2f5f7" : BASE_COL.treeLight;
    COL.tree = snow ? "#3b5a40" : BASE_COL.tree; COL.asph = w === "ice" ? "#687886" : snow ? "#5d6268" : BASE_COL.asph;
    if (prevSnow !== snow && typeof miniTiles !== "undefined") { miniTiles = {}; miniTileN = 0; miniT = -9; }
  }
  function applyCalm() { document.body.classList.toggle("calm", !!store.calm); }
  applyCalm();
  document.body.classList.toggle("touch", touchUI);

  function startLesson(idx) {
    var L = LESSONS[idx];
    var w = L.weather || (store.weather === "random" ? ["", "rain", "snow", "night"][Math.floor(Math.random() * 4)] : (store.weather || ""));
    setWeather(w);
    applyCalm();
    G = {
      idx: idx, lesson: L, weather: w, gfx: store.gfx || "auto", t: 0, npcs: [], faults: [], faultKeys: {}, msg: [], cur: null, curT: 0, lastSay: "", over: false, paused: false,
      p: { s: L.start ? L.start.s : 4, v: L.start ? L.start.v / KMH : 0, d: L.start ? L.start.d : 0, td: L.start ? L.start.d : 0,
           blink: 0, blinkS: -1e9, laneT: 0, a: 0, x: 0, y: 0, stillT: 0, overT: 0, leftT: 0, closeT: 0, hl: CAR.hl, hw: CAR.hw },
      cam: { x: 0, y: 0, a: 0, sc: 12 }, crashed: false, finishT: -1, factShown: {}, factNext: null, factT: 0, lastFact: -99
    };
    G.grip = L.grip || (w === "snow" ? 0.32 : w === "rain" ? 0.76 : 1.0);
    G.manual = !!L.manual || store.steer !== "auto";
    document.getElementById("pad").classList.toggle("auto", !G.manual);
    document.getElementById("pad").classList.toggle("drag", G.manual && store.steer === "drag");
    var sbEl = document.getElementById("steerBar");
    if (sbEl) sbEl.hidden = !(G.manual && store.steer === "drag");
    steerDrag = 0; if (steerKnobEl) steerKnobEl.style.transform = "";
    G.cruiseV = 0; G.gpGas = 0; G.gpBrake = 0; G.gpSteer = 0;
    document.getElementById("bl").setAttribute("aria-label", G.manual ? "Styr vänster" : "Blinka vänster");
    document.getElementById("br").setAttribute("aria-label", G.manual ? "Styr höger" : "Blinka höger");
    G.p.steer = 0;
    G.course = new Course(L.make ? L.make() : L.steps, G);
    G.course.build();
    if (G.course.steps && G.course.steps.startS > G.p.s) G.p.s = G.course.steps.startS;
    G.prevS = G.p.s;
    factEl.classList.remove("show");
    var pose = G.course.poseAt(G.p.s);
    G.cam.x = pose.x; G.cam.y = pose.y; G.cam.a = pose.a;
    G.p.a = pose.a; G.p.x = pose.x + Math.cos(pose.a) * G.p.d; G.p.y = pose.y + Math.sin(pose.a) * G.p.d;
    if (G.manual && !store.manualTipShown) {
      store.manualTipShown = true; saveStore();
      say(store.steer === "tilt" ? "Vrid mobilen som en ratt för att styra. Blinka med de små knapparna." :
        touchUI ? "Du styr själv med pilknapparna. Blinka med de små knapparna ovanför dem." :
        "Du styr själv med vänster- och högerpil (eller A och D). Blinka med Q och E.");
    }
    document.querySelector("#say .who").textContent = L.exam ? "INSPEKTÖREN" : "LÄRAREN";
    document.querySelector("#say .face").textContent = L.exam ? "📋" : "🧑‍🏫";
    document.getElementById("hb").hidden = w !== "night";
    G.rec = []; G.recT = 0; G.p.high = false; G.p.gear = "D"; G.aquaT = 0;
    G.revCam = false; G.revHide = false; G.rearObs = null;
    document.getElementById("rv").hidden = !G.manual;
    document.getElementById("revCam").hidden = true;
    G.gps = L.real ? realDest : null; G.gpsKey = null; G.gpsHud = null; G.nhKey = null;
    document.getElementById("mini").hidden = !L.real; miniSize();
    document.getElementById("osm").hidden = !L.real || !document.getElementById("mini").hidden;
    gameEl.classList.toggle("withMini", !!L.real);
    if (L.real && realArea && realArea.grid) {
      Object.keys(realArea.grid).forEach(function (k) { realArea.grid[k].forEach(function (h) { h.hide = false; }); });
      if (realArea.trees) Object.keys(realArea.trees).forEach(function (k) { realArea.trees[k].forEach(function (t) { t.hide = false; }); });
      realArea.hideVer = 0;
    }
    document.getElementById("gps").hidden = !G.gps;
    document.getElementById("navHint").hidden = true;
    document.getElementById("street").hidden = true;
    G.eco = { hardBrakes: 0, harshAccel: 0, brakeCd: 0, accelCd: 0, prevV: G.p.v };
    G.gpsPath = null; G.examGoals = null; G.examStage = 0;
    if (G.gps) updateGpsPath();
    sayText.textContent = ""; sayEl.className = "";
    show("game");
    ensureAudio();
    lastFrame = performance.now();
  }

  // ---------- instructor ----------
  var sayEl = document.getElementById("say"), sayText = document.getElementById("sayText");
  function say(text, tone, urgent) {
    if (!G) return;
    if (!tone) G.lastSay = text;
    if (urgent) { G.msg.length = 0; G.cur = null; if (window.speechSynthesis) speechSynthesis.cancel(); }
    // A warning goes first, so it is heard while it still helps.
    // The message it cuts off is said again right after, so no instruction is lost.
    if (tone === "warn") {
      if (G.cur && G.curT > 0 && G.cur.tone !== "warn") G.msg.unshift(G.cur);
      G.msg.unshift({ text: text, tone: tone }); G.curT = 0; if (window.speechSynthesis) speechSynthesis.cancel();
    }
    else G.msg.push({ text: text, tone: tone || "" });
  }
  function repeatSay() {
    if (!G) return;
    var text = G.lastSay || (G.cur && G.cur.text) || sayText.textContent;
    if (!text) return;
    sayText.textContent = text;
    sayEl.className = ""; void sayEl.offsetWidth; if (!store.calm) sayEl.classList.add("pop");
    if (window.speechSynthesis) speechSynthesis.cancel();
    speak(text);
  }
  document.getElementById("sayRepeat").addEventListener("pointerdown", function (e) { e.preventDefault(); e.stopPropagation(); repeatSay(); });
  function updateSay(dt) {
    G.curT -= dt;
    if ((!G.cur || G.curT <= 0) && G.msg.length) {
      G.cur = G.msg.shift();
      G.curT = Math.max(3.2, G.cur.text.length * 0.065);
      if (!G.cur.tone) G.lastSay = G.cur.text;
      sayText.textContent = G.cur.text;
      sayEl.className = G.cur.tone; void sayEl.offsetWidth; if (!store.calm) sayEl.classList.add("pop");
      speak(G.cur.text);
    }
  }
  // ---------- "Visste du att…": small facts that fit what is happening ----------
  // One at a time, at least 35 s apart, never right after a fault or close to a junction.
  var FACTS = {
    B1: "Väjningspliktsskylten är en triangel med spetsen nedåt. Hajtänderna i vägen visar var du stannar om det behövs.",
    B2: "Stoppskylten är åttakantig, så den går att känna igen även bakifrån eller när den är täckt av snö.",
    B3: "Den blå skylten för övergångsställe sitter vid själva övergångsstället. Blå fyrkantiga skyltar ger upplysningar.",
    B4: "Huvudled är en gul romb. Den gäller tills skylten Huvudled upphör kommer.",
    B5: "När huvudleden upphör gäller vanliga regler igen. I en korsning utan skyltar blir det högerregeln.",
    B6: "På skylten väjningsplikt mot mötande är den röda pilen din riktning: det är du som ska vänta.",
    C1: "Förbud mot infart är en röd rund skylt med en vågrät list. Den sitter ofta där en enkelriktad gata slutar.",
    C27: "Omkörningsförbudet gäller motorfordon med fler än två hjul. Cyklar och motorcyklar får du köra om.",
    C28: "Ett snett streck över en skylt betyder oftast att förbudet eller sträckan slutar.",
    C39: "Förbud att stanna och parkera gäller på den sida där skylten står, fram till nästa korsning om inget annat anges.",
    D1: "Blå runda skyltar är påbud. De talar om vad du måste göra, till exempel vilket håll du ska köra.",
    E1: "På motorväg får du inte vända, backa eller stanna, utom om det är nödvändigt.",
    E5: "Tättbebyggt område betyder 50 km/h, om ingen annan skylt säger något annat.",
    E6: "Utanför tättbebyggt område är grundhastigheten 70 km/h om inga skyltar visar annat.",
    E9: "I ett gångfartsområde får du bara parkera på platser som är särskilt utmärkta.",
    E19: "P-skylten betyder att parkering är tillåten. En tilläggstavla under den kan begränsa tiden.",
    E24: "Skylten för trafiksäkerhetskamera sitter före kameran, så att alla hinner se den och sakta in.",
    A9: "Varning för farthinder sitter före gupp och avsmalningar som ska få ner farten.",
    A10: "Varning för slirig väg varnar för att vägen kan vara hal, av till exempel is, löv eller lera.",
    A15: "Varning för barn sitter ofta nära skolor och lekplatser.",
    A19: "Tusentals viltolyckor sker varje år i Sverige. Ser du ett djur finns det ofta fler i närheten.",
    A20: "Vid vägarbeten är hastigheten ofta tillfälligt sänkt för att skydda dem som jobbar där.",
    A30: "Varning för cirkulationsplats sitter en bit före. I rondellen kör alla moturs.",
    A34: "Köer bildas ofta efter kurvor och backkrön. Släpp gasen tidigt, det sparar både bränsle och bromsar.",
    A35: "Tåg kan inte väja och har mycket lång bromssträcka. Därför sitter varningen långt före korsningen.",
    A39: "Kryssmärket sitter vid själva järnvägskorsningen."
  };
  var SITUATION_FACTS = {
    horse: "Hästar är flyktdjur. Gasa inte hårt och tuta inte nära en häst, och ge den gott om plats.",
    round: "Du behöver inte blinka när du kör in i en cirkulationsplats, men du ska blinka höger när du kör ut.",
    mv: "Ett fordon måste kunna köra i minst 40 km/h för att få köra på motorväg.",
    mv2: "Omkörning görs till vänster. I tät kö får det ändå gå fortare i högra körfältet än i det vänstra.",
    snow: "Bromssträckan på is kan bli flera gånger längre än på torr asfalt.",
    snow2: "Vinterdäck är krav från 1 december till 31 mars när det är vinterväglag.",
    rail: "Ett tåg i hög fart kan behöva över en kilometer för att stanna.",
    zebra: "Du får inte köra om ett fordon strax före ett övergångsställe.",
    bike: "Två cyklister får cykla bredvid varandra om det inte hindrar annan trafik.",
    police: "Ha alltid körkortet med dig när du kör. Polisen kan stoppa dig för kontroll när som helst.",
    accident: "Vid en olycka: varna andra, larma 112 och hjälp de skadade. Varningstriangeln ställs en bit bakom bilen.",
    light: "Gult blinkande trafikljus betyder att signalen är ur funktion. Då gäller skyltarna och de vanliga reglerna."
  };
  var GENERAL_FACTS = [
    "Gränsen för alkohol i blodet är 0,2 promille för den som kör bil i Sverige.",
    "Du får inte hålla mobilen i handen när du kör.",
    "Halvljus eller varselljus ska alltid vara tänt när du kör.",
    "Alla i bilen ska ha bilbälte, både fram och bak.",
    "Barn som är kortare än 135 cm ska sitta i bilbarnstol eller på bälteskudde.",
    "En trött förare är nästan lika farlig som en berusad. Ta paus om du blir sömnig."
  ];
  var factEl = document.getElementById("fact"), factText = document.getElementById("factText");
  factEl.addEventListener("pointerdown", function (e) { e.preventDefault(); hideFact(); });
  function hideFact() { factEl.classList.remove("show"); if (G) G.factT = 0; }
  function showFact(text) {
    G.factShown[text] = true; G.lastFact = G.t; G.factT = 9;
    factText.textContent = text;
    var r = sayEl.getBoundingClientRect();
    factEl.style.top = Math.round(r.bottom + 8) + "px";
    factEl.classList.add("show");
  }
  // What fits the moment goes before a general fact, and is dropped if it waits too long.
  function wantFact(text, general) {
    if (!text || G.factShown[text] || G.gps) return;
    if (G.factNext && (G.factNext.general ? general : true)) return;
    G.factNext = { text: text, general: !!general, at: G.t };
  }
  function updateFacts(dt) {
    if (G.factT > 0) { G.factT -= dt; if (G.factT <= 0) hideFact(); }
    if (store.calm || store.facts === false || G.lesson.exam || G.lesson.manual) return;
    var p = G.p, c = G.course;
    // What fits right now: a sign just ahead, then the situation, then something general.
    c.signs.forEach(function (sg) { if (sg.code && FACTS[sg.code] && sg.s - p.s < 45 && sg.s - p.s > 0) wantFact(FACTS[sg.code]); });
    var pc = curPiece(), pend = c.pending;
    if (pend && pend.kind === "round" && pend.s0 - p.s < 120) wantFact(SITUATION_FACTS.round);
    if (pend && pend.light && pend.s0 - p.s < 140) wantFact(SITUATION_FACTS.light);
    if (pc.kind === "mv") wantFact(p.s - pc.s0 > 200 ? SITUATION_FACTS.mv2 : SITUATION_FACTS.mv);
    if (G.weather === "snow" && G.t > 20) wantFact(G.t > 70 ? SITUATION_FACTS.snow2 : SITUATION_FACTS.snow);
    c.feats.forEach(function (f) {
      if (f.kind === "rail" && f.s - p.s < 200 && f.s - p.s > 60) wantFact(SITUATION_FACTS.rail);
      if (f.kind === "zebra" && f.s - p.s < 90 && f.s - p.s > 40) wantFact(SITUATION_FACTS.zebra);
    });
    if (pc.st.police && p.s - pc.s0 > pc.st.police.s + 10) wantFact(SITUATION_FACTS.police);
    if (pc.st.accident && p.s - pc.s0 > pc.st.accident.s + pc.st.accident.len + 15) wantFact(SITUATION_FACTS.accident);
    if (G.npcs.some(function (n) { return n.kind === "bike" && n.s - p.s < 80 && n.s > p.s + 30; })) wantFact(SITUATION_FACTS.bike);
    if (G.npcs.some(function (n) { return n.kind === "horse" && n.s - p.s < 90 && n.s > p.s + 30; })) wantFact(SITUATION_FACTS.horse);
    if (G.factNext && G.t - G.factNext.at > 25) G.factNext = null;
    if (!G.factNext && G.t > 30 && G.t - G.lastFact > 70) {
      var left = GENERAL_FACTS.filter(function (f) { return !G.factShown[f]; });
      if (left.length) wantFact(left[Math.floor(Math.random() * left.length)], true);
    }
    // Only when it is calm.
    var calm = G.t > 12 && G.t - G.lastFact > 35 && G.factT <= 0 && G.t - (G.lastFaultT || -99) > 8 &&
      !(pend && pend.kind === "junction" && pend.s0 - p.s < 45) && !G.ambActive &&
      !G.npcs.some(function (n) { return (n.kind === "moose" || n.kind === "child" || (n.kind === "ped" && n.vu)) && !n.done; });
    if (calm && G.factNext) { showFact(G.factNext.text); G.factNext = null; }
  }
  var svVoice = null;
  function pickVoice() {
    if (!window.speechSynthesis) return;
    var vs = speechSynthesis.getVoices();
    svVoice = vs.filter(function (v) { return /^sv/i.test(v.lang); })[0] || null;
  }
  if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function speak(text) {
    if (!store.voice || !window.speechSynthesis) return;
    if (window.ROST) { window.ROST.speak(text, { cancel: false }); return; }
    var u = new SpeechSynthesisUtterance(text.replace(/km\/h/g, "kilometer i timmen"));
    u.lang = "sv-SE"; if (svVoice) u.voice = svVoice; u.rate = 0.98;
    speechSynthesis.speak(u);
  }

  // ---------- faults ----------
  var FAULT_INFO = {
    reverse: "På motorväg och motortrafikled är det förbjudet att vända och backa.",
    shoulder: "Innan du byter körfält: titta i backspegeln och sidospegeln, blinka och se till att ingen bil ligger snett bakom dig.",
    horse: "Hästar kan bli rädda av ljud och snabba rörelser. Sakta in och kör förbi med stort avstånd i sidled.",
    speed: "Håll hastighetsgränsen. Skylten gäller från där den står, så sakta in innan du når den.",
    yield: "Du hade väjningsplikt. Den som har väjningsplikt ska sakta in eller stanna i god tid och låta den andra köra först.",
    stop: "Vid stopplikt ska bilen stå helt still vid stopplinjen, även om ingen kommer.",
    red: "Rött ljus betyder stopp. Gult betyder stopp om du kan stanna utan fara.",
    ped: "Förare ska lämna företräde åt gående som är på väg ut på eller redan går på ett obevakat övergångsställe.",
    blink: "Visa i god tid vart du ska, så att andra hinner se det.",
    lane: "Ge tecken med blinkers i god tid innan du byter körfält eller svänger ut för att köra om.",
    turnLane: "Pilarna i körfältet visar vart du får köra. Välj rätt körfält i god tid före korsningen.",
    turn: "Sakta in före svängen. Ungefär 20 km/h räcker i en vanlig korsning.",
    route: "Lyssna på läraren och blinka åt det håll ni ska.",
    solid: "Heldragen mittlinje (spärrlinje) får inte korsas.",
    keepRight: "Kör i högra körfältet när du inte kör om.",
    close: "Håll minst tre sekunders avstånd på landsväg, så hinner du stanna om bilen framför bromsar.",
    merge: "På accelerationsfältet ska du få upp farten så att du kan glida in i en lucka i samma fart som trafiken.",
    accel: "Kör in på motorvägen innan accelerationsfältet tar slut. Gasa och leta lucka i god tid.",
    exit: "Byt till högra körfältet i god tid före avfarten och blinka in i avfartens körfält.",
    bike: "När du kör om en cyklist ska du hålla ett ordentligt avstånd i sidled och bara köra om när det är fritt.",
    bikex: "Vid en cykelöverfart, den blå skylten med en cykel, ska du ge cyklister som är på väg ut på eller redan är på överfarten tillfälle att passera.",
    bump: "Sakta in i god tid före farthinder så att bilen rullar lugnt och säkert över guppet.",
    overtake: "Omkörningsförbud gäller från förbudsskylten fram till märket som visar att förbudet slutar.",
    works: "Vid vägarbete där ditt körfält är avstängt ska du släppa fram mötande trafik först.",
    park: "Följ parkerings- och stoppförbudsskyltar och placera bilen prydligt inom parkeringsfickan.",
    police: "Polisens tecken gäller före trafiksignaler, vägmärken och trafikregler. Stanna direkt när polisen höjer armen.",
    camera: "Skylten för trafiksäkerhetskamera varnar i förväg — håll alltid gällande hastighetsgräns.",
    accident: "Sakta in i god tid vid olyckor. Står hindret i ditt körfält ska du lämna företräde åt mötande trafik.",
    verge: "Sakta in och håll gott avstånd i sidled när du passerar ett fordon som stannat på vägrenen.",
    sign: "Följ förbuds- och påbudsmärken: röd rund skylt förbjuder och blå rund skylt visar vad du måste göra.",
    tram: "Spårvagnen har nästan alltid företräde. Släpp fram den innan du kör över spåret.",
    aqua: "Kör saktare när det står vatten på vägen. Vid vattenplaning: släpp gasen, håll ratten rakt och bromsa inte hårt.",
    rail: "När ljusen blinkar eller bommarna rör sig ska du stanna. Ett tåg kan inte väja eller stanna snabbt.",
    amb: "Ge fri väg åt utryckningsfordon: blinka, kör åt sidan och sakta in.",
    bus: "Där högsta tillåtna hastighet är 50 km/h eller lägre ska du släppa ut en buss som blinkar för att lämna hållplatsen.",
    glare: "Helljus bländar mötande. Byt till halvljus i god tid när du möter fordon, och slå på helljuset igen när det är fritt.",
    crash: "Krock eller avåkning. Körningen avbröts — tryck Backspace för att backa 5 sekunder och försöka igen."
  };
  function fault(key, title, serious, once) {
    if (G.over) return;
    G.lastFaultT = G.t;
    if (G.factT > 0) hideFact();
    if (once !== false) { if (G.faultKeys[key]) return; G.faultKeys[key] = true; }
    var kind = key.split(":")[0];
    G.faults.push({ title: title, info: FAULT_INFO[kind] || "", serious: !!serious, kind: kind, t: G.t });
    if (G.lesson.exam) return;
    say(title, "bad", true);
    flash("on"); beep(serious ? 220 : 330, 0.18);
    shake(serious ? "big" : "small");
  }
  function praise(text) { if (!G.lesson.exam) { say(text, "good"); flash("good"); beep(880, 0.08, 0.025); setTimeout(function () { beep(1320, 0.12, 0.025); }, 90); } }
  var flashEl = document.getElementById("flash");
  // A red edge for a fault, a soft green one for praise.
  function flash(kind) {
    if (store.calm) return;
    flashEl.classList.remove("on", "good"); void flashEl.offsetWidth; flashEl.classList.add(kind);
    setTimeout(function () { flashEl.classList.remove(kind); }, kind === "good" ? 220 : 160);
  }
  // A short jolt of the view at a fault (switched off by the system's "reduce motion" or calm mode).
  var gameEl = document.getElementById("game");
  function shake(size) {
    if (store.calm) return;
    gameEl.classList.remove("shake-small", "shake-big"); void gameEl.offsetWidth; gameEl.classList.add("shake-" + size);
  }

  // ---------- input ----------
  function setBlink(dir) {
    if (!G || G.over) return;
    var p = G.p;
    if (p.blink === dir) { p.blink = 0; }
    else { p.blink = dir; p.blinkS = p.s; p.laneT = 0; }
    tick(0.5);
  }
  document.addEventListener("keydown", function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "Backspace" && G && G.crashed && !G.lesson.exam && (!document.getElementById("result").hidden || !document.getElementById("game").hidden)) {
      e.preventDefault(); rewind5s(); return;
    }
    if (!G || document.getElementById("game").hidden || !document.getElementById("paused").hidden || !document.getElementById("result").hidden) return;
    var k = e.key;
    if (k === "ArrowUp" || k === "w" || k === "W") keys.gas = true;
    else if (k === "ArrowDown" || k === "s" || k === "S" || k === " ") keys.brake = true;
    else if (k === "ArrowLeft" || k === "a" || k === "A") { if (G.manual) keys.left = true; else if (!e.repeat) setBlink(-1); }
    else if (k === "ArrowRight" || k === "d" || k === "D") { if (G.manual) keys.right = true; else if (!e.repeat) setBlink(1); }
    else if ((k === "h" || k === "H") && !e.repeat) toggleHigh();
    else if ((k === "r" || k === "R") && !e.repeat) toggleGear();
    else if ((k === "c" || k === "C") && !e.repeat) toggleRevCam();
    else if ((k === "i" || k === "I") && !e.repeat) repeatSay();
    else if ((k === "q" || k === "Q") && !e.repeat) setBlink(-1);
    else if ((k === "e" || k === "E") && !e.repeat) setBlink(1);
    else if ((k === "f" || k === "F") && !e.repeat) toggleCruise();
    else if ((k === "t" || k === "T") && !e.repeat) honk(true);
    else if (k === "Escape" || k === "p" || k === "P") pause();
    else return;
    e.preventDefault();
  });
  document.addEventListener("keyup", function (e) {
    var k = e.key;
    if (k === "ArrowUp" || k === "w" || k === "W") keys.gas = false;
    if (k === "ArrowDown" || k === "s" || k === "S" || k === " ") keys.brake = false;
    if (k === "ArrowLeft" || k === "a" || k === "A") keys.left = false;
    if (k === "ArrowRight" || k === "d" || k === "D") keys.right = false;
    if (k === "t" || k === "T") honk(false);
  });
  function hold(id, key) {
    var b = document.getElementById(id);
    function on(e) { e.preventDefault(); keys[key] = true; b.classList.add("down"); ensureAudio(); }
    function off(e) { e.preventDefault(); keys[key] = false; b.classList.remove("down"); }
    b.addEventListener("pointerdown", on); b.addEventListener("pointerup", off);
    b.addEventListener("pointercancel", off); b.addEventListener("pointerleave", off);
    b.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  hold("gas", "gas"); hold("brake", "brake");
  // The arrow buttons blink when the car follows the road, and steer when he steers himself.
  [["bl", "left", -1], ["br", "right", 1]].forEach(function (b) {
    var el = document.getElementById(b[0]);
    el.addEventListener("pointerdown", function (e) { e.preventDefault(); if (G && G.manual) { keys[b[1]] = true; el.classList.add("down"); } else setBlink(b[2]); });
    var up = function (e) { e.preventDefault(); keys[b[1]] = false; el.classList.remove("down"); };
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); el.addEventListener("pointerleave", up);
  });
  function toggleGear() {
    if (!G || !G.manual || Math.abs(G.p.v) > 0.5) return;
    G.p.gear = G.p.gear === "R" ? "D" : "R"; tick(0.8);
    if (G.p.gear === "R") G.revHide = false;
    say(G.p.gear === "R" ? "Backen i. Håll pil ned för att backa, och titta i backkameran och speglarna." : "Framåt igen.");
  }
  function toggleRevCam() {
    if (!G || !store.view3d) return;
    if (G.p.gear === "R") G.revHide = !G.revHide;
    else G.revCam = !G.revCam;
    tick(0.5);
  }
  document.getElementById("rv").addEventListener("pointerdown", function (e) { e.preventDefault(); toggleGear(); });
  document.getElementById("camBtn").addEventListener("click", function () { toggleRevCam(); });
  document.getElementById("revClose").addEventListener("click", function () { if (!G) return; if (G.p.gear === "R") G.revHide = true; else G.revCam = false; });
  function toggleHigh() { if (!G || G.weather !== "night") return; G.p.high = !G.p.high; tick(0.6); }
  function toggleCruise() {
    if (!G || G.over || G.crashed) return;
    if (G.cruiseV > 0) { G.cruiseV = 0; tick(0.5); return; }
    if (G.p.gear === "R" || G.p.v * KMH < 20) { say("Farthållaren fungerar från 20 km/h.", "warn"); return; }
    var tgt = Math.max(20, Math.round(G.p.v * KMH / 5) * 5);
    G.cruiseV = tgt / KMH; tick(0.7);
  }
  var steerDrag = 0, steerBarEl = document.getElementById("steerBar"), steerKnobEl = document.getElementById("steerKnob");
  if (steerBarEl) {
    var sbPtr = null;
    var updateSteerDrag = function (e) {
      var r = steerBarEl.getBoundingClientRect(), cx = r.left + r.width / 2;
      steerDrag = clamp((e.clientX - cx) / (r.width * 0.42), -1, 1);
      if (steerKnobEl) steerKnobEl.style.transform = "translateX(" + Math.round(steerDrag * 42) + "px)";
    };
    steerBarEl.addEventListener("pointerdown", function (e) { e.preventDefault(); sbPtr = e.pointerId; try { steerBarEl.setPointerCapture(e.pointerId); } catch (er) {} ensureAudio(); updateSteerDrag(e); });
    steerBarEl.addEventListener("pointermove", function (e) { if (sbPtr === e.pointerId) updateSteerDrag(e); });
    var endSteerDrag = function (e) { if (sbPtr !== e.pointerId) return; sbPtr = null; steerDrag = 0; if (steerKnobEl) steerKnobEl.style.transform = ""; };
    steerBarEl.addEventListener("pointerup", endSteerDrag);
    steerBarEl.addEventListener("pointercancel", endSteerDrag);
  }
  var gpPrev = {};
  function pollGamepad() {
    if (!navigator.getGamepads) return;
    var pads = navigator.getGamepads(), gp = null;
    for (var i = 0; pads && i < pads.length; i++) { if (pads[i] && pads[i].connected) { gp = pads[i]; break; } }
    if (!gp) { G.gpSteer = 0; G.gpGas = 0; G.gpBrake = 0; return; }
    var ax0 = gp.axes && gp.axes[0] || 0;
    G.gpSteer = Math.abs(ax0) > 0.12 ? clamp((Math.abs(ax0) - 0.12) / 0.88, 0, 1) * (ax0 < 0 ? -1 : 1) : 0;
    var b = gp.buttons || [];
    G.gpGas = b[7] ? b[7].value : 0;
    G.gpBrake = b[6] ? b[6].value : 0;
    var edge = function (idx, fn) { var on = !!(b[idx] && b[idx].pressed); if (on && !gpPrev[idx]) fn(); gpPrev[idx] = on; };
    edge(4, function () { setBlink(-1); });
    edge(5, function () { setBlink(1); });
    edge(1, toggleGear);
    edge(3, toggleHigh);
    edge(9, pause);
    var aOn = !!(b[0] && b[0].pressed);
    if (aOn !== !!gpPrev[0]) { gpPrev[0] = aOn; honk(aOn); }
  }
  document.getElementById("hb").addEventListener("pointerdown", function (e) { e.preventDefault(); toggleHigh(); });
  document.getElementById("kl").addEventListener("pointerdown", function (e) { e.preventDefault(); setBlink(-1); });
  document.getElementById("kr").addEventListener("pointerdown", function (e) { e.preventDefault(); setBlink(1); });
  window.addEventListener("blur", function () { keys.gas = keys.brake = keys.left = keys.right = false; honk(false); });
  document.addEventListener("visibilitychange", function () { if (document.hidden) { honk(false); muteAudio(); } });

  // ---------- sound ----------
  var AC = null, sirenOsc = null, sirenGain = null, CA = null;
  function buildCarAudio() {
    if (!AC || CA) return;
    var master = AC.createGain(); master.gain.value = 0; master.connect(AC.destination);
    // Warm engine hum: sawtooth + sub-triangle through a velocity-reactive lowpass filter.
    var engOsc = AC.createOscillator(), engSub = AC.createOscillator();
    var engFlt = AC.createBiquadFilter(), engGain = AC.createGain();
    engOsc.type = "sawtooth"; engSub.type = "triangle";
    engOsc.frequency.value = 54; engSub.frequency.value = 27;
    engFlt.type = "lowpass"; engFlt.frequency.value = 200; engFlt.Q.value = 1.2;
    engGain.gain.value = 0;
    engOsc.connect(engFlt); engSub.connect(engFlt); engFlt.connect(engGain); engGain.connect(master);
    engOsc.start(); engSub.start();

    // Looping 2s noise buffer shared for tire/asphalt roll, rain ambience and brake/skid hiss.
    var nLen = Math.floor(AC.sampleRate * 2), nBuf = AC.createBuffer(1, nLen, AC.sampleRate);
    var nData = nBuf.getChannelData(0);
    for (var i = 0; i < nLen; i++) nData[i] = Math.random() * 2 - 1;
    var roadSrc = AC.createBufferSource(); roadSrc.buffer = nBuf; roadSrc.loop = true;
    var roadFlt = AC.createBiquadFilter(); roadFlt.type = "bandpass"; roadFlt.frequency.value = 320; roadFlt.Q.value = 0.7;
    var roadGain = AC.createGain(); roadGain.gain.value = 0;
    roadSrc.connect(roadFlt); roadFlt.connect(roadGain); roadGain.connect(master); roadSrc.start();

    var rainSrc = AC.createBufferSource(); rainSrc.buffer = nBuf; rainSrc.loop = true;
    var rainFlt = AC.createBiquadFilter(); rainFlt.type = "bandpass"; rainFlt.frequency.value = 1850; rainFlt.Q.value = 0.55;
    var rainGain = AC.createGain(); rainGain.gain.value = 0;
    rainSrc.connect(rainFlt); rainFlt.connect(rainGain); rainGain.connect(master); rainSrc.start();

    var skidSrc = AC.createBufferSource(); skidSrc.buffer = nBuf; skidSrc.loop = true;
    var skidFlt = AC.createBiquadFilter(); skidFlt.type = "bandpass"; skidFlt.frequency.value = 1150; skidFlt.Q.value = 2.4;
    var skidGain = AC.createGain(); skidGain.gain.value = 0;
    skidSrc.connect(skidFlt); skidFlt.connect(skidGain); skidGain.connect(master); skidSrc.start();

    CA = { master: master, engOsc: engOsc, engSub: engSub, engFlt: engFlt, engGain: engGain,
      roadFlt: roadFlt, roadGain: roadGain, rainGain: rainGain, skidGain: skidGain, noiseBuf: nBuf,
      hornOn: false, hornGain: null, hornA: null, hornB: null };
  }
  function ensureAudio() {
    if (!store.sound) return;
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === "suspended") AC.resume();
      buildCarAudio();
    } catch (e) { AC = null; CA = null; }
  }
  function muteAudio() {
    if (!AC || !CA) return;
    try { CA.master.gain.setTargetAtTime(0, AC.currentTime, 0.04); } catch (e) { /* ignore */ }
  }
  function updateAudio() {
    if (!AC || !CA) return;
    var now = AC.currentTime;
    var active = store.sound && G && !G.paused && !G.over && !G.crashed && !document.hidden && !gameEl.hidden;
    if (!active) {
      CA.master.gain.setTargetAtTime(0, now, 0.05);
      return;
    }
    var speaking = !!(window.speechSynthesis && window.speechSynthesis.speaking);
    var calmScale = store.calm ? 0.5 : 1.0;
    var masterVol = (speaking ? 0.35 : 1.0) * calmScale;
    CA.master.gain.setTargetAtTime(masterVol, now, 0.08);

    var p = G.p, kmh = Math.abs(p.v) * KMH;
    var rev = p.gear === "R" ? Math.min(0.45, 0.16 + kmh * 0.02) :
      (kmh < 2 ? 0.13 : Math.min(0.92, 0.16 + ((kmh % 28) / 28) * 0.48 + (kmh / 160) * 0.28 + (keys.gas ? 0.10 : 0)));
    var freq = 48 + rev * 108;
    CA.engOsc.frequency.setTargetAtTime(freq, now, 0.06);
    CA.engSub.frequency.setTargetAtTime(freq * 0.5, now, 0.06);
    CA.engFlt.frequency.setTargetAtTime(175 + rev * 490 + (keys.gas ? 90 : 0), now, 0.07);
    CA.engGain.gain.setTargetAtTime(0.014 + rev * 0.028 + (keys.gas ? 0.008 : 0), now, 0.06);

    var roadFrac = clamp((kmh - 15) / 95, 0, 1);
    CA.roadFlt.frequency.setTargetAtTime(240 + roadFrac * 340, now, 0.1);
    CA.roadGain.gain.setTargetAtTime(roadFrac * (G.weather === "rain" ? 0.026 : 0.018), now, 0.08);

    var isRain = (G.weather || G.lesson.weather) === "rain";
    CA.rainGain.gain.setTargetAtTime(isRain ? 0.012 + roadFrac * 0.008 : 0, now, 0.15);

    var skidding = G.aquaT > 0 || (keys.brake && p.v > 4 && (G.grip < 0.85 || p.v > 14));
    CA.skidGain.gain.setTargetAtTime(skidding ? (G.aquaT > 0 ? 0.022 : 0.016) : 0, now, 0.05);
  }
  function beep(freq, len, vol) {
    if (!store.sound) return;
    ensureAudio();
    if (!AC) return;
    var o = AC.createOscillator(), g = AC.createGain();
    o.frequency.value = freq; o.type = "square";
    g.gain.setValueAtTime(vol || 0.05, AC.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + len);
    o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + len);
  }
  function tick(vol, off) {
    if (!store.sound) return;
    ensureAudio();
    if (!AC) return;
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = "triangle"; o.frequency.value = off ? 720 : 950;
    var now = AC.currentTime;
    g.gain.setValueAtTime(0.026 * (vol || 1), now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);
    o.connect(g); g.connect(AC.destination); o.start(now); o.stop(now + 0.026);
  }
  function thump(power) {
    if (!store.sound) return;
    ensureAudio();
    if (!AC) return;
    var now = AC.currentTime, amp = clamp(power || 1, 0.3, 2.0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(115 + amp * 15, now);
    o.frequency.exponentialRampToValueAtTime(34, now + 0.14);
    g.gain.setValueAtTime(0.09 * amp, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    o.connect(g); g.connect(AC.destination); o.start(now); o.stop(now + 0.17);
    if (amp > 1.2 && CA && CA.noiseBuf) {
      var ns = AC.createBufferSource(); ns.buffer = CA.noiseBuf;
      var nf = AC.createBiquadFilter(); nf.type = "lowpass"; nf.frequency.value = 340;
      var ng = AC.createGain(); ng.gain.setValueAtTime(0.08, now); ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      ns.connect(nf); nf.connect(ng); ng.connect(AC.destination); ns.start(now); ns.stop(now + 0.24);
    }
  }
  function honk(on) {
    if (!on) {
      if (CA && CA.hornOn && AC) {
        CA.hornOn = false;
        try { CA.hornGain.gain.setTargetAtTime(0, AC.currentTime, 0.02); } catch (e) { /* ignore */ }
      }
      return;
    }
    if (!store.sound || !G || G.paused || G.over || G.crashed) return;
    ensureAudio();
    if (!AC || !CA) return;
    if (!CA.hornGain) {
      var hf = AC.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 1350;
      var hg = AC.createGain(); hg.gain.value = 0;
      var ha = AC.createOscillator(), hb = AC.createOscillator();
      ha.type = "sawtooth"; hb.type = "triangle";
      ha.frequency.value = 400; hb.frequency.value = 500;
      ha.connect(hf); hb.connect(hf); hf.connect(hg); hg.connect(AC.destination);
      ha.start(); hb.start();
      CA.hornGain = hg; CA.hornA = ha; CA.hornB = hb;
    }
    CA.hornOn = true;
    CA.hornGain.gain.setTargetAtTime(store.calm ? 0.035 : 0.06, AC.currentTime, 0.015);
    // Startle jaywalkers or moose close ahead when honking.
    var p = G.p;
    G.npcs.forEach(function (n) {
      if (n.gone || n.honked || (n.kind !== "moose" && !(n.kind === "ped" && !n.owner))) return;
      var q = npcPose(n);
      if (q && Math.hypot(q.x - p.x, q.y - p.y) < 35) { n.honked = true; n.vu *= 1.45; }
    });
  }
  function siren(level) {
    if (!AC || !store.sound) { if (sirenGain) sirenGain.gain.value = 0; return; }
    if (!sirenOsc) {
      sirenOsc = AC.createOscillator(); sirenGain = AC.createGain(); sirenOsc.type = "triangle";
      sirenGain.gain.value = 0; sirenOsc.connect(sirenGain); sirenGain.connect(AC.destination); sirenOsc.start();
    }
    sirenOsc.frequency.value = Math.floor(G.t * 1.6) % 2 ? 660 : 880;
    sirenGain.gain.value = level * 0.05;
  }

  // ---------- update ----------
  function curPiece() { return G.course.pieceAt(G.p.s); }
  function allowedLanes() {
    var pc = curPiece(), p = G.p, t = p.s - pc.s0, out = pc.lanes.slice();
    var st = pc.st;
    if (pc.kind === "mv") {
      out = [0, -3.5];
      if (st.acc && t < st.acc) out.push(3.5);
      if (st.dec && t > st.dec[0] && t < st.dec[1]) out.push(3.5);
    }
    if (G.ambActive && pc.kind === "road") out.push(1.3);
    if (st.works && t > st.works.s - 60 && t < st.works.s + st.works.len + 10) out.push(-3.5);
    if (st.accident && t > st.accident.s - 60 && t < st.accident.s + st.accident.len + 10) out.push(-3.5);
    if (st.popup && t > st.popup.s - 40 && t < st.popup.s + 20) out.push(-3.5);
    if (st.park && t > st.park.zone[0] - 20) out.push(3.0);
    // Room to pass a cyclist: half a lane out to the left.
    if (pc.kind === "road" && G.npcs.some(function (n) { return (n.kind === "bike" || n.kind === "horse") && n.s > G.p.s - 6 && n.s - G.p.s < 60; })) out.push(-1.7);
    return out;
  }

  // Rear parking sensor (PDC): measures clearance behind the rear bumper in left / centre / right sectors.
  function scanRear(p) {
    var fx = Math.sin(p.a), fy = -Math.cos(p.a), rx = Math.cos(p.a), ry = Math.sin(p.a);
    var res = { d: 99, L: 99, C: 99, R: 99 };
    function checkPt(ox, oy, hw, hl) {
      var dx = ox - p.x, dy = oy - p.y;
      var behind = -(dx * fx + dy * fy) - CAR.hl - hl;
      if (behind < -1.4 || behind > 6.5) return;
      var side = dx * rx + dy * ry;
      if (Math.abs(side) > CAR.hw + hw + 1.1) return;
      var d = Math.max(0.05, behind);
      if (d < res.d) res.d = d;
      if (side - hw < -0.45 && d < res.L) res.L = d;
      if (side + hw > 0.45 && d < res.R) res.R = d;
      if (Math.abs(side) < 0.65 + hw && d < res.C) res.C = d;
    }
    G.npcs.forEach(function (n) {
      if (n.gone || n.mode === "train") return;
      var q = npcPose(n);
      if (q) checkPt(q.x, q.y, n.hw || 0.9, n.hl || 2.1);
    });
    var A = mapArea();
    if (A) mapParkedNear(A, p.x, p.y, 12).forEach(function (c) { checkPt(c.x, c.y, 0.9, 2.1); });
    return res;
  }

  function update(dt) {
    var p = G.p, course = G.course;
    G.t += dt;
    pollGamepad();
    // Pedals.
    var a;
    // Backing with the down arrow (the brake pedal on the phone): standing still, press it again and
    // hold, and the car shifts into reverse. Braking to a stop and keeping it held does not. In
    // reverse the up arrow brakes, and held at a standstill shifts back to drive. Manual steering only.
    var still = Math.abs(p.v) < 0.3;
    if (keys.brake && !G.brakeWas) G.revArm = still && p.gear !== "R";
    if (!keys.brake) G.revArm = false;
    G.brakeWas = keys.brake;
    if (G.manual && G.revArm && keys.brake && still) {
      G.shiftT = (G.shiftT || 0) + dt;
      if (G.shiftT > 0.5) {
        p.gear = "R"; G.shiftT = 0; G.revArm = false; G.revHide = false; tick(0.8);
        if (!G.revSaid) { G.revSaid = true; say("Backen i. Håll pil ned för att backa och håll koll i backkameran. Pil upp bromsar och tar dig framåt igen."); }
      }
    } else if (G.manual && p.gear === "R" && keys.gas && still) {
      G.shiftT = (G.shiftT || 0) + dt;
      if (G.shiftT > 0.3) { p.gear = "D"; G.shiftT = 0; tick(0.8); }
    } else G.shiftT = 0;
    if (p.gear === "R" || G.revCam) G.rearObs = scanRear(p);
    else G.rearObs = null;
    if (p.gear === "R") {
      G.cruiseV = 0;
      // Reverse: the down arrow backs slowly, at most about 6 km/h; the up arrow brakes.
      if (keys.brake || G.gpBrake > 0.12) p.v = Math.max(-1.7, p.v - 1.6 * dt);
      else if (keys.gas || G.gpGas > 0.12) p.v = Math.min(0, p.v + 7.5 * G.grip * dt);
      else p.v = Math.min(0, p.v + 0.8 * dt);
      // Parking sensor beeps accelerate as an obstacle gets closer behind the rear bumper.
      var rd = G.rearObs ? G.rearObs.d : 99;
      var pdcInt = rd < 0.65 ? 0.11 : rd < 1.3 ? 0.24 : rd < 2.5 ? 0.45 : 0.7;
      var pdcFreq = rd < 0.65 ? 1900 : rd < 1.3 ? 1650 : rd < 2.5 ? 1450 : 1200;
      G.revT = (G.revT || 0) + dt;
      if ((p.v < -0.2 || rd < 2.5) && G.revT > pdcInt) { G.revT = 0; beep(pdcFreq, rd < 0.65 ? 0.08 : 0.055, rd < 1.3 ? 0.04 : 0.028); }
    } else {
      if (keys.brake || G.gpBrake > 0.12) { G.cruiseV = 0; a = -8.3 * G.grip * (keys.brake ? 1 : G.gpBrake); }
      else if (keys.gas || G.gpGas > 0.12) { var th = keys.gas ? 1 : G.gpGas; a = (3.4 * (1 - p.v / 48) + 0.3) * (0.55 + 0.45 * G.grip) * th; }
      else if (G.cruiseV > 0) a = clamp((G.cruiseV - p.v) * 1.6, -1.4, 2.2 * (0.55 + 0.45 * G.grip));
      else a = -0.3 - p.v * 0.006;
      // Hills: the slope pulls the car back uphill and on downhill (one standing still is held).
      var gr = slopeAt(p);
      if (gr && (p.v > 0.3 || keys.gas || G.gpGas > 0.12)) a -= 9.81 * gr;
      p.v = Math.max(0, p.v + a * dt);
    }
    if (G.eco && p.gear !== "R") {
      var dv = dt > 0 ? (p.v - G.eco.prevV) / dt : 0;
      G.eco.prevV = p.v;
      G.eco.brakeCd = Math.max(0, G.eco.brakeCd - dt);
      G.eco.accelCd = Math.max(0, G.eco.accelCd - dt);
      var emergency = G.npcs.some(function (n) { return (n.kind === "moose" || n.kind === "child") && !n.done && Math.abs(n.s - p.s) < 45; }) || (curPiece().st && curPiece().st.brakeTest);
      if (dv < -5.5 && p.v > 2 && !emergency && G.eco.brakeCd <= 0) { G.eco.hardBrakes++; G.eco.brakeCd = 2.0; }
      if ((keys.gas || G.gpGas > 0.7) && dv > 2.6 && p.v > 4 && G.eco.accelCd <= 0) { G.eco.harshAccel++; G.eco.accelCd = 3.0; }
    }
    if (G.manual) moveManual(dt);
    else moveOnPath(dt);
    p.stillT = Math.abs(p.v) < 0.3 ? p.stillT + dt : 0;
    if (course.steps.more && course.steps.length - course.i < 3) {
      course.steps.more(); course.steps.more();
      if (!course.pending) course.build();
    }
    if (p.v < -0.4 && course.pieceAt(p.s).kind === "mv") fault("reverse", "Det är förbjudet att backa på motorväg.", true);

    // Pieces near the car: spawning, signals and rule checks.
    course.pieces.forEach(function (pc) {
      if (pc.s0 - p.s < 260 && p.s - (pc.s0 + (pc.len || 0)) < 120) updatePiece(pc, dt);
    });
    course.feats.forEach(function (f) { if (Math.abs(f.s - p.s) < 300) updateFeat(f, dt); });
    // Other road users.
    for (var i = G.npcs.length - 1; i >= 0; i--) {
      var n = G.npcs[i];
      if (n.mode === "path") updatePathCar(n, dt);
      else if (n.mode === "poly") updatePolyCar(n, dt);
      else if (n.mode === "walk") updateWalker(n, dt);
      else if (n.mode === "train") updateTrain(n, dt);
      if (n.gone) G.npcs.splice(i, 1);
    }
    G.ambActive = G.npcs.some(function (n) { return n.kind === "amb" && !n.passed && !n.parked; });
    checkRules(dt);
    checkCrash();
    updateSay(dt);
    updateFacts(dt);
    record(dt);
  }
  // A light recording of the drive, ten frames a second, for the replay of a fault.
  function record(dt) {
    G.recT += dt;
    if (G.recT < 0.1) return;
    if (G.rec.length > 6000) G.rec.splice(0, 600);   // keeps the last ten minutes
    G.recT = 0;
    var p = G.p;
    G.rec.push({ t: G.t, p: { x: p.x, y: p.y, a: p.a, s: p.s, blink: p.blink, high: p.high }, cam: G.course.poseAt(p.s).a,
      n: G.npcs.map(function (n) {
        var q = n.mode === "train" ? n.poly.at(n.t) : npcPose(n);
        return { mode: n.mode, kind: n.kind, x: q.x, y: q.y, a: q.a, hl: n.hl, hw: n.hw, color: n.color, blink: n.blink };
      }) });
  }
  var rp = { cv: document.getElementById("replayCv"), on: false, frames: null, i: 0, title: "" };
  function openReplay(f) {
    var t0 = f.t - 6, t1 = f.t + 2.5;
    rp.frames = G.rec.filter(function (fr) { return fr.t >= t0 && fr.t <= t1; });
    if (!rp.frames.length) return;
    rp.i = 0; rp.on = true; rp.last = 0;
    document.getElementById("replayTitle").textContent = f.title;
    document.getElementById("replay").hidden = false;
    requestAnimationFrame(playReplay);
  }
  function playReplay(now) {
    if (!rp.on) return;
    requestAnimationFrame(playReplay);
    if (now - rp.last < 100) return;
    rp.last = now;
    var fr = rp.frames[rp.i]; rp.i = (rp.i + 1) % rp.frames.length;
    if (rp.i === 0) rp.last = now + 900;   // a short pause before it plays again
    drawReplayFrame(fr);
  }
  function drawReplayFrame(fr) {
    var c2 = rp.cv, w = c2.clientWidth, h = c2.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c2.width !== Math.round(w * dpr)) { c2.width = Math.round(w * dpr); c2.height = Math.round(h * dpr); }
    var saved = { ctx: ctx, W: W, H: H, cam: G.cam, p: G.p, t: G.t, night: G_NIGHT };
    ctx = c2.getContext("2d"); W = w; H = h; G_NIGHT = false;
    G.cam = { x: fr.p.x, y: fr.p.y, a: fr.cam, sc: Math.min(w, h) / 34 };
    G.p = Object.assign({}, saved.p, fr.p); G.t = fr.t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H * 0.6); ctx.rotate(-G.cam.a); ctx.scale(G.cam.sc, G.cam.sc); ctx.translate(-G.cam.x, -G.cam.y);
    mapView = { x: G.cam.x, y: G.cam.y, r: Math.hypot(W, H) / G.cam.sc };
    drawPieces();
    fr.n.forEach(function (n) {
      var pose = { x: n.x, y: n.y, a: n.a };
      if (n.mode === "walk") drawWalker(n, pose);
      else if (n.mode === "train") { ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(n.a); ctx.fillStyle = "#c0392b"; ctx.fillRect(-1.6, -6.4, 3.2, 54); ctx.restore(); }
      else drawVehicle(n, pose);
    });
    drawVehicle({ kind: "car", hl: CAR.hl, hw: CAR.hw, color: COL.red, blink: fr.p.blink }, fr.p);
    ctx.restore();
    ctx = saved.ctx; W = saved.W; H = saved.H; G.cam = saved.cam; G.p = saved.p; G.t = saved.t; G_NIGHT = saved.night;
  }
  document.getElementById("replayClose").addEventListener("click", function () { rp.on = false; document.getElementById("replay").hidden = true; });

  // The car follows the course; the blinker picks lanes and turns.
  function moveOnPath(dt) {
    var p = G.p, course = G.course;
    // Lane changes follow the blinker after a short while, away from junctions.
    var lanes = allowedLanes();
    var nearJunction = course.pending && course.pending.s0 - p.s < 80 && course.pending.kind === "junction";
    var inRound = curPiece().kind === "round" || (course.pending && course.pending.kind === "round" && course.pending.s0 - p.s < 60);
    if (p.blink && !nearJunction && !inRound) {
      var cand = lanes.filter(function (l) { return p.blink > 0 ? l > p.td + 0.5 : l < p.td - 0.5; })
        .sort(function (x, y) { return Math.abs(x - p.td) - Math.abs(y - p.td); })[0];
      if (cand !== undefined) {
        p.laneT += dt;
        if (p.laneT > 0.9 && (p.v > 1 || G.stuck)) { p.td = cand; p.laneT = -99; }
      }
    }
    if (lanes.indexOf(p.td) < 0 && !(p.td > 2 && curPiece().kind === "mv")) {
      // The lane we were in has ended (a passing lane, or room made for a siren).
      if (p.td === 1.3 || (p.td === 3.5 && curPiece().kind !== "mv")) p.td = 0;
    }
    if (G.stuck && p.d < 1) G.stuck = false;
    var moving = p.td !== p.d;
    if (moving) {
      var step = Math.min(Math.abs(p.td - p.d), (1.2 + p.v * 0.12) * dt);
      p.d += p.td > p.d ? step : -step;
      if (Math.abs(p.td - p.d) < 0.01) { p.d = p.td; if (p.laneT < 0) { p.blink = 0; p.laneT = 0; } }
    }
    // Motorway: the acceleration lane ends.
    var pc0 = curPiece(), p0 = p;
    if (pc0.kind === "mv" && pc0.st.acc && p.d > 1 && p.s - pc0.s0 > pc0.st.acc + 25) {
      p.s = pc0.s0 + pc0.st.acc + 25; p.v = 0; G.stuck = true;
      fault("accel", "Accelerationsfältet tog slut! Du måste in på motorvägen innan det tar slut.", true);
    }
    // Move along the course; a junction ahead is decided when the car reaches it.
    G.prevS = p.s;
    var ns = p.s + p.v * dt;
    if (course.pending && course.pending.kind === "junction" && ns >= course.pending.s0) decideJunction(course.pending);
    p.s = ns;
    var pose = course.poseAt(p.s);
    var r = { x: Math.cos(pose.a), y: Math.sin(pose.a) };
    p.x = pose.x + r.x * p.d; p.y = pose.y + r.y * p.d;
    var yaw = moving && p.v > 0.5 ? Math.atan2(p.td > p.d ? 1 : -1, 6) * 0.6 : 0;
    p.a = pose.a + yaw;
  }

  // Steering by turning the phone like a wheel, held on its side ("Vrid mobilen" under Styrning).
  // Gravity in the screen's plane gives the turn: upright is straight, about 30 degrees is full lock.
  // Android and iPhone report gravity with opposite signs, so the sign is taken from the up-down part.
  var tilt = { on: false, gx: 0, gy: 0, t: 0 };
  function tiltStart() {
    if (tilt.on || tilt.asked || typeof window.DeviceMotionEvent === "undefined") return;
    tilt.asked = true;
    var go = function () {
      tilt.on = true;
      window.addEventListener("devicemotion", function (e) {
        var g = e.accelerationIncludingGravity;
        if (!g || g.x == null) return;
        var ang = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * DEG;
        var sx = g.x * Math.cos(ang) - g.y * Math.sin(ang), sy = g.x * Math.sin(ang) + g.y * Math.cos(ang);
        tilt.gx += (sx - tilt.gx) * 0.35; tilt.gy += (sy - tilt.gy) * 0.35; tilt.t = performance.now();
      });
    };
    // The listener goes on at once; an iPhone sends nothing until it is allowed, and asks only from a tap.
    go();
    if (typeof DeviceMotionEvent.requestPermission === "function") DeviceMotionEvent.requestPermission().catch(function () {});
  }
  // Any tap starts the sensor when it is chosen (the iPhone asks again after each page load).
  document.addEventListener("click", function () { if (store.steer === "tilt" && !tilt.on) tiltStart(); }, true);
  function tiltSteer() {
    if (store.steer !== "tilt" || !tilt.on || performance.now() - tilt.t > 500 || window.innerWidth <= window.innerHeight) return null;
    var up = Math.abs(tilt.gy), side = -tilt.gx * (tilt.gy < 0 ? -1 : 1);
    if (up + Math.abs(side) < 2) return null;    // lying flat: no wheel to read
    var a = Math.atan2(side, up), dead = 3 * DEG, full = 30 * DEG;
    if (Math.abs(a) < dead) return 0;
    return clamp((Math.abs(a) - dead) / (full - dead), 0, 1) * (a < 0 ? -1 : 1);
  }
  // He steers: a simple car model moves the car, and its place along the course is worked out from where it is.
  function project(s) {
    var p = G.p;
    for (var k = 0; k < 8; k++) {
      var q = G.course.poseAt(s), along = (p.x - q.x) * Math.sin(q.a) - (p.y - q.y) * Math.cos(q.a);
      s += clamp(along, -25, 25);
      if (Math.abs(along) < 0.01) break;
    }
    return s;
  }
  // If on a real map the driver ever ends up far from the planned course (e.g. taking a high-speed shortcut
  // or cutting across a roundabout) while back on real asphalt, re-anchor the course cleanly under the car.
  function resyncRealCourse(A) {
    var p = G.p;
    if (!window.RIKTIG || G.t - (G.resyncT || -99) < 2.5) return false;
    var st = window.RIKTIG.steps(A, { at: { x: p.x, y: p.y }, heading: p.a, resync: true, dest: G.gps, exam: !!G.lesson.exam, jh: JH, rbArm: RB.arm });
    if (!st || !st.length) return false;
    G.resyncT = G.t;
    G.distOff = (G.distOff || 0) + Math.max(0, p.s);
    G.course = new Course(st, G);
    G.course.build();
    G.npcs = G.npcs.filter(function (n) { return !n.owner && n.mode !== "path"; });
    p.s = project(0); p.d = sideOf(p.s); p.td = p.d; G.prevS = p.s; G.lane = null;
    G.gpsKey = null;
    if (G.gps) updateGpsPath();
    return true;
  }
  function sideOf(s) {
    var p = G.p, q = G.course.poseAt(s);
    return (p.x - q.x) * Math.cos(q.a) + (p.y - q.y) * Math.sin(q.a);
  }
  function localTo(C) {
    var p = G.p, dx = p.x - C.x, dy = p.y - C.y;
    return { u: dx * Math.cos(C.a) + dy * Math.sin(C.a), w: dx * Math.sin(C.a) - dy * Math.cos(C.a) };
  }
  function moveManual(dt) {
    var p = G.p, course = G.course;
    var maxS = 0.62 / (1 + p.v * p.v / 60);
    var dig = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    var tl = tiltSteer();
    var analog = Math.abs(G.gpSteer || 0) > 0.01 ? G.gpSteer : Math.abs(steerDrag) > 0.01 ? steerDrag : tl;
    var want = 0, rate;
    if (dig !== 0) {
      p.steerHold = Math.min(0.4, (p.steerHold || 0) + dt);
      var hf = p.steerHold / 0.4;
      want = dig * maxS;
      rate = maxS * (1.25 + 2.6 * hf);
    } else if (analog !== null && analog !== undefined) {
      p.steerHold = 0;
      var sgnA = analog < 0 ? -1 : 1;
      want = sgnA * Math.pow(Math.min(1, Math.abs(analog)), 1.35) * maxS;
      rate = Math.max(2.2, maxS * 5.0);
    } else {
      p.steerHold = 0;
      rate = clamp(1.8 + p.v * 0.14, 1.8, 4.2);
    }
    p.steer += clamp(want - p.steer, -rate * dt, rate * dt);
    p.steer = clamp(p.steer, -maxS - 0.04, maxS + 0.04);
    var bite = (0.35 + 0.65 * G.grip) * (G.aquaT > 0 ? 0.1 : 1);
    p.a += p.v * Math.tan(p.steer) / 2.6 * dt * bite;
    p.x += Math.sin(p.a) * p.v * dt; p.y -= Math.cos(p.a) * p.v * dt;
    G.prevS = p.s;
    var pend = course.pending;
    var s = project(p.s);
    if (pend && pend.kind === "junction") s = Math.min(s, pend.s0 + 2 * JH + 4);
    p.s = s; p.d = sideOf(s); p.td = p.d;
    if (p.blinkOffAt && G.t > p.blinkOffAt) { p.blink = 0; p.blinkOffAt = 0; }
    if (pend && pend.kind === "junction") manualJunction(pend);
    else if (pend && pend.kind === "round") manualRound(pend);
    if (G.crashed) return;
    // On a real map, if the car is truly far from the planned course (outside an active junction/roundabout)
    // but driving on real asphalt, resync smoothly without wiping nearby streets prematurely.
    var MA = mapArea();
    if (MA) {
      var qNow = G.course.poseAt(p.s);
      var inActivePend = pend && pend.entered && Math.hypot(p.x - pend.C.x, p.y - pend.C.y) < 48;
      if (!inActivePend && Math.hypot(p.x - qNow.x, p.y - qNow.y) > 55 && onRealAsphalt(MA, p.x, p.y, 1.5) && resyncRealCourse(MA)) return;
    }
    var pc = curPiece();
    if (pc.kind === "round" && !(pc.st.real && pc.st.turn) && Math.hypot(p.x - pc.C.x, p.y - pc.C.y) < pc.g.island + 0.45) { crash("Du körde upp på mitten av cirkulationsplatsen!"); return; }
    // While turning inside an open junction, do not let projection onto the approach road trigger an off-road warning.
    if (pend && pend.kind === "junction" && pend.entered) {
      var Lj = localTo(pend.C);
      if (Math.hypot(Lj.u, Lj.w) < JH + 3) { G.lane = null; return; }
    }
    if (pc.kind !== "road" && pc.kind !== "mv") { G.lane = null; return; }
    // Off the road, onto the pavement or into the barrier: stops the run so Backspace can rewind 5 s.
    var t = p.s - pc.s0, st = pc.st, prev = course.pieces[pc.index - 1];
    var grace = st.real ? 14 : 10;
    var nearJ = (pc.warnEnd && t > pc.len - 10) || (prev && (prev.kind === "junction" || prev.kind === "round") && t < grace);
    if (!nearJ) {
      var right, left, give;
      if (pc.kind === "mv") {
        right = (st.acc && t < st.acc + 40) || (st.dec && t > st.dec[0] - 40) ? 5.25 : 4.3; left = -6.0; give = 2.4;
        if (st.acc && t > st.acc + 40 && p.d > 2.6) { fault("accel", "Accelerationsfältet tog slut! Du måste in på motorvägen innan det tar slut.", true); crash("Du körde av vägen där accelerationsfältet tog slut."); return; }
        if (p.d < -7.2) { crash("Du körde in i mitträcket!"); return; }
      } else {
        right = eR(pc) + (pc.parking ? 2.5 : 0) + (st.bus && Math.abs(t - st.bus.s) < 16 ? 3.5 : 0); left = eL(pc);
        give = pc.env === "stad" ? (st.pocket ? 0.9 : st.noWalk ? 0.85 : 0.65) : 2.2;
      }
      if ((p.d + CAR.hw > right + give || p.d - CAR.hw < left - give) && !(MA && onRealAsphalt(MA, p.x, p.y, 0.45))) {
        crash(pc.env === "stad" && pc.kind === "road" && !st.noWalk ? "Du körde upp på trottoaren!" : "Du körde av vägen!");
        return;
      }
    }
    // Changing lanes: the blinker has to be on first.
    var lane = pc.kind === "mv" || pc.st.my === 2 ? (p.d < -1.75 ? -1 : p.d > 1.75 ? 1 : 0) : (p.d < -1.75 ? -1 : 0);
    if (G.lane != null && lane !== G.lane && G.lanePiece === pc.index) {
      var dirC = lane > G.lane ? 1 : -1;
      if (p.blink !== dirC) fault("lane:" + pc.index, "Blinka innan du byter körfält eller kör ut för att köra om.", false);
      else p.blinkOffAt = G.t + 1.5;
    }
    G.lane = lane; G.lanePiece = pc.index;
    // Turn lanes: the lane the car is in on the last stretch before the crossing.
    if (st.turns && t > pc.len - 35) { var tlD = laneDs(pc); pc.turnLane = p.d < (tlD[0] + tlD[1]) / 2 ? 0 : 1; }
  }
  function armOk(pc, d) { return d === 0 ? pc.arms[90] : d === 1 ? pc.arms[0] : pc.arms[180]; }
  // A real crossing's street for a way (-1, 0, 1): the instructor's when it is that way, else the one
  // nearest the middle of that way. -1 when there is none.
  function pickArm(pc, dir) {
    var A = pc.st.jx.arms, w = pc.st.jx.wantArm;
    if (w >= 0 && A[w] && A[w].dir === dir) return w;
    var mid = dir === 0 ? 90 : dir === 1 ? 0 : 180, best = -1, bd = 1e9;
    A.forEach(function (a, i) { var d = Math.abs(angDiff(a.a * DEG, mid * DEG)) + (a.ok ? 0 : 3); if (a.dir === dir && d < bd) { bd = d; best = i; } });
    return best;
  }
  // The car's way through: into a real crossing's street, or the game's square crossing.
  function myPath(pc, dir, idx) {
    if (pc.st.jx && idx >= 0) return [{ x: 1.75, y: -JH }].concat(jxLocal(270, pc.st.jx.arms[idx].a, 0, 0).slice(2));
    return [{ x: 1.75, y: -JH }].concat(turnLocal(dir, 0, 0).slice(1));
  }
  function manualJunction(pc) {
    var p = G.p, L = localTo(pc.C), distC = Math.hypot(L.u, L.w), MA = mapArea();
    if (!pc.entered && (L.w > -JH - 2.5 || distC < JH + 4)) {
      pc.entered = true; pc.entryBlink = p.blink; pc.entryBlinkS = p.blinkS; pc.maxV = 0;
      var guess = p.blink && armOk(pc, p.blink) ? p.blink : armOk(pc, 0) ? 0 : pc.want;
      if (pc.st.ctrl === "stopp" && !pc.stopped) fault("stop:" + pc.index, "Du stannade inte vid stopplinjen. Vid stopplikt ska bilen stå helt still.", true);
      yieldCheck(pc, polyG(pc.C, myPath(pc, guess, pc.st.jx ? pickArm(pc, guess) : -1)));
    }
    if (!pc.entered) return;
    pc.maxV = Math.max(pc.maxV, p.v);
    var dir, idx = -1;
    if (pc.st.jx) {
      // A real crossing: out past the middle, match the street whose lane the car is on (removing right-lane bias).
      if (distC < JH + 1.5) return;
      if (L.w < -JH + 0.5 && Math.abs(L.u - 1.75) < 5) return;
      var bestSc = 1e9;
      pc.st.jx.arms.forEach(function (a, i) {
        var rad = a.a * DEG, dx = Math.cos(rad), dy = Math.sin(rad);
        var along = L.u * dx + L.w * dy, side = L.u * dy - L.w * dx;
        if (along < 4) return;
        var sc = Math.abs(side - 1.75);
        if (side >= -6.5 && side <= 8.0 && sc < bestSc) { bestSc = sc; idx = i; }
      });
      // High-speed / wide-corner fallback: match the nearest exit arm by direction so pending never gets stuck behind the car.
      if (idx < 0 && distC > JH + 6) {
        var carAng = Math.atan2(L.w, L.u), bestDa = 55 * DEG;
        pc.st.jx.arms.forEach(function (a, i) {
          var da = Math.abs(angDiff(a.a * DEG, carAng));
          if (da < bestDa) { bestDa = da; idx = i; }
        });
        if (idx >= 0 && !(MA && onRealAsphalt(MA, p.x, p.y, 0.5))) { crash("Du körde av vägen!"); return; }
      }
      if (idx < 0) {
        if (!(MA && onRealAsphalt(MA, p.x, p.y, 0.5))) crash("Du körde av vägen!");
        return;
      }
      dir = pc.st.jx.arms[idx].dir;
    } else {
      dir = L.w > JH + 1.5 && Math.abs(L.u) < JH ? 0 : L.u > JH + 1.5 ? 1 : L.u < -JH - 1.5 ? -1 : null;
      if (dir === null) return;
      if (!armOk(pc, dir)) { crash("Du körde av vägen!", "jxoff:" + pc.index); return; }
    }
    signRules(pc, dir);
    if (dir !== pc.want && !pc.st.free) fault("route:" + pc.index, pc.st.routeMsg || (pc.want === 0 ? "Vi skulle köra rakt fram." : pc.want === 1 ? "Vi skulle svänga höger." : "Vi skulle svänga vänster."), false);
    if (dir !== 0 && pc.entryBlink !== dir) fault("blink:" + pc.index, "Du glömde blinka före svängen.", false);
    else if (dir !== 0 && pc.entryBlinkS > pc.s0 - 22) fault("blink:" + pc.index, "Blinka tidigare, i god tid före svängen.", false);
    if (dir !== 0 && pc.maxV * KMH > 32) fault("turn:" + pc.index, "För hög fart i svängen!", false);
    var tlPrev = G.course.pieces[pc.index - 1];
    if (tlPrev && tlPrev.st.turns && tlPrev.turnLane != null && tlPrev.st.turns[tlPrev.turnLane].indexOf(dir) < 0)
      fault("turnLane:" + pc.index, "Fel körfält! Pilarna visar vart körfältet går. Lägg dig i rätt körfält i god tid före korsningen.", false);
    if (pc.st.jx && idx !== pc.st.jx.wantArm && dir === pc.want && !pc.st.free) fault("route:" + pc.index, "Fel gata. Det går två vägar åt det hållet, vi skulle ta den andra.", false);
    pc.dir = dir; pc.armIdx = pc.st.jx ? idx : null;
    pc.poly = polyG(pc.C, myPath(pc, dir, idx));
    pc.len = pc.poly.len; pc.open = false;
    p.blink = 0;
    G.course.close(pc);
    p.s = project(pc.s0 + pc.len); p.d = sideOf(p.s); G.prevS = p.s; G.lane = null;
  }
  function manualRound(pc) {
    var p = G.p, t = p.s - pc.s0, L = localTo(pc.C), r = Math.hypot(L.u, L.w), MA = mapArea();
    if (!pc.entered && (r < pc.g.outer + 3 || L.w > -pc.g.outer + 2 || t >= pc.joinT)) pc.entered = true;
    if (!pc.entered || r < pc.g.outer + 2.5) return;
    // Still on the entry arm before entering the circle: do not exit prematurely.
    if (L.w < -pc.g.outer + 1 && Math.abs(L.u) < 7 && t < pc.joinT + 4) return;
    // The exit whose lane the car left along (removing right-lane bias).
    var arm = null, bestSc = 1e9;
    pc.armList.forEach(function (a) {
      var rad = a * DEG, dx = Math.cos(rad), dy = Math.sin(rad);
      var along = L.u * dx + L.w * dy, side = L.u * dy - L.w * dx;
      if (along < pc.g.outer - 1) return;
      var sc = Math.abs(side - 1.75);
      if (side >= -6.5 && side <= 8.0 && sc < bestSc) { bestSc = sc; arm = a; }
    });
    // High-speed / wide-exit fallback: match the nearest exit arm by direction so pending never gets stuck.
    if (arm === null && !pc.st.turn && r > pc.g.outer + 5) {
      var carAng = Math.atan2(L.w, L.u), bestDa = 55 * DEG;
      pc.armList.forEach(function (a) {
        var da = Math.abs(angDiff(a * DEG, carAng));
        if (da < bestDa) { bestDa = da; arm = a; }
      });
      if (arm !== null && !(MA && onRealAsphalt(MA, p.x, p.y, 0.5))) { crash("Du körde av vägen!"); return; }
    }
    if (arm === null) {
      if (pc.st.turn) { if (G.t - (pc.edgeWarnT || -99) > 4) { pc.edgeWarnT = G.t; say("Här tar kartan slut — vänd tillbaka!", "warn"); } return; }
      if (!(MA && onRealAsphalt(MA, p.x, p.y, 0.5))) crash("Du körde av vägen!");
      return;
    }
    var cand = pc.exitAt.filter(function (ex) { return ex.a === arm && ex.t <= t + 25; });
    var ex = cand.length ? cand[cand.length - 1] : pc.exitAt.filter(function (e) { return e.a === arm; })[0];
    var k = ((ex.k - 1) % pc.nExits) + 1; pc.exitK = k;
    if (pc.st.turn && k !== 4) {
      if (G.t - (pc.edgeWarnT || -99) > 4) { pc.edgeWarnT = G.t; say("Här tar kartan slut — vänd tillbaka!", "warn"); }
      return;
    }
    if (k !== pc.want) fault("route:" + pc.index, "Fel avfart. Vi skulle ta avfart nummer " + pc.want + ".", false);
    if (p.blink !== 1 && !pc.st.turn) fault("blink:" + pc.index, "Blinka höger innan du kör ut ur cirkulationsplatsen.", false);
    pc.poly = polyG(pc.C, roundLocal(270, ex.th, ex.a, 0, 0, pc.g)); pc.len = pc.poly.len; pc.open = false;
    p.blink = 0;
    G.course.close(pc);
    p.s = project(pc.s0 + ex.t + 12); p.d = sideOf(p.s); G.prevS = p.s; G.lane = null;
  }

  function crossed(x) { return G.prevS < x && G.p.s >= x; }
  function front() { return G.p.s + CAR.hl; }

  // The limit that applies where the car is: from the last speed sign passed
  // (tätort 50, outside 70, gångfart about 7), or the stretch's own limit before any sign.
  var SIGN_LIMIT = { E5: 50, E6: 70, E9: 7, E10: 50 };
  function limitAt(s) {
    var best = null;
    G.course.signs.forEach(function (sg) {
      var v = sg.speed || SIGN_LIMIT[sg.code];
      if (v && !sg.pos && sg.s <= s + CAR.hl && (!best || sg.s >= best.s)) best = { s: sg.s, v: v };
    });
    return best ? best.v : G.course.pieceAt(s).limit;
  }
  function checkRules(dt) {
    var p = G.p, pc = curPiece(), kmh = p.v * KMH, lim = G.limit = limitAt(p.s);
    if (G.weather === "night" && pc.kind === "road" && pc.env !== "stad") {
      var meet = G.npcs.some(function (n) { return n.mode === "path" && n.dir < 0 && n.s > p.s && n.s - p.s < 150; });
      if (meet && p.high) { G.glareT = (G.glareT || 0) + dt; if (G.glareT > 1.5) fault("glare:" + pc.index, "Blända av! Byt till halvljus när du möter någon.", false); }
      else G.glareT = 0;
      if (!meet && !p.high && p.v > 12 && !G.hbTip) { G.hbTip = true; say("Det är mörkt och fritt framåt. Slå på helljuset " + (touchUI ? "med den gula knappen" : "med H") + ", så ser du längre."); }
    }
    // Passing a cyclist or a rider: keep well out to the side, and slow down for the horse.
    G.npcs.forEach(function (n) {
      if ((n.kind !== "bike" && n.kind !== "horse") || n.passedBy) return;
      if (G.prevS < n.s && p.s >= n.s) {
        n.passedBy = true;
        var horse = n.kind === "horse";
        if (Math.abs(n.d - p.d) < (horse ? 2.6 : 2.2)) fault((horse ? "horse:" : "bike:") + n.id, horse ? "För nära hästen! Kör förbi med stort avstånd i sidled, hästar kan bli rädda." : "För nära cyklisten! Kör om med ordentligt avstånd i sidled.", false);
        else if (horse && p.v * KMH > 45) fault("horse:" + n.id, "För fort förbi hästen! Sakta in ordentligt när du kör förbi en ryttare.", false);
        else if (!n.praised) { n.praised = true; praise(horse ? "Bra, lugnt och med stort avstånd förbi hästen." : "Bra, du gav cyklisten gott om plats."); }
      }
    });
    // Speed bumps.
    G.course.feats.forEach(function (f) {
      if (f.kind === "bump" && crossedFront(f.s)) {
        thump(clamp(0.45 + kmh / 55, 0.4, 1.3));
        if (kmh > lim + 7) fault("bump:" + f.s, "För fort över farthindret!", false);
      }
    });
    // Speed: more than 5 km/h over for two seconds.
    // A gentle word first (once per stretch of road), so the fault never comes out of nowhere.
    if (kmh > lim + 5) p.overT += dt; else p.overT = 0;
    if (kmh > lim + 2) G.warnT = (G.warnT || 0) + dt; else G.warnT = 0;
    if (G.warnT > 0.4 && !G.lesson.exam && !G.faultKeys["speed:" + pc.index] && G.warnSpeed !== pc.index) {
      G.warnSpeed = pc.index; say("Lite för fort, släpp gasen. Här gäller " + lim + " km/h.", "warn");
    }
    if (p.overT > 2) fault("speed:" + pc.index, "För fort! Här gäller " + lim + " km/h.", kmh > lim + 15);
    // Driving on the wrong side of a two-lane road.
    if (pc.kind === "road" && pc.st.opp !== 0 && p.d < -1.2) {
      p.leftT += dt;
      if (pc.isSolid(p.s - pc.s0) && p.d < -1.6) fault("solid:" + pc.index, "Du körde över heldragen linje!", true);
      if (p.leftT > 9) fault("keepRight:" + pc.index, "Kör tillbaka till höger sida när du har kört om.", false);
    } else if (pc.kind === "mv" && p.d < -2) {
      var busyRight = G.npcs.some(function (n) { return n.mode === "path" && n.dir > 0 && Math.abs(n.d) < 1.5 && n.s > p.s - 5 && n.s < p.s + 80; });
      p.leftT = busyRight ? 0 : p.leftT + dt;
      if (p.leftT > 14) fault("keepRight:" + pc.index, "Kör i högra körfältet när du inte kör om.", false);
    } else p.leftT = 0;
    // Following distance.
    var ahead = null;
    G.npcs.forEach(function (n) {
      if (n.mode === "path" && n.dir > 0 && !n.parked && Math.abs(n.d - p.d) < 1.6 && n.s > p.s) { if (!ahead || n.s < ahead.s) ahead = n; }
    });
    if (ahead && p.v > 30 / KMH) {
      var gap = ahead.s - ahead.hl - p.s - CAR.hl;
      if (gap / p.v < 1.0) p.closeT += dt; else p.closeT = Math.max(0, p.closeT - dt);
      if (p.closeT > 1 && !G.lesson.exam && !G.faultKeys["close:" + pc.index] && G.warnClose !== pc.index) {
        G.warnClose = pc.index; say("Du närmar dig bilen framför. Släpp gasen och håll avstånd.", "warn");
      }
      if (p.closeT > 2.5) fault("close:" + pc.index, "Du ligger för nära bilen framför. Håll större avstånd.", false);
    } else p.closeT = Math.max(0, p.closeT - dt);
  }

  // ---------- pieces ----------
  function updatePiece(pc, dt) {
    var p = G.p, st = pc.st, t = p.s - pc.s0;
    // Instructor lines at distances along the piece.
    (st.say || []).forEach(function (sy, i) {
      if (!pc.said[i] && t >= sy[0]) { pc.said[i] = true; say(sy[1]); }
    });
    if (pc.kind === "road" || pc.kind === "mv") updateRoad(pc, dt, t);
    else if (pc.kind === "junction") updateJunction(pc, dt);
    else if (pc.kind === "round") updateRound(pc, dt);
  }

  function updateRoad(pc, dt, t) {
    var st = pc.st, p = G.p, course = G.course;
    if (!pc.started && t > -200) {
      pc.started = true;
      (st.ahead || []).forEach(function (a) {
        var vtAt = a.queue ? queueFn(pc, a) : a.brakeAt ? brakeFn(pc, a) : null;
        var bikeD = Math.min(1.15, eR(pc) - 0.55);
        if (st.my === 2 && st.opp) bikeD = eR(pc) - 0.65;
        var car = new PathCar({ s: pc.s0 + a.s + (a.brakeAt || a.queue ? 0 : (Math.random() * 2 - 1) * 15), d: a.d != null ? a.d : a.kind === "bike" ? bikeD : a.kind === "horse" ? 1.25 : 0, v: a.v * (a.brakeAt || a.queue ? 1 : 0.9 + Math.random() * 0.2) / KMH, kind: a.kind || "car", color: a.color, vtAt: vtAt, ttl: a.ttl ? pc.s0 + a.ttl : 0 });
        if (a.brakeAt) car.suddenAt = pc.s0 + a.brakeAt;
        G.npcs.push(car);
      });
      (st.parked || []).forEach(function (s) {
        var jitter = st.pocket ? 0 : (Math.random() * 2 - 1) * 1.5;
        G.npcs.push(new PathCar({ s: pc.s0 + s + jitter, d: 3.0, v: 0, kind: "car", parked: true }));
      });
    }
    (st.oncoming || []).forEach(function (o, i) {
      var key = "on" + i;
      // Each oncoming car comes a little earlier or later, and at its own speed, every run.
      if (pc["onAt" + i] == null) pc["onAt" + i] = o + (Math.random() * 2 - 1) * 25;
      if (!pc[key] && t >= pc["onAt" + i]) {
        pc[key] = true;
        var s = Math.min(p.s + 200 + Math.random() * 60, course.endS - 4), spc = course.pieceAt(s);
        if (s - p.s > 40 && spc && (spc.kind === "road" || spc.kind === "mv") && spc.st.opp !== 0) {
          var od = spc.kind === "mv" ? (Math.random() < 0.5 ? -14.35 : -17.85) : spc.st.opp === 2 && Math.random() < 0.5 ? -7 : Math.max(eL(spc) + 1.15, -3.5);
          G.npcs.push(new PathCar({ s: s, d: od, dir: -1, v: (spc.limit - 14 + Math.random() * 12) / KMH }));
        }
      }
    });
    (st.behind || []).forEach(function (b, i) {
      var key = "bh" + i;
      if (!pc[key] && t >= b.at) {
        pc[key] = true;
        var car = new PathCar({ s: p.s - (b.back || 110), d: b.d != null ? b.d : 0, v: b.v / KMH, kind: b.kind || "car" });
        G.npcs.push(car);
        if (b.kind === "amb") say("Jag hör sirener! Utryckningsfordon bakifrån. Blinka höger så kör du åt sidan och saktar in.", "", true);
      }
    });
    extraLife(pc, dt, t);
    // The moose: a new place, side, pace and warning distance every run, and sometimes a calf after it.
    if (st.moose && !pc.moose) {
      var mr = Math.random;
      pc.moose = { s: clamp(st.moose.s + (mr() * 2 - 1) * 0.35 * pc.len, 90, pc.len - 25), side: mr() < 0.5 ? 1 : -1,
        v: 2.6 + mr() * 1.6, lead: 70 + mr() * 40, calf: mr() < 0.35 };
    }
    if (st.moose && !pc.mooseOn && t >= pc.moose.s - pc.moose.lead) {
      pc.mooseOn = true; pc.calfT = 1.6 + Math.random() * 1.6;
      G.npcs.push(new Walker({ kind: "moose", s: pc.s0 + pc.moose.s, u: 13.5 * pc.moose.side, vu: -pc.moose.side * pc.moose.v, owner: pc, trigger: 0 }));
    }
    if (pc.mooseOn && pc.moose.calf && pc.calfT > 0) {
      pc.calfT -= dt;
      if (pc.calfT <= 0) G.npcs.push(new Walker({ kind: "moose", s: pc.s0 + pc.moose.s + 4, u: 13.5 * pc.moose.side, vu: -pc.moose.side * pc.moose.v * 1.15, owner: pc, trigger: 0 }));
    }
    if (st.child && !pc.childOn && t >= st.child.s - 20) {
      pc.childOn = true;
      G.npcs.push(new Walker({ kind: "child", s: pc.s0 + st.child.s, u: 3.4, vu: -1.7, owner: pc, trigger: 0, color: "#f18f01" }));
    }
    signRoad(pc, dt, t);
    if (st.finish && G.examGoals && G.examStage < G.examGoals.length - 1 && t > 6 && !pc.examNext) {
      pc.examNext = true;
      G.examStage++;
      G.gps = G.examGoals[G.examStage];
      G.resyncT = -99;
      say("Bra, nu fortsätter vi mot " + G.gps + " (" + (G.examStage + 1) + " av " + G.examGoals.length + ").", "good");
      if (mapArea()) resyncRealCourse(mapArea());
      return;
    }
    if (st.finish && t > 12 && t <= pc.len + 30) {
      if (p.v < 0.3 && G.finishT < 0) G.finishT = G.t;
      if (t > pc.len - 3) { p.v = 0; if (G.finishT < 0) G.finishT = G.t; }
    }
    if (pc.kind === "mv" && st.dec && t >= st.dec[1] - 2 && !pc.exitDone) {
      pc.exitDone = true;
      if (p.d > 2) { praise("Snyggt! Nu har vi lämnat motorvägen."); G.finishT = G.t + 2; }
      else { fault("exit", "Vi missade avfarten. Byt körfält i god tid nästa gång.", false); G.finishT = G.t + 2; }
    }
    if (pc.kind === "mv" && st.acc && !pc.mergeChecked && p.d < 0.5 && t < st.acc + 30) {
      pc.mergeChecked = true;
      if (p.v * KMH < 65) fault("merge", "Du körde in på motorvägen för sakta. Gasa upp i accelerationsfältet.", false);
      else praise("Bra påfart!");
    }
  }
  // More traffic and more people than the lesson itself has, from the menu settings.
  function extraLife(pc, dt, t) {
    var p = G.p, lvT = store.traffic || 0, lvP = store.walkers || 0;
    if (pc.env === "stad" && !pc.strollers && t > -150 && (lvP > 0 || (pc.st.real && !pc.st.noWalk && pc.len > 60))) {
      pc.strollers = true;
      var r = rng(pc.s0 + 5);
      var n = lvP > 0 ? Math.round(pc.len / 45 * lvP) : (pc.len > 115 ? 2 : 1);
      var rOff = eR(pc) + (pc.parking ? 2.5 : 0) + 1.15, lOff = eL(pc) - 1.15;
      for (var i = 0; i < n; i++) {
        var right = r() < 0.5, u = right ? rOff : lOff;
        var wk = new Walker({ kind: "stroll", s: pc.s0 + 10 + r() * (pc.len - 20), u: u, vs: (r() < 0.5 ? -1 : 1) * (1.0 + r() * 0.5) });
        wk.lo = pc.s0 + 4; wk.hi = pc.s0 + pc.len - 4; G.npcs.push(wk);
      }
    }
    // Real cyclists riding strictly along real OSM cycleways nearby (never on grass or car lanes).
    var A = mapArea();
    if (A && A.paths && A.paths.length && (!G.cycT || G.t - G.cycT > 6)) {
      G.cycT = G.t;
      var curCyc = G.npcs.filter(function (n) { return n.mode === "poly" && n.kind === "bike"; }).length;
      if (curCyc < 3) {
        var cands = A.paths.filter(function (pt) {
          return pt.k === "cycleway" && pt.pts.length >= 2 && pt.bb[2] > p.x - 130 && pt.bb[0] < p.x + 130 && pt.bb[3] > p.y - 130 && pt.bb[1] < p.y + 130;
        });
        if (cands.length) {
          var chosen = cands[Math.floor(Math.random() * cands.length)];
          var cpts = Math.random() < 0.5 ? chosen.pts.slice() : chosen.pts.slice().reverse();
          var cpoly = new Poly(cpts);
          if (cpoly.len > 25) {
            var cyc = new PolyCar({ poly: cpoly, t: Math.random() * Math.min(20, cpoly.len * 0.3), v: 4.5, vt: 4.5, kind: "bike", prio: false, stopT: -1 });
            cyc.hl = 0.9; cyc.hw = 0.35;
            G.npcs.push(cyc);
          }
        }
      }
    }
    if (!lvT || t < 0 || t > pc.len) return;
    pc.extraT = (pc.extraT || 0) - dt;
    if (pc.extraT > 0) return;
    pc.extraT = (lvT === 1 ? 7 : 3.5) * (0.7 + Math.random() * 0.6);
    var course = G.course, s = Math.min(p.s + 230, course.endS - 4), spc = course.pieceAt(s);
    if (pc.kind === "mv") {
      if (spc && spc.kind === "mv") G.npcs.push(new PathCar({ s: s, d: Math.random() < 0.5 ? -14.35 : -17.85, dir: -1, v: (100 + Math.random() * 20) / KMH }));
      var free = !G.npcs.some(function (o) { return o.mode === "path" && o.dir > 0 && Math.abs(o.d + 3.5) < 1 && Math.abs(o.s - (p.s - 110)) < 30; });
      if (free && Math.random() < 0.6) G.npcs.push(new PathCar({ s: p.s - 110, d: -3.5, v: 125 / KMH }));
      return;
    }
    if (s - p.s < 45 || !spc || spc.kind !== "road" || spc.st.opp === 0) return;
    var busy = G.npcs.some(function (o) { return o.mode === "path" && o.dir < 0 && Math.abs(o.s - s) < 30; });
    if (!busy) G.npcs.push(new PathCar({ s: s, d: spc.st.opp === 2 && Math.random() < 0.5 ? -7 : Math.max(eL(spc) + 1.15, -3.5), dir: -1, v: (spc.limit - 6) / KMH }));
  }
  function signRoad(pc, dt, t) {
    var st = pc.st, p = G.p;
    events(pc, dt, t);
    // Omkörningsförbud: passing a motor vehicle inside the zone.
    if (st.noOvertake && t > st.noOvertake[0] && t < st.noOvertake[1]) {
      G.npcs.forEach(function (n) {
        if (n.mode !== "path" || n.dir < 0 || n.parked || n.kind === "bike") return;
        if (G.prevS < n.s && p.s >= n.s) fault("overtake:" + pc.index, "Omkörningsförbud! Skylten förbjuder omkörning här.", true);
      });
    }
    // Vägarbete: the right lane is shut; B6 says oncoming traffic goes first.
    if (st.works) {
      var w0 = pc.s0 + st.works.s, w1 = w0 + st.works.len;
      if (crossedFront(w0) && G.npcs.some(function (n) { return n.mode === "path" && n.dir < 0 && n.s > w0 - 5 && n.s < w1 + 40; }))
        fault("works:" + pc.index, "Väjningsplikt mot mötande! Vänta tills mötande har passerat vägarbetet.", true);
      if (p.s + CAR.hl > w0 && p.s - CAR.hl < w1 && p.d > -1.15) { crash("Du körde in i vägarbetet!"); return; }
    }
    // Parking: stop at the edge where parking is allowed, not where stopping is forbidden.
    if (st.park && !pc.parkDone && p.stillT > 1.2) {
      if (t > st.park.noStop[0] && t < st.park.noStop[1]) fault("park:" + pc.index, "Här får du inte stanna. Skylten förbjuder att stanna och parkera.", true);
      else if (t > st.park.zone[0] && t < st.park.zone[1]) {
        if (p.d > 1.8) { pc.parkDone = true; praise("Snyggt parkerat! Här är parkering tillåten."); G.finishT = G.t + 1.5; }
        else if (!pc.parkHint) { pc.parkHint = true; say("Kör in i parkeringsfickan till höger och stanna där."); }
      }
    }
    if (st.park && !pc.parkDone && t > pc.len - 4) { pc.parkDone = true; fault("park:" + pc.index, "Vi missade parkeringen. Stanna där skylten P står.", false); G.finishT = G.t + 1; }
    // People walking in a gångfartsområde.
    if (typeof st.street === "number" && !pc.streetOn && t > -120) {
      pc.streetOn = true;
      for (var i = 0; i < st.street; i++) {
        var wk = new Walker({ kind: "stroll", s: pc.s0 + 20 + i * (pc.len - 40) / st.street, u: i % 2 ? -4.4 : 1.45, vs: (i % 3 ? 1 : -1) * 1.1 });
        wk.lo = pc.s0 + 6; wk.hi = pc.s0 + pc.len - 6; G.npcs.push(wk);
      }
    }
  }
  function events(pc, dt, t) {
    var st = pc.st, p = G.p, f = front();
    moreEvents(pc, dt, t);
    if (!pc.evOn && t > -200) {
      pc.evOn = true;
      if (st.police) {
        G.npcs.push(new PathCar({ s: pc.s0 + st.police.s + 14, d: 3.7, v: 0, kind: "police", parked: true }));
        pc.officer = new Walker({ kind: "officer", s: pc.s0 + st.police.s, u: 2.4, vu: 0 }); G.npcs.push(pc.officer);
        pc.pol = { state: "wait", t: 0 };
      }
      if (st.accident) {
        var a0 = pc.s0 + st.accident.s;
        G.npcs.push(new PathCar({ s: a0 + 8, d: 0.35, v: 0, parked: true, yaw: 0.45, blink: 2, color: "#5a4fcf" }));
        G.npcs.push(new PathCar({ s: a0 + 14, d: 0.5, v: 0, parked: true, yaw: -0.35, blink: 2, color: COL.silver }));
        G.npcs.push(new PathCar({ s: a0 + st.accident.len, d: 3.9, v: 0, parked: true, kind: "amb" }));
        G.npcs.push(new Walker({ kind: "ped", s: a0 + 11, u: 2.9, vu: 0 }));
      }
      if (st.breakdown) {
        pc.broken = new PathCar({ s: pc.s0 + st.breakdown.s, d: 3.0, v: 0, parked: true, blink: 2, color: COL.yellow });
        G.npcs.push(pc.broken);
        G.npcs.push(new Walker({ kind: "ped", s: pc.s0 + st.breakdown.s + 4, u: 6.5, vu: 0 }));
      }
    }
    // Polisman's stop sign: arm raised. Police signals come before signs, signals and other rules.
    if (st.police && pc.pol) {
      var ps = pc.s0 + st.police.s, P = pc.pol;
      P.t += dt;
      if (P.state === "wait") {
        if (f > ps - 24 && f < ps - 1 && p.stillT > 0.8) {
          P.state = "talk"; P.t = 0;
          say("Polisen: Hej! Det här är en nykterhetskontroll. Blås i den här, tack.", "", true);
        } else if (f >= ps - 1) {
          P.state = "done"; pc.officer.vu = 1.2;
          fault("police:" + pc.index, "Du stannade inte för polisens stopptecken! Polisens tecken gäller före skyltar, signaler och andra regler.", true);
        } else if (p.stillT > 1.5 && f < ps - 24 && !P.hint) { P.hint = true; say("Kör fram lite närmare polisen och stanna där."); }
      } else if (P.state === "talk") {
        if (P.t > 3.6 && !P.said) { P.said = true; say("Polisen: Tack, det var bra. Kör försiktigt!"); }
        if (p.v > 1 && P.t < 5) fault("police:" + pc.index, "Vänta tills polisen säger att du får köra.", false);
        if (P.t > 6) { P.state = "done"; pc.officer.vu = 1.2; praise("Bra! Du stannade direkt när polisen gav tecken."); }
      }
    }
    // Trafiksäkerhetskamera.
    if (st.camera && crossedFront(pc.s0 + st.camera.s)) {
      var kmh = p.v * KMH, lim = G.limit || pc.limit;
      if (kmh > lim + 3) fault("camera:" + pc.index, "Blixt! Kameran fotograferade dig i " + Math.round(kmh) + " km/h där det är " + lim + ".", kmh > lim + 10);
      else praise("Bra fart förbi kameran.");
    }
    // Olycka: the cars stand in our lane, so oncoming traffic goes first.
    if (st.accident) {
      var w0 = pc.s0 + st.accident.s, w1 = w0 + st.accident.len;
      if (crossedFront(w0 - 2) && G.npcs.some(function (n) { return n.mode === "path" && n.dir < 0 && n.s > w0 - 5 && n.s < w1 + 40; }))
        fault("accident:" + pc.index, "Hindret står i ditt körfält, så du ska låta mötande passera först.", true);
    }
    // A car stopped on the verge: pass with room to spare.
    if (pc.broken && !pc.brokenDone && G.prevS < pc.broken.s && p.s >= pc.broken.s) {
      pc.brokenDone = true;
      if (p.d > 0.3 && p.v * KMH > 40) fault("verge:" + pc.index, "Ge mer plats och sakta in när du kör förbi en bil på vägrenen.", false);
      else praise("Bra, du gav bilen på vägrenen plats.");
    }
    if (st.darkWalker && !pc.darkOn && t > -150) {
      pc.darkOn = true;
      var dw = new Walker({ kind: "stroll", s: pc.s0 + st.darkWalker.s, u: 2.5, vs: 1.1, color: "#22252c" });
      dw.lo = pc.s0; dw.hi = pc.s0 + pc.len + 400; G.npcs.push(dw);
    }
    // Someone crossing where there is no zebra crossing.
    if (st.jaywalk && !pc.jayOn && t >= st.jaywalk.s - 26) {
      pc.jayOn = true;
      G.npcs.push(new Walker({ kind: "ped", s: pc.s0 + st.jaywalk.s, u: 4.0, vu: -1.4, color: "#6a4c93" }));
    }
  }
  function moreEvents(pc, dt, t) {
    var st = pc.st, p = G.p;
    // Fickparkering: backed into the gap, straight, close to the kerb, standing still.
    if (st.pocket && !pc.pocketDone) {
      var a0 = pc.s0 + st.pocket[0] + 2.8, a1 = pc.s0 + st.pocket[1] - 2.8, pose = G.course.poseAt(p.s);
      var straight = Math.abs(angDiff(p.a, pose.a)) < 0.24;
      if (p.s > a0 && p.s < a1 && p.d > 2.15 && p.d < 4.05 && straight && p.stillT > 1) {
        pc.pocketDone = true; praise("Snyggt fickparkerat!"); G.finishT = G.t + 1.5;
      } else if (p.s > a0 && p.s < a1 && p.d > 2.15 && p.stillT > 1.5 && !straight && !pc.pocketHint) { pc.pocketHint = true; say("Nästan! Räta upp bilen så den står parallellt med kanten."); }
      else if (p.s > a0 && p.s < a1 && p.d > 1.1 && p.d <= 2.15 && p.stillT > 1.5 && !pc.pocketInHint) { pc.pocketInHint = true; say("Lite närmare kanten till höger så står du inne i luckan."); }
      if (t > pc.len - 6 && !pc.pocketDone) { pc.pocketDone = true; fault("park:" + pc.index, "Vi hann inte fickparkera. Prova igen, stanna bredvid bilen framför luckan och backa in.", false); G.finishT = G.t + 1; }
    }
    // Halkbana: cones pop up in our lane.
    if (st.popup && !pc.popOn && t > st.popup.s - 32) {
      pc.popOn = true;
      for (var u = -1.4; u <= 1.6; u += 0.75) G.npcs.push(new PathCar({ s: pc.s0 + st.popup.s, d: u, v: 0, kind: "cone", parked: true }));
      say("Hinder! Bromsa och styr runt!", "", true);
      pc.popV = p.v * KMH;
    }
    if (st.popup && pc.popOn && !pc.popDone && p.s > pc.s0 + st.popup.s + 3) {
      pc.popDone = true;
      if (!G.crashed && !G.faults.some(function (f) { return f.kind === "crash" && /hindret/i.test(f.title); }))
        praise("Bra undanmanöver! I " + Math.round(pc.popV) + " km/h på halt underlag krävs det mycket plats.");
    }
    // Brake test: how far the car slides compared with a dry road.
    if (st.brakeTest) {
      var bt = pc.bt || (pc.bt = {});
      if (!bt.said && t > st.brakeTest.s - 2) { bt.said = true; say("Bromsa så hårt du kan nu!", "", true); }
      if (bt.said && !bt.s0 && keys.brake && p.v > 3) { bt.s0 = p.s; bt.v0 = p.v; }
      if (bt.s0 && !bt.done && p.v < 0.2) {
        bt.done = true;
        var real = p.s - bt.s0, dry = bt.v0 * bt.v0 / (2 * 7.5);
        say("Bromssträckan blev " + Math.round(real) + " meter från " + Math.round(bt.v0 * KMH) + " km/h. På torr asfalt hade den varit ungefär " + Math.round(dry) + " meter.", "good");
      } else if (bt.said && !bt.done && !bt.miss && t > pc.len - 8) {
        bt.miss = true;
        say("Du missade att bromsa helt still i bromsövningen.", "warn");
      }
    }
    // Puddles: too fast and the tyres float on the water.
    (st.puddles || []).forEach(function (ps, i) {
      if (crossedFront(pc.s0 + ps) && p.d > -1.5) {
        if (p.v * KMH > 70) { G.aquaT = 1.0; fault("aqua:" + pc.index + ":" + i, "Vattenplaning! Släpp gasen, håll ratten rakt och bromsa inte hårt.", false); }
      }
    });
    if (G.aquaT > 0) G.aquaT -= dt;
    // Tram crossing: the tram is timed to come as we do.
    if (st.tram) {
      var ts = pc.s0 + st.tram.s, T = pc.tram;
      if (!T && ts - p.s < 85 && ts - p.s > 20) {
        var pose2 = G.course.poseAt(ts), eta = Math.max(2, (ts - p.s) / Math.max(p.v, 6)), v = 11;
        var lead = Math.min(140, v * eta + 4);
        pc.tram = T = { mode: "train", id: nextId++, kind: "tram", cars: 2, hl: 13, hw: 1.3, owner: pc, gone: false,
          poly: new Poly([toG(pose2, -lead - 2, 0), toG(pose2, 200, 0)]), t: 0, v: v };
        T.crossT = lead + 2;
        G.npcs.push(T);
      }
      if (T && crossedFront(ts - 2.5)) {
        var togo = T.crossT - T.t;
        if (togo > -30 && togo < T.v * 2.5 + 6) fault("tram:" + pc.index, "Spårvagnen har företräde! Släpp fram den innan du kör över spåret.", true);
        else if (!pc.tramOk) { pc.tramOk = true; praise("Bra, du släppte fram spårvagnen."); }
      }
    }
  }
  // A car ahead that brakes hard at one spot, then drives on.
  function brakeFn(pc, a) {
    var b0 = pc.s0 + a.brakeAt, vt = a.v / KMH;
    return function (s) { return s > b0 && s < b0 + 35 ? 8 / KMH : vt; };
  }
  function queueFn(pc, a) {
    var q0 = pc.s0 + a.queue[0], q1 = q0 + a.queue[1], vt = a.v / KMH;
    return function (s) { return s > q0 - 40 && s < q1 ? 22 / KMH : vt; };
  }

  // Junctions: cross traffic is timed to meet the car, so it has to give way.
  function armOf(name) { return { right: 0, fwd: 90, left: 180 }[name]; }
  function turnOf(name) { return { straight: 0, right: 1, left: -1 }[name]; }
  function lightFor(pc, arm) {
    var L = pc.light; if (!L) return "green";
    var mine = arm === 90 || arm === 270;
    if (mine) return L.ph;
    if (L.ph === "red") {
      if (L.t >= 0.5 && L.t < 2.0) return "redyellow";
      if (L.t >= 2.0 && L.t < 6.0) return "green";
      if (L.t >= 6.0 && L.t < 10.0) return "yellow";
    }
    return "red";
  }
  // Follow a real street out from vertex v along half-edge h up to maxLen metres, offset to the right lane.
  // inward: true for traffic arriving at v (reversed so it drives towards v), false for leaving v.
  function realEdgeTrack(v, h, startDist, maxLen, inward) {
    if (!v || !h || !h.e) return null;
    var ok = function (e, f) { return e.ow === 0 || (e.ow === 1) === (inward ? !f : f); };
    if (!ok(h.e, h.f)) return null;
    var raw = [{ x: v.x, y: v.y }], curV = v, curH = h, tot = 0, used = {};
    for (var step = 0; step < 12 && tot < maxLen; step++) {
      used[curH.e.i] = true;
      var ep = curH.e.dpts || curH.e.pts;
      var pts = curH.f ? ep.slice() : ep.slice().reverse();
      for (var i = 0; i < pts.length; i++) {
        var last = raw[raw.length - 1], d = Math.hypot(pts[i].x - last.x, pts[i].y - last.y);
        if (d > 0.2) { raw.push(pts[i]); tot += d; }
      }
      curV = curH.f ? curH.e.b : curH.e.a;
      if (!curV || curV.rb || curV.edges.length < 2 || tot >= maxLen) break;
      var p1 = raw[raw.length - 2], p2 = raw[raw.length - 1], hd = headingOf(p2.x - p1.x, p2.y - p1.y);
      var best = null, bd = 55 * DEG;
      curV.edges.forEach(function (e2) {
        if (used[e2.i]) return;
        var f2 = e2.a === curV;
        if (!ok(e2, f2)) return;
        var ep2 = e2.dpts || e2.pts, q0 = f2 ? ep2[0] : ep2[ep2.length - 1], q1 = f2 ? ep2[Math.min(1, ep2.length - 1)] : ep2[Math.max(0, ep2.length - 2)];
        var dd = Math.abs(angDiff(headingOf(q1.x - q0.x, q1.y - q0.y), hd));
        if (dd < bd) { bd = dd; best = { e: e2, f: f2 }; }
      });
      if (!best) break;
      curH = best;
    }
    var L = new Poly(raw);
    if (L.len < startDist + (inward ? 8 : 5)) return null;
    // Stay strictly inside the asphalt on narrow streets and centre on 1-lane one-way streets.
    var rw = mapRoadWidth(h.e), laneOff = h.e.ow !== 0 && (parseInt(h.e.tags && h.e.tags.lanes, 10) || 1) < 2 ? 0 : Math.min(1.75, Math.max(0.85, rw / 2 - 1.05));
    var end = Math.min(L.len, maxLen), n = Math.max(2, Math.ceil((end - startDist) / 4)), out = [], sign = inward ? -1 : 1;
    for (var k = 0; k <= n; k++) {
      var q = L.at(startDist + (end - startDist) * k / n);
      out.push({ x: q.x + Math.cos(q.a) * laneOff * sign, y: q.y + Math.sin(q.a) * laneOff * sign });
    }
    if (inward) out.reverse();
    return out;
  }
  function smoothJoin(inPts, outPts) {
    var a0 = inPts[inPts.length - 2], p1 = inPts[inPts.length - 1], p2 = outPts[0], b1 = outPts[1];
    var l1 = Math.hypot(p1.x - a0.x, p1.y - a0.y) || 1, l2 = Math.hypot(b1.x - p2.x, b1.y - p2.y) || 1;
    var k = Math.max(2, 0.45 * Math.hypot(p2.x - p1.x, p2.y - p1.y));
    var c1 = { x: p1.x + (p1.x - a0.x) / l1 * k, y: p1.y + (p1.y - a0.y) / l1 * k };
    var c2 = { x: p2.x - (b1.x - p2.x) / l2 * k, y: p2.y - (b1.y - p2.y) / l2 * k };
    var mid = [];
    for (var i = 1; i < 12; i++) {
      var t = i / 12, m = 1 - t;
      mid.push({ x: m * m * m * p1.x + 3 * m * m * t * c1.x + 3 * m * t * t * c2.x + t * t * t * p2.x, y: m * m * m * p1.y + 3 * m * m * t * c1.y + 3 * m * t * t * c2.y + t * t * t * p2.y });
    }
    return inPts.concat(mid).concat(outPts);
  }
  function prevBackPts(pc, maxLen) {
    var prev = G.course.pieces[pc.index - 1];
    if (!prev || !prev.at || prev.kind !== "road") return null;
    var out = [], L = Math.min(prev.len, maxLen);
    for (var d = 2; d <= L; d += 4) out.push(prev.at(-3.5, prev.len - d));
    return out.length ? out : null;
  }
  function spawnJunctionCar(pc, spec, lead) {
    var arm = armOf(spec.from), turn = turnOf(spec.to || "straight"), out = (arm + (turn === 0 ? 180 : turn === 1 ? 90 : 270)) % 360;
    if ((arm !== 270 && !pc.arms[arm]) || (out !== 270 && !pc.arms[out])) return null;
    var land = pc.env !== "stad";
    var vt = (spec.v || (land ? 70 : 40)) / KMH;
    lead = Math.min(lead || (land ? 120 : 85), ARM - 6);
    var poly, entryT = lead;
    if (pc.st.jx) {
      var A = mapArea(), v = A && pc.st.real && A.verts[pc.st.real.key];
      var realH = function (a) {
        if (a === 270) return pc.st.real && pc.st.real.back;
        var i = pickArm(pc, a === 0 ? 1 : a === 90 ? 0 : -1);
        return i < 0 || !pc.st.real || !pc.st.real.list ? null : pc.st.real.list[i].h;
      };
      var hIn = realH(arm), hOut = realH(out);
      if (v && hIn && hOut) {
        var inPts = realEdgeTrack(v, hIn, JH, JH + lead, true);
        var outPts = out === 270 ? prevBackPts(pc, 100) || realEdgeTrack(v, hOut, JH, JH + 100, false) : realEdgeTrack(v, hOut, JH, JH + 100, false);
        if (!inPts || !outPts) return null;
        entryT = new Poly(inPts).len;
        poly = new Poly(smoothJoin(inPts, outPts));
      } else {
        var real = function (a) { if (a === 270) return 270; var i = pickArm(pc, a === 0 ? 1 : a === 90 ? 0 : -1); return i < 0 ? null : pc.st.jx.arms[i].a; };
        var ra = real(arm), ro = real(out);
        if (ra === null || ro === null) return null;
        poly = polyG(pc.C, jxLocal(ra, ro, Math.min(lead, 40), 40));
        entryT = Math.min(lead, 40);
      }
    } else {
      var tail = out === 270 ? 0 : Math.min(115, ARM - 6);
      var worldPts = turnFromArm(arm, turn, lead, tail).map(function (q) { return toG(pc.C, q.x, q.y); });
      if (out === 270) { var bk = prevBackPts(pc, 110); if (bk) worldPts = worldPts.concat(bk); }
      poly = new Poly(worldPts);
    }
    var p = G.p, eta = Math.max(1.6, (pc.s0 - p.s) / Math.max(p.v, 7)) * (spec.eta || 1);
    var t0 = spec.prio === false ? Math.max(0, entryT - 45) : Math.max(0, entryT - vt * eta);
    if (spec.at != null) t0 = Math.max(0, entryT - spec.at);
    var car = new PolyCar({ poly: poly, t: t0, v: vt, vt: vt, prio: spec.prio !== false, stopT: entryT - 1.2, owner: pc,
      blink: turn === 1 ? 1 : turn === -1 ? -1 : 0, color: spec.color });
    car.arm = arm; car.entryT = entryT;
    if (pc.light) car.canGo = function () { var l = lightFor(pc, arm); return l === "green" || (l === "yellow" && car.t > car.stopT - 8); };
    else if (spec.prio === false) car.canGo = function () {
      var pp = G.p, cleared = pp.s > pc.s0 + (pc.len || 0) + 3 && !pc.open;
      if (cleared) return true;
      if (pp.stillT > 2.5 && pc.s0 - pp.s < 25) { car.waved = true; return true; }
      return car.waved || pc.s0 - pp.s > 70;
    };
    G.npcs.push(car); pc.npcs.push(car);
    return car;
  }
  function updateJunction(pc, dt) {
    var p = G.p, st = pc.st, dist = pc.s0 - p.s;
    if (!pc.spawned && dist < (pc.env === "stad" ? 65 : 110)) {
      pc.spawned = true; pc.faultsAt = G.faults.length;
      if (!pc.light) (st.npcs || []).forEach(function (sp) { spawnJunctionCar(pc, sp); });
    }
    var L = pc.light;
    if (L) {
      L.t += dt;
      if (!L.triggered && dist < 66 && dist > 16) { L.triggered = true; L.ph = "yellow"; L.t = 0; }
      if (L.ph === "yellow" && L.t > 4.0) { L.ph = "red"; L.t = 0;
        spawnJunctionCar(pc, { from: "right", to: "straight", at: 50 }); spawnJunctionCar(pc, { from: "left", to: "straight", at: 70 }); }
      else if (L.ph === "red" && L.t > 10.0) { L.ph = "redyellow"; L.t = 0; }
      else if (L.ph === "redyellow" && L.t > 1.5) { L.ph = "green"; L.t = 0;
        if (!pc.oncomingDone && st.want === -1) { pc.oncomingDone = true; spawnJunctionCar(pc, { from: "fwd", to: "straight", at: 40, v: 40 }); } }
      else if (L.ph === "green" && L.triggered && L.t > 14.0) { L.ph = "yellow"; L.t = 0; }
      if (crossedFront(pc.s0 - 0.3) && L.ph === "red") fault("red:" + pc.index, "Du körde mot rött ljus!", true);
    }
    // Stop sign: the car has to stand still within the last metres before the line.
    if (st.ctrl === "stopp") {
      var f = front();
      if (f > pc.s0 - 12 && f < pc.s0 + 0.5 && p.v < 0.2) pc.stopped = true;
    }
    // Auto-cancel turn signal once the car finishes turning through the junction.
    if (!pc.open && !pc.blinkDone && p.s > pc.s0 + pc.len) {
      pc.blinkDone = true;
      if (p.blink && p.blinkS < pc.s0 + pc.len - 2) p.blink = 0;
    }
    // Good words once through without new faults.
    if (!pc.open && !pc.praised && p.s > pc.s0 + pc.len + 2) {
      pc.praised = true;
      if (G.faults.length === pc.faultsAt && st.good) praise(st.good);
    }
  }
  function crossedFront(x) { return G.prevS + CAR.hl < x && G.p.s + CAR.hl >= x; }

  function decideJunction(pc) {
    var p = G.p, st = pc.st, want = pc.want;
    var dir = p.blink, ok = function (d) { return d === 0 ? pc.arms[90] : d === 1 ? pc.arms[0] : pc.arms[180]; };
    if (!ok(dir)) {
      if (dir === 0) { dir = ok(want) ? want : ok(1) ? 1 : -1; fault("blink:" + pc.index, "Du glömde blinka före svängen.", false); }
      else dir = ok(want) ? want : ok(0) ? 0 : -dir;
    }
    if (dir !== 0 && p.blinkS > pc.s0 - 22 && !G.faultKeys["blink:" + pc.index]) fault("blink:" + pc.index, "Blinka tidigare, i god tid före svängen.", false);
    signRules(pc, dir);
    if (dir !== want && !pc.st.free) fault("route:" + pc.index, pc.st.routeMsg || (want === 0 ? "Vi skulle köra rakt fram." : want === 1 ? "Vi skulle svänga höger." : "Vi skulle svänga vänster."), false);
    if (dir !== 0 && p.v * KMH > 32) fault("turn:" + pc.index, "För hög fart i svängen!", false);
    if (st.ctrl === "stopp" && !pc.stopped) fault("stop:" + pc.index, "Du stannade inte vid stopplinjen. Vid stopplikt ska bilen stå helt still.", true);
    pc.dir = dir; pc.armIdx = pc.st.jx ? pickArm(pc, dir) : null;
    pc.poly = polyG(pc.C, myPath(pc, dir, pc.armIdx == null ? -1 : pc.armIdx));
    pc.len = pc.poly.len; pc.open = false;
    yieldCheck(pc, pc.poly);
    if (p.blink) p.blink = 0;
    G.course.close(pc);
  }
  // Give way: a car with right of way that will cross our path soon.
  function yieldCheck(pc, poly) {
    var st = pc.st, mine = sample(poly, 1);
    pc.npcs.forEach(function (n) {
      if (!n.prio || n.gone) return;
      var tc = conflictT(n.poly, mine, n.t);
      if (tc < 0) return;
      var togo = tc - n.t;
      if (togo > -3 && togo < n.v * 2.6 + 6) {
        if (pc.light && n.arm !== 90) return;   // their red is our green
        fault("yield:" + pc.index, pc.light ? "Mötande trafik som kör rakt fram har företräde när du svänger vänster!" :
          st.utfart ? "Utfartsregeln! När du kör ut från ett gångfartsområde eller en utfart har du väjningsplikt mot alla." :
          st.ctrl === "hoger" && !pc.arms[180] ? "Högerregeln gäller även i oskyltade T-korsningar! Bilen från höger hade företräde." :
          st.ctrl === "hoger" ? "Högerregeln! Bilen från höger hade företräde." : "Du lämnade inte företräde!", true);
      }
    });
  }
  // Turns the signs forbid: no entry into a side road, no left turn, a direction you must take.
  function signRules(pc, dir) {
    var st = pc.st, name = dir === 0 ? "fwd" : dir === 1 ? "right" : "left";
    if ((st.noEntry || []).indexOf(name) >= 0) fault("sign:" + pc.index, "Infart förbjuden! Skylten vid gatan visar att du inte får köra in där.", true);
    if (st.noLeft && dir === -1) fault("sign:" + pc.index, "Skylten förbjuder vänstersväng i korsningen!", true);
    if (st.mustGo != null && dir !== st.mustGo) fault("sign:" + pc.index, "Skylten visar påbjuden körriktning. Där måste du köra dit pilen pekar.", true);
  }
  function sample(poly, step) { var out = []; for (var t = 0; t <= poly.len; t += step) out.push(poly.at(t)); return out; }
  function conflictT(poly, pts, fromT) {
    for (var t = Math.max(0, fromT - 10); t < poly.len; t += 1) {
      var q = poly.at(t);
      for (var i = 0; i < pts.length; i++) if (Math.abs(pts[i].x - q.x) < 2.4 && Math.abs(pts[i].y - q.y) < 2.4) return t;
    }
    return -1;
  }

  function updateRound(pc, dt) {
    var p = G.p, st = pc.st, t = p.s - pc.s0;
    if (!pc.spawned && t > -70) {
      pc.spawned = true; pc.faultsAt = G.faults.length;
      (st.npcs || []).forEach(function (sp) {
        var ain = sp.fromA != null ? sp.fromA : armOf(sp.from), aout = sp.toA != null ? sp.toA : sp.to === "back" ? 270 : armOf(sp.to);
        var lead = 55, th = ringEnd(ain, aout, pc.g), poly = null;
        if (st.rb && st.real) {
          var A = mapArea(), v = A && A.verts[st.real.key];
          var hFor = function (a) {
            if (a === 270) return st.real.back;
            var i = st.rb.exits.indexOf(a);
            return i >= 0 && st.real.by[i + 1] ? st.real.by[i + 1].h : null;
          };
          var inPts = v ? realEdgeTrack(v, hFor(ain), pc.g.outer + 3, pc.g.outer + 60, true) : null;
          var outPts = v ? (aout === 270 ? prevBackPts(pc, 75) : realEdgeTrack(v, hFor(aout), pc.g.outer + 3, pc.g.outer + 70, false)) : null;
          var core = roundLocal(ain, th, aout, 0, 0, pc.g).slice(1, -1).map(function (q) { return toG(pc.C, q.x, q.y); });
          if (inPts && outPts) poly = new Poly(inPts.concat(core).concat(outPts));
          else if (inPts || outPts) poly = new Poly((inPts || [toG(pc.C, laneIn(ain, pc.g.arm).x, laneIn(ain, pc.g.arm).y)]).concat(core).concat(outPts || [toG(pc.C, laneOut(aout, pc.g.arm).x, laneOut(aout, pc.g.arm).y)]));
          else poly = polyG(pc.C, roundLocal(ain, th, aout, 0, 0, pc.g));
        } else {
          var tail = aout === 270 ? 0 : Math.min(75, ARM - 6);
          var wPts = roundLocal(ain, th, aout, Math.min(lead, ARM - 6), tail, pc.g).map(function (q) { return toG(pc.C, q.x, q.y); });
          if (aout === 270) { var bk = prevBackPts(pc, 75); if (bk) wPts = wPts.concat(bk); }
          poly = new Poly(wPts);
        }
        var vt = 25 / KMH;
        var tc = conflictT(poly, [pc.poly.at(pc.joinT)], 0);
        var eta = Math.max(1.5, (pc.joinT - t) / Math.max(p.v, 6)) * (sp.eta || 1);
        var car = new PolyCar({ poly: poly, t: Math.max(0, (tc > 0 ? tc : lead + 20) - vt * eta), v: vt, vt: vt, prio: true, stopT: -1, owner: pc, color: sp.color });
        car.tConf = tc;
        car.rbExitT = Math.max(0, poly.len - (st.rb && st.real ? 75 : 42));
        G.npcs.push(car); pc.npcs.push(car);
      });
    }
    if (crossedFront(pc.s0 + pc.g.arm - pc.g.outer - 0.5)) {
      pc.npcs.forEach(function (n) {
        if (n.gone || n.tConf < 0) return;
        var togo = n.tConf - n.t;
        if (togo > -2 && togo < n.v * 2.4 + 5) fault("yield:" + pc.index, "Bilen i cirkulationsplatsen hade företräde!", true);
      });
    }
    // Leave at the exit the car is at while blinking right.
    if (pc.open && !G.manual) {
      for (var i = 0; i < pc.exitAt.length; i++) {
        var ex = pc.exitAt[i];
        var last = i === pc.exitAt.length - 1;
        if (crossed(pc.s0 + ex.t - 6) && (pc.st.turn ? ex.k === 4 : p.blink === 1 || last)) {
          var poly = polyG(pc.C, roundLocal(270, ex.th, ex.a, 0, 0, pc.g));
          pc.poly = poly; pc.len = poly.len; pc.open = false;
          var k = ((ex.k - 1) % pc.nExits) + 1; pc.exitK = k;
          if (k !== pc.want) fault("route:" + pc.index, "Fel avfart. Vi skulle ta avfart nummer " + pc.want + ".", false);
          if (p.blinkS > pc.s0 + ex.t - 14 && !last && !pc.st.turn) fault("blink:" + pc.index, "Blinka höger lite tidigare innan du kör ut.", false);
          p.blink = 0;
          G.course.close(pc);
          break;
        }
      }
    } else if (!pc.open) {
      if (!pc.blinkDone && t > pc.len) { pc.blinkDone = true; if (p.blink && p.blinkS < pc.s0 + pc.len - 2) p.blink = 0; }
      if (!pc.praised && t > pc.len + 2) {
        pc.praised = true;
        if (G.faults.length === pc.faultsAt && st.good) praise(st.good);
      }
    }
  }

  // ---------- features on roads ----------
  function updateFeat(f, dt) {
    var p = G.p;
    if (f.kind === "zebra") {
      if (!f.started && f.s - p.s < (f.peds[0] && f.peds[0].dist || 48)) {
        f.started = true;
        var list = f.peds.slice(), extra = [0, 1, 3][store.walkers || 0];
        for (var e = 0; e < extra; e++) list.push({ side: e % 2 ? "right" : "left" });
        list.forEach(function (pd, i) {
          var fromRight = pd.side !== "left";
          var sp = f.bike ? 4.4 : 1.35;
          G.npcs.push(new Walker({ kind: f.bike ? "cyclist" : "ped", s: f.s + (i % 2 ? 0.6 : -0.6), u: fromRight ? (f.bike ? 7 : 4.2) + i * 1.2 : (f.bike ? -11 : -8.7) - i * 1.2, vu: fromRight ? -sp : sp, owner: f }));
        });
      }
      if (crossedFront(f.s - 1.6)) {
        var onIt = G.npcs.some(function (n) { return n.owner === f && n.u > -6.1 && n.u < 2.6 && !n.done; });
        if (onIt) fault(f.bike ? "bikex:" + f.s : "ped:" + f.s, f.bike ? "Cyklisten på cykelöverfarten skulle få passera först!" : "Stanna! Gående på övergångsstället har företräde.", true);
        else if (f.peds.length && !G.faultKeys["ped:" + f.s]) { f.ok = true; }
      }
      if (f.ok && !f.praised && p.s > f.s + 5) { f.praised = true; praise(f.bike ? "Bra, du släppte fram cyklisten." : "Bra, du lät den gående gå över."); }
    } else if (f.kind === "rail") {
      f.t += dt;
      if (f.state === "open" && f.s - p.s < 150 && f.s - p.s > 0 && !f.used) {
        f.used = true; f.state = "warn"; f.t = 0;
      }
      if (f.state === "warn" && f.t > 3) { f.state = "down"; f.t = 0;
        var pose = G.course.poseAt(f.s);
        var tr = { mode: "train", id: nextId++, kind: "train", hl: 32, hw: 1.6, owner: f, gone: false,
          poly: new Poly([toG(pose, 260, 0), toG(pose, -260, 0)]), t: 0, v: 26 };
        G.npcs.push(tr); f.train = tr; }
      if (f.state === "down" && f.train && f.train.t > 300) { f.state = "up"; f.t = 0; }
      if (f.state === "up" && f.t > 3) { f.state = "open"; praise("Bommarna är uppe. Nu kan vi köra."); }
      if (crossedFront(f.s - 6) && f.state !== "open") fault("rail", "Stanna när ljusen vid järnvägskorsningen blinkar!", true);
      if (f.state === "open" && f.used && !f.praised && p.s > f.s + 5 && !G.faultKeys.rail) { f.praised = true; }
    } else if (f.kind === "bus") {
      if (!f.bus) {
        var realStop = f.pc && f.pc.st.bus && f.pc.st.bus.real;
        f.bus = new PathCar({ s: f.s, d: realStop ? Math.min(0.6, eR(f.pc) - 1.05) : 3.5, v: 0, kind: "bus", color: realStop ? "#e6b800" : "#d33a3a" });
        f.bus.busState = "wait"; G.npcs.push(f.bus);
      }
      var b = f.bus;
      if (b.busState === "wait" && f.s - p.s < 55) { b.busState = "signal"; b.blink = -1; b.wait = 1.4; }
      if (b.busState === "signal") { b.wait -= dt; if (b.wait <= 0) { b.busState = "out"; b.td = 0; b.vt = 30 / KMH; } }
      if (b.busState === "out" && Math.abs(b.d) < 0.05) { b.busState = "drive"; b.blink = 0; b.vt = 38 / KMH; }
      if ((b.busState === "signal" || b.busState === "out") && front() > b.s - b.hl + 2 && p.s < b.s + b.hl)
        fault("bus", "Bussen blinkade för att köra ut. Här skulle du släppa ut den!", false);
    }
  }

  // ---------- road users ----------
  // An oncoming driver who sees you coming in their lane does what a real one would: flashes the
  // lights and honks, brakes, and steers away to whichever side you are not on (out onto the verge
  // if need be), then goes back into the lane once you have passed. Speed limits the reaction:
  // the closer you are when they notice, the harder they brake.
  function dodge(n, vt) {
    var p = G.p, gap = n.s - p.s - n.hl - CAR.hl;
    if (n.homeD == null) n.homeD = n.d;
    if (gap < -4) { if (n.dodging) { n.dodging = false; n.td = n.homeD; n.blink = 0; } return vt; }
    var close = n.v + Math.max(p.v, 0), ttc = close > 0.5 ? gap / close : 99;
    var inLane = Math.abs(p.d - n.d) < n.hw + CAR.hw + 0.6 || Math.abs(p.d - n.td) < n.hw + CAR.hw + 0.6;
    if (!n.dodging && inLane && gap < 140 && ttc < 4.5) {
      n.dodging = true;
      var pcD = curPiece(), mv = pcD.kind === "mv";
      // On city streets stay on the asphalt unless the player is nearly head-on in their lane.
      var shift = pcD.env === "stad" && Math.abs(p.d - n.d) > 1.3 ? 1.1 : 2.2;
      var right = pcD.env === "stad" ? Math.max(eL(pcD) + n.hw, n.homeD - shift) : n.homeD - shift, left = n.homeD + shift;
      n.td = mv ? n.homeD : Math.abs(p.d - right) > Math.abs(p.d - left) ? right : left;
      n.blink = n.td < n.homeD ? 1 : -1;
      if (!n.honked) { n.honked = true; beep(392, 0.22, 0.05); setTimeout(function () { beep(392, 0.3, 0.05); }, 280); }
    }
    if (n.dodging) {
      if (!inLane && Math.abs(n.d - n.td) < 0.3 && gap > 20) return Math.min(vt, n.v);   // out of the way: roll on carefully
      return ttc < 2.5 || gap < 25 ? 0 : Math.min(vt, n.v * 0.6);
    }
    return vt;
  }
  function updatePathCar(n, dt) {
    var p = G.p;
    if (n.parked) { if (n.s < p.s - 80) n.gone = true; return; }
    if (!n.idm) {
      var heavy = n.kind === "bus" || n.kind === "truck" || n.kind === "tractor";
      var profs = [{ a: 1.6, b: 2.1, T: 1.9, s0: 2.4, vMul: 0.94 }, { a: 2.2, b: 2.4, T: 1.5, s0: 2.1, vMul: 1.0 }, { a: 2.7, b: 2.6, T: 1.15, s0: 1.9, vMul: 1.05 }];
      n.idm = heavy ? { a: 1.15, b: 2.0, T: 2.0, s0: 2.8, vMul: 0.94 } : profs[(n.id || 0) % 3];
    }
    var vt = n.vtAt ? n.vtAt(n.s) : n.vt;
    var gap = Infinity, ov = 0, useIdm = false;
    if (n.dir < 0) {
      var npc = G.course.pieceAt(n.s), prevNpc = npc && npc.index > 0 ? G.course.pieces[npc.index - 1] : null;
      var badHere = n.s < 2 || !npc || npc.kind === "round" || npc.kind === "junction" || npc.st.opp === 0;
      var nearPrevJ = prevNpc && (prevNpc.kind === "round" || prevNpc.kind === "junction") && n.s - npc.s0 < 5;
      if ((badHere || nearPrevJ) && n.s < p.s - 6) { n.gone = true; return; }
      if (badHere || nearPrevJ) vt = 0;
      else vt = dodge(n, vt);
    }
    if (n.dir > 0) {
      useIdm = true;
      // Keep a natural IDM distance to whatever is ahead in the same lane.
      var check = function (s, d, hl, v) {
        if (Math.abs(d - n.d) < 1.8 && s > n.s) { var g = s - hl - n.s - n.hl; if (g < gap) { gap = g; ov = v; } }
      };
      check(p.s, p.d, CAR.hl, p.v);
      G.npcs.forEach(function (o) { if (o !== n && o.mode === "path" && o.dir > 0) check(o.s, o.d, o.hl, o.v); });
      // The ambulance goes round the car in front.
      if (n.kind === "amb") {
        var dp = p.s - n.s;
        if (!n.passed && dp > -10 && dp < 45) { n.td = -3.2; vt = n.vt; }
        if (!n.passed && n.s > p.s + 3) {
          n.passed = true;
          if (p.d < 0.6 && p.v * KMH > 30) fault("amb", "Du gav inte plats åt utryckningsfordonet!", false);
          else praise("Bra, du gav plats.");
        }
        if (n.passed && n.s > p.s + 18) n.td = 0;
        siren(clamp(1 - Math.abs(n.s - p.s) / 250, 0, 1));
      }
      if (n.kind === "bus" && (n.busState === "wait" || n.busState === "signal")) vt = 0;
      // Do not let forward road traffic drive straight off an open T-junction onto the grass.
      var pendN = G.course.pending;
      if (pendN && pendN.kind === "junction" && !pendN.arms[90] && n.s > pendN.s0 - 8) {
        if (n.s > pendN.s0 - 2) { n.gone = true; return; }
        vt = 0;
      }
    }
    if (n.ttl && (n.kind === "tractor" || n.kind === "bike" || n.kind === "horse")) {
      // On real maps, cyclists despawn cleanly at the junction instead of riding across yards and houses.
      if (n.kind === "bike" && G.lesson.real) {
        if (n.s > n.ttl) { n.gone = true; return; }
      } else {
        // The tractor turns off onto a field road, the cyclist onto a side street, the rider onto a track.
        if (n.s > n.ttl - 40 && n.kind !== "horse") n.blink = 1;
        if (n.s > n.ttl) { n.td = 6; vt = Math.min(vt, 3); }
        if (n.d > 5.9) n.gone = true;
      }
    } else if (n.ttl && n.s > n.ttl && n.s - p.s > 140) n.gone = true;
    if (useIdm) {
      if (vt <= 0.05) {
        n.v = Math.max(0, n.v - 6.0 * dt);
      } else {
        var v0 = Math.max(0.5, vt * n.idm.vMul);
        var aFree = n.idm.a * (1 - Math.pow(n.v / v0, 4)), aInt = 0;
        if (gap < 85) {
          var dv = n.v - ov;
          var sStar = n.idm.s0 + Math.max(0, n.v * n.idm.T + (n.v * dv) / (2 * Math.sqrt(n.idm.a * n.idm.b)));
          aInt = -n.idm.a * Math.pow(sStar / Math.max(0.4, gap), 2);
        }
        var idmAcc = clamp(aFree + aInt, -7.5, n.idm.a);
        n.v = clamp(n.v + idmAcc * dt, 0, Math.max(v0, n.v));
      }
    } else {
      var acc = vt > n.v ? 2.2 : -7;
      n.v = vt > n.v ? Math.min(vt, n.v + acc * dt) : Math.max(vt, n.v + acc * dt);
    }
    n.s += n.v * dt * n.dir;
    if (n.td !== n.d) { var st = Math.min(Math.abs(n.td - n.d), (n.dodging ? 4 : 2.2) * dt); n.d += n.td > n.d ? st : -st; }

    if (n.s > p.s + 420 || n.s < p.s - 200) { n.gone = true; if (n.kind === "amb") siren(0); }
  }
  function npcPose(n) {
    if (n.mode === "path") {
      var q = G.course.poseAt(n.s);
      var x = q.x + Math.cos(q.a) * n.d, y = q.y + Math.sin(q.a) * n.d;
      return { x: x, y: y, a: q.a + (n.dir < 0 ? Math.PI : 0) + (n.yaw || 0) };
    }
    if (n.mode === "poly" || n.mode === "train") return n.poly.at(n.t);
    var w = G.course.poseAt(n.s);
    var wa = n.kind === "officer" ? w.a + Math.PI : n.kind === "stroll" ? w.a + (n.vs < 0 ? Math.PI : 0) : w.a + (n.vu < 0 ? -Math.PI / 2 : Math.PI / 2);
    return { x: w.x + Math.cos(w.a) * n.u, y: w.y + Math.sin(w.a) * n.u, a: wa };
  }
  function updatePolyCar(n, dt) {
    var vt = n.vt, blocked = n.stopT > 0 && n.t < n.stopT && !(n.canGo() || n.waved);
    if (blocked) vt = Math.min(vt, Math.sqrt(2 * 4.5 * Math.max(0, n.stopT - n.t - 0.3)));
    // Brake for the player's car and other junction cars if they stand in the way.
    var me = n.poly.at(n.t), p = G.p;
    var fx = Math.sin(me.a), fy = -Math.cos(me.a), dx = p.x - me.x, dy = p.y - me.y;
    var ahead = dx * fx + dy * fy, side = Math.abs(dx * fy - dy * fx);
    if (ahead > 0 && ahead < 14 && side < 2.6) vt = Math.min(vt, Math.max(0, (ahead - 5.5) * 0.8));
    G.npcs.forEach(function (o) {
      if (o === n || o.mode !== "poly" || o.gone) return;
      var op = o.poly.at(o.t), odx = op.x - me.x, ody = op.y - me.y;
      var oa = odx * fx + ody * fy, os = Math.abs(odx * fy - ody * fx);
      if (oa > 0 && oa < 13 && os < 2.3) vt = Math.min(vt, Math.max(0, (oa - 5.2) * 0.75));
    });
    if (blocked && n.v < 0.25 && !(n.owner && n.owner.light)) {
      n.waitT = (n.waitT || 0) + dt;
      if (n.waitT > 5.5 && !(ahead > 0 && ahead < 9 && side < 2.8)) n.waved = true;
    } else n.waitT = 0;
    n.v = vt > n.v ? Math.min(vt, n.v + 2.5 * dt) : Math.max(vt, n.v - 7 * dt);
    n.t += n.v * dt;
    if (n.rbExitT != null) n.blink = n.t >= n.rbExitT ? 1 : 0;
    if (n.t > n.poly.len) n.gone = true;
  }
  function updateWalker(n, dt) {
    var p = G.p;
    n.u += n.vu * dt;
    if (n.kind === "stroll") {
      // Walks along its own block and turns round at the corners.
      n.s += n.vs * dt;
      if ((n.s < n.lo && n.vs < 0) || (n.s > n.hi && n.vs > 0)) n.vs = -n.vs;
      if (Math.abs(n.s - p.s) > 220) n.gone = true;
      return;
    }
    if (n.kind === "moose" || n.kind === "child") {
      if (!n.done && (n.vu < 0 ? n.u < -9 : n.u > 4)) {
        n.done = true;
        if (n.kind === "moose" && !G.crashed && !G.faults.some(function (f) { return f.kind === "crash" && /älg/i.test(f.title); })) praise("Bra reagerat! Älgen kom över vägen.");
        else if (n.kind === "child" && !G.crashed && !G.faults.some(function (f) { return f.kind === "crash" && /barn/i.test(f.title); })) praise("Bra! Barn kan springa ut mellan parkerade bilar.");
      }
    }
    if (n.u < -14 || n.u > 18) n.gone = true;
    if (n.kind === "cyclist" && (n.vu < 0 ? n.u < -10 : n.u > 6)) { n.done = true; n.gone = true; }
    if (n.kind === "ped" && n.vu && (n.vu < 0 ? n.u < -8.2 : n.u > 3.8)) { n.done = true; n.gone = true; }
    if (n.kind === "officer" && n.u > 4.6) n.vu = 0;
    if (n.s < p.s - 120) n.gone = true;
  }
  function updateTrain(n, dt) { n.t += n.v * dt; if (n.t > n.poly.len + 80) { n.gone = true; } }

  // ---------- crashes ----------
  function boxOf(o, pose) { return { x: pose.x, y: pose.y, a: pose.a, hl: o.hl, hw: o.hw }; }
  function overlap(A, B) {
    var axes = [A.a, A.a + Math.PI / 2, B.a, B.a + Math.PI / 2];
    for (var i = 0; i < 4; i++) {
      var ax = Math.sin(axes[i]), ay = -Math.cos(axes[i]);
      var ra = A.hl * Math.abs(Math.sin(A.a) * ax - Math.cos(A.a) * ay) + A.hw * Math.abs(Math.cos(A.a) * ax + Math.sin(A.a) * ay);
      var rb = B.hl * Math.abs(Math.sin(B.a) * ax - Math.cos(B.a) * ay) + B.hw * Math.abs(Math.cos(B.a) * ax + Math.sin(B.a) * ay);
      var dist = Math.abs((B.x - A.x) * ax + (B.y - A.y) * ay);
      if (dist > ra + rb) return false;
    }
    return true;
  }
  function checkCrash() {
    var p = G.p, me = { x: p.x, y: p.y, a: p.a, hl: CAR.hl, hw: CAR.hw };
    for (var i = 0; i < G.npcs.length; i++) {
      var n = G.npcs[i];
      if (n.mode === "train") {
        var tp = n.poly.at(n.t);
        var box = { x: tp.x, y: tp.y, a: tp.a, hl: 6, hw: 1.6 };
        for (var k = 0; k < (n.cars || 4); k++) {
          box.x = tp.x - Math.sin(tp.a) * k * 13.5; box.y = tp.y + Math.cos(tp.a) * k * 13.5;
          if (overlap(me, box)) { crash(n.kind === "tram" ? "Du krockade med spårvagnen!" : "Du krockade med tåget!"); return; }
        }
        continue;
      }
      if (overlap(me, boxOf(n, npcPose(n)))) {
        var what = { ped: "en gående", stroll: "en gående", cyclist: "en cyklist", cone: "hindret", officer: "polisen", police: "polisbilen", bike: "en cyklist", horse: "hästen", child: "ett barn", moose: "en älg", bus: "bussen", truck: "lastbilen", amb: "ambulansen", tractor: "traktorn" }[n.kind] || "en bil";
        crash("Krock med " + what + "!");
        return;
      }
    }
    var MA = mapArea();
    if (MA) {
      var hl = CAR.hl - 0.15, hw = CAR.hw - 0.1;
      var pts = [p, toG(p, hw, hl), toG(p, -hw, hl), toG(p, hw, -hl), toG(p, -hw, -hl)];
      var hs = mapHousesNear(MA, p.x, p.y, 40);
      for (var hi = 0; hi < hs.length; hi++) {
        var h = hs[hi];
        for (var pi = 0; pi < pts.length; pi++) {
          var q = pts[pi];
          if (!onRealAsphalt(MA, q.x, q.y, 0.15) && nearHouse(h, q, 0.25)) { crash("Du körde in i ett hus!"); return; }
        }
      }
    }
  }
  // Set NO_CRASH to true to switch every collision/curb warning off completely.
  var NO_CRASH = false;
  // Collisions and off-road stops the run so the driver can see what happened and press Backspace to rewind 5 s.
  function crash(text) {
    if (NO_CRASH || G.over || G.crashed) return;
    G.crashed = true; G.p.v = 0; G.cruiseV = 0; honk(false); muteAudio();
    G.faults.push({ title: text, info: FAULT_INFO.crash, serious: true, kind: "crash", t: G.t });
    say(text, "bad", true); flash("on"); thump(1.6); shake("big");
    G.finishT = G.t + 1.6;
  }

  // ---------- drawing ----------
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  }
  window.addEventListener("resize", resize);

  function rr(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function rect(c, u0, u1, w0, w1) { ctx.fillStyle = c; ctx.fillRect(u0, -w1, u1 - u0, w1 - w0); }
  function disc(c, x, y, r) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  // Dashed line along w in a piece frame; phase keeps dashes continuous between pieces.
  function dashes(u, w0, w1, dash, gap, width, phase, color) {
    ctx.fillStyle = color || COL.paint;
    var per = dash + gap, start = w0 - ((w0 + phase) % per + per) % per;
    for (var w = start; w < w1; w += per) {
      var a = Math.max(w, w0), b = Math.min(w + dash, w1);
      if (b > a) ctx.fillRect(u - width / 2, -b, width, b - a);
    }
  }
  // Faint speckles and subtle grass variation, like the situation pictures; one tile is 10 m.
  var speckle = null, asphPats = {};
  function speckles(c2, x, y, w, h) {
    if (!speckle) {
      var cv2 = document.createElement("canvas"); cv2.width = cv2.height = 128;
      var x2 = cv2.getContext("2d"), r = rng(7);
      for (var p = 0; p < 28; p++) {
        var v = r();
        x2.fillStyle = v < 0.35 ? "rgba(40,65,20,0.06)" : v < 0.7 ? "rgba(180,195,110,0.055)" : "rgba(255,255,255,0.03)";
        x2.beginPath(); x2.arc(r() * 128, r() * 128, 7 + r() * 14, 0, Math.PI * 2); x2.fill();
      }
      for (var i = 0; i < 420; i++) {
        x2.fillStyle = r() < 0.45 ? "rgba(255,255,255,0.09)" : "rgba(0,35,0,0.11)";
        x2.fillRect(Math.floor(r() * 128), Math.floor(r() * 128), r() < 0.35 ? 1.5 : 2, r() < 0.35 ? 3 : 2);
      }
      speckle = c2.createPattern(cv2, "repeat");
      if (speckle.setTransform && window.DOMMatrix) speckle.setTransform(new DOMMatrix().scale(10 / 128));
    }
    c2.fillStyle = speckle; c2.fillRect(x, y, w, h);
  }
  // Subtle mineral asphalt grain (plus wet/frost variants) for realistic 3D road surfaces.
  function asphPattern(c2, w) {
    var k = w === "rain" ? "rain" : w === "ice" ? "ice" : w === "snow" ? "snow" : "dry";
    if (asphPats[k]) return asphPats[k];
    var cv2 = document.createElement("canvas"); cv2.width = cv2.height = 128;
    var x2 = cv2.getContext("2d"), r = rng(k === "rain" ? 29 : k === "ice" ? 41 : 17);
    for (var i = 0; i < 900; i++) {
      var light = r() < (k === "ice" ? 0.65 : 0.45);
      x2.fillStyle = k === "ice" ? (light ? "rgba(235,245,255,0.14)" : "rgba(40,58,76,0.12)")
        : k === "rain" ? (light ? "rgba(180,195,210,0.08)" : "rgba(12,16,22,0.14)")
        : (light ? "rgba(255,255,255,0.065)" : "rgba(0,0,0,0.08)");
      x2.fillRect(Math.floor(r() * 128), Math.floor(r() * 128), 1.5, 1.5);
    }
    var pat = c2.createPattern(cv2, "repeat");
    if (pat.setTransform && window.DOMMatrix) pat.setTransform(new DOMMatrix().scale(2.4 / 128));
    return (asphPats[k] = pat);
  }
  function framePiece(P) { ctx.save(); ctx.translate(P.x, P.y); ctx.rotate(P.a); }
  // A bending road is drawn as straight bits, each cut off where it meets the next along the line
  // halfway between their sideways directions, so lane lines and kerbs meet without a gap.
  function inFrame(pc, fn) {
    if (!pc.segs) { framePiece(pc.P); fn(pc); ctx.restore(); return; }
    var fr = pc.frames, U = 80, k;
    if (!fr) {
      var S = pc.segs, pts = S.map(function (w) { return pc.poseAt(w); }), chord = [];
      for (k = 0; k + 1 < S.length; k++) chord.push(headingOf(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y));
      var cut = S.map(function (w, j) {
        var a1 = j === 0 ? pc.P.a : chord[j - 1], a2 = j === S.length - 1 ? pts[j].a : chord[j], a = a1 + angDiff(a2, a1) / 2;
        return { x: Math.cos(a), y: Math.sin(a) };
      });
      fr = pc.frames = [];
      for (k = 0; k + 1 < S.length; k++) {
        var A = pts[k], B = pts[k + 1], mA = cut[k], mB = cut[k + 1], c = chord[k];
        // the bit reaches a hair past its end, so no seam shows
        var bx = B.x + Math.sin(c) * 0.08, by = B.y - Math.cos(c) * 0.08;
        var det = mB.x * mA.y - mA.x * mB.y, sx = Math.abs(det) > 1e-9 ? (mB.x * (by - A.y) - (bx - A.x) * mB.y) / det : 1e9;
        var side = function (sg) {
          if (sx * sg > 0 && Math.abs(sx) < U) return [{ x: A.x + mA.x * sx, y: A.y + mA.y * sx }];
          return [{ x: A.x + mA.x * U * sg, y: A.y + mA.y * U * sg }, { x: bx + mB.x * U * sg, y: by + mB.y * U * sg }];
        };
        fr.push({ A: A, c: c, w: S[k], clip: side(1).concat(side(-1).reverse()) });
      }
    }
    fr.forEach(function (f) {
      ctx.save(); ctx.beginPath();
      f.clip.forEach(function (q, j) { if (j) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      ctx.closePath(); ctx.clip();
      ctx.translate(f.A.x, f.A.y); ctx.rotate(f.c); ctx.translate(0, f.w);
      fn(pc); ctx.restore();
    });
  }

  // A house from above: wall edge, then a hip roof whose four sides catch the light differently
  // (sun from the upper left), a ridge along the long side, and a chimney on some of them.
  function shadeHex(hex, f) {
    var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    var m = function (c) { return Math.round(clamp(f > 0 ? c + (255 - c) * f : c * (1 + f), 0, 255)); };
    return "rgb(" + m(r) + "," + m(g) + "," + m(b) + ")";
  }
  function drawHouse(x, y, w, h, wall, roof, seed) {
    ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.fillRect(x + 0.9, y + 1.1, w, h);
    ctx.fillStyle = wall; ctx.fillRect(x, y, w, h);
    var e = 0.5, x0 = x + e, y0 = y + e, x1 = x + w - e, y1 = y + h - e, r;
    // Ridge: along the longer side, inset by half the shorter side.
    var rx0, ry0, rx1, ry1;
    if (h >= w) { r = (x1 - x0) / 2; rx0 = rx1 = x0 + r; ry0 = y0 + r; ry1 = y1 - r; }
    else { r = (y1 - y0) / 2; ry0 = ry1 = y0 + r; rx0 = x0 + r; rx1 = x1 - r; }
    var face = function (pts, f) { ctx.fillStyle = shadeHex(roof, f); ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (var i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); ctx.fill(); };
    face([x0, y0, x1, y0, rx1, ry0, rx0, ry0], 0.22);   // top: towards the sun
    face([x0, y0, rx0, ry0, rx1, ry1, x0, y1], 0.08);   // left
    face([x1, y0, x1, y1, rx1, ry1, rx0, ry0], -0.22);  // right: in shade
    face([x0, y1, rx0, ry1, rx1, ry1, x1, y1], -0.32); // bottom
    ctx.strokeStyle = shadeHex(roof, 0.35); ctx.lineWidth = 0.18;
    ctx.beginPath(); ctx.moveTo(rx0, ry0); ctx.lineTo(rx1, ry1); ctx.stroke();
    if (Math.abs(Math.sin(seed)) > 0.4) {
      var cx = rx0 + (rx1 - rx0) * 0.3 + (h >= w ? 0.8 : 0), cy = ry0 + (ry1 - ry0) * 0.3 + (h >= w ? 0 : 0.8);
      ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(cx - 0.35, cy - 0.15, 1, 1);
      ctx.fillStyle = "#7a5a4c"; ctx.fillRect(cx - 0.5, cy - 0.5, 0.9, 0.9);
      ctx.fillStyle = "#2a2a2a"; ctx.fillRect(cx - 0.3, cy - 0.3, 0.5, 0.5);
    }
  }
  function drawRoadGround(pc) { inFrame(pc, drawRoadGroundL); }
  // A bridge's deck reaches out to its railings: past the pavement where there is one.
  function bridgeEdges(pc) {
    var walk = pc.env === "stad" && !pc.st.noWalk, pr = pc.parking ? 2.5 : 0, l = eL(pc), r = eR(pc);
    return walk ? [l - 2.6 - 0.5, r + pr + 2.6 + 0.5] : [l - 0.9, r + pr + 0.9];
  }
  function drawRoadGroundL(pc) {
    var st = pc.st;
    var L = st.finish && !st.real && pc.kind === "road" ? pc.len + 55 : pc.len;
    (st.bridges || []).forEach(function (b) {
      var e = bridgeEdges(pc);
      rect("#a19f97", e[0], e[1], b[0], b[1]);
    });
    if (pc.kind === "mv") {
      if (!painting3d) pc.decor.forEach(function (d) { disc(COL.tree, d.u, -d.w, d.r); disc(COL.treeLight, d.u - d.r * 0.25, -d.w - d.r * 0.25, d.r * 0.55); });
      else if (!G_NIGHT && G.weather !== "rain") {
        ctx.fillStyle = "rgba(10,18,12,0.22)";
        pc.decor.forEach(function (d) {
          if (d.t !== "tree") return;
          ctx.beginPath(); ctx.ellipse(d.u - 0.68 * d.r * 0.6, -d.w - 0.37 * d.r * 0.6, d.r * 1.15, d.r * 0.88, -2.64, 0, Math.PI * 2); ctx.fill();
        });
      }
    } else if (pc.env === "stad") {
      var pr = pc.parking ? 2.5 : 0, er = eR(pc), el = eL(pc);
      if (!st.noWalk) { rect(COL.walk, er + pr, er + pr + 2.6, 0, L); rect(COL.walk, el - 2.6, el, 0, L); }
      else { var gv = G_SNOW ? "#c8cdd3" : "#96948c"; rect(gv, er, er + 0.42, 0, L); rect(gv, el - 0.42, el, 0, L); }
      pc.decor.forEach(function (d) {
        if (d.t !== "house" || d.gone) return;
        if (painting3d) {
          ctx.fillStyle = G_SNOW ? "#cfd5db" : "#9c9991";
          var wx = d.u > 0 ? d.u - 2.2 : d.u + d.dep;
          ctx.fillRect(wx, -d.w - d.len * 0.5 - 1.0, 2.2, 2.0);
          if (!G_NIGHT && G.weather !== "rain") {
            ctx.fillStyle = "rgba(10,18,14,0.24)";
            ctx.fillRect(d.u - 0.68 * 2.8, -d.w - d.len - 0.37 * 2.8, d.dep, d.len);
          }
        } else {
          drawHouse(d.u, -d.w - d.len, d.dep, d.len, d.c, d.roof, d.u * 3 + d.w);
        }
      });
      if (!painting3d) pc.decor.forEach(function (d) { if (d.t === "tree") { disc(COL.tree, d.u, -d.w, d.r); disc(COL.treeLight, d.u - d.r * 0.25, -d.w - d.r * 0.25, d.r * 0.55); } });
      else if (!G_NIGHT && G.weather !== "rain") {
        ctx.fillStyle = "rgba(10,18,12,0.22)";
        pc.decor.forEach(function (d) {
          if (d.t !== "tree") return;
          ctx.beginPath(); ctx.ellipse(d.u - 0.68 * d.r * 0.6, -d.w - 0.37 * d.r * 0.6, d.r * 1.15, d.r * 0.88, -2.64, 0, Math.PI * 2); ctx.fill();
        });
      }
    } else {
      pc.decor.forEach(function (d) {
        if (d.t === "field") { ctx.fillStyle = G_SNOW ? "#dce3e8" : "#8fae5c"; ctx.fillRect(d.u, -d.w - d.len, d.dep, d.len);
          ctx.fillStyle = "rgba(0,0,0,0.06)"; for (var k = 1; k < d.dep; k += 2.2) ctx.fillRect(d.u + k, -d.w - d.len, 0.6, d.len); }
      });
      if (!painting3d) pc.decor.forEach(function (d) { if (d.t === "tree") { disc("rgba(0,0,0,0.18)", d.u + 0.5, -d.w + 0.7, d.r); disc(COL.tree, d.u, -d.w, d.r); disc(COL.treeLight, d.u - d.r * 0.25, -d.w - d.r * 0.25, d.r * 0.55); } });
      else if (!G_NIGHT && G.weather !== "rain") {
        ctx.fillStyle = "rgba(10,18,12,0.22)";
        pc.decor.forEach(function (d) {
          if (d.t !== "tree") return;
          ctx.beginPath(); ctx.ellipse(d.u - 0.68 * d.r * 0.6, -d.w - 0.37 * d.r * 0.6, d.r * 1.15, d.r * 0.88, -2.64, 0, Math.PI * 2); ctx.fill();
        });
      }
    }
  }
  function drawRoadAsphalt(pc) { inFrame(pc, drawRoadAsphaltL); }
  function drawRoadAsphaltL(pc) {
    var L = pc.len, st = pc.st;
    if (pc.kind === "mv") {
      var mvEnd = st.dec ? L + 140 : L;
      rect("#8c8a82", -6.2, 4.5, 0, mvEnd);
      rect(COL.asph, -6.0, 4.3, 0, mvEnd);
      rect(COL.grassDark, -10.5, -6.2, 0, mvEnd);
      rect("#8c8a82", -21.5, -10.5, 0, mvEnd);
      rect(COL.asph, -21.3, -10.7, 0, mvEnd);
      if (st.acc) { rect(COL.asph, 4.3, 5.25, 0, st.acc); taper(5.25, st.acc, st.acc + 40, 4.3); }
      if (st.dec) { taper2(4.3, st.dec[0] - 50, st.dec[0], 5.25); rect(COL.asph, 4.3, 5.25, st.dec[0], mvEnd);
        // the ramp bends off to the right past the deceleration lane while keeping asphalt under the car during finish
        ctx.fillStyle = COL.asph; ctx.beginPath(); ctx.moveTo(1.75, -st.dec[1]); ctx.lineTo(5.25, -st.dec[1]); ctx.lineTo(30, -st.dec[1] - 60); ctx.lineTo(24, -st.dec[1] - 62); ctx.closePath(); ctx.fill(); }
      if (painting3d) {
        var patMv = asphPattern(ctx, G.weather);
        rect(patMv, -6.0, 4.3, 0, mvEnd); rect(patMv, -21.3, -10.7, 0, mvEnd);
        [-0.6, 0.6, -4.1, -2.9].forEach(function (tu) { rect("rgba(0,0,0,0.055)", tu - 0.25, tu + 0.25, 0, mvEnd); });
      }
    } else {
      var roadEnd = st.finish && !st.real ? L + 55 : L;
      var er = eR(pc) + (pc.parking ? 2.5 : 0), el = eL(pc);
      rect(COL.asph, el, er, 0, roadEnd);
      if (painting3d) {
        rect(asphPattern(ctx, G.weather), el, er, 0, roadEnd);
        [-0.6, 0.6].forEach(function (tu) { if (tu > el && tu < er) rect("rgba(0,0,0,0.055)", tu - 0.25, tu + 0.25, 0, roadEnd); });
        if (st.opp !== 0 && -3.5 > el) [-4.1, -2.9].forEach(function (tu) { if (tu > el) rect("rgba(0,0,0,0.05)", tu - 0.25, tu + 0.25, 0, roadEnd); });
      }
      if (pc.env === "stad" && !st.noWalk) {
        rect("rgba(0,0,0,0.16)", er - 0.18, er, 0, roadEnd); rect("rgba(0,0,0,0.16)", el, el + 0.18, 0, roadEnd);
        rect(COL.curb, er, er + 0.2, 0, roadEnd); rect(COL.curb, el - 0.2, el, 0, roadEnd);
        rect("#c4c0b6", er + 0.12, er + 0.2, 0, roadEnd); rect("#c4c0b6", el - 0.2, el - 0.12, 0, roadEnd);
      }
    }
  }
  function taper(u0, w0, w1, uEnd) { ctx.fillStyle = COL.asph; ctx.beginPath(); ctx.moveTo(4.3, -w0); ctx.lineTo(u0, -w0); ctx.lineTo(uEnd, -w1); ctx.closePath(); ctx.fill(); }
  function taper2(uStart, w0, w1, u1) { ctx.fillStyle = COL.asph; ctx.beginPath(); ctx.moveTo(uStart, -w0); ctx.lineTo(u1, -w1); ctx.lineTo(uStart, -w1); ctx.closePath(); ctx.fill(); }

  function drawRoadMarks(pc) { inFrame(pc, drawRoadMarksL); }
  // Railings along both edges of a bridge, with a post every 2 m.
  function drawBridgeRails(pc) {
    (pc.st.bridges || []).forEach(function (b) {
      var e = bridgeEdges(pc);
      [e[0] + 0.15, e[1] - 0.15].forEach(function (u) {
        rect("#4a5058", u - 0.13, u + 0.13, b[0], b[1]);
        for (var w = b[0]; w <= b[1]; w += 2) rect("#2c3036", u - 0.2, u + 0.2, w - 0.15, w + 0.15);
      });
    });
  }
  function drawRoadMarksL(pc) {
    drawBridgeRails(pc);
    var L = pc.len, st = pc.st, ph = pc.s0;
    if (pc.kind === "mv") {
      var mvEnd = st.dec ? L + 140 : L;
      ctx.fillStyle = COL.paint;
      ctx.fillRect(1.75 + 0.05, -mvEnd, 0.2, mvEnd);              // edge line, right
      ctx.fillRect(-5.45, -mvEnd, 0.2, mvEnd);                     // edge line, left
      dashes(-1.75, 0, mvEnd, 3, 9, 0.15, ph);                  // lane line 3+9
      ctx.fillRect(-12.6, -mvEnd, 0.2, mvEnd); ctx.fillRect(-19.6, -mvEnd, 0.2, mvEnd);
      dashes(-16.1, 0, mvEnd, 3, 9, 0.15, ph);
      ctx.fillStyle = "#c9c9c4"; ctx.fillRect(-8.4, -mvEnd, 0.25, mvEnd);   // guard rail
      if (st.acc) { ctx.fillStyle = COL.asph; ctx.fillRect(1.6, -st.acc, 0.6, st.acc); dashes(1.75, 0, st.acc, 1, 2, 0.3, ph); }
      if (st.dec) { ctx.fillStyle = COL.asph; ctx.fillRect(1.6, -st.dec[1], 0.6, st.dec[1] - st.dec[0]); dashes(1.75, st.dec[0], st.dec[1], 1, 2, 0.3, ph);
        ctx.fillStyle = COL.paint; ctx.fillRect(5.05, -st.dec[1], 0.2, st.dec[1] - st.dec[0]);
        ctx.strokeStyle = COL.paint; ctx.lineWidth = 0.2; ctx.lineCap = "butt";
        ctx.beginPath(); ctx.moveTo(5.15, -st.dec[1]); ctx.lineTo(29.9, -st.dec[1] - 60);
        ctx.moveTo(1.85, -st.dec[1]); ctx.lineTo(24.1, -st.dec[1] - 62); ctx.stroke(); }
      return;
    }
    var land = pc.env !== "stad", roadEnd = st.finish && !st.real ? L + 55 : L;
    // Centre line: mittlinje 3+9 outside built-up areas, 3+3 in them; varningslinje 9+3 before a junction; heldragen where marked.
    var warnFrom = pc.warnEnd ? Math.max(0, L - 45) : roadEnd;
    if (pc.center !== "none") {
      if (pc.center === "solid") rect(COL.paint, -1.85, -1.65, 0, roadEnd);
      else {
        var segs = [], last = 0;
        pc.solid.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (sg) { if (sg[0] > last) segs.push([last, sg[0]]); rect(COL.paint, -1.85, -1.65, sg[0], Math.min(roadEnd, sg[1])); last = sg[1]; });
        if (last < roadEnd) segs.push([last, roadEnd]);
        segs.forEach(function (sg) {
          var a = sg[0], b = Math.min(sg[1], warnFrom);
          if (b > a) dashes(-1.75, a, b, 3, land ? 9 : 3, 0.12, ph);
          if (sg[1] > warnFrom) dashes(-1.75, Math.max(a, warnFrom), sg[1], 9, 3, 0.12, ph);
        });
      }
    }
    var er = eR(pc), el = eL(pc);
    // Turn lanes: arrows in each lane before the crossing (st.turns, the ways each lane may go).
    if (st.turns && L > 30) {
      var tlD = laneDs(pc);
      [L - 16, L - 40].forEach(function (w) { if (w > 6) st.turns.forEach(function (ways, k) { laneArrow(tlD[k], w, ways); }); });
    }
    // A second lane each way (real streets with st.my / st.opp): dashed lane divider between lanes,
    // including 2-lane one-way streets (st.my === 2 && !st.opp) and crisp double centre line on 4-lane roads.
    if (st.my === 2 && st.opp) dashes(1.75, 0, roadEnd, 3, land ? 9 : 3, 0.14, ph);
    if (st.my === 2 && !st.opp) dashes(-1.75, 0, roadEnd, 3, land ? 9 : 3, 0.14, ph);
    if (st.opp === 2) dashes(-5.25, 0, roadEnd, 3, land ? 9 : 3, 0.14, ph);
    if (st.my === 2 && st.opp === 2) { rect(COL.paint, -1.96, -1.84, 0, roadEnd); rect(COL.paint, -1.66, -1.54, 0, roadEnd); }
    if (land || st.arterial) { dashes(er - 0.15, 0, roadEnd, 1, 2, 0.11, ph); dashes(el + 0.15, 0, roadEnd, 1, 2, 0.11, ph); }
    if (G_NIGHT && painting3d && pc.env === "stad") {
      var lx = er + (pc.parking ? 2.5 : 0) - 0.8;
      for (var lw = 12; lw < L - 8; lw += 32) {
        var lg = ctx.createRadialGradient(lx, -lw, 0.4, lx, -lw, 8.5);
        lg.addColorStop(0, "rgba(255,220,145,0.28)"); lg.addColorStop(1, "rgba(255,220,145,0)");
        ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, -lw, 8.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (st.zebra && st.zebra.bike) {
      // Cykelöverfart: a row of squares on each side of the crossing, the bike path in red.
      var cw = st.zebra.s;
      ctx.fillStyle = "#b45a4c"; ctx.fillRect(el, -cw - 1.3, er - el, 2.6);
      ctx.fillStyle = COL.paint;
      for (var cu = el + 0.15; cu < er - 0.15; cu += 1.0) { ctx.fillRect(cu, -cw - 1.75, 0.45, 0.45); ctx.fillRect(cu, -cw + 1.3, 0.45, 0.45); }
    } else if (st.zebra) {
      var zw = st.zebra.s;
      ctx.fillStyle = COL.paint;
      for (var u = el + 0.25; u < er - 0.15; u += 1.0) ctx.fillRect(u, -zw - 1.5, 0.5, 3);
    }
    if (st.tram) {
      var tw = st.tram.s;
      ctx.fillStyle = "#62666c"; ctx.fillRect(-60, -tw - 1.4, 120, 2.8);
      ctx.fillStyle = "#2e3034"; ctx.fillRect(-60, -tw - 0.8, 120, 0.14); ctx.fillRect(-60, -tw + 0.66, 120, 0.14);
    }
    (st.puddles || []).forEach(function (pw) {
      ctx.fillStyle = "rgba(40,70,110,0.55)"; ctx.beginPath(); ctx.ellipse(0, -pw, 1.6, 4.5, 0, 0, Math.PI * 2); ctx.fill();
    });
    if (st.bus && !st.bus.real) {
      var bw = st.bus.s;
      ctx.fillStyle = COL.asph; ctx.fillRect(1.75, -bw - 14, 3.5, 28);
      ctx.beginPath(); ctx.moveTo(1.75, -bw + 14); ctx.lineTo(5.25, -bw + 14); ctx.lineTo(1.75, -bw + 30); ctx.fill();
      ctx.beginPath(); ctx.moveTo(1.75, -bw - 14); ctx.lineTo(5.25, -bw - 14); ctx.lineTo(1.75, -bw - 26); ctx.fill();
      ctx.fillStyle = COL.yellow;
      for (var z = -12; z < 12; z += 2) { ctx.beginPath(); ctx.moveTo(5.0, -bw - z); ctx.lineTo(4.4, -bw - z - 1); ctx.lineTo(5.0, -bw - z - 2); ctx.lineWidth = 0.15; ctx.strokeStyle = COL.yellow; ctx.stroke(); }
      ctx.fillStyle = COL.walk; ctx.fillRect(5.25, -bw - 14, 2.0, 28);
    }
    if (st.works) {
      var ws = st.works.s, wl = st.works.len;
      ctx.fillStyle = "#7b6a55"; ctx.fillRect(-1.3, -ws - wl, 3.0, wl);
      ctx.fillStyle = COL.orange;
      for (var cw = ws; cw <= ws + wl; cw += 4) { ctx.beginPath(); ctx.arc(-1.45, -cw, 0.3, 0, Math.PI * 2); ctx.fill(); }
      for (var k = 0; k < 6; k++) { ctx.fillStyle = k % 2 ? "#111" : COL.yellow; ctx.fillRect(-1.6 + k * 0.55, -ws + 0.2, 0.55, 0.4); }
    }
    (st.props || []).concat(st.camera ? [{ s: st.camera.s, u: 4.6, kind: "camera" }] : []).forEach(function (pr) {
      if (pr.kind === "triangle") {
        ctx.fillStyle = COL.red; ctx.beginPath(); ctx.moveTo(pr.u, -pr.s - 0.45); ctx.lineTo(pr.u + 0.4, -pr.s + 0.25); ctx.lineTo(pr.u - 0.4, -pr.s + 0.25); ctx.closePath(); ctx.fill();
      } else if (pr.kind === "camera") {
        ctx.fillStyle = "#55595e"; ctx.fillRect(pr.u - 0.25, -pr.s - 0.25, 0.5, 0.5);
        ctx.fillStyle = "#c9c9c4"; ctx.fillRect(pr.u - 0.35, -pr.s - 0.6, 0.7, 0.45);
      }
    });
    if (st.park) {
      ctx.fillStyle = COL.paint;
      for (var pz = st.park.zone[0]; pz <= st.park.zone[1]; pz += 6) ctx.fillRect(1.75, -pz - 0.06, 2.5, 0.12);
      ctx.fillStyle = COL.yellow;
      dashes(1.9, st.park.noStop[0], st.park.noStop[1], 1, 1, 0.12, 0, COL.yellow);
    }
    (st.bumps || []).forEach(function (bw) {
      if (st.noWalk) {
        // Residential raised brick/paver threshold (like Anells väg).
        ctx.fillStyle = "#8b6258"; ctx.fillRect(el, -bw - 1.5, er - el, 3.0);
        ctx.fillStyle = "rgba(0,0,0,0.16)"; ctx.fillRect(el, -bw - 1.5, er - el, 0.16); ctx.fillRect(el, -bw + 1.34, er - el, 0.16);
      } else {
        ctx.fillStyle = "#62666c"; ctx.fillRect(el, -bw - 2.1, er - el, 4.2);
        ctx.fillStyle = COL.paint;
        for (var u = el + 0.25; u < er - 0.45; u += 1.0) {
          ctx.fillRect(u, -bw + 1.25, 0.45, 0.55); ctx.fillRect(u + 0.45, -bw + 0.7, 0.45, 0.55);
          ctx.fillRect(u, -bw - 1.8, 0.45, 0.55); ctx.fillRect(u + 0.45, -bw - 1.25, 0.45, 0.55);
        }
      }
    });
    if (st.rail) {
      var rw = st.rail.s;
      ctx.fillStyle = "#8c8274"; ctx.fillRect(-60, -rw - 2.2, 120, 4.4);
      ctx.fillStyle = "#6e523c"; for (var x = -60; x < 60; x += 1.4) ctx.fillRect(x, -rw - 1.7, 0.5, 3.4);
      ctx.fillStyle = COL.asph; ctx.fillRect(el, -rw - 2.2, er - el, 4.4);
      ctx.fillStyle = "#2e3034"; ctx.fillRect(-60, -rw - 0.85, 120, 0.2); ctx.fillRect(-60, -rw + 0.65, 120, 0.2);
      ctx.fillStyle = COL.paint; ctx.fillRect(-1.75, -rw + 6.2, 3.5, 0.4);
    }
  }

  // On a real map a junction's arms stop just past it: the map draws the real streets on from there.
  function armLen(pc) { return pc.st.real ? 3 : ARM; }
  // A real crossing drawn from the map: each real street that meets there, at its real angle and
  // width, out a little past the crossing, joined by a small rounded middle. Pavements only where
  // the streets have them. Returns false when the map has no such point (then the game's own shape).
  function edgeFrom(e, v, L) {
    var P = e.a === v ? e.pts : e.pts.slice().reverse(), out = [P[0]], d = 0;
    for (var i = 1; i < P.length && d < L; i++) {
      var a = P[i - 1], b = P[i], l = Math.hypot(b.x - a.x, b.y - a.y);
      if (d + l > L) { var f = (L - d) / l; out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }); break; }
      out.push(b); d += l;
    }
    return out;
  }
  function drawRealCrossing(pc, pass) {
    var A = mapArea(), v = A && pc.st.real && A.verts[pc.st.real.key];
    if (!v) return false;
    var line = function (pts) { ctx.beginPath(); pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.stroke(); };
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    // The streets driven in and out are the game's own roads: joined straight to the middle, so
    // they meet it without a gap. The other streets come in at their real angles.
    var drv = mapDriven(), ends = [], pcs = pc.course.pieces, prev = pcs[pc.index - 1], next = pcs[pc.index + 1];
    // The driven roads at their own width (st.w), so they meet the middle edge to edge.
    if (prev && prev.at && prev.kind === "road") ends.push([prev.at(eR(prev) / 2 + eL(prev) / 2, prev.len - 2), prev.st.noWalk, eR(prev) - eL(prev)]);
    if (next && next.at && next.kind === "road") ends.push([next.at(eR(next) / 2 + eL(next) / 2, 2), next.st.noWalk, eR(next) - eL(next)]);
    var widest = 7;
    v.edges.forEach(function (e) {
      if (drv[e.i]) return;
      var pts = edgeFrom(e, v, JH + 10), w = mapRoadWidth(e);
      widest = Math.max(widest, w);
      if (pass === 0) { ctx.strokeStyle = COL.walk; ctx.lineWidth = w + mapWalk(e); line(pts); }
      else { ctx.strokeStyle = COL.asph; ctx.lineWidth = w; line(pts); }
    });
    ends.forEach(function (en) {
      var pts = [{ x: pc.C.x, y: pc.C.y }, en[0]];
      widest = Math.max(widest, en[2]);
      if (pass === 0) { ctx.strokeStyle = COL.walk; ctx.lineWidth = en[2] + (en[1] ? 1.2 : 5.2); line(pts); }
      else { ctx.strokeStyle = COL.asph; ctx.lineWidth = en[2]; line(pts); }
    });
    if (pass === 1) disc(COL.asph, pc.C.x, pc.C.y, widest / 2 + 0.2);
    ctx.lineCap = "butt"; ctx.lineJoin = "miter";
    return true;
  }
  // Lines at a real crossing: the map's streets meet at their real angles, so the stop lines and give-way
  // teeth go across each street where it really comes in, not where a square crossing's arm would be.
  function drawRealMarks(pc) {
    var A = mapArea(), v = A && pc.st.real && A.verts[pc.st.real.key];
    if (!v) return false;
    var C = pc.C, hx = Math.sin(C.a), hy = -Math.cos(C.a), dirs = [], drv = mapDriven(), next = pc.course.pieces[pc.index + 1];
    // The road in is the game's own (arm 270); every other street by its direction out of the crossing.
    dirs.push({ x: -hx, y: -hy, a: 270 });
    var add = function (dx, dy) {
      var l = Math.hypot(dx, dy); if (l < 1) return;
      dx /= l; dy /= l;
      var along = dx * hx + dy * hy;   // 1 straight on, 0 to the side
      dirs.push({ x: dx, y: dy, a: along > Math.cos(50 * DEG) ? 90 : 0 });
    };
    if (next && next.at && next.kind === "road") { var q = next.at(-1.75, 8); add(q.x - C.x, q.y - C.y); }
    v.edges.forEach(function (e) { if (drv[e.i]) return; var pts = edgeFrom(e, v, 10), q = pts[pts.length - 1]; add(q.x - v.x, q.y - v.y); });
    ctx.fillStyle = COL.paint;
    dirs.forEach(function (d) {
      var kind = entryLine(pc, d.a);
      if (!kind || (pc.st.utfart && d.a === 270)) return;   // an utfart has no line
      // Across the lane coming in: a driver heading back along -d has the lane on his right of -d.
      var rx = d.y, ry = -d.x, r0 = d.a === 270 ? JH : HW + 1.2;
      var P = function (r, u) { return { x: C.x + d.x * r + rx * u, y: C.y + d.y * r + ry * u }; };
      var poly = function (pts) { ctx.beginPath(); pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.fill(); };
      if (kind === "stop") poly([P(r0, 0), P(r0, HW - 0.3), P(r0 + 0.5, HW - 0.3), P(r0 + 0.5, 0)]);
      else for (var u = 0.2; u < HW - 0.6; u += 0.9) poly([P(r0 + 0.2, u), P(r0 + 0.2, u + 0.6), P(r0 + 1.2, u + 0.3)]);
    });
    return true;
  }
  function drawJunction(pc, pass) {
    if (pc.st.real && pass < 2 && drawRealCrossing(pc, pass)) return;
    if (pc.st.real && pass === 2 && drawRealMarks(pc)) return;
    var ARM = armLen(pc);
    ctx.save(); ctx.translate(pc.C.x, pc.C.y); ctx.rotate(pc.C.a);
    var stad = pc.env === "stad", verge = stad ? COL.walk : COL.grass;
    var arms = [270, 0, 90, 180].filter(function (a) { return a === 270 || pc.arms[a]; });
    if (pc.st.real && pass < 2) {
      // On a real map: an open, rounded crossing that the map's own streets (at their real angles,
      // with their own pavements) run into, instead of a square with pavement corners.
      if (pass === 1) {
        disc(COL.asph, 0, 0, HW + 2.5);
        arms.forEach(function (a) { if (a === 270) return; ctx.save(); ctx.rotate((270 - a) * DEG); rect(COL.asph, -HW, HW, -JH - ARM, -JH + 0.01); ctx.restore(); });
      }
      ctx.restore(); return;
    }
    if (pass === 0) {
      if (stad) {
        rect(COL.walk, -JH - 2.6, JH + 2.6, -JH - 2.6, JH + 2.6);
        arms.forEach(function (a) { if (a === 270) return; ctx.save(); ctx.rotate((270 - a) * DEG); rect(COL.walk, -HW - 2.6, HW + 2.6, -JH - ARM, -JH); ctx.restore(); });
      }
    } else if (pass === 1) {
      rect(COL.asph, -JH, JH, -JH, JH);
      [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (c) { disc(verge, c[0] * JH, -c[1] * JH, RC); });
      arms.forEach(function (a) { if (a === 270) return; ctx.save(); ctx.rotate((270 - a) * DEG); rect(COL.asph, -HW, HW, -JH - ARM, -JH + 0.01); ctx.restore(); });
      if (!pc.arms[90]) rect(verge, -JH, JH, HW, JH + 0.1);
      if (!pc.arms[0]) rect(verge, HW, JH + 0.1, -JH, JH);
      if (!pc.arms[180]) rect(verge, -JH - 0.1, -HW, -JH, JH);
      if (stad && !pc.arms[90]) rect(COL.curb, -JH, JH, HW, HW + 0.2);
    } else {
      arms.forEach(function (a) {
        ctx.save(); ctx.rotate((270 - a) * DEG);
        if (a !== 270) dashes(0, -JH - ARM, -JH, 3, stad ? 3 : 9, 0.12, 0);
        var line = entryLine(pc, a);
        if (line === "stop") rect(COL.paint, 0, HW, -JH - 0.5, -JH);
        else if (line === "yield") { ctx.fillStyle = COL.paint; for (var u = 0.2; u < HW - 0.4; u += 0.9) { ctx.beginPath(); ctx.moveTo(u, JH + 0.2); ctx.lineTo(u + 0.6, JH + 0.2); ctx.lineTo(u + 0.3, JH + 1.2); ctx.closePath(); ctx.fill(); } }
        ctx.restore();
      });
    }
    ctx.restore();
  }
  function entryLine(pc, a) {
    var c = pc.ctrl;
    if (c === "ljus") return "stop";
    if (c === "stopp") return a === 270 || a === 90 ? "stop" : "";
    if (c === "vaj") return a === 270 || a === 90 ? "yield" : "";
    if (c === "huvud") return a === 0 || a === 180 ? "yield" : "";
    return "";
  }

  function drawRound(pc, pass) {
    var ARM = armLen(pc), g = pc.g;
    if (pc.st.real && pc.st.turn) {
      var prevT = pc.course.pieces[pc.index - 1];
      var erT = prevT && prevT.kind === "road" ? eR(prevT) : HW, elT = prevT && prevT.kind === "road" ? eL(prevT) : -HW;
      if (pass === 0) {
        ctx.save(); ctx.translate(pc.C.x, pc.C.y); ctx.rotate(pc.C.a);
        disc(G_SNOW ? "#c8cdd3" : "#96948c", 0, 0, g.path + 2.75);
        ctx.restore();
      } else if (pass === 1) {
        ctx.save(); ctx.translate(pc.C.x, pc.C.y); ctx.rotate(pc.C.a);
        disc(COL.asph, 0, 0, g.path + 2.2);
        rect(COL.asph, elT + 1.75, erT + 1.75, -g.arm, 0);
        ctx.restore();
      }
      return;
    }
    ctx.save(); ctx.translate(pc.C.x, pc.C.y); ctx.rotate(pc.C.a);
    var stad = pc.env === "stad";
    var arms = pc.st.turn ? [270] : [270].concat(pc.armList.filter(function (a) { return a !== 270; }));
    if (pass === 0) {
      if (stad) { disc(COL.walk, 0, 0, g.outer + 2.6); arms.forEach(function (a) { ctx.save(); ctx.rotate((270 - a) * DEG); rect(COL.walk, -HW - 2.6, HW + 2.6, -g.arm - (a === 270 ? 0 : ARM), -g.outer + 2); ctx.restore(); }); }
    } else if (pass === 1) {
      disc(COL.asph, 0, 0, g.outer);
      arms.forEach(function (a) { ctx.save(); ctx.rotate((270 - a) * DEG); rect(COL.asph, -HW, HW, -g.arm - (a === 270 ? 0 : ARM), -g.outer + 3); ctx.restore(); });
      if (g.island >= 5) {
        disc(G_SNOW ? "#989da4" : "#96948c", 0, 0, g.island + 1.35);
        ctx.strokeStyle = "rgba(40,40,44,0.22)"; ctx.lineWidth = 0.12; ctx.beginPath();
        for (var ca = 0; ca < Math.PI * 2; ca += Math.PI / 18) {
          ctx.moveTo(Math.cos(ca) * (g.island + 0.4), Math.sin(ca) * (g.island + 0.4));
          ctx.lineTo(Math.cos(ca) * (g.island + 1.3), Math.sin(ca) * (g.island + 1.3));
        }
        ctx.stroke();
      }
      disc(COL.curb, 0, 0, g.island + 0.35); disc(COL.grass, 0, 0, g.island);
      if (g.outer - g.island > 7.5 && !pc.st.turn) {
        ctx.save(); ctx.strokeStyle = COL.paint; ctx.lineWidth = 0.14; ctx.setLineDash([2.5, 2.5]);
        ctx.beginPath(); ctx.arc(0, 0, (g.island + 1.35 + g.outer) * 0.5, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      if (!painting3d) {
        var tk = Math.min(1, g.island / 7.5);
        disc(COL.tree, 1.2 * tk, -0.8 * tk, 2.8 * tk); disc(COL.treeLight, 0.6 * tk, -1.4 * tk, 1.5 * tk);
      }
    } else {
      arms.forEach(function (a) {
        ctx.save(); ctx.rotate((270 - a) * DEG);
        dashes(0, -g.arm - (a === 270 ? 0 : ARM), -g.outer - 8, 3, stad ? 3 : 9, 0.12, 0);
        if (pc.st.turn) { ctx.restore(); return; }
        // splitter island and give-way teeth
        var sl = Math.min(8, Math.max(3, g.arm - g.outer - 0.5));
        ctx.fillStyle = COL.walk; ctx.beginPath(); ctx.moveTo(-0.15, g.outer + 0.5); ctx.lineTo(0.15, g.outer + 0.5); ctx.lineTo(0.7, g.outer + sl); ctx.lineTo(-0.7, g.outer + sl); ctx.closePath(); ctx.fill();
        ctx.fillStyle = COL.paint;
        for (var u = 0.9; u < HW - 0.4; u += 0.9) { ctx.beginPath(); ctx.moveTo(u, g.outer + 0.6); ctx.lineTo(u + 0.6, g.outer + 0.6); ctx.lineTo(u + 0.3, g.outer + 1.6); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      });
    }
    ctx.restore();
  }

  // Cars as seen from above, like the situation pictures.
  function drawVehicle(n, pose) {
    ctx.save(); ctx.translate(pose.x, pose.y); ctx.rotate(pose.a);
    var hl = n.hl, hw = n.hw, kind = n.kind;
    ctx.fillStyle = "rgba(0,0,0,0.25)"; rr(-hw + 0.15, -hl + 0.25, hw * 2, hl * 2, 0.5); ctx.fill();
    if (kind === "cone") { disc("#ff7a1a", 0, 0, 0.28); disc("#ffffff", 0, 0, 0.12); ctx.restore(); return; }
    if (kind === "horse") {
      ctx.fillStyle = "#3a2414"; ctx.fillRect(-0.04, 0.8, 0.08, 0.45);                                   // tail
      ctx.fillStyle = "#7a4a2a"; ctx.beginPath(); ctx.ellipse(0, 0.15, 0.32, 0.85, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(0, -0.95, 0.15, 0.33, 0, 0, Math.PI * 2); ctx.fill();                  // neck and head
      disc("#d8f02c", 0, 0.1, 0.27); disc("#2a2d33", 0, 0.02, 0.13);                                    // rider: vest, helmet
      ctx.restore(); return;
    }
    if (kind === "bike") {
      ctx.fillStyle = "#222"; ctx.fillRect(-0.05, -hl, 0.1, hl * 2);
      ctx.fillStyle = n.color; ctx.beginPath(); ctx.ellipse(0, 0.1, 0.32, 0.22, 0, 0, Math.PI * 2); ctx.fill();
      disc("#f0c419", 0, 0.05, 0.15);
      ctx.restore(); return;
    }
    if (kind === "truck") {
      ctx.fillStyle = COL.white; rr(-hw, -hl, hw * 2, 2.4, 0.4); ctx.fill();
      ctx.fillStyle = COL.glass; ctx.fillRect(-hw + 0.2, -hl + 0.2, hw * 2 - 0.4, 0.6);
      ctx.fillStyle = "#9aa3b4"; rr(-hw, -hl + 2.7, hw * 2, hl * 2 - 2.7, 0.2); ctx.fill();
    } else if (kind === "bus") {
      ctx.fillStyle = n.color; rr(-hw, -hl, hw * 2, hl * 2, 0.5); ctx.fill();
      ctx.fillStyle = COL.glass; ctx.fillRect(-hw + 0.2, -hl + 0.2, hw * 2 - 0.4, 0.8);
      ctx.fillStyle = "rgba(255,255,255,0.25)"; ctx.fillRect(-hw + 0.3, -hl + 1.6, hw * 2 - 0.6, hl * 2 - 2.2);
    } else if (kind === "tractor") {
      ctx.fillStyle = "#222"; ctx.fillRect(-hw - 0.15, 0.2, 0.5, 1.5); ctx.fillRect(hw - 0.35, 0.2, 0.5, 1.5);
      ctx.fillRect(-hw + 0.1, -hl + 0.2, 0.35, 0.9); ctx.fillRect(hw - 0.45, -hl + 0.2, 0.35, 0.9);
      ctx.fillStyle = "#2f8a3a"; rr(-hw + 0.35, -hl, hw * 2 - 0.7, hl * 2, 0.3); ctx.fill();
      ctx.fillStyle = COL.glass; ctx.fillRect(-hw + 0.5, 0, hw * 2 - 1, 1.2);
      if (Math.floor(G.t * 2) % 2) { disc(COL.orange, 0, 0.6, 0.25); }
    } else {
      var body = kind === "amb" ? "#f0e040" : kind === "police" ? "#f2f4f6" : n.color;
      // Wheels just showing at the corners, and the side mirrors.
      ctx.fillStyle = "#16181b";
      [-1, 1].forEach(function (sd) { ctx.fillRect(sd * hw - 0.13, -hl * 0.68, 0.26, 0.75); ctx.fillRect(sd * hw - 0.13, hl * 0.42, 0.26, 0.75); });
      ctx.fillStyle = body; rr(-hw, -hl, hw * 2, hl * 2, 0.6); ctx.fill();
      ctx.fillRect(-hw - 0.22, -hl * 0.32, 0.3, 0.22); ctx.fillRect(hw - 0.08, -hl * 0.32, 0.3, 0.22);
      // A soft shine along the middle, so the car looks rounded rather than flat.
      var sh = ctx.createLinearGradient(-hw, 0, hw, 0);
      sh.addColorStop(0, "rgba(0,0,0,0.18)"); sh.addColorStop(0.35, "rgba(255,255,255,0.10)"); sh.addColorStop(0.65, "rgba(255,255,255,0.04)"); sh.addColorStop(1, "rgba(0,0,0,0.22)");
      ctx.fillStyle = sh; rr(-hw, -hl, hw * 2, hl * 2, 0.6); ctx.fill();
      // Rear lights: dim when driving, bright with a glow when braking.
      ctx.fillStyle = n.brake ? "#ff3b30" : "#8a1c18"; ctx.fillRect(-hw + 0.12, hl - 0.18, 0.45, 0.16); ctx.fillRect(hw - 0.57, hl - 0.18, 0.45, 0.16);
      if (n.brake) { disc("rgba(255,59,48,0.28)", -hw + 0.35, hl, 0.7); disc("rgba(255,59,48,0.28)", hw - 0.35, hl, 0.7); }
      if (kind === "police") { ctx.fillStyle = "#1d4fa8"; ctx.fillRect(-hw, -0.4, hw * 2, 0.5); ctx.fillStyle = COL.yellow; ctx.fillRect(-hw, 0.1, hw * 2, 0.25); }
      if (kind === "amb") { ctx.fillStyle = "#2e9660"; for (var k = -hl + 0.6; k < hl - 0.4; k += 0.8) ctx.fillRect(((k * 10) % 2 ? -hw : hw - 0.35), k, 0.35, 0.4); }
      ctx.fillStyle = COL.glass;
      ctx.fillRect(-hw + 0.2, -hl * 0.48, hw * 2 - 0.4, 0.75);
      ctx.fillRect(-hw + 0.25, hl * 0.42, hw * 2 - 0.5, 0.55);
      ctx.fillStyle = "rgba(255,255,255,0.18)"; ctx.fillRect(-hw + 0.3, -hl * 0.2, hw * 2 - 0.6, hl * 0.6);
      ctx.fillStyle = "#fff6d0"; ctx.fillRect(-hw + 0.15, -hl, 0.4, 0.2); ctx.fillRect(hw - 0.55, -hl, 0.4, 0.2);
      if (kind === "amb" || kind === "police") {
        var on = Math.floor(G.t * 6) % 2;
        disc(on ? "#4aa0ff" : "#1a3a7a", -0.4, -0.3, 0.32); disc(on ? "#1a3a7a" : "#4aa0ff", 0.4, -0.3, 0.32);
        if (on) disc("rgba(74,160,255,0.25)", 0, -0.3, 2.2);
      }
    }
    if (n.blink && Math.floor(G.t * 2.6) % 2) {
      (n.blink === 2 ? [-1, 1] : [n.blink]).forEach(function (sd) {   // 2: hazard lights, both sides
        var x = sd > 0 ? hw - 0.1 : -hw + 0.1;
        disc(COL.orange, x, -hl + 0.25, 0.32); disc(COL.orange, x, hl - 0.25, 0.32);
        disc("rgba(255,166,30,0.3)", x, -hl + 0.25, 0.8);
      });
    }
    ctx.restore();
  }
  function drawWalker(n, pose) {
    ctx.save(); ctx.translate(pose.x, pose.y); ctx.rotate(pose.a);
    if (n.kind === "moose") {
      ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.beginPath(); ctx.ellipse(0.2, 0.3, 0.6, 1.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#5b3a22"; ctx.beginPath(); ctx.ellipse(0, 0.2, 0.55, 1.3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#4a2e1a"; ctx.beginPath(); ctx.ellipse(0, -1.45, 0.3, 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#c8b48a"; ctx.lineWidth = 0.18; ctx.beginPath(); ctx.moveTo(-0.9, -1.4); ctx.lineTo(0.9, -1.4); ctx.stroke();
    } else if (n.kind === "cyclist") {
      ctx.fillStyle = "#222"; ctx.fillRect(-0.05, -0.9, 0.1, 1.8);
      ctx.fillStyle = n.color; ctx.beginPath(); ctx.ellipse(0, 0.1, 0.32, 0.22, 0, 0, Math.PI * 2); ctx.fill();
      disc("#f0c419", 0, 0.05, 0.15);
    } else if (n.kind === "officer") {
      ctx.fillStyle = "#1d2a4a"; ctx.beginPath(); ctx.ellipse(0, 0, 0.34, 0.22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#d8f02c"; ctx.fillRect(-0.3, -0.08, 0.6, 0.16);
      disc("#1d2a4a", 0, 0, 0.15);
      ctx.fillStyle = "#e8c39e"; ctx.fillRect(0.28, -0.05, 0.35, 0.1);   // arm raised: stop
    } else {
      var sc = n.kind === "child" ? 0.75 : 1, sw = Math.sin(G.t * 9) * 0.25 * sc;
      ctx.fillStyle = "#333"; ctx.fillRect(-0.22 * sc, sw - 0.1, 0.14 * sc, 0.3); ctx.fillRect(0.08 * sc, -sw - 0.1, 0.14 * sc, 0.3);
      ctx.fillStyle = n.color; ctx.beginPath(); ctx.ellipse(0, 0, 0.32 * sc, 0.2 * sc, 0, 0, Math.PI * 2); ctx.fill();
      disc("#e8c39e", 0, 0, 0.14 * sc);
      if (n.kind === "child") disc("#7a4a24", 0, 0.03, 0.1);
    }
    ctx.restore();
  }
  function drawTrain(n) {
    var tp = n.poly.at(n.t), tram = n.kind === "tram";
    for (var k = 0; k < (n.cars || 4); k++) {
      var x = tp.x - Math.sin(tp.a) * k * 13.5, y = tp.y + Math.cos(tp.a) * k * 13.5;
      ctx.save(); ctx.translate(x, y); ctx.rotate(tp.a);
      ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(-1.45, -6.2, 3.2, 12.6);
      ctx.fillStyle = tram ? "#2a62b8" : k === 0 ? "#c0392b" : "#8e959e"; rr(-1.6, -6.4, 3.2, 12.8, 0.6); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.2)"; ctx.fillRect(-1.2, -5.6, 2.4, 11.2);
      if (k === 0) { ctx.fillStyle = COL.glass; ctx.fillRect(-1.3, -6.1, 2.6, 0.9); }
      ctx.restore();
    }
  }

  function w2s(x, y) {
    var c = G.cam, dx = x - c.x, dy = y - c.y, ca = Math.cos(-c.a), sa = Math.sin(-c.a);
    return { x: W / 2 + (dx * ca - dy * sa) * c.sc, y: H * 0.66 + (dx * sa + dy * ca) * c.sc };
  }
  function drawSpeedSign(x, y, r, n) {
    disc("#fff", x, y, r + 1); disc(COL.red, x, y, r); disc(COL.yellow, x, y, r * 0.72);
    ctx.fillStyle = "#111"; ctx.font = "800 " + Math.round(r * (n >= 100 ? 0.78 : 0.95)) + "px system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(n), x, y + 1);
  }
  function drawSigns() {
    var size = clamp(G.cam.sc * 2.6, 24, 40);
    G.course.signs.forEach(function (sg) {
      if (Math.abs(sg.s - G.p.s) > 260) return;
      var pose = G.course.poseAt(sg.s), q = sg.pos || toG(pose, sg.u, 0), sp = w2s(q.x, q.y);
      if (sp.x < -50 || sp.x > W + 50 || sp.y < -60 || sp.y > H + 60) return;
      ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.beginPath(); ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#666"; ctx.fillRect(sp.x - 1.5, sp.y - size * 0.75, 3, size * 0.75);
      var cy = sp.y - size * 0.75 - size / 2;
      if (sg.speed) drawSpeedSign(sp.x, cy, size / 2, sg.speed);
      else if (sg.img && sg.img.complete && sg.img.naturalWidth) ctx.drawImage(sg.img, sp.x - size / 2, cy - size / 2, size, size);
    });
  }
  function drawLights() {
    var c = G.course;
    c.pieces.forEach(function (pc) {
      if (!pc.light || Math.abs(pc.s0 - G.p.s) > 250) return;
      [270, 0, 90, 180].forEach(function (arm) {
        var q = { x: HW + 1.2, y: -JH - 1 }, r = rot(q, arm - 270), g = toG(pc.C, r.x, r.y), sp = w2s(g.x, g.y);
        var ph = lightFor(pc, arm), big = arm === 270, s = big ? 1.25 : 0.8;
        var w = 14 * s, h = 36 * s, x = sp.x - w / 2, y = sp.y - h - 4;
        ctx.fillStyle = "#666"; ctx.fillRect(sp.x - 1.5, sp.y - 6, 3, 6);
        ctx.fillStyle = "#15181c"; rr(x, y, w, h, 4 * s); ctx.fill();
        var lamps = [["#ff3b30", ph === "red" || ph === "redyellow"], ["#ffcc00", ph === "yellow" || ph === "redyellow"], ["#34c759", ph === "green"]];
        lamps.forEach(function (l, i) {
          ctx.fillStyle = l[1] ? l[0] : "#333a40"; ctx.beginPath(); ctx.arc(sp.x, y + 6 * s + i * 11 * s, 4.2 * s, 0, Math.PI * 2); ctx.fill();
        });
      });
    });
    c.feats.forEach(function (f) {
      if (f.kind !== "rail" || Math.abs(f.s - G.p.s) > 250) return;
      var pose = c.poseAt(f.s);
      [[3.0, -5], [-8.0, 5]].forEach(function (o, side) {
        var g = toG(pose, o[0], o[1]), sp = w2s(g.x, g.y);
        var blink = f.state !== "open" && Math.floor(G.t * 3) % 2;
        ctx.fillStyle = "#666"; ctx.fillRect(sp.x - 1.5, sp.y - 10, 3, 10);
        ctx.fillStyle = "#15181c"; rr(sp.x - 16, sp.y - 26, 32, 16, 6); ctx.fill();
        ctx.fillStyle = blink ? "#ff3b30" : "#40262a"; ctx.beginPath(); ctx.arc(sp.x - 8, sp.y - 18, 5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = !blink && f.state !== "open" ? "#ff3b30" : "#40262a"; ctx.beginPath(); ctx.arc(sp.x + 8, sp.y - 18, 5, 0, Math.PI * 2); ctx.fill();
      });
    });
  }
  function barrierDown(f) {
    return f.state === "down" ? 1 : f.state === "warn" ? clamp((f.t - 1.5) / 1.5, 0, 1) : f.state === "up" ? 1 - clamp(f.t / 2, 0, 1) : 0;
  }
  function drawBarriers() {
    G.course.feats.forEach(function (f) {
      if (f.kind !== "rail" || Math.abs(f.s - G.p.s) > 250) return;
      var down = barrierDown(f);
      var pose = G.course.poseAt(f.s);
      [[2.6, -5, 1], [-6.1, 5, -1]].forEach(function (b) {
        var base = toG(pose, b[0], b[1]);
        ctx.save(); ctx.translate(base.x, base.y); ctx.rotate(pose.a);
        ctx.rotate(-(1 - down) * 80 * DEG);
        var len = 4.0;
        for (var i = 0; i < 5; i++) { ctx.fillStyle = i % 2 ? COL.red : COL.white; ctx.fillRect(-b[2] * (i * len / 5) - (b[2] > 0 ? len / 5 : 0), -0.12, len / 5, 0.24); }
        ctx.restore();
        disc("#333", base.x, base.y, 0.35);
      });
    });
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var pc = curPiece();
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, W, H);
    var c = G.cam;
    ctx.save();
    ctx.translate(W / 2, H * 0.66); ctx.rotate(-c.a); ctx.scale(c.sc, c.sc); ctx.translate(-c.x, -c.y);
    var reach = Math.hypot(W, H) / c.sc;
    speckles(ctx, c.x - reach, c.y - reach, reach * 2, reach * 2);
    mapView = { x: c.x, y: c.y, r: reach };
    drawPieces();
    drawBarriers();
    G.npcs.forEach(function (n) {
      if (n.mode === "walk") drawWalker(n, npcPose(n));
      else if (n.mode === "train") drawTrain(n);
      else drawVehicle(n, npcPose(n));
    });
    drawVehicle({ kind: "car", hl: CAR.hl, hw: CAR.hw, color: COL.red, blink: G.p.blink, brake: keys.brake && Math.abs(G.p.v) > 0.3 }, { x: G.p.x, y: G.p.y, a: G.p.a });
    ctx.restore();
    if (G_NIGHT) drawNight();
    if (G.weather === "rain") drawRain();
    drawSigns();
    drawLights();
    drawHud(pc);
  }
  function drawRain() {
    var fog = curPiece().st.fog;
    ctx.fillStyle = fog ? "rgba(225,230,235,0.45)" : "rgba(70,90,110,0.18)"; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(220,230,240,0.35)"; ctx.lineWidth = 1;
    var r = rng(Math.floor(G.t * 20)); ctx.beginPath();
    for (var i = 0; i < 90; i++) { var x = r() * W, y = r() * H; ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 12); }
    ctx.stroke();
  }
  function drawNight() {
    var p = G.p, sp = w2s(p.x, p.y), ang = p.a - G.cam.a, reach = (p.high ? 70 : 38) * G.cam.sc;
    var cx = sp.x + Math.sin(ang) * reach * 0.55, cy = sp.y - Math.cos(ang) * reach * 0.55;
    var g = ctx.createRadialGradient(cx, cy, reach * 0.12, cx, cy, reach * 0.75);
    g.addColorStop(0, "rgba(6,10,24,0)"); g.addColorStop(1, "rgba(6,10,24,0.86)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // street lights in town make pools of light
    var pc = curPiece();
    if (pc.env === "stad") { ctx.fillStyle = "rgba(255,226,150,0.06)"; ctx.fillRect(0, 0, W, H); }
  }
  var mapView = null;   // set just before drawPieces when the real map is to be drawn with it
  function drawPieces() {
    var vis = G.course.pieces.filter(function (q) { return q.s0 - G.p.s < 320 && G.p.s - (q.s0 + (q.len || 0)) < 140; });
    // The road also runs on behind where the lesson starts, so the mirrors show a road.
    var first = G.course.pieces[0];
    if (first && (first.kind === "road" || first.kind === "mv") && G.p.s < 140) {
      var lead = Object.create(first);
      lead.P = toG(first.P, 0, -150); lead.P.a = first.P.a; lead.len = 150; lead.s0 = first.s0 - 150;
      lead.st = first.kind === "mv" ? { acc: 150 } : { w: first.st.w, eR: first.st.eR, eL: first.st.eL, my: first.st.my, opp: first.st.opp, noWalk: first.st.noWalk }; lead.parking = false; lead.solid = []; lead.warnEnd = false; lead.segs = null; lead.frames = null;
      lead.decor = (first.decor || []).filter(function (d) { return d.w + (d.len || 0) < 130; });
      vis.unshift(lead);
    }
    // With the real map: its pavements go under every road surface and its streets under the
    // course's lines, so no kerb or pavement is painted across another street.
    var mv = mapView; mapView = null;
    for (var pass = 0; pass < 3; pass++) {
      if (mv) drawMap(mv.x, mv.y, mv.r, false, pass === 0 ? "ground" : pass === 1 ? "asph" : "things");
      vis.forEach(function (q) {
        if (q.kind === "road" || q.kind === "mv") { if (pass === 0) drawRoadGround(q); else if (pass === 1) drawRoadAsphalt(q); else drawRoadMarks(q); }
        else if (q.kind === "junction") drawJunction(q, pass);
        else drawRound(q, pass);
      });
    }
  }
  // The ground seen from above, painted into another canvas: the 3D view lays it on the ground.
  function paintGround(c2, cx, cy, sc, size) {
    var saved = ctx; ctx = c2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, size, size);
    ctx.save(); ctx.translate(size / 2, size / 2); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
    speckles(ctx, cx - size / sc / 2, cy - size / sc / 2, size / sc, size / sc);
    mapView = { x: cx, y: cy, r: size / sc * 0.75 };
    painting3d = true;
    drawPieces();
    painting3d = false;
    ctx.restore();
    ctx = saved;
  }
  // GPS box: the next turn and how far to it, then how far to the street we are going to.
  var gpsEl = document.getElementById("gps"), ARROW = { "0": "↑", "1": "↱", "-1": "↰" };
  function drawGps(pc) {
    if (!G.gps) return;
    var g = pc.st.gps, t = G.p.s - pc.s0, key, arrow, dist, into, to;
    if (pc.kind === "road" && g) {
      if (g.left === 0) { key = "done"; arrow = "🏁"; dist = "Framme"; into = g.to; to = "Stanna vid kanten"; }
      else {
        var toTurn = Math.max(0, pc.len - t);
        arrow = g.exit ? "⟳" + g.exit : ARROW[g.turn];
        dist = toTurn > 950 ? (toTurn / 1000).toFixed(1).replace(".", ",") + " km" : Math.max(10, Math.round(toTurn / 10) * 10) + " m";
        into = g.exit ? "Avfart " + g.exit + (g.into ? " mot " + g.into : "") : (g.turn === 0 ? "Rakt fram" : g.turn > 0 ? "Sväng höger" : "Sväng vänster") + (g.into ? " in på " + g.into : "");
        var left = g.left != null ? g.left - t : null;
        to = "Till " + g.to + (left != null ? " · " + (left > 950 ? (left / 1000).toFixed(1).replace(".", ",") + " km" : Math.max(10, Math.round(left / 10) * 10) + " m") : "");
        key = arrow + dist + into + to;
      }
      var pendG = G.course.pending, gpsRule = "", gpsRuleKey = "";
      if (pendG && pendG.s0 - G.p.s <= 160 && !G.lesson.exam) {
        if (pendG.kind === "round") { gpsRule = pendG.st.turn ? "Vändplan" : "Cirkulationsplats · väjningsplikt"; gpsRuleKey = "vaj"; }
        else if (pendG.kind === "junction") { gpsRuleKey = pendG.st.utfart ? "utfart" : pendG.ctrl; gpsRule = CTRL_LABEL[gpsRuleKey] || ""; }
      }
      key += "|" + gpsRule;
      if (key === G.gpsKey) return;
      G.gpsKey = key;
      G.gpsHud = { arr: arrow, dist: dist, into: into, street: g.into || g.to || "", done: g.left === 0, turn: g.turn, exit: g.exit };
      gpsEl.classList.toggle("done", g.left === 0);
      document.getElementById("gpsArrow").textContent = arrow;
      document.getElementById("gpsArrow").style.fontSize = g.exit ? "18px" : "";
      document.getElementById("gpsDist").textContent = dist;
      document.getElementById("gpsInto").textContent = into;
      var gpsRuleEl = document.getElementById("gpsRule");
      gpsRuleEl.textContent = gpsRule;
      gpsRuleEl.hidden = !gpsRule;
      gpsRuleEl.className = "nh-rule" + (gpsRuleKey === "hoger" ? " rule-hoger" : gpsRuleKey === "huvud" ? " rule-huvud" : gpsRuleKey === "stopp" ? " rule-stopp" : gpsRuleKey === "vaj" || gpsRuleKey === "utfart" ? " rule-vaj" : "");
      document.getElementById("gpsTo").textContent = to;
    }
  }
  // ---------- the small map in the corner ----------
  // The game's own map (streets and houses), turned so ahead is up, the car in the middle; with the
  // satellite button on, aerial photos are laid over it (they need internet; without, the map shows).
  var miniCv = document.getElementById("miniCv"), miniCtx = miniCv.getContext("2d"), miniT = -9, tiles = {};
  var MINI_M = 280;            // metres across the small map
  var SAT_Z = 18, ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/", SAT_URL = ESRI + "World_Imagery/MapServer/tile/";
  // Esri's road lines, laid over the satellite image where trees hide the streets.
  var ROADS_URL = ESRI + "Reference/World_Transportation/MapServer/tile/";
  var miniSatBtn = document.getElementById("miniSat"), miniEl = document.getElementById("mini");
  function miniSize() { miniEl.classList.toggle("big", !!store.miniBig); gameEl.classList.toggle("miniBig", !!store.miniBig); miniT = -9; }
  miniEl.addEventListener("pointerdown", function (e) {
    if (e.target === miniSatBtn) return;
    e.preventDefault(); store.miniBig = !store.miniBig; saveStore(); miniSize();
  });
  miniSatBtn.addEventListener("pointerdown", function (e) { e.preventDefault(); e.stopPropagation(); store.miniSat = store.miniSat === 2 ? false : store.miniSat ? 2 : true; saveStore(); miniT = -9; });
  function tileImg(z, x, y, base) {
    var k = (base || SAT_URL) + z + "/" + y + "/" + x, t = tiles[k];
    if (!t) {
      t = tiles[k] = new Image();
      t.onload = function () { t.ok = true; miniT = -9; };
      t.src = k;
    }
    return t.ok ? t : null;
  }
  // One picture per 200 m square of the map, painted the first time it is needed and kept.
  var MT = 200, MPX = 256, miniTiles = {}, miniTileN = 0;
  function miniTile(A, tx, ty) {
    var k = (A.name || "") + ":" + tx + "," + ty;
    if (miniTiles[k]) return miniTiles[k];
    if (miniTileN > 120) { miniTiles = {}; miniTileN = 0; }
    var c = document.createElement("canvas"); c.width = c.height = MPX;
    var saved = ctx; ctx = c.getContext("2d");
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, MPX, MPX);
    ctx.save(); ctx.scale(MPX / MT, MPX / MT); ctx.translate(-tx * MT, -ty * MT);
    drawMap((tx + 0.5) * MT, (ty + 0.5) * MT, MT * 0.75, true);
    ctx.restore(); ctx = saved;
    miniTileN++;
    return (miniTiles[k] = c);
  }
  function updateGpsPath() {
    var A = mapArea();
    if (!A || !G || !G.gps || !window.RIKTIG || !window.RIKTIG.routePath) { if (G) G.gpsPath = null; return; }
    if (!A._distFor || A._distName !== G.gps) {
      A._distName = G.gps;
      A._distFor = window.RIKTIG.routeTo(A, G.gps);
    }
    G.gpsPath = window.RIKTIG.routePath(A, G.p.x, G.p.y, A._distFor, G.gps, G.p.a);
    miniT = -9;
  }
  function drawMini() {
    var A = mapArea();
    if (!A) return;
    if (G.t - miniT < 0.15 && G.t >= miniT) return;
    miniT = G.t;
    var size = Math.round(miniCv.clientWidth * DPR) || 300;
    if (miniCv.width !== size) { miniCv.width = miniCv.height = size; }
    var sat0 = !!store.miniSat, span = sat0 ? (store.miniBig ? 200 : 130) : store.miniBig ? MINI_M * 1.8 : MINI_M, p = G.p, sc = size / span, saved = ctx;
    ctx = miniCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size * 0.6); ctx.rotate(-p.a); ctx.scale(sc, sc); ctx.translate(-p.x, -p.y);
    var reach = span * 0.8, t0x = Math.floor((p.x - reach) / MT), t1x = Math.floor((p.x + reach) / MT), t0y = Math.floor((p.y - reach) / MT), t1y = Math.floor((p.y + reach) / MT);
    for (var tx = t0x; tx <= t1x; tx++) for (var ty = t0y; ty <= t1y; ty++) ctx.drawImage(miniTile(A, tx, ty), tx * MT, ty * MT, MT + 0.5, MT + 0.5);
    drawPieces();
    ctx.restore();
    var sat = !!store.miniSat && A.lat != null;
    if (sat) {
      // Web Mercator tiles around the car, scaled and turned to the same view.
      var K = 111320, lat = A.lat - p.y / K, lon = A.lon + p.x / (K * Math.cos(A.lat * DEG)), n = Math.pow(2, SAT_Z);
      var fx = (lon + 180) / 360 * n, lr = lat * DEG, fy = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n;
      var mpp = 156543.034 * Math.cos(lr) / n, k = mpp * sc, tx0 = Math.floor(fx), ty0 = Math.floor(fy), R = Math.ceil(span * 0.75 / (mpp * 256)) + 1;
      ctx.save(); ctx.translate(size / 2, size * 0.6); ctx.rotate(-p.a); ctx.scale(k, k);
      for (var i = -R; i <= R; i++) for (var j = -R; j <= R; j++) {
        var im = tileImg(SAT_Z, tx0 + i, ty0 + j);
        if (im) ctx.drawImage(im, (tx0 + i - fx) * 256, (ty0 + j - fy) * 256, 256.6, 256.6);
        if (store.miniSat === 2 && (im = tileImg(SAT_Z, tx0 + i, ty0 + j, ROADS_URL))) ctx.drawImage(im, (tx0 + i - fx) * 256, (ty0 + j - fy) * 256, 256.6, 256.6);
      }
      ctx.restore();
    }
    if (G.gps) {
      ctx.save();
      ctx.translate(size / 2, size * 0.6); ctx.rotate(-p.a); ctx.scale(sc, sc); ctx.translate(-p.x, -p.y);
      ctx.lineCap = ctx.lineJoin = "round";
      if (G.gpsPath && G.gpsPath.length >= 2) {
        ctx.beginPath(); G.gpsPath.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.strokeStyle = "rgba(6,35,26,0.75)"; ctx.lineWidth = 7.5; ctx.stroke();
        ctx.strokeStyle = "rgba(12,210,157,0.95)"; ctx.lineWidth = 4.2; ctx.stroke();
      }
      ctx.strokeStyle = "rgba(255,192,64,0.88)"; ctx.lineWidth = 5;
      A.edges.forEach(function (e) {
        if ((e.tags.name || (e.tags.ref ? "Väg " + e.tags.ref.split(";")[0] : "")) !== G.gps) return;
        ctx.beginPath(); e.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.stroke();
      });
      ctx.restore();
    }
    // The car: an arrow pointing ahead.
    ctx.save(); ctx.translate(size / 2, size * 0.6); var u = size / 60 * (store.miniBig ? 1.3 : 1.6);
    ctx.fillStyle = "#e03832"; ctx.strokeStyle = "#fff"; ctx.lineWidth = u * 0.5;
    ctx.beginPath(); ctx.moveTo(0, -u * 1.8); ctx.lineTo(u * 1.2, u * 1.3); ctx.lineTo(0, u * 0.6); ctx.lineTo(-u * 1.2, u * 1.3); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();
    ctx = saved;
    miniSatBtn.classList.toggle("on", sat);
    var cr = sat ? "Bild © Esri, Maxar" : "© OpenStreetMap";
    if (miniCredit.textContent !== cr) miniCredit.textContent = cr;
  }
  var miniCredit = document.getElementById("miniCredit");
  var navHintEl = document.getElementById("navHint"), nhArr = document.getElementById("nhArr"), nhMain = document.getElementById("nhMain"), nhRule = document.getElementById("nhRule");
  var CTRL_LABEL = { hoger: "Högerregeln", stopp: "Stopplikt", vaj: "Väjningsplikt", huvud: "Huvudled", ljus: "Trafikljus", utfart: "Utfart · väjningsplikt" };
  function drawNavHint() {
    if (!G || G.gps || G.lesson.exam || G.lesson.id === "skyltar") { navHintEl.hidden = true; return; }
    var pend = G.course.pending;
    if (!pend || pend.s0 - G.p.s > 160) { navHintEl.hidden = true; G.nhKey = null; return; }
    var arr, main, rule, ruleKey = "";
    if (pend.kind === "round") {
      if (pend.st.turn) { arr = "↺"; main = "Vändplan"; rule = "Kör runt och tillbaka"; }
      else { arr = "⟳" + pend.want; main = "Avfart " + pend.want; rule = "Cirkulationsplats · väjningsplikt"; ruleKey = "vaj"; }
    } else if (pend.kind === "junction") {
      arr = ARROW[pend.want] || "↑";
      main = pend.want === 0 ? "Rakt fram" : pend.want === 1 ? "Sväng höger" : "Sväng vänster";
      ruleKey = pend.st.utfart ? "utfart" : pend.ctrl;
      rule = CTRL_LABEL[ruleKey] || "";
    } else { navHintEl.hidden = true; return; }
    var key = arr + "|" + main + "|" + rule;
    if (key !== G.nhKey) {
      G.nhKey = key;
      nhArr.textContent = arr;
      nhArr.style.fontSize = pend.kind === "round" && !pend.st.turn ? "17px" : "";
      nhMain.textContent = main;
      nhRule.textContent = rule;
      nhRule.className = "nh-rule" + (ruleKey === "hoger" ? " rule-hoger" : ruleKey === "huvud" ? " rule-huvud" : ruleKey === "stopp" ? " rule-stopp" : ruleKey === "vaj" || ruleKey === "utfart" ? " rule-vaj" : "");
    }
    navHintEl.hidden = false;
  }
  function drawHud(pc) {
    pc = pc || curPiece();
    drawMini();
    drawGps(pc);
    drawNavHint();
    var kmh = Math.round(Math.abs(G.p.v) * KMH);
    hud.speed.textContent = kmh;
    var lim = G.limit || pc.limit;
    hud.speed.className = kmh > lim + 5 ? "over" : kmh > lim ? "warn" : "";
    if (G.limitShown !== lim) {
      // A new limit: the sign pops so it is noticed (not at the very start of a lesson).
      if (G.limitShown !== undefined && !store.calm) { hud.limit.classList.remove("new"); void hud.limit.offsetWidth; hud.limit.classList.add("new"); }
      G.limitShown = lim; hud.limit.textContent = lim;
    }
    // On real roads: the street we are on (kept through a junction until the next street starts).
    if (pc.kind === "road" && typeof pc.st.street === "string") G.street = pc.st.street;
    if (G.street !== G.streetShown) { G.streetShown = G.street; hud.street.textContent = G.street || ""; hud.street.hidden = !G.street; }
    var on = Math.floor(G.t * 2.6) % 2 === 0;
    hud.l.className = "blink" + (G.p.blink < 0 && on ? " on" : "");
    hud.r.className = "blink" + (G.p.blink > 0 && on ? " on" : "");
    var bl = G.manual ? hud.kl : hud.bl, br = G.manual ? hud.kr : hud.br;
    hud.bl.classList.toggle("on", !G.manual && G.p.blink < 0); hud.br.classList.toggle("on", !G.manual && G.p.blink > 0);
    bl.classList.toggle("on", G.p.blink < 0); br.classList.toggle("on", G.p.blink > 0);
    if (hud.gear) {
      var showGear = !!G.manual && !store.view3d;
      hud.gear.hidden = !showGear;
      if (showGear) { hud.gear.textContent = G.p.gear || "D"; hud.gear.classList.toggle("rev", G.p.gear === "R"); }
    }
    if (hud.cruise) {
      var showCr = !!(G.cruiseV > 0) && !store.view3d;
      hud.cruise.hidden = !showCr;
      if (showCr) hud.cruise.textContent = "CRUISE " + Math.round(G.cruiseV * KMH);
    }
    if (G.p.blink && on !== G.lastOn) tick(1, !on);
    G.lastOn = on;
  }
  var hud = { street: document.getElementById("street"), speed: document.getElementById("speed"), limit: document.getElementById("limit"), gear: document.getElementById("hudGear"), cruise: document.getElementById("hudCruise"), l: document.getElementById("hudL"), r: document.getElementById("hudR"),
    bl: document.getElementById("bl"), br: document.getElementById("br"), kl: document.getElementById("kl"), kr: document.getElementById("kr") };

  function updateCam(dt) {
    var c = G.cam, p = G.p;
    var base = clamp(Math.min(W, H * 0.8) / 24, 8, 20);
    var want = base / (1 + p.v / 20);
    c.sc += (want - c.sc) * Math.min(1, dt * 1.5);
    var k = Math.min(1, dt * 6);
    c.x += (p.x - c.x) * k; c.y += (p.y - c.y) * k;
    c.a += angDiff(G.manual ? p.a : G.course.poseAt(p.s).a, c.a) * Math.min(1, dt * 3);
  }

  var lastFrame = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!G || G.paused || document.getElementById("game").hidden) { lastFrame = now; return; }
    var dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
    if (!G.over) {
      var n = Math.ceil(dt / 0.017);
      for (var i = 0; i < n; i++) if (!G.crashed) update(dt / n); else { G.t += dt / n; updateSay(dt / n); }
      if (G.finishT > 0 && G.t > G.finishT + 1.2) finish();
    }
    updateCam(dt);
    var use3d = store.view3d && window.SPEL3D && window.SPEL3D.ready();
    gameEl.classList.toggle("in3d", !!use3d);
    cv.style.display = use3d ? "none" : "";
    document.getElementById("hud").style.display = use3d ? "none" : "";
    var rvBtn = document.getElementById("rv"), camBtn = document.getElementById("camBtn"), revEl = document.getElementById("revCam");
    if (rvBtn) rvBtn.classList.toggle("on", G.p.gear === "R");
    var revOn = !!use3d && (G.p.gear === "R" || G.revCam);
    var revBoxShow = !!use3d && ((G.p.gear === "R" && !G.revHide) || (G.p.gear !== "R" && G.revCam));
    if (camBtn) { camBtn.classList.toggle("on", revOn && G.p.gear !== "R"); camBtn.classList.toggle("rev", G.p.gear === "R"); }
    if (revEl) {
      revEl.hidden = !revBoxShow;
      revEl.classList.toggle("rev", G.p.gear === "R");
      if (revBoxShow) {
        if (window.innerWidth <= 560 && !sayEl.hidden) {
          revEl.style.top = Math.max(86, sayEl.offsetTop + sayEl.offsetHeight + 8) + "px";
        } else {
          revEl.style.top = "";
        }
        var rTag = document.getElementById("revTag"), rDist = document.getElementById("revDist");
        if (rTag) rTag.textContent = G.p.gear === "R" ? "📷 BACKKAMERA · R" : "📷 BACKKAMERA";
        var rd = G.rearObs ? G.rearObs.d : 99;
        if (rDist) {
          rDist.textContent = rd < 0.65 ? "STOPP!" : rd < 6.0 ? rd.toFixed(1).replace(".", ",") + " m" : "";
          rDist.className = "rc-dist" + (rd < 0.9 ? " bad" : rd < 2.2 ? " warn" : "");
        }
      }
    }
    if (use3d) { window.SPEL3D.render(G, dt); drawHud(); }
    else { if (window.SPEL3D) window.SPEL3D.hide(); draw(); }
    updateAudio();
    viewBtn.textContent = use3d ? "2D" : "3D";
  }
  var viewBtn = document.getElementById("view");
  viewBtn.addEventListener("click", function () { store.view3d = !store.view3d; saveStore(); });

  // ---------- screens ----------
  function show(id) {
    ["menu", "game", "paused", "result", "place", "gpsPick", "spawnPick", "safety"].forEach(function (s) { document.getElementById(s).hidden = s !== id && !(id === "paused" && s === "game") && !(id === "result" && s === "game"); });
    var el = document.getElementById(id); if (el) el.scrollTop = 0;
    if (id === "game") resize();
  }
  function pause() { if (!G || G.over) return; G.paused = true; document.getElementById("endRun").hidden = !G.lesson.endless; var pg = document.getElementById("pauseGps"); if (pg) pg.hidden = !(G.lesson.real && !G.lesson.exam); keys.gas = keys.brake = keys.left = keys.right = false; honk(false); muteAudio(); if (window.speechSynthesis) speechSynthesis.cancel(); siren(0); show("paused"); }
  function rewind5s() {
    if (!G || !G.crashed || G.lesson.exam) return;
    clearTimeout(G.resultTimer);
    var p = G.p, course = G.course, targetT = G.t - 5, fr = null;
    for (var i = G.rec.length - 1; i >= 0; i--) { if (G.rec[i].t <= targetT) { fr = G.rec[i]; break; } }
    if (!fr && G.rec.length) fr = G.rec[0];
    var pc = curPiece(), pend = course.pending, s;
    if ((pc.kind === "junction" || pc.kind === "round") || (pend && pend.entered)) {
      var targetPc = (pc.kind === "junction" || pc.kind === "round") ? pc : pend;
      s = Math.max(4, targetPc.s0 - 16);
      targetPc.entered = false; targetPc.stopped = false; targetPc.spawned = false; targetPc.maxV = 0;
      if (targetPc.light) targetPc.light = { ph: "green", t: 0, triggered: false };
      if (targetPc.npcs && targetPc.npcs.length) {
        G.npcs = G.npcs.filter(function (n) { return targetPc.npcs.indexOf(n) < 0; });
        targetPc.npcs = [];
      }
    } else {
      var rawS = fr ? Math.min(fr.p.s, Math.max(pc.s0 + 2, p.s - 2)) : p.s - 25;
      s = clamp(rawS, pc.s0 + 2, Math.max(pc.s0 + 2, course.endS - 4));
    }
    var pose = course.poseAt(s);
    p.s = s; p.d = 0; p.td = 0; p.v = 0; p.steer = 0; p.gear = "D"; p.blink = 0;
    p.stillT = 0; p.overT = 0; p.closeT = 0; p.leftT = 0; G.lane = null; G.prevS = s; G.hitAt = {};
    p.x = pose.x; p.y = pose.y; p.a = pose.a;
    G.cam.x = pose.x; G.cam.y = pose.y; G.cam.a = pose.a;
    // Remove crash fault and clear moving NPCs right next to the restored position.
    if (G.faults.length && G.faults[G.faults.length - 1].kind === "crash") G.faults.pop();
    G.npcs = G.npcs.filter(function (n) {
      if (n.parked || n.kind === "officer" || n.kind === "bus") return true;
      var q = n.mode === "train" ? n.poly.at(n.t) : npcPose(n);
      return Math.hypot(q.x - p.x, q.y - p.y) > 25;
    });
    G.crashed = false; G.over = false; G.finishT = -1; G.paused = false; G.aquaT = 0;
    keys.gas = keys.brake = keys.left = keys.right = false;
    show("game");
    lastFrame = performance.now();
    say("Vi backade 5 sekunder. Ta ett andetag och testa igen!", "", true);
  }
  document.getElementById("rewindBtn").addEventListener("click", rewind5s);
  function finish() {
    G.over = true; siren(0); honk(false); muteAudio();
    if (sirenGain) sirenGain.gain.value = 0;
    var serious = G.faults.filter(function (f) { return f.serious; }).length, minor = G.faults.length - serious;
    var ok = serious === 0 && minor <= 2;
    var endless = !!G.lesson.endless, prev = store.best[G.lesson.id];
    // An endless drive has no pass or stars: it shows how far it went, and its faults count as weak points.
    if (!endless && (ok || !prev)) store.best[G.lesson.id] = ok ? "ok" : "no";
    // Stars: 3 without a single fault, 2 passed, 1 finished, 0 after a crash.
    var stars = G.crashed ? 0 : !ok ? 1 : G.faults.length ? 2 : 3;
    // Daily drive: a run of days in a row.
    if (G.lesson.daily && !G.crashed) {
      var dy = store.daily || {}, today = dayKey(0), yest = dayKey(-1);
      if (dy.last !== today) { dy.streak = dy.last === yest ? (dy.streak || 0) + 1 : 1; dy.last = today; }
      store.daily = dy;
    }
    // Weak points: which faults come back most often.
    store.faultCounts = store.faultCounts || {};
    G.faults.forEach(function (f) { if (f.kind && f.kind !== "crash") store.faultCounts[f.kind] = (store.faultCounts[f.kind] || 0) + 1; });
    store.stars = store.stars || {};
    if (!endless) store.runs = (store.runs || 0) + 1;
    if (!endless && stars > (store.stars[G.lesson.id] || 0)) store.stars[G.lesson.id] = stars;
    var had = (store.badges || []).slice();
    store.badges = endless ? had : BADGES.filter(function (bd) { return had.indexOf(bd.id) >= 0 || bd.test(); }).map(function (bd) { return bd.id; });
    var fresh = BADGES.filter(function (bd) { return store.badges.indexOf(bd.id) >= 0 && had.indexOf(bd.id) < 0; });
    saveStore();
    document.getElementById("stars").textContent = endless ? "" : "★★★".slice(0, stars) + "☆☆☆".slice(0, 3 - stars);
    var nb = document.getElementById("newBadge");
    nb.hidden = !fresh.length;
    nb.textContent = fresh.map(function (bd) { return "Nytt märke: " + bd.icon + " " + bd.name; }).join("  ·  ");
    var v = document.getElementById("verdict");
    var km = (Math.max(0, G.p.s) + (G.distOff || 0)) / 1000, mins = Math.round(G.t / 60);
    v.textContent = endless && G.gps && !G.crashed && G.finishT >= 0 ? "Framme vid " + G.gps + "! " + (km < 1 ? Math.round(km * 1000) + " meter" : km.toFixed(1).replace(".", ",") + " km") : endless ? (G.crashed ? "Krock efter " : "Du körde ") + (km < 1 ? Math.round(km * 1000) + " meter" : km.toFixed(1).replace(".", ",") + " km") + (mins >= 1 ? " på " + mins + " min" : "")
      : G.lesson.exam ? (ok ? "Godkänd på uppkörningen!" : "Underkänd den här gången") : ok ? "Godkänd!" : "Inte godkänd än";
    v.className = "verdict " + (ok || endless && !G.crashed ? "ok" : "no");
    document.getElementById("summary").textContent = G.faults.length === 0 ? "Inga fel alls. Läraren är nöjd!" :
      (serious ? serious + (serious === 1 ? " allvarligt fel" : " allvarliga fel") : "Inga allvarliga fel") + (minor ? ", " + minor + (minor === 1 ? " mindre anmärkning" : " mindre anmärkningar") : "") + ".";
    var ecoEl = document.getElementById("ecoNote");
    if (ecoEl) {
      var ecoDist = Math.max(0, G.p.s) + (G.distOff || 0);
      if (G.eco && G.t >= 5 && ecoDist >= 40 && !G.crashed) {
        ecoEl.hidden = false;
        ecoEl.textContent = (G.eco.hardBrakes === 0 && G.eco.harshAccel <= 1)
          ? "🌿 Körstil: Mjuk och sparsam körning — bra framförhållning!"
          : "🌿 Körstil: " + (G.eco.hardBrakes ? G.eco.hardBrakes + (G.eco.hardBrakes === 1 ? " hård inbromsning" : " hårda inbromsningar") : "bra bromsning") +
            (G.eco.harshAccel > 1 ? ", " + G.eco.harshAccel + " kraftiga gaspådrag" : "") + ". Släpp gasen tidigare inför korsningar för mjukare körning.";
      } else ecoEl.hidden = true;
    }
    buildQuiz();
    var list = document.getElementById("faultList"); list.innerHTML = "";
    var grouped = [];
    G.faults.forEach(function (f) {
      var prev = grouped.find(function (g) { return g.f.title === f.title && g.f.kind === f.kind; });
      if (prev) { prev.count++; prev.f = f; }
      else grouped.push({ f: f, count: 1 });
    });
    var seriousList = grouped.filter(function (item) { return item.f.serious; });
    var minorList = grouped.filter(function (item) { return !item.f.serious; });
    var addFaultGroup = function (title, items, isSerious) {
      if (!items.length) return;
      var h = document.createElement("div"); h.className = "fault-group-title" + (isSerious ? " serious" : "");
      h.textContent = title; list.appendChild(h);
      items.forEach(function (item) {
        var f = item.f;
        var d = document.createElement("div"); d.className = "fault" + (f.serious ? " serious" : "");
        var b = document.createElement("b"); b.textContent = f.title + (item.count > 1 ? " (×" + item.count + ")" : ""); d.appendChild(b);
        var s = document.createElement("span"); s.textContent = f.info; d.appendChild(s);
        if (G.rec.some(function (fr) { return Math.abs(fr.t - f.t) < 1; })) {
          var rb = document.createElement("button"); rb.type = "button"; rb.className = "replayBtn"; rb.textContent = "▶ Se igen uppifrån";
          rb.addEventListener("click", function () { openReplay(f); }); d.appendChild(rb);
        }
        list.appendChild(d);
      });
    };
    addFaultGroup("⚠️ Allvarliga regelbrott", seriousList, true);
    addFaultGroup("📝 Mindre misstag att slipa på", minorList, false);
    document.getElementById("rewindBtn").hidden = !(G.crashed && !G.lesson.exam);
    document.getElementById("next").hidden = endless || G.lesson.id === "provReal" || !(ok && G.idx < LESSONS.length - 1);
    G.resultTimer = setTimeout(function () { if (G && G.over) show("result"); }, 300);
  }
  function dayKey(off) { var dt = new Date(Date.now() + off * 864e5); return dt.getFullYear() + "-" + (dt.getMonth() + 1) + "-" + dt.getDate(); }
  function dayNumber() { var dt = new Date(); return dt.getFullYear() * 400 + dt.getMonth() * 32 + dt.getDate(); }
  function stars(id) { return (store.stars || {})[id] || (store.best[id] === "ok" ? 2 : 0); }
  var BADGES = [
    { id: "first", icon: "🥉", name: "Första godkända", test: function () { return LESSONS.some(function (L) { return stars(L.id) >= 2; }); } },
    { id: "perfect", icon: "💎", name: "Felfri lektion", test: function () { return LESSONS.some(function (L) { return stars(L.id) >= 3; }); } },
    { id: "city", icon: "🏙️", name: "Stadsförare", test: function () { return stars("stad") >= 2 && stars("skyltar") >= 2; } },
    { id: "road", icon: "🌲", name: "Landsvägsvan", test: function () { return stars("land") >= 2 && stars("vagarbete") >= 2; } },
    { id: "highway", icon: "🛣️", name: "Motorvägsförare", test: function () { return stars("motorvag") >= 2; } },
    { id: "winter", icon: "❄️", name: "Vinterförare", test: function () { return stars("vinter") >= 2; } },
    { id: "night", icon: "🌙", name: "Nattförare", test: function () { return stars("natt") >= 2; } },
    { id: "police", icon: "👮", name: "Lugn i alla lägen", test: function () { return stars("polis") >= 2; } },
    { id: "ten", icon: "🔟", name: "Tio körningar", test: function () { return (store.runs || 0) >= 10; } },
    { id: "exam", icon: "🎓", name: "Körkortsklar", test: function () { return stars("prov") >= 2; } },
    { id: "streak", icon: "🔥", name: "Tre dagar i rad", test: function () { return ((store.daily || {}).streak || 0) >= 3; } },
    { id: "all", icon: "🏆", name: "Alla lektioner godkända", test: function () { return LESSONS.every(function (L) { return L.id === "fri" || L.id === "provReal" || L.daily || L.endless || stars(L.id) >= 2; }); } }
  ];
  // Questions from the theory part on the rule behind each fault (picture questions left out).
  var QTOPIC = {
    speed: [/hastighet|hastighetsbegränsning/], camera: [/hastighet|kamera/], yield: [/väjningsplikt|företräde/], stop: [/stopp/], red: [/rött|gult|trafiksignal|ljus/],
    ped: [/övergångsställe|gående/], blink: [/blink/], turn: [/sväng/], route: [/sväng|blink/], solid: [/heldragen|spärrlinje/],
    keepRight: [/körfält/], close: [/avstånd|sekund/], merge: [/accelerationsfält|påfart|motorväg/], accel: [/accelerationsfält|påfart/],
    exit: [/avfart|motorväg/], rail: [/järnväg|bom|tåg/], amb: [/utryck|ambulans|blåljus|siren|fri väg/], bus: [/buss/], bike: [/cykl/],
    bikex: [/cykelöverfart|cykelpassage|cyklist/], tram: [/spårvagn|spårväg/], aqua: [/vattenplan|regn|våt|vatten/],
    bump: [/farthinder|gupp|30 km|skola|bostads|gångfart/], lane: [/körfält|blink/], park: [/parker|stanna/],
    sign: [/vägmärke|påbud|förbud|infart/], overtake: [/omkör/], works: [/vägarbete|möt/],
    turnLane: [/körfält|körriktningspil/], reverse: [/backa|backning|vända/], shoulder: [/döda vinkel|skuldertitt|backspegel|körfält/], horse: [/rid|häst/],
    police: [/polis/], accident: [/olycka|varningstriangel/], verge: [/vägren|varningstriangel/], glare: [/helljus|halvljus|bländ/]
  };
  function questionFor(kind, used) {
    var Q = window.KORKORT && window.KORKORT.questions, rx = QTOPIC[kind];
    if (!Q || !rx) return null;
    var hits = Q.filter(function (q) { return !q[4] && used.indexOf(q[1]) < 0 && rx.some(function (r) { return r.test(q[1].toLowerCase()); }); });
    if (!hits.length) hits = Q.filter(function (q) { return !q[4] && used.indexOf(q[1]) < 0 && rx.some(function (r) { return r.test((q[3] || "").toLowerCase()); }); });
    return hits.length ? hits[Math.floor(Math.random() * hits.length)] : null;
  }
  function buildQuiz() { fillQuiz(document.getElementById("quiz"), G.faults); }
  function fillQuiz(box, faults) {
    box.innerHTML = "";
    var used = [], qs = [];
    faults.forEach(function (f, j) {
      if (faults.length && faults[0].kind === f.kind && j > 0 && qs.length < 3) { var q2 = questionFor(f.kind, used); if (q2) { used.push(q2[1]); qs.push({ kind: f.kind + j, q: q2 }); } return; }
      if (qs.length >= 3 || qs.some(function (x) { return x.kind === f.kind; })) return;
      var q = questionFor(f.kind, used); if (q) { used.push(q[1]); qs.push({ kind: f.kind, q: q }); }
    });
    box.hidden = !qs.length;
    if (!qs.length) return;
    var i = 0;
    function render() {
      var q = qs[i].q; box.innerHTML = "";
      var h = document.createElement("div"); h.className = "qhead"; h.textContent = "Öva på regeln (" + (i + 1) + " av " + qs.length + ")"; box.appendChild(h);
      var t = document.createElement("div"); t.className = "qtext"; t.textContent = q[1]; box.appendChild(t);
      var order = q[2].map(function (a, k) { return k; }).sort(function () { return Math.random() - 0.5; });
      var expl = document.createElement("div"); expl.className = "qexpl"; expl.hidden = true;
      order.forEach(function (k) {
        var b = document.createElement("button"); b.type = "button"; b.className = "qans"; b.textContent = q[2][k];
        b.addEventListener("click", function () {
          if (!expl.hidden) return;
          box.querySelectorAll(".qans").forEach(function (o, j) { if (order[j] === 0) o.classList.add("right"); });
          if (k !== 0) b.classList.add("wrong");
          expl.textContent = (k === 0 ? "Rätt! " : "Inte riktigt. ") + q[3]; expl.hidden = false;
          if (i < qs.length - 1) { var nx = document.createElement("button"); nx.type = "button"; nx.className = "btn"; nx.textContent = "Nästa fråga";
            nx.addEventListener("click", function () { i++; render(); }); box.appendChild(nx); }
        });
        box.appendChild(b);
      });
      box.appendChild(expl);
    }
    render();
  }
  var WEAK = {
    yield: ["Väjningsplikt & högerregeln", "hogerregeln"], stop: ["Stopplikt", "stad"], red: ["Trafikljus", "stad"], ped: ["Övergångsställen", "stad"], turn: ["Fart i svängar", "stad"],
    speed: ["Hastighet", "land"], close: ["Avstånd", "land"], solid: ["Heldragen linje", "land"], keepRight: ["Hålla till höger", "motorvag"],
    route: ["Följa vägbeskrivningen", "rondell"], blink: ["Blinkers", "rondell"], lane: ["Byta körfält", "motorvag"], merge: ["Påfart", "motorvag"],
    accel: ["Påfart", "motorvag"], exit: ["Avfart", "motorvag"], rail: ["Järnvägskorsning", "special"], amb: ["Utryckningsfordon", "special"],
    bus: ["Buss vid hållplats", "special"], bump: ["Farthinder", "special"], bike: ["Cyklister", "cykel"], bikex: ["Cykelöverfart", "cykel"],
    tram: ["Spårvagn", "cykel"], park: ["Parkering", "parkering"], sign: ["Vägmärken", "skyltar"], overtake: ["Omkörningsförbud", "vagarbete"],
    works: ["Vägarbete", "vagarbete"], police: ["Polisens tecken", "polis"], camera: ["Hastighet", "polis"], accident: ["Hinder och olyckor", "polis"],
    turnLane: ["Körfält i korsning", "stad"], verge: ["Bil på vägrenen", "polis"], glare: ["Helljus", "natt"], aqua: ["Vatten på vägen", "regn"],
    reverse: ["Backning", "parkering"], shoulder: ["Filbyte & döda vinkeln", "filbyte"], horse: ["Hästar på vägen", "land"]
  };
  function weakPoints() {
    var fc = store.faultCounts || {}, box = document.getElementById("weak"); box.innerHTML = "";
    var top = Object.keys(fc).filter(function (k) { return WEAK[k]; }).sort(function (a, b) { return fc[b] - fc[a]; }).slice(0, 2);
    box.hidden = !top.length;
    if (!top.length) return;
    var h = document.createElement("div"); h.className = "weakhead"; h.textContent = "🎯 Det du oftast missar"; box.appendChild(h);
    top.forEach(function (k) {
      var row = document.createElement("div"); row.className = "weakrow";
      var t = document.createElement("span"); t.textContent = WEAK[k][0] + " (" + fc[k] + ")"; row.appendChild(t);
      var li = LESSONS.findIndex(function (L) { return L.id === WEAK[k][1]; });
      if (li >= 0) { var b1 = document.createElement("button"); b1.type = "button"; b1.textContent = "Kör"; b1.addEventListener("click", function () { startLesson(li); }); row.appendChild(b1); }
      if (questionFor(k, [])) {
        var b2 = document.createElement("button"); b2.type = "button"; b2.textContent = "Frågor";
        b2.addEventListener("click", function () { openPractice(k); }); row.appendChild(b2);
      }
      box.appendChild(row);
    });
  }
  function openPractice(kind) {
    var box = document.getElementById("practiceQuiz");
    fillQuiz(box, [{ kind: kind }, { kind: kind }, { kind: kind }]);
    document.getElementById("practice").hidden = false;
  }
  document.getElementById("practiceClose").addEventListener("click", function () { document.getElementById("practice").hidden = true; });
  function buildMenu() {
    weakPoints();
    var dy = store.daily || {}, di = LESSONS.findIndex(function (L) { return L.daily; });
    var dcard = document.getElementById("daily");
    var done = dy.last === dayKey(0), streak = dy.last === dayKey(0) || dy.last === dayKey(-1) ? dy.streak || 0 : 0;
    dcard.querySelector(".dsub").textContent = (done ? "Klar för i dag! " : "En kort runda, ny varje dag. ") + (streak ? "🔥 " + streak + (streak === 1 ? " dag" : " dagar") + " i rad" : "");
    dcard.onclick = function () { startLesson(di); };
    var box = document.getElementById("lessons"); box.innerHTML = "";
    var row = document.getElementById("badges"); row.innerHTML = "";
    BADGES.forEach(function (bd) {
      var el = document.createElement("span"); el.className = "badge" + ((store.badges || []).indexOf(bd.id) >= 0 ? " on" : "");
      el.textContent = bd.icon; el.title = bd.name; row.appendChild(el);
    });
    var got = (store.badges || []).length;
    document.getElementById("badgeText").textContent = got ? got + " av " + BADGES.length + " körkortsmärken" : "Samla körkortsmärken genom att bli godkänd på lektionerna.";
    var GROUP = { oandlig: "Kör fritt", stad: "Grunder", prov: "Prov" , special: "Mer att öva" };
    LESSONS.forEach(function (L, i) {
      if (L.daily || L.id === "provReal") return;
      if (GROUP[L.id]) { var gh = document.createElement("div"); gh.className = "group"; gh.textContent = GROUP[L.id]; box.appendChild(gh); }
      var b = document.createElement("button"); b.type = "button"; b.className = "lesson";
      var st = (store.stars || {})[L.id], best = store.best[L.id];
      if (st == null && best) st = best === "ok" ? 2 : 1;
      b.innerHTML = '<span class="num">' + (L.icon || i + 1) + '</span><span class="txt"><span class="name"></span><br><span class="what"></span></span>' +
        (st != null ? '<span class="mark stars">' + "★★★".slice(0, st) + "☆☆☆".slice(0, 3 - st) + "</span>" : "");
      b.querySelector(".name").textContent = L.name; b.querySelector(".what").textContent = L.what;
      b.addEventListener("click", function () { if (L.real) openPlace(i); else startLesson(i); });
      box.appendChild(b);
    });
    var v = document.getElementById("optVoice"), s = document.getElementById("optSound");
    v.checked = !!store.voice; s.checked = !!store.sound;
    document.getElementById("opt3d").checked = !!store.view3d;
    document.getElementById("optGfx").value = /^(high|fast)$/.test(store.gfx) ? store.gfx : "auto";
    document.getElementById("optCalm").checked = !!store.calm;
    document.getElementById("optWeather").value = store.weather || "";
    document.getElementById("optWeatherQuick").value = store.weather || "";
    document.getElementById("optFacts").checked = store.facts !== false;
    document.getElementById("optTraffic").value = String(store.traffic || 0);
    document.getElementById("optSteer").value = /^(auto|tilt|drag)$/.test(store.steer) ? store.steer : "manual";
    document.getElementById("optWalkers").value = String(store.walkers || 0);
    document.getElementById("pad").hidden = false;
    setMenuTab(store.tab || "here");
    syncVoiceBox();
  }
  function setMenuTab(tab) {
    if (!/^(here|lessons|settings)$/.test(tab)) tab = "here";
    store.tab = tab;
    document.querySelectorAll("#menuTabs button").forEach(function (b) { b.classList.toggle("on", b.dataset.tab === tab); });
    ["here", "lessons", "settings"].forEach(function (t) {
      var id = t === "here" ? "tabHere" : t === "lessons" ? "tabLessons" : "tabSettings";
      var el = document.getElementById(id);
      if (el) el.hidden = t !== tab;
    });
  }
  document.querySelectorAll("#menuTabs button").forEach(function (b) {
    b.addEventListener("click", function () { setMenuTab(b.dataset.tab); saveStore(); });
  });
  function syncVoiceBox() {
    var vb = document.getElementById("voiceBox");
    if (vb) vb.hidden = !store.voice || !(window.ROST && window.ROST.available);
  }
  document.getElementById("optVoice").addEventListener("change", function (e) { store.voice = e.target.checked; saveStore(); syncVoiceBox(); if (store.voice) speak("Hej! Jag är din lärare."); });
  if (window.ROST) {
    window.ROST.bindUI({
      box: document.getElementById("voiceBox"),
      select: document.getElementById("optVoiceSelect"),
      rate: document.getElementById("optVoiceRate"),
      rateOut: document.getElementById("optVoiceRateOut"),
      testBtn: document.getElementById("optVoiceTest"),
      tip: document.getElementById("optVoiceTip"),
      sample: "Hej! I nästa korsning ska vi svänga höger. Här gäller högerregeln."
    });
  }
  document.getElementById("optSteer").addEventListener("change", function (e) { store.steer = e.target.value; saveStore(); if (store.steer === "tilt") tiltStart(); });
  document.getElementById("optTraffic").addEventListener("change", function (e) { store.traffic = +e.target.value; saveStore(); });
  document.getElementById("optWalkers").addEventListener("change", function (e) { store.walkers = +e.target.value; saveStore(); });
  document.getElementById("optFacts").addEventListener("change", function (e) { store.facts = e.target.checked; saveStore(); });
  document.getElementById("opt3d").addEventListener("change", function (e) { store.view3d = e.target.checked; saveStore(); });
  document.getElementById("optGfx").addEventListener("change", function (e) { store.gfx = e.target.value; saveStore(); });
  document.getElementById("optCalm").addEventListener("change", function (e) { store.calm = e.target.checked; applyCalm(); saveStore(); });
  function setWeatherChoice(val) {
    store.weather = val; saveStore();
    document.getElementById("optWeather").value = val;
    document.getElementById("optWeatherQuick").value = val;
  }
  document.getElementById("optWeather").addEventListener("change", function (e) { setWeatherChoice(e.target.value); });
  document.getElementById("optWeatherQuick").addEventListener("change", function (e) { setWeatherChoice(e.target.value); });
  document.getElementById("optSound").addEventListener("change", function (e) { store.sound = e.target.checked; saveStore(); if (store.sound) ensureAudio(); else { honk(false); muteAudio(); siren(0); } });
  document.getElementById("pause").addEventListener("click", pause);
  // ---------- real roads: pick a place ----------
  var realArea = null, realIdx = -1, placeBusy = false, realDest = null, realAt = null;   // realAt: the spot picked on the satellite map
  // ---------- Eskilstuna and Skogstorp ----------
  // With `file` set, the map comes with the app (verktyg/karta.js packs it, hills included) and a drive
  // starts at once; without, the streets around the middle are fetched like any other place.
  var HOMES = {
    eskilstuna: { name: "Eskilstuna", file: "eskilstuna.json", lat: 59.3712, lon: 16.5094 },
    skogstorp: { name: "Skogstorp", file: "skogstorp.json", lat: 59.32496, lon: 16.48529 }
  };
  var homeAreas = {}, homeBusy = false, gpsHome = "eskilstuna", gpsMidDrive = false;
  var ANELL_AT = { x: 299, y: 564 };
  var GPS_QUICK = {
    eskilstuna: ["Kungsgatan", "Drottninggatan", "Nygatan", "Strandgatan", "Cpl Tuna Park"],
    skogstorp: ["Rosenforsvägen", "Åsavägen", "Idrottsvägen", "Mariedalsvägen", "Skogstorpsvägen"]
  };
  function eskMsg(id, t) { document.getElementById(id).textContent = t || ""; }
  function withHome(id, msgId, then) {
    if (homeAreas[id]) return then(homeAreas[id]);
    if (homeBusy) return;
    var H = HOMES[id];
    homeBusy = true; eskMsg(msgId, H.file ? "Laddar " + H.name + "…" : "Hämtar gatorna i " + H.name + ", det kan ta upp till en minut…");
    (H.file ? window.RIKTIG.loadFile(H.file) : window.RIKTIG.load(H.lat, H.lon)).then(function (area) {
      homeBusy = false; eskMsg(msgId, "");
      area.name = H.name; area.lat = H.lat; area.lon = H.lon; homeAreas[id] = area; then(area);
    }).catch(function () { homeBusy = false; eskMsg(msgId, H.file ? "Kunde inte läsa in kartan över " + H.name + ". Försök igen." : "Kartservrarna svarar inte just nu. Försök igen om en stund."); });
  }
  function driveHome(id, dest, at) {
    withHome(id, dest ? "gpsMsg" : "eskilMsg", function (area) {
      realArea = area; realDest = dest || null; realAt = at || null;
      startLesson(LESSONS.findIndex(function (L) { return L.real && !L.exam; }));
    });
  }
  function startRealExam(id, at) {
    withHome(id, "eskilMsg", function (area) {
      var goals = window.RIKTIG && window.RIKTIG.examGoals ? window.RIKTIG.examGoals(area, at || { x: 0, y: 0 }) : [];
      if (!goals.length) { eskMsg("eskilMsg", "Kunde inte planera körprovet här just nu."); return; }
      realArea = area; realAt = at || null; realDest = goals[0];
      startLesson(LESSONS.findIndex(function (L) { return L.id === "provReal"; }));
      G.examGoals = goals; G.examStage = 0;
      say("Välkommen till uppkörningen i " + area.name + ". Första målet är " + goals[0] + " (1 av " + goals.length + ").", "", true);
    });
  }
  document.getElementById("eskil").addEventListener("click", function () { driveHome("eskilstuna", null); });
  document.getElementById("skog").addEventListener("click", function () { driveHome("skogstorp", null); });
  document.getElementById("anell").addEventListener("click", function () { driveHome("skogstorp", null, ANELL_AT); });
  document.getElementById("examEskil").addEventListener("click", function () { startRealExam("eskilstuna", null); });
  document.getElementById("examSkog").addEventListener("click", function () { startRealExam("skogstorp", ANELL_AT); });
  // Streets driven to lately, newest first; older saves held only Eskilstuna's names.
  function gpsLast() { return (store.gpsLast || []).map(function (x) { return typeof x === "string" ? { p: "eskilstuna", n: x } : x; }); }
  function pickGpsStreet(n) {
    store.gpsLast = [{ p: gpsHome, n: n }].concat(gpsLast().filter(function (x) { return x.p !== gpsHome || x.n !== n; })).slice(0, 6); saveStore();
    if (gpsMidDrive && G && realArea) {
      gpsMidDrive = false;
      G.gps = n; realDest = n; G.resyncT = -99;
      document.getElementById("gps").hidden = false;
      resyncRealCourse(realArea);
      G.paused = false; show("game"); lastFrame = performance.now();
      say("Nytt GPS-mål: " + n + ".", "", true);
      return;
    }
    var startAt = gpsHome === "skogstorp" && store.gpsStart === "anell" ? ANELL_AT : null;
    driveHome(gpsHome, n, startAt);
  }
  function gpsButton(box, n) {
    var b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = "📍 " + n;
    b.addEventListener("click", function () { pickGpsStreet(n); });
    box.appendChild(b);
  }
  function gpsList() {
    var q = document.getElementById("gpsQ").value.trim().toLowerCase(), box = document.getElementById("gpsList"), A = gpsMidDrive ? realArea : homeAreas[gpsHome];
    box.innerHTML = "";
    var homesEl = document.getElementById("gpsHomes"), startRow = document.getElementById("gpsStartRow"), quickBox = document.getElementById("gpsQuick");
    if (homesEl) homesEl.hidden = !!gpsMidDrive;
    if (startRow) {
      startRow.hidden = gpsMidDrive || gpsHome !== "skogstorp";
      startRow.querySelectorAll("button").forEach(function (b) { b.classList.toggle("on", b.dataset.start === (store.gpsStart || "center")); });
    }
    if (quickBox) {
      quickBox.innerHTML = "";
      if (!q) {
        (GPS_QUICK[gpsHome] || []).forEach(function (n) {
          var qb = document.createElement("button"); qb.type = "button"; qb.textContent = n;
          qb.addEventListener("click", function () { pickGpsStreet(n); });
          quickBox.appendChild(qb);
        });
      }
    }
    document.querySelectorAll("#gpsHomes button").forEach(function (b) { b.classList.toggle("on", b.dataset.home === gpsHome); });
    if (!A) return;
    var all = A.streetList || (A.streetList = window.RIKTIG.streets(A));
    var hits = q ? all.filter(function (n) { return n.toLowerCase().indexOf(q) >= 0; }) : [];
    hits.sort(function (a, b) { return (a.toLowerCase().indexOf(q) === 0 ? 0 : 1) - (b.toLowerCase().indexOf(q) === 0 ? 0 : 1); });
    hits.slice(0, 8).forEach(function (n) { gpsButton(box, n); });
    eskMsg("gpsMsg", q && !hits.length ? "Hittade ingen gata med det namnet i " + (A.name || HOMES[gpsHome].name) + "." : "");
    var last = gpsLast().filter(function (x) { return x.p === gpsHome; });
    if (!q && last.length) {
      var h = document.createElement("div"); h.className = "group"; h.textContent = "Senast"; box.appendChild(h);
      last.forEach(function (x) { gpsButton(box, x.n); });
    }
  }
  function gpsOpen(id) {
    gpsHome = id; gpsList();
    if (gpsMidDrive && realArea) { gpsList(); document.getElementById("gpsQ").focus(); return; }
    withHome(id, "gpsMsg", function () { gpsList(); document.getElementById("gpsQ").focus(); });
  }
  document.getElementById("eskilGps").addEventListener("click", function () {
    gpsMidDrive = false;
    show("gpsPick"); document.getElementById("gpsQ").value = ""; gpsOpen(store.gpsHome || "eskilstuna");
  });
  var pauseGpsBtn = document.getElementById("pauseGps");
  if (pauseGpsBtn) {
    pauseGpsBtn.addEventListener("click", function () {
      if (!G || !realArea) return;
      gpsMidDrive = true;
      var homeGuess = realArea.name === "Skogstorp" ? "skogstorp" : "eskilstuna";
      show("gpsPick"); document.getElementById("gpsQ").value = ""; gpsOpen(homeGuess);
    });
  }
  document.querySelectorAll("#gpsStartRow button").forEach(function (b) {
    b.addEventListener("click", function () { store.gpsStart = b.dataset.start; saveStore(); gpsList(); });
  });
  function updateSafety() {
    var items = document.querySelectorAll("#safetyList .safety-item"), done = 0;
    items.forEach(function (b) { if (b.classList.contains("done")) { done++; b.querySelector(".chk").textContent = "✓"; } else { b.querySelector(".chk").textContent = ""; } });
    document.getElementById("safetyProg").textContent = done + " / " + items.length + " kontrollerade";
    document.getElementById("safetyDoneMsg").hidden = done < items.length;
  }
  document.getElementById("safetyBtn").addEventListener("click", function () {
    document.querySelectorAll("#safetyList .safety-item").forEach(function (b) { b.classList.remove("done"); });
    updateSafety(); show("safety");
  });
  document.querySelectorAll("#safetyList .safety-item").forEach(function (b) {
    b.addEventListener("click", function () { b.classList.toggle("done"); updateSafety(); });
  });
  document.getElementById("safetyBack").addEventListener("click", function () { show("menu"); });
  document.getElementById("safetyExam").addEventListener("click", function () {
    realArea = null; realDest = null;
    startLesson(LESSONS.findIndex(function (L) { return L.id === "prov"; }));
  });
  document.querySelectorAll("#gpsHomes button").forEach(function (b) {
    b.addEventListener("click", function () { store.gpsHome = b.dataset.home; saveStore(); document.getElementById("gpsQ").value = ""; gpsOpen(b.dataset.home); });
  });
  document.getElementById("gpsQ").addEventListener("input", gpsList);
  document.getElementById("gpsBack").addEventListener("click", function () { if (gpsMidDrive && G) { gpsMidDrive = false; show("paused"); } else { buildMenu(); show("menu"); } });
  function placeMsg(t) { document.getElementById("placeMsg").textContent = t || ""; }
  function placeButtons(list, title) {
    var box = document.getElementById("placeList"); box.innerHTML = "";
    if (list.length && title) { var h = document.createElement("div"); h.className = "group"; h.textContent = title; box.appendChild(h); }
    list.forEach(function (pl) {
      var b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = pl.name;
      b.addEventListener("click", function () { loadPlace(pl); });
      box.appendChild(b);
    });
  }
  function openPlace(i) {
    realIdx = i; realDest = null; realAt = null; placeMsg("");
    placeButtons(store.places || [], "Senast");
    show("place");
  }
  // say: where the messages go (the place screen, or the start picker); ready: called just before the drive starts.
  function loadPlace(pl, say, ready) {
    say = say || placeMsg;
    if (placeBusy) return;
    if (realArea && realArea.lat === pl.lat && realArea.lon === pl.lon) { realAt = null; if (ready) ready(); startLesson(realIdx); return; }
    placeBusy = true;
    say("Hämtar vägar och hus runt " + pl.name.split(",")[0] + "… Det kan ta upp till en minut.");
    window.RIKTIG.load(pl.lat, pl.lon).then(function (area) {
      placeBusy = false;
      if (!area.ok) { say("Hittade inga bilvägar där. Prova en annan plats."); return; }
      if (pl.pin) {   // a spot from the map: named after the street there, so the list and the instructor say something useful
        var st = window.RIKTIG.nearStreet(area, 0, 0);
        pl = { name: (st && st.name ? st.name + ", vald på kartan" : "Vald plats på kartan"), lat: pl.lat, lon: pl.lon };
      }
      area.name = pl.name; area.lat = pl.lat; area.lon = pl.lon; realArea = area; realAt = null;
      store.places = [pl].concat((store.places || []).filter(function (q) { return q.name !== pl.name; })).slice(0, 5); saveStore();
      say(""); if (ready) ready(); startLesson(realIdx);
    }).catch(function () { placeBusy = false; say("Kunde inte hämta kartan. Kolla att du är uppkopplad och försök igen om en stund."); });
  }
  document.getElementById("placeForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = document.getElementById("placeQ").value.trim();
    if (!q || placeBusy) return;
    placeMsg("Söker…");
    window.RIKTIG.search(q).then(function (list) {
      placeMsg(list.length ? "" : "Hittade ingen sådan plats. Prova att skriva gata och ort.");
      placeButtons(list, "Välj en");
    }).catch(function () { placeMsg("Kunde inte söka. Kolla att du är uppkopplad."); });
  });
  document.getElementById("placeHere").addEventListener("click", function () {
    if (placeBusy) return;
    if (!navigator.geolocation) return placeMsg("Telefonen kan inte säga var du är. Skriv en plats i stället.");
    placeMsg("Letar efter var du är…");
    navigator.geolocation.getCurrentPosition(function (pos) {
      loadPlace({ name: "där du är", lat: Math.round(pos.coords.latitude * 1e5) / 1e5, lon: Math.round(pos.coords.longitude * 1e5) / 1e5 });
    }, function () { placeMsg("Kunde inte se var du är. Skriv en plats i stället."); }, { timeout: 15000, maximumAge: 60000 });
  });
  document.getElementById("placeBack").addEventListener("click", function () { buildMenu(); show("menu"); });
  // ---------- pick the start on a satellite map ----------
  // The map moves under a fixed pin in the middle. Inside a packed map (a HOMES entry with `file`) the
  // drive starts at once on the street nearest the pin; anywhere else the roads are fetched around it.
  var SP_R = { eskilstuna: 3500, skogstorp: 2000 };    // metres from the middle where a packed map has roads all round
  var spCv = document.getElementById("spawnCv"), spCtx = spCv.getContext("2d"), spTiles = {}, spTileN = 0;
  var sp = null, spDirty = true, spW = 0, spH = 0, spDpr = 1, spInfoT = 0, spOn = false;
  function spMsg(t) { document.getElementById("spawnMsg").textContent = t || ""; }
  function spWorld(lat, lon, z) {
    var n = 256 * Math.pow(2, z), r = lat * DEG;
    return { x: (lon + 180) / 360 * n, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n };
  }
  function spLatLon(x, y, z) {
    var n = 256 * Math.pow(2, z);
    return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) / DEG, lon: x / n * 360 - 180 };
  }
  // The picker's backgrounds: trees hide many streets on the satellite image, so one mode lays road lines over it.
  var SP_BG = [
    { name: "🛰️ Satellit", layers: ["World_Imagery"], credit: "Bild © Esri, Maxar" },
    { name: "🛰️ Satellit + vägar", layers: ["World_Imagery", "Reference/World_Transportation"], credit: "Bild © Esri, Maxar" },
    { name: "🗺️ Gatukarta", layers: ["World_Street_Map"], credit: "Karta © Esri" }
  ];
  function spBg() { return SP_BG[(store.spawnBg || 0) % SP_BG.length]; }
  function spShowBg() {
    document.getElementById("spawnBg").textContent = "Karta: " + spBg().name + " ↻";
    document.getElementById("spawnCredit").textContent = spBg().credit + " · Kartdata © OpenStreetMap-bidragsgivare";
  }
  function spTileKey(layer, z, x, y) { return layer + "/MapServer/tile/" + z + "/" + y + "/" + x; }
  function spTile(layer, z, x, y) {
    var k = spTileKey(layer, z, x, y), t = spTiles[k];
    if (!t) {
      if (spTileN > 600) { spTiles = {}; spTileN = 0; }
      t = spTiles[k] = new Image(); spTileN++;
      t.onload = function () { t.ok = true; spDirty = true; };
      t.src = ESRI + k;
    }
    return t.ok ? t : null;
  }
  function spResize() {
    spDpr = Math.min(2, window.devicePixelRatio || 1); spW = window.innerWidth; spH = window.innerHeight;
    spCv.width = Math.round(spW * spDpr); spCv.height = Math.round(spH * spDpr); spDirty = true;
  }
  function spDraw() {
    if (!spOn) return;
    requestAnimationFrame(spDraw);
    if (!spDirty) return;
    spDirty = false;
    var tz = Math.max(3, Math.min(19, Math.round(sp.z))), sc = Math.pow(2, sp.z - tz), c = spWorld(sp.lat, sp.lon, tz), n = Math.pow(2, tz);
    spCtx.setTransform(spDpr, 0, 0, spDpr, 0, 0);
    spCtx.fillStyle = "#1b2229"; spCtx.fillRect(0, 0, spW, spH);
    spCtx.translate(spW / 2, spH / 2); spCtx.scale(sc, sc); spCtx.translate(-c.x, -c.y);
    var hw = spW / 2 / sc, hh = spH / 2 / sc, pad = Math.max(1, 1.5 / sc);
    var x0 = Math.floor((c.x - hw) / 256), x1 = Math.floor((c.x + hw) / 256), y0 = Math.max(0, Math.floor((c.y - hh) / 256)), y1 = Math.min(n - 1, Math.floor((c.y + hh) / 256));
    spBg().layers.forEach(function (layer) {
      for (var tx = x0; tx <= x1; tx++) for (var ty = y0; ty <= y1; ty++) {
        var wx = ((tx % n) + n) % n, im = spTile(layer, tz, wx, ty);
        if (im) { spCtx.drawImage(im, tx * 256, ty * 256, 256 + pad, 256 + pad); continue; }
        // While a tile loads, a bigger one from further out stands in, so the map is never blank.
        for (var up = 1; up <= 3 && tz - up >= 0; up++) {
          var f = Math.pow(2, up), p = spTiles[spTileKey(layer, tz - up, Math.floor(wx / f), Math.floor(ty / f))];
          if (p && p.ok) {
            var s = 256 / f;
            spCtx.drawImage(p, (wx % f) * s, (ty % f) * s, s, s, tx * 256, ty * 256, 256 + pad, 256 + pad); break;
          }
        }
      }
    });
  }
  // Which packed map the pin is in, and the pin's place in that map's metres.
  function spHome() {
    var best = null;
    Object.keys(HOMES).forEach(function (id) {
      var H = HOMES[id];
      if (!H.file) return;
      var kx = 111320 * Math.cos(H.lat * DEG), x = (sp.lon - H.lon) * kx, y = -(sp.lat - H.lat) * 111320, d = Math.hypot(x, y) / SP_R[id];
      if (d < 1 && (!best || d < best.d)) best = { id: id, x: x, y: y, d: d };
    });
    return best;
  }
  function spInfo(immediate) {
    clearTimeout(spInfoT);
    var run = function () {
      var h = spHome();
      if (!h) { spMsg(sp.z < 13 ? "Zooma in där du vill börja köra." : "Vägarna här hämtas från internet när du trycker på Kör, det kan ta upp till en minut."); return; }
      if (!homeAreas[h.id]) { spMsg(HOMES[h.id].name + ": du startar direkt."); withHome(h.id, "spawnMsg", function () { spInfo(true); }); return; }
      var s = window.RIKTIG.nearStreet(homeAreas[h.id], h.x, h.y);
      if (!s) spMsg(HOMES[h.id].name + ": du startar direkt.");
      else if (s.d > 120) spMsg("Ingen bilväg precis här. Du börjar på närmaste" + (s.name ? ", " + s.name : "") + ", " + Math.round(s.d / 10) * 10 + " m bort.");
      else spMsg("Du börjar på " + (s.name || "gatan vid nålen") + ".");
    };
    if (immediate) run(); else spInfoT = setTimeout(run, 250);
  }
  function spMoved() { spDirty = true; spInfo(); }
  function spZoom(f, sx, sy) {
    var z2 = Math.max(4, Math.min(19.5, sp.z + Math.log(f) / Math.LN2));
    if (sx == null) { sp.z = z2; spMoved(); return; }
    // Keep the point under the fingers where it is.
    var c = spWorld(sp.lat, sp.lon, sp.z), px = c.x + (sx - spW / 2), py = c.y + (sy - spH / 2), k = Math.pow(2, z2 - sp.z);
    var q = spLatLon(px * k - (sx - spW / 2), py * k - (sy - spH / 2), z2);
    sp.lat = q.lat; sp.lon = q.lon; sp.z = z2; spMoved();
  }
  function spPan(dx, dy) {
    var c = spWorld(sp.lat, sp.lon, sp.z), q = spLatLon(c.x - dx, c.y - dy, sp.z);
    sp.lat = Math.max(-80, Math.min(80, q.lat)); sp.lon = q.lon; spMoved();
  }
  var spPts = {}, spMove = 0;
  spCv.addEventListener("pointerdown", function (e) { spCv.setPointerCapture(e.pointerId); spPts[e.pointerId] = { x: e.clientX, y: e.clientY }; spMove = 0; document.getElementById("spawnHits").innerHTML = ""; });
  spCv.addEventListener("pointermove", function (e) {
    var old = spPts[e.pointerId];
    if (!old) return;
    var ids = Object.keys(spPts);
    if (ids.length === 2) {
      var o = spPts[ids[0] == e.pointerId ? ids[1] : ids[0]], d0 = Math.hypot(old.x - o.x, old.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (d0 > 10) spZoom(d1 / d0, (e.clientX + o.x) / 2, (e.clientY + o.y) / 2);
      spPan((e.clientX - old.x) / 2, (e.clientY - old.y) / 2);
    } else if (ids.length === 1) spPan(e.clientX - old.x, e.clientY - old.y);
    spMove += Math.abs(e.clientX - old.x) + Math.abs(e.clientY - old.y);
    spPts[e.pointerId] = { x: e.clientX, y: e.clientY };
  });
  spCv.addEventListener("pointerup", function (e) {
    var was = spPts[e.pointerId]; delete spPts[e.pointerId];
    // A tap (no drag) moves the tapped spot under the pin.
    if (was && spMove < 8 && !Object.keys(spPts).length) spPan(spW / 2 - e.clientX, spH / 2 - e.clientY);
  });
  spCv.addEventListener("pointercancel", function (e) { delete spPts[e.pointerId]; });
  spCv.addEventListener("wheel", function (e) { e.preventDefault(); spZoom(e.deltaY < 0 ? 1.25 : 0.8, e.clientX, e.clientY); }, { passive: false });
  document.getElementById("spawnBg").addEventListener("click", function () { store.spawnBg = ((store.spawnBg || 0) + 1) % SP_BG.length; saveStore(); spShowBg(); spDirty = true; });
  spShowBg();
  document.getElementById("spawnIn").addEventListener("click", function () { spZoom(2); });
  document.getElementById("spawnOut").addEventListener("click", function () { spZoom(0.5); });
  window.addEventListener("resize", function () { if (spOn) spResize(); });
  document.getElementById("spawnOpen").addEventListener("click", function () {
    var s = store.spawn || { lat: HOMES.eskilstuna.lat, lon: HOMES.eskilstuna.lon, z: 15 };
    sp = { lat: s.lat, lon: s.lon, z: s.z };
    show("spawnPick"); spOn = true; spResize(); spMsg(""); spInfo(); requestAnimationFrame(spDraw);
  });
  function spClose() { spOn = false; buildMenu(); show("menu"); }
  document.getElementById("spawnBack").addEventListener("click", spClose);
  document.getElementById("spawnForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = document.getElementById("spawnQ").value.trim(), box = document.getElementById("spawnHits");
    if (!q) return;
    document.getElementById("spawnQ").blur(); spMsg("Söker…");
    window.RIKTIG.search(q).then(function (list) {
      box.innerHTML = ""; spMsg(list.length ? "" : "Hittade ingen sådan plats.");
      list.forEach(function (pl) {
        var b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = pl.name;
        b.addEventListener("click", function () { box.innerHTML = ""; sp.lat = pl.lat; sp.lon = pl.lon; sp.z = 17; spMoved(); });
        box.appendChild(b);
      });
    }).catch(function () { spMsg("Kunde inte söka. Kolla att du är uppkopplad."); });
  });
  document.getElementById("spawnGo").addEventListener("click", function () {
    if (placeBusy || homeBusy) return;
    var lat = Math.round(sp.lat * 1e5) / 1e5, lon = Math.round(sp.lon * 1e5) / 1e5, h = spHome(), idx = LESSONS.findIndex(function (L) { return L.real; });
    store.spawn = { lat: lat, lon: lon, z: Math.round(sp.z * 10) / 10 }; saveStore();
    if (h) {
      withHome(h.id, "spawnMsg", function (area) { spOn = false; realArea = area; realDest = null; realAt = { x: h.x, y: h.y }; startLesson(idx); });
      return;
    }
    realIdx = idx;
    loadPlace({ name: "platsen du valde", lat: lat, lon: lon, pin: true }, spMsg, function () { spOn = false; });
  });
  document.getElementById("resume").addEventListener("click", function () { G.paused = false; show("game"); });
  function restartCurrent() {
    if (G && G.lesson.id === "provReal" && realArea) {
      startRealExam(realArea.name === "Skogstorp" ? "skogstorp" : "eskilstuna", realAt);
    } else startLesson(G.idx);
  }
  document.getElementById("restart").addEventListener("click", restartCurrent);
  document.getElementById("quit").addEventListener("click", function () { G = null; buildMenu(); show("menu"); });
  document.getElementById("endRun").addEventListener("click", function () { G.paused = false; show("game"); finish(); });
  document.getElementById("again").addEventListener("click", restartCurrent);
  document.getElementById("next").addEventListener("click", function () { startLesson(G.idx + 1); });
  document.getElementById("toMenu").addEventListener("click", function () { G = null; buildMenu(); show("menu"); });
  // Touch buttons only where there is touch.
  if (!touchUI) document.getElementById("pad").style.display = "none";

  // ---------- the lessons ----------
  // Distances in metres along each piece. Signs stand on the right; "speed" draws a speed limit sign.
  var RND = Math.random;
  function pick(a) { return a[Math.floor(RND() * a.length)]; }
  var DIRWORD = { "0": "köra rakt fram", "1": "svänga höger", "-1": "svänga vänster" };
  var HINT = {
    hoger: "Inga skyltar, så högerregeln gäller.",
    stopp: "Det är stopplikt, så stanna helt vid linjen.",
    vaj: "Vi har väjningsplikt där.",
    huvud: "Vi kör på huvudled, de från sidan har väjningsplikt.",
    ljus: "Det är trafikljus, och svänger vi vänster har mötande företräde."
  };
  // One stretch of free driving: a road with something on it, then a junction or a roundabout.
  // gen carries the surroundings and how far the road has turned, kept within a quarter turn either
  // way so that the road never comes back across itself, however long it goes on.
  function freeStretch(steps, gen, exam) {
    var env = gen.env, turn = gen.turn, i = gen.i++;
    // A road with something on it, then a junction or a roundabout.
    if (i % 3 === 2 && RND() < 0.7) {
      env = env === "stad" ? "land" : "stad";
      steps.push(env === "land"
        ? { type: "road", env: "land", limit: 70, len: 260, signs: [{ s: 4, code: "E6" }, { s: 10, speed: 70 }], oncoming: [30, 150],
            moose: RND() < 0.5 ? { s: 200 } : null, lanes: [0, -3.5],
            ahead: RND() < 0.5 ? [{ s: 90, v: 25, kind: "tractor", ttl: 240 }] : [],
            say: [[12, "Nu lämnar vi tätorten. Här gäller 70."]] }
        : { type: "road", env: "stad", limit: 50, len: 160, signs: [{ s: 4, code: "E5" }, { s: 8, speed: 50 }],
            say: [[10, "Vi kommer in i en tätort igen. 50 gäller."]] });
    }
    var road = { type: "road", len: 140 + Math.floor(RND() * 60), say: [] };
    var extra = RND();
    if (env === "stad") {
      if (extra < 0.25) { road.zebra = { s: 50, peds: [{ side: pick(["right", "left"]) }] }; road.signs = [{ s: 48, code: "B3" }]; }
      else if (extra < 0.45) { road.ahead = [{ s: 45, v: 17, kind: "bike", ttl: road.len - 12 }]; if (!exam) road.say.push([6, "Cyklist framför. Kör om först när det är fritt, och håll avstånd i sidled."]); }
      else if (extra < 0.6) { road.bus = { s: 70 }; road.signs = [{ s: 60, code: "E22" }]; }
      else if (extra < 0.72) { road.bumps = [60]; road.signs = [{ s: 30, code: "A9" }]; if (!exam) road.say.push([20, "Farthinder framåt, sakta in."]); }
      else if (extra < 0.82) { road.camera = { s: 90 }; road.signs = [{ s: 20, code: "E24" }]; }
      else if (extra < 0.9) { road.jaywalk = { s: 70 }; }
    } else if (extra < 0.3) { road.ahead = [{ s: 70, v: 60, brakeAt: 110 }]; if (!exam) road.say.push([8, "Håll avstånd till bilen framför."]); }
    else if (extra < 0.5) { road.len = 220; road.police = { s: 150 }; road.say.push([70, "Polisen ger stopptecken där framme. Stanna vid polisen."]); }
    else if (extra < 0.65) { road.len = 240; road.lanes = [0, -3.5]; road.accident = { s: 150, len: 22 }; road.props = [{ s: 100, u: 1.0, kind: "triangle" }]; road.oncoming = [20];
      road.say.push([60, "Varningstriangel! En olycka framför. Sakta in och låt mötande passera först."]); }
    else if (extra < 0.75) { road.camera = { s: 100 }; road.signs = [{ s: 20, code: "E24" }]; }
    else if (extra < 0.85) { road.len = 240; road.signs = [{ s: 20, code: "A18" }]; road.ahead = [{ s: 130, v: 7, kind: "horse", ttl: 230 }]; road.oncoming = [40];
      if (!exam) road.say.push([22, "Varning för ridande. Sakta in och kör förbi lugnt med stort avstånd."]); }
    var round = RND() < 0.3;
    var ctrl = round ? null : pick(env === "stad" ? ["hoger", "stopp", "vaj", "ljus", "huvud"] : ["vaj", "stopp", "huvud"]);
    if (ctrl === "huvud") road.signs = (road.signs || []).concat([{ s: 15, code: "B4" }]);
    var npcs = round ? (RND() < 0.7 ? [{ from: "left", to: "right" }] : []) :
      ctrl === "hoger" ? [{ from: "right", to: "straight" }] :
      ctrl === "huvud" ? [{ from: "right", to: "straight", prio: false }] :
      ctrl === "ljus" ? [] : [{ from: "left", to: "straight", eta: 1.2 }, { from: "right", to: "straight", eta: 1.6 }];
    var jst = round ? { type: "round", want: 2, good: "Bra i cirkulationsplatsen!", npcs: npcs }
      : { type: "junction", ctrl: ctrl, want: 0, fwd: true, good: pick(["Bra!", "Snyggt.", "Fint kört."]), npcs: npcs };
    road.decide = { step: jst, exam: exam, tee: RND() < 0.5 };
    steps.push(road); steps.push(jst);
    // A set round picks its ways now; an endless drive picks each one when the road before it is
    // built, from where the car really points (it may not have gone the way it was told).
    if (!gen.lazy) turn += chooseWay(road, turn);
    gen.env = env; gen.turn = turn;
  }
  // The way at the junction or roundabout after this road: never a further quarter turn the same way
  // (turn counts quarter turns from the start, right positive), said by the instructor before it.
  function chooseWay(road, turn) {
    var d = road.decide, jst = d.step, exam = d.exam;
    road.decide = null;
    // Turned further than that (the driver went another way): this time the way turns back.
    var back = turn >= 2 ? -1 : turn <= -2 ? 1 : 0;
    if (jst.type === "round") {
      var want = back ? (back < 0 ? 3 : 1) : pick([1, 2, 3].filter(function (w) { return !(turn >= 1 && w === 1) && !(turn <= -1 && w === 3); }));
      jst.want = want;
      road.say.push([road.len - 95, "I cirkulationsplatsen tar vi avfart nummer " + want + "." + (exam ? "" : " Blinka höger efter avfarten före.")]);
      return want === 1 ? 1 : want === 3 ? -1 : 0;
    }
    var w = back || pick([0, 1, -1].filter(function (x) { return !(turn >= 1 && x === 1) && !(turn <= -1 && x === -1); }));
    jst.want = w;
    jst.fwd = !((jst.ctrl === "stopp" || jst.ctrl === "vaj") && w !== 0 && d.tee);
    road.say.push([road.len - 90, "I nästa korsning ska vi " + DIRWORD[w] + "." + (exam ? "" : " " + HINT[jst.ctrl])]);
    return w;
  }
  function makeEndless() {
    var steps = [], gen = { env: "stad", turn: 0, i: 0, lazy: true };
    steps.push({ type: "road", env: "stad", limit: 50, len: 110, signs: [{ s: 8, speed: 50 }],
      say: [[0, "Oändlig körning! Jag säger vart vi ska, och vägen tar aldrig slut. Pausa när du vill sluta."]] });
    for (var i = 0; i < 3; i++) freeStretch(steps, gen, false);
    steps.more = function () { freeStretch(steps, gen, false); };
    return steps;
  }
  function makeFree(exam, R, short, daily) {
    RND = R || Math.random;
    var steps = [], gen = { env: "stad", turn: 0, i: 0 };
    steps.push({ type: "road", env: "stad", limit: 50, len: 110, signs: [{ s: 8, speed: 50 }],
      say: [[0, exam ? "Välkommen till körprovet. Jag är inspektören och säger bara vart vi ska. Kör som du brukar, lycka till." :
        daily ? "Dagens körning! Jag säger vart vi ska, så följer du trafikreglerna. Lycka till." :
        "Fri körning! Jag säger vart vi ska, så följer du trafikreglerna. Lycka till."]] });
    var n = exam ? 7 : short ? 4 : 4 + Math.floor(RND() * 3);
    for (var i = 0; i < n; i++) freeStretch(steps, gen, exam);
    steps.push({ type: "road", len: 130, finish: true, say: [[10, "Bra kört! Stanna här vid kanten, så är vi klara."]] });
    RND = Math.random;
    return steps;
  }

  var LESSONS = [
    { id: "oandlig", icon: "♾️", name: "Oändlig körning", what: "Kör så länge du vill. Nya vägar, korsningar och hus byggs hela tiden. Avsluta i pausen.", endless: true,
      make: function () { return makeEndless(); }, steps: [] },
    { id: "riktig", icon: "🗺️", name: "Riktiga vägar", what: "Kör på riktiga gator där du vill. Välj en plats, så hämtas vägar och hus från kartan.", endless: true, real: true,
      make: function () { return window.RIKTIG.steps(realArea, { jh: JH, rbArm: RB.arm, dest: realDest, at: realAt }); }, steps: [] },
    { id: "stad", icon: "🏙️", name: "Stadskörning", what: "Högerregeln, övergångsställe, stopplikt och trafikljus",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 120, signs: [{ s: 8, speed: 50 }],
          say: [[0, "Hej! Pil upp gasar och pil ned bromsar. På mobilen har du knappar. Här i tätorten gäller 50 km/h."],
                [50, "Korsningen framför har inga skyltar. Då gäller högerregeln: släpp fram den som kommer från höger. Vi ska rakt fram."]] },
        { type: "junction", ctrl: "hoger", want: 0, good: "Snyggt, du släppte fram bilen från höger.",
          npcs: [{ from: "right", to: "straight" }, { from: "left", to: "straight", prio: false }] },
        { type: "road", len: 160, zebra: { s: 70, peds: [{ side: "right" }] }, signs: [{ s: 68, code: "B3" }],
          say: [[8, "Där framme är ett övergångsställe. Gående som är på väg ut har företräde, så var beredd att stanna."],
                [100, "Vid stoppskylten svänger vi höger. Blinka höger i god tid och stanna helt vid stopplinjen."]] },
        { type: "junction", ctrl: "stopp", fwd: false, want: 1, good: "Bra stopp, och bra att du väntade in bilen.",
          npcs: [{ from: "left", to: "straight", eta: 1.6 }, { from: "right", to: "straight", eta: 0.7 }] },
        { type: "road", len: 160,
          say: [[10, "Fint. I korsningen med trafikljus ska vi svänga vänster. Blinka vänster. Mötande som kör rakt fram har företräde."]] },
        { type: "junction", ctrl: "ljus", want: -1, good: "Bra vänstersväng!" },
        { type: "road", len: 130, finish: true, say: [[10, "Bra kört! Stanna här vid kanten."]] }
      ] },
    { id: "hogerregeln", icon: "➡️", name: "Högerregeln", what: "Öva högerregeln och alla vanliga fällor: T-korsning, huvudled upphör och utfart",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 140, signs: [{ s: 8, speed: 50 }],
          say: [[0, "Välkommen till övningen om högerregeln! När en korsning saknar skyltar och trafikljus gäller alltid högerregeln."],
                [55, "I nästa oskyltade korsning ska vi rakt fram. Släpp fram bilen från höger — bilen från vänster ska vänta på dig."]] },
        { type: "junction", ctrl: "hoger", want: 0, good: "Perfekt! Du släppte fram bilen från höger, och bilen från vänster väntade.",
          npcs: [{ from: "right", to: "straight" }, { from: "left", to: "straight", prio: false }] },
        { type: "road", len: 150,
          say: [[10, "Se upp för en klassisk fälla: en oskyltad T-korsning där vägen fortsätter rakt fram, med en gata in från höger."],
                [72, "Många tror att rakt fram alltid går först, men utan skyltar gäller högerregeln! Släpp fram bilen från höger."]] },
        { type: "junction", ctrl: "hoger", left: false, want: 0, good: "Snyggt! Högerregeln gäller i oskyltade T-korsningar också, även när du kör rakt fram.",
          npcs: [{ from: "right", to: "left" }] },
        { type: "road", len: 150,
          say: [[10, "Nu ska vi svänga vänster i nästa oskyltade korsning. Blinka vänster i god tid."],
                [72, "Vid vänstersväng måste du släppa fram både bilen från höger och mötande trafik som kör rakt fram."]] },
        { type: "junction", ctrl: "hoger", want: -1, good: "Bra vänstersväng! Du höll koll på både högerregeln och mötande.",
          npcs: [{ from: "right", to: "straight" }, { from: "fwd", to: "straight", eta: 1.4 }] },
        { type: "road", len: 140, signs: [{ s: 10, code: "B4" }],
          say: [[10, "Den gula romben visar att vi nu kör på huvudled. I korsningen här har bilar från sidan väjningsplikt mot oss."]] },
        { type: "junction", ctrl: "huvud", want: 0, good: "Rätt, du körde på huvudled så sidobilen fick vänta.",
          npcs: [{ from: "right", to: "straight", prio: false }] },
        { type: "road", len: 160, signs: [{ s: 25, code: "B5" }],
          say: [[22, "Skylten med ett svart streck betyder att huvudleden upphör!"],
                [75, "Redan i nästa oskyltade korsning gäller högerregeln igen. Vi ska rakt fram — släpp fram från höger."]] },
        { type: "junction", ctrl: "hoger", want: 0, good: "Superbra! Du såg att huvudleden upphörde och bytte direkt till högerregeln.",
          npcs: [{ from: "right", to: "straight" }] },
        { type: "road", len: 130, limit: 7, signs: [{ s: 8, code: "E9" }, { s: 112, code: "E10" }],
          say: [[6, "Nu är vi i ett gångfartsområde. Kör i gångfart. När vi kör ut ur området gäller utfartsregeln."],
                [65, "Vid utfart har du väjningsplikt mot trafik från både vänster och höger, även utan väjningspliktsskylt. Vi ska svänga höger."]] },
        { type: "junction", ctrl: "vaj", utfart: true, want: 1, good: "Helt rätt! Vid utfart väjer man åt båda hållen.",
          npcs: [{ from: "left", to: "straight", eta: 1.1 }, { from: "right", to: "straight", eta: 1.7 }] },
        { type: "road", len: 150, limit: 50, signs: [{ s: 8, speed: 50 }],
          say: [[10, "Här kommer en vanlig korsning med väjningsplikt. Trekanten med spetsen nedåt och hajtänderna betyder att du väjer för båda sidor. Vi svänger höger."]] },
        { type: "junction", ctrl: "vaj", want: 1, good: "Snyggt! Tydlig väjningsplikt.",
          npcs: [{ from: "left", to: "straight", eta: 1.1 }] },
        { type: "road", len: 150,
          say: [[12, "Sista korsningen: inga skyltar, bara ett enkelt villaområde. Vad gäller? Högerregeln! Släpp fram från höger och kör rakt fram."]] },
        { type: "junction", ctrl: "hoger", want: 0, good: "Klockrent! Du har bra koll på högerregeln nu.",
          npcs: [{ from: "right", to: "straight" }, { from: "left", to: "straight", prio: false }] },
        { type: "road", len: 130, finish: true, say: [[10, "Grymt jobbat med högerregeln! Stanna här vid kanten."]] }
      ] },
    { id: "land", icon: "🌲", name: "Landsväg", what: "Hastighet, avstånd, älg, omkörning och väjningsplikt",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 100, signs: [{ s: 8, speed: 50 }, { s: 92, code: "E6" }],
          say: [[0, "Nu kör vi ut på landsvägen. Håll 50 tills vi lämnar tätorten."]] },
        { type: "road", env: "land", limit: 80, len: 320, signs: [{ s: 6, speed: 80 }], ahead: [{ s: 150, v: 78, ttl: 320 }], oncoming: [20, 170],
          say: [[8, "Här gäller 80. Ligger du bakom någon, håll minst tre sekunders avstånd."]] },
        { type: "road", len: 300, signs: [{ s: 20, code: "A19" }], moose: { s: 220 }, oncoming: [60],
          say: [[22, "Varning för djur. En älg kan springa ut, så var redo att bromsa."]] },
        { type: "road", len: 260, signs: [{ s: 20, code: "A18" }], ahead: [{ s: 140, v: 7, kind: "horse", ttl: 250 }], oncoming: [30],
          say: [[22, "Varning för ridande. Sakta in och kör förbi hästen lugnt och med stort avstånd, den kan bli rädd."]] },
        { type: "road", len: 340, lanes: [0, -3.5], solid: [[270, 340]], ahead: [{ s: 70, v: 25, kind: "tractor", ttl: 330 }], oncoming: [10, 120],
          say: [[5, "Traktorn kör sakta. Kör om när det är fritt framåt: blinka vänster, kör förbi och blinka höger tillbaka. Aldrig över heldragen linje."]] },
        { type: "road", len: 170, limit: 70, signs: [{ s: 6, speed: 70 }],
          say: [[10, "Snart svänger vi vänster ut på en större väg. Vi har väjningsplikt: skylten och hajtänderna visar det."]] },
        { type: "junction", ctrl: "vaj", fwd: false, want: -1, good: "Bra, du väntade ut en lucka.",
          npcs: [{ from: "left", to: "straight" }, { from: "right", to: "straight", eta: 1.5 }] },
        { type: "road", len: 180, limit: 80, finish: true, signs: [{ s: 20, speed: 80 }], say: [[15, "Bra körning på landsvägen! Sakta in och stanna här framme."]] }
      ] },
    { id: "rondell", icon: "🔄", name: "Cirkulationsplatser", what: "Väjningsplikt vid infart, välja avfart och blinka ut",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 140, signs: [{ s: 8, speed: 50 }],
          say: [[2, "Nu övar vi cirkulationsplatser. Bilar som redan kör runt har företräde, för du har väjningsplikt när du kör in."],
                [70, "Vi ska rakt fram, det är andra avfarten. Blinka höger när du har passerat första avfarten."]] },
        { type: "round", want: 2, good: "Snyggt! Rätt avfart och du blinkade ut.", npcs: [{ from: "left", to: "right" }] },
        { type: "road", len: 160, say: [[10, "I nästa cirkulationsplats ska vi vänster. Det är tredje avfarten."]] },
        { type: "round", want: 3, good: "Bra! Tredje avfarten.", npcs: [{ from: "left", to: "right", eta: 1.3 }, { from: "fwd", to: "back", eta: 0.8 }] },
        { type: "road", len: 140, finish: true, say: [[10, "Bra jobbat! Stanna här vid kanten."]] }
      ] },
    { id: "motorvag", icon: "🛣️", name: "Motorväg", what: "Påfart, omkörning, kö och avfart", start: { s: 8, v: 50, d: 3.5 },
      steps: [
        { type: "mv", env: "mv", limit: 110, len: 330, acc: 230, signs: [{ s: 4, code: "E1" }, { s: 140, speed: 110 }],
          ahead: [{ s: -60, v: 92 }, { s: 20, v: 92 }, { s: 95, v: 92 }, { s: 175, v: 92 }, { s: 255, v: 92 }],
          say: [[0, "Vi kör ut på motorvägen. Gasa i accelerationsfältet upp till trafikens fart, blinka vänster och glid in i en lucka."]] },
        { type: "mv", len: 650, ahead: [{ s: 260, v: 80, kind: "truck" }], behind: [{ at: 120, d: -3.5, v: 125 }, { at: 380, d: -3.5, v: 125 }],
          say: [[10, "Håll dig i högra körfältet. Lastbilen framför kör långsamt. Kör om i vänster körfält och blinka höger tillbaka när du är förbi."]] },
        { type: "mv", len: 560, signs: [{ s: 60, code: "A34" }],
          ahead: [{ s: 230, v: 100, queue: [330, 200] }, { s: 300, v: 100, queue: [330, 200] }, { s: 360, v: 100, queue: [330, 200] }, { s: 320, d: -3.5, v: 105, queue: [330, 200] }],
          say: [[62, "Varning för kö! Släpp gasen och bromsa i god tid."]] },
        { type: "mv", len: 420, dec: [220, 410],
          say: [[20, "Vi tar nästa avfart. Byt till högra körfältet, och blinka höger in i avfartens körfält. Sakta in först där."]] }
      ] },
    { id: "special", icon: "🚂", name: "Järnväg, utryckning och skola", what: "Bommar, ambulans, huvudled, barn och buss",
      steps: [
        { type: "road", env: "land", limit: 70, len: 270, signs: [{ s: 6, speed: 70 }, { s: 25, code: "A35" }, { s: 228, code: "A39" }], rail: { s: 240 },
          say: [[6, "Här gäller 70. Det kommer en järnvägskorsning med bommar. Blinkar de röda ljusen ska du stanna före bommen."]] },
        { type: "road", len: 320, behind: [{ at: 30, kind: "amb", v: 105, back: 160 }], oncoming: [200] },
        { type: "road", len: 160, signs: [{ s: 10, code: "B4" }],
          say: [[12, "Nu kör vi på huvudled, skylten visar det. Bilen från höger har väjningsplikt, men håll ändå ett öga på den. Vi kör rakt fram."]] },
        { type: "junction", ctrl: "huvud", want: 0, good: "Bra, rakt fram på huvudleden.", npcs: [{ from: "right", to: "straight", prio: false }] },
        { type: "road", env: "stad", limit: 30, len: 230, parking: true, parked: [70, 82, 94, 130, 142, 168],
          signs: [{ s: 4, code: "E5" }, { s: 8, speed: 30 }, { s: 40, code: "A15" }], child: { s: 150 },
          bumps: [210],
          say: [[6, "Vi kommer in i tätorten. Här ligger en skola, så det är 30. Var beredd på barn mellan bilarna."]] },
        { type: "road", limit: 40, len: 220, signs: [{ s: 6, speed: 40 }, { s: 100, code: "E22" }], bus: { s: 110 },
          say: [[8, "Bussen vid hållplatsen kommer att blinka för att köra ut. Här är det högst 50, så då ska du släppa ut den."]] },
        { type: "road", len: 120, finish: true, say: [[10, "Stanna här vid kanten. Bra jobbat!"]] }
      ] },
    { id: "vinter", icon: "❄️", name: "Vinterkörning", what: "Snö, halka, längre bromssträcka och cyklist", weather: "snow",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 160, signs: [{ s: 8, speed: 50 }], ahead: [{ s: 70, v: 16, kind: "bike", color: "#2e86ab", ttl: 150 }],
          say: [[0, "Det har snöat och vägen är hal. Bromssträckan blir mycket längre, så kör mjukt och håll avstånd."],
                [30, "Cyklist framför. Kör om först när det är fritt, med ordentligt avstånd i sidled. Blinka vänster för att gå ut."]] },
        { type: "road", len: 140, zebra: { s: 80, peds: [{ side: "left" }, { side: "right", dist: 40 }] }, signs: [{ s: 78, code: "B3" }],
          say: [[10, "Övergångsställe. På halt väglag måste du börja bromsa mycket tidigare."]] },
        { type: "road", env: "land", limit: 70, len: 330, signs: [{ s: 4, code: "E6" }, { s: 10, speed: 70 }, { s: 60, code: "A10" }],
          ahead: [{ s: 120, v: 60, brakeAt: 230 }], oncoming: [40, 200],
          say: [[12, "Här gäller 70, men på snö är det klokt att köra saktare. Varning för slirig väg."],
                [80, "Bilen framför kan bromsa plötsligt. Håll minst sex sekunders avstånd på halt väglag."]] },
        { type: "road", len: 160, signs: [{ s: 20, code: "A30" }],
          say: [[10, "Cirkulationsplats. Vi ska rakt fram, andra avfarten. Sakta in i god tid."]] },
        { type: "round", want: 2, good: "Bra, mjukt och lugnt.", npcs: [{ from: "left", to: "right" }] },
        { type: "road", len: 150, finish: true, say: [[10, "Bra vinterkörning! Bromsa försiktigt och stanna här."]] }
      ] },
    { id: "skyltar", icon: "🪧", name: "Skyltar i stan", what: "Påbjuden körriktning, infart förbjuden, huvudled upphör, gångfart och parkering",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 150, signs: [{ s: 8, speed: 50 }, { s: 120, code: "D1" }],
          say: [[0, "Nu övar vi vägmärken. Titta efter skyltarna och följ dem."],
                [70, "Vad visar den blå skylten med pilen? Följ den i korsningen."]] },
        { type: "junction", ctrl: "hoger", want: -1, mustGo: -1, routeMsg: "Skylten visade att du måste svänga vänster.", good: "Rätt! Den blå runda skylten är ett påbud: du måste köra dit pilen visar.",
          npcs: [{ from: "right", to: "straight", eta: 1.5 }] },
        { type: "road", len: 160, signs: [{ s: 10, speed: 40 }],
          say: [[10, "Nu ska vi till höger i korsningen. Men kolla vad som står vid gatan till höger."]] },
        { type: "junction", ctrl: "hoger", want: 0, noEntry: ["right"], armSigns: [{ arm: "right", code: "C1" }],
          routeMsg: "Vi fick inte köra in till höger, så rakt fram var rätt.", good: "Bra! Där var det infart förbjuden, så vi fortsatte rakt fram.",
          npcs: [{ from: "left", to: "straight", prio: false }] },
        { type: "road", len: 170, signs: [{ s: 10, code: "B4" }, { s: 120, code: "B5" }],
          say: [[12, "Nu kör vi på huvudled."], [118, "Huvudleden upphör här. Vad gäller då i nästa korsning utan skyltar?"],
                [150, "Efter korsningen börjar ett gångfartsområde, så sakta in."]] },
        { type: "junction", ctrl: "hoger", want: 0, good: "Rätt, högerregeln! Huvudleden hade upphört.", npcs: [{ from: "right", to: "straight" }] },
        { type: "road", len: 200, limit: 7, signs: [{ s: 6, code: "E9" }, { s: 192, code: "E10" }], street: 5,
          say: [[4, "Gångfartsområde! Här kör du i gångfart, ungefär 7 km/h, och gående har företräde."]] },
        { type: "road", len: 220, limit: 50, parking: true, signs: [{ s: 6, speed: 50 }, { s: 60, code: "C39" }, { s: 140, code: "E19" }],
          park: { noStop: [60, 130], zone: [140, 205] },
          say: [[10, "Nu ska du parkera till höger. Stanna inte där det är förbud, utan där skylten P står."]] }
      ] },
    { id: "vagarbete", icon: "🚧", name: "Vägarbete och omkörningsförbud", what: "Omkörningsförbud, vägarbete, väjningsplikt mot mötande och tillfälliga hastigheter",
      steps: [
        { type: "road", env: "land", limit: 80, len: 330, signs: [{ s: 6, speed: 80 }, { s: 30, code: "C27" }, { s: 230, code: "C28" }],
          lanes: [0, -3.5], noOvertake: [30, 230], ahead: [{ s: 90, v: 30, kind: "tractor", ttl: 320 }], oncoming: [120],
          say: [[8, "Omkörningsförbud börjar vid skylten med de två bilarna. Kör inte om traktorn förrän förbudet slutar."],
                [232, "Nu är förbudet slut. Kör om om det är fritt, annars stannar vi bakom."]] },
        { type: "road", len: 330, lanes: [0, -3.5], signs: [{ s: 10, code: "A20" }, { s: 40, speed: 50 }, { s: 96, code: "B6" }, { s: 100, code: "A5" }, { s: 250, code: "A21" }, { s: 256, speed: 70 }],
          works: { s: 110, len: 60 }, oncoming: [30],
          say: [[10, "Varning för vägarbete. Tillfälligt 50 km/h."],
                [80, "Vägarbetet stänger vårt körfält. Skylten med den röda pilen betyder att vi har väjningsplikt mot mötande. Vänta, kör sedan förbi på vänster sida och tillbaka."]] },
        { type: "road", len: 150, limit: 70, finish: true, say: [[10, "Bra kört genom vägarbetet! Stanna här vid kanten."]] }
      ] },
    { id: "polis", icon: "👮", name: "Polis och oväntade händelser", what: "Fartkamera, poliskontroll, olycka, bil på vägrenen och fotgängare utan övergångsställe",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 230, signs: [{ s: 8, speed: 50 }, { s: 40, code: "E24" }], camera: { s: 160 }, jaywalk: { s: 100 },
          say: [[0, "Nu kör vi en tur där det kan hända saker. Var uppmärksam hela tiden!"],
                [42, "Den blå skylten med kameran betyder automatisk trafikövervakning. Håll hastigheten."]] },
        { type: "road", env: "land", limit: 70, len: 320, signs: [{ s: 4, code: "E6" }, { s: 10, speed: 70 }], police: { s: 220 },
          say: [[120, "Där framme står en polis med uppsträckt arm. Det är ett stopptecken: stanna vid polisen."]] },
        { type: "road", len: 340, lanes: [0, -3.5], accident: { s: 210, len: 22 }, props: [{ s: 150, u: 1.0, kind: "triangle" }], oncoming: [40],
          say: [[100, "Varningsblinkers och varningstriangel! Det har hänt en olycka. Sakta in och var beredd att stanna."],
                [175, "Bilarna står i vårt körfält. Låt mötande passera först, kör sedan förbi lugnt på vänster sida."]] },
        { type: "road", len: 260, breakdown: { s: 170 }, props: [{ s: 120, u: 2.6, kind: "triangle" }],
          say: [[70, "En bil har fått motorstopp på vägrenen. Sakta in och ge den gott om plats."]] },
        { type: "road", len: 150, finish: true, say: [[10, "Det var en händelserik tur! Stanna här vid kanten."]] }
      ] },
    { id: "filbyte", icon: "👀", name: "Filbyte och döda vinkeln", what: "Speglar, blinker och att hitta en säker lucka vid filbyte", start: { s: 8, v: 50, d: 3.5 },
      steps: [
        { type: "mv", env: "mv", limit: 110, len: 330, acc: 230, signs: [{ s: 4, code: "E1" }, { s: 140, speed: 110 }],
          ahead: [{ s: -40, v: 95 }, { s: 60, v: 95 }, { s: 150, v: 95 }, { s: 240, v: 95 }],
          say: [[0, "Före varje filbyte: kolla i backspegeln och sidospegeln, blinka och se till att det finns en bra lucka."],
                [110, "Blinka vänster när det är fritt och glid lugnt in i en lucka."]] },
        { type: "mv", len: 620, ahead: [{ s: 240, v: 78, kind: "truck" }], behind: [{ at: 90, d: -3.5, v: 120, back: 60 }, { at: 200, d: -3.5, v: 118, back: 40 }],
          say: [[10, "Lastbilen framför kör långsamt. Håll koll på trafiken i vänsterfilen och döda vinkeln innan du blinkar och kör ut."],
                [430, "När du är förbi med god marginal: blinka höger och kör tillbaka till höger körfält."]] },
        { type: "mv", len: 420, dec: [220, 410],
          say: [[20, "Nu tar vi avfarten. Blinka höger och byt till högra körfältet."]] }
      ] },
    { id: "natt", icon: "🌙", name: "Mörkerkörning", what: "Halvljus och helljus, blända av för mötande, fotgängare utan reflex", weather: "night",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 180, signs: [{ s: 8, speed: 50 }],
          say: [[0, "Nu kör vi i mörker. I stan räcker halvljuset, gatlyktorna lyser upp."],
                [80, "Utanför stan kan du slå på helljuset " + (touchUI ? "med den gula knappen" : "med H") + ". Men blända av när du möter någon."]] },
        { type: "road", env: "land", limit: 70, len: 420, signs: [{ s: 4, code: "E6" }, { s: 10, speed: 70 }], oncoming: [60, 230],
          say: [[14, "Nu är vi ute på landsvägen. Använd helljus när det är fritt."]] },
        { type: "road", len: 360, darkWalker: { s: 180 }, oncoming: [250],
          say: [[60, "Håll utkik efter fotgängare. Utan reflex syns de först på några tiotal meter med halvljus."]] },
        { type: "road", len: 320, signs: [{ s: 20, code: "A19" }], moose: { s: 230 },
          say: [[22, "Varning för djur. Djurens ögon kan lysa i strålkastarna, sakta in om du ser något."]] },
        { type: "road", len: 160, finish: true, say: [[10, "Bra mörkerkörning! Stanna här vid kanten."]] }
      ] },
    { id: "cykel", icon: "🚲", name: "Cyklister och spårvagn", what: "Köra om cyklist, cykelöverfart och spårvagn som har företräde",
      steps: [
        { type: "road", env: "stad", limit: 50, len: 200, signs: [{ s: 8, speed: 50 }], ahead: [{ s: 60, v: 17, kind: "bike", ttl: 190 }], oncoming: [30],
          say: [[0, "Nu övar vi med cyklister och spårvagn."], [20, "Cyklist framför. Kör om först när det är fritt, och håll ordentligt avstånd i sidled."]] },
        { type: "road", len: 180, zebra: { s: 100, bike: true, peds: [{ side: "right", dist: 34 }] }, signs: [{ s: 98, code: "B8" }],
          say: [[30, "Blå skylt med en cykel: cykelöverfart. Där ska du släppa fram cyklister som är på väg ut."]] },
        { type: "road", len: 230, tram: { s: 140 }, signs: [{ s: 60, code: "A37" }],
          say: [[62, "Varning för korsning med spårväg. Spårvagnen har nästan alltid företräde."]] },
        { type: "road", len: 170, zebra: { s: 90, bike: true, peds: [{ side: "left", dist: 36 }, { side: "right" }] }, signs: [{ s: 88, code: "B8" }],
          say: [[20, "En cykelöverfart till. Titta åt båda hållen."]] },
        { type: "road", len: 140, finish: true, say: [[10, "Bra kört bland cyklister och spårvagnar! Stanna här."]] }
      ] },
    { id: "regn", icon: "🌧️", name: "Regn och dimma", what: "Längre bromssträcka, vattenplaning och dålig sikt", weather: "rain",
      steps: [
        { type: "road", env: "land", limit: 80, len: 360, signs: [{ s: 6, speed: 80 }], puddles: [200], ahead: [{ s: 120, v: 65, brakeAt: 300 }], oncoming: [60],
          say: [[0, "Det regnar. Vägen är våt, så bromssträckan blir längre. Öka avståndet till bilen framför."],
                [150, "Det står vatten på vägen. Kör du för fort kan bilen börja flyta: vattenplaning."]] },
        { type: "road", len: 380, fog: true, ahead: [{ s: 220, v: 25, kind: "tractor", ttl: 370 }], lanes: [0, -3.5], oncoming: [120],
          say: [[5, "Nu kommer dimma. Sikten är kort, så sänk farten så att du kan stanna på den sträcka du ser."],
                [150, "Kör inte om i dimma, du ser inte om något kommer emot."]] },
        { type: "road", len: 160, finish: true, say: [[10, "Bra i regn och dimma! Stanna här vid kanten."]] }
      ] },
    { id: "halka", icon: "🧊", name: "Halkbanan", what: "Som riskutbildningen: undanmanöver och bromsning på halt underlag", weather: "ice", grip: 0.22,
      steps: [
        { type: "road", env: "land", limit: 50, len: 300, signs: [{ s: 6, speed: 50 }], popup: { s: 200 },
          say: [[0, "Välkommen till halkbanan. Underlaget är jättehalt. Kör upp i ungefär 40 km/h."],
                [80, "Snart dyker det upp ett hinder. Bromsa och styr runt det, eller stanna före."]] },
        { type: "road", len: 260, brakeTest: { s: 160 },
          say: [[20, "Nu bromsövning. Kör upp i 40 km/h igen och tryck bromsen i botten när jag säger till."]] },
        { type: "road", len: 260, popup: { s: 170 },
          say: [[30, "En gång till: hinder framåt. Titta dit du vill styra, inte på hindret."]] },
        { type: "road", len: 140, finish: true, say: [[10, "Bra kört på halkbanan! Nu vet du hur lång bromssträckan blir på is."]] }
      ] },
    { id: "parkering", icon: "🅿️", name: "Parkering och backning", what: "Fickparkera mellan två bilar med backen", manual: true, reverse: true,
      steps: [
        { type: "road", env: "stad", limit: 30, len: 120, signs: [{ s: 8, speed: 30 }],
          say: [[0, "Nu ska vi fickparkera. Du styr själv. Backa gör du så här: stå still, tryck pil ned igen och håll kvar, så läggs backen i. Pil upp bromsar och tar dig framåt igen. R eller R-knappen fungerar också."],
                [60, "Kör fram och stanna bredvid bilen som står framför luckan till höger."]] },
        { type: "road", len: 200, parking: true, parked: [40, 50.5, 61, 75, 85.5], pocket: [61, 75],
          say: [[50, "Luckan är mellan den tredje och fjärde bilen. Stanna när din bil är i höjd med den fjärde bilen, lägg i backen och vrid åt höger. När bilen står snett in, vrid åt vänster och räta upp."]] }
      ] },
    { id: "dag", icon: "📅", name: "Dagens körning", what: "En kort runda, samma hela dagen", daily: true,
      make: function () { return makeFree(false, rng(dayNumber()), true, true); }, steps: [] },
    { id: "prov", icon: "🎓", name: "Uppkörning", what: "Ett körprov med inspektör: en lång runda där allt bedöms tyst, och resultatet kommer efteråt", exam: true,
      make: function () { return makeFree(true); }, steps: [] },
    { id: "provReal", icon: "🎓", name: "Uppkörning på riktiga gator", what: "Körprov med inspektör i Eskilstuna eller Skogstorp", exam: true, real: true,
      make: function () { return window.RIKTIG.steps(realArea, { jh: JH, rbArm: RB.arm, dest: realDest, at: realAt, exam: true }); }, steps: [] },
    { id: "fri", icon: "🎲", name: "Fri körning", what: "En ny slumpad runda varje gång, som ett uppkörningsprov", make: makeFree, steps: [] }
  ];

  // Hooks for automated checks.
  window.SPEL = { lessons: LESSONS, start: startLesson, state: function () { return G; }, keys: keys, setBlink: setBlink,
    run: function (dt, n) { for (var i = 0; i < n && G && !G.over; i++) update(dt); },
    draw: function () { draw(); },
    api: { paint: paintGround, npcPose: npcPose, lightFor: lightFor, toG: toG, rot: rot, signImg: signImg, angDiff: angDiff,
      barrierDown: barrierDown, hAt: hAt, slopeAt: slopeAt, onStreet: onStreet, mapArea: mapArea, roadWidth: mapRoadWidth, walkWidth: mapWalk, housesNear: mapHousesNear, treesNear: mapTreesNear, parkedNear: mapParkedNear, busStopsNear: mapBusStopsNear, roundPath: function (pc, k) { var ex = pc.exitAt[k - 1]; return polyG(pc.C, roundLocal(270, ex.th, ex.a, 0, 30, pc.g)); }, turnPath: function (pc, dir) { return polyG(pc.C, myPath(pc, dir, pc.st.jx ? pickArm(pc, dir) : -1)); }, JH: JH, HW: HW, RB: RB, COL: COL } };

  buildMenu();
  show("menu");
  requestAnimationFrame(frame);
})();
