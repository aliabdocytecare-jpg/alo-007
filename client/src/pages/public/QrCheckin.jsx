// Public Patient Direct QR Check-In Form & Submission (/checkin/:qrToken — No Intro, No OTP)
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useI18n, translateDynamic, dirArrow } from '../../lib/i18n';
import {
  resolvePublicHospitalQr,
  submitPublicQrCheckin
} from '../../services/hospitalQrService';
import { Spinner } from '../../components/ui';

const COUNTRY_CODES = [
  { code: '+966', flag: '🇸🇦', en: 'Saudi Arabia (+966)', ar: 'السعودية (+966)' },
  { code: '+971', flag: '🇦🇪', en: 'UAE (+971)', ar: 'الإمارات (+971)' },
  { code: '+965', flag: '🇰🇼', en: 'Kuwait (+965)', ar: 'الكويت (+965)' },
  { code: '+973', flag: '🇧🇭', en: 'Bahrain (+973)', ar: 'البحرين (+973)' },
  { code: '+974', flag: '🇶🇦', en: 'Qatar (+974)', ar: 'قطر (+974)' },
  { code: '+968', flag: '🇴🇲', en: 'Oman (+968)', ar: 'عُمان (+968)' },
  { code: '+20',  flag: '🇪🇬', en: 'Egypt (+20)', ar: 'مصر (+20)' },
  { code: '+91',  flag: '🇮🇳', en: 'India (+91)', ar: 'الهند (+91)' },
  { code: '+44',  flag: '🇬🇧', en: 'United Kingdom (+44)', ar: 'المملكة المتحدة (+44)' },
  { code: '+1',   flag: '🇺🇸', en: 'USA / Canada (+1)', ar: 'أمريكا / كندا (+1)' }
];

function mapQrError(err, t) {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  if (code === 'QR_TOKEN_REGENERATED' || status === 410) {
    return {
      title: t('qrErrRegeneratedTitle'),
      detail: t('qrErrRegeneratedDesc')
    };
  }
  if (code === 'QR_TOKEN_INACTIVE') {
    return {
      title: t('qrErrInactiveTitle'),
      detail: t('qrErrInactiveDesc')
    };
  }
  if (code === 'HOSPITAL_INACTIVE') {
    return {
      title: t('qrErrHospitalInactiveTitle'),
      detail: t('qrErrHospitalInactiveDesc')
    };
  }
  if (code === 'QR_FEATURE_UNAVAILABLE' || status === 503) {
    return {
      title: t('qrFeatureUnavailableTitle'),
      detail: t('qrFeatureUnavailableDesc')
    };
  }
  if (code === 'QR_TOKEN_INVALID' || status === 404 || status === 400) {
    return {
      title: t('qrErrInvalidTitle'),
      detail: t('qrErrInvalidDesc')
    };
  }
  return {
    title: t('qrErrNetworkTitle'),
    detail: t('qrErrNetworkDesc')
  };
}

function mapSubmissionApiError(err, t) {
  const d = err?.response?.data || {};
  const code = d.code;
  if (code === 'INVALID_SAUDI_PHONE') return t('qrOtpErrPhoneSaudi');
  if (code === 'INVALID_PHONE' || code === 'INVALID_COUNTRY_CODE') return t('qrOtpErrPhoneIntl');
  if (code === 'INVALID_FULL_NAME') return t('qrCheckinErrName');
  if (code === 'INVALID_DOB') return t('qrCheckinErrDob');
  if (code === 'INVALID_SPECIALTY') return t('qrCheckinErrSpecialty');
  if (code === 'INVALID_REASON') return t('qrCheckinErrReason');
  if (code === 'DUPLICATE_PENDING_REQUEST') {
    return t('qrCheckinErrDuplicatePending', { ref: d.existing_reference || '—' });
  }
  if (code === 'QR_TOKEN_REGENERATED' || err?.response?.status === 410) return t('qrErrRegeneratedDesc');
  if (code === 'QR_TOKEN_INACTIVE') return t('qrErrInactiveDesc');
  if (code === 'HOSPITAL_INACTIVE') return t('qrErrHospitalInactiveDesc');
  if (code === 'QR_FEATURE_UNAVAILABLE' || err?.response?.status === 503) return t('qrFeatureUnavailableDesc');
  if (code === 'QR_TOKEN_INVALID') return t('qrErrInvalidDesc');
  return d.error || t('qrCheckinErrGeneric');
}

