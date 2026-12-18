// Talk to Nurse — Dedicated Live Chat & Call Portal (Separate from Clinical Cases)
import { useEffect, useRef, useState } from 'react';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { Msg } from '../../components/ui';

const QUICK_REPLIES = {
  en: [
    { label: '👋 Greeting', text: 'Hello! I am an ALO Nurse. How can I help you today?' },
    { label: '📞 Calling now', text: 'I am calling your mobile number now.' },
    { label: '📅 Suggest booking', text: 'Based on your symptoms, I recommend booking an Online Consultation.' },
    { label: '📋 Ask symptoms', text: 'Please share any current symptoms or medical reports you have.' }
  ],
  ar: [
    { label: '👋 ترحيب', text: 'مرحبًا! معك ممرضة ألو دكتور. كيف يمكنني مساعدتك اليوم؟' },
    { label: '📞 أتصل الآن', text: 'سأتصل برقم جوالك الآن.' },
    { label: '📅 توصية بحجز', text: 'بناءً على الأعراض، أنصح بحجز استشارة طبية عبر الإنترنت.' },
    { label: '📋 طلب الأعراض', text: 'يرجى مشاركة الأعراض الحالية أو أي تقارير طبية لديك.' }
  ]
};

function initials(name) {
  return String(name || 'P')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() || '')
    .join('') || 'P';
}

