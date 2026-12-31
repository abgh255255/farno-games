/**
 * Auto-grading, Persian normalization & JSON activity validation (Cloudflare Workers compatible)
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const VALID_TYPES = ['mixed', 'tf', 'mcq4', 'multi', 'short', 'audio'];
export const VALID_QUESTION_TYPES = ['tf', 'mcq4', 'multi', 'short'];

export function normalizeText(raw) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  str = str
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0649/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, ' ')
    .replace(/[\u064B-\u0652\u0670]/g, '');

  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return str.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function inferQuestionType(activityType, correct, options, explicitQuestionType) {
  if (explicitQuestionType && VALID_QUESTION_TYPES.includes(explicitQuestionType)) {
    return explicitQuestionType;
  }
  if (activityType && activityType !== 'audio' && activityType !== 'mixed') {
    return activityType;
  }
  if (typeof correct === 'boolean') return 'tf';
  if (Array.isArray(correct)) return 'multi';
  if (typeof correct === 'number') return 'mcq4';
  if (typeof correct === 'string') return 'short';
  if (Array.isArray(options) && options.length > 0) return 'mcq4';
  return 'short';
}

export function sanitizeQuestionForStudent(questionRow, activityType) {
  const options = questionRow.options_json ? JSON.parse(questionRow.options_json) : null;
  const correct = JSON.parse(questionRow.correct_json);
  const questionType = inferQuestionType(activityType, correct, options, questionRow.type);
  return {
    id: questionRow.id,
    order_index: questionRow.order_index,
    prompt: questionRow.prompt,
    options,
    score: Number(questionRow.score),
    question_type: questionType,
  };
}

export function gradeQuestion(questionRow, activityType, studentAnswer) {
  const options = questionRow.options_json ? JSON.parse(questionRow.options_json) : null;
  const correct = JSON.parse(questionRow.correct_json);
  const qType = inferQuestionType(activityType, correct, options, questionRow.type);
  const maxScore = Number(questionRow.score) || 0;

  let isCorrect = false;
  if (studentAnswer !== undefined && studentAnswer !== null) {
    switch (qType) {
      case 'tf': {
        let parsed = studentAnswer;
        if (typeof parsed === 'string') {
          if (parsed === 'true') parsed = true;
          else if (parsed === 'false') parsed = false;
        }
        isCorrect = typeof parsed === 'boolean' && parsed === correct;
        break;
      }
      case 'mcq4': {
        const idx = typeof studentAnswer === 'number' ? studentAnswer : Number(studentAnswer);
        isCorrect = Number.isInteger(idx) && studentAnswer !== '' && idx === correct;
        break;
      }
      case 'multi': {
        if (Array.isArray(studentAnswer)) {
          const userSet = new Set(studentAnswer.map((v) => Number(v)).filter((v) => Number.isInteger(v)));
          const correctSet = new Set(correct.map((v) => Number(v)));
          if (userSet.size === correctSet.size) {
            isCorrect = [...correctSet].every((v) => userSet.has(v));
          }
        }
        break;
      }
      case 'short': {
        const userNorm = normalizeText(studentAnswer);
        const correctNorm = normalizeText(correct);
        isCorrect = userNorm.length > 0 && userNorm === correctNorm;
        break;
      }
    }
  }

  return {
    question_id: questionRow.id,
    prompt: questionRow.prompt,
    question_type: qType,
    is_correct: isCorrect,
    earned_score: isCorrect ? maxScore : 0,
    max_score: maxScore,
    student_answer: studentAnswer === undefined ? null : studentAnswer,
    correct_answer: correct,
  };
}

export function gradeSubmission(activity, questionRows, answersMap) {
  const answers = answersMap && typeof answersMap === 'object' ? answersMap : {};
  let totalScore = 0;
  let totalMax = 0;
  const details = [];
  const normalizedAnswers = {};

  for (const q of questionRows) {
    const rawAns = answers[q.id] !== undefined ? answers[q.id] : answers[String(q.id)];
    const result = gradeQuestion(q, activity.type, rawAns);
    totalScore += result.earned_score;
    totalMax += result.max_score;
    details.push(result);
    if (rawAns !== undefined) {
      normalizedAnswers[String(q.id)] = rawAns;
    }
  }

  totalScore = Math.round(totalScore * 100) / 100;
  totalMax = Math.round(totalMax * 100) / 100;
  const percentage = totalMax > 0 ? Math.round((totalScore / totalMax) * 10000) / 100 : 0;

  return {
    score: totalScore,
    max_score: totalMax,
    percentage,
    details,
    normalizedAnswers,
  };
}

function validateSingleQuestion(q, activityType, qNum, prefix) {
  const errors = [];
  const label = `${prefix}سوال ${qNum}`;

  if (!q || typeof q !== 'object' || Array.isArray(q)) {
    return { errors: [`${label}: ساختار سوال باید یک شیء JSON باشد.`], normalized: null };
  }
  if (typeof q.prompt !== 'string' || !q.prompt.trim()) {
    errors.push(`${label}: متن سوال (prompt) الزامی و غیرخالی است.`);
  }

  let score = 1;
  if (q.score !== undefined && q.score !== null && q.score !== '') {
    const parsedScore = Number(q.score);
    if (!Number.isFinite(parsedScore) || parsedScore <= 0) {
      errors.push(`${label}: بارم سوال (score) باید یک عدد مثبت باشد.`);
    } else {
      score = Math.round(parsedScore * 100) / 100;
    }
  }

  let qType = null;
  if (q.type !== undefined && q.type !== null && q.type !== '') {
    if (typeof q.type !== 'string' || !VALID_QUESTION_TYPES.includes(q.type)) {
      errors.push(`${label}: نوع سوال نامعتبر است. مقادیر مجاز: ${VALID_QUESTION_TYPES.join('، ')}.`);
    } else {
      qType = q.type;
    }
  } else if (activityType === 'audio' || activityType === 'mixed') {
    if (typeof q.correct === 'boolean') qType = 'tf';
    else if (Array.isArray(q.correct)) qType = 'multi';
    else if (typeof q.correct === 'number') qType = 'mcq4';
    else if (typeof q.correct === 'string') qType = 'short';
    else errors.push(`${label}: نوع سوال قابل تشخیص نیست.`);
  } else {
    qType = activityType;
  }

  let normalizedOptions = null;
  let normalizedCorrect = null;

  if (qType === 'tf') {
    if (typeof q.correct !== 'boolean') {
      errors.push(`${label}: در سوال درست/غلط، پاسخ صحیح (correct) باید true یا false باشد.`);
    } else {
      normalizedCorrect = q.correct;
    }
  } else if (qType === 'mcq4') {
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
      errors.push(`${label}: در سوال ۴ گزینه‌ای، گزینه‌ها باید آرایه‌ای با ۲ تا ۶ گزینه باشد.`);
    } else if (q.options.some((opt) => typeof opt !== 'string' || !opt.trim())) {
      errors.push(`${label}: تمام گزینه‌ها باید متن غیرخالی باشند.`);
    } else {
      normalizedOptions = q.options.map((opt) => opt.trim());
    }
    if (!Number.isInteger(q.correct) || !normalizedOptions || q.correct < 0 || q.correct >= normalizedOptions.length) {
      errors.push(`${label}: پاسخ صحیح (correct) باید اندیس معتبر یکی از گزینه‌ها باشد.`);
    } else {
      normalizedCorrect = q.correct;
    }
  } else if (qType === 'multi') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      errors.push(`${label}: در سوال چندگزینه‌ای، حداقل ۲ گزینه لازم است.`);
    } else if (q.options.some((opt) => typeof opt !== 'string' || !opt.trim())) {
      errors.push(`${label}: تمام گزینه‌ها باید متن غیرخالی باشند.`);
    } else {
      normalizedOptions = q.options.map((opt) => opt.trim());
    }
    if (!Array.isArray(q.correct) || q.correct.length === 0) {
      errors.push(`${label}: در سوال چندگزینه‌ای، پاسخ صحیح باید آرایه‌ای با حداقل ۱ اندیس باشد.`);
    } else if (normalizedOptions) {
      const unique = [...new Set(q.correct)];
      const invalidIdx = unique.some((i) => !Number.isInteger(i) || i < 0 || i >= normalizedOptions.length);
      if (invalidIdx) {
        errors.push(`${label}: اندیس‌های پاسخ صحیح خارج از بازه گزینه‌ها هستند.`);
      } else {
        normalizedCorrect = unique.sort((a, b) => a - b);
      }
    }
  } else if (qType === 'short') {
    if (typeof q.correct !== 'string' || !q.correct.trim()) {
      errors.push(`${label}: در سوال تشریحی کوتاه، پاسخ صحیح باید رشته غیرخالی باشد.`);
    } else {
      normalizedCorrect = q.correct.trim();
    }
  }

  if (errors.length > 0) return { errors, normalized: null };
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

export function normalizeTargetClasses(rawClassNames, rawClassName) {
  const source = rawClassNames !== undefined ? rawClassNames : rawClassName;
  if (source === undefined || source === null || source === '') {
    return { valid: true, classes: [] };
  }
  if (typeof source === 'string') {
    const trimmed = source.trim();
    return { valid: true, classes: trimmed ? [trimmed] : [] };
  }
  if (Array.isArray(source)) {
    const seen = new Set();
    const list = [];
    for (const item of source) {
      if (typeof item !== 'string' || !item.trim()) {
        return { valid: false, classes: [] };
      }
      const trimmed = item.trim();
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    return { valid: true, classes: list };
  }
  return { valid: false, classes: [] };
}

export function validateSingleActivity(raw, validGameIds, indexLabel = '') {
  const errors = [];
  const prefix = indexLabel ? `${indexLabel} — ` : '';

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: [`${prefix}ساختار فعالیت باید یک شیء JSON معتبر باشد.`], normalized: null };
  }
  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    errors.push(`${prefix}عنوان فعالیت (title) الزامی است.`);
  }

  const activityType = raw.type === undefined || raw.type === null || raw.type === '' ? 'mixed' : raw.type;
  if (typeof activityType !== 'string' || !VALID_TYPES.includes(activityType)) {
    errors.push(`${prefix}نوع فعالیت نامعتبر است.`);
  }

  let timeLimit = 0;
  if (raw.time_limit !== undefined && raw.time_limit !== null && raw.time_limit !== '') {
    const parsedTime = Number(raw.time_limit);
    if (!Number.isInteger(parsedTime) || parsedTime < 0) {
      errors.push(`${prefix}محدودیت زمانی باید عدد صحیح غیرمنفی باشد.`);
    } else {
      timeLimit = parsedTime;
    }
  }

  const parsedClasses = normalizeTargetClasses(raw.class_names, raw.class_name);
  if (!parsedClasses.valid) {
    errors.push(`${prefix}فیلد کلاس هدف (class_name / class_names) نامعتبر است.`);
  }
  const classNames = parsedClasses.classes;
  const className = classNames.length > 0 ? classNames.join('، ') : null;

  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  const audioUrl = typeof raw.audio_url === 'string' && raw.audio_url.trim() ? raw.audio_url.trim() : null;

  const rawGame = raw.game_template !== undefined ? raw.game_template : raw.game;
  let gameTemplate = null;
  if (rawGame !== undefined && rawGame !== null && rawGame !== '') {
    const clean = String(rawGame).trim().replace(/\.html$/i, '');
    if (validGameIds && !validGameIds.has(clean)) {
      errors.push(`${prefix}قالب بازی «${rawGame}» یافت نشد.`);
    } else {
      gameTemplate = clean;
    }
  }

  const normalizedQuestions = [];
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    errors.push(`${prefix}فعالیت باید حداقل ۱ سوال داشته باشد.`);
  } else {
    raw.questions.forEach((q, idx) => {
      const qRes = validateSingleQuestion(q, activityType, idx + 1, prefix);
      if (qRes.errors.length > 0) errors.push(...qRes.errors);
      else if (qRes.normalized) normalizedQuestions.push({ ...qRes.normalized, order_index: idx + 1 });
    });
  }

  if (errors.length > 0) return { errors, normalized: null };

  const maxScore = Math.round(normalizedQuestions.reduce((acc, q) => acc + q.score, 0) * 100) / 100;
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
      is_active: raw.is_active === undefined ? 1 : raw.is_active ? 1 : 0,
      max_score: maxScore,
      questions: normalizedQuestions,
    },
  };
}

export function validateImportPayload(payload, validGameIds) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['ساختار JSON ارسالی نامعتبر است.'], activities: [] };
  }
  let rawList;
  if (Array.isArray(payload)) rawList = payload;
  else if (Array.isArray(payload.activities)) rawList = payload.activities;
  else rawList = [payload];

  if (rawList.length === 0) {
    return { valid: false, errors: ['لیست فعالیت‌ها خالی است.'], activities: [] };
  }

  const allErrors = [];
  const normalizedActivities = [];
  const isBatch = rawList.length > 1;
  rawList.forEach((item, idx) => {
    const res = validateSingleActivity(item, validGameIds, isBatch ? `فعالیت ${idx + 1}` : '');
    if (res.errors.length > 0) allErrors.push(...res.errors);
    else if (res.normalized) normalizedActivities.push(res.normalized);
  });

  return {
    valid: allErrors.length === 0,
    errors: allErrors,
    activities: allErrors.length === 0 ? normalizedActivities : [],
  };
}
