// Shared text-UI primitives (DEC-004). Every visible button functions (P3).
import { Component, useEffect, useRef, useState } from 'react';
import { api, errMsg, fmtDate } from '../lib/api';
import { useI18n, translateStatus, translateRole, translateDocCategory, translateTimelineNote } from '../lib/i18n';

// DEC-040: crash fallback — a render exception must never white-screen the portal.
// Bilingual static copy: the i18n provider itself may be what crashed.
export class ErrorBoundary extends Component {
  state = { err: null };
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error('UI crash:', err, info); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="wrap">
        <section className="box">
          <h1>Something went wrong / حدث خطأ غير متوقع</h1>
          <p className="muted">Your data is safe. Reload the page to continue. / بياناتك محفوظة. أعد تحميل الصفحة للمتابعة.</p>
          <div className="row">
            <button onClick={() => window.location.reload()}>Reload / إعادة تحميل</button>
            <a className="btn" href="/">Home / الرئيسية</a>
          </div>
        </section>
      </div>
    );
  }
}

export function Msg({ err, ok }) {
  if (!err && !ok) return null;
  return <div className={`msg ${err ? 'err' : 'ok'}`}>{err || ok}</div>;
}

export function Field({ label, children, style }) {
  return (<div className="alo-field" style={style}><label>{label}</label>{children}</div>);
}

export function PasswordInput({
  value,
  onChange,
  placeholder,
  dir = 'ltr',
  required = false,
  disabled = false,
  autoComplete = 'current-password',
  className = '',
  style = {}
}) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%', ...style }}>
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        dir={dir}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        className={className}
        style={{ width: '100%', paddingInlineEnd: '38px', paddingInlineStart: '12px', boxSizing: 'border-box' }}
      />
      <button
        type="button"
        onClick={() => setShow(s => !s)}
        aria-label={show ? t('hidePassword') : t('showPassword')}
        title={show ? t('hidePassword') : t('showPassword')}
        tabIndex={-1}
        style={{
          position: 'absolute',
          right: dir === 'ltr' ? '6px' : 'auto',
          left: dir === 'rtl' ? '6px' : 'auto',
          background: 'transparent',
          border: 'none',
          padding: '4px 6px',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#666',
          lineHeight: 1
        }}
      >
        {show ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
            <line x1="1" y1="1" x2="23" y2="23"/>
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        )}
      </button>
    </div>
  );
}

const STATUS_TONE_MAP = {
  COMPLETED: 'is-success', completed: 'is-success', done: 'is-success', dispensed: 'is-success',
  verified: 'is-success', amended: 'is-success', resulted: 'is-success', active: 'is-success',
  confirmed: 'is-success', approved: 'is-success', coordinated: 'is-success',
  IN_PROGRESS: 'is-info', APPOINTMENT_SCHEDULED: 'is-info', SPECIALIST_ASSIGNED: 'is-info',
  UNDER_MEDICAL_REVIEW: 'is-info', in_clinic: 'is-info', arrived: 'is-info', in_consultation: 'is-info',
  dispatched: 'is-info', collected: 'is-info', scheduled: 'is-info',
  ADDITIONAL_INFO_REQUIRED: 'is-warning', FOLLOW_UP: 'is-warning', REPORT_SUBMITTED: 'is-warning',
  pending_lab: 'is-warning', pending_pharmacy: 'is-warning', pending_nurse_followup: 'is-warning',
  urgent: 'is-warning', proposed: 'is-warning', partial: 'is-warning', partially_fulfilled: 'is-warning',
  CANCELLED: 'is-danger', cancelled: 'is-danger', declined: 'is-danger', stat: 'is-danger',
  critical: 'is-danger', no_show: 'is-danger', abnormal: 'is-alert',
};

export function StatusBadge({ status }) {
  const { lang } = useI18n();
  const tone = STATUS_TONE_MAP[status] || STATUS_TONE_MAP[String(status || '').toLowerCase()] || 'is-neutral';
  return <span className={`alo-status-pill ${tone}`}>{translateStatus(status, lang)}</span>;
}

export function Timeline({ events, internal = false }) {
  const { lang, t } = useI18n();
  if (!events?.length) return <p className="muted">{t('noItems')}</p>;
  return (
    <ul className="timeline">
      {events.map(e => (
        <li key={e.id}>
          <strong>
            {internal
              ? `${e.from_status ? translateStatus(e.from_status, lang) : '—'} → ${e.to_status ? translateStatus(e.to_status, lang) : '—'}`
              : (lang === 'ar' ? (e.message_ar || translateStatus(e.to_status, 'ar')) : (e.message_en || translateStatus(e.to_status, 'en')))}
          </strong>
          {internal && e.actor_role && <span className="muted"> [{translateRole(e.actor_role, lang)}]</span>}
          {e.note && <div className="muted">{translateTimelineNote(e.note, lang)}</div>}
          <div className="muted">{fmtDate(e.created_at)}</div>
        </li>
      ))}
    </ul>
  );
}

export const DOC_CATEGORIES = ['Medical Report', 'Lab Result', 'Imaging', 'Prescription', 'ID Document', 'Other'];
const CAT_KEYS = { 'Medical Report': 'catReport', 'Lab Result': 'catLab', 'Imaging': 'catImaging', 'Prescription': 'catRx', 'ID Document': 'catId', 'Other': 'catOther' };

