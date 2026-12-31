const fs = require('node:fs');
const path = require('node:path');
const { inferQuestionType } = require('./grading');

const GAMES_DIR = path.join(__dirname, '..', '..', 'games');

const GAME_ICONS = {
  activity1: '📘',
  angry_bird: '🐦',
  basketball: '🏀',
  basketball_quiz: '🏀',
  billiards_quiz: '🎱',
  bird_hunting: '🎯',
  car_race_quiz: '🏎️',
  fishing_quiz: '🎣',
  foosball_quiz: '⚽',
  football_penalty: '🥅',
  galaxy_shooter: '🌌',
  hidden_quest: '🔍',
  penalty_night: '🌙',
  pingpong_quiz: '🏓',
  space_war: '🚀',
  topdown_adventure: '🗺️',
  turbo_racer: '🏁',
  wise_owl: '🦉',
};

let cachedCatalog = null;
let cachedMtime = 0;

function extractGameTitle(filePath, fallbackId) {
  try {
    // Only read the first 4 KB to find <title> quickly
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    const match = head.match(/<title>([\s\S]*?)<\/title>/i);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  } catch {
    // ignore
  }
  return fallbackId;
}

/**
 * Dynamically lists all HTML games inside /games directory.
 */
function listGames() {
  if (!fs.existsSync(GAMES_DIR)) return [];
  const dirStat = fs.statSync(GAMES_DIR);
  if (cachedCatalog && dirStat.mtimeMs === cachedMtime) {
    return cachedCatalog;
  }

  const files = fs
    .readdirSync(GAMES_DIR)
    .filter((name) => name.toLowerCase().endsWith('.html'))
    .sort((a, b) => a.localeCompare(b));

  const catalog = files.map((filename) => {
    const id = filename.replace(/\.html$/i, '');
    const fullPath = path.join(GAMES_DIR, filename);
    const title = extractGameTitle(fullPath, id);
    return {
      id,
      filename,
      title,
      icon: GAME_ICONS[id] || '🎮',
    };
  });

  cachedCatalog = catalog;
  cachedMtime = dirStat.mtimeMs;
  return catalog;
}

function getGameById(gameId) {
  if (!gameId || typeof gameId !== 'string') return null;
  const clean = gameId.trim().replace(/\.html$/i, '');
  return listGames().find((g) => g.id === clean) || null;
}

function isPredominantlyLatin(text) {
  if (!text) return false;
  const str = String(text);
  const rtl = (str.match(/[\u0600-\u06FF]/g) || []).length;
  const ltr = (str.match(/[A-Za-z]/g) || []).length;
  return ltr > 0 && ltr > rtl;
}

/**
 * Converts a Farno DB question row into universal GAME_DATA question object
 * compatible with all 18 games in /games.
 */
