/**
 * Admin Panel Application — Farno Educational System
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

  const JSON_SAMPLES = {
    mixed: {
      title: 'آزمون جامع (ترکیبی از همه نوع سوال)',
      description: 'شامل سوالات ۴ گزینه‌ای، درست/غلط، چندگزینه‌ای و تشریحی کوتاه',
      type: 'mixed',
      class_names: ['هفتم ۱', 'هفتم ۲'],
      time_limit: 600,
      audio_url: null,
      questions: [
        {
          type: 'mcq4',
          prompt: 'Choose the correct answer: She ___ to school every day.',
          options: ['go', 'goes', 'going', 'went'],
          correct: 1,
          score: 2,
        },
        {
          type: 'tf',
          prompt: 'زمین به دور خورشید می‌چرخد.',
          correct: true,
          score: 1,
        },
        {
          type: 'multi',
          prompt: 'کدام اعداد زیر اول هستند؟',
          options: ['۲', '۴', '۵', '۹', '۱۱'],
          correct: [0, 2, 4],
          score: 3,
        },
        {
          type: 'short',
          prompt: 'پایتخت فرانسه را بنویسید.',
          correct: 'پاریس',
          score: 2,
        },
      ],
    },
    game: {
      title: 'مسابقه فضایی علوم (در قالب بازی)',
      description: 'پاسخ درست به هر سوال باعث شلیک موفق در بازی می‌شود!',
      type: 'mixed',
      game_template: 'space_war',
      class_names: ['هفتم ۱', 'هفتم ۲'],
      time_limit: 0,
      questions: [
        {
          type: 'mcq4',
          prompt: 'کدام سیاره به عنوان سیاره سرخ شناخته می‌شود؟',
          options: ['زهره', 'مریخ', 'مشتری', 'زحل'],
          correct: 1,
          score: 2,
        },
        {
          type: 'mcq4',
          prompt: 'Choose the correct verb: They ___ football on Fridays.',
          options: ['plays', 'play', 'playing', 'played'],
          correct: 1,
          score: 2,
        },
        {
          type: 'tf',
          prompt: 'خورشید یک ستاره است.',
          correct: true,
          score: 1,
        },
      ],
    },
    mcq4: {
      title: 'آزمون ریاضی فصل ۱',
      description: 'سوالات فصل اول — پایه هفتم',
      type: 'mcq4',
      class_names: ['هفتم ۱', 'هفتم ۲'],
      time_limit: 600,
      audio_url: null,
      questions: [
        {
          prompt: 'حاصل ۲ + ۳ × ۴ چند است؟',
          options: ['۲۰', '۱۴', '۱۰', '۹'],
          correct: 1,
          score: 2,
        },
        {
          prompt: 'کوچک‌ترین عدد اول دو رقمی کدام است؟',
          options: ['۱۰', '۱۱', '۱۳', '۱۷'],
          correct: 1,
          score: 2,
        },
      ],
    },
    tf: {
      title: 'آزمون علوم — درست یا غلط',
      description: 'مفاهیم پایه منظومه شمسی',
      type: 'tf',
      class_name: null,
      time_limit: 300,
      questions: [
        { prompt: 'زمین به دور خورشید می‌چرخد.', correct: true, score: 1 },
        { prompt: 'خورشید یک سیاره است.', correct: false, score: 1 },
      ],
    },
    multi: {
      title: 'آزمون اعداد اول (چندگزینه‌ای)',
      description: 'تمام گزینه‌های صحیح را انتخاب کنید.',
      type: 'multi',
      class_name: 'هفتم ۱',
      time_limit: 420,
      questions: [
        {
          prompt: 'کدام اعداد زیر اول هستند؟',
          options: ['۲', '۴', '۵', '۹', '۱۱'],
          correct: [0, 2, 4],
          score: 3,
        },
      ],
    },
    short: {
      title: 'تمرین جغرافیا (تشریحی کوتاه)',
      description: 'پاسخ هر سوال را در یک یا دو کلمه بنویسید.',
      type: 'short',
      class_name: null,
      time_limit: 0,
      questions: [
        { prompt: 'پایتخت فرانسه را بنویسید.', correct: 'پاریس', score: 1 },
        { prompt: 'بلندترین قله ایران چیست؟', correct: 'دماوند', score: 2 },
      ],
    },
    audio: {
      title: 'آزمون شنیداری زبان انگلیسی — درس ۱',
      description: 'فایل صوتی را گوش کنید و به سوالات زیر پاسخ دهید.',
      type: 'audio',
      class_name: 'هشتم ۱',
      time_limit: 480,
      audio_url: '/uploads/sample.mp3',
      questions: [
        {
          prompt: 'گوینده در فایل صوتی در چه ساعتی بیدار می‌شود؟',
          options: ['ساعت ۶', 'ساعت ۷', 'ساعت ۸', 'ساعت ۹'],
          correct: 1,
          score: 2,
        },
        {
          prompt: 'گوینده با اتوبوس به مدرسه می‌رود.',
          correct: true,
          score: 1,
        },
      ],
    },
    batch: {
      activities: [
        {
          title: 'کوئیز سریع ادبیات',
          description: 'درست یا غلط',
          type: 'tf',
          class_name: null,
          time_limit: 180,
          questions: [
            { prompt: 'فردوسی سراینده شاهنامه است.', correct: true, score: 1 },
            { prompt: 'حافظ در شهر نیشابور متولد شد.', correct: false, score: 1 },
          ],
        },
        {
          title: 'کوئیز سریع ریاضی',
          description: 'سوالات ۴ گزینه‌ای',
          type: 'mcq4',
          class_name: 'هفتم ۱',
          time_limit: 300,
          questions: [
            {
              prompt: 'مجموع زوایای داخلی مثلث چند درجه است؟',
              options: ['۹۰', '۱۸۰', '۲۷۰', '۳۶۰'],
              correct: 1,
              score: 2,
            },
          ],
        },
      ],
    },
  };

  const state = {
    user: null,
    games: [],
    classes: [],
    adminClasses: [],
    selectedClass: null,
    selectedClassStudents: [],
    activities: [],
    students: [],
    currentAttemptsData: null,
    validatedJsonPayload: null,
    manualQuestions: [],
    testSession: null,
    teachers: [],
    resetPasswordRole: 'student',
    shareModalActivity: null,
  };

  function isAdmin() {
    return state.user && state.user.role === 'admin';
  }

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
      return new Intl.DateTimeFormat('fa-IR', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(normalized));
    } catch {
      return dateStr;
    }
  }

  function typeBadge(type) {
    const info = TYPE_LABELS[type] || { label: type, badge: 'badge-gray' };
    return `<span class="badge ${info.badge}">${esc(info.label)}</span>`;
  }

  function showToast(msg, type = '') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function gameBadge(gameId) {
    if (!gameId) return '';
    const g = state.games.find((x) => x.id === gameId);
    const label = g ? `${g.icon} ${g.title}` : `🎮 ${gameId}`;
    return `<span class="badge badge-purple" title="قالب بازی">${esc(label)}</span>`;
  }

  function populateGameSelects() {
    const ids = ['m-game', 'edit-game'];
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value;
      el.innerHTML =
        '<option value="">📝 حالت استاندارد آزمون (بدون بازی)</option>' +
        state.games
          .map((g) => `<option value="${esc(g.id)}">${esc(g.icon)} ${esc(g.title)} (${esc(g.id)})</option>`)
          .join('');
      if (state.games.some((g) => g.id === prev)) {
        el.value = prev;
      }
    });

    const hintEl = document.getElementById('json-games-hint');
    if (hintEl && state.games.length > 0) {
      hintEl.innerHTML =
        'بازی‌های موجود برای <code>game_template</code>: ' +
        state.games.map((g) => `<code>${esc(g.id)}</code>`).join('، ');
    }
  }

  async function loadGames() {
    try {
      const { games } = await AdminAPI.getGames();
      state.games = games || [];
      populateGameSelects();
    } catch {
      // ignore
    }
  }

  function openGamePreview(activityId) {
    const act = state.activities.find((a) => a.id === activityId);
    const modal = document.getElementById('game-preview-modal');
    const titleEl = document.getElementById('game-preview-title');
    const iframe = document.getElementById('game-preview-iframe');
    const token = AdminAPI.getToken();
    if (!modal || !iframe) return;
    titleEl.textContent = `🎮 پیش‌نمایش بازی: ${act ? act.title : ''}`;
    iframe.src = `/api/activities/${activityId}/game?token=${encodeURIComponent(token || '')}`;
    modal.classList.remove('hidden');
  }

  function closeGamePreview() {
    const modal = document.getElementById('game-preview-modal');
    const iframe = document.getElementById('game-preview-iframe');
    if (iframe) iframe.src = 'about:blank';
    if (modal) modal.classList.add('hidden');
  }

  function renderClassBadges(classNames, fallbackClassName = null) {
    const list =
      Array.isArray(classNames) && classNames.length > 0
        ? classNames
        : fallbackClassName
        ? [fallbackClassName]
        : [];
    if (list.length === 0) {
      return '<span class="badge badge-blue">همه کلاس‌ها</span>';
    }
    return `<div class="badge-list">${list
      .map((c) => `<span class="badge badge-gray">${esc(c)}</span>`)
      .join('')}</div>`;
  }

  function renderMultiClassPicker(containerId, selectedClasses = []) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const selectedSet = new Set(Array.isArray(selectedClasses) ? selectedClasses : []);
    // Include any already-selected class even if not yet in state.classes
    const allOptions = [...new Set([...state.classes, ...selectedSet])];
    const isAll = selectedSet.size === 0;

    container.innerHTML =
      `
      <label class="class-chip all-chip ${isAll ? 'selected' : ''}">
        <input type="checkbox" value="__ALL__" ${isAll ? 'checked' : ''} />
        <span>🌐 همه کلاس‌ها</span>
      </label>
    ` +
      allOptions
        .map(
          (c) => `
        <label class="class-chip ${selectedSet.has(c) ? 'selected' : ''}">
          <input type="checkbox" value="${esc(c)}" ${selectedSet.has(c) ? 'checked' : ''} />
          <span>${esc(c)}</span>
        </label>
      `
        )
        .join('');

    const allInput = container.querySelector('input[value="__ALL__"]');
    const classInputs = Array.from(container.querySelectorAll('input:not([value="__ALL__"])'));

    const syncStyles = () => {
      container.querySelectorAll('.class-chip').forEach((chip) => {
        const inp = chip.querySelector('input');
        chip.classList.toggle('selected', Boolean(inp && inp.checked));
      });
    };

    allInput.addEventListener('change', () => {
      if (allInput.checked) {
        classInputs.forEach((inp) => {
          inp.checked = false;
        });
      } else if (!classInputs.some((inp) => inp.checked)) {
        // Keep "All" selected if no specific class is chosen
        allInput.checked = true;
      }
      syncStyles();
    });

    classInputs.forEach((inp) => {
      inp.addEventListener('change', () => {
        const anyChecked = classInputs.some((el) => el.checked);
        allInput.checked = !anyChecked;
        syncStyles();
      });
    });
  }

  function getSelectedClassesFromPicker(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return [];
    const allInput = container.querySelector('input[value="__ALL__"]');
    if (allInput && allInput.checked) return [];
    return Array.from(container.querySelectorAll('input:not([value="__ALL__"]):checked')).map(
      (inp) => inp.value
    );
  }

  function populateClassSelects() {
    const targets = [
      { id: 'admin-lb-class', allLabel: 'کل مدرسه' },
      { id: 'students-class-filter', allLabel: 'همه کلاس‌ها' },
    ];
    targets.forEach(({ id, allLabel }) => {
      const el = document.getElementById(id);
      if (!el) return;
      const current = el.value;
      el.innerHTML =
        `<option value="">${allLabel}</option>` +
        state.classes.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      if (state.classes.includes(current)) {
        el.value = current;
      }
    });

    // Keep manual create multi-class picker updated while preserving current selection
    const currentManualSelection = getSelectedClassesFromPicker('m-classes-picker');
    renderMultiClassPicker('m-classes-picker', currentManualSelection);
  }

  async function refreshClasses() {
    const { classes } = await AdminAPI.getClasses();
    state.classes = classes || [];
    populateClassSelects();
  }

  // ===== Section Navigation =====
  function switchSection(section) {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === section);
    });
    document.querySelectorAll('.admin-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `sec-${section}`);
    });

    if (section === 'dashboard') loadDashboard();
    else if (section === 'teachers') {
      if (isAdmin()) loadTeachers();
    } else if (section === 'classes') {
      if (isAdmin()) loadAdminClasses();
    } else if (section === 'activities') loadAdminActivities();
    else if (section === 'create') {
      refreshClasses();
      if (state.manualQuestions.length === 0) {
        addDefaultManualQuestion();
      }
    } else if (section === 'students') loadStudents();
    else if (section === 'attempts') loadAttemptsActivityList();
  }

  // ===== SECTION 1.2: MANAGE TEACHERS (ADMIN ONLY) =====
  async function loadTeachers() {
    const wrap = document.getElementById('admin-teachers-table');
    if (!wrap) return;
    wrap.innerHTML = '<div class="empty-state">در حال بارگذاری لیست دبیران...</div>';
    try {
      const { teachers } = await AdminAPI.getTeachers();
      state.teachers = teachers || [];
      renderTeachers();
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function renderTeachers() {
    const wrap = document.getElementById('admin-teachers-table');
    if (!wrap) return;
    if (state.teachers.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">👨‍🏫</div>
          <h3>هنوز دبیری تعریف نشده است</h3>
          <p>از فرم بالا می‌توانید برای هر دبیر نام کاربری و رمز عبور تعریف کنید.</p>
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>نام و نام خانوادگی دبیر</th>
              <th>نام کاربری</th>
              <th>فعالیت‌های طراحی‌شده</th>
              <th>تاریخ ایجاد</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${state.teachers
              .map(
                (t) => `
              <tr>
                <td><strong>${esc(t.fullname)}</strong></td>
                <td dir="ltr" style="text-align: right;"><code>${esc(t.username)}</code></td>
                <td><span class="badge badge-blue">${toFaNum(t.activity_count)} فعالیت</span></td>
                <td>${formatDate(t.created_at)}</td>
                <td>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button class="btn btn-outline btn-sm reset-teacher-pass-btn" data-id="${t.id}" data-name="${esc(t.fullname)}" data-username="${esc(t.username)}" type="button">🔑 تغییر رمز</button>
                    <button class="btn btn-danger btn-sm del-teacher-btn" data-id="${t.id}" data-name="${esc(t.fullname)}" type="button">حذف</button>
                  </div>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll('.reset-teacher-pass-btn').forEach((btn) => {
      btn.addEventListener('click', () =>
        openResetPasswordModal(Number(btn.dataset.id), btn.dataset.name, btn.dataset.username, 'teacher')
      );
    });

    wrap.querySelectorAll('.del-teacher-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const name = btn.dataset.name;
        if (!confirm(`آیا از حذف حساب دبیر «${name}» مطمئن هستید؟ فعالیت‌هایی که طراحی کرده همچنان در سامانه باقی می‌مانند.`)) {
          return;
        }
        try {
          const res = await AdminAPI.deleteTeacher(id);
          showToast(res.message || 'حساب دبیر حذف شد.', 'success');
          loadTeachers();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  // ===== SECTION 1.5: MANAGE CLASSES =====
  async function loadAdminClasses() {
    const wrap = document.getElementById('admin-classes-table');
    wrap.innerHTML = '<div class="empty-state">در حال بارگذاری لیست کلاس‌ها...</div>';
    try {
      const { classes } = await AdminAPI.getAdminClasses();
      state.adminClasses = classes || [];
      state.classes = state.adminClasses.map((c) => c.name);
      populateClassSelects();
      renderAdminClasses();

      // If a class was selected, keep its student panel in sync
      if (state.selectedClass) {
        const stillExists = state.adminClasses.find((c) => c.id === state.selectedClass.id);
        if (stillExists) {
          loadClassStudents(stillExists.id);
        } else {
          closeClassStudentsPanel();
        }
      }
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function studentStatusBadge(u) {
    if (u.is_activated && !u.must_set_password) {
      return '<span class="badge badge-green">✓ فعال</span>';
    }
    if (u.is_activated && u.must_set_password) {
      return '<span class="badge badge-blue">در انتظار رمز</span>';
    }
    return '<span class="badge badge-amber">در انتظار الحاق</span>';
  }

  async function copyToClipboard(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg, 'success');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(successMsg, 'success');
      } catch {
        showToast('امکان کپی خودکار نبود؛ لطفاً دستی کپی کنید.', 'error');
      } finally {
        ta.remove();
      }
    }
  }

  function buildClassInviteUrl(inviteToken) {
    return `${window.location.origin}/join/${encodeURIComponent(inviteToken || '')}`;
  }

  function buildActivityPlayUrl(shareCode) {
    return `${window.location.origin}/play/${encodeURIComponent(shareCode || '')}`;
  }

  function openShareLinkModal(act) {
    if (!act || !act.share_code) {
      showToast('کد اشتراک‌گذاری برای این بازی یافت نشد.', 'error');
      return;
    }
    state.shareModalActivity = act;
    const url = buildActivityPlayUrl(act.share_code);
    document.getElementById('share-modal-title').textContent = `🔗 اشتراک‌گذاری «${act.title}»`;
    document.getElementById('share-modal-url').value = url;
    document.getElementById('share-modal-code').textContent = act.share_code;
    document.getElementById('share-modal-open-link').href = url;
    document.getElementById('share-link-modal').classList.remove('hidden');
  }

  function closeShareLinkModal() {
    state.shareModalActivity = null;
    document.getElementById('share-link-modal').classList.add('hidden');
  }

  function renderAdminClasses() {
    const wrap = document.getElementById('admin-classes-table');
    if (state.adminClasses.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🏫</div>
          <h3>هیچ کلاسی تعریف نشده است</h3>
          <p>از کادر بالا نام اولین کلاس (مثلاً «هفتم ۱») را وارد کرده و ایجاد کنید.</p>
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>نام کلاس</th>
              <th>دانش‌آموزان (فعال)</th>
              <th>لینک و کد دعوت کلاس</th>
              <th>فعالیت‌ها</th>
              <th>میانگین درصد</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${state.adminClasses
              .map((c) => {
                const isSelected = state.selectedClass && state.selectedClass.id === c.id;
                const inviteActive = c.invite_active !== false;
                return `
                  <tr class="${isSelected ? 'highlight-row' : ''}">
                    <td><strong>${esc(c.name)}</strong></td>
                    <td>
                      <span class="badge badge-blue">${toFaNum(c.student_count)} دانش‌آموز</span>
                      <div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 3px;">
                        ${toFaNum(c.activated_count || 0)} نفر فعال‌شده
                      </div>
                    </td>
                    <td>
                      <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px;">
                        <code dir="ltr" style="font-weight: 800; font-size: 0.92rem; padding: 2px 8px; background: var(--surface-alt, #f1f5f9); border-radius: 6px; letter-spacing: 1px;">${esc(c.invite_code || '—')}</code>
                        <span class="badge ${inviteActive ? 'badge-green' : 'badge-red'}">${inviteActive ? 'دعوت فعال' : 'دعوت غیرفعال'}</span>
                      </div>
                      <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                        <button class="btn btn-outline btn-sm copy-invite-link-btn" data-id="${c.id}" type="button" title="کپی لینک دعوت کلاس">🔗 کپی لینک</button>
                        <button class="btn btn-outline btn-sm copy-invite-code-btn" data-id="${c.id}" type="button" title="کپی کد دعوت">📋 کد</button>
                        <button class="btn btn-outline btn-sm copy-invite-msg-btn" data-id="${c.id}" type="button" title="کپی متن کامل دعوت‌نامه برای ارسال در شاد/ایتا">📨 متن دعوت</button>
                        <button class="btn btn-ghost btn-sm regen-invite-btn" data-id="${c.id}" type="button" title="تولید لینک و کد دعوت جدید">🔄 کد جدید</button>
                        <button class="btn btn-ghost btn-sm toggle-invite-btn" data-id="${c.id}" type="button">${inviteActive ? '⏸ غیرفعال' : '▶ فعال'}</button>
                      </div>
                    </td>
                    <td>${toFaNum(c.activity_count)} فعالیت</td>
                    <td><span class="badge ${c.avg_percentage >= 70 ? 'badge-green' : 'badge-gray'}">${toFaNum(c.avg_percentage)}٪</span></td>
                    <td>
                      <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        <button class="btn btn-primary btn-sm view-class-students-btn" data-id="${c.id}" type="button">👨‍🎓 دانش‌آموزان (${toFaNum(c.student_count)})</button>
                        <button class="btn btn-outline btn-sm edit-class-btn" data-id="${c.id}" type="button">ویرایش</button>
                        <button class="btn btn-danger btn-sm del-class-btn" data-id="${c.id}" type="button">حذف</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll('.copy-invite-link-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cls = state.adminClasses.find((x) => x.id === Number(btn.dataset.id));
        if (!cls) return;
        copyToClipboard(buildClassInviteUrl(cls.invite_token), `لینک دعوت کلاس «${cls.name}» کپی شد.`);
      });
    });

    wrap.querySelectorAll('.copy-invite-code-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cls = state.adminClasses.find((x) => x.id === Number(btn.dataset.id));
        if (!cls) return;
        copyToClipboard(cls.invite_code || '', `کد دعوت کلاس «${cls.name}» (${cls.invite_code}) کپی شد.`);
      });
    });

    wrap.querySelectorAll('.copy-invite-msg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cls = state.adminClasses.find((x) => x.id === Number(btn.dataset.id));
        if (!cls) return;
        const url = buildClassInviteUrl(cls.invite_token);
        const text =
          `🎓 دعوت‌نامه کلاس «${cls.name}» — سامانه آموزشی دبیرستان فرنو\n` +
          `🔗 لینک الحاق: ${url}\n` +
          `🔑 کد دعوت کلاس: ${cls.invite_code}\n` +
          `لطفاً روی لینک بزنید، کد دعوت کلاس و کد دانش‌آموزی خود را وارد کنید و پس از ورود، در بخش «پروفایل» رمز عبور شخصی خود را انتخاب نمایید.`;
        copyToClipboard(text, `متن دعوت‌نامه کلاس «${cls.name}» کپی شد.`);
      });
    });

    wrap.querySelectorAll('.regen-invite-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const cls = state.adminClasses.find((x) => x.id === id);
        if (!cls) return;
        if (!confirm(`آیا برای کلاس «${cls.name}» لینک و کد دعوت جدید تولید شود؟ لینک و کد قبلی از کار می‌افتند.`)) {
          return;
        }
        try {
          const res = await AdminAPI.regenerateClassInvite(id);
          showToast(res.message || 'لینک و کد دعوت جدید ساخته شد.', 'success');
          await loadAdminClasses();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    wrap.querySelectorAll('.toggle-invite-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const cls = state.adminClasses.find((x) => x.id === id);
        if (!cls) return;
        try {
          const res = await AdminAPI.updateClassInvite(id, { invite_active: !cls.invite_active });
          showToast(res.message || 'وضعیت دعوت‌نامه به‌روزرسانی شد.', 'success');
          await loadAdminClasses();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    wrap.querySelectorAll('.view-class-students-btn').forEach((btn) => {
      btn.addEventListener('click', () => loadClassStudents(Number(btn.dataset.id)));
    });

    wrap.querySelectorAll('.edit-class-btn').forEach((btn) => {
      btn.addEventListener('click', () => openEditClassModal(Number(btn.dataset.id)));
    });

    wrap.querySelectorAll('.del-class-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const cls = state.adminClasses.find((x) => x.id === id);
        if (!cls) return;

        let msg = `آیا از حذف کلاس «${cls.name}» مطمئن هستید؟`;
        if (cls.student_count > 0 || cls.activity_count > 0) {
          msg += `\n\nتوجه: این کلاس دارای ${toFaNum(cls.student_count)} دانش‌آموز و ${toFaNum(cls.activity_count)} فعالیت اختصاصی است. پس از حذف، کلاس این دانش‌آموزان خالی شده و فعالیت‌های اختصاصی آن برای همه کلاس‌ها نمایش داده می‌شوند.`;
        }
        if (!confirm(msg)) return;

        try {
          const res = await AdminAPI.deleteClass(id);
          showToast(res.message || 'کلاس حذف شد.', 'success');
          if (state.selectedClass && state.selectedClass.id === id) {
            closeClassStudentsPanel();
          }
          await loadAdminClasses();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function loadClassStudents(classId) {
    const card = document.getElementById('class-students-card');
    const titleEl = document.getElementById('class-students-title');
    const subEl = document.getElementById('class-students-subtitle');
    const tableWrap = document.getElementById('class-students-table');

    card.classList.remove('hidden');
    tableWrap.innerHTML = '<div class="empty-state">در حال دریافت لیست دانش‌آموزان...</div>';

    try {
      const data = await AdminAPI.getClassStudents(classId);
      state.selectedClass = data.class;
      state.selectedClassStudents = data.students || [];
      titleEl.textContent = `👨‍🎓 دانش‌آموزان کلاس «${data.class.name}»`;
      subEl.textContent = `مجموع: ${toFaNum(state.selectedClassStudents.length)} دانش‌آموز ثبت‌نام‌شده`;
      renderAdminClasses();
      renderClassStudents();
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      tableWrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function renderClassStudents() {
    const tableWrap = document.getElementById('class-students-table');
    const q = (document.getElementById('class-students-search').value || '').trim().toLowerCase();
    const list = state.selectedClassStudents.filter(
      (s) =>
        !q ||
        s.fullname.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        (s.student_code || '').toLowerCase().includes(q) ||
        (s.father_name || '').toLowerCase().includes(q) ||
        (s.mobile || '').toLowerCase().includes(q)
    );

    if (list.length === 0) {
      tableWrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🎓</div>
          <h3>دانش‌آموزی در این کلاس ثبت‌نام نکرده است</h3>
        </div>
      `;
      return;
    }

    const classOptionsHtml = (currentClass) =>
      `<option value="">بدون کلاس</option>` +
      state.classes
        .map(
          (c) => `<option value="${esc(c)}" ${c === currentClass ? 'selected' : ''}>${esc(c)}</option>`
        )
        .join('');

    tableWrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ردیف</th>
              <th>کد دانش‌آموزی / کاربری</th>
              <th>نام و نام خانوادگی</th>
              <th>نام پدر</th>
              <th>شماره موبایل</th>
              <th>وضعیت حساب</th>
              <th>فعالیت</th>
              <th>مجموع نمره</th>
              <th>درصد</th>
              <th>انتقال کلاس</th>
              <th>رمز عبور</th>
            </tr>
          </thead>
          <tbody>
            ${list
              .map(
                (s, idx) => `
              <tr>
                <td>${toFaNum(idx + 1)}</td>
                <td dir="ltr" style="text-align: right;"><code>${esc(s.student_code || s.username)}</code></td>
                <td><strong>${esc(s.fullname)}</strong></td>
                <td>${esc(s.father_name || '—')}</td>
                <td dir="ltr" style="text-align: right;">${esc(s.mobile || '—')}</td>
                <td>${studentStatusBadge(s)}</td>
                <td>${toFaNum(s.completed_count)}</td>
                <td><strong>${toFaNum(s.total_score)}</strong> از ${toFaNum(s.total_max_score)}</td>
                <td><span class="badge ${s.percentage >= 70 ? 'badge-green' : 'badge-gray'}">${toFaNum(s.percentage)}٪</span></td>
                <td>
                  <select class="form-select move-student-class-sel" data-uid="${s.id}" style="width: auto; padding: 4px 10px; font-size: 0.82rem;">
                    ${classOptionsHtml(s.class_name)}
                  </select>
                </td>
                <td>
                  <button class="btn btn-outline btn-sm reset-stu-pass-btn" data-uid="${s.id}" data-name="${esc(s.fullname)}" data-username="${esc(s.username)}" type="button">🔑 تغییر رمز</button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    tableWrap.querySelectorAll('.reset-stu-pass-btn').forEach((btn) => {
      btn.addEventListener('click', () =>
        openResetPasswordModal(Number(btn.dataset.uid), btn.dataset.name, btn.dataset.username)
      );
    });

    tableWrap.querySelectorAll('.move-student-class-sel').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const uid = Number(sel.dataset.uid);
        const nextClass = sel.value || null;
        try {
          const res = await AdminAPI.updateStudentClass(uid, nextClass);
          showToast(res.message, 'success');
          await loadAdminClasses();
        } catch (err) {
          showToast(err.message, 'error');
          loadClassStudents(state.selectedClass.id);
        }
      });
    });
  }

  function closeClassStudentsPanel() {
    state.selectedClass = null;
    state.selectedClassStudents = [];
    document.getElementById('class-students-card').classList.add('hidden');
    document.getElementById('class-students-search').value = '';
    renderAdminClasses();
  }

  function openEditClassModal(classId) {
    const cls = state.adminClasses.find((c) => c.id === classId);
    if (!cls) return;
    document.getElementById('edit-class-id').value = cls.id;
    document.getElementById('edit-class-name').value = cls.name;
    document.getElementById('edit-class-modal').classList.remove('hidden');
    document.getElementById('edit-class-name').focus();
  }

  function closeEditClassModal() {
    document.getElementById('edit-class-modal').classList.add('hidden');
  }

  // ===== SECTION 1: DASHBOARD =====
  async function loadDashboard() {
    const statsGrid = document.getElementById('admin-stats-grid');
    const breakdownWrap = document.getElementById('class-breakdown-wrap');
    const teacherPanel = document.getElementById('teacher-dashboard-panel');
    const teacherRecentWrap = document.getElementById('teacher-recent-attempts-wrap');

    try {
      const stats = await AdminAPI.getStats();
      state.classes = stats.classes || [];
      populateClassSelects();

      if (!isAdmin()) {
        // Teacher Open-Platform Dashboard
        statsGrid.innerHTML = `
          <div class="stat-card">
            <div class="stat-icon purple">🎮</div>
            <div>
              <div class="stat-value">${toFaNum(stats.activities)} <span style="font-size: 0.85rem; color: var(--success);">(${toFaNum(stats.active_activities)} فعال)</span></div>
              <div class="stat-label">بازی‌ها و فعالیت‌های من</div>
            </div>
          </div>
          <div class="stat-card">
            <div class="stat-icon blue">🧑‍🎓</div>
            <div>
              <div class="stat-value">${toFaNum(stats.public_players || 0)}</div>
              <div class="stat-label">دانش‌آموزان شرکت‌کننده</div>
            </div>
          </div>
          <div class="stat-card">
            <div class="stat-icon green">🏆</div>
            <div>
              <div class="stat-value">${toFaNum((stats.public_attempts || 0) + (stats.attempts || 0))}</div>
              <div class="stat-label">کل امتیازهای ثبت‌شده</div>
            </div>
          </div>
          <div class="stat-card">
            <div class="stat-icon amber">📊</div>
            <div>
              <div class="stat-value">${toFaNum(stats.avg_percentage)}٪</div>
              <div class="stat-label">میانگین عملکرد دانش‌آموزان</div>
            </div>
          </div>
        `;

        if (teacherPanel) teacherPanel.classList.remove('hidden');
        const recent = stats.recent_public_attempts || [];
        if (teacherRecentWrap) {
          if (recent.length === 0) {
            teacherRecentWrap.innerHTML = `
              <div class="empty-state" style="padding: 28px 16px;">
                <div class="empty-icon">🚀</div>
                <h3>هنوز دانش‌آموزی از طریق لینک بازی شرکت نکرده است</h3>
                <p>اولین بازی آموزشی خود را بسازید و لینک اختصاصی آن را برای دانش‌آموزانتان بفرستید!</p>
              </div>
            `;
          } else {
            teacherRecentWrap.innerHTML = `
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>دانش‌آموز</th>
                      <th>کلاس / گروه</th>
                      <th>نام بازی / فعالیت</th>
                      <th>امتیاز</th>
                      <th>درصد</th>
                      <th>زمان ثبت</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${recent
                      .map(
                        (r) => `
                      <tr>
                        <td><strong>${esc(r.student_name)}</strong></td>
                        <td>${esc(r.student_group || '—')}</td>
                        <td><button class="btn btn-ghost btn-sm open-recent-act-btn" data-id="${r.activity_id}" type="button">${esc(r.activity_title)}</button></td>
                        <td><strong>${toFaNum(r.score)}</strong> از ${toFaNum(r.max_score)}</td>
                        <td><span class="badge ${r.percentage >= 70 ? 'badge-green' : 'badge-amber'}">${toFaNum(r.percentage)}٪</span></td>
                        <td>${formatDate(r.submitted_at)}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            `;
            teacherRecentWrap.querySelectorAll('.open-recent-act-btn').forEach((btn) => {
              btn.addEventListener('click', () => {
                const id = Number(btn.dataset.id);
                switchSection('attempts');
                setTimeout(() => {
                  const sel = document.getElementById('attempts-activity-select');
                  if (sel) {
                    sel.value = String(id);
                    loadAttemptsForActivity(id);
                  }
                }, 120);
              });
            });
          }
        }
        return;
      }

      if (teacherPanel) teacherPanel.classList.add('hidden');
      statsGrid.innerHTML = `
        <div class="stat-card">
          <div class="stat-icon blue">👨‍🎓</div>
          <div>
            <div class="stat-value">${toFaNum(stats.students)}</div>
            <div class="stat-label">دانش‌آموزان مدرسه‌ای (${toFaNum(stats.teachers || 0)} معلم)</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon purple">📚</div>
          <div>
            <div class="stat-value">${toFaNum(stats.activities)} <span style="font-size: 0.85rem; color: var(--success);">(${toFaNum(stats.active_activities)} فعال)</span></div>
            <div class="stat-label">کل بازی‌ها و فعالیت‌ها</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon green">📝</div>
          <div>
            <div class="stat-value">${toFaNum((stats.attempts || 0) + (stats.public_attempts || 0))}</div>
            <div class="stat-label">کل امتیازهای ثبت‌شده (${toFaNum(stats.public_attempts || 0)} لینک عمومی)</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon amber">🏫</div>
          <div>
            <div class="stat-value">${toFaNum(stats.classes_count)}</div>
            <div class="stat-label">تعداد کلاس‌ها (میانگین کل: ${toFaNum(stats.avg_percentage)}٪)</div>
          </div>
        </div>
      `;

      if (!stats.class_breakdown || stats.class_breakdown.length === 0) {
        breakdownWrap.innerHTML = '<div class="empty-state">هنوز دانش‌آموزی در کلاس‌ها ثبت‌نام نکرده است.</div>';
      } else {
        breakdownWrap.innerHTML = `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>کلاس</th>
                  <th>تعداد دانش‌آموز</th>
                  <th>پاسخ‌نامه‌ها</th>
                  <th>میانگین درصد</th>
                  <th>عملیات</th>
                </tr>
              </thead>
              <tbody>
                ${stats.class_breakdown
                  .map(
                    (c) => `
                  <tr>
                    <td><strong>${esc(c.class_name)}</strong></td>
                    <td>${toFaNum(c.student_count)}</td>
                    <td>${toFaNum(c.attempt_count)}</td>
                    <td><span class="badge ${c.avg_percentage >= 70 ? 'badge-green' : 'badge-gray'}">${toFaNum(c.avg_percentage)}٪</span></td>
                    <td>
                      <button class="btn btn-outline btn-sm dash-open-class-btn" data-name="${esc(c.class_name)}" type="button">دانش‌آموزان</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;

        breakdownWrap.querySelectorAll('.dash-open-class-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const targetName = btn.dataset.name;
            if (isAdmin()) {
              switchSection('classes');
              await loadAdminClasses();
              const match = state.adminClasses.find((x) => x.name === targetName);
              if (match) loadClassStudents(match.id);
            } else {
              const sel = document.getElementById('students-class-filter');
              if (sel) sel.value = targetName;
              switchSection('students');
            }
          });
        });
      }

      loadAdminLeaderboard();
    } catch (err) {
      statsGrid.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  async function loadAdminLeaderboard() {
    const wrap = document.getElementById('admin-lb-wrap');
    const className = document.getElementById('admin-lb-class').value || null;
    const sortBy = document.getElementById('admin-lb-sort').value || 'score';
    wrap.innerHTML = '<div class="empty-state">در حال بارگذاری...</div>';

    try {
      const data = await AdminAPI.getLeaderboard(className, sortBy);
      const entries = (data.entries || []).slice(0, 15);
      if (entries.length === 0) {
        wrap.innerHTML = '<div class="empty-state">دانش‌آموزی برای نمایش یافت نشد.</div>';
        return;
      }

      wrap.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>رتبه</th>
                <th>نام دانش‌آموز</th>
                <th>کلاس</th>
                <th>تلاش‌ها</th>
                <th>مجموع نمره</th>
                <th>درصد</th>
              </tr>
            </thead>
            <tbody>
              ${entries
                .map((e) => {
                  const r =
                    e.medal === 'gold'
                      ? '🥇 ۱'
                      : e.medal === 'silver'
                      ? '🥈 ۲'
                      : e.medal === 'bronze'
                      ? '🥉 ۳'
                      : toFaNum(e.rank);
                  const efficient = e.completed_count > 0 && e.attempts_to_best === e.completed_count;
                  return `
                    <tr>
                      <td><strong>${r}</strong></td>
                      <td>${esc(e.fullname)}</td>
                      <td>${esc(e.class_name || '—')}</td>
                      <td>${
                        e.completed_count > 0
                          ? `<span class="badge ${efficient ? 'badge-green' : 'badge-amber'}">${toFaNum(e.attempts_to_best)}</span>`
                          : '—'
                      }</td>
                      <td><strong>${toFaNum(e.total_score)}</strong></td>
                      <td>${toFaNum(e.percentage)}٪</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  // ===== SECTION 2: MANAGE ACTIVITIES =====
  async function loadAdminActivities() {
    const wrap = document.getElementById('admin-activities-table');
    wrap.innerHTML = '<div class="empty-state">در حال بارگذاری فعالیت‌ها...</div>';
    try {
      const { activities } = await AdminAPI.getActivities();
      state.activities = activities || [];
      renderAdminActivities();
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function renderAdminActivities() {
    const wrap = document.getElementById('admin-activities-table');
    const q = (document.getElementById('admin-act-search').value || '').trim().toLowerCase();
    const list = state.activities.filter(
      (a) => !q || a.title.toLowerCase().includes(q) || (a.class_name || '').toLowerCase().includes(q)
    );

    if (list.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📚</div>
          <h3>هنوز فعالیتی ثبت نشده است</h3>
          <p>از بخش «ساخت فعالیت» اولین آزمون یا تمرین را با فرم دستی یا فایل JSON بسازید.</p>
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>عنوان بازی / فعالیت</th>
              <th>نوع و قالب</th>
              <th>لینک اشتراک دانش‌آموز</th>
              <th>سوالات / بارم</th>
              <th>امتیازهای ثبت‌شده</th>
              <th>وضعیت</th>
              <th>عملیات</th>
            </tr>
          </thead>
          <tbody>
            ${list
              .map((a) => {
                const canManage = isAdmin() || (state.user && a.created_by === state.user.id);
                const totalPlayers = (a.public_participant_count || 0) + (a.participant_count || 0);
                const totalPlays = (a.public_attempt_count || 0) + (a.attempt_count || 0);
                return `
              <tr>
                <td>
                  <strong>${esc(a.title)}</strong>
                  <div style="font-size: 0.76rem; color: var(--text-muted);">
                    👨‍🏫 طراح: ${esc(a.creator_name || 'معلم')} • ${a.time_limit > 0 ? `⏱ ${toFaNum(a.time_limit)} ثانیه` : '⏱ زمان آزاد'}
                  </div>
                </td>
                <td>
                  <div class="badge-list">
                    ${typeBadge(a.type)}
                    ${a.game_template ? gameBadge(a.game_template) : ''}
                  </div>
                </td>
                <td>
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <code dir="ltr" style="font-weight: 800; padding: 2px 8px; background: var(--surface-alt, #f1f5f9); border-radius: 6px; letter-spacing: 1px;">${esc(a.share_code || '—')}</code>
                    <button class="btn btn-primary btn-sm copy-share-link-btn" data-id="${a.id}" type="button" title="کپی لینک مستقیم بازی">🔗 کپی لینک</button>
                    <button class="btn btn-outline btn-sm open-share-modal-btn" data-id="${a.id}" type="button" title="اشتراک‌گذاری و کد بازی">📨 اشتراک</button>
                  </div>
                </td>
                <td>${toFaNum(a.question_count)} سوال / <strong>${toFaNum(a.max_score)}</strong></td>
                <td>
                  <strong>${toFaNum(totalPlayers)}</strong> دانش‌آموز (${toFaNum(totalPlays)} بار)
                  ${a.public_attempt_count > 0 ? `<div style="font-size: 0.76rem; color: var(--text-muted);">میانگین لینک: ${toFaNum(a.public_avg_percentage)}٪</div>` : ''}
                </td>
                <td>
                  ${
                    canManage
                      ? `<button class="btn btn-sm ${a.is_active ? 'btn-success' : 'btn-outline'} toggle-active-btn" data-id="${a.id}" data-active="${a.is_active ? '1' : '0'}" type="button">${a.is_active ? 'فعال ✓' : 'غیرفعال'}</button>`
                      : `<span class="badge ${a.is_active ? 'badge-green' : 'badge-gray'}">${a.is_active ? 'فعال' : 'غیرفعال'}</span>`
                  }
                </td>
                <td>
                  <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                    <button class="btn btn-outline btn-sm view-attempts-btn" data-id="${a.id}" type="button">🏆 امتیازات</button>
                    ${a.game_template ? `<button class="btn btn-outline btn-sm preview-game-btn" data-id="${a.id}" type="button">🎮 تست بازی</button>` : ''}
                    <button class="btn btn-outline btn-sm test-act-btn" data-id="${a.id}" type="button">👁️ سوالات</button>
                    ${canManage ? `<button class="btn btn-outline btn-sm edit-act-btn" data-id="${a.id}" type="button">ویرایش</button>` : ''}
                    ${canManage ? `<button class="btn btn-danger btn-sm del-act-btn" data-id="${a.id}" type="button">حذف</button>` : ''}
                  </div>
                </td>
              </tr>
            `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll('.copy-share-link-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = state.activities.find((x) => x.id === Number(btn.dataset.id));
        if (!act || !act.share_code) return;
        copyToClipboard(buildActivityPlayUrl(act.share_code), `لینک بازی «${act.title}» کپی شد! برای دانش‌آموزان بفرستید.`);
      });
    });

    wrap.querySelectorAll('.open-share-modal-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = state.activities.find((x) => x.id === Number(btn.dataset.id));
        if (act) openShareLinkModal(act);
      });
    });

    wrap.querySelectorAll('.toggle-active-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const nextActive = btn.dataset.active !== '1';
        try {
          await AdminAPI.updateActivity(id, { is_active: nextActive });
          showToast(nextActive ? 'فعالیت فعال شد.' : 'فعالیت غیرفعال شد.', 'success');
          loadAdminActivities();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    wrap.querySelectorAll('.test-act-btn').forEach((btn) => {
      btn.addEventListener('click', () => openActivityTestModal(Number(btn.dataset.id)));
    });

    wrap.querySelectorAll('.preview-game-btn').forEach((btn) => {
      btn.addEventListener('click', () => openGamePreview(Number(btn.dataset.id)));
    });

    wrap.querySelectorAll('.edit-act-btn').forEach((btn) => {
      btn.addEventListener('click', () => openEditModal(Number(btn.dataset.id)));
    });

    wrap.querySelectorAll('.del-act-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const act = state.activities.find((x) => x.id === id);
        if (!confirm(`آیا از حذف فعالیت «${act ? act.title : id}» و تمام پاسخ‌نامه‌های آن مطمئن هستید؟`)) {
          return;
        }
        try {
          await AdminAPI.deleteActivity(id);
          showToast('فعالیت حذف شد.', 'success');
          loadAdminActivities();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    wrap.querySelectorAll('.view-attempts-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        switchSection('attempts');
        setTimeout(() => {
          const sel = document.getElementById('attempts-activity-select');
          if (sel) {
            sel.value = String(id);
            loadAttemptsForActivity(id);
          }
        }, 120);
      });
    });
  }

  function openEditModal(activityId) {
    const act = state.activities.find((a) => a.id === activityId);
    if (!act) return;
    populateClassSelects();
    document.getElementById('edit-id').value = act.id;
    document.getElementById('edit-title').value = act.title;
    document.getElementById('edit-desc').value = act.description || '';
    const existingClasses =
      Array.isArray(act.class_names) && act.class_names.length > 0
        ? act.class_names
        : act.class_name
        ? [act.class_name]
        : [];
    renderMultiClassPicker('edit-classes-picker', existingClasses);
    populateGameSelects();
    document.getElementById('edit-game').value = act.game_template || '';
    document.getElementById('edit-time').value = act.time_limit || 0;
    document.getElementById('edit-audio-url').value = act.audio_url || '';
    document.getElementById('edit-active').checked = Boolean(act.is_active);
    document.getElementById('edit-modal').classList.remove('hidden');
  }

  function closeEditModal() {
    document.getElementById('edit-modal').classList.add('hidden');
  }

  // ===== SECTION 3A: MANUAL ACTIVITY BUILDER =====
  function createEmptyQuestion(qType = 'mcq4') {
    const effective = ['tf', 'mcq4', 'multi', 'short'].includes(qType) ? qType : 'mcq4';
    if (effective === 'tf') {
      return { subType: 'tf', prompt: '', correct: true, score: 1 };
    }
    if (effective === 'mcq4') {
      return { subType: 'mcq4', prompt: '', options: ['', '', '', ''], correct: 0, score: 1 };
    }
    if (effective === 'multi') {
      return { subType: 'multi', prompt: '', options: ['', '', '', ''], correct: [0], score: 2 };
    }
    return { subType: 'short', prompt: '', correct: '', score: 1 };
  }

  function addDefaultManualQuestion(explicitType = null) {
    const actType = document.getElementById('m-type').value;
    const defaultType = explicitType || (['tf', 'mcq4', 'multi', 'short'].includes(actType) ? actType : 'mcq4');
    state.manualQuestions.push(createEmptyQuestion(defaultType));
    renderManualQuestions();
  }

  function renderManualQuestions() {
    const container = document.getElementById('manual-questions-container');

    if (state.manualQuestions.length === 0) {
      container.innerHTML = '<div class="empty-state">حداقل یک سوال اضافه کنید.</div>';
      return;
    }

    container.innerHTML = state.manualQuestions
      .map((q, idx) => {
        const eff = ['tf', 'mcq4', 'multi', 'short'].includes(q.subType) ? q.subType : 'mcq4';

        const subTypeSelector = `
          <select class="form-select q-subtype-sel" data-idx="${idx}" style="width: auto; padding: 4px 10px; font-size: 0.82rem;">
            <option value="mcq4" ${eff === 'mcq4' ? 'selected' : ''}>۴ گزینه‌ای</option>
            <option value="tf" ${eff === 'tf' ? 'selected' : ''}>درست / غلط</option>
            <option value="multi" ${eff === 'multi' ? 'selected' : ''}>چندگزینه‌ای</option>
            <option value="short" ${eff === 'short' ? 'selected' : ''}>تشریحی کوتاه</option>
          </select>
        `;

        let bodyHtml = '';
        if (eff === 'tf') {
          bodyHtml = `
            <div style="display: flex; gap: 16px; margin-top: 8px;">
              <label style="display: flex; align-items: center; gap: 6px; cursor: pointer;">
                <input type="radio" name="mq_tf_${idx}" class="q-tf-radio" data-idx="${idx}" value="true" ${q.correct === true ? 'checked' : ''} />
                <span>پاسخ صحیح: درست</span>
              </label>
              <label style="display: flex; align-items: center; gap: 6px; cursor: pointer;">
                <input type="radio" name="mq_tf_${idx}" class="q-tf-radio" data-idx="${idx}" value="false" ${q.correct === false ? 'checked' : ''} />
                <span>پاسخ صحیح: غلط</span>
              </label>
            </div>
          `;
        } else if (eff === 'mcq4') {
          const opts = Array.isArray(q.options) && q.options.length === 4 ? q.options : ['', '', '', ''];
          bodyHtml = `
            <div style="display: grid; gap: 8px; margin-top: 8px;">
              ${opts
                .map(
                  (opt, oIdx) => `
                <div style="display: flex; align-items: center; gap: 8px;">
                  <input type="radio" name="mq_mcq_${idx}" class="q-mcq-correct" data-idx="${idx}" value="${oIdx}" ${Number(q.correct) === oIdx ? 'checked' : ''} title="گزینه صحیح" />
                  <input type="text" dir="auto" class="form-input q-opt-input" data-idx="${idx}" data-oidx="${oIdx}" value="${esc(opt)}" placeholder="متن گزینه ${oIdx + 1}" required />
                </div>
              `
                )
                .join('')}
              <div class="form-hint">دایره کنار گزینه صحیح را انتخاب کنید.</div>
            </div>
          `;
        } else if (eff === 'multi') {
          const opts = Array.isArray(q.options) && q.options.length >= 2 ? q.options : ['', '', '', ''];
          const corrArr = Array.isArray(q.correct) ? q.correct : [];
          bodyHtml = `
            <div style="display: grid; gap: 8px; margin-top: 8px;">
              ${opts
                .map(
                  (opt, oIdx) => `
                <div style="display: flex; align-items: center; gap: 8px;">
                  <input type="checkbox" class="q-multi-correct" data-idx="${idx}" data-oidx="${oIdx}" ${corrArr.includes(oIdx) ? 'checked' : ''} title="گزینه صحیح" />
                  <span class="badge badge-gray">${PERSIAN_LETTERS[oIdx] || oIdx + 1}</span>
                  <input type="text" dir="auto" class="form-input q-opt-input" data-idx="${idx}" data-oidx="${oIdx}" value="${esc(opt)}" placeholder="متن گزینه ${oIdx + 1}" required />
                  ${opts.length > 2 ? `<button type="button" class="btn btn-ghost btn-sm q-del-opt" data-idx="${idx}" data-oidx="${oIdx}">✕</button>` : ''}
                </div>
              `
                )
                .join('')}
              <div>
                <button type="button" class="btn btn-outline btn-sm q-add-opt" data-idx="${idx}">+ افزودن گزینه</button>
                <span class="form-hint" style="margin-right: 10px;">تمام گزینه‌های صحیح را تیک بزنید.</span>
              </div>
            </div>
          `;
        } else {
          bodyHtml = `
            <div class="form-group" style="margin-top: 8px; margin-bottom: 0;">
              <label class="form-label">پاسخ صحیح کوتاه</label>
              <input type="text" dir="auto" class="form-input q-short-correct" data-idx="${idx}" value="${esc(typeof q.correct === 'string' ? q.correct : '')}" placeholder="مثلاً پاریس یا Paris" required />
            </div>
          `;
        }

        return `
          <div class="builder-q-card">
            <div class="builder-q-head">
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="badge badge-blue">سوال ${toFaNum(idx + 1)}</span>
                ${subTypeSelector}
              </div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <label style="font-size: 0.82rem; color: var(--text-muted);">بارم:</label>
                <input type="number" class="form-input q-score-input" data-idx="${idx}" value="${q.score}" min="0.25" step="0.25" style="width: 80px; padding: 4px 8px;" required />
                <button type="button" class="btn btn-ghost btn-sm q-remove-btn" data-idx="${idx}" ${state.manualQuestions.length <= 1 ? 'disabled' : ''}>حذف</button>
              </div>
            </div>
            <div class="form-group" style="margin-bottom: 8px;">
              <input type="text" dir="auto" class="form-input q-prompt-input" data-idx="${idx}" value="${esc(q.prompt)}" placeholder="متن سوال را وارد کنید (فارسی یا انگلیسی)..." required />
            </div>
            ${bodyHtml}
          </div>
        `;
      })
      .join('');

    // Wire inputs
    container.querySelectorAll('.q-prompt-input').forEach((el) => {
      el.addEventListener('input', () => {
        state.manualQuestions[Number(el.dataset.idx)].prompt = el.value;
      });
    });
    container.querySelectorAll('.q-score-input').forEach((el) => {
      el.addEventListener('input', () => {
        state.manualQuestions[Number(el.dataset.idx)].score = Number(el.value);
      });
    });
    container.querySelectorAll('.q-remove-btn').forEach((el) => {
      el.addEventListener('click', () => {
        state.manualQuestions.splice(Number(el.dataset.idx), 1);
        renderManualQuestions();
      });
    });
    container.querySelectorAll('.q-subtype-sel').forEach((el) => {
      el.addEventListener('change', () => {
        const idx = Number(el.dataset.idx);
        const old = state.manualQuestions[idx];
        const fresh = createEmptyQuestion(el.value);
        fresh.prompt = old.prompt;
        fresh.score = old.score;
        state.manualQuestions[idx] = fresh;
        renderManualQuestions();
      });
    });
    container.querySelectorAll('.q-tf-radio').forEach((el) => {
      el.addEventListener('change', () => {
        state.manualQuestions[Number(el.dataset.idx)].correct = el.value === 'true';
      });
    });
    container.querySelectorAll('.q-mcq-correct').forEach((el) => {
      el.addEventListener('change', () => {
        state.manualQuestions[Number(el.dataset.idx)].correct = Number(el.value);
      });
    });
    container.querySelectorAll('.q-opt-input').forEach((el) => {
      el.addEventListener('input', () => {
        state.manualQuestions[Number(el.dataset.idx)].options[Number(el.dataset.oidx)] = el.value;
      });
    });
    container.querySelectorAll('.q-multi-correct').forEach((el) => {
      el.addEventListener('change', () => {
        const idx = Number(el.dataset.idx);
        const oIdx = Number(el.dataset.oidx);
        const set = new Set(Array.isArray(state.manualQuestions[idx].correct) ? state.manualQuestions[idx].correct : []);
        if (el.checked) set.add(oIdx);
        else set.delete(oIdx);
        state.manualQuestions[idx].correct = [...set].sort((a, b) => a - b);
      });
    });
    container.querySelectorAll('.q-add-opt').forEach((el) => {
      el.addEventListener('click', () => {
        state.manualQuestions[Number(el.dataset.idx)].options.push('');
        renderManualQuestions();
      });
    });
    container.querySelectorAll('.q-del-opt').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.idx);
        const oIdx = Number(el.dataset.oidx);
        const q = state.manualQuestions[idx];
        q.options.splice(oIdx, 1);
        q.correct = (q.correct || [])
          .filter((i) => i !== oIdx)
          .map((i) => (i > oIdx ? i - 1 : i));
        renderManualQuestions();
      });
    });
    container.querySelectorAll('.q-short-correct').forEach((el) => {
      el.addEventListener('input', () => {
        state.manualQuestions[Number(el.dataset.idx)].correct = el.value;
      });
    });
  }

  // ===== SECTION 3B: JSON IMPORTER =====
  function showJsonErrors(errors) {
    const box = document.getElementById('json-errors');
    if (!errors || errors.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <strong>خطاهای اعتبارسنجی JSON:</strong>
      <ul class="error-list">
        ${errors.map((e) => `<li>${esc(e)}</li>`).join('')}
      </ul>
    `;
    box.classList.remove('hidden');
  }

  function renderJsonPreview(activities) {
    const box = document.getElementById('json-preview');
    const confirmBtn = document.getElementById('json-confirm-btn');

    if (!activities || activities.length === 0) {
      box.classList.add('hidden');
      confirmBtn.classList.add('hidden');
      return;
    }

    const html = activities
      .map(
        (act, aIdx) => `
        <div class="preview-box">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            <div>
              <strong>${activities.length > 1 ? `فعالیت ${toFaNum(aIdx + 1)}: ` : ''}${esc(act.title)}</strong>
              ${act.description ? `<div style="font-size: 0.82rem; color: var(--text-muted);">${esc(act.description)}</div>` : ''}
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
              ${typeBadge(act.type)}
              ${act.game_template ? gameBadge(act.game_template) : ''}
              ${renderClassBadges(act.class_names, act.class_name)}
              <span class="badge badge-blue">${toFaNum(act.questions.length)} سوال — جمع بارم: ${toFaNum(act.max_score)}</span>
            </div>
          </div>
          ${act.audio_url ? `<div style="font-size: 0.82rem; margin-bottom: 10px;">🎧 فایل صوتی: <code dir="ltr">${esc(act.audio_url)}</code></div>` : ''}
          <div style="display: grid; gap: 8px;">
            ${act.questions
              .map((q, qIdx) => {
                const qDir = detectTextDir(q.prompt, 'rtl');
                const isLtr = qDir === 'ltr';
                let ansPreview = '';
                if (typeof q.correct === 'boolean') {
                  ansPreview = `<span class="badge badge-green" dir="rtl">پاسخ صحیح: ${q.correct ? (isLtr ? 'True (درست)' : 'درست') : (isLtr ? 'False (غلط)' : 'غلط')}</span>`;
                } else if (typeof q.correct === 'number' && Array.isArray(q.options)) {
                  ansPreview = `
                    <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px;">
                      ${q.options
                        .map((o, i) => {
                          const oDir = detectTextDir(o, qDir);
                          return `<span class="badge ${i === q.correct ? 'badge-green' : 'badge-gray'}" dir="${oDir}">${esc(o)} ${i === q.correct ? '✓' : ''}</span>`;
                        })
                        .join('')}
                    </div>
                  `;
                } else if (Array.isArray(q.correct) && Array.isArray(q.options)) {
                  ansPreview = `
                    <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px;">
                      ${q.options
                        .map((o, i) => {
                          const oDir = detectTextDir(o, qDir);
                          const letters = oDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
                          return `<span class="badge ${q.correct.includes(i) ? 'badge-green' : 'badge-gray'}" dir="${oDir}">${letters[i] || i + 1}) ${esc(o)} ${q.correct.includes(i) ? '✓' : ''}</span>`;
                        })
                        .join('')}
                    </div>
                  `;
                } else {
                  ansPreview = `<span class="badge badge-green" dir="rtl">پاسخ صحیح: <span dir="auto">${esc(q.correct)}</span></span>`;
                }

                return `
                  <div class="preview-q-card is-${qDir}" dir="${qDir}" style="background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                      <span><strong>${isLtr ? `${qIdx + 1}.` : `${toFaNum(qIdx + 1)}.`}</strong> ${esc(q.prompt)}</span>
                      <div style="display: flex; gap: 6px; flex-shrink: 0;" dir="rtl">
                        ${q.type ? typeBadge(q.type) : ''}
                        <span class="badge badge-blue">${toFaNum(q.score)} نمره</span>
                      </div>
                    </div>
                    <div style="margin-top: 6px;">${ansPreview}</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      )
      .join('');

    box.innerHTML = `
      <div class="alert alert-success" style="margin-top: 16px;">
        ✓ ساختار JSON کاملاً معتبر است! پیش‌نمایش ${toFaNum(activities.length)} فعالیت آماده ثبت است.
      </div>
      ${html}
    `;
    box.classList.remove('hidden');
    confirmBtn.classList.remove('hidden');
  }

  async function validateJsonInput() {
    showJsonErrors([]);
    document.getElementById('json-preview').classList.add('hidden');
    document.getElementById('json-confirm-btn').classList.add('hidden');
    state.validatedJsonPayload = null;

    const raw = document.getElementById('json-textarea').value.trim();
    if (!raw) {
      showJsonErrors(['لطفاً متن JSON را وارد کنید یا یک فایل .json انتخاب نمایید.']);
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      showJsonErrors([`خطای نحوی JSON (Syntax Error): ${err.message}`]);
      return;
    }

    try {
      const res = await AdminAPI.importActivities(parsed, true);
      state.validatedJsonPayload = parsed;
      renderJsonPreview(res.activities);
      showToast('اعتبارسنجی JSON با موفقیت انجام شد.', 'success');
    } catch (err) {
      showJsonErrors(err.errors || [err.message]);
    }
  }

  async function confirmJsonImport() {
    if (!state.validatedJsonPayload) return;
    const btn = document.getElementById('json-confirm-btn');
    btn.disabled = true;
    try {
      const res = await AdminAPI.importActivities(state.validatedJsonPayload, false);
      showToast(res.message || 'فعالیت‌ها با موفقیت ثبت شدند!', 'success');
      state.validatedJsonPayload = null;
      document.getElementById('json-textarea').value = '';
      document.getElementById('json-preview').classList.add('hidden');
      btn.classList.add('hidden');
      switchSection('activities');
      if (res.activities && res.activities.length === 1 && res.activities[0].share_code) {
        openShareLinkModal(res.activities[0]);
      }
    } catch (err) {
      showJsonErrors(err.errors || [err.message]);
    } finally {
      btn.disabled = false;
    }
  }

  // ===== SECTION 4: STUDENTS =====
  async function loadStudents() {
    const wrap = document.getElementById('admin-students-table');
    const className = document.getElementById('students-class-filter').value || null;
    wrap.innerHTML = '<div class="empty-state">در حال بارگذاری لیست دانش‌آموزان...</div>';

    try {
      const { users } = await AdminAPI.getUsers(className);
      state.students = users || [];
      renderStudents();
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function renderStudents() {
    const wrap = document.getElementById('admin-students-table');
    const q = (document.getElementById('students-search').value || '').trim().toLowerCase();
    const list = state.students.filter(
      (u) =>
        !q ||
        u.fullname.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.student_code || '').toLowerCase().includes(q) ||
        (u.father_name || '').toLowerCase().includes(q) ||
        (u.mobile || '').toLowerCase().includes(q)
    );

    if (list.length === 0) {
      wrap.innerHTML = '<div class="empty-state">دانش‌آموزی یافت نشد.</div>';
      return;
    }

    const adminMode = isAdmin();

    wrap.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>کد دانش‌آموزی / کاربری</th>
              <th>نام و نام خانوادگی</th>
              <th>نام پدر</th>
              <th>شماره موبایل</th>
              <th>کلاس</th>
              <th>وضعیت حساب</th>
              <th>تلاش‌ها</th>
              <th>مجموع نمره</th>
              <th>درصد</th>
              ${adminMode ? '<th>عملیات</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${list
              .map(
                (u) => `
              <tr>
                <td dir="ltr" style="text-align: right;"><code>${esc(u.student_code || u.username)}</code></td>
                <td><strong>${esc(u.fullname)}</strong></td>
                <td>${esc(u.father_name || '—')}</td>
                <td dir="ltr" style="text-align: right;">${esc(u.mobile || '—')}</td>
                <td><span class="badge badge-blue">${esc(u.class_name || '—')}</span></td>
                <td>${studentStatusBadge(u)}</td>
                <td>${toFaNum(u.completed_count)}</td>
                <td><strong>${toFaNum(u.total_score)}</strong> از ${toFaNum(u.total_max_score)}</td>
                <td>${toFaNum(u.percentage)}٪</td>
                ${
                  adminMode
                    ? `<td><button class="btn btn-outline btn-sm reset-stu-pass-btn" data-uid="${u.id}" data-name="${esc(u.fullname)}" data-username="${esc(u.username)}" type="button">🔑 تغییر رمز</button></td>`
                    : ''
                }
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    if (adminMode) {
      wrap.querySelectorAll('.reset-stu-pass-btn').forEach((btn) => {
        btn.addEventListener('click', () =>
          openResetPasswordModal(Number(btn.dataset.uid), btn.dataset.name, btn.dataset.username, 'student')
        );
      });
    }
  }

  // ===== RESET PASSWORD MODAL (STUDENT OR TEACHER) =====
  function openResetPasswordModal(userId, fullname, username, role = 'student') {
    state.resetPasswordRole = role;
    document.getElementById('reset-pass-uid').value = userId;
    document.getElementById('reset-pass-input').value = '';
    const roleLabel = role === 'teacher' ? 'دبیر' : 'دانش‌آموز';
    document.getElementById('reset-pass-info').innerHTML =
      `${roleLabel}: <strong>${esc(fullname)}</strong><br />نام کاربری: <code dir="ltr">${esc(username)}</code>`;
    document.getElementById('reset-password-modal').classList.remove('hidden');
    document.getElementById('reset-pass-input').focus();
  }

  function closeResetPasswordModal() {
    document.getElementById('reset-password-modal').classList.add('hidden');
  }

  // ===== ADMIN ACTIVITY PREVIEW & INTERACTIVE TEST MODAL =====
  async function openActivityTestModal(activityId) {
    const modal = document.getElementById('activity-test-modal');
    const body = document.getElementById('act-test-body');
    const titleEl = document.getElementById('act-test-title');
    const metaEl = document.getElementById('act-test-meta');
    const gameBtn = document.getElementById('act-test-open-game-btn');

    titleEl.textContent = 'در حال بارگذاری فعالیت...';
    metaEl.innerHTML = '';
    body.innerHTML = '<div class="empty-state">در حال دریافت سوالات...</div>';
    gameBtn.classList.add('hidden');
    modal.classList.remove('hidden');

    try {
      const data = await AdminAPI.getActivity(activityId);
      state.testSession = {
        activity: data.activity,
        questions: data.questions || [],
        mode: 'interactive',
        currentIdx: 0,
        answers: {},
        result: null,
      };

      titleEl.textContent = `👁️ ${data.activity.title}`;
      metaEl.innerHTML = `
        ${typeBadge(data.activity.type)}
        ${data.activity.game_template ? gameBadge(data.activity.game_template) : ''}
        ${renderClassBadges(data.activity.class_names, data.activity.class_name)}
        <span class="badge badge-blue">${toFaNum(data.questions.length)} سوال — بارم: ${toFaNum(data.activity.max_score)}</span>
      `;

      if (data.activity.game_template) {
        gameBtn.classList.remove('hidden');
        gameBtn.onclick = () => {
          closeActivityTestModal();
          openGamePreview(data.activity.id);
        };
      }

      document
        .querySelectorAll('#act-test-mode-pills .pill-btn')
        .forEach((b) => b.classList.toggle('active', b.dataset.tmode === 'interactive'));

      renderActivityTestBody();
    } catch (err) {
      body.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function closeActivityTestModal() {
    state.testSession = null;
    document.getElementById('activity-test-modal').classList.add('hidden');
  }

  function renderActivityTestBody() {
    const sess = state.testSession;
    const body = document.getElementById('act-test-body');
    if (!sess || !body) return;

    const { activity, questions } = sess;

    const audioHtml = activity.audio_url
      ? `
        <div class="audio-player-card" style="margin-bottom: 14px;">
          <div style="font-weight: 700; color: var(--primary);">🎧 فایل صوتی فعالیت</div>
          <audio controls preload="metadata" src="${esc(activity.audio_url)}" style="width: 100%; margin-top: 8px;"></audio>
        </div>
      `
      : '';

    if (sess.mode === 'key') {
      body.innerHTML = `
        ${audioHtml}
        <div style="display: grid; gap: 10px;">
          ${questions
            .map((q, idx) => {
              const qDir = detectTextDir(q.prompt, 'rtl');
              const isLtr = qDir === 'ltr';
              let ansHtml = '';
              if (q.type === 'tf') {
                ansHtml = `<span class="badge badge-green" dir="rtl">پاسخ صحیح: ${q.correct ? (isLtr ? 'True (درست)' : 'درست') : (isLtr ? 'False (غلط)' : 'غلط')}</span>`;
              } else if (q.type === 'mcq4' && Array.isArray(q.options)) {
                ansHtml = `<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">${q.options
                  .map((o, i) => {
                    const oDir = detectTextDir(o, qDir);
                    return `<span class="badge ${i === q.correct ? 'badge-green' : 'badge-gray'}" dir="${oDir}">${esc(o)} ${i === q.correct ? '✓' : ''}</span>`;
                  })
                  .join('')}</div>`;
              } else if (q.type === 'multi' && Array.isArray(q.options)) {
                ansHtml = `<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">${q.options
                  .map((o, i) => {
                    const oDir = detectTextDir(o, qDir);
                    const letters = oDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
                    const isCorr = Array.isArray(q.correct) && q.correct.includes(i);
                    return `<span class="badge ${isCorr ? 'badge-green' : 'badge-gray'}" dir="${oDir}">${letters[i] || i + 1}) ${esc(o)} ${isCorr ? '✓' : ''}</span>`;
                  })
                  .join('')}</div>`;
              } else {
                ansHtml = `<span class="badge badge-green" dir="rtl">پاسخ صحیح: <span dir="auto">${esc(q.correct)}</span></span>`;
              }

              return `
                <div class="preview-q-card is-${qDir}" dir="${qDir}" style="background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px;">
                  <div style="display: flex; justify-content: space-between; gap: 8px;">
                    <span><strong>${isLtr ? `${idx + 1}.` : `${toFaNum(idx + 1)}.`}</strong> ${esc(q.prompt)}</span>
                    <div style="display: flex; gap: 6px; flex-shrink: 0;" dir="rtl">
                      ${typeBadge(q.type)}
                      <span class="badge badge-blue">${toFaNum(q.score)} نمره</span>
                    </div>
                  </div>
                  <div style="margin-top: 6px;">${ansHtml}</div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
      return;
    }

    // Mode: Interactive Student Test
    if (sess.result) {
      const r = sess.result;
      const qMap = new Map(questions.map((q) => [q.id, q]));
      body.innerHTML = `
        <div class="result-banner ${r.percentage >= 80 ? 'excellent' : ''}" style="padding: 20px; margin-bottom: 16px;">
          <div style="font-size: 0.88rem; opacity: 0.9;">نتیجه تست آزمایشی (در دیتابیس ثبت نشد)</div>
          <div class="result-score-big" style="font-size: 2rem;">${toFaNum(r.score)} <span style="font-size: 1rem;">از ${toFaNum(r.max_score)} (${toFaNum(r.percentage)}٪)</span></div>
          <button id="act-test-retry-btn" class="btn btn-outline btn-sm" style="background: #fff; border-color: transparent; margin-top: 10px;" type="button">🔄 تست مجدد</button>
        </div>
        <div>
          ${(r.details || [])
            .map((d, idx) => {
              const q = qMap.get(d.question_id);
              const qDir = detectTextDir(d.prompt, 'rtl');
              const isLtr = qDir === 'ltr';
              const fmt = (val) => {
                if (val === null || val === undefined || val === '') return 'بی‌پاسخ';
                if (d.question_type === 'tf') return val === true || val === 'true' ? 'درست' : 'غلط';
                if (d.question_type === 'mcq4' && q && Array.isArray(q.options)) return q.options[Number(val)] ?? val;
                if (d.question_type === 'multi' && q && Array.isArray(q.options) && Array.isArray(val)) {
                  return val.map((i) => q.options[Number(i)] ?? i).join(' ، ') || 'بی‌پاسخ';
                }
                return String(val);
              };
              return `
                <div class="feedback-card is-${qDir} ${d.is_correct ? 'correct' : 'wrong'}" dir="${qDir}">
                  <div style="display: flex; justify-content: space-between; gap: 8px; margin-bottom: 6px;">
                    <strong>${isLtr ? `Q${idx + 1}: ` : `سوال ${toFaNum(idx + 1)}: `}${esc(d.prompt)}</strong>
                    <span class="badge ${d.is_correct ? 'badge-green' : 'badge-red'}" dir="rtl">
                      ${d.is_correct ? '✓ صحیح' : '✗ نادرست'} (${toFaNum(d.earned_score)} از ${toFaNum(d.max_score)})
                    </span>
                  </div>
                  <div style="font-size: 0.84rem; display: flex; gap: 16px; flex-wrap: wrap;" dir="rtl">
                    <span>پاسخ تست: <strong dir="auto">${esc(fmt(d.student_answer))}</strong></span>
                    ${!d.is_correct ? `<span style="color: var(--success);">پاسخ صحیح: <strong dir="auto">${esc(fmt(d.correct_answer))}</strong></span>` : ''}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
      document.getElementById('act-test-retry-btn').addEventListener('click', () => {
        sess.answers = {};
        sess.currentIdx = 0;
        sess.result = null;
        renderActivityTestBody();
      });
      return;
    }

    if (questions.length === 0) {
      body.innerHTML = '<div class="empty-state">این فعالیت سوالی ندارد.</div>';
      return;
    }

    const idx = sess.currentIdx;
    const q = questions[idx];
    const total = questions.length;
    const qDir = detectTextDir(q.prompt, 'rtl');
    const isLtr = qDir === 'ltr';
    const saved = sess.answers[q.id];

    let inputHtml = '';
    if (q.type === 'tf') {
      inputHtml = `
        <div class="options-list tf-grid">
          <label class="option-item is-${qDir} ${saved === true ? 'selected' : ''}" dir="${qDir}">
            <input type="radio" name="test_q_${q.id}" value="true" ${saved === true ? 'checked' : ''} />
            <span>${isLtr ? '✅ True (درست)' : '✅ درست'}</span>
          </label>
          <label class="option-item is-${qDir} ${saved === false ? 'selected' : ''}" dir="${qDir}">
            <input type="radio" name="test_q_${q.id}" value="false" ${saved === false ? 'checked' : ''} />
            <span>${isLtr ? '❌ False (غلط)' : '❌ غلط'}</span>
          </label>
        </div>
      `;
    } else if (q.type === 'mcq4') {
      inputHtml = `
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const oDir = detectTextDir(opt, qDir);
              return `
              <label class="option-item is-${oDir} ${saved === optIdx ? 'selected' : ''}" dir="${oDir}">
                <input type="radio" name="test_q_${q.id}" value="${optIdx}" ${saved === optIdx ? 'checked' : ''} />
                <span>${esc(opt)}</span>
              </label>
            `;
            })
            .join('')}
        </div>
      `;
    } else if (q.type === 'multi') {
      const savedArr = Array.isArray(saved) ? saved : [];
      inputHtml = `
        <div class="options-list">
          ${(q.options || [])
            .map((opt, optIdx) => {
              const oDir = detectTextDir(opt, qDir);
              const letters = oDir === 'ltr' ? LATIN_LETTERS : PERSIAN_LETTERS;
              const isSel = savedArr.includes(optIdx);
              return `
              <label class="option-item is-${oDir} ${isSel ? 'selected' : ''}" dir="${oDir}">
                <input type="checkbox" name="test_q_${q.id}" value="${optIdx}" ${isSel ? 'checked' : ''} />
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
          id="test-short-input"
          dir="${isLtr ? 'ltr' : 'auto'}"
          class="form-input short-answer-input is-${qDir}"
          value="${esc(typeof saved === 'string' ? saved : '')}"
          placeholder="${isLtr ? 'Type answer to test...' : 'پاسخ آزمایشی را وارد کنید...'}"
        />
      `;
    }

    body.innerHTML = `
      ${audioHtml}
      <div class="q-stepper" style="margin-top: 0; margin-bottom: 14px;">
        ${questions
          .map((item, i) => {
            const isAns = sess.answers[item.id] !== undefined;
            return `<button type="button" class="q-step-dot test-step-dot ${isAns ? 'answered' : ''} ${i === idx ? 'current' : ''}" data-idx="${i}">${toFaNum(i + 1)}</button>`;
          })
          .join('')}
      </div>

      <div class="question-card is-${qDir}" dir="${qDir}">
        <div class="question-head">
          <div style="display: flex; align-items: flex-start; flex: 1;">
            <span class="question-num">${isLtr ? idx + 1 : toFaNum(idx + 1)}</span>
            <div class="question-prompt">${esc(q.prompt)}</div>
          </div>
          <div style="display: flex; gap: 6px; flex-shrink: 0;" dir="rtl">
            ${typeBadge(q.type)}
            <span class="badge badge-blue">${toFaNum(q.score)} نمره</span>
          </div>
        </div>
        ${inputHtml}
      </div>

      <div class="runner-nav-bar">
        <button id="test-prev-btn" class="btn btn-outline btn-sm" type="button" ${idx === 0 ? 'disabled' : ''}>→ سوال قبلی</button>
        <span class="runner-page-indicator">سوال ${toFaNum(idx + 1)} از ${toFaNum(total)}</span>
        <div style="display: flex; gap: 8px;">
          ${idx < total - 1 ? '<button id="test-next-btn" class="btn btn-primary btn-sm" type="button">سوال بعدی ←</button>' : ''}
          <button id="test-grade-btn" class="btn btn-success btn-sm" type="button">✓ تصحیح آزمایشی</button>
        </div>
      </div>
    `;

    body.querySelectorAll('.test-step-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        sess.currentIdx = Number(btn.dataset.idx);
        renderActivityTestBody();
      });
    });

    if (q.type === 'tf') {
      body.querySelectorAll(`input[name="test_q_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          sess.answers[q.id] = inp.value === 'true';
          renderActivityTestBody();
        });
      });
    } else if (q.type === 'mcq4') {
      body.querySelectorAll(`input[name="test_q_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          sess.answers[q.id] = Number(inp.value);
          renderActivityTestBody();
        });
      });
    } else if (q.type === 'multi') {
      body.querySelectorAll(`input[name="test_q_${q.id}"]`).forEach((inp) => {
        inp.addEventListener('change', () => {
          const checked = Array.from(body.querySelectorAll(`input[name="test_q_${q.id}"]:checked`)).map((el) =>
            Number(el.value)
          );
          if (checked.length > 0) sess.answers[q.id] = checked;
          else delete sess.answers[q.id];
          renderActivityTestBody();
        });
      });
    } else {
      const inp = document.getElementById('test-short-input');
      if (inp) {
        inp.addEventListener('input', () => {
          if (inp.value.trim()) sess.answers[q.id] = inp.value;
          else delete sess.answers[q.id];
        });
      }
    }

    document.getElementById('test-prev-btn').addEventListener('click', () => {
      if (sess.currentIdx > 0) {
        sess.currentIdx -= 1;
        renderActivityTestBody();
      }
    });

    const nextBtn = document.getElementById('test-next-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (sess.currentIdx < total - 1) {
          sess.currentIdx += 1;
          renderActivityTestBody();
        }
      });
    }

    document.getElementById('test-grade-btn').addEventListener('click', async () => {
      try {
        const res = await AdminAPI.testGradeActivity(activity.id, sess.answers);
        sess.result = res;
        renderActivityTestBody();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // ===== SECTION 5: ATTEMPTS =====
  async function loadAttemptsActivityList() {
    const select = document.getElementById('attempts-activity-select');
    const current = select.value;
    try {
      const { activities } = await AdminAPI.getActivities();
      state.activities = activities || [];
      select.innerHTML =
        '<option value="">یک بازی یا فعالیت انتخاب کنید...</option>' +
        state.activities
          .map(
            (a) =>
              `<option value="${a.id}">${esc(a.title)} (${toFaNum((a.public_attempt_count || 0) + (a.attempt_count || 0))} امتیاز)</option>`
          )
          .join('');
      if (current && state.activities.some((a) => String(a.id) === current)) {
        select.value = current;
        loadAttemptsForActivity(Number(current));
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadAttemptsForActivity(activityId) {
    const wrap = document.getElementById('admin-attempts-table');
    const csvBtn = document.getElementById('export-csv-btn');
    const xlsxBtn = document.getElementById('export-public-xlsx-btn');
    state.currentAttemptsData = null;
    csvBtn.classList.add('hidden');
    if (xlsxBtn) xlsxBtn.classList.add('hidden');

    if (!activityId) {
      wrap.innerHTML = '<div class="empty-state">لطفاً یک بازی یا فعالیت را انتخاب کنید.</div>';
      return;
    }

    wrap.innerHTML = '<div class="empty-state">در حال دریافت امتیازات و پاسخ‌نامه‌ها...</div>';
    try {
      const data = await AdminAPI.getAttempts(activityId);
      state.currentAttemptsData = data;
      const pub = data.public_attempts || [];
      const school = data.attempts || [];

      if (pub.length === 0 && school.length === 0) {
        const shareUrl = data.activity && data.activity.share_code ? buildActivityPlayUrl(data.activity.share_code) : '';
        wrap.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">📭</div>
            <h3>هنوز هیچ دانش‌آموزی در «${esc(data.activity.title)}» شرکت نکرده است</h3>
            ${shareUrl ? `<p style="margin-top: 8px;">لینک بازی را برای دانش‌آموزان بفرستید: <code dir="ltr">${esc(shareUrl)}</code></p>` : ''}
          </div>
        `;
        return;
      }

      if (pub.length > 0 && xlsxBtn) xlsxBtn.classList.remove('hidden');
      if (school.length > 0 || pub.length > 0) csvBtn.classList.remove('hidden');

      let html = '';

      if (pub.length > 0) {
        html += `
          <div style="margin-bottom: 20px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; flex-wrap: wrap; gap: 8px;">
              <h3 style="font-size: 1rem; font-weight: 800; margin: 0;">🏆 امتیازات ثبت‌شده از لینک بازی (${toFaNum(pub.length)} رکورد)</h3>
              ${data.activity.share_code ? `<span class="badge badge-blue" dir="ltr">کد بازی: ${esc(data.activity.share_code)}</span>` : ''}
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>رتبه</th>
                    <th>نام دانش‌آموز</th>
                    <th>کلاس / گروه</th>
                    <th>امتیاز کسب‌شده</th>
                    <th>درصد</th>
                    <th>صحیح</th>
                    <th>زمان ثبت</th>
                    <th>عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  ${pub
                    .map((at, idx) => {
                      const rankLabel = idx === 0 ? '🥇 ۱' : idx === 1 ? '🥈 ۲' : idx === 2 ? '🥉 ۳' : toFaNum(idx + 1);
                      return `
                    <tr>
                      <td><strong>${rankLabel}</strong></td>
                      <td><strong>${esc(at.student_name)}</strong></td>
                      <td><span class="badge badge-gray">${esc(at.student_group || '—')}</span></td>
                      <td><strong>${toFaNum(at.score)}</strong> از ${toFaNum(at.max_score)}</td>
                      <td><span class="badge ${at.percentage >= 70 ? 'badge-green' : 'badge-amber'}">${toFaNum(at.percentage)}٪</span></td>
                      <td>${toFaNum(at.correct_count)} از ${toFaNum(at.total_questions)}</td>
                      <td>${formatDate(at.submitted_at)}</td>
                      <td>
                        <button class="btn btn-danger btn-sm del-pub-attempt-btn" data-id="${at.id}" type="button">حذف</button>
                      </td>
                    </tr>
                  `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }

      if (school.length > 0) {
        html += `
          <div>
            <h3 style="font-size: 1rem; font-weight: 800; margin-bottom: 10px;">🏫 پاسخ‌نامه‌های دانش‌آموزان مدرسه‌ای (${toFaNum(school.length)} رکورد)</h3>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ردیف</th>
                    <th>نام دانش‌آموز</th>
                    <th>نام کاربری</th>
                    <th>کلاس</th>
                    <th>نمره کسب‌شده</th>
                    <th>درصد</th>
                    <th>زمان ارسال</th>
                  </tr>
                </thead>
                <tbody>
                  ${school
                    .map(
                      (at, idx) => `
                    <tr>
                      <td>${toFaNum(idx + 1)}</td>
                      <td><strong>${esc(at.fullname)}</strong></td>
                      <td dir="ltr" style="text-align: right;">${esc(at.username)}</td>
                      <td><span class="badge badge-gray">${esc(at.class_name || '—')}</span></td>
                      <td><strong>${toFaNum(at.score)}</strong> از ${toFaNum(at.max_score)}</td>
                      <td><span class="badge ${at.percentage >= 70 ? 'badge-green' : 'badge-amber'}">${toFaNum(at.percentage)}٪</span></td>
                      <td>${formatDate(at.submitted_at)}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }

      wrap.innerHTML = html;

      wrap.querySelectorAll('.del-pub-attempt-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('آیا این رکورد امتیاز حذف شود؟')) return;
          try {
            await AdminAPI.deletePublicAttempt(Number(btn.dataset.id));
            showToast('رکورد امتیاز حذف شد.', 'success');
            loadAttemptsForActivity(activityId);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  function exportAttemptsCsv() {
    const data = state.currentAttemptsData;
    if (!data) return;
    const pub = data.public_attempts || [];
    const school = data.attempts || [];
    if (pub.length === 0 && school.length === 0) return;

    const header = ['ردیف', 'نام دانش‌آموز', 'کلاس / گروه', 'نوع ورود', 'امتیاز', 'بارم کل', 'درصد', 'زمان ثبت'];
    const rows = [
      ...pub.map((a, idx) => [
        idx + 1,
        a.student_name,
        a.student_group || '',
        'لینک بازی',
        a.score,
        a.max_score,
        `${a.percentage}%`,
        a.submitted_at,
      ]),
      ...school.map((a, idx) => [
        pub.length + idx + 1,
        a.fullname,
        a.class_name || '',
        'حساب مدرسه',
        a.score,
        a.max_score,
        `${a.percentage}%`,
        a.submitted_at,
      ]),
    ];

    const csvContent =
      '\uFEFF' +
      [header, ...rows]
        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `attempts-activity-${data.activity.id}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // ===== Event Bindings =====
  function bindEvents() {
    document.getElementById('admin-logout-btn').addEventListener('click', () => {
      AdminAPI.clearToken();
      window.location.href = '/';
    });

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchSection(btn.dataset.section));
    });

    document.getElementById('goto-create-btn').addEventListener('click', () => switchSection('create'));

    // Add Class
    document.getElementById('add-class-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('new-class-name');
      const name = input.value.trim();
      if (!name) return;
      try {
        const res = await AdminAPI.addClass(name);
        state.classes = res.classes || [];
        populateClassSelects();
        input.value = '';
        showToast(`کلاس «${name}» اضافه شد.`, 'success');
        loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('admin-lb-class').addEventListener('change', loadAdminLeaderboard);
    document.getElementById('admin-lb-sort').addEventListener('change', loadAdminLeaderboard);
    document.getElementById('admin-act-search').addEventListener('input', renderAdminActivities);

    // Create Mode Switch (Manual vs JSON)
    document.querySelectorAll('#create-mode-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        document
          .querySelectorAll('#create-mode-pills .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('create-manual-panel').classList.toggle('hidden', mode !== 'manual');
        document.getElementById('create-json-panel').classList.toggle('hidden', mode !== 'json');
      });
    });

    // Quick-add question buttons (any type in any activity!)
    document.querySelectorAll('.quick-add-q-btn').forEach((btn) => {
      btn.addEventListener('click', () => addDefaultManualQuestion(btn.dataset.qtype));
    });

    document.getElementById('manual-reset-btn').addEventListener('click', () => {
      document.getElementById('manual-activity-form').reset();
      renderMultiClassPicker('m-classes-picker', []);
      document.getElementById('m-audio-preview').innerHTML = '';
      document.getElementById('manual-errors').classList.add('hidden');
      state.manualQuestions = [createEmptyQuestion('mcq4')];
      renderManualQuestions();
    });

    // Audio upload in manual form
    document.getElementById('m-audio-upload-btn').addEventListener('click', async () => {
      const fileInput = document.getElementById('m-audio-file');
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        showToast('ابتدا یک فایل صوتی انتخاب کنید.', 'error');
        return;
      }
      const btn = document.getElementById('m-audio-upload-btn');
      btn.disabled = true;
      btn.textContent = 'در حال آپلود...';
      try {
        const res = await AdminAPI.uploadAudio(file);
        document.getElementById('m-audio-url').value = res.audio_url;
        document.getElementById('m-audio-preview').innerHTML = `
          <audio controls src="${esc(res.audio_url)}" style="width: 100%;"></audio>
        `;
        showToast('فایل صوتی با موفقیت آپلود شد.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'آپلود فایل صوتی';
      }
    });

    // Manual Form Submit
    document.getElementById('manual-activity-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('manual-errors');
      errBox.classList.add('hidden');

      const type = document.getElementById('m-type').value || 'mixed';
      const audioUrlVal = document.getElementById('m-audio-url').value.trim() || null;
      const payload = {
        title: document.getElementById('m-title').value.trim(),
        description: document.getElementById('m-desc').value.trim(),
        type,
        game_template: document.getElementById('m-game').value || null,
        class_names: getSelectedClassesFromPicker('m-classes-picker'),
        time_limit: Number(document.getElementById('m-time').value) || 0,
        audio_url: audioUrlVal,
        questions: state.manualQuestions.map((q) => {
          const item = {
            type: q.subType || 'mcq4',
            prompt: q.prompt,
            correct: q.correct,
            score: Number(q.score),
          };
          if (q.options) item.options = q.options;
          return item;
        }),
      };

      const btn = document.getElementById('manual-submit-btn');
      btn.disabled = true;
      try {
        const res = await AdminAPI.createActivity(payload);
        showToast('بازی / فعالیت با موفقیت ساخته و منتشر شد!', 'success');
        document.getElementById('manual-activity-form').reset();
        renderMultiClassPicker('m-classes-picker', []);
        document.getElementById('m-audio-preview').innerHTML = '';
        state.manualQuestions = [createEmptyQuestion('mcq4')];
        renderManualQuestions();
        switchSection('activities');
        if (res && res.activity && res.activity.share_code) {
          openShareLinkModal(res.activity);
        }
      } catch (err) {
        const errs = err.errors || [err.message];
        errBox.innerHTML = `<ul class="error-list">${errs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
      }
    });

    // JSON Importer controls
    document.getElementById('load-sample-btn').addEventListener('click', () => {
      const key = document.getElementById('json-sample-select').value;
      const sample = JSON_SAMPLES[key] || JSON_SAMPLES.mixed;
      document.getElementById('json-textarea').value = JSON.stringify(sample, null, 2);
      document.getElementById('json-preview').classList.add('hidden');
      document.getElementById('json-confirm-btn').classList.add('hidden');
      showJsonErrors([]);
    });

    document.getElementById('copy-sample-btn').addEventListener('click', async () => {
      const key = document.getElementById('json-sample-select').value;
      const sampleText = JSON.stringify(JSON_SAMPLES[key] || JSON_SAMPLES.mixed, null, 2);
      try {
        await navigator.clipboard.writeText(sampleText);
        showToast('نمونه JSON در کلیپ‌بورد کپی شد.', 'success');
      } catch {
        document.getElementById('json-textarea').value = sampleText;
        showToast('نمونه در کادر JSON قرار گرفت.', 'success');
      }
    });

    document.getElementById('json-file-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        document.getElementById('json-textarea').value = String(reader.result || '');
        validateJsonInput();
      };
      reader.readAsText(file, 'utf-8');
    });

    document.getElementById('json-audio-upload-btn').addEventListener('click', async () => {
      const fileInput = document.getElementById('json-audio-file');
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        showToast('فایل صوتی انتخاب نشده است.', 'error');
        return;
      }
      try {
        const res = await AdminAPI.uploadAudio(file);
        document.getElementById('json-audio-result').innerHTML =
          `آدرس آپلودشده: <code dir="ltr">${esc(res.audio_url)}</code>`;
        showToast('فایل صوتی آپلود شد! آدرس آن را در audio_url قرار دهید.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('json-validate-btn').addEventListener('click', validateJsonInput);
    document.getElementById('json-confirm-btn').addEventListener('click', confirmJsonImport);
    document.getElementById('json-clear-btn').addEventListener('click', () => {
      document.getElementById('json-textarea').value = '';
      document.getElementById('json-file-input').value = '';
      document.getElementById('json-preview').classList.add('hidden');
      document.getElementById('json-confirm-btn').classList.add('hidden');
      showJsonErrors([]);
      state.validatedJsonPayload = null;
    });

    // Students filters & Excel Import
    document.getElementById('students-class-filter').addEventListener('change', loadStudents);
    document.getElementById('students-search').addEventListener('input', renderStudents);

    const downloadTplBtn = document.getElementById('download-excel-tpl-btn');
    if (downloadTplBtn) {
      downloadTplBtn.addEventListener('click', async () => {
        downloadTplBtn.disabled = true;
        try {
          const blob = await AdminAPI.downloadStudentsTemplate();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'farno-students-template.xlsx';
          a.click();
          URL.revokeObjectURL(url);
          showToast('فایل نمونه اکسل دانلود شد.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          downloadTplBtn.disabled = false;
        }
      });
    }

    const getExcelImportOpts = (dryRun) => ({
      dryRun,
      updateExisting: document.getElementById('excel-update-existing').checked,
    });

    const clearExcelState = () => {
      const f = document.getElementById('excel-students-file');
      if (f) f.value = '';
      document.getElementById('excel-students-errors').classList.add('hidden');
      document.getElementById('excel-students-preview').classList.add('hidden');
      document.getElementById('excel-confirm-btn').classList.add('hidden');
    };

    const excelPreviewBtn = document.getElementById('excel-preview-btn');
    if (excelPreviewBtn) {
      excelPreviewBtn.addEventListener('click', async () => {
        const fileInput = document.getElementById('excel-students-file');
        const file = fileInput && fileInput.files ? fileInput.files[0] : null;
        const errBox = document.getElementById('excel-students-errors');
        const prevBox = document.getElementById('excel-students-preview');
        const confirmBtn = document.getElementById('excel-confirm-btn');

        errBox.classList.add('hidden');
        prevBox.classList.add('hidden');
        confirmBtn.classList.add('hidden');

        if (!file) {
          errBox.innerHTML = 'لطفاً ابتدا فایل اکسل (.xlsx، .xls یا .csv) را انتخاب کنید.';
          errBox.classList.remove('hidden');
          return;
        }

        excelPreviewBtn.disabled = true;
        try {
          const data = await AdminAPI.importStudentsExcel(file, getExcelImportOpts(true));
          const s = data.summary;
          prevBox.innerHTML = `
            <div class="alert alert-success" style="margin-bottom: 10px;">
              ✓ فایل اکسل معتبر است! مجموع <strong>${toFaNum(s.total)}</strong> دانش‌آموز (<strong>${toFaNum(s.new_count)}</strong> جدید و <strong>${toFaNum(s.existing_count)}</strong> موجود) در <strong>${toFaNum(s.classes.length)}</strong> کلاس آماده درج است.
            </div>
            <div class="table-wrap" style="max-height: 300px; overflow-y: auto;">
              <table>
                <thead>
                  <tr>
                    <th>ردیف</th>
                    <th>کد دانش‌آموزی</th>
                    <th>نام</th>
                    <th>نام خانوادگی</th>
                    <th>نام پدر</th>
                    <th>شماره موبایل</th>
                    <th>کلاس</th>
                    <th>وضعیت</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.students
                    .map(
                      (st) => `
                    <tr>
                      <td>${toFaNum(st.row_number)}</td>
                      <td dir="ltr" style="text-align: right;"><code>${esc(st.student_code)}</code></td>
                      <td>${esc(st.first_name)}</td>
                      <td>${esc(st.last_name)}</td>
                      <td>${esc(st.father_name || '—')}</td>
                      <td dir="ltr" style="text-align: right;">${esc(st.mobile || '—')}</td>
                      <td><span class="badge badge-blue">${esc(st.class_name)}</span></td>
                      <td>${st.exists_in_db ? '<span class="badge badge-amber">موجود (به‌روزرسانی)</span>' : '<span class="badge badge-green">جدید</span>'}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `;
          prevBox.classList.remove('hidden');
          confirmBtn.classList.remove('hidden');
          showToast('پیش‌نمایش فایل اکسل آماده شد.', 'success');
        } catch (err) {
          const errs = err.errors || [err.message];
          errBox.innerHTML = `<strong>خطاهای فایل اکسل:</strong><ul class="error-list">${errs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
          errBox.classList.remove('hidden');
        } finally {
          excelPreviewBtn.disabled = false;
        }
      });
    }

    const excelConfirmBtn = document.getElementById('excel-confirm-btn');
    if (excelConfirmBtn) {
      excelConfirmBtn.addEventListener('click', async () => {
        const fileInput = document.getElementById('excel-students-file');
        const file = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (!file) return;

        excelConfirmBtn.disabled = true;
        try {
          const res = await AdminAPI.importStudentsExcel(file, getExcelImportOpts(false));
          showToast(res.message || 'دانش‌آموزان با موفقیت درج شدند!', 'success');
          clearExcelState();
          await refreshClasses();
          await loadStudents();
        } catch (err) {
          const errBox = document.getElementById('excel-students-errors');
          const errs = err.errors || [err.message];
          errBox.innerHTML = `<ul class="error-list">${errs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
          errBox.classList.remove('hidden');
        } finally {
          excelConfirmBtn.disabled = false;
        }
      });
    }

    const excelClearBtn = document.getElementById('excel-clear-btn');
    if (excelClearBtn) {
      excelClearBtn.addEventListener('click', clearExcelState);
    }

    // Attempts selector, Excel & CSV
    document.getElementById('attempts-activity-select').addEventListener('change', (e) => {
      loadAttemptsForActivity(Number(e.target.value));
    });
    document.getElementById('export-csv-btn').addEventListener('click', exportAttemptsCsv);
    const exportXlsxBtn = document.getElementById('export-public-xlsx-btn');
    if (exportXlsxBtn) {
      exportXlsxBtn.addEventListener('click', async () => {
        const data = state.currentAttemptsData;
        if (!data || !data.activity) return;
        exportXlsxBtn.disabled = true;
        try {
          const { blob, ext } = await AdminAPI.downloadPublicAttemptsExcel(data.activity.id);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `scores-${data.activity.share_code || data.activity.id}.${ext}`;
          a.click();
          URL.revokeObjectURL(url);
          showToast('فایل امتیازات دانلود شد.', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          exportXlsxBtn.disabled = false;
        }
      });
    }

    const teacherQuickCreateBtn = document.getElementById('teacher-quick-create-btn');
    if (teacherQuickCreateBtn) {
      teacherQuickCreateBtn.addEventListener('click', () => switchSection('create'));
    }

    // Share Link Modal events
    const shareClose = document.getElementById('share-modal-close');
    const shareDone = document.getElementById('share-modal-done');
    if (shareClose) shareClose.addEventListener('click', closeShareLinkModal);
    if (shareDone) shareDone.addEventListener('click', closeShareLinkModal);
    const shareCopyUrl = document.getElementById('share-modal-copy-url');
    if (shareCopyUrl) {
      shareCopyUrl.addEventListener('click', () => {
        const url = document.getElementById('share-modal-url').value;
        copyToClipboard(url, 'لینک مستقیم بازی کپی شد!');
      });
    }
    const shareCopyCode = document.getElementById('share-modal-copy-code');
    if (shareCopyCode) {
      shareCopyCode.addEventListener('click', () => {
        const code = document.getElementById('share-modal-code').textContent;
        copyToClipboard(code, `کد بازی (${code}) کپی شد!`);
      });
    }
    const shareCopyMsg = document.getElementById('share-modal-copy-msg');
    if (shareCopyMsg) {
      shareCopyMsg.addEventListener('click', () => {
        const act = state.shareModalActivity;
        if (!act) return;
        const url = buildActivityPlayUrl(act.share_code);
        const msg =
          `🎮 دعوت به بازی آموزشی «${act.title}»\n` +
          `👨‍🏫 طراح: ${state.user ? state.user.fullname : 'معلم'}\n` +
          `🔗 لینک مستقیم ورود: ${url}\n` +
          `🔑 کد بازی: ${act.share_code}\n` +
          `روی لینک بزنید، نام خود را بنویسید، بازی کنید و امتیازتان را ثبت کنید! 🏆`;
        copyToClipboard(msg, 'متن آماده دعوت‌نامه کپی شد! در شاد/ایتا/تلگرام ارسال کنید.');
      });
    }
    const shareRegen = document.getElementById('share-modal-regen');
    if (shareRegen) {
      shareRegen.addEventListener('click', async () => {
        const act = state.shareModalActivity;
        if (!act) return;
        if (!confirm('کد جدید ساخته شود؟ لینک قبلی از کار می‌افتد.')) return;
        try {
          const res = await AdminAPI.regenerateShareCode(act.id);
          act.share_code = res.share_code;
          openShareLinkModal(act);
          showToast(res.message || 'لینک جدید ساخته شد.', 'success');
          loadAdminActivities();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    // Classes Section Events
    document.getElementById('classes-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('classes-new-name');
      const name = input.value.trim();
      if (!name) return;
      try {
        const res = await AdminAPI.addClass(name);
        input.value = '';
        showToast(res.message || `کلاس «${name}» ایجاد شد.`, 'success');
        await loadAdminClasses();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('class-students-search').addEventListener('input', renderClassStudents);
    document.getElementById('class-students-close-btn').addEventListener('click', closeClassStudentsPanel);

    // Edit Class Modal
    document.getElementById('edit-class-close').addEventListener('click', closeEditClassModal);
    document.getElementById('edit-class-cancel').addEventListener('click', closeEditClassModal);
    document.getElementById('edit-class-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = Number(document.getElementById('edit-class-id').value);
      const name = document.getElementById('edit-class-name').value.trim();
      if (!name) return;
      try {
        const res = await AdminAPI.updateClass(id, name);
        showToast(res.message || 'نام کلاس ویرایش شد.', 'success');
        closeEditClassModal();
        await loadAdminClasses();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Create Teacher Form (Admin only)
    const teacherForm = document.getElementById('teacher-create-form');
    if (teacherForm) {
      teacherForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await AdminAPI.createTeacher({
            fullname: document.getElementById('t-fullname').value.trim(),
            username: document.getElementById('t-username').value.trim(),
            password: document.getElementById('t-password').value,
          });
          showToast(res.message || 'حساب دبیر ایجاد شد.', 'success');
          teacherForm.reset();
          loadTeachers();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    // Reset Password Modal (Student or Teacher)
    document.getElementById('reset-pass-close').addEventListener('click', closeResetPasswordModal);
    document.getElementById('reset-pass-cancel').addEventListener('click', closeResetPasswordModal);
    document.getElementById('reset-pass-gen-btn').addEventListener('click', () => {
      const rand = String(Math.floor(100000 + Math.random() * 900000));
      document.getElementById('reset-pass-input').value = rand;
    });
    document.getElementById('reset-password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const uid = Number(document.getElementById('reset-pass-uid').value);
      const pass = document.getElementById('reset-pass-input').value;
      try {
        const res =
          state.resetPasswordRole === 'teacher'
            ? await AdminAPI.resetTeacherPassword(uid, pass)
            : await AdminAPI.resetStudentPassword(uid, pass);
        showToast(res.message || 'رمز عبور جدید ثبت شد.', 'success');
        closeResetPasswordModal();
        if (state.resetPasswordRole === 'student') {
          loadStudents();
          if (state.selectedClass) loadClassStudents(state.selectedClass.id);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Activity Preview & Interactive Test Modal
    document.getElementById('act-test-close').addEventListener('click', closeActivityTestModal);
    document.querySelectorAll('#act-test-mode-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state.testSession) return;
        state.testSession.mode = btn.dataset.tmode;
        document
          .querySelectorAll('#act-test-mode-pills .pill-btn')
          .forEach((b) => b.classList.toggle('active', b === btn));
        renderActivityTestBody();
      });
    });

    // Game Preview Modal
    document.getElementById('game-preview-close').addEventListener('click', closeGamePreview);

    // Edit Modal
    document.getElementById('edit-modal-close').addEventListener('click', closeEditModal);
    document.getElementById('edit-cancel-btn').addEventListener('click', closeEditModal);
    document.getElementById('edit-activity-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = Number(document.getElementById('edit-id').value);
      try {
        await AdminAPI.updateActivity(id, {
          title: document.getElementById('edit-title').value.trim(),
          description: document.getElementById('edit-desc').value.trim(),
          class_names: getSelectedClassesFromPicker('edit-classes-picker'),
          game_template: document.getElementById('edit-game').value || null,
          time_limit: Number(document.getElementById('edit-time').value) || 0,
          audio_url: document.getElementById('edit-audio-url').value.trim() || null,
          is_active: document.getElementById('edit-active').checked,
        });
        showToast('تغییرات فعالیت ذخیره شد.', 'success');
        closeEditModal();
        loadAdminActivities();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function init() {
    const token = AdminAPI.getToken();
    if (!token) {
      window.location.href = '/';
      return;
    }

    try {
      const { user } = await AdminAPI.me();
      if (user.role !== 'admin' && user.role !== 'teacher') {
        window.location.href = '/';
        return;
      }
      state.user = user;
      document.getElementById('admin-fullname').textContent = user.fullname;
      const roleTag = document.getElementById('admin-role-tag');
      const brandTitle = document.getElementById('panel-brand-title');
      const brandSub = document.getElementById('panel-brand-sub');
      if (user.role === 'teacher') {
        if (roleTag) roleTag.textContent = user.subject ? `معلم • ${user.subject}` : 'معلم';
        if (brandTitle) brandTitle.textContent = 'پنل اختصاصی معلم';
        if (brandSub) brandSub.textContent = 'پلتفرم آزاد بازی‌ساز فرنو';
        document.title = 'پنل معلم — پلتفرم بازی‌ساز آموزشی فرنو';
        document.querySelectorAll('.admin-only-el').forEach((el) => el.classList.add('hidden'));
      } else {
        if (roleTag) roleTag.textContent = 'مدیر کل';
      }
    } catch {
      AdminAPI.clearToken();
      window.location.href = '/';
      return;
    }

    bindEvents();
    await loadGames();
    await loadDashboard();
  }

  init();
})();
