import { useEffect } from 'react';
import { useI18n, translateStatus, translateDynamic, translateRole } from '../lib/i18n';
import { fmtDate } from '../lib/api';

function getStatusTone(status) {
  const s = String(status || '').toLowerCase();
  if (['completed', 'done', 'verified', 'dispensed', 'normal'].includes(s)) return 'success';
  if (['in_consultation', 'in_clinic', 'collected', 'in_progress', 'resulted', 'arrived', 'active'].includes(s)) return 'info';
  if (['pending', 'requested', 'prescribed', 'pending_lab', 'pending_pharmacy', 'scheduled', 'waiting', 'new', 'partial'].includes(s)) return 'warning';
  if (['abnormal', 'urgent'].includes(s)) return 'alert';
  if (['critical', 'stat', 'cancelled', 'overdue', 'no_show'].includes(s)) return 'danger';
  return 'neutral';
}

function formatLabResult(results, pendingLabel) {
  if (results && (typeof results !== 'object' || Object.keys(results).length > 0)) {
    return typeof results === 'object' ? (results.text_result || JSON.stringify(results)) : String(results);
  }
  return pendingLabel;
}

export default function CaseDetailsModal({ caseData, onClose }) {
  const { t, lang } = useI18n();

  useEffect(() => {
    if (!caseData) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [caseData, onClose]);

  if (!caseData) return null;

  const labTests = caseData.lab_tests || [];
  const medications = caseData.medications || [];
  const timeline = Array.isArray(caseData.timeline) ? caseData.timeline : [];
  const apptDisplay = caseData.appointment_date
    ? `${caseData.appointment_date}${caseData.appointment_time ? ` ${caseData.appointment_time}` : ''}`
    : (caseData.appointment_time || '—');
  const pdfHref = `/api/v1/hospital/cases/${caseData.id}/report/pdf`;
  const pdfFilename = `Clinic_Visit_${caseData.case_number}.pdf`;
  const caseTone = getStatusTone(caseData.status);

  return (
    <div
      className="alo-case-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="alo-case-modal-title"
      data-testid="case-details-modal"
      onClick={onClose}
    >
      <div className="alo-case-modal" onClick={(e) => e.stopPropagation()}>
        <header className="alo-case-modal-header">
          <div className="alo-case-modal-title-group">
            <h2 id="alo-case-modal-title" className="alo-case-modal-title">
              <span>{t('caseHistoryTitle')}:</span>{' '}
              <span className="alo-case-number-pill" dir="ltr">{caseData.case_number}</span>
            </h2>
          </div>
          <button
            type="button"
            className="btn alo-case-modal-close"
            onClick={onClose}
            title={t('close')}
            aria-label={`${t('close')} ×`}
            data-testid="case-modal-close-icon"
          >
            ✕
          </button>
        </header>

        <div className="alo-case-modal-body">
          <section className="alo-case-summary-grid" data-testid="case-modal-summary">
            <div className="alo-case-summary-item">
              <span className="alo-case-summary-label">{t('patient')}</span>
              <strong className="alo-case-summary-value">{caseData.patient?.full_name || '—'}</strong>
            </div>
            <div className="alo-case-summary-item">
              <span className="alo-case-summary-label">{t('mrnShort')}</span>
              <strong className="alo-case-summary-value" dir="ltr">{caseData.patient?.mrn || '—'}</strong>
            </div>
            <div className="alo-case-summary-item">
              <span className="alo-case-summary-label">{t('doctor')}</span>
              <strong className="alo-case-summary-value">{caseData.doctor?.full_name || '—'}</strong>
            </div>
            <div className="alo-case-summary-item">
              <span className="alo-case-summary-label">{t('status')}</span>
              <div className="alo-case-summary-value">
                <span className={`badge alo-status-pill is-${caseTone}`}>
                  {translateStatus(caseData.status, lang)}
                </span>
              </div>
            </div>
            <div className="alo-case-summary-item">
              <span className="alo-case-summary-label">{t('appointmentTime')}</span>
              <strong className="alo-case-summary-value" dir="ltr">{apptDisplay}</strong>
            </div>
          </section>

          <section className="alo-case-section">
            <div className="alo-case-section-header">
              <h4>{t('complaintLabel')} &amp; {t('symptoms')}</h4>
            </div>
            <div className="alo-case-notes-panel">
              <div><strong>{t('complaintLabel')}:</strong> {caseData.case_summary || '—'}</div>
              {caseData.patient_question && (
                <div style={{ marginTop: 6 }}><strong>{t('symptoms')}:</strong> {caseData.patient_question}</div>
              )}
            </div>
          </section>

          <section className="alo-case-section">
            <div className="alo-case-section-header">
              <h4>{t('doctorNotesDiagnosis')}</h4>
            </div>
            <div className={`alo-case-notes-panel ${!caseData.doctor_opinion ? 'is-empty' : ''}`}>
              {caseData.doctor_opinion || t('noNotesRecorded')}
            </div>
          </section>

          <section className="alo-case-section">
            <div className="alo-case-section-header">
              <h4>{t('labTestsResultsCount')}</h4>
              <span className="alo-case-count-pill" dir="ltr">{labTests.length}</span>
            </div>
            {labTests.length === 0 ? (
              <div className="alo-case-empty">{t('noLabTestsOrdered')}</div>
            ) : (
              <div className="alo-table-wrap alo-case-table-card">
                <table className="alo-case-table">
                  <thead>
                    <tr>
                      <th>{t('specimenCol')}</th>
                      <th>{t('testCol')}</th>
                      <th>{t('status')}</th>
                      <th>{t('resultCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {labTests.map((lt) => {
                      const hasResult = lt.results && (typeof lt.results !== 'object' || Object.keys(lt.results).length > 0);
                      const resultText = formatLabResult(lt.results, t('pendingLabel'));
                      return (
                        <tr key={lt.id}>
                          <td><code className="alo-code-chip" dir="ltr">{lt.specimen_id}</code></td>
                          <td className="alo-cell-strong">{lt.test_name}</td>
                          <td>
                            <span className={`badge alo-status-pill is-${getStatusTone(lt.status)}`}>
                              {translateStatus(lt.status, lang)}
                            </span>
                          </td>
                          <td className={!hasResult ? 'alo-cell-muted' : ''}>{resultText}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="alo-case-section">
            <div className="alo-case-section-header">
              <h4>{t('prescribedMedsDispensing')}</h4>
              <span className="alo-case-count-pill" dir="ltr">{medications.length}</span>
            </div>
            {medications.length === 0 ? (
              <div className="alo-case-empty">{t('noMedsPrescribed')}</div>
            ) : (
              <div className="alo-table-wrap alo-case-table-card">
                <table className="alo-case-table">
                  <thead>
                    <tr>
                      <th>{t('drugCol')}</th>
                      <th>{t('dosageDurationCol')}</th>
                      <th>{t('dispenseStatusCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {medications.map((m) => {
                      const dispenseStatus = m.dispense_status || m.status || 'prescribed';
                      return (
                        <tr key={m.id}>
                          <td className="alo-cell-strong">{m.drug_name}</td>
                          <td>{m.dosage} · {translateDynamic(m.frequency, lang)} · {m.duration_days} {t('daysUnit')}</td>
                          <td>
                            <span className={`badge alo-status-pill is-${getStatusTone(dispenseStatus)}`}>
                              {translateStatus(dispenseStatus, lang)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="alo-case-section">
            <div className="alo-case-section-header">
              <h4>{t('timeline')}</h4>
              <span className="alo-case-count-pill" dir="ltr">{timeline.length}</span>
            </div>
            {timeline.length === 0 ? (
              <div className="alo-case-empty">{t('noItems')}</div>
            ) : (
              <ul style={{ margin: 0, paddingInlineStart: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {timeline.map((ev, idx) => (
                  <li key={ev.id || idx} style={{ fontSize: '0.88rem' }}>
                    <span className="muted" dir="ltr">{ev.created_at ? fmtDate(ev.created_at) : '—'}</span>
                    {' · '}
                    <strong>{translateStatus(ev.to_status || ev.arrival_status, lang)}</strong>
                    {ev.actor_role ? ` (${translateRole(ev.actor_role, lang)})` : ''}
                    {ev.note ? ` — ${ev.note}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <footer className="alo-case-modal-footer">
          <a
            className="btn alo-case-btn-pdf"
            href={pdfHref}
            download={pdfFilename}
            data-testid="case-modal-pdf-link"
          >
            {t('downloadVisitSummaryPdf')}
          </a>
          <button
            type="button"
            className="btn alo-case-btn-close"
            onClick={onClose}
            data-testid="case-modal-close-btn"
          >
            {t('close')}
          </button>
        </footer>
      </div>
    </div>
  );
}
