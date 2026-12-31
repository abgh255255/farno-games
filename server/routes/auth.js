const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb, ensureClassInvites } = require('../db');
const { signToken, authenticateToken, normalizeUsername } = require('../auth');

const router = express.Router();

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normalizeInviteCode(raw) {
  if (typeof raw !== 'string') return '';
  let str = raw;
  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return str.replace(/\s+/g, '').trim().toUpperCase();
}

function serializeUser(row) {
  return {
    id: row.id,
    fullname: row.fullname,
    username: row.username,
    role: row.role,
    class_name: row.class_name,
    student_code: row.student_code || null,
    father_name: row.father_name || null,
    mobile: row.mobile || null,
    subject: row.subject || null,
    is_activated: row.is_activated === undefined ? true : Boolean(row.is_activated),
    must_set_password: Boolean(row.must_set_password),
    created_at: row.created_at,
  };
}

// POST /api/register — self-registration is disabled (Mode A: Excel + Class Invite)
router.post('/register', (_req, res) => {
  return res.status(403).json({
    error: 'ثبت‌نام آزاد دانش‌آموزان غیرفعال است. لطفاً با لینک و کد دعوت کلاس خود وارد سامانه شوید.',
  });
});

// POST /api/teachers/register — open self-registration for any teacher (no school limit!)
router.post('/teachers/register', (req, res) => {
  const body = req.body || {};
  const fullname = typeof body.fullname === 'string' ? body.fullname.trim().replace(/\s+/g, ' ') : '';
  const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 80) : null;

  if (!fullname || fullname.length < 2) {
    return res.status(400).json({ error: 'نام و نام خانوادگی معلم باید حداقل ۲ کاراکتر باشد.' });
  }

  const normalizedUsername = normalizeUsername(rawUsername);
  if (!normalizedUsername || normalizedUsername.length < 3) {
    return res.status(400).json({ error: 'نام کاربری یا ایمیل باید حداقل ۳ کاراکتر باشد.' });
  }
  if (normalizedUsername.length > 80) {
    return res.status(400).json({ error: 'نام کاربری نباید بیش از ۸۰ کاراکتر باشد.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'رمز عبور باید حداقل ۴ کاراکتر باشد.' });
  }

  const db = getDb();
  const exists = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ?')
    .get(normalizedUsername);
  if (exists) {
    return res.status(409).json({ error: 'این نام کاربری یا ایمیل قبلاً ثبت شده است. لطفاً وارد شوید یا نام کاربری دیگری انتخاب کنید.' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const insertRes = db
    .prepare(
      `INSERT INTO users (fullname, username, password_hash, role, class_name, subject, is_activated, must_set_password)
       VALUES (?, ?, ?, 'teacher', NULL, ?, 1, 0)`
    )
    .run(fullname, normalizedUsername, passwordHash, subject || null);

  const user = db
    .prepare(
      `SELECT id, fullname, username, role, class_name, student_code, father_name, mobile, subject,
              COALESCE(is_activated, 1) AS is_activated,
              COALESCE(must_set_password, 0) AS must_set_password,
              created_at
       FROM users WHERE id = ?`
    )
    .get(Number(insertRes.lastInsertRowid));

  const token = signToken(user);
  return res.status(201).json({
    message: 'حساب معلم با موفقیت ساخته شد! به داشبورد خود خوش آمدید.',
    token,
    user: serializeUser(user),
  });
});

// GET /api/invite/:token — resolve class invite link metadata (does NOT expose invite_code)
router.get('/invite/:token', (req, res) => {
  const token = typeof req.params.token === 'string' ? req.params.token.trim().toLowerCase() : '';
  if (!token) {
    return res.status(400).json({ error: 'لینک دعوت نامعتبر است.' });
  }

  const db = getDb();
  ensureClassInvites(db);
  const cls = db
    .prepare(
      'SELECT id, name, invite_token, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?'
    )
    .get(token);

  if (!cls) {
    return res.status(404).json({ error: 'لینک دعوت یافت نشد یا منقضی شده است.' });
  }

  return res.json({
    class_name: cls.name,
    invite_token: cls.invite_token,
    invite_active: Boolean(cls.invite_active),
  });
});

// POST /api/invite/join — student joins/activates via class invite link + invite code + student code
router.post('/invite/join', (req, res) => {
  const { invite_token, invite_code, student_code } = req.body || {};

  const cleanCode = normalizeInviteCode(invite_code);
  const cleanStudentCode = normalizeUsername(student_code).replace(/\s+/g, '');
  const cleanToken =
    typeof invite_token === 'string' && invite_token.trim()
      ? invite_token.trim().toLowerCase()
      : '';

  if (!cleanCode) {
    return res.status(400).json({ error: 'وارد کردن کد دعوت کلاس الزامی است.' });
  }
  if (!cleanStudentCode) {
    return res.status(400).json({ error: 'وارد کردن کد دانش‌آموزی الزامی است.' });
  }

  const db = getDb();
  ensureClassInvites(db);

  let targetClass = null;
  if (cleanToken) {
    targetClass = db
      .prepare(
        'SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?'
      )
      .get(cleanToken);
    if (!targetClass) {
      return res.status(404).json({ error: 'لینک دعوت نامعتبر است یا تغییر کرده است.' });
    }
    if (!targetClass.invite_active) {
      return res.status(403).json({
        error: `دعوت‌نامه کلاس «${targetClass.name}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید.`,
      });
    }
    if (normalizeInviteCode(targetClass.invite_code) !== cleanCode) {
      return res.status(400).json({ error: 'کد دعوت واردشده برای این کلاس نادرست است.' });
    }
  } else {
    targetClass = db
      .prepare(
        'SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE UPPER(invite_code) = ?'
      )
      .get(cleanCode);
    if (!targetClass) {
      return res.status(400).json({ error: 'کد دعوت کلاس نادرست است.' });
    }
    if (!targetClass.invite_active) {
      return res.status(403).json({
        error: `دعوت‌نامه کلاس «${targetClass.name}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید.`,
      });
    }
  }

  // Mode A: student MUST already exist in school Excel roster for this exact class
  const studentRow = db
    .prepare(
      `SELECT * FROM users
       WHERE role = 'student'
         AND (LOWER(username) = ? OR LOWER(COALESCE(student_code, '')) = ?)
       LIMIT 1`
    )
    .get(cleanStudentCode, cleanStudentCode);

  if (!studentRow) {
    return res.status(404).json({
      error:
        'کد دانش‌آموزی شما در لیست رسمی مدرسه یافت نشد. لطفاً کد را بررسی کنید یا به مدیر مدرسه اطلاع دهید.',
    });
  }

  if ((studentRow.class_name || '').trim() !== targetClass.name) {
    return res.status(403).json({
      error: `کد دانش‌آموزی شما متعلق به کلاس «${targetClass.name}» نیست. لطفاً از لینک و کد دعوت کلاس خودتان استفاده کنید.`,
    });
  }

  // Anti-hijack: once a student has activated AND chosen a personal password, block re-entry via invite link
  const alreadyActivated = Boolean(studentRow.is_activated);
  const stillNeedsPassword = Boolean(studentRow.must_set_password);
  if (alreadyActivated && !stillNeedsPassword) {
    return res.status(409).json({
      error:
        'حساب کاربری شما قبلاً فعال شده و دارای رمز عبور شخصی است. لطفاً از صفحه ورود با کد دانش‌آموزی و رمز عبور خود وارد شوید.',
    });
  }

  db.prepare('UPDATE users SET is_activated = 1, must_set_password = 1 WHERE id = ?').run(
    studentRow.id
  );

  const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(studentRow.id);
  const user = serializeUser(updatedRow);
  const token = signToken(user);

  return res.json({
    token,
    user,
    message: `با موفقیت به کلاس «${targetClass.name}» ملحق شدید! لطفاً اکنون در بخش پروفایل رمز عبور شخصی خود را انتخاب کنید.`,
  });
});

// POST /api/login
router.post('/login', (req, res) => {
  const { username, password } = req.body || {};

  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی هستند.' });
  }

  const db = getDb();
  const cleanLoginUsername = normalizeUsername(username);
  const userRow = db
    .prepare(
      `SELECT * FROM users
       WHERE LOWER(username) = ?
          OR (role = 'student' AND LOWER(COALESCE(student_code, '')) = ?)
       LIMIT 1`
    )
    .get(cleanLoginUsername, cleanLoginUsername);

  if (!userRow) {
    return res.status(401).json({ error: 'نام کاربری یا رمز عبور نادرست است.' });
  }

  if (userRow.role === 'student' && (!userRow.is_activated || userRow.must_set_password)) {
    return res.status(403).json({
      error:
        'حساب کاربری شما هنوز فعال نشده یا رمز عبور شخصی ندارد. لطفاً ابتدا از طریق لینک و کد دعوت کلاس خود وارد شده و در بخش پروفایل رمز عبور انتخاب کنید.',
    });
  }

  if (!bcrypt.compareSync(password, userRow.password_hash)) {
    return res.status(401).json({ error: 'نام کاربری یا رمز عبور نادرست است.' });
  }

  const user = serializeUser(userRow);
  const token = signToken(user);
  return res.json({ token, user });
});

// GET /api/me
router.get('/me', authenticateToken, (req, res) => {
  return res.json({ user: req.user });
});

// PUT /api/me/password — first-time password setup (after invite join) OR normal password change
router.put('/me/password', authenticateToken, (req, res) => {
  const { current_password, new_password } = req.body || {};

  if (typeof new_password !== 'string' || new_password.length < 4) {
    return res.status(400).json({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' });
  }

  const db = getDb();
  const userRow = db
    .prepare('SELECT id, password_hash, COALESCE(must_set_password, 0) AS must_set_password FROM users WHERE id = ?')
    .get(req.user.id);
  if (!userRow) {
    return res.status(404).json({ error: 'کاربر یافت نشد.' });
  }

  const isFirstSetup = Boolean(userRow.must_set_password);
  if (!isFirstSetup) {
    if (typeof current_password !== 'string' || !current_password) {
      return res.status(400).json({ error: 'وارد کردن رمز عبور فعلی الزامی است.' });
    }
    if (!bcrypt.compareSync(current_password, userRow.password_hash)) {
      return res.status(401).json({ error: 'رمز عبور فعلی نادرست است.' });
    }
  }

  const nextHash = bcrypt.hashSync(new_password, 10);
  db.prepare(
    'UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?'
  ).run(nextHash, req.user.id);

  const freshRow = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({
    message: isFirstSetup
      ? 'رمز عبور شخصی شما با موفقیت ثبت شد! اکنون می‌توانید از تمام امکانات سامانه استفاده کنید.'
      : 'رمز عبور شما با موفقیت تغییر یافت.',
    user: serializeUser(freshRow),
  });
});

module.exports = router;
