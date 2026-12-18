// DEC-056: Public Hospital Endpoints (Kiosk, Waiting Screen, Patient Status Page)
import { db } from '../config/db.js';
import { ah, httpError, audit, getHospitalLocalNow, isSlotExpiredInTimezone } from '../lib/helpers.js';
import { queueEvents, emitQueueUpdate } from '../services/realtimeService.js';
import { buildHospitalClinicVisitPdf } from '../services/pdfReportService.js';
import { getHospitalTodayBounds, getNextDailyQueueNumber } from './receptionController.js';
import {
  getQrCheckinRequestRepository,
  isLocalMockQrReceptionEnabled
} from '../repositories/qrCheckinRequestRepository.js';

/**
 * Helper to extract first name for patient privacy
 */
function getFirstName(fullName) {
  if (!fullName) return '';
  return String(fullName).trim().split(/\s+/)[0];
}

/**
 * GET /api/v1/public/kiosk/:pin
 * Pairs a physical kiosk device to its hospital tenant
 */
export const getKioskConfig = ah(async (req, res) => {
  const { pin } = req.params;
  if (!pin) throw httpError(400, 'PIN required');

  const { data: hosp, error } = await db
    .from('hospitals')
    .select('id, name, name_ar, short_name, city, address, logo_url, primary_color, is_active')
    .eq('kiosk_pin', pin.trim())
    .maybeSingle();

  if (error || !hosp || !hosp.is_active) {
    throw httpError(404, 'Invalid or inactive kiosk PIN');
  }

  // Active doctors list for kiosk
  const { data: doctors } = await db
    .from('staff_users')
    .select('id, full_name, specialty')
    .eq('hospital_id', hosp.id)
    .eq('role', 'doctor')
    .eq('is_active', true);

  res.json({
    ok: true,
    hospital: hosp,
    doctors: doctors || []
  });
});

/**
 * POST /api/v1/public/kiosk/:pin/checkin
 * Kiosk patient check-in by 6-character checkin_code
 */
