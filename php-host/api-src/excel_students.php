<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/xlsx_pure.php';

const STUDENT_TEMPLATE_HEADERS = [
    'کد دانش‌آموزی',
    'نام',
    'نام خانوادگی',
    'نام پدر',
    'شماره موبایل',
    'کلاس',
];

function excel_normalize_header(mixed $h): string {
    $s = normalize_persian_chars(to_ascii_digits($h));
    $s = str_replace("\u{200C}", '', $s);
    $s = preg_replace('/\s+/u', '', $s) ?? $s;
    return ascii_lower($s);
}

function excel_normalize_text(mixed $val): string {
    if ($val === null) return '';
    $s = normalize_persian_chars((string)$val);
    $s = preg_replace('/\s+/u', ' ', $s) ?? $s;
    return trim($s);
}

function excel_normalize_mobile(mixed $val): string {
    $digits = preg_replace('/[^\d+]/', '', to_ascii_digits($val)) ?? '';
    if ($digits === '') return '';
    if (str_starts_with($digits, '+98')) $digits = '0' . substr($digits, 3);
    elseif (str_starts_with($digits, '0098')) $digits = '0' . substr($digits, 4);
    elseif (str_starts_with($digits, '98') && strlen($digits) === 12) $digits = '0' . substr($digits, 2);
    elseif (str_starts_with($digits, '9') && strlen($digits) === 10) $digits = '0' . $digits;
    return $digits;
}

function map_student_excel_columns(array $rawHeaders): array {
    $aliases = [
        'student_code' => ['کددانشآموزی','کددانشاموزی','کدملی','شمارهدانشآموزی','شمارهدانشاموزی','studentcode','student_code','code','username'],
        'first_name' => ['نام','firstname','first_name','name'],
        'last_name' => ['نامخانوادگی','فامیلی','فامیل','lastname','last_name','family'],
        'father_name' => ['نامپدر','پدر','fathername','father_name','father'],
        'mobile' => ['شمارهموبایل','موبایل','تلفنهمراه','تلفن','شمارهتماس','mobile','phone'],
        'class_name' => ['کلاس','نامکلاس','پایهوکلاس','class','class_name','classname'],
    ];
    $colIndex = [];
    foreach ($rawHeaders as $idx => $h) {
        $norm = excel_normalize_header($h);
        if ($norm === '') continue;
        foreach ($aliases as $field => $list) {
            if (!isset($colIndex[$field]) && in_array($norm, $list, true)) {
                $colIndex[$field] = (int)$idx;
            }
        }
    }
    return $colIndex;
}

function generate_students_template_xlsx(array $existingClasses = []): string {
    $cls1 = $existingClasses[0] ?? 'هفتم ۱';
    $cls2 = $existingClasses[1] ?? 'هفتم ۲';
    $cls3 = $existingClasses[2] ?? 'هشتم ۱';

    $dataRows = [
        STUDENT_TEMPLATE_HEADERS,
        ['14051001', 'علی', 'رضایی', 'محمد', '09121234567', $cls1],
        ['14051002', 'محمدمهدی', 'کریمی', 'حسین', '09129876543', $cls2],
        ['14051003', 'امیرحسین', 'احمدی', 'رضا', '09351112233', $cls3],
    ];

    $guideRows = [
        ['راهنمای تکمیل فایل اکسل دانش‌آموزان — سامانه آموزشی دبیرستان فرنو'],
        [''],
        ['ستون', 'وضعیت', 'توضیح'],
        ['کد دانش‌آموزی', 'الزامی و یکتا', 'به عنوان نام کاربری دانش‌آموز برای الحاق با لینک دعوت کلاس و ورودهای بعدی استفاده می‌شود.'],
        ['نام', 'الزامی', 'نام کوچک دانش‌آموز'],
        ['نام خانوادگی', 'الزامی', 'نام خانوادگی دانش‌آموز'],
        ['نام پدر', 'اختیاری', 'نام پدر دانش‌آموز'],
        ['شماره موبایل', 'اختیاری', 'شماره تماس دانش‌آموز یا ولی (مثلاً 09121234567)'],
        ['کلاس', 'الزامی', 'نام کلاس (اگر کلاس جدید باشد به‌صورت خودکار همراه با لینک و کد دعوت ایجاد می‌شود)'],
        [''],
        ['نحوه فعال‌سازی حساب دانش‌آموز:'],
        ['پس از ایمپورت این فایل، لینک و کد دعوت هر کلاس را از بخش «کلاس‌ها» برای دانش‌آموزان ارسال کنید تا با کد دانش‌آموزی ملحق شوند و در پروفایل خود رمز عبور شخصی انتخاب کنند.'],
        [''],
        ['کلاس‌های فعلی ثبت‌شده در سامانه:'],
    ];
    foreach ($existingClasses ?: ['هفتم ۱', 'هفتم ۲'] as $c) {
        $guideRows[] = [$c];
    }

    return build_xlsx_binary([
        [
            'name' => 'لیست دانش‌آموزان',
            'rows' => $dataRows,
            'widths' => [18, 16, 20, 16, 16, 14],
        ],
        [
            'name' => 'راهنما',
            'rows' => $guideRows,
            'widths' => [24, 18, 62],
        ],
    ]);
}