function validateClientPhone(countryCode, rawPhone) {
  const cleaned = String(rawPhone || '').trim().replace(/[\s\-\(\)\.]/g, '');
  if (!cleaned) return 'qrOtpErrPhoneRequired';
  if (cleaned.startsWith('+')) {
    if (cleaned.startsWith('+966') && !/^\+9665\d{8}$/.test(cleaned)) return 'qrOtpErrPhoneSaudi';
    if (!/^\+[1-9]\d{7,14}$/.test(cleaned)) return 'qrOtpErrPhoneIntl';
    return null;
  }
  let digits = cleaned.replace(/\D/g, '');
  if (countryCode === '+966') {
    if (digits.startsWith('966') && digits.length > 9) digits = digits.slice(3);
    if (digits.startsWith('0')) digits = digits.slice(1);
    if (!/^5\d{8}$/.test(digits)) return 'qrOtpErrPhoneSaudi';
    return null;
  }
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 6 || digits.length > 14) return 'qrOtpErrPhoneIntl';
  return null;
}

export default function QrCheckin() {
  const { qrToken } = useParams();
  const { lang, t, toggle } = useI18n();
  const [data, setData] = useState(null);
  const [qrError, setQrError] = useState(null);
  const [loading, setLoading] = useState(true);

  // Direct form flow: 'form' | 'submitted'
  const [step, setStep] = useState('form');
  const [countryCode, setCountryCode] = useState('+966');
  const [phoneInput, setPhoneInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState('');
  const [requestedSpecialty, setRequestedSpecialty] = useState('');
  const [preferredDoctorId, setPreferredDoctorId] = useState('');
  const [reasonForVisit, setReasonForVisit] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitErrorState, setSubmitErrorState] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);

  const errorInfo = qrError ? mapQrError(qrError, t) : null;
  const submitError = submitErrorState
    ? (submitErrorState.kind === 'api' ? mapSubmissionApiError(submitErrorState.err, t) : t(submitErrorState.key))
    : '';

  useEffect(() => {
    let active = true;
    setLoading(true);
    setQrError(null);
    setData(null);
    setStep('form');
    setSubmitErrorState(null);
    setSubmissionResult(null);

    resolvePublicHospitalQr(qrToken)
      .then((res) => {
        if (!active) return;
        setData(res);
        const defaultSpec = res?.hospital?.specialties?.[0] || 'General Practice';
        setRequestedSpecialty(defaultSpec);
        setPreferredDoctorId('');
      })
      .catch((err) => {
        if (!active) return;
        setQrError(err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [qrToken]);

  const handleSubmitCheckin = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (submitBusy) return;
    setSubmitErrorState(null);

    if (fullName.trim().length < 2) {
      setSubmitErrorState({ kind: 'key', key: 'qrCheckinErrName' });
      return;
    }
    const phoneErrKey = validateClientPhone(countryCode, phoneInput);
    if (phoneErrKey) {
      setSubmitErrorState({ kind: 'key', key: phoneErrKey });
      return;
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    if (dob && (dob < '1900-01-01' || dob >= todayStr)) {
      setSubmitErrorState({ kind: 'key', key: 'qrCheckinErrDob' });
      return;
    }
    if (!requestedSpecialty) {
      setSubmitErrorState({ kind: 'key', key: 'qrCheckinErrSpecialty' });
      return;
    }
    if (reasonForVisit.trim().length < 3) {
      setSubmitErrorState({ kind: 'key', key: 'qrCheckinErrReason' });
      return;
    }

    setSubmitBusy(true);
    try {
      const res = await submitPublicQrCheckin({
        qrToken,
        phone: phoneInput,
        countryCode,
        fullName: fullName.trim(),
        dob: dob || null,
        gender: gender || null,
        requestedSpecialty,
        preferredDoctorId: preferredDoctorId || null,
        reasonForVisit: reasonForVisit.trim()
      });
      setSubmissionResult(res);
      setStep('submitted');
    } catch (err) {
      setSubmitErrorState({ kind: 'api', err });
    } finally {
      setSubmitBusy(false);
    }
  };

  const header = (
    <div className="alo-public-header">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 40, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">{t('qrPublicCheckinBadge')}</span>
      </div>
      <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
    </div>
  );

  if (loading) {
    return (
      <div className="wrap" style={{ maxWidth: 680 }}>
        {header}
        <section className="box" style={{ textAlign: 'center', padding: 36 }}>
          <Spinner />
          <p className="muted" style={{ marginTop: 12 }}>{t('qrValidatingMsg')}</p>
        </section>
      </div>
    );
  }

  if (errorInfo || !data?.hospital) {
    const err = errorInfo || { title: t('qrErrInvalidTitle'), detail: t('qrErrInvalidDesc') };
    return (
      <div className="wrap" style={{ maxWidth: 680 }}>
        {header}
        <section className="box" data-testid="qr-error-card" style={{ borderTop: '4px solid #dc2626', padding: 24 }}>
          <h1 style={{ marginTop: 0, color: '#991b1b', fontSize: '1.35rem' }}>{err.title}</h1>
          <p style={{ color: '#475569', lineHeight: 1.6 }}>{err.detail}</p>
          <div style={{ marginTop: 20 }}>
            <Link className="btn" to="/">{dirArrow('back', lang)} {t('home')}</Link>
          </div>
        </section>
      </div>
    );
  }

  const h = data.hospital;
  const accent = h.primary_color || '#037B7E';
  const primaryName = (lang === 'ar' && h.name_ar) ? h.name_ar : h.name;
  const secondaryName = (lang === 'ar' && h.name_ar && h.name !== h.name_ar)
    ? h.name
    : (lang === 'en' && h.name_ar && h.name_ar !== h.name ? h.name_ar : null);
  const specialties = Array.isArray(h.specialties) && h.specialties.length
    ? h.specialties
    : ['General Practice', 'Internal Medicine'];
  const allDoctors = Array.isArray(h.doctors) ? h.doctors : [];
  const filteredDoctors = allDoctors.filter((d) => !requestedSpecialty || d.specialty === requestedSpecialty);
  const doctorOptions = filteredDoctors.length ? filteredDoctors : allDoctors;
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="wrap" style={{ maxWidth: 680 }}>
      {header}

      <section
        className="box"
        data-testid="qr-valid-card"
        style={{ borderTop: `5px solid ${accent}`, padding: '24px 22px' }}
      >
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 14, alignItems: 'center' }}>
            {h.logo_url ? (
              <div style={{ background: '#F4F8FC', border: '1px solid #D9E3EF', borderRadius: 12, padding: 8 }}>
                <img
                  src={h.logo_url}
                  alt={primaryName}
                  data-testid="qr-hospital-logo"
                  style={{ height: 48, width: 'auto', maxWidth: 120, objectFit: 'contain', display: 'block' }}
                />
              </div>
            ) : (
              <div
                style={{
                  width: 56, height: 56, borderRadius: 12,
                  background: accent, color: '#fff',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 700, fontSize: '1.05rem'
                }}
              >
                {h.short_name || '🏥'}
              </div>
            )}

            <div>
              <h1 style={{ margin: 0, fontSize: '1.35rem', color: '#062B62' }} data-testid="qr-hospital-name">
                {primaryName}
              </h1>
              {secondaryName && (
                <div className="muted" style={{ fontSize: '0.95rem', marginTop: 2 }} data-testid="qr-hospital-secondary-name">
                  {secondaryName}
                </div>
              )}
              {(h.city || h.address) && (
                <div className="muted" style={{ fontSize: '0.88rem', marginTop: 4 }} data-testid="qr-hospital-location">
                  📍 {[h.city ? translateDynamic(h.city, lang) : null, h.address].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          </div>

          <div className="row" style={{ gap: 6 }}>
            <span className="badge" style={{ background: '#dcfce7', color: '#166534', border: '1px solid #86efac', fontWeight: 600 }}>
              {t('activeLabel')}
            </span>
            {data.mock_mode && (
              <span className="badge" data-testid="qr-public-mock-badge" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>
                {t('qrPublicMockTag')}
              </span>
            )}
          </div>
        </div>

        {step === 'form' && (
          <form onSubmit={handleSubmitCheckin} data-testid="qr-checkin-form" style={{ marginTop: 20, borderTop: '1px solid #E2E8F0', paddingTop: 18 }}>
            <h2 style={{ margin: '0 0 6px', fontSize: '1.12rem', color: '#062B62' }}>{t('qrCheckinFormTitle')}</h2>
            <p className="muted" style={{ margin: '0 0 14px', lineHeight: 1.5 }}>{t('qrCheckinFormDesc')}</p>

            {submitError && (
              <div
                data-testid="qr-checkin-error"
                role="alert"
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#991b1b',
                  borderRadius: 8,
                  padding: '10px 12px',
                  marginBottom: 14,
                  fontSize: '0.92rem'
                }}
              >
                {submitError}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="qr-full-name" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                  {t('fullName')} *
                </label>
                <input
                  id="qr-full-name"
                  data-testid="qr-patient-name-input"
                  type="text"
                  maxLength={120}
                  value={fullName}
                  onChange={(e) => { setFullName(e.target.value); setSubmitErrorState(null); }}
                  placeholder={t('qrFullNamePlaceholder')}
                  style={{ width: '100%' }}
                />
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ flex: '1 1 170px', minWidth: 0 }}>
                  <label htmlFor="qr-country-code" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrCountryCodeLabel')}
                  </label>
                  <select
                    id="qr-country-code"
                    data-testid="qr-country-select"
                    value={countryCode}
                    onChange={(e) => { setCountryCode(e.target.value); setSubmitErrorState(null); }}
                    style={{ width: '100%' }}
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {lang === 'ar' ? c.ar : c.en}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ flex: '2 1 200px', minWidth: 0 }}>
                  <label htmlFor="qr-mobile-input" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrMobileNumberLabel')} *
                  </label>
                  <input
                    id="qr-mobile-input"
                    data-testid="qr-phone-input"
                    type="tel"
                    inputMode="numeric"
                    dir="ltr"
                    autoComplete="tel-national"
                    value={phoneInput}
                    onChange={(e) => { setPhoneInput(e.target.value); setSubmitErrorState(null); }}
                    placeholder={countryCode === '+966' ? t('qrMobilePlaceholderSaudi') : t('qrMobilePlaceholderIntl')}
                    style={{ width: '100%', textAlign: 'left' }}
                  />
                </div>
              </div>

              {countryCode === '+966' && (
                <p className="muted" style={{ fontSize: '0.82rem', margin: '-6px 0 0' }}>{t('qrMobileHintSaudi')}</p>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <label htmlFor="qr-dob-input" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrDobOptionalLabel')}
                  </label>
                  <input
                    id="qr-dob-input"
                    data-testid="qr-dob-input"
                    type="date"
                    max={todayIso}
                    min="1900-01-01"
                    value={dob}
                    onChange={(e) => { setDob(e.target.value); setSubmitErrorState(null); }}
                    style={{ width: '100%' }}
                  />
                </div>

                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <label htmlFor="qr-gender-select" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrGenderOptionalLabel')}
                  </label>
                  <select
                    id="qr-gender-select"
                    data-testid="qr-gender-select"
                    value={gender}
                    onChange={(e) => { setGender(e.target.value); setSubmitErrorState(null); }}
                    style={{ width: '100%' }}
                  >
                    <option value="">{t('qrGenderUnspecified')}</option>
                    <option value="MALE">{t('qrGenderMale')}</option>
                    <option value="FEMALE">{t('qrGenderFemale')}</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="qr-specialty-select" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrSpecialtyLabel')} *
                  </label>
                  <select
                    id="qr-specialty-select"
                    data-testid="qr-specialty-select"
                    value={requestedSpecialty}
                    onChange={(e) => {
                      const nextSpec = e.target.value;
                      setRequestedSpecialty(nextSpec);
                      const docStillMatches = allDoctors.some(d => d.id === preferredDoctorId && d.specialty === nextSpec);
                      if (!docStillMatches) setPreferredDoctorId('');
                      setSubmitErrorState(null);
                    }}
                    style={{ width: '100%' }}
                  >
                    {specialties.map((spec) => (
                      <option key={spec} value={spec}>
                        {translateDynamic(spec, lang)}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <label htmlFor="qr-doctor-select" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                    {t('qrPreferredDoctorLabel')}
                  </label>
                  <select
                    id="qr-doctor-select"
                    data-testid="qr-doctor-select"
                    value={preferredDoctorId}
                    onChange={(e) => { setPreferredDoctorId(e.target.value); setSubmitErrorState(null); }}
                    style={{ width: '100%' }}
                  >
                    <option value="">{t('qrAnyAvailableDoctor')}</option>
                    {doctorOptions.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {(lang === 'ar' && doc.name_ar) ? doc.name_ar : doc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="qr-reason-input" style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, marginBottom: 6 }}>
                  {t('qrReasonLabel')} *
                </label>
                <textarea
                  id="qr-reason-input"
                  data-testid="qr-reason-input"
                  rows={3}
                  maxLength={500}
                  value={reasonForVisit}
                  onChange={(e) => { setReasonForVisit(e.target.value); setSubmitErrorState(null); }}
                  placeholder={t('qrReasonPlaceholder')}
                  style={{ width: '100%', resize: 'vertical' }}
                />
              </div>
            </div>

            <div className="row" style={{ marginTop: 18, justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="submit"
                data-testid="qr-submit-checkin-btn"
                disabled={submitBusy}
                style={{ background: accent, borderColor: accent, padding: '10px 22px', fontSize: '1rem' }}
              >
                {submitBusy ? t('qrSubmittingCheckinBtn') : t('qrSubmitCheckinBtn')} {dirArrow('next', lang)}
              </button>
              <span className="muted" style={{ fontSize: '0.84rem' }}>{t('qrNoLoginNeededNote')}</span>
            </div>
          </form>
        )}

        {step === 'submitted' && submissionResult?.request && (
          <div
            data-testid="qr-submission-confirmed"
            style={{
              marginTop: 20,
              borderTop: '1px solid #E2E8F0',
              paddingTop: 18
            }}
          >
            <div
              style={{
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                borderRadius: 12,
                padding: '16px 18px',
                color: '#065f46'
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.15rem' }}>✓ {t('qrSubmittedHeading')}</h2>
                <span
                  className="badge"
                  data-testid="qr-submission-status"
                  style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', fontWeight: 600 }}
                >
                  {t('qrSubmittedStatusLabel')}
                </span>
              </div>
              <p style={{ margin: '10px 0 0', lineHeight: 1.55 }}>{t('qrSubmittedDesc')}</p>
            </div>

            <div
              style={{
                marginTop: 14,
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: 10,
                padding: '14px 16px',
                display: 'grid',
                gap: 8,
                fontSize: '0.94rem'
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted">{t('qrSubmittedHospitalLabel')}</span>
                <strong>{primaryName}</strong>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted">{t('qrRequestRefLabel')}</span>
                <strong dir="ltr" data-testid="qr-reference-number">{submissionResult.request.reference_number}</strong>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted">{t('qrCheckinCodeLabel')}</span>
                <strong dir="ltr" data-testid="qr-checkin-code">{submissionResult.request.checkin_code}</strong>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted">{t('qrSubmittedTimeLabel')}</span>
                <span dir="ltr">
                  {new Date(submissionResult.request.submitted_at).toLocaleString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB')}
                </span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted">{t('qrSubmittedSpecialtyLabel')}</span>
                <span>{translateDynamic(submissionResult.request.requested_specialty, lang)}</span>
              </div>
              {submissionResult.request.preferred_doctor && (
                <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span className="muted">{t('qrSubmittedDoctorLabel')}</span>
                  <span>
                    {(lang === 'ar' && submissionResult.request.preferred_doctor.name_ar)
                      ? submissionResult.request.preferred_doctor.name_ar
                      : submissionResult.request.preferred_doctor.name}
                  </span>
                </div>
              )}
            </div>

            <p className="muted" data-testid="qr-no-queue-note" style={{ marginTop: 12, fontSize: '0.88rem' }}>
              {t('qrNoQueueYetNote')}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
