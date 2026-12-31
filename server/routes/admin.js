const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const XLSX = require('xlsx');
const {
  getDb,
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
} = require('../db');
const { getUploadsDir } = require('../paths');
const { authenticateToken, requireAdmin, requireStaff, normalizeUsername } = require('../auth');
const {
  validateSingleActivity,
  validateImportPayload,
  insertValidatedActivities,
} = require('../services/json-import');
const { getGameById } = require('../services/games');
const { gradeSubmission, inferQuestionType } = require('../services/grading');
const {
  generateStudentsTemplateBuffer,
  parseAndValidateStudentsExcel,
  importValidatedStudents,
} = require('../services/excel-students');

const router = express.Router();

const UPLOADS_DIR = getUploadsDir();
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.webm', '.aac']);
const MAX_AUDIO_SIZE = 50 * 1024 * 1024; // 50 MB

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_AUDIO_EXTS.has(ext) ? ext : '.mp3';
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    cb(null, `audio-${unique}${safeExt}`);
  },
});

const uploadAudio = multer({
  storage,
  limits: { fileSize: MAX_AUDIO_SIZE },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isAudioMime = typeof file.mimetype === 'string' && file.mimetype.startsWith('audio/');
    if (ALLOWED_AUDIO_EXTS.has(ext) || isAudioMime) {
      return cb(null, true);
    }
    return cb(new Error('فرمت فایل صوتی مجاز نیست. فرمت‌های مجاز: mp3, wav, ogg, m4a, webm'));
  },
});

const ALLOWED_EXCEL_EXTS = new Set(['.xlsx', '.xls', '.csv']);
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_EXCEL_EXTS.has(ext)) {
      return cb(null, true);
    }
    return cb(new Error('فرمت فایل مجاز نیست. لطفاً فایل اکسل (.xlsx، .xls یا .csv) انتخاب کنید.'));
  },
});

// Protect all /api/admin/* endpoints for staff (admin + teacher); admin-only routes add requireAdmin
router.use(authenticateToken, requireStaff);

// Helper: verify teachers only attach activities to already-existing classes
function findUnknownClassesForTeacher(db, classNames) {
  if (!Array.isArray(classNames) || classNames.length === 0) return [];
  const existingSet = new Set(getAllClasses(db));
  return classNames.filter((name) => !existingSet.has(name));
}

// GET /api/admin/stats
router.get('/stats', (req, res) => {
  const db = getDb();
  const isTeacher = req.user.role === 'teacher';

  const studentCount = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'student'")
    .get().count;
  const teacherCount = db
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'teacher'")
    .get().count;

  const activityCount = isTeacher
    ? db.prepare('SELECT COUNT(*) AS count FROM activities WHERE created_by = ?').get(req.user.id).count
    : db.prepare('SELECT COUNT(*) AS count FROM activities').get().count;
  const activeActivityCount = isTeacher
    ? db
        .prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1 AND created_by = ?')
        .get(req.user.id).count
    : db.prepare('SELECT COUNT(*) AS count FROM activities WHERE is_active = 1').get().count;
  const attemptCount = isTeacher
    ? db
        .prepare(
          'SELECT COUNT(at.id) AS count FROM attempts at JOIN activities a ON a.id = at.activity_id WHERE a.created_by = ?'
        )
        .get(req.user.id).count
    : db.prepare('SELECT COUNT(*) AS count FROM attempts').get().count;
  const classes = getAllClasses(db);

  const publicAttemptCount = isTeacher
    ? db
        .prepare(
          'SELECT COUNT(pa.id) AS count FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id WHERE a.created_by = ?'
        )
        .get(req.user.id).count
    : db.prepare('SELECT COUNT(*) AS count FROM public_attempts').get().count;

  const publicPlayerCount = isTeacher
    ? db
        .prepare(
          `SELECT COUNT(DISTINCT LOWER(TRIM(pa.student_name)) || '||' || LOWER(TRIM(COALESCE(pa.student_group, '')))) AS count
           FROM public_attempts pa
           JOIN activities a ON a.id = pa.activity_id
           WHERE a.created_by = ?`
        )
        .get(req.user.id).count
    : db
        .prepare(
          `SELECT COUNT(DISTINCT LOWER(TRIM(student_name)) || '||' || LOWER(TRIM(COALESCE(student_group, '')))) AS count
           FROM public_attempts`
        )
        .get().count;

  const avgRow = isTeacher
    ? db
        .prepare(
          `SELECT
            COALESCE(SUM(s), 0) AS sum_score,
            COALESCE(SUM(m), 0) AS sum_max
           FROM (
             SELECT at.score AS s, at.max_score AS m
             FROM attempts at JOIN activities a ON a.id = at.activity_id
             WHERE a.created_by = ?
             UNION ALL
             SELECT pa.score AS s, pa.max_score AS m
             FROM public_attempts pa JOIN activities a ON a.id = pa.activity_id
             WHERE a.created_by = ?
           )`
        )
        .get(req.user.id, req.user.id)
    : db
        .prepare(
          `SELECT
            COALESCE(SUM(score), 0) AS sum_score,
            COALESCE(SUM(max_score), 0) AS sum_max
           FROM attempts`
        )
        .get();
  const avgPercentage =
    avgRow.sum_max > 0 ? Math.round((avgRow.sum_score / avgRow.sum_max) * 10000) / 100 : 0;

  const recentPublicAttempts = (
    isTeacher
      ? db
          .prepare(
            `SELECT pa.id, pa.activity_id, a.title AS activity_title, a.share_code,
                    pa.student_name, pa.student_group, pa.score, pa.max_score, pa.percentage, pa.submitted_at
             FROM public_attempts pa
             JOIN activities a ON a.id = pa.activity_id
             WHERE a.created_by = ?
             ORDER BY pa.submitted_at DESC, pa.id DESC
             LIMIT 12`
          )
          .all(req.user.id)
      : db
          .prepare(
            `SELECT pa.id, pa.activity_id, a.title AS activity_title, a.share_code,
                    pa.student_name, pa.student_group, pa.score, pa.max_score, pa.percentage, pa.submitted_at
             FROM public_attempts pa
             JOIN activities a ON a.id = pa.activity_id
             ORDER BY pa.submitted_at DESC, pa.id DESC
             LIMIT 12`
          )
          .all()
  ).map((r) => ({
    ...r,
    score: Math.round(Number(r.score) * 100) / 100,
    max_score: Math.round(Number(r.max_score) * 100) / 100,
    percentage: Math.round(Number(r.percentage) * 100) / 100,
  }));

  const classBreakdown = db
    .prepare(
      `
      SELECT
        u.class_name,
        COUNT(DISTINCT u.id) AS student_count,
        COUNT(at.id) AS attempt_count,
        COALESCE(SUM(at.score), 0) AS total_score,
        COALESCE(SUM(at.max_score), 0) AS total_max_score
      FROM users u
      LEFT JOIN attempts at ON at.user_id = u.id
      WHERE u.role = 'student' AND u.class_name IS NOT NULL AND TRIM(u.class_name) != ''
      GROUP BY u.class_name
      ORDER BY u.class_name COLLATE NOCASE
    `
    )
    .all()
    .map((row) => ({
      class_name: row.class_name,
      student_count: Number(row.student_count),
      attempt_count: Number(row.attempt_count),
      avg_percentage:
        row.total_max_score > 0
          ? Math.round((row.total_score / row.total_max_score) * 10000) / 100
          : 0,
    }));

  return res.json({
    students: Number(studentCount),
    teachers: Number(teacherCount),
    activities: Number(activityCount),
    active_activities: Number(activeActivityCount),
    attempts: Number(attemptCount),
    public_attempts: Number(publicAttemptCount),
    public_players: Number(publicPlayerCount),
    recent_public_attempts: recentPublicAttempts,
    classes_count: classes.length,
    classes,
    avg_percentage: avgPercentage,
    class_breakdown: classBreakdown,
  });
});

