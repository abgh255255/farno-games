const { runInTransaction, normalizeTargetClasses, setActivityClasses, generateShareCode } = require('../db');
const { getGameById } = require('./games');

const VALID_TYPES = ['mixed', 'tf', 'mcq4', 'multi', 'short', 'audio'];
const VALID_QUESTION_TYPES = ['tf', 'mcq4', 'multi', 'short'];

function validateSingleQuestion(q, activityType, qNum, prefix) {
  const errors = [];
  const label = `${prefix}سوال ${qNum}`;

  if (!q || typeof q !== 'object' || Array.isArray(q)) {
    return { errors: [`${label}: ساختار سوال باید یک شیء JSON باشد.`], normalized: null };
  }

  // Prompt
  if (typeof q.prompt !== 'string' || !q.prompt.trim()) {
    errors.push(`${label}: متن سوال (prompt) الزامی و غیرخالی است.`);
  }

  // Score (default 1, must be > 0)
  let score = 1;
  if (q.score !== undefined && q.score !== null && q.score !== '') {
    const parsedScore = Number(q.score);
    if (!Number.isFinite(parsedScore) || parsedScore <= 0) {
      errors.push(`${label}: بارم سوال (score) باید یک عدد مثبت باشد.`);
    } else {
      score = Math.round(parsedScore * 100) / 100;
    }
  }

  if (q.correct === undefined || q.correct === null) {
    errors.push(`${label}: فیلد پاسخ صحیح (correct) الزامی است.`);
    return { errors, normalized: null };
  }

  // Determine effective question type (supports per-question q.type in ANY activity!)
  let qType = null;
  let strictMcq4 = false;

  if (q.type !== undefined && q.type !== null && q.type !== '') {
    if (typeof q.type !== 'string' || !VALID_QUESTION_TYPES.includes(q.type)) {
      errors.push(
        `${label}: نوع سوال (type) نامعتبر است. مقادیر مجاز: ${VALID_QUESTION_TYPES.join('، ')}.`
      );
      return { errors, normalized: null };
    }
    qType = q.type;
    strictMcq4 = qType === 'mcq4';
  } else if (VALID_QUESTION_TYPES.includes(activityType)) {
    qType = activityType;
    strictMcq4 = qType === 'mcq4';
  } else {
    // Infer question type from `correct` structure for 'mixed' or 'audio'
    if (typeof q.correct === 'boolean') qType = 'tf';
    else if (typeof q.correct === 'number') qType = 'mcq4';
    else if (Array.isArray(q.correct)) qType = 'multi';
    else if (typeof q.correct === 'string') qType = 'short';
    else {
      errors.push(`${label}: نوع پاسخ صحیح (correct) معتبر نیست.`);
      return { errors, normalized: null };
    }
  }

  let normalizedOptions = null;
  let normalizedCorrect = q.correct;

  const validateOptionsArray = (minLen, exactLen) => {
    if (!Array.isArray(q.options)) {
      errors.push(`${label}: فیلد گزینه‌ها (options) باید آرایه باشد.`);
      return false;
    }
    if (exactLen !== null && q.options.length !== exactLen) {
      errors.push(
        `${label}: تعداد گزینه‌ها باید دقیقاً ${exactLen} باشد (تعداد فعلی: ${q.options.length}).`
      );
      return false;
    }
    if (minLen !== null && q.options.length < minLen) {
      errors.push(`${label}: حداقل ${minLen} گزینه لازم است.`);
      return false;
    }
    const trimmed = [];
    for (let i = 0; i < q.options.length; i++) {
      const opt = q.options[i];
      if (typeof opt !== 'string' || !opt.trim()) {
        errors.push(`${label}: گزینه ${i + 1} نباید خالی باشد.`);
        return false;
      }
      trimmed.push(opt.trim());
    }
    normalizedOptions = trimmed;
    return true;
  };

  if (qType === 'tf') {
    if (typeof q.correct !== 'boolean') {
      errors.push(`${label}: در سوال درست/غلط، پاسخ صحیح (correct) باید true یا false باشد.`);
    }
    normalizedOptions = null;
  } else if (qType === 'mcq4') {
    const okOpts = validateOptionsArray(strictMcq4 ? 4 : 2, strictMcq4 ? 4 : null);
    if (!Number.isInteger(q.correct)) {
      errors.push(
        `${label}: در سوال چندگزینه‌ای تک‌پاسخه، پاسخ صحیح (correct) باید عدد صحیح (ایندکس گزینه) باشد.`
      );
    } else if (okOpts && (q.correct < 0 || q.correct >= normalizedOptions.length)) {
      errors.push(
        `${label}: ایندکس ${q.correct} خارج از محدوده گزینه‌ها (۰ تا ${normalizedOptions.length - 1}) است.`
      );
    }
  } else if (qType === 'multi') {
    const okOpts = validateOptionsArray(2, null);
    if (!Array.isArray(q.correct) || q.correct.length === 0) {
      errors.push(
        `${label}: در سوال چندگزینه‌ای، پاسخ صحیح (correct) باید آرایه‌ای غیرخالی از ایندکس‌ها باشد.`
      );
    } else {
      const seen = new Set();
      const sorted = [];
      for (const idx of q.correct) {
        if (!Number.isInteger(idx)) {
          errors.push(`${label}: تمام عناصر پاسخ صحیح باید عدد صحیح باشند.`);
          break;
        }
        if (seen.has(idx)) {
          errors.push(`${label}: ایندکس تکراری (${idx}) در پاسخ صحیح مجاز نیست.`);
          break;
        }
        if (okOpts && (idx < 0 || idx >= normalizedOptions.length)) {
          errors.push(`${label}: ایندکس ${idx} خارج از محدوده گزینه‌ها است.`);
          break;
        }
        seen.add(idx);
        sorted.push(idx);
      }
      normalizedCorrect = sorted.sort((a, b) => a - b);
    }
  } else if (qType === 'short') {
    if (typeof q.correct !== 'string' || !q.correct.trim()) {
      errors.push(`${label}: در سوال تشریحی کوتاه، پاسخ صحیح (correct) باید یک رشته غیرخالی باشد.`);
    } else {
      normalizedCorrect = q.correct.trim();
    }
    normalizedOptions = null;
  }

  if (errors.length > 0) {
    return { errors, normalized: null };
  }

  return {
    errors: [],
    normalized: {
      type: qType,
      prompt: q.prompt.trim(),
      options: normalizedOptions,
      correct: normalizedCorrect,
      score,
    },
  };
}

