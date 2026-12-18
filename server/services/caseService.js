// Case engine — F-CASE-01..04, Part 5 state machine, BR-001/002/012/029, DEC-011 locking.
import { db } from '../config/db.js';
import { httpError, audit } from '../lib/helpers.js';
import { LABELS, NEXT_STEP, assertTransition, TERMINAL } from './stateMachine.js';
import { notify, notifyCoordinators } from './notificationService.js';
import { computeCaseWorkflow } from '../lib/caseWorkflowEngine.js';

async function slaMinutes(status) {
  const { data } = await db.from('sla_config').select().eq('status', status).maybeSingle();
  return data?.target_minutes ?? null;
}

// F-CASE-03 ownership rules per stage.
function ownershipPatch(to, actorId, actorRole) {
  if (to === 'INITIAL_REVIEW') return { owner_role: 'coordinator', owner_id: actorRole === 'coordinator' ? actorId : null };
  if (['REPORT_SUBMITTED', 'COMPLETED', 'FOLLOW_UP'].includes(to)) return { owner_role: 'coordinator' };
  return {};
}

// BR-029: every transition recorded. Optimistic lock per Part 8.2 (DEC-011).
export async function transition(caseId, to, { actorId = null, actorRole = 'system', note = null, patientVisible = true, expectedVersion = null } = {}) {
  const { data: c } = await db.from('cases').select().eq('id', caseId).maybeSingle();
  if (!c) throw httpError(404, 'Case not found');
  if (!assertTransition(c.status, to, actorRole)) throw httpError(409, `Invalid transition: ${c.status} -> ${to}`);

  const minutes = await slaMinutes(to);
  const patch = {
    status: to,
    sla_due_at: minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null,
    sla_alerted: false,
    version: c.version + 1,
    ...ownershipPatch(to, actorId, actorRole)
  };
  if (to === 'CANCELLED') patch.cancel_reason = note;

  const { data: updated } = await db.from('cases').update(patch)
    .eq('id', caseId).eq('version', expectedVersion ?? c.version).select();
  if (!updated?.length) throw httpError(409, 'This case was just updated. Please refresh.');

  await db.from('case_timeline').insert({
    case_id: caseId, from_status: c.status, to_status: to,
    actor_id: actorId, actor_role: actorRole, note,
    patient_visible: patientVisible,
    message_en: LABELS[to]?.en || to, message_ar: LABELS[to]?.ar || to
  });
  await audit(null, 'CASE_STATUS_CHANGE', {
    resourceType: 'case', resourceId: caseId,
    detail: { from: c.status, to, note }, actorId, actorRole
  });
  return updated[0];
}

// F-CASE-01 / BR-001: immutable ALO-YYYY-##### number; SUBMITTED -> INITIAL_REVIEW automatic.
export async function createCase({ patient, service_type, service_subtype, specialty, purpose, reason, history, parent_case_id = null }, req) {
  if (parent_case_id) {
    const { data: parent } = await db.from('cases').select().eq('id', parent_case_id).maybeSingle();
    if (!parent || parent.patient_id !== patient.id) throw httpError(403, 'Forbidden');
    // Part 8.4: no follow-up from cancelled case.
    if (parent.status === 'CANCELLED') throw httpError(409, 'A follow-up cannot be created from a cancelled case. Please start a new service.');
  }
  const { data: num } = await db.rpc('next_case_number');
  const { data: c, error } = await db.from('cases').insert({
    case_number: num, patient_id: patient.id, service_type, service_subtype, specialty, purpose, reason,
    history: history || {}, parent_case_id, status: 'SUBMITTED', owner_role: 'system'
  }).select().single();
  if (error) throw httpError(500, error.message);

  await db.from('case_timeline').insert({
    case_id: c.id, from_status: null, to_status: 'SUBMITTED', actor_id: patient.id, actor_role: 'patient',
    message_en: 'Your case was received.', message_ar: 'تم استلام حالتك.'
  });

  // Auto-route case to ALO Nurse
  const { data: primaryNurse } = await db.from('staff_users').select('id').eq('role', 'nurse').eq('is_active', true).limit(1).maybeSingle();
  if (primaryNurse) {
    await db.from('case_assignments').insert({ case_id: c.id, staff_id: primaryNurse.id, role: 'nurse' });
  }

  await transition(c.id, 'INITIAL_REVIEW', { actorRole: 'system' });
  await audit(req, 'CASE_CREATED', { resourceType: 'case', resourceId: c.id, detail: { service_type, case_number: c.case_number } });

  // N-01 / N-02 — no PHI in body (BR-017).
  await notify({
    event: service_type === 'GMO' ? 'N-01' : 'N-02', caseId: c.id,
    recipientType: 'patient', recipientId: patient.id,
    title: service_type === 'GMO' ? 'Medical Case Received' : 'Case Received',
    body: `Case ID: ${c.case_number}. Status: Received. Track your case in the AloDoc portal.`
  });
  await notifyCoordinators({
    event: 'CASE_NEW', caseId: c.id, title: 'New case submitted',
    body: `Case ${c.case_number} (${service_type}) is awaiting review.`
  });
  return c;
}