// GET /api/admin/users
router.get('/users', (req, res) => {
  const db = getDb();
  const classFilter =
    typeof req.query.class_name === 'string' && req.query.class_name.trim()
      ? req.query.class_name.trim()
      : null;

  const params = [];
  let whereExtra = '';
  if (classFilter) {
    whereExtra = 'AND u.class_name = ?';
    params.push(classFilter);
  }

  const rows = db
    .prepare(
      `
      SELECT
        u.id,
        u.fullname,
        u.username,
        u.class_name,
        u.student_code,
        u.first_name,
        u.last_name,
        u.father_name,
        u.mobile,
        COALESCE(u.is_activated, 1) AS is_activated,
        COALESCE(u.must_set_password, 0) AS must_set_password,
        u.created_at,
        COUNT(at.id) AS completed_count,
        COALESCE(SUM(at.score), 0) AS total_score,
        COALESCE(SUM(at.max_score), 0) AS total_max_score
      FROM users u
      LEFT JOIN attempts at ON at.user_id = u.id
      WHERE u.role = 'student' ${whereExtra}
      GROUP BY u.id
      ORDER BY u.created_at DESC, u.id DESC
    `
    )
    .all(...params);

  const users = rows.map((r) => {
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
  });

  return res.json({ users });
});

// GET /api/admin/activities — admin sees all; teacher sees ONLY activities they created themselves
router.get('/activities', (req, res) => {
  const db = getDb();
  ensureActivityShareCodes(db);
  const isTeacher = req.user.role === 'teacher';
  const whereClause = isTeacher ? 'WHERE a.created_by = ?' : '';
  const params = isTeacher ? [req.user.id] : [];

  const rows = db
    .prepare(
      `
      SELECT
        a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
        a.time_limit, a.is_active, a.max_score, a.created_by, a.created_at,
        a.share_code, COALESCE(a.public_enabled, 1) AS public_enabled,
        creator.fullname AS creator_name,
        creator.role AS creator_role,
        (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count,
        (SELECT COUNT(*) FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_attempt_count,
        (SELECT COUNT(DISTINCT LOWER(TRIM(pa.student_name)) || '||' || LOWER(TRIM(COALESCE(pa.student_group, ''))))
         FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_participant_count,
        (SELECT COALESCE(AVG(pa.percentage), 0) FROM public_attempts pa WHERE pa.activity_id = a.id) AS public_avg_percentage,
        COUNT(DISTINCT at.user_id) AS participant_count,
        COUNT(at.id) AS attempt_count,
        COALESCE(AVG(at.score), 0) AS avg_score
      FROM activities a
      LEFT JOIN users creator ON creator.id = a.created_by
      LEFT JOIN attempts at ON at.activity_id = a.id
      ${whereClause}
      GROUP BY a.id
      ORDER BY a.created_at DESC, a.id DESC
    `
    )
    .all(...params);

  const classesMap = getActivityClassesMap(db, rows.map((r) => r.id));

  const activities = rows.map((r) => {
    const avgScore = Math.round(Number(r.avg_score) * 100) / 100;
    const maxScore = Number(r.max_score);
    const classNames = classesMap.get(r.id) || [];
    const publicParticipants = Number(r.public_participant_count) || 0;
    const publicAttempts = Number(r.public_attempt_count) || 0;
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      type: r.type,
      class_name: classNames.length > 0 ? classNames.join('، ') : null,
      class_names: classNames,
      audio_url: r.audio_url,
      game_template: r.game_template || null,
      share_code: r.share_code || null,
      share_url: r.share_code ? `/play/${r.share_code}` : null,
      public_enabled: Boolean(r.public_enabled),
      time_limit: r.time_limit,
      is_active: Boolean(r.is_active),
      max_score: maxScore,
      created_by: r.created_by || null,
      creator_name: r.creator_name || 'مدیر سامانه',
      creator_role: r.creator_role || 'admin',
      question_count: Number(r.question_count),
      participant_count: Number(r.participant_count),
      attempt_count: Number(r.attempt_count),
      public_participant_count: publicParticipants,
      public_attempt_count: publicAttempts,
      public_avg_percentage:
        publicAttempts > 0 ? Math.round(Number(r.public_avg_percentage) * 100) / 100 : 0,
      avg_score: r.participant_count > 0 ? avgScore : 0,
      avg_percentage:
        r.participant_count > 0 && maxScore > 0
          ? Math.round((avgScore / maxScore) * 10000) / 100
          : 0,
      created_at: r.created_at,
    };
  });

  return res.json({ activities });
});

