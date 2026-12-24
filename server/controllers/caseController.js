// Case routes — Part 6 permission matrix enforced via middleware in index.js.
import { db } from '../config/db.js';
import { ah, httpError, audit } from '../lib/helpers.js';
import { toE164 } from '../lib/phone.js';
import { createCase, transition, completeService, listCasesForRole, getCaseForRole } from '../services/caseService.js';
import { issueLink, revokeActiveLinks } from '../services/magicLinkService.js';
import { notify, notifyAdmins, notifyCoordinators, getRecentNotificationWaitSec } from '../services/notificationService.js';

export const listCases = ah(async (req, res) => {
  res.json(await listCasesForRole(req.session));
});

// F-CASE-01: only patients create cases (6.2). BR-028: no self-assignment.
export const create = ah(async (req, res) => {
  const { service_type, service_subtype, specialty, purpose, reason, history, parent_case_id } = req.body;
  if (!['CONSULTATION', 'GMO', 'SERVICE'].includes(service_type)) throw httpError(400, 'Invalid service type.');
  if (!reason?.trim()) throw httpError(400, 'Please describe the reason for your request.');
  if (service_type === 'GMO' && !purpose) throw httpError(400, 'Please select the purpose of the opinion.');
  if (service_type === 'CONSULTATION' && !['ONLINE', 'IN_PERSON', 'FOLLOW_UP'].includes(service_subtype)) throw httpError(400, 'Invalid consultation type.');
  if (service_type === 'SERVICE' && service_subtype !== 'NURSE_ENQUIRY') {
    const { data: svc } = await db.from('services').select('is_active').eq('code', service_subtype || '').maybeSingle();
    if (!svc?.is_active) throw httpError(409, 'This service is currently unavailable.');
  }

  let cleanHistory = (typeof history === 'object' && history !== null) ? { ...history } : {};
  if (service_type === 'CONSULTATION') {
    if (cleanHistory.preferred_time) {
      const prefMs = new Date(cleanHistory.preferred_time).getTime();
      if (Number.isNaN(prefMs) || prefMs <= Date.now() - 60_000) {
        throw httpError(400, 'Preferred consultation date and time must be in the future.');
      }
    }
    if (cleanHistory.preferred_doctor_id) {
      const { data: doc } = await db
        .from('staff_users')
        .select('id, full_name, specialty')
        .eq('id', cleanHistory.preferred_doctor_id)
        .eq('role', 'doctor')
        .eq('is_active', true)
        .is('hospital_id', null)
        .maybeSingle();
      if (!doc) throw httpError(400, 'Selected online doctor is not available.');
      cleanHistory.preferred_doctor_name = doc.full_name;
    }

    // Prevent accidental rapid duplicate submissions of the same consultation request
    const recentCutoff = new Date(Date.now() - 60_000).toISOString();
    const { data: recentDup } = await db
      .from('cases')
      .select('id, case_number, reason, created_at')
      .eq('patient_id', req.session.sub)
      .eq('service_type', 'CONSULTATION')
      .eq('service_subtype', service_subtype)
      .gte('created_at', recentCutoff)
      .neq('status', 'CANCELLED')
      .limit(5);
    const sameReason = (recentDup || []).find(
      r => String(r.reason || '').trim().toLowerCase() === reason.trim().toLowerCase()
    );
    if (sameReason) {
      throw httpError(409, `Duplicate consultation request detected (${sameReason.case_number}). Please check My Cases.`, 'DUPLICATE_SUBMISSION');
    }
  }

  if (service_type === 'GMO' && cleanHistory.preferred_doctor_id) {
    const { data: spec } = await db
      .from('international_specialists')
      .select('id, full_name, specialty')
      .eq('id', cleanHistory.preferred_doctor_id)
      .eq('is_active', true)
      .maybeSingle();
    if (!spec) throw httpError(400, 'Selected international consultant is not available.');
    cleanHistory.preferred_doctor_name = spec.full_name;
  }

  const { data: patient } = await db.from('patients').select().eq('id', req.session.sub).single();
  const c = await createCase({ patient, service_type, service_subtype, specialty, purpose, reason, history: cleanHistory, parent_case_id }, req);
  res.status(201).json({ id: c.id, case_number: c.case_number });
});

export const getOne = ah(async (req, res) => {
  const lang = req.query.lang === 'ar' ? 'ar' : 'en';
  res.json(await getCaseForRole(req.case, req.session, lang));
});

export const patchStatus = ah(async (req, res) => {
  const { to, note, version } = req.body;
  if (req.case.service_type === 'SERVICE' && to === 'COMPLETED') {
    const c = await completeService(req.case.id, { actorId: req.session.sub, actorRole: req.session.role, note });
    return res.json({ ok: true, status: c.status, version: c.version });
  }
  const c = await transition(req.case.id, to, {
    actorId: req.session.sub, actorRole: req.session.role, note, expectedVersion: version ?? null
  });
  res.json({ ok: true, status: c.status, version: c.version });
});

