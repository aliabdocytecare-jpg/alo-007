// US-PAT-005/006/007/012/013 — consultation booking, GMO submission, service request.
// P4: profile pre-filled, never re-entered. BR-012: parent_case_id for follow-ups/related services.
// DEC-008: preferred datetime captured; coordinator confirms the slot when scheduling.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errMsg, errCode } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateDynamic, dirArrow } from '../../lib/i18n';
import { Msg, Field } from '../../components/ui';

const PURPOSES = [
  ['Diagnosis Confirmation', 'purposeDiagnosis'], ['Treatment Plan Review', 'purposeTreatment'],
  ['Surgery Assessment', 'purposeSurgery'], ['Treatment Options Review', 'purposeOptions'],
  ['Complex Case Review', 'purposeComplex'], ['Additional / Second Opinion', 'purposeSecond']
];

function getDoctorInitials(name) {
  const cleaned = String(name || '').replace(/^dr\.?\s*/i, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (!parts.length) return 'DR';
  return parts.slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('');
}

export default function Book() {
  const [params] = useSearchParams();
  const type = params.get('type') || 'CONSULTATION';
  const parentId = params.get('parent') || null;
  const { t, lang } = useI18n();
  const { session } = useAuth();
  const p = session?.profile || {};

  const [catalog, setCatalog] = useState(null);
  const [parent, setParent] = useState(null);
  const [subtype, setSubtype] = useState(parentId ? 'FOLLOW_UP' : 'ONLINE');
  const [specialty, setSpecialty] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [preferred, setPreferred] = useState('');
  const [purpose, setPurpose] = useState('');
  const [serviceCode, setServiceCode] = useState('');
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState({ symptoms: '', medications: '', allergies: '', diagnosis: '' });
  const [consent, setConsent] = useState(false);
  const [emergencyFlagged, setEmergencyFlagged] = useState(false);
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [step, setStep] = useState(1);

  // Walk-in Consultation state (Hospital -> Specialty -> Doctor -> Slot / Preferred Time)
  const [hospitals, setHospitals] = useState([]);
  const [hospitalId, setHospitalId] = useState('');
  const [hospitalOptions, setHospitalOptions] = useState(null);
  const [hospitalSlots, setHospitalSlots] = useState([]);
  const [slotId, setSlotId] = useState('');
  const [walkinDate, setWalkinDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [walkinTime, setWalkinTime] = useState('10:00');
  const [walkinWindow, setWalkinWindow] = useState('any');
  const [walkinLoading, setWalkinLoading] = useState(false);

  const isWalkIn = type === 'WALK_IN';

  useEffect(() => {
    if (isWalkIn) {
      api.get('/public/hospitals')
        .then(r => setHospitals(r.data?.hospitals || []))
        .catch(e => setErr(errMsg(e)));
      return;
    }
    api.get('/catalog').then(r => setCatalog(r.data)).catch(e => setErr(errMsg(e)));
    if (parentId) {
      api.get(`/cases/${parentId}`).then(r => {
        const c = r.data;
        setParent(c);
        if (c.specialty) setSpecialty(c.specialty);
        if (c.reason) setReason(type === 'CONSULTATION' ? `Follow-up: ${c.reason}` : '');
        if (c.history) setHistory(h => ({ ...h, ...c.history }));
      }).catch(() => {});
    }
  }, [parentId, type, isWalkIn]);

  useEffect(() => {
    if (!isWalkIn || !hospitalId) {
      setHospitalOptions(null);
      setHospitalSlots([]);
      return;
    }
    let cancelled = false;
    setWalkinLoading(true);
    api.get(`/public/hospitals/${hospitalId}/options`)
      .then(r => {
        if (!cancelled) setHospitalOptions(r.data);
      })
      .catch(e => {
        if (!cancelled) setErr(errMsg(e));
      })
      .finally(() => {
        if (!cancelled) setWalkinLoading(false);
      });
    return () => { cancelled = true; };
  }, [isWalkIn, hospitalId]);

  useEffect(() => {
    if (!isWalkIn || !hospitalId) {
      setHospitalSlots([]);
      return;
    }
    let cancelled = false;
    const qp = new URLSearchParams();
    if (doctorId) qp.set('doctor_id', doctorId);
    else if (specialty) qp.set('specialty', specialty);
    api.get(`/public/hospitals/${hospitalId}/slots${qp.toString() ? `?${qp.toString()}` : ''}`)
      .then(r => {
        if (!cancelled) setHospitalSlots(r.data?.slots || []);
      })
      .catch(() => {
        if (!cancelled) setHospitalSlots([]);
      });
    return () => { cancelled = true; };
  }, [isWalkIn, hospitalId, doctorId, specialty]);

  // Pre-fill doctor from parent consultation once catalog arrives.
  useEffect(() => {
    if (parent?.consultation?.doctor_name && catalog?.doctors) {
      const d = catalog.doctors.find(x => x.full_name === parent.consultation.doctor_name);
      if (d) setDoctorId(d.id);
    }
  }, [parent, catalog]);

  const normalizedSpecialty = String(specialty || '').trim().toLowerCase();
  const doctors = (catalog?.doctors || []).filter(d =>
    !normalizedSpecialty || String(d.specialty || '').trim().toLowerCase() === normalizedSpecialty
  );
  const imoDoctors = (catalog?.intl_specialists || []).filter(d =>
    !normalizedSpecialty || String(d.specialty || '').trim().toLowerCase() === normalizedSpecialty
  );
  const walkinDoctors = (hospitalOptions?.doctors || []).filter(d => !specialty || !d.specialty || d.specialty === specialty);
  const liveServices = (catalog?.services || []).filter(s => s.is_active);

  const submit = async () => {
    setErr('');
    if (emergencyFlagged) return setErr(lang === 'ar' ? 'لا يمكن إتمام الحجز للحالات الطارئة. يرجى الاتصال بـ 997 فوراً.' : 'Booking suspended for acute emergencies. Call 997 immediately.');
    if (!reason.trim()) return setErr(t('reason') + ' — ' + t('submit'));
    if (isWalkIn) {
      if (!hospitalId) return setErr(lang === 'ar' ? 'يرجى اختيار المستشفى أولاً.' : 'Please select a hospital first.');
      if (hospitalSlots.length > 0 && !slotId) {
        return setErr(lang === 'ar' ? 'يرجى اختيار موعد من الأوقات المتاحة.' : 'Please select an available appointment slot.');
      }
      if (hospitalSlots.length === 0 && (!walkinDate || !walkinTime)) {
        return setErr(lang === 'ar' ? 'يرجى تحديد التاريخ والوقت المفضلين.' : 'Please choose a preferred date and time.');
      }
      setBusy(true);
      try {
        const { data } = await api.post('/walkin-bookings', {
          hospital_id: hospitalId,
          requested_specialty: specialty || null,
          assigned_doctor_id: doctorId || null,
          slot_id: slotId || null,
          appointment_date: slotId ? undefined : walkinDate,
          appointment_time: slotId ? undefined : walkinTime,
          preferred_window: walkinWindow,
          symptoms: history.symptoms.trim() || undefined,
          reason
        });
        setDone({ ...data.booking, isWalkIn: true });
      } catch (e) {
        setErr(errMsg(e));
        if (errCode(e) === 'SLOT_UNAVAILABLE' || e?.response?.status === 409) {
          setSlotId('');
          setStep(1);
          const qp = new URLSearchParams();
          if (doctorId) qp.set('doctor_id', doctorId);
          else if (specialty) qp.set('specialty', specialty);
          api.get(`/public/hospitals/${hospitalId}/slots${qp.toString() ? `?${qp.toString()}` : ''}`)
            .then(r => setHospitalSlots(r.data?.slots || []))
            .catch(() => setHospitalSlots([]));
        }
      }
      setBusy(false);
      return;
    }
    if (type === 'GMO' && !purpose) return setErr(t('purpose'));
    if (type === 'GMO' && !consent) return setErr(t('consent'));
    if (type === 'SERVICE' && !serviceCode) return setErr(t('selectService'));
    setBusy(true);
    try {
      const body = {
        service_type: type,
        service_subtype: type === 'CONSULTATION' ? subtype : type === 'SERVICE' ? serviceCode : null,
        specialty: specialty || null,
        purpose: type === 'GMO' ? purpose : null,
        reason,
        history: { ...history, preferred_time: preferred || undefined, preferred_doctor_id: doctorId || undefined },
        parent_case_id: parentId
      };
      const { data: created } = await api.post('/cases', body);
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        fd.append('category', 'Medical Report');
        await api.post(`/cases/${created.id}/documents`, fd);
      }
      setDone(created);
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  if (done?.isWalkIn) {
    const isArDone = lang === 'ar';
    return (
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <div className="alo-confirm-card">
          <div className="alo-confirm-hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <span className="alo-type-pill is-walkin">{isArDone ? 'حضوري (مستشفى)' : 'WALK-IN'}</span>
                  <span className={`alo-status-pill ${done.requires_confirmation ? 'is-warning' : 'is-success'}`}>
                    {done.requires_confirmation
                      ? (isArDone ? 'بانتظار تأكيد المستشفى' : 'Pending Hospital Confirmation')
                      : (isArDone ? 'تم الحجز' : 'Slot Reserved')}
                  </span>
                </div>
                <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
                  ✓ {isArDone ? 'تم تسجيل حجز الاستشارة الحضورية' : 'Walk-in Consultation Booked'}
                </h1>
              </div>
              <div style={{ textAlign: 'end' }}>
                <div className="alo-confirm-cell-label">{isArDone ? 'رمز تسجيل الحضور' : 'Check-in Code'}</div>
                <div className="alo-confirm-code" dir="ltr">{done.checkin_code}</div>
              </div>
            </div>
          </div>

          <div className="alo-confirm-grid">
            <div className="alo-confirm-cell">
              <div className="alo-confirm-cell-label">{t('caseId')}</div>
              <div className="alo-confirm-cell-value" dir="ltr">{done.case_number}</div>
            </div>
            <div className="alo-confirm-cell">
              <div className="alo-confirm-cell-label">{isArDone ? 'المستشفى' : 'Hospital'}</div>
              <div className="alo-confirm-cell-value">{(isArDone && done.hospital?.name_ar ? done.hospital.name_ar : done.hospital?.name) || '—'}</div>
            </div>
            {done.requested_specialty && (
              <div className="alo-confirm-cell">
                <div className="alo-confirm-cell-label">{t('specialty')}</div>
                <div className="alo-confirm-cell-value">{translateDynamic(done.requested_specialty, lang)}</div>
              </div>
            )}
            <div className="alo-confirm-cell">
              <div className="alo-confirm-cell-label">{t('doctor')}</div>
              <div className="alo-confirm-cell-value">{done.doctor?.full_name || (isArDone ? 'سيتم التعيين بواسطة استقبال المستشفى' : 'To be assigned by Hospital Reception')}</div>
            </div>
            <div className="alo-confirm-cell">
              <div className="alo-confirm-cell-label">{isArDone ? 'الموعد' : 'Appointment'}</div>
              <div className="alo-confirm-cell-value" dir="ltr">{done.appointment_date} {done.appointment_time}</div>
            </div>
          </div>

          <div className={`alo-info-banner ${done.requires_confirmation ? 'is-warning' : 'is-success'}`} style={{ marginBottom: 16 }}>
            {done.requires_confirmation
              ? (isArDone ? 'هذا الطلب بانتظار تأكيد استقبال المستشفى للموعد المفضل.' : 'Your preferred date & time has been sent to hospital reception for confirmation.')
              : (isArDone ? 'تم حجز الموعد بنجاح. يرجى إبراز رمز تسجيل الحضور عند الوصول للمستشفى.' : 'Your slot is reserved. Present your check-in code at reception or the clinic kiosk upon arrival.')}
          </div>

          <div className="row" style={{ gap: 10 }}>
            <Link className="alo-landing-btn-teal" to={`/p/${done.checkin_code}`}>{isArDone ? 'متابعة حالة الدور' : 'Track Live Queue'} {dirArrow('next', lang)}</Link>
            <Link className="btn" to="/cases">{t('myCases')}</Link>
          </div>
        </div>
      </div>
    );
  }

  if (done) {
    const isArDone = lang === 'ar';
    return (
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <div className="alo-confirm-card">
          <div className="alo-confirm-hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  {type === 'CONSULTATION' && <span className="alo-type-pill is-online">{isArDone ? 'أونلاين' : 'ONLINE'}</span>}
                  {type === 'GMO' && <span className="alo-type-pill is-imo">{isArDone ? 'رأي طبي دولي' : 'IMO'}</span>}
                </div>
                <h1 style={{ margin: 0, fontSize: '1.35rem' }}>✓ {t('caseCreated')}</h1>
              </div>
              <div style={{ textAlign: 'end' }}>
                <div className="alo-confirm-cell-label">{t('caseId')}</div>
                <div className="alo-confirm-code" dir="ltr">{done.case_number}</div>
              </div>
            </div>
          </div>

          {type === 'CONSULTATION' && (
            <div className="alo-info-banner is-info" style={{ marginBottom: 14 }}>
              {isArDone
                ? 'الحالة: قيد مراجعة وتنسيق فريق التمريض — تم تسجيل الطبيب والوقت المفضلين وسيتم تأكيد رابط Google Meet قبل الموعد.'
                : 'Status: Under Nurse / Coordinator Review — your doctor preference and preferred time have been recorded.'}
            </div>
          )}

          <div className="alo-confirm-cell" style={{ marginBottom: 16 }}>
            <div className="alo-confirm-cell-label" style={{ marginBottom: 6 }}>{t('paymentTitle')}</div>
            <div style={{ fontSize: '0.94rem', color: '#062B62', lineHeight: 1.5 }}>
              {catalog?.settings?.[`payment_instructions_${lang}`] || catalog?.settings?.payment_instructions_en}
            </div>
          </div>

          <div className="row" style={{ gap: 10 }}>
            <Link className="alo-landing-btn-teal" to={`/cases/${done.id}`}>{t('view')} {dirArrow('next', lang)}</Link>
            <Link className="btn" to="/cases">{t('myCases')}</Link>
          </div>
        </div>
      </div>
    );
  }

  const isAr = lang === 'ar';
  const title = isWalkIn
    ? (isAr ? 'حجز استشارة حضورية في المستشفى' : 'Book Walk-in Consultation')
    : type === 'CONSULTATION'
      ? (isAr ? 'حجز استشارة أونلاين' : 'Book Online Consultation')
      : type === 'GMO'
        ? (isAr ? 'طلب رأي طبي دولي' : 'International Medical Opinion')
        : t('serviceFlow');
  const isGmo = type === 'GMO';
  const isConsultation = type === 'CONSULTATION';
  const isDoctorFirst = isGmo || isConsultation;

  const wizardSteps = isWalkIn ? [
    { num: 1, key: 'walkin_hospital', label: isAr ? 'المستشفى والطبيب والموعد' : 'Hospital, Doctor & Slot' },
    { num: 2, key: 'symptoms', label: isAr ? 'الأعراض والسبب' : 'Symptoms & Reason' },
    { num: 3, key: 'review', label: isAr ? 'المراجعة والإرسال' : 'Review & Submit' },
  ] : isDoctorFirst ? [
    { num: 1, key: 'doctor', label: isAr ? 'الطبيب والتخصص' : 'Doctor & Specialty' },
    { num: 2, key: 'symptoms', label: isAr ? 'الأعراض والسبب' : 'Symptoms & Reason' },
    { num: 3, key: 'files', label: isAr ? 'رفع الملفات' : 'Upload Files' },
    { num: 4, key: 'review', label: isAr ? 'المراجعة والإرسال' : 'Review & Submit' },
  ] : [
    { num: 1, key: 'symptoms', label: isAr ? 'الأعراض والسبب' : 'Symptoms & Reason' },
    { num: 2, key: 'doctor', label: isAr ? 'الطبيب والتخصص' : 'Doctor & Specialty' },
    { num: 3, key: 'files', label: isAr ? 'رفع الملفات' : 'Upload Files' },
    { num: 4, key: 'review', label: isAr ? 'المراجعة والإرسال' : 'Review & Submit' },
  ];

  const maxStep = wizardSteps.length;
  const activeStep = wizardSteps[step - 1] || wizardSteps[0];
  const activeKey = activeStep.key;
  const selectedHospital = hospitals.find(h => String(h.id) === String(hospitalId));
  const selectedSlot = hospitalSlots.find(s => String(s.id) === String(slotId));
  const selectedDoctor = isWalkIn
    ? (hospitalOptions?.doctors || []).find(d => String(d.id) === String(doctorId))
    : isGmo
      ? (catalog?.intl_specialists || []).find(d => String(d.id) === String(doctorId))
      : (catalog?.doctors || []).find(d => String(d.id) === String(doctorId));
  const purposeEntry = PURPOSES.find(([val]) => val === purpose);
  const hasHistoryValues = Boolean(history.symptoms || history.medications || history.allergies || history.diagnosis);

  const validateStepKey = (key) => {
    if (key === 'walkin_hospital') {
      if (!hospitalId) return isAr ? 'يرجى اختيار المستشفى أولاً.' : 'Please select a hospital first.';
      if (hospitalSlots.length > 0 && !slotId) {
        return isAr ? 'يرجى اختيار موعد متاح.' : 'Please select an available appointment slot.';
      }
      if (hospitalSlots.length === 0 && (!walkinDate || !walkinTime)) {
        return isAr ? 'يرجى تحديد التاريخ والوقت المفضلين.' : 'Please select a preferred date and time.';
      }
    }
    if (key === 'symptoms') {
      if (!reason.trim()) return isAr ? 'يرجى إدخال السبب أو الأعراض أولاً' : 'Please enter your symptoms / reason first.';
      if (isGmo && !purpose) return isAr ? 'يرجى اختيار الغرض من الرأي الطبي' : 'Please select the purpose of opinion.';
    }
      if (key === 'doctor' && isGmo) {
        if (!specialty) return isAr ? 'يرجى اختيار التخصص الطبي أولاً.' : 'Please select a specialty first.';
        if (imoDoctors.length > 0 && !doctorId) return isAr ? 'يرجى اختيار طبيب للمتابعة.' : 'Please select a doctor to continue.';
      }
      if (key === 'doctor' && type === 'CONSULTATION' && preferred) {
        const prefMs = new Date(preferred).getTime();
        if (Number.isNaN(prefMs) || prefMs <= Date.now()) {
          return isAr ? 'يجب أن يكون موعد الاستشارة في المستقبل.' : 'Preferred consultation date and time must be in the future.';
        }
      }
      if (key === 'doctor' && type === 'SERVICE' && !serviceCode) {
        return t('selectService');
      }
    return '';
  };

  const goNext = () => {
    setErr('');
    const validationErr = validateStepKey(activeKey);
    if (validationErr) return setErr(validationErr);
    setStep(s => Math.min(maxStep, s + 1));
  };

  const jumpToStep = (targetNum) => {
    if (targetNum === step) return;
    if (targetNum < step) {
      setErr('');
      setStep(targetNum);
      return;
    }
    for (let s = step; s < targetNum; s++) {
      const k = wizardSteps[s - 1]?.key;
      const vErr = validateStepKey(k);
      if (vErr) return setErr(vErr);
    }
    setErr('');
    setStep(targetNum);
  };

  const isGmoStep1Invalid = isGmo && activeKey === 'doctor' && (!specialty || (imoDoctors.length > 0 && !doctorId));

  const renderStepFooter = () => (
    <div className="row" style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #E2ECF5', justifyContent: 'space-between' }}>
      {step === 1
        ? <Link className="btn" to="/">{t('cancel')}</Link>
        : <button type="button" className="btn" onClick={() => { setErr(''); setStep(s => Math.max(1, s - 1)); }}>{dirArrow('back', lang)} {isAr ? 'السابق' : 'Back'}</button>}
      {step < maxStep ? (
        <button type="button" onClick={goNext} disabled={isGmoStep1Invalid}>{isAr ? 'التالي' : 'Next'} {dirArrow('next', lang)}</button>
      ) : (
        <button type="button" onClick={submit} disabled={busy || emergencyFlagged || (type === 'SERVICE' && !liveServices.length)}>
          {busy ? t('loading') : `✓ ${t('submit')}`}
        </button>
      )}
    </div>
  );

  const renderSpecialtyAndDoctor = () => (
    <>
      <Field label={t('specialty')}>
        <select value={specialty} onChange={e => { setSpecialty(e.target.value); setDoctorId(''); }}>
          <option value="">{t('selectSpecialty')}</option>
          {(catalog?.specialties || []).map(s => <option key={s.id} value={s.name_en}>{isAr && s.name_ar ? s.name_ar : s.name_en}</option>)}
        </select>
      </Field>
      <Field label={t('doctor')}>
        <select value={doctorId} onChange={e => setDoctorId(e.target.value)}>
          <option value="">{t('selectDoctor')}</option>
          {doctors.map(d => {
            const sameName = doctors.filter(x => x.full_name === d.full_name).length > 1;
            return <option key={d.id} value={d.id}>{d.full_name} — {translateDynamic(d.specialty, lang)}{sameName ? ` · ${d.id.slice(0, 4)}` : ''}</option>;
          })}
        </select>
      </Field>
      {!doctors.length && specialty && <p className="muted">{t('noDoctor')}</p>}
    </>
  );

  const renderGmoSpecialtyAndDoctor = () => (
    <>
      <Field label={`${t('specialty')} *`}>
        <select
          value={specialty}
          onChange={e => {
            setErr('');
            setSpecialty(e.target.value);
            setDoctorId('');
          }}
        >
          <option value="">{t('selectSpecialty')}</option>
          {(catalog?.specialties || []).map(s => (
            <option key={s.id} value={s.name_en}>
              {isAr && s.name_ar ? s.name_ar : s.name_en}
            </option>
          ))}
        </select>
      </Field>

      <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
          <strong style={{ fontSize: '0.92rem', color: '#062B62' }}>
            {t('doctor')} {specialty && imoDoctors.length > 0 ? '*' : ''}
          </strong>
          {specialty && catalog && (
            <span className="muted" style={{ fontSize: '0.82rem' }}>
              {isAr ? `${imoDoctors.length} طبيب متاح` : `${imoDoctors.length} doctor${imoDoctors.length === 1 ? '' : 's'} available`}
            </span>
          )}
        </div>

        {!catalog && !err && (
          <div className="alo-info-banner is-neutral">{t('loading')}</div>
        )}

        {catalog && !specialty && (
          <div className="alo-info-banner is-neutral">
            {isAr ? 'اختر التخصص الطبي أعلاه لعرض ملفات الأطباء المتاحين.' : 'Select a medical specialty above to view available doctor profiles.'}
          </div>
        )}

        {catalog && specialty && !imoDoctors.length && (
          <div className="alo-info-banner is-warning">
            {t('noDoctor')}
          </div>
        )}

        {catalog && specialty && imoDoctors.length > 0 && (
          <div className="alo-doctor-cards-grid" role="radiogroup" aria-label={t('doctor')}>
            {imoDoctors.map(d => {
              const isSelected = String(doctorId) === String(d.id);
              const sameName = imoDoctors.filter(x => x.full_name === d.full_name).length > 1;
              const photoUrl = d.photo_url || d.avatar_url || null;
              const yearsExp = d.years_experience ?? d.experience_years ?? null;
              const hasExp = yearsExp !== null && yearsExp !== undefined && yearsExp !== '';
              const metaLocation = [d.institution, d.country].filter(Boolean).join(', ');
              return (
                <label
                  key={d.id}
                  className={`alo-doctor-card ${isSelected ? 'is-selected' : ''}`}
                  data-testid={`imo-doctor-card-${d.id}`}
                >
                  <input
                    type="radio"
                    name="imo-doctor"
                    className="alo-doctor-radio"
                    value={d.id}
                    checked={isSelected}
                    onChange={() => {
                      setErr('');
                      setDoctorId(d.id);
                    }}
                  />
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={d.full_name}
                      className="alo-doctor-avatar-img"
                    />
                  ) : (
                    <span className="alo-doctor-avatar-fallback" aria-hidden="true">
                      {getDoctorInitials(d.full_name)}
                    </span>
                  )}
                  <div className="alo-doctor-card-body">
                    <div className="alo-doctor-name">
                      {d.full_name}{sameName ? ` · ${String(d.id).slice(0, 4)}` : ''}
                    </div>
                    <div className="alo-doctor-specialty">
                      {d.specialty ? translateDynamic(specialty || d.specialty, lang) : '—'}
                    </div>
                    {d.sub_specialty && (
                      <div className="alo-doctor-subspecialty">{d.sub_specialty}</div>
                    )}
                    {d.qualifications && (
                      <div className="alo-doctor-qual" dir="ltr">{d.qualifications}</div>
                    )}
                    <div className="alo-doctor-exp">
                      {hasExp
                        ? (isAr ? `${yearsExp} سنوات خبرة` : `${yearsExp} Years Experience`)
                        : (isAr ? 'الخبرة: غير محددة' : 'Experience: Not listed')}
                    </div>
                    {metaLocation && (
                      <div className="alo-doctor-inst">{metaLocation}</div>
                    )}
                    <span className="alo-doctor-select-pill">
                      {isSelected
                        ? (isAr ? '✓ تم الاختيار' : '✓ Selected')
                        : (isAr ? 'اختيار الطبيب' : 'Select Doctor')}
                    </span>
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="alo-page-head">
        <h1>{title}{parent ? ` — ${t('parentCase')}: ${parent.case_number}` : ''}</h1>
      </div>
      <Msg err={err} />

      <div className={`alo-wizard-steps ${isWalkIn ? 'is-3col' : ''}`}>
        {wizardSteps.map(ws => (
          <button
            key={ws.num}
            type="button"
            className={`alo-wizard-step ${step === ws.num ? 'is-active' : step > ws.num ? 'is-done' : ''}`}
            onClick={() => jumpToStep(ws.num)}
          >
            <span className="alo-wizard-num">{step > ws.num ? '✓' : ws.num}</span>
            <span>{ws.label}</span>
          </button>
        ))}
      </div>

      {/* STEP: Walk-In Hospital, Specialty, Doctor & Slot */}
      {activeKey === 'walkin_hospital' && (
        <section className="box">
          <h2>{step}. {isAr ? 'اختيار المستشفى والتخصص والطبيب' : 'Select Hospital, Specialty & Doctor'}</h2>
          <Field label={`${isAr ? 'المستشفى' : 'Hospital'} *`}>
            <select
              value={hospitalId}
              onChange={e => {
                setErr('');
                setHospitalId(e.target.value);
                setSpecialty('');
                setDoctorId('');
                setSlotId('');
              }}
            >
              <option value="">{isAr ? '— اختر المستشفى —' : '— Select Hospital —'}</option>
              {hospitals.map(h => (
                <option key={h.id} value={h.id}>
                  {isAr && h.name_ar ? h.name_ar : h.name}{h.city ? ` (${h.city})` : ''}
                </option>
              ))}
            </select>
          </Field>

          {walkinLoading && <p className="muted">{t('loading')}</p>}

          {hospitalId && hospitalOptions && (
            <>
              <Field label={t('specialty')}>
                <select
                  value={specialty}
                  onChange={e => {
                    setSpecialty(e.target.value);
                    setDoctorId('');
                    setSlotId('');
                  }}
                >
                  <option value="">{t('selectSpecialty')}</option>
                  {(hospitalOptions.specialties || []).map(s => (
                    <option key={s.id || s.name_en} value={s.name_en}>
                      {isAr && s.name_ar ? s.name_ar : s.name_en}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label={t('doctor')}>
                <select
                  value={doctorId}
                  onChange={e => {
                    setDoctorId(e.target.value);
                    setSlotId('');
                  }}
                >
                  <option value="">
                    {isAr ? 'بدون تفضيل (تعيين بواسطة استقبال المستشفى)' : 'No preference (Assigned by Hospital Reception)'}
                  </option>
                  {walkinDoctors.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.full_name}{d.specialty ? ` — ${translateDynamic(d.specialty, lang)}` : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {!walkinDoctors.length && (
                <p className="muted" style={{ fontSize: '0.86rem' }}>
                  {isAr
                    ? 'لا يوجد أطباء محددون حالياً لهذا التخصص — سيتم توجيه الحجز لاستقبال المستشفى لتعيين الطبيب المناسب.'
                    : 'No specific doctor listed for this selection — your booking will go to Hospital Reception for doctor assignment.'}
                </p>
              )}

              {hospitalSlots.length > 0 ? (
                <Field label={`${isAr ? 'اختر الموعد المتاح' : 'Available Appointment Slot'} *`}>
                  <select value={slotId} onChange={e => setSlotId(e.target.value)}>
                    <option value="">{isAr ? '— اختر موعداً —' : '— Select an Available Slot —'}</option>
                    {hospitalSlots.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.date} · {s.time} ({s.duration_min} min){s.doctor?.full_name ? ` — ${s.doctor.full_name}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <div className="alo-info-banner is-warning" style={{ marginTop: 12 }}>
                  <p style={{ margin: '0 0 10px', fontSize: '0.88rem', fontWeight: 600 }}>
                    {isAr
                      ? 'لا توجد مواعيد مجدولة مسبقاً — اختر التاريخ والوقت المفضلين وسيقوم المستشفى بالتأكيد.'
                      : 'No pre-configured slots found — choose your preferred date & time (requires hospital confirmation).'}
                  </p>
                  <div className="grid2">
                    <Field label={`${isAr ? 'التاريخ المفضل' : 'Preferred Date'} *`}>
                      <input
                        type="date"
                        dir="ltr"
                        min={new Date().toISOString().split('T')[0]}
                        value={walkinDate}
                        onChange={e => setWalkinDate(e.target.value)}
                      />
                    </Field>
                    <Field label={`${isAr ? 'الوقت المفضل' : 'Preferred Time'} *`}>
                      <input
                        type="time"
                        dir="ltr"
                        value={walkinTime}
                        onChange={e => setWalkinTime(e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label={isAr ? 'الفترة المفضلة' : 'Preferred Window'}>
                    <select value={walkinWindow} onChange={e => setWalkinWindow(e.target.value)}>
                      <option value="any">{isAr ? 'أي وقت' : 'Any Time'}</option>
                      <option value="morning">{isAr ? 'صباحاً' : 'Morning'}</option>
                      <option value="evening">{isAr ? 'مساءً' : 'Evening'}</option>
                    </select>
                  </Field>
                </div>
              )}
            </>
          )}
          {renderStepFooter()}
        </section>
      )}

      {/* STEP: Symptoms & Reason */}
      {activeKey === 'symptoms' && (
        <section className="box">
          <h2>{step}. {isAr ? 'الأعراض والسبب والتاريخ المرضي' : 'Symptoms, Reason & Medical History'}</h2>
          {type === 'GMO' && (
            <Field label={`${t('purpose')} *`}>
              <select value={purpose} onChange={e => { setErr(''); setPurpose(e.target.value); }}>
                <option value="">—</option>
                {PURPOSES.map(([val, key]) => <option key={val} value={val}>{t(key)}</option>)}
              </select>
            </Field>
          )}
          <Field label={`${t('reason')} *`}>
            <textarea value={reason} onChange={e => { setErr(''); setReason(e.target.value); }} placeholder={isAr ? 'اشرح الأعراض أو سبب الاستشارة...' : 'Describe your symptoms or reason for consultation...'} />
          </Field>
          {isWalkIn && (
            <Field label={t('symptoms')}>
              <input
                value={history.symptoms}
                onChange={e => setHistory({ ...history, symptoms: e.target.value })}
                placeholder={isAr ? 'الأعراض الحالية ومدتها (اختياري)...' : 'Current symptoms and duration (optional)...'}
              />
            </Field>
          )}
          {!isWalkIn && type !== 'SERVICE' && (
            <>
              <h3>{t('historyTitle')}</h3>
              <div className="grid2">
                <Field label={t('symptoms')}><input value={history.symptoms} onChange={e => setHistory({ ...history, symptoms: e.target.value })} /></Field>
                <Field label={t('medications')}><input value={history.medications} onChange={e => setHistory({ ...history, medications: e.target.value })} /></Field>
                <Field label={t('allergies')}><input value={history.allergies} onChange={e => setHistory({ ...history, allergies: e.target.value })} /></Field>
                <Field label={t('diagnosis')}><input value={history.diagnosis} onChange={e => setHistory({ ...history, diagnosis: e.target.value })} /></Field>
              </div>
            </>
          )}
          {renderStepFooter()}
        </section>
      )}

      {/* STEP: Doctor & Specialty */}
      {activeKey === 'doctor' && (
        <section className="box">
          <h2>{step}. {isDoctorFirst ? (isAr ? 'الطبيب والتخصص' : 'Doctor & Specialty') : (isAr ? 'اختيار التخصص والطبيب' : 'Select Specialty & Doctor')}</h2>
          {!catalog && !err && <p className="muted">{t('loading')}</p>}
          {type === 'CONSULTATION' && (
            <>
              <Field label={t('consultationType')}>
                <select value={subtype} onChange={e => setSubtype(e.target.value)}>
                  <option value="ONLINE">{isAr ? 'أونلاين (صوت / فيديو عبر Google Meet)' : 'Online (Voice / Video via Google Meet)'}</option>
                  {parentId && <option value="FOLLOW_UP">{t('followUp')}</option>}
                </select>
              </Field>
              {renderSpecialtyAndDoctor()}
              {catalog && !doctors.length && !specialty && (
                <p className="muted" style={{ fontSize: '0.86rem' }}>
                  {isAr ? 'لا يوجد أطباء أونلاين مسجلون حالياً — سيقوم فريق التمريض بتعيين الطبيب المناسب لك.' : 'No online doctors listed right now — the nursing team will coordinate and assign an available doctor.'}
                </p>
              )}
              <Field label={t('appointmentTime')}>
                <input
                  type="datetime-local"
                  dir="ltr"
                  min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)}
                  value={preferred}
                  onChange={e => { setErr(''); setPreferred(e.target.value); }}
                />
              </Field>
            </>
          )}

          {type === 'GMO' && renderGmoSpecialtyAndDoctor()}

          {type === 'SERVICE' && (
            <>
              {!liveServices.length && (
                <div className="alo-info-banner is-warning" style={{ marginBottom: 10 }}>
                  {isAr ? 'لا توجد خدمات متاحة حاليًا.' : 'No additional services are currently active for booking.'}
                </div>
              )}
              <Field label={t('selectService')}>
                <select value={serviceCode} onChange={e => setServiceCode(e.target.value)}>
                  <option value="">— {t('selectService')} —</option>
                  {(catalog?.services || []).map(s => (
                    <option key={s.id} value={s.code} disabled={!s.is_active}>
                      {isAr && s.name_ar ? s.name_ar : s.name_en}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}

          {renderStepFooter()}
        </section>
      )}

      {/* STEP: Upload Medical Files */}
      {activeKey === 'files' && (
        <section className="box">
          <h2>{step}. {type === 'GMO' ? t('files') : t('optionalFiles')}</h2>
          <p className="muted" style={{ fontSize: '0.86rem' }}>
            {isAr ? 'ارفع التقارير الطبية أو التحاليل أو الأشعة (PDF, JPG, PNG, DOCX).' : 'Attach your medical reports, lab results, or scans (PDF, JPG, PNG, DOCX).'}
          </p>
          <div className="alo-upload-drop">
            <input id="book-files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.docx" style={{ display: 'none' }}
              onChange={e => setFiles(prev => [...prev, ...Array.from(e.target.files || [])])} />
            <label className="btn" htmlFor="book-files">{t('chooseFiles')}</label>
            <span className="muted" style={{ marginInlineStart: 10 }}>{files.length ? t('filesCount', { count: files.length }) : t('noFileChosen')}</span>
          </div>
          {files.length > 0 && (
            <div className="alo-table-wrap" style={{ marginTop: 12 }}>
              <table className="alo-table">
                <tbody>
                  {files.map((f, i) => (
                    <tr key={i}>
                      <td>{f.name}</td>
                      <td style={{ whiteSpace: 'nowrap', width: 90 }} dir="ltr">{Math.round(f.size / 1024)} KB</td>
                      <td style={{ width: 60, textAlign: 'end' }}>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {renderStepFooter()}
        </section>
      )}

      {/* STEP: Review & Final Submit */}
      {activeKey === 'review' && (
        <section className="box">
          <h2>{step}. {t('reviewAndSubmit')}</h2>
          <div style={{ background: '#F4F8FC', border: '1px solid #D9E3EF', borderRadius: 10, padding: 14, marginBottom: 14, fontSize: '0.92rem' }}>
            <div><strong>{t('patientInfo')}:</strong> {p.full_name} · <span dir="ltr">{p.phone}</span></div>
            {isWalkIn && (
              <>
                <div style={{ marginTop: 4 }}><strong>{isAr ? 'نوع الاستشارة:' : 'Consultation Mode:'}</strong> WALK-IN</div>
                <div style={{ marginTop: 4 }}><strong>{isAr ? 'المستشفى:' : 'Hospital:'}</strong> {isAr && selectedHospital?.name_ar ? selectedHospital.name_ar : (selectedHospital?.name || '—')}</div>
              </>
            )}
            <div style={{ marginTop: 4 }}><strong>{t('specialty')}:</strong> {specialty ? translateDynamic(specialty, lang) : '—'}</div>
            {(isGmo || type === 'CONSULTATION' || isWalkIn) && (
              <div style={{ marginTop: 4 }}>
                <strong>{t('doctor')}:</strong>{' '}
                {selectedDoctor ? selectedDoctor.full_name : (isWalkIn ? (isAr ? 'تعيين بواسطة استقبال المستشفى' : 'Unassigned (Hospital Reception assigns)') : '—')}
              </div>
            )}
            {isWalkIn && (
              <div style={{ marginTop: 4 }}>
                <strong>{isAr ? 'الموعد:' : 'Appointment:'}</strong>{' '}
                <span dir="ltr">
                  {selectedSlot
                    ? `${selectedSlot.date} ${selectedSlot.time}`
                    : `${walkinDate} ${walkinTime} (${isAr ? 'يتطلب تأكيد المستشفى' : 'Requires hospital confirmation'})`}
                </span>
              </div>
            )}
            {isGmo && (
              <div style={{ marginTop: 4 }}><strong>{t('purpose')}:</strong> {purposeEntry ? t(purposeEntry[1]) : (purpose || '—')}</div>
            )}
            {isConsultation && preferred && (
              <div style={{ marginTop: 4 }}><strong>{t('appointmentTime')}:</strong> <span dir="ltr">{preferred.replace('T', ' ')}</span></div>
            )}
            <div style={{ marginTop: 4 }}><strong>{t('reason')}:</strong> {reason}</div>
            {isWalkIn && history.symptoms && (
              <div style={{ marginTop: 4 }}><strong>{t('symptoms')}:</strong> {history.symptoms}</div>
            )}
            {!isWalkIn && type !== 'SERVICE' && (isDoctorFirst || hasHistoryValues) && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #D9E3EF' }}>
                <div><strong>{t('symptoms')}:</strong> {history.symptoms || '—'}</div>
                <div style={{ marginTop: 4 }}><strong>{t('medications')}:</strong> {history.medications || '—'}</div>
                <div style={{ marginTop: 4 }}><strong>{t('allergies')}:</strong> {history.allergies || '—'}</div>
                <div style={{ marginTop: 4 }}><strong>{t('diagnosis')}:</strong> {history.diagnosis || '—'}</div>
              </div>
            )}
            {!isWalkIn && (
              <div style={{ marginTop: 8, paddingTop: files.length > 0 ? 8 : 0, borderTop: files.length > 0 ? '1px solid #D9E3EF' : 'none' }}>
                <strong>{t('documents')}:</strong> {files.length}
                {files.length > 0 && (
                  <div className="muted" style={{ marginTop: 4 }}>
                    {files.map(f => f.name).join(isAr ? '، ' : ', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          {type === 'GMO' && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontWeight: 500, marginBottom: 12, cursor: 'pointer' }}>
              <input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span>{t('consent')}</span>
            </label>
          )}

          {/* WP4: Emergency 997 Safety Gate */}
          <div className={`alo-info-banner ${emergencyFlagged ? 'is-danger' : 'is-neutral'}`} style={{ borderWidth: emergencyFlagged ? 2 : 1, padding: 14, marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <span style={{ fontSize: '1.5rem', lineHeight: 1.1 }}>🚨</span>
              <div style={{ flex: 1 }}>
                <strong style={{ color: '#991b1b', display: 'block', fontSize: '0.96rem' }}>
                  {isAr ? 'تنبيه السلامة الطبي — خدمات غير طارئة' : 'Clinical Safety Notice — Non-Emergent Services Only'}
                </strong>
                <p style={{ margin: '4px 0 10px', fontSize: '0.88rem', color: '#475569' }}>
                  {isAr
                    ? 'منصة ألو دكتور مخصصة للاستشارات المجدولة والآراء الطبية الثانية. إذا كنت أنت أو المريض تعاني من ألم حاد في الصدر، ضيق تنفس حاد، أعراض سكتة، أو نزيف شديد:'
                    : 'AloDoc provides scheduled outpatient consultations and expert written opinions. If you or the patient are experiencing acute chest pain, severe shortness of breath, sudden stroke symptoms, or heavy bleeding:'}
                </p>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <a
                    href="tel:997"
                    style={{
                      background: '#dc2626',
                      color: '#fff',
                      padding: '6px 14px',
                      borderRadius: '8px',
                      fontWeight: 700,
                      textDecoration: 'none',
                      fontSize: '0.88rem'
                    }}
                  >
                    📞 {isAr ? 'اتصل بـ 997 (الهلال الأحمر)' : 'Call 997 Immediately'}
                  </a>
                </div>
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: '0.88rem', fontWeight: 600, color: '#991b1b', cursor: 'pointer' }}>
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                checked={emergencyFlagged}
                onChange={e => setEmergencyFlagged(e.target.checked)}
              />
              <span>
                {isAr
                  ? 'أعاني حالياً من حالة طبية طارئة حادة / ألم شديد'
                  : 'I am experiencing an acute medical emergency / severe symptoms'}
              </span>
            </label>
          </div>

          {emergencyFlagged && (
            <div style={{ background: '#7f1d1d', color: '#fff', padding: '14px', borderRadius: '8px', marginTop: 12, textAlign: 'center' }}>
              <h3 style={{ margin: '0 0 6px', color: '#fef08a' }}>🛑 {isAr ? 'تم إيقاف الحجز للحالات الطارئة' : 'BOOKING HALTED: Call 997 Immediately'}</h3>
              <p style={{ margin: 0, fontSize: '0.9rem' }}>
                {isAr
                  ? 'سلامتك هي أولويتنا. يرجى الاتصال بالإسعاف (997) أو التوجه فوراً لأقرب قسم طوارئ.'
                  : 'For your safety, booking is suspended. Please contact the Saudi Red Crescent (997) or go to the nearest emergency department right now.'}
              </p>
            </div>
          )}

          {renderStepFooter()}
        </section>
      )}
    </div>
  );
}