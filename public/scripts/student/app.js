/**
 * Student SPA Logic — Farno Educational System
 */
(() => {
  const TYPE_LABELS = {
    mixed: { label: 'ترکیبی (جامع)', badge: 'badge-blue' },
    tf: { label: 'درست / غلط', badge: 'badge-blue' },
    mcq4: { label: '۴ گزینه‌ای', badge: 'badge-purple' },
    multi: { label: 'چندگزینه‌ای', badge: 'badge-amber' },
    short: { label: 'تشریحی کوتاه', badge: 'badge-green' },
    audio: { label: 'شنیداری 🎧', badge: 'badge-red' },
  };

  const PERSIAN_LETTERS = ['الف', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح'];
  const LATIN_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  function detectTextDir(text, fallbackDir = 'rtl') {
    if (!text) return fallbackDir;
    const str = String(text);
    const rtlMatches =
      str.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || [];
    const ltrMatches = str.match(/[A-Za-z]/g) || [];
    if (ltrMatches.length === 0 && rtlMatches.length === 0) return fallbackDir;
    if (rtlMatches.length === 0) return 'ltr';
    if (ltrMatches.length === 0) return 'rtl';
    return ltrMatches.length > rtlMatches.length ? 'ltr' : 'rtl';
  }

  const state = {
    user: null,
    inviteToken: null,
    inviteInfo: null,
    games: [],
    activities: [],
    activityFilter: 'all',
    activitySearch: '',
    lbScope: 'school',
    lbSort: 'score',
    activeActivity: null,
    activeQuestions: [],
    currentQuestionIndex: 0,
    answers: {},
    gameProgress: { answeredCount: 0, correctCount: 0, totalQuestions: 0, earnedScore: 0, answers: {}, gameSummary: null, completed: false },
    gamePracticeMode: false,
    gameSavedResult: null,
    timerInterval: null,
    remainingSeconds: 0,
    isSubmitting: false,
    securityActive: false,
  };

  // ===== Helpers =====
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

  function formatDate(dateStr) {
    if (!dateStr) return '—';
    try {
      const normalized = dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T') + 'Z';
      const d = new Date(normalized);
      return new Intl.DateTimeFormat('fa-IR', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d);
    } catch {
      return dateStr;
    }
  }

  function formatDuration(seconds) {
    if (!seconds || seconds <= 0) return 'بدون محدودیت';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    if (mins > 0 && secs > 0) return `${toFaNum(mins)} دقیقه و ${toFaNum(secs)} ثانیه`;
    if (mins > 0) return `${toFaNum(mins)} دقیقه`;
    return `${toFaNum(secs)} ثانیه`;
  }

  function formatTimerClock(totalSeconds) {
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
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  function typeBadge(type) {
    const info = TYPE_LABELS[type] || { label: type, badge: 'badge-gray' };
    return `<span class="badge ${info.badge}">${esc(info.label)}</span>`;
  }

  function gameBadge(gameId) {
    if (!gameId) return '';
    const g = state.games.find((x) => x.id === gameId);
    const label = g ? `${g.icon} ${g.title}` : `🎮 ${gameId}`;
    return `<span class="badge badge-purple">${esc(label)}</span>`;
  }

  // ===== Auth & Class Invite Flow =====
  function extractInviteTokenFromUrl() {
    const pathMatch = window.location.pathname.match(/^\/join\/([^/]+)\/?$/i);
    if (pathMatch && pathMatch[1]) {
      return decodeURIComponent(pathMatch[1]).trim();
    }
    const params = new URLSearchParams(window.location.search);
    const qInvite = params.get('invite');
    return qInvite ? qInvite.trim() : null;
  }

  async function loadInviteContext(token) {
    state.inviteToken = token || null;
    state.inviteInfo = null;
    const banner = document.getElementById('invite-class-banner');
    const submitBtn = document.getElementById('invite-submit-btn');

    if (!token) {
      if (banner) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
      }
      if (submitBtn) submitBtn.disabled = false;
      return;
    }

    if (banner) {
      banner.className = 'alert alert-info';
      banner.textContent = 'در حال بررسی لینک دعوت کلاس...';
      banner.classList.remove('hidden');
    }

    try {
      const info = await FarnoAPI.getInviteInfo(token);
      state.inviteInfo = info;
      if (!info.invite_active) {
        if (banner) {
          banner.className = 'alert alert-danger';
          banner.innerHTML = `⛔ دعوت‌نامه کلاس <strong>«${esc(info.class_name)}»</strong> در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید.`;
        }
        if (submitBtn) submitBtn.disabled = true;
      } else {
        if (banner) {
          banner.className = 'alert alert-info';
          banner.innerHTML = `🎓 دعوت‌نامه رسمی کلاس <strong>«${esc(info.class_name)}»</strong><br />لطفاً کد دعوت کلاس و کد دانش‌آموزی خود را وارد کنید.`;
        }
        if (submitBtn) submitBtn.disabled = false;
      }
    } catch (err) {
      state.inviteInfo = null;
      if (banner) {
        banner.className = 'alert alert-danger';
        banner.textContent = err.message || 'لینک دعوت نامعتبر است.';
      }
      if (submitBtn) submitBtn.disabled = true;
    }
  }

  function showAuthError(msg) {
    const box = document.getElementById('auth-error');
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  function switchAuthTab(mode) {
    showAuthError('');
    const tabs = {
      login: { btn: 'tab-login-btn', form: 'login-form' },
      register: { btn: 'tab-teacher-register-btn', form: 'teacher-register-form' },
      play: { btn: 'tab-play-code-btn', form: 'play-code-form' },
      invite: { btn: 'tab-invite-btn', form: 'invite-form' },
    };
    Object.entries(tabs).forEach(([key, ids]) => {
      const btn = document.getElementById(ids.btn);
      const form = document.getElementById(ids.form);
      if (btn) btn.classList.toggle('active', key === mode);
      if (form) form.classList.toggle('hidden', key !== mode);
    });
  }

  function exitGameFullscreenMode() {
    document.body.classList.remove('in-game-fullscreen');
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function logout() {
    stopTimer();
    exitGameFullscreenMode();
    setRunnerSecurity(false);
    FarnoAPI.setToken(null);
    state.user = null;
    const banner = document.getElementById('must-set-pass-banner');
    if (banner) banner.classList.add('hidden');
    document.getElementById('student-shell').classList.add('hidden');
    document.getElementById('auth-view').classList.remove('hidden');
    switchAuthTab('login');
  }

  async function onAuthenticated(user) {
    if (user.role === 'admin' || user.role === 'teacher') {
      window.location.href = '/admin.html';
      return;
    }

    state.user = user;
    if (window.location.pathname.startsWith('/join')) {
      window.history.replaceState({}, '', '/');
    }

    document.getElementById('auth-view').classList.add('hidden');
    document.getElementById('student-shell').classList.remove('hidden');

    document.getElementById('topbar-fullname').textContent = user.fullname;
    document.getElementById('topbar-class').textContent = user.class_name || 'بدون کلاس';

    const mustSetBanner = document.getElementById('must-set-pass-banner');
    if (mustSetBanner) {
      mustSetBanner.classList.toggle('hidden', !user.must_set_password);
    }

    try {
      const { games } = await FarnoAPI.getGames();
      state.games = games || [];
    } catch {
      state.games = [];
    }

    if (user.must_set_password) {
      showDashboardTab('profile');
      const newPassInput = document.getElementById('stu-new-pass');
      if (newPassInput) newPassInput.focus();
    } else {
      showDashboardTab('activities');
    }
  }

  // ===== Anti-Copy & Privacy Shield =====
  function renderExamWatermark() {
    const layer = document.getElementById('exam-watermark-layer');
    if (!layer || !state.user) return;
    const text = `${state.user.fullname} • ${state.user.username} • ${state.user.class_name || 'فرنو'}`;
    layer.innerHTML = Array.from({ length: 12 })
      .map(() => `<span class="exam-watermark-item">${esc(text)}</span>`)
      .join('');
  }

  function showPrivacyShield(reasonMsg) {
    const shell = document.getElementById('student-shell');
    const shield = document.getElementById('privacy-shield');
    const msgEl = document.getElementById('privacy-shield-msg');
    if (!shell || shell.classList.contains('hidden')) return;
    shell.classList.add('exam-blurred');
    if (msgEl && reasonMsg) msgEl.textContent = reasonMsg;
    if (shield) shield.classList.remove('hidden');
  }

  function hidePrivacyShield() {
    const shell = document.getElementById('student-shell');
    const shield = document.getElementById('privacy-shield');
    if (shell) shell.classList.remove('exam-blurred');
    if (shield) shield.classList.add('hidden');
  }

  function setRunnerSecurity(enabled) {
    state.securityActive = Boolean(enabled);
    const layer = document.getElementById('exam-watermark-layer');
    if (enabled) {
      renderExamWatermark();
      if (layer) layer.classList.remove('hidden');
    } else {
      if (layer) {
        layer.innerHTML = '';
        layer.classList.add('hidden');
      }
      hidePrivacyShield();
    }
  }

  function initContentProtection() {
    const isTextField = (target) =>
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') &&
      (target.type === 'text' || target.type === 'search' || target.type === 'password' || target.tagName === 'TEXTAREA');

    const isStudentVisible = () => {
      const shell = document.getElementById('student-shell');
      return shell && !shell.classList.contains('hidden');
    };

    // Block copy, cut, right-click, drag, and text selection across student pages
    document.addEventListener('copy', (e) => {
      if (!isStudentVisible()) return;
      e.preventDefault();
      showToast('کپی کردن متن صفحات مجاز نیست.', 'error');
    });

    document.addEventListener('cut', (e) => {
      if (!isStudentVisible()) return;
      e.preventDefault();
    });

    document.addEventListener('contextmenu', (e) => {
      if (!isStudentVisible()) return;
      e.preventDefault();
    });

    document.addEventListener('dragstart', (e) => {
      if (!isStudentVisible()) return;
      e.preventDefault();
    });

    document.addEventListener('selectstart', (e) => {
      if (!isStudentVisible()) return;
      if (isTextField(e.target)) return;
      e.preventDefault();
    });

    // Block common copy / save / print / devtools / screenshot shortcuts
    const handleKeyGuard = (e) => {
      if (!isStudentVisible()) return;
      const key = (e.key || '').toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (key === 'printscreen' || e.keyCode === 44) {
        e.preventDefault();
        showPrivacyShield('اسکرین‌شات گرفتن از صفحات سامانه مجاز نیست.');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
        showToast('اسکرین‌شات مجاز نیست!', 'error');
        return;
      }

      if (e.key === 'F12') {
        e.preventDefault();
        return;
      }

      if (ctrlOrMeta && ['c', 'x', 'u', 's', 'p'].includes(key)) {
        e.preventDefault();
        showToast('این میانبر در سامانه غیرفعال شده است.', 'error');
        return;
      }

      if (ctrlOrMeta && key === 'a' && !isTextField(e.target)) {
        e.preventDefault();
        return;
      }

      if (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c', 's', '3', '4', '5'].includes(key)) {
        e.preventDefault();
        showPrivacyShield('استفاده از ابزارهای تصویربرداری یا بررسی صفحه مجاز نیست.');
        return;
      }
    };

    document.addEventListener('keydown', handleKeyGuard, true);
    document.addEventListener('keyup', (e) => {
      if (!isStudentVisible()) return;
      if ((e.key || '').toLowerCase() === 'printscreen' || e.keyCode === 44) {
        showPrivacyShield('اسکرین‌شات گرفتن از صفحات سامانه مجاز نیست.');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
      }
    });

    // Blur/hide exam immediately on focus loss or tab switch (e.g., Snipping Tool / Win+Shift+S / Alt+Tab)
    window.addEventListener('blur', () => {
      if (state.securityActive && isStudentVisible()) {
        showPrivacyShield('برای حفظ امنیت آزمون، هنگام خروج از پنجره یا باز کردن ابزارهای جانبی، صفحه مخفی می‌شود.');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.securityActive && isStudentVisible()) {
        showPrivacyShield('برای حفظ امنیت آزمون، هنگام جابه‌جایی تب، محتوای سوال مخفی می‌شود.');
      }
    });

    const resumeBtn = document.getElementById('privacy-shield-resume-btn');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', hidePrivacyShield);
    }
  }

  // ===== Dashboard Navigation =====
  function showDashboardTab(tabName) {
    if (state.user && state.user.must_set_password && tabName !== 'profile') {
      showToast('لطفاً ابتدا رمز عبور شخصی خود را در بخش پروفایل انتخاب کنید.', 'error');
      tabName = 'profile';
    }

    stopTimer();
    exitGameFullscreenMode();
    setRunnerSecurity(false);
    document.getElementById('activity-runner-view').classList.add('hidden');
    document.getElementById('student-dashboard-view').classList.remove('hidden');

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== `tab-${tabName}`);
    });

    if (tabName === 'activities') loadActivities();
    else if (tabName === 'report') loadReport();
    else if (tabName === 'leaderboard') loadLeaderboard();
    else if (tabName === 'profile') renderProfile();
  }

  // ===== Tab 1: Activities =====
  async function loadActivities() {
    const listEl = document.getElementById('activities-list');
    listEl.innerHTML = '<div class="empty-state">در حال بارگذاری فعالیت‌ها...</div>';
    try {
      const { activities } = await FarnoAPI.getActivities();
      state.activities = activities || [];
      renderActivities();
    } catch (err) {
      listEl.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function renderActivities() {
    const listEl = document.getElementById('activities-list');
    const q = state.activitySearch.trim().toLowerCase();

    const filtered = state.activities.filter((act) => {
      if (state.activityFilter === 'pending' && act.completed) return false;
      if (state.activityFilter === 'completed' && !act.completed) return false;
      if (q && !act.title.toLowerCase().includes(q) && !(act.description || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="empty-icon">📚</div>
          <h3>فعالیتی برای نمایش یافت نشد</h3>
          <p>در این بخش فعلاً فعالیت فعالی برای کلاس شما ثبت نشده است.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered
      .map((act) => {
        const attemptCnt = Number(act.attempt_count) || 0;
        const statusBadge = act.completed
          ? `<span class="badge badge-green">✓ ${toFaNum(attemptCnt)} بار • مجموع امتیاز: ${toFaNum(act.total_earned_score)}</span>`
          : `<span class="badge badge-amber">⏳ جدید</span>`;
        const targetClasses =
          Array.isArray(act.class_names) && act.class_names.length > 0
            ? act.class_names
            : act.class_name
            ? [act.class_name]
            : [];
        const classBadge =
          targetClasses.length > 0
            ? targetClasses.map((c) => `<span class="badge badge-gray">${esc(c)}</span>`).join('')
            : `<span class="badge badge-gray">همه کلاس‌ها</span>`;

        const ctaLabel = act.game_template
          ? act.completed
            ? '🎮 بازی مجدد و کسب امتیاز ←'
            : '🎮 شروع بازی ←'
          : act.completed
          ? '🔄 تلاش مجدد و کسب امتیاز ←'
          : 'شروع فعالیت ←';

        return `
          <article class="activity-card ${act.completed ? 'completed' : ''}">
            <div class="activity-meta">
              ${typeBadge(act.type)}
              ${act.game_template ? gameBadge(act.game_template) : ''}
              ${classBadge}
              ${statusBadge}
            </div>
            <h3 class="activity-title">${esc(act.title)}</h3>
            <p class="activity-desc">${esc(act.description || 'بدون توضیح اضافه')}</p>
            <div class="activity-info-row">
              <span>📋 ${toFaNum(act.question_count)} سوال</span>
              <span>⭐ بارم هر دور: ${toFaNum(act.max_score)}</span>
              <span>⏱ ${formatDuration(act.time_limit)}</span>
              ${act.creator_name ? `<span>👨‍🏫 ${esc(act.creator_name)}</span>` : ''}
            </div>
            <div class="activity-footer">
              <span style="font-size: 0.78rem; color: var(--text-muted);">
                ${act.completed ? `بهترین نمره: ${toFaNum(act.best_score)} از ${toFaNum(act.max_score)}` : act.game_template ? '🎮 آماده شروع بازی' : 'آماده پاسخ‌گویی'}
              </span>
              <button class="btn btn-primary btn-sm open-activity-btn" data-id="${act.id}" type="button">
                ${ctaLabel}
              </button>
            </div>
          </article>
        `;
      })
      .join('');

    listEl.querySelectorAll('.open-activity-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        const act = state.activities.find((a) => a.id === id);
        // Request native browser fullscreen right inside the user click gesture for game activities
        if (act && act.game_template && document.documentElement.requestFullscreen && !document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        }
        openActivity(id);
      });
    });
  }

  // ===== Activity Runner =====
  function stopTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
  }

  async function openActivity(activityId) {
    stopTimer();
    document.getElementById('student-dashboard-view').classList.add('hidden');
    const runnerView = document.getElementById('activity-runner-view');
    const runnerContent = document.getElementById('runner-content');
    runnerView.classList.remove('hidden');
    runnerContent.innerHTML = '<div class="empty-state">در حال بارگذاری سوالات...</div>';

    try {
      const data = await FarnoAPI.getActivity(activityId);
      state.activeActivity = data.activity;
      state.activeQuestions = data.questions || [];
      state.answers = {};
      state.isSubmitting = false;

      if (data.activity.game_template) {
        renderGameRunner(data.activity, data.questions, false);
        return;
      }

      renderActivityRunner(data.activity, data.questions);
    } catch (err) {
      runnerContent.innerHTML = `
        <div class="alert alert-danger">${esc(err.message)}</div>
        <button class="btn btn-outline" id="runner-err-back" type="button">بازگشت به فعالیت‌ها</button>
      `;
      document.getElementById('runner-err-back').addEventListener('click', () => showDashboardTab('activities'));
    }
  }

  function renderGameRunner(activity, questions, practiceMode = false) {
    const runnerContent = document.getElementById('runner-content');
    const hasTimer = !practiceMode && activity.time_limit && activity.time_limit > 0;
    const token = FarnoAPI.getToken();
    const gameSrc = `/api/activities/${activity.id}/game?token=${encodeURIComponent(token || '')}`;

    state.gamePracticeMode = Boolean(practiceMode);
    state.gameSavedResult = null;
    state.gameProgress = {
      answeredCount: 0,
      correctCount: 0,
      totalQuestions: questions.length,
      earnedScore: 0,
      answers: {},
      gameSummary: null,
      completed: false,
    };

    // Enter edge-to-edge full-viewport mode immediately (adapts to mobile 100dvh & desktop 100vw)
    document.body.classList.add('in-game-fullscreen');

    // Keep watermark & anti-copy active while not blurring when user clicks inside the game iframe
    setRunnerSecurity(false);
    renderExamWatermark();
    const wmLayer = document.getElementById('exam-watermark-layer');
    if (wmLayer) wmLayer.classList.remove('hidden');

    const audioHtml = activity.audio_url
      ? `
        <div class="game-audio-strip">
          <span style="font-size: 0.8rem; color: #93c5fd; font-weight: 700; white-space: nowrap;">🎧 فایل صوتی:</span>
          <audio controls controlsList="nodownload" preload="metadata" src="${esc(activity.audio_url)}"></audio>
        </div>
      `
      : '';

    runnerContent.innerHTML = `
      <div id="game-fullscreen-shell" class="game-fullscreen-mode">
        <div class="game-hud-bar">
          <div class="game-hud-left">
            <button id="game-back-btn" class="btn btn-outline btn-sm" type="button">→ داشبورد</button>
            <span class="game-hud-title" title="${esc(activity.title)}">${esc(activity.title)}</span>
          </div>
          <div class="game-hud-right">
            ${hasTimer ? `<div id="runner-timer" class="timer-box" style="padding: 4px 10px; font-size: 0.86rem;">⏱ ${formatTimerClock(activity.time_limit)}</div>` : ''}
            <span id="game-live-progress" class="badge badge-blue">پاسخ: ۰ / ${toFaNum(questions.length)}</span>
            <button id="game-fullscreen-btn" class="btn btn-outline btn-sm" type="button" title="تمام‌صفحه مرورگر">⛶</button>
            <button id="game-finish-btn" class="btn btn-success btn-sm" type="button">✓ پایان و ثبت</button>
          </div>
        </div>

        ${audioHtml}

        <div id="game-stage-card" class="game-stage-card">
          <iframe
            id="farno-game-iframe"
            class="game-iframe"
            src="${esc(gameSrc)}"
            title="${esc(activity.title)}"
            allow="fullscreen; autoplay"
            allowfullscreen
          ></iframe>
        </div>
      </div>
    `;

    document.getElementById('game-back-btn').addEventListener('click', () => {
      if (
        !practiceMode &&
        state.gameProgress.answeredCount > 0 &&
        !confirm('امتیاز بازی شما هنوز در کارنامه ثبت نشده است. مطمئن هستید می‌خواهید خارج شوید؟')
      ) {
        return;
      }
      showDashboardTab('activities');
    });

    document.getElementById('game-fullscreen-btn').addEventListener('click', () => {
      const shell = document.getElementById('game-fullscreen-shell');
      if (!shell) return;
      if (!document.fullscreenElement) {
        if (shell.requestFullscreen) shell.requestFullscreen().catch(() => {});
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    });

    if (!practiceMode) {
      document.getElementById('game-finish-btn').addEventListener('click', () => {
        if (state.gameSavedResult) {
          showDashboardTab('activities');
          return;
        }
        const answered = state.gameProgress.answeredCount;
        if (answered < questions.length && !state.gameProgress.gameSummary) {
          if (
            !confirm(
              `تا الان ${toFaNum(answered)} از ${toFaNum(questions.length)} سوال در بازی پاسخ داده شده است. آیا می‌خواهید بازی را به پایان رسانده و امتیاز فعلی را ثبت کنید؟`
            )
          ) {
            return;
          }
        }
        submitCurrentGameActivity(false);
      });
    }

    if (hasTimer) {
      state.remainingSeconds = activity.time_limit;
      const timerEl = document.getElementById('runner-timer');
      state.timerInterval = setInterval(() => {
        state.remainingSeconds -= 1;
        if (timerEl) {
          timerEl.textContent = `⏱ ${formatTimerClock(state.remainingSeconds)}`;
          timerEl.classList.toggle('warn', state.remainingSeconds <= 60 && state.remainingSeconds > 20);
          timerEl.classList.toggle('danger', state.remainingSeconds <= 20);
        }
        if (state.remainingSeconds <= 0) {
          stopTimer();
          showToast('زمان بازی به پایان رسید! امتیاز شما ثبت شد.', 'error');
          submitCurrentGameActivity(true);
        }
      }, 1000);
    }
  }

  async function submitCurrentGameActivity(autoTriggered) {
    if (state.isSubmitting || state.gameSavedResult || !state.activeActivity) return;
    state.isSubmitting = true;
    stopTimer();

    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }

    const btn = document.getElementById('game-finish-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'در حال ثبت امتیاز...';
    }

    try {
      const result = await FarnoAPI.completeGameActivity(state.activeActivity.id, {
        answers: state.gameProgress.answers || {},
        game_summary: state.gameProgress.gameSummary || null,
      });
      state.gameSavedResult = result;
      state.isSubmitting = false;

      showToast(
        `بازی به پایان رسید! امتیاز شما (${toFaNum(result.score)} از ${toFaNum(result.max_score)}) ثبت شد.`,
        'success'
      );

      // Return student straight to their own dashboard to view updated status, report & leaderboard
      setTimeout(() => {
        showDashboardTab('activities');
      }, autoTriggered ? 1100 : 300);
    } catch (err) {
      state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✓ پایان بازی و بازگشت به داشبورد';
      }
      showToast(err.message, 'error');
    }
  }

  function renderActivityRunner(activity, questions) {
    const runnerContent = document.getElementById('runner-content');
    const hasTimer = activity.time_limit && activity.time_limit > 0;
    state.currentQuestionIndex = 0;
    setRunnerSecurity(true);

    const audioHtml = activity.audio_url
      ? `
        <div class="audio-player-card">
          <div style="font-weight: 700; color: var(--primary);">🎧 فایل صوتی فعالیت (با دقت گوش دهید)</div>
          <audio controls controlsList="nodownload" preload="metadata" src="${esc(activity.audio_url)}">
            مرورگر شما از پخش صوت پشتیبانی نمی‌کند.
          </audio>
        </div>
      `
      : '';

    runnerContent.innerHTML = `
      <div class="runner-header">
        <div>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px;">
            <button id="runner-back-btn" class="btn btn-outline btn-sm" type="button">→ بازگشت</button>
            ${typeBadge(activity.type)}
            <span class="badge badge-gray">بارم کل: ${toFaNum(activity.max_score)}</span>
          </div>
          <h2 style="font-size: 1.2rem; font-weight: 800; margin-top: 6px;">${esc(activity.title)}</h2>
          ${activity.description ? `<p style="font-size: 0.86rem; color: var(--text-muted);">${esc(activity.description)}</p>` : ''}
        </div>
        <div style="display: flex; align-items: center; gap: 12px;">
          ${hasTimer ? `<div id="runner-timer" class="timer-box">⏱ ${formatTimerClock(activity.time_limit)}</div>` : '<span class="badge badge-green">⏱ زمان آزاد</span>'}
        </div>
      </div>

      <div class="card" style="margin-bottom: 18px; padding: 14px 18px;">
        <div style="display: flex; justify-content: space-between; font-size: 0.84rem; margin-bottom: 6px; flex-wrap: wrap; gap: 8px;">
          <span id="runner-step-label">سوال ۱ از ${toFaNum(questions.length)}</span>
          <strong id="runner-progress-text">پاسخ‌داده‌شده: ۰ از ${toFaNum(questions.length)}</strong>
        </div>
        <div class="progress">
          <div id="runner-progress-bar" class="progress-bar" style="width: 0%;"></div>
        </div>
        <div id="runner-stepper" class="q-stepper"></div>
      </div>

      ${audioHtml}

      <form id="activity-submit-form">
        <div id="runner-question-stage"></div>

        <div class="runner-nav-bar">
          <button id="prev-question-btn" class="btn btn-outline" type="button">→ سوال قبلی</button>
          <span id="runner-page-indicator" class="runner-page-indicator">صفحه ۱ از ${toFaNum(questions.length)}</span>
          <div style="display: flex; gap: 8px; align-items: center;">
            <button id="next-question-btn" class="btn btn-primary" type="button">سوال بعدی ←</button>
            <button id="submit-answers-btn" class="btn btn-success hidden" type="submit">✓ ثبت و ارسال نهایی پاسخ‌نامه</button>
          </div>
        </div>
      </form>
    `;

    // Bind back button
    document.getElementById('runner-back-btn').addEventListener('click', () => {
      if (
        Object.keys(state.answers).length > 0 &&
        !confirm('پاسخ‌های شما هنوز ارسال نشده‌اند. مطمئن هستید می‌خواهید خارج شوید؟')
      ) {
        return;
      }
      showDashboardTab('activities');
    });

    // Bind Prev / Next buttons
    document.getElementById('prev-question-btn').addEventListener('click', () => {
      if (state.currentQuestionIndex > 0) {
        state.currentQuestionIndex -= 1;
        renderCurrentQuestion(activity, questions);
      }
    });

    document.getElementById('next-question-btn').addEventListener('click', () => {
      if (state.currentQuestionIndex < questions.length - 1) {
        state.currentQuestionIndex += 1;
        renderCurrentQuestion(activity, questions);
      }
    });

    // Bind final submit
    document.getElementById('activity-submit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const answeredCount = Object.keys(state.answers).length;
      if (answeredCount < questions.length) {
        const unanswered = questions.length - answeredCount;
        if (
          !confirm(
            `شما به ${toFaNum(unanswered)} سوال پاسخ نداده‌اید. آیا مطمئن هستید می‌خواهید پاسخ‌نامه را ارسال کنید؟`
          )
        ) {
          return;
        }
      }
      submitCurrentActivity(false);
    });

    // Render first question
    renderCurrentQuestion(activity, questions);

    // Start countdown timer if needed
    if (hasTimer) {
      state.remainingSeconds = activity.time_limit;
      const timerEl = document.getElementById('runner-timer');
      state.timerInterval = setInterval(() => {
        state.remainingSeconds -= 1;
        if (timerEl) {
          timerEl.textContent = `⏱ ${formatTimerClock(state.remainingSeconds)}`;
          timerEl.classList.toggle('warn', state.remainingSeconds <= 60 && state.remainingSeconds > 20);
          timerEl.classList.toggle('danger', state.remainingSeconds <= 20);
        }
        if (state.remainingSeconds <= 0) {
          stopTimer();
          showToast('زمان فعالیت به پایان رسید! پاسخ‌نامه به‌صورت خودکار ارسال شد.', 'error');
          submitCurrentActivity(true);
        }
      }, 1000);
    }
  }

  function renderStepper(activity, questions) {
    const stepper = document.getElementById('runner-stepper');
    if (!stepper) return;

    stepper.innerHTML = questions
      .map((q, idx) => {
        const isCurrent = idx === state.currentQuestionIndex;
        const isAnswered = state.answers[q.id] !== undefined;
        return `<button type="button" class="q-step-dot ${isAnswered ? 'answered' : ''} ${isCurrent ? 'current' : ''}" data-idx="${idx}" title="سوال ${toFaNum(idx + 1)}">${toFaNum(idx + 1)}</button>`;
      })
      .join('');

    stepper.querySelectorAll('.q-step-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.currentQuestionIndex = Number(btn.dataset.idx);
        renderCurrentQuestion(activity, questions);
      });
    });
  }

  function renderCurrentQuestion(activity, questions) {
    const stage = document.getElementById('runner-question-stage');
    if (!stage || !questions || questions.length === 0) return;

    const idx = state.currentQuestionIndex;
    const q = questions[idx];
    const qNum = idx + 1;
    const total = questions.length;
    const qDir = detectTextDir(q.prompt, 'rtl');
    const isLtr = qDir === 'ltr';
    const saved = state.answers[q.id];

    let inputHtml = '';

    if (q.question_type === 'tf') {
      inputHtml = `
        <div class="options-list tf-grid">
          <label class="option-item is-${qDir} ${saved === true ? 'selected' : ''}" dir="${qDir}" data-qid="${q.id}" data-val="true">
            <input type="radio" name="q_${q.id}" value="true" ${saved === true ? 'checked' : ''} />
            <span>${isLtr ? '✅ True (درست)' : '✅ درست'}</span>
          </label>
          <label class="option-item is-${qDir} ${saved === false ? 'selected' : ''}" dir="${qDir}" data-qid="${q.id}" data-val="false">
            <input type="radio" name="q_${q.id}" value="false" ${saved === false ? 'checked' : ''} />
            <span>${isLtr ? '❌ False (غلط)' : '❌ غلط'}</span>
          </label>
        </div>
      `;
    } else if (q.question_type === 'mcq4') {
      inputHtml = `
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const optDir = detectTextDir(opt, qDir);
              const isSelected = saved === optIdx;
              return `
              <label class="option-item is-${optDir} ${isSelected ? 'selected' : ''}" dir="${optDir}" data-qid="${q.id}" data-val="${optIdx}">
                <input type="radio" name="q_${q.id}" value="${optIdx}" ${isSelected ? 'checked' : ''} />
                <span>${esc(opt)}</span>
              </label>
            `;
            })
            .join('')}
        </div>
      `;
    } else if (q.question_type === 'multi') {
      const savedArr = Array.isArray(saved) ? saved : [];
      inputHtml = `
        <div class="form-hint" style="margin-bottom: 10px;">${isLtr ? 'Select all correct options (چند گزینه قابل انتخاب است).' : 'می‌توانید چند گزینه را هم‌زمان انتخاب کنید.'}</div>
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const optDir = detectTextDir(opt, qDir);
              const letters = optDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
              const isSelected = savedArr.includes(optIdx);
              return `
              <label class="option-item is-${optDir} ${isSelected ? 'selected' : ''}" dir="${optDir}" data-qid="${q.id}" data-val="${optIdx}">
                <input type="checkbox" name="q_${q.id}" value="${optIdx}" ${isSelected ? 'checked' : ''} />
                <span class="badge badge-gray">${letters[optIdx] || optIdx + 1}</span>
                <span>${esc(opt)}</span>
              </label>
            `;
            })
            .join('')}
        </div>
      `;
    } else {
      inputHtml = `
        <input
          type="text"
          dir="${isLtr ? 'ltr' : 'auto'}"
          class="form-input short-answer-input is-${qDir}"
          data-qid="${q.id}"
          value="${esc(typeof saved === 'string' ? saved : '')}"
          placeholder="${isLtr ? 'Type your short answer here...' : 'پاسخ کوتاه خود را اینجا بنویسید...'}"
          autocomplete="off"
        />
      `;
    }

    const showQTypeBadge =
      activity.type === 'mixed' || activity.type === 'audio' || q.question_type !== activity.type;

    stage.innerHTML = `
      <div class="question-card is-${qDir}" dir="${qDir}" id="q-card-${q.id}">
        <div class="question-head">
          <div style="display: flex; align-items: flex-start; flex: 1;">
            <span class="question-num">${isLtr ? qNum : toFaNum(qNum)}</span>
            <div class="question-prompt">${esc(q.prompt)}</div>
          </div>
          <div style="display: flex; gap: 6px; flex-shrink: 0; align-items: center;" dir="rtl">
            ${showQTypeBadge ? typeBadge(q.question_type) : ''}
            <span class="badge badge-blue">${toFaNum(q.score)} نمره</span>
          </div>
        </div>
        ${inputHtml}
      </div>
    `;

    // Bind current question inputs
    if (q.question_type === 'tf') {
      stage.querySelectorAll(`input[name="q_${q.id}"]`).forEach((input) => {
        input.addEventListener('change', () => {
          state.answers[q.id] = input.value === 'true';
          updateOptionHighlight(q.id);
          updateProgress(total);
          renderStepper(activity, questions);
        });
      });
    } else if (q.question_type === 'mcq4') {
      stage.querySelectorAll(`input[name="q_${q.id}"]`).forEach((input) => {
        input.addEventListener('change', () => {
          state.answers[q.id] = Number(input.value);
          updateOptionHighlight(q.id);
          updateProgress(total);
          renderStepper(activity, questions);
        });
      });
    } else if (q.question_type === 'multi') {
      stage.querySelectorAll(`input[name="q_${q.id}"]`).forEach((input) => {
        input.addEventListener('change', () => {
          const checked = Array.from(stage.querySelectorAll(`input[name="q_${q.id}"]:checked`)).map(
            (el) => Number(el.value)
          );
          if (checked.length > 0) state.answers[q.id] = checked;
          else delete state.answers[q.id];
          updateOptionHighlight(q.id);
          updateProgress(total);
          renderStepper(activity, questions);
        });
      });
    } else {
      const textInput = stage.querySelector(`.short-answer-input[data-qid="${q.id}"]`);
      if (textInput) {
        textInput.addEventListener('input', () => {
          const val = textInput.value.trim();
          if (val) state.answers[q.id] = textInput.value;
          else delete state.answers[q.id];
          updateProgress(total);
          renderStepper(activity, questions);
        });
      }
    }

    // Update step labels & navigation button states
    const stepLabel = document.getElementById('runner-step-label');
    const pageInd = document.getElementById('runner-page-indicator');
    const prevBtn = document.getElementById('prev-question-btn');
    const nextBtn = document.getElementById('next-question-btn');
    const submitBtn = document.getElementById('submit-answers-btn');

    if (stepLabel) stepLabel.textContent = `سوال ${toFaNum(qNum)} از ${toFaNum(total)}`;
    if (pageInd) pageInd.textContent = `صفحه ${toFaNum(qNum)} از ${toFaNum(total)}`;
    if (prevBtn) prevBtn.disabled = idx === 0;

    const isLast = idx === total - 1;
    if (nextBtn) nextBtn.classList.toggle('hidden', isLast);
    if (submitBtn) submitBtn.classList.toggle('hidden', !isLast);

    updateProgress(total);
    renderStepper(activity, questions);
  }

  function updateOptionHighlight(qid) {
    document.querySelectorAll(`.option-item[data-qid="${qid}"]`).forEach((label) => {
      const input = label.querySelector('input');
      label.classList.toggle('selected', Boolean(input && input.checked));
    });
  }

  function updateProgress(total) {
    const count = Object.keys(state.answers).length;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const txt = document.getElementById('runner-progress-text');
    const bar = document.getElementById('runner-progress-bar');
    if (txt) txt.textContent = `پاسخ‌داده‌شده: ${toFaNum(count)} از ${toFaNum(total)}`;
    if (bar) bar.style.width = `${pct}%`;
  }

  async function submitCurrentActivity(autoTriggered) {
    if (state.isSubmitting || !state.activeActivity) return;
    state.isSubmitting = true;
    stopTimer();

    const btn = document.getElementById('submit-answers-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'در حال تصحیح و ثبت...';
    }

    try {
      const result = await FarnoAPI.submitActivity(state.activeActivity.id, state.answers);
      if (!autoTriggered) {
        showToast('پاسخ‌نامه با موفقیت ثبت و تصحیح شد!', 'success');
      }
      renderAttemptResult(state.activeActivity, state.activeQuestions, result);
    } catch (err) {
      state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '✓ ثبت و ارسال نهایی پاسخ‌نامه';
      }
      showToast(err.message, 'error');
    }
  }

  function formatAnswerDisplay(qType, options, val, qDir = 'rtl') {
    const isLtr = qDir === 'ltr';
    if (val === null || val === undefined || val === '') return isLtr ? 'No answer' : 'بی‌پاسخ';
    if (qType === 'tf') {
      if (val === true || val === 'true') return isLtr ? 'True (درست)' : 'درست';
      if (val === false || val === 'false') return isLtr ? 'False (غلط)' : 'غلط';
      return isLtr ? 'No answer' : 'بی‌پاسخ';
    }
    if (qType === 'mcq4') {
      const idx = Number(val);
      if (Array.isArray(options) && options[idx] !== undefined) {
        return String(options[idx]);
      }
      return isLtr ? String(val) : toFaNum(val);
    }
    if (qType === 'multi') {
      if (!Array.isArray(val) || val.length === 0) return isLtr ? 'No answer' : 'بی‌پاسخ';
      return val
        .map((idx) => {
          const i = Number(idx);
          if (Array.isArray(options) && options[i] !== undefined) {
            const optDir = detectTextDir(options[i], qDir);
            const letters = optDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
            return `${letters[i] || i + 1}) ${options[i]}`;
          }
          return isLtr ? String(i) : toFaNum(i);
        })
        .join(isLtr ? ', ' : ' ، ');
    }
    return String(val);
  }

  function renderAttemptResult(activity, _questions, result) {
    setRunnerSecurity(false);
    const runnerContent = document.getElementById('runner-content');
    const correctCount = result.correct_count !== undefined ? result.correct_count : 0;
    const totalCount = result.total_questions !== undefined ? result.total_questions : 0;
    const isExcellent = result.percentage >= 80;

    // Anti-cheat: show ONLY summary score & leaderboard points (never show questions or correct/wrong answers)
    runnerContent.innerHTML = `
      <div class="result-banner ${isExcellent ? 'excellent' : ''}">
        <div style="font-size: 0.92rem; opacity: 0.9;">نتیجه فعالیت «${esc(activity.title)}»</div>
        <div class="result-score-big">+${toFaNum(result.score)} <span style="font-size: 1.2rem; opacity: 0.85;">از ${toFaNum(result.max_score)} امتیاز</span></div>
        <div style="display: flex; justify-content: center; gap: 16px; flex-wrap: wrap; font-size: 0.92rem;">
          <span>درصد این تلاش: <strong>${toFaNum(result.percentage)}٪</strong></span>
          <span>•</span>
          <span>تعداد پاسخ صحیح: <strong>${toFaNum(correctCount)} از ${toFaNum(totalCount)}</strong></span>
        </div>
        <p style="margin-top: 12px; font-size: 0.86rem; opacity: 0.92;">
          🏆 امتیاز این تلاش به مجموع امتیازات شما اضافه شد! می‌توانید دوباره شرکت کنید و در لیدربورد بالاتر بروید.
        </p>
        <div style="margin-top: 20px; display: flex; justify-content: center; gap: 10px; flex-wrap: wrap;">
          <button id="res-retry-activity" class="btn btn-outline" style="background: #fef3c7; color: #92400e; border-color: transparent;" type="button">🔄 تلاش مجدد و کسب امتیاز</button>
          <button id="res-back-activities" class="btn btn-outline" style="background: #fff; border-color: transparent;" type="button">بازگشت به فعالیت‌ها</button>
          <button id="res-go-lb" class="btn btn-outline" style="background: rgba(255,255,255,0.16); color: #fff; border-color: rgba(255,255,255,0.35);" type="button">🏆 مشاهده لیدربورد</button>
          <button id="res-go-report" class="btn btn-outline" style="background: rgba(255,255,255,0.16); color: #fff; border-color: rgba(255,255,255,0.35);" type="button">📊 مشاهده کارنامه</button>
        </div>
      </div>
    `;

    document.getElementById('res-retry-activity').addEventListener('click', () => openActivity(activity.id));
    document.getElementById('res-back-activities').addEventListener('click', () => showDashboardTab('activities'));
    document.getElementById('res-go-report').addEventListener('click', () => showDashboardTab('report'));
    document.getElementById('res-go-lb').addEventListener('click', () => showDashboardTab('leaderboard'));
  }

  // ===== Tab 2: Report Card =====
  async function loadReport() {
    const statsEl = document.getElementById('report-stats');
    const tableWrap = document.getElementById('report-table-wrap');
    statsEl.innerHTML = '';
    tableWrap.innerHTML = '<div class="empty-state">در حال دریافت کارنامه...</div>';

    try {
      const data = await FarnoAPI.getReport();
      const s = data.summary;

      statsEl.innerHTML = `
        <div class="stat-card">
          <div class="stat-icon blue">⭐</div>
          <div>
            <div class="stat-value">${toFaNum(s.total_score)} <span style="font-size: 0.9rem; color: var(--text-muted);">/ ${toFaNum(s.total_max_score)}</span></div>
            <div class="stat-label">مجموع نمرات</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon green">📈</div>
          <div>
            <div class="stat-value">${toFaNum(s.overall_percentage)}٪</div>
            <div class="stat-label">درصد کل عملکرد</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon amber">🎒</div>
          <div>
            <div class="stat-value">${s.class_rank ? `${toFaNum(s.class_rank)} از ${toFaNum(s.class_total)}` : '—'}</div>
            <div class="stat-label">رتبه در کلاس (${esc(data.student.class_name || '')})</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon purple">🏫</div>
          <div>
            <div class="stat-value">${s.school_rank ? `${toFaNum(s.school_rank)} از ${toFaNum(s.school_total)}` : '—'}</div>
            <div class="stat-label">رتبه در کل مدرسه</div>
          </div>
        </div>
      `;

      if (!data.items || data.items.length === 0) {
        tableWrap.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">📄</div>
            <h3>هنوز فعالیتی انجام نداده‌اید</h3>
            <p>پس از شرکت در اولین فعالیت آموزشی، کارنامه شما در اینجا نمایش داده می‌شود.</p>
          </div>
        `;
        return;
      }

      tableWrap.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>عنوان فعالیت</th>
                <th>نوع</th>
                <th>بهترین نمره</th>
                <th>تعداد تلاش</th>
                <th>درصد</th>
                <th>آخرین ارسال</th>
                <th>عملیات</th>
              </tr>
            </thead>
            <tbody>
              ${data.items
                .map(
                  (item) => `
                  <tr>
                    <td><strong>${esc(item.title)}</strong></td>
                    <td>${typeBadge(item.type)}</td>
                    <td><strong>${toFaNum(item.score)}</strong> از ${toFaNum(item.max_score)}</td>
                    <td>
                      <span class="badge ${item.attempts_to_best === 1 ? 'badge-green' : 'badge-amber'}">
                        ${item.attempts_to_best === 1 ? '⚡ بار اول' : `${toFaNum(item.attempts_to_best || item.attempts_count || 1)} تلاش`}
                      </span>
                    </td>
                    <td style="min-width: 140px;">
                      <div style="display: flex; align-items: center; gap: 8px;">
                        <div class="progress" style="flex: 1;">
                          <div class="progress-bar ${item.percentage >= 70 ? 'green' : ''}" style="width: ${Math.min(100, item.percentage)}%;"></div>
                        </div>
                        <span style="font-weight: 700; min-width: 44px;">${toFaNum(item.percentage)}٪</span>
                      </div>
                    </td>
                    <td>${formatDate(item.submitted_at)}</td>
                    <td>
                      <button class="btn btn-outline btn-sm review-act-btn" data-id="${item.activity_id}" type="button">شرکت مجدد</button>
                    </td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      tableWrap.querySelectorAll('.review-act-btn').forEach((btn) => {
        btn.addEventListener('click', () => openActivity(Number(btn.dataset.id)));
      });
    } catch (err) {
      tableWrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  // ===== Tab 3: Leaderboard =====
  async function loadLeaderboard() {
    const podiumEl = document.getElementById('lb-podium');
    const tableWrap = document.getElementById('lb-table-wrap');
    const heading = document.getElementById('lb-heading');

    const className = state.lbScope === 'class' ? state.user.class_name : null;
    heading.textContent = className
      ? `رتبه‌بندی کلاس ${className}`
      : 'رتبه‌بندی کل مدرسه';

    podiumEl.innerHTML = '';
    tableWrap.innerHTML = '<div class="empty-state">در حال محاسبه رتبه‌بندی...</div>';

    try {
      const data = await FarnoAPI.getLeaderboard(className, state.lbSort);
      const entries = data.entries || [];

      if (entries.length === 0) {
        tableWrap.innerHTML = '<div class="empty-state">دانش‌آموزی برای نمایش یافت نشد.</div>';
        return;
      }

      const top3 = entries.slice(0, 3);
      const medalIcons = { 1: '🥇', 2: '🥈', 3: '🥉' };
      const medalLabels = { 1: 'رتبه اول (طلا)', 2: 'رتبه دوم (نقره)', 3: 'رتبه سوم (برنز)' };

      podiumEl.innerHTML = top3
        .map(
          (e) => `
          <div class="podium-card rank-${e.rank}">
            <div class="podium-medal">${e.total_score > 0 ? medalIcons[e.rank] : '🏅'}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">${medalLabels[e.rank]}</div>
            <div class="podium-name">${esc(e.fullname)}</div>
            <div style="font-size: 0.8rem; color: var(--text-muted);">${esc(e.class_name || '')}</div>
            <div class="podium-score">${toFaNum(e.total_score)} <span style="font-size: 0.82rem; color: var(--text-muted);">امتیاز (${toFaNum(e.percentage)}٪)</span></div>
            <div class="podium-attempts-chip">
              ${
                e.completed_count > 0
                  ? e.attempts_to_best === e.completed_count
                    ? `⚡ ${toFaNum(e.attempts_to_best)} تلاش (بار اول)`
                    : `🎯 ${toFaNum(e.attempts_to_best)} تلاش تا بهترین نمره`
                  : 'بدون تلاش'
              }
            </div>
          </div>
        `
        )
        .join('');

      tableWrap.innerHTML = `
        <div class="alert alert-info" style="margin-bottom: 14px; font-size: 0.83rem;">
          ⚖️ <strong>قانون رتبه‌بندی عادلانه:</strong> در صورت برابری امتیاز، دانش‌آموزی که در <strong>تعداد تلاش کمتر</strong> به آن امتیاز رسیده باشد رتبه بالاتری کسب می‌کند.
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>رتبه</th>
                <th>دانش‌آموز</th>
                <th>کلاس</th>
                <th>فعالیت‌ها</th>
                <th>تلاش تا بهترین نمره</th>
                <th>مجموع نمره</th>
                <th>درصد کل</th>
              </tr>
            </thead>
            <tbody>
              ${entries
                .map((e) => {
                  const isMe = e.user_id === state.user.id;
                  const rankDisplay =
                    e.medal === 'gold'
                      ? '🥇 ۱'
                      : e.medal === 'silver'
                      ? '🥈 ۲'
                      : e.medal === 'bronze'
                      ? '🥉 ۳'
                      : toFaNum(e.rank);
                  const efficient = e.completed_count > 0 && e.attempts_to_best === e.completed_count;
                  return `
                    <tr class="${isMe ? 'highlight-row' : ''}">
                      <td><strong>${rankDisplay}</strong></td>
                      <td>
                        ${esc(e.fullname)}
                        ${isMe ? '<span class="badge badge-blue" style="margin-right: 6px;">شما</span>' : ''}
                      </td>
                      <td>${esc(e.class_name || '—')}</td>
                      <td>${toFaNum(e.completed_count)}</td>
                      <td>
                        ${
                          e.completed_count > 0
                            ? `<span class="badge ${efficient ? 'badge-green' : 'badge-amber'}">${efficient ? '⚡ ' : ''}${toFaNum(e.attempts_to_best)} تلاش</span>`
                            : '—'
                        }
                      </td>
                      <td><strong>${toFaNum(e.total_score)}</strong> <span style="color: var(--text-muted); font-size: 0.8rem;">از ${toFaNum(e.total_max_score)}</span></td>
                      <td><span class="badge ${e.percentage >= 75 ? 'badge-green' : 'badge-gray'}">${toFaNum(e.percentage)}٪</span></td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      tableWrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  // ===== Tab 4: Profile =====
  function renderProfile() {
    const u = state.user;
    const mustSet = Boolean(u && u.must_set_password);

    document.getElementById('profile-content').innerHTML = `
      <div style="display: grid; gap: 14px;">
        <div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
          <span style="color: var(--text-muted);">نام و نام خانوادگی</span>
          <strong>${esc(u.fullname)}</strong>
        </div>
        <div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
          <span style="color: var(--text-muted);">کد دانش‌آموزی / نام کاربری</span>
          <strong dir="ltr">${esc(u.student_code || u.username)}</strong>
        </div>
        ${
          u.father_name
            ? `<div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
                <span style="color: var(--text-muted);">نام پدر</span>
                <strong>${esc(u.father_name)}</strong>
              </div>`
            : ''
        }
        ${
          u.mobile
            ? `<div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
                <span style="color: var(--text-muted);">شماره موبایل</span>
                <strong dir="ltr">${esc(u.mobile)}</strong>
              </div>`
            : ''
        }
        <div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border);">
          <span style="color: var(--text-muted);">کلاس</span>
          <span class="badge badge-blue">${esc(u.class_name || '—')}</span>
        </div>
        <div style="display: flex; justify-content: space-between; padding: 10px 0;">
          <span style="color: var(--text-muted);">تاریخ عضویت</span>
          <strong>${formatDate(u.created_at)}</strong>
        </div>
      </div>
    `;

    const titleEl = document.getElementById('profile-pass-title');
    const currGroup = document.getElementById('stu-curr-pass-group');
    const currInput = document.getElementById('stu-curr-pass');
    const submitBtn = document.getElementById('stu-pass-submit-btn');

    if (titleEl) {
      titleEl.textContent = mustSet
        ? '🔐 انتخاب رمز عبور شخصی (الزامی برای اولین ورود)'
        : '🔑 تغییر رمز عبور';
    }
    if (currGroup) currGroup.classList.toggle('hidden', mustSet);
    if (currInput) currInput.required = !mustSet;
    if (submitBtn) {
      submitBtn.textContent = mustSet ? 'ذخیره رمز عبور و شروع فعالیت' : 'ثبت رمز عبور جدید';
    }
  }

  // ===== Event Bindings & Init =====
  function bindEvents() {
    document.getElementById('tab-login-btn').addEventListener('click', () => switchAuthTab('login'));
    document.getElementById('tab-invite-btn').addEventListener('click', () => switchAuthTab('invite'));
    const regTabBtn = document.getElementById('tab-teacher-register-btn');
    if (regTabBtn) regTabBtn.addEventListener('click', () => switchAuthTab('register'));
    const playTabBtn = document.getElementById('tab-play-code-btn');
    if (playTabBtn) playTabBtn.addEventListener('click', () => switchAuthTab('play'));

    const forgotBtn = document.getElementById('forgot-help-btn');
    if (forgotBtn) {
      forgotBtn.addEventListener('click', () => {
        document.getElementById('forgot-help-box').classList.toggle('hidden');
      });
    }

    const changePassForm = document.getElementById('student-change-pass-form');
    if (changePassForm) {
      changePassForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const mustSet = Boolean(state.user && state.user.must_set_password);
        const curr = document.getElementById('stu-curr-pass').value;
        const next = document.getElementById('stu-new-pass').value;
        const confirmVal = document.getElementById('stu-confirm-pass').value;
        if (next !== confirmVal) {
          showToast('رمز عبور جدید و تکرار آن یکسان نیستند.', 'error');
          return;
        }
        try {
          const res = await FarnoAPI.changePassword(mustSet ? '' : curr, next);
          if (res.user) {
            state.user = res.user;
          } else if (state.user) {
            state.user.must_set_password = false;
          }
          const mustSetBanner = document.getElementById('must-set-pass-banner');
          if (mustSetBanner) mustSetBanner.classList.add('hidden');
          showToast(res.message || 'رمز عبور با موفقیت ثبت شد.', 'success');
          changePassForm.reset();
          if (mustSet) {
            showDashboardTab('activities');
          } else {
            renderProfile();
          }
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      const btn = document.getElementById('login-submit-btn');
      btn.disabled = true;
      try {
        const res = await FarnoAPI.login({
          username: document.getElementById('login-username').value.trim(),
          password: document.getElementById('login-password').value,
        });
        FarnoAPI.setToken(res.token);
        showToast(`خوش آمدید، ${res.user.fullname}!`, 'success');
        onAuthenticated(res.user);
      } catch (err) {
        showAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    const teacherRegForm = document.getElementById('teacher-register-form');
    if (teacherRegForm) {
      teacherRegForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showAuthError('');
        const btn = document.getElementById('teacher-register-submit-btn');
        btn.disabled = true;
        try {
          const res = await FarnoAPI.registerTeacher({
            fullname: document.getElementById('reg-fullname').value.trim(),
            subject: document.getElementById('reg-subject').value.trim(),
            username: document.getElementById('reg-username').value.trim(),
            password: document.getElementById('reg-password').value,
          });
          FarnoAPI.setToken(res.token);
          showToast(res.message || 'حساب معلم با موفقیت ساخته شد!', 'success');
          onAuthenticated(res.user);
        } catch (err) {
          showAuthError(err.message);
        } finally {
          btn.disabled = false;
        }
      });
    }

    const playCodeForm = document.getElementById('play-code-form');
    if (playCodeForm) {
      playCodeForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const code = document.getElementById('quick-play-code').value.trim().toUpperCase();
        if (!code) return;
        window.location.href = `/play/${encodeURIComponent(code)}`;
      });
    }

    document.getElementById('invite-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthError('');
      const btn = document.getElementById('invite-submit-btn');
      btn.disabled = true;
      try {
        const res = await FarnoAPI.joinByInvite({
          invite_token: state.inviteToken || undefined,
          invite_code: document.getElementById('invite-code').value.trim(),
          student_code: document.getElementById('invite-student-code').value.trim(),
        });
        FarnoAPI.setToken(res.token);
        showToast(res.message || 'با موفقیت به کلاس ملحق شدید!', 'success');
        onAuthenticated(res.user);
      } catch (err) {
        showAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('topbar-logout-btn').addEventListener('click', logout);
    document.getElementById('profile-logout-btn').addEventListener('click', logout);

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => showDashboardTab(btn.dataset.tab));
    });

    document.querySelectorAll('#activity-filter-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activityFilter = btn.dataset.filter;
        document
          .querySelectorAll('#activity-filter-pills .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
        renderActivities();
      });
    });

    document.getElementById('activity-search').addEventListener('input', (e) => {
      state.activitySearch = e.target.value;
      renderActivities();
    });

    document.querySelectorAll('#lb-scope-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lbScope = btn.dataset.scope;
        document
          .querySelectorAll('#lb-scope-pills .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
        loadLeaderboard();
      });
    });

    document.querySelectorAll('#lb-sort-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lbSort = btn.dataset.sort;
        document
          .querySelectorAll('#lb-sort-pills .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
        loadLeaderboard();
      });
    });
    // Listen for Farno Game Bridge messages from preset game iframes
    window.addEventListener('message', (e) => {
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'FARNO_SECURITY_ALERT') {
        showPrivacyShield('اسکرین‌شات و کپی از صفحه بازی مجاز نیست.');
        return;
      }
      if (
        (msg.type === 'FARNO_GAME_PROGRESS' || msg.type === 'FARNO_GAME_FINISHED') &&
        state.activeActivity &&
        msg.activityId === state.activeActivity.id
      ) {
        state.gameProgress = {
          answeredCount: Number(msg.answeredCount) || 0,
          correctCount: Number(msg.correctCount) || 0,
          totalQuestions: Number(msg.totalQuestions) || state.activeQuestions.length,
          earnedScore: Number(msg.earnedScore) || 0,
          answers: msg.answers || {},
          gameSummary: msg.gameSummary || state.gameProgress.gameSummary || null,
          completed: Boolean(msg.completed),
        };
        const badge = document.getElementById('game-live-progress');
        if (badge && !state.gameSavedResult) {
          badge.textContent = `پاسخ ثبت‌شده: ${toFaNum(state.gameProgress.answeredCount)} از ${toFaNum(state.gameProgress.totalQuestions)} (امتیاز: ${toFaNum(state.gameProgress.earnedScore)})`;
        }
        if (msg.type === 'FARNO_GAME_FINISHED' && !state.gamePracticeMode && !state.gameSavedResult) {
          submitCurrentGameActivity(true);
        }
      }
    });
  }

  async function init() {
    bindEvents();
    initContentProtection();

    const urlInviteToken = extractInviteTokenFromUrl();
    if (urlInviteToken) {
      switchAuthTab('invite');
      await loadInviteContext(urlInviteToken);
      return;
    }

    const token = FarnoAPI.getToken();
    if (token) {
      try {
        const { user } = await FarnoAPI.me();
        onAuthenticated(user);
        return;
      } catch {
        FarnoAPI.setToken(null);
      }
    }
  }

  init();
})();
