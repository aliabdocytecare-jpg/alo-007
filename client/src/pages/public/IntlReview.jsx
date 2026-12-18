// DEC-056: International Specialist Second Opinion Review (/review/intl/:token)
// Privacy-minimized: Age/Gender + Clinical Question + Scans (zero patient phone or names)
import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useI18n, translateStatus, translateDocCategory, translateDynamic } from '../../lib/i18n';
import { Msg, Field, DocPreview } from '../../components/ui';

export default function IntlReview() {
  const { token } = useParams();
  const { t, toggle, lang } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [opinionText, setOpinionText] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [chips, setChips] = useState({
    agreement: 'agrees_with_preliminary',
    path: 'medical_therapy',
    urgency: 'routine'
  });
  const [state, setState] = useState({ err: '', ok: '' });
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/review/intl/${token}`)
      .then(r => {
        setData(r.data);
        if (r.data.opinion_text) setOpinionText(r.data.opinion_text);
        if (r.data.recommendations) setRecommendations(r.data.recommendations);
        if (r.data.decision_chips && Object.keys(r.data.decision_chips).length) {
          setChips(r.data.decision_chips);
        }
        if (r.data.submitted) setDone(true);
      })
      .catch(e => setError(e.response?.status === 429 ? 'ratelimited' : (e.response?.data?.error || 'invalid')))
      .finally(() => setLoading(false));
  }, [token]);

  const submitOpinion = async () => {
    setState({ err: '', ok: '' });
    if (opinionText.trim().length < 30 || recommendations.trim().length < 30) {
      return setState({ err: t('opinionMin30Err'), ok: '' });
    }
    if (!window.confirm(t('confirmSubmitSecondOpinion'))) return;

    setBusy(true);
    try {
      await api.post(`/review/intl/${token}/submit`, {
        opinion_text: opinionText.trim(),
        recommendations: recommendations.trim(),
        decision_chips: chips
      });
      setDone(true);
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <div className="alo-public-header">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 40, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">{t('intlSpecialistPortalBadge')}</span>
      </div>
      <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
    </div>
  );

  if (loading) return <div className="wrap" style={{ maxWidth: 800 }}>{header}<p>{t('loading')}</p></div>;

  if (error) {
    const msg = error === 'expired' ? t('linkExpired') : error === 'revoked' ? t('linkRevoked') : error === 'ratelimited' ? t('tooManyAttempts') : t('linkInvalid');
    return <div className="wrap" style={{ maxWidth: 800 }}>{header}<section className="box"><p>{msg}</p></section></div>;
  }

  if (done) {
    return (
      <div className="wrap" style={{ maxWidth: 820 }}>
        {header}
        <section className="alo-confirm-card" style={{ textAlign: 'center', padding: 32 }}>
          <h2 style={{ margin: '0 0 8px', border: 'none' }}>✓ {t('thankYou')}</h2>
          <p className="muted" style={{ margin: 0 }}>{t('secondOpinionSubmittedDesc')}</p>
        </section>
      </div>
    );
  }

  return (
    <div className="wrap" style={{ maxWidth: 820 }}>
      {header}
      <div className="alo-page-head" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}><span dir="ltr">{data.case_number}</span> · {t('secondOpinionConsultation')}</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {t('hospitalCol')}: <strong>{data.hospital_name}</strong> ({translateDynamic(data.hospital_city, lang)}) · {t('specialty')}: <strong>{translateDynamic(data.specialty, lang)}</strong> · {t('slaDueCol')}: <span dir="ltr">{fmtDate(data.due_at || data.expires_at)}</span>
      </p>

      {/* Privacy-Minimization Banner */}
      <div className="alo-info-banner is-info" style={{ margin: '8px 0 16px' }}>
        {t('patientProfileAnonymized', {
          age: data.patient_age ? `${data.patient_age} ${t('yrsLabel')}` : t('adultLabel'),
          gender: data.patient_gender === 'MALE' ? t('male') : data.patient_gender === 'FEMALE' ? t('female') : '—'
        })}
      </div>

      <section className="box">
        <h2>{t('consultationClinicalQuestion')}</h2>
        <p style={{ fontSize: 16, lineHeight: 1.6 }}>{data.clinical_question}</p>
      </section>

      <section className="box">
        <h2>{t('attachedDocsScans')} [{data.documents?.length || 0}]</h2>
        {!data.documents?.length && <p className="muted">{t('noItems')}</p>}
        {data.documents?.map(d => (
          <div key={d.id} style={{ marginBottom: 14, border: '1px solid #D9E3EF', borderRadius: 10, padding: 12, background: '#F4F8FC' }}>
            <p style={{ marginTop: 0 }}><strong>{d.file_name}</strong> <span className="muted">({translateDocCategory(d.category, lang)})</span></p>
            <DocPreview url={`/api/v1/review/intl/${token}/documents/${d.id}`} doc={d} />
          </div>
        ))}
      </section>

      <section className="box">
        <h2>{t('specialistOpinionCareRec')}</h2>
        <Msg err={state.err} ok={state.ok} />

        <div style={{ margin: '16px 0' }}>
          <label><strong>1. {t('decisionChips')}</strong></label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginTop: 8 }}>
            <div>
              <span className="muted" style={{ display: 'block', fontSize: 12 }}>{t('clinicalAgreementLabel')}</span>
              <select value={chips.agreement} onChange={e => setChips({ ...chips, agreement: e.target.value })}>
                <option value="agrees_with_preliminary">{translateStatus('agrees_with_preliminary', lang)}</option>
                <option value="modifies_preliminary">{translateStatus('modifies_preliminary', lang)}</option>
                <option value="disagrees">{translateStatus('disagrees', lang)}</option>
              </select>
            </div>
            <div>
              <span className="muted" style={{ display: 'block', fontSize: 12 }}>{t('suggestedPathLabel')}</span>
              <select value={chips.path} onChange={e => setChips({ ...chips, path: e.target.value })}>
                <option value="medical_therapy">{translateStatus('medical_therapy', lang)}</option>
                <option value="interventional">{translateStatus('interventional', lang)}</option>
                <option value="surgical">{translateStatus('surgical', lang)}</option>
                <option value="further_investigation">{translateStatus('further_investigation', lang)}</option>
              </select>
            </div>
            <div>
              <span className="muted" style={{ display: 'block', fontSize: 12 }}>{t('urgencyLevelLabel')}</span>
              <select value={chips.urgency} onChange={e => setChips({ ...chips, urgency: e.target.value })}>
                <option value="routine">{translateStatus('routine', lang)}</option>
                <option value="urgent">{translateStatus('urgent', lang)}</option>
                <option value="emergent">{translateStatus('emergent', lang)}</option>
              </select>
            </div>
          </div>
        </div>

        <Field label={t('clinicalOpinionMin30')}>
          <textarea
            value={opinionText}
            onChange={e => setOpinionText(e.target.value)}
            placeholder={t('clinicalOpinionPlaceholder')}
            style={{ minHeight: 110 }}
          />
        </Field>
        <p className="muted">{t('charsCount', { count: opinionText.trim().length })}</p>

        <Field label={t('actionableCareRecMin30')}>
          <textarea
            value={recommendations}
            onChange={e => setRecommendations(e.target.value)}
            placeholder={t('actionableCareRecPlaceholder')}
            style={{ minHeight: 110 }}
          />
        </Field>
        <p className="muted">{t('charsCount', { count: recommendations.trim().length })}</p>

        <div className="row" style={{ marginTop: 16 }}>
          <button onClick={submitOpinion} disabled={busy || opinionText.trim().length < 30 || recommendations.trim().length < 30}>
            {busy ? t('loading') : t('submitSecondOpinionBtn')}
          </button>
        </div>
      </section>
    </div>
  );
}