// GET /api/admin/activities/:id — full details including correct answers (admin only)
router.get('/activities/:id', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.' });
  }

  const questions = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId)
    .map((q) => {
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

  const classNames = getActivityClasses(db, activityId);

  return res.json({
    activity: {
      ...activity,
      class_name: classNames.length > 0 ? classNames.join('، ') : null,
      class_names: classNames,
      is_active: Boolean(activity.is_active),
      max_score: Number(activity.max_score),
    },
    questions,
  });
});

// POST /api/admin/activities — create single activity (admin or teacher)
router.post('/activities', (req, res) => {
  const validation = validateSingleActivity(req.body);
  if (validation.errors.length > 0) {
    return res.status(400).json({
      error: 'خطا در اعتبارسنجی اطلاعات فعالیت.',
      errors: validation.errors,
    });
  }

  const db = getDb();
  if (req.user.role === 'teacher') {
    const unknown = findUnknownClassesForTeacher(db, validation.normalized.class_names);
    if (unknown.length > 0) {
      return res.status(400).json({
        error: `کلاس‌های نامعتبر: ${unknown.join('، ')}. دبیران فقط می‌توانند فعالیت را به کلاس‌های موجود الصاق کنند.`,
        errors: unknown.map(
          (c) => `کلاس «${c}» در سامانه وجود ندارد. دبیران فقط می‌توانند فعالیت را به کلاس‌های موجود الصاق کنند.`
        ),
      });
    }
  }

  const [created] = insertValidatedActivities(db, [validation.normalized], req.user.id);
  return res.status(201).json({
    message: 'فعالیت با موفقیت ایجاد شد.',
    activity: created,
  });
});

// POST /api/admin/activities/import — batch or single JSON import (admin or teacher, supports ?dryRun=true)
router.post('/activities/import', (req, res) => {
  const dryRun = req.query.dryRun === 'true' || req.query.dryRun === '1' || req.body?.dryRun === true;
  const payload = req.body && req.body.payload !== undefined ? req.body.payload : req.body;

  const validation = validateImportPayload(payload);
  if (!validation.valid) {
    return res.status(400).json({
      valid: false,
      error: 'ساختار JSON دارای خطا است.',
      errors: validation.errors,
    });
  }

  const db = getDb();
  if (req.user.role === 'teacher') {
    const classErrors = [];
    validation.activities.forEach((act, idx) => {
      const unknown = findUnknownClassesForTeacher(db, act.class_names);
      if (unknown.length > 0) {
        const prefix = validation.activities.length > 1 ? `فعالیت ${idx + 1} — ` : '';
        unknown.forEach((c) => {
          classErrors.push(
            `${prefix}کلاس «${c}» در سامانه وجود ندارد. دبیران فقط می‌توانند فعالیت را به کلاس‌های موجود الصاق کنند.`
          );
        });
      }
    });
    if (classErrors.length > 0) {
      return res.status(400).json({
        valid: false,
        error: classErrors[0],
        errors: classErrors,
      });
    }
  }

  if (dryRun) {
    return res.json({
      valid: true,
      dryRun: true,
      count: validation.activities.length,
      activities: validation.activities,
    });
  }

  const created = insertValidatedActivities(db, validation.activities, req.user.id);
  return res.status(201).json({
    valid: true,
    message: `${created.length} فعالیت با موفقیت در سامانه ثبت شد.`,
    count: created.length,
    activities: created,
  });
});

// PUT /api/admin/activities/:id — edit activity metadata (admin: all, teacher: own activities only)
router.put('/activities/:id', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!existing) {
    return res.status(404).json({ error: 'فعالیت یافت نشد.' });
  }

  if (req.user.role === 'teacher' && existing.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط مجاز به ویرایش فعالیت‌هایی هستید که خودتان طراحی کرده‌اید.' });
  }

  const body = req.body || {};
  const title =
    body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!title) {
    return res.status(400).json({ error: 'عنوان فعالیت نباید خالی باشد.' });
  }

  const description =
    body.description !== undefined ? String(body.description).trim() : existing.description;

  let nextClassNames = null;
  if (body.class_names !== undefined || body.class_name !== undefined) {
    const parsedClasses = normalizeTargetClasses(body.class_names, body.class_name);
    if (!parsedClasses.valid) {
      return res.status(400).json({ error: 'مقدار کلاس‌های هدف نامعتبر است.' });
    }
    if (req.user.role === 'teacher') {
      const unknown = findUnknownClassesForTeacher(db, parsedClasses.classes);
      if (unknown.length > 0) {
        return res.status(400).json({
          error: `کلاس «${unknown[0]}» در سامانه وجود ندارد. دبیران فقط می‌توانند فعالیت را به کلاس‌های موجود الصاق کنند.`,
        });
      }
    }
    nextClassNames = parsedClasses.classes;
  }

  let timeLimit = existing.time_limit;
  if (body.time_limit !== undefined && body.time_limit !== null && body.time_limit !== '') {
    const parsedTime = Number(body.time_limit);
    if (!Number.isInteger(parsedTime) || parsedTime < 0) {
      return res.status(400).json({ error: 'محدودیت زمانی باید عدد صحیح غیرمنفی باشد.' });
    }
    timeLimit = parsedTime;
  }

  const isActive =
    body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;

  const publicEnabled =
    body.public_enabled !== undefined
      ? body.public_enabled
        ? 1
        : 0
      : existing.public_enabled === undefined || existing.public_enabled === null
      ? 1
      : existing.public_enabled;

  let audioUrl = existing.audio_url;
  if (body.audio_url !== undefined) {
    audioUrl =
      typeof body.audio_url === 'string' && body.audio_url.trim()
        ? body.audio_url.trim()
        : null;
  }

  let gameTemplate = existing.game_template || null;
  if (body.game_template !== undefined) {
    if (body.game_template === null || body.game_template === '') {
      gameTemplate = null;
    } else if (typeof body.game_template === 'string') {
      const matched = getGameById(body.game_template);
      if (!matched) {
        return res.status(400).json({ error: `قالب بازی «${body.game_template}» یافت نشد.` });
      }
      gameTemplate = matched.id;
    } else {
      return res.status(400).json({ error: 'قالب بازی نامعتبر است.' });
    }
  }

  const savedClassNames = runInTransaction(db, () => {
    db.prepare(
      `UPDATE activities
       SET title = ?, description = ?, time_limit = ?, is_active = ?, public_enabled = ?, audio_url = ?, game_template = ?
       WHERE id = ?`
    ).run(title, description, timeLimit, isActive, publicEnabled, audioUrl, gameTemplate, activityId);

    if (nextClassNames !== null) {
      return setActivityClasses(db, activityId, nextClassNames);
    }
    return getActivityClasses(db, activityId);
  });

  const updated = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  return res.json({
    message: 'فعالیت با موفقیت ویرایش شد.',
    activity: {
      ...updated,
      share_url: updated.share_code ? `/play/${updated.share_code}` : null,
      public_enabled: Boolean(updated.public_enabled !== 0),
      class_name: savedClassNames.length > 0 ? savedClassNames.join('، ') : null,
      class_names: savedClassNames,
      is_active: Boolean(updated.is_active),
      max_score: Number(updated.max_score),
    },
  });
});