function validateSingleActivity(raw, indexLabel = '') {
  const errors = [];
  const prefix = indexLabel ? `${indexLabel} — ` : '';

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: [`${prefix}ساختار فعالیت باید یک شیء JSON معتبر باشد.`], normalized: null };
  }

  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    errors.push(`${prefix}عنوان فعالیت (title) الزامی است.`);
  }

  // Activity type defaults to 'mixed' if omitted
  const activityType =
    raw.type === undefined || raw.type === null || raw.type === '' ? 'mixed' : raw.type;

  if (typeof activityType !== 'string' || !VALID_TYPES.includes(activityType)) {
    errors.push(
      `${prefix}نوع فعالیت (type) نامعتبر است. مقادیر مجاز: ${VALID_TYPES.join('، ')}.`
    );
  }

  let timeLimit = 0;
  if (raw.time_limit !== undefined && raw.time_limit !== null && raw.time_limit !== '') {
    const parsedTime = Number(raw.time_limit);
    if (!Number.isInteger(parsedTime) || parsedTime < 0) {
      errors.push(`${prefix}محدودیت زمانی (time_limit) باید عدد صحیح غیرمنفی (بر حسب ثانیه) باشد.`);
    } else {
      timeLimit = parsedTime;
    }
  }

  const parsedClasses = normalizeTargetClasses(raw.class_names, raw.class_name);
  if (!parsedClasses.valid) {
    errors.push(
      `${prefix}فیلد کلاس هدف (class_name / class_names) باید نام یک کلاس، آرایه‌ای از نام کلاس‌ها یا null باشد.`
    );
  }
  const classNames = parsedClasses.classes;
  const className = classNames.length > 0 ? classNames.join('، ') : null;

  const description = typeof raw.description === 'string' ? raw.description.trim() : '';

  const audioUrl =
    typeof raw.audio_url === 'string' && raw.audio_url.trim() ? raw.audio_url.trim() : null;

  const rawGame = raw.game_template !== undefined ? raw.game_template : raw.game;
  let gameTemplate = null;
  if (rawGame !== undefined && rawGame !== null && rawGame !== '') {
    if (typeof rawGame !== 'string') {
      errors.push(`${prefix}شناسه قالب بازی (game_template) باید رشته معتبر باشد.`);
    } else {
      const matchedGame = getGameById(rawGame);
      if (!matchedGame) {
        errors.push(`${prefix}قالب بازی «${rawGame}» در پوشه games یافت نشد.`);
      } else {
        gameTemplate = matchedGame.id;
      }
    }
  }

  const isActive = raw.is_active === undefined ? 1 : raw.is_active ? 1 : 0;

  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    errors.push(`${prefix}آرایه سوالات (questions) نباید خالی باشد.`);
    return { errors, normalized: null };
  }

  const normalizedQuestions = [];
  if (VALID_TYPES.includes(activityType)) {
    raw.questions.forEach((q, idx) => {
      const res = validateSingleQuestion(q, activityType, idx + 1, prefix);
      if (res.errors.length > 0) {
        errors.push(...res.errors);
      } else if (res.normalized) {
        normalizedQuestions.push({
          ...res.normalized,
          order_index: idx + 1,
        });
      }
    });
  }

  if (errors.length > 0) {
    return { errors, normalized: null };
  }

  const maxScore =
    Math.round(normalizedQuestions.reduce((acc, q) => acc + q.score, 0) * 100) / 100;

  // If activity had single type declared, keep it; if questions actually have multiple types and it wasn't 'audio', keep declared type (or 'mixed')
  return {
    errors: [],
    normalized: {
      title: raw.title.trim(),
      description,
      type: activityType,
      class_name: className,
      class_names: classNames,
      audio_url: audioUrl,
      game_template: gameTemplate,
      time_limit: timeLimit,
      is_active: isActive,
      max_score: maxScore,
      questions: normalizedQuestions,
    },
  };
}

