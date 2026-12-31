/**
 * Excel (.xlsx / .xls / .csv) Student Roster Template & Importer for Cloudflare Workers + D1
 */
import * as XLSX from 'xlsx';
import { normalizeDigits, normalizeUsername, hashPassword, randomHex, generateShareCode } from './crypto.js';

const TEMPLATE_HEADERS = [
  'کد دانش‌آموزی',
  'نام',
  'نام خانوادگی',
  'نام پدر',
  'شماره موبایل',
  'کلاس',
];

function normalizeHeader(h) {
  return normalizeDigits(h)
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
  let digits = normalizeDigits(val).replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+98')) digits = '0' + digits.slice(3);
  else if (digits.startsWith('0098')) digits = '0' + digits.slice(4);
  else if (digits.startsWith('98') && digits.length === 12) digits = '0' + digits.slice(2);
  else if (digits.startsWith('9') && digits.length === 10) digits = '0' + digits;
  return digits;
}

const HEADER_ALIASES = {
  student_code: [
    'کددانشآموزی', 'کددانشاموزی', 'کدملی', 'شمارهدانشآموزی', 'شمارهدانشاموزی',
    'studentcode', 'student_code', 'code', 'username',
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

export function generateStudentsTemplateBytes(existingClasses = []) {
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
  for (let r = 1; r < dataRows.length; r++) {
    const codeRef = XLSX.utils.encode_cell({ r, c: 0 });
    const mobRef = XLSX.utils.encode_cell({ r, c: 4 });
    if (ws[codeRef]) ws[codeRef].t = 's';
    if (ws[mobRef]) ws[mobRef].t = 's';
  }
  ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 20 }, { wch: 16 }, { wch: 16 }, { wch: 14 }];
  ws['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, ws, 'لیست دانش‌آموزان');

  const guideRows = [
    ['راهنمای تکمیل فایل اکسل دانش‌آموزان — سامانه آموزشی دبیرستان فرنو'],
    [''],
    ['ستون', 'وضعیت', 'توضیح'],
    ['کد دانش‌آموزی', 'الزامی و یکتا', 'به عنوان نام کاربری دانش‌آموز برای الحاق با لینک دعوت کلاس و ورودهای بعدی استفاده می‌شود.'],
    ['نام', 'الزامی', 'نام کوچک دانش‌آموز'],
    ['نام خانوادگی', 'الزامی', 'نام خانوادگی دانش‌آموز'],
    ['نام پدر', 'اختیاری', 'نام پدر دانش‌آموز'],
    ['شماره موبایل', 'اختیاری', 'شماره تماس دانش‌آموز یا ولی'],
    ['کلاس', 'الزامی', 'نام کلاس (اگر کلاس جدید باشد به‌صورت خودکار همراه با لینک و کد دعوت ایجاد می‌شود)'],
    [''],
    ['کلاس‌های فعلی ثبت‌شده در سامانه:'],
    ...(existingClasses.length > 0 ? existingClasses.map((c) => [c]) : [['هفتم ۱'], ['هفتم ۲']]),
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 62 }];
  wsGuide['!views'] = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'راهنما');

  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

