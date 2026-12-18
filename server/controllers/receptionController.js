// DEC-056: Reception Operations Controller (Queue, Check-in, Appointment Decisions)
import { db } from '../config/db.js';
import { ah, httpError, audit, getHospitalLocalNow } from '../lib/helpers.js';
import { assertHospitalDoctorCaseAccess } from '../lib/scope.js';
import { emitQueueUpdate } from '../services/realtimeService.js';
import {
  getQrCheckinRequestRepository,
  isLocalMockQrReceptionEnabled
} from '../repositories/qrCheckinRequestRepository.js';

/**
 * Computes YYYY-MM-DD and the UTC ISO timestamp of midnight in the hospital's timezone.
 */
export function getHospitalTodayBounds(timezone = 'Asia/Riyadh') {
  const tz = timezone || 'Asia/Riyadh';
  let todayStr;
  try {
    todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    todayStr = new Date().toISOString().split('T')[0];
  }

  let todayStartIso = `${todayStr}T00:00:00.000Z`;
  try {
    const now = new Date();
    const tzDate = new Date(now.toLocaleString('en-US', { timeZone: tz }));
    const offsetMs = tzDate.getTime() - now.getTime();
    const [y, m, d] = todayStr.split('-').map(Number);
    todayStartIso = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMs).toISOString();
  } catch {
    // Fallback to UTC midnight
  }

  return { todayStr, todayStartIso };
}

/**
 * Calculates next daily queue number for a hospital (e.g. A-001, A-002)
 */
export async function getNextDailyQueueNumber(hospitalId, timezone = 'Asia/Riyadh') {
  const { todayStr, todayStartIso } = getHospitalTodayBounds(timezone);
  const { data: todayCases } = await db
    .from('hospital_cases')
    .select('queue_number')
    .eq('hospital_id', hospitalId)
    .not('queue_number', 'is', null)
    .gte('arrived_at', todayStartIso);

  let maxNum = (todayCases || []).length;
  for (const row of todayCases || []) {
    const parsed = parseInt(String(row.queue_number || '').replace(/\D/g, ''), 10);
    if (!Number.isNaN(parsed) && parsed > maxNum) maxNum = parsed;
  }

  if (isLocalMockQrReceptionEnabled()) {
    const mockCases = await getQrCheckinRequestRepository().listForHospital(hospitalId, { todayStr });
    for (const row of mockCases) {
      if (!row.queue_number) continue;
      const parsed = parseInt(String(row.queue_number).replace(/\D/g, ''), 10);
      if (!Number.isNaN(parsed) && parsed > maxNum) maxNum = parsed;
    }
  }

  const num = String(maxNum + 1).padStart(3, '0');
  return `A-${num}`;
}

/**
 * GET /api/v1/hospital/reception/queue
 * Returns today's active clinic queue grouped by arrival status
 */
export const getReceptionQueue = ah(async (req, res) => {
  const { todayStr, todayStartIso } = getHospitalTodayBounds(req.tenant.timezone);

  const { data: cases, error } = await db
    .from('hospital_cases')
    .select(`
      id, case_number, checkin_code, queue_number, status, arrival_status,
      arrived_at, in_clinic_at, appointment_date, appointment_time,
      hospital_patient_id, assigned_doctor_id, requested_specialty, service_type,
      source, case_summary
    `)
    .eq('hospital_id', req.tenant.id)
    .or(`appointment_date.eq.${todayStr},arrived_at.gte.${todayStartIso}`)
    .order('queue_number', { nullsFirst: false });

  if (error) throw httpError(500, error.message);

  // Enrich with patient and doctor names in parallel
  const patientIds = [...new Set((cases || []).map(c => c.hospital_patient_id).filter(Boolean))];
  const doctorIds = [...new Set((cases || []).map(c => c.assigned_doctor_id).filter(Boolean))];

  const [{ data: patients }, { data: doctors }] = await Promise.all([
    patientIds.length
      ? db.from('hospital_patients').select('id, full_name, mrn, phone').in('id', patientIds)
      : Promise.resolve({ data: [] }),
    doctorIds.length
      ? db.from('staff_users').select('id, full_name, specialty').in('id', doctorIds)
      : Promise.resolve({ data: [] })
  ]);

  const patientMap = Object.fromEntries((patients || []).map(p => [p.id, p]));
  const docMap = Object.fromEntries((doctors || []).map(d => [d.id, d]));

  let enriched = (cases || []).map(c => ({
    ...c,
    patient: patientMap[c.hospital_patient_id] || null,
    doctor: docMap[c.assigned_doctor_id] || null
  }));

  if (isLocalMockQrReceptionEnabled() && req.staff.role !== 'doctor') {
    const mockQrRows = await getQrCheckinRequestRepository().listForHospital(req.tenant.id, { todayStr });
    if (mockQrRows.length) {
      enriched = [...enriched, ...mockQrRows];
    }
  }

  // Doctors must only see cases explicitly assigned to them; unassigned bookings stay in reception/admin queues.
  const visibleRows = req.staff.role === 'doctor'
    ? enriched.filter(c => c.assigned_doctor_id && String(c.assigned_doctor_id) === String(req.staff.id))
    : enriched;

  const queue = {
    scheduled: visibleRows.filter(c => c.arrival_status === 'scheduled'),
    arrived: visibleRows.filter(c => c.arrival_status === 'arrived'),
    in_clinic: visibleRows.filter(c => c.arrival_status === 'in_clinic'),
    done: visibleRows.filter(c => c.arrival_status === 'done' || c.status === 'completed')
  };

  res.json({ ok: true, queue, raw: visibleRows });
});

