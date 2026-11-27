// Shared Swedish speech-synthesis helper for both the theory app (app.js) and driving game (spel.js).
// Picks natural/neural Swedish voices ahead of legacy robotic system voices, remembers the chosen voice
// and speaking rate across both pages, and cleans Swedish units/abbreviations before speaking.
"use strict";
(function () {
  var KEY = "korkort-voice";
  var synth = window.speechSynthesis || null;
  var SAY = [
    [/km\/h/g, "kilometer i timmen"], [/m\/s/g, "meter per sekund"],
    [/t\.ex\./g, "till exempel"], [/bl\.a\./g, "bland annat"], [/m\.fl\./g, "med flera"],
    [/kl\. /g, "klockan "], [/°C/g, " grader"], [/‰/g, " promille"], [/%/g, " procent"],
    [/(\d) ?kg/g, "$1 kilo"], [/(\d) ?cm/g, "$1 centimeter"], [/(\d) ?mm/g, "$1 millimeter"],
    [/(\d) ?m(?![a-zåäöA-ZÅÄÖ])/g, "$1 meter"], [/(\d)–(\d)/g, "$1 till $2"], [/×/g, " gånger "],
    [/→/g, " till "], [/[”“"]/g, ""]
  ];

  function loadPref() {
    var p = { name: "", rate: 0.98 };
    try {
      var raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (raw && typeof raw === "object") {
        if (typeof raw.name === "string") p.name = raw.name;
        if (typeof raw.rate === "number" && raw.rate >= 0.75 && raw.rate <= 1.3) p.rate = raw.rate;
      }
    } catch (e) { /* storage unavailable */ }
    return p;
  }
  function savePref(p) {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* ignore */ }
  }

  function scoreVoice(v) {
    var n = (v.name || "").toLowerCase(), sc = 0;
    if (/natural|neural/.test(n)) sc += 120;
    if (/premium|enhanced|förbättrad|siri/.test(n)) sc += 90;
    if (/google/.test(n)) sc += 70;
    if (/sofie|mattias|hillevi|alva|klara|oskar|astrid/.test(n)) sc += 45;
    if (/online/.test(n) || !v.localService) sc += 25;
    if (/sv[-_]se/i.test(v.lang || "")) sc += 10;
    if (/espeak|festival|compact|sapi|bengt|hedvig|desktop/.test(n)) sc -= 40;
    return sc;
  }

  function swedishVoices() {
    if (!synth || !synth.getVoices) return [];
    var all = synth.getVoices() || [];
    var sv = [];
    for (var i = 0; i < all.length; i++) {
      if (/^sv/i.test(all[i].lang || "")) sv.push(all[i]);
    }
    sv.sort(function (a, b) {
      var d = scoreVoice(b) - scoreVoice(a);
      return d || (a.name || "").localeCompare(b.name || "", "sv");
    });
    return sv;
  }

  function shortName(name) {
    return (name || "Svensk röst")
      .replace(/^Microsoft\s+/i, "")
      .replace(/\s*-\s*Swedish\s*\(Sweden\)/i, "")
      .replace(/\s*\(Sweden\)/i, "")
      .replace(/\s+Online\s+\(Natural\)/i, " (Naturlig)")
      .trim();
  }

  function isNatural(v) {
    return !!v && scoreVoice(v) >= 70;
  }

  function pickVoice() {
    var sv = swedishVoices();
    if (!sv.length) return null;
    var pref = loadPref();
    if (pref.name) {
      for (var i = 0; i < sv.length; i++) {
        if (sv[i].name === pref.name) return sv[i];
      }
    }
    return sv[0];
  }

  function clean(text) {
    var s = String(text || "");
    for (var i = 0; i < SAY.length; i++) s = s.replace(SAY[i][0], SAY[i][1]);
    return s;
  }

  function cancel() {
    if (synth) synth.cancel();
  }

  function speak(input, opts) {
    if (!synth) return;
    opts = opts || {};
    if (opts.cancel !== false) synth.cancel();
    var pref = loadPref(), voice = pickVoice();
    var list = Array.isArray(input) ? input : [input];
    for (var i = 0; i < list.length; i++) {
      var txt = clean(list[i]).trim();
      if (!txt) continue;
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = (voice && voice.lang) || "sv-SE";
      if (voice) u.voice = voice;
      u.rate = opts.rate || pref.rate || 0.98;
      synth.speak(u);
    }
  }

  var uiBindings = [];
  function refreshAllUI() {
    for (var i = 0; i < uiBindings.length; i++) uiBindings[i]();
  }

  function bindUI(cfg) {
    var sel = cfg.select, rateEl = cfg.rate, rateOut = cfg.rateOut, testBtn = cfg.testBtn, tipEl = cfg.tip, box = cfg.box;
    if (!synth) {
      if (box) box.hidden = true;
      return;
    }
    function refresh() {
      var pref = loadPref(), sv = swedishVoices(), best = sv[0] || null;
      if (sel) {
        sel.innerHTML = "";
        var optAuto = document.createElement("option");
        optAuto.value = "";
        optAuto.textContent = best ? "Automatisk (" + shortName(best.name) + ")" : "Automatisk (bästa svenska)";
        sel.appendChild(optAuto);
        sv.forEach(function (v) {
          var o = document.createElement("option");
          o.value = v.name;
          o.textContent = shortName(v.name) + (isNatural(v) ? " ★" : "");
          sel.appendChild(o);
        });
        sel.value = pref.name && sv.some(function (v) { return v.name === pref.name; }) ? pref.name : "";
      }
      if (rateEl) rateEl.value = String(pref.rate);
      if (rateOut) rateOut.textContent = pref.rate.toFixed(2).replace(".", ",") + "×";
      if (tipEl) {
        if (!sv.length) {
          tipEl.textContent = "Inga svenska röster hittades i webbläsaren ännu.";
        } else if (sv.some(isNatural)) {
          tipEl.textContent = "★ = naturlig röst. Samma röst används i både teorin och körspelet.";
        } else {
          tipEl.textContent = "Tips för mänskligare röst: i Microsoft Edge ingår de svenska Natural-rösterna Sofie och Mattias gratis (på Mac kan Alva Förbättrad laddas ned i Systeminställningar).";
        }
      }
    }
    if (sel) {
      sel.addEventListener("change", function () {
        var p = loadPref(); p.name = sel.value; savePref(p); refreshAllUI();
        if (cfg.sample) speak(cfg.sample, { cancel: true });
      });
    }
    if (rateEl) {
      rateEl.addEventListener("input", function () {
        var p = loadPref(); p.rate = Math.max(0.75, Math.min(1.25, +rateEl.value || 0.98)); savePref(p);
        if (rateOut) rateOut.textContent = p.rate.toFixed(2).replace(".", ",") + "×";
      });
      rateEl.addEventListener("change", function () {
        refreshAllUI();
        if (cfg.sample) speak(cfg.sample, { cancel: true });
      });
    }
    if (testBtn) {
      testBtn.addEventListener("click", function () {
        speak(cfg.sample || "Hej! Nu svänger vi höger i nästa korsning. Här gäller högerregeln.", { cancel: true });
      });
    }
    uiBindings.push(refresh);
    refresh();
  }

  if (synth) {
    if (synth.addEventListener) synth.addEventListener("voiceschanged", refreshAllUI);
    else synth.onvoiceschanged = refreshAllUI;
    // Some desktop browsers populate voices asynchronously shortly after page load.
    setTimeout(refreshAllUI, 250);
    setTimeout(refreshAllUI, 1000);
  }

  window.ROST = {
    available: !!synth,
    speak: speak,
    cancel: cancel,
    clean: clean,
    voices: swedishVoices,
    pick: pickVoice,
    bindUI: bindUI,
    refresh: refreshAllUI
  };
})();
