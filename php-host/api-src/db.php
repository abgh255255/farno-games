<?php
declare(strict_types=1);

require_once __DIR__ . '/helpers.php';

const DEFAULT_CLASSES = [
    'هفتم ۱', 'هفتم ۲', 'هفتم ۳',
    'هشتم ۱', 'هشتم ۲', 'هشتم ۳',
    'نهم ۱', 'نهم ۲', 'نهم ۳',
];

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generate_invite_token(): string {
    return bin2hex(random_bytes(6));
}

function generate_invite_code(int $length = 6): string {
    $alpha = INVITE_CODE_ALPHABET;
    $max = strlen($alpha) - 1;
    $out = '';
    for ($i = 0; $i < $length; $i++) {
        $out .= $alpha[random_int(0, $max)];
    }
    return $out;
}

function get_db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $envPath = getenv('FARNO_DB_PATH');
    $dbPath = ($envPath !== false && $envPath !== '')
        ? $envPath
        : farno_data_dir() . DIRECTORY_SEPARATOR . 'farno.db';

    if ($dbPath !== ':memory:') {
        $dir = dirname($dbPath);
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
    }

    $pdo = new PDO('sqlite:' . $dbPath, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA foreign_keys = ON;');
    if ($dbPath !== ':memory:') {
        $pdo->exec('PRAGMA journal_mode = WAL;');
    }

    init_schema($pdo);
    return $pdo;
}

function init_schema(PDO $db): void {
    $db->exec("
        CREATE TABLE IF NOT EXISTS classes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            invite_token TEXT UNIQUE,
            invite_code TEXT,
            invite_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fullname TEXT NOT NULL,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'teacher', 'student')),
            class_name TEXT,
            student_code TEXT,
            first_name TEXT,
            last_name TEXT,
            father_name TEXT,
            mobile TEXT,
            is_activated INTEGER NOT NULL DEFAULT 1,
            must_set_password INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS activities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            type TEXT NOT NULL DEFAULT 'mixed' CHECK(type IN ('mixed', 'tf', 'mcq4', 'multi', 'short', 'audio')),
            class_name TEXT,
            audio_url TEXT,
            game_template TEXT,
            time_limit INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            max_score REAL NOT NULL DEFAULT 0,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS questions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
            order_index INTEGER NOT NULL,
            type TEXT,
            prompt TEXT NOT NULL,
            options_json TEXT,
            correct_json TEXT NOT NULL,
            score REAL NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
            answers_json TEXT NOT NULL,
            score REAL NOT NULL,
            max_score REAL NOT NULL,
            submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS activity_classes (
            activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
            class_name TEXT NOT NULL,
            PRIMARY KEY (activity_id, class_name)
        );

        CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
        CREATE INDEX IF NOT EXISTS idx_activities_active_class ON activities(is_active, class_name);
        CREATE INDEX IF NOT EXISTS idx_questions_activity_order ON questions(activity_id, order_index);
        CREATE INDEX IF NOT EXISTS idx_attempts_user ON attempts(user_id);
        CREATE INDEX IF NOT EXISTS idx_attempts_activity ON attempts(activity_id);
        CREATE INDEX IF NOT EXISTS idx_activity_classes_class ON activity_classes(class_name);
    ");

    // Safe column migrations for existing DB files
    $classCols = array_column($db->query('PRAGMA table_info(classes)')->fetchAll(), 'name');
    if (!in_array('invite_token', $classCols, true)) $db->exec('ALTER TABLE classes ADD COLUMN invite_token TEXT;');
    if (!in_array('invite_code', $classCols, true)) $db->exec('ALTER TABLE classes ADD COLUMN invite_code TEXT;');
    if (!in_array('invite_active', $classCols, true)) $db->exec('ALTER TABLE classes ADD COLUMN invite_active INTEGER NOT NULL DEFAULT 1;');
    $db->exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_classes_invite_token ON classes(invite_token);');

    $userCols = array_column($db->query('PRAGMA table_info(users)')->fetchAll(), 'name');
    foreach (['student_code', 'first_name', 'last_name', 'father_name', 'mobile'] as $col) {
        if (!in_array($col, $userCols, true)) $db->exec("ALTER TABLE users ADD COLUMN {$col} TEXT;");
    }
    if (!in_array('is_activated', $userCols, true)) $db->exec('ALTER TABLE users ADD COLUMN is_activated INTEGER NOT NULL DEFAULT 1;');
    if (!in_array('must_set_password', $userCols, true)) $db->exec('ALTER TABLE users ADD COLUMN must_set_password INTEGER NOT NULL DEFAULT 0;');

    $actCols = array_column($db->query('PRAGMA table_info(activities)')->fetchAll(), 'name');
    if (!in_array('game_template', $actCols, true)) $db->exec('ALTER TABLE activities ADD COLUMN game_template TEXT;');

    $qCols = array_column($db->query('PRAGMA table_info(questions)')->fetchAll(), 'name');
    if (!in_array('type', $qCols, true)) $db->exec('ALTER TABLE questions ADD COLUMN type TEXT;');

    // Seed default classes if empty
    $classCount = (int)$db->query('SELECT COUNT(*) FROM classes')->fetchColumn();
    if ($classCount === 0) {
        $ins = $db->prepare('INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)');
        foreach (DEFAULT_CLASSES as $cls) {
            $ins->execute([$cls, generate_invite_token(), generate_invite_code()]);
        }
    }
    ensure_class_invites($db);

    // Seed default admin account if none exists
    $adminExists = $db->query("SELECT id FROM users WHERE role = 'admin' LIMIT 1")->fetch();
    if (!$adminExists) {
        $adminUser = getenv('FARNO_ADMIN_USER') ?: 'admin';
        $adminPass = getenv('FARNO_ADMIN_PASS') ?: 'admin123';
        $hash = password_hash($adminPass, PASSWORD_BCRYPT);
        $stmt = $db->prepare("INSERT INTO users (fullname, username, password_hash, role, class_name, is_activated, must_set_password) VALUES (?, ?, ?, 'admin', NULL, 1, 0)");
        $stmt->execute(['مدیر سامانه فرنو', $adminUser, $hash]);
    }
}

