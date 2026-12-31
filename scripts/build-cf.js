/**
 * Zero-dependency build script for Cloudflare Pages (Output: dist-cf/)
 * Run: node scripts/build-cf.js
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const GAMES_DIR = path.join(ROOT, 'games');
const CF_SRC_DIR = path.join(ROOT, 'cloudflare');
const OUT_DIR = path.join(ROOT, 'dist-cf');

const GAME_ICONS = {
  activity1: '📘',
  angry_bird: '🐦',
  basketball: '🏀',
  basketball_quiz: '🏀',
  billiards_quiz: '🎱',
  bird_hunting: '🎯',
  car_race_quiz: '🏎️',
  fishing_quiz: '🎣',
  foosball_quiz: '⚽',
  football_penalty: '🥅',
  galaxy_shooter: '🌌',
  hidden_quest: '🔍',
  penalty_night: '🌙',
  pingpong_quiz: '🏓',
  space_war: '🚀',
  topdown_adventure: '🗺️',
  turbo_racer: '🏁',
  wise_owl: '🦉',
};

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function extractGameTitle(filePath, fallbackId) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    const match = head.match(/<title>([\s\S]*?)<\/title>/i);
    if (match && match[1].trim()) return match[1].trim();
  } catch {
    // ignore
  }
  return fallbackId;
}

function build() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1) Copy static frontend from public/
  copyDir(PUBLIC_DIR, OUT_DIR);

  // 2) Copy games/ + generate games-manifest.json
  const gamesOut = path.join(OUT_DIR, 'games');
  copyDir(GAMES_DIR, gamesOut);

  const gameFiles = fs
    .readdirSync(GAMES_DIR)
    .filter((f) => f.toLowerCase().endsWith('.html'))
    .sort((a, b) => a.localeCompare(b));

  const manifest = gameFiles.map((filename) => {
    const id = filename.replace(/\.html$/i, '');
    return {
      id,
      filename,
      title: extractGameTitle(path.join(GAMES_DIR, filename), id),
      icon: GAME_ICONS[id] || '🎮',
    };
  });

  fs.writeFileSync(path.join(OUT_DIR, 'games-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  // 3) Copy Cloudflare Worker + lib modules into dist-cf/_worker.js and dist-cf/_lib/
  const libOut = path.join(OUT_DIR, '_lib');
  copyDir(path.join(CF_SRC_DIR, 'lib'), libOut);

  const workerSrc = fs
    .readFileSync(path.join(CF_SRC_DIR, 'worker.js'), 'utf8')
    .replace(/from '\.\/lib\//g, "from './_lib/");
  fs.writeFileSync(path.join(OUT_DIR, '_worker.js'), workerSrc, 'utf8');

  console.log(`✅ Built Cloudflare Pages bundle in dist-cf/ (${manifest.length} games + _worker.js)`);
}

build();