async function attachListExtras(rows) {
  if (!rows.length) return rows;
  const patientIds = [...new Set(rows.map(r => r.patient_id))];
  const caseIds = rows.map(r => r.id);
  const [{ data: patients }, { data: cons }] = await Promise.all([
    db.from('patients').select().in('id', patientIds),
    db.from('consultations').select().in('case_id', caseIds)
  ]);
  const pMap = Object.fromEntries((patients || []).map(p => [p.id, p]));
  const cMap = Object.fromEntries((cons || []).map(c => [c.case_id, c]));
  return rows.map(r => ({
    ...r,
    patients: pMap[r.patient_id] ? { full_name: pMap[r.patient_id].full_name, phone: pMap[r.patient_id].phone } : null,
    consultations: cMap[r.id] ? { scheduled_at: cMap[r.id].scheduled_at, consultation_type: cMap[r.id].consultation_type, doctor_id: cMap[r.id].doctor_id } : null,
    workflow: computeCaseWorkflow(r, 'en')
  }));
}

// Role-scoped listing: BR-003/004/005 (P2 Least Exposure).
// DEC-022: Bible Part 5 defines no completion path for SERVICE cases (Test D4 requires
// "tracked through to completion"). Coordinator/admin may complete an assigned service case.
export async function completeService(caseId, { actorId, actorRole, note = null }) {
  const { data: c } = await db.from('cases').select().eq('id', caseId).maybeSingle();
  if (!c) throw httpError(404, 'Case not found');
  const isNurseEnquiry = c.service_type === 'SERVICE' && c.service_subtype === 'NURSE_ENQUIRY';
  const allowedStatuses = isNurseEnquiry ? ['INITIAL_REVIEW', 'SPECIALIST_ASSIGNED', 'IN_PROGRESS'] : ['SPECIALIST_ASSIGNED', 'IN_PROGRESS'];
  if (c.service_type !== 'SERVICE' || !allowedStatuses.includes(c.status)) {
    throw httpError(409, 'Service case must be assigned before completion.');
  }
  const { data: updated } = await db.from('cases').update({
    status: 'COMPLETED', sla_due_at: null, sla_alerted: false, version: c.version + 1, owner_role: 'coordinator'
  }).eq('id', caseId).eq('version', c.version).select();
  if (!updated?.length) throw httpError(409, 'This case was just updated. Please refresh.');
  await db.from('case_timeline').insert({
    case_id: caseId, from_status: c.status, to_status: 'COMPLETED', actor_id: actorId, actor_role: actorRole,
    note, message_en: LABELS.COMPLETED.en, message_ar: LABELS.COMPLETED.ar
  });
  await audit(null, 'CASE_STATUS_CHANGE', { resourceType: 'case', resourceId: caseId, detail: { from: c.status, to: 'COMPLETED', note }, actorId, actorRole });
  return updated[0];
}

