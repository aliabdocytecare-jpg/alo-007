import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, dirArrow } from '../../lib/i18n';
import { Msg, useAsync } from '../../components/ui';

export default function Profile() {
  const { t, lang } = useI18n();
  const { session, logout } = useAuth();
  const nav = useNavigate();
  const { data: me, err, loading } = useAsync(() => api.get('/auth/me').then(r => r.data));
  const p = me?.profile || session?.profile || {};
  const isAr = lang === 'ar';

  return (
    <div>
      <div className="alo-page-head">
        <h1>{t('profile')}</h1>
        <Link className="btn" to="/">{dirArrow('back', lang)} {t('home')}</Link>
      </div>
      <Msg err={err} />
      {loading && !p.full_name && <p className="muted">{t('loading')}</p>}
      <section className="box">
        <h2>{t('patientInfo')}</h2>
        <div className="alo-table-wrap">
          <table className="alo-table">
            <tbody>
              <tr><th>{t('fullName')}</th><td><strong>{p.full_name || '—'}</strong></td></tr>
              <tr><th>{t('phone')}</th><td dir="ltr">{p.phone || '—'}</td></tr>
              <tr><th>{t('email')}</th><td dir="ltr">{p.email || '—'}</td></tr>
              <tr><th>{t('dob')}</th><td dir="ltr">{p.dob || '—'}</td></tr>
              <tr><th>{t('gender')}</th><td>{p.gender === 'FEMALE' ? t('female') : p.gender === 'MALE' ? t('male') : (p.gender || '—')}</td></tr>
              <tr><th>{t('nationality')}</th><td>{p.nationality || '—'}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="row" style={{ marginTop: 14, gap: 10 }}>
          <Link className="btn" to="/cases?tab=upcoming">{isAr ? 'المواعيد القادمة' : 'Upcoming Appointments'}</Link>
          <Link className="btn" to="/cases?tab=completed">{isAr ? 'ملفي الصحي' : 'My Health (Completed)'}</Link>
          <button type="button" className="btn btn-danger" onClick={async () => { await logout(); nav('/'); }}>{t('logout')}</button>
        </div>
      </section>
    </div>
  );
}