/**
 * Validates either a single activity object, `{ activities: [...] }`, or an array `[...]`.
 */
function validateImportPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return {
      valid: false,
      errors: ['ورودی JSON معتبر نیست. باید یک شیء فعالیت یا شامل کلید activities باشد.'],
      activities: [],
    };
  }

  let items;
  let isBatch = false;

  if (Array.isArray(payload)) {
    items = payload;
    isBatch = true;
  } else if (Array.isArray(payload.activities)) {
    items = payload.activities;
    isBatch = true;
  } else {
    items = [payload];
    isBatch = false;
  }

  if (items.length === 0) {
    return {
      valid: false,
      errors: ['لیست فعالیت‌ها خالی است.'],
      activities: [],
    };
  }

  const allErrors = [];
  const normalizedActivities = [];

  items.forEach((item, idx) => {
    const label = isBatch ? `فعالیت ${idx + 1}` : '';
    const res = validateSingleActivity(item, label);
    if (res.errors.length > 0) {
      allErrors.push(...res.errors);
    } else if (res.normalized) {
      normalizedActivities.push(res.normalized);
    }
  });

  return {
    valid: allErrors.length === 0,
    errors: allErrors,
    activities: allErrors.length === 0 ? normalizedActivities : [],
  };
}

function allocateUniqueShareCode(db) {
  for (let tries = 0; tries < 10; tries++) {
    const code = generateShareCode(tries < 5 ? 6 : 8);
    const exists = db.prepare('SELECT id FROM activities WHERE share_code = ?').get(code);
    if (!exists) return code;
  }
  return generateShareCode(10);
}

/**
 * Inserts validated activities and their questions inside a single transaction.
 */
function insertValidatedActivities(db, validatedActivities, adminUserId) {
  return runInTransaction(db, () => {
    const insertActivity = db.prepare(`
      INSERT INTO activities (title, description, type, class_name, audio_url, game_template, time_limit, is_active, max_score, created_by, share_code, public_enabled)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const insertQuestion = db.prepare(`
      INSERT INTO questions (activity_id, order_index, type, prompt, options_json, correct_json, score)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const created = [];

    for (const act of validatedActivities) {
      const shareCode = allocateUniqueShareCode(db);
      const actRes = insertActivity.run(
        act.title,
        act.description,
        act.type,
        act.class_name,
        act.audio_url,
        act.game_template || null,
        act.time_limit,
        act.is_active,
        act.max_score,
        adminUserId || null,
        shareCode
      );

      const activityId = Number(actRes.lastInsertRowid);
      const savedClassNames = setActivityClasses(db, activityId, act.class_names || []);

      for (const q of act.questions) {
        insertQuestion.run(
          activityId,
          q.order_index,
          q.type,
          q.prompt,
          q.options ? JSON.stringify(q.options) : null,
          JSON.stringify(q.correct),
          q.score
        );
      }

      created.push({
        id: activityId,
        ...act,
        share_code: shareCode,
        share_url: `/play/${shareCode}`,
        public_enabled: true,
        class_names: savedClassNames,
        class_name: savedClassNames.length > 0 ? savedClassNames.join('، ') : null,
        question_count: act.questions.length,
      });
    }

    return created;
  });
}

module.exports = {
  VALID_TYPES,
  VALID_QUESTION_TYPES,
  validateSingleActivity,
  validateImportPayload,
  insertValidatedActivities,
};