export function DocumentList({ caseId, documents, canDelete = false, onChanged }) {
  const { t, lang } = useI18n();
  const [err, setErr] = useState('');
  const del = async id => {
    try { await api.delete(`/cases/${caseId}/documents/${id}`); onChanged?.(); }
    catch (e) { setErr(errMsg(e)); }
  };
  return (
    <div>
      <Msg err={err} />
      {!documents?.length && <p className="muted">{t('noItems')}</p>}
      {!!documents?.length && (
        <div className="alo-table-wrap">
          <table className="alo-table">
            <thead><tr><th>{t('name')}</th><th>{t('category')}</th><th>{t('created')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>
              {documents.map(d => (
                <tr key={d.id}>
                  <td><strong>{d.file_name}</strong></td>
                  <td>{translateDocCategory(d.category, lang)}</td>
                  <td dir="ltr">{fmtDate(d.created_at)}</td>
                  <td className="row">
                    <a className="btn btn-sm" href={`/api/v1/cases/${caseId}/documents/${d.id}`} target="_blank" rel="noreferrer">{t('open')}</a>
                    {canDelete && <button className="btn btn-danger btn-sm" aria-label="Remove document" onClick={() => del(d.id)}>×</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function FileUploader({ caseId, onUploaded, multiple = true }) {
  const { t } = useI18n();
  const [files, setFiles] = useState([]);
  const [category, setCategory] = useState('Medical Report');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const doUpload = async () => {
    if (!files.length) return;
    setBusy(true); setErr(''); setOk('');
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        fd.append('category', category);
        await api.post(`/cases/${caseId}/documents`, fd);
      }
      setOk(`${t('uploaded')}: ${files.length}`);
      setFiles([]);
      onUploaded?.();
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  return (
    <div className="no-print">
      <Field label={t('files')}>
        <div className="alo-upload-drop">
          <input id="uploader-files" type="file" multiple={multiple} accept=".pdf,.jpg,.jpeg,.png,.docx" style={{ display: 'none' }}
            onChange={e => setFiles(Array.from(e.target.files || []))} />
          <label className="btn" htmlFor="uploader-files">{t('chooseFiles')}</label>
          <span className="muted">{files.length ? files.map(f => f.name).join(', ') : t('noFileChosen')}</span>
        </div>
      </Field>
      <Field label={t('category')}>
        <select data-testid="doc-category" value={category} onChange={e => setCategory(e.target.value)}>
          {DOC_CATEGORIES.map(c => <option key={c} value={c}>{t(CAT_KEYS[c])}</option>)}
        </select>
      </Field>
      <div className="row" style={{ marginTop: 8 }}>
        <button onClick={doUpload} disabled={busy || !files.length}>{busy ? t('loading') : t('upload')}</button>
      </div>
      <Msg err={err} ok={ok} />
    </div>
  );
}

// Inline preview for review/staff views: PDF iframe, image inline, others download.
export function DocPreview({ url, doc }) {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  // DEC-030: click-to-load PDF preview. An inline PDF viewer grabs focus and
  // scrolls the page while initializing, yanking specialists mid-form-fill.
  // Load the viewer only on explicit request (also saves mobile bandwidth).
  if (doc.file_type === 'application/pdf') {
    return show
      ? <iframe className="docframe" src={url} title={doc.file_name} />
      : <button className="btn" onClick={() => setShow(true)}>{t('previewPdf')}: {doc.file_name}</button>;
  }
  if (doc.file_type?.startsWith('image/')) return <img className="docimg" src={url} alt={doc.file_name} />;
  return <a className="btn" href={url} target="_blank" rel="noreferrer">{t('download')}: {doc.file_name}</a>;
}

export function useAsync(fn, deps = []) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const hasData = useRef(false);
  const reload = () => setTick(x => x + 1);
  // DEC-025: stale-while-revalidate — never unmount consumers during a refresh.
  useEffect(() => {
    let live = true;
    if (!hasData.current) setLoading(true);
    fn().then(d => { if (live) { hasData.current = true; setData(d); setErr(''); } })
      .catch(e => { if (live) setErr(errMsg(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [...deps, tick]);
  return { data, err, loading, reload, setErr };
}

export function Spinner() {
  return <span className="alo-spinner" aria-hidden="true" />;
}

export function ActionButton({ onClick, disabled, children, style, className = '', type = 'button', okText }) {
  const { t } = useI18n();
  const resolvedOk = okText || t('okDone');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ ok: '', err: '' });

  useEffect(() => {
    if (!status.ok) return;
    const timer = setTimeout(() => setStatus(s => ({ ...s, ok: '' })), 4000);
    return () => clearTimeout(timer);
  }, [status.ok]);

  const handleClick = async (e) => {
    if (!onClick || busy || disabled) return;
    setBusy(true);
    setStatus({ ok: '', err: '' });
    try {
      const res = await onClick(e);
      if (res !== false) {
        setStatus({ ok: typeof res === 'string' ? res : resolvedOk, err: '' });
      }
    } catch (err) {
      setStatus({ ok: '', err: errMsg(err) });
    } finally {
      setBusy(false);
    }
  };

  const isDone = Boolean(status.ok) && !busy;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <button
        type={type}
        className={className}
        disabled={disabled || busy}
        onClick={handleClick}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          ...style,
          ...(isDone ? { background: '#16a34a', borderColor: '#16a34a', color: '#fff' } : {})
        }}
      >
        {busy && <Spinner />}
        {isDone ? t('doneLabel') : children}
      </button>
      {busy && <Spinner />}
      {status.ok && status.ok !== resolvedOk && status.ok !== 'Done' && (
        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: '#15803d', background: '#dcfce7', border: '1px solid #86efac', padding: '3px 8px', borderRadius: 4 }}>
          ✓ {status.ok}
        </span>
      )}
      {status.err && (
        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: '#b91c1c', background: '#fee2e2', border: '1px solid #fca5a5', padding: '3px 8px', borderRadius: 4 }}>
          ⚠ {status.err}
        </span>
      )}
    </span>
  );
}