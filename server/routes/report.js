const express = require('express');
const { getDb } = require('../db');
const { authenticateToken, requireStudent } = require('../auth');
const { getStudentRanks, summarizeStudentAttempts } = require('../services/ladderboard');

const router = express.Router();

// GET /api/report — student report card (aggregated by best score per activity + attempt count)
router.get('/report', authenticateToken, requireStudent, (req, res) => {
  const db = getDb();
  const user = req.user;

  const attemptRows = db
    .prepare(
      `
      SELECT
        at.id,
        at.activity_id,
        at.score,
        at.max_score,
        at.submitted_at,
        a.title,
        a.type,
        a.class_name
      FROM attempts at
      JOIN activities a ON a.id = at.activity_id
      WHERE at.user_id = ?
      ORDER BY at.id ASC
    `
    )
    .all(user.id);

  const availableCount = db
    .prepare(
      `SELECT COUNT(*) AS count FROM activities a
       WHERE a.is_active = 1
         AND (
           NOT EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id)
           OR EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id AND ac.class_name = ?)
         )`
    )
    .get(user.class_name || '').count;

  const summaryData = summarizeStudentAttempts(attemptRows);

  const metaByAct = new Map();
  for (const r of attemptRows) {
    metaByAct.set(r.activity_id, {
      attempt_id: r.id,
      title: r.title,
      type: r.type,
      class_name: r.class_name,
    });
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

  const ranks = getStudentRanks(db, user.id, user.class_name);

  return res.json({
    student: {
      id: user.id,
      fullname: user.fullname,
      username: user.username,
      class_name: user.class_name,
    },
    summary: {
      total_score: summaryData.total_score,
      total_max_score: summaryData.total_max_score,
      overall_percentage: summaryData.percentage,
      completed_count: summaryData.completed_count,
      total_attempts: summaryData.total_attempts,
      attempts_to_best: summaryData.attempts_to_best,
      available_count: Number(availableCount),
      school_rank: ranks.school_rank,
      school_total: ranks.school_total,
      class_rank: ranks.class_rank,
      class_total: ranks.class_total,
    },
    items,
  });
});

module.exports = router;