// DELETE /api/admin/activities/:id — admin: all, teacher: own activities only
router.delete('/activities/:id', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id, title, created_by FROM activities WHERE id = ?').get(activityId);
  if (!existing) {
    return res.status(404).json({ error: 'فعالیت یافت نشد.' });
  }

  if (req.user.role === 'teacher' && existing.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط مجاز به حذف فعالیت‌هایی هستید که خودتان طراحی کرده‌اید.' });
  }

  db.prepare('DELETE FROM activities WHERE id = ?').run(activityId);
  return res.json({ message: 'فعالیت با موفقیت حذف شد.', id: activityId });
});

// POST /api/admin/upload-audio
router.post('/upload-audio', (req, res, next) => {
  uploadAudio.single('audio')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'حجم فایل صوتی نباید بیشتر از ۵۰ مگابایت باشد.' });
      }
      return res.status(400).json({ error: err.message || 'خطا در آپلود فایل صوتی.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'هیچ فایل صوتی انتخاب نشده است.' });
    }
    return res.status(201).json({
      audio_url: `/uploads/${req.file.filename}`,
      filename: req.file.filename,
      original_name: req.file.originalname,
      size: req.file.size,
    });
  });
});

// GET /api/admin/attempts/:activityId
router.get('/attempts/:activityId', (req, res) => {
  const activityId = Number(req.params.activityId);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  ensureActivityShareCodes(db);
  const activity = db
    .prepare('SELECT id, title, type, class_name, max_score, created_by, share_code FROM activities WHERE id = ?')
    .get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط به پاسخ‌نامه‌های فعالیت‌های خودتان دسترسی دارید.' });
  }

  const rows = db
    .prepare(
      `
      SELECT
        at.id,
        at.user_id,
        u.fullname,
        u.username,
        u.class_name,
        at.score,
        at.max_score,
        at.submitted_at
      FROM attempts at
      JOIN users u ON u.id = at.user_id
      WHERE at.activity_id = ?
      ORDER BY at.score DESC, at.submitted_at ASC
    `
    )
    .all(activityId);

  const attempts = rows.map((r) => {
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
  });

  const publicRows = db
    .prepare(
      `SELECT id, student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
       FROM public_attempts
       WHERE activity_id = ?
       ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
    )
    .all(activityId);

  const publicAttempts = publicRows.map((r) => ({
    id: r.id,
    student_name: r.student_name,
    student_group: r.student_group || '',
    score: Math.round(Number(r.score) * 100) / 100,
    max_score: Math.round(Number(r.max_score) * 100) / 100,
    percentage: Math.round(Number(r.percentage) * 100) / 100,
    correct_count: Number(r.correct_count) || 0,
    total_questions: Number(r.total_questions) || 0,
    submitted_at: r.submitted_at,
  }));

  return res.json({
    activity: {
      ...activity,
      share_url: activity.share_code ? `/play/${activity.share_code}` : null,
      max_score: Number(activity.max_score),
    },
    attempts,
    public_attempts: publicAttempts,
  });
});

// POST /api/admin/activities/:id/regenerate-share-code — generate a fresh share code for an activity
router.post('/activities/:id/regenerate-share-code', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }
  const db = getDb();
  const activity = db.prepare('SELECT id, title, created_by FROM activities WHERE id = ?').get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط مجاز به تغییر لینک فعالیت‌های خودتان هستید.' });
  }

  let newCode = null;
  for (let tries = 0; tries < 10; tries++) {
    const candidate = generateShareCode(tries < 5 ? 6 : 8);
    const exists = db.prepare('SELECT id FROM activities WHERE share_code = ?').get(candidate);
    if (!exists) {
      newCode = candidate;
      break;
    }
  }
  if (!newCode) newCode = generateShareCode(10);

  db.prepare('UPDATE activities SET share_code = ?, public_enabled = 1 WHERE id = ?').run(newCode, activityId);
  return res.json({
    message: 'لینک و کد اشتراک‌گذاری جدید ساخته شد.',
    share_code: newCode,
    share_url: `/play/${newCode}`,
  });
});

// GET /api/admin/activities/:id/public-attempts — list public link student scores for teacher
router.get('/activities/:id/public-attempts', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }
  const db = getDb();
  ensureActivityShareCodes(db);
  const activity = db
    .prepare('SELECT id, title, share_code, game_template, max_score, created_by FROM activities WHERE id = ?')
    .get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط به امتیازات فعالیت‌های خودتان دسترسی دارید.' });
  }

  const rows = db
    .prepare(
      `SELECT id, student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
       FROM public_attempts
       WHERE activity_id = ?
       ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
    )
    .all(activityId);

  const attempts = rows.map((r) => ({
    id: r.id,
    student_name: r.student_name,
    student_group: r.student_group || '',
    score: Math.round(Number(r.score) * 100) / 100,
    max_score: Math.round(Number(r.max_score) * 100) / 100,
    percentage: Math.round(Number(r.percentage) * 100) / 100,
    correct_count: Number(r.correct_count) || 0,
    total_questions: Number(r.total_questions) || 0,
    submitted_at: r.submitted_at,
  }));

  return res.json({
    activity: {
      ...activity,
      share_url: activity.share_code ? `/play/${activity.share_code}` : null,
      max_score: Number(activity.max_score),
    },
    attempts,
  });
});

