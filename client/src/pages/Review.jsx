// US-INT-001..005 — mobile-first specialist review. No login, no app install.
// DEC-016: age/gender only. DEC-056: 4-Box Opinion, Decision Chips, Voice Notes & Then-vs-Now diffing.
import { useEffect, useState, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { api, errMsg, fmtDate } from '../lib/api';
import { useI18n, translateStatus, translatePurpose, translateDocCategory, translateDynamic, dirArrow } from '../lib/i18n';
import { Msg, Field, DocPreview } from '../components/ui';

export default function Review() {
  const { token } = useParams();
  const { t, toggle, lang } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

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

  const [questionAnswers, setQuestionAnswers] = useState(['', '', '']);

  const [state, setState] = useState({ err: '', ok: '' });
  const [done, setDone] = useState(false);
  const [infoMsg, setInfoMsg] = useState('');
  const [showInfo, setShowInfo] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/review/${token}`)
      .then(r => {
        const d = r.data;
        setData(d);
        if (d.clinical_findings) setClinicalFindings(d.clinical_findings);
        else if (d.draft?.findings) setClinicalFindings(d.draft.findings);

        if (d.diagnostic_assessment) setDiagnosticAssessment(d.diagnostic_assessment);
        else if (d.draft?.diagnostic_assessment) setDiagnosticAssessment(d.draft.diagnostic_assessment);

        if (d.recommendations) setRecommendations(d.recommendations);
        else if (d.draft?.recommendation) setRecommendations(d.draft.recommendation);

        if (d.follow_up_guidance) setFollowUpGuidance(d.follow_up_guidance);
        else if (d.draft?.follow_up_guidance) setFollowUpGuidance(d.draft.follow_up_guidance);

        if (d.decision_chips && Object.keys(d.decision_chips).length) {
          setChips(d.decision_chips);
          if (Array.isArray(d.decision_chips.question_answers)) setQuestionAnswers(d.decision_chips.question_answers);
        } else if (d.draft?.decision_chips && Object.keys(d.draft.decision_chips).length) {
          setChips(d.draft.decision_chips);
          if (Array.isArray(d.draft.decision_chips.question_answers)) setQuestionAnswers(d.draft.decision_chips.question_answers);
        }

        if (d.submitted) setDone(true);
      })
      .catch(e => setError(e.response?.status === 429 ? 'ratelimited' : (e.response?.data?.error || 'invalid')))
      .finally(() => setLoading(false));
  }, [token]);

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
      return setState({
        err: t('clinicalMin50Err'),
        ok: ''
      });
    }

    const reqCount = data?.nurse_questions?.length || 0;
    if (reqCount > 0) {
      const missing = data.nurse_questions.some((_, idx) => !String(questionAnswers[idx] || '').trim());
      if (missing) {
        return setState({
          err: t('answerAllQuestionsErr', { count: reqCount }),
          ok: ''
        });
      }
    }

    if (!window.confirm(t('confirmSubmit'))) return;
    setBusy(true);

    try {
      await api.post(`/review/${token}/submit`, {
        clinical_findings: clinicalFindings.trim(),
        diagnostic_assessment: diagnosticAssessment.trim(),
        recommendations: recommendations.trim(),
        follow_up_guidance: followUpGuidance.trim(),
        decision_chips: chips,
        question_answers: questionAnswers
      });
      setDone(true);
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const requestInfo = async () => {
    setState({ err: '', ok: '' });
    try {
      await api.post(`/review/${token}/request-info`, { message: infoMsg });
      setState({ ok: t('infoRequestSentMsg'), err: '' });
      setShowInfo(false);
      setInfoMsg('');
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };

  const header = (
    <div className="alo-public-header">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 40, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">{t('specialistReviewBadge')}</span>
      </div>
      <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
    </div>
  );

  if (loading) return <div className="wrap">{header}<p>{t('loading')}</p></div>;

  if (error) {
    const msg = error === 'expired' ? t('linkExpired') : error === 'revoked' ? t('linkRevoked') : error === 'ratelimited' ? t('tooManyAttempts') : t('linkInvalid');
    return <div className="wrap">{header}<section className="box"><p>{msg}</p></section></div>;
  }

  if (done) return <div className="wrap">{header}<section className="box"><p><strong>{t('thankYou')}</strong></p></section></div>;

  return (
    <div className="wrap">
      {header}
      <h1><span dir="ltr">{data.case_number}</span> {data.round_number > 1 && <span className="badge">{t('round')} {data.round_number}</span>}</h1>
      <p className="muted">
        {t('specialty')}: <strong>{data.specialty ? translateDynamic(data.specialty, lang) : '—'}</strong> · {t('purpose')}: {data.purpose ? translatePurpose(data.purpose, lang) : '—'} · {t('expires')}: {fmtDate(data.expires_at)}
      </p>
      <p>{t('age')}: {data.patient_age ?? '—'} · {t('gender')}: {data.patient_gender === 'FEMALE' ? t('female') : data.patient_gender === 'MALE' ? t('male') : '—'}</p>

      {/* WP2: Live Tripartite Video Room Session Card */}
      {data.consultation?.meet_url && (
        <section className="box" style={{ background: '#f0fdf4', border: '2px solid #16a34a', borderRadius: '8px', padding: '16px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <span className="badge" style={{ background: '#16a34a', color: '#fff', fontSize: '0.85rem', padding: '4px 8px', borderRadius: '4px', fontWeight: 700 }}>
              {t('liveTripartiteBadge')}
            </span>
            <span style={{ fontSize: '0.9rem', color: '#166534', fontWeight: 600 }}>
              {t('scheduledLabel')} {fmtDate(data.consultation.scheduled_at)}
            </span>
          </div>

          <h3 style={{ margin: '8px 0 6px', color: '#14532d', fontSize: '1.15rem' }}>
            {t('tripartiteSessionTitle')}
          </h3>
          <p style={{ margin: '0 0 12px', fontSize: '0.92rem', color: '#166534' }}>
            <strong>{t('anchoringPhysician')}</strong> {data.consultation.saudi_doctor_name} ({translateDynamic(data.consultation.saudi_doctor_specialty, lang)})<br />
            {t('tripartiteInviteDesc')}
          </p>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <a
              href={data.consultation.meet_url}
              target="_blank"
              rel="noreferrer"
              style={{
                background: '#15803d',
                color: '#fff',
                textDecoration: 'none',
                padding: '12px 24px',
                borderRadius: '6px',
                fontSize: '1.05rem',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
              }}
            >
              {t('joinLiveMeetNow')} {dirArrow('next', lang)}
            </a>
            <span className="muted" style={{ fontSize: '0.85rem' }}>
              {t('linkLabel')} <span dir="ltr">{data.consultation.meet_url}</span>
            </span>
          </div>
        </section>
      )}

      {/* Case Details (English Brief prepared by ALO Nurse) */}
      <section className="box">
        <h2>{t('reason')} ({t('englishClinicalBrief')})</h2>
        <p>{data.translated_reason_en || data.reason}</p>
        {data.translated_history_en && (
          <p style={{ background: '#f8fafc', padding: 8, borderRadius: 6, border: '1px solid #e2e8f0' }}>
            <strong>{t('clinicalHistoryEn')}</strong> {data.translated_history_en}
          </p>
        )}
        {data.request_note && (
          <div style={{ background: '#f5f5f5', border: '1px solid #000', padding: 8, margin: '8px 0' }}>
            <strong>{t('nurseDispatchNote')}</strong> {data.request_note}
          </div>
        )}
        {data.history && Object.keys(data.history).length > 0 && (
          <p className="muted">
            {t('symptoms')}: {data.history.symptoms || '—'} · {t('diagnosis')}: {data.history.diagnosis || '—'} · {t('medications')}: {data.history.medications || '—'} · {t('allergies')}: {data.history.allergies || '—'}
          </p>
        )}
      </section>

      {/* Multi-Round Then vs Now Diffing Viewer */}
      {data.previous_rounds && data.previous_rounds.length > 0 && (
        <section className="box">
          <h2>{t('thenVsNow')} ({t('previousRoundsCount', { count: data.previous_rounds.length })})</h2>
          {data.previous_rounds.map(pr => (
            <details key={pr.id} style={{ margin: '8px 0' }}>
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

      {/* Documents */}
      <section className="box">
        <h2>{t('documents')} [{data.documents.length}]</h2>
        {!data.documents.length && <p className="muted">{t('noItems')}</p>}
        {data.documents.map(d => (
          <div key={d.id} style={{ marginBottom: 12 }}>
            <p><strong>{d.file_name}</strong> <span className="muted">({translateDocCategory(d.category, lang)})</span></p>
            <DocPreview url={`/api/v1/review/${token}/documents/${d.id}`} doc={d} />
          </div>
        ))}
      </section>

      {/* Specialist Opinion Desk */}
      <section className="box">
        <h2>{t('submitOpinion')}</h2>
        {data.draft && <p className="muted">[{t('draftLabel')}]</p>}
        <Msg err={state.err} ok={state.ok} />

        {/* 1. Decision Chips */}
        <div style={{ margin: '14px 0', border: '1px solid #000', padding: 12 }}>
          <strong>1. {t('decisionChips')}</strong>
          <div className="grid2" style={{ marginTop: 8, gap: 12 }}>
            <div>
              <label style={{ fontSize: 12 }}>{t('clinicalAgreementLabel')}</label>
              <select value={chips.agreement} onChange={e => setChips({ ...chips, agreement: e.target.value })}>
                <option value="agrees_with_preliminary">{translateStatus('agrees_with_preliminary', lang)}</option>
                <option value="modifies_preliminary">{translateStatus('modifies_preliminary', lang)}</option>
                <option value="disagrees">{translateStatus('disagrees', lang)}</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12 }}>{t('suggestedPathLabel')}</label>
              <select value={chips.path} onChange={e => setChips({ ...chips, path: e.target.value })}>
                <option value="medical_therapy">{translateStatus('medical_therapy', lang)}</option>
                <option value="interventional">{translateStatus('interventional', lang)}</option>
                <option value="surgical">{translateStatus('surgical', lang)}</option>
                <option value="further_investigation">{translateStatus('further_investigation', lang)}</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12 }}>{t('urgencyLevelLabel')}</label>
              <select value={chips.urgency} onChange={e => setChips({ ...chips, urgency: e.target.value })}>
                <option value="routine">{translateStatus('routine', lang)}</option>
                <option value="urgent">{translateStatus('urgent', lang)}</option>
                <option value="emergent">{translateStatus('emergent', lang)}</option>
              </select>
            </div>
          </div>
        </div>

        {/* 2. 4-Box Opinion Schema */}
        <Field label={`2. ${t('clinicalFindings')} (${t('min50CharsHint')})`}>
          <textarea
            value={clinicalFindings}
            onChange={e => setClinicalFindings(e.target.value)}
            placeholder={t('findingsPlaceholder')}
          />
        </Field>
        <p className="muted">{clinicalFindings.trim().length}/50</p>

        <Field label={`3. ${t('diagnosticAssessment')}`}>
          <textarea
            value={diagnosticAssessment}
            onChange={e => setDiagnosticAssessment(e.target.value)}
            placeholder={t('diagnosticPlaceholder')}
            style={{ minHeight: 70 }}
          />
        </Field>

        <Field label={`4. ${t('recommendations')} (${t('min50CharsHint')})`}>
          <textarea
            value={recommendations}
            onChange={e => setRecommendations(e.target.value)}
            placeholder={t('recommendationsPlaceholder')}
          />
        </Field>
        <p className="muted">{recommendations.trim().length}/50</p>

        <Field label={`5. ${t('followUpGuidance')}`}>
          <textarea
            value={followUpGuidance}
            onChange={e => setFollowUpGuidance(e.target.value)}
            placeholder={t('followUpPlaceholder')}
            style={{ minHeight: 70 }}
          />
        </Field>

        {/* Compulsory Clinical Questions from ALO Nurse */}
        {Array.isArray(data.nurse_questions) && data.nurse_questions.length > 0 && (
          <div style={{ margin: '16px 0', border: '2px solid #0284c7', borderRadius: 8, padding: 14, background: '#f0f9ff' }}>
            <h3 style={{ margin: '0 0 8px', color: '#0369a1' }}>{t('compulsoryQuestionsHeader')}</h3>
            <p className="muted" style={{ margin: '0 0 12px', fontSize: '0.88rem' }}>
              {t('compulsoryQuestionsSub', { count: data.nurse_questions.length })}
            </p>
            {data.nurse_questions.map((qText, idx) => (
              <Field key={idx} label={`${t('questionLabel')} ${idx + 1}: ${qText} *`}>
                <textarea
                  value={questionAnswers[idx] || ''}
                  onChange={e => {
                    const next = [...questionAnswers];
                    next[idx] = e.target.value;
                    setQuestionAnswers(next);
                  }}
                  placeholder={t('enterClinicalAnswerPlaceholder', { n: idx + 1 })}
                  style={{ minHeight: 65 }}
                />
              </Field>
            ))}
          </div>
        )}

        {/* Actions */}
        <div className="row" style={{ marginTop: 20 }}>
          <button onClick={saveDraft}>{t('saveDraft')}</button>
          <button onClick={submit} disabled={busy}>{busy ? t('loading') : t('submitOpinion')}</button>
          <button onClick={() => setShowInfo(!showInfo)}>{t('requestInfo')}</button>
        </div>

        {showInfo && (
          <div style={{ marginTop: 12, borderTop: '1px solid #ccc', paddingTop: 8 }}>
            <textarea
              value={infoMsg}
              onChange={e => setInfoMsg(e.target.value)}
              placeholder={t('requestInfoPlaceholder')}
            />
            <button onClick={requestInfo} disabled={!infoMsg.trim()} style={{ marginTop: 6 }}>
              {t('submit')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
