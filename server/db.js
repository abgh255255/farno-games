const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { getDefaultDbPath } = require('./paths');

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateInviteToken() {
  return crypto.randomBytes(6).toString('hex'); // 12 lowercase hex chars
}

function generateInviteCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += INVITE_CODE_ALPHABET[bytes[i] % INVITE_CODE_ALPHABET.length];
  }
  return code;
}

function generateShareCode(length = 6) {
  return generateInviteCode(length);
}

function ensureActivityShareCodes(db) {
  const missing = db
    .prepare("SELECT id FROM activities WHERE share_code IS NULL OR TRIM(share_code) = ''")
    .all();
  if (missing.length === 0) return;

  const updateStmt = db.prepare(
    'UPDATE activities SET share_code = ?, public_enabled = COALESCE(public_enabled, 1) WHERE id = ?'
  );
  for (const row of missing) {
    let updated = false;
    for (let tries = 0; tries < 8 && !updated; tries++) {
      try {
        updateStmt.run(generateShareCode(tries < 4 ? 6 : 8), row.id);
        updated = true;
      } catch (_) {
        // retry on rare unique collision
      }
    }
  }
}

function ensureClassInvites(db) {
  const missing = db
    .prepare(
      "SELECT id FROM classes WHERE invite_token IS NULL OR TRIM(invite_token) = '' OR invite_code IS NULL OR TRIM(invite_code) = ''"
    )
    .all();
  if (missing.length === 0) return;

  const updateStmt = db.prepare(
    'UPDATE classes SET invite_token = COALESCE(NULLIF(TRIM(invite_token), \'\'), ?), invite_code = COALESCE(NULLIF(TRIM(invite_code), \'\'), ?), invite_active = COALESCE(invite_active, 1) WHERE id = ?'
  );
  for (const row of missing) {
    let updated = false;
    for (let tries = 0; tries < 5 && !updated; tries++) {
      try {
        updateStmt.run(generateInviteToken(), generateInviteCode(), row.id);
        updated = true;
      } catch (_) {
        // retry on rare unique token collision
      }
    }
  }
}

const DEFAULT_CLASSES = [
  'هفتم ۱',
  'هفتم ۲',
  'هفتم ۳',
  'هشتم ۱',
  'هشتم ۲',
  'هشتم ۳',
  'نهم ۱',
  'نهم ۲',
  'نهم ۳',
];

let dbInstance = null;

function getDbPath() {
  return getDefaultDbPath();
}