export const kioskCheckin = ah(async (req, res) => {
  const { pin } = req.params;
  const { checkin_code } = req.body;

  if (!checkin_code) throw httpError(400, 'checkin_code is required');

  const { data: hosp } = await db
    .from('hospitals')
    .select('id, name, timezone')
    .eq('kiosk_pin', pin.trim())
    .eq('is_active', true)
    .maybeSingle();

  if (!hosp) throw httpError(404, 'Invalid kiosk pairing');

  const cleanCode = String(checkin_code).trim().toUpperCase();
  const { todayStartIso } = getHospitalTodayBounds(hosp.timezone);

  // Isolated Local Mock QR Check-In integration
  if (isLocalMockQrReceptionEnabled()) {
    const qrRepo = getQrCheckinRequestRepository();
    const mockMatch = await qrRepo.findByCheckinCode(hosp.id, cleanCode);
    if (mockMatch) {
      const nowIso = new Date().toISOString();
      const candidateQueue = await getNextDailyQueueNumber(hosp.id, hosp.timezone);
      const mockRes = await qrRepo.checkinByCodeOrId({
        hospitalId: hosp.id,
        checkinCode: cleanCode,
        caseId: mockMatch.id,
        queueNumber: candidateQueue,
        nowIso
      });
      const aheadCount = await qrRepo.countAheadForMock({
        hospitalId: hosp.id,
        queueNumber: mockRes.queue_number
      });
      const firstName = getFirstName(mockMatch.patient?.full_name) || null;
      if (!mockRes.already_checked_in) {
        emitQueueUpdate(hosp.id, { event: 'kiosk_checkin', queue_number: mockRes.queue_number });
      }
      return res.json({
        ok: true,
        mock_mode: true,
        already_checked_in: Boolean(mockRes.already_checked_in),
        queue_number: mockRes.queue_number,
        patient_name: firstName,
        patient_first_name: firstName,
        doctor_name: mockMatch.doctor?.full_name || null,
        estimated_wait_min: aheadCount * 15,
        checkin_code: cleanCode
      });
    }
  }

  // Try atomic DB check-in RPC first
  const { data: rpcData, error: rpcErr } = await db.rpc('checkin_hospital_case', {
    p_hospital_id: hosp.id,
    p_checkin_code: cleanCode,
    p_case_id: null,
    p_today_start: todayStartIso,
    p_actor_id: null,
    p_actor_role: 'kiosk'
  });

  if (!rpcErr && rpcData) {
    if (!rpcData.found) {
      throw httpError(404, 'Check-in code not recognized. Please visit reception.');
    }
    const { data: cMeta } = await db
      .from('hospital_cases')
      .select('hospital_patient_id, assigned_doctor_id')
      .eq('id', rpcData.case_id)
      .maybeSingle();
    const [{ data: patient }, { data: doctor }, { count: aheadCount }] = await Promise.all([
      cMeta?.hospital_patient_id
        ? db.from('hospital_patients').select('full_name').eq('id', cMeta.hospital_patient_id).maybeSingle()
        : Promise.resolve({ data: null }),
      cMeta?.assigned_doctor_id
        ? db.from('staff_users').select('full_name').eq('id', cMeta.assigned_doctor_id).maybeSingle()
        : Promise.resolve({ data: null }),
      db.from('hospital_cases')
        .select('*', { count: 'exact', head: true })
        .eq('hospital_id', hosp.id)
        .eq('arrival_status', 'arrived')
        .lt('queue_number', rpcData.queue_number)
    ]);
    const firstName = getFirstName(patient?.full_name) || null;
    if (!rpcData.already_checked_in) {
      emitQueueUpdate(hosp.id, { event: 'kiosk_checkin', queue_number: rpcData.queue_number });
    }
    return res.json({
      ok: true,
      already_checked_in: Boolean(rpcData.already_checked_in),
      queue_number: rpcData.queue_number,
      patient_name: firstName,
      patient_first_name: firstName,
      doctor_name: doctor?.full_name || null,
      estimated_wait_min: (aheadCount || 0) * 15,
      checkin_code: cleanCode
    });
  }

  const rpcMissing = rpcErr && (
    rpcErr.code === 'PGRST202' ||
    rpcErr.code === '42883' ||
    String(rpcErr.message || '').includes('checkin_hospital_case')
  );
  if (rpcErr && !rpcMissing) {
    throw httpError(500, rpcErr.message || 'Check-in failed');
  }

  const { data: c, error } = await db
    .from('hospital_cases')
    .select('id, case_number, checkin_code, queue_number, arrival_status, hospital_patient_id, assigned_doctor_id')
    .eq('hospital_id', hosp.id)
    .eq('checkin_code', cleanCode)
    .maybeSingle();

  if (error || !c) {
    throw httpError(404, 'Check-in code not recognized. Please visit reception.');
  }

  // Fetch patient first name and assigned doctor
  const [{ data: patient }, { data: doctor }] = await Promise.all([
    db.from('hospital_patients').select('full_name').eq('id', c.hospital_patient_id).maybeSingle(),
    c.assigned_doctor_id
      ? db.from('staff_users').select('full_name').eq('id', c.assigned_doctor_id).maybeSingle()
      : Promise.resolve({ data: null })
  ]);

  const firstName = getFirstName(patient?.full_name) || null;

  // If already checked in
  if (c.queue_number && (c.arrival_status === 'arrived' || c.arrival_status === 'in_clinic')) {
    const { count: aheadCount } = await db
      .from('hospital_cases')
      .select('*', { count: 'exact', head: true })
      .eq('hospital_id', hosp.id)
      .eq('arrival_status', 'arrived')
      .lt('queue_number', c.queue_number);
    return res.json({
      ok: true,
      already_checked_in: true,
      queue_number: c.queue_number,
      patient_name: firstName,
      patient_first_name: firstName,
      doctor_name: doctor?.full_name || null,
      estimated_wait_min: (aheadCount || 0) * 15,
      checkin_code: cleanCode
    });
  }

  // Race-safe fallback queue assignment when migration RPC is absent
  let finalQueueNumber = c.queue_number;
  let alreadyCheckedIn = false;
  const nowIso = new Date().toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateQueue = await getNextDailyQueueNumber(hosp.id, hosp.timezone);
    const { data: claimedRows, error: claimErr } = await db
      .from('hospital_cases')
      .update({
        queue_number: candidateQueue,
        arrival_status: 'arrived',
        arrived_at: nowIso
      })
      .eq('id', c.id)
      .is('queue_number', null)
      .select('queue_number');
    if (claimErr) throw httpError(500, claimErr.message);
    if (claimedRows && claimedRows.length > 0) {
      finalQueueNumber = claimedRows[0].queue_number;
      break;
    }
    const { data: refreshed } = await db
      .from('hospital_cases')
      .select('queue_number')
      .eq('id', c.id)
      .maybeSingle();
    if (refreshed?.queue_number) {
      finalQueueNumber = refreshed.queue_number;
      alreadyCheckedIn = true;
      break;
    }
  }

  if (!alreadyCheckedIn) {
    await db.from('hospital_case_timeline').insert({
      hospital_id: hosp.id,
      hospital_case_id: c.id,
      from_status: 'new',
      to_status: 'new',
      arrival_status: 'arrived',
      actor_role: 'kiosk',
      note: `Checked in via self-service kiosk. Queue #${finalQueueNumber}`
    });
    emitQueueUpdate(hosp.id, { event: 'kiosk_checkin', queue_number: finalQueueNumber });
  }

  const { count: aheadCount } = await db
    .from('hospital_cases')
    .select('*', { count: 'exact', head: true })
    .eq('hospital_id', hosp.id)
    .eq('arrival_status', 'arrived')
    .lt('queue_number', finalQueueNumber);

  res.json({
    ok: true,
    already_checked_in: alreadyCheckedIn,
    queue_number: finalQueueNumber,
    patient_name: firstName,
    patient_first_name: firstName,
    doctor_name: doctor?.full_name || null,
    estimated_wait_min: (aheadCount || 0) * 15,
    checkin_code: cleanCode
  });
});

