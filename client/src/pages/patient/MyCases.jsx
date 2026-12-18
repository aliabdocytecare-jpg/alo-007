// US-PAT-008: patient cases with Upcoming Appointments & Completed (My Health) tabs.
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDay, fmtDate } from '../../lib/api';
import { useI18n, translateDynamic } from '../../lib/i18n';
import { Msg, StatusBadge, useAsync } from '../../components/ui';

const TYPE_KEYS = { CONSULTATION: 'consultation', GMO: 'gmo', SERVICE: 'services' };
const COMPLETED_STATUSES = ['COMPLETED', 'FOLLOW_UP'];

export default function MyCases() {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const activeTab = params.get('tab') || 'all';
  const { data, err, loading, reload } = useAsync(
    () => Promise.all([
      api.get('/cases').then(r => r.data || []),
      api.get('/walkin-bookings').then(r => r.data?.bookings || []).catch(() => [])
    ]).then(([remoteCases, walkins]) => ({ remoteCases, walkins }))
  );
  const isAr = lang === 'ar';

  const remoteCases = data?.remoteCases || [];
  const walkinBookings = data?.walkins || [];

  const filteredRemote = remoteCases.filter(c => {
    if (activeTab === 'upcoming') return !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status);
    if (activeTab === 'completed') return COMPLETED_STATUSES.includes(c.status);
    return true;
  });

  const filteredWalkins = walkinBookings.filter(b => {
    const isDone = b.status === 'completed' || b.arrival_status === 'done';
    const isCancelled = b.status === 'cancelled';
    if (activeTab === 'upcoming') return !isDone && !isCancelled;
    if (activeTab === 'completed') return isDone;
    return true;
  });

  const hasAny = filteredRemote.length > 0 || filteredWalkins.length > 0;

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
      {data && !hasAny && <p className="muted">{t('noItems')}</p>}
      {!!filteredWalkins.length && (
        <div className="alo-table-wrap" style={{ marginBottom: 16 }}>
          <h2 style={{ marginBottom: 8 }}>{isAr ? 'الاستشارات الحضورية (المستشفيات)' : 'Walk-in Hospital Consultations'}</h2>
          <table>
            <thead>
              <tr>
                <th>{t('caseId')}</th>
                <th>{t('type')}</th>
                <th>{isAr ? 'المستشفى والطبيب' : 'Hospital & Doctor'}</th>
                <th>{isAr ? 'الموعد' : 'Appointment'}</th>
                <th>{t('status')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filteredWalkins.map(b => {
                const hospName = (isAr && b.hospital?.name_ar) ? b.hospital.name_ar : (b.hospital?.name || '—');
                const isDone = b.status === 'completed' || b.arrival_status === 'done';
                const reqStatus = b.appointment_request?.status;
                const confirmationBadge = b.status === 'cancelled' || reqStatus === 'declined'
                  ? { text: isAr ? 'مرفوض / ملغى' : 'Declined', bg: '#fef2f2', color: '#991b1b' }
                  : reqStatus === 'pending'
                    ? { text: isAr ? 'بانتظار تأكيد المستشفى' : 'Pending Confirmation', bg: '#fffbeb', color: '#92400e' }
                    : reqStatus === 'proposed'
                      ? { text: `${isAr ? 'موعد مقترح' : 'Proposed'}: ${b.appointment_request.proposed_date || ''} ${b.appointment_request.proposed_time || ''}`.trim(), bg: '#eff6ff', color: '#1d4ed8' }
                      : { text: isAr ? 'مؤكد' : 'Confirmed', bg: '#ecfdf5', color: '#047857' };
                return (
                  <tr key={b.id}>
                    <td>
                      <strong dir="ltr">{b.case_number}</strong>
                      <div className="muted" style={{ fontSize: 12 }} dir="ltr">{b.checkin_code}</div>
                    </td>
                    <td><span className="badge" style={{ background: '#e0f2fe', color: '#0369a1' }}>WALK-IN</span></td>
                    <td>
                      {hospName}
                      <div className="muted" style={{ fontSize: 12 }}>
                        {b.doctor?.full_name || (isAr ? 'تعيين بواسطة الاستقبال' : 'Assigned by Reception')}
                        {b.requested_specialty ? ` · ${b.requested_specialty}` : ''}
                      </div>
                      {isDone && b.doctor_opinion && (
                        <div style={{ fontSize: 12, marginTop: 4, color: '#0f172a' }}>
                          <strong>{isAr ? 'ملخص الطبيب:' : 'Doctor Summary:'}</strong>{' '}
                          {b.doctor_opinion.length > 90 ? `${b.doctor_opinion.slice(0, 90)}…` : b.doctor_opinion}
                        </div>
                      )}
                    </td>
                    <td dir="ltr">{b.appointment_date || fmtDay(b.created_at)}{b.appointment_time ? ` ${b.appointment_time}` : ''}</td>
                    <td>
                      <StatusBadge status={isDone ? 'completed' : b.status === 'cancelled' ? 'cancelled' : b.arrival_status} />
                      <div style={{ marginTop: 4 }}>
                        <span className="badge" style={{ background: confirmationBadge.bg, color: confirmationBadge.color, fontSize: 11 }}>
                          {confirmationBadge.text}
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <Link className="btn" to={`/p/${b.checkin_code}`}>{isAr ? 'تتبع' : 'Track'}</Link>
                        {isDone && (
                          <a className="btn" href={`/api/v1/public/case/${b.checkin_code}/report/pdf`} download={`Clinic_Visit_${b.case_number}.pdf`}>
                            📄 PDF
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!!filteredRemote.length && (
        <div className="alo-table-wrap">
          {!!filteredWalkins.length && <h2 style={{ marginBottom: 8 }}>{isAr ? 'الاستشارات الأونلاين والآراء الدولية' : 'Online Consultations & International Opinions'}</h2>}
          <table>
            <thead>
              <tr>
                <th>{t('caseId')}</th>
                <th>{t('type')}</th>
                <th>{isAr ? 'الطبيب والتخصص' : 'Doctor & Specialty'}</th>
                <th>{isAr ? 'موعد الاستشارة' : 'Schedule / Created'}</th>
                <th>{t('status')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filteredRemote.map(c => {
                const docName = c.consultation?.doctor_name || c.history?.preferred_doctor_name;
                const schedAt = c.consultation?.scheduled_at || c.history?.preferred_time;
                const canJoinMeet = c.service_type === 'CONSULTATION' && ['APPOINTMENT_SCHEDULED', 'IN_PROGRESS'].includes(c.status) && c.consultation?.meet_url && c.consultation?.joinable;
                return (
                  <tr key={c.id}>
                    <td dir="ltr">{c.case_number}</td>
                    <td>
                      {c.service_type === 'CONSULTATION' && (
                        <span className="badge" style={{ background: '#dcfce7', color: '#166534', marginInlineEnd: 6 }}>ONLINE</span>
                      )}
                      {t(TYPE_KEYS[c.service_type])}
                      {c.service_subtype
                        ? ` / ${c.service_type === 'SERVICE'
                            ? translateDynamic(c.service_subtype, lang)
                            : t(c.service_subtype === 'IN_PERSON' ? 'inPerson' : c.service_subtype === 'FOLLOW_UP' ? 'followUp' : 'online')}`
                        : ''}
                    </td>
                    <td>
                      {docName || (c.service_type === 'CONSULTATION' ? (isAr ? 'بانتظار التعيين' : 'Pending Assignment') : '—')}
                      {c.specialty && <div className="muted" style={{ fontSize: 12 }}>{translateDynamic(c.specialty, lang)}</div>}
                    </td>
                    <td dir="ltr">{schedAt ? fmtDate(schedAt) : fmtDay(c.created_at)}</td>
                    <td>
                      <StatusBadge status={c.status} />
                      {canJoinMeet && (
                        <div style={{ marginTop: 4 }}>
                          <span className="badge" style={{ background: '#16a34a', color: '#fff', fontSize: 11 }}>
                            {isAr ? 'جاهز للدخول الآن' : 'Joinable Now'}
                          </span>
                        </div>
                      )}
                      {(c.status === 'COMPLETED' || c.final_report_published) && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                          {isAr ? 'التقرير متاح' : 'Report Released'}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {canJoinMeet && (
                          <a className="btn" href={c.consultation.meet_url} target="_blank" rel="noreferrer" style={{ background: '#16a34a', color: '#fff' }}>
                            🎥 {isAr ? 'انضمام' : 'Join'}
                          </a>
                        )}
                        <Link className="btn" to={`/cases/${c.id}`}>{t('view')}</Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
