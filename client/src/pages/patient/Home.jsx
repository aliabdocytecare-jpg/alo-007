import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { ActionButton, Msg } from '../../components/ui';
import CaseStepper from '../../components/CaseStepper';

const SERVICE_CARDS = [
  {
    id: 'doctor-services',
    num: 1,
    title: 'Doctor Services',
    titleAr: 'خدمات الأطباء',
    desc: 'Consultations and appointments',
    descAr: 'استشارات ومواعيد طبية',
    icon: '🩺',
    iconBg: '#e6f4f1',
    iconColor: '#0f766e',
    active: true,
    target: '/book?type=CONSULTATION',
    loginUrl: '/login?tab=hospital'
  },
  {
    id: 'medical-opinions',
    num: 2,
    title: 'Medical Opinions',
    titleAr: 'الآراء الطبية',
    desc: 'Local and international opinions',
    descAr: 'آراء طبية محلية ودولية',
    icon: '📄',
    iconBg: '#e8effc',
    iconColor: '#2563eb',
    active: true,
    target: '/book?type=GMO',
    loginUrl: '/login?tab=patient&redirect=%2Fbook%3Ftype%3DGMO'
  },
  {
    id: 'tests-diagnostics',
    num: 3,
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
    num: 4,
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
    num: 5,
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
    id: 'talk-to-nurse',
    num: 6,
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
  const [search, setSearch] = useState('');
  const [comingSoonCard, setComingSoonCard] = useState(null);
  const [showNurseModal, setShowNurseModal] = useState(false);
  const [enquiry, setEnquiry] = useState({
    full_name: session?.profile?.full_name || '',
    phone: session?.profile?.phone || '',
    question: ''
  });
  const [enquiryErr, setEnquiryErr] = useState('');
  const [enquiryDone, setEnquiryDone] = useState(null);

  useEffect(() => {
    if (session?.kind === 'patient') {
      api.get('/cases').then(r => setCases(r.data || [])).catch(() => {});
      setEnquiry(prev => ({
        ...prev,
        full_name: prev.full_name || session?.profile?.full_name || '',
        phone: prev.phone || session?.profile?.phone || ''
      }));
    } else {
      setCases([]);
    }
  }, [session]);

  const activeCase = (cases || []).find(c => !['COMPLETED', 'CANCELLED'].includes(c.status));
  const q = search.trim().toLowerCase();
  const visibleCards = SERVICE_CARDS.filter(c =>
    !q ||
    c.title.toLowerCase().includes(q) ||
    c.desc.toLowerCase().includes(q) ||
    c.titleAr.includes(q) ||
    c.descAr.includes(q)
  );

  const handleCardClick = (card) => {
    if (!card.active) {
      setComingSoonCard(card);
      return;
    }
    if (card.isNurseEnquiry) {
      setEnquiryErr('');
      setEnquiryDone(null);
      setShowNurseModal(true);
      return;
    }
    if (session?.kind === 'patient') {
      nav(card.target);
    } else {
      nav(`/login?portal=patient&redirect=${encodeURIComponent(card.target)}`);
    }
  };

  const submitNurseEnquiry = async () => {
    setEnquiryErr('');
    try {
      const { data } = await api.post('/public/nurse-enquiry', enquiry);
      setEnquiryDone(data);
      setEnquiry(prev => ({ ...prev, question: '' }));
    } catch (e) {
      setEnquiryErr(errMsg(e));
      throw e;
    }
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
              <>
                <Link className="alo-landing-pill alo-landing-pill-solid" to="/login?portal=patient">
                  {isAr ? 'دخول المريض' : 'Patient Login'}
                </Link>
                <Link className="alo-landing-pill" to="/login?portal=hospital">
                  {isAr ? 'دخول المستشفى' : 'Hospital Login'}
                </Link>
                <Link className="alo-landing-pill" to="/login?portal=staff">
                  {isAr ? 'دخول طاقم ألو' : 'ALO Staff'}
                </Link>
              </>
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
              onClick={() => handleCardClick(SERVICE_CARDS[0])}
            >
              💻 {isAr ? 'عن بعد (أونلاين)' : 'Remote (Online)'}
            </button>
            <button
              type="button"
              className="alo-landing-pill"
              onClick={() => handleCardClick(SERVICE_CARDS[1])}
            >
              🌍 {isAr ? 'رأي طبي دولي' : 'Medical Opinion'}
            </button>
            <button
              type="button"
              className="alo-landing-pill"
              onClick={() => setComingSoonCard({ title: 'Home Healthcare', titleAr: 'الرعاية المنزلية', desc: 'Home visits, lab sample collection, and nursing at home.', descAr: 'زيارات منزلية وسحب عينات وتمريض في المنزل.' })}
            >
              🏠 {isAr ? 'في المنزل' : 'At Home'}
            </button>
          </div>
          <span className="alo-landing-search-icon">🔍</span>
          <input
            type="text"
            className="alo-landing-search"
            placeholder={isAr ? 'ابحث عن خدمة طبية...' : 'Search doctors, tests, clinics, services...'}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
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
                  {activeCase.case_number} {activeCase.specialty ? `· ${activeCase.specialty}` : ''}
                </strong>
              </div>
              <Link to={`/cases/${activeCase.id}`} className="alo-landing-btn-teal">
                {isAr ? 'عرض الحالة ←' : 'View Full Case →'}
              </Link>
            </div>
            <CaseStepper workflow={activeCase.workflow} status={activeCase.status} compact={false} />
          </section>
        )}

        <div className="alo-landing-grid">
          {visibleCards.map(card => {
            const isLoggedInPatient = session?.kind === 'patient';
            const cardTitle = card.id === 'doctor-services' && isLoggedInPatient
              ? (isAr ? 'الاستشارة عبر الإنترنت' : 'Online Consultation')
              : (isAr ? card.titleAr : card.title);
            const cardDesc = card.id === 'doctor-services' && isLoggedInPatient
              ? (isAr ? 'استشارة فيديو مع مختص' : 'Video consultation with specialist')
              : (isAr ? card.descAr : card.desc);
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleCardClick(card)}
                className="alo-service-card is-active"
              >
                <div className="alo-service-card-top">
                  <span
                    className="alo-service-icon"
                    style={{ backgroundColor: card.iconBg, color: card.iconColor }}
                  >
                    {card.icon}
                  </span>
                </div>
                <h2 className="alo-service-title">{cardTitle}</h2>
                <p className="alo-service-desc">{cardDesc}</p>
              </button>
            );
          })}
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

      {comingSoonCard && (
        <div className="alo-modal-backdrop" onClick={() => setComingSoonCard(null)}>
          <div className="alo-modal-card" onClick={e => e.stopPropagation()} style={{ textAlign: 'center', maxWidth: 420 }}>
            <div style={{ fontSize: 36, marginBottom: 8 }}>{comingSoonCard.icon || '🩺'}</div>
            <span className="badge" style={{ marginBottom: 8, display: 'inline-block' }}>
              {isAr ? 'قريبًا' : 'Coming Soon'}
            </span>
            <h2 style={{ margin: '6px 0', border: 'none', color: '#062B62' }}>
              {isAr ? comingSoonCard.titleAr : comingSoonCard.title}
            </h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 16 }}>
              {isAr
                ? `${comingSoonCard.descAr} — نعمل على تفعيل هذه الخدمة قريبًا. يمكنك حجز استشارة أو التحدث مع الممرضة الآن.`
                : `${comingSoonCard.desc} — This service is launching soon. Meanwhile, you can book an Online Consultation or talk to our Nurse.`}
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="alo-landing-btn-teal"
                onClick={() => { setComingSoonCard(null); handleCardClick(SERVICE_CARDS[0]); }}
              >
                {isAr ? 'احجز استشارة الآن' : 'Book Online Consultation'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => { setComingSoonCard(null); handleCardClick(SERVICE_CARDS[5]); }}
              >
                {isAr ? 'تحدث مع الممرضة' : 'Talk to Nurse'}
              </button>
              <button type="button" className="btn" onClick={() => setComingSoonCard(null)}>
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showNurseModal && (
        <div className="alo-modal-backdrop" onClick={() => setShowNurseModal(false)}>
          <div className="alo-modal-card" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ margin: 0, border: 'none', color: '#0d3b3e' }}>
                📞 {isAr ? 'تحدث مع الممرضة' : 'Not sure? Talk to the nurse'}
              </h2>
              <button type="button" className="alo-modal-close" onClick={() => setShowNurseModal(false)}>✕</button>
            </div>
            <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
              {isAr
                ? 'أدخل اسمك ورقم جوالك وسؤالك، وسيتواصل معك فريق التمريض في ألو دكتور.'
                : 'Enter your name, mobile number, and question. Our ALO Nurse team will review it and contact you.'}
            </p>

            {enquiryDone ? (
              <div className="alo-enquiry-success">
                <div style={{ fontSize: 28, marginBottom: 6 }}>✓</div>
                <strong>{isAr ? 'تم إرسال استفسارك بنجاح' : 'Your enquiry has been submitted!'}</strong>
                <p style={{ margin: '8px 0' }}>
                  {isAr ? 'رقم الحالة:' : 'Case ID:'} <strong style={{ color: '#0d3b3e' }}>{enquiryDone.case_number}</strong>
                </p>
                <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
                  {isAr
                    ? 'تم إرسال سؤالك إلى بوابة الممرضة. سيتصل بك فريقنا قريبًا.'
                    : 'Your question is now visible in the ALO Nurse portal. A nurse will call you shortly.'}
                </p>
                <button
                  type="button"
                  className="alo-landing-btn-teal"
                  onClick={() => setShowNurseModal(false)}
                >
                  {isAr ? 'إغلاق' : 'Done'}
                </button>
              </div>
            ) : (
              <div>
                <Msg err={enquiryErr} />
                <label>{isAr ? 'اسم المريض *' : 'Patient Name *'}</label>
                <input
                  value={enquiry.full_name}
                  onChange={e => setEnquiry({ ...enquiry, full_name: e.target.value })}
                  placeholder={isAr ? 'الاسم الكامل' : 'Enter your full name'}
                />
                <label>{isAr ? 'رقم الجوال *' : 'Mobile Number *'}</label>
                <input
                  dir="ltr"
                  value={enquiry.phone}
                  onChange={e => setEnquiry({ ...enquiry, phone: e.target.value })}
                  placeholder="+9665XXXXXXXX or +91XXXXXXXXXX"
                />
                <label>{isAr ? 'سؤالك للممرضة *' : 'Your Question for the Nurse *'}</label>
                <textarea
                  value={enquiry.question}
                  onChange={e => setEnquiry({ ...enquiry, question: e.target.value })}
                  placeholder={isAr ? 'اكتب سؤالك أو الأعراض التي تشعر بها...' : 'Describe your question or symptoms...'}
                  style={{ minHeight: 90 }}
                />
                <div style={{ display: 'flex', gap: 10, marginTop: 14, alignItems: 'center' }}>
                  <ActionButton
                    onClick={submitNurseEnquiry}
                    okText="Submitted"
                    disabled={!enquiry.full_name.trim() || !enquiry.phone.trim() || !enquiry.question.trim()}
                    className="alo-landing-btn-teal"
                  >
                    {isAr ? 'إرسال للممرضة' : 'Submit to Nurse'}
                  </ActionButton>
                  <button type="button" onClick={() => setShowNurseModal(false)}>
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
