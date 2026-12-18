// DEC-056: Unified Day-Clinic Hospital Operations Portal
// Reception, Doctor Consultation, Lab Workbench, Pharmacy Dispensing & Admin Desk
import { useState, useEffect } from 'react';
import { api, errMsg, fmtDate } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n, translateStatus, translateRole, translateDynamic, dirArrow } from '../../lib/i18n';
import { useRegisterSidebar } from '../../lib/sidebar';
import { Msg, Field, StatusBadge, ActionButton } from '../../components/ui';
import HospitalQrManagement from '../../components/HospitalQrManagement';
import CaseDetailsModal from '../../components/CaseDetailsModal';

export default function HospitalDashboard() {
  const { session } = useAuth();
  const { t, lang } = useI18n();

  // Role auto-selection & tab isolation (DEC-066)
  const userRole = session?.role || 'hospital_admin';
  const roleTabsMap = {
    doctor: ['doctor'],
    reception: ['reception'],
    lab: ['lab'],
    pharmacy: ['pharmacy'],
    hospital_admin: ['reception', 'doctor', 'lab', 'pharmacy', 'hospital_admin'],
    admin: ['reception', 'doctor', 'lab', 'pharmacy', 'hospital_admin']
  };
  const allowedTabs = roleTabsMap[userRole] || ['reception'];
  const defaultTab = userRole === 'hospital_admin' ? 'hospital_admin' : (allowedTabs.includes(userRole) ? userRole : allowedTabs[0]);

  const [tab, setTab] = useState(defaultTab);
  const [specialtiesList, setSpecialtiesList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  // 1. Reception State
  const [queue, setQueue] = useState({ scheduled: [], arrived: [], in_clinic: [], done: [] });
  const [checkinCode, setCheckinCode] = useState('');
  const [newPatient, setNewPatient] = useState({ mrn: '', full_name: '', phone: '', dob: '', gender: 'MALE', assigned_doctor_id: '' });
  const [showNewPatient, setShowNewPatient] = useState(false);
  const [hospitalDoctors, setHospitalDoctors] = useState([]);
  const [apptRequests, setApptRequests] = useState([]);
  const [confirmDrafts, setConfirmDrafts] = useState({});
  const [assignDrafts, setAssignDrafts] = useState({});

  // 2. Doctor Desk State
  const [activeCase, setActiveCase] = useState(null);
  const [doctorOpinion, setDoctorOpinion] = useState('');
  const [testCatalogue, setTestCatalogue] = useState([]);
  const emptyLabRow = () => ({ test_name: '', specimen_type: 'Blood', priority: 'routine', test_catalogue_id: '' });
  const emptyMedRow = () => ({ drug_name: '', dosage: '', frequency: '', duration_days: 7 });
  const [labRows, setLabRows] = useState([emptyLabRow()]);
  const [medRows, setMedRows] = useState([emptyMedRow()]);
  const [intlOpinionForm, setIntlOpinionForm] = useState({ specialty: '', clinical_question: '', consented_by_name: '', patient_consent: false, urgency: 'routine' });
  const [showIntlModal, setShowIntlModal] = useState(false);

  // 3. Lab State
  const [labTests, setLabTests] = useState([]);
  const [selectedLabTest, setSelectedLabTest] = useState(null);
  const [labResultData, setLabResultData] = useState('');
  const [isAbnormal, setIsAbnormal] = useState(false);
  const [isCritical, setIsCritical] = useState(false);
  const [amendReason, setAmendReason] = useState('');
  const [newTest, setNewTest] = useState({ name: '', category: '', specimen_type: 'Blood', description: '' });

  // 4. Pharmacy State
  const [rxQueue, setRxQueue] = useState([]);
  const [dispenseNote, setDispenseNote] = useState('');

  // 5. Admin State
  const [staffList, setStaffList] = useState([]);
  const [slotTemplates, setSlotTemplates] = useState([]);
  const [showAddStaff, setShowAddStaff] = useState(false);
  const [newStaff, setNewStaff] = useState({
    full_name: '',
    role: 'doctor',
    specialty: 'General Practice',
    phone: '',
    preferred_lang: 'en'
  });

  // Search & Print Enhancements (DEC-063)
  const [receptionSearch, setReceptionSearch] = useState('');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [tubeLabelTest, setTubeLabelTest] = useState(null);
  const [receptionCases, setReceptionCases] = useState([]);
  const [doctorCases, setDoctorCases] = useState([]);
  const [selectedReceptionCase, setSelectedReceptionCase] = useState(null);

  const reloadData = async () => {
    setErr('');
    try {
      api.get('/specialties').then(r => setSpecialtiesList(r.data || [])).catch(() => {});
      if (tab === 'reception' || tab === 'doctor') {
        const [qRes, cRes, reqRes, docRes] = await Promise.all([
          api.get('/hospital/reception/queue'),
          api.get('/hospital/cases').catch(() => ({ data: { cases: [] } })),
          tab === 'reception' ? api.get('/hospital/appointment-requests?status=pending').catch(() => ({ data: { requests: [] } })) : Promise.resolve(null),
          tab === 'reception' ? api.get('/hospital/doctors').catch(() => ({ data: { doctors: [] } })) : Promise.resolve(null)
        ]);
        setQueue(qRes.data.queue || {});
        if (tab === 'reception') setReceptionCases(cRes?.data?.cases || []);
        if (tab === 'doctor') setDoctorCases(cRes?.data?.cases || []);
        if (reqRes) setApptRequests(reqRes.data?.requests || []);
        if (docRes) setHospitalDoctors(docRes.data?.doctors || []);
      }
      if (tab === 'doctor' || tab === 'lab' || tab === 'hospital_admin') {
        const catRes = await api.get('/hospital/test-catalogue').catch(() => ({ data: { catalogue: [] } }));
        setTestCatalogue(catRes.data.catalogue || []);
      }
      if (tab === 'lab') {
        const labRes = await api.get('/hospital/lab/tests');
        setLabTests(labRes.data.tests || []);
      }
      if (tab === 'pharmacy') {
        const rxRes = await api.get('/hospital/pharmacy/queue');
        setRxQueue(rxRes.data.queue || []);
      }
      if (tab === 'hospital_admin') {
        const sRes = await api.get('/hospital/staff').catch(() => ({ data: { staff: [] } }));
        setStaffList(sRes.data.staff || []);
        const tRes = await api.get('/hospital/slot-templates').catch(() => ({ data: { templates: [] } }));
        setSlotTemplates(tRes.data.templates || []);
      }
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reloadData();
  }, [tab]);

  // Reception check-in handler
  const doCheckin = async (e, overrideCode) => {
    e?.preventDefault();
    const code = (overrideCode || checkinCode || '').trim().toUpperCase();
    if (!code) return;
    setErr(''); setOk('');
    try {
      const { data } = await api.post('/hospital/reception/checkin', { checkin_code: code });
      setOk(t('patientCheckedInMsg', { queue: data.queue_number }));
      setCheckinCode('');
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Lab / Hospital Admin: Add Lab Test to Hospital Catalogue
  const addLabTest = async (e) => {
    e?.preventDefault();
    if (!newTest.name.trim()) return;
    setErr(''); setOk('');
    try {
      await api.post('/hospital/test-catalogue', {
        name: newTest.name.trim(),
        category: newTest.category.trim() || 'General',
        specimen_type: newTest.specimen_type.trim() || 'Blood',
        description: newTest.description.trim() || null
      });
      setOk(t('labTestAddedMsg', { name: newTest.name.trim() }));
      setNewTest({ name: '', category: '', specimen_type: 'Blood', description: '' });
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Create walk-in patient
  const createPatient = async (e) => {
    e?.preventDefault();
    setErr(''); setOk('');
    try {
      const { assigned_doctor_id, ...patientPayload } = newPatient;
      const { data } = await api.post('/hospital/patients', patientPayload);
      // Automatically create a clinic case for them
      await api.post('/hospital/cases', {
        hospital_patient_id: data.patient.id,
        assigned_doctor_id: assigned_doctor_id || null,
        service_type: 'in_person',
        case_summary: 'Clinic Walk-in Consultation',
        general_consent: true
      });
      setOk(t('patientRegisteredMsg', { name: data.patient.full_name, mrn: data.patient.mrn }));
      setShowNewPatient(false);
      setNewPatient({ mrn: '', full_name: '', phone: '', dob: '', gender: 'MALE', assigned_doctor_id: '' });
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  const assignDoctorToCase = async (caseId, docId) => {
    setErr(''); setOk('');
    try {
      await api.patch(`/hospital/cases/${caseId}/assign`, { doctor_id: docId || null });
      setOk(lang === 'ar' ? 'تم تحديث تعيين الطبيب بنجاح' : 'Doctor assignment updated.');
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  const decideAppointmentRequest = async (reqItem, decision) => {
    setErr(''); setOk('');
    try {
      const draft = confirmDrafts[reqItem.id] || {};
      const date = draft.date || reqItem.preferred_dates?.[0] || new Date().toISOString().split('T')[0];
      const time = draft.time || '10:00';
      const doctor_id = draft.doctor_id !== undefined ? draft.doctor_id : (reqItem.doctor_id || '');
      await api.post(`/hospital/appointment-requests/${reqItem.id}/decision`, {
        decision,
        date,
        time,
        doctor_id: doctor_id || undefined,
        decline_reason: decision === 'decline' ? 'No availability for requested time' : undefined
      });
      setOk(decision === 'confirm'
        ? (lang === 'ar' ? 'تم تأكيد الموعد وإسناده بنجاح' : 'Appointment confirmed.')
        : (lang === 'ar' ? 'تم رفض الطلب' : 'Appointment request declined.'));
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Doctor: call patient in
  const callPatient = async (caseId) => {
    setErr('');
    try {
      await api.post('/hospital/reception/arrival', { case_id: caseId, arrival_status: 'in_clinic' });
      const cRes = await api.get(`/hospital/cases/${caseId}`);
      setActiveCase(cRes.data.case);
      setDoctorOpinion(cRes.data.case?.doctor_opinion || '');
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Doctor: save opinion & complete case
  const saveOpinion = async () => {
    if (!activeCase) return;
    setErr(''); setOk('');
    try {
      const { data } = await api.post(`/hospital/cases/${activeCase.id}/opinion`, {
        doctor_opinion: doctorOpinion.trim() || 'Consultation completed.',
        completed: true
      });
      setOk(t('consultSavedMsg', { status: translateStatus(data.case?.status || 'completed', lang) }));
      setActiveCase(null);
      reloadData();
    } catch (e) { setErr(errMsg(e)); throw e; }
  };

  const updateLabRow = (idx, field, value) => {
    setLabRows(prev => prev.map((row, i) => {
      if (i !== idx) return row;
      const next = { ...row, [field]: value };
      if (field === 'test_name') {
        const match = testCatalogue.find(item => item.name.toLowerCase() === value.trim().toLowerCase());
        if (match) {
          next.test_catalogue_id = match.id;
          if (match.specimen_type) next.specimen_type = match.specimen_type;
        } else {
          next.test_catalogue_id = '';
        }
      }
      return next;
    }));
  };

  const updateMedRow = (idx, field, value) => {
    setMedRows(prev => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
  };

  const validLabRows = labRows.filter(r => r.test_name.trim());
  const validMedRows = medRows.filter(r => r.drug_name.trim() && r.dosage.trim());

  // Doctor: Order Multiple Lab Tests in one click
  const orderLab = async () => {
    if (!activeCase || !validLabRows.length) return;
    setErr(''); setOk('');
    try {
      const { data } = await api.post('/hospital/lab/tests', {
        hospital_case_id: activeCase.id,
        tests: validLabRows.map(r => ({
          test_catalogue_id: r.test_catalogue_id || null,
          test_name: r.test_name.trim(),
          specimen_type: r.specimen_type || 'Blood',
          priority: r.priority || 'routine'
        }))
      });
      const count = (data.tests || []).length || 1;
      setOk(lang === 'ar'
        ? `تم طلب ${count} فحص مخبري بنجاح`
        : `${count} lab test(s) ordered (${(data.tests || [data.test]).map(x => x?.specimen_id).filter(Boolean).join(', ')})`);
      setLabRows([emptyLabRow()]);
      const cRes = await api.get(`/hospital/cases/${activeCase.id}`);
      setActiveCase(cRes.data.case);
    } catch (e) { setErr(errMsg(e)); throw e; }
  };

  // Doctor: Prescribe Multiple Medications in one click
  const addPrescription = async (e) => {
    e?.preventDefault();
    if (!activeCase || !validMedRows.length) return;
    setErr(''); setOk('');
    try {
      const defaultFreq = lang === 'ar' ? 'مرة واحدة يوميًا' : 'Once daily';
      await api.post(`/hospital/cases/${activeCase.id}/medications`, {
        medications: validMedRows.map(m => ({
          drug_name: m.drug_name.trim(),
          dosage: m.dosage.trim(),
          frequency: m.frequency.trim() || defaultFreq,
          duration_days: m.duration_days || 7
        }))
      });
      setOk(lang === 'ar'
        ? `تم إرسال ${validMedRows.length} وصفة دوائية للصيدلية`
        : `${validMedRows.length} medication(s) sent to pharmacy`);
      setMedRows([emptyMedRow()]);
      const cRes = await api.get(`/hospital/cases/${activeCase.id}`);
      setActiveCase(cRes.data.case);
    } catch (e) { setErr(errMsg(e)); }
  };

  const openReceptionCase = async (caseId) => {
    setErr('');
    try {
      const { data } = await api.get(`/hospital/cases/${caseId}`);
      setSelectedReceptionCase(data.case);
    } catch (e) { setErr(errMsg(e)); }
  };

  // Bridge 2: Request Global Second Opinion
  const requestBridge2Opinion = async (e) => {
    e?.preventDefault();
    if (!activeCase) return;
    setErr(''); setOk('');
    try {
      await api.post(`/hospital/cases/${activeCase.id}/intl-opinion`, intlOpinionForm);
      setOk(t('intlOpinionRequestedMsg'));
      setShowIntlModal(false);
      setIntlOpinionForm({ specialty: '', clinical_question: '', consented_by_name: '', patient_consent: false, urgency: 'routine' });
    } catch (e) { setErr(errMsg(e)); }
  };

  // Lab: submit results
  const submitResult = async () => {
    if (!selectedLabTest) return;
    setErr(''); setOk('');
    try {
      let parsed = {};
      try { parsed = JSON.parse(labResultData); } catch { parsed = { text_result: labResultData }; }

      await api.post(`/hospital/lab/tests/${selectedLabTest.id}/results`, {
        results: parsed,
        result_status: isCritical ? 'critical' : isAbnormal ? 'abnormal' : 'normal',
        has_abnormal: isAbnormal || isCritical,
        critical_result: isCritical,
        amendment_reason: amendReason || null
      });
      setOk(t('labResultsSubmittedMsg'));
      setSelectedLabTest(null);
      setLabResultData('');
      setAmendReason('');
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Pharmacy: dispense
  const dispenseMedication = async (medId) => {
    setErr(''); setOk('');
    try {
      await api.post(`/hospital/pharmacy/medications/${medId}/dispense`, {
        dispense_status: 'dispensed',
        dispense_note: dispenseNote,
      });
      setOk(t('rxDispensedMsg'));
      setDispenseNote('');
      reloadData();
    } catch (e) {
      setErr(errMsg(e));
      throw e;
    }
  };

  // Admin: Create staff member (doctor, reception, lab, pharmacy)
  const createStaff = async (e) => {
    e?.preventDefault();
    setErr(''); setOk('');
    try {
      const chosenSpecialty = newStaff.specialty.trim() || specialtiesList[0]?.name_en || 'General Medicine';
      const payload = {
        full_name: newStaff.full_name.trim(),
        role: newStaff.role,
        specialty: newStaff.role === 'doctor' ? chosenSpecialty : null,
        phone: newStaff.phone.trim(),
        preferred_lang: newStaff.preferred_lang
      };
      await api.post('/hospital/staff', payload);
      setOk(t('staffCreatedMsg', { name: newStaff.full_name, role: translateRole(newStaff.role, lang) }));
      setShowAddStaff(false);
      setNewStaff({ full_name: '', role: 'doctor', specialty: 'General Practice', phone: '', preferred_lang: 'en' });
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  // Admin: Toggle staff active/inactive
  const toggleStaffActive = async (s) => {
    setErr(''); setOk('');
    try {
      await api.patch(`/hospital/staff/${s.id}/active`, { is_active: !s.is_active });
      setOk(t('staffStatusToggledMsg', { name: s.full_name, status: !s.is_active ? t('activeLabel') : t('inactiveLabel') }));
      reloadData();
    } catch (e) { setErr(errMsg(e)); }
  };

  const matchesFilter = (item, query) => {
    if (!query || !query.trim()) return true;
    const q = query.trim().toLowerCase();
    const name = (item.patient?.full_name || '').toLowerCase();
    const mrn = (item.patient?.mrn || '').toLowerCase();
    const phone = (item.patient?.phone || '').toLowerCase();
    const num = (item.queue_number || '').toLowerCase();
    const code = (item.checkin_code || '').toLowerCase();
    return name.includes(q) || mrn.includes(q) || phone.includes(q) || num.includes(q) || code.includes(q);
  };

  const tenantDisplayName = (lang === 'ar' && session?.tenant?.name_ar) || session?.tenant?.name || t('hospitalClinic');

  const hospSidebarItems = [
    allowedTabs.includes('reception') && { key: 'reception', label: t('hospitalReception') },
    allowedTabs.includes('doctor') && { key: 'doctor', label: t('hospitalDoctor') },
    allowedTabs.includes('lab') && { key: 'lab', label: t('hospitalLab') },
    allowedTabs.includes('pharmacy') && { key: 'pharmacy', label: t('hospitalPharmacy') },
    allowedTabs.includes('hospital_admin') && { key: 'hospital_admin', label: t('hospitalAdmin') },
  ].filter(Boolean);
  useRegisterSidebar(tenantDisplayName, hospSidebarItems, tab, setTab);

  const labCatalogueSection = (
    <section className="box" style={{ marginTop: 14 }}>
      <h2>{t('labCatalogueTitle')} ({testCatalogue.length})</h2>
      <p className="muted" style={{ marginTop: -4 }}>{t('labCatalogueDesc')}</p>
      {testCatalogue.length > 0 && (
        <div className="alo-table-wrap" style={{ marginBottom: 14 }}>
          <table className="alo-table">
            <thead><tr><th>{t('testNameCol')}</th><th>{t('categoryCol')}</th><th>{t('specimenCol')}</th></tr></thead>
            <tbody>
              {testCatalogue.map(item => (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong></td>
                  <td>{translateDynamic(item.category, lang)}</td>
                  <td>{translateDynamic(item.specimen_type, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form onSubmit={addLabTest}>
        <div className="grid2">
          <Field label={t('testNameReq')}><input required value={newTest.name} onChange={e => setNewTest({ ...newTest, name: e.target.value })} placeholder={t('testNamePlaceholder')} /></Field>
          <Field label={t('categoryReq')}><input required value={newTest.category} onChange={e => setNewTest({ ...newTest, category: e.target.value })} placeholder={t('categoryPlaceholder')} /></Field>
          <Field label={t('specimenTypeReq')}>
            <select value={newTest.specimen_type} onChange={e => setNewTest({ ...newTest, specimen_type: e.target.value })}>
              <option value="Blood">{t('specBlood')}</option>
              <option value="Urine">{t('specUrine')}</option>
              <option value="Swab">{t('specSwab')}</option>
              <option value="Stool">{t('specStool')}</option>
              <option value="Imaging">{t('specImaging')}</option>
              <option value="Other">{t('specOther')}</option>
            </select>
          </Field>
          <Field label={t('descriptionOptional')}><input value={newTest.description} onChange={e => setNewTest({ ...newTest, description: e.target.value })} placeholder={t('descriptionPlaceholder')} /></Field>
        </div>
        <button type="submit" style={{ marginTop: 10 }}>{t('addLabTestBtn')}</button>
      </form>
    </section>
  );

  return (
    <div>
      <div className="alo-page-head">
        <div>
          <h1 style={{ margin: 0, border: 'none', padding: 0 }}>
            {tenantDisplayName} · {t('dayClinicOps')}
          </h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {t('loggedInAs')} <strong>{session?.staff?.full_name || session?.email}</strong> ({translateRole(userRole, lang)})
          </p>
        </div>
        <button className="btn" onClick={reloadData}>{t('refresh')}</button>
      </div>

      {/* Role Navigation moved to Left Sidebar */}

      <Msg err={err} ok={ok} />

      {/* TAB 1: RECEPTION DESK */}
      {tab === 'reception' && allowedTabs.includes('reception') && (
        <div>
          <section className="box">
            <h2>{t('fastCheckIn')}</h2>
            <div className="row">
              <input
                type="text"
                placeholder={t('enterCodePlaceholder')}
                value={checkinCode}
                onChange={e => setCheckinCode(e.target.value.toUpperCase())}
                dir={checkinCode ? 'ltr' : undefined}
                style={{ maxWidth: 300 }}
              />
              <ActionButton onClick={doCheckin} disabled={!checkinCode.trim()} okText={t('checkedInOk')}>{t('checkinBtn')}</ActionButton>
              <button type="button" className="btn" onClick={() => setShowNewPatient(!showNewPatient)}>+ {t('newWalkInPatient')}</button>
            </div>

            {showNewPatient && (
              <form onSubmit={createPatient} style={{ marginTop: 16, borderTop: '1px solid #D9E3EF', paddingTop: 12 }}>
                <h3>{t('registerWalkInPatient')}</h3>
                <div className="grid2">
                  <Field label={t('mrnLabel')}><input required dir="ltr" value={newPatient.mrn} onChange={e => setNewPatient({ ...newPatient, mrn: e.target.value })} /></Field>
                  <Field label={t('fullName')}><input required value={newPatient.full_name} onChange={e => setNewPatient({ ...newPatient, full_name: e.target.value })} /></Field>
                  <Field label={t('phoneWithCode')}><input required dir="ltr" value={newPatient.phone} onChange={e => setNewPatient({ ...newPatient, phone: e.target.value })} /></Field>
                  <Field label={t('dob')}><input type="date" dir="ltr" value={newPatient.dob} onChange={e => setNewPatient({ ...newPatient, dob: e.target.value })} /></Field>
                  <Field label={t('doctor')}>
                    <select value={newPatient.assigned_doctor_id} onChange={e => setNewPatient({ ...newPatient, assigned_doctor_id: e.target.value })}>
                      <option value="">{lang === 'ar' ? '— غير معين (قائمة الاستقبال) —' : '— Unassigned (Reception Queue) —'}</option>
                      {hospitalDoctors.map(d => (
                        <option key={d.id} value={d.id}>{d.full_name}{d.specialty ? ` · ${d.specialty}` : ''}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <button type="submit" style={{ marginTop: 12 }}>{t('registerCreateCase')}</button>
              </form>
            )}
          </section>

          {apptRequests.length > 0 && (
            <section className="box" style={{ borderInlineStart: '4px solid #f59e0b' }}>
              <h2>{lang === 'ar' ? `طلبات تأكيد المواعيد (${apptRequests.length})` : `Pending Walk-in Confirmations (${apptRequests.length})`}</h2>
              <div className="alo-table-wrap">
                <table className="alo-table">
                  <thead>
                    <tr>
                      <th>{t('patient')}</th>
                      <th>{t('specialty')}</th>
                      <th>{lang === 'ar' ? 'الملاحظة / التفضيل' : 'Preferred Note'}</th>
                      <th>{lang === 'ar' ? 'التاريخ والوقت' : 'Confirm Date & Time'}</th>
                      <th>{t('doctor')}</th>
                      <th>{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apptRequests.map(reqItem => {
                      const draft = confirmDrafts[reqItem.id] || {};
                      const curDate = draft.date ?? (reqItem.preferred_dates?.[0] || new Date().toISOString().split('T')[0]);
                      const curTime = draft.time ?? '10:00';
                      const curDoc = draft.doctor_id !== undefined ? draft.doctor_id : (reqItem.doctor_id || '');
                      return (
                        <tr key={reqItem.id}>
                          <td><strong>{reqItem.patient_first_name}</strong></td>
                          <td>{reqItem.specialty ? translateDynamic(reqItem.specialty, lang) : '—'}</td>
                          <td style={{ fontSize: 12 }}>{reqItem.note || reqItem.preferred_window}</td>
                          <td>
                            <div className="row" style={{ gap: 6 }}>
                              <input
                                type="date"
                                dir="ltr"
                                value={curDate}
                                onChange={e => setConfirmDrafts(prev => ({ ...prev, [reqItem.id]: { ...prev[reqItem.id], date: e.target.value } }))}
                                style={{ maxWidth: 140 }}
                              />
                              <input
                                type="time"
                                dir="ltr"
                                value={curTime}
                                onChange={e => setConfirmDrafts(prev => ({ ...prev, [reqItem.id]: { ...prev[reqItem.id], time: e.target.value } }))}
                                style={{ maxWidth: 110 }}
                              />
                            </div>
                          </td>
                          <td>
                            <select
                              value={curDoc}
                              onChange={e => setConfirmDrafts(prev => ({ ...prev, [reqItem.id]: { ...prev[reqItem.id], doctor_id: e.target.value } }))}
                              style={{ maxWidth: 180 }}
                            >
                              <option value="">{t('unassigned')}</option>
                              {hospitalDoctors.map(d => (
                                <option key={d.id} value={d.id}>{d.full_name}</option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <div className="row" style={{ gap: 6 }}>
                              <button type="button" className="btn-success btn-sm" onClick={() => decideAppointmentRequest(reqItem, 'confirm')}>
                                {lang === 'ar' ? 'تأكيد' : 'Confirm'}
                              </button>
                              <button type="button" className="btn-danger btn-sm" onClick={() => decideAppointmentRequest(reqItem, 'decline')}>
                                {lang === 'ar' ? 'رفض' : 'Decline'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="box">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0 }}>{t('liveQueueBoard')}</h2>
              <input
                type="text"
                placeholder={t('searchReceptionPlaceholder')}
                value={receptionSearch}
                onChange={e => setReceptionSearch(e.target.value)}
                style={{ maxWidth: 300 }}
              />
            </div>
            <div className="cards alo-queue-board" style={{ marginTop: 14 }}>
              <div className="alo-queue-col">
                <div className="alo-queue-col-head">
                  <span>{t('queueScheduled')}</span>
                  <span className="alo-status-pill is-neutral" dir="ltr">{(queue.scheduled || []).filter(c => matchesFilter(c, receptionSearch)).length}</span>
                </div>
                {(queue.scheduled || []).filter(c => matchesFilter(c, receptionSearch)).map(c => (
                  <div key={c.id} className="alo-queue-item">
                    <div className="row" style={{ alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{c.patient?.full_name}</strong>
                      {(c.is_qr_mock || c.source === 'qr_mock' || c.source === 'qr') && (
                        <span className="alo-status-pill is-info">{t('qrSourceBadge')}</span>
                      )}
                    </div>
                    <div className="muted" style={{ fontSize: '0.82rem', marginTop: 2 }}>{c.appointment_time || t('noTime')} · {t('codeLabel')}: <code className="alo-code-chip" dir="ltr">{c.checkin_code}</code></div>
                    {c.patient?.phone && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{t('qrScheduledPhoneLabel')}: <span dir="ltr">{c.patient.phone}</span></div>
                    )}
                    {c.requested_specialty && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {translateDynamic(c.requested_specialty, lang)}
                        {c.doctor?.full_name ? ` · ${(lang === 'ar' && c.doctor?.name_ar) ? c.doctor.name_ar : c.doctor.full_name}` : ''}
                      </div>
                    )}
                    {(c.reason_for_visit || ((c.is_qr_mock || c.source === 'qr') && c.case_summary)) && (
                      <div className="muted" style={{ fontSize: 12 }}>{t('qrScheduledReasonLabel')}: {c.reason_for_visit || c.case_summary}</div>
                    )}
                    {!c.assigned_doctor_id && !c.is_qr_mock && (
                      <div className="row" style={{ gap: 6, marginTop: 6 }}>
                        <select
                          value={assignDrafts[c.id] || ''}
                          onChange={e => setAssignDrafts(prev => ({ ...prev, [c.id]: e.target.value }))}
                          style={{ fontSize: '0.8rem', padding: '4px 8px', maxWidth: 160 }}
                        >
                          <option value="">{lang === 'ar' ? 'تعيين طبيب...' : 'Assign doctor...'}</option>
                          {hospitalDoctors.map(d => (
                            <option key={d.id} value={d.id}>{d.full_name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={!assignDrafts[c.id]}
                          onClick={() => assignDoctorToCase(c.id, assignDrafts[c.id])}
                        >
                          {t('assign')}
                        </button>
                      </div>
                    )}
                    <div style={{ marginTop: 8 }}>
                      <button type="button" className="btn-sm" onClick={() => doCheckin(null, c.checkin_code)}>{t('checkInAction')}</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="alo-queue-col">
                <div className="alo-queue-col-head">
                  <span>{t('queueArrivedWaiting')}</span>
                  <span className="alo-status-pill is-warning" dir="ltr">{(queue.arrived || []).filter(c => matchesFilter(c, receptionSearch)).length}</span>
                </div>
                {(queue.arrived || []).filter(c => matchesFilter(c, receptionSearch)).map(c => (
                  <div key={c.id} className="alo-queue-item">
                    <span className="alo-code-chip" style={{ fontSize: '0.92rem' }} dir="ltr">{c.queue_number}</span>
                    <div style={{ marginTop: 4 }}><strong>{c.patient?.full_name}</strong></div>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>{translateDynamic(c.requested_specialty, lang)}</div>
                    {!c.assigned_doctor_id && !c.is_qr_mock && (
                      <div className="row" style={{ gap: 6, marginTop: 6 }}>
                        <select
                          value={assignDrafts[c.id] || ''}
                          onChange={e => setAssignDrafts(prev => ({ ...prev, [c.id]: e.target.value }))}
                          style={{ fontSize: '0.8rem', padding: '4px 8px', maxWidth: 160 }}
                        >
                          <option value="">{lang === 'ar' ? 'تعيين طبيب...' : 'Assign doctor...'}</option>
                          {hospitalDoctors.map(d => (
                            <option key={d.id} value={d.id}>{d.full_name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={!assignDrafts[c.id]}
                          onClick={() => assignDoctorToCase(c.id, assignDrafts[c.id])}
                        >
                          {t('assign')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="alo-queue-col is-highlight">
                <div className="alo-queue-col-head">
                  <span>{t('queueInClinic')}</span>
                  <span className="alo-status-pill is-info" dir="ltr">{(queue.in_clinic || []).filter(c => matchesFilter(c, receptionSearch)).length}</span>
                </div>
                {(queue.in_clinic || []).filter(c => matchesFilter(c, receptionSearch)).map(c => (
                  <div key={c.id} className="alo-queue-item">
                    <span className="alo-status-pill is-info" dir="ltr">{c.queue_number}</span>
                    <div style={{ marginTop: 4 }}><strong>{c.patient?.full_name}</strong></div>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>{t('withDoctorLabel')} {c.doctor?.full_name || t('doctor')}</div>
                  </div>
                ))}
              </div>

              <div className="alo-queue-col">
                <div className="alo-queue-col-head">
                  <span>{t('queueDoneCompleted')}</span>
                  <span className="alo-status-pill is-success" dir="ltr">{(queue.done || []).filter(c => matchesFilter(c, receptionSearch)).length}</span>
                </div>
                {(queue.done || []).filter(c => matchesFilter(c, receptionSearch)).map(c => (
                  <div key={c.id} className="alo-queue-item">
                    <div><strong dir="ltr">{c.queue_number}</strong> · {c.patient?.full_name}</div>
                    <div className="row" style={{ gap: 6, marginTop: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => openReceptionCase(c.id)}>{t('viewHistory')}</button>
                      <a className="btn btn-sm" href={`/api/v1/hospital/cases/${c.id}/report/pdf`} download={`Clinic_Visit_${c.case_number}.pdf`}>📄 {t('pdfLabel')}</a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="box" style={{ marginTop: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>{t('clinicCaseHistory')} ({receptionCases.filter(c => matchesFilter(c, receptionSearch)).length})</h2>
              <button type="button" className="btn" onClick={reloadData}>{t('refresh')}</button>
            </div>
            <div className="alo-table-wrap">
              <table className="alo-table">
                <thead>
                  <tr>
                    <th>{t('caseNumber')}</th>
                    <th>{t('queueCodeCol')}</th>
                    <th>{t('patientMrnCol')}</th>
                    <th>{t('doctor')}</th>
                    <th>{t('sourceCol')}</th>
                    <th>{t('status')}</th>
                    <th>{t('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {receptionCases.filter(c => matchesFilter(c, receptionSearch)).map(c => (
                    <tr key={c.id}>
                      <td><strong dir="ltr">{c.case_number}</strong></td>
                      <td><span dir="ltr">{c.queue_number || '—'}</span> · <code className="alo-code-chip" dir="ltr">{c.checkin_code}</code></td>
                      <td>{c.patient?.full_name || '—'}<br /><span className="muted" dir="ltr">{c.patient?.mrn || ''}</span></td>
                      <td>
                        {c.doctor?.full_name || (
                          !c.is_qr_mock ? (
                            <div className="row" style={{ gap: 4 }}>
                              <select
                                value={assignDrafts[c.id] || ''}
                                onChange={e => setAssignDrafts(prev => ({ ...prev, [c.id]: e.target.value }))}
                                style={{ fontSize: '0.8rem', padding: '4px 8px', maxWidth: 150 }}
                              >
                                <option value="">{t('unassigned')}</option>
                                {hospitalDoctors.map(d => (
                                  <option key={d.id} value={d.id}>{d.full_name}</option>
                                ))}
                              </select>
                              {assignDrafts[c.id] && (
                                <button type="button" className="btn-sm" onClick={() => assignDoctorToCase(c.id, assignDrafts[c.id])}>
                                  {t('assign')}
                                </button>
                              )}
                            </div>
                          ) : t('unassigned')
                        )}
                      </td>
                      <td><span className="muted">{c.source === 'hospital' ? t('walkIn') : translateStatus(c.source, lang)}</span></td>
                      <td><StatusBadge status={c.status} /></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => openReceptionCase(c.id)}>{t('viewDetails')}</button>
                          <a
                            className="btn btn-sm"
                            href={`/api/v1/hospital/cases/${c.id}/report/pdf`}
                            download={`Clinic_Visit_${c.case_number}.pdf`}
                          >
                            📄 {t('pdfLabel')}
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {receptionCases.filter(c => matchesFilter(c, receptionSearch)).length === 0 && (
                    <tr><td colSpan={7} className="muted">{t('noClinicCases')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <CaseDetailsModal
            caseData={selectedReceptionCase}
            onClose={() => setSelectedReceptionCase(null)}
          />
        </div>
      )}

      {/* TAB 2: DOCTOR CONSULTATION DESK */}
      {tab === 'doctor' && allowedTabs.includes('doctor') && (() => {
        const currentMap = new Map();
        for (const c of [...(queue.in_clinic || []), ...(queue.arrived || [])]) {
          currentMap.set(c.id, c);
        }
        for (const c of doctorCases) {
          if (['in_consultation', 'pending_lab', 'pending_pharmacy'].includes(c.status) && c.arrival_status !== 'done') {
            if (!currentMap.has(c.id)) currentMap.set(c.id, c);
          }
        }
        const currentDoctorRows = [...currentMap.values()].filter(c => matchesFilter(c, doctorSearch));
        const upcomingDoctorRows = doctorCases
          .filter(c => c.arrival_status === 'scheduled' && !['completed', 'cancelled', 'in_consultation', 'pending_lab', 'pending_pharmacy'].includes(c.status))
          .filter(c => matchesFilter(c, doctorSearch));
        const pastDoctorRows = doctorCases
          .filter(c => c.arrival_status === 'done' || ['completed', 'cancelled'].includes(c.status))
          .filter(c => matchesFilter(c, doctorSearch));

        return (
        <div>
          {!activeCase ? (
            <>
              <section className="box">
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <h2>{lang === 'ar' ? 'الاستشارات الحالية' : 'Current Consultations'} ({currentDoctorRows.length})</h2>
                  <input
                    type="text"
                    placeholder={t('searchDoctorPlaceholder')}
                    value={doctorSearch}
                    onChange={e => setDoctorSearch(e.target.value)}
                    style={{ maxWidth: 300 }}
                  />
                </div>
                {!currentDoctorRows.length && <p className="muted" style={{ marginTop: 12 }}>{t('noPatientsWaiting')}</p>}
                {!!currentDoctorRows.length && (
                  <div className="alo-table-wrap" style={{ marginTop: 12 }}>
                    <table className="alo-table">
                      <thead>
                        <tr><th>{t('queueCol')}</th><th>{t('type')}</th><th>{t('patientNameCol')}</th><th>{t('mrnShort')}</th><th>{t('specialty')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr>
                      </thead>
                      <tbody>
                        {currentDoctorRows.map(c => (
                          <tr key={c.id}>
                            <td><strong dir="ltr">{c.queue_number || c.case_number}</strong></td>
                            <td><span className="alo-type-pill is-walkin">{lang === 'ar' ? 'حضوري' : 'WALK-IN'}</span></td>
                            <td>{c.patient?.full_name}</td>
                            <td dir="ltr">{c.patient?.mrn}</td>
                            <td>{translateDynamic(c.requested_specialty || 'General', lang)}</td>
                            <td><StatusBadge status={c.status} /></td>
                            <td>
                              <button className="btn-sm" onClick={() => callPatient(c.id)}>
                                {c.arrival_status === 'in_clinic' || ['in_consultation', 'pending_lab', 'pending_pharmacy'].includes(c.status) ? t('openCase') : t('callIntoClinic')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="box" style={{ marginTop: 14 }}>
                <h2>{lang === 'ar' ? 'الاستشارات القادمة' : 'Upcoming Consultations'} ({upcomingDoctorRows.length})</h2>
                {!upcomingDoctorRows.length ? (
                  <p className="muted">{t('noItems')}</p>
                ) : (
                  <div className="alo-table-wrap">
                    <table className="alo-table">
                      <thead>
                        <tr><th>{t('caseNumber')}</th><th>{t('type')}</th><th>{t('patientNameCol')}</th><th>{t('specialty')}</th><th>{lang === 'ar' ? 'الموعد' : 'Scheduled'}</th><th>{t('actions')}</th></tr>
                      </thead>
                      <tbody>
                        {upcomingDoctorRows.map(c => (
                          <tr key={c.id}>
                            <td dir="ltr"><strong>{c.case_number}</strong> · <span className="muted">{c.checkin_code}</span></td>
                            <td><span className="alo-type-pill is-walkin">{lang === 'ar' ? 'حضوري' : 'WALK-IN'}</span></td>
                            <td>{c.patient?.full_name}</td>
                            <td>{translateDynamic(c.requested_specialty || 'General', lang)}</td>
                            <td dir="ltr">{c.appointment_date || '—'}{c.appointment_time ? ` ${c.appointment_time}` : ''}</td>
                            <td>
                              <button type="button" className="btn btn-sm" onClick={() => openReceptionCase(c.id)}>
                                {t('viewDetails')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="box" style={{ marginTop: 14 }}>
                <h2>{lang === 'ar' ? 'الاستشارات السابقة' : 'Past Consultations'} ({pastDoctorRows.length})</h2>
                {!pastDoctorRows.length ? (
                  <p className="muted">{t('noItems')}</p>
                ) : (
                  <div className="alo-table-wrap">
                    <table className="alo-table">
                      <thead>
                        <tr><th>{t('caseNumber')}</th><th>{t('type')}</th><th>{t('patientNameCol')}</th><th>{t('specialty')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr>
                      </thead>
                      <tbody>
                        {pastDoctorRows.map(c => (
                          <tr key={c.id}>
                            <td dir="ltr"><strong>{c.case_number}</strong></td>
                            <td><span className="alo-type-pill is-walkin">{lang === 'ar' ? 'حضوري' : 'WALK-IN'}</span></td>
                            <td>{c.patient?.full_name}</td>
                            <td>{translateDynamic(c.requested_specialty || 'General', lang)}</td>
                            <td><StatusBadge status={c.status} /></td>
                            <td>
                              <div className="row" style={{ gap: 6 }}>
                                <button type="button" className="btn btn-sm" onClick={() => openReceptionCase(c.id)}>{t('viewHistory')}</button>
                                <a className="btn btn-sm" href={`/api/v1/hospital/cases/${c.id}/report/pdf`} download={`Clinic_Visit_${c.case_number}.pdf`}>
                                  📄 {t('pdfLabel')}
                                </a>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <CaseDetailsModal
                caseData={selectedReceptionCase}
                onClose={() => setSelectedReceptionCase(null)}
              />
            </>
          ) : (
            <div>
              <section className="box">
                <div className="alo-page-head" style={{ marginBottom: 10 }}>
                  <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="alo-type-pill is-walkin">{lang === 'ar' ? 'حضوري' : 'WALK-IN'}</span>
                    <span>{t('consultingHeading')}: {activeCase.patient?.full_name} (<span dir="ltr">{activeCase.queue_number || activeCase.case_number}</span>)</span>
                  </h2>
                  <button type="button" className="btn" onClick={() => setActiveCase(null)}>{dirArrow('back', lang)} {t('backToQueue')}</button>
                </div>
                <p className="muted">
                  {t('mrnShort')}: <span dir="ltr">{activeCase.patient?.mrn || '—'}</span>
                  {' · '}{t('caseLabel')}: <span dir="ltr">{activeCase.case_number}</span>
                  {activeCase.appointment_date ? ` · ${activeCase.appointment_date}${activeCase.appointment_time ? ` ${activeCase.appointment_time}` : ''}` : ''}
                  {activeCase.patient?.gender ? ` · ${translateStatus(activeCase.patient.gender, lang)}` : ''}
                  {activeCase.patient?.dob ? ` · ${t('dob')}: ${activeCase.patient.dob}` : ''}
                </p>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: '0.9rem' }}>
                  <div><strong>{t('complaintLabel')}:</strong> {activeCase.case_summary || '—'}</div>
                  {activeCase.patient_question && (
                    <div style={{ marginTop: 4 }}><strong>{t('symptoms')}:</strong> {activeCase.patient_question}</div>
                  )}
                </div>

                <Field label={t('doctorNotesDiagnosis')}>
                  <textarea
                    value={doctorOpinion}
                    onChange={e => setDoctorOpinion(e.target.value)}
                    placeholder={t('clinicalNotesPlaceholder')}
                    style={{ minHeight: 120 }}
                  />
                </Field>

                <div className="row" style={{ marginTop: 12, gap: 10 }}>
                  <ActionButton
                    onClick={saveOpinion}
                    disabled={!doctorOpinion.trim() && !(activeCase.lab_tests?.length || activeCase.medications?.length)}
                    okText={t('savedOk')}
                  >
                    {t('completeConsultSave')}
                  </ActionButton>
                  <button type="button" className="btn" onClick={() => setShowIntlModal(true)}>{t('reqGlobalSecondOpinionBtn')}</button>
                  <a
                    className="btn"
                    href={`/api/v1/hospital/cases/${activeCase.id}/report/pdf`}
                    download={`Clinic_Visit_${activeCase.case_number}.pdf`}
                  >
                    {t('downloadVisitSummaryPdf')}
                  </a>
                </div>

                {(activeCase.lab_tests?.length > 0 || activeCase.medications?.length > 0) && (
                  <div style={{ marginTop: 14, borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
                    {activeCase.lab_tests?.length > 0 && (
                      <div style={{ marginBottom: 8 }}>
                        <strong>{t('orderedLabTests')} ({activeCase.lab_tests.length}):</strong>
                        <ul style={{ margin: '4px 0', paddingInlineStart: 18 }}>
                          {activeCase.lab_tests.map(lt => (
                            <li key={lt.id}>
                              {lt.test_name} (<span dir="ltr">{lt.specimen_id}</span>) — <strong>{translateStatus(lt.status, lang)}</strong>
                              {lt.results ? `: ${typeof lt.results === 'object' ? (lt.results.text_result || JSON.stringify(lt.results)) : String(lt.results)}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activeCase.medications?.length > 0 && (
                      <div>
                        <strong>{t('prescribedMeds')} ({activeCase.medications.length}):</strong>
                        <ul style={{ margin: '4px 0', paddingInlineStart: 18 }}>
                          {activeCase.medications.map(m => (
                            <li key={m.id}>
                              {m.drug_name} ({m.dosage}) — <strong>{translateStatus(m.dispense_status || m.status || 'prescribed', lang)}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Order Lab & Rx (Batch Add, Add, Add — No Dropdowns) */}
              <div className="grid2">
                <section className="box">
                  <h3>{t('orderLabTestTitle')}</h3>
                  <datalist id="hosp-test-catalogue-list">
                    {testCatalogue.map(item => (
                      <option key={item.id} value={item.name}>
                        {item.name} ({translateDynamic(item.category, lang)} - {translateDynamic(item.specimen_type, lang)})
                      </option>
                    ))}
                  </datalist>
                  {labRows.map((row, idx) => (
                    <div key={idx} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 10, background: '#f8fafc' }}>
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <strong style={{ fontSize: '0.84rem' }}>{lang === 'ar' ? `فحص ${idx + 1}` : `Test #${idx + 1}`}</strong>
                        {labRows.length > 1 && (
                          <button type="button" className="btn-danger btn-sm" onClick={() => setLabRows(labRows.filter((_, j) => j !== idx))}>
                            ×
                          </button>
                        )}
                      </div>
                      <Field label={lang === 'ar' ? 'اسم الفحص *' : 'Test Name *'}>
                        <input
                          list="hosp-test-catalogue-list"
                          value={row.test_name}
                          onChange={e => updateLabRow(idx, 'test_name', e.target.value)}
                          placeholder={lang === 'ar' ? 'مثال: صورة دم كاملة (CBC)' : 'e.g. Complete Blood Count (CBC)'}
                        />
                      </Field>
                      <div className="grid2">
                        <Field label={lang === 'ar' ? 'نوع العينة' : 'Specimen Type'}>
                          <input
                            value={row.specimen_type}
                            onChange={e => updateLabRow(idx, 'specimen_type', e.target.value)}
                            placeholder="Blood / Urine / Imaging"
                          />
                        </Field>
                        <Field label={lang === 'ar' ? 'الأولوية' : 'Priority'}>
                          <div className="row" style={{ gap: 4, marginTop: 4 }}>
                            {['routine', 'urgent', 'stat'].map(pr => (
                              <button
                                key={pr}
                                type="button"
                                className={row.priority === pr ? 'btn-sm' : 'btn btn-sm'}
                                onClick={() => updateLabRow(idx, 'priority', pr)}
                              >
                                {translateStatus(pr, lang)}
                              </button>
                            ))}
                          </div>
                        </Field>
                      </div>
                    </div>
                  ))}
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <button type="button" className="btn" onClick={() => setLabRows([...labRows, emptyLabRow()])}>
                      + {lang === 'ar' ? 'إضافة فحص آخر' : 'Add Test'}
                    </button>
                    <ActionButton onClick={orderLab} disabled={!validLabRows.length} okText={t('orderedOk')}>
                      {lang === 'ar' ? `طلب الفحوصات (${validLabRows.length})` : `Order All Tests (${validLabRows.length})`}
                    </ActionButton>
                  </div>
                </section>

                <section className="box">
                  <h3>{t('prescribeMedTitle')}</h3>
                  <form onSubmit={addPrescription}>
                    {medRows.map((row, idx) => (
                      <div key={idx} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 10, marginBottom: 10, background: '#f8fafc' }}>
                        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                          <strong style={{ fontSize: '0.84rem' }}>{lang === 'ar' ? `دواء ${idx + 1}` : `Medicine #${idx + 1}`}</strong>
                          {medRows.length > 1 && (
                            <button type="button" className="btn-danger btn-sm" onClick={() => setMedRows(medRows.filter((_, j) => j !== idx))}>
                              ×
                            </button>
                          )}
                        </div>
                        <Field label={`${t('drugName')} *`}>
                          <input value={row.drug_name} onChange={e => updateMedRow(idx, 'drug_name', e.target.value)} placeholder={t('drugNamePlaceholder')} />
                        </Field>
                        <Field label={`${t('dosage')} *`}>
                          <input value={row.dosage} onChange={e => updateMedRow(idx, 'dosage', e.target.value)} placeholder={t('dosagePlaceholder')} />
                        </Field>
                        <div className="grid2">
                          <Field label={t('frequency')}>
                            <input placeholder={lang === 'ar' ? 'مثال: مرة واحدة يوميًا' : 'e.g. Once daily'} value={row.frequency} onChange={e => updateMedRow(idx, 'frequency', e.target.value)} />
                          </Field>
                          <Field label={t('durationDaysLabel')}>
                            <input type="number" value={row.duration_days} onChange={e => updateMedRow(idx, 'duration_days', e.target.value)} />
                          </Field>
                        </div>
                      </div>
                    ))}
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                      <button type="button" className="btn" onClick={() => setMedRows([...medRows, emptyMedRow()])}>
                        + {lang === 'ar' ? 'إضافة دواء آخر' : 'Add Medicine'}
                      </button>
                      <button type="submit" disabled={!validMedRows.length}>
                        {lang === 'ar' ? `إرسال للصيدلية (${validMedRows.length})` : `Send All to Pharmacy (${validMedRows.length})`}
                      </button>
                    </div>
                  </form>
                </section>
              </div>
            </div>
          )}

          {/* Bridge 2 Modal */}
          {showIntlModal && (
            <div className="alo-case-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setShowIntlModal(false)}>
              <div className="alo-case-modal" style={{ maxWidth: 600 }} onClick={e => e.stopPropagation()}>
                <header className="alo-case-modal-header">
                  <h2 className="alo-case-modal-title" style={{ margin: 0 }}>{t('reqIntlOpinionModalTitle')}</h2>
                  <button type="button" className="btn alo-case-modal-close" onClick={() => setShowIntlModal(false)} aria-label={t('close')}>✕</button>
                </header>
                <div className="alo-case-modal-body">
                  <p className="muted" style={{ marginTop: 0 }}>{t('reqIntlOpinionModalDesc')}</p>
                  <form onSubmit={requestBridge2Opinion}>
                    <Field label={t('reqGlobalSpecialty')}>
                      <input required value={intlOpinionForm.specialty} onChange={e => setIntlOpinionForm({ ...intlOpinionForm, specialty: e.target.value })} placeholder={t('reqGlobalSpecialtyPlaceholder')} />
                    </Field>
                    <Field label={t('specificClinicalQuestion')}>
                      <textarea required value={intlOpinionForm.clinical_question} onChange={e => setIntlOpinionForm({ ...intlOpinionForm, clinical_question: e.target.value })} placeholder={t('specificClinicalQuestionPlaceholder')} />
                    </Field>
                    <Field label={t('consentingPersonName')}>
                      <input required value={intlOpinionForm.consented_by_name} onChange={e => setIntlOpinionForm({ ...intlOpinionForm, consented_by_name: e.target.value })} placeholder={t('consentingPersonPlaceholder')} />
                    </Field>
                    <div style={{ margin: '12px 0' }}>
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontWeight: 500, cursor: 'pointer' }}>
                        <input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={intlOpinionForm.patient_consent} onChange={e => setIntlOpinionForm({ ...intlOpinionForm, patient_consent: e.target.checked })} />
                        <span><strong>{t('patientExplicitConsentPrefix')}</strong> {t('patientExplicitConsentText')}</span>
                      </label>
                    </div>
                    <div className="row" style={{ marginTop: 16, gap: 10 }}>
                      <button type="submit" disabled={!intlOpinionForm.patient_consent}>{t('submitOpinionRequest')}</button>
                      <button type="button" className="btn" onClick={() => setShowIntlModal(false)}>{t('cancel')}</button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* TAB 3: LABORATORY WORKBENCH */}
      {tab === 'lab' && allowedTabs.includes('lab') && (
        <div>
          <section className="box">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>{t('labOrderQueue')}</h2>
              <span className="alo-status-pill is-info" dir="ltr">{labTests.length}</span>
            </div>
            {!labTests.length && <p className="muted">{t('noLabTestsPending')}</p>}
            {labTests.length > 0 && (
              <div className="alo-table-wrap">
                <table className="alo-table">
                  <thead>
                    <tr><th>{t('specimenId')}</th><th>{t('testNameCol')}</th><th>{t('priorityCol')}</th><th>{t('status')}</th><th>{t('resultsCol')}</th><th>{t('actions')}</th></tr>
                  </thead>
                  <tbody>
                    {labTests.map(lt => {
                      const priorityTone = lt.priority === 'stat' ? 'is-danger' : lt.priority === 'urgent' ? 'is-warning' : 'is-neutral';
                      const isDoneResult = ['resulted', 'verified', 'amended'].includes(lt.status);
                      return (
                        <tr key={lt.id}>
                          <td><code className="alo-code-chip" dir="ltr">{lt.specimen_id}</code></td>
                          <td>
                            <div style={{ fontWeight: 600, color: '#062B62' }}>{lt.test_name}</div>
                            <div className="muted" style={{ fontSize: '0.78rem' }}>{translateDynamic(lt.specimen_type, lang)}</div>
                          </td>
                          <td><span className={`alo-status-pill ${priorityTone}`}>{translateStatus(lt.priority, lang)}</span></td>
                          <td><StatusBadge status={lt.status} /></td>
                          <td>
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              {lt.critical_result && <span className="alo-status-pill is-danger">{t('criticalBadge')}</span>}
                              {lt.has_abnormal && <span className="alo-status-pill is-alert">{t('abnormalBadge')}</span>}
                              {!lt.critical_result && !lt.has_abnormal && isDoneResult && (
                                <span className="alo-status-pill is-success">{translateStatus(lt.status, lang)}</span>
                              )}
                              {!lt.critical_result && !lt.has_abnormal && !isDoneResult && (
                                <span className="alo-status-pill is-neutral">{t('pendingLabel')}</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="row" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="btn-sm"
                                onClick={() => { setSelectedLabTest(lt); setLabResultData(JSON.stringify(lt.results || {}, null, 2)); }}
                              >
                                {isDoneResult ? t('amendResult') : t('enterResult')}
                              </button>
                              <button type="button" className="btn btn-sm" onClick={() => setTubeLabelTest(lt)}>
                                {t('tubeLabelBtn')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedLabTest && (
            <section className="box" style={{ borderInlineStart: '4px solid #037B7E' }}>
              <h3>{t('enterAmendResultTitle')}: {selectedLabTest.test_name} (<span dir="ltr">{selectedLabTest.specimen_id}</span>)</h3>
              <Field label={t('resultDataLabel')}>
                <textarea
                  dir="ltr"
                  value={labResultData}
                  onChange={e => setLabResultData(e.target.value)}
                  placeholder={t('resultDataPlaceholder')}
                  style={{ minHeight: 90 }}
                />
              </Field>
              <div className="row" style={{ margin: '10px 0', gap: 16 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}><input type="checkbox" style={{ width: 'auto' }} checked={isAbnormal} onChange={e => setIsAbnormal(e.target.checked)} /> {t('abnormalFlag')}</label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}><input type="checkbox" style={{ width: 'auto' }} checked={isCritical} onChange={e => setIsCritical(e.target.checked)} /> {t('criticalFlag')}</label>
              </div>
              {['resulted', 'verified', 'amended'].includes(selectedLabTest.status) && (
                <Field label={t('amendmentReasonLabel')}>
                  <input value={amendReason} onChange={e => setAmendReason(e.target.value)} placeholder={t('amendmentReasonPlaceholder')} />
                </Field>
              )}
              <div className="row" style={{ marginTop: 12, gap: 10 }}>
                <ActionButton onClick={submitResult} okText={t('verifiedOk')}>{t('saveVerifyResult')}</ActionButton>
                <button type="button" className="btn" onClick={() => setSelectedLabTest(null)}>{t('cancel')}</button>
              </div>
            </section>
          )}
          {labCatalogueSection}
        </div>
      )}

      {/* TAB 4: PHARMACY DISPENSING */}
      {tab === 'pharmacy' && allowedTabs.includes('pharmacy') && (
        <section className="box">
          <h2>{t('pharmacyDeskTitle')}</h2>
          {!rxQueue.length && <p className="muted">{t('noRxPending')}</p>}
          {rxQueue.length > 0 && (
            <div className="alo-table-wrap">
              <table className="alo-table">
                <thead>
                  <tr><th>{t('caseNumber')}</th><th>{t('patient')}</th><th>{t('mrnShort')}</th><th>{t('prescriptionCol')}</th><th>{t('dosageInstructionsCol')}</th><th>{t('actions')}</th></tr>
                </thead>
                <tbody>
                  {rxQueue.map(m => (
                    <tr key={m.id}>
                      <td><strong dir="ltr">{m.case_number}</strong></td>
                      <td>{m.patient_name}</td>
                      <td dir="ltr">{m.patient_mrn}</td>
                      <td><strong>{m.drug_name}</strong></td>
                      <td>{m.dosage} · {translateDynamic(m.frequency, lang)} · {t('forDaysText', { days: m.duration_days })}</td>
                      <td>
                        <ActionButton onClick={() => dispenseMedication(m.id)} okText={t('dispensedOk')}>{t('dispenseMed')}</ActionButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: ADMIN / SLOTS */}
      {tab === 'hospital_admin' && allowedTabs.includes('hospital_admin') && (
        <div>
          <HospitalQrManagement session={session} />
          <section className="box">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0 }}>{t('hospitalStaffMembers')} ({staffList.length})</h2>
              <button className="btn" onClick={() => setShowAddStaff(true)}>
                + {t('addStaffMember')}
              </button>
            </div>
            <div className="alo-table-wrap">
              <table className="alo-table">
                <thead>
                  <tr>
                    <th>{t('fullName')}</th>
                    <th>{t('roleCol')}</th>
                    <th>{t('phoneE164')}</th>
                    <th>{t('specialty')}</th>
                    <th>{t('status')}</th>
                    <th>{t('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {staffList.map(s => (
                    <tr key={s.id}>
                      <td><strong>{s.full_name}</strong></td>
                      <td>{translateRole(s.role, lang)}</td>
                      <td dir="ltr">{s.phone_e164 || s.phone}</td>
                      <td>{s.specialty ? translateDynamic(s.specialty, lang) : '—'}</td>
                      <td>
                        <span className={`alo-status-pill ${s.is_active ? 'is-success' : 'is-neutral'}`}>
                          {s.is_active ? t('activeLabel') : t('inactiveLabel')}
                        </span>
                      </td>
                      <td>
                        {s.id !== session?.staff?.id ? (
                          <button
                            type="button"
                            className={`btn-sm ${s.is_active ? 'btn-danger' : 'btn-success'}`}
                            onClick={() => toggleStaffActive(s)}
                          >
                            {s.is_active ? t('deactivateBtn') : t('activateBtn')}
                          </button>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>{t('currentUserLabel')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Add Staff Modal */}
          {showAddStaff && (
            <div className="alo-case-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setShowAddStaff(false)}>
              <div className="alo-case-modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
                <header className="alo-case-modal-header">
                  <h3 className="alo-case-modal-title" style={{ margin: 0 }}>{t('addStaffMember')}</h3>
                  <button type="button" className="btn alo-case-modal-close" onClick={() => setShowAddStaff(false)} aria-label={t('close')}>✕</button>
                </header>
                <div className="alo-case-modal-body">
                  <form onSubmit={createStaff}>
                    <Field label={t('fullName')}>
                      <input
                        required
                        placeholder={t('staffNamePlaceholder')}
                        value={newStaff.full_name}
                        onChange={e => setNewStaff({ ...newStaff, full_name: e.target.value })}
                      />
                    </Field>
                    <Field label={t('staffRoleLabel')}>
                      <select
                        value={newStaff.role}
                        onChange={e => setNewStaff({ ...newStaff, role: e.target.value })}
                      >
                        <option value="doctor">{t('roleDoctor')}</option>
                        <option value="reception">{t('roleReception')}</option>
                        <option value="lab">{t('roleLab')}</option>
                        <option value="pharmacy">{t('rolePharmacy')}</option>
                      </select>
                    </Field>
                    {newStaff.role === 'doctor' && (
                      <Field label={t('clinicalSpecialtyLabel')}>
                        <select
                          required
                          value={newStaff.specialty || (specialtiesList[0]?.name_en || '')}
                          onChange={e => setNewStaff({ ...newStaff, specialty: e.target.value })}
                        >
                          {specialtiesList.map(s => (
                            <option key={s.id} value={s.name_en}>
                              {lang === 'ar' && s.name_ar ? `${s.name_ar} (${s.name_en})` : `${s.name_en}${s.name_ar ? ` (${s.name_ar})` : ''}`}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                    <Field label={t('whatsappMobileLabel')}>
                      <input
                        required
                        dir="ltr"
                        placeholder="+966501112244"
                        value={newStaff.phone}
                        onChange={e => setNewStaff({ ...newStaff, phone: e.target.value })}
                      />
                    </Field>
                    <Field label={t('preferredLanguageLabel')}>
                      <select
                        value={newStaff.preferred_lang}
                        onChange={e => setNewStaff({ ...newStaff, preferred_lang: e.target.value })}
                      >
                        <option value="en">English (en)</option>
                        <option value="ar">العربية (ar)</option>
                      </select>
                    </Field>
                    <div className="row" style={{ marginTop: 16, gap: 10 }}>
                      <button type="submit">{t('addStaffMember')}</button>
                      <button type="button" className="btn" onClick={() => setShowAddStaff(false)}>{t('cancel')}</button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          <section className="box">
            <h2>{t('doctorSlotTemplates')} ({slotTemplates.length})</h2>
            <div className="alo-table-wrap">
              <table className="alo-table">
                <thead>
                  <tr><th>{t('doctor')}</th><th>{t('weekdaysCol')}</th><th>{t('timesCol')}</th><th>{t('durationCol')}</th><th>{t('activeCol')}</th></tr>
                </thead>
                <tbody>
                  {slotTemplates.map(slot => (
                    <tr key={slot.id}>
                      <td>{slot.doctor?.full_name || slot.doctor_id}</td>
                      <td>{translateDynamic(slot.weekdays?.join(', '), lang)}</td>
                      <td dir="ltr">{slot.times?.join(', ')}</td>
                      <td>{slot.duration_min} {t('minUnit')}</td>
                      <td>
                        <span className={`alo-status-pill ${slot.active ? 'is-success' : 'is-neutral'}`}>
                          {slot.active ? t('activeLabel') : t('inactiveLabel')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {labCatalogueSection}
        </div>
      )}

      {/* Tube Barcode Label Printable Modal (DEC-063) */}
      {tubeLabelTest && (
        <div className="alo-case-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setTubeLabelTest(null)}>
          <div className="alo-case-modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <header className="alo-case-modal-header">
              <h3 className="alo-case-modal-title" style={{ margin: 0 }}>{t('tubeLabelTitle')}</h3>
              <button type="button" className="btn alo-case-modal-close" onClick={() => setTubeLabelTest(null)} aria-label={t('close')}>✕</button>
            </header>
            <div className="alo-case-modal-body" style={{ textAlign: 'center' }}>
              <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>{t('tubeLabelSubtitle')}</p>

              <div style={{ border: '2px dashed #062B62', borderRadius: 10, padding: 16, margin: '14px auto', maxWidth: 320, background: '#FFFFFF' }}>
                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, color: '#037B7E' }}>{tenantDisplayName}</div>
                <div style={{ fontSize: 14, fontWeight: 800, margin: '4px 0', color: '#062B62' }}>{tubeLabelTest.test_name}</div>
                {tubeLabelTest.barcode_svg ? (
                  <div dangerouslySetInnerHTML={{ __html: tubeLabelTest.barcode_svg }} style={{ margin: '8px 0', display: 'flex', justifyContent: 'center' }} />
                ) : (
                  <div style={{ fontFamily: 'monospace', fontSize: 18, fontWeight: 900, letterSpacing: 2, margin: '8px 0', color: '#062B62' }} dir="ltr">
                    {tubeLabelTest.specimen_id}
                  </div>
                )}
                <div style={{ fontSize: 11, fontFamily: 'monospace', fontWeight: 700 }} dir="ltr">{tubeLabelTest.specimen_id}</div>
                <div className="muted" style={{ fontSize: 10, marginTop: 4 }}>
                  {translateDynamic(tubeLabelTest.specimen_type || 'Blood', lang)} · {new Date(tubeLabelTest.created_at || Date.now()).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB')}
                </div>
              </div>

              <div className="row" style={{ justifyContent: 'center', gap: 10, marginTop: 16 }}>
                <button type="button" onClick={() => window.print()}>{t('printLabel')}</button>
                <button type="button" className="btn" onClick={() => setTubeLabelTest(null)}>{t('close')}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