function mapQuestionForGame(questionRow, activity) {
  const rawOptions = questionRow.options_json ? JSON.parse(questionRow.options_json) : null;
  const rawCorrect = JSON.parse(questionRow.correct_json);
  const qType = inferQuestionType(activity.type, rawCorrect, rawOptions, questionRow.type);
  const prompt = String(questionRow.prompt || '').trim();
  const isEnglish = isPredominantlyLatin(prompt);

  let opts = [];
  let correctIndex = 0;

  if (qType === 'mcq4') {
    opts = Array.isArray(rawOptions) ? rawOptions.map((o) => String(o).trim()) : [];
    correctIndex = Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect < opts.length
      ? rawCorrect
      : 0;
  } else if (qType === 'tf') {
    opts = isEnglish ? ['True', 'False'] : ['درست', 'غلط'];
    correctIndex = rawCorrect === true ? 0 : 1;
  } else if (qType === 'multi') {
    const sourceOpts = Array.isArray(rawOptions) ? rawOptions.map((o) => String(o).trim()) : [];
    const correctIndices = Array.isArray(rawCorrect) ? rawCorrect : [];
    const correctText = correctIndices
      .map((i) => sourceOpts[i])
      .filter(Boolean)
      .join(' و ');
    const wrongOpts = sourceOpts.filter((_, i) => !correctIndices.includes(i));
    opts = [correctText || (isEnglish ? 'All correct options' : 'همه موارد صحیح')];
    for (const w of wrongOpts) {
      if (opts.length < 4 && !opts.includes(w)) opts.push(w);
    }
    while (opts.length < 4) {
      opts.push(isEnglish ? `Option ${opts.length + 1}` : `گزینه ${opts.length + 1}`);
    }
    correctIndex = 0;
  } else {
    // short answer -> convert into 4-option choice so quiz games can still play it
    const ansText = String(rawCorrect || '').trim();
    opts = isEnglish
      ? [ansText, 'None of the above', 'Not mentioned', 'Other']
      : [ansText, 'هیچ‌کدام', 'نامشخص', 'سایر موارد'];
    correctIndex = 0;
  }

  const ansText = opts[correctIndex] !== undefined ? opts[correctIndex] : '';

  return {
    id: `q_${questionRow.id}`,
    questionId: questionRow.id,
    question_type: qType,
    category: activity.title,
    subject: activity.title,
    q: prompt,
    question: prompt,
    prompt: prompt,
    opts: opts,
    options: opts,
    ans: ansText,
    correctAnswer: ansText,
    correctIndex: correctIndex,
    correct: correctIndex,
    score: Number(questionRow.score) || 1,
    exp: isEnglish ? `Correct answer: ${ansText}` : `پاسخ صحیح: ${ansText}`,
  };
}

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildGameData(activity, questionRows, user) {
  // Randomize question order on every single entry to the game
  const mappedQuestions = shuffleArray(questionRows.map((q) => mapQuestionForGame(q, activity)));

  return {
    id: `farno_activity_${activity.id}`,
    gameId: `farno_activity_${activity.id}`,
    activityId: activity.id,
    title: activity.title,
    subtitle: activity.description || 'فعالیت آموزشی دبیرستان متوسطه اول فرنو',
    description: activity.description || '',
    totalShots: Math.min(30, Math.max(1, mappedQuestions.length)),
    rounds: Math.min(30, Math.max(1, mappedQuestions.length)),
    studentName: user ? user.fullname : '',
    studentClass: user ? user.class_name || '' : '',
    audioUrl: activity.audio_url || null,
    questions: mappedQuestions,
  };
}

function splitStudentName(fullname) {
  const full = String(fullname || '').trim() || 'دانش‌آموز فرنو';
  const parts = full.split(/\s+/).filter(Boolean);
  let first = parts[0] || full;
  let last = parts.slice(1).join(' ');
  if (first.length < 2) first = full.length >= 2 ? full : 'دانش‌آموز';
  if (last.length < 2) last = 'فرنو';
  return { full, first, last };
}

/**
 * Generates an inline bridge script injected into every served game HTML:
 * 1. Auto-fills & hides student name/class prompts (React + Vanilla JS) using logged-in user
 * 2. Applies anti-copy & screenshot-key forwarding inside the iframe
 * 3. Tracks question interactions + end-screen summary and auto-reports score to Farno
 */
