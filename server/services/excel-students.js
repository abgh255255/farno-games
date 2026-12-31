const crypto = require('node:crypto');
const XLSX = require('xlsx');
const bcrypt = require('bcryptjs');
const { runInTransaction, ensureClassExists } = require('../db');
const { normalizeUsername } = require('../auth');

const TEMPLATE_HEADERS = [
  'کد دانش‌آموزی',
  'نام',
  'نام خانوادگی',
  'نام پدر',
  'شماره موبایل',
  'کلاس',
];

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function toAsciiDigits(val) {
  if (val === null || val === undefined) return '';
  let str = String(val);
  for (let i = 0; i < 10; i++) {
    str = str.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    str = str.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return str.trim();
}

function normalizeHeader(h) {
  return toAsciiDigits(h)
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0649/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function normalizePersianText(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0649/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMobile(val) {
  let digits = toAsciiDigits(val).replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+98')) digits = '0' + digits.slice(3);
  else if (digits.startsWith('0098')) digits = '0' + digits.slice(4);
  else if (digits.startsWith('98') && digits.length === 12) digits = '0' + digits.slice(2);
  else if (digits.startsWith('9') && digits.length === 10) digits = '0' + digits;
  return digits;
}

const HEADER_ALIASES = {
  student_code: [
    'کددانشآموزی',
    'کددانشاموزی',
    'کدملی',
    'شمارهدانشآموزی',
    'شمارهدانشاموزی',
    'studentcode',
    'student_code',
    'code',
    'username',
  ],
  first_name: ['نام', 'firstname', 'first_name', 'name'],
  last_name: ['نامخانوادگی', 'فامیلی', 'فامیل', 'lastname', 'last_name', 'family'],
  father_name: ['نامپدر', 'پدر', 'fathername', 'father_name', 'father'],
  mobile: ['شمارهموبایل', 'موبایل', 'تلفنهمراه', 'تلفن', 'شمارهتماس', 'mobile', 'phone'],
  class_name: ['کلاس', 'نامکلاس', 'پایهوکلاس', 'class', 'class_name', 'classname'],
};

function mapRowColumns(rawHeaders) {
  const colIndex = {};
  rawHeaders.forEach((h, idx) => {
    const norm = normalizeHeader(h);
    if (!norm) return;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (colIndex[field] === undefined && aliases.includes(norm)) {
        colIndex[field] = idx;
      }
    }
  });
  return colIndex;
}

/**
 * Generates an RTL .xlsx template workbook with sample rows and instructions sheet.
 */
function generateStudentsTemplateBuffer(existingClasses = []) {
  const cls1 = existingClasses[0] || 'هفتم ۱';
  const cls2 = existingClasses[1] || 'هفتم ۲';
  const cls3 = existingClasses[2] || 'هشتم ۱';

  const dataRows = [
    TEMPLATE_HEADERS,
    ['14051001', 'علی', 'رضایی', 'محمد', '09121234567', cls1],
    ['14051002', 'محمدمهدی', 'کریمی', 'حسین', '09129876543', cls2],
    ['14051003', 'امیرحسین', 'احمدی', 'رضا', '09351112233', cls3],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(dataRows);

  // Format student_code and mobile cells as text so Excel preserves leading zeros
  for (let r = 1; r < dataRows.length; r++) {
    const codeRef = XLSX.utils.encode_cell({ r, c: 0 });
    const mobRef = XLSX.utils.encode_cell({ r, c: 4 });
    if (ws[codeRef]) ws[codeRef].t = 's';
    if (ws[mobRef]) ws[mobRef].t = 's';
  }

  ws['!cols'] = [
    { wch: 18 }, // کد دانش‌آموزی
    { wch: 16 }, // نام
    { wch: 20 }, // نام خانوادگی
    { wch: 16 }, // نام پدر
    { wch: 16 }, // شماره موبایل
    { wch: 14 }, // کلاس
  ];
  ws['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, ws, 'لیست دانش‌آموزان');

  // Sheet 2: Guide & existing classes
  const guideRows = [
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
    ...(existingClasses.length > 0 ? existingClasses.map((c) => [c]) : [['هفتم ۱'], ['هفتم ۲']]),
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 62 }];
  wsGuide['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'راهنما');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/**
 * Parses and validates an uploaded Excel (.xlsx/.xls/.csv) student roster.
 */
function parseAndValidateStudentsExcel(buffer, db) {
  let wb;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', raw: false, codepage: 65001 });
  } catch (err) {
    return {
      valid: false,
      errors: ['فایل انتخاب‌شده یک فایل اکسل معتبر نیست.'],
      students: [],
    };
  }

  const firstSheetName = wb.SheetNames && wb.SheetNames[0];
  if (!firstSheetName) {
    return {
      valid: false,
      errors: ['فایل اکسل خالی است و هیچ شیتی ندارد.'],
      students: [],
    };
  }

  const ws = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });

  if (!rows || rows.length < 2) {
    return {
      valid: false,
      errors: ['فایل اکسل باید شامل ردیف عناوین ستون‌ها و حداقل یک ردیف دانش‌آموز باشد.'],
      students: [],
    };
  }

  const headerRow = rows[0];
  const colMap = mapRowColumns(headerRow);
  const missingCols = [];
  if (colMap.student_code === undefined) missingCols.push('کد دانش‌آموزی');
  if (colMap.first_name === undefined) missingCols.push('نام');
  if (colMap.last_name === undefined) missingCols.push('نام خانوادگی');
  if (colMap.class_name === undefined) missingCols.push('کلاس');

  if (missingCols.length > 0) {
    return {
      valid: false,
      errors: [
        `ستون‌های الزامی زیر در ردیف اول فایل یافت نشدند: ${missingCols.join('، ')}. لطفاً از فایل نمونه اکسل استفاده کنید.`,
      ],
      students: [],
    };
  }

  // Lookup existing usernames in DB to mark which rows already exist
  const existingUsers = new Map();
  if (db) {
    const dbRows = db.prepare('SELECT id, username, role FROM users').all();
    for (const r of dbRows) {
      existingUsers.set(String(r.username).toLowerCase(), r);
    }
  }

  const errors = [];
  const students = [];
  const seenCodesInFile = new Set();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    // Skip completely empty rows
    const nonEmpty = row.some((cell) => String(cell || '').trim() !== '');
    if (!nonEmpty) continue;

    const rowNum = i + 1;
    const rawCode = row[colMap.student_code];
    const studentCode = toAsciiDigits(rawCode).replace(/\s+/g, '');
    const username = normalizeUsername(studentCode);
    const firstName = normalizePersianText(row[colMap.first_name]);
    const lastName = normalizePersianText(row[colMap.last_name]);
    const fatherName =
      colMap.father_name !== undefined ? normalizePersianText(row[colMap.father_name]) : '';
    const mobile = colMap.mobile !== undefined ? normalizeMobile(row[colMap.mobile]) : '';
    const className = normalizePersianText(row[colMap.class_name]);

    const rowErrors = [];
    if (!studentCode || username.length < 2) {
      rowErrors.push(`ردیف ${rowNum}: «کد دانش‌آموزی» الزامی است (حداقل ۲ کاراکتر).`);
    } else if (seenCodesInFile.has(username)) {
      rowErrors.push(`ردیف ${rowNum}: کد دانش‌آموزی «${studentCode}» در فایل تکراری است.`);
    }

    if (!firstName) {
      rowErrors.push(`ردیف ${rowNum}: «نام» الزامی است.`);
    }
    if (!lastName) {
      rowErrors.push(`ردیف ${rowNum}: «نام خانوادگی» الزامی است.`);
    }
    if (!className) {
      rowErrors.push(`ردیف ${rowNum}: «کلاس» الزامی است.`);
    }

    const existing = username ? existingUsers.get(username) : null;
    if (existing && existing.role !== 'student') {
      rowErrors.push(
        `ردیف ${rowNum}: کد «${studentCode}» متعلق به یک حساب ${existing.role === 'admin' ? 'مدیر' : 'دبیر'} است و قابل ثبت برای دانش‌آموز نیست.`
      );
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    seenCodesInFile.add(username);
    students.push({
      row_number: rowNum,
      student_code: studentCode,
      username,
      first_name: firstName,
      last_name: lastName,
      fullname: `${firstName} ${lastName}`.trim(),
      father_name: fatherName,
      mobile,
      class_name: className,
      exists_in_db: Boolean(existing),
    });
  }

  if (errors.length === 0 && students.length === 0) {
    errors.push('هیچ ردیف دانش‌آموزی برای درج در فایل یافت نشد.');
  }

  return {
    valid: errors.length === 0,
    errors,
    students,
    summary: {
      total: students.length,
      new_count: students.filter((s) => !s.exists_in_db).length,
      existing_count: students.filter((s) => s.exists_in_db).length,
      classes: [...new Set(students.map((s) => s.class_name))],
    },
  };
}

/**
 * Inserts (and optionally updates) validated students inside a transaction.
 */
function importValidatedStudents(
  db,
  students,
  { updateExisting = true } = {}
) {
  return runInTransaction(db, () => {
    const findUser = db.prepare('SELECT id, role FROM users WHERE LOWER(username) = ?');
    const insertStmt = db.prepare(`
      INSERT INTO users (
        fullname, username, password_hash, role, class_name,
        student_code, first_name, last_name, father_name, mobile,
        is_activated, must_set_password
      )
      VALUES (?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, 0, 1)
    `);
    const updateStmt = db.prepare(`
      UPDATE users
      SET fullname = ?, class_name = ?, student_code = ?, first_name = ?, last_name = ?, father_name = ?, mobile = ?
      WHERE id = ?
    `);

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const skippedCodes = [];

    // Unusable placeholder hash until the student activates via class invite link+code and sets their own password in Profile
    const placeholderPasswordHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);

    for (const s of students) {
      ensureClassExists(db, s.class_name);
      const existing = findUser.get(s.username);

      if (existing) {
        if (updateExisting && existing.role === 'student') {
          updateStmt.run(
            s.fullname,
            s.class_name,
            s.student_code,
            s.first_name,
            s.last_name,
            s.father_name || null,
            s.mobile || null,
            existing.id
          );
          updatedCount++;
        } else {
          skippedCount++;
          skippedCodes.push(s.student_code);
        }
        continue;
      }

      insertStmt.run(
        s.fullname,
        s.username,
        placeholderPasswordHash,
        s.class_name,
        s.student_code,
        s.first_name,
        s.last_name,
        s.father_name || null,
        s.mobile || null
      );
      createdCount++;
    }

    return {
      created_count: createdCount,
      updated_count: updatedCount,
      skipped_count: skippedCount,
      total_processed: createdCount + updatedCount + skippedCount,
      skipped_codes: skippedCodes,
    };
  });
}

module.exports = {
  TEMPLATE_HEADERS,
  generateStudentsTemplateBuffer,
  parseAndValidateStudentsExcel,
  importValidatedStudents,
};
