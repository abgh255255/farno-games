<?php
declare(strict_types=1);

/**
 * Fair Attempts-Aware Leaderboard Calculation (identical to Node.js service)
 * - Uses BEST score per (student, activity)
 * - Breaks score/percentage ties by FEWER attempts_to_best (then fewer total_attempts)
 */

function summarize_student_attempts(array $attemptRows): array {
    $byActivity = [];
    foreach ($attemptRows as $row) {
        $actId = (int)$row['activity_id'];
        $score = (float)($row['score'] ?? 0);
        $maxScore = (float)($row['max_score'] ?? 0);

        if (!isset($byActivity[$actId])) {
            $byActivity[$actId] = [
                'activity_id' => $actId,
                'best_score' => $score,
                'max_score' => $maxScore,
                'attempts_count' => 1,
                'attempts_to_best' => 1,
                'last_submitted_at' => (string)($row['submitted_at'] ?? ''),
            ];
        } else {
            $byActivity[$actId]['attempts_count'] += 1;
            $byActivity[$actId]['last_submitted_at'] = (string)($row['submitted_at'] ?? '');
            if ($maxScore > $byActivity[$actId]['max_score']) {
                $byActivity[$actId]['max_score'] = $maxScore;
            }
            if ($score > $byActivity[$actId]['best_score']) {
                $byActivity[$actId]['best_score'] = $score;
                $byActivity[$actId]['attempts_to_best'] = $byActivity[$actId]['attempts_count'];
            }
        }
    }

    $totalScore = 0.0;
    $totalMaxScore = 0.0;
    $totalAttempts = 0;
    $attemptsToBest = 0;
    $firstTryFullCount = 0;

    foreach ($byActivity as $rec) {
        $totalScore += $rec['best_score'];
        $totalMaxScore += $rec['max_score'];
        $totalAttempts += $rec['attempts_count'];
        $attemptsToBest += $rec['attempts_to_best'];
        if ($rec['max_score'] > 0 && $rec['best_score'] >= $rec['max_score'] && $rec['attempts_to_best'] === 1) {
            $firstTryFullCount += 1;
        }
    }

    $totalScore = round($totalScore, 2);
    $totalMaxScore = round($totalMaxScore, 2);
    $percentage = $totalMaxScore > 0 ? round(($totalScore / $totalMaxScore) * 100, 2) : 0.0;

    return [
        'total_score' => $totalScore,
        'total_max_score' => $totalMaxScore,
        'percentage' => $percentage,
        'completed_count' => count($byActivity),
        'total_attempts' => $totalAttempts,
        'attempts_to_best' => $attemptsToBest,
        'first_try_full_count' => $firstTryFullCount,
        'by_activity' => $byActivity,
    ];
}

function get_leaderboard(PDO $db, ?string $className = null, string $sortBy = 'score'): array {
    $params = [];
    $classFilter = '';
    if ($className !== null && trim($className) !== '') {
        $classFilter = 'AND u.class_name = ?';
        $params[] = trim($className);
    }

    $stmt = $db->prepare("SELECT u.id AS user_id, u.fullname, u.username, u.class_name FROM users u WHERE u.role = 'student' $classFilter");
    $stmt->execute($params);
    $students = $stmt->fetchAll();
    if (!$students) return [];

    $userIds = array_map(fn($s) => (int)$s['user_id'], $students);
    $placeholders = implode(',', array_fill(0, count($userIds), '?'));
    $attStmt = $db->prepare("SELECT id, user_id, activity_id, score, max_score, submitted_at FROM attempts WHERE user_id IN ($placeholders) ORDER BY user_id ASC, id ASC");
    $attStmt->execute($userIds);

    $attemptsByUser = [];
    foreach ($attStmt->fetchAll() as $row) {
        $uid = (int)$row['user_id'];
        $attemptsByUser[$uid][] = $row;
    }

    $enriched = [];
    foreach ($students as $stu) {
        $uid = (int)$stu['user_id'];
        $summary = summarize_student_attempts($attemptsByUser[$uid] ?? []);
        $enriched[] = [
            'user_id' => $uid,
            'fullname' => (string)$stu['fullname'],
            'username' => (string)$stu['username'],
            'class_name' => $stu['class_name'] !== null ? (string)$stu['class_name'] : null,
            'total_score' => $summary['total_score'],
            'total_max_score' => $summary['total_max_score'],
            'percentage' => $summary['percentage'],
            'completed_count' => $summary['completed_count'],
            'total_attempts' => $summary['total_attempts'],
            'attempts_to_best' => $summary['attempts_to_best'],
            'first_try_full_count' => $summary['first_try_full_count'],
        ];
    }

    usort($enriched, static function (array $a, array $b) use ($sortBy): int {
        if ($sortBy === 'percentage') {
            if ($b['percentage'] !== $a['percentage']) return $b['percentage'] <=> $a['percentage'];
            if ($b['total_score'] !== $a['total_score']) return $b['total_score'] <=> $a['total_score'];
        } else {
            if ($b['total_score'] !== $a['total_score']) return $b['total_score'] <=> $a['total_score'];
            if ($b['percentage'] !== $a['percentage']) return $b['percentage'] <=> $a['percentage'];
        }

        $aActive = $a['completed_count'] > 0;
        $bActive = $b['completed_count'] > 0;
        if ($aActive !== $bActive) return $aActive ? -1 : 1;

        if ($a['attempts_to_best'] !== $b['attempts_to_best']) {
            return $a['attempts_to_best'] <=> $b['attempts_to_best'];
        }
        if ($a['total_attempts'] !== $b['total_attempts']) {
            return $a['total_attempts'] <=> $b['total_attempts'];
        }
        if ($b['first_try_full_count'] !== $a['first_try_full_count']) {
            return $b['first_try_full_count'] <=> $a['first_try_full_count'];
        }
        if ($b['completed_count'] !== $a['completed_count']) {
            return $b['completed_count'] <=> $a['completed_count'];
        }
        return $a['user_id'] <=> $b['user_id'];
    });

    $result = [];
    foreach ($enriched as $idx => $entry) {
        $rank = $idx + 1;
        $medal = null;
        if ($entry['total_score'] > 0) {
            if ($rank === 1) $medal = 'gold';
            elseif ($rank === 2) $medal = 'silver';
            elseif ($rank === 3) $medal = 'bronze';
        }
        $result[] = array_merge(['rank' => $rank, 'medal' => $medal], $entry);
    }
    return $result;
}

function get_student_ranks(PDO $db, int $userId, ?string $className, string $sortBy = 'score'): array {
    $schoolBoard = get_leaderboard($db, null, $sortBy);
    $schoolRank = null;
    foreach ($schoolBoard as $r) {
        if ($r['user_id'] === $userId) {
            $schoolRank = $r['rank'];
            break;
        }
    }

    $classRank = null;
    $classTotal = 0;
    if ($className !== null && trim($className) !== '') {
        $classBoard = get_leaderboard($db, $className, $sortBy);
        $classTotal = count($classBoard);
        foreach ($classBoard as $r) {
            if ($r['user_id'] === $userId) {
                $classRank = $r['rank'];
                break;
            }
        }
    }

    return [
        'school_rank' => $schoolRank,
        'school_total' => count($schoolBoard),
        'class_rank' => $classRank,
        'class_total' => $classTotal,
    ];
}
