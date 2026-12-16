const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });
console.log('DB Check:', {
  host: process.env.TIDB_HOST,
  user: process.env.TIDB_USER,
  passLength: process.env.TIDB_PASSWORD ? process.env.TIDB_PASSWORD.length : 0
});


const { verifyToken, requireAdmin, JWT_SECRET } = require('./middleware/auth');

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
    res.status(201).json({ id: result.insertId, message: 'Registration successful' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { phone, password } = req.body;
    const [rows] = await pool.query(`SELECT * FROM users WHERE phone = ? AND role IN ('CUSTOMER','ARTISAN')`, [phone]);
    if (!rows.length) return res.status(401).json({ error: 'Invalid phone or password' });

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid phone or password' });

    const token = jwt.sign({ id: user.id, role: user.role, name: user.full_name }, process.env.JWT_SECRET, { expiresIn: '12h' });
    res.json({
      token,
      user: { id: user.id, full_name: user.full_name, role: user.role, quarter: user.quarter, is_verified: user.is_verified }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 2. ISOLATED ADMIN LOGIN & MONITOR PORTAL
// ==========================================
app.post('/api/admin/login', async (req, res) => {
  try {
    const { phone, password } = req.body;
    const [rows] = await pool.query(`SELECT * FROM users WHERE phone = ? AND role = 'ADMIN'`, [phone]);
    if (!rows.length) return res.status(401).json({ error: 'Unauthorized: Invalid admin credentials' });

    const admin = rows[0];
    const match = await bcrypt.compare(password, admin.password_hash);
    if (!match) return res.status(401).json({ error: 'Unauthorized: Invalid admin credentials' });

    const token = jwt.sign({ id: admin.id, role: 'ADMIN', name: admin.full_name }, process.env.JWT_SECRET, { expiresIn: '6h' });
    await pool.query(
      `INSERT INTO audit_logs (admin_id, action_type, target_table, target_id, details) VALUES (?, 'ADMIN_LOGIN', 'users', ?, 'Admin authenticated into Command Center')`,
      [admin.id, admin.id]
    );
    res.json({ token, admin: { id: admin.id, full_name: admin.full_name, role: 'ADMIN' } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/overview', verifyToken, requireAdmin, async (req, res) => {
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

app.patch('/api/admin/artisans/:id/verify', verifyToken, requireAdmin, async (req, res) => {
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

app.patch('/api/admin/jobs/:id/resolve', verifyToken, requireAdmin, async (req, res) => {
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
initDatabase().then(() => {
  app.listen(PORT, () => console.log(`Buea Artisan API running on http://localhost:${PORT}`));
});