function parse_and_validate_students_excel(string $binary, string $filename, PDO $db): array {
    $rows = parse_spreadsheet_binary($binary, $filename);
    if ($rows === null) {
        return ['valid' => false, 'errors' => ['فایل انتخاب‌شده یک فایل اکسل (.xlsx) یا CSV معتبر نیست.'], 'students' => []];
    }
    if (count($rows) < 2) {
        return ['valid' => false, 'errors' => ['فایل اکسل باید شامل ردیف عناوین ستون‌ها و حداقل یک ردیف دانش‌آموز باشد.'], 'students' => []];
    }

    $colMap = map_student_excel_columns($rows[0]);
    $missing = [];
    if (!isset($colMap['student_code'])) $missing[] = 'کد دانش‌آموزی';
    if (!isset($colMap['first_name'])) $missing[] = 'نام';
    if (!isset($colMap['last_name'])) $missing[] = 'نام خانوادگی';
    if (!isset($colMap['class_name'])) $missing[] = 'کلاس';
    if (count($missing) > 0) {
        return [
            'valid' => false,
            'errors' => ['ستون‌های الزامی زیر در ردیف اول فایل یافت نشدند: ' . implode('، ', $missing) . '. لطفاً از فایل نمونه اکسل استفاده کنید.'],
            'students' => [],
        ];
    }

    $existingUsers = [];
    foreach ($db->query('SELECT id, username, role FROM users')->fetchAll() as $r) {
        $existingUsers[ascii_lower((string)$r['username'])] = $r;
    }

    $errors = [];
    $students = [];
    $seenCodes = [];

    for ($i = 1; $i < count($rows); $i++) {
        $row = $rows[$i];
        if (!is_array($row)) continue;

        $hasAny = false;
        foreach ($row as $cell) {
            if (trim((string)$cell) !== '') { $hasAny = true; break; }
        }
        if (!$hasAny) continue;

        $rowNum = $i + 1;
        $studentCode = preg_replace('/\s+/u', '', to_ascii_digits($row[$colMap['student_code']] ?? '')) ?? '';
        $username = normalize_username($studentCode);
        $firstName = excel_normalize_text($row[$colMap['first_name']] ?? '');
        $lastName = excel_normalize_text($row[$colMap['last_name']] ?? '');
        $fatherName = isset($colMap['father_name']) ? excel_normalize_text($row[$colMap['father_name']] ?? '') : '';
        $mobile = isset($colMap['mobile']) ? excel_normalize_mobile($row[$colMap['mobile']] ?? '') : '';
        $className = excel_normalize_text($row[$colMap['class_name']] ?? '');

        $rowErrors = [];
        if ($studentCode === '' || utf8_len($username) < 2) {
            $rowErrors[] = "ردیف {$rowNum}: «کد دانش‌آموزی» الزامی است (حداقل ۲ کاراکتر).";
        } elseif (isset($seenCodes[$username])) {
            $rowErrors[] = "ردیف {$rowNum}: کد دانش‌آموزی «{$studentCode}» در فایل تکراری است.";
        }
        if ($firstName === '') $rowErrors[] = "ردیف {$rowNum}: «نام» الزامی است.";
        if ($lastName === '') $rowErrors[] = "ردیف {$rowNum}: «نام خانوادگی» الزامی است.";
        if ($className === '') $rowErrors[] = "ردیف {$rowNum}: «کلاس» الزامی است.";

        $existing = $username !== '' ? ($existingUsers[$username] ?? null) : null;
        if ($existing && $existing['role'] !== 'student') {
            $roleLabel = $existing['role'] === 'admin' ? 'مدیر' : 'دبیر';
            $rowErrors[] = "ردیف {$rowNum}: کد «{$studentCode}» متعلق به یک حساب {$roleLabel} است و قابل ثبت برای دانش‌آموز نیست.";
        }

        if (count($rowErrors) > 0) {
            array_push($errors, ...$rowErrors);
            continue;
        }

        $seenCodes[$username] = true;
        $students[] = [
            'row_number' => $rowNum,
            'student_code' => $studentCode,
            'username' => $username,
            'first_name' => $firstName,
            'last_name' => $lastName,
            'fullname' => trim("{$firstName} {$lastName}"),
            'father_name' => $fatherName,
            'mobile' => $mobile,
            'class_name' => $className,
            'exists_in_db' => $existing !== null,
        ];
    }

    if (count($errors) === 0 && count($students) === 0) {
        $errors[] = 'هیچ ردیف دانش‌آموزی برای درج در فایل یافت نشد.';
    }

    $classesSet = [];
    $newCount = 0;
    $existingCount = 0;
    foreach ($students as $s) {
        $classesSet[$s['class_name']] = true;
        if ($s['exists_in_db']) $existingCount++;
        else $newCount++;
    }

    return [
        'valid' => count($errors) === 0,
        'errors' => $errors,
        'students' => $students,
        'summary' => [
            'total' => count($students),
            'new_count' => $newCount,
            'existing_count' => $existingCount,
            'classes' => array_keys($classesSet),
        ],
    ];
}

