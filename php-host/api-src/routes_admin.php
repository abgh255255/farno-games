<?php
declare(strict_types=1);

require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/grading.php';
require_once __DIR__ . '/games.php';
require_once __DIR__ . '/json_import.php';
require_once __DIR__ . '/excel_students.php';

function handle_admin_routes(string $method, string $path): bool {
    if (!str_starts_with($path, '/api/admin')) {
        return false;
    }

    $user = authenticate_user();
    require_staff($user);
    $db = get_db();
    $isTeacher = ($user['role'] === 'teacher');

    // GET /api/admin/stats
    if ($method === 'GET' && $path === '/api/admin/stats') {
        $studentCount = (int)$db->query("SELECT COUNT(*) FROM users WHERE role = 'student'")->fetchColumn();
        if ($isTeacher) {
            $s = $db->prepare('SELECT COUNT(*) FROM activities WHERE created_by = ?');
            $s->execute([$user['id']]);
            $activityCount = (int)$s->fetchColumn();

            $s = $db->prepare('SELECT COUNT(*) FROM activities WHERE is_active = 1 AND created_by = ?');
            $s->execute([$user['id']]);
            $activeActCount = (int)$s->fetchColumn();

            $s = $db->prepare('SELECT COUNT(*) FROM attempts at JOIN activities a ON a.id = at.activity_id WHERE a.created_by = ?');
            $s->execute([$user['id']]);
            $attemptCount = (int)$s->fetchColumn();
        } else {
            $activityCount = (int)$db->query('SELECT COUNT(*) FROM activities')->fetchColumn();
            $activeActCount = (int)$db->query('SELECT COUNT(*) FROM activities WHERE is_active = 1')->fetchColumn();
            $attemptCount = (int)$db->query('SELECT COUNT(*) FROM attempts')->fetchColumn();
        }

        $classes = get_all_classes($db);
        $breakdown = $db->query("
            SELECT u.class_name, COUNT(DISTINCT u.id) AS student_count,
                   COUNT(at.id) AS attempt_count,
                   COALESCE(SUM(at.score), 0) AS total_score,
                   COALESCE(SUM(at.max_score), 0) AS total_max_score
            FROM users u
            LEFT JOIN attempts at ON at.user_id = u.id
            WHERE u.role = 'student' AND u.class_name IS NOT NULL AND TRIM(u.class_name) != ''
            GROUP BY u.class_name
            ORDER BY u.class_name COLLATE NOCASE
        ")->fetchAll();

        $cb = [];
        foreach ($breakdown as $r) {
            $tm = (float)$r['total_max_score'];
            $ts = (float)$r['total_score'];
            $cb[] = [
                'class_name' => (string)$r['class_name'],
                'student_count' => (int)$r['student_count'],
                'attempt_count' => (int)$r['attempt_count'],
                'avg_percentage' => $tm > 0 ? round(($ts / $tm) * 100, 2) : 0.0,
            ];
        }

        send_json([
            'student_count' => $studentCount,
            'activity_count' => $activityCount,
            'active_activity_count' => $activeActCount,
            'attempt_count' => $attemptCount,
            'class_count' => count($classes),
            'classes' => $classes,
            'class_breakdown' => $cb,
        ]);
    }

    // GET /api/admin/users
    if ($method === 'GET' && $path === '/api/admin/users') {
        $classFilter = isset($_GET['class_name']) && is_string($_GET['class_name']) && trim($_GET['class_name']) !== ''
            ? trim($_GET['class_name'])
            : null;
        $params = [];
        $extra = '';
        if ($classFilter !== null) {
            $extra = 'AND u.class_name = ?';
            $params[] = $classFilter;
        }
        $stmt = $db->prepare("
            SELECT u.id, u.fullname, u.username, u.class_name,
                   u.student_code, u.first_name, u.last_name, u.father_name, u.mobile,
                   COALESCE(u.is_activated, 1) AS is_activated,
                   COALESCE(u.must_set_password, 0) AS must_set_password,
                   u.created_at,
                   COUNT(at.id) AS completed_count,
                   COALESCE(SUM(at.score), 0) AS total_score,
                   COALESCE(SUM(at.max_score), 0) AS total_max_score
            FROM users u
            LEFT JOIN attempts at ON at.user_id = u.id
            WHERE u.role = 'student' {$extra}
            GROUP BY u.id
            ORDER BY u.created_at DESC, u.id DESC
        ");
        $stmt->execute($params);
        $users = [];
        foreach ($stmt->fetchAll() as $r) {
            $ts = round((float)$r['total_score'], 2);
            $tm = round((float)$r['total_max_score'], 2);
            $users[] = [
                'id' => (int)$r['id'],
                'fullname' => (string)$r['fullname'],
                'username' => (string)$r['username'],
                'class_name' => $r['class_name'],
                'student_code' => $r['student_code'] ?: null,
                'first_name' => $r['first_name'] ?: null,
                'last_name' => $r['last_name'] ?: null,
                'father_name' => $r['father_name'] ?: null,
                'mobile' => $r['mobile'] ?: null,
                'is_activated' => (bool)$r['is_activated'],
                'must_set_password' => (bool)$r['must_set_password'],
                'created_at' => (string)$r['created_at'],
                'completed_count' => (int)$r['completed_count'],
                'total_score' => $ts,
                'total_max_score' => $tm,
                'percentage' => $tm > 0 ? round(($ts / $tm) * 100, 2) : 0.0,
            ];
        }
        send_json(['users' => $users]);
    }

    // PUT /api/admin/users/:id/class (admin only)
    if ($method === 'PUT' && preg_match('#^/api/admin/users/(\d+)/class$#', $path, $m)) {
        require_admin($user);
        $uid = (int)$m[1];
        $body = read_json_body();
        $className = (isset($body['class_name']) && is_string($body['class_name']) && trim($body['class_name']) !== '')
            ? trim($body['class_name'])
            : null;

        $s = $db->prepare("SELECT id, fullname FROM users WHERE id = ? AND role = 'student'");
        $s->execute([$uid]);
        $stu = $s->fetch();
        if (!$stu) send_json(['error' => 'دانش‌آموز مورد نظر یافت نشد.'], 404);

        if ($className !== null) ensure_class_exists($db, $className);
        $db->prepare('UPDATE users SET class_name = ? WHERE id = ?')->execute([$className, $uid]);
        send_json([
            'message' => $className ? "کلاس دانش‌آموز «{$stu['fullname']}» به «{$className}» تغییر یافت." : "کلاس دانش‌آموز «{$stu['fullname']}» حذف شد.",
            'user_id' => $uid,
            'class_name' => $className,
        ]);
    }

    // PUT /api/admin/users/:id/password (admin only)
    if ($method === 'PUT' && preg_match('#^/api/admin/users/(\d+)/password$#', $path, $m)) {
        require_admin($user);
        $uid = (int)$m[1];
        $body = read_json_body();
        $newPass = $body['password'] ?? '';
        if (!is_string($newPass) || strlen($newPass) < 4) {
            send_json(['error' => 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.'], 400);
        }
        $s = $db->prepare("SELECT id, fullname, username FROM users WHERE id = ? AND role = 'student'");
        $s->execute([$uid]);
        $stu = $s->fetch();
        if (!$stu) send_json(['error' => 'دانش‌آموز مورد نظر یافت نشد.'], 404);

        $hash = password_hash($newPass, PASSWORD_BCRYPT);
        $db->prepare('UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?')
           ->execute([$hash, $uid]);

        send_json([
            'message' => "رمز عبور جدید برای «{$stu['fullname']}» ({$stu['username']}) با موفقیت ثبت شد.",
            'user_id' => $uid,
            'username' => (string)$stu['username'],
        ]);
    }

    // ===== ACTIVITIES =====
    if ($method === 'GET' && $path === '/api/admin/activities') {
        $sql = "
            SELECT a.id, a.title, a.description, a.type, a.class_name, a.audio_url, a.game_template,
                   a.time_limit, a.is_active, a.max_score, a.created_by, a.created_at,
                   creator.fullname AS creator_name, creator.role AS creator_role,
                   (SELECT COUNT(*) FROM questions q WHERE q.activity_id = a.id) AS question_count,
                   COUNT(DISTINCT at.user_id) AS participant_count,
                   COUNT(at.id) AS attempt_count,
                   COALESCE(AVG(at.score), 0) AS avg_score
            FROM activities a
            LEFT JOIN users creator ON creator.id = a.created_by
            LEFT JOIN attempts at ON at.activity_id = a.id
            " . ($isTeacher ? 'WHERE a.created_by = ?' : '') . "
            GROUP BY a.id
            ORDER BY a.created_at DESC, a.id DESC
        ";
        $stmt = $db->prepare($sql);
        $stmt->execute($isTeacher ? [$user['id']] : []);
        $rows = $stmt->fetchAll();
        $cMap = get_activity_classes_map($db, array_map(fn($r) => (int)$r['id'], $rows));

        $acts = [];
        foreach ($rows as $r) {
            $aid = (int)$r['id'];
            $avgScore = round((float)$r['avg_score'], 2);
            $maxScore = (float)$r['max_score'];
            $pCount = (int)$r['participant_count'];
            $cNames = $cMap[$aid] ?? [];
            $acts[] = [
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
                'max_score' => $maxScore,
                'created_by' => $r['created_by'] ? (int)$r['created_by'] : null,
                'creator_name' => $r['creator_name'] ?: 'مدیر سامانه',
                'creator_role' => $r['creator_role'] ?: 'admin',
                'question_count' => (int)$r['question_count'],
                'participant_count' => $pCount,
                'attempt_count' => (int)$r['attempt_count'],
                'avg_score' => $pCount > 0 ? $avgScore : 0.0,
                'avg_percentage' => ($pCount > 0 && $maxScore > 0) ? round(($avgScore / $maxScore) * 100, 2) : 0.0,
                'created_at' => (string)$r['created_at'],
            ];
        }
        send_json(['activities' => $acts]);
    }

    // POST /api/admin/activities/import
    if ($method === 'POST' && $path === '/api/admin/activities/import') {
        $dryRun = (($_GET['dryRun'] ?? '') === 'true' || ($_GET['dryRun'] ?? '') === '1');
        $body = read_json_body();
        if (!empty($body['dryRun'])) $dryRun = true;

        $val = validate_import_payload($body);
        if (!$val['valid']) {
            send_json([
                'valid' => false,
                'error' => 'فایل یا متن JSON دارای خطای اعتبارسنجی است.',
                'errors' => $val['errors'],
            ], 400);
        }

        if ($dryRun) {
            send_json([
                'valid' => true,
                'dryRun' => true,
                'count' => count($val['activities']),
                'activities' => $val['activities'],
            ]);
        }

        $created = insert_validated_activities($db, $val['activities'], $user['id']);
        $cnt = count($created);
        send_json([
            'valid' => true,
            'message' => "{$cnt} فعالیت با موفقیت در سامانه ثبت شد.",
            'count' => $cnt,
            'activities' => $created,
        ], 201);
    }

    // POST /api/admin/activities
    if ($method === 'POST' && $path === '/api/admin/activities') {
        $body = read_json_body();
        $res = validate_single_activity($body);
        if (count($res['errors']) > 0) {
            send_json([
                'error' => 'اطلاعات فعالیت نامعتبر است.',
                'errors' => $res['errors'],
            ], 400);
        }
        $created = insert_validated_activities($db, [$res['normalized']], $user['id']);
        send_json([
            'message' => 'فعالیت با موفقیت ایجاد شد.',
            'activity' => $created[0],
        ], 201);
    }

    // POST /api/admin/activities/:id/test-grade
    if ($method === 'POST' && preg_match('#^/api/admin/activities/(\d+)/test-grade$#', $path, $m)) {
        $aid = (int)$m[1];
        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_json(['error' => 'فعالیت مورد نظر یافت نشد.'], 404);
        if ($isTeacher && (int)$activity['created_by'] !== $user['id']) {
            send_json(['error' => 'شما فقط مجاز به تست فعالیت‌های خودتان هستید.'], 403);
        }

        $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
        $qStmt->execute([$aid]);
        $body = read_json_body();
        $graded = grade_submission($activity, $qStmt->fetchAll(), $body['answers'] ?? []);

        send_json([
            'test_mode' => true,
            'score' => $graded['score'],
            'max_score' => $graded['max_score'],
            'percentage' => $graded['percentage'],
            'details' => $graded['details'],
        ]);
    }

    // GET / PUT / DELETE /api/admin/activities/:id
    if (preg_match('#^/api/admin/activities/(\d+)$#', $path, $m)) {
        $aid = (int)$m[1];
        $stmt = $db->prepare('SELECT * FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $activity = $stmt->fetch();
        if (!$activity) send_json(['error' => 'فعالیت یافت نشد.'], 404);
        if ($isTeacher && (int)$activity['created_by'] !== $user['id']) {
            send_json(['error' => 'شما فقط به فعالیت‌هایی که خودتان طراحی کرده‌اید دسترسی دارید.'], 403);
        }

        if ($method === 'GET') {
            $qStmt = $db->prepare('SELECT * FROM questions WHERE activity_id = ? ORDER BY order_index ASC, id ASC');
            $qStmt->execute([$aid]);
            $questions = [];
            foreach ($qStmt->fetchAll() as $q) {
                $opts = !empty($q['options_json']) ? json_decode((string)$q['options_json'], true) : null;
                $corr = json_decode((string)$q['correct_json'], true);
                $questions[] = [
                    'id' => (int)$q['id'],
                    'order_index' => (int)$q['order_index'],
                    'type' => infer_question_type((string)$activity['type'], $corr, $opts, $q['type'] ?? null),
                    'prompt' => (string)$q['prompt'],
                    'options' => $opts,
                    'correct' => $corr,
                    'score' => (float)$q['score'],
                ];
            }
            $cNames = get_activity_classes($db, $aid);
            send_json([
                'activity' => [
                    'id' => (int)$activity['id'],
                    'title' => (string)$activity['title'],
                    'description' => (string)($activity['description'] ?? ''),
                    'type' => (string)$activity['type'],
                    'class_name' => count($cNames) > 0 ? implode('، ', $cNames) : null,
                    'class_names' => $cNames,
                    'audio_url' => $activity['audio_url'] ?: null,
                    'game_template' => $activity['game_template'] ?: null,
                    'time_limit' => (int)$activity['time_limit'],
                    'is_active' => (bool)$activity['is_active'],
                    'max_score' => (float)$activity['max_score'],
                    'created_at' => (string)$activity['created_at'],
                ],
                'questions' => $questions,
            ]);
        }

        if ($method === 'PUT') {
            $body = read_json_body();
            $title = isset($body['title']) && is_string($body['title']) && trim($body['title']) !== '' ? trim($body['title']) : (string)$activity['title'];
            $desc = isset($body['description']) && is_string($body['description']) ? trim($body['description']) : (string)$activity['description'];
            $timeLimit = isset($body['time_limit']) && is_numeric($body['time_limit']) ? max(0, (int)$body['time_limit']) : (int)$activity['time_limit'];
            $isActive = array_key_exists('is_active', $body) ? ($body['is_active'] ? 1 : 0) : (int)$activity['is_active'];
            $audioUrl = array_key_exists('audio_url', $body)
                ? (is_string($body['audio_url']) && trim($body['audio_url']) !== '' ? trim($body['audio_url']) : null)
                : $activity['audio_url'];

            $gameTemplate = $activity['game_template'];
            if (array_key_exists('game_template', $body)) {
                $rawG = $body['game_template'];
                if ($rawG === null || $rawG === '') {
                    $gameTemplate = null;
                } else {
                    $g = get_game_by_id((string)$rawG);
                    if (!$g) send_json(['error' => "قالب بازی «{$rawG}» در پوشه games یافت نشد."], 400);
                    $gameTemplate = $g['id'];
                }
            }

            $db->prepare('UPDATE activities SET title = ?, description = ?, time_limit = ?, is_active = ?, audio_url = ?, game_template = ? WHERE id = ?')
               ->execute([$title, $desc, $timeLimit, $isActive, $audioUrl, $gameTemplate, $aid]);

            if (array_key_exists('class_names', $body) || array_key_exists('class_name', $body)) {
                $parsedC = normalize_target_classes($body['class_names'] ?? null, $body['class_name'] ?? null);
                if (!$parsedC['valid']) send_json(['error' => 'لیست کلاس‌های انتخاب‌شده نامعتبر است.'], 400);
                set_activity_classes($db, $aid, $parsedC['classes']);
            }

            $cNames = get_activity_classes($db, $aid);
            $updated = $db->query("SELECT * FROM activities WHERE id = {$aid}")->fetch();
            send_json([
                'message' => 'فعالیت با موفقیت ویرایش شد.',
                'activity' => [
                    'id' => (int)$updated['id'],
                    'title' => (string)$updated['title'],
                    'description' => (string)$updated['description'],
                    'type' => (string)$updated['type'],
                    'class_name' => count($cNames) > 0 ? implode('، ', $cNames) : null,
                    'class_names' => $cNames,
                    'audio_url' => $updated['audio_url'] ?: null,
                    'game_template' => $updated['game_template'] ?: null,
                    'time_limit' => (int)$updated['time_limit'],
                    'is_active' => (bool)$updated['is_active'],
                    'max_score' => (float)$updated['max_score'],
                ],
            ]);
        }

        if ($method === 'DELETE') {
            $db->prepare('DELETE FROM activities WHERE id = ?')->execute([$aid]);
            send_json(['message' => 'فعالیت با موفقیت حذف شد.', 'id' => $aid]);
        }
    }

    // POST /api/admin/upload-audio
    if ($method === 'POST' && $path === '/api/admin/upload-audio') {
        if (empty($_FILES['audio']) || $_FILES['audio']['error'] !== UPLOAD_ERR_OK) {
            send_json(['error' => 'هیچ فایل صوتی انتخاب نشده یا خطا در آپلود رخ داد.'], 400);
        }
        $file = $_FILES['audio'];
        if ($file['size'] > 50 * 1024 * 1024) {
            send_json(['error' => 'حجم فایل صوتی نباید بیشتر از ۵۰ مگابایت باشد.'], 413);
        }
        $ext = strtolower(pathinfo((string)$file['name'], PATHINFO_EXTENSION));
        $allowed = ['mp3', 'wav', 'ogg', 'm4a', 'webm', 'aac'];
        if (!in_array($ext, $allowed, true)) {
            send_json(['error' => 'فرمت فایل صوتی مجاز نیست. فرمت‌های مجاز: mp3, wav, ogg, m4a, webm, aac'], 400);
        }
        $destName = 'audio-' . time() . '-' . bin2hex(random_bytes(5)) . '.' . $ext;
        $destPath = farno_uploads_dir() . DIRECTORY_SEPARATOR . $destName;
        if (!@move_uploaded_file($file['tmp_name'], $destPath) && !@rename($file['tmp_name'], $destPath)) {
            send_json(['error' => 'ذخیره فایل صوتی روی سرور با خطا مواجه شد.'], 500);
        }
        send_json([
            'message' => 'فایل صوتی با موفقیت آپلود شد.',
            'audio_url' => '/uploads/' . $destName,
            'filename' => $destName,
            'size' => (int)$file['size'],
        ], 201);
    }

    // GET /api/admin/attempts/:activityId
    if ($method === 'GET' && preg_match('#^/api/admin/attempts/(\d+)$#', $path, $m)) {
        $aid = (int)$m[1];
        $stmt = $db->prepare('SELECT id, title, type, class_name, max_score, created_by FROM activities WHERE id = ?');
        $stmt->execute([$aid]);
        $act = $stmt->fetch();
        if (!$act) send_json(['error' => 'فعالیت یافت نشد.'], 404);
        if ($isTeacher && (int)$act['created_by'] !== $user['id']) {
            send_json(['error' => 'شما فقط مجاز به مشاهده پاسخ‌نامه‌های فعالیت‌های خودتان هستید.'], 403);
        }

        $aStmt = $db->prepare("
            SELECT at.id, at.user_id, at.score, at.max_score, at.submitted_at,
                   u.fullname, u.username, u.class_name
            FROM attempts at
            JOIN users u ON u.id = at.user_id
            WHERE at.activity_id = ?
            ORDER BY at.score DESC, at.submitted_at ASC
        ");
        $aStmt->execute([$aid]);
        $attempts = [];
        foreach ($aStmt->fetchAll() as $r) {
            $sc = round((float)$r['score'], 2);
            $ms = round((float)$r['max_score'], 2);
            $attempts[] = [
                'attempt_id' => (int)$r['id'],
                'user_id' => (int)$r['user_id'],
                'fullname' => (string)$r['fullname'],
                'username' => (string)$r['username'],
                'class_name' => $r['class_name'],
                'score' => $sc,
                'max_score' => $ms,
                'percentage' => $ms > 0 ? round(($sc / $ms) * 100, 2) : 0.0,
                'submitted_at' => (string)$r['submitted_at'],
            ];
        }
        send_json([
            'activity' => [
                'id' => (int)$act['id'],
                'title' => (string)$act['title'],
                'type' => (string)$act['type'],
                'class_name' => $act['class_name'],
                'max_score' => (float)$act['max_score'],
            ],
            'attempts' => $attempts,
        ]);
    }

    // ===== CLASSES & CLASS INVITES =====
    if ($method === 'GET' && $path === '/api/admin/classes') {
        sync_classes_table($db);
        $rows = $db->query("
            SELECT c.id, c.name, c.invite_token, c.invite_code, COALESCE(c.invite_active, 1) AS invite_active,
                   (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name) AS student_count,
                   (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_name = c.name AND COALESCE(u.is_activated, 1) = 1 AND COALESCE(u.must_set_password, 0) = 0) AS activated_count,
                   (SELECT COUNT(DISTINCT ac.activity_id) FROM activity_classes ac WHERE ac.class_name = c.name) AS activity_count,
                   (SELECT COUNT(*) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS attempt_count,
                   (SELECT COALESCE(SUM(at.score), 0) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS total_score,
                   (SELECT COALESCE(SUM(at.max_score), 0) FROM attempts at JOIN users u ON u.id = at.user_id WHERE u.role = 'student' AND u.class_name = c.name) AS total_max_score
            FROM classes c
            ORDER BY c.name COLLATE NOCASE
        ")->fetchAll();

        $classes = [];
        foreach ($rows as $r) {
            $tm = (float)$r['total_max_score'];
            $ts = (float)$r['total_score'];
            $classes[] = [
                'id' => (int)$r['id'],
                'name' => (string)$r['name'],
                'invite_token' => (string)$r['invite_token'],
                'invite_code' => (string)$r['invite_code'],
                'invite_active' => (bool)$r['invite_active'],
                'student_count' => (int)$r['student_count'],
                'activated_count' => (int)$r['activated_count'],
                'activity_count' => (int)$r['activity_count'],
                'attempt_count' => (int)$r['attempt_count'],
                'avg_percentage' => $tm > 0 ? round(($ts / $tm) * 100, 2) : 0.0,
            ];
        }
        send_json(['classes' => $classes]);
    }

    // GET /api/admin/classes/:id/students
    if ($method === 'GET' && preg_match('#^/api/admin/classes/(\d+)/students$#', $path, $m)) {
        $cid = (int)$m[1];
        ensure_class_invites($db);
        $s = $db->prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?');
        $s->execute([$cid]);
        $cls = $s->fetch();
        if (!$cls) send_json(['error' => 'کلاس مورد نظر یافت نشد.'], 404);

        $st = $db->prepare("
            SELECT u.id, u.fullname, u.username, u.class_name,
                   u.student_code, u.first_name, u.last_name, u.father_name, u.mobile,
                   COALESCE(u.is_activated, 1) AS is_activated,
                   COALESCE(u.must_set_password, 0) AS must_set_password,
                   u.created_at,
                   COUNT(at.id) AS completed_count,
                   COALESCE(SUM(at.score), 0) AS total_score,
                   COALESCE(SUM(at.max_score), 0) AS total_max_score
            FROM users u
            LEFT JOIN attempts at ON at.user_id = u.id
            WHERE u.role = 'student' AND u.class_name = ?
            GROUP BY u.id
            ORDER BY total_score DESC, u.fullname COLLATE NOCASE ASC
        ");
        $st->execute([$cls['name']]);
        $students = [];
        foreach ($st->fetchAll() as $r) {
            $ts = round((float)$r['total_score'], 2);
            $tm = round((float)$r['total_max_score'], 2);
            $students[] = [
                'id' => (int)$r['id'],
                'fullname' => (string)$r['fullname'],
                'username' => (string)$r['username'],
                'class_name' => $r['class_name'],
                'student_code' => $r['student_code'] ?: null,
                'first_name' => $r['first_name'] ?: null,
                'last_name' => $r['last_name'] ?: null,
                'father_name' => $r['father_name'] ?: null,
                'mobile' => $r['mobile'] ?: null,
                'is_activated' => (bool)$r['is_activated'],
                'must_set_password' => (bool)$r['must_set_password'],
                'created_at' => (string)$r['created_at'],
                'completed_count' => (int)$r['completed_count'],
                'total_score' => $ts,
                'total_max_score' => $tm,
                'percentage' => $tm > 0 ? round(($ts / $tm) * 100, 2) : 0.0,
            ];
        }
        send_json([
            'class' => [
                'id' => (int)$cls['id'],
                'name' => (string)$cls['name'],
                'invite_token' => (string)$cls['invite_token'],
                'invite_code' => (string)$cls['invite_code'],
                'invite_active' => (bool)$cls['invite_active'],
            ],
            'students' => $students,
        ]);
    }

    // POST /api/admin/classes (admin only)
    if ($method === 'POST' && $path === '/api/admin/classes') {
        require_admin($user);
        $body = read_json_body();
        $name = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
        if ($name === '') send_json(['error' => 'نام کلاس الزامی است.'], 400);

        $chk = $db->prepare('SELECT id FROM classes WHERE name = ?');
        $chk->execute([$name]);
        if ($chk->fetch()) send_json(['error' => "کلاس «{$name}» قبلاً ثبت شده است."], 409);

        $tok = generate_invite_token();
        $code = generate_invite_code();
        $db->prepare('INSERT INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
           ->execute([$name, $tok, $code]);
        $cid = (int)$db->lastInsertId();
        send_json([
            'message' => "کلاس «{$name}» با موفقیت ایجاد شد.",
            'class' => ['id' => $cid, 'name' => $name, 'invite_token' => $tok, 'invite_code' => $code, 'invite_active' => true],
            'classes' => get_all_classes($db),
        ], 201);
    }

    // PUT /api/admin/classes/:id/invite (admin only)
    if ($method === 'PUT' && preg_match('#^/api/admin/classes/(\d+)/invite$#', $path, $m)) {
        require_admin($user);
        $cid = (int)$m[1];
        ensure_class_invites($db);
        $s = $db->prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE id = ?');
        $s->execute([$cid]);
        $cls = $s->fetch();
        if (!$cls) send_json(['error' => 'کلاس مورد نظر یافت نشد.'], 404);

        $body = read_json_body();
        $nextActive = array_key_exists('invite_active', $body) ? ($body['invite_active'] ? 1 : 0) : (int)$cls['invite_active'];
        $nextCode = (string)$cls['invite_code'];
        if (isset($body['invite_code']) && is_string($body['invite_code']) && trim($body['invite_code']) !== '') {
            $cleaned = normalize_invite_code($body['invite_code']);
            if (strlen($cleaned) < 4 || strlen($cleaned) > 16) {
                send_json(['error' => 'کد دعوت باید بین ۴ تا ۱۶ کاراکتر باشد.'], 400);
            }
            $nextCode = $cleaned;
        }
        $db->prepare('UPDATE classes SET invite_active = ?, invite_code = ? WHERE id = ?')->execute([$nextActive, $nextCode, $cid]);
        send_json([
            'message' => $nextActive ? "دعوت‌نامه کلاس «{$cls['name']}» فعال شد." : "دعوت‌نامه کلاس «{$cls['name']}» غیرفعال شد.",
            'class' => [
                'id' => (int)$cls['id'],
                'name' => (string)$cls['name'],
                'invite_token' => (string)$cls['invite_token'],
                'invite_code' => $nextCode,
                'invite_active' => (bool)$nextActive,
            ],
        ]);
    }

    // POST /api/admin/classes/:id/invite/regenerate (admin only)
    if ($method === 'POST' && preg_match('#^/api/admin/classes/(\d+)/invite/regenerate$#', $path, $m)) {
        require_admin($user);
        $cid = (int)$m[1];
        $s = $db->prepare('SELECT id, name FROM classes WHERE id = ?');
        $s->execute([$cid]);
        $cls = $s->fetch();
        if (!$cls) send_json(['error' => 'کلاس مورد نظر یافت نشد.'], 404);

        $tok = generate_invite_token();
        $code = generate_invite_code();
        $db->prepare('UPDATE classes SET invite_token = ?, invite_code = ?, invite_active = 1 WHERE id = ?')
           ->execute([$tok, $code, $cid]);
        send_json([
            'message' => "لینک و کد دعوت جدید برای کلاس «{$cls['name']}» ساخته شد.",
            'class' => ['id' => (int)$cls['id'], 'name' => (string)$cls['name'], 'invite_token' => $tok, 'invite_code' => $code, 'invite_active' => true],
        ]);
    }

    // PUT / DELETE /api/admin/classes/:id (admin only)
    if (preg_match('#^/api/admin/classes/(\d+)$#', $path, $m)) {
        require_admin($user);
        $cid = (int)$m[1];
        $s = $db->prepare('SELECT id, name FROM classes WHERE id = ?');
        $s->execute([$cid]);
        $existing = $s->fetch();
        if (!$existing) send_json(['error' => 'کلاس مورد نظر یافت نشد.'], 404);

        if ($method === 'PUT') {
            $body = read_json_body();
            $newName = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
            if ($newName === '') send_json(['error' => 'نام جدید کلاس الزامی است.'], 400);
            if ($existing['name'] === $newName) {
                send_json(['message' => 'نام کلاس تغییری نکرد.', 'class' => $existing, 'classes' => get_all_classes($db)]);
            }
            $dup = $db->prepare('SELECT id FROM classes WHERE name = ? AND id != ?');
            $dup->execute([$newName, $cid]);
            if ($dup->fetch()) send_json(['error' => "کلاسی با نام «{$newName}» از قبل وجود دارد."], 409);

            $db->beginTransaction();
            try {
                $db->prepare('UPDATE classes SET name = ? WHERE id = ?')->execute([$newName, $cid]);
                $uStmt = $db->prepare("UPDATE users SET class_name = ? WHERE role = 'student' AND class_name = ?");
                $uStmt->execute([$newName, $existing['name']]);
                $uCount = $uStmt->rowCount();

                $aStmt = $db->prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?');
                $aStmt->execute([$existing['name']]);
                $affectedActs = array_column($aStmt->fetchAll(), 'activity_id');

                $db->prepare('UPDATE activity_classes SET class_name = ? WHERE class_name = ?')->execute([$newName, $existing['name']]);
                foreach ($affectedActs as $aid) sync_activity_class_summary($db, (int)$aid);
                $db->commit();
            } catch (Throwable $e) {
                if ($db->inTransaction()) $db->rollBack();
                throw $e;
            }
            send_json([
                'message' => "نام کلاس به «{$newName}» تغییر یافت.",
                'class' => ['id' => $cid, 'name' => $newName],
                'updated_students' => $uCount,
                'updated_activities' => count($affectedActs),
                'classes' => get_all_classes($db),
            ]);
        }

        if ($method === 'DELETE') {
            $db->beginTransaction();
            try {
                $uStmt = $db->prepare("UPDATE users SET class_name = NULL WHERE role = 'student' AND class_name = ?");
                $uStmt->execute([$existing['name']]);
                $uCount = $uStmt->rowCount();

                $aStmt = $db->prepare('SELECT activity_id FROM activity_classes WHERE class_name = ?');
                $aStmt->execute([$existing['name']]);
                $affectedActs = array_column($aStmt->fetchAll(), 'activity_id');

                $db->prepare('DELETE FROM activity_classes WHERE class_name = ?')->execute([$existing['name']]);
                foreach ($affectedActs as $aid) sync_activity_class_summary($db, (int)$aid);
                $db->prepare('DELETE FROM classes WHERE id = ?')->execute([$cid]);
                $db->commit();
            } catch (Throwable $e) {
                if ($db->inTransaction()) $db->rollBack();
                throw $e;
            }
            send_json([
                'message' => "کلاس «{$existing['name']}» حذف شد.",
                'id' => $cid,
                'affected_students' => $uCount,
                'affected_activities' => count($affectedActs),
                'classes' => get_all_classes($db),
            ]);
        }
    }

    // ===== TEACHERS (ADMIN ONLY) =====
    if ($method === 'GET' && $path === '/api/admin/teachers') {
        require_admin($user);
        $rows = $db->query("
            SELECT u.id, u.fullname, u.username, u.created_at, COUNT(a.id) AS activity_count
            FROM users u
            LEFT JOIN activities a ON a.created_by = u.id
            WHERE u.role = 'teacher'
            GROUP BY u.id
            ORDER BY u.created_at DESC, u.id DESC
        ")->fetchAll();
        $teachers = array_map(fn($r) => [
            'id' => (int)$r['id'],
            'fullname' => (string)$r['fullname'],
            'username' => (string)$r['username'],
            'created_at' => (string)$r['created_at'],
            'activity_count' => (int)$r['activity_count'],
        ], $rows);
        send_json(['teachers' => $teachers]);
    }

    if ($method === 'POST' && $path === '/api/admin/teachers') {
        require_admin($user);
        $body = read_json_body();
        $fullname = isset($body['fullname']) && is_string($body['fullname']) ? trim($body['fullname']) : '';
        $username = normalize_username($body['username'] ?? '');
        $password = $body['password'] ?? '';

        if (utf8_len($fullname) < 2) send_json(['error' => 'نام و نام خانوادگی دبیر باید حداقل ۲ کاراکتر باشد.'], 400);
        if (utf8_len($username) < 2 || utf8_len($username) > 40 || !preg_match('/^[\p{L}\p{N}._\-\s\x{200C}]+$/u', $username)) {
            send_json(['error' => 'نام کاربری باید ۲ تا ۴۰ کاراکتر و شامل حروف فارسی یا انگلیسی، عدد یا . _ - باشد.'], 400);
        }
        if (!is_string($password) || strlen($password) < 4) send_json(['error' => 'رمز عبور دبیر باید حداقل ۴ کاراکتر باشد.'], 400);

        $dup = $db->prepare('SELECT id FROM users WHERE LOWER(username) = ?');
        $dup->execute([$username]);
        if ($dup->fetch()) send_json(['error' => 'این نام کاربری قبلاً در سامانه ثبت شده است.'], 409);

        $hash = password_hash($password, PASSWORD_BCRYPT);
        $db->prepare("INSERT INTO users (fullname, username, password_hash, role, class_name, is_activated, must_set_password) VALUES (?, ?, ?, 'teacher', NULL, 1, 0)")
           ->execute([$fullname, $username, $hash]);
        $tid = (int)$db->lastInsertId();
        $t = $db->query("SELECT id, fullname, username, role, created_at FROM users WHERE id = {$tid}")->fetch();
        send_json([
            'message' => "حساب دبیر «{$t['fullname']}» با موفقیت ایجاد شد.",
            'teacher' => [
                'id' => (int)$t['id'],
                'fullname' => (string)$t['fullname'],
                'username' => (string)$t['username'],
                'role' => 'teacher',
                'created_at' => (string)$t['created_at'],
                'activity_count' => 0,
            ],
        ], 201);
    }

    if ($method === 'PUT' && preg_match('#^/api/admin/teachers/(\d+)/password$#', $path, $m)) {
        require_admin($user);
        $tid = (int)$m[1];
        $body = read_json_body();
        $newPass = $body['password'] ?? '';
        if (!is_string($newPass) || strlen($newPass) < 4) send_json(['error' => 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.'], 400);
        $s = $db->prepare("SELECT id, fullname, username FROM users WHERE id = ? AND role = 'teacher'");
        $s->execute([$tid]);
        $t = $s->fetch();
        if (!$t) send_json(['error' => 'دبیر مورد نظر یافت نشد.'], 404);
        $db->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($newPass, PASSWORD_BCRYPT), $tid]);
        send_json(['message' => "رمز عبور جدید برای دبیر «{$t['fullname']}» ثبت شد.", 'teacher_id' => $tid]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/teachers/(\d+)$#', $path, $m)) {
        require_admin($user);
        $tid = (int)$m[1];
        $s = $db->prepare("SELECT id, fullname FROM users WHERE id = ? AND role = 'teacher'");
        $s->execute([$tid]);
        $t = $s->fetch();
        if (!$t) send_json(['error' => 'دبیر مورد نظر یافت نشد.'], 404);
        $db->prepare('DELETE FROM users WHERE id = ?')->execute([$tid]);
        send_json(['message' => "حساب دبیر «{$t['fullname']}» حذف شد.", 'id' => $tid]);
    }

    // ===== EXCEL STUDENT TEMPLATE & IMPORT (ADMIN ONLY) =====
    if ($method === 'GET' && $path === '/api/admin/students/template') {
        require_admin($user);
        $xlsx = generate_students_template_xlsx(get_all_classes($db));
        http_response_code(200);
        header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        header('Content-Disposition: attachment; filename="farno-students-template.xlsx"');
        header('Content-Length: ' . strlen($xlsx));
        echo $xlsx;
        exit;
    }

    if ($method === 'POST' && $path === '/api/admin/students/import') {
        require_admin($user);
        if (empty($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            send_json(['error' => 'لطفاً یک فایل اکسل (.xlsx یا .csv) انتخاب کنید.'], 400);
        }
        $file = $_FILES['file'];
        if ($file['size'] > 10 * 1024 * 1024) {
            send_json(['error' => 'حجم فایل اکسل نباید بیشتر از ۱۰ مگابایت باشد.'], 413);
        }
        $binary = (string)file_get_contents($file['tmp_name']);
        $dryRun = (($_GET['dryRun'] ?? '') === 'true' || ($_GET['dryRun'] ?? '') === '1' || (($_POST['dryRun'] ?? '') === 'true'));
        $updateExisting = !isset($_POST['update_existing']) || $_POST['update_existing'] === 'true' || $_POST['update_existing'] === '1';

        $parsed = parse_and_validate_students_excel($binary, (string)$file['name'], $db);
        if (!$parsed['valid']) {
            send_json([
                'valid' => false,
                'error' => 'فایل اکسل دارای خطاهای ساختاری یا داده‌ای است.',
                'errors' => $parsed['errors'],
            ], 400);
        }
        if ($dryRun) {
            send_json([
                'valid' => true,
                'dryRun' => true,
                'summary' => $parsed['summary'],
                'students' => $parsed['students'],
            ]);
        }

        $res = import_validated_students($db, $parsed['students'], $updateExisting);
        $parts = [];
        if ($res['created_count'] > 0) $parts[] = "{$res['created_count']} دانش‌آموز جدید ثبت شد";
        if ($res['updated_count'] > 0) $parts[] = "{$res['updated_count']} دانش‌آموز به‌روزرسانی شد";
        if ($res['skipped_count'] > 0) $parts[] = "{$res['skipped_count']} ردیف تکراری رد شد";

        send_json(array_merge([
            'valid' => true,
            'message' => count($parts) > 0 ? implode('، ', $parts) . '.' : 'عملیات انجام شد.',
        ], $res), 201);
    }

    return false;
}
