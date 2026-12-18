import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateDynamic, dirArrow } from '../../lib/i18n';
import { Msg } from '../../components/ui';
import CaseStepper from '../../components/CaseStepper';

const NURSE_CHAT_TOKEN_KEY = 'alodoc_nurse_chat_token';

const SERVICE_CARDS = [
  {
    id: 'medical-consultation',
    num: 1,
    title: 'Medical Consultation',
    titleAr: 'استشارة طبية',
    desc: 'Walk-in hospital visit or online video/voice consultation',
    descAr: 'استشارة حضورية في المستشفى أو استشارة أونلاين صوت/فيديو',
    icon: '🩺',
    iconBg: '#e6f4f1',
    iconColor: '#0f766e',
    active: true,
    isConsultationSelector: true
  },
  {
    id: 'medical-opinions',
    num: 2,
    title: 'International Medical Opinion',
    titleAr: 'الرأي الطبي الدولي',
    desc: 'Expert second opinion from international specialists',
    descAr: 'رأي طبي ثانٍ من استشاريين دوليين',
    icon: '🌍',
    iconBg: '#e8effc',
    iconColor: '#2563eb',
    active: true,
    target: '/book?type=GMO',
    loginUrl: '/login?tab=patient&redirect=%2Fbook%3Ftype%3DGMO'
  },
  {
    id: 'talk-to-nurse',
    num: 3,
    title: 'Not sure? Talk to the nurse',
    titleAr: 'لست متأكدًا؟ تحدث مع الممرضة',
    desc: 'We call you and choose for you',
    descAr: 'نتصل بك ونختار الخدمة المناسبة لك',
    icon: '📞',
    iconBg: '#fce7f3',
    iconColor: '#be185d',
    active: true,
    isNurseEnquiry: true
  },
  {
    id: 'tests-diagnostics',
    num: 4,
    title: 'Tests & Diagnostics',
    titleAr: 'الفحوصات والتشخيص',
    desc: 'Lab tests, scans and diagnosis',
    descAr: 'تحاليل مخبرية وأشعة وتشخيص',
    icon: '🧪',
    iconBg: '#fdf2e9',
    iconColor: '#c2410c',
    active: false
  },
  {
    id: 'home-tests',
    num: 5,
    title: 'Home Tests',
    titleAr: 'الفحوصات المنزلية',
    desc: 'Tests and nursing at home',
    descAr: 'فحوصات وتمريض في المنزل',
    icon: '🏠',
    iconBg: '#edf7e8',
    iconColor: '#15803d',
    active: false
  },
  {
    id: 'therapy-rehab',
    num: 6,
    title: 'Therapy & Rehabilitation',
    titleAr: 'العلاج الطبيعي والتأهيل',
    desc: 'Physiotherapy, recovery and hijama',
    descAr: 'علاج طبيعي وتأهيل وحجامة',
    icon: '〰️',
    iconBg: '#f3e8ff',
    iconColor: '#7e22ce',
    active: false
  },
  {
    id: 'skin-dermatology',
    num: 7,
    title: 'Skin & Dermatology',
    titleAr: 'الجلدية والتجميل',
    desc: 'Skin consultations and treatments',
    descAr: 'استشارات وعلاجات جلدية',
    icon: '💧',
    iconBg: '#fef9c3',
    iconColor: '#a16207',
    active: false
  },
  {
    id: 'dental-care',
    num: 8,
    title: 'Dental Care',
    titleAr: 'رعاية الأسنان',
    desc: 'Dentists, clinics and treatments',
    descAr: 'أطباء وعيادات وعلاجات الأسنان',
    icon: '🦷',
    iconBg: '#e0f2fe',
    iconColor: '#0369a1',
    active: false
  }
];