export async function listCasesForRole(session) {
  if (!session) throw httpError(401, 'Not authenticated');
  if (session.hospital_id) {
    throw httpError(403, 'Forbidden: hospital tenant accounts cannot access platform remote cases', 'HOSPITAL_TENANT_FORBIDDEN');
  }
  if (session.role === 'patient') {
    const { data } = await db.from('cases').select()
      .eq('patient_id', session.sub).order('updated_at', { ascending: false });
    const rows = data || [];
    if (!rows.length) return [];

    const caseIds = rows.map(r => r.id);
    const [{ data: consRows }, { data: assignRows }, { data: setting }] = await Promise.all([
      db.from('consultations').select('case_id, scheduled_at, consultation_type, doctor_id, meet_url').in('case_id', caseIds),
      db.from('case_assignments').select('case_id, staff_id, role').in('case_id', caseIds).eq('role', 'doctor'),
      db.from('system_settings').select('value').eq('key', 'meet_visibility_hours').maybeSingle()
    ]);

    const docIds = [
      ...new Set([
        ...(consRows || []).map(c => c.doctor_id),
        ...(assignRows || []).map(a => a.staff_id),
        ...rows.map(r => r.history?.preferred_doctor_id)
      ].filter(Boolean))
    ];
    const { data: docs } = docIds.length
      ? await db.from('staff_users').select('id, full_name, specialty').in('id', docIds)
      : { data: [] };

    const docMap = Object.fromEntries((docs || []).map(d => [d.id, d]));
    const consMap = Object.fromEntries((consRows || []).map(c => [c.case_id, c]));
    const assignMap = Object.fromEntries((assignRows || []).map(a => [a.case_id, a.staff_id]));
    const visHours = Number(setting?.value || 2);

    return rows.map(c => {
      const con = consMap[c.id];
      const assignedDocId = con?.doctor_id || assignMap[c.id] || null;
      const prefDocId = c.history?.preferred_doctor_id || null;
      const doctor = docMap[assignedDocId] || docMap[prefDocId] || null;
      const isLiveMeetingPhase = ['APPOINTMENT_SCHEDULED', 'IN_PROGRESS'].includes(c.status);
      let meetUrl = null;
      let joinable = false;
      if (isLiveMeetingPhase && con?.meet_url && con?.scheduled_at) {
        const t = new Date(con.scheduled_at).getTime();
        if (Date.now() >= t - visHours * 3600_000) meetUrl = con.meet_url;
        joinable = Date.now() >= t - 5 * 60_000;
      }
      return {
        ...c,
        consultation: con ? {
          scheduled_at: con.scheduled_at,
          consultation_type: con.consultation_type,
          doctor_id: assignedDocId,
          doctor_name: doctor?.full_name || c.history?.preferred_doctor_name || null,
          meet_url: meetUrl,
          joinable
        } : (doctor || c.history?.preferred_doctor_name || c.history?.preferred_time ? {
          scheduled_at: c.history?.preferred_time || null,
          consultation_type: c.service_subtype === 'IN_PERSON' ? 'IN_PERSON' : 'ONLINE',
          doctor_id: assignedDocId || prefDocId,
          doctor_name: doctor?.full_name || c.history?.preferred_doctor_name || null,
          meet_url: null,
          joinable: false
        } : null),
        workflow: computeCaseWorkflow(c, 'en')
      };
    });
  }
  if (session.role === 'doctor') {
    const { data: assigns } = await db.from('case_assignments').select().eq('staff_id', session.sub);
    const ids = (assigns || []).map(a => a.case_id);
    if (!ids.length) return [];
    const { data } = await db.from('cases').select().in('id', ids).order('updated_at', { ascending: false });
    return attachListExtras(data || []);
  }
  if (['nurse', 'coordinator', 'admin'].includes(session.role)) {
    // ALO Nurse, Coordinator, and Admin see ALL platform remote cases
    const { data } = await db.from('cases').select().order('updated_at', { ascending: false }).limit(500);
    return attachListExtras(data || []);
  }
  throw httpError(403, 'Forbidden', 'FORBIDDEN');
}

