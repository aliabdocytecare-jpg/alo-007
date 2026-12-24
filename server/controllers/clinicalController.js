// Clinical domain — US-NUR-003/004, US-DOC-003..007, US-CRD-008/011, F-MEET, F-RX.
import { db } from '../config/db.js';
import { ah, httpError, audit } from '../lib/helpers.js';
import { transition } from '../services/caseService.js';
import { TERMINAL } from '../services/stateMachine.js';
import { notify, notifyCoordinators, getRecentNotificationWaitSec } from '../services/notificationService.js';
import { issueLink } from '../services/magicLinkService.js';

const MEET_RE = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i;

function assertCaseOpenForClinicalWrite(c) {
  if (TERMINAL.includes(c?.status)) {
    throw httpError(409, 'This consultation is closed; clinical updates are no longer permitted.', 'CASE_TERMINAL');
  }
}

// US-NUR-003: vitals saved with nurse + timestamp. US-NUR-004 AC3: read-only after routing.
export const saveVitals = ah(async (req, res) => {
  if (req.case.intake_completed) throw httpError(409, 'Intake is complete. This case is read-only for nursing.');
  const { blood_pressure, heart_rate, temperature, weight, height, spo2, nursing_notes } = req.body;
  const { data, error } = await db.from('vitals').insert({
    case_id: req.case.id, nurse_id: req.session.sub,
    blood_pressure: blood_pressure || null, heart_rate: heart_rate || null, temperature: temperature || null,
    weight: weight || null, height: height || null, spo2: spo2 || null, nursing_notes: nursing_notes || null
  }).select().single();
  if (error) throw httpError(500, error.message);
  await audit(req, 'VITALS_RECORDED', { resourceType: 'case', resourceId: req.case.id });
  res.status(201).json(data);
});

// US-NUR-004: route to coordinator; case becomes read-only for nurse.
export const completeIntake = ah(async (req, res) => {
  if (req.case.intake_completed) throw httpError(409, 'Intake already completed.');
  await db.from('cases').update({ intake_completed: true }).eq('id', req.case.id);
  await db.from('case_timeline').insert({
    case_id: req.case.id, from_status: req.case.status, to_status: req.case.status,
    actor_id: req.session.sub, actor_role: 'nurse', note: 'Clinical triage intake completed by ALO Nurse', patient_visible: false
  });
  await audit(req, 'INTAKE_COMPLETED', { resourceType: 'case', resourceId: req.case.id });
  await notifyCoordinators({ event: 'INTAKE_DONE', caseId: req.case.id, title: 'Intake completed', body: `Case ${req.case.case_number}: nursing intake complete. Ready for next step.` });
  res.json({ ok: true });
});

