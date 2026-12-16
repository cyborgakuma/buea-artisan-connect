const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });

const { verifyToken, requireAdmin, JWT_SECRET } = require('./middleware/auth');

const TOKEN_SECRET = process.env.JWT_SECRET || JWT_SECRET;

const app = express();
app.use(cors());
app.use(express.json());

const pool = mysql.createPool({
  host: process.env.TIDB_HOST,
  port: Number(process.env.TIDB_PORT) || 4000,
  user: process.env.TIDB_USER,
  password: process.env.TIDB_PASSWORD,
  database: process.env.TIDB_DATABASE || 'buea_artisans',
  ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  waitForConnections: true,
  connectionLimit: 10
});

// --- Telemetry & Session Helpers ---
function getClientIp(req) {
  const raw =
    req.headers['x-vercel-forwarded-for'] ||
    req.headers['x-forwarded-for'] ||
    req.socket?.remoteAddress ||
    'unknown';
  return String(raw).split(',')[0].trim();
}

function parseDeviceLabel(ua = '') {
  const os = /Android/i.test(ua) ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
    : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS/i.test(ua) ? 'macOS'
    : /Linux/i.test(ua) ? 'Linux'
    : 'Unknown OS';

  const browser = /Edg\//i.test(ua) ? 'Edge'
    : /Chrome\//i.test(ua) ? 'Chrome'
    : /Firefox\//i.test(ua) ? 'Firefox'
    : /Safari\//i.test(ua) ? 'Safari'
    : 'Other';

  return `${browser} · ${os}`;
}

function sanitizeData(value, depth = 0) {
  if (depth > 3 || value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeData(v, depth + 1));
  if (typeof value !== 'object') return value;

  const clean = {};
  for (const [key, val] of Object.entries(value)) {
    if (/pass|token|secret|jwt|authorization|cookie/i.test(key)) {
      clean[key] = '[REDACTED]';
    } else {
      clean[key] = sanitizeData(val, depth + 1);
    }
  }
  return clean;
}

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

