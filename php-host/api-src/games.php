<?php
declare(strict_types=1);

require_once __DIR__ . '/helpers.php';
require_once __DIR__ . '/grading.php';

const GAME_ICONS = [
    'activity1' => '📘',
    'angry_bird' => '🐦',
    'basketball' => '🏀',
    'basketball_quiz' => '🏀',
    'billiards_quiz' => '🎱',
    'bird_hunting' => '🎯',
    'car_race_quiz' => '🏎️',
    'fishing_quiz' => '🎣',
    'foosball_quiz' => '⚽',
    'football_penalty' => '🥅',
    'galaxy_shooter' => '🌌',
    'hidden_quest' => '🔍',
    'penalty_night' => '🌙',
    'pingpong_quiz' => '🏓',
    'space_war' => '🚀',
    'topdown_adventure' => '🗺️',
    'turbo_racer' => '🏁',
    'wise_owl' => '🦉',
];

function list_games(): array {
    $dir = farno_games_dir();
    if (!is_dir($dir)) return [];

    $files = scandir($dir);
    if (!is_array($files)) return [];

    $htmlFiles = [];
    foreach ($files as $f) {
        if (str_ends_with(strtolower($f), '.html')) {
            $htmlFiles[] = $f;
        }
    }
    sort($htmlFiles, SORT_NATURAL | SORT_FLAG_CASE);

    $catalog = [];
    foreach ($htmlFiles as $filename) {
        $id = preg_replace('/\.html$/i', '', $filename) ?? $filename;
        $fullPath = $dir . DIRECTORY_SEPARATOR . $filename;
        $title = $id;
        $head = @file_get_contents($fullPath, false, null, 0, 4096);
        if (is_string($head) && preg_match('/<title>([\s\S]*?)<\/title>/i', $head, $m)) {
            $t = trim($m[1]);
            if ($t !== '') $title = $t;
        }
        $catalog[] = [
            'id' => $id,
            'filename' => $filename,
            'title' => $title,
            'icon' => GAME_ICONS[$id] ?? '🎮',
        ];
    }
    return $catalog;
}

function get_game_by_id(?string $gameId): ?array {
    if ($gameId === null || trim($gameId) === '') return null;
    $clean = preg_replace('/\.html$/i', '', trim($gameId)) ?? trim($gameId);
    foreach (list_games() as $g) {
        if ($g['id'] === $clean) return $g;
    }
    return null;
}

function is_predominantly_latin(string $text): bool {
    $rtl = preg_match_all('/[\x{0600}-\x{06FF}]/u', $text) ?: 0;
    $ltr = preg_match_all('/[A-Za-z]/', $text) ?: 0;
    return $ltr > 0 && $ltr > $rtl;
}