/**
 * POST /api/v1/hospital/reception/checkin
 * Checks in patient by checkin_code or case_id and issues daily queue number
 */
export const checkinPatient = ah(async (req, res) => {
  const { checkin_code, case_id } = req.body;

  if (!checkin_code && !case_id) {
    throw httpError(400, 'checkin_code or case_id is required');
  }

  // Isolated Local Mock QR Check-In integration (never writes to Supabase)
  if (isLocalMockQrReceptionEnabled()) {
    const qrRepo = getQrCheckinRequestRepository();
    const isMockId = case_id && String(case_id).startsWith('qr-req-');
    const mockMatch = checkin_code
      ? await qrRepo.findByCheckinCode(req.tenant.id, checkin_code)
      : (isMockId ? await qrRepo.findByIdAndHospital(req.tenant.id, case_id) : null);

    if (mockMatch) {
      const nowIso = new Date().toISOString();
      const queueNumber = await getNextDailyQueueNumber(req.tenant.id, req.tenant.timezone);
      const result = await qrRepo.checkinByCodeOrId({
        hospitalId: req.tenant.id,
        checkinCode: checkin_code || null,
        caseId: mockMatch.id,
        queueNumber,
        nowIso
      });
      if (result.already_checked_in) {
        return res.json({
          ok: true,
          mock_mode: true,
          already_checked_in: true,
          queue_number: result.queue_number,
          case_id: result.case_id,
          arrival_status: result.arrival_status
        });
      }
      emitQueueUpdate(req.tenant.id, { event: 'reception_checkin', queue_number: result.queue_number });
      return res.json({
        ok: true,
        mock_mode: true,
        case_id: result.case_id,
        case_number: result.case_number,
        queue_number: result.queue_number,
        arrival_status: result.arrival_status,
        arrived_at: result.arrived_at
      });
    }
  }

  const { todayStartIso } = getHospitalTodayBounds(req.tenant.timezone);
  const { data: rpcData, error: rpcErr } = await db.rpc('checkin_hospital_case', {
    p_hospital_id: req.tenant.id,
    p_checkin_code: checkin_code ? String(checkin_code).trim().toUpperCase() : null,
    p_case_id: case_id || null,
    p_today_start: todayStartIso,
    p_actor_id: req.staff?.id || null,
    p_actor_role: req.staff?.role || 'reception'
  });

  if (!rpcErr && rpcData) {
    if (!rpcData.found) throw httpError(404, 'Case not found with this check-in code');

    if (rpcData.already_checked_in) {
      return res.json({
        ok: true,
        already_checked_in: true,
        queue_number: rpcData.queue_number,
        case_id: rpcData.case_id,
        arrival_status: rpcData.arrival_status
      });
    }

    await audit(req, 'HOSPITAL_CHECKIN', {
      resourceType: 'hospital_case',
      resourceId: rpcData.case_id,
      detail: { checkin_code: rpcData.checkin_code, queue_number: rpcData.queue_number },
      hospitalId: req.tenant.id
    });

    emitQueueUpdate(req.tenant.id, { event: 'reception_checkin', queue_number: rpcData.queue_number });

    return res.json({
      ok: true,
      case_id: rpcData.case_id,
      case_number: rpcData.case_number,
      queue_number: rpcData.queue_number,
      arrival_status: rpcData.arrival_status,
      arrived_at: rpcData.arrived_at
    });
  }

  // Only fall back to legacy non-RPC check-in if the migration RPC is not installed yet
  const rpcMissing = rpcErr && (
    rpcErr.code === 'PGRST202' ||
    rpcErr.code === '42883' ||
    String(rpcErr.message || '').includes('checkin_hospital_case')
  );
  if (rpcErr && !rpcMissing) {
    throw httpError(500, rpcErr.message || 'Check-in failed');
  }

  let query = db.from('hospital_cases').select('*').eq('hospital_id', req.tenant.id);
  if (checkin_code) query = query.eq('checkin_code', String(checkin_code).trim().toUpperCase());
  else query = query.eq('id', case_id);

  const { data: c, error } = await query.maybeSingle();
  if (error || !c) throw httpError(404, 'Case not found with this check-in code');

  // If already checked in today, return existing queue number
  if (c.queue_number && (c.arrival_status === 'arrived' || c.arrival_status === 'in_clinic')) {
    return res.json({
      ok: true,
      already_checked_in: true,
      queue_number: c.queue_number,
      case_id: c.id,
      arrival_status: c.arrival_status
    });
  }

  const queueNumber = await getNextDailyQueueNumber(req.tenant.id, req.tenant.timezone);
  const nowIso = new Date().toISOString();

  const { data: updated, error: updateErr } = await db
    .from('hospital_cases')
    .update({
      queue_number: queueNumber,
      arrival_status: 'arrived',
      arrived_at: nowIso
    })
    .eq('id', c.id)
    .select()
    .single();

  if (updateErr) throw httpError(500, updateErr.message);

  // Timeline
  await db.from('hospital_case_timeline').insert({
    hospital_id: req.tenant.id,
    hospital_case_id: c.id,
    from_status: c.status,
    to_status: c.status,
    arrival_status: 'arrived',
    actor_id: req.staff?.id || null,
    actor_role: req.staff?.role || 'reception',
    note: `Checked in at reception. Assigned queue #${queueNumber}`
  });

  await audit(req, 'HOSPITAL_CHECKIN', {
    resourceType: 'hospital_case',
    resourceId: c.id,
    detail: { checkin_code: c.checkin_code, queue_number: queueNumber },
    hospitalId: req.tenant.id
  });

  emitQueueUpdate(req.tenant.id, { event: 'reception_checkin', queue_number: queueNumber });

  res.json({
    ok: true,
    case_id: c.id,
    case_number: c.case_number,
    queue_number: queueNumber,
    arrival_status: 'arrived',
    arrived_at: nowIso
  });
});

