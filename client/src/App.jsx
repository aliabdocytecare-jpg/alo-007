import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { api } from './lib/api';
import { useAuth } from './lib/auth';
import { useI18n } from './lib/i18n';
import Login from './pages/Login';
import ActivateAccount from './pages/auth/ActivateAccount';
import ResetPassword from './pages/auth/ResetPassword';
import Home from './pages/patient/Home';
import Book from './pages/patient/Book';
import MyCases from './pages/patient/MyCases';
import CaseView from './pages/patient/CaseView';
import Profile from './pages/patient/Profile';
import StaffDashboard from './pages/staff/Dashboard';
import CaseOps from './pages/staff/CaseOps';
import Admin from './pages/admin/Admin';
import Review from './pages/Review';
import Notifications from './pages/Notifications';
import Kiosk from './pages/public/Kiosk';
import WaitingScreen from './pages/public/WaitingScreen';
import PatientTracker from './pages/public/PatientTracker';
import ReportsUpload from './pages/public/ReportsUpload';
import QrCheckin from './pages/public/QrCheckin';
import IntlReview from './pages/public/IntlReview';
import HospitalDashboard from './pages/hospital/HospitalDashboard';
import IntlOpinionsQueue from './pages/staff/IntlOpinionsQueue';
import NurseChats from './pages/staff/NurseChats';
import { ErrorBoundary } from './components/ui';
import { SidebarProvider, useSidebarMenu } from './lib/sidebar';

const LOGIN_PATH_KEY = 'alodoc_login_path';

function loginPathForSession(session) {
  if (!session) return '/login';
  const hospId = session.hospital_id || session.profile?.hospital_id || session.hospital?.id;
  if (hospId || ['hospital_admin', 'reception', 'lab', 'pharmacy'].includes(session.role)) {
    return '/hospital-login';
  }
  if (session.kind === 'staff' || ['admin', 'nurse', 'coordinator', 'doctor'].includes(session.role)) {
    return '/staff-login';
  }
  return '/login';
}

