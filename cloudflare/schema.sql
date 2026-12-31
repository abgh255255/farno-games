-- سامانه آموزشی دبیرستان متوسطه اول فرنو — Cloudflare D1 Schema
-- Note: cloudflare/worker.js creates & migrates all tables automatically on first request.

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

CREATE TABLE IF NOT EXISTS activity_classes (
  activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  class_name TEXT NOT NULL,
  PRIMARY KEY (activity_id, class_name)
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

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
CREATE INDEX IF NOT EXISTS idx_activities_active_class ON activities(is_active, class_name);
CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index);
CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
CREATE INDEX IF NOT EXISTS idx_attempts_activity ON attempts(activity_id);
CREATE INDEX IF NOT EXISTS idx_activity_classes_class ON activity_classes(class_name);