// Coordinator/Nurse scheduling -> APPOINTMENT_SCHEDULED + N-03. Supports Stream 2 Live Tripartite Video.
export const schedule = ah(async (req, res) => {
  const c = req.case;
  if (c.service_type !== 'CONSULTATION') throw httpError(409, 'Only consultation cases can be scheduled.');
  if (!['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status)) {
    throw httpError(409, 'Case must be ready for assignment or assigned before scheduling.');
  }
  const {
    scheduled_at,
    clinic_name,
    clinic_address,
    meet_url,
    is_tripartite,
    specialist_name,
    specialist_phone,
    deidentified_consent,
    questions,
    translated_reason_en,
    translated_history_en
  } = req.body;
  if (!scheduled_at || new Date(scheduled_at) <= new Date()) throw httpError(400, 'Appointment must be in the future.');
  const cleanMeetUrl = meet_url ? String(meet_url).trim() : '';
  if (cleanMeetUrl && !MEET_RE.test(cleanMeetUrl)) {
    throw httpError(400, 'Enter a valid Google Meet link (https://meet.google.com/xxx-xxxx-xxx).');
  }

  if (specialist_name && specialist_phone) {
    if (!deidentified_consent) {
      throw httpError(400, 'Saudi Privacy Law compliance: You must confirm that all patient-identifying information has been hidden/redacted.');
    }
    const cleanQuestions = Array.isArray(questions) ? questions.map(q => String(q || '').trim()).filter(Boolean) : [];
    if (cleanQuestions.length < 1) {
      throw httpError(400, 'At least 1 clinical question for the International Consultant is required.');
    }
    const updatedHistory = {
      ...(typeof c.history === 'object' && c.history ? c.history : {}),
      ...(translated_reason_en?.trim() ? { translated_reason_en: translated_reason_en.trim() } : {}),
      ...(translated_history_en?.trim() ? { translated_history_en: translated_history_en.trim() } : {}),
      nurse_questions: cleanQuestions,
      deidentified_consent: true
    };
    await db.from('cases').update({ history: updatedHistory, updated_at: new Date().toISOString() }).eq('id', c.id);
  }
  const { data: assigns } = await db.from('case_assignments').select().eq('case_id', c.id);
  const doctor = (assigns || []).find(a => a.role === 'doctor');
  const hasIntlSpecialist = Boolean(specialist_name && specialist_phone);
  if (!doctor && !hasIntlSpecialist) {
    throw httpError(409, 'Assign an active platform doctor before scheduling this consultation.', 'DOCTOR_REQUIRED');
  }
  const type = c.service_subtype === 'IN_PERSON' ? 'IN_PERSON' : 'ONLINE';
  const { error } = await db.from('consultations').upsert({
    case_id: c.id, doctor_id: doctor?.staff_id || null, consultation_type: type,
    scheduled_at, clinic_name: clinic_name || null, clinic_address: clinic_address || null,
    meet_url: cleanMeetUrl || null
  }, { onConflict: 'case_id' });
  if (error) throw httpError(500, error.message);

  let tokenResult = null;
  if ((is_tripartite || (specialist_name && specialist_phone)) && specialist_name && specialist_phone) {
    const waitSec = await getRecentNotificationWaitSec({
      event: 'N-06',
      caseId: c.id,
      recipientType: 'specialist'
    });
    if (waitSec > 0) {
      throw httpError(429, `Already sent. Wait for 1 minute (${waitSec}s left).`, 'COOLDOWN_ACTIVE');
    }
    try {
      tokenResult = await issueLink(c.id, specialist_name.trim(), specialist_phone, req.session.sub);
      const appOrigin = (process.env.CLIENT_ORIGIN || 'https://alodoc.online').split(',')[0].trim();
      await notify({
        event: 'N-06',
        caseId: c.id,
        recipientType: 'specialist',
        recipientPhone: specialist_phone,
        channels: ['whatsapp'],
        title: 'Online Consultation Assigned',
        body: `Dear Dr. ${specialist_name.trim()}, you have an online consultation for case ${c.case_number}. Open: ${appOrigin}/review/${tokenResult.token}`,
        templateParams: {
          specialistName: specialist_name.trim(),
          caseNumber: c.case_number,
          specialty: c.specialty || 'Online Consultation',
          token: tokenResult.token
        }
      });
    } catch (e) {
      console.error('Tripartite specialist link dispatch error:', e?.message);
    }
  }

  if (c.status === 'READY_FOR_ASSIGNMENT' && (doctor || hasIntlSpecialist)) {
    await transition(c.id, 'SPECIALIST_ASSIGNED', {
      actorId: req.session.sub,
      actorRole: req.session.role || 'nurse',
      note: `Assigned ${specialist_name ? `consultant ${specialist_name}` : 'platform doctor'}`
    });
  }

  await transition(c.id, 'APPOINTMENT_SCHEDULED', {
    actorId: req.session.sub,
    actorRole: req.session.role || 'nurse',
    note: `Appointment: ${scheduled_at}${specialist_name ? ` (Online Consultation with ${specialist_name})` : ''}`
  });
  await notify({
    event: 'N-03',
    caseId: c.id,
    recipientType: 'patient',
    recipientId: c.patient_id,
    title: 'Appointment Confirmed',
    body: `Case ${c.case_number}: your appointment is confirmed for ${new Date(scheduled_at).toLocaleString()}.${cleanMeetUrl ? ` Video room: ${cleanMeetUrl}` : ''} Open AloDoc for details.`
  });
  res.json({
    ok: true,
    review_url: tokenResult ? `/review/${tokenResult.token}` : null,
    token: tokenResult?.token || null
  });
});

// F-MEET-01: strict Google Meet URL validation.
export const setMeetLink = ah(async (req, res) => {
  const url = (req.body.meet_url || '').trim();
  if (!MEET_RE.test(url)) throw httpError(400, 'Enter a valid Google Meet link (https://meet.google.com/xxx-xxxx-xxx).');
  const { data: cons } = await db.from('consultations').select().eq('case_id', req.case.id).maybeSingle();
  if (!cons) throw httpError(409, 'Schedule the appointment first.');
  await db.from('consultations').update({ meet_url: url }).eq('id', cons.id);
  await audit(req, 'MEET_LINK_SET', { resourceType: 'case', resourceId: req.case.id });
  res.json({ ok: true });
});

export const startConsultation = ah(async (req, res) => {
  let { data: cons } = await db.from('consultations').select().eq('case_id', req.case.id).maybeSingle();
  if (!cons) {
    const type = req.case.service_subtype === 'IN_PERSON' ? 'IN_PERSON' : 'ONLINE';
    await db.from('consultations').upsert({
      case_id: req.case.id,
      doctor_id: req.session.sub,
      consultation_type: type
    }, { onConflict: 'case_id' });
  }
  await transition(req.case.id, 'IN_PROGRESS', { actorId: req.session.sub, actorRole: 'doctor' });
  res.json({ ok: true });
});

// US-DOC-004: structured draft notes; visible to doctor + coordinator only (BR-014).
export const saveNotes = ah(async (req, res) => {
  assertCaseOpenForClinicalWrite(req.case);
  let { data: cons } = await db.from('consultations').select().eq('case_id', req.case.id).maybeSingle();
  if (!cons) {
    const type = req.case.service_subtype === 'IN_PERSON' ? 'IN_PERSON' : 'ONLINE';
    const { data: newCons, error } = await db.from('consultations').upsert({
      case_id: req.case.id,
      doctor_id: req.session.sub,
      consultation_type: type
    }, { onConflict: 'case_id' }).select().single();
    if (error) throw httpError(500, error.message);
    cons = newCons;
  }
  const notes = {
    chief_complaint: req.body.chief_complaint || '', findings: req.body.findings || '',
    diagnosis: req.body.diagnosis || '', plan: req.body.plan || '', free_text: req.body.free_text || ''
  };
  await db.from('consultations').update({ notes_draft: notes, notes_updated_at: new Date().toISOString() }).eq('id', cons.id);
  res.json({ ok: true, saved_at: new Date().toISOString() });
});

// US-DOC-005/007: final report + follow-up recommendation -> REPORT_SUBMITTED, coordinator notified.
export const submitReport = ah(async (req, res) => {
  const c = req.case;
  const report = req.body.report?.trim();
  if (!report) throw httpError(400, 'Final report text is required.');
  let { data: cons } = await db.from('consultations').select().eq('case_id', c.id).maybeSingle();
  if (!cons) {
    const type = c.service_subtype === 'IN_PERSON' ? 'IN_PERSON' : 'ONLINE';
    const { data: newCons, error } = await db.from('consultations').upsert({
      case_id: c.id,
      doctor_id: req.session.sub,
      consultation_type: type
    }, { onConflict: 'case_id' }).select().single();
    if (error) throw httpError(500, error.message);
    cons = newCons;
  }
  if (cons.submitted_at) throw httpError(409, 'Final report already submitted.');
  const fu = !!req.body.follow_up_recommended;
  await db.from('consultations').update({
    final_report: report, submitted_at: new Date().toISOString(),
    follow_up_recommended: fu, follow_up_timeframe: req.body.follow_up_timeframe || null,
    follow_up_type: req.body.follow_up_type || null, follow_up_reason: req.body.follow_up_reason || null
  }).eq('id', cons.id);
  await db.from('cases').update({ follow_up_recommended: fu, follow_up_note: req.body.follow_up_reason || null }).eq('id', c.id);
  await transition(c.id, 'REPORT_SUBMITTED', { actorId: req.session.sub, actorRole: 'doctor' });
  await audit(req, 'REPORT_SUBMITTED', { resourceType: 'case', resourceId: c.id });
  await notifyCoordinators({ event: 'REPORT_READY', caseId: c.id, title: 'Report submitted', body: `Case ${c.case_number}: final report submitted. Review and release to patient.` });
  if (fu) await notify({ event: 'N-11', caseId: c.id, recipientType: 'patient', recipientId: c.patient_id, title: 'Follow-up Recommended', body: `Case ${c.case_number}: your doctor recommends a follow-up. Open your case to request it.` });
  res.json({ ok: true });
});

// US-CRD-008 / BR-015 / N-09: release makes report patient-visible; COMPLETED (+FOLLOW_UP).
export const releaseReport = ah(async (req, res) => {
  const c = req.case;
  const { data: cons } = await db.from('consultations').select().eq('case_id', c.id).maybeSingle();
  const { data: review } = await db.from('international_reviews').select().eq('case_id', c.id).maybeSingle();
  const { data: caseRev } = await db.from('case_reviews').select().eq('case_id', c.id).eq('status', 'submitted').order('created_at', { ascending: false }).limit(1).maybeSingle();
  const hasSubmittedOpinion = Boolean(cons?.final_report || review?.status === 'SUBMITTED' || caseRev);
  const canReleaseFromStage = c.status === 'REPORT_SUBMITTED'
    || (hasSubmittedOpinion && ['APPOINTMENT_SCHEDULED', 'IN_PROGRESS', 'SPECIALIST_ASSIGNED', 'UNDER_MEDICAL_REVIEW'].includes(c.status));
  if (!canReleaseFromStage) throw httpError(409, 'No submitted report awaiting release.');
  const { final_report_ar: bodyReportAr, final_report_en: bodyReportEn } = req.body || {};
  const resolvedAr = bodyReportAr?.trim() || c.final_report_ar;
  if (!resolvedAr) {
    throw httpError(400, 'Arabic final report translation (final_report_ar) is mandatory before releasing to the patient.');
  }

  const reportTextEn = bodyReportEn?.trim()
    || (review?.findings ? `FINDINGS:\n${review.findings}\n\nRECOMMENDATION:\n${review.recommendation}` : null)
    || (caseRev?.clinical_findings ? `FINDINGS:\n${caseRev.clinical_findings}\n\nRECOMMENDATION:\n${caseRev.recommendations || caseRev.diagnostic_assessment}` : cons?.final_report);

  const hasReleasable = Boolean((cons?.final_report && !cons.released_at) || (review?.status === 'SUBMITTED' && !review.released_at) || caseRev || c.final_report_en || reportTextEn);
  if (!hasReleasable) {
    throw httpError(409, 'No final report or opinion found to release.');
  }

  const now = new Date().toISOString();

  if (cons?.final_report && !cons.released_at) {
    await db.from('consultations').update({ released_at: now, released_by: req.session.sub }).eq('id', cons.id);
  }
  if (review?.status === 'SUBMITTED' && !review.released_at) {
    await db.from('international_reviews').update({ released_at: now, released_by: req.session.sub }).eq('id', review.id);
  }
  if (caseRev) {
    await db.from('case_reviews').update({ status: 'released', updated_at: now }).eq('id', caseRev.id);
  }

  // Update cases table flags for DEC-056 / PDF generator compatibility
  await db.from('cases').update({
    final_report_published: true,
    final_report_published_at: now,
    final_report_en: reportTextEn || c.final_report_en || 'Specialist consultation complete',
    final_report_ar: resolvedAr,
    updated_at: now
  }).eq('id', c.id);

  if (c.status !== 'REPORT_SUBMITTED') {
    await transition(c.id, 'REPORT_SUBMITTED', { actorRole: 'system', note: 'Report submitted by specialist' });
  }
  await transition(c.id, 'COMPLETED', { actorId: req.session.sub, actorRole: req.session.role || 'nurse', note: 'Report released to patient by ALO Nurse' });
  if (c.follow_up_recommended) await transition(c.id, 'FOLLOW_UP', { actorRole: 'system', note: 'Follow-up recommended by doctor' });
  await audit(req, 'REPORT_RELEASED', { resourceType: 'case', resourceId: c.id });
  await notify({ event: 'N-09', caseId: c.id, recipientType: 'patient', recipientId: c.patient_id, title: 'Medical Opinion Is Ready', body: `Case ${c.case_number}: your medical report is now available in your AloDoc portal.` });
  res.json({ ok: true });
});

// F-RX-01 / BR-022: doctors see only active drugs; admin sees all with ?all=1.
export const listFormulary = ah(async (req, res) => {
  let q = db.from('drug_formulary').select().order('generic_name');
  if (!(req.session.role === 'admin' && req.query.all === '1')) q = q.eq('is_active', true);
  const { data } = await q;
  res.json(data || []);
});

// F-RX-02 / BR-021: prescriptions attach to the case; single or batch supported.
export const addPrescription = ah(async (req, res) => {
  assertCaseOpenForClinicalWrite(req.case);
  const items = Array.isArray(req.body.prescriptions) ? req.body.prescriptions : [req.body];
  const rows = items
    .map(item => {
      const drugName = String(item?.drug_name || '').trim();
      if (!drugName) return null;
      const src = ['FORMULARY', 'FREE_TEXT'].includes(item?.source) ? item.source : 'FREE_TEXT';
      return {
        case_id: req.case.id,
        doctor_id: req.session.sub,
        drug_name: drugName,
        dosage: item?.dosage ? String(item.dosage).trim() : null,
        frequency: item?.frequency ? String(item.frequency).trim() : null,
        duration: item?.duration ? String(item.duration).trim() : null,
        route: item?.route ? String(item.route).trim() : null,
        special_instructions: item?.special_instructions ? String(item.special_instructions).trim() : null,
        source: src,
        formulary_id: item?.formulary_id || null
      };
    })
    .filter(Boolean);

  if (!rows.length) throw httpError(400, 'At least one drug name is required.');

  const { data, error } = await db.from('prescriptions').insert(rows).select();
  if (error) throw httpError(500, error.message);

  for (const row of data || []) {
    await audit(req, 'PRESCRIPTION_ISSUED', { resourceType: 'case', resourceId: req.case.id, detail: { prescription_id: row.id } });
  }

  if (Array.isArray(req.body.prescriptions)) {
    return res.status(201).json({ ok: true, prescriptions: data || [] });
  }
  res.status(201).json(data[0]);
});

// Test C2 / US-DOC-002 AC3: prior consultation context for follow-up cases.
export const parentContext = ah(async (req, res) => {
  if (!req.case.parent_case_id) return res.json({ parent: null });
  const { data: parent } = await db.from('cases').select().eq('id', req.case.parent_case_id).maybeSingle();
  if (!parent) return res.json({ parent: null });
  const { data: cons } = await db.from('consultations').select().eq('case_id', parent.id).maybeSingle();
  const { data: review } = await db.from('international_reviews').select().eq('case_id', parent.id).maybeSingle();
  res.json({
    parent: {
      id: parent.id, case_number: parent.case_number, service_type: parent.service_type,
      specialty: parent.specialty, status: parent.status, reason: parent.reason,
      consultation: cons ? { notes_draft: cons.notes_draft, final_report: cons.final_report, submitted_at: cons.submitted_at } : null,
      review: review?.status === 'SUBMITTED' ? { findings: review.findings, recommendation: review.recommendation } : null
    }
  });
});

// Online Consultation Test Recommendations -> routed strictly to ALO Nursing team (never hospital technicians/pharmacy).
export const recommendOnlineTests = ah(async (req, res) => {
  const c = req.case;
  assertCaseOpenForClinicalWrite(c);
  if (c.service_type !== 'CONSULTATION') {
    throw httpError(409, 'Online test recommendations are only available for consultation cases.');
  }
  const items = Array.isArray(req.body?.tests) ? req.body.tests : [req.body];
  const existingHistory = (typeof c.history === 'object' && c.history) ? c.history : {};
  const currentList = Array.isArray(existingHistory.recommended_tests) ? existingHistory.recommended_tests : [];

  const nowIso = new Date().toISOString();
  const { data: docStaff } = await db.from('staff_users').select('full_name').eq('id', req.session.sub).maybeSingle();
  const docName = docStaff?.full_name || 'Online Doctor';

  const added = items
    .map((item, idx) => {
      const testName = String(item?.test_name || item?.name || '').trim();
      if (!testName) return null;
      return {
        id: `ot-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        test_name: testName,
        notes: item?.notes ? String(item.notes).trim() : null,
        recommended_by_id: req.session.sub,
        recommended_by_name: docName,
        recommended_at: nowIso,
        status: 'pending_nurse_followup',
        routed_to: 'nursing_team'
      };
    })
    .filter(Boolean);

  if (!added.length) throw httpError(400, 'At least one test name is required.');

  const nextList = [...currentList, ...added];
  const { error } = await db
    .from('cases')
    .update({
      history: { ...existingHistory, recommended_tests: nextList },
      updated_at: nowIso
    })
    .eq('id', c.id);

  if (error) throw httpError(500, error.message);

  await db.from('case_timeline').insert({
    case_id: c.id,
    from_status: c.status,
    to_status: c.status,
    actor_id: req.session.sub,
    actor_role: 'doctor',
    patient_visible: false,
    note: `Online consultation test request sent to nursing team: ${added.map(t => t.test_name).join(', ')}`
  });

  await audit(req, 'ONLINE_TESTS_RECOMMENDED', {
    resourceType: 'case',
    resourceId: c.id,
    detail: { tests: added.map(t => t.test_name), routed_to: 'nursing_team' }
  });

  await notifyCoordinators({
    event: 'ONLINE_TESTS_RECOMMENDED',
    caseId: c.id,
    title: 'Online Test Request — Nurse Follow-up',
    body: `Case ${c.case_number}: Dr. ${docName} recommended tests (${added.map(t => t.test_name).join(', ')}). Nursing follow-up required.`
  });

  res.status(201).json({ ok: true, recommended_tests: nextList, added });
});

// Nurse/Coordinator marks an online test recommendation follow-up as coordinated/completed.
export const updateRecommendedTestStatus = ah(async (req, res) => {
  const c = req.case;
  const { testId } = req.params;
  const status = req.body?.status === 'completed' ? 'completed' : 'coordinated';
  const followupNote = req.body?.followup_note ? String(req.body.followup_note).trim() : null;

  const existingHistory = (typeof c.history === 'object' && c.history) ? c.history : {};
  const currentList = Array.isArray(existingHistory.recommended_tests) ? existingHistory.recommended_tests : [];
  const idx = currentList.findIndex(t => t.id === testId);
  if (idx === -1) throw httpError(404, 'Recommended test item not found.');

  const nowIso = new Date().toISOString();
  const updatedList = currentList.map(t => t.id === testId ? {
    ...t,
    status,
    followup_note: followupNote || t.followup_note || null,
    handled_by: req.session.sub,
    handled_at: nowIso
  } : t);

  const { error } = await db
    .from('cases')
    .update({
      history: { ...existingHistory, recommended_tests: updatedList },
      updated_at: nowIso
    })
    .eq('id', c.id);

  if (error) throw httpError(500, error.message);

  await db.from('case_timeline').insert({
    case_id: c.id,
    from_status: c.status,
    to_status: c.status,
    actor_id: req.session.sub,
    actor_role: req.session.role || 'nurse',
    patient_visible: false,
    note: `Nursing follow-up (${status}) for recommended test: ${currentList[idx].test_name}`
  });

  res.json({ ok: true, recommended_tests: updatedList });
});