async function caseBundle(c) {
  const [docs, timeline, assigns, vitals, consultation, review, caseRevs, tokens, rx, patient] = await Promise.all([
    db.from('documents').select().eq('case_id', c.id).eq('is_deleted', false).order('created_at'),
    db.from('case_timeline').select().eq('case_id', c.id).order('created_at'),
    db.from('case_assignments').select().eq('case_id', c.id),
    db.from('vitals').select().eq('case_id', c.id).order('created_at', { ascending: false }),
    db.from('consultations').select().eq('case_id', c.id).maybeSingle(),
    db.from('international_reviews').select().eq('case_id', c.id).maybeSingle(),
    db.from('case_reviews').select().eq('case_id', c.id).order('round_number', { ascending: true }),
    db.from('magic_link_tokens').select().eq('case_id', c.id).order('created_at', { ascending: false }),
    db.from('prescriptions').select().eq('case_id', c.id).order('created_at'),
    db.from('patients').select().eq('id', c.patient_id).maybeSingle()
  ]);
  const staffIds = [...new Set((assigns.data || []).map(a => a.staff_id))];
  let staff = [];
  if (staffIds.length) {
    const { data } = await db.from('staff_users').select().in('id', staffIds);
    staff = data || [];
  }
  return {
    documents: docs.data || [], timeline: timeline.data || [],
    assignments: (assigns.data || []).map(a => ({
      ...a, staff: staff.find(s => s.id === a.staff_id)
        ? { id: a.staff_id, full_name: staff.find(s => s.id === a.staff_id).full_name, role: staff.find(s => s.id === a.staff_id).role, specialty: staff.find(s => s.id === a.staff_id).specialty }
        : null
    })),
    vitals: vitals.data || [], consultation: consultation.data || null,
    review: review.data || null,
    case_reviews: caseRevs.data || [],
    // Never expose token hashes (DEC-015).
    magic_links: (tokens.data || []).map(t => ({
      id: t.id, specialist_name: t.specialist_name, specialist_phone: t.specialist_phone,
      created_at: t.created_at, expires_at: t.expires_at, opened_at: t.opened_at,
      draft_saved_at: t.draft_saved_at, submitted_at: t.submitted_at, revoked_at: t.revoked_at
    })),
    prescriptions: rx.data || [], patient: patient.data || null
  };
}

