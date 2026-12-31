/**
 * Auto-grading and Persian text normalization service
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalize Persian/English short answer text:
 * - unify Arabic Yeh/Kaf to Persian ی/ک
 * - convert Persian & Arabic digits to ASCII digits
 * - normalize zero-width non-joiner & whitespace
 * - trim and lowercase
 */
function normalizeText(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);

  // Replace Arabic characters with Persian equivalents
  str = str
    .replace(/\u064A/g, '\u06CC') // ي -> ی
    .replace(/\u0649/g, '\u06CC') // ى -> ی
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/\u0629/g, '\u0647') // ة -> ه
    .replace(/\u06C0/g, '\u0647') // ۀ -> ه
    .replace(/\u200C/g, ' '); // ZWNJ -> space for fair matching

  // Convert Persian/Arabic numerals to ASCII digits
  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }

  // Collapse whitespace, trim, lowercase
  return str.replace(/\s+/g, ' ').trim().toLowerCase();
}

const QUESTION_TYPES = new Set(['tf', 'mcq4', 'multi', 'short']);

/**
 * Determine effective question type (supports per-question type, 'mixed', and 'audio' wrapper activities).
 */
function inferQuestionType(activityType, correct, options, explicitQuestionType = null) {
  if (explicitQuestionType && QUESTION_TYPES.has(explicitQuestionType)) {
    return explicitQuestionType;
  }
  if (activityType !== 'audio' && activityType !== 'mixed') {
    return activityType;
  }
  if (typeof correct === 'boolean') return 'tf';
  if (Array.isArray(correct)) return 'multi';
  if (typeof correct === 'number') return 'mcq4';
  if (typeof correct === 'string') return 'short';
  if (Array.isArray(options) && options.length > 0) return 'mcq4';
  return 'short';
}

/**
 * Safe question payload for students (NEVER includes correct answer).
 */
function sanitizeQuestionForStudent(questionRow, activityType) {
  const options = questionRow.options_json ? JSON.parse(questionRow.options_json) : null;
  const correct = JSON.parse(questionRow.correct_json);
  const questionType = inferQuestionType(activityType, correct, options, questionRow.type);

  return {
    id: questionRow.id,
    order_index: questionRow.order_index,
    prompt: questionRow.prompt,
    options: options,
    score: Number(questionRow.score),
    question_type: questionType,
  };
}

/**
 * Grade a single question against student's answer.
 */
function gradeQuestion(questionRow, activityType, studentAnswer) {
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
          const userSet = new Set(
            studentAnswer
              .map((v) => Number(v))
              .filter((v) => Number.isInteger(v))
          );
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
      default:
        isCorrect = false;
    }
  }

  return {
    question_id: questionRow.id,
    order_index: questionRow.order_index,
    prompt: questionRow.prompt,
    question_type: qType,
    is_correct: isCorrect,
    earned_score: isCorrect ? maxScore : 0,
    max_score: maxScore,
    student_answer: studentAnswer === undefined ? null : studentAnswer,
    correct_answer: correct,
  };
}

/**
 * Grade an entire activity submission.
 * answers can be an object keyed by question id (e.g. { "12": 1 }) or an array ordered by order_index.
 */
function gradeSubmission(activity, questionRows, answers) {
  let totalScore = 0;
  let totalMaxScore = 0;
  const details = [];
  const normalizedAnswers = {};

  questionRows.forEach((q, idx) => {
    let ans;
    if (Array.isArray(answers)) {
      ans = answers[idx];
    } else if (answers && typeof answers === 'object') {
      ans =
        answers[q.id] !== undefined
          ? answers[q.id]
          : answers[String(q.id)] !== undefined
          ? answers[String(q.id)]
          : answers[String(idx)];
    }

    normalizedAnswers[String(q.id)] = ans === undefined ? null : ans;
    const result = gradeQuestion(q, activity.type, ans);
    totalScore += result.earned_score;
    totalMaxScore += result.max_score;
    details.push(result);
  });

  // Round to 2 decimal places to avoid floating point artifacts
  totalScore = Math.round(totalScore * 100) / 100;
  totalMaxScore = Math.round(totalMaxScore * 100) / 100;
  const percentage = totalMaxScore > 0 ? Math.round((totalScore / totalMaxScore) * 10000) / 100 : 0;

  return {
    score: totalScore,
    max_score: totalMaxScore,
    percentage,
    normalizedAnswers,
    details,
  };
}

module.exports = {
  normalizeText,
  inferQuestionType,
  sanitizeQuestionForStudent,
  gradeQuestion,
  gradeSubmission,
};
