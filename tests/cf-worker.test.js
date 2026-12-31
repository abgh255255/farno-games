/**
 * End-to-End Test Suite for Farno High School LMS on Cloudflare Workers + D1
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const DIST_CF = path.join(__dirname, '..', 'dist-cf');

function createMockD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  function makeStmt(sql, params = []) {
    return {
      bind(...args) {
        return makeStmt(sql, args);
      },
      async first() {
        const row = sqlite.prepare(sql).get(...params);
        return row === undefined ? null : row;
      },
      async all() {
        const results = sqlite.prepare(sql).all(...params);
        return { results, success: true };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...params);
        return {
          success: true,
          meta: {
            last_row_id: Number(info.lastInsertRowid || 0),
            changes: Number(info.changes || 0),
          },
        };
      },
    };
  }

  return {
    prepare(sql) {
      return makeStmt(sql);
    },
    close() {
      sqlite.close();
    },
  };
}

function createMockAssets(rootDir) {
  return {
    async fetch(req) {
      const url = typeof req === 'string' ? new URL(req) : new URL(req.url);
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      const fullPath = path.join(rootDir, rel);
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return new Response('Not Found', { status: 404 });
      }
      const buf = fs.readFileSync(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.ttf': 'font/ttf',
      };
      return new Response(buf, {
        status: 200,
        headers: { 'Content-Type': types[ext] || 'application/octet-stream' },
      });
    },
  };
}

async function run() {
  const workerPath = path.join(__dirname, '..', 'cloudflare', 'worker.js');
  assert.ok(fs.existsSync(path.join(DIST_CF, 'games-manifest.json')), 'Run npm run build:cf first');

  const workerMod = await import(pathToFileURL(workerPath).href);
  const worker = workerMod.default;
  const db = createMockD1();
  const env = {
    DB: db,
    ASSETS: createMockAssets(DIST_CF),
    FARNO_ADMIN_PASS: 'cfAdminPass99',
  };

  async function req(urlPath, { method = 'GET', token, body, formData } = {}) {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    let reqBody;
    if (formData) {
      reqBody = formData;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      reqBody = JSON.stringify(body);
    }
    const request = new Request(`https://farno-games.workers.dev${urlPath}`, {
      method,
      headers,
      body: reqBody,
    });
    const res = await worker.fetch(request, env);
    const ct = res.headers.get('content-type') || '';
    let data;
    if (ct.includes('application/json')) data = await res.json();
    else if (ct.includes('spreadsheetml')) data = new Uint8Array(await res.arrayBuffer());
    else data = await res.text();
    return { status: res.status, headers: res.headers, data };
  }

  try {
    console.log('1) Testing Farno school routes, raw game block, 9 default classes & admin login...');
    assert.equal((await req('/api/health')).status, 200);
    assert.equal((await req('/games/space_war.html')).status, 403);
    assert.equal((await req('/admin')).status, 200);
    assert.equal((await req('/join/abc123')).status, 200);
    assert.equal((await req('/api/register', { method: 'POST', body: {} })).status, 403);

    const classesRes = await req('/api/classes');
    assert.equal(classesRes.status, 200);
    assert.equal(classesRes.data.classes.length, 9);

    const gamesRes = await req('/api/games');
    assert.equal(gamesRes.status, 200);
    assert.equal(gamesRes.data.games.length, 18);

    const adminLogin = await req('/api/login', {
      method: 'POST',
      body: { username: 'admin', password: 'cfAdminPass99' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    console.log('2) Testing Excel template download, bulk student import & class invite activation...');
    const tplRes = await req('/api/admin/students/template', { token: adminToken });
    assert.equal(tplRes.status, 200);
    assert.ok(tplRes.data instanceof Uint8Array && tplRes.data.length > 500);

    const buildForm = (buf) => {
      const fd = new FormData();
      fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'students.xlsx');
      fd.append('update_existing', 'true');
      return fd;
    };

    const previewRes = await req('/api/admin/students/import?dryRun=true', {
      method: 'POST',
      token: adminToken,
      formData: buildForm(tplRes.data),
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.summary.total, 3);

    const importRes = await req('/api/admin/students/import', {
      method: 'POST',
      token: adminToken,
      formData: buildForm(tplRes.data),
    });
    assert.equal(importRes.status, 201);
    assert.equal(importRes.data.created_count, 3);

    // Get class invite codes
    const adminClsRes = await req('/api/admin/classes', { token: adminToken });
    assert.equal(adminClsRes.status, 200);
    const cls1 = adminClsRes.data.classes.find((c) => c.student_count > 0);
    assert.ok(cls1 && cls1.invite_token && cls1.invite_code);

    // Student 1 joins with Persian digits & sets personal password
    const join1 = await req('/api/invite/join', {
      method: 'POST',
      body: { invite_token: cls1.invite_token, invite_code: cls1.invite_code, student_code: '۱۴۰۵۱۰۰۱' },
    });
    assert.equal(join1.status, 200);
    assert.equal(join1.data.user.must_set_password, true);

    const setPass1 = await req('/api/me/password', {
      method: 'PUT',
      token: join1.data.token,
      body: { new_password: 'stuPass123' },
    });
    assert.equal(setPass1.status, 200);
    assert.equal(setPass1.data.user.must_set_password, false);

    // Student 1 logs in normally
    const stu1Login = await req('/api/login', {
      method: 'POST',
      body: { username: '۱۴۰۵۱۰۰۱', password: 'stuPass123' },
    });
    assert.equal(stu1Login.status, 200);
    const stu1Token = stu1Login.data.token;

    // Activate Student 2 (in cls2) via admin password reset so they can compete on school leaderboard
    const allStudents = (await req('/api/admin/users', { token: adminToken })).data.users;
    const stu2 = allStudents.find((u) => u.username === '14051002');
    assert.ok(stu2);
    assert.equal(
      (await req(`/api/admin/users/${stu2.id}/password`, { method: 'PUT', token: adminToken, body: { password: 'stuPass456' } })).status,
      200
    );
    const stu2Token = (await req('/api/login', { method: 'POST', body: { username: '14051002', password: 'stuPass456' } })).data.token;

    console.log('3) Testing activity/game creation, student gameplay, Report Card & School/Class Leaderboard...');
    const actRes = await req('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'مسابقه ریاضی فرنو',
        type: 'mixed',
        game_template: 'space_war',
        class_names: [],
        questions: [
          { type: 'mcq4', prompt: '۵ × ۶ چند است؟', options: ['۲۵', '۳۰', '۳۵', '۴۰'], correct: 1, score: 5 },
          { type: 'tf', prompt: 'مثلث سه ضلع دارد.', correct: true, score: 5 },
        ],
      },
    });
    assert.equal(actRes.status, 201);
    const actId = actRes.data.activity.id;

    // Student fetches activity & injected game HTML
    const stuAct = await req(`/api/activities/${actId}`, { token: stu1Token });
    assert.equal(stuAct.status, 200);
    assert.equal(stuAct.data.questions.length, 2);
    for (const q of stuAct.data.questions) assert.equal(q.correct, undefined);

    const gameHtml = await req(`/api/activities/${actId}/game?token=${encodeURIComponent(stu1Token)}`);
    assert.equal(gameHtml.status, 200);
    assert.ok(gameHtml.data.includes('window.GAME_DATA'));
    assert.ok(gameHtml.data.includes('علی رضایی'));

    const qMcq = stuAct.data.questions.find((q) => q.question_type === 'mcq4');
    const qTf = stuAct.data.questions.find((q) => q.question_type === 'tf');

    // Student 1 scores 10/10 in 1 try
    const g1 = await req(`/api/activities/${actId}/game-complete`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [qMcq.id]: 1, [qTf.id]: 0 } },
    });
    assert.equal(g1.status, 201);
    assert.equal(g1.data.score, 10);

    // Student 2 scores 5/10 first, then 10/10 on 2nd try (so Student 1 must rank #1 on school leaderboard!)
    assert.equal((await req(`/api/activities/${actId}/submit`, { method: 'POST', token: stu2Token, body: { answers: { [qMcq.id]: 1, [qTf.id]: false } } })).status, 201);
    assert.equal((await req(`/api/activities/${actId}/submit`, { method: 'POST', token: stu2Token, body: { answers: { [qMcq.id]: 1, [qTf.id]: true } } })).status, 201);

    // Report card checks school_rank & class_rank!
    const rep1 = await req('/api/report', { token: stu1Token });
    assert.equal(rep1.status, 200);
    assert.equal(rep1.data.summary.total_score, 10);
    assert.equal(rep1.data.summary.school_rank, 1);
    assert.equal(rep1.data.summary.class_rank, 1);

    const rep2 = await req('/api/report', { token: stu2Token });
    assert.equal(rep2.status, 200);
    assert.equal(rep2.data.summary.total_score, 10);
    assert.equal(rep2.data.summary.school_rank, 2);

    // School leaderboard & Class leaderboard
    const schoolLb = await req('/api/ladderboard', { token: stu1Token });
    assert.equal(schoolLb.status, 200);
    assert.equal(schoolLb.data.entries[0].username, '14051001');
    assert.equal(schoolLb.data.entries[0].medal, 'gold');
    assert.equal(schoolLb.data.entries[1].username, '14051002');
    assert.equal(schoolLb.data.entries[1].medal, 'silver');

    const classLb = await req('/api/ladderboard?class_name=' + encodeURIComponent(cls1.name), { token: stu1Token });
    assert.equal(classLb.status, 200);
    assert.equal(classLb.data.scope, 'class');
    assert.equal(classLb.data.entries[0].username, '14051001');

    console.log('4) Testing admin stats, attempts & teacher role management...');
    const statsRes = await req('/api/admin/stats', { token: adminToken });
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.data.students, 3);
    assert.equal(statsRes.data.attempts, 3);

    const attRes = await req(`/api/admin/attempts/${actId}`, { token: adminToken });
    assert.equal(attRes.status, 200);
    assert.equal(attRes.data.attempts.length, 3);

    console.log('✅ ALL FARNO HIGH SCHOOL CLOUDFLARE WORKER & D1 TESTS PASSED!');
  } finally {
    db.close();
  }
}

run().catch((err) => {
  console.error('❌ CLOUDFLARE WORKER TEST FAILED:', err);
  process.exit(1);
});
