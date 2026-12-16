// US-INT-001..005 — Specialist / International Consultant Magic-Link Review Portal.
// DEC-016: age/gender only (de-identified). DEC-056: 4-Box Opinion, Decision Chips, Clarifications & 24h Post-Submit Access.
import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { api, errMsg, fmtDate } from '../lib/api';
import { useI18n, translateStatus, translatePurpose, translateDocCategory, translateDynamic, dirArrow } from '../lib/i18n';
import { Msg, Field, DocPreview } from '../components/ui';

const AGREEMENT_OPTIONS = ['agrees_with_preliminary', 'modifies_preliminary', 'disagrees'];
const PATH_OPTIONS = ['medical_therapy', 'interventional', 'surgical', 'further_investigation'];
const URGENCY_OPTIONS = ['routine', 'urgent', 'emergent'];

export default function Review() {
  const { token } = useParams();
  const { t, toggle, lang } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // 4-Box Opinion Schema
  const [clinicalFindings, setClinicalFindings] = useState('');
  const [diagnosticAssessment, setDiagnosticAssessment] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [followUpGuidance, setFollowUpGuidance] = useState('');

  // Decision Chips
  const [chips, setChips] = useState({
    agreement: 'agrees_with_preliminary',
    path: 'medical_therapy',
    urgency: 'routine'
  });

  const [questionAnswers, setQuestionAnswers] = useState([]);
  const [infoRequests, setInfoRequests] = useState([]);

  const [state, setState] = useState({ err: '', ok: '' });
  const [done, setDone] = useState(false);
  const [infoMsg, setInfoMsg] = useState('');
  const [showInfo, setShowInfo] = useState(false);
  const [infoBusy, setInfoBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const hydratePayload = useCallback((d, preserveDraftInputs = false) => {
    setData(d);
    setInfoRequests(Array.isArray(d.info_requests) ? d.info_requests : []);
    if (d.submitted) setDone(true);

    if (preserveDraftInputs && !d.submitted) return;

    if (d.clinical_findings) setClinicalFindings(d.clinical_findings);
    else if (d.draft?.findings) setClinicalFindings(d.draft.findings);

    if (d.diagnostic_assessment) setDiagnosticAssessment(d.diagnostic_assessment);
    else if (d.draft?.diagnostic_assessment) setDiagnosticAssessment(d.draft.diagnostic_assessment);

    if (d.recommendations) setRecommendations(d.recommendations);
    else if (d.draft?.recommendation) setRecommendations(d.draft.recommendation);

    if (d.follow_up_guidance) setFollowUpGuidance(d.follow_up_guidance);
    else if (d.draft?.follow_up_guidance) setFollowUpGuidance(d.draft.follow_up_guidance);

    const chipSrc = (d.decision_chips && Object.keys(d.decision_chips).length)
      ? d.decision_chips
      : (d.draft?.decision_chips || {});
    if (Object.keys(chipSrc).length) {
      setChips({
        agreement: chipSrc.agreement || 'agrees_with_preliminary',
        path: chipSrc.path || 'medical_therapy',
        urgency: chipSrc.urgency || 'routine'
      });
    }

    const qCount = Array.isArray(d.nurse_questions) ? d.nurse_questions.length : 0;
    const savedAnswers = Array.isArray(chipSrc.question_answers) ? chipSrc.question_answers : [];
    setQuestionAnswers(Array.from({ length: qCount }, (_, idx) => savedAnswers[idx] || ''));
  }, []);

  const loadReview = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    try {
      const r = await api.get(`/review/${token}`);
      hydratePayload(r.data, silent);
    } catch (e) {
      if (!silent) {
        setError(e.response?.status === 429 ? 'ratelimited' : (e.response?.data?.error || 'invalid'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token, hydratePayload]);

  useEffect(() => {
    loadReview({ silent: false });
  }, [loadReview]);

  const saveDraft = async () => {
    setState({ err: '', ok: '' });
    try {
      await api.post(`/review/${token}/draft`, {
        clinical_findings: clinicalFindings,
        diagnostic_assessment: diagnosticAssessment,
        recommendations,
        follow_up_guidance: followUpGuidance,
        decision_chips: { ...chips, question_answers: questionAnswers }
      });
      setState({ ok: t('draftSaved'), err: '' });
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };

  const submit = async () => {
    setState({ err: '', ok: '' });
    const hasMinText = clinicalFindings.trim().length >= 50 && recommendations.trim().length >= 50;

    if (!hasMinText) {
      return setState({ err: t('clinicalMin50Err'), ok: '' });
    }

    const reqCount = data?.nurse_questions?.length || 0;
    if (reqCount > 0) {
      const missing = data.nurse_questions.some((_, idx) => !String(questionAnswers[idx] || '').trim());
      if (missing) {
        return setState({ err: t('answerAllQuestionsErr', { count: reqCount }), ok: '' });
      }
    }

    if (!window.confirm(t('confirmSubmit'))) return;
    setBusy(true);

    try {
      const res = await api.post(`/review/${token}/submit`, {
        clinical_findings: clinicalFindings.trim(),
        diagnostic_assessment: diagnosticAssessment.trim(),
        recommendations: recommendations.trim(),
        follow_up_guidance: followUpGuidance.trim(),
        decision_chips: chips,
        question_answers: questionAnswers
      });
      setDone(true);
      setShowInfo(false);
      setData(prev => prev ? {
        ...prev,
        submitted: true,
        submitted_at: res.data?.submitted_at || new Date().toISOString(),
        expires_at: res.data?.expires_at || prev.expires_at,
        decision_chips: { ...chips, question_answers: questionAnswers },
        clinical_findings: clinicalFindings.trim(),
        diagnostic_assessment: diagnosticAssessment.trim(),
        recommendations: recommendations.trim(),
        follow_up_guidance: followUpGuidance.trim()
      } : prev);
      setState({ ok: t('thankYou'), err: '' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const requestInfo = async () => {
    if (!infoMsg.trim()) return;
    setState({ err: '', ok: '' });
    setInfoBusy(true);
    try {
      const res = await api.post(`/review/${token}/request-info`, { message: infoMsg.trim() });
      if (Array.isArray(res.data?.info_requests)) {
        setInfoRequests(res.data.info_requests);
      }
      setState({ ok: t('infoRequestSentMsg'), err: '' });
      setShowInfo(false);
      setInfoMsg('');
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    } finally {
      setInfoBusy(false);
    }
  };

  const pendingInfoCount = infoRequests.filter(x => x.status === 'pending').length;

  const topbar = (
    <header className="alo-review-topbar">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 38, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">{t('specialistReviewBadge')}</span>
        {data?.specialist_name && (
          <span className="muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>
            Dr. {data.specialist_name}
          </span>
        )}
      </div>
      <div className="row" style={{ gap: 8 }}>
        {data && (
          <button type="button" className="btn" onClick={() => loadReview({ silent: true })} disabled={refreshing}>
            {refreshing ? t('loading') : t('refreshUpdatesBtn')}
          </button>
        )}
        <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
      </div>
    </header>
  );

  if (loading) {
    return (
      <div className="alo-brand-portal alo-review-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <div className="alo-review-wrap">{topbar}<div className="alo-review-card"><p style={{ margin: 0 }}>{t('loading')}</p></div></div>
      </div>
    );
  }

  if (error) {
    const msg = error === 'expired' ? t('linkExpired') : error === 'revoked' ? t('linkRevoked') : error === 'ratelimited' ? t('tooManyAttempts') : t('linkInvalid');
    return (
      <div className="alo-brand-portal alo-review-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <div className="alo-review-wrap">
          {topbar}
          <section className="alo-review-card" style={{ borderTop: '4px solid #dc2626' }}>
            <h2 style={{ marginTop: 0, color: '#991b1b' }}>{t('reviewUnavailableTitle')}</h2>
            <p style={{ margin: '6px 0 0', color: '#475569' }}>{msg}</p>
          </section>
        </div>
      </div>
    );
  }

  const genderText = data.patient_gender === 'FEMALE' ? t('female') : data.patient_gender === 'MALE' ? t('male') : '—';
  const ageText = data.patient_age !== null && data.patient_age !== undefined
    ? `${data.patient_age} ${lang === 'ar' ? 'سنة' : 'yrs'}`
    : '—';

  const statusPillClass = done
    ? 'is-submitted'
    : pendingInfoCount > 0
      ? 'is-info'
      : 'is-pending';
  const statusPillText = done
    ? t('reviewSubmittedBadge')
    : pendingInfoCount > 0
      ? t('reviewInfoRequestedBadge')
      : t('reviewOpenBadge');

  const findingsLen = clinicalFindings.trim().length;
  const recsLen = recommendations.trim().length;

  return (
    <div className="alo-brand-portal alo-review-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="alo-review-wrap">
        {topbar}

        {/* Submitted 24h Read-Only Receipt Banner */}
        {done && (
          <section className="alo-review-card" style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', borderTop: '4px solid #059669' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <strong style={{ color: '#065f46', fontSize: '1.02rem', display: 'block', marginBottom: 4 }}>
                  ✓ {t('thankYou')}
                </strong>
                <span style={{ color: '#047857', fontSize: '0.88rem' }}>
                  {t('postSubmitAccessNote', { date: fmtDate(data.expires_at) })}
                </span>
              </div>
              {data.submitted_at && (
                <span className="alo-review-status-pill is-submitted">
                  {t('submitted')}: {fmtDate(data.submitted_at)}
                </span>
              )}
            </div>
          </section>
        )}

        {/* Case Overview Hero Card */}
        <section className="alo-review-hero">
          <div className="alo-review-hero-top">
            <div>
              <h1 className="alo-review-case-title">
                <span dir="ltr">{data.case_number}</span>
                {data.round_number > 1 && <span className="badge">{t('round')} {data.round_number}</span>}
                <span className={`alo-review-status-pill ${statusPillClass}`}>{statusPillText}</span>
              </h1>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: '0.86rem' }}>
                {t('deidentifiedReviewNote')}
              </p>
            </div>
            {!done && (
              <button
                type="button"
                className="btn"
                style={{ borderColor: '#f59e0b', background: showInfo ? '#fef3c7' : '#fffbeb', color: '#92400e', fontWeight: 600 }}
                onClick={() => {
                  setShowInfo(prev => !prev);
                  if (!showInfo) {
                    setTimeout(() => document.getElementById('alo-request-info-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                  }
                }}
              >
                {t('requestInfo')}
              </button>
            )}
          </div>

          <div className="alo-review-meta-grid">
            <div className="alo-review-meta-cell">
              <div className="alo-review-meta-label">{t('specialty')}</div>
              <div className="alo-review-meta-value">{data.specialty ? translateDynamic(data.specialty, lang) : '—'}</div>
            </div>
            <div className="alo-review-meta-cell">
              <div className="alo-review-meta-label">{t('purpose')}</div>
              <div className="alo-review-meta-value">{data.purpose ? translatePurpose(data.purpose, lang) : '—'}</div>
            </div>
            <div className="alo-review-meta-cell">
              <div className="alo-review-meta-label">{t('patientProfileLabel')}</div>
              <div className="alo-review-meta-value">{ageText} · {genderText}</div>
            </div>
            <div className="alo-review-meta-cell">
              <div className="alo-review-meta-label">{done ? t('linkAccessibleUntil') : t('expires')}</div>
              <div className="alo-review-meta-value" dir="ltr">{fmtDate(data.expires_at)}</div>
            </div>
          </div>

          {/* Dedicated Request More Information Drawer */}
          {!done && showInfo && (
            <div id="alo-request-info-panel" className="alo-review-info-drawer">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong style={{ color: '#92400e', fontSize: '0.95rem' }}>{t('requestInfoTitle')}</strong>
                <button type="button" className="btn" style={{ padding: '2px 10px', fontSize: '0.8rem' }} onClick={() => setShowInfo(false)}>
                  ×
                </button>
              </div>
              <p className="muted" style={{ margin: '0 0 8px', fontSize: '0.84rem', color: '#78350f' }}>
                {t('requestInfoHelper')}
              </p>
              <textarea
                value={infoMsg}
                onChange={e => setInfoMsg(e.target.value)}
                placeholder={t('requestInfoPlaceholder')}
                style={{ minHeight: 82 }}
              />
              <div className="row" style={{ marginTop: 10, justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowInfo(false)}>{t('cancel')}</button>
                <button
                  type="button"
                  disabled={!infoMsg.trim() || infoBusy}
                  style={{ background: '#d97706', borderColor: '#d97706', color: '#fff', fontWeight: 600 }}
                  onClick={requestInfo}
                >
                  {infoBusy ? t('loading') : t('sendInfoRequestBtn')}
                </button>
              </div>
            </div>
          )}
        </section>

        <Msg err={state.err} ok={state.ok} />

        {/* Clarifications & Nurse Responses Thread */}
        {infoRequests.length > 0 && (
          <section className="alo-review-card" style={{ borderInlineStart: '4px solid #f59e0b' }}>
            <div className="alo-review-card-head">
              <h2>{t('infoRequestsThreadTitle')} ({infoRequests.length})</h2>
              <span className={`alo-review-status-pill ${pendingInfoCount > 0 ? 'is-info' : 'is-submitted'}`}>
                {pendingInfoCount > 0
                  ? t('awaitingNurseResponseCount', { count: pendingInfoCount })
                  : t('allInfoRequestsAnswered')}
              </span>
            </div>
            {infoRequests.map((reqItem, idx) => (
              <div key={reqItem.id || idx} className="alo-review-thread-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                  <strong style={{ fontSize: '0.86rem', color: '#062B62' }}>
                    {t('consultantRequestLabel')} #{idx + 1}
                  </strong>
                  <span className="muted" style={{ fontSize: '0.78rem' }}>
                    {fmtDate(reqItem.requested_at)} ·{' '}
                    <strong style={{ color: reqItem.status === 'answered' ? '#047857' : '#b45309' }}>
                      {reqItem.status === 'answered' ? t('answeredLabel') : t('pendingReplyLabel')}
                    </strong>
                  </span>
                </div>
                <p style={{ margin: '4px 0 0', color: '#1e293b', whiteSpace: 'pre-wrap' }}>{reqItem.message}</p>
                {reqItem.response_note && (
                  <div className="alo-review-reply-box">
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: 3 }}>
                      {t('nurseResponseLabel')} ({reqItem.responded_by || 'ALO Nurse'} · {fmtDate(reqItem.responded_at)})
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.9rem' }}>{reqItem.response_note}</div>
                  </div>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Live Tripartite Video Room Session Card */}
        {data.consultation?.meet_url && (
          <section className="alo-review-card" style={{ background: '#f0fdf4', borderColor: '#86efac' }}>
            <div className="alo-review-card-head" style={{ borderBottomColor: '#bbf7d0' }}>
              <span className="alo-review-status-pill is-submitted">{t('liveTripartiteBadge')}</span>
              <span style={{ fontSize: '0.88rem', color: '#166534', fontWeight: 600 }}>
                {t('scheduledLabel')} {fmtDate(data.consultation.scheduled_at)}
              </span>
            </div>
            <h3 style={{ margin: '0 0 6px', color: '#14532d', fontSize: '1.08rem' }}>
              {t('tripartiteSessionTitle')}
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: '0.9rem', color: '#166534' }}>
              <strong>{t('anchoringPhysician')}</strong> {data.consultation.saudi_doctor_name} ({translateDynamic(data.consultation.saudi_doctor_specialty, lang)})<br />
              {t('tripartiteInviteDesc')}
            </p>
            <div className="row" style={{ gap: 10 }}>
              <a
                href={data.consultation.meet_url}
                target="_blank"
                rel="noreferrer"
                className="btn-primary"
                style={{ background: '#15803d', borderColor: '#15803d', color: '#fff', textDecoration: 'none', padding: '10px 20px', borderRadius: 8, fontWeight: 700 }}
              >
                {t('joinLiveMeetNow')} {dirArrow('next', lang)}
              </a>
              <span className="muted" style={{ fontSize: '0.84rem' }}>
                {t('linkLabel')} <span dir="ltr">{data.consultation.meet_url}</span>
              </span>
            </div>
          </section>
        )}

        {/* Clinical Case Summary (English Brief prepared by ALO Nurse) */}
        <section className="alo-review-card">
          <div className="alo-review-card-head">
            <h2>{t('reason')} ({t('englishClinicalBrief')})</h2>
          </div>
          <p style={{ margin: 0, fontSize: '0.98rem', color: '#0f172a', lineHeight: 1.55 }} dir="ltr">
            {data.translated_reason_en || data.reason || '—'}
          </p>
          {data.translated_history_en && (
            <div style={{ marginTop: 12, background: '#f8fafc', padding: 12, borderRadius: 10, border: '1px solid #e2e8f0' }} dir="ltr">
              <div className="alo-review-fact-label">{t('clinicalHistoryEn')}</div>
              <div className="alo-review-fact-value" style={{ whiteSpace: 'pre-wrap' }}>{data.translated_history_en}</div>
            </div>
          )}
          {data.request_note && (
            <div style={{ marginTop: 12, background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: 12 }} dir="ltr">
              <div className="alo-review-fact-label" style={{ color: '#1e40af' }}>{t('nurseDispatchNote')}</div>
              <div className="alo-review-fact-value" style={{ color: '#1e3a8a' }}>{data.request_note}</div>
            </div>
          )}
          {data.history && Object.keys(data.history).length > 0 && (
            <div className="alo-review-facts-grid">
              <div className="alo-review-fact-box">
                <div className="alo-review-fact-label">{t('symptoms')}</div>
                <div className="alo-review-fact-value">{data.history.symptoms || '—'}</div>
              </div>
              <div className="alo-review-fact-box">
                <div className="alo-review-fact-label">{t('diagnosis')}</div>
                <div className="alo-review-fact-value">{data.history.diagnosis || '—'}</div>
              </div>
              <div className="alo-review-fact-box">
                <div className="alo-review-fact-label">{t('medications')}</div>
                <div className="alo-review-fact-value">{data.history.medications || '—'}</div>
              </div>
              <div className="alo-review-fact-box">
                <div className="alo-review-fact-label">{t('allergies')}</div>
                <div className="alo-review-fact-value">{data.history.allergies || '—'}</div>
              </div>
            </div>
          )}
        </section>

        {/* Multi-Round Then vs Now Diffing Viewer */}
        {data.previous_rounds && data.previous_rounds.length > 0 && (
          <section className="alo-review-card">
            <div className="alo-review-card-head">
              <h2>{t('thenVsNow')} ({t('previousRoundsCount', { count: data.previous_rounds.length })})</h2>
            </div>
            {data.previous_rounds.map(pr => (
              <details key={pr.id} style={{ margin: '8px 0', borderRadius: 10, borderColor: '#cbd5e1' }}>
                <summary>
                  {t('round')} {pr.round_number} ({translateStatus(pr.request_type, lang)}) — {t('byLabel')} {pr.specialist_name} ({fmtDate(pr.submitted_at)})
                </summary>
                <div className="inner">
                  <p><strong>{t('decisionLabel')}</strong> {translateStatus(pr.decision_chips?.agreement, lang)} · {translateStatus(pr.decision_chips?.path, lang)} · {translateStatus(pr.decision_chips?.urgency, lang)}</p>
                  <p><strong>{t('findings')}:</strong> {pr.clinical_findings}</p>
                  <p><strong>{t('recommendations')}:</strong> {pr.recommendations}</p>
                  {pr.follow_up_guidance && <p><strong>{t('followUpGuidance')}:</strong> {pr.follow_up_guidance}</p>}
                </div>
              </details>
            ))}
          </section>
        )}

        {/* De-Identified Documents */}
        <section className="alo-review-card">
          <div className="alo-review-card-head">
            <h2>{t('documents')} ({data.documents.length})</h2>
          </div>
          {!data.documents.length && <p className="muted" style={{ margin: 0 }}>{t('noItems')}</p>}
          {data.documents.map(d => (
            <div key={d.id} style={{ marginBottom: 12, padding: 12, border: '1px solid #e2e8f0', borderRadius: 10, background: '#f8fafc' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                <strong style={{ color: '#0f172a' }}>{d.file_name}</strong>
                <span className="badge" style={{ fontSize: '0.76rem' }}>{translateDocCategory(d.category, lang)}</span>
              </div>
              <DocPreview url={`/api/v1/review/${token}/documents/${d.id}`} doc={d} />
            </div>
          ))}
        </section>

        {/* Specialist Opinion Desk (Interactive when pending; Clean Read-Only Summary when submitted) */}
        <section className="alo-review-card">
          <div className="alo-review-card-head">
            <h2>{done ? t('submittedOpinionSummaryTitle') : t('submitOpinion')}</h2>
            {data.draft && !done && <span className="alo-review-status-pill is-pending">{t('draftLabel')}</span>}
          </div>

          {/* 1. Decision Chips */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, marginBottom: 16 }}>
            <strong style={{ display: 'block', marginBottom: 12, color: '#062B62' }}>1. {t('decisionChips')}</strong>

            <div className="alo-review-chip-group">
              <span className="alo-review-chip-label">{t('clinicalAgreementLabel')}</span>
              <div className="alo-review-chips-row">
                {AGREEMENT_OPTIONS.map(opt => (
                  <button
                    key={opt}
                    type="button"
                    disabled={done}
                    className={`alo-chip-btn ${chips.agreement === opt ? 'is-active' : ''}`}
                    onClick={() => setChips({ ...chips, agreement: opt })}
                  >
                    {translateStatus(opt, lang)}
                  </button>
                ))}
              </div>
            </div>

            <div className="alo-review-chip-group">
              <span className="alo-review-chip-label">{t('suggestedPathLabel')}</span>
              <div className="alo-review-chips-row">
                {PATH_OPTIONS.map(opt => (
                  <button
                    key={opt}
                    type="button"
                    disabled={done}
                    className={`alo-chip-btn ${chips.path === opt ? 'is-active' : ''}`}
                    onClick={() => setChips({ ...chips, path: opt })}
                  >
                    {translateStatus(opt, lang)}
                  </button>
                ))}
              </div>
            </div>

            <div className="alo-review-chip-group">
              <span className="alo-review-chip-label">{t('urgencyLevelLabel')}</span>
              <div className="alo-review-chips-row">
                {URGENCY_OPTIONS.map(opt => (
                  <button
                    key={opt}
                    type="button"
                    disabled={done}
                    className={`alo-chip-btn is-urgency-${opt} ${chips.urgency === opt ? 'is-active' : ''}`}
                    onClick={() => setChips({ ...chips, urgency: opt })}
                  >
                    {translateStatus(opt, lang)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {done ? (
            <div>
              <div className="alo-review-fact-box" style={{ marginBottom: 12 }}>
                <div className="alo-review-fact-label">2. {t('clinicalFindings')}</div>
                <div className="alo-review-fact-value" style={{ whiteSpace: 'pre-wrap' }}>{clinicalFindings || '—'}</div>
              </div>
              {diagnosticAssessment && (
                <div className="alo-review-fact-box" style={{ marginBottom: 12 }}>
                  <div className="alo-review-fact-label">3. {t('diagnosticAssessment')}</div>
                  <div className="alo-review-fact-value" style={{ whiteSpace: 'pre-wrap' }}>{diagnosticAssessment}</div>
                </div>
              )}
              <div className="alo-review-fact-box" style={{ marginBottom: 12 }}>
                <div className="alo-review-fact-label">4. {t('recommendations')}</div>
                <div className="alo-review-fact-value" style={{ whiteSpace: 'pre-wrap' }}>{recommendations || '—'}</div>
              </div>
              {followUpGuidance && (
                <div className="alo-review-fact-box" style={{ marginBottom: 12 }}>
                  <div className="alo-review-fact-label">5. {t('followUpGuidance')}</div>
                  <div className="alo-review-fact-value" style={{ whiteSpace: 'pre-wrap' }}>{followUpGuidance}</div>
                </div>
              )}
              {Array.isArray(data.nurse_questions) && data.nurse_questions.length > 0 && (
                <div style={{ marginTop: 14, border: '1px solid #bae6fd', borderRadius: 12, padding: 14, background: '#f0f9ff' }}>
                  <h3 style={{ margin: '0 0 10px', color: '#0369a1' }}>{t('compulsoryQuestionsHeader')}</h3>
                  {data.nurse_questions.map((qText, idx) => (
                    <div key={idx} style={{ background: '#fff', border: '1px solid #e0f2fe', borderRadius: 8, padding: 10, marginBottom: 8 }}>
                      <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0c4a6e', marginBottom: 4 }}>
                        {t('questionLabel')} {idx + 1}: {qText}
                      </div>
                      <div style={{ color: '#0f172a', whiteSpace: 'pre-wrap' }}>{questionAnswers[idx] || '—'}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div>
              {/* 2. 4-Box Opinion Schema */}
              <Field label={`2. ${t('clinicalFindings')} (${t('min50CharsHint')})`}>
                <textarea
                  value={clinicalFindings}
                  onChange={e => setClinicalFindings(e.target.value)}
                  placeholder={t('findingsPlaceholder')}
                />
              </Field>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4, marginBottom: 8 }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: findingsLen >= 50 ? '#059669' : '#64748b' }}>
                  {findingsLen}/50 {findingsLen >= 50 ? '✓' : ''}
                </span>
              </div>

              <Field label={`3. ${t('diagnosticAssessment')}`}>
                <textarea
                  value={diagnosticAssessment}
                  onChange={e => setDiagnosticAssessment(e.target.value)}
                  placeholder={t('diagnosticPlaceholder')}
                  style={{ minHeight: 74 }}
                />
              </Field>

              <Field label={`4. ${t('recommendations')} (${t('min50CharsHint')})`}>
                <textarea
                  value={recommendations}
                  onChange={e => setRecommendations(e.target.value)}
                  placeholder={t('recommendationsPlaceholder')}
                />
              </Field>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4, marginBottom: 8 }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: recsLen >= 50 ? '#059669' : '#64748b' }}>
                  {recsLen}/50 {recsLen >= 50 ? '✓' : ''}
                </span>
              </div>

              <Field label={`5. ${t('followUpGuidance')}`}>
                <textarea
                  value={followUpGuidance}
                  onChange={e => setFollowUpGuidance(e.target.value)}
                  placeholder={t('followUpPlaceholder')}
                  style={{ minHeight: 74 }}
                />
              </Field>

              {/* Clinical Questions from ALO Nurse */}
              {Array.isArray(data.nurse_questions) && data.nurse_questions.length > 0 && (
                <div style={{ margin: '18px 0 8px', border: '1px solid #7dd3fc', borderRadius: 12, padding: 16, background: '#f0f9ff' }}>
                  <h3 style={{ margin: '0 0 6px', color: '#0369a1' }}>{t('compulsoryQuestionsHeader')}</h3>
                  <p className="muted" style={{ margin: '0 0 12px', fontSize: '0.86rem' }}>
                    {t('compulsoryQuestionsSub', { count: data.nurse_questions.length })}
                  </p>
                  {data.nurse_questions.map((qText, idx) => (
                    <div key={idx} style={{ background: '#ffffff', border: '1px solid #bae6fd', borderRadius: 10, padding: 12, marginBottom: 10 }}>
                      <Field label={`${t('questionLabel')} ${idx + 1}: ${qText} *`}>
                        <textarea
                          value={questionAnswers[idx] || ''}
                          onChange={e => {
                            const next = [...questionAnswers];
                            next[idx] = e.target.value;
                            setQuestionAnswers(next);
                          }}
                          placeholder={t('enterClinicalAnswerPlaceholder', { n: idx + 1 })}
                          style={{ minHeight: 70 }}
                        />
                      </Field>
                    </div>
                  ))}
                </div>
              )}

              {/* Bottom Actions Bar */}
              <div className="alo-review-actions">
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn" onClick={saveDraft}>{t('saveDraft')}</button>
                  <button
                    type="button"
                    className="btn"
                    style={{ borderColor: '#f59e0b', background: '#fffbeb', color: '#92400e', fontWeight: 600 }}
                    onClick={() => setShowInfo(prev => !prev)}
                  >
                    {t('requestInfo')}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={submit}
                  disabled={busy}
                  style={{ padding: '10px 22px', fontWeight: 700, fontSize: '0.96rem' }}
                >
                  {busy ? t('loading') : t('submitOpinion')}
                </button>
              </div>
              {pendingInfoCount > 0 && (
                <p className="muted" style={{ margin: '8px 0 0', fontSize: '0.82rem' }}>
                  {t('submitEarlyHint')}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