/**
 * GET /api/v1/public/case/:code
 * Public patient status view (/p/:code) — strictly minimal non-clinical information
 */
export const getPublicCaseStatus = ah(async (req, res) => {
  const { code } = req.params;
  if (!code) throw httpError(400, 'Code required');

  const cleanCode = String(code).trim().toUpperCase();
  const { data: c, error } = await db
    .from('hospital_cases')
    .select(`
      case_number, checkin_code, queue_number, status, arrival_status,
      requested_specialty, appointment_date, appointment_time,
      hospital_id, hospital_patient_id, assigned_doctor_id
    `)
    .eq('checkin_code', cleanCode)
    .maybeSingle();

  if (error) throw httpError(500, error.message);

  if (!c && isLocalMockQrReceptionEnabled()) {
    const mockCase = await getQrCheckinRequestRepository().findByCheckinCodeGlobal(cleanCode);
    if (mockCase) {
      const aheadCount = mockCase.arrival_status === 'arrived'
        ? await getQrCheckinRequestRepository().countAheadForMock({ hospitalId: mockCase.hospital_id, queueNumber: mockCase.queue_number })
        : 0;
      const firstName = getFirstName(mockCase.patient?.full_name);
      return res.json({
        ok: true,
        mock_mode: true,
        case_number: mockCase.case_number,
        patient_first_name: firstName,
        doctor_name: mockCase.doctor?.full_name || null,
        specialty: mockCase.requested_specialty || mockCase.doctor?.specialty || null,
        appointment_date: mockCase.appointment_date,
        appointment_time: mockCase.appointment_time,
        arrival_status: mockCase.arrival_status,
        queue_number: mockCase.queue_number,
        case: {
          case_number: mockCase.case_number,
          checkin_code: mockCase.checkin_code,
          queue_number: mockCase.queue_number,
          status: mockCase.status,
          arrival_status: mockCase.arrival_status,
          appointment_date: mockCase.appointment_date,
          appointment_time: mockCase.appointment_time,
          requested_specialty: mockCase.requested_specialty,
          report_available: mockCase.status === 'completed'
        },
        hospital: {
          name: mockCase.hospital_name || null,
          city: mockCase.hospital_city || null
        },
        doctor: mockCase.doctor ? { full_name: mockCase.doctor.full_name, specialty: mockCase.doctor.specialty } : {},
        queue: { ahead_count: aheadCount, estimated_wait_min: aheadCount * 15 }
      });
    }
  }

  if (!c) throw httpError(404, 'Case not found');

  const [{ data: hosp }, { data: patient }, { data: doctor }] = await Promise.all([
    db.from('hospitals').select('name, name_ar, city, logo_url').eq('id', c.hospital_id).single(),
    db.from('hospital_patients').select('full_name').eq('id', c.hospital_patient_id).single(),
    c.assigned_doctor_id
      ? db.from('staff_users').select('full_name, specialty').eq('id', c.assigned_doctor_id).maybeSingle()
      : Promise.resolve({ data: null })
  ]);

  let aheadCount = 0;
  if (c.queue_number && c.arrival_status === 'arrived') {
    const { count } = await db
      .from('hospital_cases')
      .select('*', { count: 'exact', head: true })
      .eq('hospital_id', c.hospital_id)
      .eq('arrival_status', 'arrived')
      .lt('queue_number', c.queue_number);
    aheadCount = count || 0;
  }

  res.json({
    ok: true,
    case_number: c.case_number,
    patient_first_name: getFirstName(patient?.full_name),
    doctor_name: doctor?.full_name || null,
    specialty: doctor?.specialty || c.requested_specialty || null,
    appointment_date: c.appointment_date,
    appointment_time: c.appointment_time,
    arrival_status: c.arrival_status,
    queue_number: c.queue_number,
    case: {
      case_number: c.case_number,
      checkin_code: c.checkin_code,
      queue_number: c.queue_number,
      status: c.status,
      arrival_status: c.arrival_status,
      appointment_date: c.appointment_date,
      appointment_time: c.appointment_time,
      requested_specialty: c.requested_specialty,
      report_available: c.status === 'completed'
    },
    hospital: hosp,
    doctor: doctor || {},
    queue: { ahead_count: aheadCount, estimated_wait_min: aheadCount * 15 }
  });
});

