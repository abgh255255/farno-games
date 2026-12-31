<?php
declare(strict_types=1);

/**
 * Core HTTP, JSON, UTF-8 Persian normalization, and pure-PHP HS256 JWT helpers.
 * Zero Composer dependencies and does NOT require mbstring.
 */

function farno_root_dir(): string {
    return dirname(__DIR__);
}

function farno_data_dir(): string {
    $dir = farno_root_dir() . DIRECTORY_SEPARATOR . 'data';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

function farno_uploads_dir(): string {
    $dir = farno_root_dir() . DIRECTORY_SEPARATOR . 'uploads';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

function farno_games_dir(): string {
    return farno_root_dir() . DIRECTORY_SEPARATOR . 'games';
}

function farno_jwt_secret(): string {
    $env = getenv('FARNO_JWT_SECRET');
    if ($env !== false && $env !== '') {
        return $env;
    }
    $secretFile = farno_data_dir() . DIRECTORY_SEPARATOR . '.jwt_secret';
    if (is_file($secretFile)) {
        $val = trim((string)@file_get_contents($secretFile));
        if ($val !== '') return $val;
    }
    $generated = bin2hex(random_bytes(32));
    @file_put_contents($secretFile, $generated);
    return $generated;
}

function send_json(array $data, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function send_text(string $body, int $status = 200, string $contentType = 'text/plain; charset=utf-8'): never {
    http_response_code($status);
    header('Content-Type: ' . $contentType);
    header('Cache-Control: no-store');
    echo $body;
    exit;
}

function read_json_body(): array {
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    if (json_last_error() !== JSON_ERROR_NONE || !is_array($decoded)) {
        send_json(['error' => 'ساختار JSON ارسالی نامعتبر است.'], 400);
    }
    return $decoded;
}

function utf8_len(string $s): int {
    $count = preg_match_all('/./u', $s);
    return $count === false ? strlen($s) : $count;
}

function to_ascii_digits(mixed $val): string {
    if ($val === null) return '';
    $str = (string)$val;
    $persian = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];
    $arabic  = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];
    $ascii   = ['0','1','2','3','4','5','6','7','8','9'];
    $str = str_replace($persian, $ascii, $str);
    $str = str_replace($arabic, $ascii, $str);
    return trim($str);
}

function normalize_persian_chars(string $str): string {
    return str_replace(
        ["\u{064A}", "\u{0649}", "\u{0643}"],
        ["\u{06CC}", "\u{06CC}", "\u{06A9}"],
        $str
    );
}

function ascii_lower(string $str): string {
    return strtr($str, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
}

function ascii_upper(string $str): string {
    return strtr($str, 'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
}

function normalize_username(mixed $raw): string {
    if (!is_string($raw)) return '';
    $str = normalize_persian_chars(to_ascii_digits($raw));
    $str = preg_replace('/\s+/u', ' ', $str) ?? $str;
    return ascii_lower(trim($str));
}

function normalize_invite_code(mixed $raw): string {
    if (!is_string($raw)) return '';
    $str = to_ascii_digits($raw);
    $str = preg_replace('/\s+/u', '', $str) ?? $str;
    return ascii_upper(trim($str));
}

function base64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function base64url_decode(string $data): string {
    $pad = strlen($data) % 4;
    if ($pad > 0) {
        $data .= str_repeat('=', 4 - $pad);
    }
    $decoded = base64_decode(strtr($data, '-_', '+/'), true);
    return $decoded === false ? '' : $decoded;
}

function jwt_encode(array $payload, string $secret, int $ttlSeconds = 2592000): string {
    $header = ['alg' => 'HS256', 'typ' => 'JWT'];
    $now = time();
    $payload['iat'] = $now;
    $payload['exp'] = $now + $ttlSeconds;

    $h = base64url_encode(json_encode($header, JSON_UNESCAPED_SLASHES));
    $p = base64url_encode(json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    $sig = hash_hmac('sha256', "$h.$p", $secret, true);
    return "$h.$p." . base64url_encode($sig);
}

function jwt_decode(string $token, string $secret): ?array {
    $parts = explode('.', $token);
    if (count($parts) !== 3) return null;
    [$h, $p, $s] = $parts;

    $expected = base64url_encode(hash_hmac('sha256', "$h.$p", $secret, true));
    if (!hash_equals($expected, $s)) return null;

    $payload = json_decode(base64url_decode($p), true);
    if (!is_array($payload)) return null;
    if (isset($payload['exp']) && time() > (int)$payload['exp']) return null;
    return $payload;
}

function get_authorization_header(): string {
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        return (string)$_SERVER['HTTP_AUTHORIZATION'];
    }
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        return (string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    if (function_exists('apache_request_headers')) {
        $headers = apache_request_headers();
        foreach ($headers as $k => $v) {
            if (strtolower((string)$k) === 'authorization') {
                return (string)$v;
            }
        }
    }
    return '';
}

function get_bearer_token(bool $allowQuery = false): ?string {
    $auth = get_authorization_header();
    if (preg_match('/^Bearer\s+(\S+)$/i', trim($auth), $m)) {
        return $m[1];
    }
    if ($allowQuery && isset($_GET['token']) && is_string($_GET['token']) && trim($_GET['token']) !== '') {
        return trim($_GET['token']);
    }
    return null;
}