function map_question_for_game(array $qRow, array $activity): array {
    $rawOptions = !empty($qRow['options_json']) ? json_decode((string)$qRow['options_json'], true) : null;
    $rawCorrect = json_decode((string)$qRow['correct_json'], true);
    $qType = infer_question_type((string)$activity['type'], $rawCorrect, $rawOptions, $qRow['type'] ?? null);
    $prompt = trim((string)($qRow['prompt'] ?? ''));
    $isEnglish = is_predominantly_latin($prompt);

    $opts = [];
    $correctIndex = 0;

    if ($qType === 'mcq4') {
        if (is_array($rawOptions)) {
            foreach ($rawOptions as $o) $opts[] = trim((string)$o);
        }
        $correctIndex = (is_int($rawCorrect) && $rawCorrect >= 0 && $rawCorrect < count($opts)) ? $rawCorrect : 0;
    } elseif ($qType === 'tf') {
        $opts = $isEnglish ? ['True', 'False'] : ['درست', 'غلط'];
        $correctIndex = ($rawCorrect === true) ? 0 : 1;
    } elseif ($qType === 'multi') {
        $sourceOpts = is_array($rawOptions) ? array_map(fn($o) => trim((string)$o), $rawOptions) : [];
        $correctIndices = is_array($rawCorrect) ? $rawCorrect : [];
        $correctParts = [];
        foreach ($correctIndices as $ci) {
            if (isset($sourceOpts[(int)$ci]) && $sourceOpts[(int)$ci] !== '') {
                $correctParts[] = $sourceOpts[(int)$ci];
            }
        }
        $correctText = implode(' و ', $correctParts);
        $opts = [$correctText !== '' ? $correctText : ($isEnglish ? 'All correct options' : 'همه موارد صحیح')];
        foreach ($sourceOpts as $idx => $w) {
            if (!in_array($idx, $correctIndices, true) && count($opts) < 4 && !in_array($w, $opts, true)) {
                $opts[] = $w;
            }
        }
        while (count($opts) < 4) {
            $n = count($opts) + 1;
            $opts[] = $isEnglish ? "Option $n" : "گزینه $n";
        }
        $correctIndex = 0;
    } else {
        $ansText = trim((string)$rawCorrect);
        $opts = $isEnglish
            ? [$ansText, 'None of the above', 'Not mentioned', 'Other']
            : [$ansText, 'هیچ‌کدام', 'نامشخص', 'سایر موارد'];
        $correctIndex = 0;
    }

    $ansText = $opts[$correctIndex] ?? '';
    return [
        'id' => 'q_' . (int)$qRow['id'],
        'questionId' => (int)$qRow['id'],
        'question_type' => $qType,
        'category' => (string)$activity['title'],
        'subject' => (string)$activity['title'],
        'q' => $prompt,
        'question' => $prompt,
        'prompt' => $prompt,
        'opts' => $opts,
        'options' => $opts,
        'ans' => $ansText,
        'correctAnswer' => $ansText,
        'correctIndex' => $correctIndex,
        'correct' => $correctIndex,
        'score' => (float)($qRow['score'] ?: 1),
        'exp' => $isEnglish ? "Correct answer: $ansText" : "پاسخ صحیح: $ansText",
    ];
}

function build_game_data(array $activity, array $questionRows, ?array $user): array {
    $mapped = array_map(fn($q) => map_question_for_game($q, $activity), $questionRows);
    shuffle($mapped);
    $count = count($mapped);

    return [
        'id' => 'farno_activity_' . (int)$activity['id'],
        'gameId' => 'farno_activity_' . (int)$activity['id'],
        'activityId' => (int)$activity['id'],
        'title' => (string)$activity['title'],
        'subtitle' => !empty($activity['description']) ? (string)$activity['description'] : 'فعالیت آموزشی دبیرستان متوسطه اول فرنو',
        'description' => (string)($activity['description'] ?? ''),
        'totalShots' => min(30, max(1, $count)),
        'rounds' => min(30, max(1, $count)),
        'studentName' => $user ? (string)$user['fullname'] : '',
        'studentClass' => ($user && !empty($user['class_name'])) ? (string)$user['class_name'] : '',
        'audioUrl' => !empty($activity['audio_url']) ? (string)$activity['audio_url'] : null,
        'questions' => $mapped,
    ];
}

