import { useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const QUARTERS = ['Molyko', 'Bonduma', 'Great Soppo', 'Muea', 'Mile 16 / Bolifamba', 'Mile 17', 'Bokwango'];
const TRADES = ['ELECTRICAL', 'PLUMBING', 'CARPENTRY', 'PAINTING'];

export default function App() {
  const [portal, setPortal] = useState(window.location.pathname.startsWith('/admin') ? 'admin' : 'marketplace');
  const [toast, setToast] = useState({ type: '', text: '' });

  // Logged-in Marketplace User (Customer or Artisan)
  const [currentUser, setCurrentUser] = useState(() => {
    const saved = localStorage.getItem('buea_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [userToken, setUserToken] = useState(localStorage.getItem('buea_user_token') || '');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [loginForm, setLoginForm] = useState({ phone: '', password: '' });
  const [regForm, setRegForm] = useState({
    full_name: '',
    phone: '',
    password: '',
    role: 'CUSTOMER',
    quarter: 'Molyko',
    landmark_note: '',
    trade_category: 'ELECTRICAL'
  });

  // Marketplace Data & Navigation
  const [marketTab, setMarketTab] = useState('browse'); // 'browse' | 'jobs'
  const [artisans, setArtisans] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [filterQuarter, setFilterQuarter] = useState('');
  const [filterTrade, setFilterTrade] = useState('');
  const [bookingArtisan, setBookingArtisan] = useState(null);
  const [jobForm, setJobForm] = useState({ description: '', quarter: 'Molyko', landmark_note: '', offered_price: '5000' });
  const [payMethod, setPayMethod] = useState('MOMO');
  const [reviewForms, setReviewForms] = useState({});

  // Isolated Admin State
  const [adminToken, setAdminToken] = useState(localStorage.getItem('buea_admin_token') || '');
  const [adminCreds, setAdminCreds] = useState({ phone: '670000001', password: '' });
  const [adminData, setAdminData] = useState(null);

  const notify = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast({ type: '', text: '' }), 5000);
  };

  const loadMarketplaceData = async () => {
    try {
      const params = new URLSearchParams();
      if (filterQuarter) params.append('quarter', filterQuarter);
      if (filterTrade) params.append('trade', filterTrade);
      const [aRes, jRes] = await Promise.all([
        fetch(`${API}/api/artisans?${params.toString()}`),
        fetch(`${API}/api/jobs`)
      ]);
      if (!aRes.ok || !jRes.ok) throw new Error('API Error');
      setArtisans(await aRes.json());
      setJobs(await jRes.json());
    } catch (err) {
      notify('error', `Backend offline at ${API}. Make sure "node server.js" is running.`);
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
      notify('error', 'Unable to load Admin telemetry.');
    }
  };

  useEffect(() => {
    if (portal === 'marketplace') loadMarketplaceData();
    if (portal === 'admin' && adminToken) loadAdminOverview();
  }, [portal, filterQuarter, filterTrade, adminToken]);

  useEffect(() => {
    if (currentUser?.role === 'ARTISAN') setMarketTab('jobs');
  }, [currentUser]);

  // ==================== USER AUTH HANDLERS ====================
  const handleUserLogin = async (e, overrideCreds = null) => {
    if (e) e.preventDefault();
    const payload = overrideCreds || loginForm;
    try {
      const res = await fetch(`${API}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) return notify('error', data.error || 'Login failed');
      localStorage.setItem('buea_user_token', data.token);
      localStorage.setItem('buea_user', JSON.stringify(data.user));
      setUserToken(data.token);
      setCurrentUser(data.user);
      setAuthModalOpen(false);
      notify('success', `Signed in as ${data.user.full_name} (${data.user.role})`);
    } catch (err) {
      notify('error', `Cannot reach ${API}. Start backend server first.`);
    }
  };

  const handleUserRegister = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(regForm)
      });
      const data = await res.json();
      if (!res.ok) return notify('error', data.error || 'Registration failed');
      notify('success', 'Account created! Signing you in...');
      await handleUserLogin(null, { phone: regForm.phone, password: regForm.password });
    } catch (err) {
      notify('error', 'Registration network error.');
    }
  };

  const handleUserLogout = () => {
    localStorage.removeItem('buea_user_token');
    localStorage.removeItem('buea_user');
    setUserToken('');
    setCurrentUser(null);
    setMarketTab('browse');
    notify('success', 'Logged out.');
  };

  // ==================== ADMIN HANDLERS ====================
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
      notify('success', `Authenticated as ${data.admin.full_name}`);
    } catch (err) {
      notify('error', `Cannot reach ${API}. Ensure node server.js is running.`);
    }
  };

  const toggleVerifyArtisan = async (id, current) => {
    await fetch(`${API}/api/admin/artisans/${id}/verify`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ is_verified: !current })
    });
    notify('success', 'Artisan verification updated & logged.');
    loadAdminOverview();
  };

  const resolveDispute = async (id, resolution) => {
    await fetch(`${API}/api/admin/jobs/${id}/resolve`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ resolution })
    });
    notify('success', `Dispute resolved to ${resolution}.`);
    loadAdminOverview();
  };

  // ==================== JOB & REVIEW HANDLERS ====================
  const openBookingModal = (artisan) => {
    if (!currentUser) {
      setAuthMode('login');
      setAuthModalOpen(true);
      notify('error', 'Please sign in as a Customer to book an artisan.');
      return;
    }
    if (currentUser.role !== 'CUSTOMER') {
      notify('error', 'Switch to a Customer account to request services.');
      return;
    }
    setBookingArtisan(artisan);
  };

  const submitJobRequest = async (e) => {
    e.preventDefault();
    const res = await fetch(`${API}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        customer_id: currentUser.id,
        artisan_id: bookingArtisan.id,
        category: bookingArtisan.trade_category,
        ...jobForm
      })
    });
    if (res.ok) {
      notify('success', `Job offer sent to ${bookingArtisan.full_name}!`);
      setBookingArtisan(null);
      setJobForm({ description: '', quarter: 'Molyko', landmark_note: '', offered_price: '5000' });
      setMarketTab('jobs');
      loadMarketplaceData();
    }
  };

  const updateJobStatus = async (id, status) => {
    await fetch(`${API}/api/jobs/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    notify('success', `Job #${id} updated to ${status}`);
    loadMarketplaceData();
  };

  const completeAndPay = async (id) => {
    const res = await fetch(`${API}/api/jobs/${id}/complete`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: payMethod })
    });
    const data = await res.json();
    if (res.ok) {
      notify('success', `Settled via ${payMethod}! Artisan 90%: ${data.net} XAF | Platform 10%: ${data.fee} XAF`);
      loadMarketplaceData();
    }
  };

  const submitReview = async (job) => {
    const rf = reviewForms[job.id] || { rating: 5, comment: 'Excellent work!' };
    const res = await fetch(`${API}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        job_id: job.id,
        reviewer_id: currentUser.id,
        artisan_id: job.artisan_id,
        rating: Number(rf.rating || 5),
        comment: rf.comment || 'Great service!'
      })
    });
    if (res.ok) {
      notify('success', 'Verified review submitted!');
      loadMarketplaceData();
    }
  };

  // Filter jobs relevant to logged-in user
  const myJobs = currentUser
    ? jobs.filter((j) => (currentUser.role === 'CUSTOMER' ? j.customer_id === currentUser.id : j.artisan_id === currentUser.id))
    : [];

  const artisanTotalEarnings = currentUser?.role === 'ARTISAN'
    ? myJobs.filter((j) => j.status === 'COMPLETED').reduce((sum, j) => sum + Number(j.net_artisan_amount || 0), 0)
    : 0;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* NAVBAR */}
      <header style={{ background: '#0f172a', color: '#fff', padding: '14px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
          onClick={() => { window.history.pushState({}, '', '/'); setPortal('marketplace'); }}>
          <div style={{ width: 34, height: 34, borderRadius: 8, background: '#10b981', display: 'grid', placeItems: 'center', fontWeight: 900, color: '#0f172a' }}>B</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17 }}>Buea Artisan Connect</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>Verified Technicians • Buea, Cameroon</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {portal === 'marketplace' && (
            currentUser ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#1e293b', padding: '6px 12px', borderRadius: 8 }}>
                <span style={{ fontSize: 13 }}>
                  <strong>{currentUser.full_name}</strong>{' '}
                  <span style={{ fontSize: 11, background: currentUser.role === 'ARTISAN' ? '#0284c7' : '#10b981', padding: '2px 6px', borderRadius: 4 }}>
                    {currentUser.role}
                  </span>
                </span>
                <button onClick={handleUserLogout} style={{ padding: '4px 10px', background: '#334155', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                  Logout
                </button>
              </div>
            ) : (
              <button onClick={() => { setAuthMode('login'); setAuthModalOpen(true); }}
                style={{ padding: '8px 16px', background: '#10b981', color: '#0f172a', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                Sign In / Register
              </button>
            )
          )}

          <button
            onClick={() => {
              const next = portal === 'admin' ? 'marketplace' : 'admin';
              window.history.pushState({}, '', next === 'admin' ? '/admin' : '/');
              setPortal(next);
            }}
            style={{ padding: '8px 14px', background: portal === 'admin' ? '#334155' : '#991b1b', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
          >
            {portal === 'admin' ? '← Back to Marketplace' : 'Admin Portal'}
          </button>
        </div>
      </header>

      {/* TOAST NOTIFICATION */}
      {toast.text && (
        <div style={{
          padding: '12px 24px',
          background: toast.type === 'error' ? '#fee2e2' : '#dcfce7',
          color: toast.type === 'error' ? '#991b1b' : '#166534',
          fontWeight: 600,
          textAlign: 'center',
          borderBottom: '1px solid rgba(0,0,0,0.06)'
        }}>
          {toast.text}
        </div>
      )}

      {/* ==================== AUTH MODAL (CUSTOMER & ARTISAN) ==================== */}
      {authModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.65)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 }}>
          <div style={{ background: '#fff', width: '100%', maxWidth: 440, borderRadius: 14, padding: 24, boxShadow: '0 20px 40px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0 }}>{authMode === 'login' ? 'Sign In to Marketplace' : 'Create Marketplace Account'}</h3>
              <button onClick={() => setAuthModalOpen(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer' }}>✕</button>
            </div>

            {authMode === 'login' ? (
              <form onSubmit={handleUserLogin} style={{ display: 'grid', gap: 12 }}>
                <input required placeholder="Phone Number (e.g. 670000002)" value={loginForm.phone}
                  onChange={(e) => setLoginForm({ ...loginForm, phone: e.target.value })} style={{ padding: 10 }} />
                <input required type="password" placeholder="Password" value={loginForm.password}
                  onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} style={{ padding: 10 }} />
                <button type="submit" style={{ padding: 11, background: '#0f172a', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                  Sign In
                </button>

                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12, marginTop: 4 }}>
                  <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>Quick Demo Logins (Password: UserBuea2026!):</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button type="button" onClick={() => handleUserLogin(null, { phone: '670000002', password: 'UserBuea2026!' })}
                      style={{ padding: 8, background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                      Demo Customer
                    </button>
                    <button type="button" onClick={() => handleUserLogin(null, { phone: '670000003', password: 'UserBuea2026!' })}
                      style={{ padding: 8, background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                      Demo Electrician
                    </button>
                  </div>
                </div>

                <p style={{ margin: '8px 0 0', fontSize: 13, textAlign: 'center', color: '#475569' }}>
                  New here?{' '}
                  <span onClick={() => setAuthMode('register')} style={{ color: '#0284c7', fontWeight: 700, cursor: 'pointer' }}>Create an Account</span>
                </p>
              </form>
            ) : (
              <form onSubmit={handleUserRegister} style={{ display: 'grid', gap: 10 }}>
                <select value={regForm.role} onChange={(e) => setRegForm({ ...regForm, role: e.target.value })} style={{ padding: 10, fontWeight: 600 }}>
                  <option value="CUSTOMER">I want to Hire a Technician (Customer)</option>
                  <option value="ARTISAN">I am a Technician / Artisan</option>
                </select>
                <input required placeholder="Full Name" value={regForm.full_name}
                  onChange={(e) => setRegForm({ ...regForm, full_name: e.target.value })} style={{ padding: 10 }} />
                <input required placeholder="Phone Number (MTN / Orange)" value={regForm.phone}
                  onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} style={{ padding: 10 }} />
                <input required type="password" placeholder="Create Password" value={regForm.password}
                  onChange={(e) => setRegForm({ ...regForm, password: e.target.value })} style={{ padding: 10 }} />
                <select value={regForm.quarter} onChange={(e) => setRegForm({ ...regForm, quarter: e.target.value })} style={{ padding: 10 }}>
                  {QUARTERS.map((q) => <option key={q} value={q}>{q}</option>)}
                </select>
                <input required placeholder="Landmark Note (e.g. Near Salvation Army)" value={regForm.landmark_note}
                  onChange={(e) => setRegForm({ ...regForm, landmark_note: e.target.value })} style={{ padding: 10 }} />
                {regForm.role === 'ARTISAN' && (
                  <select value={regForm.trade_category} onChange={(e) => setRegForm({ ...regForm, trade_category: e.target.value })} style={{ padding: 10 }}>
                    {TRADES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
                <button type="submit" style={{ padding: 11, background: '#10b981', color: '#0f172a', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                  Register & Continue
                </button>
                <p style={{ margin: '6px 0 0', fontSize: 13, textAlign: 'center', color: '#475569' }}>
                  Already have an account?{' '}
                  <span onClick={() => setAuthMode('login')} style={{ color: '#0284c7', fontWeight: 700, cursor: 'pointer' }}>Sign In</span>
                </p>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ==================== BOOKING MODAL ==================== */}
      {bookingArtisan && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.65)', display: 'grid', placeItems: 'center', padding: 16, zIndex: 50 }}>
          <form onSubmit={submitJobRequest} style={{ background: '#fff', width: '100%', maxWidth: 460, borderRadius: 14, padding: 24, boxShadow: '0 20px 40px rgba(0,0,0,0.2)' }}>
            <h3 style={{ marginTop: 0 }}>Book {bookingArtisan.full_name}</h3>
            <p style={{ fontSize: 13, color: '#64748b', marginTop: -8 }}>
              Trade: <strong>{bookingArtisan.trade_category}</strong> • Your phone stays hidden until they accept.
            </p>
            <div style={{ display: 'grid', gap: 12 }}>
              <select value={jobForm.quarter} onChange={(e) => setJobForm({ ...jobForm, quarter: e.target.value })} style={{ padding: 10 }}>
                {QUARTERS.map((q) => <option key={q} value={q}>{q}</option>)}
              </select>
              <input required placeholder="Exact Landmark (e.g. Beside UB South Gate, yellow building)"
                value={jobForm.landmark_note} onChange={(e) => setJobForm({ ...jobForm, landmark_note: e.target.value })} style={{ padding: 10 }} />
              <textarea required rows={3} placeholder="Describe the fault or repair needed..."
                value={jobForm.description} onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })} style={{ padding: 10 }} />
              <input required type="number" min="1000" placeholder="Your Offered Price (XAF)"
                value={jobForm.offered_price} onChange={(e) => setJobForm({ ...jobForm, offered_price: e.target.value })} style={{ padding: 10 }} />
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" onClick={() => setBookingArtisan(null)} style={{ padding: '10px 14px', background: '#e2e8f0', border: 'none', borderRadius: 8, cursor: 'pointer' }}>Cancel</button>
                <button type="submit" style={{ padding: '10px 18px', background: '#10b981', color: '#0f172a', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>Send Offer</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* ==================== ADMIN PORTAL ==================== */}
      {portal === 'admin' && (
        <main style={{ maxWidth: 1100, width: '100%', margin: '0 auto', padding: 24 }}>
          {!adminToken ? (
            <div style={{ maxWidth: 420, margin: '40px auto', background: '#fff', padding: 28, borderRadius: 14, boxShadow: '0 4px 24px rgba(0,0,0,0.08)', borderTop: '4px solid #dc2626' }}>
              <h2 style={{ marginTop: 0, color: '#991b1b' }}>Admin Command Login</h2>
              <p style={{ fontSize: 13, color: '#64748b' }}>Restricted system oversight, artisan verification & audit monitoring.</p>
              <form onSubmit={handleAdminLogin} style={{ display: 'grid', gap: 12 }}>
                <input required placeholder="Admin Phone" value={adminCreds.phone}
                  onChange={(e) => setAdminCreds({ ...adminCreds, phone: e.target.value })} style={{ padding: 10 }} />
                <input required type="password" placeholder="Admin Password" value={adminCreds.password}
                  onChange={(e) => setAdminCreds({ ...adminCreds, password: e.target.value })} style={{ padding: 10 }} />
                <button type="submit" style={{ padding: 11, background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 700, cursor: 'pointer' }}>
                  Authenticate
                </button>
                <button type="button" onClick={() => setAdminCreds({ phone: '670000001', password: 'AdminBuea2026!' })}
                  style={{ padding: 8, background: '#f8fafc', color: '#475569', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 12, cursor: 'pointer' }}>
                  Fill Demo Admin Credentials
                </button>
              </form>
            </div>
          ) : adminData && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h2 style={{ margin: 0 }}>System Telemetry & Oversight Monitor</h2>
                <button onClick={() => { localStorage.removeItem('buea_admin_token'); setAdminToken(''); setAdminData(null); }}
                  style={{ padding: '8px 14px', background: '#334155', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                  Lock Session
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginBottom: 28 }}>
                <div style={{ background: '#fff', padding: 18, borderRadius: 12, border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>TOTAL USERS</div>
                  <div style={{ fontSize: 28, fontWeight: 800 }}>{adminData.userStats.total_users}</div>
                </div>
                <div style={{ background: '#fff', padding: 18, borderRadius: 12, border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>VERIFIED ARTISANS</div>
                  <div style={{ fontSize: 28, fontWeight: 800 }}>{adminData.userStats.verified_artisans} / {adminData.userStats.total_artisans}</div>
                </div>
                <div style={{ background: '#fff', padding: 18, borderRadius: 12, border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>GROSS VOLUME</div>
                  <div style={{ fontSize: 28, fontWeight: 800 }}>{Number(adminData.financeStats.gross_volume).toLocaleString()} XAF</div>
                </div>
                <div style={{ background: '#ecfdf5', padding: 18, borderRadius: 12, border: '1px solid #6ee7b7' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#065f46' }}>10% PLATFORM REVENUE</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: '#047857' }}>{Number(adminData.financeStats.platform_revenue).toLocaleString()} XAF</div>
                </div>
              </div>

              <h3>Artisan Verification Queue</h3>
              <div style={{ display: 'grid', gap: 10, marginBottom: 28 }}>
                {adminData.users.filter((u) => u.role === 'ARTISAN').map((u) => (
                  <div key={u.id} style={{ background: '#fff', padding: 14, borderRadius: 10, border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong>{u.full_name}</strong> • <span style={{ color: '#0284c7', fontWeight: 600 }}>{u.trade_category}</span> ({u.quarter}) • {u.phone}
                    </div>
                    <button onClick={() => toggleVerifyArtisan(u.id, u.is_verified)}
                      style={{ padding: '7px 14px', borderRadius: 8, border: 'none', fontWeight: 600, color: '#fff', cursor: 'pointer', background: u.is_verified ? '#16a34a' : '#d97706' }}>
                      {u.is_verified ? 'Verified ✓ (Revoke)' : 'Approve & Verify'}
                    </button>
                  </div>
                ))}
              </div>

              <h3>Global Job & Dispute Monitor</h3>
              <div style={{ display: 'grid', gap: 10, marginBottom: 28 }}>
                {adminData.jobs.map((j) => (
                  <div key={j.id} style={{ background: '#fff', padding: 14, borderRadius: 10, border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <strong>#{j.id} {j.category}</strong> [{j.status}] — {j.customer_name} &rarr; {j.artisan_name} ({Number(j.offered_price).toLocaleString()} XAF)
                    </div>
                    {j.status === 'DISPUTED' && (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button onClick={() => resolveDispute(j.id, 'COMPLETED')} style={{ padding: '6px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>Force Complete</button>
                        <button onClick={() => resolveDispute(j.id, 'CANCELLED')} style={{ padding: '6px 12px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>Void Job</button>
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
        </main>
      )}

      {/* ==================== MARKETPLACE PORTAL ==================== */}
      {portal === 'marketplace' && (
        <main style={{ maxWidth: 1100, width: '100%', margin: '0 auto', padding: 24 }}>
          {/* HERO SECTION */}
          <div style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', color: '#fff', padding: '28px 32px', borderRadius: 16, marginBottom: 24 }}>
            <h1 style={{ margin: '0 0 8px', fontSize: 26 }}>Trusted Technicians Across Buea</h1>
            <p style={{ margin: '0 0 18px', color: '#cbd5e1', maxWidth: 620, fontSize: 14.5 }}>
              Book vetted electricians, plumbers, and carpenters in Molyko, Bonduma, Great Soppo, and Muea using clear landmark notes and transparent 90/10 escrow settlement.
            </p>

            {/* ROLE-AWARE TABS */}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button onClick={() => setMarketTab('browse')}
                style={{ padding: '9px 16px', borderRadius: 8, border: 'none', fontWeight: 700, cursor: 'pointer', background: marketTab === 'browse' ? '#10b981' : 'rgba(255,255,255,0.12)', color: marketTab === 'browse' ? '#0f172a' : '#fff' }}>
                Browse Verified Artisans ({artisans.length})
              </button>
              {currentUser && (
                <button onClick={() => setMarketTab('jobs')}
                  style={{ padding: '9px 16px', borderRadius: 8, border: 'none', fontWeight: 700, cursor: 'pointer', background: marketTab === 'jobs' ? '#10b981' : 'rgba(255,255,255,0.12)', color: marketTab === 'jobs' ? '#0f172a' : '#fff' }}>
                  {currentUser.role === 'ARTISAN' ? `Technician Job Requests (${myJobs.length})` : `My Bookings (${myJobs.length})`}
                </button>
              )}
            </div>
          </div>

          {/* TAB 1: BROWSE VERIFIED ARTISANS */}
          {marketTab === 'browse' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
                <h2 style={{ margin: 0, fontSize: 19 }}>Available Technicians</h2>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select value={filterQuarter} onChange={(e) => setFilterQuarter(e.target.value)} style={{ padding: '8px 12px' }}>
                    <option value="">All Quarters</option>
                    {QUARTERS.map((q) => <option key={q} value={q}>{q}</option>)}
                  </select>
                  <select value={filterTrade} onChange={(e) => setFilterTrade(e.target.value)} style={{ padding: '8px 12px' }}>
                    <option value="">All Trades</option>
                    {TRADES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
                {artisans.map((a) => (
                  <div key={a.id} style={{ background: '#fff', borderRadius: 14, padding: 20, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 11, fontWeight: 700, background: '#e0f2fe', color: '#0369a1', padding: '3px 8px', borderRadius: 6 }}>{a.trade_category}</span>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: '#d97706' }}>★ {a.avg_rating > 0 ? `${a.avg_rating} (${a.review_count})` : 'New'}</span>
                      </div>
                      <h3 style={{ margin: '12px 0 4px', fontSize: 18 }}>
                        {a.full_name} {a.is_verified ? '✅' : <span style={{ fontSize: 12, color: '#d97706' }}>(Pending Admin Check)</span>}
                      </h3>
                      <p style={{ margin: 0, fontSize: 13.5, color: '#475569' }}>
                        <strong>{a.quarter}</strong> — {a.landmark_note}
                      </p>
                    </div>
                    <button onClick={() => openBookingModal(a)}
                      style={{ marginTop: 16, width: '100%', padding: 10, background: '#0f172a', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>
                      Request Service
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 2: ROLE-SPECIFIC JOB WORKSPACE */}
          {marketTab === 'jobs' && currentUser && (
            <div>
              {currentUser.role === 'ARTISAN' && (
                <div style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', padding: 16, borderRadius: 12, marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#065f46' }}>NET 90% ARTISAN EARNINGS</div>
                    <div style={{ fontSize: 24, fontWeight: 800, color: '#047857' }}>{artisanTotalEarnings.toLocaleString()} XAF</div>
                  </div>
                  <div style={{ fontSize: 13, color: '#065f46' }}>
                    Status: <strong>{currentUser.is_verified ? 'Verified Technician ✓' : 'Awaiting Admin Verification'}</strong>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <h2 style={{ margin: 0, fontSize: 19 }}>
                  {currentUser.role === 'ARTISAN' ? 'Incoming & Active Jobs' : 'My Service Bookings'}
                </h2>
                {currentUser.role === 'CUSTOMER' && (
                  <div style={{ fontSize: 13 }}>
                    Payment Method:{' '}
                    <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} style={{ padding: '6px 10px' }}>
                      <option value="MOMO">MTN MoMo</option>
                      <option value="ORANGE_MONEY">Orange Money</option>
                      <option value="CASH">Cash After Inspection</option>
                    </select>
                  </div>
                )}
              </div>

              {myJobs.length === 0 ? (
                <div style={{ background: '#fff', padding: 24, borderRadius: 12, border: '1px solid #e2e8f0', color: '#64748b' }}>
                  {currentUser.role === 'CUSTOMER'
                    ? 'You have no bookings yet. Switch to "Browse Verified Artisans" to hire a technician.'
                    : 'No job requests assigned to you yet.'}
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {myJobs.map((j) => (
                    <div key={j.id} style={{ background: '#fff', borderRadius: 12, padding: 18, border: '1px solid #e2e8f0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <strong>#{j.id} {j.category}</strong>
                            <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#f1f5f9' }}>{j.status}</span>
                          </div>
                          <p style={{ margin: '6px 0', fontSize: 14 }}>{j.description}</p>
                          <div style={{ fontSize: 13, color: '#475569' }}>
                            Location: <strong>{j.quarter}</strong> ({j.landmark_note}) • Offer: <strong>{Number(j.offered_price).toLocaleString()} XAF</strong>
                          </div>
                          <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
                            {currentUser.role === 'ARTISAN'
                              ? `Customer: ${j.customer_name} (Phone: ${j.customer_phone})`
                              : `Technician: ${j.artisan_name}`}
                          </div>
                          {j.status === 'COMPLETED' && (
                            <div style={{ marginTop: 6, fontSize: 13, color: '#047857', fontWeight: 600 }}>
                              Paid ({j.payment_method}) • Artisan 90%: {Number(j.net_artisan_amount).toLocaleString()} XAF | Platform 10%: {Number(j.platform_fee).toLocaleString()} XAF
                            </div>
                          )}
                        </div>

                        {/* ROLE-SPECIFIC ACTION BUTTONS */}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {currentUser.role === 'ARTISAN' && j.status === 'PENDING' && (
                            <>
                              <button onClick={() => updateJobStatus(j.id, 'ACCEPTED')} style={{ padding: '8px 14px', background: '#0284c7', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>
                                Accept Job
                              </button>
                              <button onClick={() => updateJobStatus(j.id, 'CANCELLED')} style={{ padding: '8px 12px', background: '#e2e8f0', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                                Decline
                              </button>
                            </>
                          )}

                          {currentUser.role === 'ARTISAN' && j.status === 'ACCEPTED' && (
                            <button onClick={() => updateJobStatus(j.id, 'IN_PROGRESS')} style={{ padding: '8px 14px', background: '#d97706', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>
                              Start On-Site Work
                            </button>
                          )}

                          {currentUser.role === 'CUSTOMER' && (j.status === 'ACCEPTED' || j.status === 'IN_PROGRESS') && (
                            <>
                              <button onClick={() => completeAndPay(j.id)} style={{ padding: '8px 14px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600, cursor: 'pointer' }}>
                                Confirm Done & Pay ({payMethod})
                              </button>
                              <button onClick={() => updateJobStatus(j.id, 'DISPUTED')} style={{ padding: '8px 12px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                                Report Dispute
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* VERIFIED CUSTOMER REVIEW FORM */}
                      {currentUser.role === 'CUSTOMER' && j.status === 'COMPLETED' && !j.review_rating && (
                        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <select
                            value={(reviewForms[j.id]?.rating) || 5}
                            onChange={(e) => setReviewForms({ ...reviewForms, [j.id]: { ...reviewForms[j.id], rating: e.target.value } })}
                            style={{ padding: 6 }}
                          >
                            {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} ★</option>)}
                          </select>
                          <input
                            placeholder="Rate this technician's work..."
                            value={(reviewForms[j.id]?.comment) || ''}
                            onChange={(e) => setReviewForms({ ...reviewForms, [j.id]: { ...reviewForms[j.id], comment: e.target.value } })}
                            style={{ flex: 1, padding: 6, minWidth: 200 }}
                          />
                          <button onClick={() => submitReview(j)} style={{ padding: '6px 14px', background: '#0f172a', color: '#fff', border: 'none', borderRadius: 6, fontWeight: 600, cursor: 'pointer' }}>
                            Post Verified Review
                          </button>
                        </div>
                      )}

                      {j.review_rating && (
                        <div style={{ marginTop: 10, fontSize: 13, color: '#b45309' }}>
                          <strong>Verified Review:</strong> {'★'.repeat(j.review_rating)} — "{j.review_comment}"
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      )}
    </div>
  );
}