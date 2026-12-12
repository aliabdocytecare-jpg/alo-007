// US-PAT-001/002 (patient OTP) + F-AUTH-03 (staff). Mock hint shown when enabled.
import { useState, useEffect } from 'react';
import { useNavigate, Navigate, useSearchParams, Link } from 'react-router-dom';
import { api, errMsg } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { Msg, Field, PasswordInput, Spinner } from '../components/ui';

// Easy 1-line switch once client confirms slogan vs no-slogan logo variant:
const BRAND_LOGO_SRC = '/brand/alo-doctor-new-logo.svg';

export default function Login({ forcedPortal = null }) {
  const { t, toggle } = useI18n();
  const { session, refresh } = useAuth();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectPath = searchParams.get('redirect');
  const portalParam = forcedPortal || searchParams.get('portal') || searchParams.get('tab');
  const initialTab = ['patient', 'staff', 'hospital'].includes(portalParam) ? portalParam : 'patient';
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (['patient', 'staff', 'hospital'].includes(portalParam)) {
      setTab(portalParam);
      setErr('');
    }
  }, [portalParam]);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [exists, setExists] = useState(false);
  const [mock, setMock] = useState(false);
  const [patientMode, setPatientMode] = useState('phone'); // 'phone' | 'password' | 'otp' | 'set_password'
  const [isResetFlow, setIsResetFlow] = useState(false);
  const [patientPassword, setPatientPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [patientName, setPatientName] = useState('');
  const [reg, setReg] = useState({ full_name: '', dob: '', gender: '', nationality: '', email: '' });
  const [staff, setStaff] = useState({ email: '', password: '' });
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');
  const [hospPhone, setHospPhone] = useState('');
  const [hospOtp, setHospOtp] = useState('');
  const [hospOtpSent, setHospOtpSent] = useState(false);
  const [hospMode, setHospMode] = useState('phone'); // 'phone' | 'password' | 'otp' | 'set_password'
  const [hospResetFlow, setHospResetFlow] = useState(false);
  const [hospPassword, setHospPassword] = useState('');
  const [hospNewPassword, setHospNewPassword] = useState('');
  const [hospConfirmPassword, setHospConfirmPassword] = useState('');
  const [hospName, setHospName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (session) {
    const hospId = session.hospital_id || session.profile?.hospital_id || session.hospital?.id;
    const safeRedirect = redirectPath && redirectPath.startsWith('/') ? redirectPath : '/';
    return <Navigate to={session.kind === 'patient' ? safeRedirect : hospId ? '/hospital' : session.role === 'admin' ? '/admin' : '/staff'} replace />;
  }

  const handleContinue = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!phone.trim()) return;
    setBusy(true); setErr('');
    try {
      const trimmedPhone = phone.trim();
      const { data } = await api.post('/auth/check-phone', { phone: trimmedPhone });
      if (data.phone) setPhone(data.phone);
      setExists(data.exists);
      setPatientName(data.name || '');
      if (data.exists && data.hasPassword) {
        setPatientMode('password');
      } else {
        await triggerSendOtp(data.phone || trimmedPhone, data.exists);
      }
    } catch (error) {
      setErr(errMsg(error));
    }
    setBusy(false);
  };

  const triggerSendOtp = async (targetPhone, patientExists) => {
    setBusy(true); setErr('');
    try {
      const p = targetPhone || phone.trim();
      const { data } = await api.post('/auth/send-otp', { phone: p });
      setOtpSent(true);
      const isEx = patientExists !== undefined ? patientExists : (data.exists !== undefined ? Boolean(data.exists) : !data.isNew);
      setExists(isEx);
      if (data.phone) setPhone(data.phone);
      setMock(data.mock);
      setPatientMode('otp');
    } catch (error) {
      setErr(errMsg(error));
    }
    setBusy(false);
  };

  const loginWithPassword = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!patientPassword) {
      setErr('Please enter your password');
      return;
    }
    setBusy(true); setErr('');
    try {
      await api.post('/auth/patient-login', { phone: phone.trim(), password: patientPassword });
      await refresh();
      nav('/', { replace: true });
    } catch (error) {
      setErr(errMsg(error));
    }
    setBusy(false);
  };

  const savePasswordAndProceed = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!newPassword || newPassword.length < 6) {
      setErr('Password must be at least 6 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErr('Passwords do not match');
      return;
    }
    setBusy(true); setErr('');
    try {
      await api.post('/auth/set-password', {
        password: newPassword,
        phone: phone.trim(),
        otp
      });
      await refresh();
      nav('/', { replace: true });
    } catch (error) {
      setErr(errMsg(error));
    }
    setBusy(false);
  };

  const skipPasswordAndProceed = async () => {
    await refresh();
    nav('/', { replace: true });
  };

  const finish = async () => {
    setBusy(true); setErr('');
    try {
      const trimmedPhone = phone.trim();
      let res;
      if (exists) {
        res = await api.post('/auth/verify-otp', { phone: trimmedPhone, otp });
      } else {
        try {
          res = await api.post('/auth/register', { phone: trimmedPhone, otp, ...reg });
        } catch (regErr) {
          if (regErr.response?.status === 409 || regErr.response?.data?.code === 'ACCOUNT_EXISTS') {
            res = await api.post('/auth/verify-otp', { phone: trimmedPhone, otp });
          } else {
            throw regErr;
          }
        }
      }
      if (!res.data?.hasPassword || isResetFlow) {
        setPatientMode('set_password');
        setBusy(false);
        return;
      }
      await refresh();
      nav('/', { replace: true });
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const staffLogin = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post('/auth/staff-login', staff);
      await refresh();
      nav(data.role === 'admin' ? '/admin' : '/staff', { replace: true });
    } catch (e) {
      if (e.response?.data?.code === 'EMAIL_NOT_VERIFIED') {
        setErr(e.response?.data?.error || 'Email not verified. Please activate your account via the invitation link sent to your email.');
      } else {
        setErr(errMsg(e));
      }
    }
    setBusy(false);
  };

  const sendResetLink = async () => {
    if (!forgotEmail?.trim()) {
      setErr('Please enter your email address.');
      return;
    }
    setBusy(true); setErr(''); setForgotSuccess('');
    try {
      const res = await api.post('/auth/forgot-password', { email: forgotEmail });
      setForgotSuccess(res.data?.message || t('resetLinkSent') || 'Password reset link sent to your email.');
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleHospContinue = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!hospPhone.trim()) return;
    setBusy(true); setErr('');
    try {
      const { data } = await api.post('/auth/staff/check-phone', { phone: hospPhone.trim() });
      if (data.phone) setHospPhone(data.phone);
      setHospName(data.name || '');
      if (data.hasPassword) {
        setHospMode('password');
      } else {
        await sendHospOtp(data.phone || hospPhone.trim());
      }
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const sendHospOtp = async (targetPhone) => {
    setBusy(true); setErr('');
    try {
      const p = targetPhone || hospPhone.trim();
      await api.post('/auth/staff/otp/send', { phone: p });
      setHospOtpSent(true);
      setHospMode('otp');
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const loginHospWithPassword = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!hospPassword) return setErr('Please enter your password.');
    setBusy(true); setErr('');
    try {
      await api.post('/auth/staff/password-login', { phone: hospPhone.trim(), password: hospPassword });
      await refresh();
      nav('/hospital', { replace: true });
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const verifyHospOtp = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await api.post('/auth/staff/otp/verify', { phone: hospPhone.trim(), otp: hospOtp });
      if (!data?.hasPassword || hospResetFlow) {
        setHospMode('set_password');
        setBusy(false);
        return;
      }
      await refresh();
      nav('/hospital', { replace: true });
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const saveHospPasswordAndProceed = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!hospNewPassword || hospNewPassword.length < 6) {
      return setErr('Password must be at least 6 characters.');
    }
    if (hospNewPassword !== hospConfirmPassword) {
      return setErr('Passwords do not match.');
    }
    setBusy(true); setErr('');
    try {
      await api.post('/auth/staff/set-password', {
        password: hospNewPassword,
        phone: hospPhone.trim(),
        otp: hospOtp
      });
      await refresh();
      nav('/hospital', { replace: true });
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const skipHospPasswordAndProceed = async () => {
    await refresh();
    nav('/hospital', { replace: true });
  };

  const portalBadgeText = tab === 'hospital'
    ? t('hospitalClinic')
    : tab === 'staff'
      ? t('staffLogin')
      : t('patientLogin');

  return (
    <div className="alo-login-shell">
      <div className="alo-login-banner" />
      <div className="alo-login-container">
        <header className="alo-login-header">
          <Link to="/" style={{ display: 'inline-block' }}>
            <img src={BRAND_LOGO_SRC} alt="ALO DOCTOR" className="alo-login-logo" />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Link to="/" className="alo-login-lang-btn" style={{ textDecoration: 'none' }}>
              ← {t('home')}
            </Link>
            <button type="button" className="alo-login-lang-btn" onClick={toggle}>{t('language')}</button>
          </div>
        </header>
        <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="alo-brand-tenant-pill" style={{ fontSize: '0.88rem', padding: '4px 12px' }}>
            {portalBadgeText}
          </span>
        </div>
        <Msg err={err} />
        {tab === 'hospital' && (
          <section className="alo-login-card">
          <h2>{t('hospitalLoginTitle')}</h2>
          <p className="muted">{t('hospitalLoginDesc')}</p>

          {/* State 1: Phone Input */}
          {hospMode === 'phone' && (
            <form onSubmit={handleHospContinue}>
              <Field label={t('phone')}>
                <input
                  value={hospPhone}
                  onChange={e => setHospPhone(e.target.value)}
                  placeholder="05XXXXXXXX or +9665XXXXXXXX"
                  dir="ltr"
                  autoFocus
                />
              </Field>
              <div className="row" style={{ marginTop: 12, gap: 10 }}>
                <button type="submit" disabled={busy || !hospPhone.trim()}>
                  {busy ? t('loading') : t('continueBtn')}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setHospResetFlow(false); sendHospOtp(); }}
                  disabled={busy || !hospPhone.trim()}
                  style={{ fontSize: '0.85rem' }}
                >
                  {t('signInWithOtp')}
                </button>
              </div>
            </form>
          )}

          {/* State 2: Password Login */}
          {hospMode === 'password' && (
            <form onSubmit={loginHospWithPassword}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div>
                  <span className="muted" style={{ fontSize: '0.85rem', display: 'block' }}>Signing in as:</span>
                  <strong>{hospPhone} {hospName ? `(${hospName})` : ''}</strong>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                  onClick={() => { setHospMode('phone'); setHospPassword(''); setErr(''); }}
                >
                  Change Phone
                </button>
              </div>

              <Field label={t('password')}>
                <PasswordInput
                  value={hospPassword}
                  onChange={e => setHospPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoFocus
                />
              </Field>

              <div className="row" style={{ marginTop: 14, gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" disabled={busy || !hospPassword}>
                  {busy ? t('loading') : (t('login') || 'Sign In')}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setHospResetFlow(true); sendHospOtp(); }}
                  disabled={busy}
                  style={{ fontSize: '0.85rem' }}
                >
                  🔑 Forgot password? Reset via OTP
                </button>
              </div>
            </form>
          )}

          {/* State 3: OTP Verification */}
          {hospMode === 'otp' && (
            <div>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <strong>Verify WhatsApp OTP</strong>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                  onClick={() => { setHospMode('phone'); setHospOtpSent(false); setHospOtp(''); setErr(''); }}
                >
                  Change Phone
                </button>
              </div>
              <p className="muted" style={{ margin: '0 0 10px' }}>
                Verification code sent to <strong>{hospPhone}</strong> via WhatsApp.
              </p>
              <Field label={t('otp')}>
                <input
                  value={hospOtp}
                  onChange={e => setHospOtp(e.target.value)}
                  placeholder="6-digit code"
                  dir="ltr"
                  maxLength={6}
                  autoFocus
                />
              </Field>
              <div className="row" style={{ marginTop: 12, gap: 10 }}>
                <button disabled={busy || hospOtp.length < 4} onClick={verifyHospOtp}>
                  {busy ? t('loading') : 'Verify & Continue'}
                </button>
                <button type="button" className="btn" onClick={() => sendHospOtp()}>
                  Resend OTP
                </button>
              </div>
            </div>
          )}

          {/* State 4: Set / Reset Password */}
          {hospMode === 'set_password' && (
            <form onSubmit={saveHospPasswordAndProceed}>
              <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 8, padding: 14, marginBottom: 14 }}>
                <h3 style={{ margin: '0 0 4px', color: '#166534' }}>
                  {hospResetFlow ? '🔐 Reset Your Account Password' : '🔐 Set Your Account Password'}
                </h3>
                <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                  {hospResetFlow
                    ? 'Enter your new password below. Your old password will be replaced immediately.'
                    : 'Set a password now so you can sign in directly next time without waiting for a WhatsApp OTP!'}
                </p>
              </div>

              <Field label="New Password (min 6 characters)">
                <PasswordInput
                  value={hospNewPassword}
                  onChange={e => setHospNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  autoFocus
                />
              </Field>

              <Field label="Confirm Password">
                <PasswordInput
                  value={hospConfirmPassword}
                  onChange={e => setHospConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                />
              </Field>

              <div className="row" style={{ marginTop: 14, gap: 10 }}>
                <button type="submit" disabled={busy || !hospNewPassword || hospNewPassword.length < 6}>
                  {busy ? t('loading') : (hospResetFlow ? 'Reset Password & Sign In' : 'Save Password & Enter')}
                </button>
                <button type="button" className="btn" onClick={skipHospPasswordAndProceed} disabled={busy}>
                  {hospResetFlow ? 'Skip & Sign In →' : 'Skip for Now →'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      {tab === 'patient' && (
        <section className="alo-login-card">
          {/* State 1: Enter Phone Number */}
          {patientMode === 'phone' && (
            <form onSubmit={handleContinue}>
              <Field label={t('phone')}>
                <input
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="+9665XXXXXXXX or +91XXXXXXXXXX"
                  dir="ltr"
                  autoFocus
                />
              </Field>
              <p className="muted" style={{ marginTop: 4 }}>{t('phoneHint')}</p>
              <div className="row" style={{ marginTop: 14, gap: 10 }}>
                <button type="submit" disabled={busy || !phone.trim()}>
                  {busy && <Spinner />}
                  {busy ? t('loading') : t('continueBtn')}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setIsResetFlow(false); triggerSendOtp(); }}
                  disabled={busy || !phone.trim()}
                  style={{ fontSize: '0.85rem' }}
                >
                  {t('signInWithOtp')}
                </button>
              </div>
            </form>
          )}

          {/* State 2: Password Login (shown automatically when patient has a password) */}
          {patientMode === 'password' && (
            <form onSubmit={loginWithPassword}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div>
                  <span className="muted" style={{ fontSize: '0.85rem', display: 'block' }}>Signing in as:</span>
                  <strong>{phone} {patientName ? `(${patientName})` : ''}</strong>
                </div>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                  onClick={() => { setPatientMode('phone'); setPatientPassword(''); setErr(''); }}
                >
                  Change Phone
                </button>
              </div>

              <Field label={t('password')}>
                <PasswordInput
                  value={patientPassword}
                  onChange={e => setPatientPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoFocus
                />
              </Field>

              <div className="row" style={{ marginTop: 14, gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" disabled={busy || !patientPassword}>
                  {busy ? t('loading') : (t('login') || 'Sign In')}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => { setIsResetFlow(true); triggerSendOtp(); }}
                  disabled={busy}
                  style={{ fontSize: '0.85rem' }}
                >
                  🔑 Forgot password? Reset via OTP
                </button>
              </div>
            </form>
          )}

          {/* State 3: OTP Verification & Registration */}
          {patientMode === 'otp' && (
            <div>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h2>{exists ? t('returningPatientHeading') : t('newPatientHeading')}</h2>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                  onClick={() => { setPatientMode('phone'); setOtpSent(false); setOtp(''); setErr(''); }}
                >
                  Change Phone
                </button>
              </div>
              <p className="muted" style={{ margin: '0 0 10px' }}>
                Verification code sent to <strong>{phone}</strong> via WhatsApp.
              </p>
              {mock && <p className="muted">{t('mockHint')}</p>}

              <Field label={t('otp')}>
                <input
                  value={otp}
                  onChange={e => setOtp(e.target.value)}
                  placeholder="6-digit code"
                  dir="ltr"
                  maxLength={6}
                  autoFocus
                />
              </Field>

              {!exists && (
                <>
                  <Field label={`${t('fullName')} *`}><input value={reg.full_name} onChange={e => setReg({ ...reg, full_name: e.target.value })} /></Field>
                  <div className="grid2">
                    <Field label={t('dob')}><input type="date" value={reg.dob} onChange={e => setReg({ ...reg, dob: e.target.value })} /></Field>
                    <Field label={t('gender')}>
                      <select value={reg.gender} onChange={e => setReg({ ...reg, gender: e.target.value })}>
                        <option value="">—</option><option value="FEMALE">{t('female')}</option><option value="MALE">{t('male')}</option>
                      </select>
                    </Field>
                  </div>
                  <div className="grid2">
                    <Field label={t('nationality')}><input value={reg.nationality} onChange={e => setReg({ ...reg, nationality: e.target.value })} /></Field>
                    <Field label={t('emailOptional')}><input type="email" value={reg.email} onChange={e => setReg({ ...reg, email: e.target.value })} /></Field>
                  </div>
                </>
              )}

              <div className="row" style={{ marginTop: 14, gap: 10 }}>
                <button onClick={finish} disabled={busy || otp.length < 4}>
                  {busy ? t('loading') : exists ? t('verify') : t('register')}
                </button>
                <button type="button" className="btn" onClick={() => triggerSendOtp()}>
                  Resend OTP
                </button>
              </div>
            </div>
          )}

          {/* State 4: Set / Reset Password Prompt (First time or Forgot Password) */}
          {patientMode === 'set_password' && (
            <form onSubmit={savePasswordAndProceed}>
              <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 8, padding: 14, marginBottom: 14 }}>
                <h3 style={{ margin: '0 0 4px', color: '#166534' }}>
                  {isResetFlow ? '🔐 Reset Your Account Password' : '🔐 Set Your Account Password'}
                </h3>
                <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                  {isResetFlow
                    ? 'Enter your new password below. Your old password will be replaced immediately.'
                    : 'Set a password now so you can sign in directly next time without waiting for a WhatsApp OTP!'}
                </p>
              </div>

              <Field label="New Password (min 6 characters)">
                <PasswordInput
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  autoFocus
                />
              </Field>

              <Field label="Confirm Password">
                <PasswordInput
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                />
              </Field>

              <div className="row" style={{ marginTop: 14, gap: 10 }}>
                <button type="submit" disabled={busy || !newPassword || newPassword.length < 6}>
                  {busy ? t('loading') : (isResetFlow ? 'Reset Password & Sign In' : 'Save Password & Enter')}
                </button>
                <button type="button" className="btn" onClick={skipPasswordAndProceed} disabled={busy}>
                  {isResetFlow ? 'Skip & Sign In →' : 'Skip for Now →'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      {tab === 'staff' && !forgotMode && (
        <section className="alo-login-card">
          <Field label={t('email')}>
            <input
              value={staff.email}
              onChange={e => setStaff({ ...staff, email: e.target.value })}
              dir="ltr"
              placeholder="staff@hospital.com"
            />
          </Field>
          <Field label={t('password')}>
            <PasswordInput
              value={staff.password}
              onChange={e => setStaff({ ...staff, password: e.target.value })}
              dir="ltr"
            />
          </Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              className="alo-link-btn"
              onClick={() => { setForgotMode(true); setErr(''); setForgotSuccess(''); setForgotEmail(staff.email || ''); }}
              style={{ background: 'none', border: 'none', color: '#037B7E', padding: '4px 0', fontSize: '0.88rem', textDecoration: 'underline', cursor: 'pointer' }}
            >
              {t('forgotPassword')}
            </button>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={staffLogin} disabled={busy}>{t('login')}</button>
          </div>
        </section>
      )}
      {tab === 'staff' && forgotMode && (
        <section className="alo-login-card">
          <h2>{t('forgotPassword')}</h2>
          <p className="muted" style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
            Enter your registered staff email address. We will send you a secure link to reset your password.
          </p>
          {forgotSuccess ? (
            <div>
              <div style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0', borderRadius: 6, padding: '0.85rem', marginBottom: '1.25rem', fontSize: '0.92rem' }}>
                ✓ {forgotSuccess}
              </div>
              <button type="button" onClick={() => { setForgotMode(false); setForgotSuccess(''); setErr(''); }}>
                ← {t('backToSignIn')}
              </button>
            </div>
          ) : (
            <>
              <Field label={t('email')}>
                <input
                  value={forgotEmail}
                  onChange={e => setForgotEmail(e.target.value)}
                  dir="ltr"
                  placeholder="staff@hospital.com"
                  disabled={busy}
                  autoFocus
                />
              </Field>
              <div className="row" style={{ marginTop: 14, gap: 10 }}>
                <button onClick={sendResetLink} disabled={busy || !forgotEmail.trim()}>
                  {busy ? t('loading') : t('sendResetLink')}
                </button>
                <button type="button" className="btn" onClick={() => { setForgotMode(false); setErr(''); }}>
                  {t('backToSignIn')}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      </div>
    </div>
  );
}