export async function fetchWaitingScreenData(pin) {
  const { data: hosp } = await db
    .from('hospitals')
    .select('id, name, name_ar, logo_url, primary_color, city')
    .eq('kiosk_pin', pin.trim())
    .eq('is_active', true)
    .maybeSingle();

  if (!hosp) return null;

  const { data: cases } = await db
    .from('hospital_cases')
    .select('id, queue_number, arrival_status, appointment_time, assigned_doctor_id')
    .eq('hospital_id', hosp.id)
    .not('queue_number', 'is', null)
    .in('arrival_status', ['arrived', 'in_clinic'])
    .order('queue_number');

  // Doctor map
  const docIds = [...new Set((cases || []).map(c => c.assigned_doctor_id).filter(Boolean))];
  const { data: docs } = docIds.length
    ? await db.from('staff_users').select('id, full_name').in('id', docIds)
    : { data: [] };
  const docMap = Object.fromEntries((docs || []).map(d => [d.id, d.full_name]));

  const calling = (cases || [])
    .filter(c => c.arrival_status === 'in_clinic')
    .map(c => ({
      queue_number: c.queue_number,
      doctor_name: docMap[c.assigned_doctor_id] || 'Clinic',
      doctor: docMap[c.assigned_doctor_id] || 'Clinic'
    }));

  const waiting = (cases || [])
    .filter(c => c.arrival_status === 'arrived')
    .map(c => ({
      queue_number: c.queue_number,
      appointment_time: c.appointment_time,
      estimated_wait_min: 15
    }));

  return {
    ok: true,
    hospital_name: hosp.name,
    city: hosp.city,
    hospital: hosp,
    now_calling: calling,
    calling,
    waiting_queue: waiting,
    waiting
  };
}

