const express = require('express');
const { getDb, getActivityClasses, getActivityClassesMap } = require('../db');
const { authenticateToken, authenticateTokenOrQuery, requireStudent } = require('../auth');
const { sanitizeQuestionForStudent, gradeSubmission, inferQuestionType } = require('../services/grading');
const { listGames, renderGameHtml } = require('../services/games');

const router = express.Router();

// GET /api/games — list preset games available in /games
router.get('/games', (_req, res) => {
  return res.json({ games: listGames() });
});

// GET /api/activities — list allowed active activities for student + completion status
router.get('/activities', authenticateToken, (req, res) => {
  const db = getDb();
  const user = req.user;

  let rows;
  if (user.role === 'admin' || user.role === 'teacher') {
    const isTeacher = user.role === 'teacher';
    rows = db
      .prepare(
        `
        SELECT
          a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
          a.time_limit, a.is_active, a.max_score, a.created_at,
          creator.fullname AS creator_name,
          (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count
        FROM activities a
        LEFT JOIN users creator ON creator.id = a.created_by
        ${isTeacher ? 'WHERE a.created_by = ?' : ''}
        ORDER BY a.created_at DESC, a.id DESC
      `
      )
      .all(...(isTeacher ? [user.id] : []));
    const classesMap = getActivityClassesMap(db, rows.map((r) => r.id));
    return res.json({
      activities: rows.map((r) => {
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

  rows = db
    .prepare(
      `
      SELECT
        a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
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
      ORDER BY a.created_at DESC, a.id DESC
    `
    )
    .all(user.id, user.class_name || '');

  const classesMap = getActivityClassesMap(db, rows.map((r) => r.id));
  const activities = rows.map((r) => {
    const attemptCount = Number(r.attempt_count) || 0;
    const completed = attemptCount > 0;
    const bestScore = completed ? Math.round(Number(r.best_score) * 100) / 100 : null;
    const totalEarned = Math.round(Number(r.total_earned_score) * 100) / 100;
    const maxScore = Number(r.max_score);
    const percentage =
      completed && maxScore > 0
        ? Math.round((bestScore / maxScore) * 10000) / 100
        : null;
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
      time_limit: r.time_limit,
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

  return res.json({ activities });
});

// GET /api/activities/:id — activity details + questions WITHOUT correct answers
router.get('/activities/:id', authenticateToken, (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const activity = db
    .prepare(
      `SELECT id, title, description, type, class_name, audio_url, game_template, time_limit, is_active, max_score, created_by, created_at
       FROM activities WHERE id = ?`
    )
    .get(activityId);

  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }

  const targetClasses = getActivityClasses(db, activityId);

  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).json({ error: 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.' });
  }

  if (req.user.role === 'student') {
    if (!activity.is_active) {
      return res.status(403).json({ error: 'این فعالیت در حال حاضر غیرفعال است.' });
    }
    if (targetClasses.length > 0 && !targetClasses.includes(req.user.class_name)) {
      return res.status(403).json({ error: 'این فعالیت برای کلاس شما تعریف نشده است.' });
    }
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId);

  // ALWAYS strip correct_json from questions returned by this endpoint & randomize order for students
  const questions = questionRows.map((q) => sanitizeQuestionForStudent(q, activity.type));
  if (req.user.role === 'student') {
    for (let i = questions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [questions[i], questions[j]] = [questions[j], questions[i]];
    }
  }

  let stats = null;
  if (req.user.role === 'student') {
    const statRow = db
      .prepare(
        `SELECT
          COUNT(id) AS attempt_count,
          MAX(score) AS best_score,
          COALESCE(SUM(score), 0) AS total_earned_score,
          MAX(submitted_at) AS last_submitted_at
         FROM attempts WHERE user_id = ? AND activity_id = ?`
      )
      .get(req.user.id, activityId);

    const cnt = Number(statRow.attempt_count) || 0;
    stats = {
      attempt_count: cnt,
      best_score: cnt > 0 ? Math.round(Number(statRow.best_score) * 100) / 100 : null,
      total_earned_score: Math.round(Number(statRow.total_earned_score) * 100) / 100,
      last_submitted_at: cnt > 0 ? statRow.last_submitted_at : null,
    };
  }

  // Never expose question-by-question answers or lock out retries
  return res.json({
    activity: {
      id: activity.id,
      title: activity.title,
      description: activity.description,
      type: activity.type,
      class_name: targetClasses.length > 0 ? targetClasses.join('، ') : null,
      class_names: targetClasses,
      audio_url: activity.audio_url,
      game_template: activity.game_template || null,
      time_limit: activity.time_limit,
      max_score: Number(activity.max_score),
      created_at: activity.created_at,
    },
    questions,
    stats,
  });
});

// POST /api/activities/:id/submit — submit answers, auto-grade, add points (repeatable, NO answer key leaked)
router.post('/activities/:id/submit', authenticateToken, requireStudent, (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);

  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (!activity.is_active) {
    return res.status(403).json({ error: 'این فعالیت غیرفعال شده و امکان ارسال پاسخ وجود ندارد.' });
  }
  const targetClasses = getActivityClasses(db, activityId);
  if (targetClasses.length > 0 && !targetClasses.includes(req.user.class_name)) {
    return res.status(403).json({ error: 'شما مجاز به شرکت در فعالیت این کلاس نیستید.' });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId);

  if (questionRows.length === 0) {
    return res.status(400).json({ error: 'این فعالیت هیچ سوالی ندارد.' });
  }

  const answers = req.body ? req.body.answers : {};
  const graded = gradeSubmission(activity, questionRows, answers);
  const correctCount = graded.details.filter((d) => d.is_correct).length;

  const insertRes = db
    .prepare(
      `INSERT INTO attempts (user_id, activity_id, answers_json, score, max_score)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      activityId,
      JSON.stringify(graded.normalizedAnswers),
      graded.score,
      graded.max_score
    );

  const saved = db
    .prepare('SELECT id, score, max_score, submitted_at FROM attempts WHERE id = ?')
    .get(Number(insertRes.lastInsertRowid));

  // Anti-cheat: never return question-by-question answers or correct keys
  return res.status(201).json({
    attempt_id: saved.id,
    score: Number(saved.score),
    max_score: Number(saved.max_score),
    percentage: graded.percentage,
    correct_count: correctCount,
    total_questions: questionRows.length,
    submitted_at: saved.submitted_at,
  });
});

// GET /api/activities/:id/game — render preset HTML game injected with activity questions
router.get('/activities/:id/game', authenticateTokenOrQuery, (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).send('شناسه فعالیت نامعتبر است.');
  }

  const db = getDb();
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) {
    return res.status(404).send('فعالیت مورد نظر یافت نشد.');
  }
  if (!activity.game_template) {
    return res.status(400).send('برای این فعالیت قالب بازی تعریف نشده است.');
  }

  const targetClasses = getActivityClasses(db, activityId);
  if (req.user.role === 'teacher' && activity.created_by !== req.user.id) {
    return res.status(403).send('شما فقط مجاز به مشاهده بازی فعالیت‌های خودتان هستید.');
  }
  if (req.user.role === 'student') {
    if (!activity.is_active) {
      return res.status(403).send('این فعالیت در حال حاضر غیرفعال است.');
    }
    if (targetClasses.length > 0 && !targetClasses.includes(req.user.class_name)) {
      return res.status(403).send('این فعالیت برای کلاس شما تعریف نشده است.');
    }
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId);

  const html = renderGameHtml(activity.game_template, activity, questionRows, req.user);
  if (!html) {
    return res.status(404).send('فایل بازی انتخاب‌شده در پوشه games یافت نشد.');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.send(html);
});

// POST /api/activities/:id/game-complete — record student attempt after finishing a game activity
router.post('/activities/:id/game-complete', authenticateToken, requireStudent, (req, res) => {
  const activityId = Number(req.params.id);
  if (!Number.isInteger(activityId) || activityId <= 0) {
    return res.status(400).json({ error: 'شناسه فعالیت نامعتبر است.' });
  }

  const db = getDb();
  const activity = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!activity) {
    return res.status(404).json({ error: 'فعالیت مورد نظر یافت نشد.' });
  }
  if (!activity.game_template) {
    return res.status(400).json({ error: 'این فعالیت در حالت بازی تعریف نشده است.' });
  }
  if (!activity.is_active) {
    return res.status(403).json({ error: 'این فعالیت غیرفعال شده است.' });
  }

  const targetClasses = getActivityClasses(db, activityId);
  if (targetClasses.length > 0 && !targetClasses.includes(req.user.class_name)) {
    return res.status(403).json({ error: 'شما مجاز به شرکت در فعالیت این کلاس نیستید.' });
  }

  const questionRows = db
    .prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC')
    .all(activityId);

  const rawAnswers = req.body && req.body.answers && typeof req.body.answers === 'object'
    ? req.body.answers
    : {};

  // Translate game option index back into native question answer format (tf: 0->true, 1->false; multi/short: 0->correct)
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

  // Fallback for pure-canvas games where answers were reported via end-screen summary (correct_count / accuracy)
  let finalScore = graded.score;
  let finalMaxScore = graded.max_score;
  let finalPercentage = graded.percentage;
  let finalCorrectCount = graded.details.filter((d) => d.is_correct).length;

  const hasPerQuestionAnswers = Object.keys(translatedAnswers).length > 0;
  const summary = req.body && req.body.game_summary && typeof req.body.game_summary === 'object'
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
      `INSERT INTO attempts (user_id, activity_id, answers_json, score, max_score)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      activityId,
      JSON.stringify(graded.normalizedAnswers),
      finalScore,
      finalMaxScore
    );

  const saved = db
    .prepare('SELECT id, score, max_score, submitted_at FROM attempts WHERE id = ?')
    .get(Number(insertRes.lastInsertRowid));

  // Anti-cheat: never return question-by-question answers or correct keys
  return res.status(201).json({
    attempt_id: saved.id,
    score: Number(saved.score),
    max_score: Number(saved.max_score),
    percentage: finalPercentage,
    correct_count: finalCorrectCount,
    total_questions: questionRows.length,
    submitted_at: saved.submitted_at,
  });
});

module.exports = router;
