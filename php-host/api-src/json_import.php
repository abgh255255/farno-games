<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/games.php';

const VALID_ACTIVITY_TYPES = ['mixed', 'tf', 'mcq4', 'multi', 'short', 'audio'];
const VALID_QUESTION_TYPES = ['tf', 'mcq4', 'multi', 'short'];

function validate_single_question(mixed $q, string $activityType, int $qNum, string $prefix): array {
    $errors = [];
    $label = "{$prefix}سوال {$qNum}";

    if (!is_array($q) || array_is_list($q)) {
        return ['errors' => ["{$label}: ساختار سوال باید یک شیء JSON باشد."], 'normalized' => null];
    }

    if (!isset($q['prompt']) || !is_string($q['prompt']) || trim($q['prompt']) === '') {
        $errors[] = "{$label}: متن سوال (prompt) الزامی و غیرخالی است.";
    }

    $score = 1.0;
    if (isset($q['score']) && $q['score'] !== '') {
        if (!is_numeric($q['score']) || (float)$q['score'] <= 0) {
            $errors[] = "{$label}: بارم سوال (score) باید یک عدد مثبت باشد.";
        } else {
            $score = round((float)$q['score'], 2);
        }
    }

    if (!array_key_exists('correct', $q) || $q['correct'] === null) {
        $errors[] = "{$label}: فیلد پاسخ صحیح (correct) الزامی است.";
        return ['errors' => $errors, 'normalized' => null];
    }

    $qType = null;
    $strictMcq4 = false;

    if (isset($q['type']) && $q['type'] !== '') {
        if (!is_string($q['type']) || !in_array($q['type'], VALID_QUESTION_TYPES, true)) {
            $errors[] = "{$label}: نوع سوال (type) نامعتبر است. مقادیر مجاز: " . implode('، ', VALID_QUESTION_TYPES) . '.';
            return ['errors' => $errors, 'normalized' => null];
        }
        $qType = $q['type'];
        $strictMcq4 = ($qType === 'mcq4');
    } elseif (in_array($activityType, VALID_QUESTION_TYPES, true)) {
        $qType = $activityType;
        $strictMcq4 = ($qType === 'mcq4');
    } else {
        $c = $q['correct'];
        if (is_bool($c)) $qType = 'tf';
        elseif (is_int($c)) $qType = 'mcq4';
        elseif (is_array($c)) $qType = 'multi';
        elseif (is_string($c)) $qType = 'short';
        else {
            $errors[] = "{$label}: نوع پاسخ صحیح (correct) معتبر نیست.";
            return ['errors' => $errors, 'normalized' => null];
        }
    }

    $normalizedOptions = null;
    $normalizedCorrect = $q['correct'];

    $validateOptions = function (?int $minLen, ?int $exactLen) use ($q, $label, &$errors, &$normalizedOptions): bool {
        if (!isset($q['options']) || !is_array($q['options']) || !array_is_list($q['options'])) {
            $errors[] = "{$label}: فیلد گزینه‌ها (options) باید آرایه باشد.";
            return false;
        }
        $cnt = count($q['options']);
        if ($exactLen !== null && $cnt !== $exactLen) {
            $errors[] = "{$label}: تعداد گزینه‌ها باید دقیقاً {$exactLen} باشد (تعداد فعلی: {$cnt}).";
            return false;
        }
        if ($minLen !== null && $cnt < $minLen) {
            $errors[] = "{$label}: حداقل {$minLen} گزینه لازم است.";
            return false;
        }
        $trimmed = [];
        foreach ($q['options'] as $i => $opt) {
            if (!is_string($opt) || trim($opt) === '') {
                $n = $i + 1;
                $errors[] = "{$label}: گزینه {$n} نباید خالی باشد.";
                return false;
            }
            $trimmed[] = trim($opt);
        }
        $normalizedOptions = $trimmed;
        return true;
    };

    if ($qType === 'tf') {
        if (!is_bool($q['correct'])) {
            $errors[] = "{$label}: در سوال درست/غلط، پاسخ صحیح (correct) باید true یا false باشد.";
        }
        $normalizedOptions = null;
    } elseif ($qType === 'mcq4') {
        $okOpts = $validateOptions($strictMcq4 ? 4 : 2, $strictMcq4 ? 4 : null);
        if (!is_int($q['correct'])) {
            $errors[] = "{$label}: در سوال چندگزینه‌ای تک‌پاسخه، پاسخ صحیح (correct) باید عدد صحیح (ایندکس گزینه) باشد.";
        } elseif ($okOpts && ($q['correct'] < 0 || $q['correct'] >= count($normalizedOptions))) {
            $maxIdx = count($normalizedOptions) - 1;
            $errors[] = "{$label}: ایندکس {$q['correct']} خارج از محدوده گزینه‌ها (۰ تا {$maxIdx}) است.";
        }
    } elseif ($qType === 'multi') {
        $okOpts = $validateOptions(2, null);
        if (!is_array($q['correct']) || !array_is_list($q['correct']) || count($q['correct']) === 0) {
            $errors[] = "{$label}: در سوال چندگزینه‌ای، پاسخ صحیح (correct) باید آرایه‌ای غیرخالی از ایندکس‌ها باشد.";
        } else {
            $seen = [];
            $sorted = [];
            foreach ($q['correct'] as $idx) {
                if (!is_int($idx)) {
                    $errors[] = "{$label}: تمام عناصر پاسخ صحیح باید عدد صحیح باشند.";
                    break;
                }
                if (isset($seen[$idx])) {
                    $errors[] = "{$label}: ایندکس تکراری ({$idx}) در پاسخ صحیح مجاز نیست.";
                    break;
                }
                if ($okOpts && ($idx < 0 || $idx >= count($normalizedOptions))) {
                    $errors[] = "{$label}: ایندکس {$idx} خارج از محدوده گزینه‌ها است.";
                    break;
                }
                $seen[$idx] = true;
                $sorted[] = $idx;
            }
            sort($sorted);
            $normalizedCorrect = $sorted;
        }
    } elseif ($qType === 'short') {
        if (!is_string($q['correct']) || trim($q['correct']) === '') {
            $errors[] = "{$label}: در سوال تشریحی کوتاه، پاسخ صحیح (correct) باید یک رشته غیرخالی باشد.";
        } else {
            $normalizedCorrect = trim($q['correct']);
        }
        $normalizedOptions = null;
    }

    if (count($errors) > 0) {
        return ['errors' => $errors, 'normalized' => null];
    }

    return [
        'errors' => [],
        'normalized' => [
            'type' => $qType,
            'prompt' => trim((string)$q['prompt']),
            'options' => $normalizedOptions,
            'correct' => $normalizedCorrect,
            'score' => $score,
        ],
    ];
}