function initDatabase(customPath) {
  const dbPath = customPath || getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      invite_token TEXT UNIQUE,
      invite_code TEXT,
      invite_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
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
    );

    CREATE TABLE IF NOT EXISTS activities (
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
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      order_index INTEGER NOT NULL,
      type TEXT,
      prompt TEXT NOT NULL,
      options_json TEXT,
      correct_json TEXT NOT NULL,
      score REAL NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      answers_json TEXT NOT NULL,
      score REAL NOT NULL,
      max_score REAL NOT NULL,
      submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS activity_classes (
      activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      class_name TEXT NOT NULL,
      PRIMARY KEY (activity_id, class_name)
    );

    CREATE TABLE IF NOT EXISTS public_attempts (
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
    );

    CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
    CREATE INDEX IF NOT EXISTS idx_activities_active_class ON activities(is_active, class_name);
    CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index);
    CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_activity ON attempts(activity_id);
    CREATE INDEX IF NOT EXISTS idx_activity_classes_class ON activity_classes(class_name);
    CREATE INDEX IF NOT EXISTS idx_public_attempts_activity ON public_attempts(activity_id, score DESC, submitted_at ASC);
  `);

  // Migrate existing users table to allow 'teacher' role if needed
  const usersTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
    .get();
  if (usersTableMeta && usersTableMeta.sql && !usersTableMeta.sql.includes("'teacher'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN;
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fullname TEXT NOT NULL,
          username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
          class_name TEXT,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO users_new (id, fullname, username, password_hash, role, class_name, created_at)
        SELECT id, fullname, username, password_hash, role, class_name, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
        CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
        COMMIT;
      `);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch (_) {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Migrate existing activities table to allow 'mixed' type if needed
  const actTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'activities'")
    .get();
  if (actTableMeta && actTableMeta.sql && !actTableMeta.sql.includes("'mixed'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN;
        CREATE TABLE activities_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          type TEXT NOT NULL DEFAULT 'mixed' CHECK(type IN ('mixed', 'tf', 'mcq4', 'multi', 'short', 'audio')),
          class_name TEXT,
          audio_url TEXT,
          time_limit INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          max_score REAL NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO activities_new (id, title, description, type, class_name, audio_url, time_limit, is_active, max_score, created_by, created_at)
        SELECT id, title, description, type, class_name, audio_url, time_limit, is_active, max_score, created_by, created_at FROM activities;
        DROP TABLE activities;
        ALTER TABLE activities_new RENAME TO activities;
        CREATE INDEX IF NOT EXISTS idx_activities_active_class ON activities(is_active, class_name);
        COMMIT;
      `);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch (_) {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Migrate existing classes table to add invite_token, invite_code, invite_active if missing
  const classCols = db.prepare('PRAGMA table_info(classes)').all().map((c) => c.name);
  if (!classCols.includes('invite_token')) {
    db.exec('ALTER TABLE classes ADD COLUMN invite_token TEXT;');
  }
  if (!classCols.includes('invite_code')) {
    db.exec('ALTER TABLE classes ADD COLUMN invite_code TEXT;');
  }
  if (!classCols.includes('invite_active')) {
    db.exec('ALTER TABLE classes ADD COLUMN invite_active INTEGER NOT NULL DEFAULT 1;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_classes_invite_token ON classes(invite_token);');

  // Migrate existing users table to add student profile, teacher subject & activation columns if missing
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  for (const colName of ['student_code', 'first_name', 'last_name', 'father_name', 'mobile', 'subject']) {
    if (!userCols.includes(colName)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${colName} TEXT;`);
    }
  }
  if (!userCols.includes('is_activated')) {
    db.exec('ALTER TABLE users ADD COLUMN is_activated INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userCols.includes('must_set_password')) {
    db.exec('ALTER TABLE users ADD COLUMN must_set_password INTEGER NOT NULL DEFAULT 0;');
  }

  // Migrate existing activities table to add 'game_template', 'share_code', 'public_enabled' columns if missing
  const actCols = db.prepare('PRAGMA table_info(activities)').all();
  if (!actCols.some((col) => col.name === 'game_template')) {
    db.exec('ALTER TABLE activities ADD COLUMN game_template TEXT;');
  }
  if (!actCols.some((col) => col.name === 'share_code')) {
    db.exec('ALTER TABLE activities ADD COLUMN share_code TEXT;');
  }
  if (!actCols.some((col) => col.name === 'public_enabled')) {
    db.exec('ALTER TABLE activities ADD COLUMN public_enabled INTEGER NOT NULL DEFAULT 1;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_share_code ON activities(share_code);');

  // Migrate existing questions table to add 'type' column if missing
  const qCols = db.prepare('PRAGMA table_info(questions)').all();
  if (!qCols.some((col) => col.name === 'type')) {
    db.exec('ALTER TABLE questions ADD COLUMN type TEXT;');
  }

  // Migrate existing attempts table to remove UNIQUE(user_id, activity_id) so students can replay & earn points
  const attTableMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attempts'")
    .get();
  if (attTableMeta && attTableMeta.sql && /UNIQUE\s*\(\s*user_id\s*,\s*activity_id\s*\)/i.test(attTableMeta.sql)) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN;
        CREATE TABLE attempts_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
          answers_json TEXT NOT NULL,
          score REAL NOT NULL,
          max_score REAL NOT NULL,
          submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO attempts_new (id, user_id, activity_id, answers_json, score, max_score, submitted_at)
        SELECT id, user_id, activity_id, answers_json, score, max_score, submitted_at FROM attempts;
        DROP TABLE attempts;
        ALTER TABLE attempts_new RENAME TO attempts;
        CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
        CREATE INDEX IF NOT EXISTS idx_attempts_activity ON attempts(activity_id);
        COMMIT;
      `);
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch (_) {
        // ignore
      }
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Migrate legacy single activities.class_name values into activity_classes if needed
  db.exec(`
    INSERT OR IGNORE INTO activity_classes (activity_id, class_name)
    SELECT a.id, TRIM(a.class_name)
    FROM activities a
    WHERE a.class_name IS NOT NULL
      AND TRIM(a.class_name) != ''
      AND NOT EXISTS (
        SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id
      );
  `);

  // Seed default classes if empty
  const classCount = db.prepare('SELECT COUNT(*) AS count FROM classes').get().count;
  if (classCount === 0) {
    const insertClass = db.prepare(
      'INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)'
    );
    for (const cls of DEFAULT_CLASSES) {
      insertClass.run(cls, generateInviteToken(), generateInviteCode());
    }
  }

  // Ensure every existing class has an invite_token and invite_code
  ensureClassInvites(db);

  // Ensure every existing activity has a unique public share_code
  ensureActivityShareCodes(db);

  // Seed default admin account if no admin exists
  const adminExists = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (!adminExists) {
    const adminUsername = process.env.FARNO_ADMIN_USER || 'admin';
    const adminPassword = process.env.FARNO_ADMIN_PASS || 'admin123';
    const passwordHash = bcrypt.hashSync(adminPassword, 10);
    db.prepare(
      `INSERT INTO users (fullname, username, password_hash, role, class_name)
       VALUES (?, ?, ?, 'admin', NULL)`
    ).run('مدیر سامانه فرنو', adminUsername, passwordHash);
  }

  dbInstance = db;
  return db;
}

function getDb() {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function runInTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (_) {
      // ignore rollback error
    }
    throw err;
  }
}

function ensureClassExists(db, className) {
  if (!className || typeof className !== 'string') return;
  const trimmed = className.trim();
  if (!trimmed) return;
  db.prepare(
    'INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)'
  ).run(trimmed, generateInviteToken(), generateInviteCode());
}

function normalizeTargetClasses(rawClassNames, rawClassName) {
  const source = rawClassNames !== undefined ? rawClassNames : rawClassName;
  if (source === undefined || source === null || source === '') {
    return { valid: true, classes: [] };
  }

  if (typeof source === 'string') {
    const trimmed = source.trim();
    return { valid: true, classes: trimmed ? [trimmed] : [] };
  }

  if (Array.isArray(source)) {
    const seen = new Set();
    const list = [];
    for (const item of source) {
      if (typeof item !== 'string' || !item.trim()) {
        return { valid: false, classes: [] };
      }
      const trimmed = item.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    return { valid: true, classes: list };
  }

  return { valid: false, classes: [] };
}

function syncActivityClassSummary(db, activityId) {
  const rows = db
    .prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE')
    .all(activityId);
  const summary = rows.length > 0 ? rows.map((r) => r.class_name).join('، ') : null;
  db.prepare('UPDATE activities SET class_name = ? WHERE id = ?').run(summary, activityId);
  return rows.map((r) => r.class_name);
}

function setActivityClasses(db, activityId, classNames) {
  db.prepare('DELETE FROM activity_classes WHERE activity_id = ?').run(activityId);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO activity_classes (activity_id, class_name) VALUES (?, ?)'
  );
  for (const name of classNames) {
    ensureClassExists(db, name);
    insert.run(activityId, name);
  }
  return syncActivityClassSummary(db, activityId);
}

function getActivityClasses(db, activityId) {
  return db
    .prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE')
    .all(activityId)
    .map((r) => r.class_name);
}

function getActivityClassesMap(db, activityIds) {
  const map = new Map();
  if (!Array.isArray(activityIds) || activityIds.length === 0) return map;

  const placeholders = activityIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT activity_id, class_name
       FROM activity_classes
       WHERE activity_id IN (${placeholders})
       ORDER BY class_name COLLATE NOCASE`
    )
    .all(...activityIds);

  for (const row of rows) {
    if (!map.has(row.activity_id)) {
      map.set(row.activity_id, []);
    }
    map.get(row.activity_id).push(row.class_name);
  }
  return map;
}

function getAllClasses(db) {
  const rows = db.prepare(`
    SELECT name FROM (
      SELECT name FROM classes
      UNION
      SELECT DISTINCT class_name AS name FROM users WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
      UNION
      SELECT DISTINCT class_name AS name FROM activity_classes WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
    )
    ORDER BY name COLLATE NOCASE
  `).all();
  return rows.map((r) => r.name);
}

module.exports = {
  initDatabase,
  getDb,
  closeDb,
  runInTransaction,
  generateInviteToken,
  generateInviteCode,
  generateShareCode,
  ensureClassInvites,
  ensureActivityShareCodes,
  ensureClassExists,
  normalizeTargetClasses,
  syncActivityClassSummary,
  setActivityClasses,
  getActivityClasses,
  getActivityClassesMap,
  getAllClasses,
};
