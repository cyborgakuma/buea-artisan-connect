import { useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const QUARTERS = ['Molyko', 'Bonduma', 'Great Soppo', 'Muea', 'Mile 16 / Bolifamba', 'Mile 17', 'Bokwango'];
const TRADES = ['ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'PAINTING'];

export default function App() {
  const [view, setView] = useState(window.location.pathname.startsWith('/admin') ? 'admin' : 'marketplace');
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Marketplace state
  const [artisans, setArtisans] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [filterQuarter, setFilterQuarter] = useState('');
  const [filterTrade, setFilterTrade] = useState('');
  const [selectedArtisan, setSelectedArtisan] = useState(null);
  const [jobForm, setJobForm] = useState({ description: '', quarter: 'Molyko', landmark_note: '', offered_price: '5000' });
  const [payMethod, setPayMethod] = useState('MOMO');
  const [reviewForms, setReviewForms] = useState({});

  // Isolated Admin state
  const [adminToken, setAdminToken] = useState(localStorage.getItem('buea_admin_token') || '');
  const [adminCreds, setAdminCreds] = useState({ phone: '670000001', password: '' });
  const [adminData, setAdminData] = useState(null);

  const notify = (type, text) => {
    setBanner({ type, text });
    setTimeout(() => setBanner({ type: '', text: '' }), 5000);
  };

  const loadMarketplace = async () => {
    try {
      const params = new URLSearchParams();
      if (filterQuarter) params.append('quarter', filterQuarter);
      if (filterTrade) params.append('trade', filterTrade);
      const [aRes, jRes] = await Promise.all([
        fetch(`${API}/api/artisans?${params.toString()}`),
        fetch(`${API}/api/jobs`)
      ]);
      if (!aRes.ok || !jRes.ok) throw new Error('Backend returned an error');
      setArtisans(await aRes.json());
      setJobs(await jRes.json());
    } catch (err) {
      notify('error', `Cannot connect to API (${API}). Make sure "node server.js" is running in backend/.`);
    }
  };

  const loadAdminOverview = async (token = adminToken) => {
    if (!token) return;
    try {
      const res = await fetch(`${API}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.status === 401 || res.status === 403) {
        localStorage.removeItem('buea_admin_token');
        setAdminToken('');
        return;
      }
      setAdminData(await res.json());
    } catch (err) {
      notify('error', 'Failed to load Admin telemetry from server.');
    }
  };

  useEffect(() => {
    if (view === 'marketplace') loadMarketplace();
    if (view === 'admin' && adminToken) loadAdminOverview();
  }, [view, filterQuarter, filterTrade, adminToken]);

  // Admin Login
  const handleAdminLogin = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(adminCreds)
      });
      const data = await res.json();
      if (!res.ok) return notify('error', data.error || 'Admin login failed');
      localStorage.setItem('buea_admin_token', data.token);
      setAdminToken(data.token);
      notify('success', `Welcome back, ${data.admin.full_name}!`);
    } catch (err) {
      notify('error', `Cannot reach ${API}. Start backend server first!`);
    }
  };

  const toggleVerifyArtisan = async (id, current) => {
    await fetch(`${API}/api/admin/artisans/${id}/verify`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ is_verified: !current })
    });
    notify('success', 'Artisan verification status updated & logged.');
    loadAdminOverview();
  };

  const resolveDispute = async (id, resolution) => {
    await fetch(`${API}/api/admin/jobs/${id}/resolve`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ resolution })
    });
    notify('success', `Dispute on Job #${id} resolved to ${resolution}.`);
    loadAdminOverview();
  };

  // Marketplace Actions
  const postJob = async (e) => {
    e.preventDefault();
    const res = await fetch(`${API}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: 2,
        artisan_id: selectedArtisan.id,
        category: selectedArtisan.trade_category,
        ...jobForm
      })
    });
    if (res.ok) {
      notify('success', `Job offer sent to ${selectedArtisan.full_name}! Phone stays masked until accepted.`);
      setSelectedArtisan(null);
      setJobForm({ description: '', quarter: 'Molyko', landmark_note: '', offered_price: '5000' });
      loadMarketplace();
    }
  };

  const updateJobStatus = async (id, status) => {
    await fetch(`${API}/api/jobs/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    notify('success', `Job #${id} moved to ${status}`);
    loadMarketplace();
  };

  const completeAndPay = async (id) => {
    const res = await fetch(`${API}/api/jobs/${id}/complete`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: payMethod })
    });
    const data = await res.json();
    if (res.ok) {
      notify('success', `Paid via ${payMethod}! Artisan gets ${data.net} XAF (90%), Platform fee: ${data.fee} XAF (10%).`);
      loadMarketplace();
    }
  };

  const submitReview = async (job) => {
    const rf = reviewForms[job.id] || { rating: 5, comment: 'Great work!' };
    const res = await fetch(`${API}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        job_id: job.id,
        reviewer_id: job.customer_id,
        artisan_id: job.artisan_id,
        rating: Number(rf.rating || 5),
        comment: rf.comment || 'Solid service!'
      })
    });
    if (res.ok) {
      notify('success', 'Verified review saved!');
      loadMarketplace();
    }
  };

  return (
    <div style={{ minHeight: '100vh' }}>
      {/* TOP NAVIGATION BAR */}
      <nav style={{ background: '#0f172a', color: '#fff', padding: '14px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.3px' }}>Buea Artisan Connect</span>
          <span style={{ marginLeft: 10, fontSize: 12, background: '#1e293b', color: '#38bdf8', padding: '3px 8px', borderRadius: 99 }}>MVP v1.0</span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => { window.history.pushState({}, '', '/'); setView('marketplace'); }}
            style={{ padding: '8px 16px', borderRadius: 8, border: 'none', fontWeight: 600, cursor: 'pointer', background: view === 'marketplace' ? '#10b981' : '#1e293b', color: '#fff' }}
          >
            Marketplace Portal
          </button>
          <button
            onClick={() => { window.history.pushState({}, '', '/admin'); setView('admin'); }}
            style={{ padding: '8px 16px', borderRadius: 8, border: 'none', fontWeight: 600, cursor: 'pointer', background: view === 'admin' ? '#ef4444' : '#1e293b', color: '#fff' }}
          >
            Admin Command Portal
          </button>
        </div>
      </nav>

      {/* STATUS / ERROR BANNER */}
      {banner.text && (
        <div style={{
          padding: '12px 24px',
          background: banner.type === 'error' ? '#fee2e2' : '#dcfce7',
          color: banner.type === 'error' ? '#991b1b' : '#166534',
          borderBottom: '1px solid rgba(0,0,0,0.08)',
          fontWeight: 600,
          textAlign: 'center'
        }}>
          {banner.text}
        </div>
      )}

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
        {/* ==================== ISOLATED ADMIN PORTAL ==================== */}
        {view === 'admin' && !adminToken && (
          <div style={{ maxWidth: 420, margin: '40px auto', background: '#fff', padding: 28, borderRadius: 12, boxShadow: '0 4px 20px rgba(0,0,0,0.08)', borderTop: '4px solid #ef4444' }}>
            <h2 style={{ marginTop: 0, color: '#991b1b' }}>Restricted Admin Login</h2>
            <p style={{ fontSize: 13, color: '#64748b' }}>System oversight, artisan verification & forensic audit logs.</p>
            <form onSubmit={handleAdminLogin} style={{ display: 'grid', gap: 12 }}>
              <input
                placeholder="Admin Phone (670000001)"
                value={adminCreds.phone}
                onChange={(e) => setAdminCreds({ ...adminCreds, phone: e.target.value })}
                style={{ padding: 10 }}
                required
              />
              <input
                type="password"
                placeholder="Password (AdminBuea2026!)"
                value={adminCreds.password}
                onChange={(e) => setAdminCreds({ ...adminCreds, password: e.target.value })}
                style={{ padding: 10 }}
                required
              />
              <button type="submit" style={{ padding: 11, background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                Authenticate to Command Center
              </button>
              <button
                type="button"
                onClick={() => setAdminCreds({ phone: '670000001', password: 'AdminBuea2026!' })}
                style={{ padding: 8, background: '#f8fafc', color: '#475569', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 12, cursor: 'pointer' }}
              >
                Auto-fill Demo Admin Credentials
              </button>
            </form>
          </div>
        )}

        {view === 'admin' && adminToken && adminData && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h2 style={{ margin: 0 }}>System Telemetry & Oversight Monitor</h2>
              <button
                onClick={() => { localStorage.removeItem('buea_admin_token'); setAdminToken(''); setAdminData(null); }}
                style={{ padding: '8px 14px', background: '#334155', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}
              >
                Lock / Logout
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginBottom: 28 }}>
              <div style={{ background: '#fff', padding: 18, borderRadius: 10, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>REGISTERED USERS</div>
                <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{adminData.userStats.total_users}</div>
              </div>
              <div style={{ background: '#fff', padding: 18, borderRadius: 10, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>VERIFIED ARTISANS</div>
                <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{adminData.userStats.verified_artisans} / {adminData.userStats.total_artisans}</div>
              </div>
              <div style={{ background: '#fff', padding: 18, borderRadius: 10, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>GROSS VOLUME (XAF)</div>
                <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{Number(adminData.financeStats.gross_volume).toLocaleString()}</div>
              </div>
              <div style={{ background: '#ecfdf5', padding: 18, borderRadius: 10, border: '1px solid #6ee7b7' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#065f46' }}>10% PLATFORM REVENUE</div>
                <div style={{ fontSize: 28, fontWeight: 800, color: '#047857', marginTop: 4 }}>{Number(adminData.financeStats.platform_revenue).toLocaleString()} XAF</div>
              </div>
            </div>

            <h3>Artisan Verification Queue</h3>
            <div style={{ display: 'grid', gap: 10, marginBottom: 28 }}>
              {adminData.users.filter((u) => u.role === 'ARTISAN').map((u) => (
                <div key={u.id} style={{ background: '#fff', padding: 14, borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                  <div>
                    <strong>{u.full_name}</strong> • <span style={{ color: '#0284c7', fontWeight: 600 }}>{u.trade_category}</span> ({u.quarter}) — Phone: {u.phone}
                  </div>
                  <button
                    onClick={() => toggleVerifyArtisan(u.id, u.is_verified)}
                    style={{ padding: '7px 14px', borderRadius: 8, border: 'none', fontWeight: 600, color: '#fff', cursor: 'pointer', background: u.is_verified ? '#16a34a' : '#d97706' }}
                  >
                    {u.is_verified ? 'Verified ✓ (Click to Revoke)' : 'Approve & Verify'}
                  </button>
                </div>
              ))}
            </div>

            <h3>Global Job & Dispute Monitor</h3>
            <div style={{ display: 'grid', gap: 10, marginBottom: 28 }}>
              {adminData.jobs.length === 0 && <div style={{ color: '#64748b' }}>No jobs posted yet.</div>}
              {adminData.jobs.map((j) => (
                <div key={j.id} style={{ background: '#fff', padding: 14, borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                  <div>
                    <strong>#{j.id} {j.category}</strong> [{j.status}] — {j.customer_name} &rarr; {j.artisan_name} ({Number(j.offered_price).toLocaleString()} XAF)
                  </div>
                  {j.status === 'DISPUTED' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button onClick={() => resolveDispute(j.id, 'COMPLETED')} style={{ padding: '6px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                        Force Complete
                      </button>
                      <button onClick={() => resolveDispute(j.id, 'CANCELLED')} style={{ padding: '6px 12px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                        Void Job
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <h3>Forensic Admin Audit Trail</h3>
            <div style={{ background: '#0f172a', color: '#e2e8f0', padding: 16, borderRadius: 10, fontFamily: 'Consolas, monospace', fontSize: 12.5 }}>
              {adminData.auditLogs.map((log) => (
                <div key={log.id} style={{ marginBottom: 6 }}>
                  [{new Date(log.created_at).toLocaleString()}] <strong style={{ color: '#38bdf8' }}>{log.admin_name}</strong> &rarr; {log.action_type} ({log.target_table} #{log.target_id}): {log.details}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ==================== PUBLIC MARKETPLACE PORTAL ==================== */}
        {view === 'marketplace' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
              <h2 style={{ margin: 0 }}>1. Verified Artisans in Buea</h2>
              <div style={{ display: 'flex', gap: 8 }}>
                <select value={filterQuarter} onChange={(e) => setFilterQuarter(e.target.value)} style={{ padding: '8px 12px' }}>
                  <option value="">All Buea Quarters</option>
                  {QUARTERS.map((q) => <option key={q} value={q}>{q}</option>)}
                </select>
                <select value={filterTrade} onChange={(e) => setFilterTrade(e.target.value)} style={{ padding: '8px 12px' }}>
                  <option value="">All Trades</option>
                  {TRADES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 14 }}>
              {artisans.map((a) => (
                <div key={a.id} style={{ background: '#fff', borderRadius: 12, padding: 18, boxShadow: '0 2px 8px rgba(0,0,0,0.06)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, background: '#e0f2fe', color: '#0369a1', padding: '3px 8px', borderRadius: 6 }}>{a.trade_category}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#d97706' }}>★ {a.avg_rating > 0 ? `${a.avg_rating} (${a.review_count})` : 'New'}</span>
                    </div>
                    <h3 style={{ margin: '10px 0 4px' }}>
                      {a.full_name} {a.is_verified ? '✅' : <span style={{ fontSize: 12, color: '#d97706' }}>(Unverified)</span>}
                    </h3>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#475569' }}>
                      <strong>{a.quarter}</strong> — {a.landmark_note}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedArtisan(a)}
                    style={{ marginTop: 14, width: '100%', padding: '10px', background: '#0f172a', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}
                  >
                    Book This Artisan
                  </button>
                </div>
              ))}
            </div>

            {selectedArtisan && (
              <form onSubmit={postJob} style={{ marginTop: 22, padding: 20, background: '#fff', border: '2px solid #10b981', borderRadius: 12 }}>
                <h3 style={{ marginTop: 0 }}>Post Repair Request to {selectedArtisan.full_name} ({selectedArtisan.trade_category})</h3>
                <div style={{ display: 'grid', gap: 10 }}>
                  <select value={jobForm.quarter} onChange={(e) => setJobForm({ ...jobForm, quarter: e.target.value })} style={{ padding: 10 }}>
                    {QUARTERS.map((q) => <option key={q} value={q}>{q}</option>)}
                  </select>
                  <input
                    required
                    placeholder="Landmark Note (e.g., Beside Salvation Army Junction, blue gate)"
                    value={jobForm.landmark_note}
                    onChange={(e) => setJobForm({ ...jobForm, landmark_note: e.target.value })}
                    style={{ padding: 10 }}
                  />
                  <input
                    required
                    placeholder="Describe the repair fault..."
                    value={jobForm.description}
                    onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })}
                    style={{ padding: 10 }}
                  />
                  <input
                    required
                    type="number"
                    min="1000"
                    placeholder="Offered Price (XAF)"
                    value={jobForm.offered_price}
                    onChange={(e) => setJobForm({ ...jobForm, offered_price: e.target.value })}
                    style={{ padding: 10 }}
                  />
                  <div style={{ display: 'flex', gap: 10 }}>
                    <button type="submit" style={{ padding: '10px 18px', background: '#10b981', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                      Send Job Offer
                    </button>
                    <button type="button" onClick={() => setSelectedArtisan(null)} style={{ padding: '10px 14px', background: '#e2e8f0', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 34, marginBottom: 14 }}>
              <h2 style={{ margin: 0 }}>2. Live Job Lifecycle & 90/10 Escrow Board</h2>
              <div style={{ fontSize: 13 }}>
                Settlement Method:{' '}
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} style={{ padding: '6px 10px' }}>
                  <option value="MOMO">MTN MoMo</option>
                  <option value="ORANGE_MONEY">Orange Money</option>
                  <option value="CASH">Cash After Inspection</option>
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 12 }}>
              {jobs.length === 0 && (
                <div style={{ background: '#fff', padding: 20, borderRadius: 10, color: '#64748b' }}>
                  No jobs posted yet. Click <strong>Book This Artisan</strong> above to test the full booking &rarr; 90/10 payout &rarr; review flow!
                </div>
              )}
              {jobs.map((j) => (
                <div key={j.id} style={{ background: '#fff', borderRadius: 12, padding: 16, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <strong>#{j.id} {j.category}</strong> — {j.description}<br />
                      <small style={{ color: '#475569' }}>
                        Location: {j.quarter} ({j.landmark_note}) | Client: {j.customer_name} (Phone: <strong>{j.customer_phone}</strong>) | Artisan: {j.artisan_name}
                      </small><br />
                      <span style={{ fontSize: 13.5 }}>
                        Offer: <strong>{Number(j.offered_price).toLocaleString()} XAF</strong> | Status: <strong>{j.status}</strong>
                        {j.status === 'COMPLETED' && (
                          <span style={{ color: '#047857', fontWeight: 600 }}>
                            {' '}• Settled ({j.payment_method}): Artisan 90% = {Number(j.net_artisan_amount).toLocaleString()} XAF | Platform 10% = {Number(j.platform_fee).toLocaleString()} XAF
                          </span>
                        )}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {j.status === 'PENDING' && (
                        <button onClick={() => updateJobStatus(j.id, 'ACCEPTED')} style={{ padding: '7px 12px', background: '#0284c7', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                          Artisan: Accept Job
                        </button>
                      )}
                      {j.status === 'ACCEPTED' && (
                        <>
                          <button onClick={() => completeAndPay(j.id)} style={{ padding: '7px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                            Customer: Confirm & Pay (90/10)
                          </button>
                          <button onClick={() => updateJobStatus(j.id, 'DISPUTED')} style={{ padding: '7px 12px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                            Flag Dispute
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Verified Review Box (Unlocks only after COMPLETED) */}
                  {j.status === 'COMPLETED' && !j.review_rating && (
                    <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <select
                        value={(reviewForms[j.id]?.rating) || 5}
                        onChange={(e) => setReviewForms({ ...reviewForms, [j.id]: { ...reviewForms[j.id], rating: e.target.value } })}
                        style={{ padding: 6 }}
                      >
                        {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} ★</option>)}
                      </select>
                      <input
                        placeholder="Leave verified review comment..."
                        value={(reviewForms[j.id]?.comment) || ''}
                        onChange={(e) => setReviewForms({ ...reviewForms, [j.id]: { ...reviewForms[j.id], comment: e.target.value } })}
                        style={{ flex: 1, padding: 6, minWidth: 200 }}
                      />
                      <button onClick={() => submitReview(j)} style={{ padding: '6px 12px', background: '#0f172a', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                        Submit Review
                      </button>
                    </div>
                  )}

                  {j.review_rating && (
                    <div style={{ marginTop: 8, fontSize: 13, color: '#b45309' }}>
                      <strong>Verified Customer Review:</strong> {'★'.repeat(j.review_rating)} — "{j.review_comment}"
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}