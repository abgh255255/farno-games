const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const { initDatabase } = require('./db');
const { getUploadsDir } = require('./paths');

const authRoutes = require('./routes/auth');
const activitiesRoutes = require('./routes/activities');
const reportRoutes = require('./routes/report');
const ladderboardRoutes = require('./routes/ladderboard');
const adminRoutes = require('./routes/admin');
const publicPlayRoutes = require('./routes/public-play');

function createApp(options = {}) {
  initDatabase(options.dbPath);

  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Ensure uploads folder exists and serve audio files
  const uploadsDir = getUploadsDir();
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  // Serve static assets (e.g. vazir.ttf) from /games while blocking raw unauthenticated .html access
  const gamesDir = path.join(__dirname, '..', 'games');
  if (fs.existsSync(gamesDir)) {
    app.use('/games', (req, res, next) => {
      if (req.path.toLowerCase().endsWith('.html')) {
        return res.status(403).send('دسترسی مستقیم به فایل بازی مجاز نیست.');
      }
      return next();
    });
    app.use('/games', express.static(gamesDir, { index: false }));
  }

  // API routes
  app.use('/api', authRoutes);
  app.use('/api', activitiesRoutes);
  app.use('/api', reportRoutes);
  app.use('/api', ladderboardRoutes);
  app.use('/api', publicPlayRoutes);
  app.use('/api/admin', adminRoutes);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'farno-lms' });
  });

  // Frontend static files
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));

  // Admin & Teacher dashboard clean routes
  app.get(['/admin', '/dashboard', '/teacher'], (_req, res) => {
    res.sendFile(path.join(publicDir, 'admin.html'));
  });

  // Public student game/quiz share link routes
  app.get(['/play', '/play/:code'], (_req, res) => {
    res.sendFile(path.join(publicDir, 'play.html'));
  });

  // Class invite join clean routes (serve student SPA)
  app.get(['/join', '/join/:token'], (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  // 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر API یافت نشد.' });
  });

  // Global error handler (including malformed JSON)
  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'ساختار JSON ارسالی نامعتبر است.' });
    }
    console.error('[Farno Server Error]', err);
    return res.status(err.status || 500).json({
      error: err.message || 'خطای داخلی سرور رخ داد.',
    });
  });

  return app;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`🎓 سامانه آموزشی دبیرستان فرنو روی پورت ${PORT} اجرا شد: http://localhost:${PORT}`);
    console.log(`🔑 ورود مدیر پیش‌فرض: نام کاربری "admin" | رمز عبور "admin123"`);
  });
}

module.exports = { createApp };