function Layout({ children }) {
  const { session, logout } = useAuth();
  const { lang, t, toggle } = useI18n();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [nurseChatBadge, setNurseChatBadge] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 860 : true));
  const sidebarCtx = useSidebarMenu();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setSidebarOpen(window.innerWidth > 860);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!session) return;
    try { sessionStorage.setItem(LOGIN_PATH_KEY, loginPathForSession(session)); } catch {}
    let live = true;
    const isNurseNav = !session.hospital_id && ['nurse', 'coordinator', 'admin'].includes(session.role);
    const refreshNurseBadge = () => {
      if (!isNurseNav) return;
      api.get('/staff/nurse-chats?status=open').then(r => {
        if (live) setNurseChatBadge(r.data.total_unread || r.data.open_count || 0);
      }).catch(() => {});
    };
    const poll = () => {
      api.get('/notifications').then(r => { if (live) setUnread(r.data.unread); }).catch(() => {});
      refreshNurseBadge();
    };
    poll();
    const iv = setInterval(poll, 30_000);
    let es = null;
    if (isNurseNav && typeof EventSource !== 'undefined') {
      es = new EventSource('/api/v1/staff/nurse-chats/stream', { withCredentials: true });
      es.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.type === 'init') {
            if (live) setNurseChatBadge(data.total_unread || data.open_count || 0);
          } else {
            refreshNurseBadge();
          }
        } catch {}
      };
    }
    return () => {
      live = false;
      clearInterval(iv);
      if (es) es.close();
    };
  }, [session]);

  const doLogout = async () => {
    const dest = loginPathForSession(session);
    try { sessionStorage.setItem(LOGIN_PATH_KEY, dest); } catch {}
    await logout();
    nav(dest, { replace: true });
  };
  const hospId = session?.hospital_id || session?.profile?.hospital_id || session?.hospital?.id;
  const tenantName = (lang === 'ar' && (session?.tenant?.name_ar || session?.hospital?.name_ar)) || session?.tenant?.name || session?.hospital?.name || t('hospitalClinic');

  const isPatient = session?.kind === 'patient';
  const useSideNav = Boolean(session) && !isPatient;

  if (!useSideNav) {
    return (
      <div className="alo-brand-portal">
        <header className="top">
          <Link className="brand" to={isPatient ? '/' : hospId ? '/hospital' : session?.role === 'admin' ? '/admin' : '/staff'}>
            <img
              src="/brand/alo-doctor-new-logo.svg"
              alt="ALO DOCTOR"
              style={{ height: 40, width: 'auto', display: 'block' }}
            />
            {hospId && <span className="alo-brand-tenant-pill">{tenantName}</span>}
          </Link>
          <nav>
            {isPatient && (<><NavLink to="/" end>{t('home')}</NavLink><NavLink to="/cases">{t('myCases')}</NavLink></>)}
            {session && <NavLink to="/notifications">{t('notifications')}{unread > 0 ? ` [${unread}]` : ''}</NavLink>}
          </nav>
          <span className="spacer" />
          <button onClick={toggle}>{t('language')}</button>
          {session && <span className="muted alo-brand-user-name">{session.profile?.full_name || session.email}</span>}
          {session && <button onClick={doLogout}>{t('logout')}</button>}
        </header>
        <main className="wrap">{children}</main>
      </div>
    );
  }

  const pageMenu = sidebarCtx?.menu;
  const closeOnMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 860) setSidebarOpen(false);
  };

  const renderSubMenu = (routeMatch) => {
    if (!routeMatch || !pageMenu?.items?.length) return null;
    return (
      <div className="alo-sidebar-submenu">
        {pageMenu.title && (
          <div className="alo-sidebar-submenu-title">{pageMenu.title}</div>
        )}
        {pageMenu.items.map(item => (
          <button
            key={item.key}
            type="button"
            className={`alo-sidebar-subitem ${pageMenu.activeKey === item.key ? 'active' : ''}`}
            onClick={() => { pageMenu.onSelect(item.key); closeOnMobile(); }}
          >
            <span>{item.label}</span>
            {item.count !== undefined && <span className="alo-sidebar-subcount">[{item.count}]</span>}
          </button>
        ))}
      </div>
    );
  };

  const isStaffDash = pathname === '/staff';
  const isAdminDash = pathname === '/admin';
  const isHospitalDash = pathname === '/hospital' || pathname.startsWith('/hospital/');

  return (
    <div className="alo-brand-portal">
      <header className="top">
        <button
          type="button"
          className="alo-hamburger-btn"
          aria-label={t('toggleMenu')}
          onClick={() => setSidebarOpen(o => !o)}
        >
          ☰
        </button>
        <Link className="brand" to={hospId ? '/hospital' : session?.role === 'admin' ? '/admin' : '/staff'}>
          <img
            src="/brand/alo-doctor-new-logo.svg"
            alt="ALO DOCTOR"
            style={{ height: 38, width: 'auto', display: 'block' }}
          />
          {hospId && <span className="alo-brand-tenant-pill">{tenantName}</span>}
        </Link>
        <span className="spacer" />
        <button onClick={toggle}>{t('language')}</button>
        {session && <span className="muted alo-brand-user-name">{session.profile?.full_name || session.staff?.full_name || session.email}</span>}
        {session && <button onClick={doLogout}>{t('logout')}</button>}
      </header>

      <div className="alo-sidebar-shell">
        {sidebarOpen && <div className="alo-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
        <aside className={`alo-sidebar ${sidebarOpen ? '' : 'is-collapsed'}`}>
          <div>
            <div className="alo-sidebar-group-title">{t('dashboard')}</div>
            <nav className="alo-sidebar-nav">
              {session?.kind === 'staff' && !hospId && session.role !== 'admin' && (
                <>
                  <NavLink to="/staff" end className="alo-sidebar-item" onClick={closeOnMobile}>{t('dashboard')}</NavLink>
                  {renderSubMenu(isStaffDash)}
                  {['nurse', 'coordinator'].includes(session.role) && (
                    <>
                      <NavLink to="/staff/nurse-chats" className="alo-sidebar-item" onClick={closeOnMobile}>
                        <span>💬 {t('talkToNurse')}</span>
                        {nurseChatBadge > 0 && <span className="badge">{nurseChatBadge}</span>}
                      </NavLink>
                      <NavLink to="/staff/intl-opinions" className="alo-sidebar-item" onClick={closeOnMobile}>{t('intlQueue')}</NavLink>
                    </>
                  )}
                </>
              )}
              {session?.role === 'admin' && (
                <>
                  <NavLink to="/staff" end className="alo-sidebar-item" onClick={closeOnMobile}>{t('dashboard')}</NavLink>
                  {renderSubMenu(isStaffDash)}
                  <NavLink to="/staff/nurse-chats" className="alo-sidebar-item" onClick={closeOnMobile}>
                    <span>💬 {t('talkToNurse')}</span>
                    {nurseChatBadge > 0 && <span className="badge">{nurseChatBadge}</span>}
                  </NavLink>
                  <NavLink to="/staff/intl-opinions" className="alo-sidebar-item" onClick={closeOnMobile}>{t('intlQueue')}</NavLink>
                  <NavLink to="/admin" className="alo-sidebar-item" onClick={closeOnMobile}>{t('admin')}</NavLink>
                  {renderSubMenu(isAdminDash)}
                </>
              )}
              {hospId && (
                <>
                  <NavLink to="/hospital" end className="alo-sidebar-item" onClick={closeOnMobile}>{tenantName}</NavLink>
                  {renderSubMenu(isHospitalDash)}
                </>
              )}
              <NavLink to="/notifications" className="alo-sidebar-item" onClick={closeOnMobile}>
                <span>{t('notifications')}</span>
                {unread > 0 && <span className="badge">{unread}</span>}
              </NavLink>
            </nav>
          </div>
        </aside>

        <div className="alo-sidebar-main">
          <main className="wrap">{children}</main>
        </div>
      </div>
    </div>
  );
}