export default function NurseChats() {
  const { lang, t } = useI18n();
  const isAr = lang === 'ar';

  const [filterStatus, setFilterStatus] = useState('open'); // 'open' | 'closed'
  const [search, setSearch] = useState('');
  const [chats, setChats] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeChat, setActiveChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [replyText, setReplyText] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const selectedIdRef = useRef(null);
  const msgEndRef = useRef(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const loadChats = async (statusArg = filterStatus) => {
    try {
      const { data } = await api.get(`/staff/nurse-chats?status=${statusArg}`);
      setChats(data.chats || []);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoadingList(false);
    }
  };

  const openChat = async (id) => {
    if (!id) return;
    setSelectedId(id);
    setErr('');
    setStatusNote('');
    try {
      const { data } = await api.get(`/staff/nurse-chats/${id}`);
      setActiveChat(data.chat);
      setMessages(data.messages || []);
      setChats(prev => prev.map(c => (c.id === id ? { ...c, unread_for_nurse: 0 } : c)));
    } catch (e) {
      setErr(errMsg(e));
    }
  };

  useEffect(() => {
    loadChats(filterStatus);
  }, [filterStatus]);

  // Live SSE stream for incoming patient chats and real-time messages
  useEffect(() => {
    const es = new EventSource('/api/v1/staff/nurse-chats/stream', { withCredentials: true });
    es.onmessage = (e) => {
      try {
        const payload = JSON.parse(e.data);
        if (payload.type === 'init') return;

        if (payload.chat) {
          const incoming = payload.chat;
          setChats(prev => {
            const exists = prev.some(c => c.id === incoming.id);
            if (filterStatus === 'open' && incoming.status === 'closed') {
              return prev.filter(c => c.id !== incoming.id);
            }
            if (filterStatus === 'closed' && incoming.status !== 'closed') {
              return prev.filter(c => c.id !== incoming.id);
            }
            const next = exists
              ? prev.map(c => (c.id === incoming.id ? { ...c, ...incoming } : c))
              : [incoming, ...prev];
            return [...next].sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
          });

          if (selectedIdRef.current === incoming.id) {
            setActiveChat(incoming);
          }
        }

        if (payload.message && selectedIdRef.current === payload.chatId) {
          setMessages(prev => (
            prev.some(m => m.id === payload.message.id) ? prev : [...prev, payload.message]
          ));
          if (payload.message.sender_type === 'patient') {
            api.get(`/staff/nurse-chats/${payload.chatId}`).catch(() => {});
          }
        }
      } catch { /* ignore malformed event */ }
    };

    return () => es.close();
  }, [filterStatus]);

  const sendMessage = async (e) => {
    e?.preventDefault();
    const text = replyText.trim();
    if (!text || !activeChat || sending) return;
    setSending(true);
    setErr('');
    try {
      const { data } = await api.post(`/staff/nurse-chats/${activeChat.id}/messages`, { body: text });
      setReplyText('');
      if (data.chat) setActiveChat(data.chat);
      if (data.message) {
        setMessages(prev => (prev.some(m => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
      loadChats(filterStatus);
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setSending(false);
    }
  };

  const updateCall = async (callStatus) => {
    if (!activeChat) return;
    setErr('');
    try {
      const { data } = await api.post(`/staff/nurse-chats/${activeChat.id}/call-status`, { call_status: callStatus });
      if (data.chat) setActiveChat(data.chat);
      if (data.message) {
        setMessages(prev => (prev.some(m => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
      setStatusNote(callStatus === 'calling'
        ? (isAr ? 'تم إشعار المريض' : 'Calling patient')
        : (isAr ? 'تم التحديث' : 'Call logged'));
      loadChats(filterStatus);
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  const closeChat = async () => {
    if (!activeChat) return;
    const note = window.prompt(isAr ? 'ملاحظة الإغلاق (اختياري):' : 'Resolution note (optional):') ?? '';
    setErr('');
    try {
      const { data } = await api.post(`/staff/nurse-chats/${activeChat.id}/close`, { resolution_note: note });
      if (data.chat) setActiveChat(data.chat);
      if (data.message) {
        setMessages(prev => (prev.some(m => m.id === data.message.id) ? prev : [...prev, data.message]));
      }
      setStatusNote(isAr ? 'تم الإغلاق' : 'Chat closed');
      loadChats(filterStatus);
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  const q = search.trim().toLowerCase();
  const filteredChats = chats.filter(c =>
    !q ||
    (c.patient_name || '').toLowerCase().includes(q) ||
    (c.patient_phone || '').toLowerCase().includes(q) ||
    (c.chat_number || '').toLowerCase().includes(q)
  );

  return (
    <div>
      <div className="alo-page-head">
        <div>
          <h1 style={{ margin: 0, border: 'none', padding: 0 }}>{t('talkToNurse')}</h1>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.86rem' }}>
            {isAr
              ? 'محادثات مباشرة واتصالات سريعة مع المرضى — منفصلة عن الحالات السريرية.'
              : 'Live patient chat and phone triage — separate from clinical cases.'}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => loadChats(filterStatus)}>{t('refresh')}</button>
      </div>

      <Msg err={err} />

      <div className="alo-chat-split">
        {/* Left Column: Clean Chat Queue */}
        <div className="alo-chat-list">
          <div style={{ padding: '12px', borderBottom: '1px solid #f1f5f9', background: '#ffffff' }}>
            <div className="alo-chat-segmented">
              <button
                type="button"
                className={filterStatus === 'open' ? 'is-active' : ''}
                onClick={() => setFilterStatus('open')}
              >
                {isAr ? 'النشطة' : 'Open'}
              </button>
              <button
                type="button"
                className={filterStatus === 'closed' ? 'is-active' : ''}
                onClick={() => setFilterStatus('closed')}
              >
                {isAr ? 'المغلقة' : 'Closed'}
              </button>
            </div>
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={isAr ? 'بحث بالاسم أو الجوال...' : 'Search name or phone...'}
              style={{ margin: 0, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', padding: '8px 10px' }}
            />
          </div>

          <div className="alo-chat-list-scroll">
            {loadingList && <p className="muted" style={{ padding: 14 }}>{t('loading')}</p>}
            {!loadingList && !filteredChats.length && (
              <p className="muted" style={{ padding: 16, textAlign: 'center', fontSize: '0.86rem' }}>
                {isAr ? 'لا توجد محادثات هنا حاليًا.' : 'No conversations here yet.'}
              </p>
            )}
            {filteredChats.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => openChat(c.id)}
                className={`alo-chat-item ${selectedId === c.id ? 'is-selected' : ''}`}
              >
                <span className="alo-chat-avatar">{initials(c.patient_name)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong style={{ fontSize: '0.92rem', color: '#0f172a' }}>{c.patient_name}</strong>
                    {c.unread_for_nurse > 0 && (
                      <span style={{ background: '#2563eb', color: '#fff', fontSize: '0.7rem', fontWeight: 700, padding: '1px 7px', borderRadius: 999 }}>
                        {c.unread_for_nurse}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 2 }} dir="ltr">
                    {c.patient_phone}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.last_message_preview || '—'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Right Column: Active Conversation & Call Controls */}
        <div className="alo-chat-pane">
          {!activeChat ? (
            <div style={{ padding: 36, textAlign: 'center', margin: 'auto', maxWidth: 340 }}>
              <div style={{ width: 52, height: 52, borderRadius: '50%', background: '#eff6ff', color: '#062B62', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, marginBottom: 12 }}>
                💬
              </div>
              <div style={{ fontWeight: 700, fontSize: '1rem', color: '#0f172a' }}>
                {isAr ? 'اختر محادثة للبدء' : 'Select a conversation'}
              </div>
              <p className="muted" style={{ fontSize: '0.86rem', marginTop: 6 }}>
                {isAr
                  ? 'يمكنك الدردشة مباشرة مع المريض أو الاتصال به على رقم جواله.'
                  : 'Reply in real time or call the patient directly from here.'}
              </p>
            </div>
          ) : (
            <>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', background: '#ffffff', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="alo-chat-avatar">{initials(activeChat.patient_name)}</span>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '1rem', color: '#0f172a' }}>{activeChat.patient_name}</strong>
                      <span style={{ fontSize: '0.74rem', color: '#64748b', background: '#f1f5f9', padding: '2px 8px', borderRadius: 999 }}>
                        {activeChat.chat_number}
                      </span>
                      <span className={`alo-status-pill ${activeChat.status === 'closed' ? 'is-neutral' : 'is-info'}`}>
                        {activeChat.status === 'closed' ? (isAr ? 'مغلقة' : 'Closed') : (isAr ? '● مباشر' : '● Live')}
                      </span>
                      {statusNote && (
                        <span style={{ fontSize: '0.74rem', color: '#475569' }}>· {statusNote}</span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: 2 }}>
                      <span dir="ltr">{activeChat.patient_phone}</span>
                      {activeChat.call_status && activeChat.call_status !== 'none' && (
                        <span>
                          {' · '}
                          {isAr ? 'المكالمة:' : 'Call:'}{' '}
                          {activeChat.call_status === 'calling'
                            ? (isAr ? 'جارٍ الاتصال' : 'Calling')
                            : activeChat.call_status === 'called'
                              ? (isAr ? 'تم الاتصال' : 'Called')
                              : activeChat.call_status}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <a
                    href={`tel:${activeChat.patient_phone}`}
                    onClick={() => updateCall('calling')}
                    className="btn"
                    style={{ background: '#eff6ff', borderColor: '#bfdbfe', color: '#1d4ed8', textDecoration: 'none', fontSize: '0.82rem', padding: '6px 12px', fontWeight: 600 }}
                  >
                    📞 {isAr ? 'اتصال' : 'Call Patient'}
                  </a>
                  {activeChat.status !== 'closed' && (
                    <>
                      <button
                        type="button"
                        className="btn"
                        style={{ fontSize: '0.82rem', padding: '6px 12px' }}
                        onClick={() => updateCall('called')}
                      >
                        {isAr ? 'تم الاتصال' : 'Mark Called'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ fontSize: '0.82rem', padding: '6px 12px', color: '#334155' }}
                        onClick={closeChat}
                      >
                        {isAr ? 'إغلاق' : 'Close Chat'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="alo-chat-messages">
                {messages.map(m => {
                  const cls = m.sender_type === 'nurse' ? 'is-outgoing' : m.sender_type === 'patient' ? 'is-incoming' : 'is-system';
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
                <div ref={msgEndRef} />
              </div>

              {activeChat.status !== 'closed' ? (
                <div>
                  <div className="alo-chat-quickbar">
                    {(QUICK_REPLIES[isAr ? 'ar' : 'en'] || QUICK_REPLIES.en).map((qr, i) => (
                      <button
                        key={i}
                        type="button"
                        className="alo-chat-chip"
                        onClick={() => setReplyText(qr.text)}
                      >
                        {qr.label}
                      </button>
                    ))}
                  </div>
                  <form className="alo-chat-composer" onSubmit={sendMessage}>
                    <input
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      placeholder={isAr ? 'اكتب ردك للمريض...' : 'Type a reply...'}
                      disabled={sending}
                    />
                    <button type="submit" className="alo-chat-send" disabled={!replyText.trim() || sending}>
                      {sending ? '…' : (isAr ? 'إرسال' : 'Send')}
                    </button>
                  </form>
                </div>
              ) : (
                <div style={{ padding: 12, textAlign: 'center', background: '#f8fafc', borderTop: '1px solid #f1f5f9', fontSize: '0.85rem', color: '#64748b' }}>
                  {isAr ? 'تم إغلاق هذه المحادثة.' : 'This conversation is closed.'}
                  {activeChat.resolution_note ? ` (${activeChat.resolution_note})` : ''}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
