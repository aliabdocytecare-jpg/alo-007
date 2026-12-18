// DEC-056 / DEC-062: Real-Time Fullscreen Waiting Room TV Display Feed with Instant SSE & Web Audio Chime
import { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useI18n, translateDynamic } from '../../lib/i18n';

function playAirportChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // First tone (C5 - 523.25 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(523.25, now);
    gain1.gain.setValueAtTime(0.25, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.45);

    // Second tone (E5 - 659.25 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(659.25, now + 0.22);
    gain2.gain.setValueAtTime(0.25, now + 0.22);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.22);
    osc2.stop(now + 0.75);
  } catch (err) {
    // AudioContext blocked without user interaction; fail silently
  }
}

export default function WaitingScreen() {
  const { pin } = useParams();
  const { t, toggle, lang } = useI18n();
  const [data, setData] = useState(null);
  const [timeStr, setTimeStr] = useState('');
  const [isLive, setIsLive] = useState(false);
  const prevCallingRef = useRef([]);

  const activePin = pin || localStorage.getItem('alodoc_kiosk_pin') || '123456';

  const handleNewData = (fresh) => {
    if (!fresh) return;
    setData(fresh);

    const freshCalling = (fresh.now_calling || fresh.calling || []).map(c => c.queue_number);
    const prevCalling = prevCallingRef.current;

    // Check if new ticket was called
    const hasNewTicket = freshCalling.some(num => !prevCalling.includes(num));
    if (fresh.just_called || hasNewTicket) {
      playAirportChime();
    }
    prevCallingRef.current = freshCalling;
  };

  const pollFeed = () => {
    api.get(`/public/screen/${activePin}/waiting`)
      .then(r => handleNewData(r.data))
      .catch(() => {});
  };

  useEffect(() => {
    pollFeed();

    // Setup real-time Server-Sent Events (SSE)
    let es = null;
    try {
      es = new EventSource(`/api/v1/public/screen/${activePin}/waiting/stream`);
      es.onopen = () => setIsLive(true);
      es.onmessage = (e) => {
        try {
          const parsed = JSON.parse(e.data);
          handleNewData(parsed);
          setIsLive(true);
        } catch (err) {}
      };
      es.onerror = () => {
        setIsLive(false);
      };
    } catch (e) {
      setIsLive(false);
    }

    // Interval fallback in case of connection drop
    const iv = setInterval(pollFeed, 15_000);

    return () => {
      clearInterval(iv);
      if (es) es.close();
    };
  }, [activePin]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTimeStr(now.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    };
    updateClock();
    const clk = setInterval(updateClock, 1000);
    return () => clearInterval(clk);
  }, []);

  const calling = data?.now_calling || data?.calling || [];
  const waiting = data?.waiting_queue || data?.waiting || [];

  const hospDisplayName = (lang === 'ar' && (data?.hospital_name_ar || data?.hospital?.name_ar))
    ? (data.hospital_name_ar || data.hospital.name_ar)
    : (data?.hospital_name || data?.hospital?.name || 'ALODOC CLINIC');

  return (
    <div style={{ minHeight: '100vh', background: '#F4F8FC', color: '#062B62', padding: '20px 24px', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, borderBottom: '2px solid #D9E3EF', background: '#FFFFFF', padding: '16px 20px', borderRadius: 14, boxShadow: '0 4px 14px rgba(6, 43, 98, 0.06)' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.3rem, 2.8vw, 1.9rem)', color: '#062B62' }}>{hospDisplayName}</h1>
            {isLive && (
              <span className="alo-status-pill is-success" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#059669' }} />
                {t('realtimeBadge')}
              </span>
            )}
          </div>
          <p className="muted" style={{ margin: '4px 0 0 0', fontSize: '0.98rem' }}>{translateDynamic(data?.city || data?.hospital?.city, lang) || t('dayClinicServices')}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 'clamp(1.4rem, 3vw, 2.1rem)', fontWeight: 800, fontFamily: 'monospace', color: '#037B7E' }} dir="ltr">{timeStr}</div>
          <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
        </div>
      </header>

      <main className="alo-waiting-grid">
        {/* Left Column: NOW CALLING */}
        <section className="box" style={{ padding: 24, margin: 0, borderTop: '4px solid #037B7E' }}>
          <h2 style={{ fontSize: '1.35rem', margin: '0 0 16px 0', borderBottom: '1px solid #D9E3EF', paddingBottom: 10 }}>
            {t('nowCalling')}
          </h2>
          {!calling.length && (
            <p className="muted" style={{ fontSize: '1.05rem', textAlign: 'center', margin: '40px 0' }}>
              {t('noPatientsCalledScreen')}
            </p>
          )}
          {calling.map((c, i) => (
            <div key={i} style={{ borderRadius: 14, padding: 24, marginBottom: 16, background: 'linear-gradient(135deg, #062B62 0%, #037B7E 100%)', color: '#fff', boxShadow: '0 8px 22px rgba(6, 43, 98, 0.16)' }}>
              <div style={{ fontSize: 'clamp(2.5rem, 6vw, 4.2rem)', fontWeight: 900, letterSpacing: 4, lineHeight: 1.05 }} dir="ltr">
                {c.queue_number}
              </div>
              <div style={{ fontSize: '1.2rem', marginTop: 8, opacity: 0.95, fontWeight: 600 }}>
                {c.doctor_name || t('consultationClinic')}
              </div>
            </div>
          ))}
        </section>

        {/* Right Column: WAITING QUEUE */}
        <section className="box" style={{ padding: 24, margin: 0, borderTop: '4px solid #1E548F' }}>
          <h2 style={{ fontSize: '1.35rem', margin: '0 0 16px 0', borderBottom: '1px solid #D9E3EF', paddingBottom: 10 }}>
            {t('waitingQueue')} ({waiting.length})
          </h2>
          {!waiting.length && (
            <p className="muted" style={{ fontSize: '1.05rem', textAlign: 'center', margin: '40px 0' }}>
              {t('noItems')}
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 14 }}>
            {waiting.map((w, i) => (
              <div key={i} className="alo-waiting-kiosk-code" style={{ textAlign: 'center', padding: 14 }}>
                <div style={{ fontSize: '1.9rem', fontWeight: 800, color: '#062B62' }} dir="ltr">{w.queue_number}</div>
                <div className="muted" style={{ fontSize: '0.82rem', marginTop: 4 }}>~{w.estimated_wait_min} {t('minUnit')}</div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer style={{ borderTop: '1px solid #D9E3EF', marginTop: 24, paddingTop: 12, textAlign: 'center', fontSize: '0.88rem' }}>
        <p className="muted">{t('waitingScreenFooter')}</p>
      </footer>
    </div>
  );
}
