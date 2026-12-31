/**
 * Farno Open Teacher Platform — Cloudflare Pages Advanced Worker (_worker.js)
 * Zero external dependencies. Runs on Cloudflare Pages + D1 (SQLite) — 100% Free Tier compatible!
 */
import {
  normalizeUsername,
  normalizeShareCode,
  generateShareCode,
  randomHex,
  hashPassword,
  verifyPassword,
  signJwt,
  verifyJwt,
} from './lib/crypto.js';
import {
  inferQuestionType,
  sanitizeQuestionForStudent,
  gradeSubmission,
  validateSingleActivity,
  validateImportPayload,
} from './lib/grading.js';
import { renderGameHtmlFromTemplate } from './lib/games.js';

let schemaReadyPromise = null;
let cachedJwtSecret = null;
let cachedGamesManifest = null;

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function htmlRes(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function ensureSchema(env) {
  if (!env || !env.DB) {
    throw new Error('دیتابیس D1 (با نام متغیر DB) در تنظیمات Cloudflare Pages متصل نشده است.');
  }
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const db = env.DB;
      const statements = [
        `CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fullname TEXT NOT NULL,
          username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
          class_name TEXT,
          subject TEXT,
          is_activated INTEGER NOT NULL DEFAULT 1,
          must_set_password INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS activities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          type TEXT NOT NULL DEFAULT 'mixed' CHECK(type IN ('mixed', 'tf', 'mcq4', 'multi', 'short', 'audio')),
          class_name TEXT,
          audio_url TEXT,
          game_template TEXT,
          share_code TEXT UNIQUE,
          public_enabled INTEGER NOT NULL DEFAULT 1,
          time_limit INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          max_score REAL NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS questions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
          order_index INTEGER NOT NULL,
          type TEXT,
          prompt TEXT NOT NULL,
          options_json TEXT,
          correct_json TEXT NOT NULL,
          score REAL NOT NULL DEFAULT 1
        )`,
        `CREATE TABLE IF NOT EXISTS public_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
          student_name TEXT NOT NULL,
          student_group TEXT DEFAULT '',
          answers_json TEXT NOT NULL,
          score REAL NOT NULL,
          max_score REAL NOT NULL,
          percentage REAL NOT NULL DEFAULT 0,
          correct_count INTEGER NOT NULL DEFAULT 0,
          total_questions INTEGER NOT NULL DEFAULT 0,
          submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_activities_created_by ON activities(created_by)`,
        `CREATE INDEX IF NOT EXISTS idx_activities_share_code ON activities(share_code)`,
        `CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index)`,
        `CREATE INDEX IF NOT EXISTS idx_public_attempts_activity ON public_attempts(activity_id, score DESC, submitted_at ASC)`,
      ];

      for (const sql of statements) {
        await db.prepare(sql).run();
      }

      // Seed default admin if none exists
      const adminRow = await db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
      if (!adminRow) {
        const adminUser = normalizeUsername(env.FARNO_ADMIN_USER || 'admin') || 'admin';
        const adminPass = env.FARNO_ADMIN_PASS || 'admin123';
        const hash = await hashPassword(adminPass);
        await db
          .prepare(
            `INSERT OR IGNORE INTO users (fullname, username, password_hash, role, class_name, subject, is_activated, must_set_password)
             VALUES (?, ?, ?, 'admin', NULL, NULL, 1, 0)`
          )
          .bind('مدیر سامانه فرنو', adminUser, hash)
          .run();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

async function getJwtSecret(env) {
  if (env.FARNO_JWT_SECRET && String(env.FARNO_JWT_SECRET).trim()) {
    return String(env.FARNO_JWT_SECRET).trim();
  }
  if (cachedJwtSecret) return cachedJwtSecret;

  const row = await env.DB.prepare("SELECT value FROM app_meta WHERE key = 'jwt_secret'").first();
  if (row && row.value) {
    cachedJwtSecret = row.value;
    return cachedJwtSecret;
  }
  const generated = randomHex(32);
  await env.DB.prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('jwt_secret', ?)")
    .bind(generated)
    .run();
  const saved = await env.DB.prepare("SELECT value FROM app_meta WHERE key = 'jwt_secret'").first();
  cachedJwtSecret = (saved && saved.value) || generated;
  return cachedJwtSecret;
}

async function getGamesManifest(env, requestUrl) {
  if (cachedGamesManifest) return cachedGamesManifest;
  try {
    const assetUrl = new URL('/games-manifest.json', requestUrl);
    const res = await env.ASSETS.fetch(new Request(assetUrl.toString()));
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        cachedGamesManifest = data;
        return cachedGamesManifest;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function serializeUser(row) {
  return {
    id: row.id,
    fullname: row.fullname,
    username: row.username,
    role: row.role,
    class_name: row.class_name || null,
    subject: row.subject || null,
    is_activated: row.is_activated === undefined ? true : Boolean(row.is_activated),
    must_set_password: Boolean(row.must_set_password),
    created_at: row.created_at,
  };
}

async function authenticateRequest(request, env, allowQueryToken = false) {
  const authHeader = request.headers.get('authorization') || '';
  const parts = authHeader.split(' ');
  let token = parts.length === 2 && parts[0].toLowerCase() === 'bearer' ? parts[1] : null;
  if (!token && allowQueryToken) {
    const url = new URL(request.url);
    token = url.searchParams.get('token');
  }
  if (!token) return null;

  const secret = await getJwtSecret(env);
  const payload = await verifyJwt(token, secret);
  if (!payload || !payload.id) return null;

  const user = await env.DB.prepare(
    `SELECT id, fullname, username, role, class_name, subject, is_activated, must_set_password, created_at
     FROM users WHERE id = ?`
  )
    .bind(payload.id)
    .first();
  if (!user) return null;
  return serializeUser(user);
}

async function allocateUniqueShareCode(db) {
  for (let tries = 0; tries < 10; tries++) {
    const code = generateShareCode(tries < 5 ? 6 : 8);
    const exists = await db.prepare('SELECT id FROM activities WHERE share_code = ?').bind(code).first();
    if (!exists) return code;
  }
  return generateShareCode(10);
}

async function insertValidatedActivities(db, validatedActivities, creatorId) {
  const created = [];
  for (const act of validatedActivities) {
    const shareCode = await allocateUniqueShareCode(db);
    const res = await db
      .prepare(
        `INSERT INTO activities (title, description, type, class_name, audio_url, game_template, share_code, public_enabled, time_limit, is_active, max_score, created_by)
         VALUES (?, ?, ?, NULL, ?, ?, ?, 1, ?, ?, ?, ?)`
      )
      .bind(
        act.title,
        act.description,
        act.type,
        act.audio_url,
        act.game_template || null,
        shareCode,
        act.time_limit,
        act.is_active,
        act.max_score,
        creatorId || null
      )
      .run();

    const activityId = Number(res.meta.last_row_id);
    for (const q of act.questions) {
      await db
        .prepare(
          `INSERT INTO questions (activity_id, order_index, type, prompt, options_json, correct_json, score)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          activityId,
          q.order_index,
          q.type,
          q.prompt,
          q.options ? JSON.stringify(q.options) : null,
          JSON.stringify(q.correct),
          q.score
        )
        .run();
    }

    created.push({
      id: activityId,
      ...act,
      share_code: shareCode,
      share_url: `/play/${shareCode}`,
      public_enabled: true,
      class_names: [],
      class_name: null,
      question_count: act.questions.length,
    });
  }
  return created;
}

async function buildPublicLeaderboard(db, activityId, limit = 50) {
  const { results: rows } = await db
    .prepare(
      `SELECT id, student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
       FROM public_attempts
       WHERE activity_id = ?
       ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
    )
    .bind(activityId)
    .all();

  const byPlayer = new Map();
  for (const r of rows || []) {
    const key = `${String(r.student_name).trim().toLowerCase()}||${String(r.student_group || '').trim().toLowerCase()}`;
    const existing = byPlayer.get(key);
    if (!existing) {
      byPlayer.set(key, {
        best_attempt_id: r.id,
        student_name: r.student_name,
        student_group: r.student_group || '',
        best_score: Math.round(Number(r.score) * 100) / 100,
        max_score: Math.round(Number(r.max_score) * 100) / 100,
        best_percentage: Math.round(Number(r.percentage) * 100) / 100,
        correct_count: Number(r.correct_count) || 0,
        total_questions: Number(r.total_questions) || 0,
        attempts_count: 1,
        best_submitted_at: r.submitted_at,
      });
    } else {
      existing.attempts_count += 1;
    }
  }

  const ranked = Array.from(byPlayer.values()).sort((a, b) => {
    if (b.best_score !== a.best_score) return b.best_score - a.best_score;
    if (b.best_percentage !== a.best_percentage) return b.best_percentage - a.best_percentage;
    if (a.attempts_count !== b.attempts_count) return a.attempts_count - b.attempts_count;
    return String(a.best_submitted_at).localeCompare(String(b.best_submitted_at));
  });

  return ranked.slice(0, limit).map((item, idx) => ({
    rank: idx + 1,
    medal: idx === 0 ? 'gold' : idx === 1 ? 'silver' : idx === 2 ? 'bronze' : null,
    ...item,
  }));
}

async function renderGameFromAssets(env, requestUrl, gameId, activity, questionRows, user) {
  const games = await getGamesManifest(env, requestUrl);
  const game = games.find((g) => g.id === gameId);
  if (!game) return null;
  const assetUrl = new URL(`/games/${game.filename}`, requestUrl);
  const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString()));
  if (!assetRes.ok) return null;
  const rawHtml = await assetRes.text();
  return renderGameHtmlFromTemplate(rawHtml, game.id, activity, questionRows, user);
}

async function handleApi(request, env, url) {
  const method = request.method.toUpperCase();
  const pathname = url.pathname;

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  // Health & static catalog
  if (method === 'GET' && pathname === '/api/health') {
    return jsonRes({ status: 'ok', app: 'farno-cloudflare-pages' });
  }

  if (method === 'GET' && pathname === '/api/games') {
    const games = await getGamesManifest(env, request.url);
    return jsonRes({ games });
  }

  if (method === 'GET' && pathname === '/api/classes') {
    return jsonRes({ classes: [] });
  }

  await ensureSchema(env);
  const db = env.DB;

  // ===== AUTH ROUTES =====
  if (method === 'POST' && pathname === '/api/register') {
    return jsonRes(
      { error: 'برای ثبت‌نام معلمان از تب «ثبت‌نام معلم» و برای دانش‌آموزان از لینک یا کد بازی استفاده کنید.' },
      403
    );
  }

  if (method === 'POST' && pathname === '/api/teachers/register') {
    const body = (await readJsonBody(request)) || {};
    const fullname = typeof body.fullname === 'string' ? body.fullname.trim().replace(/\s+/g, ' ') : '';
    const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 80) : null;

    if (!fullname || fullname.length < 2) {
      return jsonRes({ error: 'نام و نام خانوادگی معلم باید حداقل ۲ کاراکتر باشد.' }, 400);
    }
    const normalizedUsername = normalizeUsername(rawUsername);
    if (!normalizedUsername || normalizedUsername.length < 3) {
      return jsonRes({ error: 'نام کاربری یا ایمیل باید حداقل ۳ کاراکتر باشد.' }, 400);
    }
    if (normalizedUsername.length > 80) {
      return jsonRes({ error: 'نام کاربری نباید بیش از ۸۰ کاراکتر باشد.' }, 400);
    }
    if (password.length < 4) {
      return jsonRes({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' }, 400);
    }

    const exists = await db
      .prepare('SELECT id FROM users WHERE LOWER(username) = ?')
      .bind(normalizedUsername)
      .first();
    if (exists) {
      return jsonRes(
        { error: 'این نام کاربری یا ایمیل قبلاً ثبت شده است. لطفاً وارد شوید یا نام دیگری انتخاب کنید.' },
        409
      );
    }

    const hash = await hashPassword(password);
    const ins = await db
      .prepare(
        `INSERT INTO users (fullname, username, password_hash, role, class_name, subject, is_activated, must_set_password)
         VALUES (?, ?, ?, 'teacher', NULL, ?, 1, 0)`
      )
      .bind(fullname, normalizedUsername, hash, subject || null)
      .run();

    const userRow = await db
      .prepare(
        'SELECT id, fullname, username, role, class_name, subject, is_activated, must_set_password, created_at FROM users WHERE id = ?'
      )
      .bind(Number(ins.meta.last_row_id))
      .first();
    const user = serializeUser(userRow);
    const secret = await getJwtSecret(env);
    const token = await signJwt({ id: user.id, username: user.username, role: user.role }, secret);

    return jsonRes(
      { message: 'حساب معلم با موفقیت ساخته شد! به داشبورد خود خوش آمدید.', token, user },
      201
    );
  }

  if (method === 'POST' && pathname === '/api/login') {
    const body = (await readJsonBody(request)) || {};
    const username = normalizeUsername(body.username || '');
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return jsonRes({ error: 'نام کاربری و رمز عبور الزامی هستند.' }, 400);
    }

    const userRow = await db
      .prepare('SELECT * FROM users WHERE LOWER(username) = ?')
      .bind(username)
      .first();
    if (!userRow) {
      return jsonRes({ error: 'نام کاربری یا رمز عبور نادرست است.' }, 401);
    }

    const valid = await verifyPassword(password, userRow.password_hash);
    if (!valid) {
      return jsonRes({ error: 'نام کاربری یا رمز عبور نادرست است.' }, 401);
    }

    const user = serializeUser(userRow);
    const secret = await getJwtSecret(env);
    const token = await signJwt({ id: user.id, username: user.username, role: user.role }, secret);
    return jsonRes({ token, user });
  }

  if (method === 'GET' && pathname === '/api/me') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    return jsonRes({ user });
  }

  if (method === 'PUT' && pathname === '/api/me/password') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    const body = (await readJsonBody(request)) || {};
    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    if (newPassword.length < 4) {
      return jsonRes({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' }, 400);
    }
    const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
    if (!(await verifyPassword(currentPassword, row.password_hash))) {
      return jsonRes({ error: 'رمز عبور فعلی نادرست است.' }, 400);
    }
    const nextHash = await hashPassword(newPassword);
    await db.prepare('UPDATE users SET password_hash = ?, must_set_password = 0 WHERE id = ?').bind(nextHash, user.id).run();
    return jsonRes({ message: 'رمز عبور با موفقیت تغییر یافت.', user: { ...user, must_set_password: false } });
  }

  // ===== PUBLIC PLAY ROUTES (/api/play/:code...) =====
  const playMatch = pathname.match(/^\/api\/play\/([^/]+)(?:\/(game|submit|game-complete|leaderboard))?$/i);
  if (playMatch) {
    const code = normalizeShareCode(decodeURIComponent(playMatch[1]));
    const subAction = playMatch[2] ? playMatch[2].toLowerCase() : null;

    const activity = await db
      .prepare(
        `SELECT a.*, u.fullname AS teacher_name, u.subject AS teacher_subject
         FROM activities a
         LEFT JOIN users u ON u.id = a.created_by
         WHERE UPPER(a.share_code) = ?`
      )
      .bind(code)
      .first();

    if (!activity) {
      return subAction === 'game'
        ? new Response('بازی یا فعالیت با این کد یافت نشد.', { status: 404 })
        : jsonRes({ error: 'بازی یا فعالیت با این کد یافت نشد. لطفاً لینک یا کد را بررسی کنید.' }, 404);
    }
    if (!activity.is_active || Number(activity.public_enabled) === 0) {
      return subAction === 'game'
        ? new Response('این بازی توسط معلم غیرفعال شده است.', { status: 403 })
        : jsonRes({ error: 'این بازی در حال حاضر توسط معلم غیرفعال شده است.' }, 403);
    }

    if (method === 'GET' && !subAction) {
      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activity.id)
        .all();
      const questions = (qRows || []).map((q) => sanitizeQuestionForStudent(q, activity.type));
      for (let i = questions.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [questions[i], questions[j]] = [questions[j], questions[i]];
      }
      const games = await getGamesManifest(env, request.url);
      const gameMeta = activity.game_template ? games.find((g) => g.id === activity.game_template) : null;
      const leaderboard = await buildPublicLeaderboard(db, activity.id, 20);
      const cntRow = await db
        .prepare('SELECT COUNT(*) AS cnt FROM public_attempts WHERE activity_id = ?')
        .bind(activity.id)
        .first();

      return jsonRes({
        activity: {
          id: activity.id,
          share_code: activity.share_code,
          title: activity.title,
          description: activity.description || '',
          type: activity.type,
          audio_url: activity.audio_url || null,
          game_template: activity.game_template || null,
          game_info: gameMeta ? { id: gameMeta.id, title: gameMeta.title, icon: gameMeta.icon } : null,
          time_limit: Number(activity.time_limit) || 0,
          max_score: Number(activity.max_score) || 0,
          question_count: (qRows || []).length,
          teacher_name: activity.teacher_name || 'معلم',
          teacher_subject: activity.teacher_subject || null,
          created_at: activity.created_at,
        },
        questions,
        leaderboard,
        total_attempts: Number(cntRow?.cnt) || 0,
      });
    }

    if (method === 'GET' && subAction === 'leaderboard') {
      const leaderboard = await buildPublicLeaderboard(db, activity.id, 50);
      return jsonRes({ share_code: activity.share_code, title: activity.title, leaderboard });
    }

    if (method === 'GET' && subAction === 'game') {
      if (!activity.game_template) {
        return new Response('برای این فعالیت قالب بازی تعریف نشده است.', { status: 400 });
      }
      const studentName = (url.searchParams.get('student_name') || '').trim().slice(0, 80) || 'دانش‌آموز';
      const studentGroup = (url.searchParams.get('student_group') || '').trim().slice(0, 60);
      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activity.id)
        .all();

      const html = await renderGameFromAssets(env, request.url, activity.game_template, activity, qRows || [], {
        fullname: studentName,
        class_name: studentGroup || activity.teacher_name || 'فرنو',
      });
      if (!html) return new Response('فایل قالب بازی یافت نشد.', { status: 404 });
      return htmlRes(html);
    }

    if (method === 'POST' && (subAction === 'submit' || subAction === 'game-complete')) {
      const body = (await readJsonBody(request)) || {};
      const studentName = typeof body.student_name === 'string' ? body.student_name.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
      const studentGroup = typeof body.student_group === 'string' ? body.student_group.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
      if (!studentName || studentName.length < 2) {
        return jsonRes({ error: 'لطفاً نام و نام خانوادگی خود را وارد کنید (حداقل ۲ حرف).' }, 400);
      }

      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activity.id)
        .all();
      const questionRows = qRows || [];
      if (questionRows.length === 0) {
        return jsonRes({ error: 'این فعالیت هیچ سوالی ندارد.' }, 400);
      }

      let finalScore = 0;
      let finalMaxScore = 0;
      let finalPercentage = 0;
      let finalCorrectCount = 0;
      let normalizedAnswers = {};

      if (subAction === 'submit') {
        const graded = gradeSubmission(activity, questionRows, body.answers);
        finalScore = graded.score;
        finalMaxScore = graded.max_score;
        finalPercentage = graded.percentage;
        finalCorrectCount = graded.details.filter((d) => d.is_correct).length;
        normalizedAnswers = graded.normalizedAnswers;
      } else {
        if (!activity.game_template) {
          return jsonRes({ error: 'این فعالیت در حالت بازی تعریف نشده است.' }, 400);
        }
        const rawAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};
        const translatedAnswers = {};
        for (const q of questionRows) {
          const rawVal = rawAnswers[q.id] !== undefined ? rawAnswers[q.id] : rawAnswers[String(q.id)];
          if (rawVal === undefined || rawVal === null) continue;
          const opts = q.options_json ? JSON.parse(q.options_json) : null;
          const correct = JSON.parse(q.correct_json);
          const qType = inferQuestionType(activity.type, correct, opts, q.type);
          if (qType === 'tf') translatedAnswers[String(q.id)] = Number(rawVal) === 0;
          else if (qType === 'mcq4') translatedAnswers[String(q.id)] = Number(rawVal);
          else if (qType === 'multi') translatedAnswers[String(q.id)] = Number(rawVal) === 0 ? correct : [];
          else if (qType === 'short') translatedAnswers[String(q.id)] = Number(rawVal) === 0 ? correct : '';
        }
        const graded = gradeSubmission(activity, questionRows, translatedAnswers);
        finalScore = graded.score;
        finalMaxScore = graded.max_score;
        finalPercentage = graded.percentage;
        finalCorrectCount = graded.details.filter((d) => d.is_correct).length;
        normalizedAnswers = graded.normalizedAnswers;

        const summary = body.game_summary && typeof body.game_summary === 'object' ? body.game_summary : null;
        if (Object.keys(translatedAnswers).length === 0 && summary && finalMaxScore > 0) {
          let ratio = null;
          if (typeof summary.correct_count === 'number' && typeof summary.total_questions === 'number' && summary.total_questions > 0) {
            ratio = Math.max(0, Math.min(1, summary.correct_count / summary.total_questions));
            finalCorrectCount = Math.max(0, Math.min(questionRows.length, Math.round(summary.correct_count)));
          } else if (typeof summary.accuracy === 'number' && Number.isFinite(summary.accuracy)) {
            ratio = Math.max(0, Math.min(1, summary.accuracy / 100));
            finalCorrectCount = Math.round(ratio * questionRows.length);
          }
          if (ratio !== null) {
            finalScore = Math.round(ratio * finalMaxScore * 100) / 100;
            finalPercentage = Math.round(ratio * 10000) / 100;
          }
        }
      }

      const ins = await db
        .prepare(
          `INSERT INTO public_attempts
            (activity_id, student_name, student_group, answers_json, score, max_score, percentage, correct_count, total_questions)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          activity.id,
          studentName,
          studentGroup,
          JSON.stringify(normalizedAnswers),
          finalScore,
          finalMaxScore,
          finalPercentage,
          finalCorrectCount,
          questionRows.length
        )
        .run();

      const saved = await db
        .prepare('SELECT * FROM public_attempts WHERE id = ?')
        .bind(Number(ins.meta.last_row_id))
        .first();
      const leaderboard = await buildPublicLeaderboard(db, activity.id, 30);
      const myRankEntry = leaderboard.find(
        (item) =>
          item.student_name.trim().toLowerCase() === studentName.toLowerCase() &&
          item.student_group.trim().toLowerCase() === studentGroup.toLowerCase()
      );

      return jsonRes(
        {
          attempt_id: saved.id,
          student_name: saved.student_name,
          student_group: saved.student_group,
          score: Number(saved.score),
          max_score: Number(saved.max_score),
          percentage: Number(saved.percentage),
          correct_count: Number(saved.correct_count),
          total_questions: Number(saved.total_questions),
          submitted_at: saved.submitted_at,
          rank: myRankEntry ? myRankEntry.rank : null,
          total_players: leaderboard.length,
          leaderboard,
        },
        201
      );
    }
  }

  // ===== STAFF GAME PREVIEW (/api/activities/:id/game) =====
  const actGameMatch = pathname.match(/^\/api\/activities\/(\d+)\/game$/i);
  if (method === 'GET' && actGameMatch) {
    const user = await authenticateRequest(request, env, true);
    if (!user || (user.role !== 'admin' && user.role !== 'teacher')) {
      return new Response('دسترسی غیرمجاز است.', { status: 401 });
    }
    const activityId = Number(actGameMatch[1]);
    const activity = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
    if (!activity) return new Response('فعالیت یافت نشد.', { status: 404 });
    if (user.role === 'teacher' && activity.created_by !== user.id) {
      return new Response('شما فقط به بازی‌های خودتان دسترسی دارید.', { status: 403 });
    }
    if (!activity.game_template) return new Response('قالب بازی تعریف نشده است.', { status: 400 });
    const { results: qRows } = await db
      .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
      .bind(activityId)
      .all();
    const html = await renderGameFromAssets(env, request.url, activity.game_template, activity, qRows || [], user);
    if (!html) return new Response('فایل بازی یافت نشد.', { status: 404 });
    return htmlRes(html);
  }

  // Graceful empty leaderboard endpoint
  if (method === 'GET' && pathname === '/api/ladderboard') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    return jsonRes({ entries: [] });
  }

  // ===== STAFF / TEACHER DASHBOARD ROUTES (/api/admin/*) =====
  if (pathname.startsWith('/api/admin')) {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است. لطفاً وارد شوید.' }, 401);
    if (user.role !== 'admin' && user.role !== 'teacher') {
      return jsonRes({ error: 'دسترسی فقط برای معلمان و مدیر سامانه مجاز است.' }, 403);
    }
    const isTeacher = user.role === 'teacher';

    // GET /api/admin/stats
    if (method === 'GET' && pathname === '/api/admin/stats') {
      const teacherCount = (await db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'teacher'").first())?.count || 0;
      const activityCount = isTeacher
        ? (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM activities').first())?.count || 0;
      const activeActivityCount = isTeacher
        ? (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1 AND created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1').first())?.count || 0;
      const publicAttemptCount = isTeacher
        ? (await db.prepare('SELECT COUNT(pa.id) AS count FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE a.created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM public_attempts').first())?.count || 0;
      const publicPlayerCount = isTeacher
        ? (await db.prepare("SELECT COUNT(DISTINCT LOWER(TRIM(pa.student_name)) || '||' || LOWER(TRIM(COALESCE(pa.student_group, '')))) AS count FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE a.created_by = ?").bind(user.id).first())?.count || 0
        : (await db.prepare("SELECT COUNT(DISTINCT LOWER(TRIM(student_name)) || '||' || LOWER(TRIM(COALESCE(student_group, '')))) AS count FROM public_attempts").first())?.count || 0;

      const avgRow = isTeacher
        ? await db.prepare('SELECT COALESCE(SUM(pa.score), 0) AS s, COALESCE(SUM(pa.max_score), 0) AS m FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE a.created_by = ?').bind(user.id).first()
        : await db.prepare('SELECT COALESCE(SUM(score), 0) AS s, COALESCE(SUM(max_score), 0) AS m FROM public_attempts').first();
      const avgPercentage = avgRow && avgRow.m > 0 ? Math.round((avgRow.s / avgRow.m) * 10000) / 100 : 0;

      const recentQuery = isTeacher
        ? db.prepare(`SELECT pa.id, pa.activity_id, a.title AS activity_title, a.share_code, pa.student_name, pa.student_group, pa.score, pa.max_score, pa.percentage, pa.submitted_at FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE a.created_by = ? ORDER BY pa.submitted_at DESC, pa.id DESC LIMIT 12`).bind(user.id)
        : db.prepare(`SELECT pa.id, pa.activity_id, a.title AS activity_title, a.share_code, pa.student_name, pa.student_group, pa.score, pa.max_score, pa.percentage, pa.submitted_at FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id ORDER BY pa.submitted_at DESC, pa.id DESC LIMIT 12`);
      const { results: recentRows } = await recentQuery.all();

      return jsonRes({
        students: 0,
        teachers: Number(teacherCount),
        activities: Number(activityCount),
        active_activities: Number(activeActivityCount),
        attempts: 0,
        public_attempts: Number(publicAttemptCount),
        public_players: Number(publicPlayerCount),
        recent_public_attempts: (recentRows || []).map((r) => ({
          ...r,
          score: Math.round(Number(r.score) * 100) / 100,
          max_score: Math.round(Number(r.max_score) * 100) / 100,
          percentage: Math.round(Number(r.percentage) * 100) / 100,
        })),
        classes_count: 0,
        classes: [],
        avg_percentage: avgPercentage,
        class_breakdown: [],
      });
    }

    // GET /api/admin/activities
    if (method === 'GET' && pathname === '/api/admin/activities') {
      const sql = `
        SELECT
          a.id, a.title, a.description, a.type, a.audio_url, a.game_template,
          a.share_code, COALESCE(a.public_enabled, 1) AS public_enabled,
          a.time_limit, a.is_active, a.max_score, a.created_by, a.created_at,
          creator.fullname AS creator_name, creator.role AS creator_role,
          (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count,
          (SELECT COUNT(*) FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_attempt_count,
          (SELECT COUNT(DISTINCT LOWER(TRIM(pa.student_name)) || '||' || LOWER(TRIM(COALESCE(pa.student_group, ''))))
           FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_participant_count,
          (SELECT COALESCE(AVG(pa.percentage), 0) FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_avg_percentage
        FROM activities a
        LEFT JOIN users creator ON creator.id = a.created_by
        ${isTeacher ? 'WHERE a.created_by = ?' : ''}
        ORDER BY a.created_at DESC, a.id DESC
      `;
      const stmt = isTeacher ? db.prepare(sql).bind(user.id) : db.prepare(sql);
      const { results: rows } = await stmt.all();

      return jsonRes({
        activities: (rows || []).map((r) => ({
          id: r.id,
          title: r.title,
          description: r.description,
          type: r.type,
          class_name: null,
          class_names: [],
          audio_url: r.audio_url,
          game_template: r.game_template || null,
          share_code: r.share_code || null,
          share_url: r.share_code ? `/play/${r.share_code}` : null,
          public_enabled: Boolean(r.public_enabled),
          time_limit: Number(r.time_limit) || 0,
          is_active: Boolean(r.is_active),
          max_score: Number(r.max_score) || 0,
          created_by: r.created_by || null,
          creator_name: r.creator_name || 'معلم',
          creator_role: r.creator_role || 'teacher',
          question_count: Number(r.question_count) || 0,
          participant_count: 0,
          attempt_count: 0,
          public_participant_count: Number(r.public_participant_count) || 0,
          public_attempt_count: Number(r.public_attempt_count) || 0,
          public_avg_percentage:
            Number(r.public_attempt_count) > 0 ? Math.round(Number(r.public_avg_percentage) * 100) / 100 : 0,
          avg_score: 0,
          avg_percentage: 0,
          created_at: r.created_at,
        })),
      });
    }

    // POST /api/admin/activities
    if (method === 'POST' && pathname === '/api/admin/activities') {
      const body = await readJsonBody(request);
      const games = await getGamesManifest(env, request.url);
      const validGameIds = new Set(games.map((g) => g.id));
      const validation = validateSingleActivity(body, validGameIds);
      if (validation.errors.length > 0) {
        return jsonRes({ error: 'خطا در اعتبارسنجی اطلاعات فعالیت.', errors: validation.errors }, 400);
      }
      const [created] = await insertValidatedActivities(db, [validation.normalized], user.id);
      return jsonRes({ message: 'فعالیت با موفقیت ایجاد شد.', activity: created }, 201);
    }

    // POST /api/admin/activities/import
    if (method === 'POST' && pathname === '/api/admin/activities/import') {
      const body = await readJsonBody(request);
      const dryRun = url.searchParams.get('dryRun') === 'true' || url.searchParams.get('dryRun') === '1' || body?.dryRun === true;
      const payload = body && body.payload !== undefined ? body.payload : body;
      const games = await getGamesManifest(env, request.url);
      const validGameIds = new Set(games.map((g) => g.id));
      const validation = validateImportPayload(payload, validGameIds);
      if (!validation.valid) {
        return jsonRes({ valid: false, error: 'ساختار JSON دارای خطا است.', errors: validation.errors }, 400);
      }
      if (dryRun) {
        return jsonRes({ valid: true, dryRun: true, count: validation.activities.length, activities: validation.activities });
      }
      const created = await insertValidatedActivities(db, validation.activities, user.id);
      return jsonRes(
        { valid: true, message: `${created.length} فعالیت با موفقیت ثبت شد.`, count: created.length, activities: created },
        201
      );
    }

    // /api/admin/activities/:id/...
    const actMatch = pathname.match(/^\/api\/admin\/activities\/(\d+)(?:\/(test-grade|regenerate-share-code|public-attempts))?(?:\/(export))?$/i);
    if (actMatch) {
      const activityId = Number(actMatch[1]);
      const sub = actMatch[2] ? actMatch[2].toLowerCase() : null;
      const sub2 = actMatch[3] ? actMatch[3].toLowerCase() : null;

      const activity = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
      if (!activity) return jsonRes({ error: 'فعالیت یافت نشد.' }, 404);
      if (isTeacher && activity.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط به فعالیت‌های خودتان دسترسی دارید.' }, 403);
      }

      if (method === 'GET' && !sub) {
        const { results: qRows } = await db
          .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
          .bind(activityId)
          .all();
        const questions = (qRows || []).map((q) => {
          const options = q.options_json ? JSON.parse(q.options_json) : null;
          const correct = JSON.parse(q.correct_json);
          return {
            id: q.id,
            order_index: q.order_index,
            type: inferQuestionType(activity.type, correct, options, q.type),
            prompt: q.prompt,
            options,
            correct,
            score: Number(q.score),
          };
        });
        return jsonRes({
          activity: {
            ...activity,
            share_url: activity.share_code ? `/play/${activity.share_code}` : null,
            class_name: null,
            class_names: [],
            is_active: Boolean(activity.is_active),
            public_enabled: Boolean(activity.public_enabled !== 0),
            max_score: Number(activity.max_score),
          },
          questions,
        });
      }

      if (method === 'PUT' && !sub) {
        const body = (await readJsonBody(request)) || {};
        const title = body.title !== undefined ? String(body.title).trim() : activity.title;
        if (!title) return jsonRes({ error: 'عنوان فعالیت نباید خالی باشد.' }, 400);
        const description = body.description !== undefined ? String(body.description).trim() : activity.description;
        let timeLimit = Number(activity.time_limit) || 0;
        if (body.time_limit !== undefined && body.time_limit !== null && body.time_limit !== '') {
          const t = Number(body.time_limit);
          if (!Number.isInteger(t) || t < 0) return jsonRes({ error: 'محدودیت زمانی نامعتبر است.' }, 400);
          timeLimit = t;
        }
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : activity.is_active;
        const publicEnabled = body.public_enabled !== undefined ? (body.public_enabled ? 1 : 0) : activity.public_enabled ?? 1;
        const audioUrl = body.audio_url !== undefined ? (String(body.audio_url || '').trim() || null) : activity.audio_url;
        let gameTemplate = activity.game_template || null;
        if (body.game_template !== undefined) {
          if (!body.game_template) {
            gameTemplate = null;
          } else {
            const games = await getGamesManifest(env, request.url);
            const clean = String(body.game_template).trim().replace(/\.html$/i, '');
            if (!games.some((g) => g.id === clean)) {
              return jsonRes({ error: `قالب بازی «${body.game_template}» یافت نشد.` }, 400);
            }
            gameTemplate = clean;
          }
        }

        await db
          .prepare(
            `UPDATE activities SET title = ?, description = ?, time_limit = ?, is_active = ?, public_enabled = ?, audio_url = ?, game_template = ? WHERE id = ?`
          )
          .bind(title, description, timeLimit, isActive, publicEnabled, audioUrl, gameTemplate, activityId)
          .run();

        const updated = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
        return jsonRes({
          message: 'فعالیت با موفقیت ویرایش شد.',
          activity: {
            ...updated,
            share_url: updated.share_code ? `/play/${updated.share_code}` : null,
            is_active: Boolean(updated.is_active),
            public_enabled: Boolean(updated.public_enabled !== 0),
            max_score: Number(updated.max_score),
            class_name: null,
            class_names: [],
          },
        });
      }

      if (method === 'DELETE' && !sub) {
        await db.prepare('DELETE FROM activities WHERE id = ?').bind(activityId).run();
        return jsonRes({ message: 'فعالیت با موفقیت حذف شد.', id: activityId });
      }

      if (method === 'POST' && sub === 'test-grade') {
        const body = (await readJsonBody(request)) || {};
        const { results: qRows } = await db
          .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
          .bind(activityId)
          .all();
        const graded = gradeSubmission(activity, qRows || [], body.answers);
        return jsonRes({
          score: graded.score,
          max_score: graded.max_score,
          percentage: graded.percentage,
          details: graded.details,
        });
      }

      if (method === 'POST' && sub === 'regenerate-share-code') {
        const newCode = await allocateUniqueShareCode(db);
        await db.prepare('UPDATE activities SET share_code = ?, public_enabled = 1 WHERE id = ?').bind(newCode, activityId).run();
        return jsonRes({
          message: 'لینک و کد اشتراک‌گذاری جدید ساخته شد.',
          share_code: newCode,
          share_url: `/play/${newCode}`,
        });
      }

      if (method === 'GET' && sub === 'public-attempts' && !sub2) {
        const { results: rows } = await db
          .prepare(
            `SELECT id, student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
             FROM public_attempts WHERE activity_id = ?
             ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
          )
          .bind(activityId)
          .all();
        return jsonRes({
          activity: {
            id: activity.id,
            title: activity.title,
            share_code: activity.share_code,
            share_url: activity.share_code ? `/play/${activity.share_code}` : null,
            max_score: Number(activity.max_score),
          },
          attempts: (rows || []).map((r) => ({
            ...r,
            student_group: r.student_group || '',
            score: Math.round(Number(r.score) * 100) / 100,
            max_score: Math.round(Number(r.max_score) * 100) / 100,
            percentage: Math.round(Number(r.percentage) * 100) / 100,
            correct_count: Number(r.correct_count) || 0,
            total_questions: Number(r.total_questions) || 0,
          })),
        });
      }

      if (method === 'GET' && sub === 'public-attempts' && sub2 === 'export') {
        const { results: rows } = await db
          .prepare(
            `SELECT student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
             FROM public_attempts WHERE activity_id = ?
             ORDER BY score DESC, percentage DESC, submitted_at ASC`
          )
          .bind(activityId)
          .all();

        const header = ['رتبه', 'نام دانش‌آموز', 'کلاس / گروه', 'امتیاز', 'بارم کل', 'درصد', 'تعداد صحیح', 'زمان ثبت'];
        const csvRows = (rows || []).map((r, idx) => [
          idx + 1,
          r.student_name,
          r.student_group || '',
          Math.round(Number(r.score) * 100) / 100,
          Math.round(Number(r.max_score) * 100) / 100,
          `${Math.round(Number(r.percentage) * 100) / 100}%`,
          `${Number(r.correct_count) || 0} از ${Number(r.total_questions) || 0}`,
          r.submitted_at,
        ]);
        const csv =
          '\uFEFF' +
          [header, ...csvRows]
            .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
            .join('\r\n');

        return new Response(csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="scores-${activity.share_code || activity.id}.csv"`,
          },
        });
      }
    }

    // DELETE /api/admin/public-attempts/:attemptId
    const delPubMatch = pathname.match(/^\/api\/admin\/public-attempts\/(\d+)$/i);
    if (method === 'DELETE' && delPubMatch) {
      const attemptId = Number(delPubMatch[1]);
      const row = await db
        .prepare('SELECT pa.id, a.created_by FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE pa.id = ?')
        .bind(attemptId)
        .first();
      if (!row) return jsonRes({ error: 'رکورد امتیاز یافت نشد.' }, 404);
      if (isTeacher && row.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط مجاز به حذف رکوردهای فعالیت‌های خودتان هستید.' }, 403);
      }
      await db.prepare('DELETE FROM public_attempts WHERE id = ?').bind(attemptId).run();
      return jsonRes({ message: 'رکورد امتیاز حذف شد.', id: attemptId });
    }

    // GET /api/admin/attempts/:activityId
    const attMatch = pathname.match(/^\/api\/admin\/attempts\/(\d+)$/i);
    if (method === 'GET' && attMatch) {
      const activityId = Number(attMatch[1]);
      const activity = await db
        .prepare('SELECT id, title, type, max_score, created_by, share_code FROM activities WHERE id = ?')
        .bind(activityId)
        .first();
      if (!activity) return jsonRes({ error: 'فعالیت یافت نشد.' }, 404);
      if (isTeacher && activity.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط به امتیازات فعالیت‌های خودتان دسترسی دارید.' }, 403);
      }
      const { results: pubRows } = await db
        .prepare(
          `SELECT id, student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
           FROM public_attempts WHERE activity_id = ?
           ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
        )
        .bind(activityId)
        .all();

      return jsonRes({
        activity: {
          ...activity,
          share_url: activity.share_code ? `/play/${activity.share_code}` : null,
          max_score: Number(activity.max_score),
        },
        attempts: [],
        public_attempts: (pubRows || []).map((r) => ({
          ...r,
          student_group: r.student_group || '',
          score: Math.round(Number(r.score) * 100) / 100,
          max_score: Math.round(Number(r.max_score) * 100) / 100,
          percentage: Math.round(Number(r.percentage) * 100) / 100,
          correct_count: Number(r.correct_count) || 0,
          total_questions: Number(r.total_questions) || 0,
        })),
      });
    }

    // Admin-only teacher management
    if (pathname === '/api/admin/teachers' && method === 'GET') {
      if (isTeacher) return jsonRes({ error: 'فقط مدیر کل دسترسی دارد.' }, 403);
      const { results } = await db
        .prepare(
          `SELECT u.id, u.fullname, u.username, u.subject, u.created_at,
                  (SELECT COUNT(*) FROM activities a WHERE a.created_by = u.id) AS activity_count
           FROM users u WHERE u.role = 'teacher' ORDER BY u.created_at DESC, u.id DESC`
        )
        .all();
      return jsonRes({ teachers: results || [] });
    }

    if (pathname === '/api/admin/teachers' && method === 'POST') {
      if (isTeacher) return jsonRes({ error: 'فقط مدیر کل دسترسی دارد.' }, 403);
      const body = (await readJsonBody(request)) || {};
      const fullname = typeof body.fullname === 'string' ? body.fullname.trim() : '';
      const username = normalizeUsername(body.username || '');
      const password = typeof body.password === 'string' ? body.password : '';
      if (!fullname || username.length < 3 || password.length < 4) {
        return jsonRes({ error: 'نام، نام کاربری (حداقل ۳ کاراکتر) و رمز عبور (حداقل ۴ کاراکتر) الزامی است.' }, 400);
      }
      const dup = await db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').bind(username).first();
      if (dup) return jsonRes({ error: 'این نام کاربری قبلاً ثبت شده است.' }, 409);
      const hash = await hashPassword(password);
      const ins = await db
        .prepare("INSERT INTO users (fullname, username, password_hash, role, is_activated, must_set_password) VALUES (?, ?, ?, 'teacher', 1, 0)")
        .bind(fullname, username, hash)
        .run();
      return jsonRes({ message: 'حساب معلم ایجاد شد.', id: Number(ins.meta.last_row_id) }, 201);
    }

    const teacherItemMatch = pathname.match(/^\/api\/admin\/teachers\/(\d+)(?:\/(password))?$/i);
    if (teacherItemMatch) {
      if (isTeacher) return jsonRes({ error: 'فقط مدیر کل دسترسی دارد.' }, 403);
      const tid = Number(teacherItemMatch[1]);
      if (method === 'PUT' && teacherItemMatch[2] === 'password') {
        const body = (await readJsonBody(request)) || {};
        const password = typeof body.password === 'string' ? body.password : '';
        if (password.length < 4) return jsonRes({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' }, 400);
        const hash = await hashPassword(password);
        await db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND role = 'teacher'").bind(hash, tid).run();
        return jsonRes({ message: 'رمز عبور معلم تغییر یافت.' });
      }
      if (method === 'DELETE' && !teacherItemMatch[2]) {
        await db.prepare("DELETE FROM users WHERE id = ? AND role = 'teacher'").bind(tid).run();
        return jsonRes({ message: 'حساب معلم حذف شد.', id: tid });
      }
    }

    if (method === 'POST' && pathname === '/api/admin/upload-audio') {
      return jsonRes(
        { error: 'در پلن رایگان Cloudflare، فایل صوتی را روی یک فضای ابری آپلود کنید و لینک مستقیم آن را در کادر آدرس فایل صوتی قرار دهید.' },
        400
      );
    }

    if (method === 'GET' && pathname === '/api/admin/classes') {
      return jsonRes({ classes: [] });
    }
    if (method === 'GET' && pathname === '/api/admin/users') {
      return jsonRes({ users: [] });
    }
  }

  return jsonRes({ error: 'مسیر API یافت نشد.' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const pathname = url.pathname;

      // 1) API Routes
      if (pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }

      // 2) Protect raw /games/*.html templates from direct browsing
      if (pathname.toLowerCase().startsWith('/games/') && pathname.toLowerCase().endsWith('.html')) {
        return new Response('دسترسی مستقیم به فایل بازی مجاز نیست.', { status: 403 });
      }

      // 3) Clean HTML Page Routes
      if (pathname === '/admin' || pathname === '/dashboard' || pathname === '/teacher') {
        return await env.ASSETS.fetch(new Request(new URL('/admin.html', request.url)));
      }
      if (pathname === '/play' || /^\/play\/[^/]+\/?$/i.test(pathname)) {
        return await env.ASSETS.fetch(new Request(new URL('/play.html', request.url)));
      }
      if (pathname === '/join' || /^\/join\/[^/]+\/?$/i.test(pathname)) {
        return await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
      }

      // 4) All other static assets
      return await env.ASSETS.fetch(request);
    } catch (err) {
      return jsonRes({ error: err && err.message ? err.message : 'خطای داخلی سرور رخ داد.' }, 500);
    }
  },
};
