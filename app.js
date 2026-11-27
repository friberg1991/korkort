// Emils Körkort on the phone and desktop: the addon's quiz, offline. data.js (made by
// export.lua) holds the chapters, the written questions and the sign list;
// the sign questions are built here the way the addon builds them.
(function () {
  "use strict";

  var D = window.KORKORT;
  var STORE = "korkort.v1";
  var EXAM_STORE = "korkort.exam.v1";

  // ---------------------------------------------------------------------
  // Saved progress (only on this device)
  // ---------------------------------------------------------------------

  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }

  function defaults() {
    return {
      boxes: {}, chapter: "all", best: 0, soundOff: false, ttsAuto: false, onlyWrong: false,
      calm: false, dailyGoal: 10, daily: { date: "", count: 0, days: 0, lastDay: "" },
      badges: [], sprintsDone: 0, examsPassed: 0, halfExamsPassed: 0, untimedExam: false
    };
  }

  function load() {
    var db = defaults();
    try {
      var saved = JSON.parse(localStorage.getItem(STORE));
      if (saved && typeof saved === "object") {
        for (var k in saved) {
          if (Object.prototype.hasOwnProperty.call(saved, k)) db[k] = saved[k];
        }
      }
    } catch (e) { /* private window or blocked storage: start fresh */ }
    if (!db.boxes || typeof db.boxes !== "object") db.boxes = {};
    if (!db.daily || typeof db.daily !== "object") db.daily = { date: "", count: 0, days: 0, lastDay: "" };
    if (!Array.isArray(db.badges)) db.badges = [];
    if (!db.dailyGoal) db.dailyGoal = 10;
    return db;
  }

  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) { /* not saved */ }
  }

  function loadSavedExam() {
    try {
      var raw = JSON.parse(localStorage.getItem(EXAM_STORE));
      if (raw && Array.isArray(raw.keys) && raw.keys.length) return raw;
    } catch (e) { /* ignore */ }
    return null;
  }

  function saveExamState() {
    if (!exam || exam.done) { clearSavedExam(); return; }
    try {
      localStorage.setItem(EXAM_STORE, JSON.stringify({
        keys: exam.list.map(key),
        picks: exam.picks,
        flags: exam.flags,
        orders: exam.orders,
        i: exam.i,
        left: exam.left,
        totalSeconds: exam.totalSeconds,
        pass: exam.pass,
        untimed: !!exam.untimed,
        label: exam.label
      }));
    } catch (e) { /* ignore */ }
  }

  function clearSavedExam() {
    try { localStorage.removeItem(EXAM_STORE); } catch (e) { /* ignore */ }
  }

  var db = load();

  // ---------------------------------------------------------------------
  // Questions
  // ---------------------------------------------------------------------

  var CHAPTERS = D.chapters.map(function (c) { return { key: c[0], name: c[1], pictures: c[2] }; });
  var CHAPTER_NAME = {};
  CHAPTERS.forEach(function (c) { CHAPTER_NAME[c.key] = c.name; });

  var QUESTIONS = D.questions.map(function (q) {
    return { ch: q[0], text: q[1], answers: q[2], why: q[3], pic: q[4] };
  });

  // Each sign both ways, wrong answers from the same group (as in the addon).
  var GROUPS = {
    A: ["skylten", "bild", "Varningsmärken (A) är gula trianglar med röd kant.", true],
    B: ["skylten", "bild", "Väjningspliktsmärken (B) visar vem som ska släppa fram vem.", true],
    C: ["skylten", "bild", "Förbudsmärken (C) är oftast runda med röd kant.", true],
    D: ["skylten", "bild", "Påbudsmärken (D) är runda och blå.", true],
    E: ["skylten", "bild", "Anvisningsmärken (E) är oftast fyrkantiga.", true],
    T: ["tilläggstavlan", "bild2", "Tilläggstavlor (T) sitter under ett annat märke och gäller tillsammans med det.", true],
    SIG: ["signalen", "bild2", "Trafiksignaler (SIG).", true],
    M: ["vägmarkeringen", "bild2", "Vägmarkeringar (M) är målade på vägen.", true],
    P: ["polisens tecken", "bild2", "Tecken av polis (P) gäller före signaler, märken och regler.", true],
    V: ["vaktens tecken", "bild2", "Tecken av vakt (V), till exempel vid ett vägarbete.", false],
    X: ["anordningen", "bild2", "Andra anordningar för trafiken (X), ofta vid vägarbeten och hinder.", false],
    Y: ["signalen", "bild2", "Signaler vid järnväg och spårväg (Y).", false],
    S: ["symbolen", "bild2", "Symboler (S) används på andra märken och tavlor.", false],
    F: ["skylten", "bild3", "Lokaliseringsmärken för vägvisning (F) visar vägen.", false],
    G: ["skylten", "bild3", "Upplysning om allmänna inrättningar (G).", false],
    H: ["skylten", "bild3", "Upplysning om service (H).", false],
    I: ["skylten", "bild3", "Turistiskt intressanta mål (I).", false],
    J: ["skylten", "bild3", "Upplysningsmärken (J).", false]
  };
  var POOL = { V: "P", Y: "SIG", G: "H", I: "H", J: "H" };
  var LOOKALIKE = { SIG5: "SIG18", SIG18: "SIG5" };

  function groupOf(code) { return code.indexOf("SIG") === 0 ? "SIG" : code.charAt(0); }

  function others(list, right) {
    var seen = {}, pick = [], out = [];
    seen[right[1]] = true;
    list.forEach(function (o) {
      if (!seen[o[1]] && LOOKALIKE[right[0]] !== o[0]) { seen[o[1]] = true; pick.push(o); }
    });
    for (var i = 0; i < 3 && pick.length; i++) {
      out.push(pick.splice(Math.floor(Math.random() * pick.length), 1)[0]);
    }
    return out;
  }

  (function buildSignQuestions() {
    var pools = {};
    D.signs.forEach(function (s) {
      var p = POOL[groupOf(s[0])] || groupOf(s[0]);
      (pools[p] = pools[p] || []).push(s);
    });
    D.signs.forEach(function (s) {
      var g = groupOf(s[0]), info = GROUPS[g];
      if (!info) return;
      var pool = pools[POOL[g] || g];
      var why = "Det är ”" + s[1] + "” (" + s[0] + "). " + info[2];
      QUESTIONS.push({
        ch: info[1], text: "Vad betyder " + info[0] + "?",
        answers: [s[1]].concat(others(pool, s).map(function (o) { return o[1]; })),
        why: why, pic: s[0], key: "sign:" + s[0]
      });
      if (info[3]) {
        QUESTIONS.push({
          ch: "hitta", text: "Vilken bild visar ”" + s[1] + "”?",
          answers: [s[0]].concat(others(pool, s).map(function (o) { return o[0]; })),
          why: why, key: "find:" + s[0], pictureAnswers: true
        });
      }
    });
  })();

  function key(q) { return q.key || (q.pic ? q.text + " " + q.pic : q.text); }

  var Q_BY_KEY = {};
  QUESTIONS.forEach(function (q) { Q_BY_KEY[key(q)] = q; });

  // Drawn situations are k01 and up; everything else is a sign code.
  function isWide(code) { return /^k\d/.test(code); }
  function picUrl(code) { return isWide(code) ? "situations/" + code + ".jpg" : "signs/" + code + ".png"; }

  var COUNT = {};
  QUESTIONS.forEach(function (q) { COUNT[q.ch] = (COUNT[q.ch] || 0) + 1; });
  CHAPTERS = CHAPTERS.filter(function (c) { return COUNT[c.key]; });

  // ---------------------------------------------------------------------
  // Picking: wrong answers come back often, known ones seldom
  // ---------------------------------------------------------------------

  var WEIGHT = [8, 4, 2, 1, 0.5, 0.25];
  var NEW_WEIGHT = 5, KNOWN_BOX = 3, RECENT = 5, SPRINT_COUNT = 10;
  var recent = [];

  function pool(chapterKey) {
    var ch = chapterKey !== undefined ? chapterKey : db.chapter;
    var list = QUESTIONS.filter(function (q) { return ch === "all" || q.ch === ch; });
    if (!list.length) { db.chapter = "all"; return QUESTIONS.slice(); }
    return list;
  }

  function knownIn(list) {
    var n = 0;
    list.forEach(function (q) { if ((db.boxes[key(q)] || 0) >= KNOWN_BOX) n++; });
    return n;
  }

  // "Bara fel": the chosen chapter's questions whose last answer was wrong.
  function wrongPool() { return pool().filter(function (q) { return db.boxes[key(q)] === 0; }); }

  function pickQuestion() {
    var list = db.onlyWrong ? wrongPool() : pool();
    if (!list.length) list = pool();
    var keep = Math.min(RECENT, list.length - 1);
    var lately = recent.slice(recent.length - keep);
    var total = 0, weights = list.map(function (q) {
      var box = db.boxes[key(q)];
      var w = lately.indexOf(q) >= 0 ? 0 : (box === undefined ? NEW_WEIGHT : WEIGHT[box]);
      total += w;
      return w;
    });
    var r = Math.random() * total;
    for (var i = 0; i < list.length; i++) {
      r -= weights[i];
      if (r <= 0 && weights[i] > 0) return list[i];
    }
    return list[list.length - 1];
  }

  function pickBatch(source, count) {
    var cand = source.slice(), out = [];
    while (cand.length && out.length < count) {
      var total = 0, weights = cand.map(function (q) {
        var box = db.boxes[key(q)];
        var w = box === undefined ? NEW_WEIGHT : WEIGHT[box];
        total += w;
        return w;
      });
      var r = Math.random() * total, picked = cand.length - 1;
      for (var i = 0; i < cand.length; i++) {
        r -= weights[i];
        if (r <= 0) { picked = i; break; }
      }
      out.push(cand.splice(picked, 1)[0]);
    }
    return out;
  }

  // ---------------------------------------------------------------------
  // Daily goal & theory badges
  // ---------------------------------------------------------------------

  function dailyCount() {
    var today = todayKey();
    if (db.daily.date !== today) return 0;
    return db.daily.count || 0;
  }

  function recordDaily(n) {
    var today = todayKey();
    if (db.daily.date !== today) {
      db.daily.date = today;
      db.daily.count = 0;
    }
    var before = db.daily.count;
    db.daily.count += (n || 1);
    if (db.daily.lastDay !== today) {
      db.daily.lastDay = today;
      db.daily.days = (db.daily.days || 0) + 1;
    }
    var goal = db.dailyGoal || 10;
    return before < goal && db.daily.count >= goal;
  }

  var THEORY_BADGES = [
    { id: "sprint1", icon: "⚡", name: "Första snabbrundan", test: function () { return (db.sprintsDone || 0) >= 1; } },
    { id: "daily1", icon: "🌱", name: "Nådde dagsmålet", test: function () { return dailyCount() >= (db.dailyGoal || 10); } },
    { id: "days3", icon: "📅", name: "Övat 3 dagar", test: function () { return (db.daily.days || 0) >= 3; } },
    { id: "streak10", icon: "🔥", name: "10 rätt i rad", test: function () { return (db.best || 0) >= 10; } },
    { id: "signs50", icon: "🪧", name: "Kan 50 skyltar", test: function () {
      var n = 0;
      QUESTIONS.forEach(function (q) { if (q.key && q.key.indexOf("sign:") === 0 && (db.boxes[key(q)] || 0) >= KNOWN_BOX) n++; });
      return n >= 50;
    } },
    { id: "chapter1", icon: "📘", name: "Ett helt kapitel klart", test: function () {
      return CHAPTERS.some(function (c) { var list = pool(c.key); return list.length > 0 && knownIn(list) === list.length; });
    } },
    { id: "known100", icon: "🧠", name: "Kan 100 frågor", test: function () { return knownIn(QUESTIONS) >= 100; } },
    { id: "halfExam", icon: "🏅", name: "Godkänt halvprov", test: function () { return (db.halfExamsPassed || 0) >= 1; } },
    { id: "fullExam", icon: "🎓", name: "Godkänt övningsprov", test: function () { return (db.examsPassed || 0) >= 1; } }
  ];

  function checkBadges() {
    var newly = [];
    THEORY_BADGES.forEach(function (bd) {
      if (db.badges.indexOf(bd.id) < 0 && bd.test()) {
        db.badges.push(bd.id);
        newly.push(bd);
      }
    });
    return newly;
  }

  // ---------------------------------------------------------------------
  // Sound: short tones made on the device, no files
  // ---------------------------------------------------------------------

  var audio;
  function tones(freqs, step, type, volume) {
    if (db.soundOff) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      var t = audio.currentTime;
      freqs.forEach(function (f, i) {
        var o = audio.createOscillator(), g = audio.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * step);
        g.gain.exponentialRampToValueAtTime(volume, t + i * step + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * step + step * 1.8);
        o.connect(g).connect(audio.destination);
        o.start(t + i * step);
        o.stop(t + i * step + step * 2);
      });
    } catch (e) { /* no sound on this device */ }
  }
  var SOUND = {
    right: function () { tones([660, 880], 0.09, "sine", 0.18); },
    wrong: function () { tones([220], 0.16, "triangle", 0.12); },
    cheer: function () { tones([523, 659, 784, 1047], 0.1, "sine", 0.2); }
  };

  // ---------------------------------------------------------------------
  // Reading aloud with the device's own voice
  // ---------------------------------------------------------------------

  var synth = window.speechSynthesis;
  var SAY = [
    [/km\/h/g, "kilometer i timmen"], [/m\/s/g, "meter per sekund"],
    [/t\.ex\./g, "till exempel"], [/bl\.a\./g, "bland annat"], [/m\.fl\./g, "med flera"],
    [/kl\. /g, "klockan "], [/°C/g, " grader"], [/‰/g, " promille"], [/%/g, " procent"],
    [/(\d) ?kg/g, "$1 kilo"], [/(\d) ?cm/g, "$1 centimeter"], [/(\d) ?mm/g, "$1 millimeter"],
    [/(\d) ?m(?![a-zåäöA-ZÅÄÖ])/g, "$1 meter"], [/(\d)–(\d)/g, "$1 till $2"], [/×/g, " gånger "],
    [/→/g, " till "], [/[”“"]/g, ""]
  ];

  function speakable(text) {
    SAY.forEach(function (rule) { text = text.replace(rule[0], rule[1]); });
    return text;
  }

  function swedishVoice() {
    var voices = synth ? synth.getVoices() : [];
    for (var i = 0; i < voices.length; i++) {
      if (/^sv/i.test(voices[i].lang)) return voices[i];
    }
    return null;
  }

  function speak(texts) {
    if (window.ROST) { window.ROST.speak(texts, { cancel: true }); return; }
    if (!synth) return;
    synth.cancel();
    var voice = swedishVoice();
    texts.forEach(function (t) {
      var u = new SpeechSynthesisUtterance(speakable(t));
      u.lang = "sv-SE";
      if (voice) u.voice = voice;
      synth.speak(u);
    });
  }

  // ---------------------------------------------------------------------
  // The window
  // ---------------------------------------------------------------------

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    chapter: $("chapter"), fill: $("fill"), pic: $("pic"), question: $("question"),
    answers: $("answers"), explain: $("explain"), result: $("result"), why: $("why"),
    stats: $("stats"), next: $("next"), speak: $("speak"), menuBtn: $("menuBtn"),
    sheet: $("sheet"), chapters: $("chapters"), chapterHeading: $("chapterHeading"),
    optSound: $("optSound"), optTts: $("optTts"), optCalm: $("optCalm"), optDailyGoal: $("optDailyGoal"),
    ttsRow: $("ttsRow"), reset: $("reset"), close: $("close"),
    optWrong: $("optWrong"), wrongRow: $("wrongRow"), examBtn: $("examBtn"), examDone: $("examDone"),
    resumeExamBtn: $("resumeExamBtn"), sprintBtn: $("sprintBtn"), sprintTopBtn: $("sprintTopBtn"),
    lexiconBtn: $("lexiconBtn"), dailyCard: $("dailyCard"), theoryBadges: $("theoryBadges"),
    theoryBadgeText: $("theoryBadgeText"), summaryActions: $("summaryActions"), kbdHint: $("kbdHint"),
    examBar: $("examBar"), examPrev: $("examPrev"), examFlag: $("examFlag"), examGridBtn: $("examGridBtn"),
    examSetup: $("examSetup"), optUntimed: $("optUntimed"), startFullExam: $("startFullExam"),
    startHalfExam: $("startHalfExam"), examSetupClose: $("examSetupClose"),
    examGridSheet: $("examGridSheet"), examGridInfo: $("examGridInfo"), examGrid: $("examGrid"),
    examSubmitNow: $("examSubmitNow"), examGridClose: $("examGridClose"),
    lexicon: $("lexicon"), lexClose: $("lexClose"), lexSearch: $("lexSearch"),
    lexTabs: $("lexTabs"), lexDesc: $("lexDesc"), lexGrid: $("lexGrid")
  };

  var LETTERS = ["A", "B", "C", "D"];
  var current, answered, lastRight, buttons = [];
  var session = { right: 0, total: 0, streak: 0, beatRecord: false };

  // Sprint: short 10-question round with a clear finish line.
  var sprint = null;

  // Övningsprov: 65 questions (50 min, 52 right) or 25 questions (20 min, 20 right), optional untimed.
  // Supports flagging, navigating back/forward, overview grid, and auto-saving in localStorage.
  var exam = null, examTimer = null;

  function clock(s) { return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
  function applyCalm() { document.body.classList.toggle("calm", !!db.calm); }
  applyCalm();

  function updateKbdHint() {
    if (!el.kbdHint) return;
    if (exam && !exam.done) {
      el.kbdHint.textContent = "Tangentbord: 1–4 / A–D svar · ←/→ byt fråga · F flagga · Enter nästa" + (synth ? " · L läs upp" : "");
    } else if (current) {
      el.kbdHint.textContent = "Tangentbord: 1–4 / A–D välj svar · Enter / Mellanslag nästa" + (synth ? " · L läs upp" : "");
    } else {
      el.kbdHint.textContent = "";
    }
  }

  function examAnsweredCount() {
    if (!exam) return 0;
    var n = 0;
    for (var i = 0; i < exam.picks.length; i++) if (exam.picks[i] !== null) n++;
    return n;
  }

  function updateExamBar() {
    var active = !!(exam && !exam.done);
    el.examBar.hidden = !active;
    if (!active) return;
    el.examPrev.disabled = exam.i === 0;
    var fl = !!exam.flags[exam.i];
    el.examFlag.classList.toggle("flagged", fl);
    el.examFlag.textContent = fl ? "🚩 Flaggad" : "🚩 Flagga";
    var flagCount = Object.keys(exam.flags).filter(function (k) { return exam.flags[k]; }).length;
    el.examGridBtn.textContent = "Översikt " + examAnsweredCount() + "/" + exam.list.length + (flagCount ? " · 🚩" + flagCount : "");
  }

  function updateStats() {
    if (exam) {
      var n = exam.list.length, doneN = exam.done ? n : examAnsweredCount();
      if (exam.done) {
        el.stats.innerHTML = exam.label + ": " + exam.right + " rätt av " + n;
      } else if (exam.untimed) {
        el.stats.innerHTML = "Utan tidspress · Svarat " + doneN + " av " + n;
      } else {
        el.stats.innerHTML = (exam.left <= 300 ? '<span class="no">Tid kvar ' + clock(exam.left) + "</span>" : "Tid kvar " + clock(exam.left)) +
          " · Svarat " + doneN + "/" + n;
      }
      el.fill.style.width = (100 * doneN / n) + "%";
      updateExamBar();
      return;
    }
    el.examBar.hidden = true;
    var goal = db.dailyGoal || 10, dc = dailyCount();
    var dailyStr = dc >= goal ? '<span class="ok">✓ Dagsmål klart (' + dc + "/" + goal + ")</span>" : "Idag " + dc + "/" + goal;
    if (sprint) {
      var sn = sprint.list.length, step = sprint.done ? sn : sprint.i + (answered ? 1 : 0);
      el.stats.innerHTML = "⚡ Snabbrunda: " + sprint.right + " rätt · " + dailyStr;
      el.fill.style.width = (100 * step / sn) + "%";
      return;
    }
    var list = pool(), known = knownIn(list);
    var html = "Rätt " + session.right + " av " + session.total + " · " +
      (db.onlyWrong ? "Fel kvar " + wrongPool().length : "Kan " + known + " av " + list.length);
    if (session.streak >= 2) html += ' · <span class="gold">' + session.streak + " i rad</span>";
    html += "<br>" + dailyStr + (db.best >= 5 ? " · Rekord: " + db.best + " i rad" : "");
    el.stats.innerHTML = html;
    el.fill.style.width = (100 * known / list.length) + "%";
  }

  function makeOrder(len) {
    var order = [];
    for (var i = 0; i < len; i++) order.push(i);
    for (var j = order.length - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var t = order[j]; order[j] = order[k]; order[k] = t;
    }
    return order;
  }

  function show(q, silent, fixedOrder) {
    current = q;
    answered = false;
    recent.push(q);
    if (recent.length > RECENT) recent.shift();
    el.summaryActions.hidden = true;
    el.summaryActions.innerHTML = "";
    el.sprintTopBtn.classList.toggle("active", !!sprint);
    el.sprintTopBtn.hidden = !!exam;

    if (exam) {
      el.chapter.textContent = exam.label + " · fråga " + (exam.i + 1) + " av " + exam.list.length;
      el.next.textContent = exam.i === exam.list.length - 1 ? "Granska & lämna in" : "Nästa fråga";
    } else if (sprint) {
      el.chapter.textContent = "⚡ Snabbrunda · fråga " + (sprint.i + 1) + " av " + sprint.list.length;
      el.next.textContent = sprint.i === sprint.list.length - 1 ? "Visa resultat" : "Nästa fråga";
    } else {
      el.chapter.textContent = (CHAPTER_NAME[q.ch] || "") + (db.onlyWrong ? " · bara fel" : "");
      el.next.textContent = "Nästa fråga";
    }
    el.examDone.hidden = true;
    el.answers.hidden = false;
    el.question.textContent = q.text;
    if (q.pic) {
      el.pic.src = picUrl(q.pic);
      el.pic.className = isWide(q.pic) ? "wide" : "sign";
      el.pic.hidden = false;
    } else {
      el.pic.hidden = true;
      el.pic.removeAttribute("src");
    }

    var order = fixedOrder || makeOrder(q.answers.length);
    el.answers.className = q.pictureAnswers ? "grid" : "";
    el.answers.innerHTML = "";
    buttons = order.map(function (n, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "answer" + (q.pictureAnswers ? " pic" : "");
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = LETTERS[i];
      b.appendChild(badge);
      if (q.pictureAnswers) {
        var img = document.createElement("img");
        img.src = picUrl(q.answers[n]);
        img.alt = "Bild " + LETTERS[i];
        b.appendChild(img);
      } else {
        var label = document.createElement("span");
        label.textContent = q.answers[n];
        b.appendChild(label);
      }
      b.isRight = n === 0;
      b.answerText = q.answers[n];
      b.badge = badge;
      b.addEventListener("click", function () { answer(b); });
      el.answers.appendChild(b);
      return b;
    });

    el.explain.hidden = true;
    el.next.hidden = !(exam && !exam.done);
    if (exam && !exam.done) {
      var savedPick = exam.picks[exam.i];
      buttons.forEach(function (b) { b.classList.toggle("picked", savedPick !== null && b.answerText === savedPick); });
    }
    updateStats();
    updateKbdHint();
    window.scrollTo(0, 0);
    if (db.ttsAuto && !silent) speakQuestion();
  }

  function cheer(text) {
    if (db.calm) return;
    var t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2400);
  }

  // In the test a pick shows nothing about right or wrong, and can change freely until hand-in.
  function examPick(picked) {
    exam.picks[exam.i] = picked.answerText;
    buttons.forEach(function (b) { b.classList.toggle("picked", b === picked); });
    saveExamState();
    updateStats();
  }

  // After an answer (or going through a test's wrong ones): marks, why, and the next button.
  function reveal(picked, right) {
    buttons.forEach(function (b) {
      b.disabled = true;
      b.classList.remove("picked");
      if (b.isRight) { b.classList.add("right"); b.badge.textContent = "✓"; }
      else if (b === picked) { b.classList.add("wrong"); b.badge.textContent = "✕"; }
      else b.classList.add("faded");
    });
    el.why.textContent = current.why;
    el.explain.className = right ? "" : "bad";
    el.explain.hidden = false;
    el.next.hidden = false;
    updateStats();
    el.explain.scrollIntoView({ behavior: db.calm ? "auto" : "smooth", block: "nearest" });
  }

  function wrongResult() {
    el.result.innerHTML = '<span class="no">Fel.</span> ';
    if (current.pictureAnswers) el.result.appendChild(document.createTextNode("Rätt bild är markerad med grönt."));
    else el.result.appendChild(document.createTextNode("Rätt svar: " + current.answers[0]));
  }

  function answer(picked) {
    if (answered || !current) return;
    if (exam) { examPick(picked); return; }
    answered = true;
    var right = picked.isRight, k = key(current), praise = null;
    var prevBox = db.boxes[k] || 0;
    lastRight = right;
    if (right) {
      db.boxes[k] = Math.min(prevBox + 1, WEIGHT.length - 1);
      session.right++;
      session.streak++;
      if (session.streak > db.best) {
        db.best = session.streak;
        if (session.streak >= 5 && (!session.beatRecord || session.streak % 5 === 0)) {
          session.beatRecord = true;
          praise = "Nytt rekord: " + session.streak + " i rad!";
        }
      }
      if (!praise && session.streak % 5 === 0) praise = session.streak + " rätt i rad!";
    } else {
      db.boxes[k] = 0;
      session.streak = 0;
      session.beatRecord = false;
    }
    session.total++;
    if (sprint) {
      if (right) {
        sprint.right++;
        if (prevBox < KNOWN_BOX && db.boxes[k] >= KNOWN_BOX) sprint.newlyKnown++;
      } else {
        sprint.wrong.push(current);
      }
    }
    var hitGoal = recordDaily(1);
    var newBadges = checkBadges();
    save();

    if (right) {
      el.result.innerHTML = '<span class="ok">Rätt!</span>' +
        (session.streak >= 2 ? ' <span class="gold">' + session.streak + " i rad</span>" : "");
    } else wrongResult();
    reveal(picked, right);

    if (newBadges.length) { cheer("Nytt märke: " + newBadges[0].icon + " " + newBadges[0].name); SOUND.cheer(); }
    else if (hitGoal) { cheer("Dagens mål klart! 🌱"); SOUND.cheer(); }
    else if (praise) { cheer(praise); SOUND.cheer(); }
    else if (right) SOUND.right();
    else SOUND.wrong();
    if (db.ttsAuto) speakQuestion();
  }

  // Before an answer: the question and the choices in the order shown.
  // After: right or wrong, and why.
  function speakQuestion() {
    if (!current) return;
    if (answered) {
      var verdict = lastRight ? "Rätt!" : (current.pictureAnswers ? "Fel." : "Fel. Rätt svar: " + current.answers[0] + ".");
      speak([verdict, current.why]);
      return;
    }
    var texts = [current.text];
    if (current.pictureAnswers) texts.push("Välj rätt bild.");
    else {
      texts.push("Svaren är:");
      buttons.forEach(function (b, i) { texts.push(LETTERS[i] + ". " + b.answerText + "."); });
    }
    speak(texts);
  }

  function next() {
    if (db.onlyWrong && !wrongPool().length) { db.onlyWrong = false; save(); cheer("Inga fel kvar!"); }
    show(pickQuestion());
  }

  // ---------------------------------------------------------------------
  // Snabbrunda (10 questions)
  // ---------------------------------------------------------------------

  function startSprint(customList) {
    if (exam) return;
    var src = customList && customList.length ? customList.slice() : pickBatch(db.onlyWrong && wrongPool().length ? wrongPool() : pool(), SPRINT_COUNT);
    if (!src.length) src = pickBatch(QUESTIONS, SPRINT_COUNT);
    sprint = { list: src, i: 0, right: 0, wrong: [], newlyKnown: 0, done: false, isRetry: !!(customList && customList.length) };
    closeAllModals();
    show(sprint.list[0]);
  }

  function sprintResult() {
    sprint.done = true;
    current = null; answered = true;
    if (!sprint.isRetry) db.sprintsDone = (db.sprintsDone || 0) + 1;
    var newBadges = checkBadges();
    save();
    var n = sprint.list.length, ok = sprint.right >= Math.ceil(n * 0.8);
    el.chapter.textContent = "⚡ Snabbrunda klar";
    el.pic.hidden = true; el.pic.removeAttribute("src");
    el.answers.hidden = true;
    el.question.textContent = "Snyggt jobbat! Snabbrundan är klar.";
    el.result.innerHTML = (ok ? '<span class="ok">' : '<span class="gold">') + sprint.right + " rätt av " + n + "</span>";
    var lines = [];
    if (sprint.newlyKnown > 0) lines.push("Du lärde dig " + sprint.newlyKnown + (sprint.newlyKnown === 1 ? " ny regel" : " nya regler") + " på den här rundan!");
    if (sprint.wrong.length === 0) lines.push("Alla rätt — grymt fokus!");
    else lines.push(sprint.wrong.length + (sprint.wrong.length === 1 ? " fråga" : " frågor") + " att repetera när du vill.");
    if (newBadges.length) lines.push("Nytt märke: " + newBadges.map(function (b) { return b.icon + " " + b.name; }).join(", "));
    el.why.textContent = lines.join(" ");
    el.explain.className = "";
    el.explain.hidden = false;
    el.next.hidden = true;
    el.examDone.hidden = true;

    var box = el.summaryActions;
    box.innerHTML = "";
    if (sprint.wrong.length) {
      var retry = document.createElement("button");
      retry.type = "button"; retry.className = "primary wide";
      retry.textContent = "🎯 Öva på de " + sprint.wrong.length + (sprint.wrong.length === 1 ? " felet" : " felen") + " nu";
      retry.addEventListener("click", function () { startSprint(sprint.wrong); });
      box.appendChild(retry);
    }
    var again = document.createElement("button");
    again.type = "button"; again.className = sprint.wrong.length ? "accent-outline wide" : "primary wide";
    again.textContent = "⚡ En snabbrunda till (10 frågor)";
    again.addEventListener("click", function () { startSprint(); });
    box.appendChild(again);
    var free = document.createElement("button");
    free.type = "button"; free.className = "ghost wide";
    free.textContent = "Tillbaka till fri övning";
    free.addEventListener("click", function () { sprint = null; next(); });
    box.appendChild(free);
    box.hidden = false;

    updateStats();
    updateKbdHint();
    window.scrollTo(0, 0);
    if (ok) SOUND.cheer();
  }

  function sprintNext() {
    sprint.i++;
    if (sprint.i >= sprint.list.length) sprintResult();
    else show(sprint.list[sprint.i]);
  }

  // ---------------------------------------------------------------------
  // Övningsprov (65 or 25 questions, optional untimed, flag & navigate, saved)
  // ---------------------------------------------------------------------

  function endExam() {
    clearInterval(examTimer); examTimer = null;
    clearSavedExam();
    exam = null;
    el.examBar.hidden = true;
    el.sprintTopBtn.hidden = false;
    next();
  }

  // Going through the wrong ones after the test, one at a time, as after a wrong answer.
  function showReview() {
    var w = exam.wrong[exam.review];
    show(w.q, true);
    answered = true; lastRight = false;
    var picked = null;
    buttons.forEach(function (b) { if (b.answerText === w.picked) picked = b; });
    wrongResult();
    el.chapter.textContent = exam.label + " · fel " + (exam.review + 1) + " av " + exam.wrong.length;
    el.next.textContent = exam.review < exam.wrong.length - 1 ? "Nästa fel" : "Klar";
    reveal(picked, false);
    if (db.ttsAuto) speakQuestion();
  }

  function gradeExam(timeUp) {
    clearInterval(examTimer); examTimer = null;
    clearSavedExam();
    closeAllModals();
    if (synth) synth.cancel();
    exam.done = true;
    exam.right = 0;
    exam.wrong = [];
    exam.list.forEach(function (q, idx) {
      var pick = exam.picks[idx], k = key(q);
      if (pick === q.answers[0]) {
        exam.right++;
        db.boxes[k] = Math.min((db.boxes[k] || 0) + 1, WEIGHT.length - 1);
      } else {
        db.boxes[k] = 0;
        exam.wrong.push({ q: q, picked: pick });
      }
    });
    var n = exam.list.length, passed = exam.right >= exam.pass;
    if (passed) {
      if (n >= 65) db.examsPassed = (db.examsPassed || 0) + 1;
      else db.halfExamsPassed = (db.halfExamsPassed || 0) + 1;
    }
    recordDaily(examAnsweredCount());
    var newBadges = checkBadges();
    save();

    current = null; answered = true;
    el.examBar.hidden = true;
    el.chapter.textContent = exam.label;
    el.pic.hidden = true; el.pic.removeAttribute("src");
    el.answers.hidden = true;
    el.question.textContent = "Provet är klart.";
    el.result.innerHTML = passed ? '<span class="ok">Godkänt!</span>' : '<span class="no">Inte godkänt.</span>';
    var timeInfo = exam.untimed ? " Läget var utan tidspress."
      : timeUp ? " Tiden tog slut, så obesvarade frågor räknades som fel."
      : " Tid: " + clock(exam.totalSeconds - exam.left) + " av " + clock(exam.totalSeconds) + ".";
    var badgeInfo = newBadges.length ? " Nytt märke: " + newBadges.map(function (b) { return b.icon + " " + b.name; }).join(", ") + "." : "";
    el.why.textContent = "Du fick " + exam.right + " rätt av " + n + ". För godkänt krävs " + exam.pass + " rätt." + timeInfo + badgeInfo;
    el.explain.className = passed ? "" : "bad";
    el.explain.hidden = false;
    el.next.textContent = exam.wrong.length ? "Gå igenom felen (" + exam.wrong.length + ")" : "Klar";
    el.next.hidden = false;
    el.examDone.hidden = !exam.wrong.length;
    updateStats();
    updateKbdHint();
    window.scrollTo(0, 0);
    if (passed) { cheer("Godkänt!"); SOUND.cheer(); }
  }

  function examGo(idx) {
    if (!exam || exam.done) return;
    exam.i = Math.max(0, Math.min(exam.list.length - 1, idx));
    saveExamState();
    show(exam.list[exam.i], false, exam.orders[exam.i]);
  }

  function examFlag() {
    if (!exam || exam.done) return;
    exam.flags[exam.i] = !exam.flags[exam.i];
    if (!exam.flags[exam.i]) delete exam.flags[exam.i];
    saveExamState();
    updateExamBar();
  }

  function openExamGrid() {
    if (!exam || exam.done) return;
    var n = exam.list.length, ans = examAnsweredCount();
    var flagCount = Object.keys(exam.flags).filter(function (k) { return exam.flags[k]; }).length;
    el.examGridInfo.textContent = "Besvarade: " + ans + " av " + n +
      (n - ans ? " · Obesvarade: " + (n - ans) : " · Alla besvarade!") +
      (flagCount ? " · Flaggade: " + flagCount : "");
    el.examGrid.innerHTML = "";
    exam.list.forEach(function (_, idx) {
      var c = document.createElement("button");
      c.type = "button";
      c.className = "exam-cell" +
        (exam.picks[idx] !== null ? " answered" : "") +
        (exam.flags[idx] ? " flagged" : "") +
        (idx === exam.i ? " current" : "");
      c.textContent = String(idx + 1);
      c.addEventListener("click", function () {
        el.examGridSheet.hidden = true;
        examGo(idx);
      });
      el.examGrid.appendChild(c);
    });
    el.examGridSheet.hidden = false;
  }

  // The clock stands still while the app is not on screen.
  function examTick() {
    if (!exam || exam.done || exam.untimed || document.hidden) return;
    exam.left--;
    if (exam.left % 5 === 0) saveExamState();
    if (exam.left <= 0) gradeExam(true);
    else updateStats();
  }

  function startExam(count, pass, minutes, untimed) {
    sprint = null;
    var signCount = count >= 65 ? 10 : 4;
    var written = QUESTIONS.filter(function (q) { return !q.key; }), signs = QUESTIONS.filter(function (q) { return !!q.key; });
    var list = [], seen = db.examSeen || (db.examSeen = {}), n0 = db.examN || 0;
    db.examN = n0 + 1;
    function draw(from, n, out) { while (from.length && out.length < n) out.push(from.splice(Math.floor(Math.random() * from.length), 1)[0]); }
    function take(from, n) {
      var got = [];
      draw(from.filter(function (q) { return !seen[key(q)]; }), n, got);
      if (got.length < n) {
        from.forEach(function (q) { if (seen[key(q)] !== n0) delete seen[key(q)]; });
        draw(from.filter(function (q) { return !seen[key(q)] && got.indexOf(q) < 0; }), n, got);
      }
      got.forEach(function (q) { seen[key(q)] = db.examN; list.push(q); });
    }
    take(written, count - signCount);
    take(signs, signCount);
    db.untimedExam = !!untimed;
    save();
    for (var i = list.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = list[i]; list[i] = list[j]; list[j] = t; }
    var secs = minutes * 60;
    exam = {
      list: list,
      picks: list.map(function () { return null; }),
      flags: {},
      orders: list.map(function (q) { return makeOrder(q.answers.length); }),
      i: 0, right: 0, wrong: [], left: secs, totalSeconds: secs, pass: pass,
      untimed: !!untimed, label: count >= 65 ? "Övningsprov" : "Halvprov",
      done: false, review: -1
    };
    saveExamState();
    clearInterval(examTimer);
    examTimer = setInterval(examTick, 1000);
    closeAllModals();
    show(list[0], false, exam.orders[0]);
  }

  function resumeSavedExam() {
    var s = loadSavedExam();
    if (!s) return;
    var list = s.keys.map(function (k) { return Q_BY_KEY[k]; }).filter(Boolean);
    if (list.length !== s.keys.length) { clearSavedExam(); return; }
    sprint = null;
    exam = {
      list: list,
      picks: s.picks || list.map(function () { return null; }),
      flags: s.flags || {},
      orders: s.orders || list.map(function (q) { return makeOrder(q.answers.length); }),
      i: Math.max(0, Math.min(list.length - 1, s.i || 0)),
      right: 0, wrong: [],
      left: s.left != null ? s.left : (s.totalSeconds || 3000),
      totalSeconds: s.totalSeconds || 3000,
      pass: s.pass || Math.round(list.length * 0.8),
      untimed: !!s.untimed,
      label: s.label || "Övningsprov",
      done: false, review: -1
    };
    clearInterval(examTimer);
    examTimer = setInterval(examTick, 1000);
    closeAllModals();
    show(exam.list[exam.i], false, exam.orders[exam.i]);
  }

  // ---------------------------------------------------------------------
  // Skyltlexikon: browse all signs calmly by group or search
  // ---------------------------------------------------------------------

  var LEX_TABS = [
    { id: "ALL", label: "Alla", match: function () { return true; }, desc: "Bläddra i lugn och ro bland alla " + D.signs.length + " vägmärken, signaler och vägmarkeringar." },
    { id: "A", label: "A Varning", match: function (g) { return g === "A"; }, desc: GROUPS.A[2] },
    { id: "B", label: "B Väjning", match: function (g) { return g === "B"; }, desc: GROUPS.B[2] },
    { id: "C", label: "C Förbud", match: function (g) { return g === "C"; }, desc: GROUPS.C[2] },
    { id: "D", label: "D Påbud", match: function (g) { return g === "D"; }, desc: GROUPS.D[2] },
    { id: "E", label: "E Anvisning", match: function (g) { return g === "E"; }, desc: GROUPS.E[2] },
    { id: "T", label: "T Tillägg", match: function (g) { return g === "T"; }, desc: GROUPS.T[2] },
    { id: "SIG", label: "Signaler", match: function (g) { return g === "SIG" || g === "Y"; }, desc: "Trafiksignaler (SIG) och signaler vid järnväg/spårväg (Y)." },
    { id: "M", label: "M Linjer", match: function (g) { return g === "M"; }, desc: GROUPS.M[2] },
    { id: "PV", label: "Polis/Vakt", match: function (g) { return g === "P" || g === "V"; }, desc: GROUPS.P[2] },
    { id: "F", label: "Vägvisning", match: function (g) { return g === "F" || g === "G" || g === "H" || g === "I" || g === "J"; }, desc: "Lokaliserings-, upplysnings- och servicemärken (F–J)." },
    { id: "XS", label: "Övrigt", match: function (g) { return g === "X" || g === "S"; }, desc: "Anordningar vid vägarbeten (X) och symboler (S)." }
  ];
  var lexTab = "A";

  function renderLexicon() {
    el.lexTabs.innerHTML = "";
    var activeTab = LEX_TABS[0];
    LEX_TABS.forEach(function (tb) {
      if (tb.id === lexTab) activeTab = tb;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "lex-tab" + (tb.id === lexTab ? " on" : "");
      b.textContent = tb.label;
      b.addEventListener("click", function () { lexTab = tb.id; renderLexicon(); });
      el.lexTabs.appendChild(b);
    });
    var q = el.lexSearch.value.trim().toLowerCase();
    var hits = D.signs.filter(function (s) {
      var g = groupOf(s[0]);
      if (!q && !activeTab.match(g)) return false;
      if (q && s[0].toLowerCase().indexOf(q) < 0 && s[1].toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    el.lexDesc.textContent = q ? hits.length + " träffar på ”" + el.lexSearch.value.trim() + "”" : activeTab.desc + " (" + hits.length + " st)";
    el.lexGrid.innerHTML = "";
    hits.forEach(function (s) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "lex-card";
      card.title = synth ? "Klicka för att höra namnet" : s[1];
      var img = document.createElement("img");
      img.src = picUrl(s[0]);
      img.alt = s[1];
      img.loading = "lazy";
      var code = document.createElement("span");
      code.className = "lex-code";
      code.textContent = s[0];
      var name = document.createElement("span");
      name.className = "lex-name";
      name.textContent = s[1];
      card.appendChild(img); card.appendChild(code); card.appendChild(name);
      card.addEventListener("click", function () {
        var info = GROUPS[groupOf(s[0])];
        if (synth) speak([s[1] + ".", info ? info[2] : ""]);
      });
      el.lexGrid.appendChild(card);
    });
  }

  function openLexicon() {
    closeAllModals();
    el.lexSearch.value = "";
    renderLexicon();
    el.lexicon.hidden = false;
  }

  // ---------------------------------------------------------------------
  // Menu: chapter progress, daily goal, badges and settings
  // ---------------------------------------------------------------------

  function chapterRow(value, name, list) {
    var label = document.createElement("label");
    label.className = "row";
    var input = document.createElement("input");
    input.type = "radio";
    input.name = "chapter";
    input.value = value;
    input.checked = db.chapter === value;
    input.addEventListener("change", function () {
      db.chapter = value;
      save();
      recent = [];
      sprint = null;
      closeAllModals();
      next();
    });
    var known = knownIn(list), total = list.length, pct = total ? Math.round(100 * known / total) : 0;
    var wrap = document.createElement("span");
    wrap.className = "ch-name";
    wrap.textContent = name;
    var bar = document.createElement("span");
    bar.className = "ch-bar";
    var fill = document.createElement("i");
    fill.style.width = pct + "%";
    bar.appendChild(fill);
    wrap.appendChild(bar);
    var c = document.createElement("span");
    c.className = "count" + (known === total && total > 0 ? " done" : "");
    c.textContent = known + "/" + total;
    label.appendChild(input);
    label.appendChild(wrap);
    label.appendChild(c);
    return label;
  }

  function buildDailyAndBadges() {
    var goal = db.dailyGoal || 10, dc = dailyCount(), pct = Math.min(100, Math.round(100 * dc / goal));
    var days = db.daily.days || 0;
    el.dailyCard.className = "daily-card" + (dc >= goal ? " done" : "");
    el.dailyCard.innerHTML =
      '<div class="daily-top"><span>' + (dc >= goal ? "✓ Dagens mål klart!" : "🎯 Dagens mål") + "</span><span>" + dc + " / " + goal + " frågor</span></div>" +
      '<div class="daily-sub">' + (days ? "Du har övat " + days + (days === 1 ? " dag" : " dagar") + " totalt — varje liten stund räknas." : "Svara på " + goal + " frågor idag i din egen takt.") + "</div>" +
      '<div class="daily-bar"><i style="width:' + pct + '%"></i></div>';

    el.theoryBadges.innerHTML = "";
    THEORY_BADGES.forEach(function (bd) {
      var on = db.badges.indexOf(bd.id) >= 0;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tbadge" + (on ? " on" : "");
      b.textContent = bd.icon;
      b.title = bd.name + (on ? " (upplåst)" : " (låst)");
      b.addEventListener("click", function () {
        el.theoryBadgeText.textContent = bd.icon + " " + bd.name + (on ? " – upplåst!" : " – ännu inte upplåst.");
      });
      el.theoryBadges.appendChild(b);
    });
    el.theoryBadgeText.textContent = db.badges.length
      ? db.badges.length + " av " + THEORY_BADGES.length + " teorimärken (klicka på ett märke för att se namn)"
      : "Samla teorimärken genom snabbrundor, dagsmål och övningsprov.";
  }

  function buildMenu() {
    buildDailyAndBadges();
    el.chapters.innerHTML = "";
    el.chapters.appendChild(chapterRow("all", "Alla kapitel", QUESTIONS));
    [["Teori", false], ["Bilder", true]].forEach(function (group) {
      var d = document.createElement("details");
      var s = document.createElement("summary");
      s.textContent = group[0];
      d.appendChild(s);
      CHAPTERS.forEach(function (c) {
        if (!!c.pictures !== group[1]) return;
        if (db.chapter === c.key) d.open = true;
        d.appendChild(chapterRow(c.key, c.name, pool(c.key)));
      });
      el.chapters.appendChild(d);
    });
    el.optSound.checked = !db.soundOff;
    el.optTts.checked = !!db.ttsAuto;
    el.optCalm.checked = !!db.calm;
    el.optDailyGoal.value = String(db.dailyGoal || 10);
    el.optWrong.checked = !!db.onlyWrong;

    var savedExam = !exam ? loadSavedExam() : null;
    if (savedExam) {
      var ansN = (savedExam.picks || []).filter(function (x) { return x !== null; }).length;
      el.resumeExamBtn.textContent = "▶ Fortsätt sparat " + (savedExam.label || "prov").toLowerCase() + " (" + ansN + "/" + savedExam.keys.length + ")";
      el.resumeExamBtn.hidden = false;
    } else {
      el.resumeExamBtn.hidden = true;
    }

    // During a test the menu only offers the way out, so nothing else changes under it.
    el.chapters.hidden = el.wrongRow.hidden = el.chapterHeading.hidden = el.sprintBtn.hidden = el.lexiconBtn.hidden = !!exam;
    el.examBtn.textContent = !exam ? "📝 Övningsprov (65 eller 25 frågor)" : exam.done ? "Tillbaka till frågorna" : "Avbryt provet";
  }

  function closeAllModals() {
    el.sheet.hidden = true;
    el.examSetup.hidden = true;
    el.examGridSheet.hidden = true;
    el.lexicon.hidden = true;
  }
  function openMenu() { buildMenu(); if (window.ROST) window.ROST.refresh(); el.sheet.hidden = false; }

  // ---------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------

  el.menuBtn.addEventListener("click", openMenu);
  el.close.addEventListener("click", closeAllModals);
  [el.sheet, el.examSetup, el.examGridSheet, el.lexicon].forEach(function (sh) {
    sh.addEventListener("click", function (e) { if (e.target === sh) closeAllModals(); });
  });
  el.optSound.addEventListener("change", function () { db.soundOff = !el.optSound.checked; save(); });
  el.optTts.addEventListener("change", function () { db.ttsAuto = el.optTts.checked; save(); });
  el.optCalm.addEventListener("change", function () { db.calm = el.optCalm.checked; applyCalm(); save(); });
  el.optDailyGoal.addEventListener("change", function () { db.dailyGoal = +el.optDailyGoal.value || 10; save(); buildDailyAndBadges(); updateStats(); });

  el.reset.addEventListener("click", function () {
    if (!window.confirm("Nollställa alla svar, märken och rekord i den här enheten?")) return;
    clearInterval(examTimer); examTimer = null;
    clearSavedExam();
    exam = null; sprint = null;
    db = defaults();
    applyCalm();
    save();
    session = { right: 0, total: 0, streak: 0, beatRecord: false };
    closeAllModals();
    next();
  });

  el.next.addEventListener("click", function () {
    if (exam) {
      if (exam.review >= 0) {
        if (exam.review < exam.wrong.length - 1) { exam.review++; showReview(); } else endExam();
      } else if (exam.done) {
        if (exam.wrong.length) { exam.review = 0; showReview(); } else endExam();
      } else if (exam.i >= exam.list.length - 1) {
        openExamGrid();
      } else {
        examGo(exam.i + 1);
      }
    } else if (sprint) {
      sprintNext();
    } else {
      next();
    }
  });

  el.examPrev.addEventListener("click", function () { if (exam && !exam.done && exam.i > 0) examGo(exam.i - 1); });
  el.examFlag.addEventListener("click", examFlag);
  el.examGridBtn.addEventListener("click", openExamGrid);
  el.examGridClose.addEventListener("click", function () { el.examGridSheet.hidden = true; });
  el.examSubmitNow.addEventListener("click", function () {
    if (!exam || exam.done) return;
    var left = exam.list.length - examAnsweredCount();
    if (left > 0 && !window.confirm("Du har " + left + " obesvarade frågor. Lämna in provet ändå?")) return;
    gradeExam(false);
  });

  el.examDone.addEventListener("click", endExam);
  el.examBtn.addEventListener("click", function () {
    if (exam) {
      if (!exam.done && examAnsweredCount() > 0 && !window.confirm("Avbryta pågående prov?")) return;
      closeAllModals();
      endExam();
    } else {
      closeAllModals();
      el.optUntimed.checked = !!db.untimedExam;
      el.examSetup.hidden = false;
    }
  });
  el.startFullExam.addEventListener("click", function () { startExam(65, 52, 50, el.optUntimed.checked); });
  el.startHalfExam.addEventListener("click", function () { startExam(25, 20, 20, el.optUntimed.checked); });
  el.examSetupClose.addEventListener("click", closeAllModals);
  el.resumeExamBtn.addEventListener("click", resumeSavedExam);

  el.sprintBtn.addEventListener("click", function () { startSprint(); });
  el.sprintTopBtn.addEventListener("click", function () {
    if (sprint) { sprint = null; next(); }
    else startSprint();
  });

  el.lexiconBtn.addEventListener("click", openLexicon);
  el.lexClose.addEventListener("click", closeAllModals);
  el.lexSearch.addEventListener("input", renderLexicon);

  el.optWrong.addEventListener("change", function () {
    if (el.optWrong.checked && !wrongPool().length) { el.optWrong.checked = false; closeAllModals(); cheer("Inga fel att öva på här"); return; }
    db.onlyWrong = el.optWrong.checked; save();
    recent = []; sprint = null;
    closeAllModals();
    next();
  });
  el.speak.addEventListener("click", function () {
    if (synth && synth.speaking) synth.cancel(); else speakQuestion();
  });

  // Keyboard shortcuts for fast, comfortable desktop practice.
  document.addEventListener("keydown", function (e) {
    var tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      if (e.key === "Escape") closeAllModals();
      return;
    }
    var modalOpen = !el.sheet.hidden || !el.examSetup.hidden || !el.examGridSheet.hidden || !el.lexicon.hidden;
    if (e.key === "Escape") { if (modalOpen) { closeAllModals(); e.preventDefault(); } return; }
    if (modalOpen) return;

    var k = e.key.toLowerCase();
    var idx = k === "1" || k === "a" ? 0 : k === "2" || k === "b" ? 1 : k === "3" || k === "c" ? 2 : k === "4" || k === "d" ? 3 : -1;
    if (idx >= 0 && buttons[idx] && !buttons[idx].disabled && !el.answers.hidden) {
      buttons[idx].click();
      e.preventDefault();
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && !el.next.hidden) {
      el.next.click();
      e.preventDefault();
      return;
    }
    if (k === "l" && synth && !el.speak.hidden) {
      el.speak.click();
      e.preventDefault();
      return;
    }
    if (exam && !exam.done) {
      if (e.key === "ArrowLeft" && exam.i > 0) { examGo(exam.i - 1); e.preventDefault(); }
      else if (e.key === "ArrowRight") {
        if (exam.i < exam.list.length - 1) examGo(exam.i + 1); else openExamGrid();
        e.preventDefault();
      } else if (k === "f") { examFlag(); e.preventDefault(); }
    }
  });

  // Reading aloud only where the device can do it.
  if (synth) {
    el.speak.hidden = false;
    if (window.ROST) {
      window.ROST.bindUI({
        box: $("voiceBox"),
        select: $("optVoiceSelect"),
        rate: $("optVoiceRate"),
        rateOut: $("optVoiceRateOut"),
        testBtn: $("optVoiceTest"),
        tip: $("optVoiceTip"),
        sample: "Vilken hastighet gäller normalt inom tättbebyggt område?"
      });
    }
  } else {
    el.ttsRow.hidden = true;
    if ($("voiceBox")) $("voiceBox").hidden = true;
  }

  // Works offline once opened: everything is kept by the service worker.
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(function () { /* online only */ });
  }

  next();
})();