// GET /api/admin/activities/:id/public-attempts/export — export student scores as Excel (.xlsx)
router.get('/activities/:id/public-attempts/export', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }
  const db = getDb();
  const activity = db
    .prepare('SELECT id, title, share_code, created_by FROM activities WHERE id = ?')
    .get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط به خروجی فعالیت‌های خودتان دسترسی دارید.' });
  }

  const rows = db
    .prepare(
      `SELECT student_name, student_group, score, max_score, percentage, correct_count, total_questions, submitted_at
       FROM public_attempts
       WHERE activity_id = ?
       ORDER BY score DESC, percentage DESC, submitted_at ASC`
    )
    .all(activityId);

  const sheetData = rows.map((r, idx) => ({
    'رتبه / ردیف': idx + 1,
    'نام دانش‌آموز': r.student_name,
    'کلاس / گروه': r.student_group || '—',
    'امتیاز کسب‌شده': Math.round(Number(r.score) * 100) / 100,
    'بارم کل': Math.round(Number(r.max_score) * 100) / 100,
    'درصد': `${Math.round(Number(r.percentage) * 100) / 100}%`,
    'تعداد صحیح': `${Number(r.correct_count) || 0} از ${Number(r.total_questions) || 0}`,
    'زمان ثبت': r.submitted_at,
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    sheetData.length > 0
      ? sheetData
      : [{ 'رتبه / ردیف': '', 'نام دانش‌آموز': 'هنوز امتیازی ثبت نشده است' }]
  );
  XLSX.utils.book_append_sheet(wb, ws, 'Scores');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="scores-${activity.share_code || activity.id}.xlsx"`
  );
  return res.send(buf);
});

// DELETE /api/admin/public-attempts/:attemptId — delete a public attempt (e.g. test/spam entry)
router.delete('/public-attempts/:attemptId', (req, res) => {
  const attemptId = Number(req.params.attemptId);
  if (!Number.isInteger(attemptId) || attemptId <= 0) {
    return res.status(400).json({ error: 'شناسه رکورد نامعتبر است.' });
  }
  const db = getDb();
  const row = db
    .prepare(
      `SELECT pa.id, a.created_by
       FROM public_attempts pa
       JOIN activities a ON a.id = pa.activity_id
       WHERE pa.id = ?`
    )
    .get(attemptId);
  if (!row) {
    return res.status(404).json({ error: 'رکورد امتیاز یافت نشد.' });
  }
  if (req.user.role === 'teacher' && row.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط مجاز به حذف رکوردهای فعالیت‌های خودتان هستید.' });
  }
  db.prepare('DELETE FROM public_attempts WHERE id = ?').run(attemptId);
  return res.json({ message: 'رکورد امتیاز با موفقیت حذف شد.', id: attemptId });
});

// Helper to sync any class names found in users/activity_classes into classes table
function syncClassesTable(db) {
  db.exec(`
    INSERT OR IGNORE INTO classes (name)
    SELECT DISTINCT TRIM(class_name) FROM users
    WHERE class_name IS NOT NULL AND TRIM(class_name) != '';

    INSERT OR IGNORE INTO classes (name)
    SELECT DISTINCT TRIM(class_name) FROM activity_classes
    WHERE class_name IS NOT NULL AND TRIM(class_name) != '';
  `);
}

// GET /api/admin/classes — full list of classes with student, invite & activity stats
router.get('/classes', (_req, res) => {
  const db = getDb();
  syncClassesTable(db);
  ensureClassInvites(db);

  const rows = db
    .prepare(
      `
      SELECT
        c.id,
        c.name,
        c.invite_token,
        c.invite_code,
        COALESCE(c.invite_active, 1) AS invite_active,
        (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name) AS student_count,
        (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name AND COALESCE(u.is_activated, 1) = 1 AND COALESCE(u.must_set_password, 0) = 0) AS activated_count,
        (SELECT COUNT(DISTINCT ac.activity_id) FROM activity_classes ac WHERE ac.class_name = c.name) AS activity_count,
        (
          SELECT COUNT(*) FROM attempts at
          JOIN users u ON u.id = at.user_id
          WHERE u.role = 'student' AND u.class_name = c.name
        ) AS attempt_count,
        (
          SELECT COALESCE(SUM(at.score), 0) FROM attempts at
          JOIN users u ON u.id = at.user_id
          WHERE u.role = 'student' AND u.class_name = c.name
        ) AS total_score,
        (
          SELECT COALESCE(SUM(at.max_score), 0) FROM attempts at
          JOIN users u ON u.id = at.user_id
          WHERE u.role = 'student' AND u.class_name = c.name
        ) AS total_max_score
      FROM classes c
      ORDER BY c.name COLLATE NOCASE
    `
    )
    .all();

  const classes = rows.map((r) => ({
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
      r.total_max_score > 0
        ? Math.round((r.total_score / r.total_max_score) * 10000) / 100
        : 0,
  }));

  return res.json({ classes });
});

// GET /api/admin/classes/:id/students — list students belonging to a specific class
router.get('/classes/:id/students', (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isInteger(classId) || classId <= 0) {
    return res.status(400).json({ error: 'شناسه کلاس نامعتبر است.' });
  }

  const db = getDb();
  ensureClassInvites(db);
  const cls = db
    .prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?')
    .get(classId);
  if (!cls) {
    return res.status(404).json({ error: 'کلاس مورد نظر یافت نشد.' });
  }

  const rows = db
    .prepare(
      `
      SELECT
        u.id,
        u.fullname,
        u.username,
        u.class_name,
        u.student_code,
        u.first_name,
        u.last_name,
        u.father_name,
        u.mobile,
        COALESCE(u.is_activated, 1) AS is_activated,
        COALESCE(u.must_set_password, 0) AS must_set_password,
        u.created_at,
        COUNT(at.id) AS completed_count,
        COALESCE(SUM(at.score), 0) AS total_score,
        COALESCE(SUM(at.max_score), 0) AS total_max_score
      FROM users u
      LEFT JOIN attempts at ON at.user_id = u.id
      WHERE u.role = 'student' AND u.class_name = ?
      GROUP BY u.id
      ORDER BY total_score DESC, u.fullname COLLATE NOCASE ASC
    `
    )
    .all(cls.name);

  const students = rows.map((r) => {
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
  });

  return res.json({
    class: {
      ...cls,
      invite_active: Boolean(cls.invite_active),
    },
    students,
  });
});

// POST /api/admin/classes — create a new class with invite token & code (admin only)
router.post('/classes', requireAdmin, (req, res) => {
  const name = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name) {
    return res.status(400).json({ error: 'نام کلاس الزامی است.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM classes WHERE name = ?').get(name);
  if (existing) {
    return res.status(409).json({ error: `کلاس «${name}» قبلاً ثبت شده است.` });
  }

  const inviteToken = generateInviteToken();
  const inviteCode = generateInviteCode();
  const info = db
    .prepare('INSERT INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
    .run(name, inviteToken, inviteCode);
  const created = {
    id: Number(info.lastInsertRowid),
    name,
    invite_token: inviteToken,
    invite_code: inviteCode,
    invite_active: true,
  };
  return res.status(201).json({
    message: `کلاس «${name}» با موفقیت ایجاد شد.`,
    class: created,
    classes: getAllClasses(db),
  });
});

// PUT /api/admin/classes/:id/invite — toggle invite_active or update invite_code (admin only)
router.put('/classes/:id/invite', requireAdmin, (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isInteger(classId) || classId <= 0) {
    return res.status(400).json({ error: 'شناسه کلاس نامعتبر است.' });
  }

  const db = getDb();
  ensureClassInvites(db);
  const cls = db
    .prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?')
    .get(classId);
  if (!cls) {
    return res.status(404).json({ error: 'کلاس مورد نظر یافت نشد.' });
  }

  const nextActive =
    req.body && req.body.invite_active !== undefined
      ? req.body.invite_active
        ? 1
        : 0
      : cls.invite_active;

  let nextCode = cls.invite_code;
  if (req.body && typeof req.body.invite_code === 'string' && req.body.invite_code.trim()) {
    const cleaned = req.body.invite_code.replace(/\s+/g, '').trim().toUpperCase();
    if (cleaned.length < 4 || cleaned.length > 16) {
      return res.status(400).json({ error: 'کد دعوت باید بین ۴ تا ۱۶ کاراکتر باشد.' });
    }
    nextCode = cleaned;
  }

  db.prepare('UPDATE classes SET invite_active = ?, invite_code = ? WHERE id = ?').run(
    nextActive,
    nextCode,
    classId
  );

  return res.json({
    message: nextActive
      ? `دعوت‌نامه کلاس «${cls.name}» فعال شد.`
      : `دعوت‌نامه کلاس «${cls.name}» غیرفعال شد.`,
    class: {
      id: cls.id,
      name: cls.name,
      invite_token: cls.invite_token,
      invite_code: nextCode,
      invite_active: Boolean(nextActive),
    },
  });
});

// POST /api/admin/classes/:id/invite/regenerate — generate fresh invite token & code (admin only)
router.post('/classes/:id/invite/regenerate', requireAdmin, (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isInteger(classId) || classId <= 0) {
    return res.status(400).json({ error: 'شناسه کلاس نامعتبر است.' });
  }

  const db = getDb();
  const cls = db
    .prepare('SELECT id, name, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?')
    .get(classId);
  if (!cls) {
    return res.status(404).json({ error: 'کلاس مورد نظر یافت نشد.' });
  }

  const nextToken = generateInviteToken();
  const nextCode = generateInviteCode();
  db.prepare('UPDATE classes SET invite_token = ?, invite_code = ?, invite_active = 1 WHERE id = ?').run(
    nextToken,
    nextCode,
    classId
  );

  return res.json({
    message: `لینک و کد دعوت جدید برای کلاس «${cls.name}» ساخته شد.`,
    class: {
      id: cls.id,
      name: cls.name,
      invite_token: nextToken,
      invite_code: nextCode,
      invite_active: true,
    },
  });
});

// PUT /api/admin/classes/:id — rename a class and cascade to students & activities (admin only)
router.put('/classes/:id', requireAdmin, (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isInteger(classId) || classId <= 0) {
    return res.status(400).json({ error: 'شناسه کلاس نامعتبر است.' });
  }

  const newName = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!newName) {
    return res.status(400).json({ error: 'نام جدید کلاس الزامی است.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(classId);
  if (!existing) {
    return res.status(404).json({ error: 'کلاس مورد نظر یافت نشد.' });
  }

  if (existing.name === newName) {
    return res.json({
      message: 'نام کلاس تغییری نکرد.',
      class: existing,
      classes: getAllClasses(db),
    });
  }

  const duplicate = db
    .prepare('SELECT id FROM classes WHERE name = ? AND id != ?')
    .get(newName, classId);
  if (duplicate) {
    return res.status(409).json({ error: `کلاسی با نام «${newName}» از قبل وجود دارد.` });
  }

  const stats = runInTransaction(db, () => {
    db.prepare('UPDATE classes SET name = ? WHERE id = ?').run(newName, classId);
    const uRes = db
      .prepare("UPDATE users SET class_name = ? WHERE role = 'student' AND class_name = ?")
      .run(newName, existing.name);

    const affectedActivityRows = db
      .prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?')
      .all(existing.name);

    db.prepare('UPDATE activity_classes SET class_name = ? WHERE class_name = ?').run(
      newName,
      existing.name
    );

    for (const row of affectedActivityRows) {
      syncActivityClassSummary(db, row.activity_id);
    }

    return {
      updated_students: Number(uRes.changes),
      updated_activities: affectedActivityRows.length,
    };
  });

  return res.json({
    message: `نام کلاس به «${newName}» تغییر یافت.`,
    class: { id: classId, name: newName },
    ...stats,
    classes: getAllClasses(db),
  });
});

// DELETE /api/admin/classes/:id — delete a class (admin only)
router.delete('/classes/:id', requireAdmin, (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isInteger(classId) || classId <= 0) {
    return res.status(400).json({ error: 'شناسه کلاس نامعتبر است.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(classId);
  if (!existing) {
    return res.status(404).json({ error: 'کلاس مورد نظر یافت نشد.' });
  }

  const stats = runInTransaction(db, () => {
    const uRes = db
      .prepare("UPDATE users SET class_name = NULL WHERE role = 'student' AND class_name = ?")
      .run(existing.name);

    const affectedActivityRows = db
      .prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?')
      .all(existing.name);

    db.prepare('DELETE FROM activity_classes WHERE class_name = ?').run(existing.name);

    for (const row of affectedActivityRows) {
      syncActivityClassSummary(db, row.activity_id);
    }

    db.prepare('DELETE FROM classes WHERE id = ?').run(classId);
    return {
      affected_students: Number(uRes.changes),
      affected_activities: affectedActivityRows.length,
    };
  });

  return res.json({
    message: `کلاس «${existing.name}» با موفقیت حذف شد.`,
    id: classId,
    ...stats,
    classes: getAllClasses(db),
  });
});

// PUT /api/admin/users/:id/class — change a student's assigned class (admin only)
router.put('/users/:id/class', requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ error: 'شناسه دانش‌آموز نامعتبر است.' });
  }

  const rawClass = req.body ? req.body.class_name : null;
  const className = typeof rawClass === 'string' && rawClass.trim() ? rawClass.trim() : null;

  const db = getDb();
  const student = db
    .prepare("SELECT id, fullname FROM users WHERE id = ? AND role = 'student'")
    .get(userId);
  if (!student) {
    return res.status(404).json({ error: 'دانش‌آموز مورد نظر یافت نشد.' });
  }

  if (className) {
    ensureClassExists(db, className);
  }

  db.prepare('UPDATE users SET class_name = ? WHERE id = ?').run(className, userId);

  return res.json({
    message: className
      ? `کلاس «${student.fullname}» به «${className}» تغییر یافت.`
      : `کلاس «${student.fullname}» حذف شد.`,
    user_id: userId,
    class_name: className,
  });
});

// POST /api/admin/activities/:id/test-grade — dry-run auto-grading for admin testing (does NOT save to attempts)
router.post('/activities/:id/test-grade', (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط مجاز به تست فعالیت‌های خودتان هستید.' });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId);

  const answers = req.body ? req.body.answers : {};
  const graded = gradeSubmission(activity, questionRows, answers);

  return res.json({
    test_mode: true,
    score: graded.score,
    max_score: graded.max_score,
    percentage: graded.percentage,
    details: graded.details,
  });
});

// PUT /api/admin/users/:id/password — admin resets a student's forgotten password (admin only)
router.put('/users/:id/password', requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(400).json({ error: 'شناسه دانش‌آموز نامعتبر است.' });
  }

  const newPassword = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' });
  }

  const db = getDb();
  const student = db
    .prepare("SELECT id, fullname, username FROM users WHERE id = ? AND role = 'student'")
    .get(userId);
  if (!student) {
    return res.status(404).json({ error: 'دانش‌آموز مورد نظر یافت نشد.' });
  }

  const nextHash = bcrypt.hashSync(newPassword, 10);
  db.prepare(
    'UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?'
  ).run(nextHash, userId);

  return res.json({
    message: `رمز عبور جدید برای «${student.fullname}» (${student.username}) با موفقیت ثبت شد.`,
    user_id: userId,
    username: student.username,
  });
});

// ===== TEACHER MANAGEMENT (ADMIN ONLY) =====

// GET /api/admin/teachers — list all teachers with count of activities they designed
router.get('/teachers', requireAdmin, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `
      SELECT
        u.id,
        u.fullname,
        u.username,
        u.created_at,
        COUNT(a.id) AS activity_count
      FROM users u
      LEFT JOIN activities a ON a.created_by = u.id
      WHERE u.role = 'teacher'
      GROUP BY u.id
      ORDER BY u.created_at DESC, u.id DESC
    `
    )
    .all();

  return res.json({
    teachers: rows.map((r) => ({
      id: r.id,
      fullname: r.fullname,
      username: r.username,
      created_at: r.created_at,
      activity_count: Number(r.activity_count),
    })),
  });
});

// POST /api/admin/teachers — admin creates a new teacher account
router.post('/teachers', requireAdmin, (req, res) => {
  const { fullname, username, password } = req.body || {};

  if (typeof fullname !== 'string' || fullname.trim().length < 2) {
    return res.status(400).json({ error: 'نام و نام خانوادگی دبیر باید حداقل ۲ کاراکتر باشد.' });
  }

  const cleanUsername = normalizeUsername(username);
  if (
    cleanUsername.length < 2 ||
    cleanUsername.length > 40 ||
    !/^[\p{L}\p{N}._\-\s\u200C]+$/u.test(cleanUsername)
  ) {
    return res
      .status(400)
      .json({ error: 'نام کاربری باید ۲ تا ۴۰ کاراکتر و شامل حروف فارسی یا انگلیسی، عدد یا . _ - باشد.' });
  }

  if (typeof password !== 'string' || password.length < 4) {
    return res.status(400).json({ error: 'رمز عبور دبیر باید حداقل ۴ کاراکتر باشد.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(cleanUsername);
  if (existing) {
    return res.status(409).json({ error: 'این نام کاربری قبلاً در سامانه ثبت شده است.' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const resInfo = db
    .prepare(
      `INSERT INTO users (fullname, username, password_hash, role, class_name)
       VALUES (?, ?, ?, 'teacher', NULL)`
    )
    .run(fullname.trim(), cleanUsername, passwordHash);

  const teacher = db
    .prepare('SELECT id, fullname, username, role, created_at FROM users WHERE id = ?')
    .get(Number(resInfo.lastInsertRowid));

  return res.status(201).json({
    message: `حساب دبیر «${teacher.fullname}» با موفقیت ایجاد شد.`,
    teacher: {
      ...teacher,
      activity_count: 0,
    },
  });
});

// PUT /api/admin/teachers/:id/password — admin resets a teacher's password
router.put('/teachers/:id/password', requireAdmin, (req, res) => {
  const teacherId = Number(req.params.id);
  if (!Number.isInteger(teacherId) || teacherId <= 0) {
    return res.status(400).json({ error: 'شناسه دبیر نامعتبر است.' });
  }

  const newPassword = req.body && typeof req.body.password === 'string' ? req.body.password : '';
  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.' });
  }

  const db = getDb();
  const teacher = db
    .prepare("SELECT id, fullname, username FROM users WHERE id = ? AND role = 'teacher'")
    .get(teacherId);
  if (!teacher) {
    return res.status(404).json({ error: 'دبیر مورد نظر یافت نشد.' });
  }

  const nextHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, teacherId);

  return res.json({
    message: `رمز عبور جدید برای دبیر «${teacher.fullname}» ثبت شد.`,
    teacher_id: teacherId,
  });
});

// DELETE /api/admin/teachers/:id — admin deletes a teacher account (their designed activities stay active)
router.delete('/teachers/:id', requireAdmin, (req, res) => {
  const teacherId = Number(req.params.id);
  if (!Number.isInteger(teacherId) || teacherId <= 0) {
    return res.status(400).json({ error: 'شناسه دبیر نامعتبر است.' });
  }

  const db = getDb();
  const teacher = db
    .prepare("SELECT id, fullname FROM users WHERE id = ? AND role = 'teacher'")
    .get(teacherId);
  if (!teacher) {
    return res.status(404).json({ error: 'دبیر مورد نظر یافت نشد.' });
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(teacherId);
  return res.json({
    message: `حساب دبیر «${teacher.fullname}» حذف شد.`,
    id: teacherId,
  });
});

// ===== EXCEL STUDENT TEMPLATE & IMPORT (ADMIN ONLY) =====

// GET /api/admin/students/template — download ready-to-fill RTL Excel template
router.get('/students/template', requireAdmin, (_req, res) => {
  const db = getDb();
  const classes = getAllClasses(db);
  const buffer = generateStudentsTemplateBuffer(classes);

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="farno-students-template.xlsx"');
  return res.send(buffer);
});

// POST /api/admin/students/import — validate & import students from Excel (.xlsx/.xls/.csv)
router.post('/students/import', requireAdmin, (req, res) => {
  uploadExcel.single('file')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'حجم فایل اکسل نباید بیشتر از ۱۰ مگابایت باشد.' });
      }
      return res.status(400).json({ error: err.message || 'خطا در آپلود فایل اکسل.' });
    }
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'لطفاً یک فایل اکسل (.xlsx، .xls یا .csv) انتخاب کنید.' });
    }

    const dryRun =
      req.query.dryRun === 'true' ||
      req.query.dryRun === '1' ||
      (req.body && (req.body.dryRun === 'true' || req.body.dryRun === true));

    const passwordMode =
      req.body && ['student_code', 'mobile', 'custom'].includes(req.body.password_mode)
        ? req.body.password_mode
        : 'student_code';
    const customPassword =
      req.body && typeof req.body.custom_password === 'string' ? req.body.custom_password : '';
    const updateExisting =
      !req.body || req.body.update_existing === undefined
        ? true
        : req.body.update_existing === true || req.body.update_existing === 'true';

    if (passwordMode === 'custom' && customPassword.length < 4) {
      return res.status(400).json({
        valid: false,
        error: 'در حالت رمز ثابت، رمز عبور باید حداقل ۴ کاراکتر باشد.',
        errors: ['در حالت رمز ثابت، رمز عبور باید حداقل ۴ کاراکتر باشد.'],
      });
    }

    const db = getDb();
    const parsed = parseAndValidateStudentsExcel(req.file.buffer, db);
    if (!parsed.valid) {
      return res.status(400).json({
        valid: false,
        error: 'فایل اکسل دارای خطاهای ساختاری یا داده‌ای است.',
        errors: parsed.errors,
      });
    }

    if (dryRun) {
      return res.json({
        valid: true,
        dryRun: true,
        summary: parsed.summary,
        students: parsed.students,
      });
    }

    const result = importValidatedStudents(db, parsed.students, {
      passwordMode,
      customPassword,
      updateExisting,
    });

    const parts = [];
    if (result.created_count > 0) parts.push(`${result.created_count} دانش‌آموز جدید ثبت شد`);
    if (result.updated_count > 0) parts.push(`${result.updated_count} دانش‌آموز به‌روزرسانی شد`);
    if (result.skipped_count > 0) parts.push(`${result.skipped_count} ردیف تکراری رد شد`);

    return res.status(201).json({
      valid: true,
      message: parts.length > 0 ? parts.join('، ') + '.' : 'عملیات انجام شد.',
      ...result,
    });
  });
});

module.exports = router;
