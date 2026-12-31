<?php
declare(strict_types=1);

require_once __DIR__ . '/helpers.php';

function normalize_short_answer(mixed $value): string {
    if ($value === null) return '';
    $str = (string)$value;
    $str = str_replace(
        ["\u{064A}", "\u{0649}", "\u{0643}", "\u{0629}", "\u{06C0}", "\u{200C}"],
        ["\u{06CC}", "\u{06CC}", "\u{06A9}", "\u{0647}", "\u{0647}", ' '],
        $str
    );
    $str = to_ascii_digits($str);
    $str = preg_replace('/\s+/u', ' ', $str) ?? $str;
    return ascii_lower(trim($str));
}

function infer_question_type(string $activityType, mixed $correct, mixed $options, ?string $explicitType = null): string {
    $valid = ['tf', 'mcq4', 'multi', 'short'];
    if ($explicitType !== null && in_array($explicitType, $valid, true)) {
        return $explicitType;
    }
    if ($activityType !== 'audio' && $activityType !== 'mixed') {
        return $activityType;
    }
    if (is_bool($correct)) return 'tf';
    if (is_array($correct)) return 'multi';
    if (is_int($correct) || is_float($correct)) return 'mcq4';
    if (is_string($correct)) return 'short';
    if (is_array($options) && count($options) > 0) return 'mcq4';
    return 'short';
}

function sanitize_question_for_student(array $qRow, string $activityType): array {
    $options = !empty($qRow['options_json']) ? json_decode((string)$qRow['options_json'], true) : null;
    $correct = json_decode((string)$qRow['correct_json'], true);
    $qType = infer_question_type($activityType, $correct, $options, $qRow['type'] ?? null);

    return [
        'id' => (int)$qRow['id'],
        'order_index' => (int)$qRow['order_index'],
        'prompt' => (string)$qRow['prompt'],
        'options' => $options,
        'score' => (float)$qRow['score'],
        'question_type' => $qType,
    ];
}

function grade_question(array $qRow, string $activityType, mixed $studentAnswer): array {
    $options = !empty($qRow['options_json']) ? json_decode((string)$qRow['options_json'], true) : null;
    $correct = json_decode((string)$qRow['correct_json'], true);
    $qType = infer_question_type($activityType, $correct, $options, $qRow['type'] ?? null);
    $maxScore = (float)($qRow['score'] ?? 0);

    $isCorrect = false;
    if ($studentAnswer !== null) {
        switch ($qType) {
            case 'tf':
                $parsed = $studentAnswer;
                if (is_string($parsed)) {
                    if ($parsed === 'true') $parsed = true;
                    elseif ($parsed === 'false') $parsed = false;
                }
                $isCorrect = is_bool($parsed) && $parsed === $correct;
                break;

            case 'mcq4':
                if ($studentAnswer !== '' && (is_int($studentAnswer) || (is_numeric($studentAnswer) && (string)(int)$studentAnswer === trim((string)$studentAnswer)))) {
                    $isCorrect = ((int)$studentAnswer) === (int)$correct;
                }
                break;

            case 'multi':
                if (is_array($studentAnswer) && is_array($correct)) {
                    $userSet = [];
                    foreach ($studentAnswer as $v) {
                        if (is_int($v) || (is_numeric($v) && (string)(int)$v === trim((string)$v))) {
                            $userSet[(int)$v] = true;
                        }
                    }
                    $correctSet = [];
                    foreach ($correct as $v) {
                        $correctSet[(int)$v] = true;
                    }
                    if (count($userSet) === count($correctSet)) {
                        $allMatch = true;
                        foreach ($correctSet as $k => $_) {
                            if (!isset($userSet[$k])) {
                                $allMatch = false;
                                break;
                            }
                        }
                        $isCorrect = $allMatch;
                    }
                }
                break;

            case 'short':
                $userNorm = normalize_short_answer($studentAnswer);
                $correctNorm = normalize_short_answer($correct);
                $isCorrect = $userNorm !== '' && $userNorm === $correctNorm;
                break;
        }
    }

    return [
        'question_id' => (int)$qRow['id'],
        'order_index' => (int)$qRow['order_index'],
        'prompt' => (string)$qRow['prompt'],
        'question_type' => $qType,
        'is_correct' => $isCorrect,
        'earned_score' => $isCorrect ? $maxScore : 0.0,
        'max_score' => $maxScore,
        'student_answer' => $studentAnswer,
        'correct_answer' => $correct,
    ];
}

function grade_submission(array $activity, array $questionRows, mixed $answers): array {
    $totalScore = 0.0;
    $totalMaxScore = 0.0;
    $details = [];
    $normalizedAnswers = [];
    $isSeqArray = is_array($answers) && array_is_list($answers);

    foreach ($questionRows as $idx => $q) {
        $qid = (int)$q['id'];
        $ans = null;
        if ($isSeqArray) {
            if (array_key_exists($idx, $answers)) {
                $ans = $answers[$idx];
            }
        } elseif (is_array($answers)) {
            if (array_key_exists($qid, $answers)) {
                $ans = $answers[$qid];
            } elseif (array_key_exists((string)$qid, $answers)) {
                $ans = $answers[(string)$qid];
            } elseif (array_key_exists((string)$idx, $answers)) {
                $ans = $answers[(string)$idx];
            }
        }

        $normalizedAnswers[(string)$qid] = $ans;
        $res = grade_question($q, (string)$activity['type'], $ans);
        $totalScore += $res['earned_score'];
        $totalMaxScore += $res['max_score'];
        $details[] = $res;
    }

    $totalScore = round($totalScore, 2);
    $totalMaxScore = round($totalMaxScore, 2);
    $percentage = $totalMaxScore > 0 ? round(($totalScore / $totalMaxScore) * 100, 2) : 0.0;

    return [
        'score' => $totalScore,
        'max_score' => $totalMaxScore,
        'percentage' => $percentage,
        'normalizedAnswers' => $normalizedAnswers,
        'details' => $details,
    ];
}
