/**
 * سامانه آموزشی دبیرستان متوسطه اول فرنو — Cloudflare Workers + D1 Backend
 * Full Farno High School LMS: Excel student roster + Class invite join,
 * 18 interactive HTML games, auto-grading, Report Card, Class & School Leaderboard,
 * Admin & Teacher panels.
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
  normalizeTargetClasses,
  validateSingleActivity,
  validateImportPayload,
} from './lib/grading.js';
import { renderGameHtmlFromTemplate } from './lib/games.js';
import { summarizeStudentAttempts, getLeaderboard, getStudentRanks } from './lib/leaderboard.js';
import {
  generateStudentsTemplateBytes,
  parseAndValidateStudentsExcel,
  importValidatedStudents,
} from './lib/excel.js';

const DEFAULT_CLASSES = [
  'هفتم ۱', 'هفتم ۲', 'هفتم ۳',
  'هشتم ۱', 'هشتم ۲', 'هشتم ۳',
  'نهم ۱', 'نهم ۲', 'نهم ۳',
];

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

async function ensureClassInvites(db) {
  const { results: missing } = await db
    .prepare(
      "SELECT id FROM classes WHERE invite_token IS NULL OR TRIM(invite_token) = '' OR invite_code IS NULL OR TRIM(invite_code) = ''"
    )
    .all();
  for (const row of missing || []) {
    for (let tries = 0; tries < 5; tries++) {
      try {
        await db
          .prepare(
            "UPDATE classes SET invite_token = COALESCE(NULLIF(TRIM(invite_token), ''), ?), invite_code = COALESCE(NULLIF(TRIM(invite_code), ''), ?), invite_active = COALESCE(invite_active, 1) WHERE id = ?"
          )
          .bind(randomHex(6), generateShareCode(6), row.id)
          .run();
        break;
      } catch {
        // retry on rare collision
      }
    }
  }
}

async function ensureClassExists(db, className) {
  if (!className || typeof className !== 'string') return;
  const trimmed = className.trim();
  if (!trimmed) return;
  await db
    .prepare('INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
    .bind(trimmed, randomHex(6), generateShareCode(6))
    .run();
}

async function getAllClasses(db) {
  const { results } = await db
    .prepare(
      `SELECT name FROM (
         SELECT name FROM classes
         UNION
         SELECT DISTINCT class_name AS name FROM users WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
         UNION
         SELECT DISTINCT class_name AS name FROM activity_classes WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
       )
       ORDER BY name COLLATE NOCASE`
    )
    .all();
  return (results || []).map((r) => r.name);
}

async function syncClassesTable(db) {
  const names = await getAllClasses(db);
  for (const name of names) {
    await ensureClassExists(db, name);
  }
  await ensureClassInvites(db);
}

async function syncActivityClassSummary(db, activityId) {
  const { results: rows } = await db
    .prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE')
    .bind(activityId)
    .all();
  const names = (rows || []).map((r) => r.class_name);
  const summary = names.length > 0 ? names.join('، ') : null;
  await db.prepare('UPDATE activities SET class_name = ? WHERE id = ?').bind(summary, activityId).run();
  return names;
}

async function setActivityClasses(db, activityId, classNames) {
  await db.prepare('DELETE FROM activity_classes WHERE activity_id = ?').bind(activityId).run();
  for (const name of classNames || []) {
    await ensureClassExists(db, name);
    await db
      .prepare('INSERT OR IGNORE INTO activity_classes (activity_id, class_name) VALUES (?, ?)')
      .bind(activityId, name)
      .run();
  }
  return await syncActivityClassSummary(db, activityId);
}

async function getActivityClasses(db, activityId) {
  const { results } = await db
    .prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE')
    .bind(activityId)
    .all();
  return (results || []).map((r) => r.class_name);
}

async function getActivityClassesMap(db) {
  const { results } = await db
    .prepare('SELECT activity_id, class_name FROM activity_classes ORDER BY class_name COLLATE NOCASE')
    .all();
  const map = new Map();
  for (const row of results || []) {
    if (!map.has(row.activity_id)) map.set(row.activity_id, []);
    map.get(row.activity_id).push(row.class_name);
  }
  return map;
}

async function ensureSchema(env) {
  if (!env || !env.DB) {
    throw new Error('دیتابیس D1 (با نام DB) به سرویس Cloudflare متصل نشده است.');
  }
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const db = env.DB;
      const statements = [
        `CREATE TABLE IF NOT EXISTS classes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT UNIQUE NOT NULL,
          invite_token TEXT UNIQUE,
          invite_code TEXT,
          invite_active INTEGER NOT NULL DEFAULT 1
        )`,
        `CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fullname TEXT NOT NULL,
          username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
          class_name TEXT,
          student_code TEXT,
          first_name TEXT,
          last_name TEXT,
          father_name TEXT,
          mobile TEXT,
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
          time_limit INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          max_score REAL NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS activity_classes (
          activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
          class_name TEXT NOT NULL,
          PRIMARY KEY (activity_id, class_name)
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
        `CREATE TABLE IF NOT EXISTS attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
          answers_json TEXT NOT NULL,
          score REAL NOT NULL,
          max_score REAL NOT NULL,
          submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name)`,
        `CREATE INDEX IF NOT EXISTS idx_activities_active_class ON activities(is_active, class_name)`,
        `CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index)`,
        `CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_attempts_activity ON attempts(activity_id)`,
        `CREATE INDEX IF NOT EXISTS idx_activity_classes_class ON activity_classes(class_name)`,
      ];

      for (const sql of statements) {
        await db.prepare(sql).run();
      }

      // Safely add student profile columns if users table was created by an earlier version
      const { results: userCols } = await db.prepare('PRAGMA table_info(users)').all();
      const colNames = new Set((userCols || []).map((c) => c.name));
      for (const col of ['student_code', 'first_name', 'last_name', 'father_name', 'mobile']) {
        if (!colNames.has(col)) {
          await db.prepare(`ALTER TABLE users ADD COLUMN ${col} TEXT`).run();
        }
      }
      if (!colNames.has('is_activated')) {
        await db.prepare('ALTER TABLE users ADD COLUMN is_activated INTEGER NOT NULL DEFAULT 1').run();
      }
      if (!colNames.has('must_set_password')) {
        await db.prepare('ALTER TABLE users ADD COLUMN must_set_password INTEGER NOT NULL DEFAULT 0').run();
      }

      // Seed default 9 classes if empty
      const clsCount = (await db.prepare('SELECT COUNT(*) AS count FROM classes').first())?.count || 0;
      if (Number(clsCount) === 0) {
        for (const cls of DEFAULT_CLASSES) {
          await db
            .prepare('INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
            .bind(cls, randomHex(6), generateShareCode(6))
            .run();
        }
      }
      await ensureClassInvites(db);

      // Seed default admin account if no admin exists
      const adminRow = await db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
      if (!adminRow) {
        const adminUser = normalizeUsername(env.FARNO_ADMIN_USER || 'admin') || 'admin';
        const adminPass = env.FARNO_ADMIN_PASS || 'admin123';
        const hash = await hashPassword(adminPass);
        await db
          .prepare(
            `INSERT OR IGNORE INTO users (fullname, username, password_hash, role, class_name, is_activated, must_set_password)
             VALUES (?, ?, ?, 'admin', NULL, 1, 0)`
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
    student_code: row.student_code || null,
    father_name: row.father_name || null,
    mobile: row.mobile || null,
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
    token = new URL(request.url).searchParams.get('token');
  }
  if (!token) return null;

  const secret = await getJwtSecret(env);
  const payload = await verifyJwt(token, secret);
  if (!payload || !payload.id) return null;

  const row = await env.DB.prepare(
    `SELECT id, fullname, username, role, class_name, student_code, father_name, mobile,
            COALESCE(is_activated, 1) AS is_activated,
            COALESCE(must_set_password, 0) AS must_set_password,
            created_at
     FROM users WHERE id = ?`
  )
    .bind(payload.id)
    .first();
  return row ? serializeUser(row) : null;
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

async function insertValidatedActivities(db, validatedActivities, creatorId) {
  const created = [];
  for (const act of validatedActivities) {
    const res = await db
      .prepare(
        `INSERT INTO activities (title, description, type, class_name, audio_url, game_template, time_limit, is_active, max_score, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        act.title,
        act.description,
        act.type,
        act.class_name,
        act.audio_url,
        act.game_template || null,
        act.time_limit,
        act.is_active,
        act.max_score,
        creatorId || null
      )
      .run();

    const activityId = Number(res.meta.last_row_id);
    const savedClassNames = await setActivityClasses(db, activityId, act.class_names || []);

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
      class_names: savedClassNames,
      class_name: savedClassNames.length > 0 ? savedClassNames.join('، ') : null,
      question_count: act.questions.length,
    });
  }
  return created;
}

async function handleApi(request, env, url) {
  const method = request.method.toUpperCase();
  const pathname = url.pathname;

  if (method === 'OPTIONS') return new Response(null, { status: 204 });

  if (method === 'GET' && pathname === '/api/health') {
    return jsonRes({ status: 'ok', app: 'farno-lms-cloudflare' });
  }

  if (method === 'GET' && pathname === '/api/games') {
    const games = await getGamesManifest(env, request.url);
    return jsonRes({ games });
  }

  await ensureSchema(env);
  const db = env.DB;

  // ===== PUBLIC ROUTES =====
  if (method === 'GET' && pathname === '/api/classes') {
    return jsonRes({ classes: await getAllClasses(db) });
  }

  if (method === 'POST' && pathname === '/api/register') {
    return jsonRes(
      { error: 'ثبت‌نام آزاد دانش‌آموزان غیرفعال است. لطفاً با لینک و کد دعوت کلاس خود وارد سامانه شوید.' },
      403
    );
  }

  // GET /api/invite/:token
  const inviteMetaMatch = pathname.match(/^\/api\/invite\/([^/]+)$/i);
  if (method === 'GET' && inviteMetaMatch && inviteMetaMatch[1].toLowerCase() !== 'join') {
    const token = decodeURIComponent(inviteMetaMatch[1]).trim().toLowerCase();
    await ensureClassInvites(db);
    const cls = await db
      .prepare('SELECT id, name, invite_token, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?')
      .bind(token)
      .first();
    if (!cls) return jsonRes({ error: 'لینک دعوت یافت نشد یا منقضی شده است.' }, 404);
    return jsonRes({
      class_name: cls.name,
      invite_token: cls.invite_token,
      invite_active: Boolean(cls.invite_active),
    });
  }

  // POST /api/invite/join
  if (method === 'POST' && pathname === '/api/invite/join') {
    const body = (await readJsonBody(request)) || {};
    const cleanCode = normalizeShareCode(body.invite_code || '');
    const cleanStudentCode = normalizeUsername(body.student_code || '').replace(/\s+/g, '');
    const cleanToken = typeof body.invite_token === 'string' && body.invite_token.trim()
      ? body.invite_token.trim().toLowerCase()
      : '';

    if (!cleanCode) return jsonRes({ error: 'وارد کردن کد دعوت کلاس الزامی است.' }, 400);
    if (!cleanStudentCode) return jsonRes({ error: 'وارد کردن کد دانش‌آموزی الزامی است.' }, 400);

    await ensureClassInvites(db);
    let targetClass = null;
    if (cleanToken) {
      targetClass = await db
        .prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?')
        .bind(cleanToken)
        .first();
      if (!targetClass) return jsonRes({ error: 'لینک دعوت نامعتبر است یا تغییر کرده است.' }, 404);
      if (!targetClass.invite_active) {
        return jsonRes({ error: `دعوت‌نامه کلاس «${targetClass.name}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید.` }, 403);
      }
      if (normalizeShareCode(targetClass.invite_code) !== cleanCode) {
        return jsonRes({ error: 'کد دعوت واردشده برای این کلاس نادرست است.' }, 400);
      }
    } else {
      targetClass = await db
        .prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE UPPER(invite_code) = ?')
        .bind(cleanCode)
        .first();
      if (!targetClass) return jsonRes({ error: 'کد دعوت کلاس نادرست است.' }, 400);
      if (!targetClass.invite_active) {
        return jsonRes({ error: `دعوت‌نامه کلاس «${targetClass.name}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید.` }, 403);
      }
    }

    const studentRow = await db
      .prepare(
        `SELECT * FROM users
         WHERE role = 'student'
           AND (LOWER(username) = ? OR LOWER(COALESCE(student_code, '')) = ?)
         LIMIT 1`
      )
      .bind(cleanStudentCode, cleanStudentCode)
      .first();

    if (!studentRow) {
      return jsonRes(
        { error: 'کد دانش‌آموزی شما در لیست رسمی مدرسه یافت نشد. لطفاً کد را بررسی کنید یا به مدیر مدرسه اطلاع دهید.' },
        404
      );
    }
    if ((studentRow.class_name || '').trim() !== targetClass.name) {
      return jsonRes(
        { error: `کد دانش‌آموزی شما متعلق به کلاس «${targetClass.name}» نیست. لطفاً از لینک و کد دعوت کلاس خودتان استفاده کنید.` },
        403
      );
    }

    const alreadyActivated = Boolean(studentRow.is_activated);
    const stillNeedsPassword = Boolean(studentRow.must_set_password);
    if (alreadyActivated && !stillNeedsPassword) {
      return jsonRes(
        { error: 'حساب کاربری شما قبلاً فعال شده و دارای رمز عبور شخصی است. لطفاً از صفحه ورود با کد دانش‌آموزی و رمز عبور خود وارد شوید.' },
        409
      );
    }

    await db.prepare('UPDATE users SET is_activated = 1, must_set_password = 1 WHERE id = ?').bind(studentRow.id).run();
    const updatedRow = await db.prepare('SELECT * FROM users WHERE id = ?').bind(studentRow.id).first();
    const user = serializeUser(updatedRow);
    const secret = await getJwtSecret(env);
    const token = await signJwt({ id: user.id, username: user.username, role: user.role }, secret);

    return jsonRes({
      token,
      user,
      message: `با موفقیت به کلاس «${targetClass.name}» ملحق شدید! لطفاً اکنون در بخش پروفایل رمز عبور شخصی خود را انتخاب کنید.`,
    });
  }

  // POST /api/login
  if (method === 'POST' && pathname === '/api/login') {
    const body = (await readJsonBody(request)) || {};
    const rawUser = body.username;
    const password = body.password;
    if (typeof rawUser !== 'string' || !rawUser.trim() || typeof password !== 'string' || !password) {
      return jsonRes({ error: 'نام کاربری و رمز عبور الزامی هستند.' }, 400);
    }

    const cleanLogin = normalizeUsername(rawUser);
    const userRow = await db
      .prepare(
        `SELECT * FROM users
         WHERE LOWER(username) = ?
            OR (role = 'student' AND LOWER(COALESCE(student_code, '')) = ?)
         LIMIT 1`
      )
      .bind(cleanLogin, cleanLogin)
      .first();

    if (!userRow) return jsonRes({ error: 'نام کاربری یا رمز عبور نادرست است.' }, 401);

    if (userRow.role === 'student' && (!userRow.is_activated || userRow.must_set_password)) {
      return jsonRes(
        { error: 'حساب کاربری شما هنوز فعال نشده یا رمز عبور شخصی ندارد. لطفاً ابتدا از طریق لینک و کد دعوت کلاس خود وارد شده و در بخش پروفایل رمز عبور انتخاب کنید.' },
        403
      );
    }

    if (!(await verifyPassword(password, userRow.password_hash))) {
      return jsonRes({ error: 'نام کاربری یا رمز عبور نادرست است.' }, 401);
    }

    const user = serializeUser(userRow);
    const secret = await getJwtSecret(env);
    const token = await signJwt({ id: user.id, username: user.username, role: user.role }, secret);
    return jsonRes({ token, user });
  }

  // GET /api/me
  if (method === 'GET' && pathname === '/api/me') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است. لطفاً وارد شوید.' }, 401);
    return jsonRes({ user });
  }

  // PUT /api/me/password
  if (method === 'PUT' && pathname === '/api/me/password') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    const body = (await readJsonBody(request)) || {};
    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

    if (newPassword.length < 4) {
      return jsonRes({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' }, 400);
    }
    const row = await db.prepare('SELECT password_hash, COALESCE(must_set_password, 0) AS must_set_password FROM users WHERE id = ?').bind(user.id).first();
    if (!row) return jsonRes({ error: 'کاربر یافت نشد.' }, 404);

    const isFirstTimeSetup = Boolean(row.must_set_password);
    if (!isFirstTimeSetup) {
      if (!currentPassword || !(await verifyPassword(currentPassword, row.password_hash))) {
        return jsonRes({ error: 'رمز عبور فعلی نادرست است.' }, 400);
      }
    }

    const nextHash = await hashPassword(newPassword);
    await db
      .prepare('UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?')
      .bind(nextHash, user.id)
      .run();

    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    return jsonRes({
      message: isFirstTimeSetup
        ? 'رمز عبور شخصی شما با موفقیت ثبت شد! اکنون می‌توانید در فعالیت‌ها و بازی‌ها شرکت کنید.'
        : 'رمز عبور شما با موفقیت تغییر یافت.',
      user: serializeUser(updated),
    });
  }

  // ===== STUDENT ACTIVITIES & GAMES =====
  if (method === 'GET' && pathname === '/api/activities') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);

    const classesMap = await getActivityClassesMap(db);
    if (user.role === 'admin' || user.role === 'teacher') {
      const isTeacher = user.role === 'teacher';
      const sql = `
        SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
               a.time_limit, a.is_active, a.max_score, a.created_at,
               creator.fullname AS creator_name,
               (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count
        FROM activities a
        LEFT JOIN users creator ON creator.id = a.created_by
        ${isTeacher ? 'WHERE a.created_by = ?' : ''}
        ORDER BY a.created_at DESC, a.id DESC
      `;
      const { results: rows } = await (isTeacher ? db.prepare(sql).bind(user.id) : db.prepare(sql)).all();
      return jsonRes({
        activities: (rows || []).map((r) => {
          const classNames = classesMap.get(r.id) || [];
          return {
            ...r,
            creator_name: r.creator_name || 'مدیر سامانه',
            class_names: classNames,
            class_name: classNames.length > 0 ? classNames.join('، ') : null,
            is_active: Boolean(r.is_active),
            completed: false,
          };
        }),
      });
    }

    const { results: rows } = await db
      .prepare(
        `SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
                a.time_limit, a.is_active, a.max_score, a.created_at,
                creator.fullname AS creator_name,
                (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count,
                COUNT(at.id) AS attempt_count,
                MAX(at.score) AS best_score,
                COALESCE(SUM(at.score), 0) AS total_earned_score,
                MAX(at.submitted_at) AS submitted_at
         FROM activities a
         LEFT JOIN users creator ON creator.id = a.created_by
         LEFT JOIN attempts at ON at.activity_id = a.id AND at.user_id = ?
         WHERE a.is_active = 1
           AND (
             NOT EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id)
             OR EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id AND ac.class_name = ?)
           )
         GROUP BY a.id
         ORDER BY a.created_at DESC, a.id DESC`
      )
      .bind(user.id, user.class_name || '')
      .all();

    const activities = (rows || []).map((r) => {
      const attemptCount = Number(r.attempt_count) || 0;
      const completed = attemptCount > 0;
      const bestScore = completed ? Math.round(Number(r.best_score) * 100) / 100 : null;
      const totalEarned = Math.round(Number(r.total_earned_score) * 100) / 100;
      const maxScore = Number(r.max_score);
      const percentage = completed && maxScore > 0 ? Math.round((bestScore / maxScore) * 10000) / 100 : null;
      const classNames = classesMap.get(r.id) || [];
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        type: r.type,
        class_name: classNames.length > 0 ? classNames.join('، ') : null,
        class_names: classNames,
        audio_url: r.audio_url,
        game_template: r.game_template || null,
        time_limit: Number(r.time_limit) || 0,
        max_score: maxScore,
        creator_name: r.creator_name || 'مدیر سامانه',
        question_count: Number(r.question_count),
        created_at: r.created_at,
        completed,
        attempt_count: attemptCount,
        best_score: bestScore,
        total_earned_score: totalEarned,
        attempt_score: bestScore,
        attempt_max_score: completed ? maxScore : null,
        attempt_percentage: percentage,
        submitted_at: completed ? r.submitted_at : null,
      };
    });

    return jsonRes({ activities });
  }

  // /api/activities/:id[/submit|/game|/game-complete]
  const stuActMatch = pathname.match(/^\/api\/activities\/(\d+)(?:\/(submit|game|game-complete))?$/i);
  if (stuActMatch) {
    const activityId = Number(stuActMatch[1]);
    const sub = stuActMatch[2] ? stuActMatch[2].toLowerCase() : null;
    const user = await authenticateRequest(request, env, sub === 'game');
    if (!user) {
      return sub === 'game'
        ? new Response('احراز هویت انجام نشده است.', { status: 401 })
        : jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    }

    const activity = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
    if (!activity) {
      return sub === 'game'
        ? new Response('فعالیت مورد نظر یافت نشد.', { status: 404 })
        : jsonRes({ error: 'فعالیت مورد نظر یافت نشد.' }, 404);
    }

    const targetClasses = await getActivityClasses(db, activityId);

    if (method === 'GET' && !sub) {
      if (user.role === 'teacher' && activity.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.' }, 403);
      }
      if (user.role === 'student') {
        if (!activity.is_active) return jsonRes({ error: 'این فعالیت در حال حاضر غیرفعال است.' }, 403);
        if (targetClasses.length > 0 && !targetClasses.includes(user.class_name)) {
          return jsonRes({ error: 'این فعالیت برای کلاس شما تعریف نشده است.' }, 403);
        }
      }

      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activityId)
        .all();
      const questions = (qRows || []).map((q) => sanitizeQuestionForStudent(q, activity.type));
      if (user.role === 'student') {
        for (let i = questions.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [questions[i], questions[j]] = [questions[j], questions[i]];
        }
      }

      let stats = null;
      if (user.role === 'student') {
        const statRow = await db
          .prepare(
            `SELECT COUNT(id) AS attempt_count, MAX(score) AS best_score, COALESCE(SUM(score), 0) AS total_earned_score, MAX(submitted_at) AS last_submitted_at
             FROM attempts WHERE user_id = ? AND activity_id = ?`
          )
          .bind(user.id, activityId)
          .first();
        const cnt = Number(statRow?.attempt_count) || 0;
        stats = {
          attempt_count: cnt,
          best_score: cnt > 0 ? Math.round(Number(statRow.best_score) * 100) / 100 : null,
          total_earned_score: Math.round(Number(statRow?.total_earned_score || 0) * 100) / 100,
          last_submitted_at: cnt > 0 ? statRow.last_submitted_at : null,
        };
      }

      return jsonRes({
        activity: {
          id: activity.id,
          title: activity.title,
          description: activity.description,
          type: activity.type,
          class_name: targetClasses.length > 0 ? targetClasses.join('، ') : null,
          class_names: targetClasses,
          audio_url: activity.audio_url,
          game_template: activity.game_template || null,
          time_limit: Number(activity.time_limit) || 0,
          max_score: Number(activity.max_score),
          created_at: activity.created_at,
        },
        questions,
        stats,
      });
    }

    if (method === 'GET' && sub === 'game') {
      if (!activity.game_template) return new Response('برای این فعالیت قالب بازی تعریف نشده است.', { status: 400 });
      if (user.role === 'teacher' && activity.created_by !== user.id) {
        return new Response('شما فقط مجاز به مشاهده بازی فعالیت‌های خودتان هستید.', { status: 403 });
      }
      if (user.role === 'student') {
        if (!activity.is_active) return new Response('این فعالیت در حال حاضر غیرفعال است.', { status: 403 });
        if (targetClasses.length > 0 && !targetClasses.includes(user.class_name)) {
          return new Response('این فعالیت برای کلاس شما تعریف نشده است.', { status: 403 });
        }
      }
      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activityId)
        .all();
      const html = await renderGameFromAssets(env, request.url, activity.game_template, activity, qRows || [], user);
      if (!html) return new Response('فایل بازی انتخاب‌شده یافت نشد.', { status: 404 });
      return htmlRes(html);
    }

    if (method === 'POST' && (sub === 'submit' || sub === 'game-complete')) {
      if (user.role !== 'student') {
        return jsonRes({ error: 'این بخش فقط برای دانش‌آموزان قابل دسترس است.' }, 403);
      }
      if (!activity.is_active) return jsonRes({ error: 'این فعالیت غیرفعال شده است.' }, 403);
      if (targetClasses.length > 0 && !targetClasses.includes(user.class_name)) {
        return jsonRes({ error: 'شما مجاز به شرکت در فعالیت این کلاس نیستید.' }, 403);
      }

      const { results: qRows } = await db
        .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
        .bind(activityId)
        .all();
      const questionRows = qRows || [];
      if (questionRows.length === 0) return jsonRes({ error: 'این فعالیت هیچ سوالی ندارد.' }, 400);

      const body = (await readJsonBody(request)) || {};
      let finalScore = 0;
      let finalMaxScore = 0;
      let finalPercentage = 0;
      let finalCorrectCount = 0;
      let normalizedAnswers = {};

      if (sub === 'submit') {
        const graded = gradeSubmission(activity, questionRows, body.answers);
        finalScore = graded.score;
        finalMaxScore = graded.max_score;
        finalPercentage = graded.percentage;
        finalCorrectCount = graded.details.filter((d) => d.is_correct).length;
        normalizedAnswers = graded.normalizedAnswers;
      } else {
        if (!activity.game_template) return jsonRes({ error: 'این فعالیت در حالت بازی تعریف نشده است.' }, 400);
        const rawAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};
        const translated = {};
        for (const q of questionRows) {
          const rawVal = rawAnswers[q.id] !== undefined ? rawAnswers[q.id] : rawAnswers[String(q.id)];
          if (rawVal === undefined || rawVal === null) continue;
          const opts = q.options_json ? JSON.parse(q.options_json) : null;
          const correct = JSON.parse(q.correct_json);
          const qType = inferQuestionType(activity.type, correct, opts, q.type);
          if (qType === 'tf') translated[String(q.id)] = Number(rawVal) === 0;
          else if (qType === 'mcq4') translated[String(q.id)] = Number(rawVal);
          else if (qType === 'multi') translated[String(q.id)] = Number(rawVal) === 0 ? correct : [];
          else if (qType === 'short') translated[String(q.id)] = Number(rawVal) === 0 ? correct : '';
        }
        const graded = gradeSubmission(activity, questionRows, translated);
        finalScore = graded.score;
        finalMaxScore = graded.max_score;
        finalPercentage = graded.percentage;
        finalCorrectCount = graded.details.filter((d) => d.is_correct).length;
        normalizedAnswers = graded.normalizedAnswers;

        const summary = body.game_summary && typeof body.game_summary === 'object' ? body.game_summary : null;
        if (Object.keys(translated).length === 0 && summary && finalMaxScore > 0) {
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
        .prepare('INSERT INTO attempts (user_id, activity_id, answers_json, score, max_score) VALUES (?, ?, ?, ?, ?)')
        .bind(user.id, activityId, JSON.stringify(normalizedAnswers), finalScore, finalMaxScore)
        .run();
      const saved = await db
        .prepare('SELECT id, score, max_score, submitted_at FROM attempts WHERE id = ?')
        .bind(Number(ins.meta.last_row_id))
        .first();

      return jsonRes(
        {
          attempt_id: saved.id,
          score: Number(saved.score),
          max_score: Number(saved.max_score),
          percentage: finalPercentage,
          correct_count: finalCorrectCount,
          total_questions: questionRows.length,
          submitted_at: saved.submitted_at,
        },
        201
      );
    }
  }

  // ===== STUDENT REPORT CARD (/api/report) =====
  if (method === 'GET' && pathname === '/api/report') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    if (user.role !== 'student') return jsonRes({ error: 'این بخش فقط برای دانش‌آموزان قابل دسترس است.' }, 403);

    const { results: attemptRows } = await db
      .prepare(
        `SELECT at.id, at.activity_id, at.score, at.max_score, at.submitted_at, a.title, a.type, a.class_name
         FROM attempts at
         JOIN activities a ON a.id = at.activity_id
         WHERE at.user_id = ?
         ORDER BY at.id ASC`
      )
      .bind(user.id)
      .all();

    const availRow = await db
      .prepare(
        `SELECT COUNT(*) AS count FROM activities a
         WHERE a.is_active = 1
           AND (
             NOT EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id)
             OR EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id AND ac.class_name = ?)
           )`
      )
      .bind(user.class_name || '')
      .first();

    const summaryData = summarizeStudentAttempts(attemptRows || []);
    const metaByAct = new Map();
    for (const r of attemptRows || []) {
      metaByAct.set(r.activity_id, { attempt_id: r.id, title: r.title, type: r.type, class_name: r.class_name });
    }

    const items = [];
    for (const rec of summaryData.by_activity.values()) {
      const meta = metaByAct.get(rec.activity_id) || {};
      const score = Math.round(rec.best_score * 100) / 100;
      const maxScore = Math.round(rec.max_score * 100) / 100;
      const percentage = maxScore > 0 ? Math.round((score / maxScore) * 10000) / 100 : 0;
      items.push({
        attempt_id: meta.attempt_id,
        activity_id: rec.activity_id,
        title: meta.title || 'فعالیت',
        type: meta.type || 'mixed',
        class_name: meta.class_name || null,
        score,
        max_score: maxScore,
        percentage,
        attempts_count: rec.attempts_count,
        attempts_to_best: rec.attempts_to_best,
        submitted_at: rec.last_submitted_at,
      });
    }
    items.sort((a, b) => String(b.submitted_at || '').localeCompare(String(a.submitted_at || '')));

    const ranks = await getStudentRanks(db, user.id, user.class_name);
    return jsonRes({
      student: { id: user.id, fullname: user.fullname, username: user.username, class_name: user.class_name },
      summary: {
        total_score: summaryData.total_score,
        total_max_score: summaryData.total_max_score,
        overall_percentage: summaryData.percentage,
        completed_count: summaryData.completed_count,
        total_attempts: summaryData.total_attempts,
        attempts_to_best: summaryData.attempts_to_best,
        available_count: Number(availRow?.count) || 0,
        school_rank: ranks.school_rank,
        school_total: ranks.school_total,
        class_rank: ranks.class_rank,
        class_total: ranks.class_total,
      },
      items,
    });
  }

  // ===== SCHOOL & CLASS LEADERBOARD (/api/ladderboard) =====
  if (method === 'GET' && pathname === '/api/ladderboard') {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    const rawClass = url.searchParams.get('class_name');
    const className = rawClass && rawClass.trim() ? rawClass.trim() : null;
    const sortBy = url.searchParams.get('sort') === 'percentage' ? 'percentage' : 'score';
    const entries = await getLeaderboard(db, { className, sortBy });
    return jsonRes({
      scope: className ? 'class' : 'school',
      class_name: className,
      sort: sortBy,
      entries,
    });
  }

  // ===== ADMIN & TEACHER PANEL (/api/admin/*) =====
  if (pathname.startsWith('/api/admin')) {
    const user = await authenticateRequest(request, env);
    if (!user) return jsonRes({ error: 'احراز هویت انجام نشده است.' }, 401);
    if (user.role !== 'admin' && user.role !== 'teacher') {
      return jsonRes({ error: 'دسترسی فقط برای مدیر و دبیران سامانه مجاز است.' }, 403);
    }
    const isTeacher = user.role === 'teacher';
    const requireAdminErr = () =>
      isTeacher ? jsonRes({ error: 'دسترسی فقط برای مدیر کل سامانه مجاز است.' }, 403) : null;

    // GET /api/admin/stats
    if (method === 'GET' && pathname === '/api/admin/stats') {
      const studentCount = (await db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'student'").first())?.count || 0;
      const teacherCount = (await db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'teacher'").first())?.count || 0;
      const activityCount = isTeacher
        ? (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM activities').first())?.count || 0;
      const activeActivityCount = isTeacher
        ? (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1 AND created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1').first())?.count || 0;
      const attemptCount = isTeacher
        ? (await db.prepare('SELECT COUNT(at.id) AS count FROM attempts at JOIN activities a ON a.id = at.activity_id WHERE a.created_by = ?').bind(user.id).first())?.count || 0
        : (await db.prepare('SELECT COUNT(*) AS count FROM attempts').first())?.count || 0;
      const classes = await getAllClasses(db);

      const avgRow = await db
        .prepare('SELECT COALESCE(SUM(score), 0) AS sum_score, COALESCE(SUM(max_score), 0) AS sum_max FROM attempts')
        .first();
      const avgPercentage = avgRow && avgRow.sum_max > 0 ? Math.round((avgRow.sum_score / avgRow.sum_max) * 10000) / 100 : 0;

      const { results: cbRows } = await db
        .prepare(
          `SELECT u.class_name, COUNT(DISTINCT u.id) AS student_count, COUNT(at.id) AS attempt_count,
                  COALESCE(SUM(at.score), 0) AS total_score, COALESCE(SUM(at.max_score), 0) AS total_max_score
           FROM users u
           LEFT JOIN attempts at ON at.user_id = u.id
           WHERE u.role = 'student' AND u.class_name IS NOT NULL AND TRIM(u.class_name) != ''
           GROUP BY u.class_name
           ORDER BY u.class_name COLLATE NOCASE`
        )
        .all();

      return jsonRes({
        students: Number(studentCount),
        teachers: Number(teacherCount),
        activities: Number(activityCount),
        active_activities: Number(activeActivityCount),
        attempts: Number(attemptCount),
        classes_count: classes.length,
        classes,
        avg_percentage: avgPercentage,
        class_breakdown: (cbRows || []).map((row) => ({
          class_name: row.class_name,
          student_count: Number(row.student_count),
          attempt_count: Number(row.attempt_count),
          avg_percentage:
            row.total_max_score > 0 ? Math.round((row.total_score / row.total_max_score) * 10000) / 100 : 0,
        })),
      });
    }

    // GET /api/admin/users
    if (method === 'GET' && pathname === '/api/admin/users') {
      const classFilter = (url.searchParams.get('class_name') || '').trim() || null;
      const sql = `
        SELECT u.id, u.fullname, u.username, u.class_name, u.student_code, u.first_name, u.last_name,
               u.father_name, u.mobile, COALESCE(u.is_activated, 1) AS is_activated,
               COALESCE(u.must_set_password, 0) AS must_set_password, u.created_at,
               COUNT(at.id) AS completed_count, COALESCE(SUM(at.score), 0) AS total_score,
               COALESCE(SUM(at.max_score), 0) AS total_max_score
        FROM users u
        LEFT JOIN attempts at ON at.user_id = u.id
        WHERE u.role = 'student' ${classFilter ? 'AND u.class_name = ?' : ''}
        GROUP BY u.id
        ORDER BY u.created_at DESC, u.id DESC
      `;
      const { results: rows } = await (classFilter ? db.prepare(sql).bind(classFilter) : db.prepare(sql)).all();
      return jsonRes({
        users: (rows || []).map((r) => {
          const totalScore = Math.round(Number(r.total_score) * 100) / 100;
          const totalMax = Math.round(Number(r.total_max_score) * 100) / 100;
          return {
            id: r.id,
            fullname: r.fullname,
            username: r.username,
            class_name: r.class_name,
            student_code: r.student_code || null,
            first_name: r.first_name || null,
            last_name: r.last_name || null,
            father_name: r.father_name || null,
            mobile: r.mobile || null,
            is_activated: Boolean(r.is_activated),
            must_set_password: Boolean(r.must_set_password),
            created_at: r.created_at,
            completed_count: Number(r.completed_count),
            total_score: totalScore,
            total_max_score: totalMax,
            percentage: totalMax > 0 ? Math.round((totalScore / totalMax) * 10000) / 100 : 0,
          };
        }),
      });
    }

    // PUT /api/admin/users/:id/class & /password
    const userActionMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/(class|password)$/i);
    if (method === 'PUT' && userActionMatch) {
      const err = requireAdminErr();
      if (err) return err;
      const uid = Number(userActionMatch[1]);
      const action = userActionMatch[2].toLowerCase();
      const body = (await readJsonBody(request)) || {};
      const student = await db.prepare("SELECT id, fullname, username FROM users WHERE id = ? AND role = 'student'").bind(uid).first();
      if (!student) return jsonRes({ error: 'دانش‌آموز مورد نظر یافت نشد.' }, 404);

      if (action === 'class') {
        const className = typeof body.class_name === 'string' && body.class_name.trim() ? body.class_name.trim() : null;
        if (className) await ensureClassExists(db, className);
        await db.prepare('UPDATE users SET class_name = ? WHERE id = ?').bind(className, uid).run();
        return jsonRes({
          message: className ? `کلاس «${student.fullname}» به «${className}» تغییر یافت.` : `کلاس «${student.fullname}» حذف شد.`,
          user_id: uid,
          class_name: className,
        });
      }

      const newPass = typeof body.password === 'string' ? body.password : '';
      if (newPass.length < 4) return jsonRes({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' }, 400);
      const hash = await hashPassword(newPass);
      await db.prepare('UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?').bind(hash, uid).run();
      return jsonRes({
        message: `رمز عبور دانش‌آموز «${student.fullname}» با موفقیت تغییر یافت.`,
        user_id: uid,
        username: student.username,
      });
    }

    // GET /api/admin/students/template
    if (method === 'GET' && pathname === '/api/admin/students/template') {
      const err = requireAdminErr();
      if (err) return err;
      const existingClasses = await getAllClasses(db);
      const bytes = generateStudentsTemplateBytes(existingClasses);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="farno-students-template.xlsx"',
        },
      });
    }

    // POST /api/admin/students/import
    if (method === 'POST' && pathname === '/api/admin/students/import') {
      const err = requireAdminErr();
      if (err) return err;
      const dryRun = url.searchParams.get('dryRun') === 'true' || url.searchParams.get('dryRun') === '1';
      let formData;
      try {
        formData = await request.formData();
      } catch {
        return jsonRes({ error: 'خطا در دریافت فایل اکسل.' }, 400);
      }
      const file = formData.get('file');
      if (!file || typeof file.arrayBuffer !== 'function') {
        return jsonRes({ error: 'هیچ فایل اکسلی انتخاب نشده است.' }, 400);
      }
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseAndValidateStudentsExcel(buf, db);
      if (!parsed.valid) {
        return jsonRes({ valid: false, error: parsed.errors[0] || 'فایل اکسل دارای خطا است.', errors: parsed.errors }, 400);
      }
      if (dryRun) {
        return jsonRes({ valid: true, dryRun: true, summary: parsed.summary, students: parsed.students });
      }
      const updateExisting = String(formData.get('update_existing') ?? 'true') !== 'false';
      const result = await importValidatedStudents(db, parsed.students, { updateExisting });
      return jsonRes(
        {
          valid: true,
          message: `${result.created_count} دانش‌آموز جدید ثبت و ${result.updated_count} دانش‌آموز به‌روزرسانی شد.`,
          ...result,
        },
        201
      );
    }

    // ===== CLASSES MANAGEMENT =====
    if (method === 'GET' && pathname === '/api/admin/classes') {
      await syncClassesTable(db);
      const { results: rows } = await db
        .prepare(
          `SELECT c.id, c.name, c.invite_token, c.invite_code, COALESCE(c.invite_active, 1) AS invite_active,
                  (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name) AS student_count,
                  (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name AND COALESCE(u.is_activated, 1) = 1 AND COALESCE(u.must_set_password, 0) = 0) AS activated_count,
                  (SELECT COUNT(*) FROM activity_classes ac WHERE ac.class_name = c.name) AS activity_count,
                  (SELECT COUNT(at.id) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS attempt_count,
                  (SELECT COALESCE(SUM(at.score), 0) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS total_score,
                  (SELECT COALESCE(SUM(at.max_score), 0) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS total_max_score
           FROM classes c
           ORDER BY c.name COLLATE NOCASE`
        )
        .all();

      return jsonRes({
        classes: (rows || []).map((r) => ({
          id: r.id,
          name: r.name,
          invite_token: r.invite_token,
          invite_code: r.invite_code,
          invite_active: Boolean(r.invite_active),
          student_count: Number(r.student_count),
          activated_count: Number(r.activated_count),
          activity_count: Number(r.activity_count),
          attempt_count: Number(r.attempt_count),
          avg_percentage:
            r.total_max_score > 0 ? Math.round((r.total_score / r.total_max_score) * 10000) / 100 : 0,
        })),
      });
    }

    if (method === 'POST' && pathname === '/api/admin/classes') {
      const err = requireAdminErr();
      if (err) return err;
      const body = (await readJsonBody(request)) || {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) return jsonRes({ error: 'نام کلاس الزامی است.' }, 400);
      const exists = await db.prepare('SELECT id FROM classes WHERE name = ?').bind(name).first();
      if (exists) return jsonRes({ error: `کلاس «${name}» قبلاً ثبت شده است.` }, 409);

      const inviteToken = randomHex(6);
      const inviteCode = generateShareCode(6);
      const info = await db
        .prepare('INSERT INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
        .bind(name, inviteToken, inviteCode)
        .run();
      return jsonRes(
        {
          message: `کلاس «${name}» با موفقیت ایجاد شد.`,
          class: { id: Number(info.meta.last_row_id), name, invite_token: inviteToken, invite_code: inviteCode, invite_active: true },
          classes: await getAllClasses(db),
        },
        201
      );
    }

    const clsMatch = pathname.match(/^\/api\/admin\/classes\/(\d+)(?:\/(students|invite))?(?:\/(regenerate))?$/i);
    if (clsMatch) {
      const classId = Number(clsMatch[1]);
      const sub = clsMatch[2] ? clsMatch[2].toLowerCase() : null;
      const sub2 = clsMatch[3] ? clsMatch[3].toLowerCase() : null;

      await ensureClassInvites(db);
      const cls = await db
        .prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?')
        .bind(classId)
        .first();
      if (!cls) return jsonRes({ error: 'کلاس مورد نظر یافت نشد.' }, 404);

      if (method === 'GET' && sub === 'students') {
        const { results: rows } = await db
          .prepare(
            `SELECT u.id, u.fullname, u.username, u.class_name, u.student_code, u.first_name, u.last_name,
                    u.father_name, u.mobile, COALESCE(u.is_activated, 1) AS is_activated,
                    COALESCE(u.must_set_password, 0) AS must_set_password, u.created_at,
                    COUNT(at.id) AS completed_count, COALESCE(SUM(at.score), 0) AS total_score,
                    COALESCE(SUM(at.max_score), 0) AS total_max_score
             FROM users u
             LEFT JOIN attempts at ON at.user_id = u.id
             WHERE u.role = 'student' AND u.class_name = ?
             GROUP BY u.id
             ORDER BY total_score DESC, u.fullname COLLATE NOCASE ASC`
          )
          .bind(cls.name)
          .all();
        return jsonRes({
          class: { ...cls, invite_active: Boolean(cls.invite_active) },
          students: (rows || []).map((r) => {
            const ts = Math.round(Number(r.total_score) * 100) / 100;
            const tm = Math.round(Number(r.total_max_score) * 100) / 100;
            return {
              ...r,
              is_activated: Boolean(r.is_activated),
              must_set_password: Boolean(r.must_set_password),
              completed_count: Number(r.completed_count),
              total_score: ts,
              total_max_score: tm,
              percentage: tm > 0 ? Math.round((ts / tm) * 10000) / 100 : 0,
            };
          }),
        });
      }

      const err = requireAdminErr();
      if (err) return err;

      if (method === 'PUT' && sub === 'invite' && !sub2) {
        const body = (await readJsonBody(request)) || {};
        const nextActive = body.invite_active !== undefined ? (body.invite_active ? 1 : 0) : cls.invite_active;
        let nextCode = cls.invite_code;
        if (typeof body.invite_code === 'string' && body.invite_code.trim()) {
          const cleaned = body.invite_code.replace(/\s+/g, '').trim().toUpperCase();
          if (cleaned.length < 4 || cleaned.length > 16) return jsonRes({ error: 'کد دعوت باید بین ۴ تا ۱۶ کاراکتر باشد.' }, 400);
          nextCode = cleaned;
        }
        await db.prepare('UPDATE classes SET invite_active = ?, invite_code = ? WHERE id = ?').bind(nextActive, nextCode, classId).run();
        return jsonRes({
          message: nextActive ? `دعوت‌نامه کلاس «${cls.name}» فعال شد.` : `دعوت‌نامه کلاس «${cls.name}» غیرفعال شد.`,
          class: { id: cls.id, name: cls.name, invite_token: cls.invite_token, invite_code: nextCode, invite_active: Boolean(nextActive) },
        });
      }

      if (method === 'POST' && sub === 'invite' && sub2 === 'regenerate') {
        const nextToken = randomHex(6);
        const nextCode = generateShareCode(6);
        await db.prepare('UPDATE classes SET invite_token = ?, invite_code = ?, invite_active = 1 WHERE id = ?').bind(nextToken, nextCode, classId).run();
        return jsonRes({
          message: `لینک و کد دعوت جدید برای کلاس «${cls.name}» ساخته شد.`,
          class: { id: cls.id, name: cls.name, invite_token: nextToken, invite_code: nextCode, invite_active: true },
        });
      }

      if (method === 'PUT' && !sub) {
        const body = (await readJsonBody(request)) || {};
        const newName = typeof body.name === 'string' ? body.name.trim() : '';
        if (!newName) return jsonRes({ error: 'نام جدید کلاس الزامی است.' }, 400);
        if (cls.name === newName) return jsonRes({ message: 'نام کلاس تغییری نکرد.', class: cls, classes: await getAllClasses(db) });
        const dup = await db.prepare('SELECT id FROM classes WHERE name = ? AND id != ?').bind(newName, classId).first();
        if (dup) return jsonRes({ error: `کلاسی با نام «${newName}» از قبل وجود دارد.` }, 409);

        await db.prepare('UPDATE classes SET name = ? WHERE id = ?').bind(newName, classId).run();
        const uRes = await db.prepare("UPDATE users SET class_name = ? WHERE role = 'student' AND class_name = ?").bind(newName, cls.name).run();
        const { results: affActs } = await db.prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?').bind(cls.name).all();
        await db.prepare('UPDATE activity_classes SET class_name = ? WHERE class_name = ?').bind(newName, cls.name).run();
        for (const row of affActs || []) await syncActivityClassSummary(db, row.activity_id);

        return jsonRes({
          message: `نام کلاس به «${newName}» تغییر یافت.`,
          class: { id: classId, name: newName },
          updated_students: Number(uRes.meta.changes || 0),
          updated_activities: (affActs || []).length,
          classes: await getAllClasses(db),
        });
      }

      if (method === 'DELETE' && !sub) {
        const uRes = await db.prepare("UPDATE users SET class_name = NULL WHERE role = 'student' AND class_name = ?").bind(cls.name).run();
        const { results: affActs } = await db.prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?').bind(cls.name).all();
        await db.prepare('DELETE FROM activity_classes WHERE class_name = ?').bind(cls.name).run();
        for (const row of affActs || []) await syncActivityClassSummary(db, row.activity_id);
        await db.prepare('DELETE FROM classes WHERE id = ?').bind(classId).run();
        return jsonRes({
          message: `کلاس «${cls.name}» با موفقیت حذف شد.`,
          id: classId,
          affected_students: Number(uRes.meta.changes || 0),
          affected_activities: (affActs || []).length,
          classes: await getAllClasses(db),
        });
      }
    }

    // ===== ACTIVITIES CRUD =====
    if (method === 'GET' && pathname === '/api/admin/activities') {
      const sql = `
        SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
               a.time_limit, a.is_active, a.max_score, a.created_by, a.created_at,
               creator.fullname AS creator_name, creator.role AS creator_role,
               (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count,
               COUNT(DISTINCT at.user_id) AS participant_count,
               COUNT(at.id) AS attempt_count,
               COALESCE(AVG(at.score), 0) AS avg_score
        FROM activities a
        LEFT JOIN users creator ON creator.id = a.created_by
        LEFT JOIN attempts at ON at.activity_id = a.id
        ${isTeacher ? 'WHERE a.created_by = ?' : ''}
        GROUP BY a.id
        ORDER BY a.created_at DESC, a.id DESC
      `;
      const { results: rows } = await (isTeacher ? db.prepare(sql).bind(user.id) : db.prepare(sql)).all();
      const classesMap = await getActivityClassesMap(db);
      return jsonRes({
        activities: (rows || []).map((r) => {
          const avgScore = Math.round(Number(r.avg_score) * 100) / 100;
          const maxScore = Number(r.max_score);
          const classNames = classesMap.get(r.id) || [];
          return {
            id: r.id,
            title: r.title,
            description: r.description,
            type: r.type,
            class_name: classNames.length > 0 ? classNames.join('، ') : null,
            class_names: classNames,
            audio_url: r.audio_url,
            game_template: r.game_template || null,
            time_limit: Number(r.time_limit) || 0,
            is_active: Boolean(r.is_active),
            max_score: maxScore,
            created_by: r.created_by || null,
            creator_name: r.creator_name || 'مدیر سامانه',
            creator_role: r.creator_role || 'admin',
            question_count: Number(r.question_count),
            participant_count: Number(r.participant_count),
            attempt_count: Number(r.attempt_count),
            avg_score: r.participant_count > 0 ? avgScore : 0,
            avg_percentage:
              r.participant_count > 0 && maxScore > 0 ? Math.round((avgScore / maxScore) * 10000) / 100 : 0,
            created_at: r.created_at,
          };
        }),
      });
    }

    if (method === 'POST' && pathname === '/api/admin/activities') {
      const body = await readJsonBody(request);
      const games = await getGamesManifest(env, request.url);
      const validGameIds = new Set(games.map((g) => g.id));
      const validation = validateSingleActivity(body, validGameIds);
      if (validation.errors.length > 0) {
        return jsonRes({ error: 'خطا در اعتبارسنجی اطلاعات فعالیت.', errors: validation.errors }, 400);
      }
      if (isTeacher && validation.normalized.class_names.length > 0) {
        const existingSet = new Set(await getAllClasses(db));
        const unknown = validation.normalized.class_names.filter((c) => !existingSet.has(c));
        if (unknown.length > 0) {
          return jsonRes({ error: `کلاس «${unknown[0]}» در سامانه وجود ندارد.` }, 400);
        }
      }
      const [created] = await insertValidatedActivities(db, [validation.normalized], user.id);
      return jsonRes({ message: 'فعالیت با موفقیت ایجاد شد.', activity: created }, 201);
    }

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
      if (isTeacher) {
        const existingSet = new Set(await getAllClasses(db));
        for (const act of validation.activities) {
          const unknown = (act.class_names || []).filter((c) => !existingSet.has(c));
          if (unknown.length > 0) {
            return jsonRes({ valid: false, error: `کلاس «${unknown[0]}» در سامانه وجود ندارد.`, errors: [`کلاس «${unknown[0]}» در سامانه وجود ندارد.`] }, 400);
          }
        }
      }
      if (dryRun) {
        return jsonRes({ valid: true, dryRun: true, count: validation.activities.length, activities: validation.activities });
      }
      const created = await insertValidatedActivities(db, validation.activities, user.id);
      return jsonRes({ valid: true, message: `${created.length} فعالیت با موفقیت در سامانه ثبت شد.`, count: created.length, activities: created }, 201);
    }

    const actMatch = pathname.match(/^\/api\/admin\/activities\/(\d+)(?:\/(test-grade))?$/i);
    if (actMatch) {
      const activityId = Number(actMatch[1]);
      const sub = actMatch[2] ? actMatch[2].toLowerCase() : null;
      const existing = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
      if (!existing) return jsonRes({ error: 'فعالیت یافت نشد.' }, 404);
      if (isTeacher && existing.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.' }, 403);
      }

      if (method === 'GET' && !sub) {
        const { results: qRows } = await db
          .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
          .bind(activityId)
          .all();
        const classNames = await getActivityClasses(db, activityId);
        return jsonRes({
          activity: {
            ...existing,
            class_name: classNames.length > 0 ? classNames.join('، ') : null,
            class_names: classNames,
            is_active: Boolean(existing.is_active),
            max_score: Number(existing.max_score),
          },
          questions: (qRows || []).map((q) => {
            const options = q.options_json ? JSON.parse(q.options_json) : null;
            const correct = JSON.parse(q.correct_json);
            return {
              id: q.id,
              order_index: q.order_index,
              type: inferQuestionType(existing.type, correct, options, q.type),
              prompt: q.prompt,
              options,
              correct,
              score: Number(q.score),
            };
          }),
        });
      }

      if (method === 'PUT' && !sub) {
        const body = (await readJsonBody(request)) || {};
        const title = body.title !== undefined ? String(body.title).trim() : existing.title;
        if (!title) return jsonRes({ error: 'عنوان فعالیت نباید خالی باشد.' }, 400);
        const description = body.description !== undefined ? String(body.description).trim() : existing.description;

        let nextClassNames = null;
        if (body.class_names !== undefined || body.class_name !== undefined) {
          const parsed = normalizeTargetClasses(body.class_names, body.class_name);
          if (!parsed.valid) return jsonRes({ error: 'مقدار کلاس‌های هدف نامعتبر است.' }, 400);
          if (isTeacher && parsed.classes.length > 0) {
            const existingSet = new Set(await getAllClasses(db));
            const unknown = parsed.classes.filter((c) => !existingSet.has(c));
            if (unknown.length > 0) return jsonRes({ error: `کلاس «${unknown[0]}» وجود ندارد.` }, 400);
          }
          nextClassNames = parsed.classes;
        }

        let timeLimit = Number(existing.time_limit) || 0;
        if (body.time_limit !== undefined && body.time_limit !== null && body.time_limit !== '') {
          const t = Number(body.time_limit);
          if (!Number.isInteger(t) || t < 0) return jsonRes({ error: 'محدودیت زمانی نامعتبر است.' }, 400);
          timeLimit = t;
        }
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
        const audioUrl = body.audio_url !== undefined ? (String(body.audio_url || '').trim() || null) : existing.audio_url;

        let gameTemplate = existing.game_template || null;
        if (body.game_template !== undefined) {
          if (!body.game_template) gameTemplate = null;
          else {
            const games = await getGamesManifest(env, request.url);
            const clean = String(body.game_template).trim().replace(/\.html$/i, '');
            if (!games.some((g) => g.id === clean)) return jsonRes({ error: `قالب بازی «${body.game_template}» یافت نشد.` }, 400);
            gameTemplate = clean;
          }
        }

        await db
          .prepare('UPDATE activities SET title = ?, description = ?, time_limit = ?, is_active = ?, audio_url = ?, game_template = ? WHERE id = ?')
          .bind(title, description, timeLimit, isActive, audioUrl, gameTemplate, activityId)
          .run();

        const savedClassNames = nextClassNames !== null
          ? await setActivityClasses(db, activityId, nextClassNames)
          : await getActivityClasses(db, activityId);

        const updated = await db.prepare('SELECT * FROM activities WHERE id = ?').bind(activityId).first();
        return jsonRes({
          message: 'فعالیت با موفقیت ویرایش شد.',
          activity: {
            ...updated,
            class_name: savedClassNames.length > 0 ? savedClassNames.join('، ') : null,
            class_names: savedClassNames,
            is_active: Boolean(updated.is_active),
            max_score: Number(updated.max_score),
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
        const graded = gradeSubmission(existing, qRows || [], body.answers);
        return jsonRes({
          score: graded.score,
          max_score: graded.max_score,
          percentage: graded.percentage,
          details: graded.details,
        });
      }
    }

    // GET /api/admin/attempts/:activityId
    const attMatch = pathname.match(/^\/api\/admin\/attempts\/(\d+)$/i);
    if (method === 'GET' && attMatch) {
      const activityId = Number(attMatch[1]);
      const activity = await db
        .prepare('SELECT id, title, type, class_name, max_score, created_by FROM activities WHERE id = ?')
        .bind(activityId)
        .first();
      if (!activity) return jsonRes({ error: 'فعالیت مورد نظر یافت نشد.' }, 404);
      if (isTeacher && activity.created_by !== user.id) {
        return jsonRes({ error: 'شما فقط به پاسخ‌نامه‌های فعالیت‌های خودتان دسترسی دارید.' }, 403);
      }
      const { results: rows } = await db
        .prepare(
          `SELECT at.id, at.user_id, u.fullname, u.username, u.class_name, at.score, at.max_score, at.submitted_at
           FROM attempts at
           JOIN users u ON u.id = at.user_id
           WHERE at.activity_id = ?
           ORDER BY at.score DESC, at.submitted_at ASC`
        )
        .bind(activityId)
        .all();

      return jsonRes({
        activity: { ...activity, max_score: Number(activity.max_score) },
        attempts: (rows || []).map((r) => {
          const score = Math.round(Number(r.score) * 100) / 100;
          const maxScore = Math.round(Number(r.max_score) * 100) / 100;
          return {
            id: r.id,
            user_id: r.user_id,
            fullname: r.fullname,
            username: r.username,
            class_name: r.class_name,
            score,
            max_score: maxScore,
            percentage: maxScore > 0 ? Math.round((score / maxScore) * 10000) / 100 : 0,
            submitted_at: r.submitted_at,
          };
        }),
      });
    }

    // ===== TEACHERS MANAGEMENT (ADMIN ONLY) =====
    if (pathname === '/api/admin/teachers' && method === 'GET') {
      const err = requireAdminErr();
      if (err) return err;
      const { results } = await db
        .prepare(
          `SELECT u.id, u.fullname, u.username, u.created_at,
                  (SELECT COUNT(*) FROM activities a WHERE a.created_by = u.id) AS activity_count
           FROM users u WHERE u.role = 'teacher' ORDER BY u.created_at DESC, u.id DESC`
        )
        .all();
      return jsonRes({ teachers: results || [] });
    }

    if (pathname === '/api/admin/teachers' && method === 'POST') {
      const err = requireAdminErr();
      if (err) return err;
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
      return jsonRes({ message: `حساب دبیر «${fullname}» با موفقیت ایجاد شد.`, id: Number(ins.meta.last_row_id) }, 201);
    }

    const teacherMatch = pathname.match(/^\/api\/admin\/teachers\/(\d+)(?:\/(password))?$/i);
    if (teacherMatch) {
      const err = requireAdminErr();
      if (err) return err;
      const tid = Number(teacherMatch[1]);
      if (method === 'PUT' && teacherMatch[2] === 'password') {
        const body = (await readJsonBody(request)) || {};
        const password = typeof body.password === 'string' ? body.password : '';
        if (password.length < 4) return jsonRes({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' }, 400);
        const hash = await hashPassword(password);
        await db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND role = 'teacher'").bind(hash, tid).run();
        return jsonRes({ message: 'رمز عبور دبیر با موفقیت تغییر یافت.' });
      }
      if (method === 'DELETE' && !teacherMatch[2]) {
        await db.prepare("DELETE FROM users WHERE id = ? AND role = 'teacher'").bind(tid).run();
        return jsonRes({ message: 'حساب دبیر با موفقیت حذف شد.', id: tid });
      }
    }

    if (method === 'POST' && pathname === '/api/admin/upload-audio') {
      return jsonRes(
        { error: 'در نسخه رایگان Cloudflare، لینک مستقیم فایل صوتی را در کادر آدرس صوت قرار دهید.' },
        400
      );
    }
  }

  return jsonRes({ error: 'مسیر API یافت نشد.' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }

      if (pathname.toLowerCase().startsWith('/games/') && pathname.toLowerCase().endsWith('.html')) {
        return new Response('دسترسی مستقیم به فایل بازی مجاز نیست.', { status: 403 });
      }

      if (pathname === '/admin') {
        return await env.ASSETS.fetch(new Request(new URL('/admin.html', request.url)));
      }
      if (pathname === '/join' || /^\/join\/[^/]+\/?$/i.test(pathname)) {
        return await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
      }

      return await env.ASSETS.fetch(request);
    } catch (err) {
      return jsonRes({ error: err && err.message ? err.message : 'خطای داخلی سرور رخ داد.' }, 500);
    }
  },
};