/**
 * GET /api/v1/public/screen/:pin/waiting
 * Waiting room TV queue display feed (REST fallback)
 */
export const getWaitingScreenFeed = ah(async (req, res) => {
  const { pin } = req.params;
  const data = await fetchWaitingScreenData(pin);
  if (!data) throw httpError(404, 'Invalid screen pairing PIN');
  res.json(data);
});

/**
 * GET /api/v1/public/screen/:pin/waiting/stream
 * Real-time Server-Sent Events (SSE) stream for Waiting Room TV Screen
 */
export const streamWaitingScreen = ah(async (req, res) => {
  const { pin } = req.params;
  const initialData = await fetchWaitingScreenData(pin);
  if (!initialData) throw httpError(404, 'Invalid screen pairing PIN');

  const hospId = initialData.hospital.id;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  // Send initial snapshot
  res.write(`data: ${JSON.stringify(initialData)}\n\n`);

  // Listener for instant updates
  const onQueueUpdate = async (eventDetail) => {
    if (eventDetail.hospitalId !== hospId) return;
    try {
      const fresh = await fetchWaitingScreenData(pin);
      if (fresh) {
        if (eventDetail.just_called) {
          fresh.just_called = eventDetail.just_called;
        }
        res.write(`data: ${JSON.stringify(fresh)}\n\n`);
      }
    } catch (e) {
      // client connection closed or error
    }
  };

  queueEvents.on('queue_update', onQueueUpdate);

  // Heartbeat comment every 20s to keep connection open through firewalls/proxies
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    queueEvents.off('queue_update', onQueueUpdate);
  });
});

/**
 * GET /api/v1/public/case/:code/report/pdf
 * Generates and downloads the official clinic visit summary PDF for patient
 */