function build_farno_bridge_script(array $gameData, ?array $user): string {
    $full = trim((string)($user['fullname'] ?? '')) ?: 'دانش‌آموز فرنو';
    $parts = preg_split('/\s+/u', $full, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $first = $parts[0] ?? $full;
    $last = implode(' ', array_slice($parts, 1));
    if (utf8_len($first) < 2) $first = utf8_len($full) >= 2 ? $full : 'دانش‌آموز';
    if (utf8_len($last) < 2) $last = 'فرنو';
    $cls = trim((string)($user['class_name'] ?? '')) ?: 'فرنو';

    $meta = [];
    foreach ($gameData['questions'] as $q) {
        $meta[] = [
            'questionId' => $q['questionId'],
            'prompt' => $q['prompt'],
            'opts' => $q['opts'],
            'correctIndex' => $q['correctIndex'],
            'ans' => $q['ans'],
            'score' => $q['score'],
        ];
    }

    $encFlags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
    $safeFull = json_encode($full, $encFlags);
    $safeFirst = json_encode($first, $encFlags);
    $safeLast = json_encode($last, $encFlags);
    $safeClass = json_encode($cls, $encFlags);
    $safeGid = json_encode($gameData['gameId'], $encFlags);
    $safeMeta = str_replace('</script', '<\\/script', json_encode($meta, $encFlags));

    return <<<HTML
<script>
(function() {
  var sName = {$safeFull};
  var sFirst = {$safeFirst};
  var sLast = {$safeLast};
  var sClass = {$safeClass};
  var gId = {$safeGid};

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

  try {
    var nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    var autoSubmittedGate = false;

    function setReactInputValue(el, val) {
      if (!el || el.value === val) return false;
      try { nativeInputSetter.call(el, val); } catch (_) { el.value = val; }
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
        if ((el.parentElement.textContent || '').length < 90) parts.push(el.parentElement.textContent || '');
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
      var inputs = Array.prototype.slice.call(document.querySelectorAll('input[type="text"], input:not([type])'));
      if (inputs.length === 0) return;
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
        } else if (el.id === 'f-class' || el.id === 'inpStudentClass' || el.id === 'studentClassInput' || el.id === 'inp-class' || /کلاس|پایه|ششم|هفتم|هشتم|نهم|class/.test(ctx)) {
          val = sClass;
        } else if (el.id === 'inpStudentName' || el.id === 'studentNameInput' || el.id === 'inp-name' || /نام و نام خانوادگی|نام دانش|نام بازیکن|نام خود|علی|سارا|محمد|studentname|playername|name/.test(ctx)) {
          val = sName;
        }
        if (val !== null) {
          setReactInputValue(el, val);
          hideFieldWrapper(el);
          matchedInputs.push(el);
        }
      });
      if (!autoSubmittedGate && matchedInputs.length >= 2) {
        var form = matchedInputs[0].closest('form');
        if (form && /ورود دانش|ثبت مشخصات|ذخیره مشخصات|تایید مشخصات/.test(form.textContent || '')) {
          autoSubmittedGate = true;
          setTimeout(function() {
            try { var subBtn = form.querySelector('button[type="submit"], button'); if (subBtn) subBtn.click(); } catch (_) {}
          }, 120);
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

  try {
    var qMeta = {$safeMeta};
    var recorded = {};
    var lastActiveQ = null;
    var finishedEmitted = false;

    function toAsciiDigits(str) {
      return String(str || '')
        .replace(/[۰-۹]/g, function(d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); })
        .replace(/[٠-٩]/g, function(d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
    }
    function norm(t) {
      return toAsciiDigits(t).replace(/\\u064A/g, '\\u06CC').replace(/\\u0649/g, '\\u06CC').replace(/\\u0643/g, '\\u06A9').replace(/\\s+/g, ' ').trim();
    }
    function detectVisibleQuestion() {
      var bodyText = norm(document.body ? document.body.innerText : '');
      if (!bodyText) return null;
      for (var i = 0; i < qMeta.length; i++) {
        var p = norm(qMeta[i].prompt);
        if (p && bodyText.indexOf(p) !== -1) return qMeta[i];
      }
      return null;
    }
    function extractEndScreenSummary() {
      var bodyText = norm(document.body ? document.body.innerText : '');
      if (!bodyText) return null;
      var endOverlay = document.getElementById('endOverlay');
      var endCorrectEl = document.getElementById('endCorrect');
      if (endOverlay && endCorrectEl && getComputedStyle(endOverlay).display !== 'none') {
        var cNum = parseInt(toAsciiDigits(endCorrectEl.textContent), 10);
        if (!isNaN(cNum)) return { correct_count: cNum, total_questions: qMeta.length };
      }
      if (!/(پایان بازی|پایان آزمون|نتیجه نهایی|نتیجه بازی|کارنامه نهایی|امتیاز نهایی|بازی تمام شد|ماموریت کامل شد)/.test(bodyText)) return null;
      var fracMatch = bodyText.match(/(?:دقت|صحیح|درست)[^\\d]{0,16}(\\d+)\\s*از\\s*(\\d+)/);
      if (fracMatch) return { correct_count: parseInt(fracMatch[1], 10), total_questions: parseInt(fracMatch[2], 10) };
      var pctMatch = bodyText.match(/(\\d+(?:\\.\\d+)?)\\s*[%٪]/);
      if (pctMatch) return { accuracy: parseFloat(pctMatch[1]) };
      return { end_detected: true };
    }
    function buildPayload(eventType, gameSummary) {
      var answeredIds = Object.keys(recorded), correctCount = 0, earnedScore = 0, maxScore = 0, answersMap = {};
      for (var i = 0; i < qMeta.length; i++) {
        maxScore += Number(qMeta[i].score) || 1;
        var rec = recorded[String(qMeta[i].questionId)];
        if (rec) {
          answersMap[String(qMeta[i].questionId)] = rec.selectedIndex;
          if (rec.isCorrect) { correctCount++; earnedScore += Number(qMeta[i].score) || 1; }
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
        var el = btns[i], txt = norm(el.innerText || el.textContent || '');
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
      cover.style.cssText = 'position:fixed;inset:0;z-index:9999999;background:linear-gradient(145deg,#083d42,#0d5c63);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:FarnoVazir,Vazirmatn,Tahoma,sans-serif;direction:rtl;padding:24px;';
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
        recorded[String(activeQ.questionId)] = { selectedIndex: matchedIdx, isCorrect: matchedIdx === activeQ.correctIndex, score: activeQ.score };
        emitProgress();
      }
    }, true);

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
        new MutationObserver(onDomMutation).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
      }
    });
    window.addEventListener('load', function() {
      try { hideGameEndAndReplayControls(); } catch (_) {}
      emitProgress();
    });
  } catch (e) {}
})();
</script>
HTML;
}

