const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.join(__dirname, '..');
const LIARA_STORAGE_DIR = path.join(PROJECT_ROOT, 'storage');

function getPersistentBaseDir() {
  if (process.env.FARNO_DATA_DIR && process.env.FARNO_DATA_DIR.trim()) {
    return path.resolve(process.env.FARNO_DATA_DIR.trim());
  }
  if (fs.existsSync(LIARA_STORAGE_DIR)) {
    return LIARA_STORAGE_DIR;
  }
  return null;
}

function getDefaultDbPath() {
  if (process.env.FARNO_DB_PATH && process.env.FARNO_DB_PATH.trim()) {
    return path.resolve(process.env.FARNO_DB_PATH.trim());
  }
  const base = getPersistentBaseDir();
  if (base) {
    return path.join(base, 'farno.db');
  }
  return path.join(__dirname, 'data', 'farno.db');
}

function getUploadsDir() {
  if (process.env.FARNO_UPLOADS_DIR && process.env.FARNO_UPLOADS_DIR.trim()) {
    return path.resolve(process.env.FARNO_UPLOADS_DIR.trim());
  }
  const base = getPersistentBaseDir();
  if (base) {
    return path.join(base, 'uploads');
  }
  return path.join(__dirname, 'uploads');
}

function getSecretsDir() {
  const base = getPersistentBaseDir();
  if (base) return base;
  return path.join(__dirname, 'data');
}

module.exports = {
  PROJECT_ROOT,
  LIARA_STORAGE_DIR,
  getPersistentBaseDir,
  getDefaultDbPath,
  getUploadsDir,
  getSecretsDir,
};
