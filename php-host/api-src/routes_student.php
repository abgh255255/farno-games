<?php
declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/grading.php';
require_once __DIR__ . '/games.php';
require_once __DIR__ . '/leaderboard.php';

function handle_student_routes(string $method, string $path): bool {
    // GET /api/classes (public)
    if ($method === 'GET' && $path === '/api/classes') {
        send_json(['classes' => get_all_classes(get_db())]);
    }

    // GET /api/games (public)
    if ($method === 'GET' && $path === '/api/games') {
        send_json(['games' => list_games()]);
    }

    // GET /api/health
    if ($method === 'GET' && $path === '/api/health') {
        send_json(['status' => 'ok', 'app' => 'farno-lms-php']);
    }

    // GET /api/activities
    if ($method === 'GET' && $path === '/api/activities') {
        $user = authenticate_user();
        $db = get_db();

        if ($user['role'] === 'admin' || $user['role'] === 'teacher') {
            $isTeacher = ($user['role'] === 'teacher');
            $sql = "
                SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
                       a.time_limit, a.is_active, a.max_score, a.created_at,
                       creator.fullname AS creator_name,
                       (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count
                FROM activities a
                LEFT JOIN users creator ON creator.id = a.created_by
                " . ($isTeacher ? 'WHERE a.created_by = ?' : '') . "
                ORDER BY a.created_at DESC, a.id DESC
            ";
            $stmt = $db->prepare($sql);
            $stmt->execute($isTeacher ? [$user['id']] : []);
            $rows = $stmt->fetchAll();
            $cMap = get_activity_classes_map($db, array_map(fn($r) => (int)$r['id'], $rows));
            $out = [];
            foreach ($rows as $r) {
                $aid = (int)$r['id'];
                $cNames = $cMap[$aid] ?? [];
                $out[] = [
                    'id' => $aid,
                    'title' => (string)$r['title'],
                    'description' => (string)($r['description'] ?? ''),
                    'type' => (string)$r['type'],
                    'class_name' => count($cNames) > 0 ? implode('، ', $cNames) : null,
                    'class_names' => $cNames,
                    'audio_url' => $r['audio_url'] ?: null,
                    'game_template' => $r['game_template'] ?: null,
                    'time_limit' => (int)$r['time_limit'],
                    'is_active' => (bool)$r['is_active'],
                    'max_score' => (float)$r['max_score'],
                    'creator_name' => $r['creator_name'] ?: 'مدیر سامانه',
                    'question_count' => (int)$r['question_count'],
                    'created_at' => (string)$r['created_at'],
                    'completed' => false,
                ];
            }
            send_json(['activities' => $out]);
        }

        $stmt = $db->prepare("
            SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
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
        ");
        $stmt->execute([$user['id'], $user['class_name'] ?? '']);
        $rows = $stmt->fetchAll();
        $cMap = get_activity_classes_map($db, array_map(fn($r) => (int)$r['id'], $rows));

        $activities = [];
        foreach ($rows as $r) {
            $aid = (int)$r['id'];
            $attemptCount = (int)$r['attempt_count'];
            $completed = $attemptCount > 0;
            $bestScore = $completed ? round((float)$r['best_score'], 2) : null;
            $totalEarned = round((float)$r['total_earned_score'], 2);
            $maxScore = (float)$r['max_score'];
            $pct = ($completed && $maxScore > 0) ? round(($bestScore / $maxScore) * 100, 2) : null;
            $cNames = $cMap[$aid] ?? [];

            $activities[] = [
                'id' => $aid,
                'title' => (string)$r['title'],
                'description' => (string)($r['description'] ?? ''),
                'type' => (string)$r['type'],
                'class_name' => count($cNames) > 0 ? implode('، ', $cNames) : null,
                'class_names' => $cNames,
                'audio_url' => $r['audio_url'] ?: null,
                'game_template' => $r['game_template'] ?: null,
                'time_limit' => (int)$r['time_limit'],
                'max_score' => $maxScore,
                'creator_name' => $r['creator_name'] ?: 'مدیر سامانه',
                'question_count' => (int)$r['question_count'],
                'created_at' => (string)$r['created_at'],
                'completed' => $completed,
                'attempt_count' => $attemptCount,
                'best_score' => $bestScore,
                'total_earned_score' => $totalEarned,
                'attempt_score' => $bestScore,
                'attempt_max_score' => $completed ? $maxScore : null,
                'attempt_percentage' => $pct,
                'submitted_at' => $completed ? (string)$r['submitted_at'] : null,
            ];
        }
        send_json(['activities' => $activities]);
    }

    // GET /api/activities/:id/game
    if ($method === 'GET' && preg_match('#^/api/activities/(\d+)/game$#', $path, $m)) {
        $user = authenticate_user(true);
        $aid = (int)$m[1];
        $db = get_db();
        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_text('فعالیت مورد نظر یافت نشد.', 404);
        if (empty($activity['game_template'])) send_text('برای این فعالیت قالب بازی تعریف نشده است.', 400);

        $targetClasses = get_activity_classes($db, $aid);
        if ($user['role'] === 'teacher' && (int)$activity['created_by'] !== $user['id']) {
            send_text('شما فقط مجاز به مشاهده بازی فعالیت‌های خودتان هستید.', 403);
        }
        if ($user['role'] === 'student') {
            if (!(bool)$activity['is_active']) send_text('این فعالیت در حال حاضر غیرفعال است.', 403);
            if (count($targetClasses) > 0 && !in_array($user['class_name'], $targetClasses, true)) {
                send_text('این فعالیت برای کلاس شما تعریف نشده است.', 403);
            }
        }

        $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
        $qStmt->execute([$aid]);
        $html = render_game_html((string)$activity['game_template'], $activity, $qStmt->fetchAll(), $user);
        if ($html === null) send_text('فایل بازی انتخاب‌شده در پوشه games یافت نشد.', 404);

        send_text($html, 200, 'text/html; charset=utf-8');
    }

    // GET /api/activities/:id
    if ($method === 'GET' && preg_match('#^/api/activities/(\d+)$#', $path, $m)) {
        $user = authenticate_user();
        $aid = (int)$m[1];
        $db = get_db();
        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_json(['error' => 'فعالیت مورد نظر یافت نشد.'], 404);

        $targetClasses = get_activity_classes($db, $aid);
        if ($user['role'] === 'teacher' && (int)$activity['created_by'] !== $user['id']) {
            send_json(['error' => 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.'], 403);
        }
        if ($user['role'] === 'student') {
            if (!(bool)$activity['is_active']) send_json(['error' => 'این فعالیت در حال حاضر غیرفعال است.'], 403);
            if (count($targetClasses) > 0 && !in_array($user['class_name'], $targetClasses, true)) {
                send_json(['error' => 'این فعالیت برای کلاس شما تعریف نشده است.'], 403);
            }
        }

        $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
        $qStmt->execute([$aid]);
        $questions = array_map(fn($q) => sanitize_question_for_student($q, (string)$activity['type']), $qStmt->fetchAll());
        if ($user['role'] === 'student') {
            shuffle($questions);
        }

        $stats = null;
        if ($user['role'] === 'student') {
            $sStmt = $db->prepare("
                SELECT COUNT(id) AS attempt_count, MAX(score) AS best_score,
                       COALESCE(SUM(score), 0) AS total_earned_score, MAX(submitted_at) AS last_submitted_at
                FROM attempts WHERE user_id = ? AND activity_id = ?
            ");
            $sStmt->execute([$user['id'], $aid]);
            $sr = $sStmt->fetch();
            $cnt = (int)$sr['attempt_count'];
            $stats = [
                'attempt_count' => $cnt,
                'best_score' => $cnt > 0 ? round((float)$sr['best_score'], 2) : null,
                'total_earned_score' => round((float)$sr['total_earned_score'], 2),
                'last_submitted_at' => $cnt > 0 ? (string)$sr['last_submitted_at'] : null,
            ];
        }

        send_json([
            'activity' => [
                'id' => (int)$activity['id'],
                'title' => (string)$activity['title'],
                'description' => (string)($activity['description'] ?? ''),
                'type' => (string)$activity['type'],
                'class_name' => count($targetClasses) > 0 ? implode('، ', $targetClasses) : null,
                'class_names' => $targetClasses,
                'audio_url' => $activity['audio_url'] ?: null,
                'game_template' => $activity['game_template'] ?: null,
                'time_limit' => (int)$activity['time_limit'],
                'max_score' => (float)$activity['max_score'],
                'created_at' => (string)$activity['created_at'],
            ],
            'questions' => $questions,
            'stats' => $stats,
        ]);
    }

    // POST /api/activities/:id/submit
    if ($method === 'POST' && preg_match('#^/api/activities/(\d+)/submit$#', $path, $m)) {
        $user = authenticate_user();
        require_student($user);
        $aid = (int)$m[1];
        $db = get_db();

        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_json(['error' => 'فعالیت مورد نظر یافت نشد.'], 404);
        if (!(bool)$activity['is_active']) send_json(['error' => 'این فعالیت غیرفعال شده و امکان ارسال پاسخ وجود ندارد.'], 403);

        $targetClasses = get_activity_classes($db, $aid);
        if (count($targetClasses) > 0 && !in_array($user['class_name'], $targetClasses, true)) {
            send_json(['error' => 'شما مجاز به شرکت در فعالیت این کلاس نیستید.'], 403);
        }

        $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
        $qStmt->execute([$aid]);
        $qRows = $qStmt->fetchAll();
        if (count($qRows) === 0) send_json(['error' => 'این فعالیت هیچ سوالی ندارد.'], 400);

        $body = read_json_body();
        $graded = grade_submission($activity, $qRows, $body['answers'] ?? []);
        $correctCount = count(array_filter($graded['details'], fn($d) => $d['is_correct']));

        $ins = $db->prepare('INSERT INTO attempts (user_id, activity_id, answers_json, score, max_score) VALUES (?, ?, ?, ?, ?)');
        $ins->execute([
            $user['id'],
            $aid,
            json_encode($graded['normalizedAnswers'], JSON_UNESCAPED_UNICODE),
            $graded['score'],
            $graded['max_score'],
        ]);
        $attemptId = (int)$db->lastInsertId();
        $saved = $db->query("SELECT id, score, max_score, submitted_at FROM attempts WHERE id = {$attemptId}")->fetch();

        send_json([
            'attempt_id' => (int)$saved['id'],
            'score' => (float)$saved['score'],
            'max_score' => (float)$saved['max_score'],
            'percentage' => $graded['percentage'],
            'correct_count' => $correctCount,
            'total_questions' => count($qRows),
            'submitted_at' => (string)$saved['submitted_at'],
        ], 201);
    }

    // POST /api/activities/:id/game-complete
    if ($method === 'POST' && preg_match('#^/api/activities/(\d+)/game-complete$#', $path, $m)) {
        $user = authenticate_user();
        require_student($user);
        $aid = (int)$m[1];
        $db = get_db();

        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_json(['error' => 'فعالیت مورد نظر یافت نشد.'], 404);
        if (empty($activity['game_template'])) send_json(['error' => 'این فعالیت در حالت بازی تعریف نشده است.'], 400);
        if (!(bool)$activity['is_active']) send_json(['error' => 'این فعالیت غیرفعال شده است.'], 403);

        $targetClasses = get_activity_classes($db, $aid);
        if (count($targetClasses) > 0 && !in_array($user['class_name'], $targetClasses, true)) {
            send_json(['error' => 'شما مجاز به شرکت در فعالیت این کلاس نیستید.'], 403);
        }

        $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
        $qStmt->execute([$aid]);
        $qRows = $qStmt->fetchAll();

        $body = read_json_body();
        $rawAnswers = (isset($body['answers']) && is_array($body['answers'])) ? $body['answers'] : [];

        $translated = [];
        foreach ($qRows as $q) {
            $qid = (int)$q['id'];
            $rawVal = array_key_exists($qid, $rawAnswers) ? $rawAnswers[$qid] : ($rawAnswers[(string)$qid] ?? null);
            if ($rawVal === null) continue;
            $opts = !empty($q['options_json']) ? json_decode((string)$q['options_json'], true) : null;
            $correct = json_decode((string)$q['correct_json'], true);
            $qType = infer_question_type((string)$activity['type'], $correct, $opts, $q['type'] ?? null);

            if ($qType === 'tf') $translated[(string)$qid] = ((int)$rawVal === 0);
            elseif ($qType === 'mcq4') $translated[(string)$qid] = (int)$rawVal;
            elseif ($qType === 'multi') $translated[(string)$qid] = ((int)$rawVal === 0) ? $correct : [];
            elseif ($qType === 'short') $translated[(string)$qid] = ((int)$rawVal === 0) ? $correct : '';
        }

        $graded = grade_submission($activity, $qRows, $translated);
        $finalScore = $graded['score'];
        $finalMax = $graded['max_score'];
        $finalPct = $graded['percentage'];
        $finalCorrect = count(array_filter($graded['details'], fn($d) => $d['is_correct']));

        $summary = (isset($body['game_summary']) && is_array($body['game_summary'])) ? $body['game_summary'] : null;
        if (count($translated) === 0 && $summary !== null && $finalMax > 0) {
            $ratio = null;
            if (isset($summary['correct_count'], $summary['total_questions']) && is_numeric($summary['correct_count']) && (float)$summary['total_questions'] > 0) {
                $ratio = max(0.0, min(1.0, (float)$summary['correct_count'] / (float)$summary['total_questions']));
                $finalCorrect = max(0, min(count($qRows), (int)round((float)$summary['correct_count'])));
            } elseif (isset($summary['accuracy']) && is_numeric($summary['accuracy'])) {
                $ratio = max(0.0, min(1.0, (float)$summary['accuracy'] / 100.0));
                $finalCorrect = (int)round($ratio * count($qRows));
            }
            if ($ratio !== null) {
                $finalScore = round($ratio * $finalMax, 2);
                $finalPct = round($ratio * 100.0, 2);
            }
        }

        $ins = $db->prepare('INSERT INTO attempts (user_id, activity_id, answers_json, score, max_score) VALUES (?, ?, ?, ?, ?)');
        $ins->execute([
            $user['id'],
            $aid,
            json_encode($graded['normalizedAnswers'], JSON_UNESCAPED_UNICODE),
            $finalScore,
            $finalMax,
        ]);
        $attemptId = (int)$db->lastInsertId();
        $saved = $db->query("SELECT id, score, max_score, submitted_at FROM attempts WHERE id = {$attemptId}")->fetch();

        send_json([
            'attempt_id' => (int)$saved['id'],
            'score' => (float)$saved['score'],
            'max_score' => (float)$saved['max_score'],
            'percentage' => $finalPct,
            'correct_count' => $finalCorrect,
            'total_questions' => count($qRows),
            'submitted_at' => (string)$saved['submitted_at'],
        ], 201);
    }

    // GET /api/report
    if ($method === 'GET' && $path === '/api/report') {
        $user = authenticate_user();
        require_student($user);
        $db = get_db();

        $stmt = $db->prepare("
            SELECT at.id, at.activity_id, at.score, at.max_score, at.submitted_at,
                   a.title, a.type, a.class_name
            FROM attempts at
            JOIN activities a ON a.id = at.activity_id
            WHERE at.user_id = ?
            ORDER BY at.id ASC
        ");
        $stmt->execute([$user['id']]);
        $rows = $stmt->fetchAll();

        $availStmt = $db->prepare("
            SELECT COUNT(*) FROM activities a
            WHERE a.is_active = 1
              AND (
                NOT EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id)
                OR EXISTS (SELECT 1 FROM activity_classes ac WHERE ac.activity_id = a.id AND ac.class_name = ?)
              )
        ");
        $availStmt->execute([$user['class_name'] ?? '']);
        $availCount = (int)$availStmt->fetchColumn();

        $summary = summarize_student_attempts($rows);
        $metaByAct = [];
        foreach ($rows as $r) {
            $metaByAct[(int)$r['activity_id']] = [
                'attempt_id' => (int)$r['id'],
                'title' => (string)$r['title'],
                'type' => (string)$r['type'],
                'class_name' => $r['class_name'],
            ];
        }

        $items = [];
        foreach ($summary['by_activity'] as $rec) {
            $meta = $metaByAct[$rec['activity_id']] ?? [];
            $score = round($rec['best_score'], 2);
            $maxScore = round($rec['max_score'], 2);
            $pct = $maxScore > 0 ? round(($score / $maxScore) * 100, 2) : 0.0;
            $items[] = [
                'attempt_id' => $meta['attempt_id'] ?? 0,
                'activity_id' => $rec['activity_id'],
                'title' => $meta['title'] ?? 'فعالیت',
                'type' => $meta['type'] ?? 'mixed',
                'class_name' => $meta['class_name'] ?? null,
                'score' => $score,
                'max_score' => $maxScore,
                'percentage' => $pct,
                'attempts_count' => $rec['attempts_count'],
                'attempts_to_best' => $rec['attempts_to_best'],
                'submitted_at' => $rec['last_submitted_at'],
            ];
        }
        usort($items, fn($a, $b) => strcmp($b['submitted_at'], $a['submitted_at']));
        $ranks = get_student_ranks($db, $user['id'], $user['class_name']);

        send_json([
            'student' => [
                'id' => $user['id'],
                'fullname' => $user['fullname'],
                'username' => $user['username'],
                'class_name' => $user['class_name'],
            ],
            'summary' => [
                'total_score' => $summary['total_score'],
                'total_max_score' => $summary['total_max_score'],
                'overall_percentage' => $summary['percentage'],
                'completed_count' => $summary['completed_count'],
                'total_attempts' => $summary['total_attempts'],
                'attempts_to_best' => $summary['attempts_to_best'],
                'available_count' => $availCount,
                'school_rank' => $ranks['school_rank'],
                'school_total' => $ranks['school_total'],
                'class_rank' => $ranks['class_rank'],
                'class_total' => $ranks['class_total'],
            ],
            'items' => $items,
        ]);
    }

    // GET /api/ladderboard
    if ($method === 'GET' && $path === '/api/ladderboard') {
        authenticate_user();
        $className = isset($_GET['class_name']) && is_string($_GET['class_name']) && trim($_GET['class_name']) !== ''
            ? trim($_GET['class_name'])
            : null;
        $sortBy = (isset($_GET['sort']) && $_GET['sort'] === 'percentage') ? 'percentage' : 'score';
        $entries = get_leaderboard(get_db(), $className, $sortBy);

        send_json([
            'scope' => $className !== null ? 'class' : 'school',
            'class_name' => $className,
            'sort' => $sortBy,
            'entries' => $entries,
        ]);
    }

    return false;
}
