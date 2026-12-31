<?php
declare(strict_types=1);

/**
 * Farno LMS — Standalone Zero-Dependency PHP Front Controller
 * Works out-of-the-box on Apache/cPanel/DirectAdmin shared hosting (.htaccess)
 * AND locally via: php -S 127.0.0.1:8080 index.php
 */

error_reporting(E_ALL);
ini_set('display_errors', '0');

$rootDir = __DIR__;
$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$rawUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$path = parse_url($rawUri, PHP_URL_PATH);
$path = is_string($path) ? $path : '/';

// Support installation in a subdirectory on Apache (e.g. https://school.ir/farno/index.php)
$scriptName = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? '/index.php'));
if (str_ends_with(strtolower($scriptName), '/index.php')) {
    $scriptDir = rtrim(dirname($scriptName), '/');
    if ($scriptDir !== '' && $scriptDir !== '/' && str_starts_with($path, $scriptDir . '/')) {
        $path = substr($path, strlen($scriptDir)) ?: '/';
    }
}
if ($path === '') $path = '/';

// Block direct HTTP access to private directories and raw game HTMLs
if (
    preg_match('#^/(api-src|data)(/|$)#i', $path) ||
    preg_match('#^/games/.*\.html$#i', $path) ||
    str_starts_with($path, '/.')
) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'دسترسی مستقیم به این مسیر مجاز نیست.';
    exit;
}

// Serve static files when running under PHP built-in server or direct requests
function try_serve_static(string $rootDir, string $path): bool {
    if ($path === '/' || str_starts_with($path, '/api/')) return false;
    $clean = ltrim($path, '/');
    if (str_contains($clean, '..')) return false;
    $full = $rootDir . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $clean);
    if (!is_file($full)) return false;

    $ext = strtolower(pathinfo($full, PATHINFO_EXTENSION));
    if ($ext === 'php' || $ext === 'db' || $ext === 'sqlite' || $ext === 'htaccess') {
        return false;
    }

    $mimeMap = [
        'html' => 'text/html; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'js' => 'application/javascript; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'ttf' => 'font/ttf',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2',
        'svg' => 'image/svg+xml',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'webp' => 'image/webp',
        'ico' => 'image/x-icon',
        'mp3' => 'audio/mpeg',
        'wav' => 'audio/wav',
        'ogg' => 'audio/ogg',
        'm4a' => 'audio/mp4',
        'aac' => 'audio/aac',
        'webm' => 'audio/webm',
    ];
    header('Content-Type: ' . ($mimeMap[$ext] ?? 'application/octet-stream'));
    header('Content-Length: ' . filesize($full));
    readfile($full);
    return true;
}

// CORS preflight support
if ($method === 'OPTIONS' && str_starts_with($path, '/api/')) {
    http_response_code(204);
    exit;
}

// API Routing
if (str_starts_with($path, '/api/')) {
    require_once $rootDir . '/api-src/helpers.php';
    require_once $rootDir . '/api-src/routes_auth.php';
    require_once $rootDir . '/api-src/routes_student.php';
    require_once $rootDir . '/api-src/routes_admin.php';

    try {
        if (handle_auth_routes($method, $path)) exit;
        if (handle_student_routes($method, $path)) exit;
        if (handle_admin_routes($method, $path)) exit;
        send_json(['error' => 'مسیر API یافت نشد.'], 404);
    } catch (Throwable $e) {
        error_log('[Farno PHP Error] ' . $e->getMessage());
        send_json(['error' => 'خطای داخلی سرور: ' . $e->getMessage()], 500);
    }
}

// Clean frontend routes
if ($path === '/admin' || $path === '/admin/' || $path === '/admin.html') {
    header('Content-Type: text/html; charset=utf-8');
    readfile($rootDir . '/admin.html');
    exit;
}

if ($path === '/' || $path === '/index.html' || $path === '/join' || preg_match('#^/join/[^/]+/?$#', $path)) {
    header('Content-Type: text/html; charset=utf-8');
    readfile($rootDir . '/index.html');
    exit;
}

// Static assets (CSS, JS, fonts, uploads, non-HTML game assets)
if (try_serve_static($rootDir, $path)) {
    exit;
}

http_response_code(404);
header('Content-Type: text/plain; charset=utf-8');
echo 'صفحه مورد نظر یافت نشد.';