// US-CRD-004 / N-13. Part 8.2: duplicate confirmation blocked.
export const confirmPayment = ah(async (req, res) => {
  const c = req.case;
  if (c.payment_confirmed) throw httpError(409, 'Payment has already been confirmed for this case.');
  if (!['SUBMITTED', 'INITIAL_REVIEW'].includes(c.status)) throw httpError(409, 'Payment can only be confirmed during initial review.');
  const note = req.body.note || '';
  await db.from('cases').update({ payment_confirmed: true, payment_note: note }).eq('id', c.id);
  if (c.status === 'INITIAL_REVIEW') {
    await transition(c.id, 'READY_FOR_ASSIGNMENT', { actorId: req.session.sub, actorRole: 'coordinator', note: `Payment confirmed. ${note}` });
  }
  await audit(req, 'PAYMENT_CONFIRMED', { resourceType: 'case', resourceId: c.id, detail: { note } });
  await notify({ event: 'N-13', caseId: c.id, recipientType: 'patient', recipientId: c.patient_id, title: 'Payment Confirmed', body: `Case ${c.case_number}: payment confirmed — your case will now proceed.` });
  res.json({ ok: true });
});

// US-CRD-003 / N-05.
export const requestDocuments = ah(async (req, res) => {
  const note = req.body.note?.trim();
  if (!note) throw httpError(400, 'Please specify which documents are needed.');
  await db.from('cases').update({ document_request_note: note }).eq('id', req.case.id);
  await transition(req.case.id, 'ADDITIONAL_INFO_REQUIRED', { actorId: req.session.sub, actorRole: 'coordinator', note });
  await notify({ event: 'N-05', caseId: req.case.id, recipientType: 'patient', recipientId: req.case.patient_id, title: 'Additional Information Required', body: `Case ${req.case.case_number}: additional documents are needed. Please open your case to see the list.` });
  res.json({ ok: true });
});