// BR-016: patient never sees internal terminology. BR-014/015: draft/release gating.
export async function getCaseForRole(c, session, lang = 'en') {
  if (!session) throw httpError(401, 'Not authenticated');
  if (session.hospital_id) {
    throw httpError(403, 'Forbidden: hospital tenant accounts cannot access platform remote cases', 'HOSPITAL_TENANT_FORBIDDEN');
  }
  if (!['patient', 'doctor', 'nurse', 'coordinator', 'admin'].includes(session.role)) {
    throw httpError(403, 'Forbidden', 'FORBIDDEN');
  }
  const b = await caseBundle(c);
  const base = {
    id: c.id, case_number: c.case_number, service_type: c.service_type, service_subtype: c.service_subtype,
    specialty: c.specialty, purpose: c.purpose, reason: c.reason, history: c.history,
    status: c.status, created_at: c.created_at, updated_at: c.updated_at, version: c.version,
    parent_case_id: c.parent_case_id, follow_up_recommended: c.follow_up_recommended, follow_up_note: c.follow_up_note,
    final_report_published: !!c.final_report_published,
    final_report_published_at: c.final_report_published_at,
    final_report_en: c.final_report_en,
    final_report_ar: c.final_report_ar,
    ai_summary_status: c.ai_summary_status,
    ai_summary_en: c.ai_summary_en,
    ai_summary_ar: c.ai_summary_ar,
    hospital_handoff: c.hospital_handoff
  };

  if (session.role === 'patient') {
    const released = !!(b.consultation?.released_at || b.review?.released_at || c.final_report_published);
    let report = null;
    if (released && c.final_report_ar) {
      report = c.final_report_ar;
    } else if (b.consultation?.released_at) {
      report = b.consultation.final_report;
    } else if (b.review?.released_at && b.review?.findings) {
      report = `FINDINGS:\n${b.review.findings}\n\nRECOMMENDATION:\n${b.review.recommendation}`;
    } else if (c.final_report_published && c.final_report_en) {
      report = c.final_report_en;
    } else if (released && b.case_reviews?.length) {
      const lastRev = b.case_reviews[b.case_reviews.length - 1];
      if (lastRev.clinical_findings) {
        report = `FINDINGS:\n${lastRev.clinical_findings}\n\nRECOMMENDATION:\n${lastRev.recommendations || lastRev.diagnostic_assessment}`;
      }
    }
    // F-MEET-02 / BR-023: patient sees Meet link only inside visibility window AND only while appointment is active (never completed/cancelled).
    const isLiveMeetingPhase = ['APPOINTMENT_SCHEDULED', 'IN_PROGRESS'].includes(c.status);
    let meetUrl = null, joinable = false;
    if (isLiveMeetingPhase && b.consultation?.meet_url && b.consultation.scheduled_at) {
      const { data: setting } = await db.from('system_settings').select().eq('key', 'meet_visibility_hours').maybeSingle();
      const hours = Number(setting?.value || 2);
      const t = new Date(b.consultation.scheduled_at).getTime();
      if (Date.now() >= t - hours * 3600_000) meetUrl = b.consultation.meet_url;
      joinable = Date.now() >= t - 5 * 60_000;
    }
    const assignedDoc = b.assignments.find(a => a.role === 'doctor')?.staff?.full_name || null;
    return {
      ...base,
      final_report_en: released ? c.final_report_en : null,
      final_report_ar: released ? c.final_report_ar : null,
      ai_summary_en: (released || c.ai_summary_status === 'approved') ? c.ai_summary_en : null,
      ai_summary_ar: (released || c.ai_summary_status === 'approved') ? c.ai_summary_ar : null,
      status_label: LABELS[c.status]?.[lang] || LABELS[c.status]?.en,
      next_step: NEXT_STEP[c.status]?.[lang] || NEXT_STEP[c.status]?.en,
      timeline: b.timeline.filter(t => t.patient_visible),
      documents: b.documents,
      document_request_note: c.status === 'ADDITIONAL_INFO_REQUIRED' ? c.document_request_note : null,
      payment_confirmed: c.payment_confirmed,
      consultation: b.consultation ? {
        scheduled_at: b.consultation.scheduled_at, consultation_type: b.consultation.consultation_type,
        clinic_name: b.consultation.clinic_name, clinic_address: b.consultation.clinic_address,
        doctor_name: assignedDoc || c.history?.preferred_doctor_name || null,
        meet_url: meetUrl, joinable,
        has_meet_url: Boolean(b.consultation.meet_url),
        is_tripartite: Boolean(b.magic_links?.length)
      } : null,
      report, report_released: released,
      prescriptions: released ? b.prescriptions : [],
      can_follow_up: ['COMPLETED', 'FOLLOW_UP'].includes(c.status) || c.follow_up_recommended,
      can_request_service: c.status !== 'CANCELLED',
      workflow: computeCaseWorkflow({ ...c, ...b }, lang)
    };
  }

  // Staff view (nurse / doctor / coordinator / admin)
  // Unified ALO Nurse Desk: Nurse has full visibility to clinical reviews to release final reports
  const doctorClosedStates = ['COMPLETED', 'CANCELLED', 'FOLLOW_UP', 'REPORT_SUBMITTED'];
  const isDoctorClosed = session.role === 'doctor' && doctorClosedStates.includes(c.status);
  const doctorJoinable = b.consultation?.meet_url && !isDoctorClosed && (
    c.status === 'IN_PROGRESS' ||
    (b.consultation.scheduled_at && Date.now() >= new Date(b.consultation.scheduled_at).getTime() - 15 * 60_000)
  );
  const out = {
    ...base, patient: b.patient, documents: b.documents, timeline: b.timeline,
    assignments: b.assignments, vitals: b.vitals, prescriptions: b.prescriptions,
    payment_confirmed: c.payment_confirmed, payment_note: c.payment_note,
    document_request_note: c.document_request_note, intake_completed: c.intake_completed,
    escalated: c.escalated, cancel_reason: c.cancel_reason,
    sla_due_at: c.sla_due_at, owner_id: c.owner_id, owner_role: c.owner_role,
    magic_links: b.magic_links,
    workflow: computeCaseWorkflow({ ...c, ...b }, lang),
    review: b.review,
    case_reviews: b.case_reviews,
    consultation: b.consultation ? {
      ...b.consultation,
      meet_url: isDoctorClosed ? null : b.consultation.meet_url,
      has_meet_url: Boolean(b.consultation.meet_url),
      joinable: session.role === 'doctor' ? Boolean(doctorJoinable) : undefined,
      notes_draft: ['doctor', 'coordinator', 'nurse', 'admin'].includes(session.role) ? b.consultation.notes_draft : undefined
    } : null
  };
  // BR-025 / US-ADM-007: admin case access is always logged.
  if (session.role === 'admin') await audit(null, 'ADMIN_CASE_VIEW', { resourceType: 'case', resourceId: c.id, actorId: session.sub, actorRole: 'admin' });
  return out;
}