async function logActivity({
  userId = null,
  sessionId = null,
  eventType = 'API_REQUEST',
  method = null,
  path = null,
  statusCode = null,
  durationMs = null,
  req = null,
  metadata = null,
}) {
  try {
    const ip = req ? getClientIp(req) : null;
    const ua = req ? String(req.headers['user-agent'] || '').slice(0, 512) : null;
    await pool.query(
      `INSERT INTO activity_logs
       (user_id, session_id, event_type, method, path, status_code, duration_ms, ip_address, user_agent, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        sessionId,
        eventType,
        method,
        path,
        statusCode,
        durationMs,
        ip,
        ua,
        metadata ? JSON.stringify(sanitizeData(metadata)) : null,
      ]
    );
  } catch (err) {
    console.error('logActivity failed:', err.message);
  }
}

async function createUserSession(user, req, eventType, extraMeta = {}) {
  const sessionId = crypto.randomUUID();
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 512);
  await pool.query(
    `INSERT INTO user_sessions (session_id, user_id, role, ip_address, user_agent, device_label)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [sessionId, user.id, user.role, getClientIp(req), userAgent, parseDeviceLabel(userAgent)]
  );
  await logActivity({
    userId: user.id,
    sessionId,
    eventType,
    method: req.method,
    path: req.originalUrl,
    statusCode: 200,
    req,
    metadata: { role: user.role, ...extraMeta },
  });
  req._activityLogged = true;
  return sessionId;
}

// Passively reads Bearer token so non-protected routes still attribute actions to the logged-in user
function attachUserIfPresent(req, res, next) {
  const rawToken = extractBearerToken(req);
  if (rawToken && !req.user) {
    try {
      req.user = jwt.verify(rawToken, TOKEN_SECRET);
    } catch {
      // Leave req.user unset for missing/expired tokens on public routes
    }
  }
  next();
}

// Wraps your existing verifyToken middleware to check user_sessions & support Force Logout
async function verifyActiveSession(req, res, next) {
  verifyToken(req, res, async (err) => {
    if (err) return next(err);
    try {
      if (dbReady) await dbReady;
      const rawToken = extractBearerToken(req);
      const sid = req.user?.sid || (rawToken ? jwt.decode(rawToken)?.sid : null) || null;
      if (sid) {
        req.user = { ...req.user, sid };
        const [sessionRows] = await pool.query(
          'SELECT is_active FROM user_sessions WHERE session_id = ? LIMIT 1',
          [sid]
        );
        if (!sessionRows.length || !sessionRows[0].is_active) {
          return res.status(401).json({ error: 'Session expired or revoked by admin.' });
        }
        await pool.query(
          'UPDATE user_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE session_id = ?',
          [sid]
        );
      }
      next();
    } catch (sessionErr) {
      res.status(500).json({ error: 'Session verification failed: ' + sessionErr.message });
    }
  });
}

app.use(attachUserIfPresent);

// Automatic logger for all /api/* traffic (skips CORS preflight, health & live-monitor polls)
app.use((req, res, next) => {
  if (
    req.method === 'OPTIONS' ||
    req.path === '/api/health' ||
    req.path.startsWith('/api/admin/live-monitor')
  ) {
    return next();
  }
  const start = Date.now();
  res.on('finish', () => {
    if (req._activityLogged && res.statusCode < 400) return;
    logActivity({
      userId: req.user?.id || null,
      sessionId: req.user?.sid || null,
      eventType: res.statusCode >= 400 ? 'HTTP_ERROR' : 'API_REQUEST',
      method: req.method,
      path: req.originalUrl.slice(0, 255),
      statusCode: res.statusCode,
      durationMs: Date.now() - start,
      req,
      metadata:
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
          ? { body: req.body, query: req.query }
          : Object.keys(req.query || {}).length
          ? { query: req.query }
          : null,
    });
  });
  next();
});

// Auto-verify tables and seed working demo accounts on startup
async function initDatabase() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        full_name VARCHAR(120) NOT NULL,
        phone VARCHAR(25) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM('CUSTOMER', 'ARTISAN', 'ADMIN') NOT NULL DEFAULT 'CUSTOMER',
        quarter VARCHAR(60) NOT NULL,
        landmark_note VARCHAR(255),
        trade_category ENUM('ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'PAINTING') DEFAULT NULL,
        is_verified BOOLEAN NOT NULL DEFAULT FALSE,
        is_available BOOLEAN NOT NULL DEFAULT TRUE,
        wallet_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        earnings_balance DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS jobs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        customer_id INT NOT NULL,
        artisan_id INT NOT NULL,
        category ENUM('ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'PAINTING') NOT NULL,
        description TEXT NOT NULL,
        quarter VARCHAR(60) NOT NULL,
        landmark_note VARCHAR(255),
        offered_price DECIMAL(12, 2) NOT NULL,
        status ENUM('PENDING', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED') NOT NULL DEFAULT 'PENDING',
        payment_status ENUM('UNPAID', 'CONFIRMED') NOT NULL DEFAULT 'UNPAID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES users(id),
        FOREIGN KEY (artisan_id) REFERENCES users(id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        job_id INT NOT NULL UNIQUE,
        gross_amount DECIMAL(12, 2) NOT NULL,
        platform_fee DECIMAL(12, 2) NOT NULL,
        net_artisan_amount DECIMAL(12, 2) NOT NULL,
        method ENUM('MOMO', 'ORANGE_MONEY', 'CASH') NOT NULL DEFAULT 'MOMO',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (job_id) REFERENCES jobs(id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS reviews (
        id INT AUTO_INCREMENT PRIMARY KEY,
        job_id INT NOT NULL UNIQUE,
        reviewer_id INT NOT NULL,
        artisan_id INT NOT NULL,
        rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (job_id) REFERENCES jobs(id),
        FOREIGN KEY (reviewer_id) REFERENCES users(id),
        FOREIGN KEY (artisan_id) REFERENCES users(id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        admin_id INT NOT NULL,
        action_type VARCHAR(60) NOT NULL,
        target_table VARCHAR(60) NOT NULL,
        target_id INT,
        details TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (admin_id) REFERENCES users(id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        session_id VARCHAR(64) PRIMARY KEY,
        user_id INT NOT NULL,
        role VARCHAR(32) DEFAULT 'CUSTOMER',
        ip_address VARCHAR(64),
        user_agent VARCHAR(512),
        device_label VARCHAR(128),
        current_path VARCHAR(255) DEFAULT '/',
        is_active TINYINT(1) DEFAULT 1,
        login_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        logout_at DATETIME NULL,
        INDEX idx_sessions_active (is_active, last_seen_at),
        INDEX idx_sessions_user (user_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        session_id VARCHAR(64) NULL,
        event_type VARCHAR(64) NOT NULL,
        method VARCHAR(16) NULL,
        path VARCHAR(255) NULL,
        status_code INT NULL,
        duration_ms INT NULL,
        ip_address VARCHAR(64) NULL,
        user_agent VARCHAR(512) NULL,
        metadata_json JSON NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_logs_created (created_at),
        INDEX idx_logs_user (user_id)
      )
    `);

    // Generate real bcrypt hashes so logins work immediately
    const adminHash = await bcrypt.hash('AdminBuea2026!', 10);
    const userHash = await bcrypt.hash('UserBuea2026!', 10);

    const seedUsers = [
      ['System Admin (Lawrence)', '670000001', adminHash, 'ADMIN', 'Buma', 'HQ Command Center', null, true],
      ['Ndi Clarisse (Customer)', '670000002', userHash, 'CUSTOMER', 'Molyko', 'Beside UB Junction', null, true],
      ['Tabi Boris (Electrician)', '670000003', userHash, 'ARTISAN', 'Bonduma', 'Near Salvation Army', 'ELECTRICAL', true],
      ['Mbah Desmond (Plumber)', '670000004', userHash, 'ARTISAN', 'Molyko', 'Behind Mile 17 Park', 'PLUMBING', false],
      ['Achu Kelvin (Carpenter)', '670000005', userHash, 'ARTISAN', 'Great Soppo', 'Opposite Catholic Church', 'CARPENTRY', true]
    ];

    for (const u of seedUsers) {
      await pool.query(
        `INSERT INTO users (full_name, phone, password_hash, role, quarter, landmark_note, trade_category, is_verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = VALUES(role)`,
        u
      );
    }
    console.log('TiDB Cloud connected & tables/accounts verified.');
  } catch (err) {
    console.error('Database initialization error:', err.message);
  }
}

// ==========================================
// 1. HEALTH & USER AUTH ROUTES
// ==========================================
app.get('/api/health', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT COUNT(*) AS users FROM users');
    res.json({ ok: true, database: 'TiDB Cloud', users: rows[0].users });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    if (dbReady) await dbReady;
    const { full_name, phone, password, role, quarter, landmark_note, trade_category } = req.body;
    if (!['CUSTOMER', 'ARTISAN'].includes(role)) {
      return res.status(400).json({ error: 'Only CUSTOMER or ARTISAN roles can register publicly.' });
    }
    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      `INSERT INTO users (full_name, phone, password_hash, role, quarter, landmark_note, trade_category, is_verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [full_name, phone, hash, role, quarter, landmark_note || '', role === 'ARTISAN' ? trade_category : null, role === 'CUSTOMER']
    );
    await logActivity({
      userId: result.insertId,
      eventType: 'AUTH_REGISTER',
      method: req.method,
      path: req.originalUrl,
      statusCode: 201,
      req,
      metadata: { role, quarter, trade_category: role === 'ARTISAN' ? trade_category : null },
    });
    req._activityLogged = true;
    res.status(201).json({ id: result.insertId, message: 'Registration successful' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    if (dbReady) await dbReady;
    const { phone, password } = req.body;
    const [rows] = await pool.query(`SELECT * FROM users WHERE phone = ? AND role IN ('CUSTOMER','ARTISAN')`, [phone]);
    if (!rows.length) return res.status(401).json({ error: 'Invalid phone or password' });

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid phone or password' });

    const sessionId = await createUserSession(user, req, 'AUTH_LOGIN');
    const token = jwt.sign(
      { id: user.id, role: user.role, name: user.full_name, sid: sessionId },
      TOKEN_SECRET,
      { expiresIn: '12h' }
    );
    res.json({
      token,
      user: { id: user.id, full_name: user.full_name, role: user.role, quarter: user.quarter, is_verified: user.is_verified }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', verifyActiveSession, async (req, res) => {
  try {
    if (req.user?.sid) {
      await pool.query(
        `UPDATE user_sessions
         SET is_active = 0, logout_at = CURRENT_TIMESTAMP
         WHERE session_id = ?`,
        [req.user.sid]
      );
    }
    await logActivity({
      userId: req.user.id,
      sessionId: req.user.sid || null,
      eventType: 'AUTH_LOGOUT',
      method: 'POST',
      path: '/api/auth/logout',
      statusCode: 200,
      req,
    });
    req._activityLogged = true;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/activity/ping', verifyActiveSession, async (req, res) => {
  try {
    const currentPath = String(req.body?.path || '/').slice(0, 255);
    if (req.user?.sid) {
      await pool.query(
        `UPDATE user_sessions
         SET current_path = ?, last_seen_at = CURRENT_TIMESTAMP
         WHERE session_id = ?`,
        [currentPath, req.user.sid]
      );
    }
    await logActivity({
      userId: req.user.id,
      sessionId: req.user.sid || null,
      eventType: 'PAGE_VIEW',
      method: 'POST',
      path: currentPath,
      statusCode: 200,
      req,
      metadata: req.body?.meta || null,
    });
    req._activityLogged = true;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 2. ISOLATED ADMIN LOGIN & MONITOR PORTAL
// ==========================================
app.post('/api/admin/login', async (req, res) => {
  try {
    if (dbReady) await dbReady;
    const { phone, password } = req.body;
    const [rows] = await pool.query(`SELECT * FROM users WHERE phone = ? AND role = 'ADMIN'`, [phone]);
    if (!rows.length) return res.status(401).json({ error: 'Unauthorized: Invalid admin credentials' });

    const admin = rows[0];
    const match = await bcrypt.compare(password, admin.password_hash);
    if (!match) return res.status(401).json({ error: 'Unauthorized: Invalid admin credentials' });

    const sessionId = await createUserSession(admin, req, 'AUTH_LOGIN', { portal: 'admin' });
    const token = jwt.sign(
      { id: admin.id, role: 'ADMIN', name: admin.full_name, sid: sessionId },
      TOKEN_SECRET,
      { expiresIn: '6h' }
    );
    await pool.query(
      `INSERT INTO audit_logs (admin_id, action_type, target_table, target_id, details) VALUES (?, 'ADMIN_LOGIN', 'users', ?, 'Admin authenticated into Command Center')`,
      [admin.id, admin.id]
    );
    res.json({ token, admin: { id: admin.id, full_name: admin.full_name, role: 'ADMIN' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/overview', verifyActiveSession, requireAdmin, async (req, res) => {
  try {
    const [[userStats]] = await pool.query(`
      SELECT COUNT(*) AS total_users,
             SUM(role='ARTISAN') AS total_artisans,
             SUM(role='ARTISAN' AND is_verified=1) AS verified_artisans
      FROM users
    `);
    const [[financeStats]] = await pool.query(`
      SELECT COUNT(*) AS completed_tx,
             COALESCE(SUM(gross_amount), 0) AS gross_volume,
             COALESCE(SUM(platform_fee), 0) AS platform_revenue
      FROM transactions
    `);
    const [users] = await pool.query(`SELECT id, full_name, phone, role, quarter, trade_category, is_verified, created_at FROM users ORDER BY id ASC`);
    const [jobs] = await pool.query(`
      SELECT j.*, c.full_name AS customer_name, a.full_name AS artisan_name
      FROM jobs j JOIN users c ON j.customer_id=c.id JOIN users a ON j.artisan_id=a.id
      ORDER BY j.created_at DESC
    `);
    const [auditLogs] = await pool.query(`
      SELECT l.*, u.full_name AS admin_name FROM audit_logs l JOIN users u ON l.admin_id=u.id
      ORDER BY l.created_at DESC LIMIT 25
    `);
    res.json({ userStats, financeStats, users, jobs, auditLogs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/live-monitor', verifyActiveSession, requireAdmin, async (req, res) => {
  try {
    if (dbReady) await dbReady;
    const limit = Math.min(Math.max(Number(req.query.limit) || 120, 1), 300);
    const { userId, eventType, search } = req.query;

    const [rawUsers] = await pool.query('SELECT * FROM users ORDER BY id DESC');
    const users = rawUsers.map((row) => sanitizeData(row));

    const [sessions] = await pool.query(
      `SELECT session_id, user_id, role, ip_address, user_agent, device_label,
              current_path, is_active, login_at, last_seen_at, logout_at,
              TIMESTAMPDIFF(SECOND, last_seen_at, NOW()) AS seconds_ago
       FROM user_sessions
       ORDER BY is_active DESC, last_seen_at DESC
       LIMIT 200`
    );

    const sessionsWithStatus = sessions.map((s) => {
      let presence = 'offline';
      if (s.is_active) {
        if (s.seconds_ago <= 120) presence = 'online';
        else if (s.seconds_ago <= 900) presence = 'idle';
        else presence = 'stale';
      }
      return { ...s, presence };
    });

    const where = [];
    const params = [];
    if (userId) {
      where.push('user_id = ?');
      params.push(Number(userId));
    }
    if (eventType) {
      where.push('event_type = ?');
      params.push(String(eventType));
    }
    if (search) {
      where.push('(path LIKE ? OR ip_address LIKE ? OR CAST(metadata_json AS CHAR) LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [logs] = await pool.query(
      `SELECT id, user_id, session_id, event_type, method, path, status_code,
              duration_ms, ip_address, user_agent, metadata_json, created_at
       FROM activity_logs
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`,
      [...params, limit]
    );

    const [activityCounts] = await pool.query(
      `SELECT user_id, COUNT(*) AS event_count, MAX(created_at) AS last_event_at
       FROM activity_logs
       WHERE user_id IS NOT NULL
       GROUP BY user_id`
    );
    const countMap = Object.fromEntries(activityCounts.map((r) => [r.user_id, r]));
    const userMap = Object.fromEntries(users.map((u) => [u.id, u]));

    const enrichedUsers = users.map((u) => ({
      ...u,
      _active_sessions: sessionsWithStatus.filter((s) => s.user_id === u.id && s.is_active).length,
      _event_count: countMap[u.id]?.event_count || 0,
      _last_event_at: countMap[u.id]?.last_event_at || null,
    }));

    const [statsRows] = await pool.query(
      `SELECT
         SUM(created_at >= NOW() - INTERVAL 1 HOUR) AS events_last_hour,
         SUM(status_code >= 400 AND created_at >= NOW() - INTERVAL 24 HOUR) AS errors_24h
       FROM activity_logs`
    );

    res.json({
      summary: {
        totalUsers: users.length,
        onlineNow: sessionsWithStatus.filter((s) => s.presence === 'online').length,
        idleNow: sessionsWithStatus.filter((s) => s.presence === 'idle').length,
        activeSessions: sessionsWithStatus.filter((s) => s.is_active).length,
        eventsLastHour: Number(statsRows[0]?.events_last_hour || 0),
        errors24h: Number(statsRows[0]?.errors_24h || 0),
      },
      sessions: sessionsWithStatus.map((s) => ({ ...s, user: userMap[s.user_id] || null })),
      users: enrichedUsers,
      logs: logs.map((l) => ({ ...l, user: userMap[l.user_id] || null })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/sessions/:sessionId/revoke', verifyActiveSession, requireAdmin, async (req, res) => {
  try {
    await pool.query(
      `UPDATE user_sessions
       SET is_active = 0, logout_at = CURRENT_TIMESTAMP
       WHERE session_id = ?`,
      [req.params.sessionId]
    );
    await logActivity({
      userId: req.user.id,
      sessionId: req.user.sid || null,
      eventType: 'ADMIN_REVOKE_SESSION',
      method: 'POST',
      path: req.originalUrl,
      statusCode: 200,
      req,
      metadata: { revokedSessionId: req.params.sessionId },
    });
    req._activityLogged = true;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/logs', verifyActiveSession, requireAdmin, async (req, res) => {
  try {
    await pool.query('DELETE FROM activity_logs');
    req._activityLogged = true;
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/artisans/:id/verify', verifyActiveSession, requireAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const artisanId = req.params.id;
    const { is_verified } = req.body;
    await conn.query(`UPDATE users SET is_verified = ? WHERE id = ? AND role = 'ARTISAN'`, [Boolean(is_verified), artisanId]);
    await conn.query(
      `INSERT INTO audit_logs (admin_id, action_type, target_table, target_id, details) VALUES (?, 'VERIFY_ARTISAN', 'users', ?, ?)`,
      [req.user.id, artisanId, `Set is_verified=${Boolean(is_verified)}`]
    );
    await conn.commit();
    res.json({ message: 'Artisan verification updated' });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
});

app.patch('/api/admin/jobs/:id/resolve', verifyActiveSession, requireAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const jobId = req.params.id;
    const { resolution } = req.body;
    await conn.query(`UPDATE jobs SET status = ? WHERE id = ?`, [resolution, jobId]);
    await conn.query(
      `INSERT INTO audit_logs (admin_id, action_type, target_table, target_id, details) VALUES (?, 'RESOLVE_DISPUTE', 'jobs', ?, ?)`,
      [req.user.id, jobId, `Resolved dispute to ${resolution}`]
    );
    await conn.commit();
    res.json({ message: `Job resolved to ${resolution}` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ==========================================
// 3. MARKETPLACE, JOBS, 90/10 LEDGER & REVIEWS
// ==========================================
app.get('/api/artisans', async (req, res) => {
  try {
    const { quarter, trade } = req.query;
    let sql = `
      SELECT u.id, u.full_name, u.quarter, u.landmark_note, u.trade_category, u.is_verified, u.is_available,
             COALESCE(ROUND(AVG(r.rating), 1), 0) AS avg_rating, COUNT(r.id) AS review_count
      FROM users u
      LEFT JOIN reviews r ON r.artisan_id = u.id
      WHERE u.role = 'ARTISAN'
    `;
    const params = [];
    if (quarter) { sql += ' AND u.quarter = ?'; params.push(quarter); }
    if (trade) { sql += ' AND u.trade_category = ?'; params.push(trade); }
    sql += ' GROUP BY u.id ORDER BY u.is_verified DESC, avg_rating DESC';
    const [rows] = await pool.query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/jobs', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT j.id, j.customer_id, j.artisan_id, j.category, j.description, j.quarter, j.landmark_note,
             j.offered_price, j.status, j.payment_status, j.created_at,
             c.full_name AS customer_name,
             CASE WHEN j.status = 'PENDING' THEN 'Hidden until accepted' ELSE c.phone END AS customer_phone,
             a.full_name AS artisan_name,
             t.platform_fee, t.net_artisan_amount, t.method AS payment_method,
             r.rating AS review_rating, r.comment AS review_comment
      FROM jobs j
      JOIN users c ON j.customer_id = c.id
      JOIN users a ON j.artisan_id = a.id
      LEFT JOIN transactions t ON t.job_id = j.id
      LEFT JOIN reviews r ON r.job_id = j.id
      ORDER BY j.created_at DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/jobs', async (req, res) => {
  try {
    const { customer_id = 2, artisan_id, category, description, quarter, landmark_note, offered_price } = req.body;
    const [result] = await pool.query(
      `INSERT INTO jobs (customer_id, artisan_id, category, description, quarter, landmark_note, offered_price)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [customer_id, artisan_id, category, description, quarter, landmark_note, offered_price]
    );
    res.status(201).json({ id: result.insertId, message: 'Job request posted!' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/jobs/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    await pool.query(`UPDATE jobs SET status = ? WHERE id = ?`, [status, req.params.id]);
    res.json({ message: `Job status updated to ${status}` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/jobs/:id/complete', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const jobId = req.params.id;
    const method = req.body.method || 'MOMO';

    const [jobs] = await conn.query('SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!jobs.length) throw new Error('Job not found');
    const gross = Number(jobs[0].offered_price);
    const fee = Number((gross * 0.10).toFixed(2));
    const net = Number((gross - fee).toFixed(2));

    await conn.query(`UPDATE jobs SET status = 'COMPLETED', payment_status = 'CONFIRMED' WHERE id = ?`, [jobId]);
    await conn.query(
      `INSERT INTO transactions (job_id, gross_amount, platform_fee, net_artisan_amount, method) VALUES (?, ?, ?, ?, ?)`,
      [jobId, gross, fee, net, method]
    );
    await conn.commit();
    res.json({ message: 'Payment confirmed & 90/10 split recorded!', gross, fee, net });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
});

app.post('/api/reviews', async (req, res) => {
  try {
    const { job_id, reviewer_id = 2, artisan_id, rating, comment } = req.body;
    await pool.query(
      `INSERT INTO reviews (job_id, reviewer_id, artisan_id, rating, comment) VALUES (?, ?, ?, ?, ?)`,
      [job_id, reviewer_id, artisan_id, rating, comment]
    );
    res.status(201).json({ message: 'Verified review submitted!' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 5000;
const dbReady = initDatabase();

if (!process.env.VERCEL) {
  dbReady.then(() => {
    app.listen(PORT, () => console.log(`Buea Artisan API running on http://localhost:${PORT}`));
  });
}

module.exports = app;