<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';

function serialize_user(array $row): array {
    return [
        'id' => (int)$row['id'],
        'fullname' => (string)$row['fullname'],
        'username' => (string)$row['username'],
        'role' => (string)$row['role'],
        'class_name' => $row['class_name'] !== null ? (string)$row['class_name'] : null,
        'student_code' => !empty($row['student_code']) ? (string)$row['student_code'] : null,
        'father_name' => !empty($row['father_name']) ? (string)$row['father_name'] : null,
        'mobile' => !empty($row['mobile']) ? (string)$row['mobile'] : null,
        'is_activated' => isset($row['is_activated']) ? (bool)$row['is_activated'] : true,
        'must_set_password' => !empty($row['must_set_password']),
        'created_at' => (string)($row['created_at'] ?? ''),
    ];
}

function sign_user_token(array $user): string {
    return jwt_encode([
        'id' => (int)$user['id'],
        'username' => (string)$user['username'],
        'role' => (string)$user['role'],
    ], farno_jwt_secret(), 30 * 86400);
}

function authenticate_user(bool $allowQuery = false): array {
    $token = get_bearer_token($allowQuery);
    if (!$token) {
        send_json(['error' => 'احراز هویت انجام نشده است. لطفاً وارد شوید.'], 401);
    }
    $payload = jwt_decode($token, farno_jwt_secret());
    if (!$payload || empty($payload['id'])) {
        send_json(['error' => 'نشست شما منقضی شده یا نامعتبر است. لطفاً دوباره وارد شوید.'], 401);
    }

    $db = get_db();
    $stmt = $db->prepare("
        SELECT id, fullname, username, role, class_name, student_code, father_name, mobile,
               COALESCE(is_activated, 1) AS is_activated,
               COALESCE(must_set_password, 0) AS must_set_password,
               created_at
        FROM users WHERE id = ?
    ");
    $stmt->execute([(int)$payload['id']]);
    $row = $stmt->fetch();
    if (!$row) {
        send_json(['error' => 'کاربر یافت نشد. لطفاً دوباره وارد شوید.'], 401);
    }
    return serialize_user($row);
}

function require_admin(array $user): void {
    if (($user['role'] ?? '') !== 'admin') {
        send_json(['error' => 'دسترسی فقط برای مدیر کل سامانه مجاز است.'], 403);
    }
}

function require_staff(array $user): void {
    $role = $user['role'] ?? '';
    if ($role !== 'admin' && $role !== 'teacher') {
        send_json(['error' => 'دسترسی فقط برای مدیر و دبیران سامانه مجاز است.'], 403);
    }
}

function require_student(array $user): void {
    if (($user['role'] ?? '') !== 'student') {
        send_json(['error' => 'این بخش فقط برای دانش‌آموزان قابل دسترس است.'], 403);
    }
}