export default function Home() {
  const { t, lang, toggle } = useI18n();
  const { session, logout } = useAuth();
  const nav = useNavigate();

  const [cases, setCases] = useState([]);
  const [walkinBookings, setWalkinBookings] = useState([]);
  const [search, setSearch] = useState('');
  const [showConsultModal, setShowConsultModal] = useState(false);
  const [showNurseModal, setShowNurseModal] = useState(false);
  const [enquiry, setEnquiry] = useState({
    full_name: session?.profile?.full_name || '',
    phone: session?.profile?.phone || '',
    question: ''
  });
  const [enquiryErr, setEnquiryErr] = useState('');
  const [chatToken, setChatToken] = useState(() => localStorage.getItem(NURSE_CHAT_TOKEN_KEY) || '');
  const [liveChat, setLiveChat] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages.length, showNurseModal]);

  useEffect(() => {
    if (!chatToken) {
      setLiveChat(null);
      setChatMessages([]);
      return;
    }
    let cancelled = false;
    api.get(`/public/nurse-chat/${chatToken}`)
      .then(r => {
        if (cancelled) return;
        setLiveChat(r.data.chat);
        setChatMessages(r.data.messages || []);
      })
      .catch(() => {
        if (cancelled) return;
        localStorage.removeItem(NURSE_CHAT_TOKEN_KEY);
        setChatToken('');
        setLiveChat(null);
        setChatMessages([]);
      });
    return () => { cancelled = true; };
  }, [chatToken]);

  useEffect(() => {
    if (!chatToken) return;
    const es = new EventSource(`/api/v1/public/nurse-chat/${chatToken}/stream`);
    es.onmessage = (e) => {
      try {
        const payload = JSON.parse(e.data);
        if (payload.type === 'snapshot') {
          if (payload.chat) setLiveChat(payload.chat);
          if (Array.isArray(payload.messages)) setChatMessages(payload.messages);
          return;
        }
        if (payload.chat) setLiveChat(payload.chat);
        if (payload.message) {
          setChatMessages(prev => (
            prev.some(m => m.id === payload.message.id) ? prev : [...prev, payload.message]
          ));
        }
      } catch { /* ignore */ }
    };
    return () => es.close();
  }, [chatToken]);

  useEffect(() => {
    if (session?.kind === 'patient') {
      api.get('/cases').then(r => setCases(r.data || [])).catch(() => {});
      api.get('/walkin-bookings').then(r => setWalkinBookings(r.data?.bookings || [])).catch(() => {});
      setEnquiry(prev => ({
        ...prev,
        full_name: prev.full_name || session?.profile?.full_name || '',
        phone: prev.phone || session?.profile?.phone || ''
      }));
    } else {
      setCases([]);
      setWalkinBookings([]);
    }
  }, [session]);

  const activeCase = (cases || []).find(c => !['COMPLETED', 'CANCELLED'].includes(c.status));
  const activeWalkin = (walkinBookings || []).find(b => !['completed', 'cancelled'].includes(b.status) && b.arrival_status !== 'done');
  const q = search.trim().toLowerCase();
  const visibleCards = SERVICE_CARDS.filter(c =>
    !q ||
    c.title.toLowerCase().includes(q) ||
    c.desc.toLowerCase().includes(q) ||
    c.titleAr.includes(q) ||
    c.descAr.includes(q)
  );

  const navigateWithPatientGate = (targetPath) => {
    setShowConsultModal(false);
    if (session?.kind === 'patient') {
      nav(targetPath);
    } else {
      nav(`/login?redirect=${encodeURIComponent(targetPath)}`);
    }
  };

  const handleCardClick = (card) => {
    if (!card.active) return;
    if (card.isConsultationSelector) {
      setShowConsultModal(true);
      return;
    }
    if (card.isNurseEnquiry) {
      setEnquiryErr('');
      setShowNurseModal(true);
      return;
    }
    navigateWithPatientGate(card.target);
  };

  const startLiveNurseChat = async (e) => {
    e?.preventDefault();
    setEnquiryErr('');
    setChatBusy(true);
    try {
      const { data } = await api.post('/public/nurse-chat/start', {
        full_name: enquiry.full_name,
        phone: enquiry.phone,
        message: enquiry.question
      });
      localStorage.setItem(NURSE_CHAT_TOKEN_KEY, data.chat_token);
      setChatToken(data.chat_token);
      setLiveChat(data.chat);
      setChatMessages(data.messages || []);
      setEnquiry(prev => ({ ...prev, question: '' }));
    } catch (e2) {
      setEnquiryErr(errMsg(e2));
    } finally {
      setChatBusy(false);
    }
  };

  const sendLiveNurseMessage = async (e) => {
    e?.preventDefault();
    const text = chatInput.trim();
    if (!text || !chatToken || chatBusy) return;
    setEnquiryErr('');
    setChatBusy(true);
    try {
      const { data } = await api.post(`/public/nurse-chat/${chatToken}/messages`, { body: text });
      setChatInput('');
      if (data.chat) setLiveChat(data.chat);
      if (data.message) {
        setChatMessages(prev => (prev.some(m => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
    } catch (e2) {
      setEnquiryErr(errMsg(e2));
    } finally {
      setChatBusy(false);
    }
  };

  const resetNurseChat = () => {
    localStorage.removeItem(NURSE_CHAT_TOKEN_KEY);
    setChatToken('');
    setLiveChat(null);
    setChatMessages([]);
    setChatInput('');
    setEnquiryErr('');
  };

  const isAr = lang === 'ar';

  return (
    <div className="alo-landing-shell">
      <header className="alo-landing-hero">
        <div className="alo-landing-topbar">
          <div className="alo-landing-brand">
            <img
              src="/brand/alo-doctor-logo-on-dark.svg"
              alt="ALO DOCTOR"
              style={{ height: 40, minWidth: 165, width: 'auto', display: 'block' }}
            />
          </div>
          <div className="alo-landing-actions">
            <button type="button" className="alo-landing-pill" onClick={toggle}>
              {t('language')}
            </button>
            {session?.kind === 'patient' ? (
              <>
                <Link className="alo-landing-pill" to="/cases">{t('myCases')}</Link>
                <button type="button" className="alo-landing-pill" onClick={async () => { await logout(); nav('/'); }}>
                  {t('logout')}
                </button>
              </>
            ) : (
              <Link className="alo-landing-pill alo-landing-pill-solid" to="/login">
                {isAr ? 'دخول المريض' : 'Patient Login'}
              </Link>
            )}
          </div>
        </div>

        <h1 className="alo-landing-title">
          {session?.kind === 'patient'
            ? `${t('welcome')}, ${session.profile?.full_name || ''}`
            : (isAr ? 'رعايتك الصحية، في مكان واحد' : 'Your healthcare, all in one place')}
        </h1>
        <p className="alo-landing-subtitle">
          {isAr ? 'ما الخدمة الصحية التي تحتاجها اليوم؟' : 'What healthcare service do you need?'}
        </p>

        <div className="alo-landing-search-wrap">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <button
              type="button"
              className="alo-landing-pill alo-landing-pill-solid"
              onClick={() => navigateWithPatientGate('/book?type=WALK_IN')}
            >
              🏥 {isAr ? 'استشارة حضورية (مستشفى)' : 'Walk-in Consultation'}
            </button>
            <button
              type="button"
              className="alo-landing-pill alo-landing-pill-solid"
              onClick={() => navigateWithPatientGate('/book?type=CONSULTATION')}
            >
              💻 {isAr ? 'استشارة أونلاين' : 'Online Consultation'}
            </button>
            <button
              type="button"
              className="alo-landing-pill"
              onClick={() => handleCardClick(SERVICE_CARDS[1])}
            >
              🌍 {isAr ? 'رأي طبي دولي' : 'International Opinion'}
            </button>
            <button
              type="button"
              className="alo-landing-pill"
              style={{ opacity: 0.72, cursor: 'default' }}
              title={isAr ? 'قريباً' : 'Coming Soon'}
              onClick={() => {}}
            >
              🏠 {isAr ? 'في المنزل' : 'At Home'}
            </button>
          </div>
          <div className="alo-landing-search-input-box">
            <span className="alo-landing-search-icon">🔍</span>
            <input
              type="text"
              className="alo-landing-search"
              placeholder={isAr ? 'ابحث عن خدمة طبية...' : 'Search doctors, tests, clinics, services...'}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </header>

      <main className="alo-landing-body">
        {activeCase && (
          <section className="alo-landing-tracker">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#0f766e', textTransform: 'uppercase' }}>
                  {isAr ? 'متابعة الحالة الجارية' : 'Active Case Live Tracking'}
                </div>
                <strong style={{ fontSize: 16 }}>
                  <span dir="ltr">{activeCase.case_number}</span> {activeCase.specialty ? `· ${translateDynamic(activeCase.specialty, lang)}` : ''}
                </strong>
              </div>
              <Link to={`/cases/${activeCase.id}`} className="alo-landing-btn-teal">
                {isAr ? 'عرض الحالة' : 'View Full Case'} {dirArrow('next', lang)}
              </Link>
            </div>
            <CaseStepper workflow={activeCase.workflow} status={activeCase.status} compact={false} />
          </section>
        )}

        {activeWalkin && (
          <section className="alo-landing-tracker" style={{ borderInlineStart: '4px solid #037B7E' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#037B7E', textTransform: 'uppercase' }}>
                  {isAr ? 'متابعة الحجز الحضوري بالمستشفى' : 'Active Walk-in Consultation'}
                </div>
                <strong style={{ fontSize: 16 }}>
                  <span dir="ltr">{activeWalkin.case_number}</span> · {isAr && activeWalkin.hospital?.name_ar ? activeWalkin.hospital.name_ar : (activeWalkin.hospital?.name || t('hospitalClinic'))}
                  {activeWalkin.requested_specialty ? ` · ${translateDynamic(activeWalkin.requested_specialty, lang)}` : ''}
                </strong>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {isAr ? 'رمز تسجيل الحضور:' : 'Check-in Code:'} <strong dir="ltr">{activeWalkin.checkin_code}</strong>
                  {activeWalkin.appointment_date ? ` · ${activeWalkin.appointment_date}` : ''}
                  {activeWalkin.appointment_time ? ` ${activeWalkin.appointment_time}` : ''}
                </div>
              </div>
              <Link to={`/p/${activeWalkin.checkin_code}`} className="alo-landing-btn-teal">
                {isAr ? 'متابعة الدور' : 'Track Queue'} {dirArrow('next', lang)}
              </Link>
            </div>
          </section>
        )}

        <div className="alo-landing-grid">
          {visibleCards.map(card => (
            <button
              key={card.id}
              type="button"
              onClick={() => handleCardClick(card)}
              className={`alo-service-card ${card.active ? 'is-active' : 'is-disabled'}`}
              disabled={!card.active}
            >
              <div className="alo-service-card-top">
                <span
                  className="alo-service-icon"
                  style={{ backgroundColor: card.iconBg, color: card.iconColor }}
                >
                  {card.icon}
                </span>
                {!card.active && (
                  <span className="alo-coming-soon-badge">{isAr ? 'قريباً' : 'Soon'}</span>
                )}
              </div>
              <h2 className="alo-service-title">{isAr ? card.titleAr : card.title}</h2>
              <p className="alo-service-desc">{isAr ? card.descAr : card.desc}</p>
            </button>
          ))}
        </div>
      </main>

      <nav className="alo-landing-bottom-nav">
        <Link to="/" className="alo-nav-item is-current">
          <span>🏠</span>
          <span>{isAr ? 'الرئيسية' : 'Home'}</span>
        </Link>
        <Link to={session?.kind === 'patient' ? '/cases?tab=upcoming' : '/login?tab=patient&redirect=%2Fcases%3Ftab%3Dupcoming'} className="alo-nav-item">
          <span>📅</span>
          <span>{isAr ? 'المواعيد' : 'Appointments'}</span>
        </Link>
        <Link to={session?.kind === 'patient' ? '/cases?tab=completed' : '/login?tab=patient&redirect=%2Fcases%3Ftab%3Dcompleted'} className="alo-nav-item">
          <span>📋</span>
          <span>{isAr ? 'ملفي الصحي' : 'My Health'}</span>
        </Link>
        <Link to={session?.kind === 'patient' ? '/profile' : '/login?tab=patient&redirect=%2Fprofile'} className="alo-nav-item">
          <span>👤</span>
          <span>{isAr ? 'الحساب' : 'Profile'}</span>
        </Link>
      </nav>

      {!showNurseModal && liveChat && liveChat.status !== 'closed' && (
        <button
          type="button"
          className="alo-chat-fab"
          onClick={() => setShowNurseModal(true)}
        >
          💬 {isAr ? 'استكمال المحادثة مع الممرضة' : 'Resume Nurse Chat'}
        </button>
      )}

      {showConsultModal && (
        <div className="alo-modal-backdrop" onClick={() => setShowConsultModal(false)}>
          <div className="alo-modal-card" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h2 style={{ margin: 0, border: 'none', color: '#0d3b3e' }}>
                🩺 {isAr ? 'اختر نوع الاستشارة الطبية' : 'Select Consultation Type'}
              </h2>
              <button type="button" className="alo-modal-close" onClick={() => setShowConsultModal(false)}>✕</button>
            </div>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              {isAr
                ? 'اختر بين حجز زيارة حضورية في المستشفى أو استشارة عن بعد أونلاين مع طبيب.'
                : 'Choose between an in-person hospital visit or an online voice/video consultation with a doctor.'}
            </p>
            <div className="grid2" style={{ gap: 12, marginTop: 12 }}>
              <button
                type="button"
                className="alo-service-card is-active"
                style={{ textAlign: 'start', padding: 16 }}
                onClick={() => navigateWithPatientGate('/book?type=WALK_IN')}
              >
                <div className="alo-service-card-top">
                  <span className="alo-service-icon" style={{ backgroundColor: '#e0f2fe', color: '#0369a1' }}>🏥</span>
                </div>
                <h3 className="alo-service-title" style={{ marginTop: 8 }}>
                  {isAr ? 'استشارة حضورية (Walk-in)' : 'Walk-in Consultation'}
                </h3>
                <p className="alo-service-desc" style={{ marginBottom: 0 }}>
                  {isAr
                    ? 'اختر المستشفى والتخصص والطبيب واحجز موعدك الحضوري.'
                    : 'Select hospital, specialty, and doctor for an in-clinic visit.'}
                </p>
              </button>
              <button
                type="button"
                className="alo-service-card is-active"
                style={{ textAlign: 'start', padding: 16 }}
                onClick={() => navigateWithPatientGate('/book?type=CONSULTATION')}
              >
                <div className="alo-service-card-top">
                  <span className="alo-service-icon" style={{ backgroundColor: '#e6f4f1', color: '#0f766e' }}>💻</span>
                </div>
                <h3 className="alo-service-title" style={{ marginTop: 8 }}>
                  {isAr ? 'استشارة أونلاين (Online)' : 'Online Consultation'}
                </h3>
                <p className="alo-service-desc" style={{ marginBottom: 0 }}>
                  {isAr
                    ? 'اختر الطبيب واحصل على استشارة صوتية أو مرئية عبر Google Meet.'
                    : 'Choose an online doctor for voice or video consultation via Google Meet.'}
                </p>
              </button>
            </div>
          </div>
        </div>
      )}

      {showNurseModal && (
        <div className="alo-modal-backdrop" onClick={() => setShowNurseModal(false)}>
          <div className="alo-modal-card" style={{ maxWidth: liveChat ? 540 : 480 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ margin: 0, border: 'none', color: '#0d3b3e' }}>
                💬 {isAr ? 'تحدث مع الممرضة (محادثة مباشرة)' : 'Talk to the Nurse — Live Chat'}
              </h2>
              <button type="button" className="alo-modal-close" onClick={() => setShowNurseModal(false)}>✕</button>
            </div>

            {liveChat ? (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 12px', marginBottom: 10 }}>
                  <div style={{ fontSize: 13 }}>
                    <strong style={{ color: '#0f172a' }}>{liveChat.patient_name}</strong> · <span dir="ltr" style={{ color: '#475569' }}>{liveChat.patient_phone}</span>
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      {liveChat.chat_number} · {liveChat.status === 'closed'
                        ? (isAr ? 'تم إغلاق المحادثة' : 'Closed')
                        : liveChat.assigned_nurse_name
                          ? (isAr ? `متصل مع: ${liveChat.assigned_nurse_name}` : `Connected with ${liveChat.assigned_nurse_name}`)
                          : (isAr ? 'بانتظار رد الممرضة أو اتصالها…' : 'Waiting for nurse reply or call…')}
                    </div>
                  </div>
                  <span className={`alo-status-pill ${liveChat.status === 'closed' ? 'is-neutral' : 'is-info'}`}>
                    {liveChat.status === 'closed' ? (isAr ? 'مغلقة' : 'Closed') : (isAr ? '● مباشر' : '● Live')}
                  </span>
                </div>

                <Msg err={enquiryErr} />

                <div className="alo-chat-messages" style={{ maxHeight: 320, borderRadius: 10, border: '1px solid #e2e8f0' }}>
                  {chatMessages.map(m => {
                    const cls = m.sender_type === 'patient' ? 'is-outgoing' : m.sender_type === 'nurse' ? 'is-incoming' : 'is-system';
                    return (
                      <div key={m.id} className={`alo-chat-bubble ${cls}`}>
                        <div>{m.body}</div>
                        {m.sender_type !== 'system' && (
                          <div className="alo-chat-meta">
                            {m.sender_name || m.sender_type} · {fmtDate(m.created_at)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div ref={chatEndRef} />
                </div>

                {liveChat.status !== 'closed' ? (
                  <form className="alo-chat-composer" style={{ paddingLeft: 0, paddingRight: 0, marginTop: 8 }} onSubmit={sendLiveNurseMessage}>
                    <input
                      value={chatInput}
                      onChange={e => setChatInput(e.target.value)}
                      placeholder={isAr ? 'اكتب رسالتك للممرضة...' : 'Type your message...'}
                      disabled={chatBusy}
                      autoFocus
                    />
                    <button type="submit" className="alo-chat-send" disabled={!chatInput.trim() || chatBusy}>
                      {chatBusy ? '…' : (isAr ? 'إرسال' : 'Send')}
                    </button>
                  </form>
                ) : (
                  <div style={{ marginTop: 12, display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="muted" style={{ fontSize: 13 }}>
                      {isAr ? 'انتهت هذه المحادثة.' : 'This live chat has been closed.'}
                    </span>
                    <button type="button" className="alo-chat-send" onClick={resetNurseChat}>
                      {isAr ? 'بدء محادثة جديدة' : 'Start New Chat'}
                    </button>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTop: '1px solid #eef2f6', fontSize: 12 }}>
                  <span className="muted">
                    {isAr ? 'تحتاج حجز استشارة؟' : 'Ready to book a consultation?'}{' '}
                    <Link to="/book?type=CONSULTATION" onClick={() => setShowNurseModal(false)}>
                      {isAr ? 'احجز الآن' : 'Book Consultation'}
                    </Link>
                  </span>
                  {liveChat.status !== 'closed' && (
                    <button type="button" className="alo-link-btn" onClick={resetNurseChat} style={{ fontSize: 12, padding: 0 }}>
                      {isAr ? 'محادثة جديدة' : 'New Chat'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={startLiveNurseChat}>
                <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
                  {isAr
                    ? 'أدخل اسمك ورقم جوالك لبدء محادثة مباشرة هنا مع ممرضة ألو دكتور أو لتتصل بك.'
                    : 'Enter your name and mobile number. You can chat live right here with our ALO Nurse or receive a phone call.'}
                </p>
                <Msg err={enquiryErr} />
                <label>{isAr ? 'اسم المريض *' : 'Patient Name *'}</label>
                <input
                  required
                  value={enquiry.full_name}
                  onChange={e => setEnquiry({ ...enquiry, full_name: e.target.value })}
                  placeholder={isAr ? 'الاسم الكامل' : 'Enter your full name'}
                />
                <label>{isAr ? 'رقم الجوال *' : 'Mobile Number *'}</label>
                <input
                  required
                  dir="ltr"
                  value={enquiry.phone}
                  onChange={e => setEnquiry({ ...enquiry, phone: e.target.value })}
                  placeholder="+9665XXXXXXXX or +91XXXXXXXXXX"
                />
                <label>{isAr ? 'رسالتك أو استفسارك للممرضة (اختياري)' : 'Your Message / Question (Optional)'}</label>
                <textarea
                  value={enquiry.question}
                  onChange={e => setEnquiry({ ...enquiry, question: e.target.value })}
                  placeholder={isAr ? 'اكتب سؤالك أو الأعراض التي تشعر بها، أو ابدأ المحادثة مباشرة...' : 'Describe your question or symptoms, or start chatting right away...'}
                  style={{ minHeight: 80 }}
                />
                <div style={{ display: 'flex', gap: 10, marginTop: 14, alignItems: 'center' }}>
                  <button
                    type="submit"
                    disabled={chatBusy || !enquiry.full_name.trim() || !enquiry.phone.trim()}
                    className="alo-landing-btn-teal"
                  >
                    {chatBusy ? t('loading') : (isAr ? '💬 بدء المحادثة المباشرة' : '💬 Start Live Chat')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNurseModal(false)}
                    style={{ background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: 8, padding: '8px 16px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
