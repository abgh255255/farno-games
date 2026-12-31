-- Farno Open Teacher Platform — Cloudflare D1 Schema
-- Note: The Worker also runs these CREATE TABLE IF NOT EXISTS statements automatically on first request.

CREATE TABLE IF NOT EXISTS users (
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
);

CREATE TABLE IF NOT EXISTS activities (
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

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activities_created_by ON activities(created_by);
CREATE INDEX IF NOT EXISTS idx_activities_share_code ON activities(share_code);
CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index);
CREATE INDEX IF NOT EXISTS idx_public_attempts_activity ON public_attempts(activity_id, score DESC, submitted_at ASC);