function validate_single_activity(mixed $raw, string $indexLabel = ''): array {
    $errors = [];
    $prefix = $indexLabel !== '' ? "{$indexLabel} — " : '';

    if (!is_array($raw) || array_is_list($raw)) {
        return ['errors' => ["{$prefix}ساختار فعالیت باید یک شیء JSON معتبر باشد."], 'normalized' => null];
    }

    if (!isset($raw['title']) || !is_string($raw['title']) || trim($raw['title']) === '') {
        $errors[] = "{$prefix}عنوان فعالیت (title) الزامی است.";
    }

    $activityType = (!isset($raw['type']) || $raw['type'] === '') ? 'mixed' : $raw['type'];
    if (!is_string($activityType) || !in_array($activityType, VALID_ACTIVITY_TYPES, true)) {
        $errors[] = "{$prefix}نوع فعالیت (type) نامعتبر است. مقادیر مجاز: " . implode('، ', VALID_ACTIVITY_TYPES) . '.';
    }

    $timeLimit = 0;
    if (isset($raw['time_limit']) && $raw['time_limit'] !== '') {
        if (!is_numeric($raw['time_limit']) || (int)$raw['time_limit'] < 0 || (string)(int)$raw['time_limit'] !== trim((string)$raw['time_limit'])) {
            $errors[] = "{$prefix}محدودیت زمانی (time_limit) باید عدد صحیح غیرمنفی (بر حسب ثانیه) باشد.";
        } else {
            $timeLimit = (int)$raw['time_limit'];
        }
    }

    $parsedClasses = normalize_target_classes($raw['class_names'] ?? null, $raw['class_name'] ?? null);
    if (!$parsedClasses['valid']) {
        $errors[] = "{$prefix}فیلد کلاس هدف (class_name / class_names) نامعتبر است.";
    }
    $classNames = $parsedClasses['classes'];
    $className = count($classNames) > 0 ? implode('، ', $classNames) : null;

    $description = (isset($raw['description']) && is_string($raw['description'])) ? trim($raw['description']) : '';
    $audioUrl = (isset($raw['audio_url']) && is_string($raw['audio_url']) && trim($raw['audio_url']) !== '')
        ? trim($raw['audio_url'])
        : null;

    $rawGame = array_key_exists('game_template', $raw) ? $raw['game_template'] : ($raw['game'] ?? null);
    $gameTemplate = null;
    if ($rawGame !== null && $rawGame !== '') {
        if (!is_string($rawGame)) {
            $errors[] = "{$prefix}شناسه قالب بازی (game_template) باید رشته معتبر باشد.";
        } else {
            $matched = get_game_by_id($rawGame);
            if (!$matched) {
                $errors[] = "{$prefix}قالب بازی «{$rawGame}» در پوشه games یافت نشد.";
            } else {
                $gameTemplate = $matched['id'];
            }
        }
    }

    $isActive = array_key_exists('is_active', $raw) ? (bool)$raw['is_active'] : true;

    if (!isset($raw['questions']) || !is_array($raw['questions']) || count($raw['questions']) === 0) {
        $errors[] = "{$prefix}لیست سوالات (questions) نباید خالی باشد.";
        return ['errors' => $errors, 'normalized' => null];
    }

    $normalizedQuestions = [];
    $maxScore = 0.0;
    foreach ($raw['questions'] as $idx => $q) {
        $qRes = validate_single_question($q, is_string($activityType) ? $activityType : 'mixed', $idx + 1, $prefix);
        if (count($qRes['errors']) > 0) {
            array_push($errors, ...$qRes['errors']);
        } elseif ($qRes['normalized'] !== null) {
            $normalizedQuestions[] = $qRes['normalized'];
            $maxScore += $qRes['normalized']['score'];
        }
    }

    if (count($errors) > 0) {
        return ['errors' => $errors, 'normalized' => null];
    }

    return [
        'errors' => [],
        'normalized' => [
            'title' => trim((string)$raw['title']),
            'description' => $description,
            'type' => $activityType,
            'class_name' => $className,
            'class_names' => $classNames,
            'audio_url' => $audioUrl,
            'game_template' => $gameTemplate,
            'time_limit' => $timeLimit,
            'is_active' => $isActive,
            'max_score' => round($maxScore, 2),
            'questions' => $normalizedQuestions,
        ],
    ];
}

