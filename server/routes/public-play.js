const express = require('express');
const { getDb, ensureActivityShareCodes } = require('../db');
const { sanitizeQuestionForStudent, gradeSubmission, inferQuestionType } = require('../services/grading');
const { renderGameHtml, getGameById } = require('../services/games');

const router = express.Router();

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normalizeShareCode(raw) {
  if (typeof raw !== 'string') return '';
  let str = raw;
  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return str.replace(/\s+/g, '').trim().toUpperCase();
}

function findPublicActivityByCode(db, rawCode) {
  const code = normalizeShareCode(rawCode);
  if (!code) return null;
  ensureActivityShareCodes(db);
  return db
    .prepare(
      `SELECT
        a.*,
        u.fullname AS teacher_name,
        u.subject AS teacher_subject
       FROM activities a
       LEFT JOIN users u ON u.id = a.created_by
       WHERE UPPER(a.share_code) = ?`
    )
    .get(code);
}

function buildPublicLeaderboard(db, activityId, limit = 50) {
  const rows = db
    .prepare(
      `SELECT
        id,
        student_name,
        student_group,
        score,
        max_score,
        percentage,
        correct_count,
        total_questions,
        submitted_at
       FROM public_attempts
       WHERE activity_id = ?
       ORDER BY score DESC, percentage DESC, submitted_at ASC, id ASC`
    )
    .all(activityId);

  // Aggregate by normalized (student_name + student_group) keeping best attempt
  const byPlayer = new Map();
  for (const r of rows) {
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

function sanitizePlayerIdentity(body) {
  const rawName = body && typeof body.student_name === 'string' ? body.student_name.trim() : '';
  const rawGroup = body && typeof body.student_group === 'string' ? body.student_group.trim() : '';
  const studentName = rawName.replace(/\s+/g, ' ').slice(0, 80);
  const studentGroup = rawGroup.replace(/\s+/g, ' ').slice(0, 60);
  return { studentName, studentGroup };
}

function checkPublicAvailability(activity) {
  if (!activity) {
    return { status: 404, error: 'بازی یا فعالیت با این کد یافت نشد. لطفاً لینک یا کد را بررسی کنید.' };
  }
  if (!activity.is_active || Number(activity.public_enabled) === 0) {
    return { status: 403, error: 'این بازی در حال حاضر توسط معلم غیرفعال شده است.' };
  }
  return null;
}

// GET /api/play/:code — public activity metadata, sanitized questions & top leaderboard
router.get('/play/:code', (req, res) => {
  const db = getDb();
  const activity = findPublicActivityByCode(db, req.params.code);
  const blockErr = checkPublicAvailability(activity);
  if (blockErr) {
    return res.status(blockErr.status).json({ error: blockErr.error });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activity.id);

  // Strip correct answers and shuffle for fairness
  const questions = questionRows.map((q) => sanitizeQuestionForStudent(q, activity.type));
  for (let i = questions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [questions[i], questions[j]] = [questions[j], questions[i]];
  }

  const gameMeta = activity.game_template ? getGameById(activity.game_template) : null;
  const leaderboard = buildPublicLeaderboard(db, activity.id, 20);
  const attemptTotal = db
    .prepare('SELECT COUNT(*) AS cnt FROM public_attempts WHERE activity_id = ?')
    .get(activity.id).cnt;

  return res.json({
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
      question_count: questionRows.length,
      teacher_name: activity.teacher_name || 'معلم',
      teacher_subject: activity.teacher_subject || null,
      created_at: activity.created_at,
    },
    questions,
    leaderboard,
    total_attempts: Number(attemptTotal) || 0,
  });
});

// GET /api/play/:code/leaderboard — standalone public leaderboard for this shared game
router.get('/play/:code/leaderboard', (req, res) => {
  const db = getDb();
  const activity = findPublicActivityByCode(db, req.params.code);
  const blockErr = checkPublicAvailability(activity);
  if (blockErr) {
    return res.status(blockErr.status).json({ error: blockErr.error });
  }

  const leaderboard = buildPublicLeaderboard(db, activity.id, 50);
  return res.json({
    share_code: activity.share_code,
    title: activity.title,
    leaderboard,
  });
});

// GET /api/play/:code/game — render preset HTML game dynamically injected with questions & student name
router.get('/play/:code/game', (req, res) => {
  const db = getDb();
  const activity = findPublicActivityByCode(db, req.params.code);
  const blockErr = checkPublicAvailability(activity);
  if (blockErr) {
    return res.status(blockErr.status).send(blockErr.error);
  }
  if (!activity.game_template) {
    return res.status(400).send('برای این فعالیت قالب بازی تعریف نشده است.');
  }

  const studentName =
    typeof req.query.student_name === 'string' && req.query.student_name.trim()
      ? req.query.student_name.trim().slice(0, 80)
      : 'دانش‌آموز';
  const studentGroup =
    typeof req.query.student_group === 'string' && req.query.student_group.trim()
      ? req.query.student_group.trim().slice(0, 60)
      : '';

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activity.id);

  const html = renderGameHtml(activity.game_template, activity, questionRows, {
    fullname: studentName,
    class_name: studentGroup || activity.teacher_name || 'فرنو',
  });
  if (!html) {
    return res.status(404).send('فایل قالب بازی یافت نشد.');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(html);
});

// POST /api/play/:code/submit — submit standard quiz answers via public link
router.post('/play/:code/submit', (req, res) => {
  const db = getDb();
  const activity = findPublicActivityByCode(db, req.params.code);
  const blockErr = checkPublicAvailability(activity);
  if (blockErr) {
    return res.status(blockErr.status).json({ error: blockErr.error });
  }

  const { studentName, studentGroup } = sanitizePlayerIdentity(req.body);
  if (!studentName || studentName.length < 2) {
    return res.status(400).json({ error: 'لطفاً نام و نام خانوادگی خود را وارد کنید (حداقل ۲ حرف).' });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activity.id);
  if (questionRows.length === 0) {
    return res.status(400).json({ error: 'این فعالیت هیچ سوالی ندارد.' });
  }

  const answers = req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const graded = gradeSubmission(activity, questionRows, answers);
  const correctCount = graded.details.filter((d) => d.is_correct).length;

  const insertRes = db
    .prepare(
      `INSERT INTO public_attempts
        (activity_id, student_name, student_group, answers_json, score, max_score, percentage, correct_count, total_questions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      activity.id,
      studentName,
      studentGroup,
      JSON.stringify(graded.normalizedAnswers),
      graded.score,
      graded.max_score,
      graded.percentage,
      correctCount,
      questionRows.length
    );

  const saved = db
    .prepare('SELECT * FROM public_attempts WHERE id = ?')
    .get(Number(insertRes.lastInsertRowid));

  const leaderboard = buildPublicLeaderboard(db, activity.id, 30);
  const myRankEntry = leaderboard.find(
    (item) =>
      item.student_name.trim().toLowerCase() === studentName.toLowerCase() &&
      item.student_group.trim().toLowerCase() === studentGroup.toLowerCase()
  );

  return res.status(201).json({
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
  });
});

// POST /api/play/:code/game-complete — record student score after finishing an interactive HTML game
router.post('/play/:code/game-complete', (req, res) => {
  const db = getDb();
  const activity = findPublicActivityByCode(db, req.params.code);
  const blockErr = checkPublicAvailability(activity);
  if (blockErr) {
    return res.status(blockErr.status).json({ error: blockErr.error });
  }
  if (!activity.game_template) {
    return res.status(400).json({ error: 'این فعالیت در حالت بازی تعریف نشده است.' });
  }

  const { studentName, studentGroup } = sanitizePlayerIdentity(req.body);
  if (!studentName || studentName.length < 2) {
    return res.status(400).json({ error: 'نام دانش‌آموز برای ثبت امتیاز الزامی است.' });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activity.id);

  const rawAnswers =
    req.body && req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};

  const translatedAnswers = {};
  for (const q of questionRows) {
    const rawVal = rawAnswers[q.id] !== undefined ? rawAnswers[q.id] : rawAnswers[String(q.id)];
    if (rawVal === undefined || rawVal === null) continue;
    const opts = q.options_json ? JSON.parse(q.options_json) : null;
    const correct = JSON.parse(q.correct_json);
    const qType = inferQuestionType(activity.type, correct, opts, q.type);

    if (qType === 'tf') {
      translatedAnswers[String(q.id)] = Number(rawVal) === 0;
    } else if (qType === 'mcq4') {
      translatedAnswers[String(q.id)] = Number(rawVal);
    } else if (qType === 'multi') {
      translatedAnswers[String(q.id)] = Number(rawVal) === 0 ? correct : [];
    } else if (qType === 'short') {
      translatedAnswers[String(q.id)] = Number(rawVal) === 0 ? correct : '';
    }
  }

  const graded = gradeSubmission(activity, questionRows, translatedAnswers);
  let finalScore = graded.score;
  const finalMaxScore = graded.max_score;
  let finalPercentage = graded.percentage;
  let finalCorrectCount = graded.details.filter((d) => d.is_correct).length;

  const hasPerQuestionAnswers = Object.keys(translatedAnswers).length > 0;
  const summary =
    req.body && req.body.game_summary && typeof req.body.game_summary === 'object'
      ? req.body.game_summary
      : null;

  if (!hasPerQuestionAnswers && summary && finalMaxScore > 0) {
    let ratio = null;
    if (
      typeof summary.correct_count === 'number' &&
      typeof summary.total_questions === 'number' &&
      summary.total_questions > 0
    ) {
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

  const insertRes = db
    .prepare(
      `INSERT INTO public_attempts
        (activity_id, student_name, student_group, answers_json, score, max_score, percentage, correct_count, total_questions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      activity.id,
      studentName,
      studentGroup,
      JSON.stringify(graded.normalizedAnswers),
      finalScore,
      finalMaxScore,
      finalPercentage,
      finalCorrectCount,
      questionRows.length
    );

  const saved = db
    .prepare('SELECT * FROM public_attempts WHERE id = ?')
    .get(Number(insertRes.lastInsertRowid));

  const leaderboard = buildPublicLeaderboard(db, activity.id, 30);
  const myRankEntry = leaderboard.find(
    (item) =>
      item.student_name.trim().toLowerCase() === studentName.toLowerCase() &&
      item.student_group.trim().toLowerCase() === studentGroup.toLowerCase()
  );

  return res.status(201).json({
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
  });
});

module.exports = router;