// US-CRD-002 (local staff) / US-CRD-005 (international, BR-009 GMO-only).
export const assign = ah(async (req, res) => {
  const c = req.case;
  const { staff_id, specialist_name, specialist_phone } = req.body;

  if (specialist_phone) {
    if (c.service_type !== 'GMO') throw httpError(409, 'International specialist review is only available for GMO cases.');
    if (!['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status)) throw httpError(409, 'Case must be ready for assignment first.');
    if (!specialist_name?.trim()) throw httpError(400, 'Specialist name is required.');
    if (!/^\+[1-9]\d{7,14}$/.test(specialist_phone)) throw httpError(400, 'Specialist WhatsApp number must be in international format.');
    const waitSec = await getRecentNotificationWaitSec({
      event: 'N-06',
      caseId: c.id,
      recipientType: 'specialist'
    });
    if (waitSec > 0) {
      throw httpError(429, `Already sent. Wait for 1 minute (${waitSec}s left).`, 'COOLDOWN_ACTIVE');
    }
    const { token, record } = await issueLink(c.id, specialist_name.trim(), specialist_phone, req.session.sub);
    if (c.status === 'READY_FOR_ASSIGNMENT') {
      await transition(c.id, 'SPECIALIST_ASSIGNED', { actorId: req.session.sub, actorRole: 'coordinator', note: `International specialist: ${specialist_name}` });
    }
    // DEC-047: magic links point at the primary frontend origin (first CLIENT_ORIGIN entry).
    const appOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0].trim();
    const reviewUrl = `${appOrigin}/review/${token}`;
    // N-06: WhatsApp only, no PHI (BR-017).
    await notify({
      event: 'N-06', caseId: c.id, recipientType: 'specialist', recipientPhone: specialist_phone, channels: ['whatsapp'],
      title: 'Medical Case Review',
      body: `Dear Dr. ${specialist_name}, you have been assigned case ${c.case_number} for specialist review. Open secure case: ${reviewUrl} — link expires in 72 hours.`
    });
    await audit(req, 'MAGIC_LINK_ISSUED', { resourceType: 'case', resourceId: c.id, detail: { specialist_name, specialist_phone, expires_at: record.expires_at } });
    return res.json({ ok: true, review_url: `/review/${token}`, expires_at: record.expires_at });
  }

  if (!staff_id) throw httpError(400, 'Select a staff member to assign.');
  // DEC-035: same status gate as the international branch — no silent owner changes
  // outside the assignment window (was possible from INITIAL_REVIEW/terminal states).
  if (!['READY_FOR_ASSIGNMENT', 'SPECIALIST_ASSIGNED'].includes(c.status)) throw httpError(409, 'Case must be ready for assignment first.');
  const { data: staff } = await db.from('staff_users').select().eq('id', staff_id).eq('is_active', true).maybeSingle();
  if (!staff) throw httpError(404, 'Staff member not found or inactive.');
  if (staff.hospital_id) throw httpError(403, 'Hospital-tenant staff cannot be assigned to platform remote cases.');
  if (staff.role === 'doctor' && staff.email_verified === false) {
    throw httpError(409, 'Doctor account email is not verified yet and cannot receive consultations.');
  }
  const { error: assignErr } = await db.from('case_assignments').upsert({ case_id: c.id, staff_id, role: staff.role, assigned_by: req.session.sub }, { onConflict: 'case_id,staff_id' });
  if (assignErr) throw httpError(500, assignErr.message);
  await db.from('cases').update({ owner_id: staff_id, owner_role: staff.role }).eq('id', c.id);
  if (c.service_type === 'CONSULTATION' && staff.role === 'doctor') {
    await db.from('consultations').update({ doctor_id: staff_id }).eq('case_id', c.id);
  }
  if (c.status === 'READY_FOR_ASSIGNMENT' && (c.service_type !== 'CONSULTATION' || staff.role === 'doctor')) {
    await transition(c.id, 'SPECIALIST_ASSIGNED', { actorId: req.session.sub, actorRole: 'coordinator', note: `Assigned ${staff.role}: ${staff.full_name}` });
  }
  await audit(req, 'CASE_ASSIGNED', { resourceType: 'case', resourceId: c.id, detail: { staff_id, role: staff.role } });
  // N-04: assigned staff notified.
  await notify({ event: 'N-04', caseId: c.id, recipientType: 'staff', recipientId: staff_id, title: 'New case assigned', body: `Case ${c.case_number} has been assigned to you. Open AloDoc to view details.` });
  res.json({ ok: true });
});

// US-CRD-007 AC1.
export const revokeLink = ah(async (req, res) => {
  await revokeActiveLinks(req.case.id);
  await audit(req, 'MAGIC_LINK_REVOKED', { resourceType: 'case', resourceId: req.case.id });
  await db.from('case_timeline').insert({
    case_id: req.case.id, from_status: req.case.status, to_status: req.case.status,
    actor_id: req.session.sub, actor_role: 'coordinator', note: 'Specialist review link revoked', patient_visible: false
  });
  res.json({ ok: true });
});

// Reissue or generate new active Magic Link token for staff inspection/testing
export const reissueMagicLink = ah(async (req, res) => {
  const c = req.case;
  const { data: latest } = await db.from('magic_link_tokens')
    .select('*')
    .eq('case_id', c.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const name = req.body.specialist_name || latest?.specialist_name || 'Specialist Consultant';
  const phone = req.body.specialist_phone || latest?.specialist_phone || null;
  if (!phone) throw httpError(400, 'Specialist WhatsApp number is required to reissue the magic link.');
  const { token, record } = await issueLink(c.id, name, phone, req.session.sub);
  res.json({ ok: true, token, review_url: `/review/${token}`, expires_at: record.expires_at });
});

// BR-020 / US-CRD-010 / WP4: Patient self-service or staff cancellation.
// Auto-releases booked hospital slots and triggers high-priority triage alerts for worsening symptoms.
export const cancel = ah(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw httpError(400, 'A cancellation reason is required.');

  // Patient ownership validation
  if (req.session.role === 'patient' && req.case.patient_id !== req.session.sub) {
    throw httpError(403, 'Forbidden: You can only cancel your own cases.');
  }

  // Release any linked hospital appointment slot back to 'free'
  try {
    const { data: hospCase } = await db.from('hospital_cases').select('id').eq('alo_case_id', req.case.id).maybeSingle();
    if (hospCase) {
      await db.from('hospital_slots').update({
        status: 'free',
        released_at: new Date().toISOString(),
        hospital_case_id: null
      }).eq('hospital_case_id', hospCase.id);
    }
  } catch (err) {
    console.error('Slot release on cancel error:', err?.message);
  }

  await transition(req.case.id, 'CANCELLED', { actorId: req.session.sub, actorRole: req.session.role, note: reason });

  // Safety Gate: Worsening symptoms trigger immediate alert to ALO Nurse
  const isWorsening = req.body.worsening || /worsen|acute|emergency|severe|chest|breath/i.test(reason);
  if (isWorsening) {
    await notifyCoordinators({
      event: 'EMERGENCY_CANCELLATION',
      caseId: req.case.id,
      title: '🚨 Patient Cancelled: Worsening Symptoms',
      body: `Case ${req.case.case_number}: Patient cancelled reporting worsening/emergency symptoms (${reason}). Mandatory clinical triage follow-up required.`
    });
  }

  await notify({ event: 'N-14', caseId: req.case.id, recipientType: 'patient', recipientId: req.case.patient_id, title: 'Case Cancelled', body: `Case ${req.case.case_number} has been cancelled. Reason: ${reason}` });
  res.json({ ok: true });
});

// US-CRD-009 AC2: escalate notifies admin.
export const escalate = ah(async (req, res) => {
  const note = req.body.note?.trim() || 'Escalated by coordinator';
  await db.from('cases').update({ escalated: true }).eq('id', req.case.id);
  await db.from('case_timeline').insert({
    case_id: req.case.id, from_status: req.case.status, to_status: req.case.status,
    actor_id: req.session.sub, actor_role: req.session.role, note: `ESCALATED: ${note}`, patient_visible: false
  });
  await audit(req, 'CASE_ESCALATED', { resourceType: 'case', resourceId: req.case.id, detail: { note } });
  await notifyAdmins({ event: 'CASE_ESCALATED', caseId: req.case.id, title: 'Case escalated', body: `Case ${req.case.case_number} was escalated: ${note}` });
  res.json({ ok: true });
});

// DEC-051: system_settings also holds admin secrets (WhatsApp token) — only these
// keys may ever reach a patient/staff browser.
const PUBLIC_SETTING_KEYS = ['meet_visibility_hours', 'payment_instructions_en', 'payment_instructions_ar'];

// Patient catalog: BR-026 (off services hidden; coming-soon visible but not bookable).
export const catalog = ah(async (req, res) => {
  const [specialties, services, doctors, intlSpecialists, settings] = await Promise.all([
    db.from('specialties').select().eq('is_active', true).order('name_en'),
    db.from('services').select().order('name_en'),
    db.from('staff_users').select().eq('role', 'doctor').eq('is_active', true).is('hospital_id', null),
    db.from('international_specialists').select('*').eq('is_active', true).order('full_name'),
    db.from('system_settings').select()
  ]);
  const settingsMap = Object.fromEntries((settings.data || []).map(s => [s.key, s.value]));
  res.json({
    specialties: specialties.data || [],
    services: (services.data || []).filter(s => s.is_active || s.coming_soon),
    doctors: (doctors.data || [])
      .filter(d => d.email_verified !== false)
      .map(d => ({ id: d.id, full_name: d.full_name, specialty: d.specialty })),
    intl_specialists: (intlSpecialists.data || []).map(s => ({
      id: s.id,
      full_name: s.full_name,
      specialty: s.specialty,
      sub_specialty: s.sub_specialty || null,
      description: s.description || null,
      qualifications: s.qualifications || null,
      years_experience: s.years_experience ?? null,
      photo_url: s.photo_url || null,
      institution: s.institution || null,
      country: s.country || null,
      languages: Array.isArray(s.languages) ? s.languages : []
    })),
    settings: Object.fromEntries(Object.entries(settingsMap).filter(([k]) => PUBLIC_SETTING_KEYS.includes(k)))
  });
});

export const staffDirectory = ah(async (req, res) => {
  const { data } = await db.from('staff_users').select().eq('is_active', true).is('hospital_id', null).order('full_name');
  res.json((data || [])
    .filter(s => s.role !== 'doctor' || s.email_verified !== false)
    .map(s => ({ id: s.id, full_name: s.full_name, role: s.role, specialty: s.specialty })));
});

// Public one-way "Talk to the Nurse" enquiry from landing page (no login required)
export const createPublicNurseEnquiry = ah(async (req, res) => {
  const fullName = String(req.body.full_name || '').trim();
  const question = String(req.body.question || '').trim();
  const phone = toE164(req.body.phone);

  if (!fullName) throw httpError(400, 'Patient name is required.');
  if (!phone) throw httpError(400, 'Valid mobile number is required (e.g. +9665XXXXXXXX).');
  if (!question) throw httpError(400, 'Please enter your question for the nurse.');

  let { data: patient } = await db.from('patients').select().eq('phone', phone).maybeSingle();
  if (!patient) {
    const { data: createdPatient, error: pErr } = await db
      .from('patients')
      .insert({ phone, full_name: fullName })
      .select()
      .single();
    if (pErr) throw httpError(500, pErr.message);
    patient = createdPatient;
  }

  const c = await createCase({
    patient,
    service_type: 'SERVICE',
    service_subtype: 'NURSE_ENQUIRY',
    specialty: 'Nurse Triage',
    purpose: 'Talk to Nurse Enquiry',
    reason: question,
    history: {
      source: 'landing_nurse_enquiry',
      submitted_name: fullName,
      question
    }
  }, req);

  res.status(201).json({
    ok: true,
    id: c.id,
    case_number: c.case_number
  });
});