// DEC-056: ALO Platform Coordinator — International Second Opinions Queue (Bridge 2)
import { useState, useEffect } from 'react';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useI18n, translateStatus, translateDynamic } from '../../lib/i18n';
import { Msg, Field, Spinner, StatusBadge } from '../../components/ui';

export default function IntlOpinionsQueue() {
  const { t, lang } = useI18n();
  const [opinions, setOpinions] = useState([]);
  const [specialists, setSpecialists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  // Dispatch modal
  const [selectedReq, setSelectedReq] = useState(null);
  const [dispForm, setDispForm] = useState({ specialist_id: '', specialist_name: '', specialist_phone: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const reload = async () => {
    setErr('');
    try {
      const [opRes, spRes] = await Promise.all([
        api.get('/staff/intl-opinions'),
        api.get('/staff/intl-specialists').catch(() => ({ data: { specialists: [] } }))
      ]);
      setOpinions(opRes.data.opinions || []);
      setSpecialists(spRes.data.specialists || []);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
  }, []);

  const onSpecialistSelect = (specId) => {
    const spec = specialists.find(s => s.id === specId);
    if (spec) {
      setDispForm({
        specialist_id: spec.id,
        specialist_name: spec.full_name,
        specialist_phone: spec.phone_e164 || ''
      });
    } else {
      setDispForm({ specialist_id: '', specialist_name: '', specialist_phone: '' });
    }
  };

  const dispatchToSpecialist = async (e) => {
    e?.preventDefault();
    if (!selectedReq || !dispForm.specialist_name || !dispForm.specialist_phone) return;
    setBusy(true); setDone(false); setErr(''); setOk('');

    try {
      const { data } = await api.post(`/staff/intl-opinions/${selectedReq.id}/dispatch`, dispForm);
      setDone(true);
      setOk(t('dispatchedToMsg', { name: dispForm.specialist_name, url: data.review_url }));
      setTimeout(() => {
        setDone(false);
        setSelectedReq(null);
        setDispForm({ specialist_id: '', specialist_name: '', specialist_phone: '' });
        reload();
      }, 850);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="alo-page-head">
        <div>
          <h1 style={{ margin: 0, border: 'none', padding: 0 }}>{t('intlQueue')}</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>{t('intlQueueDesc')}</p>
        </div>
        <button type="button" className="btn" onClick={reload}>{t('refresh')}</button>
      </div>

      <Msg err={err} ok={ok} />

      <section className="box" style={{ marginTop: 12 }}>
        <h2>{t('activeOpinionRequests')} ({opinions.length})</h2>
        {!opinions.length && <p className="muted">{t('noItems')}</p>}
        {opinions.length > 0 && (
          <div className="alo-table-wrap">
            <table className="alo-table">
              <thead>
                <tr><th>{t('hospitalCol')}</th><th>{t('specialty')}</th><th>{t('clinicalQuestionCol')}</th><th>{t('slaDueCol')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr>
              </thead>
              <tbody>
                {opinions.map(o => (
                  <tr key={o.id}>
                    <td><strong>{o.hospitals?.name}</strong> ({translateDynamic(o.hospitals?.city, lang)})</td>
                    <td>{translateDynamic(o.specialty, lang)}</td>
                    <td style={{ maxWidth: 300 }}>
                      <div style={{ maxHeight: 60, overflowY: 'hidden', textOverflow: 'ellipsis' }}>
                        {o.clinical_question}
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>{t('doctor')}: {o.staff_users?.full_name}</span>
                    </td>
                    <td><span className="alo-code-chip" dir="ltr">{fmtDate(o.due_at)}</span></td>
                    <td><StatusBadge status={o.status} /></td>
                    <td>
                      {o.status === 'requested' ? (
                        <button type="button" className="btn-sm" onClick={() => { setSelectedReq(o); onSpecialistSelect(''); }}>
                          {t('dispatchSpecialist')}
                        </button>
                      ) : (
                        <span className="muted">
                          {o.status === 'submitted' ? `✓ ${translateStatus('completed', lang)}` : t('pendingReviewLabel')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dispatch Modal */}
      {selectedReq && (
        <div className="alo-case-modal-backdrop" role="dialog" aria-modal="true" onClick={() => !busy && setSelectedReq(null)}>
          <div className="alo-case-modal" style={{ maxWidth: 600 }} onClick={e => e.stopPropagation()}>
            <header className="alo-case-modal-header">
              <h2 className="alo-case-modal-title" style={{ margin: 0 }}>{t('dispatchSpecialist')}</h2>
              <button type="button" className="btn alo-case-modal-close" disabled={busy} onClick={() => setSelectedReq(null)} aria-label={t('close')}>✕</button>
            </header>
            <div className="alo-case-modal-body">
              <p className="muted" style={{ marginTop: 0 }}>
                {t('hospitalCol')}: <strong>{selectedReq.hospitals?.name}</strong> · {t('specialty')}: <strong>{translateDynamic(selectedReq.specialty, lang)}</strong>
              </p>

              <form onSubmit={dispatchToSpecialist}>
                <Field label={t('selectFromDirectory')}>
                  <select value={dispForm.specialist_id} onChange={e => onSpecialistSelect(e.target.value)}>
                    <option value="">{t('customSpecialistOption')}</option>
                    {specialists.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({translateDynamic(s.specialty, lang)} - {s.institution || s.country})
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label={t('specialistFullName')}>
                  <input
                    required
                    value={dispForm.specialist_name}
                    onChange={e => setDispForm({ ...dispForm, specialist_name: e.target.value })}
                    placeholder={lang === 'ar' ? 'مثال: د. ديفيد نونيز' : 'e.g. Dr. David Nunez'}
                  />
                </Field>

                <Field label={t('specialistWhatsappPhone')}>
                  <input
                    required
                    dir="ltr"
                    value={dispForm.specialist_phone}
                    onChange={e => setDispForm({ ...dispForm, specialist_phone: e.target.value })}
                    placeholder="+12165550199"
                  />
                </Field>

                <div className="row" style={{ marginTop: 16, alignItems: 'center', gap: 10 }}>
                  <button
                    type="submit"
                    className={done ? 'btn-success' : ''}
                    disabled={busy || done || !dispForm.specialist_name || !dispForm.specialist_phone}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    {busy && <Spinner />}
                    {done ? t('doneLabel') : busy ? t('loading') : t('generateMagicLinkSendWa')}
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => setSelectedReq(null)}>{t('cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
