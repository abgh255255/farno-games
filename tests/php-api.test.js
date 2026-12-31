/**
 * End-to-End Test Suite for Standalone PHP Backend (php-host/)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function waitForServer(baseUrl, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch (_) {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('PHP built-in server did not become ready in time');
}

async function runPhpTests() {
  const tmpDb = path.join(os.tmpdir(), `farno-php-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  const port = 18765 + Math.floor(Math.random() * 1000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const phpRoot = path.join(__dirname, '..', 'php-host');

  const proc = spawn('php', ['-S', `127.0.0.1:${port}`, 'index.php'], {
    cwd: phpRoot,
    env: { ...process.env, FARNO_DB_PATH: tmpDb },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrLog = '';
  proc.stderr.on('data', (chunk) => { stderrLog += chunk.toString(); });

  async function api(urlPath, { method = 'GET', token = null, body = null } = {}) {
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== null) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  try {
    await waitForServer(baseUrl);
    console.log('PHP-1) Health check, static assets & security blocks...');
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.app, 'farno-lms-php');

    assert.equal((await fetch(`${baseUrl}/styles/main.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/games/vazir.ttf`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/data/farno.db`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/api-src/db.php`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/games/basketball.html`)).status, 403);

    console.log('PHP-2) Default admin login & disabled self-registration...');
    const adminLogin = await api('/api/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;

    const regBlocked = await api('/api/register', {
      method: 'POST',
      body: { fullname: 'تست', username: 'test1', password: '1234', class_name: 'هفتم ۱' },
    });
    assert.equal(regBlocked.status, 403);

    console.log('PHP-3) Pure-PHP XLSX template download & student Excel import...');
    const tplRes = await fetch(`${baseUrl}/api/admin/students/template`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(tplRes.status, 200);
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());
    assert.ok(tplBuf.length > 500 && tplBuf[0] === 0x50 && tplBuf[1] === 0x4b, 'Must be valid ZIP/XLSX binary');

    const fdDry = new FormData();
    fdDry.append('file', new Blob([tplBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'template.xlsx');
    const dryRes = await fetch(`${baseUrl}/api/admin/students/import?dryRun=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fdDry,
    });
    assert.equal(dryRes.status, 200);
    const dryData = await dryRes.json();
    assert.equal(dryData.valid, true);
    assert.equal(dryData.students.length, 3);
    assert.equal(dryData.students[0].student_code, '14051001');
    assert.equal(dryData.students[0].first_name, 'علی');

    const fdImp = new FormData();
    fdImp.append('file', new Blob([tplBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'template.xlsx');
    const impRes = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fdImp,
    });
    assert.equal(impRes.status, 201);
    const impData = await impRes.json();
    assert.equal(impData.created_count, 3);

    // Unactivated student cannot log in directly (403)
    assert.equal(
      (await api('/api/login', { method: 'POST', body: { username: '14051001', password: '14051001' } })).status,
      403
    );

    console.log('PHP-4) Class invite link + code activation, profile password setup & anti-hijack...');
    const classesRes = await api('/api/admin/classes', { token: adminToken });
    const stu1Class = dryData.students[0].class_name;
    const clsObj = classesRes.data.classes.find((c) => c.name === stu1Class);
    assert.ok(clsObj && clsObj.invite_token && clsObj.invite_code);

    const joinPage = await fetch(`${baseUrl}/join/${clsObj.invite_token}`);
    assert.equal(joinPage.status, 200);
    assert.ok((await joinPage.text()).includes('invite-form'));

    const joinRes = await api('/api/invite/join', {
      method: 'POST',
      body: { invite_token: clsObj.invite_token, invite_code: clsObj.invite_code, student_code: '۱۴۰۵۱۰۰۱' },
    });
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.data.user.must_set_password, true);

    const setPass = await api('/api/me/password', {
      method: 'PUT',
      token: joinRes.data.token,
      body: { new_password: 'phpPass88' },
    });
    assert.equal(setPass.status, 200);
    assert.equal(setPass.data.user.must_set_password, false);

    // Anti-hijack check (409)
    assert.equal(
      (await api('/api/invite/join', {
        method: 'POST',
        body: { invite_token: clsObj.invite_token, invite_code: clsObj.invite_code, student_code: '14051001' },
      })).status,
      409
    );

    // Login with personal password
    const stu1Login = await api('/api/login', {
      method: 'POST',
      body: { username: '۱۴۰۵۱۰۰۱', password: 'phpPass88' },
    });
    assert.equal(stu1Login.status, 200);
    const stu1Token = stu1Login.data.token;

    console.log('PHP-5) Second student in same class + activity + game injection + fair attempts leaderboard...');
    const csv2 = Buffer.from(
      `کد دانش‌آموزی,نام,نام خانوادگی,نام پدر,شماره موبایل,کلاس\n14051099,رضا,سریع,کریم,09123334455,${stu1Class}\n`,
      'utf8'
    );
    const fd2 = new FormData();
    fd2.append('file', new Blob([csv2], { type: 'text/csv' }), 's2.csv');
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/students/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: fd2,
      })).status,
      201
    );
    const s2Join = await api('/api/invite/join', {
      method: 'POST',
      body: { invite_token: clsObj.invite_token, invite_code: clsObj.invite_code, student_code: '14051099' },
    });
    assert.equal(s2Join.status, 200);
    await api('/api/me/password', { method: 'PUT', token: s2Join.data.token, body: { new_password: 'phpPass99' } });
    const stu2Token = s2Join.data.token;

    const gamesRes = await api('/api/games');
    assert.equal(gamesRes.status, 200);
    assert.ok(gamesRes.data.games.length >= 18);

    const actRes = await api('/api/admin/activities', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'آزمون ریاضی PHP',
        type: 'mixed',
        class_names: [stu1Class],
        game_template: 'basketball',
        questions: [
          { type: 'tf', prompt: '۲ × ۵ = ۱۰', correct: true, score: 5 },
          { type: 'short', prompt: 'پایتخت ایران؟', correct: 'تهران', score: 5 },
        ],
      },
    });
    assert.equal(actRes.status, 201);
    const actId = actRes.data.activity.id;

    // Game HTML injection works in PHP
    const gameHtmlRes = await fetch(`${baseUrl}/api/activities/${actId}/game?token=${encodeURIComponent(stu1Token)}`);
    assert.equal(gameHtmlRes.status, 200);
    const gameHtml = await gameHtmlRes.text();
    assert.ok(gameHtml.includes('window.GAME_DATA'));
    assert.ok(gameHtml.includes('FARNO_GAME_FINISHED'));

    const stuAct = await api(`/api/activities/${actId}`, { token: stu1Token });
    const tfQ = stuAct.data.questions.find((q) => q.question_type === 'tf');
    const shortQ = stuAct.data.questions.find((q) => q.question_type === 'short');

    // stu1 takes 2 attempts: first 5/10, second 10/10
    const sub1a = await api(`/api/activities/${actId}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [tfQ.id]: true, [shortQ.id]: 'اصفهان' } },
    });
    assert.equal(sub1a.status, 201);
    assert.equal(sub1a.data.score, 5);

    const sub1b = await api(`/api/activities/${actId}/submit`, {
      method: 'POST',
      token: stu1Token,
      body: { answers: { [tfQ.id]: true, [shortQ.id]: '  تهران ' } },
    });
    assert.equal(sub1b.status, 201);
    assert.equal(sub1b.data.score, 10);

    // stu2 gets 10/10 on the FIRST try!
    const sub2 = await api(`/api/activities/${actId}/submit`, {
      method: 'POST',
      token: stu2Token,
      body: { answers: { [tfQ.id]: true, [shortQ.id]: 'تهران' } },
    });
    assert.equal(sub2.status, 201);
    assert.equal(sub2.data.score, 10);

    // Fair Leaderboard: stu2 (10/10 in 1 try) MUST beat stu1 (10/10 in 2 tries)!
    const lb = await api(`/api/ladderboard?class_name=${encodeURIComponent(stu1Class)}`, { token: stu1Token });
    assert.equal(lb.status, 200);
    assert.equal(lb.data.entries[0].username, '14051099');
    assert.equal(lb.data.entries[0].total_score, 10);
    assert.equal(lb.data.entries[0].attempts_to_best, 1);
    assert.equal(lb.data.entries[1].username, '14051001');
    assert.equal(lb.data.entries[1].total_score, 10);
    assert.equal(lb.data.entries[1].attempts_to_best, 2);

    // Report card matches best score + attempts_to_best
    const rep = await api('/api/report', { token: stu1Token });
    assert.equal(rep.status, 200);
    assert.equal(rep.data.summary.total_score, 10);
    assert.equal(rep.data.summary.attempts_to_best, 2);
    assert.equal(rep.data.summary.class_rank, 2);

    console.log('PHP-6) Teacher account creation & per-teacher activity isolation...');
    const tCreate = await api('/api/admin/teachers', {
      method: 'POST',
      token: adminToken,
      body: { fullname: 'استاد کریمی', username: 'karimi', password: 'tpass' },
    });
    assert.equal(tCreate.status, 201);
    const tLogin = await api('/api/login', { method: 'POST', body: { username: 'karimi', password: 'tpass' } });
    assert.equal(tLogin.status, 200);
    // Teacher cannot see admin's activity or download Excel template
    const tActs = await api('/api/admin/activities', { token: tLogin.data.token });
    assert.equal(tActs.data.activities.length, 0);
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/students/template`, { headers: { Authorization: `Bearer ${tLogin.data.token}` } })).status,
      403
    );

    console.log('✅ ALL PHP STANDALONE BACKEND TESTS PASSED SUCCESSFULLY!');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 200));
    try { fs.unlinkSync(tmpDb); } catch (_) {}
    try { fs.unlinkSync(`${tmpDb}-wal`); } catch (_) {}
    try { fs.unlinkSync(`${tmpDb}-shm`); } catch (_) {}
  }
}

runPhpTests().catch((err) => {
  console.error('❌ PHP TEST FAILED:', err);
  process.exit(1);
});
