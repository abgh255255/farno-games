/**
 * End-to-End Test Suite for the Cloudflare Pages Worker (dist-cf/_worker.js)
 * Simulates Cloudflare D1 binding using node:sqlite + Cloudflare ASSETS binding over dist-cf/.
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
  assert.ok(fs.existsSync(path.join(DIST_CF, 'games-manifest.json')), 'dist-cf/games-manifest.json missing — run npm run build:cf first');

  const workerMod = await import(pathToFileURL(workerPath).href);
  const worker = workerMod.default;
  const db = createMockD1();
  const env = {
    DB: db,
    ASSETS: createMockAssets(DIST_CF),
    FARNO_ADMIN_PASS: 'cfAdminPass99',
  };

  async function req(urlPath, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const request = new Request(`https://farno.pages.dev${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const res = await worker.fetch(request, env);
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  }

  try {
    console.log('1) Testing Cloudflare Worker health, static routes & raw game protection...');
    assert.equal((await req('/api/health')).status, 200);
    assert.equal((await req('/games/space_war.html')).status, 403);
    assert.equal((await req('/play')).status, 200);
    assert.equal((await req('/admin')).status, 200);

    const gamesRes = await req('/api/games');
    assert.equal(gamesRes.status, 200);
    assert.equal(gamesRes.data.games.length, 18);

    console.log('2) Testing D1 auto-schema, default admin login & open teacher signup...');
    const adminLogin = await req('/api/login', {
      method: 'POST',
      body: { username: 'admin', password: 'cfAdminPass99' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');

    const t1Reg = await req('/api/teachers/register', {
      method: 'POST',
      body: { fullname: 'زهرا نادری', username: 'zahra.cf', password: 'secret123', subject: 'علوم' },
    });
    assert.equal(t1Reg.status, 201);
    const t1Token = t1Reg.data.token;

    const t2Reg = await req('/api/teachers/register', {
      method: 'POST',
      body: { fullname: 'امیر طاهری', username: 'amir.cf', password: 'secret456', subject: 'ادبیات' },
    });
    assert.equal(t2Reg.status, 201);
    const t2Token = t2Reg.data.token;

    console.log('3) Testing activity creation, JSON import, all 18 games injection & public play...');
    const actRes = await req('/api/admin/activities', {
      method: 'POST',
      token: t1Token,
      body: {
        title: 'چالش علوم هفتم',
        description: 'بازی فضایی با امتیازدهی زنده',
        type: 'mixed',
        game_template: 'space_war',
        questions: [
          { type: 'mcq4', prompt: 'سیاره سرخ کدام است؟', options: ['مریخ', 'زهره', 'مشتری', 'عطارد'], correct: 0, score: 4 },
          { type: 'tf', prompt: 'آب در دمای ۱۰۰ درجه می‌جوشد.', correct: true, score: 3 },
          { type: 'short', prompt: 'پایتخت ایران؟', correct: 'تهران', score: 3 },
        ],
      },
    });
    assert.equal(actRes.status, 201);
    const actId = actRes.data.activity.id;
    const shareCode = actRes.data.activity.share_code;
    assert.ok(shareCode && shareCode.length >= 6);

    // Public metadata does NOT leak answers
    const playMeta = await req(`/api/play/${shareCode}`);
    assert.equal(playMeta.status, 200);
    assert.equal(playMeta.data.activity.teacher_name, 'زهرا نادری');
    assert.equal(playMeta.data.questions.length, 3);
    for (const q of playMeta.data.questions) {
      assert.equal(q.correct, undefined);
      assert.ok(q.question_type);
    }

    // Public game HTML injection works
    const gameHtmlRes = await req(
      `/api/play/${shareCode}/game?student_name=${encodeURIComponent('پارسا اکبری')}&student_group=${encodeURIComponent('هفتم ۱')}`
    );
    assert.equal(gameHtmlRes.status, 200);
    assert.ok(gameHtmlRes.data.includes('window.GAME_DATA'));
    assert.ok(gameHtmlRes.data.includes('پارسا اکبری'));

    // Submit score via game-complete
    const qMcq = playMeta.data.questions.find((q) => q.question_type === 'mcq4');
    const qTf = playMeta.data.questions.find((q) => q.question_type === 'tf');
    const qShort = playMeta.data.questions.find((q) => q.question_type === 'short');

    const s1 = await req(`/api/play/${shareCode}/game-complete`, {
      method: 'POST',
      body: {
        student_name: 'پارسا اکبری',
        student_group: 'هفتم ۱',
        answers: { [qMcq.id]: 0, [qTf.id]: 0, [qShort.id]: 0 },
      },
    });
    assert.equal(s1.status, 201);
    assert.equal(s1.data.score, 10);
    assert.equal(s1.data.percentage, 100);
    assert.equal(s1.data.rank, 1);

    // Submit score via standard quiz submit with Persian normalization
    const s2 = await req(`/api/play/${shareCode}/submit`, {
      method: 'POST',
      body: {
        student_name: 'کیان مرادی',
        student_group: 'هفتم ۲',
        answers: { [qMcq.id]: 0, [qTf.id]: false, [qShort.id]: '  تهران ' },
      },
    });
    assert.equal(s2.status, 201);
    assert.equal(s2.data.score, 7);
    assert.equal(s2.data.rank, 2);
    assert.equal(s2.data.leaderboard.length, 2);

    console.log('4) Testing teacher dashboard stats, isolation, CSV export & share-code regen...');
    const t1Stats = await req('/api/admin/stats', { token: t1Token });
    assert.equal(t1Stats.status, 200);
    assert.equal(t1Stats.data.activities, 1);
    assert.equal(t1Stats.data.public_attempts, 2);
    assert.equal(t1Stats.data.public_players, 2);

    const exportRes = await req(`/api/admin/activities/${actId}/public-attempts/export`, { token: t1Token });
    assert.equal(exportRes.status, 200);
    assert.ok(exportRes.headers.get('content-type').includes('text/csv'));
    assert.ok(exportRes.data.includes('پارسا اکبری'));

    // Cross-teacher isolation strictly enforced
    assert.equal((await req(`/api/admin/activities/${actId}`, { token: t2Token })).status, 403);
    assert.equal((await req(`/api/admin/activities/${actId}/public-attempts`, { token: t2Token })).status, 403);
    assert.equal((await req(`/api/admin/public-attempts/${s2.data.attempt_id}`, { method: 'DELETE', token: t2Token })).status, 403);

    // Teacher 1 deletes attempt & regenerates code
    assert.equal((await req(`/api/admin/public-attempts/${s2.data.attempt_id}`, { method: 'DELETE', token: t1Token })).status, 200);
    const regen = await req(`/api/admin/activities/${actId}/regenerate-share-code`, { method: 'POST', token: t1Token });
    assert.equal(regen.status, 200);
    assert.notEqual(regen.data.share_code, shareCode);
    assert.equal((await req(`/api/play/${shareCode}`)).status, 404);
    assert.equal((await req(`/api/play/${regen.data.share_code}`)).status, 200);

    console.log('✅ ALL CLOUDFLARE PAGES WORKER & D1 TESTS PASSED SUCCESSFULLY!');
  } finally {
    db.close();
  }
}

run().catch((err) => {
  console.error('❌ CLOUDFLARE WORKER TEST FAILED:', err);
  process.exit(1);
});
