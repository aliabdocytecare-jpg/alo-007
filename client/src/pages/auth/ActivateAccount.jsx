import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api, errMsg } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateRole, translateDynamic, dirArrow } from '../../lib/i18n';
import { Msg, Field, PasswordInput } from '../../components/ui';

export default function ActivateAccount() {
  const { t, toggle, lang } = useI18n();
  const { refresh } = useAuth();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';

  const [loading, setLoading] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [staffInfo, setStaffInfo] = useState(null);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Validate token on component mount
  useEffect(() => {
    if (!token) {
      setErr(t('noActivationToken'));
      setLoading(false);
      return;
    }

    let active = true;
    api.get(`/auth/activate-validate?token=${encodeURIComponent(token)}`)
      .then(res => {
        if (!active) return;
        setTokenValid(true);
        setStaffInfo(res.data.staff);
        setLoading(false);
      })
      .catch(e => {
        if (!active) return;
        setTokenValid(false);
        setErr(errMsg(e));
        setLoading(false);
      });

    return () => { active = false; };
  }, [token]);

  // Real-time password criteria
  const hasMinLength = password.length >= 10;
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const isFormValid = hasMinLength && hasUppercase && hasNumber && hasSpecial && passwordsMatch;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) {
      setErr(t('passwordComplexityError'));
      return;
    }

    setSubmitting(true);
    setErr('');
    try {
      const { data } = await api.post('/auth/activate-complete', {
        token,
        password,
        confirm_password: confirmPassword
      });

      if (data.token) {
        localStorage.setItem('alodoc_token', data.token);
      }
      setOkMsg(t('activationSuccess') || 'Account successfully activated! Redirecting...');
      await refresh();
      setTimeout(() => {
        nav(data.role === 'admin' ? '/admin' : '/staff', { replace: true });
      }, 1200);
    } catch (e) {
      setErr(errMsg(e));
      setSubmitting(false);
    }
  };

  return (
    <div className="alo-login-shell">
      <div className="alo-login-banner" />
      <div className="alo-login-container">
        <header className="alo-login-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <Link to="/" style={{ display: 'inline-block' }}>
            <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" className="alo-login-logo" />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Link to="/" className="alo-login-lang-btn" style={{ textDecoration: 'none' }}>
              {dirArrow('back', lang)} {t('home')}
            </Link>
            <button type="button" className="alo-login-lang-btn" onClick={toggle}>{t('language')}</button>
          </div>
        </header>

        <div className="alo-login-card">
        <h2 style={{ marginTop: 0, marginBottom: '0.5rem' }}>{t('activateAccount')}</h2>

        <Msg err={err} ok={okMsg} />

        {loading ? (
          <p className="muted">{t('validatingToken')}</p>
        ) : !tokenValid ? (
          <div style={{ marginTop: '1rem' }}>
            <div className="alo-info-banner is-danger" style={{ marginBottom: '1.25rem' }}>
              {t('invalidActivationLink')}
            </div>
            <Link
              to="/staff-login"
              style={{ display: 'inline-block', textDecoration: 'none', padding: '9px 18px', background: '#037B7E', color: '#fff', borderRadius: 8, fontWeight: 600 }}
            >
              {dirArrow('back', lang)} {t('backToSignIn')}
            </Link>
          </div>
        ) : (
          <div>
            {staffInfo && (
              <div className="alo-info-banner is-neutral" style={{ marginBottom: '1.25rem' }}>
                <div style={{ fontWeight: 700, fontSize: '1rem', color: '#062B62' }}>{staffInfo.full_name}</div>
                <div style={{ color: '#475569', fontSize: '0.9rem', marginTop: '2px' }} dir="ltr">{staffInfo.email}</div>
                <div style={{ marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="alo-status-pill is-info">
                    {translateRole(staffInfo.role, lang)}
                  </span>
                  {staffInfo.specialty && (
                    <span className="alo-status-pill is-neutral">
                      {translateDynamic(staffInfo.specialty, lang)}
                    </span>
                  )}
                </div>
              </div>
            )}

            <p style={{ color: '#475569', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              {t('setYourPassword')}
            </p>

            <form onSubmit={handleSubmit}>
              <Field label={t('password')}>
                <PasswordInput
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={t('enterStrongPassword')}
                  dir="ltr"
                  required
                  autoComplete="new-password"
                />
              </Field>

              <Field label={t('confirmPassword')} style={{ marginTop: '0.75rem' }}>
                <PasswordInput
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder={t('reenterPasswordConfirm')}
                  dir="ltr"
                  required
                  autoComplete="new-password"
                />
              </Field>

              {/* Real-time complexity check */}
              <div className="alo-info-banner is-neutral" style={{ margin: '1rem 0', fontSize: '0.82rem' }}>
                <div style={{ fontWeight: 700, marginBottom: '6px', color: '#062B62' }}>{t('passwordReqTitle')}</div>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <li style={{ color: hasMinLength ? '#059669' : '#94a3b8' }}>
                    {hasMinLength ? '✓' : '○'} {t('reqMin10')}
                  </li>
                  <li style={{ color: hasUppercase ? '#059669' : '#94a3b8' }}>
                    {hasUppercase ? '✓' : '○'} {t('reqUpper')}
                  </li>
                  <li style={{ color: hasNumber ? '#059669' : '#94a3b8' }}>
                    {hasNumber ? '✓' : '○'} {t('reqNumber')}
                  </li>
                  <li style={{ color: hasSpecial ? '#059669' : '#94a3b8' }}>
                    {hasSpecial ? '✓' : '○'} {t('reqSpecial')}
                  </li>
                  <li style={{ color: passwordsMatch ? '#059669' : '#94a3b8' }}>
                    {passwordsMatch ? '✓' : '○'} {t('reqMatch')}
                  </li>
                </ul>
              </div>

              <div style={{ marginTop: '1.25rem' }}>
                <button
                  type="submit"
                  disabled={!isFormValid || submitting}
                  style={{
                    width: '100%',
                    padding: '10px 16px',
                    fontSize: '1rem',
                    fontWeight: 600,
                    opacity: isFormValid && !submitting ? 1 : 0.65,
                    cursor: isFormValid && !submitting ? 'pointer' : 'not-allowed'
                  }}
                >
                  {submitting ? t('activating') : t('activateAndSignIn')}
                </button>
              </div>
            </form>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
