const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server/app');
const { closeDb } = require('../server/db');

async function runTests() {
  const app = createApp({ dbPath: ':memory:' });
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function api(path, { method = 'GET', token = null, body = null } = {}) {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== null) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  try {
    console.log('1) Testing public /api/classes and default admin login...');
    const clsRes = await api('/api/classes');
    assert.equal(clsRes.status, 200);
    assert.ok(clsRes.data.classes.includes('هفتم ۱'));

    const adminLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;

    // Helper: Mode A student provisioning (Excel import -> Class Invite Join -> First-time Password Setup)
    async function provisionStudentViaInvite({
      firstName,
      lastName,
      studentCode,
      className,
      password = 'password123',
      fatherName = 'پدر',
      mobile = '09120000000',
    }) {
      const csv = Buffer.from(
        `کد دانش‌آموزی,نام,نام خانوادگی,نام پدر,شماره موبایل,کلاس\n${studentCode},${firstName},${lastName},${fatherName},${mobile},${className}\n`,
        'utf8'
      );
      const fd = new FormData();
      fd.append('file', new Blob([csv], { type: 'text/csv' }), 'roster.csv');
      fd.append('update_existing', 'true');
      const impRes = await fetch(`${baseUrl}/api/admin/students/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fd,
      });
      assert.equal(impRes.status, 201);

      const classesRes = await api('/api/admin/classes', { token: adminToken });
      assert.equal(classesRes.status, 200);
      const cls = classesRes.data.classes.find((c) => c.name === className);
      assert.ok(cls && cls.invite_token && cls.invite_code, `Class ${className} should have invite token & code`);

      const joinRes = await api('/api/invite/join', {
        method: 'POST',
        body: {
          invite_token: cls.invite_token,
          invite_code: cls.invite_code,
          student_code: studentCode,
        },
      });
      assert.equal(joinRes.status, 200);
      assert.equal(joinRes.data.user.must_set_password, true);

      const setPassRes = await api('/api/me/password', {
        method: 'PUT',
        token: joinRes.data.token,
        body: { new_password: password },
      });
      assert.equal(setPassRes.status, 200);
      assert.equal(setPassRes.data.user.must_set_password, false);

      return { token: joinRes.data.token, user: setPassRes.data.user, cls };
    }

    console.log('2) Testing disabled self-registration, invite provisioning, and access control...');
    // Self-registration MUST be disabled (403)
    const blockedReg = await api('/api/register', {
      method: 'POST',
      body: {
        fullname: 'کاربر آزاد',
        username: 'free_user',
        password: 'password123',
        class_name: 'هفتم ۱',
      },
    });
    assert.equal(blockedReg.status, 403);

    const stu1Reg = await provisionStudentViaInvite({
      firstName: 'علی',
      lastName: 'رضایی',
      studentCode: 'ali_r',
      className: 'هفتم ۱',
      password: 'password123',
    });
    const stu1Token = stu1Reg.token;

    const stu2Reg = await provisionStudentViaInvite({
      firstName: 'محمد',
      lastName: 'کریمی',
      studentCode: 'mohammad_k',
      className: 'هفتم ۲',
      password: 'password123',
    });
    const stu2Token = stu2Reg.token;

    // Already-activated student with password CANNOT re-enter via invite link (anti-hijack 409)
    const reJoinHijack = await api('/api/invite/join', {
      method: 'POST',
      body: {
        invite_token: stu1Reg.cls.invite_token,
        invite_code: stu1Reg.cls.invite_code,
        student_code: 'ali_r',
      },
    });
    assert.equal(reJoinHijack.status, 409);

    // Student blocked from admin endpoints
    const forbidden = await api('/api/admin/stats', { token: stu1Token });
    assert.equal(forbidden.status, 403);

    console.log('3) Testing JSON import validation rules & dryRun preview...');
    const invalidJson = await api('/api/admin/activities/import?dryRun=true', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون نامعتبر',
        type: 'mcq4',
        questions: [
          { prompt: 'سوال ۱', options: ['الف', 'ب'], correct: 0, score: 1 },
          { prompt: 'سوال ۲', options: ['۱', '۲', '۳', '۴'], correct: 5, score: 1 },
        ],
      },
    });
    assert.equal(invalidJson.status, 400);
    assert.equal(invalidJson.data.valid, false);
    assert.ok(invalidJson.data.errors.length >= 2);
    assert.ok(invalidJson.data.errors.some((e) => e.includes('سوال 1')));
    assert.ok(invalidJson.data.errors.some((e) => e.includes('سوال 2') && e.includes('5')));

    // Valid batch import with all 5 types (tf, mcq4, multi, short, audio)
    const batchPayload = {
      activities: [
        {
          title: 'آزمون ۴ گزینه‌ای هفتم ۱',
          description: 'فقط برای هفتم ۱',
          type: 'mcq4',
          class_name: 'هفتم ۱',
          time_limit: 300,
          questions: [
            { prompt: '۲ + ۳ × ۴ = ؟', options: ['۲۰', '۱۴', '۱۰', '۹'], correct: 1, score: 2 },
          ],
        },
        {
          title: 'آزمون درست و غلط همگانی',
          type: 'tf',
          class_name: null,
          questions: [
            { prompt: 'زمین گرد است.', correct: true, score: 1 },
            { prompt: 'خورشید سیاره است.', correct: false, score: 1 },
          ],
        },
        {
          title: 'آزمون چندگزینه‌ای همگانی',
          type: 'multi',
          class_name: null,
          questions: [
            {
              prompt: 'اعداد اول را انتخاب کنید',
              options: ['۲', '۴', '۵', '۹', '۱۱'],
              correct: [0, 2, 4],
              score: 3,
            },
          ],
        },
        {
          title: 'آزمون تشریحی کوتاه',
          type: 'short',
          class_name: null,
          questions: [{ prompt: 'پایتخت فرانسه چیست؟', correct: 'پاریس', score: 2 }],
        },
        {
          title: 'آزمون شنیداری هفتم ۲',
          type: 'audio',
          class_name: 'هفتم ۲',
          audio_url: '/uploads/test.mp3',
          questions: [
            { prompt: 'سوال شنیداری اول', options: ['الف', 'ب', 'ج', 'د'], correct: 2, score: 2 },
            { prompt: 'جمله شنیداری درست است؟', correct: true, score: 1 },
          ],
        },
      ],
    };

    const dryRunRes = await api('/api/admin/activities/import?dryRun=true', {
      method: 'POST',
      token: adminToken,
      body: batchPayload,
    });
    assert.equal(dryRunRes.status, 200);
    assert.equal(dryRunRes.data.valid, true);
    assert.equal(dryRunRes.data.count, 5);

    const importRes = await api('/api/admin/activities/import', {
      method: 'POST',
      token: adminToken,
      body: batchPayload,
    });
    assert.equal(importRes.status, 201);
    assert.equal(importRes.data.count, 5);
    const [mcqAct, tfAct, multiAct, shortAct, audioAct] = importRes.data.activities;

    console.log('4) Testing class visibility & stripping correct answers for students...');
    const stu1Acts = await api('/api/activities', { token: stu1Token });
    assert.equal(stu1Acts.status, 200);
    const stu1Ids = stu1Acts.data.activities.map((a) => a.id);
    assert.ok(stu1Ids.includes(mcqAct.id)); // هفتم ۱
    assert.ok(stu1Ids.includes(tfAct.id)); // all classes
    assert.ok(!stu1Ids.includes(audioAct.id)); // هفتم ۲ -> hidden!

    // Ensure student 1 cannot open هفتم ۲ audio activity
    const wrongClassGet = await api(`/api/activities/${audioAct.id}`, { token: stu1Token });
    assert.equal(wrongClassGet.status, 403);

    // Ensure correct answers are NEVER leaked in GET /api/activities/:id
    const stu1McqDetail = await api(`/api/activities/${mcqAct.id}`, { token: stu1Token });
    assert.equal(stu1McqDetail.status, 200);
    assert.equal(stu1McqDetail.data.questions[0].correct, undefined);
    assert.equal(stu1McqDetail.data.questions[0].correct_json, undefined);

    console.log('5) Testing auto-grading across all 5 types + Persian normalization + immutability...');
    // Submit MCQ4 (correct)
    const qMcqId = stu1McqDetail.data.questions[0].id;
    const subMcq = await api(`/api/activities/${mcqAct.id}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [qMcqId]: 1 } },
    });
    assert.equal(subMcq.status, 201);
    assert.equal(subMcq.data.score, 2);
    assert.equal(subMcq.data.max_score, 2);
    // Anti-cheat: never return question list or correct answers to students
    assert.equal(subMcq.data.details, undefined);

    // Unlimited retries: second submission succeeds & adds points to leaderboard
    const subMcqAgain = await api(`/api/activities/${mcqAct.id}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [qMcqId]: 1 } },
    });
    assert.equal(subMcqAgain.status, 201);
    assert.equal(subMcqAgain.data.score, 2);
    assert.equal(subMcqAgain.data.details, undefined);

    // Activity list still shows each activity once with attempt_count & cumulative earned score
    const stu1ActsAfter = await api('/api/activities', { token: stu1Token });
    const mcqCard = stu1ActsAfter.data.activities.find((a) => a.id === mcqAct.id);
    assert.equal(mcqCard.attempt_count, 2);
    assert.equal(mcqCard.total_earned_score, 4);

    // Submit Multi (unordered [4, 2, 0] matches [0, 2, 4])
    const multiDetail = await api(`/api/activities/${multiAct.id}`, { token: stu1Token });
    const qMultiId = multiDetail.data.questions[0].id;
    const subMulti = await api(`/api/activities/${multiAct.id}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [qMultiId]: [4, 2, 0] } },
    });
    assert.equal(subMulti.status, 201);
    assert.equal(subMulti.data.score, 3);

    // Submit Short with Arabic Yeh (ي) and extra spaces
    const shortDetail = await api(`/api/activities/${shortAct.id}`, { token: stu1Token });
    const qShortId = shortDetail.data.questions[0].id;
    const subShort = await api(`/api/activities/${shortAct.id}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [qShortId]: '   پاريس  ' } },
    });
    assert.equal(subShort.status, 201);
    assert.equal(subShort.data.score, 2);

    // Submit Audio for student 2 (mixed mcq + tf — lookup by type since order is shuffled)
    const audioDetail = await api(`/api/activities/${audioAct.id}`, { token: stu2Token });
    assert.equal(audioDetail.status, 200);
    const aqMcq = audioDetail.data.questions.find((q) => q.question_type === 'mcq4');
    const aqTf = audioDetail.data.questions.find((q) => q.question_type === 'tf');
    assert.ok(aqMcq && aqTf);
    const subAudio = await api(`/api/activities/${audioAct.id}/submit`, {
      method: 'POST',
      token: stu2Token,
      body: {
        answers: {
          [aqMcq.id]: 2,
          [aqTf.id]: true,
        },
      },
    });
    assert.equal(subAudio.status, 201);
    assert.equal(subAudio.data.score, 3);

    console.log('6) Testing report card & school/class leaderboards...');
    const reportRes = await api('/api/report', { token: stu1Token });
    assert.equal(reportRes.status, 200);
    assert.equal(reportRes.data.summary.total_score, 7);
    assert.equal(reportRes.data.summary.total_max_score, 7);
    assert.equal(reportRes.data.summary.overall_percentage, 100);
    assert.equal(reportRes.data.summary.school_rank, 1);
    assert.equal(reportRes.data.summary.class_rank, 1);

    const schoolLb = await api('/api/ladderboard', { token: stu1Token });
    assert.equal(schoolLb.status, 200);
    assert.equal(schoolLb.data.entries[0].username, 'ali_r');
    assert.equal(schoolLb.data.entries[0].medal, 'gold');
    assert.equal(schoolLb.data.entries[1].username, 'mohammad_k');
    assert.equal(schoolLb.data.entries[1].medal, 'silver');

    const class2Lb = await api(`/api/ladderboard?class_name=${encodeURIComponent('هفتم ۲')}`, {
      token: adminToken,
    });
    assert.equal(class2Lb.status, 200);
    assert.equal(class2Lb.data.entries.length, 1);
    assert.equal(class2Lb.data.entries[0].username, 'mohammad_k');

    console.log('7) Testing audio upload endpoint...');
    const formData = new FormData();
    formData.append('audio', new Blob(['fake-mp3-bytes'], { type: 'audio/mpeg' }), 'lesson1.mp3');
    const uploadRes = await fetch(`${baseUrl}/api/admin/upload-audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: formData,
    });
    const uploadData = await uploadRes.json();
    assert.equal(uploadRes.status, 201);
    assert.ok(uploadData.audio_url.startsWith('/uploads/audio-'));
    // Verify uploaded file is accessible & clean it up
    const audioFetch = await fetch(`${baseUrl}${uploadData.audio_url}`);
    assert.equal(audioFetch.status, 200);
    const fs = require('node:fs');
    const path = require('node:path');
    fs.unlinkSync(path.join(__dirname, '..', 'server', 'uploads', uploadData.filename));

    console.log('8) Testing admin stats, attempts view, edit, and delete...');
    const statsRes = await api('/api/admin/stats', { token: adminToken });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.data.students, 2);
    assert.equal(statsRes.data.activities, 5);
    assert.equal(statsRes.data.attempts, 5);

    const attemptsRes = await api(`/api/admin/attempts/${mcqAct.id}`, { token: adminToken });
    assert.equal(attemptsRes.status, 200);
    assert.equal(attemptsRes.data.attempts.length, 2);
    assert.equal(attemptsRes.data.attempts[0].username, 'ali_r');

    const editRes = await api(`/api/admin/activities/${tfAct.id}`, {
      method: 'PUT',
      token: adminToken,
      body: { is_active: false, title: 'عنوان ویرایش‌شده' },
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.data.activity.is_active, false);

    const delRes = await api(`/api/admin/activities/${tfAct.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delRes.status, 200);

    console.log('9) Testing full class management (list, create, edit, delete, class students)...');
    // List classes with counts
    const listClassesRes = await api('/api/admin/classes', { token: adminToken });
    assert.equal(listClassesRes.status, 200);
    const cls71 = listClassesRes.data.classes.find((c) => c.name === 'هفتم ۱');
    assert.ok(cls71);
    assert.equal(cls71.student_count, 1);
    assert.equal(cls71.activity_count, 1);

    // Students of a specific class
    const cls71Students = await api(`/api/admin/classes/${cls71.id}/students`, { token: adminToken });
    assert.equal(cls71Students.status, 200);
    assert.equal(cls71Students.data.class.name, 'هفتم ۱');
    assert.equal(cls71Students.data.students.length, 1);
    assert.equal(cls71Students.data.students[0].username, 'ali_r');

    // Create new class + duplicate rejection
    const createClsRes = await api('/api/admin/classes', {
      method: 'POST',
      token: adminToken,
      body: { name: 'هفتم الف' },
    });
    assert.equal(createClsRes.status, 201);
    const newClsId = createClsRes.data.class.id;

    const dupClsRes = await api('/api/admin/classes', {
      method: 'POST',
      token: adminToken,
      body: { name: 'هفتم الف' },
    });
    assert.equal(dupClsRes.status, 409);

    // Rename هفتم ۱ -> هفتم برتر and verify student & activity cascade-updated
    const renameClsRes = await api(`/api/admin/classes/${cls71.id}`, {
      method: 'PUT',
      token: adminToken,
      body: { name: 'هفتم برتر' },
    });
    assert.equal(renameClsRes.status, 200);
    assert.equal(renameClsRes.data.updated_students, 1);
    assert.equal(renameClsRes.data.updated_activities, 1);

    const renamedStudents = await api(`/api/admin/classes/${cls71.id}/students`, { token: adminToken });
    assert.equal(renamedStudents.status, 200);
    assert.equal(renamedStudents.data.class.name, 'هفتم برتر');
    assert.equal(renamedStudents.data.students[0].class_name, 'هفتم برتر');

    // Move student ali_r to هفتم الف
    const aliId = renamedStudents.data.students[0].id;
    const moveRes = await api(`/api/admin/users/${aliId}/class`, {
      method: 'PUT',
      token: adminToken,
      body: { class_name: 'هفتم الف' },
    });
    assert.equal(moveRes.status, 200);

    const clsNewStudents = await api(`/api/admin/classes/${newClsId}/students`, { token: adminToken });
    assert.equal(clsNewStudents.data.students.length, 1);
    assert.equal(clsNewStudents.data.students[0].username, 'ali_r');

    // Delete class هفتم الف -> unassigns ali_r and removes class from /api/classes
    const delClsRes = await api(`/api/admin/classes/${newClsId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delClsRes.status, 200);
    assert.equal(delClsRes.data.affected_students, 1);

    const publicClassesAfterDel = await api('/api/classes');
    assert.ok(!publicClassesAfterDel.data.classes.includes('هفتم الف'));

    console.log('10) Testing multi-class activity targeting, editing & class-deletion behavior...');
    const stu81Reg = await provisionStudentViaInvite({
      firstName: 'رضا',
      lastName: 'امینی',
      studentCode: 'reza_81',
      className: 'هشتم ۱',
      password: 'password123',
    });
    const stu81Token = stu81Reg.token;

    const stu91Reg = await provisionStudentViaInvite({
      firstName: 'سارا',
      lastName: 'نوری',
      studentCode: 'sara_91',
      className: 'نهم ۱',
      password: 'password123',
    });
    const stu91Token = stu91Reg.token;

    // Create activity for two specific classes: هفتم ۲ & هشتم ۱
    const multiClsActRes = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون مشترک هفتم ۲ و هشتم ۱',
        type: 'tf',
        class_names: ['هفتم ۲', 'هشتم ۱'],
        questions: [{ prompt: '۲ + ۲ = ۴', correct: true, score: 2 }],
      },
    });
    assert.equal(multiClsActRes.status, 201);
    const multiClsActId = multiClsActRes.data.activity.id;
    assert.deepEqual(multiClsActRes.data.activity.class_names.sort(), ['هشتم ۱', 'هفتم ۲'].sort());

    // هفتم ۲ and هشتم ۱ can see it; نهم ۱ cannot
    const stu2List = await api('/api/activities', { token: stu2Token });
    const stu81List = await api('/api/activities', { token: stu81Token });
    const stu91List = await api('/api/activities', { token: stu91Token });
    assert.ok(stu2List.data.activities.some((a) => a.id === multiClsActId));
    assert.ok(stu81List.data.activities.some((a) => a.id === multiClsActId));
    assert.ok(!stu91List.data.activities.some((a) => a.id === multiClsActId));

    const stu91ForbiddenGet = await api(`/api/activities/${multiClsActId}`, { token: stu91Token });
    assert.equal(stu91ForbiddenGet.status, 403);

    // Edit activity classes to ["هشتم ۱", "نهم ۱"]
    const editClassesRes = await api(`/api/admin/activities/${multiClsActId}`, {
      method: 'PUT',
      token: adminToken,
      body: { class_names: ['هشتم ۱', 'نهم ۱'] },
    });
    assert.equal(editClassesRes.status, 200);
    assert.deepEqual(editClassesRes.data.activity.class_names.sort(), ['نهم ۱', 'هشتم ۱'].sort());

    const stu2ListAfter = await api('/api/activities', { token: stu2Token });
    const stu91ListAfter = await api('/api/activities', { token: stu91Token });
    assert.ok(!stu2ListAfter.data.activities.some((a) => a.id === multiClsActId));
    assert.ok(stu91ListAfter.data.activities.some((a) => a.id === multiClsActId));

    // Deleting class نهم ۱ leaves the activity cleanly targeted only to هشتم ۱
    const allClsNow = await api('/api/admin/classes', { token: adminToken });
    const cls91 = allClsNow.data.classes.find((c) => c.name === 'نهم ۱');
    const del91 = await api(`/api/admin/classes/${cls91.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(del91.status, 200);

    const actAfterDel91 = await api(`/api/admin/activities/${multiClsActId}`, { token: adminToken });
    assert.deepEqual(actAfterDel91.data.activity.class_names, ['هشتم ۱']);

    console.log('11) Testing Persian username & Persian digits invite activation/login...');
    const faReg = await provisionStudentViaInvite({
      firstName: 'حسین',
      lastName: 'محمدی',
      studentCode: 'حسین_۱۲۳',
      className: 'هشتم ۱',
      password: 'password123',
    });
    assert.equal(faReg.user.username, 'حسین_123');

    const faLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'حسين_123', password: 'password123' }, // Arabic yeh + ASCII digits
    });
    assert.equal(faLogin.status, 200);
    assert.equal(faLogin.data.user.fullname, 'حسین محمدی');

    console.log('12) Testing mixed-type activity (all question types in one activity + JSON)...');
    const mixedImportRes = await api('/api/admin/activities/import', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون ترکیبی جامع',
        description: 'همه مدل سوال در یک فعالیت',
        type: 'mixed',
        class_names: ['هشتم ۱'],
        questions: [
          {
            type: 'mcq4',
            prompt: 'She ___ to school every day.',
            options: ['go', 'goes', 'going', 'went'],
            correct: 1,
            score: 2,
          },
          {
            type: 'tf',
            prompt: 'زمین گرد است.',
            correct: true,
            score: 1,
          },
          {
            type: 'multi',
            prompt: 'اعداد اول را انتخاب کنید',
            options: ['۲', '۴', '۵', '۹'],
            correct: [0, 2],
            score: 3,
          },
          {
            type: 'short',
            prompt: 'پایتخت فرانسه چیست؟',
            correct: 'پاریس',
            score: 2,
          },
        ],
      },
    });
    assert.equal(mixedImportRes.status, 201);
    const mixedActId = mixedImportRes.data.activities[0].id;
    assert.equal(mixedImportRes.data.activities[0].max_score, 8);

    // Fetch as student in هشتم ۱ -> check per-question types & no correct leaked
    const mixedDetail = await api(`/api/activities/${mixedActId}`, { token: stu81Token });
    assert.equal(mixedDetail.status, 200);
    assert.deepEqual(
      mixedDetail.data.questions.map((q) => q.question_type).sort(),
      ['mcq4', 'multi', 'short', 'tf']
    );
    assert.ok(mixedDetail.data.questions.every((q) => q.correct === undefined));

    // Submit all 4 question types in one go and verify auto-grading (lookup by type since shuffled)
    const mq1 = mixedDetail.data.questions.find((q) => q.question_type === 'mcq4');
    const mq2 = mixedDetail.data.questions.find((q) => q.question_type === 'tf');
    const mq3 = mixedDetail.data.questions.find((q) => q.question_type === 'multi');
    const mq4 = mixedDetail.data.questions.find((q) => q.question_type === 'short');
    const mixedSub = await api(`/api/activities/${mixedActId}/submit`, {
      method: 'POST',
      token: stu81Token,
      body: {
        answers: {
          [mq1.id]: 1,
          [mq2.id]: true,
          [mq3.id]: [2, 0],
          [mq4.id]: '  پاريس ',
        },
      },
    });
    assert.equal(mixedSub.status, 201);
    assert.equal(mixedSub.data.score, 8);
    assert.equal(mixedSub.data.max_score, 8);
    assert.equal(mixedSub.data.percentage, 100);
    assert.equal(mixedSub.data.details, undefined);

    // Also test activity with omitted top-level type (defaults to 'mixed') & invalid per-question type
    const omittedTypeRes = await api('/api/admin/activities/import?dryRun=true', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون بدون فیلد type',
        questions: [
          { prompt: 'درست یا غلط', correct: false, score: 1 },
          { prompt: 'کوتاه', correct: 'تهران', score: 1 },
        ],
      },
    });
    assert.equal(omittedTypeRes.status, 200);
    assert.equal(omittedTypeRes.data.activities[0].type, 'mixed');

    const badQTypeRes = await api('/api/admin/activities/import?dryRun=true', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون خطادار',
        type: 'mixed',
        questions: [{ type: 'essay', prompt: 'سوال', correct: 'x' }],
      },
    });
    assert.equal(badQTypeRes.status, 400);

    console.log('13) Testing preset games catalog, injection across all 18 games & game scoring...');
    const gamesRes = await api('/api/games');
    assert.equal(gamesRes.status, 200);
    assert.equal(gamesRes.data.games.length, 18);

    // Unknown game_template rejected
    const badGameRes = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'بازی نامعتبر',
        type: 'mcq4',
        game_template: 'nonexistent_game_xyz',
        questions: [{ prompt: 'سوال', options: ['۱', '۲', '۳', '۴'], correct: 0, score: 1 }],
      },
    });
    assert.equal(badGameRes.status, 400);

    // Create game activity with space_war template
    const gameActRes = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'مسابقه فضایی علوم',
        type: 'mixed',
        game_template: 'space_war',
        class_names: ['هشتم ۱'],
        questions: [
          {
            type: 'mcq4',
            prompt: 'کدام سیاره سرخ است؟',
            options: ['زهره', 'مریخ', 'مشتری', 'زحل'],
            correct: 1,
            score: 2,
          },
          {
            type: 'tf',
            prompt: 'خورشید یک ستاره است.',
            correct: true,
            score: 1,
          },
        ],
      },
    });
    assert.equal(gameActRes.status, 201);
    const gameActId = gameActRes.data.activity.id;
    assert.equal(gameActRes.data.activity.game_template, 'space_war');

    // Verify rendered game HTML injects questions and blocks raw /games/*.html
    const gameHtmlRes = await fetch(`${baseUrl}/api/activities/${gameActId}/game?token=${stu81Token}`);
    assert.equal(gameHtmlRes.status, 200);
    const gameHtml = await gameHtmlRes.text();
    assert.ok(gameHtml.includes('window.GAME_DATA ='));
    assert.ok(gameHtml.includes('کدام سیاره سرخ است؟'));
    assert.ok(gameHtml.includes('FARNO_GAME_PROGRESS'));

    const rawHtmlBlocked = await fetch(`${baseUrl}/games/space_war.html`);
    assert.equal(rawHtmlBlocked.status, 403);
    const fontAllowed = await fetch(`${baseUrl}/games/vazir.ttf`);
    assert.equal(fontAllowed.status, 200);

    // Verify all 18 games render cleanly with injected GAME_DATA
    const { renderGameHtml } = require('../server/services/games');
    const sampleAct = { id: 999, title: 'تست بازی', description: 'توضیح', type: 'mixed' };
    const sampleRows = [
      {
        id: 1,
        type: 'mcq4',
        prompt: 'UniqueTestPrompt_Farno_123',
        options_json: JSON.stringify(['الف', 'ب', 'ج', 'د']),
        correct_json: JSON.stringify(2),
        score: 2,
      },
    ];
    for (const g of gamesRes.data.games) {
      const rendered = renderGameHtml(g.id, sampleAct, sampleRows, { fullname: 'تست', class_name: 'هفتم ۱' });
      assert.ok(rendered && rendered.includes('UniqueTestPrompt_Farno_123'), `Failed injection for ${g.id}`);
      assert.ok(rendered.includes('FARNO_GAME_PROGRESS'), `Missing bridge for ${g.id}`);
    }

    // Record game completion & verify score + repeatable scoring (no answer details leaked)
    const gameDetail = await api(`/api/activities/${gameActId}`, { token: stu81Token });
    const gq1 = gameDetail.data.questions.find((q) => q.question_type === 'mcq4');
    const gq2 = gameDetail.data.questions.find((q) => q.question_type === 'tf');
    const gameDone = await api(`/api/activities/${gameActId}/game-complete`, {
      method: 'POST',
      token: stu81Token,
      body: { answers: { [gq1.id]: 1, [gq2.id]: 0 } }, // mcq idx 1 ('مریخ') & tf idx 0 (true)
    });
    assert.equal(gameDone.status, 201);
    assert.equal(gameDone.data.score, 3);
    assert.equal(gameDone.data.max_score, 3);
    assert.equal(gameDone.data.details, undefined);

    const gameDoneAgain = await api(`/api/activities/${gameActId}/game-complete`, {
      method: 'POST',
      token: stu81Token,
      body: { answers: { [gq1.id]: 1, [gq2.id]: 0 } },
    });
    assert.equal(gameDoneAgain.status, 201);
    assert.equal(gameDoneAgain.data.score, 3);
    assert.equal(gameDoneAgain.data.details, undefined);

    console.log('14) Testing admin password reset, student self password change & admin dry-run test-grade...');
    const resetRes = await api(`/api/admin/users/${aliId}/password`, {
      method: 'PUT',
      token: adminToken,
      body: { password: 'newpass99' },
    });
    assert.equal(resetRes.status, 200);

    // Old password fails, new password succeeds
    const oldLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'ali_r', password: 'password123' },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'ali_r', password: 'newpass99' },
    });
    assert.equal(newLogin.status, 200);

    // Student changes own password from profile
    const selfChange = await api('/api/me/password', {
      method: 'PUT',
      token: newLogin.data.token,
      body: { current_password: 'newpass99', new_password: 'mysecret77' },
    });
    assert.equal(selfChange.status, 200);

    const finalLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'ali_r', password: 'mysecret77' },
    });
    assert.equal(finalLogin.status, 200);

    // Admin dry-run test-grade does NOT save to attempts table
    const attemptsBefore = await api(`/api/admin/attempts/${gameActId}`, { token: adminToken });
    const countBefore = attemptsBefore.data.attempts.length;

    const testGrade = await api(`/api/admin/activities/${gameActId}/test-grade`, {
      method: 'POST',
      token: adminToken,
      body: { answers: { [gq1.id]: 1, [gq2.id]: true } },
    });
    assert.equal(testGrade.status, 200);
    assert.equal(testGrade.data.test_mode, true);
    assert.equal(testGrade.data.score, 3);
    assert.equal(testGrade.data.max_score, 3);

    const attemptsAfter = await api(`/api/admin/attempts/${gameActId}`, { token: adminToken });
    assert.equal(attemptsAfter.data.attempts.length, countBefore);

    console.log('15) Testing random game question order, profile auto-fill bridge & canvas summary scoring...');
    const { buildGameData } = require('../server/services/games');
    const manyRows = Array.from({ length: 8 }, (_, idx) => ({
      id: idx + 1,
      type: 'tf',
      prompt: `Q_${idx + 1}`,
      options_json: null,
      correct_json: 'true',
      score: 1,
    }));
    const orderSignatures = new Set();
    for (let i = 0; i < 12; i++) {
      const gd = buildGameData({ id: 77, title: 'تست', type: 'mixed' }, manyRows, {
        fullname: 'رضا امینی',
        class_name: 'هشتم ۱',
      });
      orderSignatures.add(gd.questions.map((q) => q.questionId).join(','));
    }
    assert.ok(orderSignatures.size > 1, 'Expected randomized question orders across game entries');

    // Verify rendered HTML includes auto-fill/hide profile script & FARNO_GAME_FINISHED bridge
    const carGameAct = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'رالی ریاضی',
        type: 'mcq4',
        game_template: 'car_race_quiz',
        class_names: ['هشتم ۱'],
        questions: [
          { prompt: 'سوال ۱', options: ['۱', '۲', '۳', '۴'], correct: 0, score: 2 },
          { prompt: 'سوال ۲', options: ['۱', '۲', '۳', '۴'], correct: 1, score: 2 },
          { prompt: 'سوال ۳', options: ['۱', '۲', '۳', '۴'], correct: 2, score: 2 },
          { prompt: 'سوال ۴', options: ['۱', '۲', '۳', '۴'], correct: 3, score: 2 },
        ],
      },
    });
    assert.equal(carGameAct.status, 201);
    const carActId = carGameAct.data.activity.id;

    const carHtmlRes = await fetch(`${baseUrl}/api/activities/${carActId}/game?token=${stu81Token}`);
    const carHtml = await carHtmlRes.text();
    assert.ok(carHtml.includes('autoFillAndHideProfileForms'));
    assert.ok(carHtml.includes('FARNO_GAME_FINISHED'));
    assert.ok(carHtml.includes('رضا امینی'));

    // Canvas summary fallback scoring (3 out of 4 = 75% of 8 = 6)
    const canvasComplete = await api(`/api/activities/${carActId}/game-complete`, {
      method: 'POST',
      token: stu81Token,
      body: { answers: {}, game_summary: { correct_count: 3, total_questions: 4 } },
    });
    assert.equal(canvasComplete.status, 201);
    assert.equal(canvasComplete.data.score, 6);
    assert.equal(canvasComplete.data.max_score, 8);
    assert.equal(canvasComplete.data.percentage, 75);

    console.log('16) Testing multi-teacher accounts, permissions & cross-teacher student visibility...');
    const t1Res = await api('/api/admin/teachers', {
      method: 'POST',
      token: adminToken,
      body: { fullname: 'استاد احمدی', username: 'ahmadi', password: 'tpass1' },
    });
    assert.equal(t1Res.status, 201);
    const t1Id = t1Res.data.teacher.id;

    const t2Res = await api('/api/admin/teachers', {
      method: 'POST',
      token: adminToken,
      body: { fullname: 'استاد حسینی', username: 'hosseini', password: 'tpass2' },
    });
    assert.equal(t2Res.status, 201);
    const t2Id = t2Res.data.teacher.id;

    const t1Login = await api('/api/login', {
      method: 'POST',
      body: { username: 'ahmadi', password: 'tpass1' },
    });
    assert.equal(t1Login.status, 200);
    assert.equal(t1Login.data.user.role, 'teacher');
    const t1Token = t1Login.data.token;

    const t2Login = await api('/api/login', {
      method: 'POST',
      body: { username: 'hosseini', password: 'tpass2' },
    });
    const t2Token = t2Login.data.token;

    // Teacher CANNOT manage teachers, classes, or student passwords/classes (403)
    assert.equal((await api('/api/admin/teachers', { token: t1Token })).status, 403);
    assert.equal(
      (await api('/api/admin/classes', { method: 'POST', token: t1Token, body: { name: 'کلاس غیرمجاز' } })).status,
      403
    );
    assert.equal(
      (await api(`/api/admin/users/${aliId}/password`, { method: 'PUT', token: t1Token, body: { password: '9999' } })).status,
      403
    );
    assert.equal(
      (await api(`/api/admin/users/${aliId}/class`, { method: 'PUT', token: t1Token, body: { class_name: 'هشتم ۱' } })).status,
      403
    );

    // Teacher CAN view students & stats
    const t1Students = await api('/api/admin/users', { token: t1Token });
    assert.equal(t1Students.status, 200);
    assert.ok(t1Students.data.users.length >= 2);

    // Teacher CANNOT attach activity to non-existent class (400)
    const t1BadClassAct = await api('/api/admin/activities', {
      method: 'POST',
      token: t1Token,
      body: {
        title: 'فعالیت کلاس ناموجود',
        type: 'tf',
        class_names: ['کلاس تخیلی ۹۹'],
        questions: [{ prompt: 'تست', correct: true, score: 1 }],
      },
    });
    assert.equal(t1BadClassAct.status, 400);

    // Both teachers design activities for existing class هشتم ۱
    const t1ActRes = await api('/api/admin/activities', {
      method: 'POST',
      token: t1Token,
      body: {
        title: 'آزمون علوم استاد احمدی',
        type: 'tf',
        class_names: ['هشتم ۱'],
        questions: [{ prompt: 'آب در ۱۰۰ درجه می‌جوشد.', correct: true, score: 2 }],
      },
    });
    assert.equal(t1ActRes.status, 201);
    const t1ActId = t1ActRes.data.activity.id;

    const t2ActRes = await api('/api/admin/activities', {
      method: 'POST',
      token: t2Token,
      body: {
        title: 'آزمون ریاضی استاد حسینی',
        type: 'tf',
        class_names: ['هشتم ۱'],
        questions: [{ prompt: 'عدد ۲ اول است.', correct: true, score: 2 }],
      },
    });
    assert.equal(t2ActRes.status, 201);
    const t2ActId = t2ActRes.data.activity.id;

    // Teacher 1 sees ONLY their own activities (NOT Teacher 2's or Admin's!)
    const t1OwnActs = await api('/api/admin/activities', { token: t1Token });
    assert.equal(t1OwnActs.status, 200);
    assert.deepEqual(
      t1OwnActs.data.activities.map((a) => a.id),
      [t1ActId]
    );

    const t2OwnActs = await api('/api/admin/activities', { token: t2Token });
    assert.equal(t2OwnActs.status, 200);
    assert.deepEqual(
      t2OwnActs.data.activities.map((a) => a.id),
      [t2ActId]
    );

    // Teacher 1 CANNOT view, test, view attempts, edit, or delete Teacher 2's activity (403)
    assert.equal((await api(`/api/admin/activities/${t2ActId}`, { token: t1Token })).status, 403);
    assert.equal((await api(`/api/admin/attempts/${t2ActId}`, { token: t1Token })).status, 403);
    assert.equal(
      (await api(`/api/admin/activities/${t2ActId}/test-grade`, { method: 'POST', token: t1Token, body: { answers: {} } })).status,
      403
    );
    assert.equal(
      (await api(`/api/admin/activities/${t2ActId}`, { method: 'PUT', token: t1Token, body: { title: 'تغییر' } })).status,
      403
    );
    assert.equal((await api(`/api/admin/activities/${t2ActId}`, { method: 'DELETE', token: t1Token })).status, 403);

    // Student in هشتم ۱ sees BOTH teachers' activities with creator_name!
    const stu81All = await api('/api/activities', { token: stu81Token });
    const foundT1 = stu81All.data.activities.find((a) => a.id === t1ActId);
    const foundT2 = stu81All.data.activities.find((a) => a.id === t2ActId);
    assert.ok(foundT1 && foundT1.creator_name === 'استاد احمدی');
    assert.ok(foundT2 && foundT2.creator_name === 'استاد حسینی');

    // Admin resets Teacher 1 password and deletes Teacher 2 (Teacher 2's activity stays visible)
    assert.equal(
      (await api(`/api/admin/teachers/${t1Id}/password`, { method: 'PUT', token: adminToken, body: { password: 'newtpass' } })).status,
      200
    );
    assert.equal((await api('/api/login', { method: 'POST', body: { username: 'ahmadi', password: 'newtpass' } })).status, 200);
    assert.equal((await api(`/api/admin/teachers/${t2Id}`, { method: 'DELETE', token: adminToken })).status, 200);

    const stu81AfterDelTeacher = await api('/api/activities', { token: stu81Token });
    assert.ok(stu81AfterDelTeacher.data.activities.some((a) => a.id === t2ActId));

    console.log('17) Testing Excel student template download, validation preview, and bulk import...');
    // Teacher CANNOT download template or import students (403)
    const teacherTplRes = await fetch(`${baseUrl}/api/admin/students/template`, {
      headers: { Authorization: `Bearer ${t1Token}` },
    });
    assert.equal(teacherTplRes.status, 403);

    // Admin downloads ready-to-fill RTL Excel template
    const adminTplRes = await fetch(`${baseUrl}/api/admin/students/template`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminTplRes.status, 200);
    assert.ok(
      (adminTplRes.headers.get('content-type') || '').includes(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )
    );
    const tplBuf = Buffer.from(await adminTplRes.arrayBuffer());
    assert.ok(tplBuf.length > 1000, 'Template Excel buffer should be non-empty');

    const buildExcelForm = (buf, filename, extra = {}) => {
      const fd = new FormData();
      fd.append(
        'file',
        new Blob([buf], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        filename
      );
      for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
      return fd;
    };

    // Teacher CANNOT import students (403)
    const teacherImpRes = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t1Token}` },
      body: buildExcelForm(tplBuf, 'farno-students-template.xlsx'),
    });
    assert.equal(teacherImpRes.status, 403);

    // Dry-run preview of downloaded template
    const dryRes = await fetch(`${baseUrl}/api/admin/students/import?dryRun=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: buildExcelForm(tplBuf, 'farno-students-template.xlsx'),
    });
    assert.equal(dryRes.status, 200);
    const dryData = await dryRes.json();
    assert.equal(dryData.valid, true);
    assert.equal(dryData.dryRun, true);
    assert.equal(dryData.students.length, 3);
    assert.equal(dryData.summary.new_count, 3);
    assert.equal(dryData.students[0].student_code, '14051001');
    assert.equal(dryData.students[0].first_name, 'علی');
    assert.equal(dryData.students[0].last_name, 'رضایی');
    assert.equal(dryData.students[0].father_name, 'محمد');
    assert.equal(dryData.students[0].mobile, '09121234567');
    assert.ok(dryData.students[0].class_name.length > 0);

    // Actual import — newly imported students start unactivated (Mode A)
    const impRes = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: buildExcelForm(tplBuf, 'farno-students-template.xlsx', {
        update_existing: 'true',
      }),
    });
    assert.equal(impRes.status, 201);
    const impData = await impRes.json();
    assert.equal(impData.valid, true);
    assert.equal(impData.created_count, 3);
    assert.equal(impData.updated_count, 0);

    // Before activating via class invite link+code, direct login MUST be blocked (403)
    const unactivatedLogin = await api('/api/login', {
      method: 'POST',
      body: { username: '۱۴۰۵۱۰۰۱', password: '14051001' },
    });
    assert.equal(unactivatedLogin.status, 403);

    // Fetch class invite link & code for the first template student's class
    const clsListAfterExcel = await api('/api/admin/classes', { token: adminToken });
    const stu1ClassName = dryData.students[0].class_name;
    const stu2ClassName = dryData.students[1].class_name;
    const cls1Obj = clsListAfterExcel.data.classes.find((c) => c.name === stu1ClassName);
    const cls2Obj = clsListAfterExcel.data.classes.find((c) => c.name === stu2ClassName);
    assert.ok(cls1Obj && cls1Obj.invite_token && cls1Obj.invite_code);

    // Clean /join/:token route serves SPA HTML
    const joinPageRes = await fetch(`${baseUrl}/join/${cls1Obj.invite_token}`);
    assert.equal(joinPageRes.status, 200);
    assert.ok((await joinPageRes.text()).includes('invite-form'));

    // Public GET /api/invite/:token returns class_name & invite_active WITHOUT leaking invite_code
    const pubInviteRes = await api(`/api/invite/${cls1Obj.invite_token}`);
    assert.equal(pubInviteRes.status, 200);
    assert.equal(pubInviteRes.data.class_name, stu1ClassName);
    assert.equal(pubInviteRes.data.invite_active, true);
    assert.equal(pubInviteRes.data.invite_code, undefined);

    // Wrong invite code rejected (400)
    assert.equal(
      (
        await api('/api/invite/join', {
          method: 'POST',
          body: { invite_token: cls1Obj.invite_token, invite_code: 'WRONG9', student_code: '14051001' },
        })
      ).status,
      400
    );

    // Unknown student NOT in Excel roster rejected (404)
    assert.equal(
      (
        await api('/api/invite/join', {
          method: 'POST',
          body: { invite_token: cls1Obj.invite_token, invite_code: cls1Obj.invite_code, student_code: '99999999' },
        })
      ).status,
      404
    );

    // Student belonging to class 1 CANNOT join via class 2's invite (403)
    if (cls2Obj && cls2Obj.name !== cls1Obj.name) {
      assert.equal(
        (
          await api('/api/invite/join', {
            method: 'POST',
            body: { invite_token: cls2Obj.invite_token, invite_code: cls2Obj.invite_code, student_code: '14051001' },
          })
        ).status,
        403
      );
    }

    // Valid Excel student joins via class invite link + code (with Persian digits!)
    const excelJoinRes = await api('/api/invite/join', {
      method: 'POST',
      body: {
        invite_token: cls1Obj.invite_token,
        invite_code: cls1Obj.invite_code.toLowerCase(),
        student_code: '۱۴۰۵۱۰۰۱',
      },
    });
    assert.equal(excelJoinRes.status, 200);
    assert.equal(excelJoinRes.data.user.is_activated, true);
    assert.equal(excelJoinRes.data.user.must_set_password, true);

    // Student selects personal password in Profile WITHOUT needing current_password
    const firstSetPass = await api('/api/me/password', {
      method: 'PUT',
      token: excelJoinRes.data.token,
      body: { new_password: 'mySecret77' },
    });
    assert.equal(firstSetPass.status, 200);
    assert.equal(firstSetPass.data.user.must_set_password, false);

    // Now imported student CAN log in using Persian digits and their personal password
    const excelStuLogin = await api('/api/login', {
      method: 'POST',
      body: { username: '۱۴۰۵۱۰۰۱', password: 'mySecret77' },
    });
    assert.equal(excelStuLogin.status, 200);
    assert.equal(excelStuLogin.data.user.role, 'student');
    assert.equal(excelStuLogin.data.user.fullname, 'علی رضایی');

    // Re-import with update_existing=true updates profile without resetting existing password
    const reImpUpdateRes = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: buildExcelForm(tplBuf, 'farno-students-template.xlsx', {
        update_existing: 'true',
      }),
    });
    assert.equal(reImpUpdateRes.status, 201);
    const reImpUpdateData = await reImpUpdateRes.json();
    assert.equal(reImpUpdateData.created_count, 0);
    assert.equal(reImpUpdateData.updated_count, 3);

    // Existing personal password must still work (not overwritten)
    const excelStuLoginAgain = await api('/api/login', {
      method: 'POST',
      body: { username: '14051001', password: 'mySecret77' },
    });
    assert.equal(excelStuLoginAgain.status, 200);

    // Admin toggles class invite OFF -> second student cannot join while inactive (403)
    const toggleOffRes = await api(`/api/admin/classes/${cls2Obj.id}/invite`, {
      method: 'PUT',
      token: adminToken,
      body: { invite_active: false },
    });
    assert.equal(toggleOffRes.status, 200);
    assert.equal(toggleOffRes.data.class.invite_active, false);

    assert.equal(
      (
        await api('/api/invite/join', {
          method: 'POST',
          body: { invite_token: cls2Obj.invite_token, invite_code: cls2Obj.invite_code, student_code: '14051002' },
        })
      ).status,
      403
    );

    // Admin regenerates class invite -> old token returns 404, new token+code activates student 2!
    const regenRes = await api(`/api/admin/classes/${cls2Obj.id}/invite/regenerate`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(regenRes.status, 200);
    const newTok = regenRes.data.class.invite_token;
    const newCode = regenRes.data.class.invite_code;
    assert.notEqual(newTok, cls2Obj.invite_token);

    assert.equal((await api(`/api/invite/${cls2Obj.invite_token}`)).status, 404);
    const stu2ExcelJoin = await api('/api/invite/join', {
      method: 'POST',
      body: { invite_token: newTok, invite_code: newCode, student_code: '14051002' },
    });
    assert.equal(stu2ExcelJoin.status, 200);

    // Re-import with update_existing=false skips existing rows
    const reImpSkipRes = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: buildExcelForm(tplBuf, 'farno-students-template.xlsx', {
        update_existing: 'false',
      }),
    });
    assert.equal(reImpSkipRes.status, 201);
    const reImpSkipData = await reImpSkipRes.json();
    assert.equal(reImpSkipData.created_count, 0);
    assert.equal(reImpSkipData.updated_count, 0);
    assert.equal(reImpSkipData.skipped_count, 3);

    // Admin users list exposes all new profile & activation columns
    const usersAfterExcel = await api('/api/admin/users', { token: adminToken });
    assert.equal(usersAfterExcel.status, 200);
    const importedStu = usersAfterExcel.data.users.find((u) => u.student_code === '14051001');
    assert.ok(importedStu, 'Imported student should appear in /api/admin/users');
    assert.equal(importedStu.first_name, 'علی');
    assert.equal(importedStu.last_name, 'رضایی');
    assert.equal(importedStu.father_name, 'محمد');
    assert.equal(importedStu.mobile, '09121234567');
    assert.equal(importedStu.is_activated, true);
    assert.equal(importedStu.must_set_password, false);

    // Invalid UTF-8 CSV file returns 400 with structured row-level errors list
    const badCsv = Buffer.from(
      'کد دانش‌آموزی,نام,نام خانوادگی,نام پدر,شماره موبایل,کلاس\n14059999,,احمدی,رضا,09120001122,\n',
      'utf8'
    );
    const badImpRes = await fetch(`${baseUrl}/api/admin/students/import?dryRun=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: buildExcelForm(badCsv, 'bad.csv'),
    });
    assert.equal(badImpRes.status, 400);
    const badImpData = await badImpRes.json();
    assert.equal(badImpData.valid, false);
    assert.ok(Array.isArray(badImpData.errors) && badImpData.errors.length === 2);
    assert.ok(badImpData.errors.some((e) => e.includes('نام')));
    assert.ok(badImpData.errors.some((e) => e.includes('کلاس')));

    console.log('18) Testing fair attempts-aware leaderboard ranking (1-try beats multi-try)...');
    const fairClassRes = await api('/api/admin/classes', {
      method: 'POST',
      token: adminToken,
      body: { name: 'کلاس عدالت' },
    });
    assert.equal(fairClassRes.status, 201);

    const retryAce = await provisionStudentViaInvite({
      firstName: 'تلاشگر',
      lastName: 'دوم',
      studentCode: 'fair_retry',
      className: 'کلاس عدالت',
      password: 'password123',
    });
    const fastAce = await provisionStudentViaInvite({
      firstName: 'نابغه',
      lastName: 'اول',
      studentCode: 'fair_fast',
      className: 'کلاس عدالت',
      password: 'password123',
    });

    const fairActRes = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون سنجش عدالت لیدربورد',
        type: 'tf',
        class_names: ['کلاس عدالت'],
        questions: [{ prompt: '۵ + ۵ = ۱۰', correct: true, score: 10 }],
      },
    });
    assert.equal(fairActRes.status, 201);
    const fairActId = fairActRes.data.activity.id;
    const fairQId = (await api(`/api/activities/${fairActId}`, { token: fastAce.token })).data.questions[0].id;

    // retryAce takes 2 tries: try 1 = 0/10, try 2 = 10/10
    assert.equal((await api(`/api/activities/${fairActId}/submit`, { method: 'POST', token: retryAce.token, body: { answers: { [fairQId]: false } } })).status, 201);
    assert.equal((await api(`/api/activities/${fairActId}/submit`, { method: 'POST', token: retryAce.token, body: { answers: { [fairQId]: true } } })).status, 201);

    // fastAce takes 1 try: try 1 = 10/10
    assert.equal((await api(`/api/activities/${fairActId}/submit`, { method: 'POST', token: fastAce.token, body: { answers: { [fairQId]: true } } })).status, 201);

    const fairLb = await api('/api/ladderboard?class_name=' + encodeURIComponent('کلاس عدالت'), { token: fastAce.token });
    assert.equal(fairLb.status, 200);
    assert.equal(fairLb.data.entries.length, 2);
    assert.equal(fairLb.data.entries[0].username, 'fair_fast');
    assert.equal(fairLb.data.entries[0].total_score, 10);
    assert.equal(fairLb.data.entries[0].attempts_to_best, 1);
    assert.equal(fairLb.data.entries[1].username, 'fair_retry');
    assert.equal(fairLb.data.entries[1].total_score, 10);
    assert.equal(fairLb.data.entries[1].attempts_to_best, 2);

    const fairLbPct = await api('/api/ladderboard?sort=percentage&class_name=' + encodeURIComponent('کلاس عدالت'), { token: fastAce.token });
    assert.equal(fairLbPct.data.entries[0].username, 'fair_fast');

    console.log('19) Testing open teacher self-registration, public game share links, scoring & isolation...');
    const regTeacher1 = await api('/api/teachers/register', {
      method: 'POST',
      body: {
        fullname: 'مریم کریمی',
        username: 'maryam.math',
        password: 'teachPass123',
        subject: 'ریاضی',
      },
    });
    assert.equal(regTeacher1.status, 201);
    assert.equal(regTeacher1.data.user.role, 'teacher');
    assert.equal(regTeacher1.data.user.subject, 'ریاضی');
    const openT1Token = regTeacher1.data.token;

    // Duplicate teacher username rejected (409)
    assert.equal(
      (
        await api('/api/teachers/register', {
          method: 'POST',
          body: { fullname: 'تکراری', username: 'MARYAM.MATH', password: 'teachPass123' },
        })
      ).status,
      409
    );

    // Second independent teacher signs up
    const regTeacher2 = await api('/api/teachers/register', {
      method: 'POST',
      body: { fullname: 'حسین رضوی', username: 'hossein.en', password: 'teachPass456', subject: 'زبان انگلیسی' },
    });
    assert.equal(regTeacher2.status, 201);
    const openT2Token = regTeacher2.data.token;

    // Teacher 1 creates a game activity without any school class
    const t1GameAct = await api('/api/admin/activities', {
      method: 'POST',
      token: openT1Token,
      body: {
        title: 'مسابقه فضایی جدول ضرب',
        description: 'بازی آزاد بدون نیاز به ثبت‌نام دانش‌آموز',
        type: 'mixed',
        game_template: 'space_war',
        class_names: [],
        questions: [
          { type: 'mcq4', prompt: '۷ × ۸ چند است؟', options: ['۵۴', '۵۶', '۵۸', '۶۴'], correct: 1, score: 5 },
          { type: 'tf', prompt: '۹ × ۹ برابر ۸۱ است.', correct: true, score: 5 },
        ],
      },
    });
    assert.equal(t1GameAct.status, 201);
    const pubActId = t1GameAct.data.activity.id;
    const shareCode = t1GameAct.data.activity.share_code;
    assert.ok(shareCode && shareCode.length >= 6);
    assert.equal(t1GameAct.data.activity.share_url, `/play/${shareCode}`);

    // Clean /play/:code HTML page loads
    const playPageRes = await fetch(`${baseUrl}/play/${shareCode}`);
    assert.equal(playPageRes.status, 200);
    assert.ok((await playPageRes.text()).includes('player-start-form'));

    // Public GET /api/play/:code returns activity + sanitized questions (NO correct keys!)
    const pubMetaRes = await api(`/api/play/${shareCode}`);
    assert.equal(pubMetaRes.status, 200);
    assert.equal(pubMetaRes.data.activity.title, 'مسابقه فضایی جدول ضرب');
    assert.equal(pubMetaRes.data.activity.teacher_name, 'مریم کریمی');
    assert.equal(pubMetaRes.data.questions.length, 2);
    for (const q of pubMetaRes.data.questions) {
      assert.equal(q.correct, undefined);
      assert.equal(q.correct_json, undefined);
    }

    // Public GET /api/play/:code/game renders injected HTML game with student name
    const pubGameHtmlRes = await fetch(
      `${baseUrl}/api/play/${shareCode}/game?student_name=${encodeURIComponent('آرش کاظمی')}&student_group=${encodeURIComponent('هفتم الف')}`
    );
    assert.equal(pubGameHtmlRes.status, 200);
    const pubGameHtml = await pubGameHtmlRes.text();
    assert.ok(pubGameHtml.includes('window.GAME_DATA'));
    assert.ok(pubGameHtml.includes('آرش کاظمی'));

    // Student 1 completes game via public link (full score 10/10)
    const q1 = pubMetaRes.data.questions.find((q) => q.question_type === 'mcq4');
    const q2 = pubMetaRes.data.questions.find((q) => q.question_type === 'tf');
    const pubScore1 = await api(`/api/play/${shareCode}/game-complete`, {
      method: 'POST',
      body: {
        student_name: 'آرش کاظمی',
        student_group: 'هفتم الف',
        answers: { [q1.id]: 1, [q2.id]: 0 },
      },
    });
    assert.equal(pubScore1.status, 201);
    assert.equal(pubScore1.data.score, 10);
    assert.equal(pubScore1.data.max_score, 10);
    assert.equal(pubScore1.data.percentage, 100);
    assert.equal(pubScore1.data.rank, 1);

    // Student 2 submits partial score (5/10) via standard submit
    const pubScore2 = await api(`/api/play/${shareCode}/submit`, {
      method: 'POST',
      body: {
        student_name: 'نیما حسینی',
        student_group: 'هفتم ب',
        answers: { [q1.id]: 1, [q2.id]: false },
      },
    });
    assert.equal(pubScore2.status, 201);
    assert.equal(pubScore2.data.score, 5);
    assert.equal(pubScore2.data.rank, 2);
    assert.equal(pubScore2.data.leaderboard.length, 2);
    assert.equal(pubScore2.data.leaderboard[0].student_name, 'آرش کاظمی');

    // Teacher 1 sees public stats, public attempts, and can export Excel (.xlsx)
    const t1Stats = await api('/api/admin/stats', { token: openT1Token });
    assert.equal(t1Stats.status, 200);
    assert.equal(t1Stats.data.public_attempts, 2);
    assert.equal(t1Stats.data.public_players, 2);
    assert.equal(t1Stats.data.recent_public_attempts.length, 2);

    const t1PubAttempts = await api(`/api/admin/activities/${pubActId}/public-attempts`, { token: openT1Token });
    assert.equal(t1PubAttempts.status, 200);
    assert.equal(t1PubAttempts.data.attempts.length, 2);

    const t1ExportRes = await fetch(`${baseUrl}/api/admin/activities/${pubActId}/public-attempts/export`, {
      headers: { Authorization: `Bearer ${openT1Token}` },
    });
    assert.equal(t1ExportRes.status, 200);
    assert.ok(t1ExportRes.headers.get('content-type').includes('spreadsheetml'));

    // Teacher 2 is strictly blocked from accessing or deleting Teacher 1's activity / scores (403)
    assert.equal((await api(`/api/admin/activities/${pubActId}/public-attempts`, { token: openT2Token })).status, 403);
    assert.equal((await api(`/api/admin/public-attempts/${pubScore2.data.attempt_id}`, { method: 'DELETE', token: openT2Token })).status, 403);
    assert.equal((await api(`/api/admin/activities/${pubActId}/regenerate-share-code`, { method: 'POST', token: openT2Token })).status, 403);

    // Teacher 1 can delete an attempt and regenerate share code
    assert.equal((await api(`/api/admin/public-attempts/${pubScore2.data.attempt_id}`, { method: 'DELETE', token: openT1Token })).status, 200);
    const shareRegenRes = await api(`/api/admin/activities/${pubActId}/regenerate-share-code`, { method: 'POST', token: openT1Token });
    assert.equal(shareRegenRes.status, 200);
    assert.notEqual(shareRegenRes.data.share_code, shareCode);
    assert.equal((await api(`/api/play/${shareCode}`)).status, 404);
    assert.equal((await api(`/api/play/${shareRegenRes.data.share_code}`)).status, 200);

    console.log('✅ ALL API & LOGIC TESTS PASSED SUCCESSFULLY!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeDb();
  }
}

runTests().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});
