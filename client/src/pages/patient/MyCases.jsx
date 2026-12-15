// US-PAT-008: patient cases with Upcoming Appointments & Completed (My Health) tabs.
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDay } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { Msg, StatusBadge, useAsync } from '../../components/ui';

const TYPE_KEYS = { CONSULTATION: 'consultation', GMO: 'gmo', SERVICE: 'services' };
const COMPLETED_STATUSES = ['COMPLETED', 'FOLLOW_UP'];

export default function MyCases() {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const activeTab = params.get('tab') || 'all';
  const { data, err, loading, reload } = useAsync(() => api.get('/cases').then(r => r.data));
  const isAr = lang === 'ar';

  const allCases = data || [];
  const filtered = allCases.filter(c => {
    if (activeTab === 'upcoming') return !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status);
    if (activeTab === 'completed') return COMPLETED_STATUSES.includes(c.status);
    return true;
  });

  const heading = activeTab === 'upcoming'
    ? (isAr ? 'المواعيد والحالات القادمة' : 'Upcoming / Pending Appointments')
    : activeTab === 'completed'
      ? (isAr ? 'ملفي الصحي (الحالات المكتملة)' : 'My Health (Completed Cases)')
      : t('myCases');

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>{heading}</h1>
        <button onClick={reload}>{t('refresh')}</button>
      </div>
      <div className="tabs">
        <button className={activeTab === 'upcoming' ? 'active' : ''} onClick={() => setParams({ tab: 'upcoming' })}>
          {isAr ? 'القادمة / قيد المتابعة' : 'Upcoming / Pending'}
        </button>
        <button className={activeTab === 'completed' ? 'active' : ''} onClick={() => setParams({ tab: 'completed' })}>
          {isAr ? 'ملفي الصحي (المكتملة)' : 'My Health (Completed)'}
        </button>
        <button className={activeTab === 'all' ? 'active' : ''} onClick={() => setParams({})}>
          {isAr ? 'الكل' : 'All Cases'}
        </button>
      </div>
      <Msg err={err} />
      {loading && <p>{t('loading')}</p>}
      {data && !filtered.length && <p className="muted">{t('noItems')}</p>}
      {!!filtered.length && (
        <div className="alo-table-wrap">
          <table>
            <thead><tr><th>{t('caseId')}</th><th>{t('type')}</th><th>{t('created')}</th><th>{t('status')}</th><th></th></tr></thead>
            <tbody>
              {filtered.map(c => (
                <tr key={c.id}>
                  <td dir="ltr">{c.case_number}</td>
                  <td>{t(TYPE_KEYS[c.service_type])}{c.service_subtype ? ` / ${t(c.service_subtype === 'IN_PERSON' ? 'inPerson' : c.service_subtype === 'FOLLOW_UP' ? 'followUp' : 'online')}` : ''}</td>
                  <td>{fmtDay(c.created_at)}</td>
                  <td><StatusBadge status={c.status} /></td>
                  <td><Link className="btn" to={`/cases/${c.id}`}>{t('view')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