function Guard({ roles, loginPath = null, children }) {
  const { session } = useAuth();
  const { t } = useI18n();
  if (session === undefined) return <Layout><p>{t('loading')}</p></Layout>;
  if (!session) {
    let fallbackLogin = '/login';
    try { fallbackLogin = sessionStorage.getItem(LOGIN_PATH_KEY) || '/login'; } catch {}
    return <Navigate to={loginPath || fallbackLogin} replace />;
  }
  const hospId = session.hospital_id || session.profile?.hospital_id || session.hospital?.id;
  if (roles && !roles.includes(session.role) && !roles.includes(session.kind)) {
    const dest = session.kind === 'patient'
      ? '/'
      : hospId
        ? '/hospital'
        : session.role === 'admin'
          ? '/admin'
          : '/staff';
    return <Navigate to={dest} replace />;
  }
  return <Layout>{children}</Layout>;
}

function PublicOrPatientHome() {
  const { session } = useAuth();
  const { t } = useI18n();
  if (session === undefined) return <div className="wrap"><p>{t('loading')}</p></div>;
  if (session && session.kind !== 'patient') {
    const hospId = session.hospital_id || session.profile?.hospital_id || session.hospital?.id;
    const dest = hospId ? '/hospital' : session.role === 'admin' ? '/admin' : '/staff';
    return <Navigate to={dest} replace />;
  }
  return <Home />;
}

function PublicShell({ children }) {
  return <div className="alo-brand-portal alo-public-shell">{children}</div>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <SidebarProvider>
        <Routes>
        {/* Public & Specialist Routes (No Auth Required) */}
        <Route path="/login" element={<Login />} />
        <Route path="/staff-login" element={<Login forcedPortal="staff" />} />
        <Route path="/hospital-login" element={<Login forcedPortal="hospital" />} />
        <Route path="/activate-account" element={<ActivateAccount />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/kiosk" element={<PublicShell><Kiosk /></PublicShell>} />
        <Route path="/checkin/:qrToken" element={<PublicShell><QrCheckin /></PublicShell>} />
        <Route path="/screen" element={<PublicShell><WaitingScreen /></PublicShell>} />
        <Route path="/screen/:pin" element={<PublicShell><WaitingScreen /></PublicShell>} />
        <Route path="/p/:code" element={<PublicShell><PatientTracker /></PublicShell>} />
        <Route path="/upload-reports/:token" element={<PublicShell><ReportsUpload /></PublicShell>} />
        <Route path="/review/:token" element={<Review />} />
        <Route path="/review/intl/:token" element={<PublicShell><IntlReview /></PublicShell>} />

        {/* Public Landing & Patient Portal */}
        <Route path="/" element={<PublicOrPatientHome />} />
        <Route path="/book" element={<Guard roles={['patient']} loginPath="/login"><Book /></Guard>} />
        <Route path="/cases" element={<Guard roles={['patient']} loginPath="/login"><MyCases /></Guard>} />
        <Route path="/cases/:id" element={<Guard roles={['patient']} loginPath="/login"><CaseView /></Guard>} />
        <Route path="/profile" element={<Guard roles={['patient']} loginPath="/login"><Profile /></Guard>} />

        {/* Staff & Admin Portals */}
        <Route path="/notifications" element={<Guard><Notifications /></Guard>} />
        <Route path="/staff" element={<Guard roles={['nurse', 'coordinator', 'doctor', 'admin']} loginPath="/staff-login"><StaffDashboard /></Guard>} />
        <Route path="/staff/cases/:id" element={<Guard roles={['nurse', 'coordinator', 'doctor', 'admin']} loginPath="/staff-login"><CaseOps /></Guard>} />
        <Route path="/staff/nurse-chats" element={<Guard roles={['nurse', 'coordinator', 'admin']} loginPath="/staff-login"><NurseChats /></Guard>} />
        <Route path="/staff/intl-opinions" element={<Guard roles={['nurse', 'coordinator', 'admin']} loginPath="/staff-login"><IntlOpinionsQueue /></Guard>} />
        <Route path="/admin" element={<Guard roles={['admin']} loginPath="/staff-login"><Admin /></Guard>} />

        {/* Hospital Clinic Portal */}
        <Route path="/hospital" element={<Guard roles={['hospital_admin', 'doctor', 'reception', 'lab', 'pharmacy']} loginPath="/hospital-login"><HospitalDashboard /></Guard>} />
        <Route path="/hospital/*" element={<Guard roles={['hospital_admin', 'doctor', 'reception', 'lab', 'pharmacy']} loginPath="/hospital-login"><HospitalDashboard /></Guard>} />

        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </SidebarProvider>
    </ErrorBoundary>
  );
}