export const downloadPublicClinicVisitPdf = ah(async (req, res) => {
  const { code } = req.params;
  if (!code || code.trim().length !== 6) throw httpError(400, 'Invalid check-in code');
  const cleanCode = code.trim().toUpperCase();

  let { data: c, error: caseErr } = await db
    .from('hospital_cases')
    .select('*')
    .eq('checkin_code', cleanCode)
    .maybeSingle();

  if (caseErr) throw httpError(500, caseErr.message);

  let mockCase = null;
  if (!c && isLocalMockQrReceptionEnabled()) {
    mockCase = await getQrCheckinRequestRepository().findByCheckinCodeGlobal(cleanCode);
    if (mockCase) c = mockCase;
  }

  if (!c) throw httpError(404, 'Clinic case not found');
  if (c.status === 'cancelled') throw httpError(403, 'Clinic visit was cancelled.', 'CASE_CANCELLED');
  if (c.status !== 'completed') {
    throw httpError(403, 'Clinic visit summary PDF is not available until the consultation is completed.', 'REPORT_NOT_READY');
  }

  let hospitalData = {};
  let patientData = c.patient || {};
  let doctorData = c.doctor || {};
  let labTests = c.lab_tests || [];
  let medications = c.medications || [];

  if (!mockCase) {
    const [hospRes, patRes, docRes, labRes, medRes] = await Promise.all([
      db.from('hospitals').select('*').eq('id', c.hospital_id).maybeSingle(),
      db.from('hospital_patients').select('*').eq('id', c.hospital_patient_id).maybeSingle(),
      c.assigned_doctor_id ? db.from('staff_users').select('*').eq('id', c.assigned_doctor_id).maybeSingle() : { data: null },
      db.from('hospital_lab_tests').select('*').eq('hospital_case_id', c.id).order('created_at'),
      db.from('hospital_medications').select('*').eq('hospital_case_id', c.id).order('created_at')
    ]);
    hospitalData = hospRes.data || {};
    patientData = patRes.data || {};
    doctorData = docRes.data || {};
    labTests = labRes.data || [];
    medications = medRes.data || [];
  } else {
    hospitalData = { id: c.hospital_id, name: c.hospital_name || 'Partner Clinic', city: c.hospital_city || '' };
  }

  const isMobile = ['ios', 'android'].includes(req.clientInfo?.platform || req.headers['x-client-platform']);
  const inline = req.query.inline === 'true' || isMobile;
  const disposition = inline ? 'inline' : 'attachment';

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="Clinic_Visit_${c.case_number || 'case'}.pdf"`);
  res.setHeader('Accept-Ranges', 'bytes');

  buildHospitalClinicVisitPdf({
    hospitalCaseData: c,
    hospitalData,
    patientData,
    doctorData,
    labTests,
    medications,
    streamRes: res
  });
});

/**
 * GET /api/v1/public/case/:code/stream
 * Real-time SSE stream for patient mobile queue tracker
 */
export const streamPublicCaseStatus = ah(async (req, res) => {
  const { code } = req.params;
  if (!code || code.trim().length !== 6) throw httpError(400, 'Invalid check-in code');

  const upperCode = code.trim().toUpperCase();

  const fetchStatus = async () => {
    const { data: c } = await db
      .from('hospital_cases')
      .select('case_number, checkin_code, queue_number, status, arrival_status, appointment_date, appointment_time, requested_specialty, hospital_id, assigned_doctor_id')
      .eq('checkin_code', upperCode)
      .maybeSingle();

    if (!c && isLocalMockQrReceptionEnabled()) {
      const mockCase = await getQrCheckinRequestRepository().findByCheckinCodeGlobal(upperCode);
      if (mockCase) {
        const aheadCount = mockCase.arrival_status === 'arrived'
          ? await getQrCheckinRequestRepository().countAheadForMock({ hospitalId: mockCase.hospital_id, queueNumber: mockCase.queue_number })
          : 0;
        return {
          hospitalId: mockCase.hospital_id,
          payload: {
            ok: true,
            mock_mode: true,
            case: {
              case_number: mockCase.case_number,
              checkin_code: mockCase.checkin_code,
              queue_number: mockCase.queue_number,
              status: mockCase.status,
              arrival_status: mockCase.arrival_status,
              appointment_date: mockCase.appointment_date,
              appointment_time: mockCase.appointment_time,
              requested_specialty: mockCase.requested_specialty,
              report_available: mockCase.status === 'completed'
            },
            hospital: { name: mockCase.hospital_name || null, city: mockCase.hospital_city || null },
            doctor: mockCase.doctor ? { full_name: mockCase.doctor.full_name, specialty: mockCase.doctor.specialty } : {},
            queue: { ahead_count: aheadCount, estimated_wait_min: aheadCount * 15 }
          }
        };
      }
    }

    if (!c) return null;

    const [hospRes, docRes] = await Promise.all([
      db.from('hospitals').select('name, name_ar, city').eq('id', c.hospital_id).maybeSingle(),
      c.assigned_doctor_id ? db.from('staff_users').select('full_name, specialty').eq('id', c.assigned_doctor_id).maybeSingle() : { data: null }
    ]);

    let aheadCount = 0;
    if (c.queue_number && c.arrival_status === 'arrived') {
      const { count } = await db
        .from('hospital_cases')
        .select('*', { count: 'exact', head: true })
        .eq('hospital_id', c.hospital_id)
        .eq('arrival_status', 'arrived')
        .lt('queue_number', c.queue_number);
      aheadCount = count || 0;
    }

    return {
      hospitalId: c.hospital_id,
      payload: {
        ok: true,
        case: {
          case_number: c.case_number,
          checkin_code: c.checkin_code,
          queue_number: c.queue_number,
          status: c.status,
          arrival_status: c.arrival_status,
          appointment_date: c.appointment_date,
          appointment_time: c.appointment_time,
          requested_specialty: c.requested_specialty,
          report_available: c.status === 'completed'
        },
        hospital: hospRes.data || {},
        doctor: docRes.data || {},
        queue: {
          ahead_count: aheadCount,
          estimated_wait_min: aheadCount * 15
        }
      }
    };
  };

  const initial = await fetchStatus();
  if (!initial) throw httpError(404, 'Case not found');

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  res.write(`data: ${JSON.stringify(initial.payload)}\n\n`);

  const onUpdate = async (detail) => {
    if (detail.hospitalId !== initial.hospitalId) return;
    try {
      const fresh = await fetchStatus();
      if (fresh) {
        const out = { ...fresh.payload };
        if (detail.just_called && detail.just_called === out.case.queue_number) {
          out.just_called = true;
        }
        res.write(`data: ${JSON.stringify(out)}\n\n`);
      }
    } catch (e) {}
  };

  queueEvents.on('queue_update', onUpdate);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    queueEvents.off('queue_update', onUpdate);
  });
});

function todayInTimezone(timezone = 'Asia/Riyadh') {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

/**
 * GET /api/v1/public/hospitals
 * Lists active hospitals for patient Walk-in Consultation selection (no PHI).
 */
export const listPublicHospitals = ah(async (req, res) => {
  const { data: hospitals, error } = await db
    .from('hospitals')
    .select('id, name, name_ar, short_name, city, address, phone, timezone, logo_url, primary_color')
    .eq('is_active', true)
    .order('name');

  if (error) throw httpError(500, error.message);
  res.json({ ok: true, hospitals: hospitals || [] });
});

/**
 * GET /api/v1/public/hospitals/:hospitalId/options
 * Returns specialties, active doctors, and slot availability for a selected hospital.
 */
export const getPublicHospitalOptions = ah(async (req, res) => {
  const { hospitalId } = req.params;
  if (!hospitalId) throw httpError(400, 'hospitalId is required');

  const { data: hosp, error: hospErr } = await db
    .from('hospitals')
    .select('id, name, name_ar, short_name, city, address, phone, timezone, logo_url, primary_color, is_active')
    .eq('id', hospitalId)
    .eq('is_active', true)
    .maybeSingle();

  if (hospErr) throw httpError(500, hospErr.message);
  if (!hosp) throw httpError(404, 'Selected hospital was not found or is inactive.');

  const { date: todayStr } = getHospitalLocalNow(hosp.timezone);

  const [{ data: doctors, error: docErr }, { data: specRows }, { data: freeSlotsRows }] = await Promise.all([
    db
      .from('staff_users')
      .select('id, full_name, specialty')
      .eq('hospital_id', hosp.id)
      .eq('role', 'doctor')
      .eq('is_active', true)
      .order('full_name'),
    db
      .from('specialties')
      .select('id, name_en, name_ar')
      .eq('is_active', true)
      .order('name_en'),
    db
      .from('hospital_slots')
      .select('id, date, time')
      .eq('hospital_id', hosp.id)
      .eq('status', 'free')
      .gte('date', todayStr)
  ]);

  const freeSlotCount = (freeSlotsRows || []).filter(s => !isSlotExpiredInTimezone(s.date, s.time, hosp.timezone)).length;

  if (docErr) throw httpError(500, docErr.message);

  const activeDoctors = doctors || [];
  const allSpecs = specRows || [];
  const specMap = new Map(allSpecs.map(s => [String(s.name_en || '').toLowerCase(), s]));

  // Derive specialties available at this hospital from its active doctors;
  // fall back to active platform specialties if the hospital has not assigned doctor specialties yet.
  const doctorSpecNames = [...new Set(activeDoctors.map(d => String(d.specialty || '').trim()).filter(Boolean))];
  const hospitalSpecialties = doctorSpecNames.length > 0
    ? doctorSpecNames.map(name => {
        const matched = specMap.get(name.toLowerCase());
        return matched || { id: name, name_en: name, name_ar: null };
      }).sort((a, b) => a.name_en.localeCompare(b.name_en))
    : allSpecs;

  res.json({
    ok: true,
    hospital: hosp,
    specialties: hospitalSpecialties,
    doctors: activeDoctors,
    has_doctors: activeDoctors.length > 0,
    has_slots: (freeSlotCount || 0) > 0,
    uses_doctor_specialties: doctorSpecNames.length > 0
  });
});

/**
 * GET /api/v1/public/hospitals/:hospitalId/slots
 * Lists available ('free') future appointment slots for a hospital (filterable by doctor_id, specialty, date).
 */
export const listPublicHospitalSlots = ah(async (req, res) => {
  const { hospitalId } = req.params;
  const { doctor_id, specialty, date } = req.query;

  const { data: hosp, error: hospErr } = await db
    .from('hospitals')
    .select('id, timezone, is_active')
    .eq('id', hospitalId)
    .eq('is_active', true)
    .maybeSingle();

  if (hospErr) throw httpError(500, hospErr.message);
  if (!hosp) throw httpError(404, 'Selected hospital was not found or is inactive.');

  const { date: todayStr } = getHospitalLocalNow(hosp.timezone);
  const reqDate = date ? String(date).trim() : null;
  if (reqDate && reqDate < todayStr) {
    return res.json({ ok: true, slots: [] });
  }

  let doctorIdsFilter = null;
  if (doctor_id) {
    doctorIdsFilter = [String(doctor_id)];
  } else if (specialty) {
    const { data: matchingDocs } = await db
      .from('staff_users')
      .select('id')
      .eq('hospital_id', hosp.id)
      .eq('role', 'doctor')
      .eq('is_active', true)
      .eq('specialty', String(specialty).trim());
    doctorIdsFilter = (matchingDocs || []).map(d => d.id);
    if (doctorIdsFilter.length === 0) {
      return res.json({ ok: true, slots: [] });
    }
  }

  let query = db
    .from('hospital_slots')
    .select('id, doctor_id, date, time, duration_min, status')
    .eq('hospital_id', hosp.id)
    .eq('status', 'free')
    .gte('date', reqDate || todayStr)
    .order('date')
    .order('time')
    .limit(100);

  if (reqDate) query = query.eq('date', reqDate);
  if (doctorIdsFilter) query = query.in('doctor_id', doctorIdsFilter);

  const { data: rawSlots, error: slotErr } = await query;
  if (slotErr) throw httpError(500, slotErr.message);

  const slots = (rawSlots || []).filter(s => !isSlotExpiredInTimezone(s.date, s.time, hosp.timezone));

  const docIds = [...new Set((slots || []).map(s => s.doctor_id).filter(Boolean))];
  const { data: doctors } = docIds.length
    ? await db.from('staff_users').select('id, full_name, specialty').in('id', docIds)
    : { data: [] };
  const docMap = Object.fromEntries((doctors || []).map(d => [d.id, d]));

  res.json({
    ok: true,
    slots: (slots || []).map(s => ({
      id: s.id,
      doctor_id: s.doctor_id,
      date: s.date,
      time: s.time,
      duration_min: s.duration_min,
      doctor: docMap[s.doctor_id] || null
    }))
  });
});
