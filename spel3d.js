// Övningskörning in 3D, seen from the driver's seat. Low poly, built with three.js.
// The game itself (course, traffic, rules, instructor) is spel.js; this only draws it.
// World (x, y) in spel.js is (x, z) here with y up, so a heading a looks along
// (sin a, 0, -cos a), and an object turned to heading a has rotation.y = -a.
// The roads are not rebuilt in 3D: spel.js paints them seen from above into a
// canvas that lies on the ground as a texture around the car.
"use strict";
(function () {
  if (!window.THREE) return;
  var T = window.THREE;
  var GROUND_PX = 2048, GROUND_M = 190, AHEAD = 25;   // ground texture size and how far ahead its centre sits
  var renderer = null, scene, camera, cockpit, wheel, grass, ground, groundCv, groundTex, gctx, canvas;
  var groundAt = null, lastG = null, lastCourse = null, lastPieces = 0, objs = [], npcMeshes = {}, signMeshes = [], lightSets = [];
  var camA = 0, wheelA = 0, prevA = null, failed = false, mirrorTick = 0, fastGfx = false, lastFastGfx = null;
  // Looking around: the rig is the car's seat, the camera the driver's head turned by dragging the mouse.
  var rig, lookY = 0, lookP = 0, dragging = null, lookKey = 0, lookHeld = 0, NECK = 0.09, lastLook = { "-1": -99, "1": -99 };
  var mats = {}, geos = {};
  // Hills: every world material lifts its vertices by the ground's height under them, read from a height map
  // over the real area (hU.hOn 0 elsewhere), so the painted road, houses, trees and cars all follow the
  // hills without being placed again. Cockpit materials set userData.noHill so the interior pitches rigidly
  // with the car instead of shearing, and ground/grass set userData.terrainShade for real hill lighting.
  var hU = { hMap: { value: new T.DataTexture(new Float32Array(4), 2, 2, T.RedFormat, T.FloatType) }, hBox: { value: new T.Vector4(0, 0, 1, 2) }, hOn: { value: 0 } }, hFor = null, hgFor = null;
  T.Material.prototype.customProgramCacheKey = function () {
    return this.userData && this.userData.noHill ? "noHill" : this.userData && this.userData.terrainShade ? "terrain" : "hill";
  };
  T.Material.prototype.onBeforeCompile = function (sh) {
    if (this.userData && this.userData.noHill) return;
    sh.uniforms.hMap = hU.hMap; sh.uniforms.hBox = hU.hBox; sh.uniforms.hOn = hU.hOn;
    sh.vertexShader = "uniform sampler2D hMap;\nuniform vec4 hBox;\nuniform float hOn;\n" + sh.vertexShader;
    if (this.userData && this.userData.terrainShade) {
      sh.vertexShader = sh.vertexShader.replace("#include <defaultnormal_vertex>", [
        "#include <defaultnormal_vertex>",
        "if (hOn > 0.5) {",
        "  vec4 hWn = modelMatrix * vec4( position, 1.0 );",
        "  vec2 hgn = clamp((hWn.xz - hBox.xy) / hBox.z, vec2(0.0), vec2(hBox.w - 1.001));",
        "  vec2 hcn = floor(hgn) + 0.5;",
        "  float hn00 = texture2D(hMap, hcn / hBox.w).r, hn10 = texture2D(hMap, (hcn + vec2(1.0, 0.0)) / hBox.w).r;",
        "  float hn01 = texture2D(hMap, (hcn + vec2(0.0, 1.0)) / hBox.w).r;",
        "  vec3 tN = normalize(vec3(-(hn10 - hn00) * 1.4, hBox.z, -(hn01 - hn00) * 1.4));",
        "  transformedNormal = normalize(mat3(viewMatrix) * tN);",
        "}"].join("\n"));
    }
    sh.vertexShader = sh.vertexShader.replace("#include <project_vertex>", [
      "vec4 mvPosition = vec4( transformed, 1.0 );",
      "#ifdef USE_INSTANCING", "mvPosition = instanceMatrix * mvPosition;", "#endif",
      "vec4 hW = modelMatrix * mvPosition;",
      "if (hOn > 0.5) {",
      "  vec2 hg = clamp((hW.xz - hBox.xy) / hBox.z, vec2(0.0), vec2(hBox.w - 1.001));",
      "  vec2 hf = fract(hg), hc = floor(hg) + 0.5;",
      "  float h00 = texture2D(hMap, hc / hBox.w).r, h10 = texture2D(hMap, (hc + vec2(1.0, 0.0)) / hBox.w).r;",
      "  float h01 = texture2D(hMap, (hc + vec2(0.0, 1.0)) / hBox.w).r, h11 = texture2D(hMap, (hc + vec2(1.0, 1.0)) / hBox.w).r;",
      "  hW.y += mix(mix(h00, h10, hf.x), mix(h01, h11, hf.x), hf.y);",
      "}",
      "mvPosition = viewMatrix * hW;",
      "gl_Position = projectionMatrix * mvPosition;"].join("\n"));
  };
  function setHills(A) {
    hFor = A; hgFor = A && A.hg;
    var g = A && A.hg;
    hU.hOn.value = g ? 1 : 0;
    if (!g) return;
    var tex = new T.DataTexture(g.h, g.n, g.n, T.RedFormat, T.FloatType);
    tex.magFilter = tex.minFilter = T.NearestFilter; tex.needsUpdate = true;
    if (hU.hMap.value) hU.hMap.value.dispose();
    hU.hMap.value = tex; hU.hBox.value.set(g.x0, g.y0, g.step, g.n);
    if (scene) scene.traverse(noCull);
  }
  function isFastGfx(G) {
    var g = (G && G.gfx) || "auto";
    return g === "fast" || (g === "auto" && ((window.matchMedia && window.matchMedia("(pointer: coarse)").matches) || window.innerWidth <= 560));
  }
  function markNoCull(o) { if (o && hU.hOn.value) o.traverse(noCull); return o; }

  function keep(x) { x.userData.keep = true; return x; }
  function mat(color, basic) {
    var key = color + (basic ? "b" : "");
    if (!mats[key]) mats[key] = keep(basic ? new T.MeshBasicMaterial({ color: color }) : new T.MeshLambertMaterial({ color: color, flatShading: true }));
    return mats[key];
  }
  function box(w, h, d) { var k = "b" + w + "," + h + "," + d; return geos[k] || (geos[k] = keep(new T.BoxGeometry(w, h, d))); }
  function mesh(g, m, x, y, z) { var o = new T.Mesh(g, m); o.position.set(x || 0, y || 0, z || 0); return o; }

  function init() {
    try {
      canvas = document.createElement("canvas"); canvas.id = "cv3";
      var game = document.getElementById("game");
      game.insertBefore(canvas, document.getElementById("flash"));
      renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      if (T.ACESFilmicToneMapping) { renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.06; }
    } catch (e) { failed = true; if (canvas) canvas.remove(); return; }
    scene = new T.Scene();
    var sky = 0xc4dbec;
    scene.background = new T.Color(sky);
    scene.fog = new T.Fog(sky, 55, 135);
    camera = new T.PerspectiveCamera(70, 1, 0.05, 500);
    camera.rotation.order = "YXZ";
    rig = new T.Group(); rig.rotation.order = "YXZ"; scene.add(rig); rig.add(camera);
    hemi = new T.HemisphereLight(0xe4efff, 0x567440, 0.95); scene.add(hemi);
    sun = new T.DirectionalLight(0xfff1d2, 0.95); sun.position.set(55, 72, 30); scene.add(sun);
    // Headlights: a spot from the front of the car, longer with full beam.
    beam = new T.SpotLight(0xfff2d6, 0, 70, 0.5, 0.55, 1.1); beam.position.set(0.36, -0.8, -3.5);
    beam.target.position.set(0.36, -1.2, -25); rig.add(beam); rig.add(beam.target);
    buildSkyline();
    var grassMat = keep(new T.MeshLambertMaterial({ color: 0x5e8242 })); grassMat.userData.terrainShade = true;
    grass = mesh(new T.PlaneGeometry(3000, 3000, 200, 200), grassMat, 0, -0.45, 0);   // well below the road: the mirrors' depth is coarse
    grass.rotation.x = -Math.PI / 2; scene.add(grass);
    groundCv = document.createElement("canvas"); groundCv.width = groundCv.height = GROUND_PX;
    gctx = groundCv.getContext("2d");
    groundTex = new T.CanvasTexture(groundCv);
    groundTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (T.SRGBColorSpace) groundTex.colorSpace = T.SRGBColorSpace;
    var groundMat = keep(new T.MeshLambertMaterial({ map: groundTex })); groundMat.userData.terrainShade = true;
    ground = mesh(new T.PlaneGeometry(GROUND_M, GROUND_M, 95, 95), groundMat, 0, 0, 0);
    ground.rotation.x = -Math.PI / 2; scene.add(ground);
    buildCockpit();
    buildOwnCar();
    window.addEventListener("resize", resize);
    resize();
    mouseLook();
    markNoCull(scene);
  }
  // Hold a mouse button on the 3D view and drag to look around; the view turns back ahead on release.
  // Mouse only: on a phone the screen is the pedals and blinkers.
  function mouseLook() {
    canvas.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse") return;
      dragging = { x: e.clientX, y: e.clientY, ly: lookY, lp: lookP };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not needed */ }
      canvas.style.cursor = "grabbing"; e.preventDefault();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      lookY = Math.max(-2.4, Math.min(2.4, dragging.ly + (e.clientX - dragging.x) * 0.005));
      lookP = Math.max(-0.5, Math.min(0.45, dragging.lp - (e.clientY - dragging.y) * 0.004));
    });
    function stop() { dragging = null; canvas.style.cursor = "grab"; }
    canvas.addEventListener("pointerup", stop); canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    // Z and X held: a glance left or right, held longer a look over the shoulder (the blind spot).
    function lookDir(e) { var k = e.key; return k === "z" || k === "Z" ? -1 : k === "x" || k === "X" ? 1 : 0; }
    document.addEventListener("keydown", function (e) {
      var tag = e.target && e.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      var gEl = document.getElementById("game"), pEl = document.getElementById("paused"), rEl = document.getElementById("result");
      if (!gEl || gEl.hidden || (pEl && !pEl.hidden) || (rEl && !rEl.hidden)) return;
      var d = lookDir(e); if (!d) return;
      if (lookKey !== d) { lookKey = d; lookHeld = 0; }
      e.preventDefault();
    });
    document.addEventListener("keyup", function (e) { if (lookDir(e) === lookKey) lookKey = 0; });
    window.addEventListener("blur", function () { lookKey = 0; dragging = null; });
    if (!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches)) canvas.style.cursor = "grab";
  }

  // The inside of the red car, built to a real car's proportions around the driver's eye at (0, 0, 0),
  // forward is -z. Interior materials carry noHill so the whole cabin stays rigid and pitches naturally
  // with hills, braking and turns.
  var clusterCv, clusterTex, clusterKey = "", infoCv, infoTex, infoKey = "", mirrors = [], stalk, wiperStalk, wipers = [], gearLights = {}, ownCar;
  var infoScr = null, revScr = null, revOvScr = null, revRT = null, revCam = null, revOvCv = null, revOvTex = null, revOvKey = "", hudScene = null, hudCam = null;
  var carPitch = 0, carRoll = 0, prevV3 = 0, wiperPh = 0, leatherTex = null;
  function inMat(m) { m.userData.noHill = true; m.userData.keep = true; return m; }
  function cSoft(c, e) { return inMat(new T.MeshLambertMaterial({ color: c, emissive: e || 0 })); }
  function soft(c, e) { return new T.MeshLambertMaterial({ color: c, emissive: e || 0 }); }
  function gloss(c, spec, sh, e) { return inMat(new T.MeshPhongMaterial({ color: c, specular: spec || 0x444850, shininess: sh || 45, emissive: e || 0 })); }
  function makeLeatherTex() {
    if (leatherTex) return leatherTex;
    var cv = document.createElement("canvas"); cv.width = cv.height = 128;
    var x = cv.getContext("2d");
    x.fillStyle = "#1c1f24"; x.fillRect(0, 0, 128, 128);
    for (var i = 0; i < 900; i++) {
      var v = 22 + ((i * 73) % 16);
      x.fillStyle = "rgb(" + v + "," + (v + 2) + "," + (v + 4) + ")";
      x.fillRect((i * 37) % 128, (i * 53) % 128, 2, 2);
    }
    leatherTex = new T.CanvasTexture(cv);
    leatherTex.wrapS = leatherTex.wrapT = T.RepeatWrapping; leatherTex.repeat.set(6, 6);
    if (T.SRGBColorSpace) leatherTex.colorSpace = T.SRGBColorSpace;
    return leatherTex;
  }
  function buildCockpit() {
    cockpit = new T.Group(); rig.add(cockpit);
    var trim = cSoft(0x2c3036), door = cSoft(0x3a3f46), metal = gloss(0xb4bbc3, 0x88909a, 85, 0x1d2024);
    // Smooth sculpted glossy red bonnet with gentle centre contour and black wiper cowl.
    var redPaint = gloss(0xdc322c, 0xffc8c0, 95, 0x160404);
    cockpit.add(mesh(box(1.80, 0.09, 1.92), redPaint, 0.35, -0.595, -2.18));
    var dome = mesh(box(1.12, 0.024, 1.76), redPaint, 0.35, -0.548, -2.16); dome.rotation.x = 0.018; cockpit.add(dome);
    cockpit.add(mesh(box(1.82, 0.06, 0.24), cSoft(0x181a1e), 0.35, -0.55, -1.22));   // cowl vent below windscreen
    // Working windscreen wipers resting cleanly along the cowl; they sweep in rain and snow.
    wipers = [-0.14, 0.52].map(function (px, idx) {
      var piv = new T.Group(); piv.position.set(px, -0.50, -1.16); piv.rotation.x = 0.74;
      var arm = mesh(box(0.018, 0.46, 0.015), cSoft(0x181c20), 0, 0.23, 0); piv.add(arm);
      var blade = mesh(box(0.014, 0.58, 0.024), cSoft(0x101317), 0.01, 0.52, 0.01); blade.rotation.z = -0.06; piv.add(blade);
      piv.rotation.z = -1.42;
      cockpit.add(piv);
      return { piv: piv, idx: idx };
    });
    buildDash(metal);
    buildWheel(metal);
    buildBody(trim, door, metal);
    buildCabin(metal);
    // Mirrors: rear-view centred high on the windscreen (clear of GPS card), door mirrors both cleanly in view.
    mirrors = [
      makeMirror(0.14, 0.185, -0.72, 0.34, 0.105, 34, 0x16191c, 0.35),
      makeMirror(-0.80, -0.05, -1.04, 0.21, 0.135, 40, 0x1d2025, 0.5),
      makeMirror(0.90, -0.06, -1.16, 0.22, 0.14, 40, 0x1d2025, -0.5)
    ];
    cockpit.add(mesh(box(0.02, 0.08, 0.02), trim, 0.14, 0.26, -0.70));
  }
  // The dashboard: soft-touch textured top with stitching seam, brushed aluminum trim, deep hooded gauges,
  // live infotainment navigation screen, slatted air vents with chrome adjusters, hazard button and climate dials.
  function buildDash(metal) {
    var lTex = makeLeatherTex();
    var top = inMat(new T.MeshPhongMaterial({ color: 0x25292f, map: lTex, specular: 0x22262c, shininess: 18, emissive: 0x0a0b0d }));
    var face = cSoft(0x63605b, 0x161513), dark = gloss(0x14171b, 0x353b42, 65);
    var stitch = cSoft(0x9a8c78, 0x2a241c);
    var L = -0.64, R = 1.34, W = R - L, cx = 0.36;
    var pr = new T.Shape();
    pr.moveTo(1.25, -0.3); pr.lineTo(1.15, -0.27);
    pr.quadraticCurveTo(0.95, -0.235, 0.8, -0.24);
    pr.quadraticCurveTo(0.72, -0.245, 0.72, -0.3);
    pr.lineTo(0.74, -0.52); pr.lineTo(0.82, -0.72); pr.lineTo(1.25, -0.72); pr.closePath();
    var body = new T.Mesh(new T.ExtrudeGeometry(pr, { depth: W, bevelEnabled: false, curveSegments: 14 }), top);
    body.rotation.y = Math.PI / 2; body.position.x = L; cockpit.add(body);
    cockpit.add(mesh(box(W - 0.04, 0.005, 0.006), stitch, (L + R) / 2, -0.246, -0.775));   // dashboard brow stitching
    cockpit.add(mesh(box(W - 0.02, 0.2, 0.02), face, (L + R) / 2, -0.42, -0.722));         // lighter lower face
    cockpit.add(mesh(box(0.74, 0.018, 0.014), metal, 0.95, -0.335, -0.711));               // brushed aluminum strip
    cockpit.add(mesh(box(0.46, 0.12, 0.012), cSoft(0x55524d, 0x121110), 0.95, -0.44, -0.708));   // glovebox
    cockpit.add(mesh(box(0.11, 0.016, 0.022), metal, 0.95, -0.395, -0.7));
    // Gauges: sculpted binnacle hood with recessed digital/analog cluster.
    cockpit.add(mesh(box(0.45, 0.155, 0.15), top, 0, -0.255, -0.79));
    var fr = new T.Shape(), hw = 0.21, hh = 0.076, r = 0.032;
    fr.moveTo(-hw + r, -hh); fr.lineTo(hw - r, -hh); fr.quadraticCurveTo(hw, -hh, hw, -hh + r); fr.lineTo(hw, hh - r);
    fr.quadraticCurveTo(hw, hh, hw - r, hh); fr.lineTo(-hw + r, hh); fr.quadraticCurveTo(-hw, hh, -hw, hh - r);
    fr.lineTo(-hw, -hh + r); fr.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    var hole = new T.Path(); hole.moveTo(-0.186, -0.064); hole.lineTo(0.186, -0.064); hole.lineTo(0.186, 0.064); hole.lineTo(-0.186, 0.064); hole.closePath();
    fr.holes.push(hole);
    var frame = new T.Mesh(new T.ExtrudeGeometry(fr, { depth: 0.038, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 10 }), top);
    frame.position.set(0, -0.227, -0.715); frame.rotation.x = -0.24; cockpit.add(frame);
    // Crisp high-res instrument cluster: speedometer, digital km/h, gear, speed limit, tachometer and blinkers.
    clusterCv = document.createElement("canvas"); clusterCv.width = 640; clusterCv.height = 220;
    clusterTex = new T.CanvasTexture(clusterCv); if (T.SRGBColorSpace) clusterTex.colorSpace = T.SRGBColorSpace;
    var cl = new T.Mesh(new T.PlaneGeometry(0.37, 0.128), inMat(new T.MeshBasicMaterial({ map: clusterTex, toneMapped: false })));
    cl.position.set(0, -0.227, -0.702); cl.rotation.x = -0.24; cockpit.add(cl);
    // Centre stack: glossy piano-black bezel with live navigation/street info screen, vents, hazard button and climate knobs.
    cockpit.add(mesh(box(0.37, 0.52, 0.1), top, cx, -0.48, -0.69));
    cockpit.add(mesh(box(0.34, 0.48, 0.012), dark, cx, -0.47, -0.64));
    var sy = -0.325, sz = -0.625;
    var bez = mesh(box(0.31, 0.185, 0.022), dark, cx, sy, sz - 0.005); bez.rotation.x = -0.12; cockpit.add(bez);
    var bezTrim = mesh(box(0.318, 0.193, 0.01), metal, cx, sy, sz - 0.012); bezTrim.rotation.x = -0.12; cockpit.add(bezTrim);
    infoCv = document.createElement("canvas"); infoCv.width = 320; infoCv.height = 192;
    infoTex = new T.CanvasTexture(infoCv); if (T.SRGBColorSpace) infoTex.colorSpace = T.SRGBColorSpace;
    infoScr = new T.Mesh(new T.PlaneGeometry(0.285, 0.165), inMat(new T.MeshBasicMaterial({ map: infoTex, toneMapped: false })));
    infoScr.position.set(cx, sy, sz + 0.007); infoScr.rotation.x = -0.12; cockpit.add(infoScr);
    // Reversing camera (backkamera) render target, live dynamic guide-line overlay, dashboard screen & HUD quad.
    revRT = new T.WebGLRenderTarget(512, 320);
    if (T.SRGBColorSpace) revRT.texture.colorSpace = T.SRGBColorSpace;
    revRT.texture.wrapS = T.RepeatWrapping; revRT.texture.repeat.x = -1; revRT.texture.offset.x = 1;
    revCam = new T.PerspectiveCamera(78, 16 / 10, 0.15, 160); revCam.rotation.order = "YXZ";
    revOvCv = document.createElement("canvas"); revOvCv.width = 512; revOvCv.height = 320;
    revOvTex = new T.CanvasTexture(revOvCv); if (T.SRGBColorSpace) revOvTex.colorSpace = T.SRGBColorSpace;
    revScr = new T.Mesh(new T.PlaneGeometry(0.285, 0.165), inMat(new T.MeshBasicMaterial({ map: revRT.texture })));
    revScr.position.set(cx, sy, sz + 0.007); revScr.rotation.x = -0.12; revScr.visible = false; cockpit.add(revScr);
    revOvScr = new T.Mesh(new T.PlaneGeometry(0.285, 0.165), inMat(new T.MeshBasicMaterial({ map: revOvTex, transparent: true, depthWrite: false, toneMapped: false })));
    revOvScr.position.set(cx, sy, sz + 0.009); revOvScr.rotation.x = -0.12; revOvScr.renderOrder = 2; revOvScr.visible = false; cockpit.add(revOvScr);
    hudScene = new T.Scene(); hudCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    hudScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), inMat(new T.MeshBasicMaterial({ map: revRT.texture, depthTest: false, depthWrite: false }))));
    var hudOv = new T.Mesh(new T.PlaneGeometry(2, 2), inMat(new T.MeshBasicMaterial({ map: revOvTex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })));
    hudOv.renderOrder = 1; hudScene.add(hudOv);
    function vent(x, y, z, w, h) {
      cockpit.add(mesh(box(w + 0.016, h + 0.016, 0.02), metal, x, y, z));
      cockpit.add(mesh(box(w, h, 0.022), dark, x, y, z + 0.002));
      for (var k = 1; k < 4; k++) cockpit.add(mesh(box(w - 0.01, 0.005, 0.026), cSoft(0x282c32), x, y - h / 2 + k * h / 4, z + 0.003));
      cockpit.add(mesh(box(0.014, 0.018, 0.03), metal, x, y, z + 0.005));   // chrome direction tab
    }
    vent(cx - 0.09, -0.46, -0.632, 0.13, 0.058); vent(cx + 0.09, -0.46, -0.632, 0.13, 0.058);
    var haz = mesh(new T.CylinderGeometry(0.018, 0.018, 0.012, 3), cSoft(0xe23a30, 0x551210), cx, -0.46, -0.624);
    haz.rotation.x = Math.PI / 2; cockpit.add(haz);
    [-0.1, 0, 0.1].forEach(function (dx, i) {
      var ring = mesh(new T.TorusGeometry(0.026, 0.004, 8, 20), metal, cx + dx, -0.57, -0.614); cockpit.add(ring);
      var k = mesh(new T.CylinderGeometry(0.023, 0.025, 0.028, 18), i === 1 ? dark : cSoft(0x2a2e34), cx + dx, -0.57, -0.625);
      k.rotation.x = Math.PI / 2; cockpit.add(k);
    });
    // Round chrome-ringed vents at both ends of the dashboard.
    [L + 0.13, R - 0.13].forEach(function (x) {
      cockpit.add(mesh(new T.TorusGeometry(0.045, 0.008, 10, 24), metal, x, -0.36, -0.707));
      cockpit.add(mesh(new T.CircleGeometry(0.044, 24), dark, x, -0.36, -0.711));
      cockpit.add(mesh(box(0.076, 0.005, 0.01), cSoft(0x2c2f33), x, -0.36, -0.706));
      cockpit.add(mesh(box(0.012, 0.012, 0.014), metal, x, -0.36, -0.704));
    });
  }
  // Realistic sculpted leather steering wheel: ergonomic 10-and-2 thumb bolsters, brushed satin-chrome
  // 3-spoke design with split bottom spoke, multifunction thumb buttons, chrome-ringed airbag hub,
  // plus both blinker stalk (left) and wiper stalk (right).
  function buildWheel(metal) {
    var holder = new T.Group(); holder.position.set(0, -0.445, -0.475); holder.rotation.x = -0.43; cockpit.add(holder);
    var lTex = makeLeatherTex();
    var leather = inMat(new T.MeshPhongMaterial({ color: 0x2b3038, map: lTex, specular: 0x5c6472, shininess: 38, emissive: 0x0d1014 }));
    var grip = inMat(new T.MeshPhongMaterial({ color: 0x21252c, map: lTex, specular: 0x454c57, shininess: 26, emissive: 0x080a0d }));
    var piano = gloss(0x161a20, 0x7a8492, 115, 0x050608);
    var hubMat = inMat(new T.MeshPhongMaterial({ color: 0x313741, map: lTex, specular: 0x4c5462, shininess: 24, emissive: 0x0f1217 }));
    var ledW = inMat(new T.MeshBasicMaterial({ color: 0xdbe8f5 }));
    var ledG = inMat(new T.MeshBasicMaterial({ color: 0x3ee07a }));
    var column = mesh(new T.CylinderGeometry(0.052, 0.068, 0.30, 18), cSoft(0x191c20), 0, -0.008, -0.17); column.rotation.x = Math.PI / 2; holder.add(column);
    // Left stalk: indicators + high beam.
    stalk = new T.Group(); stalk.position.set(-0.058, 0.012, -0.095); holder.add(stalk);
    stalk.add(mesh(box(0.16, 0.015, 0.016), cSoft(0x252a30), -0.08, 0, 0));
    var tipL = mesh(new T.CylinderGeometry(0.011, 0.011, 0.042, 12), cSoft(0x1b1f24), -0.165, 0, 0); tipL.rotation.z = Math.PI / 2; stalk.add(tipL);
    var ringL = mesh(new T.CylinderGeometry(0.0115, 0.0115, 0.005, 12), metal, -0.145, 0, 0); ringL.rotation.z = Math.PI / 2; stalk.add(ringL);
    // Right stalk: windscreen wipers.
    wiperStalk = new T.Group(); wiperStalk.position.set(0.058, 0.012, -0.095); holder.add(wiperStalk);
    wiperStalk.add(mesh(box(0.16, 0.015, 0.016), cSoft(0x252a30), 0.08, 0, 0));
    var tipR = mesh(new T.CylinderGeometry(0.011, 0.011, 0.042, 12), cSoft(0x1b1f24), 0.165, 0, 0); tipR.rotation.z = Math.PI / 2; wiperStalk.add(tipR);
    var ringR = mesh(new T.CylinderGeometry(0.0115, 0.0115, 0.005, 12), metal, 0.145, 0, 0); ringR.rotation.z = Math.PI / 2; wiperStalk.add(ringR);
    // Wheel assembly.
    wheel = new T.Group(); holder.add(wheel);
    var R = 0.188;
    wheel.add(new T.Mesh(new T.TorusGeometry(R, 0.023, 18, 64), leather));                          // main leather rim
    var stitchRing = new T.Mesh(new T.TorusGeometry(R - 0.019, 0.0022, 6, 48), cSoft(0x7c7060, 0x1a1612));
    stitchRing.position.z = 0.005; wheel.add(stitchRing);                                           // inner contrast stitching
    // Subtle top-center leather band (helps driver feel straight-ahead position instantly).
    var topBand = new T.Mesh(new T.TorusGeometry(R, 0.0242, 12, 10, 0.14), gloss(0xc83e32, 0xffaaaa, 40));
    topBand.rotation.z = Math.PI / 2 - 0.07; wheel.add(topBand);
    // Ergonomic 10-and-2 thumb bolsters along the sides of the rim.
    [-1, 1].forEach(function (sd) {
      var b = mesh(new T.CapsuleGeometry(0.016, 0.042, 6, 12), grip, sd * (R - 0.012), 0.056, 0.006);
      b.rotation.z = -sd * 0.32; b.scale.set(0.85, 1, 0.9); wheel.add(b);
      var b2 = mesh(new T.CapsuleGeometry(0.015, 0.036, 6, 12), grip, sd * (R - 0.011), -0.042, 0.005);
      b2.rotation.z = sd * 0.22; b2.scale.set(0.85, 1, 0.9); wheel.add(b2);
    });
    // Left and right horizontal spokes with sculpted piano-black multifunction button pods & brushed chrome lower trim.
    [-1, 1].forEach(function (sd) {
      var sp = mesh(box(0.115, 0.048, 0.024), leather, sd * 0.105, -0.004, -0.002); sp.rotation.z = sd * 0.06; wheel.add(sp);
      var trimBar = mesh(box(0.112, 0.009, 0.027), metal, sd * 0.108, -0.024, 0.001); trimBar.rotation.z = sd * 0.06; wheel.add(trimBar);
      var pod = mesh(box(0.058, 0.038, 0.014), piano, sd * 0.114, 0.003, 0.011); pod.rotation.z = sd * 0.06; wheel.add(pod);
      // Crisp tiny backlit button markings on left (cruise) and right (menu/audio) pods.
      [-0.016, 0, 0.016].forEach(function (bx, bi) {
        wheel.add(mesh(box(0.007, 0.005, 0.004), bi === 1 && sd < 0 ? ledG : ledW, sd * 0.114 + bx, 0.010 + bx * sd * 0.06, 0.019));
        wheel.add(mesh(box(0.007, 0.005, 0.004), ledW, sd * 0.114 + bx, -0.005 + bx * sd * 0.06, 0.019));
      });
    });
    // Sporty split bottom spoke with brushed aluminum V-frame.
    [-1, 1].forEach(function (sd) {
      var leg = mesh(box(0.022, 0.125, 0.024), leather, sd * 0.022, -0.108, -0.002); leg.rotation.z = sd * 0.10; wheel.add(leg);
      var inlay = mesh(box(0.008, 0.112, 0.027), metal, sd * 0.028, -0.106, 0.001); inlay.rotation.z = sd * 0.10; wheel.add(inlay);
    });
    wheel.add(mesh(box(0.06, 0.016, 0.026), metal, 0, -0.165, 0.001));
    // Sculpted center airbag pad with chrome bezel ring and minimalist metallic emblem.
    var hub = mesh(new T.CylinderGeometry(0.068, 0.076, 0.048, 28), hubMat, 0, -0.004, 0.004); hub.rotation.x = Math.PI / 2; hub.scale.set(1.06, 1, 0.92); wheel.add(hub);
    var hubCap = mesh(new T.SphereGeometry(0.066, 22, 14), hubMat, 0, -0.004, 0.014); hubCap.scale.set(1.04, 0.9, 0.34); wheel.add(hubCap);
    var chromeRing = mesh(new T.TorusGeometry(0.032, 0.0036, 10, 28), metal, 0, -0.004, 0.036); wheel.add(chromeRing);
    var emblemBar = mesh(box(0.052, 0.008, 0.006), metal, 0, -0.004, 0.037); emblemBar.rotation.z = 0.25; wheel.add(emblemBar);
    var emblemDot = mesh(new T.CylinderGeometry(0.008, 0.008, 0.006, 16), gloss(0x1f4f9c, 0x88b8ff, 90), 0, -0.004, 0.038); emblemDot.rotation.x = Math.PI / 2; wheel.add(emblemDot);
  }
  // The car's body around the cabin: front and rear doors on both sides, pillars, sun visors, tinted
  // windscreen top band, roof lining, rear window and floor.
  function buildBody(trim, door, metal) {
    var liner = cSoft(0x9a958b, 0x3a3833);
    [-0.66, 1.36].forEach(function (x) {
      var s = x < 0 ? 1 : -1;   // towards the inside
      cockpit.add(mesh(box(0.08, 0.5, 1.3), door, x, -0.55, -0.35));
      cockpit.add(mesh(box(0.08, 0.5, 0.85), door, x, -0.55, 0.78));
      cockpit.add(mesh(box(0.12, 0.05, 2.25), trim, x + s * 0.03, -0.29, 0.1));          // window sill
      cockpit.add(mesh(box(0.08, 0.04, 0.5), trim, x + s * 0.07, -0.47, -0.2));          // armrest
      cockpit.add(mesh(box(0.03, 0.04, 0.16), metal, x + s * 0.05, -0.4, -0.45));       // handles
      cockpit.add(mesh(box(0.03, 0.04, 0.14), metal, x + s * 0.05, -0.4, 0.62));
      var a = mesh(box(0.075, 0.79, 0.095), trim, x + s * 0.04, 0.02, -0.885); a.rotation.x = 0.74; cockpit.add(a);   // windscreen pillar
      cockpit.add(mesh(box(0.1, 1.11, 0.14), trim, x + s * 0.03, -0.245, 0.42));                                     // middle pillar
      var c = mesh(box(0.11, 0.84, 0.30), trim, x + s * 0.03, -0.02, 1.13); c.rotation.x = -0.464; cockpit.add(c);   // rear pillar
      cockpit.add(mesh(box(0.08, 0.07, 1.62), trim, x + s * 0.04, 0.31, 0.19));                                      // roof rail
    });
    cockpit.add(mesh(box(2.0, 0.06, 0.08), trim, 0.35, 0.31, -0.62));      // top of the windscreen
    cockpit.add(mesh(box(2.0, 0.06, 0.08), trim, 0.35, 0.31, 0.98));       // top of the rear window
    cockpit.add(mesh(box(2.0, 0.04, 1.62), liner, 0.35, 0.35, 0.19));      // roof lining
    cockpit.add(mesh(box(1.9, 0.03, 0.45), cSoft(0x1d2023), 0.35, -0.21, 1.42));   // shelf under the rear window
    cockpit.add(mesh(box(2.0, 0.04, 2.6), cSoft(0x16181b), 0.35, -1.02, 0.25));    // floor
  }
  // Console, detailed gear lever with PRND lights, armrest, front and rear seats and the instructor.
  function buildCabin(metal) {
    var seat = cSoft(0x282c33), seatSide = cSoft(0x363b43), con = cSoft(0x202328);
    cockpit.add(mesh(box(0.31, 0.3, 0.84), con, 0.36, -0.78, -0.28));                       // centre console
    cockpit.add(mesh(box(0.24, 0.018, 0.52), gloss(0x14171b, 0x454c56, 80), 0.36, -0.625, -0.25));
    cockpit.add(mesh(new T.CylinderGeometry(0.032, 0.056, 0.09, 14), cSoft(0x191b1f), 0.36, -0.58, -0.32));   // leather boot
    cockpit.add(mesh(new T.TorusGeometry(0.056, 0.005, 8, 20), metal, 0.36, -0.615, -0.32));
    var lever = mesh(cyl(0.012, 0.015, 0.16, 8), metal, 0.36, -0.52, -0.32); lever.rotation.x = 0.18; cockpit.add(lever);
    var knob = mesh(new T.CapsuleGeometry(0.028, 0.036, 6, 14), gloss(0x1b1e23, 0x555c66, 60), 0.36, -0.435, -0.34); knob.rotation.x = 0.2; cockpit.add(knob);
    cockpit.add(mesh(new T.CylinderGeometry(0.02, 0.02, 0.006, 14), cSoft(0x525862), 0.36, -0.408, -0.348));
    // Illuminated PRND indicator dots beside the gear lever.
    gearLights = {};
    ["P", "R", "N", "D"].forEach(function (gKey, gi) {
      var gm = inMat(new T.MeshBasicMaterial({ color: gKey === "D" ? 0x0cd29d : 0x353b42 }));
      cockpit.add(mesh(box(0.014, 0.004, 0.014), gm, 0.28, -0.613, -0.39 + gi * 0.038));
      gearLights[gKey] = gm;
    });
    cockpit.add(mesh(box(0.28, 0.1, 0.4), cSoft(0x282c33), 0.36, -0.58, 0.2));              // armrest
    // Rear bench: cushion, back and three head rests with chrome rods.
    var rc = mesh(new T.CapsuleGeometry(0.1, 1.05, 4, 10), seat, 0.35, -0.84, 0.92); rc.rotation.z = Math.PI / 2; rc.scale.set(1.3, 1, 2.6); cockpit.add(rc);
    var rb = mesh(box(1.25, 0.62, 0.14), seat, 0.35, -0.47, 1.22); rb.rotation.x = 0.18; cockpit.add(rb);
    [-0.12, 0.35, 0.82].forEach(function (x) {
      var hr = mesh(new T.CapsuleGeometry(0.06, 0.12, 4, 10), seatSide, x, -0.09, 1.29); hr.rotation.z = Math.PI / 2; hr.scale.z = 0.7; cockpit.add(hr);
      [-0.045, 0.045].forEach(function (rx) { cockpit.add(mesh(cyl(0.007, 0.007, 0.12, 6), metal, x + rx, -0.16, 1.28)); });
    });
    // Seats: the driver's back behind the camera, the passenger's with the instructor in it.
    [0, 0.72].forEach(function (x) {
      var cush = mesh(new T.CapsuleGeometry(0.1, 0.32, 4, 10), seat, x, -0.86, 0.05); cockpit.add(cush); cush.rotation.z = Math.PI / 2; cush.scale.set(1.3, 1, 2.5);
      var back = mesh(new T.CapsuleGeometry(0.12, 0.5, 4, 10), seat, x, -0.45, 0.38); back.rotation.x = 0.18; back.scale.set(2.0, 1, 0.6); cockpit.add(back);
      var rest = mesh(new T.CapsuleGeometry(0.07, 0.12, 4, 10), seatSide, x, 0.0, 0.45); rest.rotation.z = Math.PI / 2; rest.scale.z = 0.7; cockpit.add(rest);
      [-0.05, 0.05].forEach(function (rx) { cockpit.add(mesh(cyl(0.008, 0.008, 0.16, 6), metal, x + rx, -0.09, 0.44)); });
    });
    // The instructor: rounded shapes, leaning into the seat, head turned a little towards the driver.
    var shirt = cSoft(0x2d5d8a), skin = cSoft(0xe0b08a), trousers = cSoft(0x30343c);
    var t = new T.Group(); t.position.set(0.72, 0, 0.12); cockpit.add(t);
    var body = mesh(new T.CapsuleGeometry(0.16, 0.3, 6, 14), shirt, 0, -0.5, 0.14); body.rotation.x = 0.12; body.scale.z = 0.7; t.add(body);
    t.add(mesh(new T.CylinderGeometry(0.045, 0.05, 0.1, 10), skin, 0, -0.2, 0.12));
    var head = new T.Group(); head.position.set(0, -0.08, 0.1); head.rotation.y = 0.4; t.add(head);
    head.add(mesh(new T.SphereGeometry(0.095, 18, 14), skin, 0, 0, 0));
    var hair = mesh(new T.SphereGeometry(0.1, 18, 14), cSoft(0x5a3d26), 0, 0.025, 0.025); hair.scale.y = 0.95; head.add(hair);
    [-0.033, 0.033].forEach(function (x) { head.add(mesh(new T.SphereGeometry(0.011, 8, 6), cSoft(0x222222), x, 0.005, -0.088)); });   // eyes
    head.add(mesh(new T.SphereGeometry(0.016, 8, 6), skin, 0, -0.025, -0.095));                                                      // nose
    [-1, 1].forEach(function (sd) {
      var up = mesh(new T.CapsuleGeometry(0.045, 0.22, 4, 10), shirt, sd * 0.2, -0.47, 0.13); up.rotation.z = sd * 0.08; t.add(up);
      var fore = mesh(new T.CapsuleGeometry(0.04, 0.2, 4, 10), shirt, sd * 0.15, -0.66, 0.0); fore.rotation.x = Math.PI / 2 - 0.25; t.add(fore);
      t.add(mesh(new T.SphereGeometry(0.04, 10, 8), skin, sd * 0.12, -0.69, -0.13));                           // hand
      var thigh = mesh(new T.CapsuleGeometry(0.07, 0.3, 4, 10), trousers, sd * 0.09, -0.76, -0.08); thigh.rotation.x = Math.PI / 2; t.add(thigh);
      t.add(mesh(new T.CapsuleGeometry(0.06, 0.3, 4, 10), trousers, sd * 0.09, -0.95, -0.3));                 // shin
    });
    var clip = mesh(box(0.16, 0.012, 0.22), cSoft(0xf2f2f2), 0, -0.68, -0.18); clip.rotation.x = -0.5; t.add(clip);   // clipboard
  }
  function buildOwnCar() {
    ownCar = new T.Group();
    ownCar.add(mesh(box(1.9, 0.75, 4.5), mat(0xe03832), 0, 0.6, 0));
    ownCar.add(mesh(box(1.75, 0.55, 2.3), mat(0xe03832), 0, 1.22, 0.3));
    ownCar.add(mesh(box(1.77, 0.4, 2.1), mat(0x303a4a), 0, 1.25, 0.3));
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (w) {
      var wh = mesh(cyl(0.33, 0.33, 0.24, 10), mat(0x1c1c1c), w[0] * 0.88, 0.33, w[1] * 1.45); wh.rotation.z = Math.PI / 2; ownCar.add(wh);
    });
    ownCar.visible = false; scene.add(ownCar);
  }

  function makeMirror(x, y, z, w, h, fov, frame, yaw) {
    var rt = new T.WebGLRenderTarget(320, Math.round(320 * h / w));
    if (T.SRGBColorSpace) rt.texture.colorSpace = T.SRGBColorSpace;
    rt.texture.wrapS = T.RepeatWrapping; rt.texture.repeat.x = -1; rt.texture.offset.x = 1;   // a mirror shows things the other way round
    var g = new T.Group(); g.position.set(x, y, z); g.rotation.y = yaw * 0.4;
    g.add(mesh(box(w + 0.028, h + 0.028, 0.028), cSoft(frame), 0, 0, -0.02));
    if (x < 0 || x > 0.6) {
      g.add(mesh(box(w + 0.032, h + 0.032, 0.055), gloss(0xdc322c, 0xffb8b0, 85), 0, 0, -0.055));   // red mirror housing cap
    }
    var face = new T.Mesh(new T.PlaneGeometry(w, h), inMat(new T.MeshBasicMaterial({ map: rt.texture })));
    face.position.z = 0.001; g.add(face);
    cockpit.add(g);
    var cam = new T.PerspectiveCamera(fov, w / h, 0.3, 460); cam.rotation.order = "YXZ";
    return { rt: rt, cam: cam, side: x < 0 ? -1 : x > 0.6 ? 1 : 0, g: g };
  }
  function renderMirrors(G, p, a) {
    var fx = Math.sin(a), fy = -Math.cos(a), rx = Math.cos(a), ry = Math.sin(a);
    var all = mirrorTick === 0 || gearR || p.blink !== 0 || Math.abs(lookY) > 0.35;
    if (fastGfx && !all && (mirrorTick % 2 === 1)) { mirrorTick++; return; }
    var idx = mirrorTick % mirrors.length;
    mirrorTick++;
    var visC = clouds ? clouds.visible : false, visS = starField ? starField.visible : false, visF = flakes ? flakes.visible : false;
    if (clouds) clouds.visible = false; if (starField) starField.visible = false; if (flakes) flakes.visible = false;
    cockpit.visible = false;
    // Our own car, seen only in the mirrors: its flank shows at the inner edge of the door mirrors.
    ownCar.position.set(p.x, 0, p.y); ownCar.rotation.y = -a;
    var h0 = hgFor ? window.SPEL.api.hAt(p.x, p.y) : 0;
    mirrors.forEach(function (m, mi) {
      if (!all && mi !== idx) return;
      if ((m.side === -1 && lookY > 0.65) || (m.side === 1 && lookY < -0.65)) return;
      var off = m.side === 0 ? 0 : m.side * 1.08, fwd = m.side === 0 ? -0.9 : 0.5;
      m.cam.position.set(p.x + rx * off + fx * fwd, (m.side === 0 ? 1.32 : 1.05) + h0, p.y + ry * off + fy * fwd);
      // Door mirrors look back and a little outwards; pitch adjusts slightly with hills behind us.
      m.cam.rotation.set((m.side === 0 ? -0.06 : -0.05) - carPitch * 0.75, Math.PI - a + m.side * 0.2, 0);
      ownCar.visible = m.side !== 0;
      renderer.setRenderTarget(m.rt); renderer.render(scene, m.cam);
    });
    renderer.setRenderTarget(null);
    cockpit.visible = true; ownCar.visible = false;
    if (clouds) clouds.visible = visC; if (starField) starField.visible = visS; if (flakes) flakes.visible = visF;
  }
  // Wide-angle reversing camera (backkamera) mounted at the rear bumper, with live dynamic steering guide
  // lines projected onto the asphalt and a 3-sector rear parking-sensor (PDC) indicator.
  var REV_H = 0.95, REV_PITCH = 0.44, REV_FOV = 78;
  function renderRevCam(G, p, a) {
    if (!revRT || !revCam) return;
    var fx = Math.sin(a), fy = -Math.cos(a);
    var cx = p.x - fx * 2.18, cy = p.y - fy * 2.18;
    var h = hgFor ? window.SPEL.api.hAt(cx, cy) : 0;
    revCam.position.set(cx, REV_H + h, cy);
    revCam.rotation.set(-REV_PITCH - carPitch * 0.85, Math.PI - a, -carRoll * 0.55);
    cockpit.visible = false; ownCar.visible = false;
    renderer.setRenderTarget(revRT);
    renderer.render(scene, revCam);
    renderer.setRenderTarget(null);
    cockpit.visible = true;
    drawRevOverlay(G, p);
  }
  function drawRevOverlay(G, p) {
    var stQ = Math.round((G.manual ? p.steer : 0) * 80);
    var obs = G.rearObs || { d: 99, L: 99, C: 99, R: 99 };
    var oKey = Math.round(Math.min(9.9, obs.d) * 10) + "|" + (obs.L < 1 ? 3 : obs.L < 2 ? 2 : obs.L < 3.5 ? 1 : 0) +
      (obs.C < 1 ? 3 : obs.C < 2 ? 2 : obs.C < 3.5 ? 1 : 0) + (obs.R < 1 ? 3 : obs.R < 2 ? 2 : obs.R < 3.5 ? 1 : 0);
    var blinkBit = obs.d < 0.7 ? (Math.floor(G.t * 6) % 2) : 0;
    var key = stQ + "|" + oKey + "|" + (p.gear === "R" ? 1 : 0) + "|" + blinkBit;
    if (key === revOvKey) return;
    revOvKey = key;
    var x = revOvCv.getContext("2d"), W = 512, H = 320;
    x.clearRect(0, 0, W, H);
    // Project a ground-plane point (U right of car, D behind rear bumper) through the rear camera.
    var cp = Math.cos(REV_PITCH), sp = Math.sin(REV_PITCH);
    var ty = Math.tan(REV_FOV * Math.PI / 360), tx = ty * (W / H);
    function proj(U, D) {
      var zD = D * cp + REV_H * sp;
      if (zD < 0.15) return null;
      var yC = -REV_H * cp + D * sp;
      return { x: (0.5 + (U / (zD * tx)) * 0.5) * W, y: (0.5 - (yC / (zD * ty)) * 0.5) * H };
    }
    var hw = 0.96;
    // Static straight reference rails (subtle dashed white lines showing car width straight back).
    x.save();
    x.strokeStyle = "rgba(255,255,255,0.42)"; x.lineWidth = 2.5; x.setLineDash([8, 7]);
    [-hw, hw].forEach(function (u) {
      var a0 = proj(u, 0.5), a1 = proj(u, 4.8);
      if (a0 && a1) { x.beginPath(); x.moveTo(a0.x, a0.y); x.lineTo(a1.x, a1.y); x.stroke(); }
    });
    x.restore();
    // Dynamic curved trajectory rails driven by the live steering angle.
    var steer = G.manual ? p.steer : 0, k = Math.tan(steer) / 2.6;
    function pathPt(s, side) {
      if (Math.abs(k) < 0.002) return proj(side, s);
      var R = 1 / k, th = s * k, c = Math.cos(th), sn = Math.sin(th);
      var cx = R * (1 - c) + side * c, cz = R * sn - side * sn;
      return proj(cx, cz);
    }
    var zones = [[0.45, 1.2, "#ff453a"], [1.2, 2.5, "#ffd60a"], [2.5, 5.0, "#32d74b"]];
    x.lineCap = "round";
    zones.forEach(function (z) {
      x.strokeStyle = z[2]; x.lineWidth = 5;
      [-hw, hw].forEach(function (side) {
        x.beginPath();
        var started = false;
        for (var s = z[0]; s <= z[1] + 0.01; s += 0.25) {
          var q = pathPt(Math.min(s, z[1]), side);
          if (!q) continue;
          if (!started) { x.moveTo(q.x, q.y); started = true; } else x.lineTo(q.x, q.y);
        }
        x.stroke();
      });
      // Distance crossbar rung at the near end of each zone.
      var lq = pathPt(z[0], -hw), rq = pathPt(z[0], hw);
      if (lq && rq) {
        x.lineWidth = z[0] < 0.6 ? 4 : 3;
        x.beginPath(); x.moveTo(lq.x, lq.y); x.lineTo(rq.x, rq.y); x.stroke();
      }
    });
    // Subtle red rear-bumper lip along the very bottom so the driver can judge exact bumper clearance.
    var bg = x.createLinearGradient(0, H - 18, 0, H);
    bg.addColorStop(0, "rgba(180,35,30,0)"); bg.addColorStop(0.45, "rgba(195,42,36,0.88)"); bg.addColorStop(1, "rgba(120,20,18,0.98)");
    x.fillStyle = bg;
    x.beginPath(); x.moveTo(0, H); x.quadraticCurveTo(W * 0.5, H - 22, W, H); x.closePath(); x.fill();
    // Top-left live gear/mode badge (shown on the car's dashboard screen too).
    x.fillStyle = "rgba(8,14,20,0.68)"; x.fillRect(10, 10, p.gear === "R" ? 156 : 126, 26);
    x.fillStyle = p.gear === "R" ? "#ffc040" : "#0cd29d";
    x.beginPath(); x.arc(24, 23, 5, 0, 7); x.fill();
    x.fillStyle = "#eef2f6"; x.font = "800 13px system-ui, sans-serif"; x.textAlign = "left"; x.textBaseline = "middle";
    x.fillText(p.gear === "R" ? "BACKKAMERA · R" : "BACKKAMERA", 36, 23);
    // Top-right mini top-down car PDC radar with 3 rear obstacle sectors.
    var px = W - 54, py = 36;
    x.fillStyle = "rgba(8,14,20,0.72)"; x.beginPath(); x.roundRect ? x.roundRect(W - 96, 10, 86, 84, 10) : x.rect(W - 96, 10, 86, 84); x.fill();
    x.fillStyle = "#dc322c"; x.fillRect(px - 10, py - 18, 20, 30);
    x.fillStyle = "#263240"; x.fillRect(px - 8, py - 11, 16, 14);
    var secs = [
      { d: obs.L, a0: Math.PI * 0.62, a1: Math.PI * 0.88 },
      { d: obs.C, a0: Math.PI * 0.36, a1: Math.PI * 0.64 },
      { d: obs.R, a0: Math.PI * 0.12, a1: Math.PI * 0.38 }
    ];
    secs.forEach(function (sc) {
      [26, 20, 14].forEach(function (rad, idx) {
        var thresh = idx === 0 ? 3.5 : idx === 1 ? 2.0 : 1.0;
        var active = sc.d < thresh;
        x.strokeStyle = !active ? "rgba(255,255,255,0.16)" : idx === 2 ? (blinkBit ? "#ff8880" : "#ff3b30") : idx === 1 ? "#ffd60a" : "#32d74b";
        x.lineWidth = 4; x.beginPath(); x.arc(px, py + 10, rad, sc.a0, sc.a1); x.stroke();
      });
    });
    if (obs.d < 6.0) {
      x.fillStyle = obs.d < 0.9 ? "#ff6b63" : obs.d < 2.2 ? "#ffd60a" : "#7fe0a4";
      x.font = "800 13px system-ui, sans-serif"; x.textAlign = "center";
      x.fillText(obs.d < 0.65 ? "STOPP!" : obs.d.toFixed(1).replace(".", ",") + " m", px, 84);
    }
    revOvTex.needsUpdate = true;
  }
  function renderRevHud() {
    if (!hudScene || !hudCam || !canvas) return;
    var feedEl = document.getElementById("revFeed");
    if (!feedEl) return;
    var fr = feedEl.getBoundingClientRect();
    if (fr.width < 10 || fr.height < 10) return;
    var cr = canvas.getBoundingClientRect();
    var vx = Math.round(fr.left - cr.left), vw = Math.round(fr.width), vh = Math.round(fr.height);
    var vy = Math.round(cr.height - (fr.bottom - cr.top));
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.setScissorTest(true);
    renderer.setViewport(vx, vy, vw, vh);
    renderer.setScissor(vx, vy, vw, vh);
    renderer.render(hudScene, hudCam);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cr.width, cr.height);
    renderer.autoClear = true;
  }
  var gearR = false;
  function drawCluster(kmh, limit, blink, on, high, tripKm, rpmFrac, cruiseKmh) {
    var rpmStep = Math.round((rpmFrac || 0) * 20);
    var tripTxt = (tripKm || 0).toFixed(1).replace(".", ",");
    var key = kmh + "|" + limit + "|" + blink + "|" + on + "|" + high + "|" + gearR + "|" + tripTxt + "|" + rpmStep + "|" + (cruiseKmh || 0);
    if (key === clusterKey) return;
    clusterKey = key;
    var x = clusterCv.getContext("2d"), W = 640, H = 220;
    var bg = x.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#0b0f16"); bg.addColorStop(1, "#05070a");
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    // Left dial: Speedometer (0–160) with tick marks, coloured progress arc and glowing red needle.
    var cx = 122, cy = 124, R = 82;
    x.lineWidth = 7; x.strokeStyle = "#1e252e"; x.beginPath(); x.arc(cx, cy, R, Math.PI * 0.78, Math.PI * 2.22); x.stroke();
    var spFrac = Math.min(kmh, 160) / 160;
    x.strokeStyle = kmh > limit + 5 ? "#ff5247" : kmh > limit ? "#ffc96b" : "#0cd29d";
    x.beginPath(); x.arc(cx, cy, R, Math.PI * 0.78, Math.PI * (0.78 + 1.44 * spFrac)); x.stroke();
    x.textAlign = "center"; x.textBaseline = "middle";
    for (var v = 0; v <= 160; v += 10) {
      var aa = Math.PI * (0.78 + 1.44 * v / 160), maj = v % 20 === 0;
      x.strokeStyle = maj ? "#9ba5b0" : "#404a56"; x.lineWidth = maj ? 2.2 : 1.2;
      x.beginPath(); x.moveTo(cx + Math.cos(aa) * (R - (maj ? 14 : 9)), cy + Math.sin(aa) * (R - (maj ? 14 : 9)));
      x.lineTo(cx + Math.cos(aa) * (R - 3), cy + Math.sin(aa) * (R - 3)); x.stroke();
      if (v % 40 === 0) {
        x.fillStyle = "#b8c0c8"; x.font = "600 15px system-ui, sans-serif";
        x.fillText(String(v), cx + Math.cos(aa) * (R - 27), cy + Math.sin(aa) * (R - 27));
      }
    }
    var na = Math.PI * (0.78 + 1.44 * spFrac);
    x.strokeStyle = "#ff4e36"; x.lineWidth = 4; x.lineCap = "round";
    x.beginPath(); x.moveTo(cx - Math.cos(na) * 14, cy - Math.sin(na) * 14); x.lineTo(cx + Math.cos(na) * (R - 10), cy + Math.sin(na) * (R - 10)); x.stroke();
    x.fillStyle = "#c8ced6"; x.beginPath(); x.arc(cx, cy, 8, 0, 7); x.fill();
    x.fillStyle = "#181c22"; x.beginPath(); x.arc(cx, cy, 4, 0, 7); x.fill();
    // Right dial: Tachometer (0–6 x1000 rpm) with live speed-limit road sign inside.
    var rx = 518, ry = 124;
    x.lineCap = "butt"; x.lineWidth = 7; x.strokeStyle = "#1e252e"; x.beginPath(); x.arc(rx, ry, R, Math.PI * 0.78, Math.PI * 2.22); x.stroke();
    x.strokeStyle = "#e03832"; x.beginPath(); x.arc(rx, ry, R, Math.PI * 1.98, Math.PI * 2.22); x.stroke();
    var rf = Math.max(0.12, Math.min(0.95, rpmFrac || 0.14));
    x.strokeStyle = rf > 0.8 ? "#ff5247" : "#4ca0ff"; x.beginPath(); x.arc(rx, ry, R, Math.PI * 0.78, Math.PI * (0.78 + 1.44 * rf)); x.stroke();
    for (var rv = 0; rv <= 6; rv++) {
      var ra = Math.PI * (0.78 + 1.44 * rv / 6);
      x.strokeStyle = rv >= 5 ? "#e05048" : "#9ba5b0"; x.lineWidth = 2.2;
      x.beginPath(); x.moveTo(rx + Math.cos(ra) * (R - 13), ry + Math.sin(ra) * (R - 13));
      x.lineTo(rx + Math.cos(ra) * (R - 3), ry + Math.sin(ra) * (R - 3)); x.stroke();
      x.fillStyle = rv >= 5 ? "#f06a62" : "#b8c0c8"; x.font = "600 15px system-ui, sans-serif";
      x.fillText(String(rv), rx + Math.cos(ra) * (R - 26), ry + Math.sin(ra) * (R - 26));
    }
    // Speed-limit road sign cleanly centred in the right dial.
    x.fillStyle = "#fff"; x.beginPath(); x.arc(rx, ry + 2, 34, 0, 7); x.fill();
    x.fillStyle = "#e03832"; x.beginPath(); x.arc(rx, ry + 2, 32, 0, 7); x.fill();
    x.fillStyle = "#f8c628"; x.beginPath(); x.arc(rx, ry + 2, 23, 0, 7); x.fill();
    x.fillStyle = "#111"; x.font = "800 " + (limit >= 100 ? 20 : 25) + "px system-ui, sans-serif"; x.fillText(String(limit), rx, ry + 4);
    // Centre digital display: speed, gear, trip distance, high-beam lamp and blinker arrows.
    x.fillStyle = kmh > limit + 5 ? "#ff5a4f" : kmh > limit ? "#ffc96b" : "#f4f6f8";
    x.font = "800 68px system-ui, sans-serif"; x.fillText(String(Math.abs(kmh)), 320, 102);
    x.fillStyle = "#8a94a0"; x.font = "600 17px system-ui, sans-serif"; x.fillText("km/h", 320, 144);
    // Gear badge + trip distance lifted cleanly above the steering wheel rim.
    x.fillStyle = gearR ? "#ffc040" : "#0cd29d"; x.font = "800 21px system-ui, sans-serif"; x.fillText(gearR ? "R" : "D", 268, 174);
    x.fillStyle = "#9aa5b2"; x.font = "600 16px system-ui, sans-serif"; x.fillText(tripTxt + " km", 342, 174);
    if (high) { x.fillStyle = "#3f8cff"; x.font = "800 24px system-ui, sans-serif"; x.fillText("≡D", 320, 34); }
    if (cruiseKmh > 0) { x.fillStyle = "#0cd29d"; x.font = "800 15px system-ui, sans-serif"; x.fillText("CRUISE " + cruiseKmh, 320, 56); }
    [-1, 1].forEach(function (d) {
      var lit = blink === d && on, ax = d < 0 ? 236 : 404;
      x.fillStyle = lit ? "#3ee07a" : "#18241d"; x.beginPath();
      x.moveTo(ax + d * 24, 34); x.lineTo(ax, 16); x.lineTo(ax, 25); x.lineTo(ax - d * 18, 25); x.lineTo(ax - d * 18, 43); x.lineTo(ax, 43); x.lineTo(ax, 52); x.closePath(); x.fill();
    });
    clusterTex.needsUpdate = true;
  }
  // Live infotainment screen in the centre stack: synced 1:1 with the green GPS card whenever GPS is active.
  function drawInfoScreen(G, pc) {
    var street = (typeof G.street === "string" && G.street) || (pc.st && typeof pc.st.street === "string" && pc.st.street) || G.lesson.name || "Övningskörning";
    var hud = G.gps && G.gpsHud ? G.gpsHud : null;
    var pend = G.course.pending, arr = "↑", sub = "Följ vägen", line2 = street;
    if (hud) {
      arr = hud.arr;
      if (hud.done) { sub = "Framme!"; line2 = hud.street || G.gps; }
      else {
        sub = (hud.exit ? "Avfart " + hud.exit : hud.turn === 1 ? "Höger" : hud.turn === -1 ? "Vänster" : "Rakt fram") + " · " + hud.dist;
        line2 = hud.street || street;
      }
    } else if (pend && pend.s0 - G.p.s < 200) {
      var dm = Math.max(10, Math.round(Math.max(0, pend.s0 - G.p.s) / 10) * 10);
      if (pend.kind === "round") {
        arr = pend.st.turn ? "↺" : "⟳" + pend.want;
        sub = (pend.st.turn ? "Vändplan" : "Avfart " + pend.want) + " · " + dm + " m";
      } else if (pend.kind === "junction") {
        arr = pend.want === 1 ? "↱" : pend.want === -1 ? "↰" : "↑";
        sub = (pend.want === 1 ? "Höger" : pend.want === -1 ? "Vänster" : "Rakt fram") + " · " + dm + " m";
      }
    } else if (G.gps) sub = "Till " + G.gps;
    var temp = snowy ? "−2°C" : rainy ? "8°C" : night ? "6°C" : "15°C";
    var key = line2 + "|" + arr + "|" + sub + "|" + temp;
    if (key === infoKey) return;
    infoKey = key;
    var x = infoCv.getContext("2d"), W = 320, H = 192;
    var bg = x.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#102230"); bg.addColorStop(1, "#0a1620");
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    x.strokeStyle = "rgba(120,180,210,0.12)"; x.lineWidth = 2;
    x.beginPath(); x.moveTo(0, 128); x.lineTo(W, 128); x.moveTo(210, 42); x.lineTo(210, H); x.moveTo(95, 42); x.lineTo(135, H); x.stroke();
    x.fillStyle = "rgba(0,0,0,0.35)"; x.fillRect(0, 0, W, 34);
    x.fillStyle = "#8fd8c3"; x.font = "700 15px system-ui, sans-serif"; x.textAlign = "left"; x.textBaseline = "middle";
    x.fillText("NAV", 14, 18);
    x.fillStyle = "#b8c6d2"; x.font = "600 15px system-ui, sans-serif"; x.textAlign = "right";
    x.fillText(temp, W - 14, 18);
    x.fillStyle = "#0cd29d"; x.fillRect(16, 52, 58, 58);
    x.fillStyle = "#06221b"; x.font = "900 30px system-ui, sans-serif"; x.textAlign = "center";
    x.fillText(arr, 45, 83);
    x.fillStyle = "#f2f5f8"; x.font = "700 20px system-ui, sans-serif"; x.textAlign = "left";
    x.fillText(String(sub), 88, 73, 218);
    x.fillStyle = "#8ea6b8"; x.font = "600 15px system-ui, sans-serif";
    x.fillText(String(line2), 88, 101, 218);
    x.fillStyle = "#1d384c"; x.fillRect(16, 132, W - 32, 42);
    x.fillStyle = "#0cd29d"; x.fillRect(26, 150, W - 52, 6);
    infoTex.needsUpdate = true;
  }

  function resize() {
    if (!renderer) return;
    renderer.setPixelRatio(Math.min(fastGfx ? 1.5 : 2, window.devicePixelRatio || 1));
    var w = window.innerWidth, h = window.innerHeight, asp = w / h;
    renderer.setSize(w, h, false);
    camera.aspect = asp;
    // About 90 degrees across, at least 60 high so the wheel shows; capped in portrait.
    camera.fov = Math.min(92, Math.max(60, 2 * Math.atan(Math.tan(45 * Math.PI / 180) / asp) * 180 / Math.PI));
    camera.updateProjectionMatrix();
  }

  function drop(o) {
    scene.remove(o);
    o.traverse(function (m) {
      if (m.geometry && !m.geometry.userData.keep) m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []).forEach(function (x) { if (!x.userData.keep) x.dispose(); });
    });
  }
  // On a long drive, what lies far behind is dropped every couple of seconds.
  var tidyT = 0;
  function tidy(G) {
    var p = G.p, far = function (o) { return Math.hypot(o.position.x - p.x, o.position.z - p.y) > 450; };
    objs = objs.filter(function (o) { if (far(o)) { drop(o); return false; } return true; });
    signMeshes = signMeshes.filter(function (m) { if (far(m.obj)) { drop(m.obj); return false; } return true; });
    lightSets = lightSets.filter(function (l) { if (far(l.groups[0])) { l.groups.forEach(drop); return false; } return true; });
    railSets = railSets.filter(function (r) { return r.f.s > p.s - 450; });
  }
  // ---------- the real map: every street and house out to 500 m ----------
  // Streets are flat ribbons just under the painted ground, so they show past its edge; houses are
  // the map's own outlines raised to walls and a roof, merged into one mesh per 120 m square.
  var treeParts = null, carParts = null, MAP_R = 500, TILE = 120, mapRoads = null, mapAt = null, mapTiles = {}, mapT = -9, mapMat = null, facadeMat = null;
  function makeFacadeMat() {
    if (facadeMat) return facadeMat;
    var cv = document.createElement("canvas"); cv.width = 1024; cv.height = 1024;
    var x = cv.getContext("2d"), S = 256;
    var styles = [
      { bg: "#9c382e", mode: "wood", frame: "#f5f3ec", mullion: true, door: "#2a4538" },
      { bg: "#d9bc72", mode: "wood", frame: "#f6f4ee", mullion: true, door: "#3a4654" },
      { bg: "#e2ddd2", mode: "plaster", frame: "#f4f2ec", mullion: false, door: "#3d444c" },
      { bg: "#a65942", mode: "brick", frame: "#f2efe8", mullion: false, door: "#3a312c" },
      { bg: "#8498a6", mode: "wood", frame: "#f5f3ec", mullion: true, door: "#2f3d4c" },
      { bg: "#ccb89c", mode: "plaster", frame: "#f3f0e8", mullion: false, door: "#4a3f36" },
      { bg: "#e4e1d8", mode: "plaster", frame: "#5e666e", mullion: false, door: "#2e353d" },
      { bg: "#91a28a", mode: "wood", frame: "#f5f3ec", mullion: true, door: "#3c4c3a" }
    ];
    styles[6] = { bg: "#d9d8d3", mode: "commercial", frame: "#2c343e", mullion: true, door: "#26323d" };
    function paintWall(st, cx, cy, seed) {
      x.fillStyle = st.bg; x.fillRect(cx, cy, S, S);
      if (st.mode === "wood") {
        // Swedish vertical locklistpanel siding with subtle light/shadow ridges.
        for (var bx = 6; bx < S; bx += 14) {
          x.fillStyle = "rgba(0,0,0,0.09)"; x.fillRect(cx + bx, cy, 2, S);
          x.fillStyle = "rgba(255,255,255,0.06)"; x.fillRect(cx + bx + 2, cy, 1.5, S);
        }
      } else if (st.mode === "brick") {
        // Multi-tone Swedish brickwork with warm mortar joints.
        for (var r = 0; r * 14 < S; r++) {
          var off = (r % 2) * 16;
          for (var bkx = -16 + off; bkx < S; bkx += 32) {
            var tone = ((r * 7 + bkx * 3 + seed) % 5 - 2) * 0.03;
            if (tone > 0) { x.fillStyle = "rgba(255,230,200," + tone + ")"; x.fillRect(cx + Math.max(0, bkx), cy + r * 14, 30, 12); }
            else if (tone < 0) { x.fillStyle = "rgba(30,15,10," + (-tone) + ")"; x.fillRect(cx + Math.max(0, bkx), cy + r * 14, 30, 12); }
          }
        }
        x.fillStyle = "rgba(250,245,235,0.16)";
        for (var by = 0; by < S; by += 14) x.fillRect(cx, cy + by, S, 1.5);
        for (var r2 = 0; r2 * 14 < S; r2++) {
          var off2 = (r2 % 2) * 16;
          for (var bkx2 = off2; bkx2 < S; bkx2 += 32) x.fillRect(cx + bkx2, cy + r2 * 14, 1.5, 14);
        }
      } else if (st.mode === "commercial") {
        // Clean architectural concrete/metal cladding panels.
        x.fillStyle = "rgba(0,0,0,0.07)";
        for (var px = 64; px < S; px += 64) x.fillRect(cx + px, cy, 2, S);
        x.fillStyle = "rgba(255,255,255,0.12)"; x.fillRect(cx, cy + 6, S, 4);
        x.fillStyle = "rgba(0,0,0,0.08)"; x.fillRect(cx, cy + S - 8, S, 8);
      } else {
        // Subtle Nordic plaster texture & horizontal floor-band moulding.
        x.fillStyle = "rgba(0,0,0,0.06)"; x.fillRect(cx, cy + S - 7, S, 7);
        x.fillStyle = "rgba(255,255,255,0.09)"; x.fillRect(cx, cy + 4, S, 3);
      }
      x.fillStyle = "rgba(0,0,0,0.12)"; x.fillRect(cx, cy, S, 9);
    }
    // Rows 0..1 (top half): window bays; Rows 2..3 (bottom half): matching ground-floor doors & shopfronts.
    styles.forEach(function (st, idx) {
      var colI = idx % 4, rowI = Math.floor(idx / 4);
      var cx = colI * S, cyW = rowI * S, cyD = (rowI + 2) * S;
      // --- Window cell ---
      paintWall(st, cx, cyW, idx);
      if (st.mode === "commercial") {
        var cwx = cx + 18, cwy = cyW + 66, cww = 220, cwh = 108;
        x.fillStyle = st.frame; x.fillRect(cwx - 4, cwy - 4, cww + 8, cwh + 8);
        var cg = x.createLinearGradient(cwx, cwy, cwx, cwy + cwh);
        cg.addColorStop(0, "#47627a"); cg.addColorStop(0.55, "#233445"); cg.addColorStop(1, "#141d26");
        x.fillStyle = cg; x.fillRect(cwx, cwy, cww, cwh);
        x.fillStyle = "rgba(210,234,255,0.14)";
        x.beginPath(); x.moveTo(cwx + 18, cwy); x.lineTo(cwx + 72, cwy); x.lineTo(cwx + 24, cwy + cwh); x.lineTo(cwx, cwy + cwh); x.closePath(); x.fill();
        x.fillStyle = st.frame;
        x.fillRect(cwx + cww / 3 - 2, cwy, 5, cwh); x.fillRect(cwx + 2 * cww / 3 - 2, cwy, 5, cwh);
        x.fillStyle = "#adb3b9"; x.fillRect(cwx - 6, cwy + cwh + 4, cww + 12, 6);
      } else {
        var wx = cx + 87, wy = cyW + 64, ww = 82, wh = 104;
        x.fillStyle = "rgba(0,0,0,0.22)"; x.fillRect(wx - 5, wy + wh + 6, ww + 10, 9);
        x.fillStyle = st.frame; x.fillRect(wx - 9, wy - 9, ww + 18, wh + 18);
        x.fillStyle = "rgba(0,0,0,0.22)"; x.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        var g = x.createLinearGradient(wx, wy, wx, wy + wh);
        g.addColorStop(0, "#3d5770"); g.addColorStop(0.5, "#1d2b3a"); g.addColorStop(1, "#101924");
        x.fillStyle = g; x.fillRect(wx, wy, ww, wh);
        // Soft curtains/blinds inside residential windows for lived-in warmth.
        if (st.mode === "wood" || idx === 2 || idx === 5) {
          x.fillStyle = "rgba(242,236,220,0.22)";
          x.fillRect(wx, wy, 14, wh * 0.72); x.fillRect(wx + ww - 14, wy, 14, wh * 0.72);
        } else if (idx === 3) {
          x.fillStyle = "rgba(235,232,224,0.16)"; x.fillRect(wx, wy, ww, wh * 0.28);
        }
        // Crisp diagonal sky reflection across glass.
        x.fillStyle = "rgba(220,240,255,0.16)";
        x.beginPath(); x.moveTo(wx + 8, wy); x.lineTo(wx + 36, wy); x.lineTo(wx + 12, wy + wh); x.lineTo(wx, wy + wh); x.closePath(); x.fill();
        // Window mullions (spröjs).
        x.fillStyle = st.frame;
        x.fillRect(wx + ww / 2 - 2.5, wy, 5, wh);
        if (st.mullion) x.fillRect(wx, wy + wh * 0.44, ww, 4.5);
        // Crisp metal/stone sill + subtle top drip cap.
        x.fillStyle = "#d2cec6"; x.fillRect(wx - 10, wy + wh + 5, ww + 20, 6);
        x.fillStyle = "rgba(0,0,0,0.14)"; x.fillRect(wx - 9, wy - 11, ww + 18, 3);
      }

      // --- Ground-floor entrance / shopfront cell ---
      paintWall(st, cx, cyD, idx + 11);
      if (st.mode === "wood") {
        // Classic Swedish villa front door (ytterdörr) with glass pane, doorstep & porch lamp.
        var dx0 = cx + 82, dy0 = cyD + 66, dw = 92, dh = 180;
        x.fillStyle = st.frame; x.fillRect(dx0 - 10, dy0 - 10, dw + 20, dh + 10);
        x.fillStyle = st.door; x.fillRect(dx0, dy0, dw, dh);
        x.fillStyle = "rgba(0,0,0,0.18)"; x.strokeStyle = "rgba(255,255,255,0.12)"; x.lineWidth = 3;
        x.strokeRect(dx0 + 14, dy0 + 96, dw - 28, 66);
        var dg = x.createLinearGradient(dx0, dy0 + 14, dx0, dy0 + 82);
        dg.addColorStop(0, "#6384a0"); dg.addColorStop(1, "#243544");
        x.fillStyle = st.frame; x.fillRect(dx0 + 18, dy0 + 16, dw - 36, 62);
        x.fillStyle = dg; x.fillRect(dx0 + 23, dy0 + 21, dw - 46, 52);
        x.fillStyle = "#d8b468"; x.fillRect(dx0 + dw - 18, dy0 + 96, 8, 18);   // brass door handle
        x.fillStyle = "#fff2c2"; x.beginPath(); x.arc(dx0 + dw + 22, dy0 + 30, 8, 0, 7); x.fill();   // porch lamp
        x.fillStyle = "#aba79f"; x.fillRect(dx0 - 18, cyD + S - 14, dw + 36, 14);                    // concrete step
      } else if (st.mode === "commercial") {
        // Wide modern retail glass storefront + sleek dark-steel entrance canopy.
        var rx0 = cx + 12, ry0 = cyD + 52, rw = 232, rh = 196;
        x.fillStyle = "#242a32"; x.fillRect(rx0 - 4, ry0 - 4, rw + 8, rh + 4);
        var rg2 = x.createLinearGradient(rx0, ry0, rx0, ry0 + rh);
        rg2.addColorStop(0, "#46657e"); rg2.addColorStop(0.55, "#243646"); rg2.addColorStop(1, "#16202a");
        x.fillStyle = rg2; x.fillRect(rx0 + 4, ry0 + 8, rw - 8, rh - 12);
        x.fillStyle = "rgba(255,238,200,0.16)"; x.fillRect(rx0 + 14, ry0 + 44, rw * 0.42, rh - 54);
        x.fillStyle = "#242a32"; x.fillRect(rx0 + rw * 0.48, ry0 + 8, 6, rh - 8);
        x.fillStyle = "#242a32"; x.fillRect(rx0 + rw * 0.72, ry0 + 8, 6, rh - 8);
        x.fillStyle = "#cfd4da"; x.fillRect(rx0 + rw * 0.57, ry0 + 106, 5, 24); x.fillRect(rx0 + rw * 0.63, ry0 + 106, 5, 24);
        x.fillStyle = "#2f3742"; x.fillRect(rx0 - 8, ry0 - 16, rw + 16, 20);
        x.fillStyle = "rgba(0,0,0,0.28)"; x.fillRect(rx0 - 8, ry0 + 4, rw + 16, 10);
      } else {
        // Town building entrance / shopfront display with dark awning & warm interior glass.
        var sx0 = cx + 26, sy0 = cyD + 60, sw = 204, sh = 188;
        x.fillStyle = "#2b323a"; x.fillRect(sx0 - 4, sy0 - 4, sw + 8, sh + 4);
        var sg = x.createLinearGradient(sx0, sy0, sx0, sy0 + sh);
        sg.addColorStop(0, "#4c6a84"); sg.addColorStop(0.55, "#283948"); sg.addColorStop(1, "#1b242d");
        x.fillStyle = sg; x.fillRect(sx0 + 6, sy0 + 10, sw - 12, sh - 16);
        x.fillStyle = "rgba(255,235,195,0.15)"; x.fillRect(sx0 + 14, sy0 + 48, sw * 0.52, sh - 62);
        x.fillStyle = "#2b323a"; x.fillRect(sx0 + sw * 0.64, sy0 + 10, 8, sh - 10);                  // entrance mullion
        x.fillStyle = "#cfd4da"; x.fillRect(sx0 + sw * 0.64 + 14, sy0 + 108, 6, 22);                 // steel handle
        // Crisp dark-teal/charcoal shop awning bar across the top.
        x.fillStyle = idx % 2 ? "#254952" : "#3a404a"; x.fillRect(sx0 - 8, sy0 - 18, sw + 16, 22);
        x.fillStyle = "rgba(0,0,0,0.22)"; x.fillRect(sx0 - 8, sy0 + 4, sw + 16, 8);
      }
    });
    var tex = new T.CanvasTexture(cv);
    if (T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = Math.min(4, renderer ? renderer.capabilities.getMaxAnisotropy() : 1);
    facadeMat = keep(new T.MeshLambertMaterial({ map: tex, vertexColors: true, side: T.DoubleSide, emissive: night ? 0x261e12 : 0x000000 }));
    return facadeMat;
  }
  function ribbon(pos, pts, w, y) {
    // Cut into pieces of at most 6 m, so the road bends with the hills.
    var fine = [pts[0]];
    for (var k = 1; k < pts.length; k++) {
      var p0 = pts[k - 1], p1 = pts[k], m = Math.ceil(Math.hypot(p1.x - p0.x, p1.y - p0.y) / 6);
      for (var q = 1; q <= m; q++) fine.push({ x: p0.x + (p1.x - p0.x) * q / m, y: p0.y + (p1.y - p0.y) * q / m });
    }
    pts = fine;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
      if (l < 0.05) continue;
      var ux = dx / l, uy = dy / l, e = w * 0.3, nx = -uy * w / 2, ny = ux * w / 2;
      var ax = a.x - ux * e, ay = a.y - uy * e, bx = b.x + ux * e, by = b.y + uy * e;
      pos.push(ax + nx, y, ay + ny, bx + nx, y, by + ny, bx - nx, y, by - ny, ax + nx, y, ay + ny, bx - nx, y, by - ny, ax - nx, y, ay - ny);
    }
  }
  function flatMesh(pos, color) {
    var g = new T.BufferGeometry(), nrm = [];
    for (var i = 0; i < pos.length; i += 3) nrm.push(0, 1, 0);
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(nrm, 3));
    return new T.Mesh(g, new T.MeshLambertMaterial({ color: color, side: T.DoubleSide }));
  }
  var mapPieces = 0, G3 = null;
  function buildMapRoads(api, A, p) {
    if (mapRoads) mapRoads.forEach(drop);
    var walk = [], asph = [], cyc = [], foot = [], rbal = [], rail = [], parkPos = [], watPos = [], indPos = [], r = MAP_R + 150;
    // Draw every map road (including the driven one) below the opaque painted ground plane (y = 0),
    // so the road ahead continues seamlessly out to 500 m instead of cutting off into grass at ~100 m.
    A.edges.concat(A.lines || []).forEach(function (e) {
      var P = e.dpts || e.pts;   // as the map has it: a roundabout's ring, and the roads ending at it
      if (!P.some(function (q) { return Math.abs(q.x - p.x) < r && Math.abs(q.y - p.y) < r; })) return;
      var w = api.roadWidth(e), wk = e.ring ? 0 : api.walkWidth(e);
      if (wk > 0) ribbon(walk, P, w + wk, -0.19);
      ribbon(asph, P, w, -0.14);
    });
    (A.turns || []).forEach(function (tn) {
      if (Math.abs(tn.x - p.x) > r || Math.abs(tn.y - p.y) > r) return;
      for (var ti = 0; ti < 10; ti++) {
        var a0 = ti * Math.PI / 5, a1 = (ti + 1) * Math.PI / 5;
        walk.push(tn.x, -0.19, tn.y, tn.x + Math.cos(a0) * 8.4, -0.19, tn.y + Math.sin(a0) * 8.4, tn.x + Math.cos(a1) * 8.4, -0.19, tn.y + Math.sin(a1) * 8.4);
        asph.push(tn.x, -0.14, tn.y, tn.x + Math.cos(a0) * 7.8, -0.14, tn.y + Math.sin(a0) * 7.8, tn.x + Math.cos(a1) * 7.8, -0.14, tn.y + Math.sin(a1) * 7.8);
      }
    });
    // Distant parking lots, industrial areas and rivers/water (past the 95 m painted ground square), so parked cars never sit on grass.
    (A.lands || []).forEach(function (l) {
      if ((l.k !== "parking" && l.k !== "water" && l.k !== "ind") || l.pts.length < 3) return;
      if (l.bb[2] < p.x - r || l.bb[0] > p.x + r || l.bb[3] < p.y - r || l.bb[1] > p.y + r) return;
      var dst = l.k === "parking" ? parkPos : l.k === "water" ? watPos : indPos;
      var yL = l.k === "parking" ? -0.21 : l.k === "water" ? -0.22 : -0.23;
      var tris = T.ShapeUtils.triangulateShape(l.pts.map(function (q) { return new T.Vector2(q.x, q.y); }), []);
      tris.forEach(function (tr) {
        tr.forEach(function (ix) { dst.push(l.pts[ix].x, yL, l.pts[ix].y); });
      });
    });
    (A.paths || []).forEach(function (pt) {
      if (pt.bb[2] < p.x - r || pt.bb[0] > p.x + r || pt.bb[3] < p.y - r || pt.bb[1] > p.y + r) return;
      if (pt.k === "cycleway") ribbon(cyc, pt.pts, 2.4, -0.16);
      else ribbon(foot, pt.pts, 1.7, -0.17);
    });
    (A.rails || []).forEach(function (rl) {
      if (rl.bb[2] < p.x - r || rl.bb[0] > p.x + r || rl.bb[3] < p.y - r || rl.bb[1] > p.y + r) return;
      ribbon(rbal, rl.pts, 4.2, -0.18); ribbon(rail, rl.pts, 1.6, -0.15);
    });
    mapRoads = [flatMesh(walk, api.COL.walk), flatMesh(asph, api.COL.asph)];
    if (indPos.length) mapRoads.push(flatMesh(indPos, snowy ? "#b6bbc0" : "#95988e"));
    if (parkPos.length) mapRoads.push(flatMesh(parkPos, snowy ? "#686e75" : "#585d64"));
    if (watPos.length) {
      var wg = new T.BufferGeometry(), wn = [];
      for (var wi = 0; wi < watPos.length; wi += 3) wn.push(0, 1, 0);
      wg.setAttribute("position", new T.Float32BufferAttribute(watPos, 3)); wg.setAttribute("normal", new T.Float32BufferAttribute(wn, 3));
      mapRoads.push(new T.Mesh(wg, new T.MeshPhongMaterial({ color: 0x1d3c4a, specular: 0x5c8296, shininess: 45, side: T.DoubleSide })));
    }
    if (cyc.length) mapRoads.push(flatMesh(cyc, snowy ? "#7a8088" : "#6c6160"));
    if (foot.length) mapRoads.push(flatMesh(foot, "#b8b3a6"));
    if (rbal.length) mapRoads.push(flatMesh(rbal, "#8a8074"));
    if (rail.length) mapRoads.push(flatMesh(rail, "#3c3f44"));
    mapRoads.forEach(function (m) { markNoCull(m); scene.add(m); });
    mapAt = { x: p.x, y: p.y };
  }
  var busParts = null;
  function osmStyleIdx(col, fallback) {
    if (!col) return fallback;
    var s = col.toLowerCase();
    if (/red|maroon|crimson|falun/.test(s)) return 0;
    if (/yellow|gold|ochre|amber/.test(s)) return 1;
    if (/white|ivory|snow/.test(s)) return 2;
    if (/brick|orange|brown|terracotta|rust/.test(s)) return 3;
    if (/blue|slate|navy/.test(s)) return 4;
    if (/beige|tan|sand|cream|wheat/.test(s)) return 5;
    if (/grey|gray|silver/.test(s)) return 6;
    if (/green|olive|sage/.test(s)) return 7;
    if (s[0] === "#" && s.length === 7) {
      var r = parseInt(s.slice(1, 3), 16), g = parseInt(s.slice(3, 5), 16), b = parseInt(s.slice(5, 7), 16);
      if (r > g + 35 && r > b + 35) return g > 110 ? 3 : 0;
      if (r > 180 && g > 155 && b < 130) return 1;
      if (b > r + 15) return 4;
      if (g > r + 15) return 7;
      if (r > 205 && g > 200 && b > 190) return 2;
      if (r > 165 && g > 145) return 5;
      return 6;
    }
    return fallback;
  }
  function pushPart(pos, nrm, col, geo, cx, cy, cz, ca, sa, lx0, ly0, lz0, sx, sy, sz, cObj) {
    var P2 = geo.attributes.position.array, N2 = geo.attributes.normal.array;
    for (var i = 0; i < P2.length; i += 3) {
      var lx = P2[i] * sx + lx0, ly = P2[i + 1] * sy + ly0, lz = P2[i + 2] * sz + lz0;
      pos.push(cx + lx * ca - lz * sa, cy + ly, cz + lx * sa + lz * ca);
      var nxl = N2[i], nzl = N2[i + 2];
      nrm.push(nxl * ca - nzl * sa, N2[i + 1], nxl * sa + nzl * ca);
      col.push(cObj.r, cObj.g, cObj.b);
    }
  }
  function buildTile(api, A, tx, ty) {
    var pos = [], nrm = [], col = [], wPos = [], wNrm = [], wCol = [], wUv = [], hidden = 0, COL = api.COL;
    var hs = api.housesNear(A, tx * TILE + TILE / 2, ty * TILE + TILE / 2, TILE / 2, true).filter(function (h) {
      return Math.floor(h.cx / TILE) === tx && Math.floor(h.cy / TILE) === ty;
    });
    var plinthCol = new T.Color(0x74716c), flatRoofCols = [new T.Color(0x464b52), new T.Color(0x55524c), new T.Color(0x3b4047)];
    var indStyles = [6, 6, 2, 3];
    var facadeBaseCols = [0x9c3b32, 0xd9be78, 0xe0dbd0, 0xa85d46, 0x8c9ea8, 0xcbb99f, 0xe6e3da, 0x9aa893].map(function (c) { return new T.Color(c); });
    if (!treeParts) {
      var lg = new T.IcosahedronGeometry(1, 1).toNonIndexed(), lpos = lg.attributes.position;
      for (var li = 0; li < lpos.count; li++) {
        var lx = lpos.getX(li), ly = lpos.getY(li), lz = lpos.getZ(li);
        var ls = 1 + 0.16 * Math.sin(lx * 5.1 + ly * 3.7) * Math.cos(lz * 4.3);
        lpos.setXYZ(li, lx * ls, ly * ls, lz * ls);
      }
      lg.computeVertexNormals();
      var sg2 = new T.ConeGeometry(1, 1, 10, 1, true).toNonIndexed(), spos = sg2.attributes.position;
      for (var si = 0; si < spos.count; si++) {
        var sx2 = spos.getX(si), sy2 = spos.getY(si), sz2 = spos.getZ(si);
        if (sy2 < 0) {
          var sIdx = Math.round(Math.atan2(sz2, sx2) * 5 / Math.PI);
          var sr2 = 1 + ((sIdx & 1) ? 0.18 : -0.14);
          spos.setXYZ(si, sx2 * sr2, sy2 - 0.11, sz2 * sr2);
        }
      }
      sg2.computeVertexNormals();
      treeParts = {
        crown: keep(lg),
        trunk: keep(new T.CylinderGeometry(0.13, 0.24, 1.0, 7).toNonIndexed()),
        spruce: keep(sg2)
      };
    }
    hs.forEach(function (h) {
      if (h.hide) { hidden++; return; }
      var P = h.pts, n = P.length, area = 0, i;
      for (i = 0; i < n; i++) { var a = P[i], b = P[(i + 1) % n]; area += a.x * b.y - b.x * a.y; }
      var big = Math.abs(area) / 2, sgn = area > 0 ? 1 : -1;
      var bt = h.btype || "";
      var isChurch = bt === "church" || bt === "chapel";
      var isFuel = bt === "fuel";
      var isShed = bt === "garage" || bt === "garages" || bt === "shed" || bt === "carport" || bt === "outbuilding" || big < 48;
      var isInd = bt === "industrial" || bt === "warehouse" || bt === "retail" || bt === "commercial" || bt === "supermarket" || big > 850;
      var isApt = bt === "apartments" || bt === "office" || bt === "school" || bt === "hospital" || bt === "public";
      if (isFuel) {
        // Petrol station canopy on slim columns instead of a solid block.
        var trisF = T.ShapeUtils.triangulateShape(P.map(function (q) { return new T.Vector2(q.x, q.y); }), []);
        var fcTop = new T.Color(0xeceef2), fcTrim = new T.Color(0xd83a32), fcCol = new T.Color(0xc8ccd2);
        trisF.forEach(function (tr) {
          tr.forEach(function (ix) { pos.push(P[ix].x, 4.9, P[ix].y); nrm.push(0, 1, 0); col.push(fcTop.r, fcTop.g, fcTop.b); });
        });
        for (i = 0; i < n; i++) {
          var fa = P[i], fb = P[(i + 1) % n], fdx = fb.x - fa.x, fdy = fb.y - fa.y, fl = Math.hypot(fdx, fdy) || 1;
          var fnx = fdy / fl * sgn, fnz = -fdx / fl * sgn;
          pos.push(fa.x, 4.2, fa.y, fb.x, 4.2, fb.y, fb.x, 4.9, fb.y, fa.x, 4.2, fa.y, fb.x, 4.9, fb.y, fa.x, 4.9, fa.y);
          for (var fk = 0; fk < 6; fk++) { nrm.push(fnx, 0, fnz); col.push(fcTrim.r, fcTrim.g, fcTrim.b); }
          var px = fa.x * 0.78 + h.cx * 0.22, pz = fa.y * 0.78 + h.cy * 0.22;
          if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
          pushPart(pos, nrm, col, busParts.box, px, 0, pz, 1, 0, 0, 2.1, 0, 0.36, 4.2, 0.36, fcCol);
        }
        return;
      }
      var plinth = isShed ? 0.25 : 0.48, floors, H;
      if (isChurch) {
        floors = 2; H = 8.5;
      } else if (h.h) {
        H = Math.max(3.0, h.h);
        floors = Math.max(1, Math.min(9, Math.round((H - plinth) / 3.0)));
      } else if (isShed) {
        floors = 1; H = 2.85 + (h.id % 3) * 0.22;
      } else if (isApt) {
        floors = 3 + (h.id % 3); H = plinth + floors * 3.0;
      } else if (isInd) {
        floors = big > 650 ? 2 : 1 + (h.id % 2); H = plinth + floors * 3.4;
      } else if (big < 240) {
        floors = (h.id % 3 === 0) ? 2 : 1; H = plinth + floors * 2.85;
      } else if (big < 620) {
        floors = 3 + (h.id % 2); H = plinth + floors * 3.0;
      } else {
        floors = 2 + (h.id % 3); H = plinth + floors * 3.1;
      }
      var defStyle = isChurch ? 3 : isInd ? indStyles[h.id % indStyles.length] :
        (!isShed && floors === 1 && big >= 65 && big < 220) ? [3, 3, 0, 2, 3, 5, 1, 7][h.id % 8] : (h.id % 8);
      var styleIdx = osmStyleIdx(h.col, defStyle);
      var colIdx = styleIdx % 4, rowIdx = Math.floor(styleIdx / 4), pad = 0.006;
      var uCell0 = colIdx * 0.25 + pad, uCell1 = (colIdx + 1) * 0.25 - pad;
      var uBlank1 = uCell0 + 0.022;
      // Top half of atlas (v 0.5..1.0): windows; bottom half (v 0.0..0.5): ground-floor doors / shopfronts.
      var vWin0 = (3 - rowIdx) * 0.25 + pad, vWin1 = (4 - rowIdx) * 0.25 - pad;
      var vDoor0 = (1 - rowIdx) * 0.25 + pad, vDoor1 = (2 - rowIdx) * 0.25 - pad;
      var shade = 0.94 + ((h.id * 17) % 11) * 0.01;
      var snowRoofCol = new T.Color(0xe6ecf0);
      var rc = isChurch ? new T.Color(0x3a5a4e) : (isInd || big >= 360) ? flatRoofCols[h.id % flatRoofCols.length].clone() : new T.Color(COL.roofs[Math.floor(h.id / 7) % COL.roofs.length]);
      if (snowy) rc.lerp(snowRoofCol, isChurch ? 0.35 : 0.68);
      var isWoodVilla = !isShed && !isInd && !isChurch && (styleIdx === 0 || styleIdx === 1 || styleIdx === 4 || styleIdx === 7);
      var trimCol = new T.Color(0xf2f0e8), balcSlab = new T.Color(0xd0cdc5), balcRail = new T.Color(0x3a424c);
      var chimCol = new T.Color(h.id % 2 ? 0x8b4636 : 0x3a3f46), chimCap = new T.Color(0x22262b);
      var flH = (H - plinth) / floors;
      // Pick the longest wall for the front door / balconies.
      var doorEdge = 0, maxEdgeL = 0;
      for (i = 0; i < n; i++) {
        var el0 = Math.hypot(P[(i + 1) % n].x - P[i].x, P[(i + 1) % n].y - P[i].y);
        if (el0 > maxEdgeL) { maxEdgeL = el0; doorEdge = i; }
      }
      for (i = 0; i < n; i++) {
        var A0 = P[i], B0 = P[(i + 1) % n], dx = B0.x - A0.x, dy = B0.y - A0.y, l = Math.hypot(dx, dy) || 1;
        var nx = dy / l * sgn, nz = -dx / l * sgn;
        // Concrete/stone foundation plinth.
        pos.push(A0.x, 0, A0.y, B0.x, 0, B0.y, B0.x, plinth, B0.y, A0.x, 0, A0.y, B0.x, plinth, B0.y, A0.x, plinth, A0.y);
        for (var kp = 0; kp < 6; kp++) { nrm.push(nx, 0, nz); col.push(plinthCol.r, plinthCol.g, plinthCol.b); }
        // White Swedish corner boards (vita knutbrädor) on wooden villas.
        if (isWoodVilla && n <= 8) {
          if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
          pushPart(pos, nrm, col, busParts.box, A0.x, plinth, A0.y, 1, 0, 0, (H - plinth) * 0.5, 0, 0.17, H - plinth, 0.17, trimCol);
        }
        // Facade walls split into realistic bays & floors; narrow walls or shed short walls stay blind (no squished windows).
        var blind = l < 2.2 || (isShed && l < 3.4);
        var bays = blind ? 1 : Math.max(1, Math.min(24, Math.round(l / (isInd ? 4.2 : 2.7))));
        var u0 = uCell0, u1 = blind ? uBlank1 : uCell1;
        var doorBay = (!isShed && !isChurch && !blind && i === doorEdge) ? Math.floor(bays / 2) : -1;
        for (var f = 0; f < floors; f++) {
          var y0 = plinth + f * flH, y1 = y0 + flH;
          var sh0 = shade * (f === 0 ? 0.90 : 0.97), sh1 = shade;
          for (var bq = 0; bq < bays; bq++) {
            var t0 = bq / bays, t1 = (bq + 1) / bays;
            var x0 = A0.x + dx * t0, z0 = A0.y + dy * t0, x1 = A0.x + dx * t1, z1 = A0.y + dy * t1;
            var useDoor = f === 0 && (bq === doorBay || (!isWoodVilla && !isShed && !isChurch && !blind && floors >= 3 && (bq % 2 === 1)));
            var v0 = useDoor ? vDoor0 : vWin0, v1 = useDoor ? vDoor1 : vWin1;
            wPos.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0);
            wUv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
            wCol.push(sh0, sh0, sh0, sh0, sh0, sh0, sh1, sh1, sh1, sh0, sh0, sh0, sh1, sh1, sh1, sh1, sh1, sh1);
            for (var kw = 0; kw < 6; kw++) wNrm.push(nx, 0, nz);
            // Swedish concrete & steel balconies on upper floors of Eskilstuna apartment blocks.
            if (f >= 1 && floors >= 3 && !isInd && !isChurch && !blind && i === doorEdge && l >= 9 && (bq % 2 === (h.id % 2)) && bays >= 3) {
              var bmx = (x0 + x1) * 0.5 + nx * 0.55, bmz = (z0 + z1) * 0.5 + nz * 0.55;
              if (!api.onStreet || !api.onStreet(A, bmx, bmz, 0.8)) {
                if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
                var ba = Math.atan2(dy, dx), bca = Math.cos(ba), bsa = Math.sin(ba), bw = Math.min(2.5, (l / bays) * 0.78);
                pushPart(pos, nrm, col, busParts.box, bmx, y0, bmz, bca, bsa, 0, 0.09, 0, bw, 0.16, 1.05, balcSlab);
                pushPart(pos, nrm, col, busParts.box, bmx, y0, bmz, bca, bsa, 0, 0.62, -0.50 * sgn, bw, 0.88, 0.08, balcRail);
                pushPart(pos, nrm, col, busParts.box, bmx, y0, bmz, bca, bsa, -bw * 0.48, 0.62, 0, 0.08, 0.88, 1.02, balcRail);
                pushPart(pos, nrm, col, busParts.box, bmx, y0, bmz, bca, bsa, bw * 0.48, 0.62, 0, 0.08, 0.88, 1.02, balcRail);
              }
            }
          }
        }
      }
      var addTri = function (ax, ay, az, bx, by, bz, cx2, cy2, cz2, cObj, flipUp) {
        var ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx2 - ax, vy = cy2 - ay, vz = cz2 - az;
        var fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx, fl = Math.hypot(fx, fy, fz) || 1;
        if (flipUp && fy < 0) { fx = -fx; fy = -fy; fz = -fz; }
        pos.push(ax, ay, az, bx, by, bz, cx2, cy2, cz2);
        for (var k2 = 0; k2 < 3; k2++) { nrm.push(fx / fl, fy / fl, fz / fl); col.push(cObj.r, cObj.g, cObj.b); }
      };
      var flatGarage = isShed && (h.id % 3 !== 0);
      if (n === 4 && big < 360 && !isInd && !isChurch && !flatGarage) {
        // Authentic Swedish gable roof (sadeltak) with overhanging eaves (takfot), gable walls & brick chimney.
        var l01 = Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y), l12 = Math.hypot(P[2].x - P[1].x, P[2].y - P[1].y);
        var o = l01 >= l12 ? 0 : 1;
        var p0 = P[o], p1 = P[(o + 1) % 4], p2 = P[(o + 2) % 4], p3 = P[(o + 3) % 4];
        var r0x = (p0.x + p3.x) * 0.5, r0z = (p0.y + p3.y) * 0.5, r1x = (p1.x + p2.x) * 0.5, r1z = (p1.y + p2.y) * 0.5;
        var span = Math.min(l01, l12), topG = H + Math.min(isShed ? 1.15 : 3.4, span * (isShed ? 0.22 : floors === 1 ? 0.42 : 0.34));
        var wc = facadeBaseCols[styleIdx];
        // Extend roof edges outward for realistic overhanging eaves.
        var rxD = r1x - r0x, rzD = r1z - r0z, rL = Math.hypot(rxD, rzD) || 1, rux = rxD / rL, ruz = rzD / rL;
        var ovR = isShed ? 0.16 : 0.28, ovE = isShed ? 0.22 : 0.38;
        var s0x = p0.x - r0x, s0z = p0.y - r0z, s0l = Math.hypot(s0x, s0z) || 1;
        var s3x = p3.x - r0x, s3z = p3.y - r0z, s3l = Math.hypot(s3x, s3z) || 1;
        var eH = H - 0.12;
        var e0x = p0.x + s0x / s0l * ovE - rux * ovR, e0z = p0.y + s0z / s0l * ovE - ruz * ovR;
        var e1x = p1.x + s0x / s0l * ovE + rux * ovR, e1z = p1.y + s0z / s0l * ovE + ruz * ovR;
        var e2x = p2.x + s3x / s3l * ovE + rux * ovR, e2z = p2.y + s3z / s3l * ovE + ruz * ovR;
        var e3x = p3.x + s3x / s3l * ovE - rux * ovR, e3z = p3.y + s3z / s3l * ovE - ruz * ovR;
        var rr0x = r0x - rux * ovR, rr0z = r0z - ruz * ovR, rr1x = r1x + rux * ovR, rr1z = r1z + ruz * ovR;
        addTri(e0x, eH, e0z, e1x, eH, e1z, rr1x, topG, rr1z, rc, true);
        addTri(e0x, eH, e0z, rr1x, topG, rr1z, rr0x, topG, rr0z, rc, true);
        addTri(e2x, eH, e2z, e3x, eH, e3z, rr0x, topG, rr0z, rc, true);
        addTri(e2x, eH, e2z, rr0x, topG, rr0z, rr1x, topG, rr1z, rc, true);
        addTri(p3.x, H, p3.y, p0.x, H, p0.y, r0x, topG, r0z, wc, false);
        addTri(p1.x, H, p1.y, p2.x, H, p2.y, r1x, topG, r1z, wc, false);
        // White Swedish gable bargeboards (vindskivor) and ridge cap (nockpanna).
        var bhD = 0.16;
        [[e0x, e3x, e0z, e3z, rr0x, rr0z, -1], [e1x, e2x, e1z, e2z, rr1x, rr1z, 1]].forEach(function (gb) {
          var gx = gb[6] * rux * 0.02, gz = gb[6] * ruz * 0.02;
          addTri(gb[0] + gx, eH, gb[2] + gz, gb[4] + gx, topG, gb[5] + gz, gb[4] + gx, topG - bhD, gb[5] + gz, trimCol, false);
          addTri(gb[0] + gx, eH, gb[2] + gz, gb[4] + gx, topG - bhD, gb[5] + gz, gb[0] + gx, eH - bhD, gb[2] + gz, trimCol, false);
          addTri(gb[1] + gx, eH, gb[3] + gz, gb[4] + gx, topG, gb[5] + gz, gb[4] + gx, topG - bhD, gb[5] + gz, trimCol, false);
          addTri(gb[1] + gx, eH, gb[3] + gz, gb[4] + gx, topG - bhD, gb[5] + gz, gb[1] + gx, eH - bhD, gb[3] + gz, trimCol, false);
        });
        if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
        var rAng = Math.atan2(rzD, rxD), rCa = Math.cos(rAng), rSa = Math.sin(rAng);
        pushPart(pos, nrm, col, busParts.box, (rr0x + rr1x) * 0.5, topG, (rr0z + rr1z) * 0.5, rCa, rSa, 0, 0.02, 0, rL + ovR * 2, 0.10, 0.22, new T.Color(0x2b3036));
        // Classic Swedish brick/metal chimney on residential villas.
        if (!isShed && big >= 65 && (h.id % 3 !== 0)) {
          if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
          var chX = r0x * 0.65 + r1x * 0.35 + (s0x / s0l) * 0.6, chZ = r0z * 0.65 + r1z * 0.35 + (s0z / s0l) * 0.6;
          pushPart(pos, nrm, col, busParts.box, chX, topG - 0.5, chZ, 1, 0, 0, 0.72, 0, 0.60, 1.45, 0.60, chimCol);
          pushPart(pos, nrm, col, busParts.box, chX, topG + 0.96, chZ, 1, 0, 0, 0.06, 0, 0.70, 0.10, 0.70, chimCap);
        }
        // Rooftop solar panels on ~15% of pitched roofs.
        if (!isShed && !isChurch && big >= 70 && (h.id % 7 === 0)) {
          var solC = new T.Color(0x1b2c46), solRim = new T.Color(0xb4bcc4);
          var spOn = function (u, v, off) {
            var bx = r0x + rxD * u, bz = r0z + rzD * u;
            return [bx + (e0x - rr0x) * v, topG + (eH - topG) * v + off, bz + (e0z - rr0z) * v];
          };
          var q0 = spOn(0.24, 0.68, 0.07), q1 = spOn(0.76, 0.68, 0.07), q2 = spOn(0.76, 0.22, 0.07), q3 = spOn(0.24, 0.22, 0.07);
          addTri(q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2], solC, true);
          addTri(q0[0], q0[1], q0[2], q2[0], q2[1], q2[2], q3[0], q3[1], q3[2], solC, true);
          var r0s = spOn(0.22, 0.70, 0.05), r1s = spOn(0.78, 0.70, 0.05), r2s = spOn(0.78, 0.20, 0.05), r3s = spOn(0.22, 0.20, 0.05);
          addTri(r0s[0], r0s[1], r0s[2], r1s[0], r1s[1], r1s[2], r2s[0], r2s[1], r2s[2], solRim, true);
          addTri(r0s[0], r0s[1], r0s[2], r2s[0], r2s[1], r2s[2], r3s[0], r3s[1], r3s[2], solRim, true);
        }
      } else if (((big < 360 && !isInd) || isChurch) && !flatGarage) {
        // Hip roof rising to centre; churches also get a tall Swedish tower with copper spire.
        var cx = 0, cz = 0;
        P.forEach(function (q) { cx += q.x; cz += q.y; }); cx /= n; cz /= n;
        var top = H + Math.min(isChurch ? 6.5 : isShed ? 1.1 : 3.4, (isChurch ? 0.42 : isShed ? 0.16 : 0.30) * Math.sqrt(big));
        for (i = 0; i < n; i++) {
          var a1 = P[i], b1 = P[(i + 1) % n];
          addTri(a1.x, H, a1.y, b1.x, H, b1.y, cx, top, cz, rc, true);
        }
        if (isChurch) {
          if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
          var twC = facadeBaseCols[styleIdx], spC = new T.Color(0x2f5347);
          pushPart(pos, nrm, col, busParts.box, cx, H, cz, 1, 0, 0, 6.5, 0, 5.2, 13.0, 5.2, twC);
          var spTop = H + 26.0, twY = H + 13.0, hwT = 2.7;
          [[cx - hwT, cz - hwT, cx + hwT, cz - hwT], [cx + hwT, cz - hwT, cx + hwT, cz + hwT],
           [cx + hwT, cz + hwT, cx - hwT, cz + hwT], [cx - hwT, cz + hwT, cx - hwT, cz - hwT]].forEach(function (s) {
            addTri(s[0], twY, s[1], s[2], twY, s[3], cx, spTop, cz, spC, true);
          });
        }
      } else {
        var tris = T.ShapeUtils.triangulateShape(P.map(function (q) { return new T.Vector2(q.x, q.y); }), []);
        tris.forEach(function (t) {
          t.forEach(function (ix) { pos.push(P[ix].x, H, P[ix].y); nrm.push(0, 1, 0); col.push(rc.r, rc.g, rc.b); });
        });
        // Raised roof parapet rim (or dark garage fascia) and rooftop HVAC/skylight units on larger flat-roofed blocks.
        if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
        var parCol = new T.Color(flatGarage ? 0x282c32 : 0x63686f);
        for (i = 0; i < n; i++) {
          var pa = P[i], pb = P[(i + 1) % n], pdx = pb.x - pa.x, pdy = pb.y - pa.y, pl = Math.hypot(pdx, pdy);
          if (pl < 1.2) continue;
          var pnx = pdy / pl * sgn, pnz = -pdx / pl * sgn, pang = Math.atan2(pdy, pdx);
          pushPart(pos, nrm, col, busParts.box, (pa.x + pb.x) * 0.5 - pnx * (flatGarage ? 0.05 : 0.18), H, (pa.y + pb.y) * 0.5 - pnz * (flatGarage ? 0.05 : 0.18), Math.cos(pang), Math.sin(pang), 0, flatGarage ? 0.08 : 0.24, 0, pl + 0.12, flatGarage ? 0.22 : 0.48, flatGarage ? 0.18 : 0.36, parCol);
        }
        if (big > 500) {
          var hvacC = new T.Color(0x7c838b), hvacD = new T.Color(0x41474e);
          pushPart(pos, nrm, col, busParts.box, h.cx, H, h.cy, 1, 0, 0, 0.45, 0, 3.2, 0.9, 2.4, hvacC);
          pushPart(pos, nrm, col, busParts.box, h.cx + 4.2, H, h.cy - 2.6, 1, 0, 0, 0.32, 0, 2.2, 0.65, 1.8, hvacD);
        }
      }
      // Swedish front-yard fence (trästaket) or trimmed hedge (häck) facing the nearest street on residential villas.
      if (!isShed && !isInd && !isChurch && big >= 55 && big < 280 && api.onStreet && (h.id % 6 !== 0)) {
        var bestE = null, bestSc = -1;
        for (i = 0; i < n; i++) {
          var ea = P[i], eb = P[(i + 1) % n], edx = eb.x - ea.x, edy = eb.y - ea.y, elen = Math.hypot(edx, edy);
          if (elen < 4.5 || elen > 24) continue;
          var emx = (ea.x + eb.x) * 0.5, emz = (ea.y + eb.y) * 0.5;
          var eox = edy / elen * sgn, eoz = -edx / elen * sgn;
          var nearRoad = api.onStreet(A, emx + eox * 7, emz + eoz * 7, 3.5) || api.onStreet(A, emx + eox * 12, emz + eoz * 12, 4.0);
          var sc = (nearRoad ? 100 : 0) + elen;
          if (sc > bestSc) { bestSc = sc; bestE = { a: ea, b: eb, dx: edx, dy: edy, len: elen, mx: emx, mz: emz, ox: eox, oz: eoz }; }
        }
        if (bestE) {
          if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
          var fa = Math.atan2(bestE.dy, bestE.dx), fca = Math.cos(fa), fsa = Math.sin(fa);
          var offD = 3.2;
          var fx0 = bestE.mx + bestE.ox * offD, fz0 = bestE.mz + bestE.oz * offD;
          if (api.onStreet(A, fx0, fz0, 1.4)) { offD = 2.0; fx0 = bestE.mx + bestE.ox * offD; fz0 = bestE.mz + bestE.oz * offD; }
          var e1x = fx0 - fca * bestE.len * 0.44, e1z = fz0 - fsa * bestE.len * 0.44;
          var e2x = fx0 + fca * bestE.len * 0.44, e2z = fz0 + fsa * bestE.len * 0.44;
          if (!api.onStreet(A, fx0, fz0, 1.3) && !api.onStreet(A, e1x, e1z, 1.1) && !api.onStreet(A, e2x, e2z, 1.1)) {
            var useFence = (h.id % 10) < 3;
            if (useFence) {
              if (h.id % 3 === 0) {
                // White horizontal wooden privacy plank fence (plank), common on Swedish corner lots.
                var plankC = new T.Color(0xf1efe8), plankCap = new T.Color(0xdad6cc);
                for (var plY = 0.24; plY <= 1.28; plY += 0.26) {
                  pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, plY, 0, bestE.len * 0.88, 0.21, 0.09, plankC);
                }
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 1.44, 0, bestE.len * 0.90, 0.07, 0.13, plankCap);
                for (var fp2 = -bestE.len * 0.43; fp2 <= bestE.len * 0.44; fp2 += 2.1) {
                  pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, fp2, 0.72, 0, 0.12, 1.44, 0.12, plankC);
                }
              } else if (h.id % 3 === 1) {
                // Green Gunnebostängsel wire-mesh fence with slender posts.
                var gunC = new T.Color(0x284d2c), gunTop = new T.Color(0x325e36);
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 0.92, 0, bestE.len * 0.90, 0.05, 0.05, gunTop);
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 0.46, 0, bestE.len * 0.90, 0.04, 0.04, gunC);
                for (var fp3 = -bestE.len * 0.44; fp3 <= bestE.len * 0.45; fp3 += 1.6) {
                  pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, fp3, 0.48, 0, 0.06, 0.96, 0.06, gunC);
                }
              } else {
                var fenceC = new T.Color([0xf0ede6, 0x96382e, 0x8a6d4f][h.id % 3]);
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 0.80, 0, bestE.len * 0.90, 0.14, 0.08, fenceC);
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 0.42, 0, bestE.len * 0.90, 0.14, 0.08, fenceC);
                for (var fp = -bestE.len * 0.44; fp <= bestE.len * 0.45; fp += 1.4) {
                  pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, fp, 0.54, 0, 0.13, 1.08, 0.11, fenceC);
                }
              }
            } else {
              // Lush clipped Swedish garden hedges (häckar) in varied heights, with stone retaining walls on ~1/3.
              var hCols = [new T.Color(0x3a6827), new T.Color(0x487a30), new T.Color(0x558b3a), new T.Color(0x315b22)];
              var lowHedge = (h.id % 4 === 1), wallBase = !lowHedge && (h.id % 3 === 0);
              var baseH = lowHedge ? 0.82 : (1.35 + (h.id % 3) * 0.18);
              var yBase = wallBase ? 0.30 : 0;
              if (wallBase) {
                var wallC = new T.Color((h.id % 6 === 0) ? 0x8c8a83 : 0x9a9c98);
                pushPart(pos, nrm, col, busParts.box, fx0, 0, fz0, fca, fsa, 0, 0.17, 0, bestE.len * 0.90, 0.34, 0.54, wallC);
              }
              for (var hs2 = 0; hs2 < 5; hs2++) {
                var hoff = (-0.36 + hs2 * 0.18) * bestE.len, sw2 = bestE.len * 0.21;
                var sh2 = baseH + ((h.id + hs2) % 3) * 0.09;
                var hc2 = hCols[(h.id + hs2) % hCols.length], hcTop = hCols[(h.id + hs2 + 1) % hCols.length];
                pushPart(pos, nrm, col, busParts.box, fx0, yBase, fz0, fca, fsa, hoff, sh2 * 0.48, ((hs2 % 2) - 0.5) * 0.08, sw2, sh2 * 0.96, 0.72, hc2);
                pushPart(pos, nrm, col, treeParts.crown, fx0, yBase, fz0, fca, fsa, hoff, sh2 * 0.86, ((hs2 % 2) - 0.5) * 0.08, sw2 * 0.52, 0.32, 0.46, hcTop);
              }
            }
            // Mailbox (postlåda), wheelie bin (soptunna), pyramidal thuja evergreens, or green kabelskåp along border ends.
            if (h.id % 2 === 0 && !api.onStreet(A, e2x, e2z, 1.4)) {
              var mbC = new T.Color(h.id % 4 === 0 ? 0x22262c : 0x2c4a38), mpC = new T.Color(0x525860);
              pushPart(pos, nrm, col, busParts.box, e2x, 0, e2z, fca, fsa, 0.25, 0.52, 0, 0.07, 1.04, 0.07, mpC);
              pushPart(pos, nrm, col, busParts.box, e2x, 0, e2z, fca, fsa, 0.25, 1.08, 0, 0.22, 0.30, 0.16, mbC);
              if (h.id % 3 === 0) {
                pushPart(pos, nrm, col, busParts.box, e2x, 0, e2z, fca, fsa, -0.45, 0.42, 0, 0.44, 0.84, 0.52, new T.Color(0x2a3330));
                pushPart(pos, nrm, col, busParts.box, e2x, 0, e2z, fca, fsa, -0.45, 0.86, 0, 0.48, 0.07, 0.56, new T.Color(0x1d2321));
              }
            }
            if (h.id % 4 === 0 && !api.onStreet(A, e1x, e1z, 1.6)) {
              var th1 = new T.Color(0x244d24), th2 = new T.Color(0x2f5e2c);
              [0, 0.78].forEach(function (to, ti) {
                var txp = e1x - fca * to, tzp = e1z - fsa * to, thH = 2.6 + ((h.id + ti) % 2) * 0.45;
                pushPart(pos, nrm, col, treeParts.spruce, txp, 0, tzp, 1, 0, 0, thH * 0.45, 0, 0.55, thH * 0.90, 0.55, th1);
                pushPart(pos, nrm, col, treeParts.spruce, txp, 0, tzp, 1, 0, 0, thH * 0.72, 0, 0.40, thH * 0.62, 0.40, th2);
              });
            } else if (h.id % 7 === 0 && !api.onStreet(A, e1x, e1z, 1.4)) {
              pushPart(pos, nrm, col, busParts.box, e1x, 0, e1z, fca, fsa, -0.25, 0.45, 0, 0.42, 0.90, 0.28, new T.Color(0x273c30));
            }
          }
        }
      }
    });
    // Swedish trees (gran, tall, björk, lövträd) and garden bushes with organic perturbed canopies & directional AO.
    var tr = api.treesNear(A, tx * TILE + TILE / 2, ty * TILE + TILE / 2, TILE / 2).filter(function (t) {
      return Math.floor(t.x / TILE) === tx && Math.floor(t.y / TILE) === ty;
    });
    var greens = [0x2f5724, 0x3b662b, 0x467332, 0x335c2c, 0x284e26];
    var greensHi = [0x427032, 0x4f7f3a, 0x5c8c44, 0x457239, 0x386332];
    var brown = new T.Color(0x5e4028), pineLo = new T.Color(0x563824), pineHi = new T.Color(0x9b5632);
    var birchBark = new T.Color(0xe6e2d8), birchBand = new T.Color(0x3a3734);
    var spruce1 = new T.Color(0x1b371e), spruce2 = new T.Color(0x224325), spruce3 = new T.Color(0x29502c), spruce4 = new T.Color(0x315c34), spruce5 = new T.Color(0x3a683c);
    var pineTop1 = new T.Color(0x244726), pineTop2 = new T.Color(0x315931);
    var birchLo = new T.Color(0x4d7d38), birchMid = new T.Color(0x5e9044), birchHi = new T.Color(0x72a354);
    var bloomCols = [new T.Color(0x9b6ec2), new T.Color(0x7d4ca6), new T.Color(0xe9a6b4), new T.Color(0xf4efe8)];
    tr.forEach(function (t) {
      if (t.hide) { hidden++; return; }
      var kind = t.kind || (t.sp ? "spruce" : "leaf"), parts;
      var ta = (t.id % 17) * 0.37, tc = Math.cos(ta), ts = Math.sin(ta);
      if (kind === "bush") {
        var bc = new T.Color([0x366625, 0x45792e, 0x2d5921, 0x4f8436][t.id % 4]);
        var bcHi = new T.Color([0x477b34, 0x568d3d, 0x3b6b2b, 0x619945][t.id % 4]);
        parts = [
          [treeParts.crown, t.r * 0.96, t.r * 0.70, t.r * 0.52, bc, 0, 0, true],
          [treeParts.crown, t.r * 0.72, t.r * 0.58, t.r * 0.48, bcHi, tc * t.r * 0.46, ts * t.r * 0.46, true],
          [treeParts.crown, t.r * 0.64, t.r * 0.52, t.r * 0.44, bc, -ts * t.r * 0.40, tc * t.r * 0.40, true],
          [treeParts.crown, t.r * 0.56, t.r * 0.48, t.r * 0.58, bcHi, -tc * t.r * 0.32, -ts * t.r * 0.32, true]
        ];
        if (t.id % 3 === 0) {
          var blC = bloomCols[t.id % bloomCols.length];
          parts.push([treeParts.crown, t.r * 0.24, t.r * 0.20, t.r * 0.92, blC, tc * t.r * 0.24, ts * t.r * 0.24, false]);
          parts.push([treeParts.crown, t.r * 0.21, t.r * 0.18, t.r * 0.78, blC, -tc * t.r * 0.30, ts * t.r * 0.22, false]);
          parts.push([treeParts.crown, t.r * 0.20, t.r * 0.18, t.r * 0.84, blC, ts * t.r * 0.28, -tc * t.r * 0.22, false]);
        }
      } else if (kind === "spruce") {
        parts = [
          [treeParts.trunk, 1.05, 1.5, 0.75, brown, 0, 0, false],
          [treeParts.spruce, t.r * 1.10, t.r * 1.55, 0.9 + t.r * 0.80, spruce1, 0, 0, false, 0],
          [treeParts.spruce, t.r * 0.93, t.r * 1.55, 0.9 + t.r * 1.48, spruce2, 0, 0, false, 0.31],
          [treeParts.spruce, t.r * 0.74, t.r * 1.50, 0.9 + t.r * 2.15, spruce3, 0, 0, false, 0.63],
          [treeParts.spruce, t.r * 0.54, t.r * 1.40, 0.9 + t.r * 2.80, spruce4, 0, 0, false, 0.94],
          [treeParts.spruce, t.r * 0.34, t.r * 1.25, 0.9 + t.r * 3.42, spruce5, 0, 0, false, 1.25],
          [treeParts.crown, t.r * 0.16, t.r * 0.28, 0.9 + t.r * 4.02, spruce5, 0, 0, true]
        ];
      } else if (kind === "pine") {
        var ph = 2.8 + t.r * 1.5;
        parts = [
          [treeParts.trunk, 1.1, ph * 0.45, ph * 0.225, pineLo, 0, 0, false],
          [treeParts.trunk, 0.88, ph * 0.58, ph * 0.72, pineHi, 0, 0, false],
          [treeParts.crown, t.r * 0.94, t.r * 0.68, ph + t.r * 0.32, pineTop1, 0, 0, true],
          [treeParts.crown, t.r * 0.74, t.r * 0.62, ph + t.r * 0.64, pineTop2, tc * t.r * 0.36, ts * t.r * 0.36, true],
          [treeParts.crown, t.r * 0.66, t.r * 0.58, ph + t.r * 0.45, pineTop1, -tc * t.r * 0.38, -ts * t.r * 0.32, true],
          [treeParts.crown, t.r * 0.58, t.r * 0.52, ph + t.r * 0.72, pineTop2, -ts * t.r * 0.26, tc * t.r * 0.30, true]
        ];
      } else if (kind === "birch") {
        var bh = 2.3 + t.r * 0.65;
        parts = [
          [treeParts.trunk, 0.74, bh, bh / 2, birchBark, 0, 0, false],
          [treeParts.trunk, 0.82, 0.16, bh * 0.28, birchBand, 0, 0, false],
          [treeParts.trunk, 0.78, 0.14, bh * 0.62, birchBand, 0, 0, false],
          [treeParts.crown, t.r * 0.76, t.r * 0.96, bh + t.r * 0.55, birchLo, 0, 0, true],
          [treeParts.crown, t.r * 0.62, t.r * 0.84, bh + t.r * 1.05, birchMid, tc * t.r * 0.30, ts * t.r * 0.30, true],
          [treeParts.crown, t.r * 0.50, t.r * 0.70, bh + t.r * 1.42, birchHi, -ts * t.r * 0.22, tc * t.r * 0.22, true],
          [treeParts.crown, t.r * 0.46, t.r * 0.62, bh + t.r * 0.85, birchMid, -tc * t.r * 0.28, -ts * t.r * 0.26, true]
        ];
      } else {
        var gc = new T.Color(greens[t.id % greens.length]), gcHi = new T.Color(greensHi[t.id % greensHi.length]);
        parts = [
          [treeParts.trunk, 1.05, 1.9, 0.95, brown, 0, 0, false],
          [treeParts.crown, t.r * 0.88, t.r * 0.86, 1.65 + t.r * 0.72, gc, 0, 0, true],
          [treeParts.crown, t.r * 0.68, t.r * 0.72, 1.75 + t.r * 1.02, gcHi, tc * t.r * 0.40, ts * t.r * 0.40, true],
          [treeParts.crown, t.r * 0.60, t.r * 0.64, 1.60 + t.r * 0.85, gc, -tc * t.r * 0.36, -ts * t.r * 0.36, true],
          [treeParts.crown, t.r * 0.56, t.r * 0.60, 1.72 + t.r * 0.68, gcHi, -ts * t.r * 0.34, tc * t.r * 0.34, true]
        ];
      }
      parts.forEach(function (part) {
        var P2 = part[0].attributes.position.array, N2 = part[0].attributes.normal.array, ao = part[7], yaw = part[8] || 0;
        var yc = Math.cos(yaw), ys = Math.sin(yaw);
        for (var i = 0; i < P2.length; i += 3) {
          var rx = P2[i] * yc - P2[i + 2] * ys, rz = P2[i] * ys + P2[i + 2] * yc;
          var nrx = N2[i] * yc - N2[i + 2] * ys, nrz = N2[i] * ys + N2[i + 2] * yc;
          pos.push(t.x + part[5] + rx * part[1], P2[i + 1] * part[2] + part[3], t.y + part[6] + rz * part[1]);
          nrm.push(nrx, N2[i + 1], nrz);
          var sh = ao ? (0.78 + (N2[i + 1] + 1) * 0.15 + nrx * 0.08) : 1;
          var cr = part[4].r * sh, cg = part[4].g * sh, cb = part[4].b * sh;
          if (snowy && (ao || part[0] === treeParts.spruce) && N2[i + 1] > 0.12) {
            var sf = Math.min(0.65, (N2[i + 1] - 0.12) * 0.85);
            cr += (0.90 - cr) * sf; cg += (0.93 - cg) * sf; cb += (0.95 - cb) * sf;
          }
          col.push(Math.min(1, Math.max(0, cr)), Math.min(1, Math.max(0, cg)), Math.min(1, Math.max(0, cb)));
        }
      });
      // Mossy Swedish granite boulders tucked beside woodland pines/spruces (clear of roads).
      if ((kind === "spruce" || kind === "pine") && (t.id % 5 === 0)) {
        var rkx = t.x + tc * 1.4, rkz = t.y + ts * 1.4;
        if (!api.onStreet || !api.onStreet(A, rkx, rkz, 1.5)) {
          var rkC = new T.Color(0x757872), rkM = new T.Color(0x546845);
          pushPart(pos, nrm, col, treeParts.crown, rkx, 0, rkz, tc, ts, 0, 0.22, 0, 1.05, 0.44, 0.85, rkC);
          pushPart(pos, nrm, col, treeParts.crown, rkx, 0, rkz, tc, ts, 0.15, 0.36, -0.1, 0.65, 0.24, 0.55, rkM);
        }
      }
    });
    // Parked cars inside real parking lots: varied Swedish silhouettes (sedan/kombi/SUV), 4 round wheels & lights.
    if (api.parkedNear) {
      var pk = api.parkedNear(A, tx * TILE + TILE / 2, ty * TILE + TILE / 2, TILE / 2).filter(function (c) {
        return Math.floor(c.x / TILE) === tx && Math.floor(c.y / TILE) === ty;
      });
      if (pk.length) {
        if (!carParts) {
          var whG = new T.CylinderGeometry(0.32, 0.32, 0.22, 10).toNonIndexed();
          whG.rotateZ(Math.PI / 2);
          carParts = {
            box: new T.BoxGeometry(1, 1, 1).toNonIndexed(),
            wheel: whG
          };
        }
        var glassC = new T.Color(0x283646), wheelC = new T.Color(0x1b1d21), bumpC = new T.Color(0x272a30);
        var headC = new T.Color(0xf6f3dc), tailC = new T.Color(0xb82b24);
        pk.forEach(function (c) {
          var cc = new T.Color(c.color), ca = Math.cos(c.a), sa = Math.sin(c.a), B = carParts.box, Wg = carParts.wheel;
          var style = (c.id || 0) % 3;   // 0 sedan, 1 kombi, 2 SUV
          var suv = style === 2, kombi = style === 1;
          var bH = suv ? 0.68 : 0.56, bY = suv ? 0.66 : 0.56, cH = suv ? 0.56 : 0.46, cL = kombi ? 2.55 : suv ? 2.35 : 1.95, cZ = kombi ? 0.40 : suv ? 0.26 : 0.16;
          // 4 cylindrical tyres
          [[-0.84, -1.30], [0.84, -1.30], [-0.84, 1.30], [0.84, 1.30]].forEach(function (wp) {
            pushPart(pos, nrm, col, Wg, c.x, 0, c.y, ca, sa, wp[0], 0.32, wp[1], 1, 1, 1, wheelC);
          });
          // Main body, bumpers, cabin glass, roof & lights
          pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, 0, bY, 0, 1.78, bH, 4.22, cc);
          pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, 0, 0.34, -2.08, 1.74, 0.20, 0.12, bumpC);
          pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, 0, 0.34, 2.08, 1.74, 0.20, 0.12, bumpC);
          pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, 0, bY + bH * 0.5 + cH * 0.45, cZ, 1.50, cH, cL, glassC);
          pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, 0, bY + bH * 0.5 + cH + 0.02, cZ, 1.46, 0.08, cL - 0.14, cc);
          [-0.58, 0.58].forEach(function (lx) {
            pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, lx, bY + 0.08, -2.11, 0.34, 0.13, 0.05, headC);
            pushPart(pos, nrm, col, B, c.x, 0, c.y, ca, sa, lx, bY + 0.10, 2.11, 0.38, 0.13, 0.05, tailC);
          });
        });
      }
    }
    // Real Swedish bus stops (busskur + yellow/blue E22 Busshållplats sign), baked into the tile mesh.
    if (api.busStopsNear) {
      var bs = api.busStopsNear(A, tx * TILE + TILE / 2, ty * TILE + TILE / 2, TILE / 2).filter(function (b) {
        return Math.floor(b.x / TILE) === tx && Math.floor(b.y / TILE) === ty;
      });
      if (bs.length) {
        if (!busParts) busParts = { box: new T.BoxGeometry(1, 1, 1).toNonIndexed() };
        var frameC = new T.Color(0x2e343c), roofC = new T.Color(0x3a404a), glassB = new T.Color(0x88b4cc);
        var woodC = new T.Color(0x7c5334), poleC = new T.Color(0x9aa0a8), signBlue = new T.Color(0x1b56b0);
        var signYel = new T.Color(0xf6c424), padC = new T.Color(0xb6b2a8), boardC = new T.Color(0xe6b800);
        bs.forEach(function (b) {
          var ca = Math.cos(b.a), sa = Math.sin(b.a), B = busParts.box;
          // Paving pad + Swedish E22 bus stop pole & sign facing approaching traffic.
          pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0, 0.04, 0, 2.2, 0.08, 5.2, padC);
          pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, -0.55, 1.35, -2.25, 0.08, 2.7, 0.08, poleC);
          pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, -0.55, 2.42, -2.25, 0.56, 0.62, 0.07, signBlue);
          pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, -0.55, 2.42, -2.25, 0.42, 0.36, 0.09, signYel);
          pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, -0.55, 1.48, -2.25, 0.24, 0.42, 0.10, boardC);   // timetable case
          if (b.shelter) {
            // Classic Swedish busskur: dark steel posts, overhanging roof, blue-tinted glass panels & wooden bench.
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.05, 2.42, 0, 1.65, 0.12, 4.1, roofC);
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, -0.74, 2.38, 0, 0.08, 0.18, 4.1, signBlue);   // blue stop header strip
            [[0.72, -1.85], [0.72, 1.85], [0.72, 0], [-0.58, -1.85], [-0.58, 1.85]].forEach(function (pt) {
              pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, pt[0], 1.2, pt[1], 0.08, 2.4, 0.08, frameC);
            });
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.72, 1.25, 0, 0.05, 2.05, 3.65, glassB);     // back glass wall
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.08, 1.25, -1.85, 1.25, 2.05, 0.05, glassB); // side glass
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.08, 1.25, 1.85, 1.25, 2.05, 0.05, glassB);
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.35, 0.48, 0, 0.46, 0.08, 2.8, woodC);       // wooden bench
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.35, 0.24, -1.0, 0.4, 0.45, 0.08, frameC);
            pushPart(pos, nrm, col, B, b.x, 0, b.y, ca, sa, 0.35, 0.24, 1.0, 0.4, 0.45, 0.08, frameC);
          }
        });
      }
    }
    if (!mapMat) mapMat = keep(new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
    var grp = new T.Group();
    if (pos.length) {
      var g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(nrm, 3));
      g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
      grp.add(new T.Mesh(g, mapMat));
    }
    if (wPos.length) {
      var wg = new T.BufferGeometry();
      wg.setAttribute("position", new T.Float32BufferAttribute(wPos, 3)); wg.setAttribute("normal", new T.Float32BufferAttribute(wNrm, 3));
      wg.setAttribute("color", new T.Float32BufferAttribute(wCol, 3)); wg.setAttribute("uv", new T.Float32BufferAttribute(wUv, 2));
      grp.add(new T.Mesh(wg, makeFacadeMat()));
    }
    markNoCull(grp); scene.add(grp);
    return { mesh: grp, hidden: hidden, hs: hs.concat(tr) };
  }
  function updateMap(api, G) {
    var A = api.mapArea(), p = G.p;
    if (!A) return;
    var piecesChanged = G.course.pieces.length !== mapPieces;
    if (!piecesChanged && G.t - mapT < 0.15 && G.t >= mapT) return;
    mapT = G.t;
    mapPieces = G.course.pieces.length;
    G3 = G;
    if (!mapAt || Math.hypot(p.x - mapAt.x, p.y - mapAt.y) > 150) buildMapRoads(api, A, p);
    var t0x = Math.floor((p.x - MAP_R) / TILE), t1x = Math.floor((p.x + MAP_R) / TILE), t0y = Math.floor((p.y - MAP_R) / TILE), t1y = Math.floor((p.y + MAP_R) / TILE);
    for (var tx = t0x; tx <= t1x; tx++) for (var ty = t0y; ty <= t1y; ty++) {
      var cx = (tx + 0.5) * TILE, cy = (ty + 0.5) * TILE;
      if (Math.hypot(cx - p.x, cy - p.y) > MAP_R + TILE * 0.7) continue;
      var k = tx + "," + ty, tl = mapTiles[k];
      if (tl && tl.hs.filter(function (h) { return h.hide; }).length === tl.hidden) continue;
      if (tl) drop(tl.mesh);
      mapTiles[k] = buildTile(api, A, tx, ty);
    }
    Object.keys(mapTiles).forEach(function (k) {
      var xy = k.split(",").map(Number);
      if (Math.hypot((xy[0] + 0.5) * TILE - p.x, (xy[1] + 0.5) * TILE - p.y) > MAP_R + TILE * 2) { drop(mapTiles[k].mesh); delete mapTiles[k]; }
    });
  }
  function clearMap() {
    if (mapRoads) mapRoads.forEach(drop);
    Object.keys(mapTiles).forEach(function (k) { drop(mapTiles[k].mesh); });
    mapRoads = null; mapAt = null; mapTiles = {}; mapT = -9;
  }
  function clearAll() {
    clearMap();
    objs.forEach(drop);
    Object.keys(npcMeshes).forEach(function (k) { drop(npcMeshes[k]); });
    signMeshes.forEach(function (o) { drop(o.obj); });
    lightSets.forEach(function (o) { o.groups.forEach(drop); });
    objs = []; npcMeshes = {}; signMeshes = []; lightSets = []; railSets = []; groundAt = null; prevA = null;
  }

  // ---------- things along the road ----------
  function place(o, x, y, a) { o.position.x = x; o.position.z = y; o.rotation.y = -a; markNoCull(o); scene.add(o); objs.push(o); return o; }
  function ensureShadowMat() {
    if (!shadowMat) shadowMat = keep(new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    return shadowMat;
  }
  function makeGlowTex() {
    if (glowTex) return glowTex;
    var c = document.createElement("canvas"); c.width = c.height = 64;
    var x = c.getContext("2d"), g = x.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.28, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    glowTex = new T.CanvasTexture(c);
    if (T.SRGBColorSpace) glowTex.colorSpace = T.SRGBColorSpace;
    return glowTex;
  }
  function glowMat(col, op) {
    var k = "gl" + col + "," + op;
    return mats[k] || (mats[k] = keep(new T.MeshBasicMaterial({
      map: makeGlowTex(), color: col, transparent: true, opacity: op, blending: T.AdditiveBlending, depthWrite: false
    })));
  }
  var glowTex = null, reflMatR = null, reflMatL = null;
  function getReflMat(left) {
    if (left) return reflMatL || (reflMatL = keep(new T.MeshBasicMaterial({ map: makeGlowTex(), color: 0xeaf4ff, transparent: true, opacity: 0.36, blending: T.AdditiveBlending, depthWrite: false })));
    return reflMatR || (reflMatR = keep(new T.MeshBasicMaterial({ map: makeGlowTex(), color: 0xffd27a, transparent: true, opacity: 0.40, blending: T.AdditiveBlending, depthWrite: false })));
  }
  function getLeafGeo() {
    if (geos.leafOrg) return geos.leafOrg;
    var g = new T.IcosahedronGeometry(1, 1).toNonIndexed(), p = g.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      var s = 1 + 0.16 * Math.sin(x * 5.1 + y * 3.7) * Math.cos(z * 4.3);
      p.setXYZ(i, x * s, y * s, z * s);
    }
    g.computeVertexNormals();
    return (geos.leafOrg = keep(g));
  }
  function getSpruceGeo() {
    if (geos.spruceOrg) return geos.spruceOrg;
    var g = new T.ConeGeometry(1, 1, 10, 1, true).toNonIndexed(), p = g.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (y < 0) {
        var idx = Math.round(Math.atan2(z, x) * 5 / Math.PI), sr = 1 + ((idx & 1) ? 0.18 : -0.14);
        p.setXYZ(i, x * sr, y - 0.11, z * sr);
      }
    }
    g.computeVertexNormals();
    return (geos.spruceOrg = keep(g));
  }
  function shrub(x, y, r) {
    var g = new T.Group(), lg = getLeafGeo();
    var c1 = mat(snowy ? 0x4b6552 : 0x2f5a26), c2 = mat(snowy ? 0xf2f5f7 : 0x427334);
    var m1 = mesh(lg, c1, 0, r * 0.34, 0); m1.scale.set(r, r * 0.52, r); g.add(m1);
    var m2 = mesh(lg, c2, r * 0.42, r * 0.44, -r * 0.22); m2.scale.set(r * 0.65, r * 0.44, r * 0.65); g.add(m2);
    var m3 = mesh(lg, c1, -r * 0.36, r * 0.38, r * 0.28); m3.scale.set(r * 0.58, r * 0.40, r * 0.58); g.add(m3);
    return place(g, x, y, Math.random() * 6);
  }
  function tree(x, y, r) {
    var g = new T.Group();
    g.add(mesh(new T.CylinderGeometry(0.13, 0.24, 1.7, 7), mat(0x5e4028), 0, 0.85, 0));
    if (Math.random() < 0.4) {
      // A spruce: five yaw-staggered organic tiers, white tips in winter.
      var spCols = snowy ? [0x2e4a38, 0x3b5845, 0x4c6b56, 0x6b8473, 0xf2f5f7] : [0x1b371e, 0x224325, 0x29502c, 0x315c34, 0x3a683c];
      var sg = getSpruceGeo();
      for (var k = 0; k < 5; k++) {
        var cr = r * (1.10 - k * 0.19), ch = r * (1.0 - k * 0.05);
        var spM = mesh(sg, mat(spCols[k]), 0, 0.9 + k * r * 0.56 + ch / 2, 0);
        spM.scale.set(cr, ch, cr); spM.rotation.y = k * 0.31; g.add(spM);
      }
      return place(g, x, y, Math.random() * 6);
    }
    var tone = [0x2f5724, 0x3b662b, 0x467332, 0x335c2c][Math.floor(Math.random() * 4)];
    var hiTone = [0x427032, 0x4f7f3a, 0x5c8c44, 0x457239][Math.floor(Math.random() * 4)];
    var lg = getLeafGeo();
    var top = mesh(lg, mat(snowy ? 0x4a6650 : tone), 0, 1.5 + r * 0.78, 0);
    top.scale.set(r, r * 1.05, r); g.add(top);
    if (snowy) {
      var cap = mesh(lg, mat(0xf2f5f7), 0, 1.5 + r * 1.32, 0);
      cap.scale.set(r * 0.76, r * 0.44, r * 0.76); g.add(cap);
    } else {
      var top2 = mesh(lg, mat(hiTone), r * 0.42, 1.65 + r * 1.15, -r * 0.22);
      top2.scale.setScalar(r * 0.68); g.add(top2);
      var top3 = mesh(lg, mat(tone), -r * 0.36, 1.55 + r * 0.92, r * 0.28);
      top3.scale.set(r * 0.58, r * 0.55, r * 0.58); g.add(top3);
      var top4 = mesh(lg, mat(hiTone), -r * 0.30, 1.68 + r * 0.70, -r * 0.32);
      top4.scale.setScalar(r * 0.54); g.add(top4);
    }
    return place(g, x, y, Math.random() * 6);
  }
  function house(api, pc, d, rnd) {
    var c = pc.at(d.u + d.dep / 2, d.w + d.len / 2);
    var hgt = d.h || 5 + rnd * 5, g = new T.Group();
    var w = d.dep, l = d.len, plinth = 0.46;
    var styleIdx = api.COL.houses.indexOf(d.c);
    if (styleIdx < 0) styleIdx = Math.floor(rnd * 8) % 8;
    var colIdx = styleIdx % 4, rowIdx = Math.floor(styleIdx / 4), pad = 0.006;
    var u0 = colIdx * 0.25 + pad, u1 = (colIdx + 1) * 0.25 - pad;
    var vWin0 = (3 - rowIdx) * 0.25 + pad, vWin1 = (4 - rowIdx) * 0.25 - pad;
    var vDoor0 = (1 - rowIdx) * 0.25 + pad, vDoor1 = (2 - rowIdx) * 0.25 - pad;
    var fMat = makeFacadeMat(), floors = hgt > 6.5 ? 2 : 1, flH = (hgt - plinth) / floors;
    // Plinth & textured Swedish facade bays (wood siding, brick or plaster with doors & curtained windows).
    var pl = mesh(box(1, 1, 1), mat(0x74716c), 0, plinth / 2, 0); pl.scale.set(w + 0.14, plinth, l + 0.14); g.add(pl);
    var pos = [], nrm = [], col = [], uv = [];
    var side = d.u > 0 ? -1 : 1;
    function addWall(x0, z0, x1, z1, nx, nz, isFront) {
      var wl = Math.hypot(x1 - x0, z1 - z0), bays = wl < 3 ? 1 : Math.max(2, Math.round(wl / 3.4));
      var doorBay = isFront ? Math.floor(bays / 2) : -1;
      for (var f = 0; f < floors; f++) {
        var y0 = plinth + f * flH, y1 = y0 + flH, sh0 = f === 0 ? 0.92 : 0.98, sh1 = 1.0;
        for (var b = 0; b < bays; b++) {
          var t0 = b / bays, t1 = (b + 1) / bays;
          var ax = x0 + (x1 - x0) * t0, az = z0 + (z1 - z0) * t0, bx = x0 + (x1 - x0) * t1, bz = z0 + (z1 - z0) * t1;
          var useDoor = f === 0 && b === doorBay;
          var v0 = useDoor ? vDoor0 : vWin0, v1 = useDoor ? vDoor1 : vWin1;
          pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
          uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
          col.push(sh0, sh0, sh0, sh0, sh0, sh0, sh1, sh1, sh1, sh0, sh0, sh0, sh1, sh1, sh1, sh1, sh1, sh1);
          for (var k = 0; k < 6; k++) nrm.push(nx, 0, nz);
        }
      }
    }
    var hw = w / 2, hl = l / 2;
    addWall(-hw, -hl, -hw, hl, -1, 0, side < 0);
    addWall(hw, hl, hw, -hl, 1, 0, side > 0);
    addWall(-hw, hl, hw, hl, 0, 1, false);
    addWall(hw, -hl, -hw, -hl, 0, -1, false);
    var fg = new T.BufferGeometry();
    fg.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    fg.setAttribute("normal", new T.Float32BufferAttribute(nrm, 3));
    fg.setAttribute("color", new T.Float32BufferAttribute(col, 3));
    fg.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.add(new T.Mesh(fg, fMat));
    // White Swedish corner boards (vita knutbrädor) on wooden houses.
    if (styleIdx === 0 || styleIdx === 1 || styleIdx === 4 || styleIdx === 7) {
      var km = mat(0xf2f0e8);
      [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]].forEach(function (cr) {
        g.add(mesh(box(0.18, hgt - plinth, 0.18), km, cr[0], plinth + (hgt - plinth) / 2, cr[1]));
      });
    }
    // Overhanging Swedish gable roof (sadeltak) with gable end walls, bargeboards, ridge cap and brick chimney.
    var rPos = [], rNrm = [], rCol = [], rc = new T.Color(d.roof), wc = new T.Color(d.c), trimC = new T.Color(0xf2f0e8);
    var rH = Math.min(3.2, w * (floors === 1 ? 0.42 : 0.34)), topY = hgt + rH, eY = hgt - 0.12;
    var ovX = 0.35, ovZ = 0.28;
    function rTri(ax, ay, az, bx, by, bz, cx2, cy2, cz2, cObj, flipUp) {
      var ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx2 - ax, vy = cy2 - ay, vz = cz2 - az;
      var fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx, fl = Math.hypot(fx, fy, fz) || 1;
      if (flipUp && fy < 0) { fx = -fx; fy = -fy; fz = -fz; }
      rPos.push(ax, ay, az, bx, by, bz, cx2, cy2, cz2);
      for (var k = 0; k < 3; k++) { rNrm.push(fx / fl, fy / fl, fz / fl); rCol.push(cObj.r, cObj.g, cObj.b); }
    }
    rTri(-hw - ovX, eY, -hl - ovZ, -hw - ovX, eY, hl + ovZ, 0, topY, hl + ovZ, rc, true);
    rTri(-hw - ovX, eY, -hl - ovZ, 0, topY, hl + ovZ, 0, topY, -hl - ovZ, rc, true);
    rTri(hw + ovX, eY, hl + ovZ, hw + ovX, eY, -hl - ovZ, 0, topY, -hl - ovZ, rc, true);
    rTri(hw + ovX, eY, hl + ovZ, 0, topY, -hl - ovZ, 0, topY, hl + ovZ, rc, true);
    rTri(-hw, hgt, -hl, hw, hgt, -hl, 0, topY, -hl, wc, false);
    rTri(hw, hgt, hl, -hw, hgt, hl, 0, topY, hl, wc, false);
    // White gable bargeboards (vindskivor).
    [[-1, -hl - ovZ - 0.015], [1, hl + ovZ + 0.015]].forEach(function (gb) {
      var gz = gb[1];
      [-hw - ovX, hw + ovX].forEach(function (gx) {
        rTri(gx, eY, gz, 0, topY, gz, 0, topY - 0.16, gz, trimC, false);
        rTri(gx, eY, gz, 0, topY - 0.16, gz, gx, eY - 0.16, gz, trimC, false);
      });
    });
    var rg = new T.BufferGeometry();
    rg.setAttribute("position", new T.Float32BufferAttribute(rPos, 3));
    rg.setAttribute("normal", new T.Float32BufferAttribute(rNrm, 3));
    rg.setAttribute("color", new T.Float32BufferAttribute(rCol, 3));
    if (!houseRoofMat) houseRoofMat = keep(new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
    g.add(new T.Mesh(rg, houseRoofMat));
    g.add(mesh(box(0.24, 0.12, l + ovZ * 2), mat(0x2b3036), 0, topY + 0.03, 0));
    g.add(mesh(box(0.65, 1.5, 0.65), mat(0x8a4b3a), w * 0.18, topY + 0.1, l * 0.22));
    return place(g, c.x, c.y, c.a);
  }
  var houseRoofMat = null;
  function buildPiece(api, pc) {
    pc.built3d = true;
    var n = 0;
    (pc.decor || []).forEach(function (d) {
      n++;
      if (d.gone) return;
      if (d.t === "house") d.obj = house(api, pc, d, (n * 0.37) % 1);
      else if (d.t === "tree") { var q = pc.at(d.u, d.w); tree(q.x, q.y, d.r * 0.8); }
    });
    if (pc.kind === "round" && !(pc.st.real && pc.st.turn)) {   // a turning area has no island
      shrub(pc.C.x, pc.C.y, 1.6);
      // Low landscaped shrubs on roundabout islands so cross-roundabout sightlines stay clear.
      var isl = pc.g ? pc.g.island : 0, nt = Math.floor(isl / 3.5);
      for (var ti = 0; isl > 8 && ti < nt; ti++) {
        var ta = ti / nt * Math.PI * 2 + 0.4, tr = isl * 0.56;
        shrub(pc.C.x + Math.cos(ta) * tr, pc.C.y + Math.sin(ta) * tr, 1.0 + (ti % 3) * 0.22);
      }
      // Blue-and-white striped Swedish D2 bollards on roundabout splitter islands.
      var bArms = [270].concat((pc.armList || []).filter(function (x) { return x !== 270; }));
      bArms.forEach(function (al) {
        var r = api.rot({ x: 0, y: pc.g.outer + 2.0 }, 270 - al), q = api.toG(pc.C, r.x, r.y);
        var bol = new T.Group();
        for (var bi = 0; bi < 4; bi++) bol.add(mesh(cyl(0.055, 0.055, 0.22, 8), mat(bi % 2 ? 0xf2f4f6 : 0x1b56b0), 0, 0.11 + bi * 0.22, 0));
        var disk = mesh(cyl(0.24, 0.24, 0.05, 16), mat(0x1b56b0), 0, 1.12, 0); disk.rotation.x = Math.PI / 2; bol.add(disk);
        var arrB = mesh(box(0.22, 0.05, 0.06), mat(0xf2f4f6), 0, 1.12, 0.03); arrB.rotation.z = -Math.PI / 4; bol.add(arrB);
        place(bol, q.x, q.y, pc.C.a + (270 - al) * Math.PI / 180);
      });
    }
    if (pc.kind === "road" || pc.kind === "mv") roadside(api, pc);
    if (pc.light) buildLights(api, pc);
  }

  function cyl(r1, r2, h, n) { var k = "c" + r1 + "," + r2 + "," + h + "," + n; return geos[k] || (geos[k] = keep(new T.CylinderGeometry(r1, r2, h, n))); }
  // Street furniture along a piece: lamps in town, white edge posts on country roads,
  // the guard rail between the motorway's carriageways, a shelter at a bus stop.
  function roadside(api, pc) {
    var L = pc.len, st = pc.st, at = function (u, w) { return pc.at(u, w); };
    // Bridges: concrete deck edge, bright galvanized steel W-beam guardrail + pedestrian handrail & balusters.
    (st.bridges || []).forEach(function (b) {
      var walk = pc.env === "stad" && !st.noWalk, pr = pc.parking ? 2.5 : 0, er = st.eR != null ? st.eR : 1.75, el = st.eL != null ? st.eL : -5.25;
      var edges = walk ? [el - 2.6 - 0.35, er + pr + 2.6 + 0.35] : [el - 0.75, er + pr + 0.75];
      var galvM = mat(0xb2bac2), galvDk = mat(0x8e969e);
      edges.forEach(function (u) {
        for (var w = b[0]; w < b[1] - 0.5; w += 3) {
          var seg = Math.min(3, b[1] - w), q = at(u, w + seg / 2), r = new T.Group();
          r.add(mesh(box(0.36, 0.28, seg + 0.05), mat(0xa8a69e), 0, 0.14, 0));
          r.add(mesh(box(0.08, 0.06, seg + 0.05), galvM, 0, 1.08, 0));
          r.add(mesh(box(0.11, 0.20, seg + 0.05), galvM, u > 0 ? -0.04 : 0.04, 0.66, 0));
          for (var bp = -seg * 0.375; bp <= seg * 0.4; bp += 0.75) {
            r.add(mesh(box(0.045, 0.80, 0.045), galvDk, 0, 0.68, bp));
          }
          place(r, q.x, q.y, q.a);
        }
      });
    });
    if (pc.kind === "mv") {
      var mvEnd = st.dec ? L + 140 : L;
      for (var w0 = 0; w0 < mvEnd; w0 += 60) {
        var seg = Math.min(60, mvEnd - w0), c = at(-8.4, w0 + seg / 2), rail = new T.Group();
        rail.add(mesh(new T.BoxGeometry(0.09, 0.22, seg), mat(0xc4c8ce), 0, 0.68, 0));
        rail.add(mesh(new T.BoxGeometry(0.07, 0.14, seg), mat(0x9ca2aa), 0, 0.44, 0));
        for (var k = -seg / 2 + 1.5; k < seg / 2; k += 3) {
          rail.add(mesh(box(0.11, 0.78, 0.11), mat(0x7d838a), 0, 0.39, k));
          if (Math.round(k) % 12 === 0) {
            rail.add(mesh(box(0.13, 0.09, 0.07), mat(0xf6efe0, true), 0, 0.80, k));
            if (night) {
              var rg2 = new T.Mesh(new T.PlaneGeometry(0.42, 0.42), getReflMat(true));
              rg2.position.set(0, 0.80, k + 0.05); rail.add(rg2);
            }
          }
        }
        place(rail, c.x, c.y, c.a);
      }
      return;
    }
    if (pc.env === "stad") {
      var edge = (st.eR != null ? st.eR : 1.75) + (pc.parking ? 2.5 : 0) + 0.5;
      // Classic Swedish white-and-black street-name sign at the start of named real streets.
      if (st.real && st.street && L > 22) {
        var qs = at(edge + 0.35, 5), sg = new T.Group();
        sg.add(mesh(cyl(0.035, 0.04, 2.5, 6), mat(0x8a8e94), 0, 1.25, 0));
        var stCv = document.createElement("canvas"); stCv.width = 256; stCv.height = 64;
        var sx = stCv.getContext("2d");
        sx.fillStyle = "#f4f4ee"; sx.fillRect(0, 0, 256, 64);
        sx.strokeStyle = "#1a1e24"; sx.lineWidth = 6; sx.strokeRect(4, 4, 248, 56);
        sx.fillStyle = "#111418"; sx.font = "800 27px system-ui, sans-serif"; sx.textAlign = "center"; sx.textBaseline = "middle";
        sx.fillText(st.street.slice(0, 20), 128, 34, 232);
        var stTex = new T.CanvasTexture(stCv); if (T.SRGBColorSpace) stTex.colorSpace = T.SRGBColorSpace;
        var plateMat = new T.MeshBasicMaterial({ map: stTex });
        sg.add(mesh(box(1.48, 0.39, 0.03), mat(0x2a2e34), 0, 2.55, 0));
        var plateF = new T.Mesh(new T.PlaneGeometry(1.45, 0.36), plateMat);
        plateF.position.set(0, 2.55, 0.02); sg.add(plateF);
        var plateB = new T.Mesh(new T.PlaneGeometry(1.45, 0.36), plateMat);
        plateB.position.set(0, 2.55, -0.02); plateB.rotation.y = Math.PI; sg.add(plateB);
        place(sg, qs.x, qs.y, qs.a);
      }
      for (var w = 12; w < L - 8; w += 32) {
        var q = at(edge, w), lamp = new T.Group(), galv = mat(0x98a0a8);
        lamp.add(mesh(cyl(0.055, 0.075, 5.75, 6), galv, 0, 2.875, 0));
        var arm1 = mesh(box(0.65, 0.065, 0.065), galv, -0.28, 5.88, 0); arm1.rotation.z = -0.35; lamp.add(arm1);
        var arm2 = mesh(box(0.82, 0.06, 0.06), galv, -0.95, 6.02, 0); arm2.rotation.z = -0.06; lamp.add(arm2);
        lamp.add(mesh(box(0.52, 0.09, 0.24), mat(0x40464e), -1.36, 5.98, 0));
        lamp.add(mesh(box(0.42, 0.025, 0.18), mat(0xfff3c4, true), -1.36, 5.925, 0));
        if (night) {
          var halo = new T.Mesh(new T.PlaneGeometry(3.2, 3.2), glowMat(0xffd28a, 0.45));
          halo.rotation.x = Math.PI / 2; halo.position.set(-1.36, 5.87, 0); lamp.add(halo);
        }
        place(lamp, q.x, q.y, q.a);
      }
    } else {
      // Kantstolpar: white posts with a black band, about every 50 m on both sides, with retroreflectors at night.
      for (var w2 = 25; w2 < L; w2 += 50) {
        if ((st.bridges || []).some(function (b) { return w2 > b[0] - 3 && w2 < b[1] + 3; })) continue;   // the railing is there
        [[2.7, 0], [-6.2, Math.PI]].forEach(function (o) {
          var q2 = at(o[0], w2), post = new T.Group(), left = o[1] !== 0;
          post.add(mesh(box(0.12, 1.0, 0.12), mat(0xeceef0), 0, 0.5, 0));
          post.add(mesh(box(0.13, 0.18, 0.13), mat(0x1c1c1c), 0, 0.85, 0));
          post.add(mesh(box(0.05, 0.08, 0.02), mat(left ? 0xeceef0 : 0xffa61e, true), 0, 0.72, left ? -0.07 : 0.07));
          if (night) {
            var rf = new T.Mesh(new T.PlaneGeometry(0.45, 0.55), getReflMat(left));
            rf.position.set(0, 0.72, left ? -0.085 : 0.085);
            if (left) rf.rotation.y = Math.PI;
            post.add(rf);
          }
          place(post, q2.x, q2.y, q2.a + o[1]);
        });
      }
    }
    (st.props || []).concat(st.camera ? [{ s: st.camera.s, u: 4.6, kind: "camera" }] : []).forEach(function (pr) {
      var qp = at(pr.u, pr.s), o = new T.Group();
      if (pr.kind === "triangle") {
        var tri = new T.Mesh(new T.CircleGeometry(0.42, 3), mat(0xe03832)); tri.rotation.z = Math.PI / 2; tri.position.y = 0.4; o.add(tri);
        var inner = new T.Mesh(new T.CircleGeometry(0.24, 3), mat(0xf2f2f2)); inner.rotation.z = Math.PI / 2; inner.position.set(0, 0.4, 0.01); o.add(inner);
      } else {
        o.add(mesh(cyl(0.08, 0.1, 3.2, 6), mat(0x55595e), 0, 1.6, 0));
        o.add(mesh(box(0.55, 0.5, 0.7), mat(0xc9c9c4), 0, 3.3, 0));
        o.add(mesh(box(0.25, 0.25, 0.05), mat(0x15181c), 0, 3.3, 0.36));
      }
      place(o, qp.x, qp.y, qp.a);
    });
    if (st.works) {
      for (var cw = st.works.s; cw <= st.works.s + st.works.len; cw += 4) {
        var qc = at(-1.45, cw), cone = new T.Group();
        cone.add(mesh(cyl(0.02, 0.22, 0.7, 8), mat(0xff7a1a), 0, 0.35, 0));
        cone.add(mesh(cyl(0.11, 0.15, 0.12, 8), mat(0xffffff), 0, 0.38, 0));
        place(cone, qc.x, qc.y, 0);
      }
      var qb = at(0.2, st.works.s), bar = new T.Group();
      for (var k = 0; k < 6; k++) bar.add(mesh(box(0.55, 0.3, 0.06), mat(k % 2 ? 0x111111 : 0xf8c628), -1.4 + k * 0.55, 0.9, 0));
      [-1.5, 1.4].forEach(function (x) { bar.add(mesh(box(0.06, 0.9, 0.06), mat(0xeceef0), x, 0.45, 0)); });
      place(bar, qb.x, qb.y, qb.a);
      var qd = at(0.3, st.works.s + st.works.len / 2), dig = new T.Group();
      dig.add(mesh(box(1.6, 1.0, 3.0), mat(0xf2b31b), 0, 0.9, 0));
      dig.add(mesh(box(1.2, 1.0, 1.2), mat(0x303a4a), 0, 1.9, 0.6));
      dig.add(mesh(box(0.25, 0.25, 2.6), mat(0xf2b31b), 0, 2.2, -1.6));
      place(dig, qd.x, qd.y, qd.a + 0.3);
    }
    if (st.bus && !st.bus.real) {
      var b = at(7.2, st.bus.s), shelter = new T.Group();
      shelter.add(mesh(box(1.6, 0.1, 4.2), mat(0x3a3f45), 0, 2.4, 0));
      shelter.add(mesh(box(0.06, 2.3, 4.0), new T.MeshLambertMaterial({ color: 0x9fc3d6, transparent: true, opacity: 0.45 }), 0.75, 1.2, 0));
      [-1.95, 1.95].forEach(function (z) { shelter.add(mesh(box(1.5, 2.3, 0.06), new T.MeshLambertMaterial({ color: 0x9fc3d6, transparent: true, opacity: 0.45 }), 0, 1.2, z)); });
      shelter.add(mesh(box(0.5, 0.45, 2.6), mat(0x6b4a2f), 0.35, 0.45, 0));
      place(shelter, b.x, b.y, b.a);
    }
  }

  // Signs stand on the right and face the traffic coming towards them.
  var speedTex = {};
  function speedTexture(n) {
    if (speedTex[n]) return speedTex[n];
    var c = document.createElement("canvas"); c.width = c.height = 128; var x = c.getContext("2d");
    x.fillStyle = "#fff"; x.beginPath(); x.arc(64, 64, 63, 0, 7); x.fill();
    x.fillStyle = "#e03832"; x.beginPath(); x.arc(64, 64, 60, 0, 7); x.fill();
    x.fillStyle = "#f8c628"; x.beginPath(); x.arc(64, 64, 44, 0, 7); x.fill();
    x.fillStyle = "#111"; x.font = "800 " + (n >= 100 ? 40 : 54) + "px system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(String(n), 64, 67);
    var t = new T.CanvasTexture(c); if (T.SRGBColorSpace) t.colorSpace = T.SRGBColorSpace;
    return (speedTex[n] = t);
  }
  var imgTex = {};
  function signTexture(api, code) {
    if (imgTex[code]) return imgTex[code];
    var img = api.signImg(code), t = new T.Texture(img);
    if (T.SRGBColorSpace) t.colorSpace = T.SRGBColorSpace;
    if (img.complete) t.needsUpdate = true; else img.addEventListener("load", function () { t.needsUpdate = true; });
    return (imgTex[code] = t);
  }
  function signBackGeo(sg) {
    var c = sg.code || "";
    if (sg.speed || /^[CD]/.test(c)) return geos.sbCirc || (geos.sbCirc = keep(new T.CircleGeometry(0.54, 20)));
    if (c === "B1") {
      if (!geos.sbTriDn) { var g = new T.CircleGeometry(0.58, 3); g.rotateZ(-Math.PI / 2); geos.sbTriDn = keep(g); }
      return geos.sbTriDn;
    }
    if (/^A/.test(c)) {
      if (!geos.sbTriUp) { var g2 = new T.CircleGeometry(0.58, 3); g2.rotateZ(Math.PI / 2); geos.sbTriUp = keep(g2); }
      return geos.sbTriUp;
    }
    if (c === "B2") {
      if (!geos.sbOct) { var g3 = new T.CircleGeometry(0.56, 8); g3.rotateZ(Math.PI / 8); geos.sbOct = keep(g3); }
      return geos.sbOct;
    }
    if (c === "B4" || c === "B5") {
      if (!geos.sbDia) { var g4 = new T.PlaneGeometry(0.82, 0.82); g4.rotateZ(Math.PI / 4); geos.sbDia = keep(g4); }
      return geos.sbDia;
    }
    return geos.sbSq || (geos.sbSq = keep(new T.PlaneGeometry(0.95, 0.95)));
  }
  function buildSign(api, G, sg) {
    var pose = sg.pos || G.course.poseAt(sg.s), u = sg.u, A = api.mapArea();
    var q = sg.pos || api.toG(pose, u, 0);
    if (A && !sg.pos && api.housesNear) {
      var hs = api.housesNear(A, q.x, q.y, 14, false);
      if (hs.some(function (h) {
        if (!h.bb) return false;
        return q.x >= h.bb[0] - 0.6 && q.x <= h.bb[2] + 0.6 && q.y >= h.bb[1] - 0.6 && q.y <= h.bb[3] + 0.6;
      })) q = api.toG(pose, Math.max(2.6, u - 0.7), 0);
    }
    var g = new T.Group();
    g.add(mesh(new T.CylinderGeometry(0.04, 0.04, 2.35, 6), mat(0x90969e), 0, 1.175, 0));
    var tex = sg.speed ? speedTexture(sg.speed) : signTexture(api, sg.code);
    var faceMat = new T.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.3, fog: true });
    var face = new T.Mesh(new T.PlaneGeometry(1.15, 1.15), faceMat);
    face.position.set(0, 2.55, 0.03); g.add(face);
    var back = mesh(signBackGeo(sg), mat(0x888e96), 0, 2.55, 0.01); back.rotation.y = Math.PI; g.add(back);
    g.position.set(q.x, 0, q.y); g.rotation.y = -pose.a; markNoCull(g); scene.add(g);
    return { obj: g, mat: faceMat, x: q.x, y: q.y, a: pose.a };
  }

  // Traffic lights at each corner of a junction with signals, plus a Swedish far-left repeater for the driver.
  function buildLights(api, pc) {
    var set = { pc: pc, groups: [], lamps: [] };
    function addOne(q, rotY, arm) {
      var g = new T.Group();
      g.add(mesh(new T.CylinderGeometry(0.06, 0.06, 2.8, 6), mat(0x55595e), 0, 1.4, 0));
      g.add(mesh(box(0.44, 1.22, 0.3), mat(0x15181c), 0, 3.15, 0));
      var lamps = [0xff3b30, 0xffcc00, 0x34c759].map(function (col, i) {
        var m = new T.MeshBasicMaterial({ color: 0x333a40 });
        var l = mesh(new T.CylinderGeometry(0.15, 0.15, 0.06, 12), m, 0, 3.54 - i * 0.38, 0.17); l.rotation.x = Math.PI / 2; g.add(l);
        return { m: m, on: col };
      });
      g.position.set(q.x, 0, q.y); g.rotation.y = rotY; markNoCull(g); scene.add(g);
      set.groups.push(g); set.lamps.push({ arm: arm, lamps: lamps });
    }
    [270, 0, 90, 180].forEach(function (arm) {
      var r = api.rot({ x: api.HW + 1.2, y: -api.JH - 1 }, arm - 270), q = api.toG(pc.C, r.x, r.y);
      addOne(q, -(pc.C.a + (270 - arm) * Math.PI / 180), arm);
    });
    // Far-left repeater signal facing our entry lane (standard at Swedish signalised crossings).
    addOne(api.toG(pc.C, -api.HW - 1.5, api.JH + 1.2), -pc.C.a, 270);
    lightSets.push(set);
  }
  function updateLights(api) {
    lightSets.forEach(function (set) {
      set.lamps.forEach(function (a) {
        var ph = api.lightFor(set.pc, a.arm);
        var on = [ph === "red" || ph === "redyellow", ph === "yellow" || ph === "redyellow", ph === "green"];
        a.lamps.forEach(function (l, i) { l.m.color.setHex(on[i] ? l.on : 0x333a40); });
      });
    });
  }

  // Level crossing: a lamp post on each side and a barrier arm that swings up.
  var railSets = [];
  function buildRail(api, G, f) {
    var pose = G.course.poseAt(f.s), set = { f: f, lamps: [], arms: [] };
    [[3.0, -5, 0], [-8.0, 5, Math.PI]].forEach(function (o) {
      var q = api.toG(pose, o[0], o[1]), g = new T.Group();
      g.add(mesh(new T.CylinderGeometry(0.07, 0.07, 2.8, 6), mat(0x55595e), 0, 1.4, 0));
      g.add(mesh(box(1.0, 0.45, 0.2), mat(0x15181c), 0, 2.6, 0));
      [-0.27, 0.27].forEach(function (x) {
        var m = new T.MeshBasicMaterial({ color: 0x40262a }), l = mesh(new T.CylinderGeometry(0.15, 0.15, 0.05, 10), m, x, 2.6, 0.13);
        l.rotation.x = Math.PI / 2; g.add(l); set.lamps.push(m);
      });
      g.position.set(q.x, 0, q.y); g.rotation.y = -(pose.a + o[2]); markNoCull(g); scene.add(g); objs.push(g);
    });
    [[2.6, -5, 1], [-6.1, 5, -1]].forEach(function (b) {
      var q = api.toG(pose, b[0], b[1]), base = new T.Group();
      base.add(mesh(box(0.35, 1.1, 0.35), mat(0xeceef0), 0, 0.55, 0));
      var pivot = new T.Group(); pivot.position.y = 1.0; base.add(pivot);
      for (var i = 0; i < 5; i++) pivot.add(mesh(box(0.8, 0.12, 0.08), mat(i % 2 ? 0xe03832 : 0xeceef0), -b[2] * (i * 0.8 + 0.4), 0, 0));
      base.position.set(q.x, 0, q.y); base.rotation.y = -pose.a; markNoCull(base); scene.add(base); objs.push(base);
      set.arms.push({ pivot: pivot, side: b[2] });
    });
    return set;
  }
  function updateRails(api, G) {
    railSets.forEach(function (set) {
      var f = set.f, down = api.barrierDown(f), blink = f.state !== "open" ? Math.floor(G.t * 3) % 2 : -1;
      set.lamps.forEach(function (m, i) { m.color.setHex(blink === i % 2 ? 0xff3b30 : 0x40262a); });
      set.arms.forEach(function (a) { a.pivot.rotation.z = -a.side * (1 - down) * Math.PI / 2; });
    });
  }

  // ---------- road users ----------
  // ---------- people, cyclists and animals ----------
  // Built from rounded parts; arms and legs hang from pivots so they can swing when walking or
  // running, and a cyclist's legs follow the pedals. Every figure faces -z, like the cars.
  var UP = new T.Vector3(0, 1, 0), tubeGeos = {}, tv = new T.Vector3();
  function V(x, y, z) { return new T.Vector3(x, y, z); }
  function capsule(r, len) { var k = "cap" + r + "," + len; return geos[k] || (geos[k] = keep(new T.CapsuleGeometry(r, len, 6, 12))); }
  function ball(r) { var k = "ball" + r; return geos[k] || (geos[k] = keep(new T.SphereGeometry(r, 16, 12))); }
  // A round rod from a to b (a unit cylinder stretched and turned).
  function tube(a, b, r, m) {
    var o = new T.Mesh(tubeGeos[r] || (tubeGeos[r] = keep(new T.CylinderGeometry(r, r, 1, 8))), m);
    setTube(o, a, b); return o;
  }
  function setTube(o, a, b) {
    tv.subVectors(b, a); var len = tv.length() || 0.001;
    o.position.copy(a).addScaledVector(tv, 0.5); o.scale.set(1, len, 1);
    o.quaternion.setFromUnitVectors(UP, tv.divideScalar(len));
  }
  // A limb hanging down from a pivot: parts are [radius, length, material], stacked downwards.
  function limb(parent, x, y, z, parts) {
    var piv = new T.Group(), yy = 0; piv.position.set(x, y, z); parent.add(piv);
    parts.forEach(function (q) { var m = new T.Mesh(capsule(q[0], q[1]), q[2]); m.position.y = yy - q[1] / 2; piv.add(m); yy -= q[1]; });
    return piv;
  }
  var SKIN = [0xe8c39e, 0xd9a77e, 0xb07a52, 0x8d5a3b, 0xf1d2b3], HAIR = [0x2a1d14, 0x5a3d26, 0xc9a35a, 0x1a1a1a, 0x8a5a3a, 0xb8b8b8],
    LEGS = [0x2b3a55, 0x333840, 0x5a4a3a, 0x1d1f24, 0x6b6f76, 0x3a4a3a];
  function pick(list, id, k) { return list[(id * 7 + (k || 0)) % list.length]; }
  // A standing person about 1.75 m tall (scaled for a child), with layered jacket/scarf/shoes, varied
  // hairstyles or Swedish beanie/cap, and optional backpack or shoulder bag.
  function person(o) {
    var pid = o.id || 0;
    var g = new T.Group(), sh = soft(o.shirt), tr = soft(o.trousers), sk = soft(o.skin);
    var shoeCol = pick([0x22252a, 0x3b2c22, 0xe8e6e0, 0x2a3548], pid, 5);
    var shoe = soft(shoeCol), sole = soft(0xd8d8d4);
    var legs = [-1, 1].map(function (sd) {
      var l = limb(g, sd * 0.1, 0.92, 0, [[0.075, 0.42, tr], [0.064, 0.36, tr]]);
      l.add(mesh(box(0.11, 0.065, 0.24), shoe, 0, -0.85, -0.04));
      l.add(mesh(box(0.116, 0.024, 0.255), sole, 0, -0.89, -0.04));
      return l;
    });
    var pelvis = mesh(capsule(0.12, 0.14), tr, 0, 0.95, 0); pelvis.rotation.z = Math.PI / 2; pelvis.scale.z = 0.75; g.add(pelvis);
    g.add(mesh(box(0.32, 0.045, 0.19), soft(0x23201e), 0, 1.01, 0));   // belt / jacket hem
    var torso = mesh(capsule(0.165, 0.31), sh, 0, 1.24, 0); torso.scale.set(1.12, 1, 0.70); g.add(torso);
    // Collar / warm scarf around the neck.
    var scarfCol = pick([0xc83e36, 0x2c4a6e, 0xd8b86a, 0x3a4048, 0xe6e2d8], pid, 2);
    var collar = mesh(cyl(0.082, 0.098, 0.065, 12), soft(o.hair == null ? 0x1d2a4a : scarfCol), 0, 1.52, 0); g.add(collar);
    g.add(mesh(cyl(0.048, 0.054, 0.1, 10), sk, 0, 1.58, 0));
    var head = mesh(ball(0.105), sk, 0, 1.69, 0); head.scale.y = 1.08; g.add(head);
    g.add(mesh(ball(0.017), sk, 0, 1.675, -0.105));                    // subtle nose
    if (o.hair != null) {
      var hMat = soft(o.hair), hStyle = pid % 5;
      if (hStyle === 3) {
        // Knit Swedish beanie (mössa).
        var bCol = soft(pick([0x24344c, 0x7c2e2e, 0x3a483c, 0xc29336, 0x2d3036], pid, 4));
        var hat = mesh(new T.SphereGeometry(0.116, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), bCol, 0, 1.71, 0.005); hat.scale.set(1, 1.08, 1.02); g.add(hat);
        g.add(mesh(cyl(0.114, 0.116, 0.036, 14), bCol, 0, 1.73, 0.005));
      } else if (hStyle === 4) {
        // Baseball cap + hair underneath.
        var cMat = soft(pick([0x22385c, 0x26292e, 0x5c362e, 0x305844], pid, 6));
        var cap = mesh(new T.SphereGeometry(0.114, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), cMat, 0, 1.72, 0.005); g.add(cap);
        g.add(mesh(box(0.16, 0.016, 0.11), cMat, 0, 1.73, -0.11));
        var underH = mesh(ball(0.104), hMat, 0, 1.69, 0.03); underH.scale.set(0.96, 0.8, 0.9); g.add(underH);
      } else {
        var hair = mesh(ball(0.112), hMat, 0, 1.72, 0.02); hair.scale.set(1.02, 0.88, 1.04); g.add(hair);
        if (hStyle === 1) {
          // Longer hair down the back of the neck.
          var backH = mesh(capsule(0.088, 0.14), hMat, 0, 1.61, 0.055); backH.scale.set(1.12, 1, 0.65); g.add(backH);
        } else if (hStyle === 2) {
          // Ponytail.
          var pony = mesh(capsule(0.038, 0.14), hMat, 0, 1.64, 0.125); pony.rotation.x = 0.35; g.add(pony);
        }
      }
    }
    [-0.037, 0.037].forEach(function (x) {
      g.add(mesh(ball(0.011), mat(0x1a1a1a), x, 1.70, -0.10));
      g.add(mesh(box(0.026, 0.007, 0.006), soft(o.hair != null ? o.hair : 0x2a1d14), x, 1.724, -0.10));
    });
    // Optional backpack on adult walkers.
    if (o.bag) {
      var bagC = soft(pick([0x2a3648, 0x4c3a2e, 0x2f4f42, 0x6b2f35], pid, 3));
      g.add(mesh(box(0.27, 0.36, 0.14), bagC, 0, 1.28, 0.17));
      g.add(mesh(box(0.22, 0.14, 0.04), soft(0x1d2228), 0, 1.18, 0.25));
    }
    var arms = [-1, 1].map(function (sd) {
      var a = limb(g, sd * 0.205, 1.47, 0, [[0.054, 0.28, sh], [0.047, 0.25, sh]]);
      a.add(mesh(ball(0.044), sk, 0, -0.58, 0)); a.rotation.z = sd * 0.07;
      if (o.tote && sd > 0) a.add(mesh(box(0.10, 0.26, 0.24), soft(0xcbb996), 0.03, -0.70, 0));
      return a;
    });
    if (o.scale) g.scale.setScalar(o.scale);
    g.userData.legs = legs; g.userData.arms = arms; g.userData.stride = 4.5 / (o.scale || 1); g.userData.swing = 0.5; g.userData.bob = true;
    return g;
  }
  // A bicycle with its rider: diamond frame, tyres, bars, lights, rear rack and saddle; varied helmets.
  function cyclist(n, col) {
    var g = new T.Group(), frame = soft(pick([0x1f6fb2, 0xc0392b, 0x2e8b57, 0x222222, 0xd0d4d8, 0x3b4d63], n.id)), dark = soft(0x1c1c1c), metal = soft(0xa7adb4);
    [0.52, -0.52].forEach(function (z) {
      var t = mesh(new T.TorusGeometry(0.31, 0.035, 8, 24), dark, 0, 0.34, z); t.rotation.y = Math.PI / 2; g.add(t);
      [0, Math.PI / 3, Math.PI * 2 / 3].forEach(function (a) { var sp = mesh(box(0.009, 0.58, 0.01), metal, 0, 0.34, z); sp.rotation.x = a; g.add(sp); });
    });
    var rear = V(0, 0.34, 0.52), front = V(0, 0.34, -0.52), bb = V(0, 0.3, 0.05), seat = V(0, 0.85, 0.2), headT = V(0, 0.9, -0.36), headB = V(0, 0.75, -0.4);
    [[bb, seat], [bb, headB], [seat, headT], [bb, rear], [seat, rear], [headB, front], [headB, headT]].forEach(function (q) { g.add(tube(q[0], q[1], 0.022, frame)); });
    g.add(tube(headT, V(0, 1.0, -0.38), 0.018, metal));
    g.add(tube(V(-0.25, 1.0, -0.38), V(0.25, 1.0, -0.38), 0.016, metal));                 // handlebar
    g.add(mesh(box(0.11, 0.04, 0.24), dark, 0, 0.9, 0.22));                                 // saddle
    // Rear rack + front white LED headlight + rear red taillight.
    g.add(mesh(box(0.14, 0.025, 0.34), dark, 0, 0.70, 0.54));
    g.add(mesh(box(0.045, 0.045, 0.04), mat(0xfff6d0, true), 0, 0.94, -0.41));
    g.add(mesh(box(0.045, 0.04, 0.03), mat(0xff2c24, true), 0, 0.70, 0.72));
    // The rider: torso leaning forward from the saddle, arms to the bar, varied helmet colour.
    var sh = soft(col), sk = soft(pick(SKIN, n.id)), tr = soft(pick(LEGS, n.id, 2));
    var helmCol = pick([0x242830, 0xe8ecee, 0xf0c419, 0x264b7a, 0x3c6b58], n.id, 3);
    var body = new T.Group(); body.position.set(0, 0.98, 0.22); body.rotation.x = -0.55; g.add(body);
    var tor = mesh(capsule(0.15, 0.3), sh, 0, 0.3, 0); tor.scale.set(1.1, 1, 0.7); body.add(tor);
    var hd = new T.Group(); hd.position.set(0, 0.62, 0); hd.rotation.x = 0.45; body.add(hd);
    hd.add(mesh(ball(0.1), sk, 0, 0.06, 0));
    var helm = mesh(new T.SphereGeometry(0.125, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), soft(helmCol), 0, 0.08, 0.02); helm.scale.z = 1.22; hd.add(helm);
    var sx = Math.sin(-0.55), cx = Math.cos(-0.55);
    [-1, 1].forEach(function (sd) {
      var shoulder = V(sd * 0.18, 0.98 + 0.5 * cx, 0.22 + 0.5 * sx), grip = V(sd * 0.23, 1.0, -0.37);
      g.add(tube(shoulder, grip, 0.045, sh)); g.add(mesh(ball(0.045), sk, grip.x, grip.y, grip.z));
    });
    // Legs from the hips to the pedals; updated each frame from the crank angle.
    var crank = new T.Group(); crank.position.copy(bb); g.add(crank);
    crank.add(mesh(box(0.03, 0.36, 0.03), metal, 0.06, 0, 0));
    var legs = [-1, 1].map(function (sd) {
      return { sd: sd, thigh: tube(V(0, 0, 0), V(0, -1, 0), 0.07, tr), shin: tube(V(0, 0, 0), V(0, -1, 0), 0.058, tr), foot: mesh(box(0.1, 0.07, 0.22), dark) };
    });
    legs.forEach(function (l) { g.add(l.thigh); g.add(l.shin); g.add(l.foot); });
    var hip = V(0, 0.98, 0.22), pedal = V(), knee = V();
    g.userData.pedal = function (ph) {
      crank.rotation.x = ph;
      legs.forEach(function (l) {
        var a = ph + (l.sd > 0 ? Math.PI : 0);
        hip.set(l.sd * 0.1, 0.98, 0.22);
        pedal.set(l.sd * 0.12, bb.y + Math.cos(a) * 0.17, bb.z - Math.sin(a) * 0.17);
        // Knee by two-bone reach: thigh and shin 0.45 m each, the knee bending forwards.
        var dz = pedal.z - hip.z, dy = pedal.y - hip.y, d = Math.min(0.89, Math.sqrt(dz * dz + dy * dy)), h = Math.sqrt(Math.max(0, 0.2025 - d * d / 4));
        var uz = dz / d, uy = dy / d, pz = uy, py = -uz;
        if (pz > 0) { pz = -pz; py = -py; }
        knee.set(l.sd * 0.11, hip.y + uy * d / 2 + py * h, hip.z + uz * d / 2 + pz * h);
        setTube(l.thigh, hip, knee); setTube(l.shin, knee, pedal);
        l.foot.position.set(pedal.x, pedal.y + 0.02, pedal.z - 0.04);
      });
    };
    g.userData.pedal(0); g.userData.stride = 1.8;
    return g;
  }
  // Four legs on pivots in the order front left, front right, rear left, rear right.
  function quadLegs(g, xs, zFront, zRear, top, upper, lower, upMat, loMat, hoofMat) {
    var legs = [];
    [zFront, zRear].forEach(function (z) {
      [-xs, xs].forEach(function (x) {
        var l = limb(g, x, top, z, [[upper[0], upper[1], upMat], [lower[0], lower[1], loMat]]);
        l.add(mesh(box(lower[0] * 2.4, 0.08, lower[0] * 2.8), hoofMat, 0, -(upper[1] + lower[1]) - lower[0], 0));
        legs.push(l);
      });
    });
    return legs;
  }
  // A bull moose: dark body with a high shoulder hump, long pale legs, a long drooping muzzle, the
  // bell under the throat and broad palmate antlers.
  function moose() {
    var g = new T.Group(), coat = soft(0x3b2a1c), legC = soft(0x8a7660), dark = soft(0x1e1610), horn = soft(0xcbb48c);
    var body = mesh(capsule(0.45, 1.3), coat, 0, 1.5, 0.05); body.rotation.x = Math.PI / 2; body.scale.set(0.85, 1, 1.05); g.add(body);
    var hump = mesh(ball(0.42), coat, 0, 1.78, -0.45); hump.scale.set(0.85, 0.85, 1.15); g.add(hump);
    var rump = mesh(ball(0.4), coat, 0, 1.55, 0.65); rump.scale.set(0.9, 0.95, 1); g.add(rump);
    g.add(tube(V(0, 1.75, -0.7), V(0, 1.95, -1.15), 0.2, coat));                               // neck
    var hd = new T.Group(); hd.position.set(0, 1.98, -1.2); hd.rotation.x = -0.45; g.add(hd);
    var skull = mesh(capsule(0.15, 0.4), coat, 0, 0, -0.25); skull.rotation.x = Math.PI / 2; hd.add(skull);
    var nose = mesh(ball(0.16), dark, 0, -0.03, -0.55); nose.scale.set(0.9, 1, 1.25); hd.add(nose);
    [-1, 1].forEach(function (sd) {
      hd.add(mesh(ball(0.025), mat(0x0a0a0a), sd * 0.12, 0.06, -0.18));                       // eyes
      var ear = mesh(new T.ConeGeometry(0.06, 0.22, 6), coat, sd * 0.14, 0.17, 0.0); ear.rotation.z = -sd * 0.7; hd.add(ear);
      // Antler: a flat palm out to the side with a row of tines along its edge.
      var palm = mesh(ball(0.3), horn, sd * 0.42, 0.28, 0.02); palm.scale.set(1.1, 0.12, 0.7); palm.rotation.z = sd * 0.35; hd.add(palm);
      for (var k = 0; k < 4; k++) { var tine = mesh(new T.ConeGeometry(0.03, 0.18, 5), horn, sd * (0.55 + k * 0.05), 0.42 + k * 0.03, -0.15 + k * 0.1); tine.rotation.z = -sd * 0.3; hd.add(tine); }
      hd.add(tube(V(sd * 0.1, 0.12, 0.02), V(sd * 0.25, 0.22, 0.02), 0.035, horn));
    });
    g.add(mesh(capsule(0.05, 0.2), coat, 0, 1.62, -1.12));                                       // the bell under the throat
    g.add(mesh(capsule(0.05, 0.1), coat, 0, 1.6, 1.05));                                         // short tail
    g.userData.legs = quadLegs(g, 0.22, -0.55, 0.65, 1.26, [0.1, 0.55], [0.055, 0.6], coat, legC, dark);
    g.userData.stride = 2.2; g.userData.swing = 0.55;
    return g;
  }
  // A horse with its rider sitting up in the saddle, legs down each side, in a reflective vest.
  function horse(n) {
    var g = new T.Group(), coat = soft(pick([0x7a4a2a, 0x5a3520, 0x2a1d14, 0xb08a5a], n.id)), dk = soft(0x221710), sock = soft(0x2a2420);
    var body = mesh(capsule(0.34, 1.05), coat, 0, 1.35, 0.05); body.rotation.x = Math.PI / 2; body.scale.set(0.82, 1, 1.05); g.add(body);
    g.add(mesh(ball(0.36), coat, 0, 1.42, 0.62));                                                // hindquarters
    g.add(tube(V(0, 1.5, -0.6), V(0, 2.0, -0.95), 0.16, coat));                                  // neck
    var hd = new T.Group(); hd.position.set(0, 2.05, -1.0); hd.rotation.x = -0.9; g.add(hd);
    var skull = mesh(capsule(0.11, 0.38), coat, 0, 0, -0.22); skull.rotation.x = Math.PI / 2; hd.add(skull);
    hd.add(mesh(ball(0.1), dk, 0, -0.02, -0.45));                                                  // muzzle
    [-1, 1].forEach(function (sd) {
      hd.add(mesh(ball(0.02), mat(0x0a0a0a), sd * 0.09, 0.05, -0.12));
      var ear = mesh(new T.ConeGeometry(0.035, 0.14, 6), coat, sd * 0.06, 0.13, 0.05); hd.add(ear);
    });
    var mane = tube(V(0, 1.7, -0.68), V(0, 2.12, -0.98), 0.05, dk); mane.position.z += 0.06; g.add(mane);
    g.add(tube(V(0, 1.5, 0.95), V(0, 0.85, 1.12), 0.07, dk));                                    // tail
    g.userData.legs = quadLegs(g, 0.18, -0.5, 0.62, 1.11, [0.085, 0.5], [0.05, 0.52], coat, sock, dk);
    g.add(mesh(box(0.5, 0.08, 0.55), soft(0x4a2a18), 0, 1.68, -0.05));                            // saddle
    // Rider.
    var vest = soft(0xd8f02c), tr = soft(0x30343c), sk = soft(pick(SKIN, n.id, 1)), boot = soft(0x1a1a1a);
    var tor = mesh(capsule(0.15, 0.3), vest, 0, 2.02, 0.0); tor.scale.set(1.1, 1, 0.7); g.add(tor);
    g.add(mesh(ball(0.1), sk, 0, 2.48, -0.02));
    var helm = mesh(new T.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), soft(0x2a2d33), 0, 2.5, 0.0); helm.scale.z = 1.15; g.add(helm);
    [-1, 1].forEach(function (sd) {
      g.add(tube(V(sd * 0.12, 1.75, 0.0), V(sd * 0.3, 1.5, -0.2), 0.07, tr));                  // thigh down the side
      g.add(tube(V(sd * 0.3, 1.5, -0.2), V(sd * 0.3, 1.08, -0.05), 0.055, tr));                 // shin
      g.add(mesh(box(0.1, 0.08, 0.24), boot, sd * 0.3, 1.04, -0.09));
      g.add(tube(V(sd * 0.18, 2.24, -0.02), V(sd * 0.12, 1.9, -0.32), 0.045, vest));            // arms to the reins
      g.add(mesh(ball(0.04), sk, sd * 0.12, 1.88, -0.34));
    });
    g.userData.stride = 2.0; g.userData.swing = 0.35;
    return g;
  }
  function makeNpc(n) {
    var g = new T.Group(), col = n.color || "#286ee0";
    if (!shadowMat) shadowMat = keep(new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    if (n.mode !== "train") g.add(shadow(n.hw * 2 + 0.3, n.hl * 2 + 0.3));
    var fig = null;
    if (n.kind === "officer") {
      fig = person({ shirt: 0xd8f02c, trousers: 0x1d2a4a, skin: pick(SKIN, n.id), hair: null });
      fig.add(mesh(cyl(0.11, 0.115, 0.08, 14), mat(0x1d2a4a), 0, 1.79, 0));                 // cap
      fig.add(mesh(box(0.22, 0.02, 0.1), mat(0x111111), 0, 1.76, -0.1));
      fig.userData.raise = fig.userData.arms[1];                                            // the arm raised for stop
    } else if (n.kind === "ped" || n.kind === "child" || n.kind === "stroll") {
      var child = n.kind === "child";
      fig = person({ id: n.id, shirt: col, trousers: pick(LEGS, n.id, 1), skin: pick(SKIN, n.id), hair: pick(HAIR, n.id, 3), scale: child ? 0.62 : 0.94 + (n.id % 3) * 0.03, bag: !child && (n.id % 4 === 0), tote: !child && (n.id % 4 === 2) });
      if (child) fig.add(mesh(box(0.26, 0.3, 0.12), mat(0xd04a3a), 0, 1.28, 0.16));          // school bag
    } else if (n.kind === "cyclist" || n.kind === "bike") {
      fig = cyclist(n, col);
    } else if (n.kind === "horse") {
      fig = horse(n);
    } else if (n.kind === "moose") {
      fig = moose();
    } else if (n.kind === "train" || n.kind === "tram") {
      var tram = n.kind === "tram";
      for (var k = 0; k < (n.cars || 4); k++) {
        g.add(mesh(box(tram ? 2.6 : 3.2, tram ? 3.2 : 3.6, 12.8), mat(tram ? 0x2a62b8 : k === 0 ? 0xc0392b : 0x8e959e), 0, tram ? 1.8 : 2.0, k * 13.5));
        g.add(mesh(box(tram ? 2.65 : 3.25, 0.8, 11), mat(0x30363e), 0, tram ? 2.4 : 2.6, k * 13.5));
        if (tram) g.add(mesh(box(2.65, 0.25, 12.8), mat(0xf2f4f6), 0, 0.9, k * 13.5));
      }
      if (tram) g.add(mesh(box(0.08, 1.4, 0.08), mat(0x30363e), 0, 4.0, 0));
    } else if (n.kind === "cone") {
      g.add(mesh(cyl(0.03, 0.26, 0.75, 8), mat(0xff7a1a), 0, 0.38, 0));
      g.add(mesh(cyl(0.12, 0.17, 0.12, 8), mat(0xffffff), 0, 0.4, 0));
    } else {
      var L = n.hl * 2, Wd = n.hw * 2;
      var wheels = function (zs, r) {
        zs.forEach(function (z) { [-1, 1].forEach(function (sd) {
          var wh = mesh(cyl(r, r, 0.32, 12), mat(0x1c1c1c), sd * (n.hw - 0.12), r, z); wh.rotation.z = Math.PI / 2; g.add(wh);
          var hub = mesh(cyl(r * 0.45, r * 0.45, 0.34, 8), mat(0x9aa0a6), sd * (n.hw - 0.12), r, z); hub.rotation.z = Math.PI / 2; g.add(hub);
        }); });
      };
      if (n.kind === "bus") {
        g.add(mesh(box(Wd, 2.75, L), mat(col), 0, 0.3 + 1.375, 0));
        g.add(mesh(box(Wd + 0.03, 0.22, L - 0.1), mat(0x1f5ea8), 0, 1.15, 0));               // regional blue livery stripe
        g.add(mesh(box(Wd + 0.02, 1.05, L - 2.0), paint(0x222c38), 0, 2.12, 0.45));          // glossy side windows
        g.add(mesh(box(Wd - 0.18, 1.35, 0.05), paint(0x222c38), 0, 2.02, -n.hl - 0.01));     // windscreen
        g.add(mesh(box(Wd - 0.3, 0.3, 0.05), mat(0xffa61e, true), 0, 2.85, -n.hl - 0.02));   // destination sign
        g.add(mesh(box(Wd - 0.8, 0.26, 2.8), mat(0xd0d4da), 0, 3.16, 0.6));                  // roof AC unit
        [-1, 1].forEach(function (sd) { g.add(mesh(box(0.36, 0.18, 0.06), mat(0xfff6d0, true), sd * (n.hw - 0.36), 0.78, -n.hl - 0.02)); });
        g.add(mesh(box(0.04, 2.0, 1.1), mat(0x2a3038), n.hw + 0.01, 1.3, -n.hl + 1.4));      // front door, kerb side
        g.add(mesh(box(0.04, 2.0, 1.1), mat(0x2a3038), n.hw + 0.01, 1.3, 0.6));              // middle door
        [-1, 1].forEach(function (sd) { g.add(mesh(box(0.34, 0.22, 0.06), mat(0xd83228, true), sd * (n.hw - 0.34), 0.92, n.hl + 0.01)); });
        g.add(mesh(box(0.56, 0.14, 0.04), mat(0xf4f4f0, true), 0, 0.66, n.hl + 0.02));       // rear plate
        wheels([-n.hl + 2.3, n.hl - 3.0], 0.5);
      } else if (n.kind === "truck") {
        g.add(mesh(box(Wd, 2.55, 2.45), paint(0xeceef2), 0, 1.75, -n.hl + 1.22));
        g.add(mesh(box(Wd - 0.16, 0.92, 0.08), paint(0x222c38), 0, 2.35, -n.hl + 0.0));      // cab windscreen
        g.add(mesh(box(Wd + 0.04, 0.14, 0.32), mat(0x20242a), 0, 2.86, -n.hl - 0.08));       // sun visor
        g.add(mesh(box(Wd - 0.5, 0.72, 0.06), mat(0x1f242a), 0, 1.22, -n.hl - 0.01));        // Scania/Volvo front grille
        [-1, 1].forEach(function (sd) { g.add(mesh(box(0.36, 0.16, 0.06), mat(0xfff6d0, true), sd * (n.hw - 0.32), 0.72, -n.hl - 0.02)); });
        g.add(mesh(box(Wd, 3.25, L - 2.8), mat(0x9aa3b4), 0, 2.22, 1.4));
        [-1, 1].forEach(function (sd) { g.add(mesh(box(0.38, 0.16, 0.06), mat(0xd83228, true), sd * (n.hw - 0.36), 0.75, n.hl + 0.01)); });
        wheels([-n.hl + 1.3, n.hl - 2.8, n.hl - 1.6], 0.5);
      } else if (n.kind === "tractor") {
        g.add(mesh(box(Wd - 0.6, 1.0, L), mat(0x2f8a3a), 0, 1.0, 0));
        g.add(mesh(box(Wd - 0.7, 1.3, 1.3), mat(0x303a4a), 0, 2.1, 0.5));
        [[-1, 1, 0.75], [1, 1, 0.75], [-1, -1, 0.45], [1, -1, 0.45]].forEach(function (w) {
          var wh = mesh(new T.CylinderGeometry(w[2], w[2], 0.4, 10), mat(0x1c1c1c), w[0] * (n.hw - 0.1), w[2], w[1] * 1.0);
          wh.rotation.z = Math.PI / 2; g.add(wh);
        });
      } else {
        var body = n.kind === "amb" ? "#f0e040" : n.kind === "police" ? "#f2f4f6" : col;
        var cStyle = n.kind === "police" ? "kombi" : n.kind === "amb" ? "suv" : ["sedan", "kombi", "suv"][(n.id || 0) % 3];
        var yOff = cStyle === "suv" ? 0.08 : 0;
        carBody(g, n, body, cStyle);
        // Sculpted twin LED headlights + front grille with chrome trim + Swedish [S] license plates.
        [-1, 1].forEach(function (sd) {
          g.add(mesh(box(0.38, 0.14, 0.05), mat(0x1a1e24), sd * (n.hw - 0.30), 0.71 + yOff, -n.hl - 0.005));
          g.add(mesh(box(0.32, 0.09, 0.06), mat(0xfff8dc, true), sd * (n.hw - 0.30), 0.72 + yOff, -n.hl - 0.015));
        });
        g.add(mesh(box(Wd - 0.78, 0.20, 0.05), mat(0x181c20), 0, 0.56 + yOff, -n.hl - 0.01));     // grille
        g.add(mesh(box(Wd - 0.84, 0.035, 0.06), mat(0xc4ccd4), 0, 0.62 + yOff, -n.hl - 0.015));    // chrome grille bar
        g.add(mesh(box(Wd - 0.08, 0.17, 0.10), mat(0x24282e), 0, 0.36 + yOff * 0.5, -n.hl + 0.01));
        g.add(mesh(box(Wd - 0.08, 0.17, 0.10), mat(0x24282e), 0, 0.36 + yOff * 0.5, n.hl - 0.01));
        // Swedish white license plates with blue EU strip (front and rear), cleanly proud of the bumper.
        [-1, 1].forEach(function (end) {
          var pz = end * (n.hl + 0.055);
          g.add(mesh(box(0.46, 0.11, 0.015), mat(0xf4f4f0, true), 0, 0.43 + yOff * 0.5, pz));
          g.add(mesh(box(0.06, 0.11, 0.01), mat(0x1b4fb0, true), -0.20 * end, 0.43 + yOff * 0.5, pz + end * 0.008));
        });
        // Deeper wheels with metallic alloy hubs & bright center caps.
        var wr = cStyle === "suv" ? 0.36 : 0.33;
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (w) {
          var wx = w[0] * (n.hw - 0.08), wz = w[1] * (n.hl - 0.8);
          var wh = mesh(cyl(wr, wr, 0.24, 18), mat(0x1a1c20), wx, wr, wz); wh.rotation.z = Math.PI / 2; g.add(wh);
          var rim = mesh(cyl(wr * 0.62, wr * 0.62, 0.255, 14), mat(0xc2c8d0), wx, wr, wz); rim.rotation.z = Math.PI / 2; g.add(rim);
          var cap = mesh(cyl(wr * 0.22, wr * 0.22, 0.27, 10), mat(0x30363e), wx, wr, wz); cap.rotation.z = Math.PI / 2; g.add(cap);
        });
        // Sculpted twin rear taillights (brighten on braking) + subtle white reverse lenses.
        g.userData.brake = new T.MeshBasicMaterial({ color: 0x8a1e18 });
        [-1, 1].forEach(function (sd) {
          g.add(mesh(box(0.46, 0.14, 0.055), g.userData.brake, sd * (n.hw - 0.32), 0.77 + yOff, n.hl + 0.01));
          g.add(mesh(box(0.14, 0.045, 0.06), mat(0xdce2e8), sd * (n.hw - 0.44), 0.73 + yOff, n.hl + 0.014));
        });
        if (n.kind === "police") {
          g.add(mesh(box(Wd + 0.02, 0.22, L - 0.6), mat(0x1d4fa8), 0, 0.68, 0));
          g.add(mesh(box(Wd + 0.02, 0.1, L - 0.6), mat(0xf8c628), 0, 0.84, 0));
        }
        if (n.kind === "amb" || n.kind === "police") {
          g.userData.siren = [mesh(box(0.35, 0.18, 0.25), new T.MeshBasicMaterial({ color: 0x4aa0ff }), -0.35, 1.65 + yOff, -0.3),
                              mesh(box(0.35, 0.18, 0.25), new T.MeshBasicMaterial({ color: 0x4aa0ff }), 0.35, 1.65 + yOff, -0.3)];
          g.userData.siren.forEach(function (o) { g.add(o); });
        }
      }
      var shCar = shadow(Wd * 1.05, L * 0.96); shCar.material = ensureShadowMat(); g.add(shCar);
      if (night && !n.parked) {
        [-1, 1].forEach(function (sd) {
          var hlGlow = new T.Mesh(new T.PlaneGeometry(0.95, 0.95), glowMat(0xfff2cc, 0.42));
          hlGlow.position.set(sd * (n.hw - 0.30), 0.74, -n.hl - 0.08); hlGlow.rotation.y = Math.PI; g.add(hlGlow);
          var tlGlow = new T.Mesh(new T.PlaneGeometry(0.75, 0.75), glowMat(0xff3828, 0.38));
          tlGlow.position.set(sd * (n.hw - 0.32), 0.77, n.hl + 0.08); g.add(tlGlow);
        });
      }
      // Indicator lamps on each corner; lit with subtle amber glow on the side the vehicle blinks to.
      g.userData.blink = [-1, 1].map(function (side) {
        var m = new T.MeshBasicMaterial({ color: 0x4a3a20 });
        var gls = [];
        [-1, 1].forEach(function (end) {
          g.add(mesh(box(0.18, 0.14, 0.16), m, side * (n.hw - 0.01), 0.85, end * (n.hl - 0.04)));
          var gl = new T.Mesh(new T.PlaneGeometry(0.65, 0.65), glowMat(0xffa61e, 0.55));
          gl.position.set(side * (n.hw + 0.08), 0.85, end * (n.hl - 0.04));
          if (end < 0) gl.rotation.y = Math.PI;
          gl.visible = false; g.add(gl); gls.push(gl);
        });
        return { m: m, gls: gls };
      });
    }
    if (fig) { g.add(fig); Object.assign(g.userData, fig.userData); }
    markNoCull(g); scene.add(g);
    return g;
  }
  // Three Swedish passenger-car silhouettes (sedan, kombi/station wagon, SUV) with glossy tinted glass,
  // roof rails, pillars, door handles and colour-matched door mirrors.
  var paints = {}, carGeos = {}, carGlassMat = null;
  function paint(c) { return paints[c] || (paints[c] = keep(new T.MeshPhongMaterial({ color: c, specular: 0x808892, shininess: 85 }))); }
  function carBody(g, n, col, style) {
    style = style || "sedan";
    var hl = n.hl - 0.06, hw = n.hw - 0.06, k = style + ":" + hl + "," + hw;
    if (!carGeos[k]) {
      var ext = function (pts, depth, bev) {
        var sh = new T.Shape(); sh.moveTo(pts[0][0], pts[0][1]);
        for (var i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
        var geo = new T.ExtrudeGeometry(sh, { depth: depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 2 });
        geo.translate(0, 0, -depth / 2); return keep(geo);
      };
      // Shape x is -z (the car's front is at z = -hl): a quarter turn about y puts the push across the width.
      var suv = style === "suv", kombi = style === "kombi";
      var lo = suv ? 0.38 : 0.30, belt = suv ? 1.06 : 0.98, roof = suv ? 1.60 : 1.43, f = hl, r = -hl;
      var rGlass = kombi ? r + 0.34 : suv ? r + 0.42 : r + 1.12;
      var rDeck = kombi ? r + 0.14 : suv ? r + 0.20 : r + 0.52;
      carGeos[k] = {
        body: ext([[f, lo], [f, suv ? 0.84 : 0.74], [f - 0.22, suv ? 0.98 : 0.87], [f - 1.15, belt], [rDeck, belt + 0.02], [r, suv ? 1.0 : 0.90], [r, lo]], hw * 2 - 0.08, 0.06),
        glass: ext([[f - 1.10, belt], [f - 1.82, roof - 0.02], [rGlass, roof - 0.02], [rDeck + 0.04, belt]], hw * 2 - 0.26, 0.04),
        roof: ext([[f - 1.80, roof - 0.04], [rGlass + 0.02, roof - 0.04], [rGlass + 0.05, roof + 0.02], [f - 1.84, roof + 0.02]], hw * 2 - 0.24, 0.03)
      };
    }
    if (!carGlassMat) carGlassMat = keep(new T.MeshPhongMaterial({ color: 0x1d2936, specular: 0x9ab8d4, shininess: 115 }));
    var G3 = carGeos[k], pMat = paint(col), suv = style === "suv", kombi = style === "kombi";
    [[G3.body, pMat], [G3.glass, carGlassMat], [G3.roof, pMat]].forEach(function (q) {
      var m = new T.Mesh(q[0], q[1]); m.rotation.y = Math.PI / 2; g.add(m);
    });
    var pilY = suv ? 1.32 : 1.20;
    g.add(mesh(box(n.hw * 2 - 0.14, 0.46, 0.10), pMat, 0, pilY, 0.10));                        // B-pillar
    if (kombi || suv) {
      g.add(mesh(box(n.hw * 2 - 0.14, 0.46, 0.10), pMat, 0, pilY, n.hl - 1.05));               // C-pillar
      [-1, 1].forEach(function (sd) {
        g.add(mesh(box(0.04, 0.045, 2.0), mat(0xa8b0b8), sd * (n.hw - 0.26), suv ? 1.65 : 1.48, 0.35));   // roof rails
      });
    }
    if (suv) g.add(mesh(box(n.hw * 2 - 0.02, 0.14, n.hl * 1.92), mat(0x22262b), 0, 0.38, 0)); // SUV lower cladding
    [-1, 1].forEach(function (sd) {
      g.add(mesh(box(0.16, 0.10, 0.12), pMat, sd * (n.hw + 0.05), suv ? 1.08 : 1.0, -hl + 1.25));   // door mirrors
      g.add(mesh(box(0.03, 0.035, 0.14), mat(0x262a30), sd * (n.hw - 0.01), suv ? 0.94 : 0.86, 0.0)); // door handles
    });
  }
  function updateNpcs(api, G, dt) {
    var seen = {};
    G.npcs.forEach(function (n) {
      var g = npcMeshes[n.id] || (npcMeshes[n.id] = makeNpc(n));
      seen[n.id] = true;
      var pose = n.mode === "train" ? n.poly.at(n.t) : api.npcPose(n);
      g.position.x = pose.x; g.position.z = pose.y; g.rotation.y = -pose.a;
      // Arms and legs: a walking swing in step with the speed, the pedals going round on a bike.
      var ud = g.userData;
      if (ud.raise) ud.raise.rotation.z = n.vu ? 0.07 : 2.75;
      if (ud.legs || ud.pedal) {
        var spd = n.mode === "walk" ? Math.abs(n.vu || 0) + Math.abs(n.vs || 0) : Math.abs(n.v || 0);
        ud.ph = (ud.ph || 0) + spd * (dt || 0) * (ud.stride || 4.5);
        if (ud.pedal) ud.pedal(ud.ph);
        if (ud.legs) {
          ud.amp = (ud.amp || 0) + (Math.min(1, spd / 1.2) * (ud.swing || 0.5) - (ud.amp || 0)) * Math.min(1, (dt || 0) * 6);
          var sw = Math.sin(ud.ph) * ud.amp;
          ud.legs[0].rotation.x = sw; ud.legs[1].rotation.x = -sw;
          if (ud.legs[3]) { ud.legs[2].rotation.x = -sw; ud.legs[3].rotation.x = sw; }
          if (ud.arms) { ud.arms[0].rotation.x = -sw * 0.8; ud.arms[1].rotation.x = ud.raise && !n.vu ? 0 : sw * 0.8; }
          if (ud.bob) g.position.y = Math.abs(Math.sin(ud.ph)) * 0.07 * ud.amp;
        }
      }
      if (g.userData.brake) {
        var dv = (g.userData.lastV != null ? g.userData.lastV - n.v : 0);
        g.userData.lastV = n.v;
        g.userData.brakeT = dv > 0.04 || (n.v < 0.3 && !n.parked) ? 0.4 : Math.max(0, (g.userData.brakeT || 0) - 0.016);
        g.userData.brake.color.setHex(g.userData.brakeT > 0 ? 0xff2a1a : 0x7a2018);
      }
      if (g.userData.blink) {
        var on = Math.floor(G.t * 2.6) % 2 === 1;
        var bL = (n.blink < 0 || n.blink === 2) && on, bR = n.blink > 0 && on;
        g.userData.blink[0].m.color.setHex(bL ? 0xffb020 : 0x4a3a20);
        g.userData.blink[0].gls.forEach(function (gl) { gl.visible = bL; });
        g.userData.blink[1].m.color.setHex(bR ? 0xffb020 : 0x4a3a20);
        g.userData.blink[1].gls.forEach(function (gl) { gl.visible = bR; });
      }
      if (g.userData.siren) {
        var f = Math.floor(G.t * 6) % 2;
        g.userData.siren[0].material.color.setHex(f ? 0x4aa0ff : 0x10224a);
        g.userData.siren[1].material.color.setHex(f ? 0x10224a : 0x4aa0ff);
      }
    });
    Object.keys(npcMeshes).forEach(function (k) { if (!seen[k]) { drop(npcMeshes[k]); delete npcMeshes[k]; } });
  }

  // Sky dome with a soft gradient, a few low-poly clouds and a dark line of forest on the horizon.
  // All three follow the car; they are drawn past the fog, so they keep their colour.
  var skyDome, clouds, forest, sunHalo, starField;
  function buildSkyline() {
    var geo = new T.SphereGeometry(420, 32, 24), col = [], pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) col.push(0, 0, 0);
    geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
    skyDome = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false, toneMapped: false }));
    skyDome.renderOrder = -2; scene.add(skyDome);
    sunHalo = new T.Mesh(new T.PlaneGeometry(90, 90), new T.MeshBasicMaterial({
      map: makeGlowTex(), color: 0xfff5d8, transparent: true, opacity: 0.75, fog: false, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false
    }));
    var sLen = Math.hypot(55, 72, 30);
    sunHalo.position.set(55 / sLen * 380, 72 / sLen * 380, 30 / sLen * 380);
    sunHalo.lookAt(0, 0, 0);
    sunHalo.renderOrder = -1;
    scene.add(sunHalo);
    var stN = 360, stPos = new Float32Array(stN * 3), sr = Math.random;
    for (var si = 0; si < stN; si++) {
      var phi = sr() * Math.PI * 2, th = 0.12 + sr() * 1.35;
      stPos[si * 3] = Math.cos(phi) * Math.cos(th) * 395;
      stPos[si * 3 + 1] = Math.sin(th) * 395;
      stPos[si * 3 + 2] = Math.sin(phi) * Math.cos(th) * 395;
    }
    var stGeo = new T.BufferGeometry(); stGeo.setAttribute("position", new T.BufferAttribute(stPos, 3));
    starField = new T.Points(stGeo, new T.PointsMaterial({ color: 0xeaf2ff, size: 1.8, transparent: true, opacity: 0.78, fog: false, sizeAttenuation: false, toneMapped: false }));
    starField.visible = false; starField.renderOrder = -1; scene.add(starField);
    clouds = new T.Group();
    var r = Math.random, cm = new T.MeshLambertMaterial({ color: 0xffffff, emissive: 0x8fa3b8, transparent: true, opacity: 0.9, fog: false });
    for (var c = 0; c < 14; c++) {
      var cl = new T.Group(), a = r() * Math.PI * 2, dist = 160 + r() * 160;
      for (var k = 0; k < 5; k++) {
        var puff = new T.Mesh(new T.IcosahedronGeometry(7 + r() * 8, 1), cm);
        puff.position.set(k * 8 - 16 + r() * 4, r() * 3.5, r() * 7); puff.scale.set(1.15, 0.46, 0.9); cl.add(puff);
      }
      cl.position.set(Math.cos(a) * dist, 72 + r() * 38, Math.sin(a) * dist); cl.rotation.y = r() * 3;
      clouds.add(cl);
    }
    scene.add(clouds);
    forest = new T.Group();
    var fm = new T.MeshBasicMaterial({ color: 0x4b6a52, fog: false });
    var fmNear = new T.MeshBasicMaterial({ color: 0x3b5842, fog: false });
    var hCone = new T.ConeGeometry(1, 1, 6), hLeaf = new T.IcosahedronGeometry(1, 1);
    for (var t = 0; t < 160; t++) {
      var ang = t / 160 * Math.PI * 2 + r() * 0.03, rad = 195 + r() * 28, h = 9 + r() * 13, w2 = 4.5 + r() * 3.5;
      var tr = t % 3 === 0 ? new T.Mesh(hLeaf, fm) : new T.Mesh(hCone, fm);
      if (t % 3 === 0) { tr.scale.set(w2 * 1.15, h * 0.55, w2 * 1.15); tr.position.set(Math.cos(ang) * rad, h * 0.35 - 1.0, Math.sin(ang) * rad); }
      else { tr.scale.set(w2, h, w2); tr.position.set(Math.cos(ang) * rad, h / 2 - 1.2, Math.sin(ang) * rad); }
      forest.add(tr);
      if (t % 2 === 0) {
        var rad2 = 165 + r() * 18, h2 = 5.5 + r() * 6.5, w3 = 3.8 + r() * 2.5;
        var tr2 = t % 4 === 0 ? new T.Mesh(hLeaf, fmNear) : new T.Mesh(hCone, fmNear);
        if (t % 4 === 0) { tr2.scale.set(w3 * 1.15, h2 * 0.55, w3 * 1.15); tr2.position.set(Math.cos(ang + 0.02) * rad2, h2 * 0.35 - 1.0, Math.sin(ang + 0.02) * rad2); }
        else { tr2.scale.set(w3, h2, w3); tr2.position.set(Math.cos(ang + 0.02) * rad2, h2 / 2 - 1.0, Math.sin(ang + 0.02) * rad2); }
        forest.add(tr2);
      }
    }
    scene.add(forest);
    paintSky(false);
  }
  function paintSky(snow, dark, rain) {
    var geo = skyDome.geometry, pos = geo.attributes.position, col = geo.attributes.color;
    var top = new T.Color(dark ? 0x03050c : rain ? 0x6c7983 : snow ? 0xb4c0c9 : 0x3b78c4), mid = new T.Color(dark ? 0x081022 : rain ? 0x87939c : snow ? 0xd2d9df : 0x84b8e6),
      low = new T.Color(dark ? 0x0b1222 : rain ? 0x9aa5ae : snow ? 0xd9dee2 : 0xc8dfee), c = new T.Color();
    for (var i = 0; i < pos.count; i++) {
      var y = Math.max(0, pos.getY(i) / 420), f = Math.pow(y, 0.55);
      if (f > 0.42) c.copy(mid).lerp(top, Math.min(1, (f - 0.42) / 0.58)); else c.copy(low).lerp(mid, f / 0.42);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    clouds.visible = !snow && !dark && !rain;
    if (starField) starField.visible = !!dark;
    if (sunHalo) {
      sunHalo.visible = true;
      sunHalo.material.color.setHex(dark ? 0xd6e6ff : rain || snow ? 0xe4eaef : 0xfff3d1);
      sunHalo.material.opacity = dark ? 0.42 : rain || snow ? 0.25 : 0.78;
      var hs = dark ? 0.55 : 1;
      sunHalo.scale.set(hs, hs, 1);
    }
    forest.children.forEach(function (ch, idx) {
      if (idx === 0 || ch.material !== forest.children[0].material) {
        if (idx === 0) ch.material.color.setHex(dark ? 0x05080a : rain ? 0x7f8a86 : snow ? 0xaab4b8 : 0x4b6a52);
        else if (idx === 1) ch.material.color.setHex(dark ? 0x080c10 : rain ? 0x6e7975 : snow ? 0x9aa5aa : 0x3b5842);
      }
    });
  }
  function shadow(w, l) {
    var m = new T.Mesh(new T.PlaneGeometry(w, l), shadowMat);
    m.rotation.x = -Math.PI / 2; m.position.y = 0.03; return m;
  }
  var shadowMat = null;

  var snowy = false, flakes = null, night = false, rainy = false, hemi, sun, beam, baseFog = [55, 135], mapSnow = false;
  function setWeather(w) {
    var prevSnow = snowy;
    snowy = w === "snow" || w === "ice"; night = w === "night"; rainy = w === "rain";
    if (prevSnow !== snowy && Object.keys(mapTiles).length) { clearMap(); }
    mapSnow = snowy;
    if (facadeMat) facadeMat.emissive.setHex(night ? 0x261e12 : 0x000000);
    var sky = night ? 0x0b1222 : rainy ? 0x9aa5ae : snowy ? 0xd9dee2 : 0xc4dbec;
    hemi.intensity = night ? 0.12 : 1.0; sun.intensity = night ? 0.03 : 0.85;
    scene.background.setHex(sky); scene.fog.color.setHex(sky);
    scene.fog.near = night ? 20 : rainy ? 22 : snowy ? 25 : 55; scene.fog.far = night ? 110 : rainy ? 90 : snowy ? 95 : 135;
    baseFog = [scene.fog.near, scene.fog.far];
    grass.material.color.setHex(night ? 0x20301c : snowy ? 0xe6ebee : 0x5e8242);
    paintSky(snowy, night, rainy);
    if (flakes) { scene.remove(flakes); flakes.geometry.dispose(); flakes.material.dispose(); flakes = null; }
    if (snowy && w !== "ice" || rainy) {
      var n = rainy ? 2400 : 1600, pos = new Float32Array(n * 3);
      for (var i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 60; pos[i * 3 + 1] = Math.random() * 14; pos[i * 3 + 2] = (Math.random() - 0.5) * 60; }
      var geo = new T.BufferGeometry(); geo.setAttribute("position", new T.BufferAttribute(pos, 3));
      flakes = new T.Points(geo, new T.PointsMaterial({ color: rainy ? 0xc8d4de : 0xffffff, size: rainy ? 0.05 : 0.09, transparent: rainy, opacity: rainy ? 0.7 : 1 }));
      markNoCull(flakes); scene.add(flakes);
    }
  }
  // Snow falls around the car; flakes that drop below the road start again at the top.
  function updateSnow(p, dt) {
    if (!flakes) return;
    var a = flakes.geometry.attributes.position, arr = a.array;
    for (var i = 0; i < arr.length; i += 3) {
      arr[i + 1] -= dt * (rainy ? 9 : 1.4);
      arr[i] += Math.sin((arr[i + 1] + i) * 0.7) * dt * 0.3;
      if (arr[i + 1] < 0) arr[i + 1] += 14;
    }
    a.needsUpdate = true;
    flakes.position.set(Math.round(p.x / 60) * 60, 0, Math.round(p.y / 60) * 60);
    // keep flakes around the car: wrap each into the 60 m box centred on it
    for (var j = 0; j < arr.length; j += 3) {
      var wx = arr[j] + flakes.position.x - p.x, wz = arr[j + 2] + flakes.position.z - p.y;
      if (wx > 30) arr[j] -= 60; else if (wx < -30) arr[j] += 60;
      if (wz > 30) arr[j + 2] -= 60; else if (wz < -30) arr[j + 2] += 60;
    }
  }

  // ---------- each frame ----------
  function render(G, dt) {
    if (!renderer) init();
    if (failed) return;
    var api = window.SPEL.api;
    canvas.style.display = "";
    fastGfx = isFastGfx(G);
    if (fastGfx !== lastFastGfx) {
      lastFastGfx = fastGfx;
      MAP_R = fastGfx ? 340 : 500;
      var wantPx = fastGfx ? 1024 : 2048;
      if (GROUND_PX !== wantPx && groundCv) {
        GROUND_PX = wantPx; groundCv.width = groundCv.height = GROUND_PX; groundAt = null;
      }
      resize();
    }
    var wNow = G.weather || G.lesson.weather;
    if (G !== lastG) {
      clearAll(); lastG = G; lastCourse = G.course; lastPieces = 0; mirrorTick = 0; lastLook = { "-1": -99, "1": -99 }; camA = G.p.a; carPitch = 0; carRoll = 0; prevV3 = G.p.v; setWeather(wNow);
      // On the real map one sees far: the haze starts later and the painted forest ring moves out.
      var real = !!api.mapArea();
      if (real) {
        var rf = night ? [26, 150] : rainy ? [34, 160] : snowy ? [42, 175] : [140, MAP_R];
        scene.fog.near = rf[0]; scene.fog.far = rf[1]; baseFog = rf;
      }
      forest.scale.set(real ? 2.7 : 1, real ? 1.6 : 1, real ? 2.7 : 1);
      camera.far = real ? 720 : 500; camera.updateProjectionMatrix();
    } else if (G.course !== lastCourse) {
      // Course resynced seamlessly onto a real street: drop old course-bound roadside props without clearing map tiles.
      objs.forEach(drop); signMeshes.forEach(function (o) { drop(o.obj); }); lightSets.forEach(function (o) { o.groups.forEach(drop); });
      objs = []; signMeshes = []; lightSets = []; railSets = []; groundAt = null; lastPieces = 0; lastCourse = G.course;
    }
    var A3 = api.mapArea();
    if (A3 !== hFor || (A3 && A3.hg) !== hgFor) setHills(A3);
    var p = G.p;
    // The ground texture follows the car, centred a little ahead.
    var fx = Math.sin(p.a), fy = -Math.cos(p.a);
    var cx = p.x + fx * AHEAD, cy = p.y + fy * AHEAD;
    if (!groundAt || Math.hypot(cx - groundAt.x, cy - groundAt.y) > 28 || G.course.pieces.length !== lastPieces) {
      api.paint(gctx, cx, cy, GROUND_PX / GROUND_M, GROUND_PX);
      groundTex.needsUpdate = true;
      ground.position.set(cx, 0, cy);
      groundAt = { x: cx, y: cy };
    }
    if (G.course.pieces.length !== lastPieces) lastPieces = G.course.pieces.length;
    G.course.pieces.forEach(function (pc) {
      if (!pc.built3d && pc.s0 - p.s < 300 && p.s - (pc.s0 + (pc.len || 0)) < 150) buildPiece(api, pc);
    });
    G.course.signs.forEach(function (sg) {
      if (!sg.built3d && Math.abs(sg.s - p.s) < 220) { sg.built3d = true; signMeshes.push(buildSign(api, G, sg)); }
    });
    G.course.feats.forEach(function (f) {
      if (f.kind === "rail" && !f.built3d && Math.abs(f.s - p.s) < 260) { f.built3d = true; railSets.push(buildRail(api, G, f)); }
    });
    if (G.t - tidyT > 2 || G.t < tidyT) { tidyT = G.t; tidy(G); }
    updateMap(api, G);
    updateRails(api, G);
    updateLights(api);
    updateNpcs(api, G, dt);
    grass.position.x = p.x; grass.position.z = p.y;
    skyDome.position.set(p.x, 0, p.y); forest.position.set(p.x, 0, p.y);
    if (starField) starField.position.set(p.x, 0, p.y);
    if (sunHalo) {
      var sLen = Math.hypot(55, 72, 30);
      sunHalo.position.set(p.x + 55 / sLen * 380, 72 / sLen * 380, p.y + 30 / sLen * 380);
      sunHalo.lookAt(p.x, 0, p.y);
    }
    clouds.position.set(p.x * 0.85, 0, p.y * 0.85); clouds.rotation.y += dt * 0.004;
    // Driver's eye: left of the centre of the car, a little behind its middle.
    camA += api.angDiff(p.a, camA) * Math.min(1, dt * 7);
    var rx = Math.cos(p.a), ry = Math.sin(p.a);
    // A jolt over speed bumps, harder the faster the car goes.
    var bump = 0;
    G.course.feats.forEach(function (f) {
      if (f.kind !== "bump") return;
      var dd = f.s - (p.s + 0.9);
      if (Math.abs(dd) < 2.2) bump += Math.cos(dd / 2.2 * Math.PI / 2) * Math.min(0.18, p.v * 0.012);
    });
    var baseH = hgFor ? api.hAt(p.x, p.y) : 0;
    rig.position.set(p.x - rx * 0.36 - fx * 0.2, 1.22 + bump + baseH, p.y - ry * 0.36 - fy * 0.2);
    updateSnow(p, dt);
    var foggy = G.course.pieceAt(p.s).st.fog, fn = foggy ? 6 : baseFog[0], ff = foggy ? 38 : baseFog[1];
    scene.fog.near += (fn - scene.fog.near) * Math.min(1, dt * 0.8); scene.fog.far += (ff - scene.fog.far) * Math.min(1, dt * 0.8);
    // Real hill pitch & cross-slope roll + subtle acceleration/braking pitch and turn lean.
    if (prevA === null) prevA = p.a;
    var rate = dt > 0 ? api.angDiff(p.a, prevA) / dt : 0; prevA = p.a;
    var accel = dt > 0 ? Math.max(-8, Math.min(5, (p.v - prevV3) / dt)) : 0; prevV3 = p.v;
    var slope = api.slopeAt ? api.slopeAt(p) : 0;
    var cSlope = hgFor ? Math.max(-0.12, Math.min(0.12, (api.hAt(p.x + rx * 3, p.y + ry * 3) - api.hAt(p.x - rx * 3, p.y - ry * 3)) / 6)) : 0;
    var tgtPitch = Math.atan(slope) + accel * 0.0045;
    var tgtRoll = cSlope * 0.55 + Math.max(-0.03, Math.min(0.03, rate * p.v * 0.0025));
    carPitch += (tgtPitch - carPitch) * Math.min(1, dt * 6);
    carRoll += (tgtRoll - carRoll) * Math.min(1, dt * 6);
    rig.rotation.set(carPitch, -camA, carRoll);
    if (lookKey) {
      lookHeld += dt;
      lookY += (lookKey * (lookHeld < 0.45 ? 1.45 : 2.35) - lookY) * Math.min(1, dt * 7);
    } else if (!dragging) { var back = Math.min(1, dt * 4); lookY -= lookY * back; lookP -= lookP * back; }
    // The head turns about the neck, a little behind the eyes, and looks slightly down at the road.
    if (Math.abs(lookY) > 1.1) lastLook[lookY < 0 ? -1 : 1] = G.t;
    camera.rotation.set(-0.095 + lookP, -lookY, 0);
    camera.position.set(Math.sin(lookY) * NECK, 0, NECK - Math.cos(lookY) * NECK);
    // Steering wheel turns smoothly with steering angle; stalks and wipers respond live.
    var want = G.manual ? -p.steer * 7.2 : Math.max(-2.6, Math.min(2.6, -rate * 2.2));
    wheelA += (want - wheelA) * Math.min(1, dt * 7);
    wheel.rotation.z = wheelA;
    stalk.rotation.z = -p.blink * 0.25;
    stalk.rotation.y = p.high ? 0.14 : 0;
    var wiping = rainy || (snowy && wNow !== "ice");
    if (wiperStalk) wiperStalk.rotation.z = wiping ? 0.18 : 0;
    if (wipers.length) {
      if (wiping) wiperPh += dt * (rainy ? 4.4 : 2.6);
      else wiperPh = 0;
      var sweep = wiping ? -1.42 + (0.5 - 0.5 * Math.cos(wiperPh)) * 1.45 : -1.42;
      wipers.forEach(function (w) { w.piv.rotation.z = sweep; });
    }
    var pc = G.course.pieceAt(p.s);
    gearR = p.gear === "R";
    if (gearLights.D) { gearLights.D.color.setHex(gearR ? 0x353b42 : 0x0cd29d); gearLights.R.color.setHex(gearR ? 0xffc040 : 0x353b42); }
    beam.intensity = night ? (p.high ? 900 : 380) : 0; beam.distance = p.high ? 130 : 60; beam.angle = p.high ? 0.42 : 0.5;
    beam.target.position.y = p.high ? -0.9 : -1.6;
    if (reflMatR) reflMatR.opacity = night ? (p.high ? 0.72 : 0.40) : 0;
    if (reflMatL) reflMatL.opacity = night ? (p.high ? 0.65 : 0.36) : 0;
    signMeshes.forEach(function (sm) {
      if (!night) { sm.mat.color.setScalar(1); return; }
      var dx = sm.x - p.x, dy = sm.y - p.y, dist = Math.hypot(dx, dy) || 1;
      var fwdDot = (dx * fx + dy * fy) / dist;
      var faceDot = (dx * Math.sin(sm.a) - dy * Math.cos(sm.a)) / dist;
      var maxD = p.high ? 135 : 68;
      var refl = (dist < maxD && fwdDot > 0.84 && faceDot > 0.35)
        ? Math.min(1, Math.pow(Math.max(0, (fwdDot - 0.84) / 0.16), 0.7) * Math.max(0, 1 - dist / (maxD + 5)) * (p.high ? 1.25 : 0.95))
        : 0;
      sm.mat.color.setScalar(0.24 + 0.96 * refl);
    });
    var kmh = Math.round(Math.abs(p.v) * 3.6);
    var rpmFrac = kmh < 2 ? 0.13 : Math.min(0.92, 0.16 + ((kmh % 28) / 28) * 0.48 + (kmh / 160) * 0.28 + Math.max(0, accel) * 0.04);
    drawCluster(kmh, G.limit || pc.limit, p.blink, Math.floor(G.t * 2.6) % 2 === 0, night && p.high, (Math.max(0, p.s) + (G.distOff || 0)) / 1000, rpmFrac, G.cruiseV > 0 ? Math.round(G.cruiseV * 3.6) : 0);
    var revActive = !!(gearR || G.revCam);
    if (infoScr) infoScr.visible = !revActive;
    if (revScr) revScr.visible = revActive;
    if (revOvScr) revOvScr.visible = revActive;
    if (!revActive) drawInfoScreen(G, pc);
    renderMirrors(G, p, camA);
    if (revActive) renderRevCam(G, p, camA);
    renderer.render(scene, camera);
    if (revActive) renderRevHud();
  }
  function noCull(o) { o.frustumCulled = false; }

  window.SPEL3D = {
    ready: function () { if (!renderer && !failed) init(); return !failed; },
    render: render,
    hide: function () { if (canvas) canvas.style.display = "none"; },
    look: function (y, p) { lookY = y; lookP = p || 0; },   // for the scripted test bots
    stats: function () { return renderer ? { objs: objs.length, signs: signMeshes.length, lights: lightSets.length, npcs: Object.keys(npcMeshes).length,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, sceneChildren: scene.children.length } : null; },
    // Whether the driver looked over that shoulder (-1 left, 1 right) since game time t.
    looked: function (dir, t) { return lastLook[dir] >= t; }
  };
})();
