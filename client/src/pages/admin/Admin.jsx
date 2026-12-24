// US-ADM-001..005: staff, formulary, service catalog, SLA targets, immutable audit log.
// DEC-051: WhatsApp provider config (sending OFF by default).
import { useState, useEffect } from 'react';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useI18n, translateStatus, translateRole, translateDynamic } from '../../lib/i18n';
import { useRegisterSidebar } from '../../lib/sidebar';
import { Msg, Field, PasswordInput, ActionButton, useAsync } from '../../components/ui';

function StaffTab() {
  const { t, lang } = useI18n();
  const { data, err, reload } = useAsync(() => api.get('/admin/staff').then(r => r.data));
  const { data: specData } = useAsync(() => api.get('/specialties').then(r => r.data || []));
  const [form, setForm] = useState({ full_name: '', role: 'nurse', email: '', phone: '', specialty: '' });
  const [state, setState] = useState({ err: '', ok: '' });
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setState({ err: '', ok: '' });
    if (!form.full_name?.trim()) {
      setState({ err: t('fullNameRequiredErr'), ok: '' });
      return;
    }
    if (!form.email?.trim()) {
      setState({ err: t('emailInviteRequiredErr'), ok: '' });
      return;
    }
    setBusy(true);
    try {
      const payload = { ...form };
      if (payload.role === 'doctor' && !payload.specialty && specData?.length) {
        payload.specialty = specData[0].name_en;
      }
      await api.post('/admin/staff', payload);
      setState({ ok: t('inviteSentMsg', { email: payload.email }), err: '' });
      setForm({ full_name: '', role: 'nurse', email: '', phone: '', specialty: '' });
      reload();
    }
    catch (e) { setState({ err: errMsg(e), ok: '' }); }
    finally { setBusy(false); }
  };

  const toggle = async s => {
    try {
      await api.patch(`/admin/staff/${s.id}/active`, { is_active: !s.is_active });
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };

  const resendInvite = async s => {
    setState({ err: '', ok: '' });
    try {
      const res = await api.post(`/admin/staff/${s.id}/resend-invite`);
      setState({ ok: lang === 'ar' ? t('inviteResentMsg', { email: s.email }) : (res.data?.message || t('inviteResentMsg', { email: s.email })), err: '' });
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };

  const deleteStaffMember = async s => {
    const msg = t('confirmDeleteStaff', { name: s.full_name, email: s.email });
    if (!window.confirm(msg)) return;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/staff/${s.id}`);
      setState({ ok: lang === 'ar' ? t('staffDeletedMsg') : (res.data?.message || t('staffDeletedMsg')), err: '' });
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };

  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th>{t('name')}</th>
              <th>{t('role')}</th>
              <th>{t('email')}</th>
              <th>{t('specialty')}</th>
              <th>{t('status')}</th>
              <th>{t('emailVerification')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {(data || []).filter(s => !s.hospital_id && ['nurse', 'admin', 'coordinator', 'doctor'].includes(s.role)).map(s => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                <td>{translateRole(s.role, lang)}</td>
                <td dir="ltr">{s.email}</td>
                <td>{s.specialty ? translateDynamic(s.specialty, lang) : '—'}</td>
                <td>{s.is_active ? t('active') : t('inactive')}</td>
                <td>
                  <span className={`alo-status-pill ${s.email_verified ? 'is-success' : 'is-warning'}`}>
                    {s.email_verified ? t('verified') : t('pendingActivation')}
                  </span>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" className="btn btn-sm" onClick={() => toggle(s)}>
                      {s.is_active ? t('deactivate') : t('activate')}
                    </button>
                    {!s.email_verified && (
                      <button type="button" className="btn btn-sm" onClick={() => resendInvite(s)} title={t('resendInvite')}>
                        {t('resendInvite')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      onClick={() => deleteStaffMember(s)}
                      title={t('deleteStaff')}
                    >
                      {t('deleteStaff')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{t('inviteStaff')}</h2>
      <p style={{ color: '#64748b', fontSize: '0.9rem', marginBottom: '1rem', marginTop: '-0.25rem' }}>
        {t('inviteStaffNotice')}
      </p>
      <div className="grid2">
        <Field label={t('fullName')}><input value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} placeholder={t('staffNamePlaceholder')} /></Field>
        <Field label={t('role')}>
          <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
            {['nurse', 'doctor', 'admin'].map(r => <option key={r} value={r}>{t(r)}</option>)}
          </select>
        </Field>
        <Field label={`${t('email')} *`}><input value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} dir="ltr" placeholder="staff@hospital.com" required /></Field>
        <Field label={t('phoneOptional')}><input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} dir="ltr" placeholder="+9665XXXXXXXX" /></Field>
        {form.role === 'doctor' ? (
          <Field label={t('specialty')}>
            <select
              value={form.specialty || (specData?.[0]?.name_en || '')}
              onChange={e => setForm({ ...form, specialty: e.target.value })}
            >
              {(specData || []).map(s => (
                <option key={s.id} value={s.name_en}>{lang === 'ar' && s.name_ar ? `${s.name_ar} (${s.name_en})` : `${s.name_en}${s.name_ar ? ` (${s.name_ar})` : ''}`}</option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label={t('specialty')}><input value={form.specialty} onChange={e => setForm({ ...form, specialty: e.target.value })} placeholder={t('optional')} /></Field>
        )}
      </div>
      <button onClick={create} disabled={busy}>{busy ? '…' : `+ ${t('inviteStaff')}`}</button>
    </div>
  );
}

function FormularyTab() {
  const { t, lang } = useI18n();
  const { data, err, reload } = useAsync(() => api.get('/admin/formulary').then(r => r.data));
  const [form, setForm] = useState({ generic_name: '', brand_name: '', dosages: '', route: '' });
  const [state, setState] = useState({ err: '', ok: '' });
  const create = async () => {
    setState({ err: '', ok: '' });
    try {
      await api.post('/admin/formulary', { generic_name: form.generic_name, brand_name: form.brand_name, route: form.route, common_dosages: form.dosages.split(',').map(s => s.trim()).filter(Boolean) });
      setForm({ generic_name: '', brand_name: '', dosages: '', route: '' }); setState({ ok: t('savedOk'), err: '' }); reload();
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  const toggle = async d => { await api.patch(`/admin/formulary/${d.id}`, { is_active: !d.is_active }); reload(); };
  const deleteDrug = async d => {
    const drugName = d.generic_name + (d.brand_name ? ` (${d.brand_name})` : '');
    if (!window.confirm(t('confirmDeleteDrug', { name: drugName }))) return;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/formulary/${d.id}`);
      setState({ ok: lang === 'ar' ? t('drugDeletedMsg') : (res.data?.message || t('drugDeletedMsg')), err: '' });
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
    }
  };
  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead><tr><th>{t('genericName')}</th><th>{t('brandName')}</th><th>{t('dosage')}</th><th>{t('route')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr></thead>
          <tbody>
            {(data || []).map(d => (
              <tr key={d.id}>
                <td>{d.generic_name}</td><td>{d.brand_name || '—'}</td><td dir="ltr">{(d.common_dosages || []).join(', ')}</td><td>{translateDynamic(d.route, lang) || '—'}</td>
                <td>{d.is_active ? t('active') : t('inactive')}</td>
                <td>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <button type="button" className="btn btn-sm" onClick={() => toggle(d)}>
                      {d.is_active ? t('deactivate') : t('activate')}
                    </button>
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      onClick={() => deleteDrug(d)}
                      title={t('deleteStaff')}
                    >
                      {t('deleteStaff')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{t('addDrug')}</h2>
      <div className="grid2">
        <Field label={t('genericName')}><input value={form.generic_name} onChange={e => setForm({ ...form, generic_name: e.target.value })} /></Field>
        <Field label={t('brandName')}><input value={form.brand_name} onChange={e => setForm({ ...form, brand_name: e.target.value })} /></Field>
        <Field label={t('dosages')}><input dir="ltr" value={form.dosages} onChange={e => setForm({ ...form, dosages: e.target.value })} /></Field>
        <Field label={t('route')}><input value={form.route} onChange={e => setForm({ ...form, route: e.target.value })} /></Field>
      </div>
      <button onClick={create}>{t('addDrug')}</button>
    </div>
  );
}

function ServicesTab() {
  const { t, lang } = useI18n();
  const { data, err, reload } = useAsync(() => api.get('/admin/services').then(r => r.data));
  const [form, setForm] = useState({ code: '', name_en: '', name_ar: '', is_active: false });
  const [state, setState] = useState({ err: '', ok: '' });

  const patch = async (s, p) => {
    setState({ err: '', ok: '' });
    try {
      await api.patch(`/admin/services/${s.id}`, p);
      reload();
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };

  const addService = async (e) => {
    e?.preventDefault();
    setState({ err: '', ok: '' });
    try {
      await api.post('/admin/services', {
        ...form,
        coming_soon: !form.is_active
      });
      setForm({ code: '', name_en: '', name_ar: '', is_active: false });
      setState({ ok: t('serviceAddedMsg'), err: '' });
      reload();
    } catch (e2) { setState({ err: errMsg(e2), ok: '' }); throw e2; }
  };

  const deleteSvc = async (s) => {
    if (!window.confirm(t('confirmDeleteService', { name: lang === 'ar' && s.name_ar ? s.name_ar : s.name_en, code: s.code }))) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/services/${s.id}`);
      setState({ ok: lang === 'ar' ? t('serviceDeletedMsg') : (res.data?.message || t('serviceDeletedMsg')), err: '' });
      reload();
    } catch (e2) { setState({ err: errMsg(e2), ok: '' }); throw e2; }
  };

  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead><tr><th>{t('codeCol')}</th><th>{t('selectService')}</th><th>{t('on')}/{t('off')}</th><th>{t('catalogCol')}</th><th>{t('actions')}</th></tr></thead>
          <tbody>
            {(data || []).map(s => (
              <tr key={s.id}>
                <td><code className="alo-code-chip" dir="ltr">{s.code}</code></td>
                <td>{s.name_en} / {s.name_ar || '—'}</td>
                <td><button type="button" className={`btn btn-sm ${s.is_active ? 'btn-success' : ''}`} onClick={() => patch(s, { is_active: !s.is_active, coming_soon: !s.is_active ? false : s.coming_soon })}>{s.is_active ? t('on') : t('off')}</button></td>
                <td><button type="button" className="btn btn-sm" onClick={() => patch(s, { coming_soon: !s.coming_soon, is_active: !s.coming_soon ? false : s.is_active })}>{s.coming_soon ? t('on') : t('off')}</button></td>
                <td>
                  <ActionButton className="btn-danger btn-sm" okText={t('deletedOk')} onClick={() => deleteSvc(s)}>
                    {t('deleteStaff')}
                  </ActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>{t('addNewService')}</h3>
      <form onSubmit={addService}>
        <div className="grid2">
          <Field label={t('serviceCodeReq')}><input required dir="ltr" placeholder="e.g. LAB_TEST" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label={t('serviceNameEnReq')}><input required dir="ltr" placeholder="e.g. Lab Tests" value={form.name_en} onChange={e => setForm({ ...form, name_en: e.target.value })} /></Field>
          <Field label={t('serviceNameArLabel')}><input dir="rtl" placeholder="مثال: التحاليل المخبرية" value={form.name_ar} onChange={e => setForm({ ...form, name_ar: e.target.value })} /></Field>
          <Field label={t('status')}>
            <select value={form.is_active ? 'active' : 'coming_soon'} onChange={e => setForm({ ...form, is_active: e.target.value === 'active' })}>
              <option value="coming_soon">{t('inactiveOffOption')}</option>
              <option value="active">{t('activeOnOption')}</option>
            </select>
          </Field>
        </div>
        <button type="submit" style={{ marginTop: 8 }}>{t('addServiceBtn')}</button>
      </form>
    </div>
  );
}

function SlaTab() {
  const { t, lang } = useI18n();
  const { data, err, reload } = useAsync(() => api.get('/admin/sla').then(r => r.data));
  const [vals, setVals] = useState({});
  const [state, setState] = useState({ err: '', ok: '' });
  // DEC-041: save feedback — failures were previously silent (no catch, no message).
  const save = async status => {
    setState({ err: '', ok: '' });
    try {
      await api.patch(`/admin/sla/${status}`, { target_minutes: Number(vals[status] ?? data.find(x => x.status === status).target_minutes) });
      setState({ ok: t('savedOk'), err: '' });
      reload();
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead><tr><th>{t('status')}</th><th>{t('targetMinutes')}</th><th>{t('actions')}</th></tr></thead>
          <tbody>
            {(data || []).map(s => (
              <tr key={s.status}>
                <td>{translateStatus(s.status, lang)}</td>
                <td><input style={{ maxWidth: 120 }} type="number" defaultValue={s.target_minutes} onChange={e => setVals({ ...vals, [s.status]: e.target.value })} /></td>
                <td><button onClick={() => save(s.status)}>{t('save')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AuditTab() {
  const { t, lang } = useI18n();
  const [filters, setFilters] = useState({ action: '', actor_role: '', from: '', to: '' });
  const [query, setQuery] = useState('');
  const { data, err, reload } = useAsync(() => api.get(`/admin/audit-logs${query}`).then(r => r.data), [query]);
  const apply = () => {
    const p = new URLSearchParams();
    if (filters.action) p.set('action', filters.action);
    if (filters.actor_role) p.set('actor_role', filters.actor_role);
    if (filters.from) p.set('from', new Date(filters.from).toISOString());
    if (filters.to) p.set('to', new Date(filters.to).toISOString());
    setQuery(p.toString() ? `?${p}` : '');
    reload();
  };
  return (
    <div>
      <Msg err={err} />
      <div className="row" style={{ marginBottom: 12, gap: 8 }}>
        <input style={{ maxWidth: 200 }} placeholder={t('action')} value={filters.action} onChange={e => setFilters({ ...filters, action: e.target.value })} />
        <select style={{ maxWidth: 160 }} value={filters.actor_role} onChange={e => setFilters({ ...filters, actor_role: e.target.value })}>
          <option value="">{t('role')}</option>
          {['patient', 'nurse', 'coordinator', 'doctor', 'admin', 'international', 'system', 'anonymous'].map(r => <option key={r} value={r}>{translateRole(r, lang)}</option>)}
        </select>
        <input style={{ maxWidth: 190 }} type="datetime-local" dir="ltr" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} />
        <input style={{ maxWidth: 190 }} type="datetime-local" dir="ltr" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} />
        <button type="button" onClick={apply}>{t('apply')}</button>
      </div>
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead><tr><th>{t('time')}</th><th>{t('actor')}</th><th>{t('action')}</th><th>{t('resource')}</th><th>{t('ip')}</th></tr></thead>
          <tbody>
            {(data || []).map(a => (
              <tr key={a.id}>
                <td>{fmtDate(a.created_at)}</td>
                <td>{translateRole(a.actor_role, lang)}{a.actor_id ? ` · ${a.actor_id.slice(0, 8)}` : ''}</td>
                <td><code dir="ltr">{a.action}</code></td>
                <td>{a.resource_type || '—'}{a.resource_id ? ` · ${a.resource_id.slice(0, 8)}` : ''}</td>
                <td dir="ltr">{a.ip_address || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// DEC-051/053: credentials are stored server-side; the token field is write-only.
// Login OTP and status updates are switched independently.
function WhatsAppTab() {
  const { t, lang } = useI18n();
  const { data, err, reload } = useAsync(() => api.get('/admin/settings/whatsapp').then(r => r.data));
  const [form, setForm] = useState(null);
  const [state, setState] = useState({ err: '', ok: '' });
  const [testTo, setTestTo] = useState('');
  const [templates, setTemplates] = useState(null);

  useEffect(() => {
    if (!data) return;
    const ap = data.active_profile === 'old' ? 'old' : 'new';
    const prof = data.profiles?.[ap] || data;
    setForm({
      active_profile: ap,
      otp_enabled: data.otp_enabled, notify_enabled: data.notify_enabled,
      waba_id: prof.waba_id || '', phone_number_id: prof.phone_number_id || '',
      api_version: prof.api_version || 'v27.0', otp_template: prof.otp_template || '',
      otp_template_lang: prof.otp_template_lang || 'en_US',
      otp_profile_lang: data.otp_profile_lang, notify_template: prof.notify_template || '',
      notify_template_lang: prof.notify_template_lang || 'en_US', token: ''
    });
  }, [data]);

  if (!form) return <p className="muted">{t('loading')}</p>;
  const set = (k, v) => setForm({ ...form, [k]: v });
  const switchProfile = nextProf => {
    const p = data?.profiles?.[nextProf] || {};
    setForm(f => ({
      ...f,
      active_profile: nextProf,
      waba_id: p.waba_id || '',
      phone_number_id: p.phone_number_id || '',
      api_version: p.api_version || 'v27.0',
      otp_template: p.otp_template || 'otp_verification',
      otp_template_lang: p.otp_template_lang || 'en_US',
      notify_template: p.notify_template || '',
      notify_template_lang: p.notify_template_lang || 'en_US',
      token: ''
    }));
  };
  const selectedProfileMeta = data?.profiles?.[form.active_profile] || data;
  // Badges follow each toggle; the local mock kill switch is an environment override.
  const modeKeyFor = on => !on ? 'waMode_disabled'
    : !data?.configured ? 'waMode_not_configured'
      : data?.mock_switch ? 'waMode_mock' : 'waMode_live';
  // DEC-052: surface anything that would bill at MARKETING rates, or could drift there.
  const marketingTemplates = (templates || []).filter(x => x.category === 'MARKETING');
  const riskTemplates = (templates || []).filter(x => x.marketing_risk && x.category !== 'MARKETING');
  const label = x => `${x.name} [${x.language}]`;

  const save = async () => {
    setState({ err: '', ok: '' });
    try {
      const payload = { ...form, target_profile: form.active_profile };
      if (!payload.token) delete payload.token; // blank keeps the stored token
      await api.patch('/admin/settings/whatsapp', payload);
      setForm({ ...form, token: '' });
      setState({ ok: t('savedAt'), err: '' });
      reload();
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  const sendTest = async () => {
    setState({ err: '', ok: '' });
    try {
      const r = await api.post('/admin/settings/whatsapp/test', { to: testTo });
      setState({ ok: r.data.mock ? t('waTestMock') : t('waTestOk'), err: '' });
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  const loadTemplates = async () => {
    setState({ err: '', ok: '' });
    try { setTemplates((await api.get('/admin/settings/whatsapp/templates')).data.items); }
    catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };
  // Explicit null clears the stored secret; the server refuses while sending is ON.
  const clearToken = async () => {
    setState({ err: '', ok: '' });
    try {
      await api.patch('/admin/settings/whatsapp', { target_profile: form.active_profile, token: null });
      setState({ ok: t('savedAt'), err: '' });
      reload();
    } catch (e) { setState({ err: errMsg(e), ok: '' }); }
  };

  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <p className="muted">
        <strong>{t('waOtpChannel')}:</strong> {t(modeKeyFor(data?.otp_enabled))}
        {' · '}<strong>{t('waNotifyChannel')}:</strong> {t(modeKeyFor(data?.notify_enabled))}
        {selectedProfileMeta?.token_set ? ` · ${t('waTokenSaved')} ${selectedProfileMeta.token_hint}` : ''}
      </p>
      <div style={{ padding: '12px 14px', border: '1px solid #d7e3ee', borderRadius: 10, marginBottom: 14, background: '#f8fbff' }}>
        <Field label={lang === 'ar' ? 'حساب الإرسال النشط (WhatsApp Sender)' : 'Active WhatsApp Sender Profile'}>
          <select value={form.active_profile} onChange={e => switchProfile(e.target.value)}>
            <option value="new">
              {lang === 'ar' ? 'الرقم السعودي الجديد (+966 54 903 2061) — الافتراضي' : 'New Saudi Number (+966 54 903 2061) — Default'}
            </option>
            <option value="old">
              {lang === 'ar' ? 'الرقم السابق (اختياري / احتياطي)' : 'Existing Number (Legacy / Optional)'}
            </option>
          </select>
        </Field>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>
          {lang === 'ar'
            ? 'اختر الرقم المطلوب واضغط حفظ ليتم إرسال جميع تنبيهات واتساب ورموز OTP منه.'
            : 'Select the sender profile and click Save to route all OTP and WhatsApp alerts through it.'}
        </p>
      </div>
      {data?.mock_switch && <p className="muted">{t('waMockHint')}</p>}
      <p className="muted">{t('waCost')}</p>
      <label style={{ fontWeight: 400 }}>
        <input type="checkbox" checked={form.otp_enabled} onChange={e => set('otp_enabled', e.target.checked)} /> {t('waOtpEnable')}
      </label>
      <label style={{ fontWeight: 400 }}>
        <input type="checkbox" checked={form.notify_enabled} onChange={e => set('notify_enabled', e.target.checked)} /> {t('waNotifyEnable')}
      </label>
      <p className="muted">{t('waSplitHint')}</p>
      <div className="grid2">
        <Field label={t('waWabaId')}><input dir="ltr" value={form.waba_id} onChange={e => set('waba_id', e.target.value)} /></Field>
        <Field label={t('waPhoneNumberId')}><input dir="ltr" value={form.phone_number_id} onChange={e => set('phone_number_id', e.target.value)} /></Field>
        <Field label={t('waToken')}>
          <PasswordInput
            dir="ltr"
            autoComplete="off"
            value={form.token}
            placeholder={selectedProfileMeta?.token_set ? t('waTokenKeep') : ''}
            onChange={e => set('token', e.target.value)}
          />
        </Field>
        <Field label={t('waApiVersion')}><input dir="ltr" value={form.api_version} onChange={e => set('api_version', e.target.value)} /></Field>
        <Field label={t('waOtpTemplate')}><input dir="ltr" value={form.otp_template} onChange={e => set('otp_template', e.target.value)} /></Field>
        <Field label={t('waOtpLang')}><input dir="ltr" value={form.otp_template_lang} onChange={e => set('otp_template_lang', e.target.value)} /></Field>
        <Field label={t('waNotifyTemplate')}><input dir="ltr" value={form.notify_template} onChange={e => set('notify_template', e.target.value)} /></Field>
        <Field label={t('waNotifyLang')}><input dir="ltr" value={form.notify_template_lang} onChange={e => set('notify_template_lang', e.target.value)} /></Field>
      </div>
      <label style={{ fontWeight: 400 }}>
        <input type="checkbox" checked={form.otp_profile_lang} onChange={e => set('otp_profile_lang', e.target.checked)} /> {t('waProfileLang')}
      </label>
      <p className="muted">{t('waNotifyHint')}</p>
      <div className="row">
        <button onClick={save}>{t('save')}</button>
        {selectedProfileMeta?.token_set && <button onClick={clearToken}>{t('waTokenClear')}</button>}
      </div>

      <h2>{t('waTest')}</h2>
      <div className="row" style={{ gap: 8 }}>
        <input dir="ltr" style={{ flex: 1, minWidth: 180, maxWidth: 320 }} placeholder="+9665XXXXXXXX" value={testTo} onChange={e => setTestTo(e.target.value)} />
        <button type="button" onClick={sendTest}>{t('waTest')}</button>
      </div>
      <p className="muted">{t('waTestHint')}</p>

      <h2>{t('waTemplates')}</h2>
      <p className="muted">{t('waCategoryPolicy')}</p>
      <button onClick={loadTemplates}>{t('waLoadTemplates')}</button>
      {!!marketingTemplates.length && (
        <p style={{ color: '#b3261e', fontWeight: 600 }}>{t('waMarketingFound')}: {marketingTemplates.map(label).join(', ')}</p>
      )}
      {!!riskTemplates.length && (
        <p className="muted">{t('waRiskFound')}: {riskTemplates.map(label).join(', ')}</p>
      )}
      {!!templates?.length && (
        <div className="alo-table-wrap">
          <table>
            <thead><tr><th>{t('name')}</th><th>{t('waLang')}</th><th>{t('category')}</th><th>{t('status')}</th><th>{t('waVars')}</th></tr></thead>
            <tbody>
              {templates.map((tpl, i) => (
                <tr key={`${tpl.name}-${tpl.language}-${i}`}>
                  <td dir="ltr">{tpl.name}</td><td dir="ltr">{tpl.language}</td>
                  <td style={tpl.category === 'MARKETING' ? { color: '#b3261e', fontWeight: 600 } : undefined}>{translateStatus(tpl.category, lang)}</td>
                  <td>{translateStatus(tpl.status, lang)}</td><td>{tpl.body_vars}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HospitalsTab() {
  const { t, lang } = useI18n();
  const { data: hospData, err: hospErr, reload: reloadHosps } = useAsync(() => api.get('/admin/hospitals').then(r => r.data.hospitals || []));
  const { data: staffData, reload: reloadStaff } = useAsync(() => api.get('/admin/staff').then(r => r.data || []));

  const [form, setForm] = useState({ name: '', short_name: '', city: '', phone: '' });
  const [adminModalHosp, setAdminModalHosp] = useState(null);
  const [adminForm, setAdminForm] = useState({ full_name: '', phone: '', preferred_lang: 'en' });
  const [state, setState] = useState({ err: '', ok: '' });
  const [adminState, setAdminState] = useState({ err: '', ok: '' });

  const reloadAll = () => {
    reloadHosps();
    reloadStaff();
  };

  const createHosp = async (e) => {
    e?.preventDefault();
    setState({ err: '', ok: '' });
    try {
      await api.post('/admin/hospitals', {
        name: form.name.trim(),
        short_name: form.short_name.trim().toUpperCase() || form.name.slice(0, 4).toUpperCase(),
        city: form.city.trim() || 'Riyadh',
        phone: form.phone.trim() || null
      });
      setState({ ok: t('hospitalProvisionedMsg'), err: '' });
      setForm({ name: '', short_name: '', city: '', phone: '' });
      reloadAll();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const deleteHosp = async (h) => {
    if (!window.confirm(t('confirmDeleteHospital', { name: h.name, shortName: h.short_name }))) return;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/hospitals/${h.id}`);
      setState({ ok: lang === 'ar' ? t('hospitalDeletedMsg', { name: h.name }) : (res.data?.message || t('hospitalDeletedMsg', { name: h.name })), err: '' });
      reloadAll();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const toggleHosp = async (h) => {
    try {
      await api.patch(`/admin/hospitals/${h.id}`, { is_active: !h.is_active });
      reloadAll();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const toggleStaff = async (s) => {
    try {
      await api.patch(`/admin/staff/${s.id}/active`, { is_active: !s.is_active });
      reloadAll();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const createAdmin = async (e) => {
    e?.preventDefault();
    if (!adminModalHosp) return;
    setAdminState({ err: '', ok: '' });
    try {
      await api.post(`/admin/hospitals/${adminModalHosp.id}/admins`, {
        full_name: adminForm.full_name.trim(),
        phone: adminForm.phone.trim(),
        preferred_lang: adminForm.preferred_lang
      });
      setAdminState({ ok: t('hospitalAdminCreatedMsg'), err: '' });
      setAdminForm({ full_name: '', phone: '', preferred_lang: 'en' });
      reloadAll();
    } catch (err) {
      setAdminState({ err: errMsg(err), ok: '' });
    }
  };

  const hospitals = hospData || [];
  const staff = staffData || [];

  return (
    <div>
      <Msg err={hospErr || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th>{t('hospitalName')}</th>
              <th>{t('shortName')}</th>
              <th>{t('city')}</th>
              <th>{t('status')}</th>
              <th>{t('roleHospitalAdmin')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {hospitals.map(h => {
              const hospAdmins = staff.filter(s => s.hospital_id === h.id && s.role === 'hospital_admin');
              return (
                <tr key={h.id}>
                  <td><strong>{h.name}</strong></td>
                  <td><code dir="ltr">{h.short_name}</code></td>
                  <td>{translateDynamic(h.city, lang)}</td>
                  <td>{h.is_active ? t('active') : t('inactive')}</td>
                  <td>
                    {hospAdmins.length === 0 ? (
                      <span className="muted">{t('noAdminAssigned')}</span>
                    ) : (
                      <div style={{ fontSize: 13 }}>
                        {hospAdmins.map(a => (
                          <div key={a.id} style={{ marginBottom: 4 }}>
                            <strong>{a.full_name}</strong> (<span dir="ltr">{a.phone_e164 || a.phone}</span>){' '}
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => toggleStaff(a)}
                            >
                              {a.is_active ? t('deactivate') : t('activate')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setAdminModalHosp(h);
                          setAdminState({ err: '', ok: '' });
                        }}
                      >
                        + {t('addHospitalAdmin')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => toggleHosp(h)}
                      >
                        {h.is_active ? t('deactivate') : t('activate')}
                      </button>
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        onClick={() => deleteHosp(h)}
                      >
                        {t('deleteStaff')}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {adminModalHosp && (
        <div className="alo-case-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setAdminModalHosp(null)}>
          <div className="alo-case-modal" style={{ maxWidth: 500 }} onClick={e => e.stopPropagation()}>
            <header className="alo-case-modal-header">
              <h3 className="alo-case-modal-title" style={{ margin: 0 }}>{t('addHospitalAdmin')}</h3>
              <button type="button" className="btn alo-case-modal-close" onClick={() => setAdminModalHosp(null)} aria-label={t('close')}>✕</button>
            </header>
            <div className="alo-case-modal-body">
              <p className="muted" style={{ marginTop: 0 }}>
                {t('hospitalLabel')}: <strong>{adminModalHosp.name}</strong> (<span dir="ltr">{adminModalHosp.short_name}</span>)
              </p>
              <Msg err={adminState.err} ok={adminState.ok} />
              <form onSubmit={createAdmin}>
                <Field label={t('fullName')}>
                  <input
                    required
                    placeholder={t('staffNamePlaceholder')}
                    value={adminForm.full_name}
                    onChange={e => setAdminForm({ ...adminForm, full_name: e.target.value })}
                  />
                </Field>
                <Field label={t('phoneWhatsappMobile')}>
                  <input
                    required
                    dir="ltr"
                    placeholder="+966501112233"
                    value={adminForm.phone}
                    onChange={e => setAdminForm({ ...adminForm, phone: e.target.value })}
                  />
                </Field>
                <Field label={t('preferredLanguageLabel')}>
                  <select
                    value={adminForm.preferred_lang}
                    onChange={e => setAdminForm({ ...adminForm, preferred_lang: e.target.value })}
                  >
                    <option value="en">English (en)</option>
                    <option value="ar">العربية (ar)</option>
                  </select>
                </Field>
                <div className="row" style={{ marginTop: 16, gap: 10 }}>
                  <button type="submit">{t('addHospitalAdmin')}</button>
                  <button type="button" className="btn" onClick={() => setAdminModalHosp(null)}>{t('cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <h2>{t('provisionHospital')}</h2>
      <form onSubmit={createHosp}>
        <div className="grid2">
          <Field label={t('hospitalName')}>
            <input
              required
              placeholder={lang === 'ar' ? 'مثال: مدينة الملك فهد الطبية' : 'e.g. King Fahd Medical City'}
              value={form.name}
              onChange={e => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label={t('shortName')}>
            <input
              dir="ltr"
              placeholder="KFMC"
              value={form.short_name}
              onChange={e => setForm({ ...form, short_name: e.target.value })}
            />
          </Field>
          <Field label={t('city')}>
            <input
              placeholder={lang === 'ar' ? 'مثال: الرياض' : 'e.g. Riyadh'}
              value={form.city}
              onChange={e => setForm({ ...form, city: e.target.value })}
            />
          </Field>
          <Field label={t('phone')}>
            <input
              dir="ltr"
              placeholder="+966112345678"
              value={form.phone}
              onChange={e => setForm({ ...form, phone: e.target.value })}
            />
          </Field>
        </div>
        <button type="submit">{t('provisionHospital')}</button>
      </form>
    </div>
  );
}

function SpecialtiesTab() {
  const { t } = useI18n();
  const { data: specialties, err, reload } = useAsync(() => api.get('/admin/specialties').then(r => r.data || []));
  const [form, setForm] = useState({ name_en: '', name_ar: '' });
  const [state, setState] = useState({ err: '', ok: '' });

  const createSpecialty = async (e) => {
    e?.preventDefault();
    setState({ err: '', ok: '' });
    try {
      await api.post('/admin/specialties', {
        name_en: form.name_en.trim(),
        name_ar: form.name_ar.trim()
      });
      setState({ ok: t('specialtyCreatedMsg'), err: '' });
      setForm({ name_en: '', name_ar: '' });
      reload();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const toggleSpecialty = async (s) => {
    try {
      await api.patch(`/admin/specialties/${s.id}`, { is_active: !s.is_active });
      reload();
    } catch (err) {
      setState({ err: errMsg(err), ok: '' });
    }
  };

  const list = specialties || [];

  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th>{t('specialtyNameEn')}</th>
              <th>{t('specialtyNameAr')}</th>
              <th>{t('status')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map(s => (
              <tr key={s.id}>
                <td><strong>{s.name_en}</strong></td>
                <td dir="rtl">{s.name_ar}</td>
                <td><span className={`alo-status-pill ${s.is_active ? 'is-success' : 'is-neutral'}`}>{s.is_active ? t('active') : t('inactive')}</span></td>
                <td>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => toggleSpecialty(s)}
                  >
                    {s.is_active ? t('deactivate') : t('activate')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>{t('provisionSpecialty')}</h2>
      <form onSubmit={createSpecialty}>
        <div className="grid2">
          <Field label={t('specialtyNameEn')}>
            <input
              required
              dir="ltr"
              placeholder="e.g. Cardiology"
              value={form.name_en}
              onChange={e => setForm({ ...form, name_en: e.target.value })}
            />
          </Field>
          <Field label={t('specialtyNameAr')}>
            <input
              required
              dir="rtl"
              placeholder="مثال: أمراض القلب"
              value={form.name_ar}
              onChange={e => setForm({ ...form, name_ar: e.target.value })}
            />
          </Field>
        </div>
        <button type="submit" style={{ marginTop: 8 }}>{t('addSpecialty')}</button>
      </form>
    </div>
  );
}

const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

function ConsultantAvatar({ name, photoUrl, size = 44 }) {
  const [imgErr, setImgErr] = useState(false);
  useEffect(() => { setImgErr(false); }, [photoUrl]);
  const initials = String(name || 'DR').replace(/^Dr\.\s*/i, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'DR';
  if (photoUrl && !imgErr) {
    return (
      <img
        src={photoUrl}
        alt={name || 'Consultant'}
        className="alo-consultant-avatar"
        style={{ width: size, height: size }}
        onError={() => setImgErr(true)}
      />
    );
  }
  return (
    <span className="alo-consultant-avatar-fallback" style={{ width: size, height: size, fontSize: size >= 72 ? '1.35rem' : '0.82rem' }}>
      {initials}
    </span>
  );
}

function ConsultantsTab() {
  const { t, lang } = useI18n();
  const [showInactive, setShowInactive] = useState(false);
  const { data, err, reload } = useAsync(
    () => api.get(`/staff/intl-specialists${showInactive ? '?include_inactive=true' : ''}`).then(r => r.data?.specialists || []),
    [showInactive]
  );
  const { data: specData } = useAsync(() => api.get('/specialties').then(r => r.data || []));

  const emptyForm = { full_name: '', phone_e164: '', email: '', specialty: '', description: '' };
  const [form, setForm] = useState(emptyForm);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [fileInputKey, setFileInputKey] = useState(0);
  const [state, setState] = useState({ err: '', ok: '' });
  const [busy, setBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');

  // View modal
  const [viewItem, setViewItem] = useState(null);

  // Edit modal
  const [editItem, setEditItem] = useState(null);
  const [editForm, setEditForm] = useState({
    full_name: '', phone_e164: '', email: '', specialty: '', sub_specialty: '',
    qualifications: '', years_experience: '', institution: '', country: 'India', description: ''
  });
  const [editPhotoFile, setEditPhotoFile] = useState(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editErr, setEditErr] = useState('');

  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview); }, [photoPreview]);
  useEffect(() => () => { if (editPhotoPreview) URL.revokeObjectURL(editPhotoPreview); }, [editPhotoPreview]);

  const validatePhoto = (file) => {
    if (!file) return null;
    if (!ALLOWED_PHOTO_TYPES.includes(file.type) || file.size > MAX_PHOTO_BYTES) {
      return t('consultantInvalidPhotoErr');
    }
    return null;
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    const verr = validatePhoto(file);
    if (verr) {
      setState({ err: verr, ok: '' });
      e.target.value = '';
      return;
    }
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setState(s => ({ ...s, err: '' }));
  };

  const clearNewPhoto = () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
    setFileInputKey(k => k + 1);
  };

  const handleEditPhotoChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    const verr = validatePhoto(file);
    if (verr) {
      setEditErr(verr);
      e.target.value = '';
      return;
    }
    if (editPhotoPreview) URL.revokeObjectURL(editPhotoPreview);
    setEditPhotoFile(file);
    setEditPhotoPreview(URL.createObjectURL(file));
    setEditErr('');
  };

  const addConsultant = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (busy) return;
    setState({ err: '', ok: '' });

    const chosenSpec = form.specialty || specData?.[0]?.name_en || '';
    const cleanPhone = form.phone_e164.trim().replace(/[\s()-]/g, '');
    const cleanEmail = form.email.trim().toLowerCase();

    if (!form.full_name.trim() || !cleanPhone || !cleanEmail || !chosenSpec) {
      setState({ err: t('consultantRequiredErr'), ok: '' });
      return;
    }
    if (!E164_RE.test(cleanPhone)) {
      setState({ err: t('consultantInvalidPhoneErr'), ok: '' });
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setState({ err: t('consultantInvalidEmailErr'), ok: '' });
      return;
    }
    if (photoFile) {
      const verr = validatePhoto(photoFile);
      if (verr) { setState({ err: verr, ok: '' }); return; }
    }

    setBusy(true);
    try {
      const createRes = await api.post('/staff/intl-specialists', {
        full_name: form.full_name.trim(),
        phone_e164: cleanPhone,
        email: cleanEmail,
        specialty: chosenSpec,
        description: form.description.trim() || null
      });
      const created = createRes.data?.specialist;

      let photoWarn = '';
      if (photoFile && created?.id) {
        setUploadStatus(t('uploadingPhoto'));
        try {
          const fd = new FormData();
          fd.append('photo', photoFile);
          await api.post(`/staff/intl-specialists/${created.id}/photo`, fd, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });
        } catch (photoErr) {
          photoWarn = t('consultantPhotoPartialErr', {
            name: form.full_name.trim(),
            reason: errMsg(photoErr)
          });
        } finally {
          setUploadStatus('');
        }
      }

      if (photoWarn) {
        setState({ err: photoWarn, ok: '' });
      } else {
        setState({ ok: t('consultantAddedMsg', { name: form.full_name.trim(), specialty: translateDynamic(chosenSpec, lang) }), err: '' });
      }
      setForm(emptyForm);
      clearNewPhoto();
      reload();
    } catch (e2) {
      setState({ err: errMsg(e2), ok: '' });
    } finally {
      setBusy(false);
      setUploadStatus('');
    }
  };

  const openView = async (c) => {
    setViewItem(c);
    try {
      const res = await api.get(`/staff/intl-specialists/${c.id}`);
      if (res.data?.specialist) setViewItem(res.data.specialist);
    } catch { /* keep row snapshot if refresh fails */ }
  };

  const openEdit = (c) => {
    setEditErr('');
    if (editPhotoPreview) URL.revokeObjectURL(editPhotoPreview);
    setEditPhotoFile(null);
    setEditPhotoPreview('');
    setEditItem(c);
    setEditForm({
      full_name: c.full_name || '',
      phone_e164: c.phone_e164 || '',
      email: c.email || '',
      specialty: c.specialty || specData?.[0]?.name_en || '',
      sub_specialty: c.sub_specialty || '',
      qualifications: c.qualifications || '',
      years_experience: c.years_experience ?? '',
      institution: c.institution || '',
      country: c.country || 'India',
      description: c.description || ''
    });
  };

  const saveEdit = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (!editItem || editBusy) return;
    setEditErr('');

    const cleanPhone = editForm.phone_e164.trim().replace(/[\s()-]/g, '');
    const cleanEmail = editForm.email.trim().toLowerCase();
    if (!editForm.full_name.trim() || !cleanPhone || !editForm.specialty) {
      setEditErr(t('consultantRequiredErr'));
      return;
    }
    if (!E164_RE.test(cleanPhone)) {
      setEditErr(t('consultantInvalidPhoneErr'));
      return;
    }
    if (cleanEmail && !EMAIL_RE.test(cleanEmail)) {
      setEditErr(t('consultantInvalidEmailErr'));
      return;
    }

    setEditBusy(true);
    try {
      await api.patch(`/staff/intl-specialists/${editItem.id}`, {
        full_name: editForm.full_name.trim(),
        phone_e164: cleanPhone,
        email: cleanEmail || null,
        specialty: editForm.specialty,
        sub_specialty: editForm.sub_specialty.trim() || null,
        qualifications: editForm.qualifications.trim() || null,
        years_experience: editForm.years_experience === '' ? null : Number(editForm.years_experience),
        institution: editForm.institution.trim() || null,
        country: editForm.country.trim() || 'India',
        description: editForm.description.trim() || null
      });

      if (editPhotoFile) {
        const fd = new FormData();
        fd.append('photo', editPhotoFile);
        await api.post(`/staff/intl-specialists/${editItem.id}/photo`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      }

      setState({ ok: t('consultantUpdatedMsg', { name: editForm.full_name.trim() }), err: '' });
      setEditItem(null);
      if (editPhotoPreview) URL.revokeObjectURL(editPhotoPreview);
      setEditPhotoFile(null);
      setEditPhotoPreview('');
      reload();
    } catch (e2) {
      setEditErr(errMsg(e2));
    } finally {
      setEditBusy(false);
    }
  };

  const removeConsultant = async (c) => {
    if (!window.confirm(t('confirmRemoveConsultant', { name: c.full_name, phone: c.phone_e164 || '' }))) return;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/staff/intl-specialists/${c.id}`);
      const refs = res.data?.reference_count || 0;
      setState({
        ok: refs > 0
          ? t('consultantRemovedWithRefsMsg', { name: c.full_name, count: refs })
          : t('consultantRemovedMsg', { name: c.full_name }),
        err: ''
      });
      reload();
    } catch (e2) {
      setState({ err: errMsg(e2), ok: '' });
    }
  };

  return (
    <div>
      <Msg err={err || state.err} ok={state.ok} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ marginBottom: 4 }}>{t('intlConsultants')}</h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
            {t('intlConsultantsDesc')}
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.88rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />
          {t('showInactiveConsultants')}
        </label>
      </div>
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th>{t('name')}</th>
              <th>{t('specialty')}</th>
              <th>{t('whatsappMobileCol')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {(data || []).length === 0 ? (
              <tr><td colSpan={4} className="muted">{t('noConsultantsYet')}</td></tr>
            ) : (data || []).map(c => (
              <tr key={c.id} style={c.is_active === false ? { opacity: 0.65 } : undefined}>
                <td>
                  <div className="alo-consultant-row-name">
                    <ConsultantAvatar name={c.full_name} photoUrl={c.photo_url} size={36} />
                    <div>
                      <strong>{c.full_name}</strong>
                      {c.is_active === false && (
                        <span className="alo-status-pill is-neutral" style={{ marginInlineStart: 8, fontSize: '0.72rem' }}>
                          {t('inactive')}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                <td>{translateDynamic(c.specialty || 'General Medicine', lang)}</td>
                <td dir="ltr">{c.phone_e164 || '—'}</td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" className="btn btn-sm" onClick={() => openView(c)}>
                      {t('viewConsultant')}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => openEdit(c)}>
                      {t('editConsultant')}
                    </button>
                    {c.is_active !== false && (
                      <button type="button" className="btn-danger btn-sm" onClick={() => removeConsultant(c)}>
                        {t('deleteStaff')}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 style={{ marginTop: 24 }}>{t('addIntlConsultant')}</h3>
      <form onSubmit={addConsultant} className="alo-consultant-form">
        <div className="grid2">
          <Field label={t('consultantNameReq')}>
            <input
              value={form.full_name}
              onChange={e => setForm({ ...form, full_name: e.target.value })}
              placeholder={lang === 'ar' ? 'مثال: د. راميش باتيل' : 'e.g. Dr. Ramesh Patel'}
              required
            />
          </Field>
          <Field label={t('mobileWhatsappReq')}>
            <input
              value={form.phone_e164}
              onChange={e => setForm({ ...form, phone_e164: e.target.value })}
              placeholder="+919876543210"
              dir="ltr"
              required
            />
          </Field>
          <Field label={t('consultantEmailReq')}>
            <input
              type="email"
              value={form.email}
              onChange={e => setForm({ ...form, email: e.target.value })}
              placeholder="doctor@hospital.org"
              dir="ltr"
              required
            />
          </Field>
          <Field label={`${t('specialty')} *`}>
            <select
              value={form.specialty || (specData?.[0]?.name_en || '')}
              onChange={e => setForm({ ...form, specialty: e.target.value })}
            >
              {(specData || []).length === 0 && <option value="General Medicine">{translateDynamic('General Medicine', lang)}</option>}
              {(specData || []).map(s => (
                <option key={s.id} value={s.name_en}>
                  {lang === 'ar' && s.name_ar ? `${s.name_ar} (${s.name_en})` : s.name_en}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label={t('consultantDescReq')}>
          <textarea
            rows={4}
            value={form.description}
            onChange={e => setForm({ ...form, description: e.target.value })}
            placeholder={t('consultantDescPlaceholder')}
            required
          />
        </Field>

        <Field label={t('consultantPhotoLabel')}>
          <div className="alo-photo-upload-row">
            <ConsultantAvatar name={form.full_name || 'DR'} photoUrl={photoPreview} size={72} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <input
                key={fileInputKey}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
              />
              {photoPreview && (
                <button type="button" className="btn btn-sm" style={{ marginTop: 6 }} onClick={clearNewPhoto}>
                  {t('removePhotoPreview')}
                </button>
              )}
              {uploadStatus && <p className="muted" style={{ margin: '6px 0 0' }}>{uploadStatus}</p>}
            </div>
          </div>
        </Field>

        <button type="submit" disabled={busy} style={{ marginTop: 10 }}>
          {busy ? (uploadStatus || '…') : t('addIntlConsultantBtn')}
        </button>
      </form>

      {/* Read-only View Modal */}
      {viewItem && (
        <div className="alo-modal-backdrop" onClick={() => setViewItem(null)}>
          <div className="alo-modal-card" onClick={e => e.stopPropagation()}>
            <div className="alo-modal-header">
              <h3 style={{ margin: 0 }}>{t('consultantDetailsTitle')}</h3>
              <button type="button" className="btn btn-sm" onClick={() => setViewItem(null)}>✕</button>
            </div>
            <div className="alo-consultant-view-hero">
              <ConsultantAvatar name={viewItem.full_name} photoUrl={viewItem.photo_url} size={92} />
              <div>
                <h4 style={{ margin: '0 0 4px', fontSize: '1.15rem' }}>{viewItem.full_name}</h4>
                <div style={{ color: 'var(--alo-teal-dark, #037B7E)', fontWeight: 600 }}>
                  {translateDynamic(viewItem.specialty || '—', lang)}
                </div>
                <span className={`alo-status-pill ${viewItem.is_active === false ? 'is-neutral' : 'is-success'}`} style={{ marginTop: 6, display: 'inline-block' }}>
                  {viewItem.is_active === false ? t('inactive') : t('active')}
                </span>
              </div>
            </div>
            <dl className="alo-consultant-meta-grid">
              <div><dt>{t('whatsappMobileCol')}</dt><dd dir="ltr">{viewItem.phone_e164 || '—'}</dd></div>
              <div><dt>{t('email')}</dt><dd dir="ltr">{viewItem.email || '—'}</dd></div>
              <div><dt>{t('subSpecialtyLabel')}</dt><dd>{viewItem.sub_specialty || '—'}</dd></div>
              <div><dt>{t('experienceLabel')}</dt><dd>{viewItem.years_experience != null ? `${viewItem.years_experience} ${t('yearsSuffix')}` : '—'}</dd></div>
              <div><dt>{t('institutionLabel')}</dt><dd>{viewItem.institution || '—'}</dd></div>
              <div><dt>{t('countryLabel')}</dt><dd>{viewItem.country || '—'}</dd></div>
              {viewItem.qualifications && (
                <div style={{ gridColumn: '1 / -1' }}><dt>{t('qualificationsLabel')}</dt><dd dir="ltr">{viewItem.qualifications}</dd></div>
              )}
              <div style={{ gridColumn: '1 / -1' }}>
                <dt>{t('description') || 'Description'}</dt>
                <dd style={{ whiteSpace: 'pre-wrap' }}>{viewItem.description || '—'}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editItem && (
        <div className="alo-modal-backdrop" onClick={() => !editBusy && setEditItem(null)}>
          <div className="alo-modal-card alo-modal-wide" onClick={e => e.stopPropagation()}>
            <div className="alo-modal-header">
              <h3 style={{ margin: 0 }}>{t('editConsultantTitle')}: {editItem.full_name}</h3>
              <button type="button" className="btn btn-sm" disabled={editBusy} onClick={() => setEditItem(null)}>✕</button>
            </div>
            <Msg err={editErr} />
            <form onSubmit={saveEdit}>
              <div className="alo-photo-upload-row" style={{ marginBottom: 14 }}>
                <ConsultantAvatar name={editForm.full_name || editItem.full_name} photoUrl={editPhotoPreview || editItem.photo_url} size={76} />
                <div style={{ flex: 1, minWidth: 200 }}>
                  <label style={{ display: 'block', fontWeight: 600, fontSize: '0.86rem', marginBottom: 4 }}>
                    {t('consultantPhotoReplace')}
                  </label>
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleEditPhotoChange} />
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.78rem' }}>
                    {t('consultantPhotoKeepHint')}
                  </p>
                </div>
              </div>
              <div className="grid2">
                <Field label={t('consultantNameReq')}>
                  <input required value={editForm.full_name} onChange={e => setEditForm({ ...editForm, full_name: e.target.value })} />
                </Field>
                <Field label={t('mobileWhatsappReq')}>
                  <input required dir="ltr" value={editForm.phone_e164} onChange={e => setEditForm({ ...editForm, phone_e164: e.target.value })} />
                </Field>
                <Field label={t('email')}>
                  <input type="email" dir="ltr" value={editForm.email} onChange={e => setEditForm({ ...editForm, email: e.target.value })} />
                </Field>
                <Field label={`${t('specialty')} *`}>
                  <select value={editForm.specialty} onChange={e => setEditForm({ ...editForm, specialty: e.target.value })}>
                    {(specData || []).map(s => (
                      <option key={s.id} value={s.name_en}>
                        {lang === 'ar' && s.name_ar ? `${s.name_ar} (${s.name_en})` : s.name_en}
                      </option>
                    ))}
                    {editForm.specialty && !(specData || []).some(s => s.name_en === editForm.specialty) && (
                      <option value={editForm.specialty}>{editForm.specialty}</option>
                    )}
                  </select>
                </Field>
                <Field label={t('subSpecialtyLabel')}>
                  <input value={editForm.sub_specialty} onChange={e => setEditForm({ ...editForm, sub_specialty: e.target.value })} />
                </Field>
                <Field label={t('experienceLabel')}>
                  <input type="number" min="0" max="80" value={editForm.years_experience} onChange={e => setEditForm({ ...editForm, years_experience: e.target.value })} />
                </Field>
                <Field label={t('institutionLabel')}>
                  <input value={editForm.institution} onChange={e => setEditForm({ ...editForm, institution: e.target.value })} />
                </Field>
                <Field label={t('countryLabel')}>
                  <input value={editForm.country} onChange={e => setEditForm({ ...editForm, country: e.target.value })} />
                </Field>
              </div>
              <Field label={t('qualificationsLabel')}>
                <input dir="ltr" value={editForm.qualifications} onChange={e => setEditForm({ ...editForm, qualifications: e.target.value })} />
              </Field>
              <Field label={t('consultantDescReq')}>
                <textarea rows={4} value={editForm.description} onChange={e => setEditForm({ ...editForm, description: e.target.value })} placeholder={t('consultantDescPlaceholder')} />
              </Field>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 14 }}>
                <button type="button" className="btn" disabled={editBusy} onClick={() => setEditItem(null)}>{t('cancel')}</button>
                <button type="submit" disabled={editBusy}>{editBusy ? '…' : t('saveChangesBtn')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function CasesTab() {
  const { t, lang } = useI18n();
  const { data, err, loading, reload } = useAsync(() => api.get('/admin/cases').then(r => r.data));
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState({});
  const [state, setState] = useState({ err: '', ok: '' });

  const q = search.trim().toLowerCase();
  const rows = (data || []).filter(c =>
    !q ||
    (c.case_number || '').toLowerCase().includes(q) ||
    (c.patient_name || '').toLowerCase().includes(q) ||
    (c.patient_phone || '').toLowerCase().includes(q) ||
    (c.hospital_name || '').toLowerCase().includes(q) ||
    (c.status || '').toLowerCase().includes(q)
  );

  const keyOf = c => `${c.source}:${c.id}`;
  const selectedRows = rows.filter(c => selected[keyOf(c)]);
  const allChecked = rows.length > 0 && selectedRows.length === rows.length;

  const toggleAll = () => {
    if (allChecked) setSelected({});
    else setSelected(Object.fromEntries(rows.map(c => [keyOf(c), true])));
  };

  const toggleOne = c => {
    const k = keyOf(c);
    setSelected(prev => ({ ...prev, [k]: !prev[k] }));
  };

  const deleteCase = async (c) => {
    const msg = t('confirmDeleteCase', { caseNumber: c.case_number, patientName: c.patient_name });
    if (!window.confirm(msg)) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/cases/${c.source}/${c.id}`);
      setState({ ok: lang === 'ar' ? t('caseDeletedMsg', { caseNumber: c.case_number }) : (res.data?.message || t('caseDeletedMsg', { caseNumber: c.case_number })), err: '' });
      setSelected(prev => { const n = { ...prev }; delete n[keyOf(c)]; return n; });
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  const deleteSelected = async () => {
    if (!selectedRows.length) return false;
    if (!window.confirm(t('confirmBulkDeleteCases', { count: selectedRows.length }))) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.post('/admin/cases/bulk-delete', {
        items: selectedRows.map(c => ({ source: c.source, id: c.id }))
      });
      setState({ ok: lang === 'ar' ? t('selectedCasesDeletedMsg') : (res.data?.message || t('selectedCasesDeletedMsg')), err: '' });
      setSelected({});
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  const deleteAll = async () => {
    if (!rows.length) return false;
    if (!window.confirm(t('confirmDeleteAllCases', { count: (data || []).length }))) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.post('/admin/cases/bulk-delete', { all: true });
      setState({ ok: lang === 'ar' ? t('allCasesDeletedMsg') : (res.data?.message || t('allCasesDeletedMsg')), err: '' });
      setSelected({});
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  return (
    <section className="box">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>{t('allCases')} ({rows.length})</h2>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            placeholder={t('searchCasesPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ maxWidth: 260 }}
          />
          <button onClick={reload}>{t('refresh')}</button>
          <ActionButton
            okText={t('deletedOk')}
            disabled={selectedRows.length === 0}
            onClick={deleteSelected}
            style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
          >
            {t('deleteSelected')} ({selectedRows.length})
          </ActionButton>
          <ActionButton
            okText={t('allDeletedOk')}
            disabled={(data || []).length === 0}
            onClick={deleteAll}
            style={{ background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}
          >
            {t('deleteAll')}
          </ActionButton>
        </div>
      </div>
      <Msg err={err || state.err} ok={state.ok} />
      {loading && !data && <p className="muted">{t('loadingCases')}</p>}
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allChecked} onChange={toggleAll} /></th>
              <th>{t('caseNumber')}</th>
              <th>{t('sourceClinicCol')}</th>
              <th>{t('patient')}</th>
              <th>{t('serviceSpecialtyCol')}</th>
              <th>{t('connectedDataCol')}</th>
              <th>{t('status')}</th>
              <th>{t('created')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(c => (
              <tr key={keyOf(c)}>
                <td><input type="checkbox" checked={!!selected[keyOf(c)]} onChange={() => toggleOne(c)} /></td>
                <td><strong dir="ltr">{c.case_number}</strong></td>
                <td>{c.hospital_name} <span className="muted">({translateStatus(c.source, lang)})</span></td>
                <td>{c.patient_name}<br /><span className="muted" dir="ltr">{c.patient_phone}</span></td>
                <td>{translateStatus(c.service_type, lang)}<br /><span className="muted">{translateDynamic(c.specialty, lang)}</span></td>
                <td className="muted" style={{ fontSize: 12 }}>
                  {t('documents')}: {c.docs_count} · {t('intlReviews')}: {c.reviews_count}<br />
                  {t('prescriptions')}: {c.rx_count} · {t('hospitalLab')}: {c.labs_count}
                </td>
                <td><span className="badge">{translateStatus(c.status, lang)}</span></td>
                <td className="muted">{fmtDate(c.created_at)}</td>
                <td>
                  <ActionButton
                    okText={t('deletedOk')}
                    onClick={() => deleteCase(c)}
                    style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
                  >
                    {t('deleteBtn')}
                  </ActionButton>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={9} className="muted">{t('noCasesFound')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PatientsTab() {
  const { t, lang } = useI18n();
  const { data, err, loading, reload } = useAsync(() => api.get('/admin/patients').then(r => r.data));
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState({});
  const [state, setState] = useState({ err: '', ok: '' });

  const q = search.trim().toLowerCase();
  const rows = (data || []).filter(p =>
    !q ||
    (p.full_name || '').toLowerCase().includes(q) ||
    (p.phone || '').toLowerCase().includes(q) ||
    (p.identifier || '').toLowerCase().includes(q) ||
    (p.hospital_name || '').toLowerCase().includes(q)
  );

  const keyOf = p => `${p.source}:${p.id}`;
  const selectedRows = rows.filter(p => selected[keyOf(p)]);
  const allChecked = rows.length > 0 && selectedRows.length === rows.length;

  const toggleAll = () => {
    if (allChecked) setSelected({});
    else setSelected(Object.fromEntries(rows.map(p => [keyOf(p), true])));
  };

  const toggleOne = p => {
    const k = keyOf(p);
    setSelected(prev => ({ ...prev, [k]: !prev[k] }));
  };

  const deletePatient = async (p) => {
    const msg = t('confirmDeletePatient', { name: p.full_name, phone: p.phone, count: p.cases_count });
    if (!window.confirm(msg)) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.delete(`/admin/patients/${p.source}/${p.id}`);
      setState({ ok: lang === 'ar' ? t('patientDeletedMsg', { name: p.full_name }) : (res.data?.message || t('patientDeletedMsg', { name: p.full_name })), err: '' });
      setSelected(prev => { const n = { ...prev }; delete n[keyOf(p)]; return n; });
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  const deleteSelected = async () => {
    if (!selectedRows.length) return false;
    if (!window.confirm(t('confirmBulkDeletePatients', { count: selectedRows.length }))) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.post('/admin/patients/bulk-delete', {
        items: selectedRows.map(p => ({ source: p.source, id: p.id }))
      });
      setState({ ok: lang === 'ar' ? t('selectedPatientsDeletedMsg') : (res.data?.message || t('selectedPatientsDeletedMsg')), err: '' });
      setSelected({});
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  const deleteAll = async () => {
    if (!rows.length) return false;
    if (!window.confirm(t('confirmDeleteAllPatients', { count: (data || []).length }))) return false;
    setState({ err: '', ok: '' });
    try {
      const res = await api.post('/admin/patients/bulk-delete', { all: true });
      setState({ ok: lang === 'ar' ? t('allPatientsDeletedMsg') : (res.data?.message || t('allPatientsDeletedMsg')), err: '' });
      setSelected({});
      reload();
    } catch (e) {
      setState({ err: errMsg(e), ok: '' });
      throw e;
    }
  };

  return (
    <section className="box">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>{t('allPatientsHeading')} ({rows.length})</h2>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            placeholder={t('searchPatientsPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ maxWidth: 260 }}
          />
          <button onClick={reload}>{t('refresh')}</button>
          <ActionButton
            okText={t('deletedOk')}
            disabled={selectedRows.length === 0}
            onClick={deleteSelected}
            style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
          >
            {t('deleteSelected')} ({selectedRows.length})
          </ActionButton>
          <ActionButton
            okText={t('allDeletedOk')}
            disabled={(data || []).length === 0}
            onClick={deleteAll}
            style={{ background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}
          >
            {t('deleteAll')}
          </ActionButton>
        </div>
      </div>
      <Msg err={err || state.err} ok={state.ok} />
      {loading && !data && <p className="muted">{t('loadingPatients')}</p>}
      <div className="alo-table-wrap">
        <table className="alo-table">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allChecked} onChange={toggleAll} /></th>
              <th>{t('fullName')}</th>
              <th>{t('phoneEmailCol')}</th>
              <th>{t('mrnNationalIdCol')}</th>
              <th>{t('genderDobCol')}</th>
              <th>{t('sourceHospitalCol')}</th>
              <th>{t('casesCountCol')}</th>
              <th>{t('created')}</th>
              <th>{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(p => (
              <tr key={keyOf(p)}>
                <td><input type="checkbox" checked={!!selected[keyOf(p)]} onChange={() => toggleOne(p)} /></td>
                <td><strong>{p.full_name}</strong></td>
                <td><span dir="ltr">{p.phone}</span><br /><span className="muted" dir="ltr">{p.email}</span></td>
                <td dir="ltr">{p.identifier}</td>
                <td className="muted">{p.gender === 'MALE' ? t('male') : p.gender === 'FEMALE' ? t('female') : (p.gender || '—')} · {p.dob}</td>
                <td>{p.hospital_name} <span className="muted">({translateStatus(p.source, lang)})</span></td>
                <td><span className="badge">{p.cases_count}</span></td>
                <td className="muted">{fmtDate(p.created_at)}</td>
                <td>
                  <ActionButton
                    okText={t('deletedOk')}
                    onClick={() => deletePatient(p)}
                    style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
                  >
                    {t('deleteBtn')}
                  </ActionButton>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={9} className="muted">{t('noPatientsFound')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function Admin() {
  const { t } = useI18n();
  const [tab, setTab] = useState('staff');
  const tabs = [
    ['staff', 'staffMgmt'],
    ['patients', 'patientsAdmin'],
    ['cases', 'casesAdmin'],
    ['consultants', 'intlConsultants'],
    ['hospitals', 'hospitalsAdmin'],
    ['specialties', 'specialtiesAdmin'],
    ['formulary', 'formularyAdmin'],
    ['services', 'servicesAdmin'],
    ['sla', 'sla'],
    ['whatsapp', 'whatsapp'],
    ['audit', 'auditLog']
  ];
  const sidebarItems = tabs.map(([key, label]) => ({ key, label: t(label) }));
  useRegisterSidebar(t('admin'), sidebarItems, tab, setTab);

  return (
    <div>
      <div className="alo-page-head">
        <h1>{t('admin')}</h1>
      </div>
      {tab === 'staff' && <StaffTab />}
      {tab === 'patients' && <PatientsTab />}
      {tab === 'cases' && <CasesTab />}
      {tab === 'consultants' && <ConsultantsTab />}
      {tab === 'hospitals' && <HospitalsTab />}
      {tab === 'specialties' && <SpecialtiesTab />}
      {tab === 'formulary' && <FormularyTab />}
      {tab === 'services' && <ServicesTab />}
      {tab === 'sla' && <SlaTab />}
      {tab === 'whatsapp' && <WhatsAppTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
}