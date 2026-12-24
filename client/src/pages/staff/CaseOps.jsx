// Role-aware case console: coordinator ops (US-CRD), nurse intake (US-NUR), doctor clinical (US-DOC).
import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateStatus, translateRole, translatePurpose, translateDocCategory, translateDynamic, dirArrow } from '../../lib/i18n';
import { Msg, Field, StatusBadge, Timeline, DocumentList, FileUploader, useAsync, ActionButton } from '../../components/ui';
import CaseStepper from '../../components/CaseStepper';

const REQUIRED_DOCS = { GMO: ['Medical Report', 'Imaging', 'Lab Result'], CONSULTATION: ['ID Document'], SERVICE: [] };

function ActionMsg({ state }) { return <Msg err={state.err} ok={state.ok} />; }
function useAction(reload) {
  const { t } = useI18n();
  const [state, setState] = useState({ err: '', ok: '' });
  const run = async (fn, okMsg) => {
    setState({ err: '', ok: '' });
    try { await fn(); setState({ err: '', ok: okMsg || t('savedOk') }); reload(); }
    catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  return [state, run];
}

function NurseDesk({ c, reload }) {
  const { t, lang } = useI18n();
  const [state, run] = useAction(reload);
  const [directory, setDirectory] = useState([]);
  const [staffId, setStaffId] = useState('');
  const [payNote, setPayNote] = useState('');
  const [docsNote, setDocsNote] = useState('');
  const [schedAt, setSchedAt] = useState('');
  const [clinic, setClinic] = useState({ name: '', address: '' });
  const [meet, setMeet] = useState('');
  const [spec, setSpec] = useState({ name: '', phone: '' });
  const [tripartite, setTripartite] = useState(false);
  const [triSpecialist, setTriSpecialist] = useState({ name: '', phone: '' });
  const [cancelReason, setCancelReason] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [generatedLink, setGeneratedLink] = useState('');
  const [intlConsultants, setIntlConsultants] = useState([]);
  const [manualSpec, setManualSpec] = useState(false);
  const [deskTab, setDeskTab] = useState(() => {
    if (['REPORT_SUBMITTED', 'COMPLETED', 'FOLLOW_UP'].includes(c.status)) return 4;
    if (c.payment_confirmed || c.intake_completed || ['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED', 'UNDER_MEDICAL_REVIEW', 'APPOINTMENT_SCHEDULED', 'IN_PROGRESS'].includes(c.status)) return 3;
    return 1;
  });

  // De-identification, Translation & 3 Compulsory Questions state
  const [deidConsent, setDeidConsent] = useState(Boolean(c.history?.deidentified_consent));
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [deidFile, setDeidFile] = useState(null);
  const [deidUploading, setDeidUploading] = useState(false);
  const [questions, setQuestions] = useState(
    Array.isArray(c.history?.nurse_questions) && c.history.nurse_questions.length >= 1
      ? c.history.nurse_questions
      : ['']
  );
  const [transEnReason, setTransEnReason] = useState(c.history?.translated_reason_en || c.reason || '');
  const [transEnHistory, setTransEnHistory] = useState(c.history?.translated_history_en || '');
  const [finalReportAr, setFinalReportAr] = useState(c.final_report_ar || '');
  const [infoReplies, setInfoReplies] = useState({});

  const cleanQuestions = questions.map(q => String(q || '').trim()).filter(Boolean);
  const allQuestionsFilled = String(questions[0] || '').trim().length > 0;
  const canDispatchToConsultant = deidConsent && allQuestionsFilled;

  // Sort International Consultants so matching case specialty appears first
  const sortedConsultants = [...intlConsultants].sort((a, b) => {
    const aMatch = c.specialty && a.specialty?.toLowerCase() === c.specialty.toLowerCase() ? 0 : 1;
    const bMatch = c.specialty && b.specialty?.toLowerCase() === c.specialty.toLowerCase() ? 0 : 1;
    return aMatch - bMatch || a.full_name.localeCompare(b.full_name);
  });

  const uploadDeidentifiedDoc = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (!deidFile) return;
    setDeidUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', deidFile);
      fd.append('category', 'De-identified Medical Report');
      fd.append('is_deidentified', 'true');
      await api.post(`/cases/${c.id}/documents`, fd);
      setDeidFile(null);
      setShowConsentModal(true);
      reload();
    } catch (err) {
      alert(errMsg(err));
    } finally {
      setDeidUploading(false);
    }
  };

  useEffect(() => {
    api.get('/staff/directory').then(r => {
      const list = r.data || [];
      setDirectory(list);
      if (!staffId && c.history?.preferred_doctor_id && list.some(d => d.id === c.history.preferred_doctor_id)) {
        setStaffId(c.history.preferred_doctor_id);
      }
    }).catch(() => {});
    api.get('/staff/intl-specialists').then(r => setIntlConsultants(r.data?.specialists || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!schedAt && c.history?.preferred_time) {
      const d = new Date(c.history.preferred_time);
      if (!Number.isNaN(d.getTime()) && d.getTime() > Date.now()) {
        const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
        setSchedAt(localIso);
      }
    }
  }, [c.history?.preferred_time, schedAt]);

  const latestLink = c.magic_links?.[0];
  const linkState = latestLink
    ? (latestLink.submitted_at ? t('submitted') : latestLink.draft_saved_at ? t('draftSaved') : latestLink.opened_at ? t('opened') : t('sent'))
    : null;
  const latestCaseRev = c.case_reviews?.[c.case_reviews.length - 1];
  const reviewInfoRequests = Array.isArray(latestCaseRev?.info_requests)
    ? latestCaseRev.info_requests
    : (Array.isArray(c.history?.review_info_requests) ? c.history.review_info_requests : []);
  const pendingReviewInfo = reviewInfoRequests.filter(r => r.status === 'pending');
  const reportText = c.consultation?.final_report
    || (c.review?.status === 'SUBMITTED' ? `FINDINGS:\n${c.review.findings}\n\nRECOMMENDATION:\n${c.review.recommendation}` : null)
    || (latestCaseRev?.clinical_findings ? `FINDINGS:\n${latestCaseRev.clinical_findings}\n\nRECOMMENDATION:\n${latestCaseRev.recommendations || latestCaseRev.diagnostic_assessment}` : null)
    || c.final_report_en
    || (c.status === 'REPORT_SUBMITTED' ? (lang === 'ar' ? 'أرسل الأخصائي الطبي تقرير الرأي الطبي. جاهز للمراجعة والإصدار.' : 'Medical specialist has submitted the opinion report. Ready for review and release.') : null);

  const required = REQUIRED_DOCS[c.service_type] || [];
  const have = new Set((c.documents || []).map(d => d.category));
  const readOnlyIntake = c.intake_completed;

  if (c.service_subtype === 'NURSE_ENQUIRY') {
    const isClosed = ['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status);
    return (
      <section className="box" style={{ borderColor: isClosed ? '#16a34a' : '#0284c7', background: isClosed ? '#f0fdf4' : '#f8fafc' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>{t('nurseEnquiryTitle')}</h2>
          <span className="badge" style={{ background: isClosed ? '#dcfce7' : '#e0f2fe', color: isClosed ? '#166534' : '#0369a1' }}>
            {isClosed ? t('followUpDone') : t('pendingNurseCall')}
          </span>
        </div>
        <ActionMsg state={state} />
        <p style={{ margin: '6px 0' }}>
          <strong>{t('patient')}:</strong> {c.patient?.full_name || '—'} ·{' '}
          <strong>{t('phone')}:</strong>{' '}
          {c.patient?.phone ? <a href={`tel:${c.patient.phone}`} dir="ltr">{c.patient.phone}</a> : '—'}
        </p>
        <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6, padding: 12, margin: '10px 0' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 4 }}>{t('patientQuestionHeader')}</div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{c.reason || '—'}</div>
        </div>

        {!isClosed ? (
          <div style={{ marginTop: 12 }}>
            <Field label={t('nurseFollowUpNote')}>
              <input
                value={followUpNote}
                onChange={e => setFollowUpNote(e.target.value)}
                placeholder={t('nurseFollowUpPlaceholder')}
                style={{ maxWidth: 480 }}
              />
            </Field>
            <div className="row" style={{ marginTop: 10, gap: 10, alignItems: 'center' }}>
              <ActionButton
                okText={t('completedOk')}
                style={{ background: '#16a34a', borderColor: '#16a34a', color: '#fff', fontWeight: 700, padding: '8px 18px' }}
                onClick={async () => {
                  await api.patch(`/cases/${c.id}/status`, {
                    to: 'COMPLETED',
                    version: c.version,
                    note: followUpNote.trim() || 'Nurse enquiry follow-up completed'
                  });
                  reload();
                }}
              >
                {t('markCompleteFollowUp')}
              </ActionButton>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <input style={{ maxWidth: 280 }} placeholder={t('cancelReason')} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
              <button disabled={!cancelReason.trim()} onClick={() => { if (window.confirm(t('confirmSubmit'))) run(() => api.post(`/cases/${c.id}/cancel`, { reason: cancelReason })); }}>{t('cancelCase')}</button>
            </div>
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 8 }}>{t('nurseEnquiryClosed')}</p>
        )}
      </section>
    );
  }

  return (
    <section className="alo-cf-card">
      <div className="alo-cf-card-head">
        <h2>{String(t('nurseDeskTitle') || '').replace(/^[🩺\s]+/, '')}</h2>
        <span className="badge" style={{ background: deidConsent && allQuestionsFilled ? '#ecfdf5' : '#fffbeb', borderColor: deidConsent && allQuestionsFilled ? '#a7f3d0' : '#fde68a', color: deidConsent && allQuestionsFilled ? '#047857' : '#b45309', padding: '4px 11px', borderRadius: '999px', fontSize: '0.78rem', fontWeight: 600 }}>
          {deidConsent && allQuestionsFilled ? t('readyForConsultant') : t('actionRequired')}
        </span>
      </div>
      <ActionMsg state={state} />

      {Array.isArray(c.history?.recommended_tests) && c.history.recommended_tests.length > 0 && (
        <div style={{ marginBottom: 14, border: '1px solid #93c5fd', background: '#eff6ff', borderRadius: 10, padding: 14 }}>
          <strong style={{ color: '#1e3a8a', display: 'block', marginBottom: 8 }}>
            🧪 {lang === 'ar' ? 'الفحوصات الموصى بها من الطبيب (متابعة التمريض)' : 'Online Doctor Recommended Tests — Nursing Follow-up'} ({c.history.recommended_tests.length})
          </strong>
          {c.history.recommended_tests.map(rt => (
            <div key={rt.id} style={{ background: '#fff', border: '1px solid #dbeafe', borderRadius: 8, padding: 10, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <strong>{rt.test_name}</strong>
                {rt.notes && <div className="muted" style={{ fontSize: '0.84rem' }}>{rt.notes}</div>}
                <div className="muted" style={{ fontSize: '0.76rem' }}>
                  {rt.recommended_by_name || 'Doctor'} · {fmtDate(rt.recommended_at)} ·{' '}
                  <strong>{rt.status === 'completed' ? (lang === 'ar' ? 'مكتمل' : 'Completed') : rt.status === 'coordinated' ? (lang === 'ar' ? 'تم التنسيق مع المريض' : 'Coordinated') : (lang === 'ar' ? 'بانتظار متابعة التمريض' : 'Pending Nurse Follow-up')}</strong>
                </div>
              </div>
              {rt.status !== 'completed' && (
                <div className="row" style={{ gap: 6 }}>
                  {rt.status === 'pending_nurse_followup' && (
                    <ActionButton
                      okText={lang === 'ar' ? 'تم التنسيق' : 'Coordinated'}
                      onClick={() => api.patch(`/cases/${c.id}/recommend-tests/${rt.id}`, { status: 'coordinated' }).then(reload)}
                    >
                      {lang === 'ar' ? 'تم التنسيق مع المريض' : 'Mark Coordinated'}
                    </ActionButton>
                  )}
                  <ActionButton
                    okText={lang === 'ar' ? 'مكتمل' : 'Completed'}
                    onClick={() => api.patch(`/cases/${c.id}/recommend-tests/${rt.id}`, { status: 'completed' }).then(reload)}
                  >
                    {lang === 'ar' ? 'إغلاق المتابعة' : 'Mark Complete'}
                  </ActionButton>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {reviewInfoRequests.length > 0 && (
        <div style={{ marginBottom: 14, border: `1px solid ${pendingReviewInfo.length ? '#f59e0b' : '#86efac'}`, background: pendingReviewInfo.length ? '#fffbeb' : '#f0fdf4', borderRadius: 10, padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <strong style={{ color: pendingReviewInfo.length ? '#92400e' : '#166534', fontSize: '0.96rem' }}>
              {lang === 'ar' ? 'طلب معلومات إضافية من الاستشاري الدولي' : 'Consultant Information Request'} ({reviewInfoRequests.length})
            </strong>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn" style={{ fontSize: '0.78rem', padding: '3px 10px' }} onClick={() => setDeskTab(1)}>
                {lang === 'ar' ? 'رفع مستندات إضافية' : 'Upload Extra De-ID Docs'}
              </button>
              <span className="badge" style={{ background: pendingReviewInfo.length ? '#fef3c7' : '#dcfce7', color: pendingReviewInfo.length ? '#92400e' : '#166534' }}>
                {pendingReviewInfo.length
                  ? (lang === 'ar' ? `بانتظار الرد (${pendingReviewInfo.length})` : `Pending Reply (${pendingReviewInfo.length})`)
                  : (lang === 'ar' ? 'تم الرد' : 'All Answered')}
              </span>
            </div>
          </div>

          {reviewInfoRequests.map((reqItem, idx) => (
            <div key={reqItem.id || idx} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                <strong style={{ fontSize: '0.84rem', color: '#0f172a' }}>
                  {lang === 'ar' ? `الطلب #${idx + 1}` : `Request #${idx + 1}`}
                </strong>
                <span className="muted" style={{ fontSize: '0.76rem' }}>{fmtDate(reqItem.requested_at)}</span>
              </div>
              <p style={{ margin: '4px 0 8px', whiteSpace: 'pre-wrap', fontSize: '0.9rem' }}>{reqItem.message}</p>
              {reqItem.response_note ? (
                <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: 6, padding: 8, fontSize: '0.86rem', color: '#065f46' }}>
                  <strong>{lang === 'ar' ? 'تم إرسال الرد للاستشاري:' : 'Sent to Consultant:'}</strong>{' '}
                  <span style={{ whiteSpace: 'pre-wrap' }}>{reqItem.response_note}</span>
                  <div className="muted" style={{ fontSize: '0.74rem', marginTop: 2 }}>
                    {reqItem.responded_by || 'ALO Nurse'} · {fmtDate(reqItem.responded_at)}
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    style={{ flex: 1, minWidth: 220 }}
                    value={infoReplies[reqItem.id] || ''}
                    onChange={e => setInfoReplies(prev => ({ ...prev, [reqItem.id]: e.target.value }))}
                    placeholder={lang === 'ar' ? 'اكتب المعلومات الإضافية أو الملاحظة للاستشاري...' : 'Write clarification / extra clinical info for the consultant...'}
                  />
                  <ActionButton
                    disabled={!(infoReplies[reqItem.id] || '').trim()}
                    okText={lang === 'ar' ? 'تم إرسال الرد' : 'Response Sent'}
                    onClick={async () => {
                      const text = (infoReplies[reqItem.id] || '').trim();
                      if (!text) return false;
                      await api.post(`/cases/${c.id}/reviews/${latestCaseRev?.id || 'latest'}/respond-info`, {
                        request_id: reqItem.id,
                        response_note: text
                      });
                      setInfoReplies(prev => ({ ...prev, [reqItem.id]: '' }));
                      reload();
                    }}
                  >
                    {lang === 'ar' ? 'إرسال للاستشاري' : 'Send Response to Consultant'}
                  </ActionButton>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="alo-wizard-steps">
        {[
          { num: 1, label: lang === 'ar' ? 'المستندات وإخفاء الهوية' : 'Docs & De-ID' },
          { num: 2, label: lang === 'ar' ? 'الترجمة والأسئلة' : 'Translation & Questions' },
          { num: 3, label: lang === 'ar' ? 'الدفع والإسناد والرابط' : 'Payment & Assign' },
          { num: 4, label: lang === 'ar' ? 'التقرير والإصدار' : 'Report & Release' },
        ].map(tb => (
          <button
            key={tb.num}
            type="button"
            className={`alo-wizard-step ${deskTab === tb.num ? 'is-active' : ''}`}
            onClick={() => setDeskTab(tb.num)}
          >
            <span className="alo-wizard-num">{tb.num}</span>
            <span>{tb.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: Documents & De-Identification */}
      {deskTab === 1 && (
        <div className="alo-cf-tab-panel" style={{ marginBottom: 14 }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '0.94rem', fontWeight: 600, color: '#0f172a' }}>{t('nursePrepTitle')}</h3>

        {/* 1. Patient Documents Download & De-Identified Re-Upload */}
        <div className="alo-cf-subpanel">
          <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#1e293b' }}>{t('deidSectionTitle')}</div>
          <p className="muted" style={{ margin: '4px 0 8px', fontSize: '0.82rem' }}>
            {t('deidSectionDesc')}
          </p>
          {(c.documents || []).length > 0 && (
            <div style={{ marginBottom: 8 }}>
              {(c.documents || []).map(d => {
                const isDeid = d.is_deidentified || d.category === 'De-identified Medical Report';
                return (
                  <div key={d.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px dashed #e2e8f0', fontSize: '0.85rem', alignItems: 'center', gap: 8 }}>
                    <span>
                      {isDeid ? `🟢 ${t('deidTag')} ` : '📄 '}
                      <strong>{d.file_name}</strong> <span className="muted">({translateDocCategory(d.category, lang)})</span>
                    </span>
                    <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <a href={`/api/v1/cases/${c.id}/documents/${d.id}?download=1`} target="_blank" rel="noreferrer" className="btn" style={{ padding: '2px 8px', fontSize: '0.78rem', textDecoration: 'none' }}>
                        ⬇ {t('download')}
                      </a>
                      {isDeid && !readOnlyIntake && (
                        <ActionButton
                          okText={t('removedOk')}
                          style={{ padding: '2px 8px', fontSize: '0.78rem', color: '#dc2626', borderColor: '#fca5a5', background: '#fff' }}
                          onClick={async () => {
                            if (!window.confirm(t('confirmRemoveDoc', { name: d.file_name }))) return false;
                            await api.delete(`/cases/${c.id}/documents/${d.id}`);
                            setTimeout(reload, 850);
                          }}
                        >
                          🗑 {t('removeBtn')}
                        </ActionButton>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 8, alignItems: 'center' }}>
            <input id="deid-file-input" type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" style={{ display: 'none' }} onChange={e => setDeidFile(e.target.files?.[0] || null)} />
            <label htmlFor="deid-file-input" className="btn" style={{ margin: 0 }}>{t('chooseFiles')}</label>
            <span className="muted">{deidFile ? deidFile.name : t('noFileChosen')}</span>
            <ActionButton
              disabled={!deidFile || deidUploading}
              className="btn"
              okText={t('uploadedOk')}
              onClick={uploadDeidentifiedDoc}
            >
              {t('uploadDeidBtn')}
            </ActionButton>
          </div>
        </div>

        {/* Consent Popup Modal right after uploading de-identified file */}
        {showConsentModal && (
          <div style={{ background: '#fef2f2', border: '2px solid #dc2626', borderRadius: 8, padding: 14, marginBottom: 12 }}>
            <h4 style={{ margin: '0 0 6px', color: '#991b1b' }}>{t('privacyConsentTitle')}</h4>
            <p style={{ margin: '0 0 10px', fontSize: '0.88rem', color: '#7f1d1d' }}>
              {t('privacyConsentQuestion')}
            </p>
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                onClick={() => { setDeidConsent(true); setShowConsentModal(false); }}
                style={{ background: '#16a34a', borderColor: '#16a34a', color: '#fff', fontWeight: 600 }}
              >
                {t('privacyConsentAck')}
              </button>
              <button type="button" className="btn" onClick={() => setShowConsentModal(false)}>
                {t('close')}
              </button>
            </div>
          </div>
        )}
          <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setDeskTab(2)}>{lang === 'ar' ? 'التالي: الترجمة والأسئلة ←' : 'Next: Translation & Questions →'}</button>
          </div>
        </div>
      )}

      {/* TAB 2: Translation & Clinical Questions */}
      {deskTab === 2 && (
        <div className="alo-cf-tab-panel" style={{ marginBottom: 14 }}>
        {/* 2. Arabic -> English Translation for International Consultant */}
        <div className="alo-cf-subpanel">
          <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#1e293b' }}>{t('bilingualTransTitle')}</div>
          <div className="grid2" style={{ marginTop: 8, gap: 10 }}>
            <div>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569' }}>{t('patientReasonOrig')}</label>
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 4, padding: 8, fontSize: '0.85rem', minHeight: 70 }}>
                <div><strong>{t('reason')}:</strong> {c.reason || '—'}</div>
                <div className="muted" style={{ marginTop: 4 }}>
                  {t('symptoms')}: {c.history?.symptoms || '—'} · {t('diagnosis')}: {c.history?.diagnosis || '—'} · {t('medications')}: {c.history?.medications || '—'}
                </div>
              </div>
            </div>
            <div>
              <Field label={t('englishClinicalSummary')}>
                <textarea
                  dir="ltr"
                  value={transEnReason}
                  onChange={e => setTransEnReason(e.target.value)}
                  placeholder={t('translateComplaintPlaceholder')}
                  style={{ minHeight: 70 }}
                />
              </Field>
            </div>
          </div>
          <Field label={t('additionalEnglishHistory')}>
            <input
              dir="ltr"
              value={transEnHistory}
              onChange={e => setTransEnHistory(e.target.value)}
              placeholder={t('translatedHistoryPlaceholder')}
            />
          </Field>
        </div>

        {/* 3. Clinical Questions for International Consultant (Question 1 required, add more as needed) */}
        <div className="alo-cf-subpanel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.86rem', fontWeight: 600, color: '#1e293b' }}>{t('compulsoryQuestionsTitle')}</span>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.78rem', padding: '4px 10px' }}
              onClick={() => setQuestions([...questions, ''])}
            >
              + {lang === 'ar' ? 'إضافة سؤال' : 'Add Question'}
            </button>
          </div>
          <p className="muted" style={{ margin: '2px 0 8px', fontSize: '0.82rem' }}>
            {t('compulsoryQuestionsDesc')}
          </p>
          {questions.map((qVal, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'flex-end', gap: 8, marginBottom: 6 }}>
              <div style={{ flex: 1 }}>
                <Field label={`${t('questionLabel')} ${idx + 1}${idx === 0 ? ' *' : ''}`}>
                  <input
                    dir="ltr"
                    value={qVal || ''}
                    onChange={e => {
                      const next = [...questions];
                      next[idx] = e.target.value;
                      setQuestions(next);
                    }}
                    placeholder={t('compulsoryQuestionPlaceholder', { n: idx + 1 })}
                  />
                </Field>
              </div>
              {idx > 0 && (
                <button
                  type="button"
                  className="btn"
                  title={lang === 'ar' ? 'حذف السؤال' : 'Remove question'}
                  style={{ marginBottom: 10, padding: '6px 10px', lineHeight: 1, color: '#dc2626', borderColor: '#fca5a5' }}
                  onClick={() => setQuestions(questions.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>

        {/* 4. Mandatory Saudi Law Consent Checkbox */}
        <div style={{ background: deidConsent ? '#f0fdf4' : '#fef2f2', border: `1px solid ${deidConsent ? '#86efac' : '#fca5a5'}`, borderRadius: 6, padding: 10 }}>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontWeight: 600, fontSize: '0.88rem', color: deidConsent ? '#166534' : '#991b1b' }}>
            <input type="checkbox" checked={deidConsent} onChange={e => setDeidConsent(e.target.checked)} style={{ marginTop: 3 }} />
            <span>
              {t('saudiComplianceCheck')}
            </span>
          </label>
        </div>

        <div className="row" style={{ marginTop: 12, justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn" onClick={() => setDeskTab(1)}>{dirArrow('back', lang)} {t('back')}</button>
          <div className="row" style={{ gap: 8 }}>
            {!readOnlyIntake && (
              <ActionButton
                okText={t('nurseReviewCompletedOk')}
                onClick={async () => { await api.post(`/cases/${c.id}/intake-complete`); setTimeout(reload, 850); }}
                style={{ background: '#059669', borderColor: '#059669', color: '#fff', fontWeight: 600, padding: '6px 14px' }}
              >
                {t('completeNursePrep')}
              </ActionButton>
            )}
            <button type="button" onClick={() => setDeskTab(3)}>{lang === 'ar' ? 'التالي: الإسناد ←' : 'Next: Payment & Assign →'}</button>
          </div>
        </div>
      </div>
      )}

      {/* TAB 3: Payment, Assignment & Magic Link */}
      {deskTab === 3 && (
        <div className="alo-cf-tab-panel">
      {/* Case Progression & Actions */}
      <div style={{ background: '#f8f8f8', borderInlineStart: '4px solid #0284c7', padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <strong>{t('caseStatusLabel')}</strong> <StatusBadge status={c.status} />
        </div>
        {c.status === 'INITIAL_REVIEW' && (
          <p style={{ margin: '4px 0 0' }}>{t('initialReviewGuide', { action: t('unassigned') })}</p>
        )}
        {c.status === 'READY_FOR_ASSIGNMENT' && (
          <p style={{ margin: '4px 0 0' }}>{t('readyAssignmentGuide')}</p>
        )}
        {c.status === 'SPECIALIST_ASSIGNED' && (
          <p style={{ margin: '4px 0 0' }}>{t('specialistAssignedGuide')}</p>
        )}
        {['CONSULTATION', 'GMO'].includes(c.service_type) && (c.history?.preferred_doctor_name || c.history?.preferred_doctor_id || c.history?.preferred_time) && (() => {
          const prefName = c.history?.preferred_doctor_name
            || (c.service_type === 'GMO'
              ? sortedConsultants.find(ic => ic.id === c.history?.preferred_doctor_id)?.full_name
              : directory.find(d => d.id === c.history?.preferred_doctor_id)?.full_name);
          return (
            <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid #e2e8f0', color: '#0369a1' }}>
              <strong>{lang === 'ar' ? 'تفضيلات المريض عند الحجز:' : 'Patient Booking Preferences:'}</strong>{' '}
              {prefName && (
                <span>
                  {c.service_type === 'GMO' ? (lang === 'ar' ? 'الاستشاري المطلوب' : 'Requested Specialist') : t('doctor')}: <strong>{prefName}</strong>
                </span>
              )}
              {c.history?.preferred_time && (
                <span> · {t('appointmentTime')}: <strong dir="ltr">{fmtDate(c.history.preferred_time)}</strong></span>
              )}
            </div>
          );
        })()}
      </div>

      {!c.payment_confirmed && ['SUBMITTED', 'INITIAL_REVIEW'].includes(c.status) && (
        <div className="row" style={{ marginTop: 8 }}>
          <input style={{ maxWidth: 320 }} placeholder={t('paymentNote')} value={payNote} onChange={e => setPayNote(e.target.value)} />
          <ActionButton okText={t('paymentVerifiedOk')} onClick={async () => { await api.post(`/cases/${c.id}/confirm-payment`, { note: payNote }); setTimeout(reload, 850); }}>
            {t('confirmPaymentSendLink')}
          </ActionButton>
        </div>
      )}
      {c.payment_confirmed && <p className="muted">[{t('confirmPayment')}: ✓ {c.payment_note}]</p>}

      {['INITIAL_REVIEW', 'READY_FOR_ASSIGNMENT'].includes(c.status) && (
        <div className="row" style={{ marginTop: 8 }}>
          <input style={{ maxWidth: 320 }} placeholder={t('docsNote')} value={docsNote} onChange={e => setDocsNote(e.target.value)} />
          <ActionButton okText={t('requestedOk')} onClick={async () => { await api.post(`/cases/${c.id}/request-documents`, { note: docsNote }); reload(); }}>
            {t('requestDocs')}
          </ActionButton>
        </div>
      )}

      {c.status === 'INITIAL_REVIEW' && (
        <div className="row" style={{ marginTop: 8 }}>
          <ActionButton
            okText={t('movedOk')}
            style={{ background: '#0284c7', borderColor: '#0284c7', color: '#fff', fontWeight: 600 }}
            onClick={async () => { await api.patch(`/cases/${c.id}/status`, { to: 'READY_FOR_ASSIGNMENT', version: c.version }); setTimeout(reload, 850); }}
          >
            {t('approveMoveAssignment')} {dirArrow('next', lang)}
          </ActionButton>
        </div>
      )}

      {['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status) && (
        <div className="row" style={{ marginTop: 8 }}>
          <select data-testid="assign-staff" style={{ maxWidth: 360 }} value={staffId} onChange={e => setStaffId(e.target.value)}>
            <option value="">{t('assignDoctorOption')}</option>
            {directory
              .filter(s => c.service_type === 'CONSULTATION' ? s.role === 'doctor' : ['doctor', 'nurse'].includes(s.role))
              .map(s => (
                <option key={s.id} value={s.id}>{s.full_name} ({t(s.role)}{s.specialty ? ` · ${translateDynamic(s.specialty, lang)}` : ''})</option>
              ))}
          </select>
          <ActionButton disabled={!staffId} okText={t('assignedOk')} onClick={async () => { await api.post(`/cases/${c.id}/assign`, { staff_id: staffId }); reload(); }}>
            {t('assign')}
          </ActionButton>
        </div>
      )}

      {c.service_type === 'CONSULTATION' && ['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status) && (
        <div style={{ marginTop: 12, border: '1px solid #cbd5e1', borderRadius: '8px', padding: '12px', background: '#fdfdfe' }}>
          <h4 style={{ margin: '0 0 8px' }}>{t('stream2Title')}</h4>
          <div className="grid2">
            <Field label={t('appointmentDateTime')}><input type="datetime-local" value={schedAt} onChange={e => setSchedAt(e.target.value)} /></Field>
            <Field label={t('meetUrlLabel')}>
              <input placeholder="https://meet.google.com/xxx-xxxx-xxx" value={meet} onChange={e => setMeet(e.target.value)} dir="ltr" />
            </Field>
          </div>
          <div style={{ marginTop: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.88rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={tripartite} onChange={e => setTripartite(e.target.checked)} />
              <span>{lang === 'ar' ? 'إضافة استشاري دولي للجلسة الثلاثية (اختياري)' : 'Invite International Specialist for Tripartite Video (Optional)'}</span>
            </label>
            {tripartite && (
              <div style={{ marginTop: 8 }}>
                {!manualSpec && sortedConsultants.length > 0 ? (
                  <Field label={`${t('selectIntlConsultantLabel')}${c.specialty ? ` (${t('caseSpecialtyLabel')}: ${translateDynamic(c.specialty, lang)})` : ''}`}>
                    <div className="row" style={{ gap: 8 }}>
                      <select
                        value={triSpecialist.id || ''}
                        onChange={e => {
                          const found = sortedConsultants.find(ic => ic.id === e.target.value);
                          if (found) setTriSpecialist({ id: found.id, name: found.full_name, phone: found.phone_e164 || '' });
                          else setTriSpecialist({ id: '', name: '', phone: '' });
                        }}
                        style={{ flex: '1 1 200px', minWidth: 0, width: '100%' }}
                      >
                        <option value="">{t('selectIntlConsultantOption')}</option>
                        {sortedConsultants.map(ic => {
                          const isMatch = c.specialty && ic.specialty?.toLowerCase() === c.specialty.toLowerCase();
                          return (
                            <option key={ic.id} value={ic.id}>
                              {isMatch ? '★ ' : ''}{ic.full_name} — {translateDynamic(ic.specialty || 'General Medicine', lang)} ({ic.phone_e164 || t('noPhoneLabel')})
                            </option>
                          );
                        })}
                      </select>
                      <button type="button" className="btn" style={{ fontSize: '0.8rem', padding: '4px 8px' }} onClick={() => setManualSpec(true)}>{t('enterManually')}</button>
                    </div>
                  </Field>
                ) : (
                  <div>
                    <div className="grid2">
                      <Field label={t('intlSpecialistName')}><input placeholder={lang === 'ar' ? 'مثال: د. راميش باتيل' : 'e.g. Dr. Ramesh Patel'} value={triSpecialist.name} onChange={e => setTriSpecialist({ ...triSpecialist, name: e.target.value })} /></Field>
                      <Field label={t('intlSpecialistWhatsapp')}><input placeholder="+91XXXXXXXXXX" value={triSpecialist.phone} onChange={e => setTriSpecialist({ ...triSpecialist, phone: e.target.value })} dir="ltr" /></Field>
                    </div>
                    {sortedConsultants.length > 0 && (
                      <button type="button" className="btn" style={{ fontSize: '0.8rem', padding: '4px 8px', marginTop: 6 }} onClick={() => setManualSpec(false)}>{dirArrow('back', lang)} {t('chooseConsultantList')}</button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          {!canDispatchToConsultant && (
            <p style={{ color: '#dc2626', fontSize: '0.82rem', margin: '8px 0 0' }}>
              {t('unlockMagicLinkWarning')}
            </p>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <ActionButton
              disabled={!schedAt || (triSpecialist.name && !canDispatchToConsultant)}
              okText={t('scheduledLinkReadyOk')}
              onClick={async () => {
                const res = await api.post(`/cases/${c.id}/schedule`, {
                  scheduled_at: new Date(schedAt).toISOString(),
                  clinic_name: clinic.name || 'ALO Telehealth Room',
                  clinic_address: clinic.address || 'Online',
                  meet_url: meet,
                  is_tripartite: tripartite,
                  specialist_name: triSpecialist.name,
                  specialist_phone: triSpecialist.phone,
                  deidentified_consent: deidConsent,
                  questions: cleanQuestions,
                  translated_reason_en: transEnReason,
                  translated_history_en: transEnHistory
                });
                if (res.data?.review_url) {
                  const fullUrl = res.data.review_url.startsWith('http')
                    ? res.data.review_url
                    : window.location.origin + res.data.review_url;
                  setGeneratedLink(fullUrl);
                }
                reload();
              }}
              style={{ background: '#0284c7', borderColor: '#0284c7', color: '#fff', fontWeight: 600 }}
            >
              {tripartite ? t('confirmSlotSendLink') : t('confirmConsultSlot')}
            </ActionButton>
          </div>
        </div>
      )}

      {c.service_type === 'CONSULTATION' && c.consultation && (
        <div className="row" style={{ marginTop: 8 }}>
          <input style={{ maxWidth: 360 }} placeholder={t('pasteMeetLinkPlaceholder')} value={meet} onChange={e => setMeet(e.target.value)} dir="ltr" />
          <ActionButton okText={t('meetLinkUpdatedOk')} onClick={async () => { await api.patch(`/cases/${c.id}/meet-link`, { meet_url: meet }); reload(); }}>{t('meetLink')}</ActionButton>
          {c.consultation.meet_url && <span className="muted" dir="ltr">{c.consultation.meet_url}</span>}
        </div>
      )}

      {c.service_type === 'GMO' && ['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status) && (
        <div style={{ marginTop: 12, border: '1px solid #cbd5e1', borderRadius: '8px', padding: '12px', background: '#fdfdfe' }}>
          <h4 style={{ margin: '0 0 8px' }}>{t('stream1Title')}{c.specialty ? ` · ${translateDynamic(c.specialty, lang)}` : ''}</h4>
          {!canDispatchToConsultant && (
            <p style={{ color: '#dc2626', fontSize: '0.82rem', margin: '0 0 8px' }}>
              {t('unlockMagicLinkWarning')}
            </p>
          )}
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {!manualSpec && sortedConsultants.length > 0 ? (
              <>
                <select
                  value={spec.id || ''}
                  onChange={e => {
                    const found = sortedConsultants.find(ic => ic.id === e.target.value);
                    if (found) setSpec({ ...spec, id: found.id, name: found.full_name, phone: found.phone_e164 || '' });
                    else setSpec({ ...spec, id: '', name: '', phone: '' });
                  }}
                  style={{ minWidth: 0, width: '100%', flex: '1 1 200px' }}
                >
                  <option value="">{t('selectIntlConsultantOption')}</option>
                  {sortedConsultants.map(ic => {
                    const isMatch = c.specialty && ic.specialty?.toLowerCase() === c.specialty.toLowerCase();
                    return (
                      <option key={ic.id} value={ic.id}>
                        {isMatch ? '★ ' : ''}{ic.full_name} — {translateDynamic(ic.specialty || 'General Medicine', lang)} ({ic.phone_e164 || t('noPhoneLabel')})
                      </option>
                    );
                  })}
                </select>
                <button type="button" className="btn" style={{ fontSize: '0.8rem', padding: '4px 8px' }} onClick={() => setManualSpec(true)}>{t('enterManually')}</button>
              </>
            ) : (
              <>
                <input style={{ maxWidth: 200 }} placeholder={t('specialistName')} value={spec.name} onChange={e => setSpec({ ...spec, name: e.target.value })} />
                <input style={{ maxWidth: 180 }} placeholder="+91XXXXXXXXXX" value={spec.phone} onChange={e => setSpec({ ...spec, phone: e.target.value })} dir="ltr" />
                {sortedConsultants.length > 0 && (
                  <button type="button" className="btn" style={{ fontSize: '0.8rem', padding: '4px 8px' }} onClick={() => setManualSpec(false)}>{dirArrow('back', lang)} {t('consultantList')}</button>
                )}
              </>
            )}
            <select value={spec.request_type || 'fresh_case'} onChange={e => setSpec({ ...spec, request_type: e.target.value })} style={{ maxWidth: 160 }}>
              <option value="fresh_case">{t('freshCase')}</option>
              <option value="additional_reports">{t('additionalReports')}</option>
              <option value="second_review">{t('secondReview')}</option>
              <option value="follow_up">{t('followUpReview')}</option>
            </select>
            <ActionButton
              disabled={!spec.name || !spec.phone || !canDispatchToConsultant}
              okText={t('magicLinkSentOk')}
              style={{ background: canDispatchToConsultant ? '#0284c7' : '#94a3b8', borderColor: canDispatchToConsultant ? '#0284c7' : '#94a3b8', color: '#fff', fontWeight: 600 }}
              onClick={async () => {
                const res = await api.post(`/cases/${c.id}/reviews/dispatch`, {
                  specialist_id: spec.id || undefined,
                  specialist_name: spec.name,
                  specialist_phone: spec.phone,
                  request_type: spec.request_type || 'fresh_case',
                  deidentified_consent: deidConsent,
                  questions: cleanQuestions,
                  translated_reason_en: transEnReason,
                  translated_history_en: transEnHistory
                });
                if (res.data?.review_url) {
                  const fullUrl = res.data.review_url.startsWith('http')
                    ? res.data.review_url
                    : window.location.origin + res.data.review_url;
                  setGeneratedLink(fullUrl);
                }
                reload();
              }}
            >
              {t('sendMagicLink')}
            </ActionButton>
          </div>
        </div>
      )}

      {/* Bridge 1: Refer to Saudi Hospital Day-Clinic (Stream 3) */}
      {['INITIAL_REVIEW', 'READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status) && (
        <div style={{ marginTop: 14, border: '1px solid #cbd5e1', borderRadius: '8px', padding: 12, background: '#fafafa' }}>
          <h3>{t('stream3Title')}</h3>
          {c.hospital_handoff ? (
            <div>
              <p>✓ <strong>{t('referredToLabel')}</strong> {c.hospital_handoff.hospital_name || c.hospital_handoff.hospital_id}</p>
              <p className="muted">{t('appointmentLabel')} <span dir="ltr">{c.hospital_handoff.appointment_date} {c.hospital_handoff.appointment_time}</span> · {t('caseLabel')}: <span dir="ltr">{c.hospital_handoff.hospital_case_number}</span></p>
              <span className="badge" style={{ fontSize: 16 }}>{t('checkinCodeLabel')} <span dir="ltr">{c.hospital_handoff.checkin_code}</span></span>
            </div>
          ) : (
            <Bridge1ReferralForm caseId={c.id} onReferred={reload} />
          )}
        </div>
      )}

      {/* Active Specialist Magic Link Console */}
      {(generatedLink || latestLink || ['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED', 'APPOINTMENT_SCHEDULED', 'IN_PROGRESS', 'REVIEW_RECEIVED'].includes(c.status)) && (
        <div style={{ marginTop: 14, border: '1px solid #0284c7', borderRadius: '8px', padding: 14, background: '#f0f9ff' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 style={{ margin: 0, color: '#0369a1', display: 'flex', alignItems: 'center', gap: 6 }}>
              🔗 <span>{t('activeMagicLinkTitle')}</span>
            </h4>
            {latestLink && (
              <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', fontSize: '0.8rem' }}>
                {t('status')}: {linkState} {latestLink.revoked_at ? `[${t('linkRevoked')}]` : ''}
              </span>
            )}
          </div>

          {latestLink && (
            <p className="muted" style={{ margin: '6px 0 10px', fontSize: '0.85rem' }}>
              <strong>{t('doctor')}:</strong> {latestLink.specialist_name} · <strong>{t('whatsapp')}:</strong> <span dir="ltr">{latestLink.specialist_phone}</span> · <strong>{t('expires')}:</strong> {fmtDate(latestLink.expires_at)}
            </p>
          )}

          {generatedLink ? (
            <div style={{ background: '#fff', border: '1px solid #bae6fd', borderRadius: 6, padding: 10, marginTop: 8 }}>
              <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: 4, fontWeight: 600 }}>{t('directSecureUrl')}</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  readOnly
                  dir="ltr"
                  value={generatedLink}
                  style={{ flex: '1 1 200px', minWidth: 0, fontFamily: 'monospace', fontSize: '0.82rem', padding: '6px 10px', background: '#f8fafc' }}
                  onClick={e => e.target.select()}
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(generatedLink);
                    alert(t('copiedMagicLinkAlert'));
                  }}
                  className="btn"
                  style={{ padding: '6px 12px', fontSize: '0.85rem' }}
                >
                  {t('copyLinkBtn')}
                </button>
                <a
                  href={generatedLink}
                  target="_blank"
                  rel="noreferrer"
                  className="btn"
                  style={{ padding: '6px 12px', fontSize: '0.85rem', background: '#0284c7', color: '#fff', textDecoration: 'none', fontWeight: 600 }}
                >
                  {t('openSpecialistReview')}
                </a>
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 8 }}>
              <ActionButton
                okText={t('linkReadyOk')}
                onClick={async () => {
                  const res = await api.post(`/cases/${c.id}/reissue-link`, {});
                  if (res.data?.review_url) {
                    const fullUrl = res.data.review_url.startsWith('http')
                      ? res.data.review_url
                      : window.location.origin + res.data.review_url;
                    setGeneratedLink(fullUrl);
                  }
                  reload();
                }}
                style={{ background: '#0284c7', borderColor: '#0284c7', color: '#fff', fontSize: '0.85rem', padding: '6px 14px', fontWeight: 600 }}
              >
                {t('showOpenMagicLink')}
              </ActionButton>
            </div>
          )}

          <div className="row" style={{ marginTop: 10, gap: 10 }}>
            {generatedLink && (
              <ActionButton
                okText={t('newLinkReadyOk')}
                onClick={async () => {
                  const res = await api.post(`/cases/${c.id}/reissue-link`, {});
                  if (res.data?.review_url) {
                    const fullUrl = res.data.review_url.startsWith('http')
                      ? res.data.review_url
                      : window.location.origin + res.data.review_url;
                    setGeneratedLink(fullUrl);
                  }
                  reload();
                }}
                style={{ fontSize: '0.8rem', padding: '4px 8px' }}
              >
                {t('reissueNewLink')}
              </ActionButton>
            )}
            {latestLink && !latestLink.revoked_at && (
              <ActionButton
                okText={t('revokedOk')}
                onClick={async () => { await api.post(`/cases/${c.id}/revoke-link`); reload(); }}
                style={{ fontSize: '0.8rem', padding: '4px 8px', color: '#dc2626' }}
              >
                {t('revokeLink')}
              </ActionButton>
            )}
          </div>
        </div>
      )}

      {c.service_type === 'SERVICE' && ['SPECIALIST_ASSIGNED', 'IN_PROGRESS'].includes(c.status) && (
        <div className="row" style={{ marginTop: 8 }}>
          <ActionButton okText={t('completedOk')} onClick={async () => { if (!window.confirm(t('confirmSubmit'))) return false; await api.patch(`/cases/${c.id}/status`, { to: 'COMPLETED', version: c.version, note: 'Service delivered' }); reload(); }}>
            {t('completeService')}
          </ActionButton>
        </div>
      )}
      {!['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status) && (
        <div style={{ marginTop: 12 }}>
          <div className="row" style={{ marginTop: 8 }}>
            <input style={{ maxWidth: 280 }} placeholder={t('cancelReason')} value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
            <ActionButton disabled={!cancelReason.trim()} okText={t('cancelledOk')} onClick={async () => { if (!window.confirm(t('confirmSubmit'))) return false; await api.post(`/cases/${c.id}/cancel`, { reason: cancelReason }); reload(); }}>
              {t('cancelCase')}
            </ActionButton>
          </div>
        </div>
      )}
        </div>
      )}

      {/* TAB 4: Report Preview & Final Release to Patient */}
      {deskTab === 4 && (
        <div className="alo-cf-tab-panel">
      {/* Report Preview & Final Release to Patient */}
      {(c.status === 'REPORT_SUBMITTED' || (reportText && !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status))) && (
        <div style={{ marginTop: 14, border: '2px solid #16a34a', borderRadius: '8px', padding: 14, background: '#f0fdf4' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: '0 0 8px', color: '#166534', display: 'flex', alignItems: 'center', gap: 6 }}>
              📄 <span>{t('finalReportPreviewTitle')}</span>
            </h3>
            <span className="badge" style={{ background: '#dcfce7', color: '#166534', fontWeight: 600 }}>
              {t('readyForRelease')}
            </span>
          </div>
          <p className="muted" style={{ margin: '4px 0 10px', fontSize: '0.85rem' }}>
            {t('reportReadyGuide')}
          </p>
          <pre className="report" dir="ltr" style={{ background: '#fff', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '12px', whiteSpace: 'pre-wrap' }}>
            {reportText || t('noReportText')}
          </pre>
          <div style={{ marginTop: 12 }}>
            <Field label={t('arabicFinalReportLabel')}>
              <textarea
                dir="rtl"
                required
                value={finalReportAr}
                onChange={e => setFinalReportAr(e.target.value)}
                placeholder={lang === 'ar' ? 'اكتب الترجمة العربية الكاملة للتقرير الطبي (مطلوب قبل الإرسال للمريض)...' : 'Write the full Arabic translation of the medical report (required before sending to patient)...'}
                style={{ minHeight: 100, background: '#fff', borderColor: !finalReportAr.trim() ? '#fca5a5' : '#86efac' }}
              />
            </Field>
            {!finalReportAr.trim() && (
              <p style={{ color: '#dc2626', fontSize: '0.82rem', margin: '4px 0 0' }}>
                {t('arabicTransRequiredWarning')}
              </p>
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <ActionButton
              disabled={!finalReportAr.trim()}
              okText={t('releasedToPatientOk')}
              style={{ background: finalReportAr.trim() ? '#16a34a' : '#94a3b8', borderColor: finalReportAr.trim() ? '#16a34a' : '#94a3b8', color: '#fff', fontWeight: 700, padding: '10px 22px', fontSize: '1rem', borderRadius: '6px', cursor: finalReportAr.trim() ? 'pointer' : 'not-allowed' }}
              onClick={async () => {
                if (!window.confirm(t('confirmSubmit'))) return false;
                await api.post(`/cases/${c.id}/release`, { final_report_ar: finalReportAr.trim() });
                reload();
              }}
            >
              {t('releaseFinalReportBtn')}
            </ActionButton>
            <a
              className="btn"
              href={`/api/v1/cases/${c.id}/report/pdf`}
              download={`Medical_Report_${c.case_number}.pdf`}
              style={{ textDecoration: 'none', display: 'inline-block', padding: '10px 16px' }}
            >
              {t('downloadPdfReport')}
            </a>
          </div>
        </div>
      )}

      {/* Completed & Delivered Report Badge & Preview for Staff */}
      {['COMPLETED', 'FOLLOW_UP'].includes(c.status) && (
        <div style={{ marginTop: 14, border: '1px solid #86efac', borderRadius: '8px', padding: 14, background: '#f0fdf4' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 style={{ margin: 0, color: '#166534', display: 'flex', alignItems: 'center', gap: 6 }}>
              ✓ <span>{t('reportReleasedTitle')}</span>
            </h4>
            <span className="badge" style={{ background: '#dcfce7', color: '#166534', fontWeight: 600 }}>{translateStatus(c.status, lang)}</span>
          </div>
          <pre className="report" style={{ background: '#fff', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '12px', marginTop: 10, whiteSpace: 'pre-wrap' }}>
            {(lang === 'ar' && c.final_report_ar) || reportText || c.final_report_en || t('reportReleasedFallback')}
          </pre>
          <div style={{ marginTop: 10 }}>
            <a
              className="btn"
              href={`/api/v1/cases/${c.id}/report/pdf`}
              download={`Medical_Report_${c.case_number}.pdf`}
              style={{ textDecoration: 'none', display: 'inline-block', padding: '8px 14px' }}
            >
              {t('downloadPdfReport')}
            </a>
          </div>
        </div>
      )}

      {!(c.status === 'REPORT_SUBMITTED' || (reportText && !['COMPLETED', 'CANCELLED', 'FOLLOW_UP'].includes(c.status)) || ['COMPLETED', 'FOLLOW_UP'].includes(c.status)) && (
        <div className="box" style={{ textAlign: 'center', padding: 24 }}>
          <p className="muted" style={{ margin: 0 }}>
            {lang === 'ar' ? 'التقرير الطبي قيد الانتظار — سيظهر هنا بمجرد إرسال الاستشاري رأيه الطبي.' : 'No specialist report submitted yet. It will appear here once the specialist submits their opinion.'}
          </p>
        </div>
      )}
        </div>
      )}
    </section>
  );
}

// Aliases for backward compatibility
const CoordinatorPanel = NurseDesk;
const NursePanel = NurseDesk;

function DoctorPanel({ c, reload }) {
  const { t, lang } = useI18n();
  const [state, run] = useAction(reload);
  const [notes, setNotes] = useState(null);
  const [savedAt, setSavedAt] = useState('');
  const dirty = useRef(false);
  const [report, setReport] = useState('');
  const [fu, setFu] = useState({ on: false, timeframe: '', type: 'ONLINE', reason: '' });
  const emptyRxRow = () => ({ drug_name: '', dosage: '', frequency: '', duration: '', route: '', special_instructions: '', formulary_id: '' });
  const emptyTestRow = () => ({ test_name: '', notes: '' });
  const [formulary, setFormulary] = useState([]);
  const [rxRows, setRxRows] = useState([emptyRxRow()]);
  const [testRows, setTestRows] = useState([emptyTestRow()]);
  const [parentCtx, setParentCtx] = useState(null);

  useEffect(() => {
    api.get('/formulary').then(r => setFormulary(r.data)).catch(() => {});
    if (c.parent_case_id) api.get(`/cases/${c.id}/parent-context`).then(r => setParentCtx(r.data.parent)).catch(() => {});
  }, [c.id, c.parent_case_id]);

  useEffect(() => {
    if (notes === null) {
      setNotes({
        chief_complaint: '',
        findings: '',
        diagnosis: '',
        plan: '',
        free_text: '',
        ...(c.consultation?.notes_draft || {})
      });
    }
  }, [c.consultation, notes]);

  // US-DOC-004 AC1: auto-save draft every 60 seconds.
  useEffect(() => {
    const iv = setInterval(() => {
      if (dirty.current && notes) {
        api.post(`/cases/${c.id}/notes`, notes).then(r => { dirty.current = false; setSavedAt(r.data.saved_at); }).catch(() => {});
      }
    }, 60_000);
    return () => clearInterval(iv);
  }, [notes, c.id]);

  const setNote = (k, val) => { dirty.current = true; setNotes({ ...notes, [k]: val }); };
  const saveNotes = () => run(async () => { const r = await api.post(`/cases/${c.id}/notes`, notes); dirty.current = false; setSavedAt(r.data.saved_at); }, t('autosaved'));

  const updateRxRow = (idx, field, value) => {
    setRxRows(prev => prev.map((row, i) => {
      if (i !== idx) return row;
      const updated = { ...row, [field]: value };
      if (field === 'drug_name') {
        const match = formulary.find(d => d.generic_name.toLowerCase() === String(value || '').trim().toLowerCase());
        if (match) {
          updated.formulary_id = match.id;
          if (!updated.dosage && match.common_dosages?.[0]) updated.dosage = match.common_dosages[0];
          if (!updated.route && match.route) updated.route = match.route;
        } else {
          updated.formulary_id = '';
        }
      }
      return updated;
    }));
  };
  const validRxRows = rxRows.filter(r => r.drug_name.trim().length > 0);
  const validTestRows = testRows.filter(r => r.test_name.trim().length > 0);
  const recommendedTests = Array.isArray(c.history?.recommended_tests) ? c.history.recommended_tests : [];

  const joinable = c.consultation?.meet_url && c.consultation.scheduled_at && Date.now() >= new Date(c.consultation.scheduled_at).getTime() - 15 * 60_000;
  // DEC-072: Allow doctor to write and report directly on assigned cases (written opinion / consultation)
  const canWrite = ['SPECIALIST_ASSIGNED', 'APPOINTMENT_SCHEDULED', 'IN_PROGRESS', 'UNDER_MEDICAL_REVIEW'].includes(c.status);
  const canReport = ['SPECIALIST_ASSIGNED', 'APPOINTMENT_SCHEDULED', 'IN_PROGRESS', 'UNDER_MEDICAL_REVIEW'].includes(c.status) && !c.consultation?.submitted_at;

  return (
    <section className="box">
      <h2>{t('doctor')} — {t('notes')}</h2>
      <ActionMsg state={state} />

      {c.vitals?.[0] && (
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '10px 14px', marginBottom: '14px', fontSize: '0.88rem' }}>
          <strong style={{ color: '#0f172a' }}>{t('nurseTriageVitals')}</strong>{' '}
          {t('bp')}: {c.vitals[0].blood_pressure || '—'} · {t('hr')}: {c.vitals[0].heart_rate ?? '—'} · {t('temp')}: {c.vitals[0].temperature ?? '—'} · {t('spo2')}: {c.vitals[0].spo2 ?? '—'} · {t('weight')}: {c.vitals[0].weight ?? '—'}
          {c.vitals[0].nursing_notes && <div style={{ marginTop: '4px', color: '#475569' }}><em>{t('triageObservations')} {c.vitals[0].nursing_notes}</em></div>}
        </div>
      )}

      {parentCtx && (
        <details open>
          <summary>{t('previousConsultation')} — <span dir="ltr">{parentCtx.case_number}</span></summary>
          <div className="inner">
            {parentCtx.consultation?.final_report && <pre className="report">{parentCtx.consultation.final_report}</pre>}
            {parentCtx.consultation?.notes_draft?.diagnosis && <p>{t('diagnosis')}: {parentCtx.consultation.notes_draft.diagnosis}</p>}
            {parentCtx.review && <pre className="report">{`${t('findingsHeader')}:\n${parentCtx.review.findings}\n\n${t('recommendationHeader')}:\n${parentCtx.review.recommendation}`}</pre>}
          </div>
        </details>
      )}

      {!!c.vitals?.length && (
        <p className="muted">{t('vitals')}: {t('bp')} {c.vitals[0].blood_pressure || '—'} · {t('hr')} {c.vitals[0].heart_rate ?? '—'} · {t('temp')} {c.vitals[0].temperature ?? '—'} · {t('spo2')} {c.vitals[0].spo2 ?? '—'} {c.vitals[0].nursing_notes ? `· ${c.vitals[0].nursing_notes}` : ''}</p>
      )}

      {/* Live Video Session & Tripartite Control Banner for Doctor */}
      {c.consultation?.meet_url && (
        ['COMPLETED', 'FOLLOW_UP', 'REPORT_SUBMITTED', 'CANCELLED'].includes(c.status) ? (
          <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '10px 14px', marginBottom: '14px' }}>
            <strong style={{ color: '#334155', fontSize: '0.92rem' }}>
              {c.status === 'CANCELLED'
                ? (lang === 'ar' ? 'تم إلغاء الاستشارة — غرفة الاجتماع مغلقة.' : 'Consultation Cancelled — Meeting room closed.')
                : (lang === 'ar' ? '✓ تم إتمام الاستشارة — غرفة الاجتماع مغلقة.' : '✓ Consultation Completed — Meeting room closed.')}
            </strong>
          </div>
        ) : (
          <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '6px', padding: '12px 14px', marginBottom: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong style={{ color: '#166534', display: 'block', fontSize: '0.95rem' }}>
                {t('liveVideoRoom')} {c.consultation.scheduled_at ? fmtDate(c.consultation.scheduled_at) : t('activeSession')}
              </strong>
              {c.magic_links?.[0]?.specialist_name ? (
                <span style={{ fontSize: '0.85rem', color: '#15803d' }}>
                  {t('liveTripartiteWith')} <strong>{c.magic_links[0].specialist_name}</strong> (<span dir="ltr">{c.magic_links[0].specialist_phone}</span>)
                </span>
              ) : (
                <span style={{ fontSize: '0.85rem', color: '#15803d' }}>
                  {t('directTeleconsult')} · {lang === 'ar' ? 'يدعم الفيديو أو الصوت فقط (إغلاق الكاميرا داخل Meet)' : 'Supports Video & Voice-Only (turn camera off inside Meet)'}
                </span>
              )}
              {!joinable && c.status !== 'IN_PROGRESS' && (
                <div className="muted" style={{ fontSize: '0.8rem', marginTop: 4 }}>
                  {lang === 'ar' ? 'يُفتح الدخول قبل الموعد بـ 15 دقيقة.' : 'Join activates 15 minutes before scheduled start.'}
                </div>
              )}
            </div>
            {(joinable || c.status === 'IN_PROGRESS') ? (
              <a
                className="btn"
                href={c.consultation.meet_url}
                target="_blank"
                rel="noreferrer"
                style={{ background: '#16a34a', color: '#fff', fontWeight: 700, padding: '8px 16px', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                {t('joinVideoCallMeet')} {dirArrow('next', lang)}
              </a>
            ) : (
              <span className="badge" style={{ background: '#dcfce7', color: '#166534', padding: '6px 12px' }}>
                🕒 {lang === 'ar' ? 'مجدولة (غير متاحة للدخول بعد)' : 'Scheduled (Not yet joinable)'}
              </span>
            )}
          </div>
        )
      )}

      <div className="row">
        {['SPECIALIST_ASSIGNED', 'APPOINTMENT_SCHEDULED'].includes(c.status) && (
          <ActionButton
            okText={t('startedOk')}
            style={{ background: '#0284c7', borderColor: '#0284c7', color: '#fff', fontWeight: 600, padding: '6px 14px' }}
            onClick={async () => { await api.post(`/cases/${c.id}/start`); reload(); }}
          >
            ▶ {c.service_type === 'GMO' ? t('startMedicalReview') : t('start')}
          </ActionButton>
        )}
      </div>

      {notes && canWrite && (
        <>
          <div className="grid2">
            <Field label={t('chiefComplaint')}><input value={notes.chief_complaint} onChange={e => setNote('chief_complaint', e.target.value)} /></Field>
            <Field label={t('diagnosis')}><input value={notes.diagnosis} onChange={e => setNote('diagnosis', e.target.value)} /></Field>
          </div>
          <Field label={t('findings')}><textarea value={notes.findings} onChange={e => setNote('findings', e.target.value)} /></Field>
          <Field label={t('plan')}><textarea value={notes.plan} onChange={e => setNote('plan', e.target.value)} /></Field>
          <div className="row">
            <ActionButton okText={t('savedOk')} onClick={saveNotes}>{t('save')}</ActionButton>
            {savedAt && <span className="muted">{t('savedAt')}: {fmtDate(savedAt)} ({t('autosaved')})</span>}
          </div>
        </>
      )}

      {canReport && (
        <div style={{ marginTop: 12 }}>
          <h3>{t('submitReport')}</h3>
          <textarea value={report} onChange={e => setReport(e.target.value)} placeholder={t('report')} />
          <label style={{ fontWeight: 400 }}>
            <input type="checkbox" checked={fu.on} onChange={e => setFu({ ...fu, on: e.target.checked })} /> {t('followUpRecommended')}
          </label>
          {fu.on && (
            <div className="grid2">
              <Field label={t('timeframe')}><input value={fu.timeframe} onChange={e => setFu({ ...fu, timeframe: e.target.value })} /></Field>
              <Field label={t('fuReason')}><input value={fu.reason} onChange={e => setFu({ ...fu, reason: e.target.value })} /></Field>
            </div>
          )}
          <ActionButton
            disabled={!report.trim()}
            okText={t('submittedOk')}
            style={{ background: '#0284c7', borderColor: '#0284c7', color: '#fff', fontWeight: 600, padding: '8px 16px' }}
            onClick={async () => {
              if (!window.confirm(t('confirmSubmit'))) return false;
              await api.post(`/cases/${c.id}/report`, { report, follow_up_recommended: fu.on, follow_up_timeframe: fu.timeframe, follow_up_type: fu.type, follow_up_reason: fu.reason });
              reload();
              return t('opinionSubmittedToNurseMsg');
            }}
          >
            ✓ {t('finalizeAndSubmit')}
          </ActionButton>
        </div>
      )}

      {c.consultation?.submitted_at && <p className="muted">[{t('submitted')}: {fmtDate(c.consultation.submitted_at)}]</p>}

      {canWrite && c.service_type === 'CONSULTATION' && (
        <div style={{ marginTop: 14, border: '1px solid #bfdbfe', borderRadius: 8, padding: 12, background: '#f8fafc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <div>
              <h3 style={{ margin: 0 }}>🧪 {lang === 'ar' ? 'التوصية بفحوصات (متابعة التمريض)' : 'Recommend Tests (Routed to Nursing Team)'}</h3>
              <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.82rem' }}>
                {lang === 'ar'
                  ? 'تُرسل توصيات الفحوصات في الاستشارات الأونلاين إلى فريق التمريض للمتابعة ولا تُرسل مباشرة لمختبر المستشفى.'
                  : 'Online test recommendations are sent to the ALO Nursing Team for follow-up — not routed directly to hospital technicians.'}
              </p>
            </div>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.82rem', padding: '4px 10px' }}
              onClick={() => setTestRows(prev => [...prev, emptyTestRow()])}
            >
              + {lang === 'ar' ? 'إضافة فحص' : 'Add Test'}
            </button>
          </div>
          {testRows.map((row, idx) => (
            <div key={idx} className="grid2" style={{ marginBottom: 8 }}>
              <Field label={lang === 'ar' ? 'اسم الفحص / التحليل' : 'Test / Investigation Name'}>
                <input
                  value={row.test_name}
                  onChange={e => setTestRows(prev => prev.map((r, i) => i === idx ? { ...r, test_name: e.target.value } : r))}
                  placeholder={lang === 'ar' ? 'مثال: CBC, HbA1c, أشعة صدر' : 'e.g. CBC, HbA1c, Chest X-Ray'}
                />
              </Field>
              <Field label={lang === 'ar' ? 'ملاحظات للتمريض' : 'Notes for Nursing Team'}>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    style={{ flex: 1 }}
                    value={row.notes}
                    onChange={e => setTestRows(prev => prev.map((r, i) => i === idx ? { ...r, notes: e.target.value } : r))}
                    placeholder={lang === 'ar' ? 'تفاصيل أو أولوية الفحص' : 'Clinical indication or urgency'}
                  />
                  {testRows.length > 1 && (
                    <button type="button" className="btn-danger btn-sm" onClick={() => setTestRows(prev => prev.filter((_, i) => i !== idx))}>×</button>
                  )}
                </div>
              </Field>
            </div>
          ))}
          <ActionButton
            disabled={validTestRows.length === 0}
            okText={lang === 'ar' ? 'تم إرسال التوصية للتمريض' : 'Sent to Nursing Team'}
            onClick={async () => {
              await api.post(`/cases/${c.id}/recommend-tests`, { tests: validTestRows });
              setTestRows([emptyTestRow()]);
              reload();
            }}
          >
            {lang === 'ar' ? 'إرسال طلب الفحص للتمريض' : 'Send Test Request to Nursing Team'}
          </ActionButton>

          {recommendedTests.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <strong style={{ fontSize: '0.86rem' }}>{lang === 'ar' ? 'الفحوصات الموصى بها لهذه الاستشارة:' : 'Recommended Tests Sent to Nursing:'}</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                {recommendedTests.map(rt => (
                  <li key={rt.id} style={{ fontSize: '0.86rem' }}>
                    <strong>{rt.test_name}</strong>{rt.notes ? ` — ${rt.notes}` : ''} <span className="muted">({rt.status})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {canWrite && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <div>
              <h3 style={{ margin: 0 }}>{t('prescriptions')}</h3>
              {c.service_type === 'CONSULTATION' && (
                <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.82rem' }}>
                  {lang === 'ar'
                    ? 'تُدرج الوصفة في التقرير النهائي للمريض ولا تُرسل مباشرة لصيدلية المستشفى.'
                    : 'Included in the patient’s released medical report — not routed directly to hospital pharmacy.'}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn"
              style={{ fontSize: '0.82rem', padding: '4px 10px' }}
              onClick={() => setRxRows(prev => [...prev, emptyRxRow()])}
            >
              + {lang === 'ar' ? 'إضافة دواء' : 'Add Medicine'}
            </button>
          </div>
          <datalist id="doctor-formulary-list">
            {formulary.map(d => (
              <option key={d.id} value={d.generic_name}>
                {d.brand_name ? `${d.generic_name} (${d.brand_name})` : d.generic_name}
              </option>
            ))}
          </datalist>
          {rxRows.map((row, idx) => (
            <div key={idx} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 10, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: '0.85rem' }}>{lang === 'ar' ? `دواء ${idx + 1}` : `Medicine ${idx + 1}`}</strong>
                {rxRows.length > 1 && (
                  <button
                    type="button"
                    className="btn-danger btn-sm"
                    onClick={() => setRxRows(prev => prev.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="grid2">
                <Field label={t('drugName')}>
                  <input
                    list="doctor-formulary-list"
                    value={row.drug_name}
                    onChange={e => updateRxRow(idx, 'drug_name', e.target.value)}
                    placeholder={lang === 'ar' ? 'اكتب اسم الدواء...' : 'Type drug name...'}
                  />
                </Field>
                <Field label={t('dosage')}><input value={row.dosage} onChange={e => updateRxRow(idx, 'dosage', e.target.value)} /></Field>
                <Field label={t('frequency')}><input value={row.frequency} onChange={e => updateRxRow(idx, 'frequency', e.target.value)} /></Field>
                <Field label={t('duration')}><input value={row.duration} onChange={e => updateRxRow(idx, 'duration', e.target.value)} /></Field>
                <Field label={t('route')}><input value={row.route} onChange={e => updateRxRow(idx, 'route', e.target.value)} /></Field>
                <Field label={t('instructions')}><input value={row.special_instructions} onChange={e => updateRxRow(idx, 'special_instructions', e.target.value)} /></Field>
              </div>
            </div>
          ))}
          <ActionButton disabled={validRxRows.length === 0} okText={t('addedOk')} onClick={async () => {
            await api.post(`/cases/${c.id}/prescriptions`, {
              prescriptions: validRxRows.map(r => ({
                ...r,
                source: r.formulary_id ? 'FORMULARY' : 'FREE_TEXT'
              }))
            });
            setRxRows([emptyRxRow()]);
            reload();
          }}>
            {validRxRows.length > 1
              ? (lang === 'ar' ? `إضافة جميع الوصفات (${validRxRows.length})` : `Add All Prescriptions (${validRxRows.length})`)
              : t('addRx')}
          </ActionButton>
        </div>
      )}

      {!!c.prescriptions?.length && (
        <div className="alo-table-wrap">
          <table className="alo-table">
            <thead><tr><th>{t('drugName')}</th><th>{t('dosage')}</th><th>{t('frequency')}</th><th>{t('duration')}</th><th>{t('route')}</th><th>{t('type')}</th></tr></thead>
            <tbody>
              {c.prescriptions.map(x => (
                <tr key={x.id}><td>{x.drug_name}</td><td>{x.dosage || '—'}</td><td>{translateDynamic(x.frequency, lang) || '—'}</td><td>{x.duration || '—'}</td><td>{translateDynamic(x.route, lang) || '—'}</td><td>{translateStatus(x.source, lang)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Bridge1ReferralForm({ caseId, onReferred }) {
  const { t, lang } = useI18n();
  const [hospitals, setHospitals] = useState([]);
  const [hospId, setHospId] = useState('');
  const [apptDate, setApptDate] = useState('');
  const [apptTime, setApptTime] = useState('10:00');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.get('/staff/referral-hospitals').then(r => setHospitals(r.data.hospitals || [])).catch(() => {});
  }, []);

  const doRefer = async (e) => {
    e?.preventDefault();
    if (!hospId) return;
    setBusy(true); setErr('');
    try {
      await api.post(`/cases/${caseId}/refer-to-hospital`, {
        hospital_id: hospId,
        appointment_date: apptDate || new Date().toISOString().split('T')[0],
        appointment_time: apptTime || '10:00',
        nurse_interview_summary: summary || 'Referred from online triage consultation'
      });
      onReferred?.();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={doRefer} style={{ marginTop: 8 }}>
      <Msg err={err} />
      <div className="grid2">
        <Field label={t('targetSaudiHospital')}>
          <select required value={hospId} onChange={e => setHospId(e.target.value)}>
            <option value="">{t('chooseHospitalOption')}</option>
            {hospitals.map(h => <option key={h.id} value={h.id}>{h.name} ({translateDynamic(h.city, lang)})</option>)}
          </select>
        </Field>
        <Field label={t('appointmentDate')}>
          <input type="date" value={apptDate} onChange={e => setApptDate(e.target.value)} />
        </Field>
      </div>
      <div className="grid2">
        <Field label={t('appointmentTimeOnly')}>
          <input type="time" value={apptTime} onChange={e => setApptTime(e.target.value)} />
        </Field>
        <Field label={t('referralNote')}>
          <input value={summary} onChange={e => setSummary(e.target.value)} placeholder={t('triageReferralNotePlaceholder')} />
        </Field>
      </div>
      <button type="submit" disabled={busy || !hospId} style={{ marginTop: 8 }}>
        {busy ? t('loading') : t('bookSlotGenerateCode')}
      </button>
    </form>
  );
}

export default function CaseOps() {
  const { id } = useParams();
  const { t, lang } = useI18n();
  const { session } = useAuth();
  const role = session?.role;
  const { data: c, err, loading, reload } = useAsync(() => api.get(`/cases/${id}`).then(r => r.data), [id]);

  if (loading && !c) return <p>{t('loading')}</p>;
  if (err) return <Msg err={err} />;
  if (!c) return null;

  const genderLabel = c.patient?.gender === 'MALE' ? t('male') : c.patient?.gender === 'FEMALE' ? t('female') : (c.patient?.gender || '—');

  return (
    <div className="alo-cf-page">
      {/* Structured Case File Header */}
      <header className="alo-cf-header">
        <div>
          <div className="alo-cf-title-row">
            <h1 className="alo-cf-title" dir="ltr">{c.case_number}</h1>
            <StatusBadge status={c.status} />
            {c.escalated && (
              <span className="badge" style={{ background: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' }}>
                {t('escalate')}
              </span>
            )}
          </div>
          <div className="alo-cf-subline">
            <span className="alo-cf-meta-pill">
              {translateStatus(c.service_type, lang)}{c.service_subtype ? ` / ${translateStatus(c.service_subtype, lang)}` : ''}
            </span>
            {c.specialty && (
              <span className="alo-cf-meta-pill">{translateDynamic(c.specialty, lang)}</span>
            )}
            <span className="muted" style={{ fontSize: '0.82rem' }}>
              {t('created')}: <span dir="ltr">{fmtDate(c.created_at)}</span>
            </span>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn" to="/staff" style={{ textDecoration: 'none' }}>
            {dirArrow('back', lang)} {t('back')}
          </Link>
          <button type="button" className="btn" onClick={reload}>{t('refresh')}</button>
        </div>
      </header>

      {/* Workflow Stage Stepper (hidden for one-way Nurse Enquiry) */}
      {c.service_subtype !== 'NURSE_ENQUIRY' && (
        <CaseStepper workflow={c.workflow} status={c.status} compact={false} />
      )}

      {/* Structured Two-Card Top Summary: Patient Profile + Clinical Brief */}
      <div className="alo-cf-summary-grid">
        <section className="alo-cf-card">
          <div className="alo-cf-card-head">
            <h2>{t('patientInfo')}</h2>
          </div>
          <div className="alo-cf-kv-grid">
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('patientNameCol')}</div>
              <div className="alo-cf-kv-value">{c.patient?.full_name || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('phone')}</div>
              <div className="alo-cf-kv-value" dir="ltr">{c.patient?.phone || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('dob')}</div>
              <div className="alo-cf-kv-value" dir="ltr">{c.patient?.dob || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('gender')}</div>
              <div className="alo-cf-kv-value">{genderLabel}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('nationality') || 'Nationality'}</div>
              <div className="alo-cf-kv-value">{c.patient?.nationality || '—'}</div>
            </div>
          </div>
        </section>

        <section className="alo-cf-card">
          <div className="alo-cf-card-head">
            <h2>{t('reason')}</h2>
            {c.purpose && (
              <span className="alo-cf-meta-pill">{translatePurpose(c.purpose, lang)}</span>
            )}
          </div>
          <div className="alo-cf-reason-box">
            <div className="alo-cf-kv-value" style={{ fontSize: '0.94rem' }}>{c.reason || '—'}</div>
          </div>
          <div className="alo-cf-kv-grid">
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('symptoms')}</div>
              <div className="alo-cf-kv-value">{c.history?.symptoms || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('diagnosis')}</div>
              <div className="alo-cf-kv-value">{c.history?.diagnosis || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('medications')}</div>
              <div className="alo-cf-kv-value">{c.history?.medications || '—'}</div>
            </div>
            <div className="alo-cf-kv-cell">
              <div className="alo-cf-kv-label">{t('allergies')}</div>
              <div className="alo-cf-kv-value">{c.history?.allergies || '—'}</div>
            </div>
            {c.history?.preferred_time && (
              <div className="alo-cf-kv-cell">
                <div className="alo-cf-kv-label">{t('appointmentTime')}</div>
                <div className="alo-cf-kv-value" dir="ltr">{fmtDate(c.history.preferred_time)}</div>
              </div>
            )}
          </div>
        </section>
      </div>

      {['nurse', 'coordinator', 'admin'].includes(role) && <NurseDesk c={c} reload={reload} />}
      {['doctor', 'admin'].includes(role) && <DoctorPanel c={c} reload={reload} />}

      {/* Structured Two-Column Case Records Grid */}
      <div className="alo-cf-records-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, maxWidth: '100%' }}>
          <section className="alo-cf-card" style={{ minWidth: 0 }}>
            <div className="alo-cf-card-head">
              <h2>{t('documents')}</h2>
              <span className="alo-cf-meta-pill">{(c.documents || []).length}</span>
            </div>
            <DocumentList caseId={c.id} documents={c.documents} canDelete={['coordinator', 'nurse', 'admin'].includes(role)} onChanged={reload} />
            {['nurse', 'coordinator', 'admin'].includes(role) && <FileUploader caseId={c.id} onUploaded={reload} />}
          </section>

          {c.review && (
            <section className="alo-cf-card">
              <div className="alo-cf-card-head">
                <h2>{t('intlReviews')}</h2>
                <span className="badge">{translateStatus(c.review.status, lang)}</span>
              </div>
              {c.review.findings ? (
                <pre className="report" style={{ margin: 0, borderColor: '#e2e8f0', borderRadius: 10, background: '#f8fafc', fontSize: '0.86rem', lineHeight: 1.55 }}>{`${t('findingsHeader')}:\n${c.review.findings}\n\n${t('recommendationHeader')}:\n${c.review.recommendation || ''}`}</pre>
              ) : (
                <p className="muted" style={{ margin: 0 }}>{t('noItems')}</p>
              )}
            </section>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, maxWidth: '100%' }}>
          <section className="alo-cf-card" style={{ minWidth: 0 }}>
            <div className="alo-cf-card-head">
              <h2>{t('assignments')}</h2>
              <span className="alo-cf-meta-pill">{(c.assignments || []).length}</span>
            </div>
            {!c.assignments?.length && <p className="muted" style={{ margin: 0 }}>{t('noItems')}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {c.assignments?.map(a => (
                <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 11px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.88rem', color: '#0f172a' }}>{a.staff?.full_name || a.staff_id}</div>
                    {a.staff?.specialty && <div className="muted" style={{ fontSize: '0.78rem' }}>{translateDynamic(a.staff.specialty, lang)}</div>}
                  </div>
                  <span className="badge">{translateRole(a.role || 'nurse', lang)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="alo-cf-card">
            <div className="alo-cf-card-head">
              <h2>{t('internalTimeline')}</h2>
              <span className="alo-cf-meta-pill">{(c.timeline || []).length}</span>
            </div>
            <Timeline events={c.timeline} internal />
          </section>
        </div>
      </div>
    </div>
  );
}