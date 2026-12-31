const express = require('express');
const { getDb, getAllClasses } = require('../db');
const { authenticateToken } = require('../auth');
const { getLeaderboard } = require('../services/ladderboard');

const router = express.Router();

// GET /api/classes — public so registration dropdown and filters stay synced with DB
router.get('/classes', (req, res) => {
  const db = getDb();
  const classes = getAllClasses(db);
  return res.json({ classes });
});

// GET /api/ladderboard?class_name=...&sort=score|percentage
router.get('/ladderboard', authenticateToken, (req, res) => {
  const db = getDb();
  const className = typeof req.query.class_name === 'string' && req.query.class_name.trim()
    ? req.query.class_name.trim()
    : null;
  const sortBy = req.query.sort === 'percentage' ? 'percentage' : 'score';

  const entries = getLeaderboard(db, { className, sortBy });
  return res.json({
    scope: className ? 'class' : 'school',
    class_name: className,
    sort: sortBy,
    entries,
  });
});

module.exports = router;