export async function parseAndValidateStudentsExcel(uint8Array, db) {
  let wb;
  try {
    wb = XLSX.read(uint8Array, { type: 'array', raw: false, codepage: 65001 });
  } catch {
    return { valid: false, errors: ['فایل انتخاب‌شده یک فایل اکسل معتبر نیست.'], students: [] };
  }

  const firstSheetName = wb.SheetNames && wb.SheetNames[0];
  if (!firstSheetName) {
    return { valid: false, errors: ['فایل اکسل خالی است و هیچ شیتی ندارد.'], students: [] };
  }

  const ws = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });
  if (!rows || rows.length < 2) {
    return { valid: false, errors: ['فایل اکسل باید شامل ردیف عناوین ستون‌ها و حداقل یک ردیف دانش‌آموز باشد.'], students: [] };
  }

  const colMap = mapRowColumns(rows[0]);
  const missingCols = [];
  if (colMap.student_code === undefined) missingCols.push('کد دانش‌آموزی');
  if (colMap.first_name === undefined) missingCols.push('نام');
  if (colMap.last_name === undefined) missingCols.push('نام خانوادگی');
  if (colMap.class_name === undefined) missingCols.push('کلاس');

  if (missingCols.length > 0) {
    return {
      valid: false,
      errors: [`ستون‌های الزامی زیر در ردیف اول فایل یافت نشدند: ${missingCols.join('، ')}. لطفاً از فایل نمونه اکسل استفاده کنید.`],
      students: [],
    };
  }

  const existingUsers = new Map();
  if (db) {
    const { results: dbRows } = await db.prepare('SELECT id, username, role FROM users').all();
    for (const r of dbRows || []) {
      existingUsers.set(String(r.username).toLowerCase(), r);
    }
  }

  const errors = [];
  const students = [];
  const seenCodesInFile = new Set();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || !row.some((cell) => String(cell || '').trim() !== '')) continue;

    const rowNum = i + 1;
    const studentCode = normalizeDigits(row[colMap.student_code]).replace(/\s+/g, '').trim();
    const username = normalizeUsername(studentCode);
    const firstName = normalizePersianText(row[colMap.first_name]);
    const lastName = normalizePersianText(row[colMap.last_name]);
    const fatherName = colMap.father_name !== undefined ? normalizePersianText(row[colMap.father_name]) : '';
    const mobile = colMap.mobile !== undefined ? normalizeMobile(row[colMap.mobile]) : '';
    const className = normalizePersianText(row[colMap.class_name]);

    const rowErrors = [];
    if (!studentCode || username.length < 2) {
      rowErrors.push(`ردیف ${rowNum}: «کد دانش‌آموزی» الزامی است (حداقل ۲ کاراکتر).`);
    } else if (seenCodesInFile.has(username)) {
      rowErrors.push(`ردیف ${rowNum}: کد دانش‌آموزی «${studentCode}» در فایل تکراری است.`);
    }
    if (!firstName) rowErrors.push(`ردیف ${rowNum}: «نام» الزامی است.`);
    if (!lastName) rowErrors.push(`ردیف ${rowNum}: «نام خانوادگی» الزامی است.`);
    if (!className) rowErrors.push(`ردیف ${rowNum}: «کلاس» الزامی است.`);

    const existing = username ? existingUsers.get(username) : null;
    if (existing && existing.role !== 'student') {
      rowErrors.push(`ردیف ${rowNum}: کد «${studentCode}» متعلق به حساب ${existing.role === 'admin' ? 'مدیر' : 'دبیر'} است.`);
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

export async function importValidatedStudents(db, students, { updateExisting = true } = {}) {
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const skippedCodes = [];

  const placeholderPasswordHash = await hashPassword(randomHex(24));

  for (const s of students) {
    await db
      .prepare('INSERT OR IGNORE INTO classes (name, invite_token, invite_code, invite_active) VALUES (?, ?, ?, 1)')
      .bind(s.class_name, randomHex(6), generateShareCode(6))
      .run();

    const existing = await db
      .prepare('SELECT id, role FROM users WHERE LOWER(username) = ?')
      .bind(s.username)
      .first();

    if (existing) {
      if (updateExisting && existing.role === 'student') {
        await db
          .prepare(
            `UPDATE users
             SET fullname = ?, class_name = ?, student_code = ?, first_name = ?, last_name = ?, father_name = ?, mobile = ?
             WHERE id = ?`
          )
          .bind(
            s.fullname,
            s.class_name,
            s.student_code,
            s.first_name,
            s.last_name,
            s.father_name || null,
            s.mobile || null,
            existing.id
          )
          .run();
        updatedCount++;
      } else {
        skippedCount++;
        skippedCodes.push(s.student_code);
      }
      continue;
    }

    await db
      .prepare(
        `INSERT INTO users (
          fullname, username, password_hash, role, class_name,
          student_code, first_name, last_name, father_name, mobile,
          is_activated, must_set_password
        ) VALUES (?, ?, ?, 'student', ?, ?, ?, ?, ?, ?, 0, 1)`
      )
      .bind(
        s.fullname,
        s.username,
        placeholderPasswordHash,
        s.class_name,
        s.student_code,
        s.first_name,
        s.last_name,
        s.father_name || null,
        s.mobile || null
      )
      .run();
    createdCount++;
  }

  return {
    created_count: createdCount,
    updated_count: updatedCount,
    skipped_count: skippedCount,
    total_processed: createdCount + updatedCount + skippedCount,
    skipped_codes: skippedCodes,
  };
}