function validate_import_payload(mixed $payload): array {
    if (!is_array($payload)) {
        return ['valid' => false, 'errors' => ['ساختار JSON معتبر نیست.'], 'activities' => []];
    }

    $rawList = [];
    if (isset($payload['activities']) && is_array($payload['activities'])) {
        if (count($payload['activities']) === 0) {
            return ['valid' => false, 'errors' => ['آرایه فعالیت‌ها (activities) خالی است.'], 'activities' => []];
        }
        $rawList = $payload['activities'];
    } elseif (array_is_list($payload)) {
        if (count($payload) === 0) {
            return ['valid' => false, 'errors' => ['آرایه فعالیت‌ها خالی است.'], 'activities' => []];
        }
        $rawList = $payload;
    } else {
        $rawList = [$payload];
    }

    $allErrors = [];
    $normalizedActivities = [];
    $multi = count($rawList) > 1;
    foreach ($rawList as $i => $act) {
        $res = validate_single_activity($act, $multi ? ('فعالیت ' . ($i + 1)) : '');
        if (count($res['errors']) > 0) {
            array_push($allErrors, ...$res['errors']);
        } elseif ($res['normalized'] !== null) {
            $normalizedActivities[] = $res['normalized'];
        }
    }

    return [
        'valid' => count($allErrors) === 0,
        'errors' => $allErrors,
        'activities' => $normalizedActivities,
    ];
}

function insert_validated_activities(PDO $db, array $activities, ?int $createdBy): array {
    $db->beginTransaction();
    try {
        $insAct = $db->prepare("
            INSERT INTO activities (title, description, type, class_name, audio_url, game_template, time_limit, is_active, max_score, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ");
        $insQ = $db->prepare("
            INSERT INTO questions (activity_id, order_index, type, prompt, options_json, correct_json, score)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        ");

        $created = [];
        foreach ($activities as $act) {
            $insAct->execute([
                $act['title'],
                $act['description'],
                $act['type'],
                $act['class_name'],
                $act['audio_url'],
                $act['game_template'],
                $act['time_limit'],
                $act['is_active'] ? 1 : 0,
                $act['max_score'],
                $createdBy,
            ]);
            $actId = (int)$db->lastInsertId();
            $targetClasses = set_activity_classes($db, $actId, $act['class_names']);

            foreach ($act['questions'] as $idx => $q) {
                $insQ->execute([
                    $actId,
                    $idx,
                    $q['type'],
                    $q['prompt'],
                    $q['options'] !== null ? json_encode($q['options'], JSON_UNESCAPED_UNICODE) : null,
                    json_encode($q['correct'], JSON_UNESCAPED_UNICODE),
                    $q['score'],
                ]);
            }

            $created[] = [
                'id' => $actId,
                'title' => $act['title'],
                'type' => $act['type'],
                'class_name' => count($targetClasses) > 0 ? implode('، ', $targetClasses) : null,
                'class_names' => $targetClasses,
                'game_template' => $act['game_template'],
                'max_score' => $act['max_score'],
                'question_count' => count($act['questions']),
            ];
        }

        $db->commit();
        return $created;
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
}