function import_validated_students(PDO $db, array $students, bool $updateExisting = true): array {
    $db->beginTransaction();
    try {
        $findUser = $db->prepare('SELECT id, role FROM users WHERE LOWER(username) = ?');
        $insStmt = $db->prepare("
            INSERT INTO users (
                fullname, username, password_hash, role, class_name,
                student_code, first_name, last_name, father_name, mobile,
                is_activated, must_set_password
            )
            VALUES (?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, 0, 1)
        ");
        $updStmt = $db->prepare("
            UPDATE users
            SET fullname = ?, class_name = ?, student_code = ?, first_name = ?, last_name = ?, father_name = ?, mobile = ?
            WHERE id = ?
        ");

        $placeholderHash = password_hash(bin2hex(random_bytes(24)), PASSWORD_BCRYPT);
        $created = 0;
        $updated = 0;
        $skipped = 0;
        $skippedCodes = [];

        foreach ($students as $s) {
            ensure_class_exists($db, $s['class_name']);
            $findUser->execute([$s['username']]);
            $existing = $findUser->fetch();

            if ($existing) {
                if ($updateExisting && $existing['role'] === 'student') {
                    $updStmt->execute([
                        $s['fullname'],
                        $s['class_name'],
                        $s['student_code'],
                        $s['first_name'],
                        $s['last_name'],
                        $s['father_name'] !== '' ? $s['father_name'] : null,
                        $s['mobile'] !== '' ? $s['mobile'] : null,
                        (int)$existing['id'],
                    ]);
                    $updated++;
                } else {
                    $skipped++;
                    $skippedCodes[] = $s['student_code'];
                }
                continue;
            }

            $insStmt->execute([
                $s['fullname'],
                $s['username'],
                $placeholderHash,
                $s['class_name'],
                $s['student_code'],
                $s['first_name'],
                $s['last_name'],
                $s['father_name'] !== '' ? $s['father_name'] : null,
                $s['mobile'] !== '' ? $s['mobile'] : null,
            ]);
            $created++;
        }

        $db->commit();
        return [
            'created_count' => $created,
            'updated_count' => $updated,
            'skipped_count' => $skipped,
            'total_processed' => $created + $updated + $skipped,
            'skipped_codes' => $skippedCodes,
        ];
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
}