function render_game_html(string $gameId, array $activity, array $questionRows, ?array $user): ?string {
    $game = get_game_by_id($gameId);
    if (!$game) return null;

    $fullPath = farno_games_dir() . DIRECTORY_SEPARATOR . $game['filename'];
    if (!is_file($fullPath)) return null;

    $html = (string)file_get_contents($fullPath);
    $gameData = build_game_data($activity, $questionRows, $user);
    $safeJson = str_replace('</script', '<\\/script', json_encode($gameData, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $assignStmt = "window.GAME_DATA = {$safeJson};";
    $bridgeScript = build_farno_bridge_script($gameData, $user);

    if (str_contains($html, '/*__GAME_DATA_PLACEHOLDER__*/')) {
        $html = str_replace('/*__GAME_DATA_PLACEHOLDER__*/', $assignStmt, $html);
    } else {
        $html = preg_replace('/<\/head>/i', "<script>{$assignStmt}</script>\n</head>", $html, 1) ?? $html;
    }

    if ($game['id'] === 'basketball') {
        $target = 'let r=[...fe.filter(n=>n.tier===e&&n.difficulty===t)];';
        if (str_contains($html, $target)) {
            $replacement = 'let r=(typeof window<"u"&&window.GAME_DATA&&Array.isArray(window.GAME_DATA.questions)&&window.GAME_DATA.questions.length>0)?window.GAME_DATA.questions.map((q,idx)=>({id:`gd-${idx}`,tier:e,difficulty:t,subject:q.subject||window.GAME_DATA.title||`درس`,question:q.question||q.q||``,options:q.options||q.opts||[],correctIndex:typeof q.correctIndex===`number`?q.correctIndex:0})):[...fe.filter(n=>n.tier===e&&n.difficulty===t)];';
            $html = str_replace($target, $replacement, $html);
        }
    }

    $html = preg_replace('/<head([^>]*)>/i', "<head$1>\n<base href=\"/games/\">", $html, 1) ?? $html;
    if (preg_match('/<\/head>/i', $html)) {
        $html = preg_replace('/<\/head>/i', $bridgeScript . "\n</head>", $html, 1) ?? $html;
    } else {
        $html .= $bridgeScript;
    }

    return $html;
}
