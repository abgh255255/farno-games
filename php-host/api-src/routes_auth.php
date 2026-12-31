<?php
declare(strict_types=1);

require_once __DIR__ . '/auth.php';

function handle_auth_routes(string $method, string $path): bool {
    // POST /api/register — disabled (Mode A: Excel + Class Invite)
    if ($method === 'POST' && $path === '/api/register') {
        send_json([
            'error' => 'ثبت‌نام آزاد دانش‌آموزان غیرفعال است. لطفاً با لینک و کد دعوت کلاس خود وارد سامانه شوید.',
        ], 403);
    }

    // GET /api/invite/:token
    if ($method === 'GET' && preg_match('#^/api/invite/([^/]+)$#', $path, $m)) {
        $token = ascii_lower(trim(rawurldecode($m[1])));
        if ($token === '') {
            send_json(['error' => 'لینک دعوت نامعتبر است.'], 400);
        }
        $db = get_db();
        ensure_class_invites($db);
        $stmt = $db->prepare('SELECT id, name, invite_token, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?');
        $stmt->execute([$token]);
        $cls = $stmt->fetch();
        if (!$cls) {
            send_json(['error' => 'لینک دعوت یافت نشد یا منقضی شده است.'], 404);
        }
        send_json([
            'class_name' => (string)$cls['name'],
            'invite_token' => (string)$cls['invite_token'],
            'invite_active' => (bool)$cls['invite_active'],
        ]);
    }

    // POST /api/invite/join
    if ($method === 'POST' && $path === '/api/invite/join') {
        $body = read_json_body();
        $cleanCode = normalize_invite_code($body['invite_code'] ?? '');
        $cleanStu = preg_replace('/\s+/u', '', normalize_username($body['student_code'] ?? '')) ?? '';
        $cleanTok = isset($body['invite_token']) && is_string($body['invite_token'])
            ? ascii_lower(trim($body['invite_token']))
            : '';

        if ($cleanCode === '') send_json(['error' => 'وارد کردن کد دعوت کلاس الزامی است.'], 400);
        if ($cleanStu === '') send_json(['error' => 'وارد کردن کد دانش‌آموزی الزامی است.'], 400);

        $db = get_db();
        ensure_class_invites($db);

        if ($cleanTok !== '') {
            $stmt = $db->prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE LOWER(invite_token) = ?');
            $stmt->execute([$cleanTok]);
            $targetClass = $stmt->fetch();
            if (!$targetClass) {
                send_json(['error' => 'لینک دعوت نامعتبر است یا تغییر کرده است.'], 404);
            }
            if (!(bool)$targetClass['invite_active']) {
                send_json(['error' => "دعوت‌نامه کلاس «{$targetClass['name']}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید."], 403);
            }
            if (normalize_invite_code((string)$targetClass['invite_code']) !== $cleanCode) {
                send_json(['error' => 'کد دعوت واردشده برای این کلاس نادرست است.'], 400);
            }
        } else {
            $stmt = $db->prepare('SELECT id, name, invite_token, invite_code, COALESCE(invite_active, 1) AS invite_active FROM classes WHERE UPPER(invite_code) = ?');
            $stmt->execute([$cleanCode]);
            $targetClass = $stmt->fetch();
            if (!$targetClass) {
                send_json(['error' => 'کد دعوت کلاس نادرست است.'], 400);
            }
            if (!(bool)$targetClass['invite_active']) {
                send_json(['error' => "دعوت‌نامه کلاس «{$targetClass['name']}» در حال حاضر غیرفعال است. لطفاً با مدیر مدرسه تماس بگیرید."], 403);
            }
        }

        $stuStmt = $db->prepare("
            SELECT * FROM users
            WHERE role = 'student'
              AND (LOWER(username) = ? OR LOWER(COALESCE(student_code, '')) = ?)
            LIMIT 1
        ");
        $stuStmt->execute([$cleanStu, $cleanStu]);
        $studentRow = $stuStmt->fetch();

        if (!$studentRow) {
            send_json(['error' => 'کد دانش‌آموزی شما در لیست رسمی مدرسه یافت نشد. لطفاً کد را بررسی کنید یا به مدیر مدرسه اطلاع دهید.'], 404);
        }

        if (trim((string)($studentRow['class_name'] ?? '')) !== (string)$targetClass['name']) {
            send_json(['error' => "کد دانش‌آموزی شما متعلق به کلاس «{$targetClass['name']}» نیست. لطفاً از لینک و کد دعوت کلاس خودتان استفاده کنید."], 403);
        }

        $alreadyActivated = !empty($studentRow['is_activated']);
        $stillNeedsPass = !empty($studentRow['must_set_password']);
        if ($alreadyActivated && !$stillNeedsPass) {
            send_json(['error' => 'حساب کاربری شما قبلاً فعال شده و دارای رمز عبور شخصی است. لطفاً از صفحه ورود با کد دانش‌آموزی و رمز عبور خود وارد شوید.'], 409);
        }

        $db->prepare('UPDATE users SET is_activated = 1, must_set_password = 1 WHERE id = ?')
           ->execute([(int)$studentRow['id']]);

        $fresh = $db->prepare('SELECT * FROM users WHERE id = ?');
        $fresh->execute([(int)$studentRow['id']]);
        $user = serialize_user($fresh->fetch());
        $jwt = sign_user_token($user);

        send_json([
            'token' => $jwt,
            'user' => $user,
            'message' => "با موفقیت به کلاس «{$targetClass['name']}» ملحق شدید! لطفاً اکنون در بخش پروفایل رمز عبور شخصی خود را انتخاب کنید.",
        ]);
    }

    // POST /api/login
    if ($method === 'POST' && $path === '/api/login') {
        $body = read_json_body();
        $username = $body['username'] ?? '';
        $password = $body['password'] ?? '';
        if (!is_string($username) || trim($username) === '' || !is_string($password) || $password === '') {
            send_json(['error' => 'نام کاربری و رمز عبور الزامی هستند.'], 400);
        }

        $db = get_db();
        $cleanLogin = normalize_username($username);
        $stmt = $db->prepare("
            SELECT * FROM users
            WHERE LOWER(username) = ?
               OR (role = 'student' AND LOWER(COALESCE(student_code, '')) = ?)
            LIMIT 1
        ");
        $stmt->execute([$cleanLogin, $cleanLogin]);
        $row = $stmt->fetch();

        if (!$row) {
            send_json(['error' => 'نام کاربری یا رمز عبور نادرست است.'], 401);
        }

        if ($row['role'] === 'student' && (empty($row['is_activated']) || !empty($row['must_set_password']))) {
            send_json([
                'error' => 'حساب کاربری شما هنوز فعال نشده یا رمز عبور شخصی ندارد. لطفاً ابتدا از طریق لینک و کد دعوت کلاس خود وارد شده و در بخش پروفایل رمز عبور انتخاب کنید.',
            ], 403);
        }

        if (!password_verify($password, (string)$row['password_hash'])) {
            send_json(['error' => 'نام کاربری یا رمز عبور نادرست است.'], 401);
        }

        $user = serialize_user($row);
        $jwt = sign_user_token($user);
        send_json(['token' => $jwt, 'user' => $user]);
    }

    // GET /api/me
    if ($method === 'GET' && $path === '/api/me') {
        $user = authenticate_user();
        send_json(['user' => $user]);
    }

    // PUT /api/me/password
    if ($method === 'PUT' && $path === '/api/me/password') {
        $user = authenticate_user();
        $body = read_json_body();
        $currPass = $body['current_password'] ?? '';
        $newPass = $body['new_password'] ?? '';

        if (!is_string($newPass) || strlen($newPass) < 4) {
            send_json(['error' => 'رمز عبور جدید باید حداقل ۴ کاراکتر باشد.'], 400);
        }

        $db = get_db();
        $stmt = $db->prepare('SELECT id, password_hash, COALESCE(must_set_password, 0) AS must_set_password FROM users WHERE id = ?');
        $stmt->execute([$user['id']]);
        $row = $stmt->fetch();
        if (!$row) send_json(['error' => 'کاربر یافت نشد.'], 404);

        $isFirstSetup = (bool)$row['must_set_password'];
        if (!$isFirstSetup) {
            if (!is_string($currPass) || $currPass === '') {
                send_json(['error' => 'وارد کردن رمز عبور فعلی الزامی است.'], 400);
            }
            if (!password_verify($currPass, (string)$row['password_hash'])) {
                send_json(['error' => 'رمز عبور فعلی نادرست است.'], 401);
            }
        }

        $nextHash = password_hash($newPass, PASSWORD_BCRYPT);
        $db->prepare('UPDATE users SET password_hash = ?, is_activated = 1, must_set_password = 0 WHERE id = ?')
           ->execute([$nextHash, $user['id']]);

        $fresh = $db->prepare('SELECT * FROM users WHERE id = ?');
        $fresh->execute([$user['id']]);
        $updatedUser = serialize_user($fresh->fetch());

        send_json([
            'message' => $isFirstSetup
                ? 'رمز عبور شخصی شما با موفقیت ثبت شد! اکنون می‌توانید از تمام امکانات سامانه استفاده کنید.'
                : 'رمز عبور شما با موفقیت تغییر یافت.',
            'user' => $updatedUser,
        ]);
    }

    return false;
}
