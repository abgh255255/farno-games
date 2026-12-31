/**
 * Fair Attempts-Aware Leaderboard Service for Cloudflare D1 (School-wide & Per-class)
 */

export function summarizeStudentAttempts(attemptRows) {
  const byActivity = new Map();
  for (const row of attemptRows || []) {
    const actId = row.activity_id;
    const score = Number(row.score) || 0;
    const maxScore = Number(row.max_score) || 0;
    let rec = byActivity.get(actId);
    if (!rec) {
      rec = {
        activity_id: actId,
        best_score: score,
        max_score: maxScore,
        attempts_count: 1,
        attempts_to_best: 1,
        last_submitted_at: row.submitted_at,
      };
      byActivity.set(actId, rec);
    } else {
      rec.attempts_count += 1;
      rec.last_submitted_at = row.submitted_at;
      if (maxScore > rec.max_score) rec.max_score = maxScore;
      if (score > rec.best_score) {
        rec.best_score = score;
        rec.attempts_to_best = rec.attempts_count;
      }
    }
  }

  let totalScore = 0;
  let totalMaxScore = 0;
  let totalAttempts = 0;
  let attemptsToBest = 0;
  let firstTryFullCount = 0;

  for (const rec of byActivity.values()) {
    totalScore += rec.best_score;
    totalMaxScore += rec.max_score;
    totalAttempts += rec.attempts_count;
    attemptsToBest += rec.attempts_to_best;
    if (rec.max_score > 0 && rec.best_score >= rec.max_score && rec.attempts_to_best === 1) {
      firstTryFullCount += 1;
    }
  }

  totalScore = Math.round(totalScore * 100) / 100;
  totalMaxScore = Math.round(totalMaxScore * 100) / 100;
  const percentage = totalMaxScore > 0 ? Math.round((totalScore / totalMaxScore) * 10000) / 100 : 0;

  return {
    total_score: totalScore,
    total_max_score: totalMaxScore,
    percentage,
    completed_count: byActivity.size,
    total_attempts: totalAttempts,
    attempts_to_best: attemptsToBest,
    first_try_full_count: firstTryFullCount,
    by_activity: byActivity,
  };
}

export async function getLeaderboard(db, { className = null, sortBy = 'score' } = {}) {
  const hasClass = className && typeof className === 'string' && className.trim();
  const stuQuery = hasClass
    ? db
        .prepare("SELECT u.id AS user_id, u.fullname, u.username, u.class_name FROM users u WHERE u.role = 'student' AND u.class_name = ?")
        .bind(className.trim())
    : db.prepare("SELECT u.id AS user_id, u.fullname, u.username, u.class_name FROM users u WHERE u.role = 'student'");

  const { results: students } = await stuQuery.all();
  if (!students || students.length === 0) return [];

  // Query all attempts for matching students (join users to avoid SQLite max-bind-param limit)
  const attQuery = hasClass
    ? db
        .prepare(
          `SELECT at.id, at.user_id, at.activity_id, at.score, at.max_score, at.submitted_at
           FROM attempts at
           JOIN users u ON u.id = at.user_id
           WHERE u.role = 'student' AND u.class_name = ?
           ORDER BY at.user_id ASC, at.id ASC`
        )
        .bind(className.trim())
    : db.prepare(
        `SELECT at.id, at.user_id, at.activity_id, at.score, at.max_score, at.submitted_at
         FROM attempts at
         JOIN users u ON u.id = at.user_id
         WHERE u.role = 'student'
         ORDER BY at.user_id ASC, at.id ASC`
      );

  const { results: attemptRows } = await attQuery.all();
  const attemptsByUser = new Map();
  for (const row of attemptRows || []) {
    let list = attemptsByUser.get(row.user_id);
    if (!list) {
      list = [];
      attemptsByUser.set(row.user_id, list);
    }
    list.push(row);
  }

  const enriched = students.map((stu) => {
    const summary = summarizeStudentAttempts(attemptsByUser.get(stu.user_id) || []);
    return {
      user_id: stu.user_id,
      fullname: stu.fullname,
      username: stu.username,
      class_name: stu.class_name,
      total_score: summary.total_score,
      total_max_score: summary.total_max_score,
      percentage: summary.percentage,
      completed_count: summary.completed_count,
      total_attempts: summary.total_attempts,
      attempts_to_best: summary.attempts_to_best,
      first_try_full_count: summary.first_try_full_count,
    };
  });

  enriched.sort((a, b) => {
    if (sortBy === 'percentage') {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (b.total_score !== a.total_score) return b.total_score - a.total_score;
    } else {
      if (b.total_score !== a.total_score) return b.total_score - a.total_score;
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
    }
    if ((a.completed_count > 0) !== (b.completed_count > 0)) {
      return a.completed_count > 0 ? -1 : 1;
    }
    if (a.attempts_to_best !== b.attempts_to_best) return a.attempts_to_best - b.attempts_to_best;
    if (a.total_attempts !== b.total_attempts) return a.total_attempts - b.total_attempts;
    if (b.first_try_full_count !== a.first_try_full_count) return b.first_try_full_count - a.first_try_full_count;
    if (b.completed_count !== a.completed_count) return b.completed_count - a.completed_count;
    return a.user_id - b.user_id;
  });

  return enriched.map((entry, idx) => {
    const rank = idx + 1;
    let medal = null;
    if (entry.total_score > 0) {
      if (rank === 1) medal = 'gold';
      else if (rank === 2) medal = 'silver';
      else if (rank === 3) medal = 'bronze';
    }
    return { rank, medal, ...entry };
  });
}

export async function getStudentRanks(db, userId, className, sortBy = 'score') {
  const schoolBoard = await getLeaderboard(db, { sortBy });
  const schoolEntry = schoolBoard.find((r) => r.user_id === userId);

  let classRank = null;
  let classTotal = 0;
  if (className) {
    const classBoard = await getLeaderboard(db, { className, sortBy });
    const classEntry = classBoard.find((r) => r.user_id === userId);
    classRank = classEntry ? classEntry.rank : null;
    classTotal = classBoard.length;
  }

  return {
    school_rank: schoolEntry ? schoolEntry.rank : null,
    school_total: schoolBoard.length,
    class_rank: classRank,
    class_total: classTotal,
  };
}