function ensure_class_invites(PDO $db): void {
    $missing = $db->query("SELECT id FROM classes WHERE invite_token IS NULL OR TRIM(invite_token) = '' OR invite_code IS NULL OR TRIM(invite_code) = ''")->fetchAll();
    if (!$missing) return;
    $upd = $db->prepare("UPDATE classes SET invite_token = COALESCE(NULLIF(TRIM(invite_token), ''), ?), invite_code = COALESCE(NULLIF(TRIM(invite_code), ''), ?), invite_active = COALESCE(invite_active, 1) WHERE id = ?");
    foreach ($missing as $row) {
        for ($t = 0; $t < 5; $t++) {
            try {
                $upd->execute([generate_invite_token(), generate_invite_code(), (int)$row['id']]);
                break;
            } catch (Throwable) {
                // retry on token collision
            }
        }
    }
}

function ensure_class_exists(PDO $db, ?string $className): void {
    if ($className === null) return;
    $trimmed = trim($className);
    if ($trimmed === '') return;
    $stmt = $db->prepare('INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)');
    $stmt->execute([$trimmed, generate_invite_token(), generate_invite_code()]);
}

function sync_classes_table(PDO $db): void {
    $db->exec("
        INSERT OR IGNORE INTO classes (name)
        SELECT DISTINCT TRIM(class_name) FROM users
        WHERE class_name IS NOT NULL AND TRIM(class_name) != '';

        INSERT OR IGNORE INTO classes (name)
        SELECT DISTINCT TRIM(class_name) FROM activity_classes
        WHERE class_name IS NOT NULL AND TRIM(class_name) != '';
    ");
    ensure_class_invites($db);
}

function normalize_target_classes(mixed $rawClassNames, mixed $rawClassName): array {
    $source = $rawClassNames !== null ? $rawClassNames : $rawClassName;
    if ($source === null || $source === '') {
        return ['valid' => true, 'classes' => []];
    }
    if (is_string($source)) {
        $trimmed = trim($source);
        return ['valid' => true, 'classes' => $trimmed !== '' ? [$trimmed] : []];
    }
    if (is_array($source)) {
        $seen = [];
        $list = [];
        foreach ($source as $item) {
            if (!is_string($item) || trim($item) === '') {
                return ['valid' => false, 'classes' => []];
            }
            $trimmed = trim($item);
            if (!isset($seen[$trimmed])) {
                $seen[$trimmed] = true;
                $list[] = $trimmed;
            }
        }
        return ['valid' => true, 'classes' => $list];
    }
    return ['valid' => false, 'classes' => []];
}

function sync_activity_class_summary(PDO $db, int $activityId): array {
    $stmt = $db->prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE');
    $stmt->execute([$activityId]);
    $names = array_column($stmt->fetchAll(), 'class_name');
    $summary = count($names) > 0 ? implode('، ', $names) : null;
    $upd = $db->prepare('UPDATE activities SET class_name = ? WHERE id = ?');
    $upd->execute([$summary, $activityId]);
    return $names;
}

function set_activity_classes(PDO $db, int $activityId, array $classNames): array {
    $db->prepare('DELETE FROM activity_classes WHERE activity_id = ?')->execute([$activityId]);
    $ins = $db->prepare('INSERT OR IGNORE INTO activity_classes (activity_id, class_name) VALUES (?, ?)');
    foreach ($classNames as $name) {
        ensure_class_exists($db, $name);
        $ins->execute([$activityId, $name]);
    }
    return sync_activity_class_summary($db, $activityId);
}

function get_activity_classes(PDO $db, int $activityId): array {
    $stmt = $db->prepare('SELECT class_name FROM activity_classes WHERE activity_id = ? ORDER BY class_name COLLATE NOCASE');
    $stmt->execute([$activityId]);
    return array_column($stmt->fetchAll(), 'class_name');
}

function get_activity_classes_map(PDO $db, array $activityIds): array {
    $map = [];
    if (count($activityIds) === 0) return $map;
    $placeholders = implode(',', array_fill(0, count($activityIds), '?'));
    $stmt = $db->prepare("SELECT activity_id, class_name FROM activity_classes WHERE activity_id IN ($placeholders) ORDER BY class_name COLLATE NOCASE");
    $stmt->execute(array_values($activityIds));
    foreach ($stmt->fetchAll() as $row) {
        $aid = (int)$row['activity_id'];
        $map[$aid][] = $row['class_name'];
    }
    return $map;
}

function get_all_classes(PDO $db): array {
    $rows = $db->query("
        SELECT name FROM (
            SELECT name FROM classes
            UNION
            SELECT DISTINCT class_name AS name FROM users WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
            UNION
            SELECT DISTINCT class_name AS name FROM activity_classes WHERE class_name IS NOT NULL AND TRIM(class_name) != ''
        )
        ORDER BY name COLLATE NOCASE
    ")->fetchAll();
    return array_column($rows, 'name');
}
