// DEC-056: Kiosk Self-Service Check-In Tablet Interface
import { useState, useEffect } from 'react';
import { api, errMsg } from '../../lib/api';
import { useI18n, translateDynamic } from '../../lib/i18n';
import { Msg, PasswordInput } from '../../components/ui';

export default function Kiosk() {
  const { t, toggle, lang } = useI18n();
  const [pin, setPin] = useState(localStorage.getItem('alodoc_kiosk_pin') || '');
  const [paired, setPaired] = useState(false);
  const [hospital, setHospital] = useState(null);
  const [code, setCode] = useState('');
  const [slip, setSlip] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetTimer, setResetTimer] = useState(15);

  // Auto-reset slip screen after 15s to protect patient privacy for the next person in line
  useEffect(() => {
    if (!slip) {
      setResetTimer(15);
      return;
    }
    const iv = setInterval(() => {
      setResetTimer(prev => {
        if (prev <= 1) {
          setSlip(null);
          return 15;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [slip]);

  useEffect(() => {
    if (pin && pin.length >= 4) {
      api.get(`/public/kiosk/${pin}`)
        .then(r => {
          setHospital(r.data.hospital);
          setPaired(true);
          localStorage.setItem('alodoc_kiosk_pin', pin);
        })
        .catch(() => setPaired(false));
    }
  }, [pin]);

  const doPair = async (e) => {
    e?.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const { data } = await api.get(`/public/kiosk/${pin}`);
      setHospital(data.hospital);
      setPaired(true);
      localStorage.setItem('alodoc_kiosk_pin', pin);
    } catch (e) {
      setErr(errMsg(e) || t('invalidKioskPin'));
    } finally {
      setBusy(false);
    }
  };

  const doCheckin = async (e) => {
    e?.preventDefault();
    setErr('');
    if (!code || code.trim().length !== 6) {
      return setErr(t('enterCode'));
    }
    setBusy(true);
    try {
      const { data } = await api.post(`/public/kiosk/${pin}/checkin`, { checkin_code: code.trim().toUpperCase() });
      setSlip(data);
      setCode('');
    } catch (e) {
      setErr(errMsg(e) || t('caseNotFoundForCode'));
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <div className="alo-public-header">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 36, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">
          {(lang === 'ar' && hospital?.name_ar ? hospital.name_ar : hospital?.name) || t('kiosk')}
        </span>
      </div>
      <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
    </div>
  );

  if (!paired) {
    return (
      <div className="wrap" style={{ maxWidth: 560, marginTop: 20 }}>
        {header}
        {/* DEC-073: Dropping Physical Tablet Kiosks -> Streamlined Hospital Reception Web Desk */}
        <div className="alo-info-banner is-info" style={{ padding: 16, marginBottom: 16 }}>
          <h3 style={{ margin: '0 0 6px', color: '#062B62' }}>
            ℹ️ {lang === 'ar' ? 'مكتب الاستقبال السحابي للمستشفى' : 'Hospital Reception Web Desk'}
          </h3>
          <p style={{ margin: '0 0 12px', fontSize: '0.9rem' }}>
            {lang === 'ar'
              ? 'تم استبدال أجهزة الكشك اللوحية بمكتب الاستقبال السحابي المباشر. يقوم موظفو الاستقبال بتسجيل وصول المرضى مباشرة عبر المتصفح.'
              : 'Physical tablet kiosk pairing has been retired. Clinic check-ins and queue management are conducted directly through the Hospital Reception Web Desk.'}
          </p>
          <a
            href="/hospital"
            className="alo-landing-btn-teal"
          >
            {lang === 'ar' ? 'الانتقال إلى مكتب الاستقبال' : 'Open Hospital Reception Desk →'}
          </a>
        </div>

        <section className="box">
          <h2>{t('pairKioskLegacy')}</h2>
          <p className="muted">{t('pairKioskDesc')}</p>
          <Msg err={err} />
          <form onSubmit={doPair}>
            <div style={{ margin: '12px 0' }}>
              <PasswordInput
                value={pin}
                onChange={e => setPin(e.target.value)}
                placeholder="123456"
                autoComplete="off"
              />
            </div>
            <button type="submit" disabled={busy || pin.length < 4} style={{ width: '100%', padding: 12 }}>
              {busy ? t('loading') : t('pairTabletBtn')}
            </button>
          </form>
        </section>
      </div>
    );
  }

  if (slip) {
    return (
      <div className="wrap" style={{ maxWidth: 520, marginTop: 30 }}>
        {header}
        <section className="box" style={{ textAlign: 'center', padding: 24 }}>
          <h2>{t('queueSlip')}</h2>
          <p className="muted">{hospital?.name} · {translateDynamic(hospital?.city, lang)}</p>
          <div style={{ fontSize: 64, fontWeight: 800, letterSpacing: 4, margin: '20px 0', border: '3px solid #000', padding: 16 }} dir="ltr">
            {slip.queue_number}
          </div>
          <p><strong>{slip.patient_name}</strong></p>
          <p className="muted">{t('clinicRoom')}: {slip.doctor_name || t('assignedConsultation')}</p>
          <p className="muted">{t('estimatedWait')}: ~{slip.estimated_wait_min} {t('minutes')}</p>
          <p style={{ marginTop: 20 }}>
            <span className="badge">{t('codeLabel')}: <span dir="ltr">{slip.checkin_code}</span></span>
          </p>
          <p className="muted" style={{ fontSize: 13, marginTop: 16 }}>
            {t('autoResetTimer', { seconds: resetTimer })}
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
            <button onClick={() => window.print()} className="btn">{t('print')}</button>
            <button onClick={() => setSlip(null)}>{t('finishDoneBtn')}</button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="wrap" style={{ maxWidth: 520, marginTop: 30 }}>
      {header}
      <section className="box" style={{ textAlign: 'center', padding: 24 }}>
        <h1>{t('kiosk')}</h1>
        <p className="muted">{t('kioskDesc')}</p>
        <Msg err={err} />
        <form onSubmit={doCheckin} style={{ marginTop: 20 }}>
          <input
            type="text"
            maxLength={6}
            placeholder="ABC789"
            dir="ltr"
            value={code}
            onChange={e => setCode(e.target.value.toUpperCase())}
            style={{ fontSize: 32, textAlign: 'center', letterSpacing: 8, textTransform: 'uppercase', padding: 12, margin: '16px 0' }}
          />
          <button type="submit" disabled={busy || code.trim().length !== 6} style={{ width: '100%', padding: 14, fontSize: 16, fontWeight: 700 }}>
            {busy ? t('loading') : t('checkinBtn')}
          </button>
        </form>
        <div style={{ marginTop: 24 }}>
          <button className="btn" onClick={() => { setPaired(false); localStorage.removeItem('alodoc_kiosk_pin'); }}>
            {t('resetKioskPin')}
          </button>
        </div>
      </section>
    </div>
  );
}
