/**
 * Public Student Play Page — Open Teacher Platform (Farno)
 * Supports direct share links /play/:shareCode for both 18 HTML games and standard quizzes.
 */
(() => {
  const PERSIAN_LETTERS = ['الف', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح'];
  const LATIN_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  const STORAGE_NAME_KEY = 'farno_public_student_name';
  const STORAGE_GROUP_KEY = 'farno_public_student_group';

  const state = {
    shareCode: null,
    activity: null,
    questions: [],
    leaderboard: [],
    totalAttempts: 0,
    studentName: '',
    studentGroup: '',
    // Quiz state
    currentIdx: 0,
    answers: {},
    timerInterval: null,
    remainingSeconds: 0,
    isSubmitting: false,
    // Game iframe state
    gameProgress: {
      answeredCount: 0,
      correctCount: 0,
      totalQuestions: 0,
      earnedScore: 0,
      answers: {},
      gameSummary: null,
      completed: false,
    },
    gameSubmitted: false,
  };

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toFaNum(n) {
    if (n === null || n === undefined) return '—';
    return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
  }

  function detectTextDir(text, fallbackDir = 'rtl') {
    if (!text) return fallbackDir;
    const str = String(text);
    const rtl = (str.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
    const ltr = (str.match(/[A-Za-z]/g) || []).length;
    if (ltr === 0 && rtl === 0) return fallbackDir;
    if (rtl === 0) return 'ltr';
    if (ltr === 0) return 'rtl';
    return ltr > rtl ? 'ltr' : 'rtl';
  }

  function formatDuration(seconds) {
    if (!seconds || seconds <= 0) return 'زمان آزاد';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (mins > 0 && secs > 0) return `${toFaNum(mins)} دقیقه و ${toFaNum(secs)} ثانیه`;
    if (mins > 0) return `${toFaNum(mins)} دقیقه`;
    return `${toFaNum(secs)} ثانیه`;
  }

  function formatClock(totalSeconds) {
    const m = Math.floor(Math.max(0, totalSeconds) / 60);
    const s = Math.max(0, totalSeconds) % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function showToast(message, type = '') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function extractShareCodeFromUrl() {
    const match = window.location.pathname.match(/^\/play\/([^/]+)\/?$/i);
    if (match && match[1]) return decodeURIComponent(match[1]).trim();
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    return code ? code.trim() : null;
  }

  function hideAllViews() {
    ['play-code-view', 'play-status-view', 'play-lobby-view', 'play-quiz-view', 'play-result-view'].forEach((id) => {
      document.getElementById(id).classList.add('hidden');
    });
  }

  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  function renderLeaderboardTable(entries, highlightName = '', highlightGroup = '') {
    if (!entries || entries.length === 0) {
      return `
        <div class="empty-state" style="padding: 24px 12px;">
          <div style="font-size: 2rem; margin-bottom: 6px;">🏆</div>
          <p>هنوز کسی در این بازی شرکت نکرده است. اولین نفر باشید!</p>
        </div>
      `;
    }
    const normMe = `${highlightName.trim().toLowerCase()}||${highlightGroup.trim().toLowerCase()}`;
    return `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>رتبه</th>
              <th>نام دانش‌آموز</th>
              <th>کلاس / گروه</th>
              <th>بهترین امتیاز</th>
              <th>درصد</th>
              <th>تعداد تلاش</th>
            </tr>
          </thead>
          <tbody>
            ${entries
              .map((e) => {
                const key = `${String(e.student_name).trim().toLowerCase()}||${String(e.student_group || '').trim().toLowerCase()}`;
                const isMe = Boolean(highlightName) && key === normMe;
                const rankIcon =
                  e.medal === 'gold'
                    ? '🥇 ۱'
                    : e.medal === 'silver'
                    ? '🥈 ۲'
                    : e.medal === 'bronze'
                    ? '🥉 ۳'
                    : toFaNum(e.rank);
                return `
                  <tr class="${isMe ? 'lb-me-row' : ''}">
                    <td><strong>${rankIcon}</strong></td>
                    <td>${esc(e.student_name)} ${isMe ? '<span class="badge badge-blue">شما</span>' : ''}</td>
                    <td>${esc(e.student_group || '—')}</td>
                    <td><strong>${toFaNum(e.best_score)}</strong> از ${toFaNum(e.max_score)}</td>
                    <td><span class="badge ${e.best_percentage >= 70 ? 'badge-green' : 'badge-amber'}">${toFaNum(e.best_percentage)}٪</span></td>
                    <td>${toFaNum(e.attempts_count)}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function loadActivityByCode(code) {
    state.shareCode = code;
    hideAllViews();
    const statusView = document.getElementById('play-status-view');
    statusView.innerHTML = '<div style="font-size: 2rem; margin-bottom: 8px;">⏳</div><p>در حال بارگذاری بازی...</p>';
    statusView.classList.remove('hidden');

    try {
      const res = await fetch(`/api/play/${encodeURIComponent(code)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'بازی مورد نظر یافت نشد.');
      }

      state.activity = data.activity;
      state.questions = data.questions || [];
      state.leaderboard = data.leaderboard || [];
      state.totalAttempts = Number(data.total_attempts) || 0;
      document.title = `${state.activity.title} — پلتفرم فرنو`;

      renderLobby();
    } catch (err) {
      statusView.innerHTML = `
        <div style="font-size: 2.6rem; margin-bottom: 10px;">😕</div>
        <h2 style="font-size: 1.2rem; font-weight: 800; margin-bottom: 8px;">خطا در باز کردن بازی</h2>
        <p style="color: var(--danger); margin-bottom: 18px;">${esc(err.message)}</p>
        <a href="/play" class="btn btn-primary">وارد کردن کد بازی دیگر</a>
      `;
    }
  }

  function renderLobby() {
    hideAllViews();
    const act = state.activity;
    const isGame = Boolean(act.game_template);
    const icon = act.game_info ? act.game_info.icon : isGame ? '🎮' : '📝';

    document.getElementById('lobby-hero').innerHTML = `
      <div style="display: flex; align-items: center; gap: 14px; flex-wrap: wrap;">
        <div style="font-size: 2.8rem; line-height: 1;">${esc(icon)}</div>
        <div style="flex: 1; min-width: 200px;">
          <div style="font-size: 0.85rem; opacity: 0.9; margin-bottom: 4px;">
            👨‍🏫 طراح: <strong>${esc(act.teacher_name)}</strong>${act.teacher_subject ? ` • ${esc(act.teacher_subject)}` : ''}
          </div>
          <h1 style="font-size: 1.45rem; font-weight: 800; margin: 0;">${esc(act.title)}</h1>
          ${act.description ? `<p style="margin: 6px 0 0; opacity: 0.92; font-size: 0.92rem;">${esc(act.description)}</p>` : ''}
        </div>
      </div>
      <div class="play-hero-meta">
        ${act.game_info ? `<span class="play-hero-chip">${esc(act.game_info.icon)} بازی: ${esc(act.game_info.title)}</span>` : '<span class="play-hero-chip">📝 آزمون تعاملی</span>'}
        <span class="play-hero-chip">❓ ${toFaNum(act.question_count)} سوال</span>
        <span class="play-hero-chip">⭐ بارم کل: ${toFaNum(act.max_score)}</span>
        <span class="play-hero-chip">⏱ ${formatDuration(act.time_limit)}</span>
        <span class="play-hero-chip" dir="ltr">🔑 ${esc(act.share_code)}</span>
      </div>
    `;

    const savedName = localStorage.getItem(STORAGE_NAME_KEY) || '';
    const savedGroup = localStorage.getItem(STORAGE_GROUP_KEY) || '';
    const nameInput = document.getElementById('player-name-input');
    const groupInput = document.getElementById('player-group-input');
    if (nameInput && !nameInput.value && savedName) nameInput.value = savedName;
    if (groupInput && !groupInput.value && savedGroup) groupInput.value = savedGroup;

    const startBtn = document.getElementById('start-play-btn');
    startBtn.textContent = isGame ? '🎮 شروع بازی و ثبت امتیاز' : '📝 شروع آزمون و ثبت امتیاز';

    document.getElementById('lobby-attempts-badge').textContent = `${toFaNum(state.totalAttempts)} بازی ثبت‌شده`;
    document.getElementById('lobby-leaderboard-wrap').innerHTML = renderLeaderboardTable(state.leaderboard);

    document.getElementById('play-lobby-view').classList.remove('hidden');
  }

  // ===== GAME IFRAME RUNNER =====
  function startInteractiveGame() {
    const act = state.activity;
    state.gameSubmitted = false;
    state.isSubmitting = false;
    state.gameProgress = {
      answeredCount: 0,
      correctCount: 0,
      totalQuestions: state.questions.length,
      earnedScore: 0,
      answers: {},
      gameSummary: null,
      completed: false,
    };

    document.getElementById('game-bar-title').textContent = `${act.game_info ? act.game_info.icon : '🎮'} ${act.title}`;
    document.getElementById('game-bar-player').textContent = state.studentGroup
      ? `${state.studentName} (${state.studentGroup})`
      : state.studentName;
    document.getElementById('game-bar-progress').textContent = `پاسخ ثبت‌شده: ۰ از ${toFaNum(state.questions.length)}`;

    const params = new URLSearchParams({
      student_name: state.studentName,
      student_group: state.studentGroup,
    });
    const iframe = document.getElementById('play-game-iframe');
    iframe.src = `/api/play/${encodeURIComponent(state.shareCode)}/game?${params.toString()}`;
    document.getElementById('play-game-overlay').classList.remove('hidden');
  }

  function closeGameOverlay() {
    const iframe = document.getElementById('play-game-iframe');
    if (iframe) iframe.src = 'about:blank';
    document.getElementById('play-game-overlay').classList.add('hidden');
  }

  async function submitGameResult(autoTriggered = false) {
    if (state.gameSubmitted || state.isSubmitting) return;
    if (!autoTriggered && state.gameProgress.answeredCount === 0 && !state.gameProgress.gameSummary) {
      if (!confirm('هنوز پاسخی در بازی ثبت نشده است. آیا مطمئن هستید که می‌خواهید بازی را تمام و ثبت کنید؟')) {
        return;
      }
    }

    state.isSubmitting = true;
    const btn = document.getElementById('game-finish-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'در حال ثبت امتیاز...';
    }

    try {
      const res = await fetch(`/api/play/${encodeURIComponent(state.shareCode)}/game-complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_name: state.studentName,
          student_group: state.studentGroup,
          answers: state.gameProgress.answers || {},
          game_summary: state.gameProgress.gameSummary || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'خطا در ثبت امتیاز');

      state.gameSubmitted = true;
      closeGameOverlay();
      showToast('امتیاز شما با موفقیت در داشبورد معلم ثبت شد!', 'success');
      renderResult(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✓ ثبت امتیاز و پایان';
      }
    }
  }

  // ===== STANDARD QUIZ RUNNER =====
  function startStandardQuiz() {
    hideAllViews();
    state.currentIdx = 0;
    state.answers = {};
    state.isSubmitting = false;
    stopTimer();

    if (state.activity.time_limit > 0) {
      state.remainingSeconds = state.activity.time_limit;
      state.timerInterval = setInterval(() => {
        state.remainingSeconds -= 1;
        const clockEl = document.getElementById('play-quiz-clock');
        if (clockEl) clockEl.textContent = `⏱ ${formatClock(state.remainingSeconds)}`;
        if (state.remainingSeconds <= 0) {
          stopTimer();
          submitStandardQuiz(true);
        }
      }, 1000);
    }

    document.getElementById('play-quiz-view').classList.remove('hidden');
    renderCurrentQuizQuestion();
  }

  function renderCurrentQuizQuestion() {
    const view = document.getElementById('play-quiz-view');
    const act = state.activity;
    const questions = state.questions;
    if (questions.length === 0) {
      view.innerHTML = '<div class="card empty-state">این فعالیت سوالی ندارد.</div>';
      return;
    }

    const idx = state.currentIdx;
    const q = questions[idx];
    const qType = q.question_type || q.type || 'short';
    const total = questions.length;
    const qDir = detectTextDir(q.prompt, 'rtl');
    const isLtr = qDir === 'ltr';
    const saved = state.answers[q.id];
    const answeredCount = Object.keys(state.answers).length;
    const progressPct = Math.round(((idx + 1) / total) * 100);

    let inputHtml = '';
    if (qType === 'tf') {
      inputHtml = `
        <div class="options-list tf-grid">
          <label class="option-item is-${qDir} ${saved === true ? 'selected' : ''}" dir="${qDir}">
            <input type="radio" name="pq_${q.id}" value="true" ${saved === true ? 'checked' : ''} />
            <span>${isLtr ? '✅ True (درست)' : '✅ درست'}</span>
          </label>
          <label class="option-item is-${qDir} ${saved === false ? 'selected' : ''}" dir="${qDir}">
            <input type="radio" name="pq_${q.id}" value="false" ${saved === false ? 'checked' : ''} />
            <span>${isLtr ? '❌ False (غلط)' : '❌ غلط'}</span>
          </label>
        </div>
      `;
    } else if (qType === 'mcq4') {
      inputHtml = `
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const oDir = detectTextDir(opt, qDir);
              return `
                <label class="option-item is-${oDir} ${saved === optIdx ? 'selected' : ''}" dir="${oDir}">
                  <input type="radio" name="pq_${q.id}" value="${optIdx}" ${saved === optIdx ? 'checked' : ''} />
                  <span>${esc(opt)}</span>
                </label>
              `;
            })
            .join('')}
        </div>
      `;
    } else if (qType === 'multi') {
      const selectedArr = Array.isArray(saved) ? saved : [];
      inputHtml = `
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const oDir = detectTextDir(opt, qDir);
              const letters = oDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
              const isChecked = selectedArr.includes(optIdx);
              return `
                <label class="option-item is-${oDir} ${isChecked ? 'selected' : ''}" dir="${oDir}">
                  <input type="checkbox" name="pq_${q.id}" value="${optIdx}" ${isChecked ? 'checked' : ''} />
                  <span>${letters[optIdx] || optIdx + 1}) ${esc(opt)}</span>
                </label>
              `;
            })
            .join('')}
        </div>
      `;
    } else {
      inputHtml = `
        <div class="form-group" style="margin-top: 10px;">
          <input id="pq-short-input" class="form-input" type="text" dir="auto" value="${esc(saved || '')}" placeholder="پاسخ خود را بنویسید..." />
        </div>
      `;
    }

    view.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${esc(act.title)}</h2>
            <div style="font-size: 0.82rem; color: var(--text-muted); margin-top: 4px;">
              🧑‍🎓 ${esc(state.studentName)}${state.studentGroup ? ` (${esc(state.studentGroup)})` : ''} • پاسخ‌داده‌شده: ${toFaNum(answeredCount)} از ${toFaNum(total)}
            </div>
          </div>
          <div style="display: flex; gap: 8px; align-items: center;">
            ${act.time_limit > 0 ? `<span id="play-quiz-clock" class="badge badge-amber">⏱ ${formatClock(state.remainingSeconds)}</span>` : ''}
            <span class="badge badge-blue">سوال ${toFaNum(idx + 1)} از ${toFaNum(total)}</span>
          </div>
        </div>

        <div class="progress-bar" style="margin-bottom: 18px;"><div class="progress-fill" style="width: ${progressPct}%;"></div></div>

        ${act.audio_url ? `<div style="margin-bottom: 16px;"><audio controls src="${esc(act.audio_url)}" style="width: 100%;"></audio></div>` : ''}

        <div class="question-card is-${qDir}" dir="${qDir}" style="margin-bottom: 18px;">
          <div style="display: flex; justify-content: space-between; align-items: start; gap: 10px; margin-bottom: 12px;">
            <h3 style="font-size: 1.08rem; font-weight: 800; line-height: 1.7; margin: 0;">${esc(q.prompt)}</h3>
            <span class="badge badge-purple" dir="rtl" style="flex-shrink: 0;">${toFaNum(q.score)} نمره</span>
          </div>
          ${inputHtml}
        </div>

        <div style="display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
          <button id="pq-prev-btn" class="btn btn-outline" type="button" ${idx === 0 ? 'disabled' : ''}>← سوال قبلی</button>
          <div style="display: flex; gap: 8px;">
            ${
              idx < total - 1
                ? '<button id="pq-next-btn" class="btn btn-primary" type="button">سوال بعدی →</button>'
                : '<button id="pq-submit-btn" class="btn btn-success" type="button">✓ ثبت نهایی و مشاهده امتیاز</button>'
            }
          </div>
        </div>
      </div>
    `;

    if (qType === 'tf') {
      view.querySelectorAll(`input[name="pq_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          state.answers[q.id] = inp.value === 'true';
          renderCurrentQuizQuestion();
        });
      });
    } else if (qType === 'mcq4') {
      view.querySelectorAll(`input[name="pq_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          state.answers[q.id] = Number(inp.value);
          renderCurrentQuizQuestion();
        });
      });
    } else if (qType === 'multi') {
      view.querySelectorAll(`input[name="pq_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          const vals = Array.from(view.querySelectorAll(`input[name="pq_${q.id}"]:checked`)).map((x) => Number(x.value));
          if (vals.length > 0) state.answers[q.id] = vals;
          else delete state.answers[q.id];
          renderCurrentQuizQuestion();
        });
      });
    } else {
      const inp = document.getElementById('pq-short-input');
      if (inp) {
        inp.addEventListener('input', () => {
          if (inp.value.trim()) state.answers[q.id] = inp.value;
          else delete state.answers[q.id];
        });
      }
    }

    const prevBtn = document.getElementById('pq-prev-btn');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.currentIdx > 0) {
          state.currentIdx -= 1;
          renderCurrentQuizQuestion();
        }
      });
    }
    const nextBtn = document.getElementById('pq-next-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (state.currentIdx < total - 1) {
          state.currentIdx += 1;
          renderCurrentQuizQuestion();
        }
      });
    }
    const submitBtn = document.getElementById('pq-submit-btn');
    if (submitBtn) {
      submitBtn.addEventListener('click', () => submitStandardQuiz(false));
    }
  }

  async function submitStandardQuiz(autoTimeout = false) {
    if (state.isSubmitting) return;
    if (!autoTimeout && Object.keys(state.answers).length < state.questions.length) {
      const unanswered = state.questions.length - Object.keys(state.answers).length;
      if (!confirm(`${toFaNum(unanswered)} سوال هنوز بی‌پاسخ است. آیا مایل به ثبت نهایی هستید؟`)) {
        return;
      }
    }

    stopTimer();
    state.isSubmitting = true;
    try {
      const res = await fetch(`/api/play/${encodeURIComponent(state.shareCode)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_name: state.studentName,
          student_group: state.studentGroup,
          answers: state.answers,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'خطا در ثبت پاسخ‌ها');

      showToast('امتیاز شما با موفقیت ثبت شد!', 'success');
      renderResult(data);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function renderResult(data) {
    hideAllViews();
    state.leaderboard = data.leaderboard || state.leaderboard;
    const view = document.getElementById('play-result-view');
    const isGreat = Number(data.percentage) >= 80;

    view.innerHTML = `
      <div class="result-banner ${isGreat ? 'excellent' : ''}" style="margin-bottom: 18px;">
        <div style="font-size: 2.5rem; margin-bottom: 6px;">${isGreat ? '🎉🏆' : '👏⭐'}</div>
        <h2 style="font-size: 1.3rem; font-weight: 800; margin-bottom: 4px;">آفرین ${esc(data.student_name)}! امتیاز شما ثبت شد</h2>
        <div class="result-score-big">${toFaNum(data.score)} <span style="font-size: 1.1rem; opacity: 0.9;">از ${toFaNum(data.max_score)} (${toFaNum(data.percentage)}٪)</span></div>
        <div style="display: flex; justify-content: center; gap: 12px; flex-wrap: wrap; margin-top: 10px; font-size: 0.9rem;">
          <span>✅ پاسخ صحیح: <strong>${toFaNum(data.correct_count)}</strong> از ${toFaNum(data.total_questions)}</span>
          ${data.rank ? `<span>🏅 رتبه فعلی شما: <strong>${toFaNum(data.rank)}</strong> از ${toFaNum(data.total_players)}</span>` : ''}
        </div>
        <div style="display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; margin-top: 18px;">
          <button id="play-again-btn" class="btn btn-outline" style="background: #fff; color: var(--primary); border-color: transparent;" type="button">🔄 بازی مجدد</button>
          <a href="/play" class="btn btn-outline" style="background: rgba(255,255,255,0.16); color: #fff; border-color: rgba(255,255,255,0.35);">🎮 ورود به بازی دیگر</a>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">🏆 جدول برترین‌های «${esc(state.activity.title)}»</h2>
        </div>
        ${renderLeaderboardTable(state.leaderboard, data.student_name, data.student_group || '')}
      </div>
    `;

    view.classList.remove('hidden');
    document.getElementById('play-again-btn').addEventListener('click', () => {
      loadActivityByCode(state.shareCode);
    });
  }

  function bindEvents() {
    document.getElementById('code-lookup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = document.getElementById('share-code-input').value.trim().toUpperCase();
      if (!code) return;
      window.history.pushState({}, '', `/play/${encodeURIComponent(code)}`);
      loadActivityByCode(code);
    });

    document.getElementById('player-start-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const errBox = document.getElementById('lobby-error');
      errBox.classList.add('hidden');
      const name = document.getElementById('player-name-input').value.trim();
      const group = document.getElementById('player-group-input').value.trim();
      if (name.length < 2) {
        errBox.textContent = 'لطفاً نام و نام خانوادگی خود را کامل وارد کنید.';
        errBox.classList.remove('hidden');
        return;
      }

      state.studentName = name;
      state.studentGroup = group;
      try {
        localStorage.setItem(STORAGE_NAME_KEY, name);
        localStorage.setItem(STORAGE_GROUP_KEY, group);
      } catch (_) {}

      if (state.activity && state.activity.game_template) {
        startInteractiveGame();
      } else {
        startStandardQuiz();
      }
    });

    document.getElementById('game-finish-submit-btn').addEventListener('click', () => {
      submitGameResult(false);
    });

    document.getElementById('game-exit-btn').addEventListener('click', () => {
      if (confirm('آیا می‌خواهید بدون ثبت امتیاز از بازی خارج شوید؟')) {
        closeGameOverlay();
      }
    });

    // Listen for Farno Game Bridge messages from the embedded HTML game
    window.addEventListener('message', (e) => {
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;
      if (
        (msg.type === 'FARNO_GAME_PROGRESS' || msg.type === 'FARNO_GAME_FINISHED') &&
        state.activity &&
        msg.activityId === state.activity.id
      ) {
        state.gameProgress = {
          answeredCount: Number(msg.answeredCount) || 0,
          correctCount: Number(msg.correctCount) || 0,
          totalQuestions: Number(msg.totalQuestions) || state.questions.length,
          earnedScore: Number(msg.earnedScore) || 0,
          answers: msg.answers || {},
          gameSummary: msg.gameSummary || state.gameProgress.gameSummary || null,
          completed: Boolean(msg.completed),
        };
        const badge = document.getElementById('game-bar-progress');
        if (badge && !state.gameSubmitted) {
          badge.textContent = `پاسخ: ${toFaNum(state.gameProgress.answeredCount)} از ${toFaNum(state.gameProgress.totalQuestions)} (امتیاز: ${toFaNum(state.gameProgress.earnedScore)})`;
        }
        if (msg.type === 'FARNO_GAME_FINISHED' && !state.gameSubmitted) {
          submitGameResult(true);
        }
      }
    });
  }

  function init() {
    bindEvents();
    const code = extractShareCodeFromUrl();
    if (code) {
      loadActivityByCode(code);
    } else {
      hideAllViews();
      document.getElementById('play-code-view').classList.remove('hidden');
    }
  }

  init();
})();
