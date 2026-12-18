// US-CRD-001 (segmented queues), US-NUR-001/005 (assigned only, due/overdue),
// US-DOC-001 (today's appointments + assigned cases). BR-004/005 scoping is server-side.
// DEC-070: Action-oriented tabs & Custodian/Next-Action To-Do columns
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateStatus, translateRole, translateWorkflowNextAction, formatOverdue, dirArrow } from '../../lib/i18n';
import { useRegisterSidebar } from '../../lib/sidebar';
import { Msg, StatusBadge, useAsync } from '../../components/ui';

const isOverdue = c => c.sla_due_at && new Date(c.sla_due_at) < new Date() && !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status);
const overdueLabel = c => {
  const mins = Math.round((Date.now() - new Date(c.sla_due_at).getTime()) / 60_000);
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
};
const isToday = d => d && new Date(d).toDateString() === new Date().toDateString();

function CaseTable({ rows }) {
  const { t, lang } = useI18n();
  if (!rows.length) return <p className="muted">{t('noItems')}</p>;

  return (
    <div className="alo-table-wrap">
      <table>
        <thead>
          <tr>
            <th>{t('caseId')}</th>
            <th>{t('patient')}</th>
            <th>{t('type')}</th>
            <th>{t('status')}</th>
            <th>{t('custodian')}</th>
            <th>{t('nextAction')}</th>
            <th>{t('scheduledFor')}</th>
            <th>{t('slaHeader')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(c => (
            <tr key={c.id}>
              <td style={{ whiteSpace: 'nowrap' }}><strong dir="ltr">{c.case_number}</strong></td>
              <td style={{ minWidth: 110 }}>{c.patients?.full_name || '—'}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <span
                  className="badge"
                  style={{
                    marginInlineEnd: 6,
                    background: c.service_type === 'CONSULTATION' ? '#dcfce7' : c.service_type === 'GMO' ? '#dbeafe' : '#f1f5f9',
                    color: c.service_type === 'CONSULTATION' ? '#166534' : c.service_type === 'GMO' ? '#1d4ed8' : '#334155',
                    fontSize: '0.72rem'
                  }}
                >
                  {c.service_type === 'CONSULTATION' ? 'ONLINE' : c.service_type === 'GMO' ? 'IMO' : translateStatus(c.service_type, lang)}
                </span>
                {c.service_type !== 'CONSULTATION' ? '' : (c.service_subtype === 'FOLLOW_UP' ? t('followUp') : '')}
              </td>
              <td style={{ minWidth: 165 }}><StatusBadge status={c.status} /></td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <span style={{
                  padding: '3px 8px',
                  borderRadius: '12px',
                  fontSize: '0.76rem',
                  fontWeight: 600,
                  display: 'inline-block',
                  whiteSpace: 'nowrap',
                  background: ['COORDINATOR', 'NURSE', 'ALO_NURSE'].includes(c.workflow?.custodian) ? '#ecfdf5' : c.workflow?.custodian === 'DOCTOR' ? '#e0f2fe' : '#fef3c7',
                  color: ['COORDINATOR', 'NURSE', 'ALO_NURSE'].includes(c.workflow?.custodian) ? '#047857' : c.workflow?.custodian === 'DOCTOR' ? '#0369a1' : '#b45309'
                }}>
                  {translateRole(!c.workflow?.custodian || ['COORDINATOR', 'NURSE', 'ALO_NURSE'].includes(c.workflow?.custodian) ? 'ALO_NURSE' : c.workflow.custodian, lang)}
                </span>
              </td>
              <td style={{ minWidth: 190 }}>
                <span style={{ fontSize: '0.82rem', color: '#062B62', fontWeight: 500 }}>
                  {translateWorkflowNextAction(c.workflow, c.status, lang)}
                </span>
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>{c.consultations?.scheduled_at ? fmtDate(c.consultations.scheduled_at) : '—'}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{isOverdue(c) ? <strong style={{ color: '#dc2626' }}>[{t('overdue')} +{formatOverdue(Math.round((Date.now() - new Date(c.sla_due_at).getTime()) / 60_000), lang)}]</strong> : (c.sla_due_at ? fmtDate(c.sla_due_at) : '—')}</td>
              <td style={{ whiteSpace: 'nowrap' }}><Link className="btn" to={`/staff/cases/${c.id}`}>{t('open')}</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ title, rows, open }) {
  return (
    <details open={open ?? rows.length > 0}>
      <summary>{title} [{rows.length}]</summary>
      <div className="inner"><CaseTable rows={rows} /></div>
    </details>
  );
}

export default function StaffDashboard() {
  const { t, lang } = useI18n();
  const { session } = useAuth();
  const role = session?.role;
  const { data, err, loading, reload } = useAsync(() => api.get('/cases').then(r => r.data));
  const [coordTab, setCoordTab] = useState('action');
  // Keep Talk-to-Nurse enquiries strictly separate from clinical case queues
  const rows = (data || []).filter(c => c.service_subtype !== 'NURSE_ENQUIRY');

  const by = fn => rows.filter(fn);
  const overdue = by(isOverdue);

  const needsAction = by(c => (['COORDINATOR', 'NURSE', 'ALO_NURSE'].includes(c.workflow?.custodian) || ['SUBMITTED', 'INITIAL_REVIEW', 'READY_FOR_ASSIGNMENT', 'REPORT_SUBMITTED'].includes(c.status)) && !['COMPLETED', 'CANCELLED'].includes(c.status));
  const withDoctor = by(c => (c.workflow?.custodian === 'DOCTOR' || ['SPECIALIST_ASSIGNED', 'IN_PROGRESS', 'UNDER_MEDICAL_REVIEW'].includes(c.status)) && c.status !== 'REPORT_SUBMITTED');
  const withPatient = by(c => c.workflow?.custodian === 'PATIENT' && c.status === 'ADDITIONAL_INFO_REQUIRED');

  const activeCoordRows = coordTab === 'action'
    ? needsAction
    : coordTab === 'doctor'
      ? withDoctor
      : coordTab === 'patient'
        ? withPatient
        : rows;

  const nurseQueueItems = ['nurse', 'coordinator'].includes(role) && data ? [
    { key: 'action', label: `⚡ ${t('needsMyAction')}`, count: needsAction.length },
    { key: 'doctor', label: `👨‍⚕️ ${t('withDoctor')}`, count: withDoctor.length },
    { key: 'patient', label: `⏳ ${t('waitingOnPatient')}`, count: withPatient.length },
    { key: 'all', label: `📁 ${t('allCases')}`, count: rows.length },
  ] : [];
  useRegisterSidebar(t('nurseWorkflowQueues'), nurseQueueItems, coordTab, setCoordTab);

  return (
    <div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <h1>{t('dashboard')} — {t(role)}</h1>
        <button onClick={reload}>{t('refresh')}</button>
      </div>
      <Msg err={err} />
      {loading && <p>{t('loading')}</p>}

      {['nurse', 'coordinator'].includes(role) && data && (
        <>
          {/* Action-Oriented Triage Command Tabs for ALO Nurse */}
          <div className="tabs" style={{ marginBottom: '1rem' }}>
            <button className={coordTab === 'action' ? 'active' : ''} onClick={() => setCoordTab('action')}>
              ⚡ {t('needsMyAction')} [{needsAction.length}]
            </button>
            <button className={coordTab === 'doctor' ? 'active' : ''} onClick={() => setCoordTab('doctor')}>
              👨‍⚕️ {t('withDoctor')} [{withDoctor.length}]
            </button>
            <button className={coordTab === 'patient' ? 'active' : ''} onClick={() => setCoordTab('patient')}>
              ⏳ {t('waitingOnPatient')} [{withPatient.length}]
            </button>
            <button className={coordTab === 'all' ? 'active' : ''} onClick={() => setCoordTab('all')}>
              📁 {t('allCases')} [{rows.length}]
            </button>
          </div>

          <section className="box" style={{ marginBottom: '1.5rem', background: '#fff' }}>
            <CaseTable rows={activeCoordRows} />
          </section>

          <h3 style={{ marginTop: '2rem', marginBottom: '0.75rem', color: '#475569' }}>{t('nurseWorkflowQueues')}</h3>
          <Section title={t('newCases')} rows={by(c => ['SUBMITTED', 'INITIAL_REVIEW'].includes(c.status))} />
          <Section title={t('incomplete')} rows={by(c => c.status === 'ADDITIONAL_INFO_REQUIRED')} />
          <Section title={t('unassigned')} rows={by(c => c.status === 'READY_FOR_ASSIGNMENT')} />
          <Section title={t('activeReviews')} rows={by(c => ['UNDER_MEDICAL_REVIEW', 'IN_PROGRESS'].includes(c.status))} />
          <Section title={t('upcoming')} rows={by(c => c.status === 'APPOINTMENT_SCHEDULED')} />
          <Section title={t('reportReady')} rows={by(c => c.status === 'REPORT_SUBMITTED')} />
          <Section title={t('followUps')} rows={by(c => c.status === 'FOLLOW_UP')} />
          <Section title={t('intlReviews')} rows={by(c => c.service_type === 'GMO' && ['SPECIALIST_ASSIGNED', 'UNDER_MEDICAL_REVIEW'].includes(c.status))} />
          <Section title={`${t('overdue')} [${t('slaHeader')}]`} rows={overdue} open={overdue.length > 0} />
        </>
      )}

      {role === 'doctor' && data && (() => {
        const nowTs = Date.now();
        const isCurrentConsult = c => (
          ['IN_PROGRESS', 'REPORT_SUBMITTED'].includes(c.status) ||
          (c.status === 'APPOINTMENT_SCHEDULED' && c.consultations?.scheduled_at && (new Date(c.consultations.scheduled_at).getTime() <= nowTs || isToday(c.consultations.scheduled_at)))
        );
        const isPastConsult = c => ['COMPLETED', 'FOLLOW_UP', 'CANCELLED'].includes(c.status);
        const currentConsults = by(c => isCurrentConsult(c) && !isPastConsult(c));
        const upcomingConsults = by(c => !isCurrentConsult(c) && !isPastConsult(c));
        const pastConsults = by(isPastConsult);
        return (
          <>
            <Section title={lang === 'ar' ? 'الاستشارات الحالية' : 'Current Consultations'} rows={currentConsults} open={true} />
            <Section title={lang === 'ar' ? 'الاستشارات القادمة' : 'Upcoming Consultations'} rows={upcomingConsults} open={true} />
            <Section title={lang === 'ar' ? 'الاستشارات السابقة' : 'Past Consultations'} rows={pastConsults} open={false} />
          </>
        );
      })()}

      {role === 'admin' && data && (
        <>
          <Section title={`${t('overdue')} [${t('slaHeader')}]`} rows={overdue} open={overdue.length > 0} />
          <Section title={t('allCases')} rows={rows} />
          <p><Link className="btn" to="/admin">{t('admin')} {dirArrow('next', lang)}</Link></p>
        </>
      )}
    </div>
  );
}