function buildFarnoBridgeScript(gameData, user) {
  const nameParts = splitStudentName(user ? user.fullname : '');
  const safeFullName = JSON.stringify(nameParts.full);
  const safeFirstName = JSON.stringify(nameParts.first);
  const safeLastName = JSON.stringify(nameParts.last);
  const safeStudentClass = JSON.stringify((user && user.class_name ? user.class_name.trim() : '') || 'فرنو');
  const safeGameId = JSON.stringify(gameData.gameId);
  const safeQuestionsMeta = JSON.stringify(
    gameData.questions.map((q) => ({
      questionId: q.questionId,
      prompt: q.prompt,
      opts: q.opts,
      correctIndex: q.correctIndex,
      ans: q.ans,
      score: q.score,
    }))
  );

  return `
<script>
(function() {
  var sName = ${safeFullName};
  var sFirst = ${safeFirstName};
  var sLast = ${safeLastName};
  var sClass = ${safeStudentClass};
  var gId = ${safeGameId};

  // 1) Pre-fill localStorage keys read by games
  try {
    if (sName) {
      localStorage.setItem('mollemyar_student_name', sName);
      localStorage.setItem('student_name', sName);
      localStorage.setItem('mollemyar_' + gId + '_student_name', sName);
    }
    if (sClass) {
      localStorage.setItem('mollemyar_student_class', sClass);
      localStorage.setItem('student_class', sClass);
      localStorage.setItem('mollemyar_' + gId + '_student_class', sClass);
    }
  } catch (e) {}

  // 2) Anti-copy & screenshot deterrence inside game iframe
  try {
    var style = document.createElement('style');
    style.textContent = [
      'html, body { width: 100% !important; min-height: 100dvh !important; margin: 0 !important; padding: 0 !important; overflow-x: hidden !important; -webkit-tap-highlight-color: transparent; }',
      'body, body * { -webkit-user-select: none !important; user-select: none !important; -webkit-touch-callout: none !important; }',
      'input, textarea { -webkit-user-select: text !important; user-select: text !important; }',
      '.farno-hidden-profile { display: none !important; }',
      '@media print { body * { display: none !important; } }'
    ].join('\\n');
    document.head.appendChild(style);

    ['copy', 'cut', 'contextmenu', 'dragstart'].forEach(function(evt) {
      document.addEventListener(evt, function(e) { e.preventDefault(); }, true);
    });
    document.addEventListener('keydown', function(e) {
      var k = (e.key || '').toLowerCase();
      if (k === 'printscreen' || e.keyCode === 44) {
        e.preventDefault();
        try { window.parent.postMessage({ type: 'FARNO_SECURITY_ALERT', reason: 'printscreen' }, '*'); } catch (_) {}
      }
      if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'u', 's', 'p'].indexOf(k) !== -1) {
        e.preventDefault();
      }
      if (e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c', 's', '3', '4', '5'].indexOf(k) !== -1)) {
        e.preventDefault();
        try { window.parent.postMessage({ type: 'FARNO_SECURITY_ALERT', reason: 'shortcut' }, '*'); } catch (_) {}
      }
    }, true);
  } catch (e) {}

  // 3) Auto-fill & hide student identity inputs (works for both React & Vanilla JS games)
  try {
    var nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    var autoSubmittedGate = false;

    function setReactInputValue(el, val) {
      if (!el || el.value === val) return false;
      try {
        nativeInputSetter.call(el, val);
      } catch (_) {
        el.value = val;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    function getFieldContext(el) {
      var parts = [el.id || '', el.name || '', el.placeholder || '', el.getAttribute('aria-label') || ''];
      if (el.id) {
        var lbl = document.querySelector('label[for="' + el.id.replace(/"/g, '') + '"]');
        if (lbl) parts.push(lbl.textContent || '');
      }
      if (el.parentElement) {
        var sibLbl = el.parentElement.querySelector('label');
        if (sibLbl) parts.push(sibLbl.textContent || '');
        if ((el.parentElement.textContent || '').length < 90) {
          parts.push(el.parentElement.textContent || '');
        }
      }
      return parts.join(' ').toLowerCase();
    }

    function hideFieldWrapper(el) {
      var box = el.closest('.input-group, .student-form, .student-form-box, .form-group, .field-group');
      if (box && !box.querySelector('button[type="submit"], button#startBtn, button.start-btn')) {
        box.classList.add('farno-hidden-profile');
        return;
      }
      if (el.parentElement && el.parentElement.querySelectorAll('input').length === 1 && !el.parentElement.querySelector('button')) {
        el.parentElement.classList.add('farno-hidden-profile');
      } else {
        el.classList.add('farno-hidden-profile');
      }
    }

    function autoFillAndHideProfileForms() {
      var inputs = Array.prototype.slice.call(
        document.querySelectorAll('input[type="text"], input:not([type])')
      );
      if (inputs.length === 0) return;

      // Detect whether the page has separate firstName + lastName inputs
      var contexts = inputs.map(getFieldContext);
      var hasSeparateLast = contexts.some(function(c, i) {
        return inputs[i].id === 'f-last' || (c.indexOf('خانوادگی') !== -1 && c.indexOf('نام و نام خانوادگی') === -1);
      });

      var matchedInputs = [];
      inputs.forEach(function(el, idx) {
        var ctx = contexts[idx];
        var val = null;

        if (el.id === 'f-first' || (hasSeparateLast && (ctx.indexOf('نام کوچک') !== -1 || (ctx.indexOf('نام') !== -1 && ctx.indexOf('خانوادگی') === -1 && ctx.indexOf('کلاس') === -1)))) {
          val = sFirst;
        } else if (el.id === 'f-last' || (hasSeparateLast && ctx.indexOf('خانوادگی') !== -1 && ctx.indexOf('نام و نام خانوادگی') === -1)) {
          val = sLast;
        } else if (
          el.id === 'f-class' ||
          el.id === 'inpStudentClass' ||
          el.id === 'studentClassInput' ||
          el.id === 'inp-class' ||
          /کلاس|پایه|ششم|هفتم|هشتم|نهم|class/.test(ctx)
        ) {
          val = sClass;
        } else if (
          el.id === 'inpStudentName' ||
          el.id === 'studentNameInput' ||
          el.id === 'inp-name' ||
          /نام و نام خانوادگی|نام دانش|نام بازیکن|نام خود|علی|سارا|محمد|studentname|playername|name/.test(ctx)
        ) {
          val = sName;
        }

        if (val !== null) {
          setReactInputValue(el, val);
          hideFieldWrapper(el);
          matchedInputs.push(el);
        }
      });

      // If a dedicated student-login gate form (only identity inputs + submit) is visible, auto-submit once
      if (!autoSubmittedGate && matchedInputs.length >= 2) {
        var form = matchedInputs[0].closest('form');
        if (form) {
          var formText = (form.textContent || '');
          var isProfileGate = /ورود دانش|ثبت مشخصات|ذخیره مشخصات|تایید مشخصات/.test(formText);
          if (isProfileGate) {
            autoSubmittedGate = true;
            setTimeout(function() {
              try {
                var subBtn = form.querySelector('button[type="submit"], button');
                if (subBtn) subBtn.click();
              } catch (_) {}
            }, 120);
          }
        }
      }
    }

    window.addEventListener('DOMContentLoaded', function() {
      autoFillAndHideProfileForms();
      setTimeout(autoFillAndHideProfileForms, 150);
      setTimeout(autoFillAndHideProfileForms, 500);
      setTimeout(autoFillAndHideProfileForms, 1200);
    });
    window.addEventListener('load', function() {
      autoFillAndHideProfileForms();
      setTimeout(autoFillAndHideProfileForms, 300);
    });
  } catch (e) {}

  // 4) Universal Progress, End-Screen Summary & Auto-Submit Bridge for Farno LMS
  try {
    var qMeta = ${safeQuestionsMeta};
    var recorded = {}; // questionId -> { selectedIndex, isCorrect, score }
    var lastActiveQ = null;
    var finishedEmitted = false;

    function toAsciiDigits(str) {
      return String(str || '')
        .replace(/[۰-۹]/g, function(d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); })
        .replace(/[٠-٩]/g, function(d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
    }

    function norm(t) {
      return toAsciiDigits(t)
        .replace(/\\u064A/g, '\\u06CC')
        .replace(/\\u0649/g, '\\u06CC')
        .replace(/\\u0643/g, '\\u06A9')
        .replace(/\\s+/g, ' ')
        .trim();
    }

    function detectVisibleQuestion() {
      var bodyText = norm(document.body ? document.body.innerText : '');
      if (!bodyText) return null;
      for (var i = 0; i < qMeta.length; i++) {
        var p = norm(qMeta[i].prompt);
        if (p && bodyText.indexOf(p) !== -1) {
          return qMeta[i];
        }
      }
      return null;
    }

    function extractEndScreenSummary() {
      var bodyText = norm(document.body ? document.body.innerText : '');
      if (!bodyText) return null;

      // Check #endOverlay (fishing_quiz)
      var endOverlay = document.getElementById('endOverlay');
      var endCorrectEl = document.getElementById('endCorrect');
      if (endOverlay && endCorrectEl && getComputedStyle(endOverlay).display !== 'none') {
        var cNum = parseInt(toAsciiDigits(endCorrectEl.textContent), 10);
        if (!isNaN(cNum)) {
          return { correct_count: cNum, total_questions: qMeta.length };
        }
      }

      var hasEndBanner = /(پایان بازی|پایان آزمون|نتیجه نهایی|نتیجه بازی|کارنامه نهایی|امتیاز نهایی|بازی تمام شد|ماموریت کامل شد)/.test(bodyText);
      if (!hasEndBanner) return null;

      // Pattern 1: "دقت (X از Y)" or "پاسخ صحیح X از Y"
      var fracMatch = bodyText.match(/(?:دقت|صحیح|درست)[^\\d]{0,16}(\\d+)\\s*از\\s*(\\d+)/);
      if (fracMatch) {
        return {
          correct_count: parseInt(fracMatch[1], 10),
          total_questions: parseInt(fracMatch[2], 10)
        };
      }

      // Pattern 2: "X%" or "X٪" near دقت / عملکرد / امتیاز
      var pctMatch = bodyText.match(/(\\d+(?:\\.\\d+)?)\\s*[%٪]/);
      if (pctMatch) {
        return {
          accuracy: parseFloat(pctMatch[1])
        };
      }

      return { end_detected: true };
    }

    function buildPayload(eventType, gameSummary) {
      var answeredIds = Object.keys(recorded);
      var correctCount = 0;
      var earnedScore = 0;
      var maxScore = 0;
      var answersMap = {};

      for (var i = 0; i < qMeta.length; i++) {
        maxScore += Number(qMeta[i].score) || 1;
        var rec = recorded[String(qMeta[i].questionId)];
        if (rec) {
          answersMap[String(qMeta[i].questionId)] = rec.selectedIndex;
          if (rec.isCorrect) {
            correctCount++;
            earnedScore += Number(qMeta[i].score) || 1;
          }
        }
      }

      return {
        type: eventType,
        activityId: window.GAME_DATA ? window.GAME_DATA.activityId : null,
        answeredCount: answeredIds.length,
        correctCount: correctCount,
        totalQuestions: qMeta.length,
        earnedScore: Math.round(earnedScore * 100) / 100,
        maxScore: Math.round(maxScore * 100) / 100,
        answers: answersMap,
        gameSummary: gameSummary || null,
        completed: (qMeta.length > 0 && answeredIds.length >= qMeta.length) || Boolean(gameSummary)
      };
    }

    function hideGameEndAndReplayControls() {
      var btns = document.querySelectorAll('button, a, [role="button"]');
      for (var i = 0; i < btns.length; i++) {
        var el = btns[i];
        var txt = norm(el.innerText || el.textContent || '');
        if (!txt || txt.length > 60) continue;
        if (/(کارنامه|شروع مجدد|بازی مجدد|اجرای دوباره|دوباره بازی|بازی دوباره|تلاش مجدد|تکرار بازی|پخش مجدد|play again|try again|restart)/i.test(txt)) {
          el.classList.add('farno-hidden-profile');
        }
      }
    }

    function showFarnoGameDoneCover() {
      if (document.getElementById('farno-game-done-cover')) return;
      var cover = document.createElement('div');
      cover.id = 'farno-game-done-cover';
      cover.style.cssText = 'position:fixed;inset:0;z-index:9999999;background:linear-gradient(135deg,#0f172a,#1e3a8a);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:Vazirmatn,Tahoma,sans-serif;direction:rtl;padding:24px;';
      cover.innerHTML = '<div style="font-size:3rem;margin-bottom:12px;">🎉</div><div style="font-size:1.35rem;font-weight:800;margin-bottom:8px;">بازی به پایان رسید!</div><div style="font-size:0.95rem;opacity:0.9;">امتیاز شما در حال ثبت و انتقال به داشبورد شماست...</div>';
      if (document.body) document.body.appendChild(cover);
    }

    function emitProgress() {
      var payload = buildPayload('FARNO_GAME_PROGRESS', null);
      try { window.parent.postMessage(payload, '*'); } catch (_) {}
      if (payload.completed && !finishedEmitted) {
        finishedEmitted = true;
        setTimeout(function() {
          var summary = extractEndScreenSummary();
          showFarnoGameDoneCover();
          try { window.parent.postMessage(buildPayload('FARNO_GAME_FINISHED', summary), '*'); } catch (_) {}
        }, 450);
      }
    }

    // Track clicks on option buttons matching current question's options
    document.addEventListener('click', function(e) {
      var btn = e.target && e.target.closest ? e.target.closest('button, [role="button"], .option, .opt-btn, .choice-btn, li') : null;
      if (!btn) return;
      var clickedText = norm(btn.innerText || btn.textContent || '');
      if (!clickedText) return;

      var activeQ = detectVisibleQuestion() || lastActiveQ;
      if (!activeQ) return;
      lastActiveQ = activeQ;

      var stripped = clickedText.replace(/^([A-Da-d1-4]|الف|ب|ج|د)[\\)\\.\\-:\\s]+/, '').trim();
      var matchedIdx = -1;
      for (var i = 0; i < activeQ.opts.length; i++) {
        var optNorm = norm(activeQ.opts[i]);
        if (optNorm && (clickedText === optNorm || stripped === optNorm || clickedText.indexOf(optNorm) !== -1)) {
          matchedIdx = i;
          break;
        }
      }

      if (matchedIdx !== -1 && !recorded[String(activeQ.questionId)]) {
        recorded[String(activeQ.questionId)] = {
          selectedIndex: matchedIdx,
          isCorrect: matchedIdx === activeQ.correctIndex,
          score: activeQ.score
        };
        emitProgress();
      }
    }, true);

    // Observe DOM for dynamically rendered profile forms, replay/report buttons & end-of-game screens
    var domTimer = null;
    function onDomMutation() {
      if (domTimer) return;
      domTimer = setTimeout(function() {
        domTimer = null;
        try { autoFillAndHideProfileForms(); } catch (_) {}
        try { hideGameEndAndReplayControls(); } catch (_) {}
        var visibleQ = detectVisibleQuestion();
        if (visibleQ) lastActiveQ = visibleQ;
        if (!finishedEmitted) {
          var summary = extractEndScreenSummary();
          if (summary && (Object.keys(recorded).length > 0 || summary.correct_count !== undefined || summary.accuracy !== undefined || summary.end_detected)) {
            finishedEmitted = true;
            showFarnoGameDoneCover();
            try { window.parent.postMessage(buildPayload('FARNO_GAME_FINISHED', summary), '*'); } catch (_) {}
          }
        }
      }, 180);
    }

    window.addEventListener('DOMContentLoaded', function() {
      try { hideGameEndAndReplayControls(); } catch (_) {}
      if (document.body && typeof MutationObserver !== 'undefined') {
        new MutationObserver(onDomMutation).observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style']
        });
      }
    });

    window.addEventListener('load', function() {
      try { hideGameEndAndReplayControls(); } catch (_) {}
      emitProgress();
    });
  } catch (e) {}
})();
</script>
`;
}

