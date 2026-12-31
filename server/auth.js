const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { getDb } = require('./db');
const { getSecretsDir } = require('./paths');

function resolveJwtSecret() {
  if (process.env.FARNO_JWT_SECRET && process.env.FARNO_JWT_SECRET.trim()) {
    return process.env.FARNO_JWT_SECRET.trim();
  }
  try {
    const dir = getSecretsDir();
    fs.mkdirSync(dir, { recursive: true });
    const secretFile = path.join(dir, '.jwt_secret');
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return 'farno-school-secret-key-change-in-production-2026';
  }
}

const JWT_SECRET = resolveJwtSecret();
const JWT_EXPIRES_IN = '30d';

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function verifyAndAttachUser(token, req, res, next) {
  if (!token) {
    return res.status(401).json({ error: 'احراز هویت انجام نشده است. لطفاً وارد شوید.' });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const db = getDb();
    const user = db
      .prepare(
        `SELECT id, fullname, username, role, class_name, student_code, father_name, mobile, subject,
                COALESCE(is_activated, 1) AS is_activated,
                COALESCE(must_set_password, 0) AS must_set_password,
                created_at
         FROM users WHERE id = ?`
      )
      .get(payload.id);

    if (!user) {
      return res.status(401).json({ error: 'کاربر یافت نشد. لطفاً دوباره وارد شوید.' });
    }

    req.user = {
      ...user,
      is_activated: Boolean(user.is_activated),
      must_set_password: Boolean(user.must_set_password),
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'نشست شما منقضی شده یا نامعتبر است. لطفاً دوباره وارد شوید.' });
  }
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const parts = authHeader.split(' ');
  const token = parts.length === 2 && parts[0].toLowerCase() === 'bearer' ? parts[1] : null;
  return verifyAndAttachUser(token, req, res, next);
}

function authenticateTokenOrQuery(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const parts = authHeader.split(' ');
  const headerToken = parts.length === 2 && parts[0].toLowerCase() === 'bearer' ? parts[1] : null;
  const queryToken = typeof req.query.token === 'string' && req.query.token.trim() ? req.query.token.trim() : null;
  return verifyAndAttachUser(headerToken || queryToken, req, res, next);
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'دسترسی فقط برای مدیر کل سامانه مجاز است.' });
  }
  return next();
}

function requireStaff(req, res, next) {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'teacher')) {
    return res.status(403).json({ error: 'دسترسی فقط برای مدیر و دبیران سامانه مجاز است.' });
  }
  return next();
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normalizeUsername(raw) {
  if (typeof raw !== 'string') return '';
  let str = raw
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0649/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9');

  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }

  return str.replace(/\s+/g, ' ').trim().toLowerCase();
}

function requireStudent(req, res, next) {
  if (!req.user || req.user.role !== 'student') {
    return res.status(403).json({ error: 'این بخش فقط برای دانش‌آموزان قابل دسترس است.' });
  }
  return next();
}

module.exports = {
  signToken,
  authenticateToken,
  authenticateTokenOrQuery,
  requireAdmin,
  requireStaff,
  requireStudent,
  normalizeUsername,
};