/**
 * POST /api/v1/hospital/reception/arrival
 * Updates arrival status (e.g. calling patient into clinic or marking done)
 */
export const updateArrivalStatus = ah(async (req, res) => {
  const { case_id, arrival_status, note } = req.body;
  const allowed = ['scheduled', 'arrived', 'in_clinic', 'done', 'no_show'];

  if (!case_id || !arrival_status || !allowed.includes(arrival_status)) {
    throw httpError(400, `Valid case_id and arrival_status (${allowed.join(', ')}) required`);
  }

  if (isLocalMockQrReceptionEnabled() && String(case_id).startsWith('qr-req-')) {
    const existingMock = await getQrCheckinRequestRepository().findByIdAndHospital(req.tenant.id, case_id);
    if (!existingMock) throw httpError(404, 'Case not found');
    assertHospitalDoctorCaseAccess(existingMock, req.staff);
    const nowIso = new Date().toISOString();
    const updatedMock = await getQrCheckinRequestRepository().updateArrivalStatus({
      hospitalId: req.tenant.id,
      caseId: case_id,
      arrivalStatus: arrival_status,
      nowIso
    });
    if (!updatedMock) throw httpError(404, 'Case not found');
    emitQueueUpdate(req.tenant.id, {
      event: 'arrival_status_changed',
      arrival_status,
      queue_number: updatedMock.queue_number,
      just_called: arrival_status === 'in_clinic' ? updatedMock.queue_number : null
    });
    return res.json({ ok: true, mock_mode: true, case: updatedMock });
  }

  const { data: c, error: findErr } = await db
    .from('hospital_cases')
    .select('*')
    .eq('id', case_id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (findErr || !c) throw httpError(404, 'Case not found');
  assertHospitalDoctorCaseAccess(c, req.staff);

  const patch = { arrival_status };
  const nowIso = new Date().toISOString();
  if (arrival_status === 'in_clinic' && !c.in_clinic_at) patch.in_clinic_at = nowIso;
  if (arrival_status === 'done') patch.status = 'completed';

  const { data: updated, error } = await db
    .from('hospital_cases')
    .update(patch)
    .eq('id', case_id)
    .select()
    .single();

  if (error) throw httpError(500, error.message);

  await db.from('hospital_case_timeline').insert({
    hospital_id: req.tenant.id,
    hospital_case_id: case_id,
    from_status: c.status,
    to_status: updated.status,
    arrival_status,
    actor_id: req.staff?.id || null,
    actor_role: req.staff?.role || 'reception',
    note: note || `Status updated to ${arrival_status}`
  });

  emitQueueUpdate(req.tenant.id, {
    event: 'arrival_status_changed',
    arrival_status,
    queue_number: c.queue_number,
    just_called: arrival_status === 'in_clinic' ? c.queue_number : null
  });

  res.json({ ok: true, case: updated });
});

/**
 * GET /api/v1/hospital/appointment-requests
 */
export const listAppointmentRequests = ah(async (req, res) => {
  const { status } = req.query;
  let query = db
    .from('hospital_appointment_requests')
    .select('*')
    .eq('hospital_id', req.tenant.id)
    .order('due_at');

  if (status) query = query.eq('status', status);

  const { data: requests, error } = await query;
  if (error) throw httpError(500, error.message);

  res.json({ ok: true, requests });
});

/**
 * POST /api/v1/hospital/appointment-requests/:id/decision
 * Reception appointment decision within 2h SLA (confirm, propose, decline)
 */
export const makeAppointmentDecision = ah(async (req, res) => {
  const { id } = req.params;
  const { decision, date, time, slot_id, doctor_id, decline_reason, proposed_date, proposed_time } = req.body;

  if (!['confirm', 'propose', 'decline'].includes(decision)) {
    throw httpError(400, 'decision must be confirm, propose, or decline');
  }

  const { data: reqItem, error: findErr } = await db
    .from('hospital_appointment_requests')
    .select('*')
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (findErr || !reqItem) throw httpError(404, 'Appointment request not found');
  if (reqItem.status !== 'pending') {
    throw httpError(409, `Appointment request has already been ${reqItem.status}.`, 'REQUEST_ALREADY_DECIDED');
  }

  const patch = { handled_by: req.staff?.id || null };
  let claimedSlot = null;

  if (decision === 'confirm') {
    if (!date || !time) throw httpError(400, 'date and time required to confirm');

    let validDoc = null;
    if (doctor_id) {
      const { data: foundDoc } = await db
        .from('staff_users')
        .select('id')
        .eq('id', doctor_id)
        .eq('hospital_id', req.tenant.id)
        .eq('role', 'doctor')
        .eq('is_active', true)
        .maybeSingle();
      if (!foundDoc) throw httpError(400, 'Selected doctor is invalid for this hospital.');
      validDoc = foundDoc;
    }

    if (slot_id) {
      const nowIso = new Date().toISOString();
      let slotQuery = db
        .from('hospital_slots')
        .update({
          status: 'booked',
          hospital_case_id: reqItem.hospital_case_id,
          booked_at: nowIso
        })
        .eq('id', slot_id)
        .eq('hospital_id', req.tenant.id)
        .eq('status', 'free');
      if (validDoc) slotQuery = slotQuery.eq('doctor_id', validDoc.id);
      const { data: claimedSlots, error: slotErr } = await slotQuery.select('*');
      if (slotErr) throw httpError(500, slotErr.message);
      if (!claimedSlots || claimedSlots.length === 0) {
        throw httpError(409, 'Selected appointment slot is unavailable or belongs to another hospital.', 'SLOT_UNAVAILABLE');
      }
      claimedSlot = claimedSlots[0];
    }

    patch.status = 'confirmed';
    patch.confirmed_date = claimedSlot?.date || date;
    patch.confirmed_time = claimedSlot?.time || time;
    if (validDoc) {
      patch.doctor_id = validDoc.id;
    } else if (claimedSlot?.doctor_id) {
      patch.doctor_id = claimedSlot.doctor_id;
    }
  } else if (decision === 'propose') {
    if (!proposed_date) throw httpError(400, 'proposed_date required');
    patch.status = 'proposed';
    patch.proposed_date = proposed_date;
    patch.proposed_time = proposed_time || null;
  } else if (decision === 'decline') {
    patch.status = 'declined';
    patch.decline_reason = decline_reason || 'No availability';
  }

  // Atomically claim the pending request row first so concurrent decisions conflict cleanly (409)
  const { data: updatedRows, error } = await db
    .from('hospital_appointment_requests')
    .update(patch)
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .eq('status', 'pending')
    .select('*');

  if (error) {
    if (claimedSlot) {
      await db.from('hospital_slots').update({ status: 'free', hospital_case_id: null, booked_at: null })
        .eq('id', claimedSlot.id).eq('hospital_case_id', reqItem.hospital_case_id);
    }
    throw httpError(500, error.message);
  }
  if (!updatedRows || updatedRows.length === 0) {
    if (claimedSlot) {
      await db.from('hospital_slots').update({ status: 'free', hospital_case_id: null, booked_at: null })
        .eq('id', claimedSlot.id).eq('hospital_case_id', reqItem.hospital_case_id);
    }
    throw httpError(409, 'Appointment request was already decided.', 'REQUEST_ALREADY_DECIDED');
  }
  const updated = updatedRows[0];

  if (decision === 'confirm') {
    const casePatch = {
      appointment_date: updated.confirmed_date,
      appointment_time: updated.confirmed_time
    };
    if (updated.doctor_id) casePatch.assigned_doctor_id = updated.doctor_id;

    await db.from('hospital_cases').update(casePatch).eq('id', reqItem.hospital_case_id);
    await db.from('hospital_case_timeline').insert({
      hospital_id: req.tenant.id,
      hospital_case_id: reqItem.hospital_case_id,
      from_status: 'new',
      to_status: 'new',
      arrival_status: 'scheduled',
      actor_id: req.staff?.id || null,
      actor_role: req.staff?.role || 'reception',
      note: `Walk-in appointment confirmed for ${updated.confirmed_date} at ${updated.confirmed_time}.`
    });
  } else if (decision === 'propose') {
    await db.from('hospital_case_timeline').insert({
      hospital_id: req.tenant.id,
      hospital_case_id: reqItem.hospital_case_id,
      from_status: 'new',
      to_status: 'new',
      arrival_status: 'scheduled',
      actor_id: req.staff?.id || null,
      actor_role: req.staff?.role || 'reception',
      note: `Reception proposed new appointment: ${proposed_date} ${proposed_time || ''}`.trim()
    });
  } else if (decision === 'decline') {
    await db.from('hospital_cases').update({ status: 'cancelled' }).eq('id', reqItem.hospital_case_id);
    await db.from('hospital_slots').update({
      status: 'free',
      booked_at: null,
      hospital_case_id: null
    }).eq('hospital_case_id', reqItem.hospital_case_id);
    await db.from('hospital_case_timeline').insert({
      hospital_id: req.tenant.id,
      hospital_case_id: reqItem.hospital_case_id,
      from_status: 'new',
      to_status: 'cancelled',
      arrival_status: 'scheduled',
      actor_id: req.staff?.id || null,
      actor_role: req.staff?.role || 'reception',
      note: `Walk-in appointment request declined: ${patch.decline_reason}`
    });
  }

  await audit(req, 'APPT_DECISION', {
    resourceType: 'hospital_appointment_request',
    resourceId: id,
    detail: { decision, status: updated.status },
    hospitalId: req.tenant.id
  });

  res.json({ ok: true, request: updated });
});