/**
 * Reads a game HTML file and injects window.GAME_DATA + Farno bridge dynamically in memory.
 */
function renderGameHtml(gameId, activity, questionRows, user) {
  const game = getGameById(gameId);
  if (!game) return null;

  const fullPath = path.join(GAMES_DIR, game.filename);
  if (!fs.existsSync(fullPath)) return null;

  let html = fs.readFileSync(fullPath, 'utf8');
  const gameData = buildGameData(activity, questionRows, user);
  const safeJson = JSON.stringify(gameData).replace(/<\/script/gi, '<\\/script');
  const assignStmt = `window.GAME_DATA = ${safeJson};`;
  const bridgeScript = buildFarnoBridgeScript(gameData, user);

  // Rewrite relative vazir.ttf / asset paths to /games/ so fonts work when served from /api/activities/:id/game
  const baseTag = '<base href="/games/">';

  if (html.includes('/*__GAME_DATA_PLACEHOLDER__*/')) {
    html = html.replace('/*__GAME_DATA_PLACEHOLDER__*/', () => assignStmt);
  } else {
    html = html.replace(/<\/head>/i, () => `<script>${assignStmt}</script>\n</head>`);
  }

  // Special in-memory patch for basketball.html (uses static `fe` array instead of window.GAME_DATA)
  if (game.id === 'basketball') {
    const target = 'let r=[...fe.filter(n=>n.tier===e&&n.difficulty===t)];';
    if (html.includes(target)) {
      const replacement =
        'let r=(typeof window<"u"&&window.GAME_DATA&&Array.isArray(window.GAME_DATA.questions)&&window.GAME_DATA.questions.length>0)?window.GAME_DATA.questions.map((q,idx)=>({id:`gd-${idx}`,tier:e,difficulty:t,subject:q.subject||window.GAME_DATA.title||`درس`,question:q.question||q.q||``,options:q.options||q.opts||[],correctIndex:typeof q.correctIndex===`number`?q.correctIndex:0})):[...fe.filter(n=>n.tier===e&&n.difficulty===t)];';
      html = html.replace(target, () => replacement);
    }
  }

  // Inject <base href="/games/"> right after <head> and Farno bridge before </head>
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, (m) => `${m}\n${baseTag}`);
  }
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `${bridgeScript}\n</head>`);
  } else {
    html += bridgeScript;
  }

  return html;
}

module.exports = {
  GAMES_DIR,
  listGames,
  getGameById,
  mapQuestionForGame,
  buildGameData,
  renderGameHtml,
};
