// DEC-056: Hospital Patient & Case Management Controller
import crypto from 'crypto';
import multer from 'multer';
import { db } from '../config/db.js';
import { ah, httpError, audit, getHospitalLocalNow, isSlotExpiredInTimezone } from '../lib/helpers.js';
import { sanitizeHospitalCaseForRole, assertHospitalDoctorCaseAccess } from '../lib/scope.js';
import { buildHospitalClinicVisitPdf } from '../services/pdfReportService.js';
import { notify } from '../services/notificationService.js';
import {
  getQrCheckinRequestRepository,
  isLocalMockQrReceptionEnabled
} from '../repositories/qrCheckinRequestRepository.js';

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }
});

const ALLOWED_MIME = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

const CHECKIN_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateCheckinCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CHECKIN_CHARS[Math.floor(Math.random() * CHECKIN_CHARS.length)];
  }
  return code;
}

async function getNextHospitalCaseNumber(hospitalId) {
  const { data: cases } = await db
    .from('hospital_cases')
    .select('case_number')
    .eq('hospital_id', hospitalId)
    .order('created_at', { ascending: false })
    .limit(1);

  let nextNum = 1;
  if (cases && cases.length && cases[0].case_number) {
    const parsed = parseInt(cases[0].case_number.replace(/\D/g, ''), 10);
    if (!isNaN(parsed)) nextNum = parsed + 1;
  }
  return `C-${String(nextNum).padStart(4, '0')}`;
}

/**
 * GET /api/v1/hospital/patients
 * List or search hospital patients
 */
export const listHospitalPatients = ah(async (req, res) => {
  const { q, mrn, phone } = req.query;

  let query = db
    .from('hospital_patients')
    .select('*')
    .eq('hospital_id', req.tenant.id)
    .order('created_at', { ascending: false });

  if (mrn) query = query.eq('mrn', String(mrn).trim());
  if (phone) query = query.like('phone', `%${String(phone).trim()}%`);
  if (q) query = query.ilike('full_name', `%${String(q).trim()}%`);

  const { data: patients, error } = await query.limit(50);
  if (error) throw httpError(500, error.message);

  res.json({ ok: true, patients });
});

/**
 * POST /api/v1/hospital/patients
 * Creates a new hospital patient record
 */
export const createHospitalPatient = ah(async (req, res) => {
  const { mrn, full_name, phone, dob, gender, address, medical_history } = req.body;

  if (!full_name || !String(full_name).trim()) throw httpError(400, 'Full name is required');
  if (!mrn || !String(mrn).trim()) throw httpError(400, 'MRN is required');

  const payload = {
    hospital_id: req.tenant.id,
    mrn: String(mrn).trim().toUpperCase(),
    full_name: String(full_name).trim(),
    phone: phone ? String(phone).trim() : null,
    dob: dob || null,
    gender: ['MALE', 'FEMALE', 'OTHER'].includes(gender) ? gender : null,
    address: address ? String(address).trim() : null,
    medical_history: medical_history || null
  };

  const { data: patient, error } = await db
    .from('hospital_patients')
    .insert(payload)
    .select()
    .single();

  if (error) {
    if (error.code === '23505') throw httpError(409, `A patient with MRN ${mrn} already exists in this hospital`);
    throw httpError(500, error.message);
  }

  await audit(req, 'HOSPITAL_PATIENT_CREATED', {
    resourceType: 'hospital_patient',
    resourceId: patient.id,
    detail: { mrn: patient.mrn, name: patient.full_name },
    hospitalId: req.tenant.id
  });

  res.status(201).json({ ok: true, patient });
});

/**
 * GET /api/v1/hospital/cases
 * List hospital cases filtered by status, doctor, date
 */
export const listHospitalCases = ah(async (req, res) => {
  const { status, doctor_id, date, arrival_status } = req.query;

  let query = db
    .from('hospital_cases')
    .select(`
      id, case_number, checkin_code, queue_number, source, service_type,
      requested_specialty, status, arrival_status, arrived_at, in_clinic_at,
      assigned_doctor_id, appointment_date, appointment_time, created_at,
      hospital_patient_id, case_summary
    `)
    .eq('hospital_id', req.tenant.id)
    .order('created_at', { ascending: false });

  if (status) query = query.eq('status', status);
  if (date) query = query.eq('appointment_date', date);
  if (arrival_status) query = query.eq('arrival_status', arrival_status);

  // Hospital doctors can strictly view only their own assigned cases (ignore ?doctor_id override)
  if (req.staff.role === 'doctor') {
    query = query.eq('assigned_doctor_id', req.staff.id);
  } else if (doctor_id) {
    query = query.eq('assigned_doctor_id', doctor_id);
  }

  const { data: cases, error } = await query.limit(100);
  if (error) throw httpError(500, error.message);

  // Enrich with patient and doctor info
  const pIds = [...new Set((cases || []).map(c => c.hospital_patient_id).filter(Boolean))];
  const dIds = [...new Set((cases || []).map(c => c.assigned_doctor_id).filter(Boolean))];

  const { data: patients } = pIds.length
    ? await db.from('hospital_patients').select('id, full_name, mrn, phone').in('id', pIds)
    : { data: [] };
  const { data: doctors } = dIds.length
    ? await db.from('staff_users').select('id, full_name, specialty').in('id', dIds)
    : { data: [] };

  const pMap = Object.fromEntries((patients || []).map(p => [p.id, p]));
  const dMap = Object.fromEntries((doctors || []).map(d => [d.id, d]));

  let sanitized = (cases || []).map(c => {
    const raw = {
      ...c,
      patient: pMap[c.hospital_patient_id] || null,
      doctor: dMap[c.assigned_doctor_id] || null
    };
    return sanitizeHospitalCaseForRole(raw, req.staff.role);
  });

  if (isLocalMockQrReceptionEnabled()) {
    const mockCases = await getQrCheckinRequestRepository().listAllForHospital(req.tenant.id);
    const filteredMock = mockCases.filter((mc) => {
      if (status && mc.status !== status) return false;
      if (arrival_status && mc.arrival_status !== arrival_status) return false;
      if (date && mc.appointment_date !== date) return false;
      if (req.staff.role === 'doctor') {
        if (!mc.assigned_doctor_id || String(mc.assigned_doctor_id) !== String(req.staff.id)) return false;
      } else if (doctor_id && mc.assigned_doctor_id !== doctor_id) {
        return false;
      }
      return true;
    }).map(mc => sanitizeHospitalCaseForRole(mc, req.staff.role));
    sanitized = [...filteredMock, ...sanitized];
  }

  res.json({ ok: true, cases: sanitized });
});

/**
 * POST /api/v1/hospital/cases
 * Creates a walk-in hospital case
 */
export const createHospitalCase = ah(async (req, res) => {
  const {
    hospital_patient_id,
    assigned_doctor_id,
    requested_specialty,
    service_type,
    case_summary,
    patient_question,
    appointment_date,
    appointment_time
  } = req.body;

  if (!hospital_patient_id) throw httpError(400, 'hospital_patient_id is required');
  if (!case_summary || !String(case_summary).trim()) throw httpError(400, 'case_summary is required');

  const { data: patient, error: pErr } = await db
    .from('hospital_patients')
    .select('id, full_name')
    .eq('id', hospital_patient_id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (pErr || !patient) throw httpError(404, 'Hospital patient not found');

  const caseNumber = await getNextHospitalCaseNumber(req.tenant.id);
  const checkinCode = generateCheckinCode();

  const casePayload = {
    hospital_id: req.tenant.id,
    hospital_patient_id,
    case_number: caseNumber,
    checkin_code: checkinCode,
    source: 'hospital',
    service_type: service_type || 'in_person',
    requested_specialty: requested_specialty || null,
    assigned_doctor_id: assigned_doctor_id || null,
    case_summary: String(case_summary).trim(),
    patient_question: patient_question ? String(patient_question).trim() : null,
    status: 'new',
    arrival_status: 'scheduled',
    appointment_date: appointment_date || new Date().toISOString().split('T')[0],
    appointment_time: appointment_time || null,
    visit_type: 'visit'
  };

  const { data: created, error } = await db
    .from('hospital_cases')
    .insert(casePayload)
    .select()
    .single();

  if (error) throw httpError(500, error.message);

  // Timeline entry
  await db.from('hospital_case_timeline').insert({
    hospital_id: req.tenant.id,
    hospital_case_id: created.id,
    from_status: null,
    to_status: 'new',
    arrival_status: 'scheduled',
    actor_id: req.staff.id,
    actor_role: req.staff.role,
    note: 'Case initiated at hospital clinic'
  });

  await audit(req, 'HOSPITAL_CASE_CREATED', {
    resourceType: 'hospital_case',
    resourceId: created.id,
    detail: { case_number: caseNumber, checkin_code: checkinCode },
    hospitalId: req.tenant.id
  });

  res.status(201).json({ ok: true, case: created });
});

/**
 * GET /api/v1/hospital/cases/:id
 * Full case chart view, enriched with clinical sub-modules
 */
export const getHospitalCaseDetail = ah(async (req, res) => {
  const { id } = req.params;

  if (isLocalMockQrReceptionEnabled() && String(id).startsWith('qr-req-')) {
    const mockCase = await getQrCheckinRequestRepository().findByIdAndHospital(req.tenant.id, id);
    if (!mockCase) throw httpError(404, 'Case not found');
    assertHospitalDoctorCaseAccess(mockCase, req.staff);
    const sanitized = sanitizeHospitalCaseForRole(mockCase, req.staff.role);
    return res.json({ ok: true, mock_mode: true, case: sanitized });
  }

  const { data: c, error } = await db
    .from('hospital_cases')
    .select('*')
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (error || !c) throw httpError(404, 'Case not found');
  assertHospitalDoctorCaseAccess(c, req.staff);

  // Related data
  const [patientRes, doctorRes, timelineRes, docsRes, labRes, medsRes] = await Promise.all([
    db.from('hospital_patients').select('*').eq('id', c.hospital_patient_id).maybeSingle(),
    c.assigned_doctor_id ? db.from('staff_users').select('id, full_name, specialty').eq('id', c.assigned_doctor_id).maybeSingle() : { data: null },
    db.from('hospital_case_timeline').select('*').eq('hospital_case_id', c.id).order('created_at', { ascending: false }),
    db.from('hospital_documents').select('*').eq('hospital_case_id', c.id).eq('is_deleted', false).order('created_at', { ascending: false }),
    db.from('hospital_lab_tests').select('*').eq('hospital_case_id', c.id).order('created_at', { ascending: false }),
    db.from('hospital_medications').select('*').eq('hospital_case_id', c.id).order('created_at', { ascending: false })
  ]);

  const raw = {
    ...c,
    patient: patientRes.data || null,
    doctor: doctorRes.data || null,
    timeline: timelineRes.data || [],
    documents: docsRes.data || [],
    lab_tests: labRes.data || [],
    medications: medsRes.data || []
  };

  const sanitized = sanitizeHospitalCaseForRole(raw, req.staff.role);
  res.json({ ok: true, case: sanitized });
});

/**
 * POST /api/v1/hospital/cases/:id/opinion
 * Doctor records consultation findings, diagnosis, and prescription completion
 */
export const saveDoctorOpinion = ah(async (req, res) => {
  const { id } = req.params;
  const { doctor_opinion, case_summary, follow_up, completed } = req.body;

  if (isLocalMockQrReceptionEnabled() && String(id).startsWith('qr-req-')) {
    const existingMock = await getQrCheckinRequestRepository().findByIdAndHospital(req.tenant.id, id);
    if (!existingMock) throw httpError(404, 'Case not found');
    assertHospitalDoctorCaseAccess(existingMock, req.staff);
    const isComplete = Boolean(completed || req.body.status === 'completed');
    const updatedMock = await getQrCheckinRequestRepository().saveDoctorOpinion({
      hospitalId: req.tenant.id,
      caseId: id,
      doctorOpinion: doctor_opinion !== undefined ? doctor_opinion : undefined,
      completed: isComplete
    });
    if (!updatedMock) throw httpError(404, 'Case not found');
    return res.json({ ok: true, mock_mode: true, case: updatedMock });
  }

  const { data: c, error: findErr } = await db
    .from('hospital_cases')
    .select('*')
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (findErr || !c) throw httpError(404, 'Case not found');
  assertHospitalDoctorCaseAccess(c, req.staff);

  const updates = {};
  if (doctor_opinion !== undefined) updates.doctor_opinion = doctor_opinion;
  if (case_summary !== undefined) updates.case_summary = case_summary;
  if (follow_up !== undefined) updates.follow_up = follow_up;

  // Check if case can be marked completed
  const isComplete = Boolean(completed || req.body.status === 'completed');
  if (isComplete) {
    const { data: pendingLabs } = await db
      .from('hospital_lab_tests')
      .select('id')
      .eq('hospital_case_id', id)
      .in('status', ['requested', 'collected', 'in_progress']);

    const { data: pendingMeds } = await db
      .from('hospital_medications')
      .select('id')
      .eq('hospital_case_id', id)
      .eq('dispense_status', 'prescribed');

    if (pendingLabs && pendingLabs.length) {
      updates.status = 'pending_lab';
    } else if (pendingMeds && pendingMeds.length) {
      updates.status = 'pending_pharmacy';
    } else {
      updates.status = 'completed';
      updates.arrival_status = 'done';
    }
  } else if (c.status === 'new') {
    updates.status = 'in_consultation';
  }

  const { data: updated, error } = await db
    .from('hospital_cases')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) throw httpError(500, error.message);

  await db.from('hospital_case_timeline').insert({
    hospital_id: req.tenant.id,
    hospital_case_id: id,
    from_status: c.status,
    to_status: updated.status,
    actor_id: req.staff.id,
    actor_role: req.staff.role,
    note: completed ? 'Doctor completed consultation and recorded clinical opinion.' : 'Doctor updated clinical consultation notes.'
  });

  await audit(req, 'HOSPITAL_CASE_STATUS', {
    resourceType: 'hospital_case',
    resourceId: id,
    detail: { from: c.status, to: updated.status },
    hospitalId: req.tenant.id
  });

  res.json({ ok: true, case: updated });
});

/**
 * POST /api/v1/hospital/cases/:id/documents
 * Uploads a document to private hospital storage
 */
export const uploadHospitalDocument = ah(async (req, res) => {
  const { id } = req.params;
  const { category } = req.body;

  if (!req.file) throw httpError(400, 'No file received');

  const { data: c, error: findErr } = await db
    .from('hospital_cases')
    .select('id, hospital_id, assigned_doctor_id')
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (findErr || !c) throw httpError(404, 'Case not found');
  assertHospitalDoctorCaseAccess(c, req.staff);

  const ext = (req.file.originalname.split('.').pop() || '').toLowerCase();
  const mimeType = ALLOWED_MIME[ext];
  if (!mimeType) throw httpError(400, 'File type not supported. Allowed: PDF, JPG, PNG, DOCX.');

  const storagePath = `hospitals/${req.tenant.id}/${c.id}/${crypto.randomUUID()}.${ext}`;
  const { error: upErr } = await db.storage
    .from('case-documents')
    .upload(storagePath, req.file.buffer, { contentType: mimeType });

  if (upErr) throw httpError(500, `Storage upload failed: ${upErr.message}`);

  const { data: doc, error } = await db
    .from('hospital_documents')
    .insert({
      hospital_id: req.tenant.id,
      hospital_case_id: c.id,
      uploader_id: req.staff.id,
      uploader_role: req.staff.role,
      category: category || 'clinical_note',
      file_name: req.file.originalname,
      file_type: mimeType,
      file_size: req.file.size,
      storage_path: storagePath
    })
    .select()
    .single();

  if (error) throw httpError(500, error.message);

  res.status(201).json({ ok: true, document: doc });
});

/**
 * GET /api/v1/hospital/cases/:id/report/pdf
 * Generates and downloads the official clinic visit summary PDF
 */
export const downloadClinicVisitPdf = ah(async (req, res) => {
  const c = req.hospitalCase;

  let patientData = c.patient || {};
  let doctorData = c.doctor || {};
  let labTests = c.lab_tests || [];
  let medications = c.medications || [];

  if (!c.is_qr_mock) {
    const [patRes, docRes, labRes, medRes] = await Promise.all([
      db.from('hospital_patients').select('*').eq('id', c.hospital_patient_id).maybeSingle(),
      c.assigned_doctor_id ? db.from('staff_users').select('*').eq('id', c.assigned_doctor_id).maybeSingle() : { data: null },
      db.from('hospital_lab_tests').select('*').eq('hospital_case_id', c.id).order('created_at'),
      db.from('hospital_medications').select('*').eq('hospital_case_id', c.id).order('created_at')
    ]);
    patientData = patRes.data || {};
    doctorData = docRes.data || {};
    labTests = labRes.data || [];
    medications = medRes.data || [];
  }

  const isMobile = ['ios', 'android'].includes(req.clientInfo?.platform || req.headers['x-client-platform']);
  const inline = req.query.inline === 'true' || isMobile;
  const disposition = inline ? 'inline' : 'attachment';

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="Clinic_Visit_${c.case_number || 'case'}.pdf"`);
  res.setHeader('Accept-Ranges', 'bytes');

  buildHospitalClinicVisitPdf({
    hospitalCaseData: c,
    hospitalData: req.tenant,
    patientData,
    doctorData,
    labTests,
    medications,
    streamRes: res
  });
});

/**
 * PATCH /api/v1/hospital/cases/:id/assign
 * Allows Reception or Hospital Admin to assign an active hospital doctor to an unassigned walk-in case.
 */
export const assignHospitalCaseDoctor = ah(async (req, res) => {
  const { id } = req.params;
  const { doctor_id } = req.body;

  let assignedDoctor = null;
  if (doctor_id) {
    const { data: doc, error: docErr } = await db
      .from('staff_users')
      .select('id, full_name, specialty, role, is_active, hospital_id')
      .eq('id', doctor_id)
      .eq('hospital_id', req.tenant.id)
      .eq('role', 'doctor')
      .eq('is_active', true)
      .maybeSingle();
    if (docErr || !doc) throw httpError(400, 'Selected doctor is invalid or inactive for this hospital.');
    assignedDoctor = doc;
  }

  if (isLocalMockQrReceptionEnabled() && String(id).startsWith('qr-req-')) {
    const updatedMock = await getQrCheckinRequestRepository().assignDoctor({
      hospitalId: req.tenant.id,
      caseId: id,
      doctor: assignedDoctor
    });
    if (!updatedMock) throw httpError(404, 'Case not found');
    return res.json({ ok: true, mock_mode: true, case: updatedMock, doctor: assignedDoctor });
  }

  const { data: c, error: findErr } = await db
    .from('hospital_cases')
    .select('id, hospital_id, status, arrival_status, assigned_doctor_id')
    .eq('id', id)
    .eq('hospital_id', req.tenant.id)
    .maybeSingle();

  if (findErr || !c) throw httpError(404, 'Case not found');

  const { data: updated, error: updErr } = await db
    .from('hospital_cases')
    .update({ assigned_doctor_id: assignedDoctor ? assignedDoctor.id : null })
    .eq('id', c.id)
    .eq('hospital_id', req.tenant.id)
    .select()
    .single();

  if (updErr) throw httpError(500, updErr.message);

  await db.from('hospital_case_timeline').insert({
    hospital_id: req.tenant.id,
    hospital_case_id: c.id,
    from_status: c.status,
    to_status: c.status,
    arrival_status: c.arrival_status,
    actor_id: req.staff.id,
    actor_role: req.staff.role,
    note: assignedDoctor
      ? `Assigned doctor: ${assignedDoctor.full_name}`
      : 'Unassigned doctor (returned to reception queue)'
  });

  await audit(req, 'HOSPITAL_CASE_ASSIGNED', {
    resourceType: 'hospital_case',
    resourceId: c.id,
    detail: { doctor_id: assignedDoctor ? assignedDoctor.id : null },
    hospitalId: req.tenant.id
  });

  res.json({ ok: true, case: updated, doctor: assignedDoctor });
});

/**
 * POST /api/v1/walkin-bookings
 * Patient-initiated Walk-in Consultation booking routed to hospital_cases (reuses Hospital Architecture).
 */
export const createPatientWalkinBooking = ah(async (req, res) => {
  const {
    hospital_id,
    requested_specialty,
    assigned_doctor_id,
    slot_id,
    appointment_date,
    appointment_time,
    preferred_window,
    symptoms,
    reason
  } = req.body || {};

  if (!hospital_id) throw httpError(400, 'Please select a hospital.');
  if (!reason || !String(reason).trim()) throw httpError(400, 'Please describe your symptoms or reason for consultation.');

  const { data: hosp, error: hospErr } = await db
    .from('hospitals')
    .select('id, name, name_ar, short_name, city, address, timezone, is_active')
    .eq('id', hospital_id)
    .eq('is_active', true)
    .maybeSingle();

  if (hospErr) throw httpError(500, hospErr.message);
  if (!hosp) throw httpError(404, 'Selected hospital was not found or is inactive.');

  const { date: hospTodayStr } = getHospitalLocalNow(hosp.timezone);

  const { data: patient, error: patErr } = await db
    .from('patients')
    .select('id, full_name, phone, dob, gender')
    .eq('id', req.session.sub)
    .single();

  if (patErr || !patient) throw httpError(404, 'Patient profile not found.');

  let targetDoctor = null;
  if (assigned_doctor_id) {
    const { data: doc, error: docErr } = await db
      .from('staff_users')
      .select('id, full_name, specialty, hospital_id, role, is_active')
      .eq('id', assigned_doctor_id)
      .eq('hospital_id', hosp.id)
      .eq('role', 'doctor')
      .eq('is_active', true)
      .maybeSingle();
    if (docErr || !doc) throw httpError(400, 'Selected doctor is not available at this hospital.');
    targetDoctor = doc;
  }

  let bookedSlot = null;
  let apptDate = appointment_date ? String(appointment_date).trim() : hospTodayStr;
  let apptTime = appointment_time ? String(appointment_time).trim() : null;

  if (slot_id) {
    // Atomically claim the free slot (future/today only) to prevent double booking
    const nowIso = new Date().toISOString();
    let slotQuery = db
      .from('hospital_slots')
      .update({ status: 'booked', booked_at: nowIso })
      .eq('id', slot_id)
      .eq('hospital_id', hosp.id)
      .eq('status', 'free')
      .gte('date', hospTodayStr);

    if (targetDoctor) {
      slotQuery = slotQuery.eq('doctor_id', targetDoctor.id);
    }

    const { data: claimedSlots, error: slotErr } = await slotQuery.select('*');
    if (slotErr) throw httpError(500, slotErr.message);
    if (!claimedSlots || claimedSlots.length === 0) {
      throw httpError(409, 'This appointment slot is no longer available. Please pick another slot.', 'SLOT_UNAVAILABLE');
    }

    bookedSlot = claimedSlots[0];
    if (isSlotExpiredInTimezone(bookedSlot.date, bookedSlot.time, hosp.timezone)) {
      await db.from('hospital_slots').update({ status: 'free', booked_at: null }).eq('id', bookedSlot.id);
      throw httpError(409, 'This appointment slot has already passed. Please pick an upcoming slot.', 'SLOT_EXPIRED');
    }
    apptDate = bookedSlot.date;
    apptTime = bookedSlot.time;

    if (!targetDoctor && bookedSlot.doctor_id) {
      const { data: slotDoc } = await db
        .from('staff_users')
        .select('id, full_name, specialty')
        .eq('id', bookedSlot.doctor_id)
        .eq('hospital_id', hosp.id)
        .eq('is_active', true)
        .maybeSingle();
      if (slotDoc) targetDoctor = slotDoc;
    }
  } else if (!apptTime) {
    throw httpError(400, 'Please select an appointment slot or a preferred date and time.');
  }

  // Resolve or create hospital_patients record (matching by patient_id or (hospital_id, phone))
  let hospitalPatientId = null;
  try {
    const { data: existingByPid } = await db
      .from('hospital_patients')
      .select('id, mrn, patient_id')
      .eq('hospital_id', hosp.id)
      .eq('patient_id', patient.id)
      .maybeSingle();

    let existingHospPat = existingByPid;
    if (!existingHospPat && patient.phone) {
      const { data: existingByPhone } = await db
        .from('hospital_patients')
        .select('id, mrn, patient_id')
        .eq('hospital_id', hosp.id)
        .eq('phone', patient.phone)
        .maybeSingle();
      existingHospPat = existingByPhone;
    }

    if (existingHospPat) {
      hospitalPatientId = existingHospPat.id;
      if (!existingHospPat.patient_id) {
        await db.from('hospital_patients').update({ patient_id: patient.id }).eq('id', existingHospPat.id);
      }
    } else {
      const cleanDigits = String(patient.phone || '').replace(/\D/g, '').slice(-6) || '000000';
      const mrn = `MRN-${cleanDigits}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
      const { data: createdPat, error: patInsErr } = await db
        .from('hospital_patients')
        .insert({
          hospital_id: hosp.id,
          patient_id: patient.id,
          mrn,
          full_name: patient.full_name,
          phone: patient.phone,
          dob: patient.dob || null,
          gender: ['MALE', 'FEMALE', 'OTHER'].includes(patient.gender) ? patient.gender : null
        })
        .select('id')
        .single();
      if (patInsErr) throw httpError(500, patInsErr.message);
      hospitalPatientId = createdPat.id;
    }

    const caseNumber = await getNextHospitalCaseNumber(hosp.id);
    const checkinCode = generateCheckinCode();
    const cleanSpecialty = requested_specialty ? String(requested_specialty).trim() : (targetDoctor?.specialty || null);

    const cleanSymptoms = symptoms ? String(symptoms).trim() : null;
    const { data: createdCase, error: caseErr } = await db
      .from('hospital_cases')
      .insert({
        hospital_id: hosp.id,
        hospital_patient_id: hospitalPatientId,
        case_number: caseNumber,
        checkin_code: checkinCode,
        source: 'alo_doctor',
        service_type: 'in_person',
        visit_type: 'visit',
        requested_specialty: cleanSpecialty,
        assigned_doctor_id: targetDoctor ? targetDoctor.id : null,
        case_summary: String(reason).trim(),
        patient_question: cleanSymptoms,
        status: 'new',
        arrival_status: 'scheduled',
        appointment_date: apptDate,
        appointment_time: apptTime,
        general_consent: true
      })
      .select()
      .single();

    if (caseErr) throw httpError(500, caseErr.message);

    if (bookedSlot) {
      await db
        .from('hospital_slots')
        .update({ hospital_case_id: createdCase.id })
        .eq('id', bookedSlot.id);
    } else {
      const win = ['morning', 'evening', 'any'].includes(preferred_window) ? preferred_window : 'any';
      const firstName = String(patient.full_name || 'Patient').trim().split(/\s+/)[0];
      await db.from('hospital_appointment_requests').insert({
        hospital_id: hosp.id,
        hospital_case_id: createdCase.id,
        patient_first_name: firstName,
        specialty: cleanSpecialty,
        doctor_id: targetDoctor ? targetDoctor.id : null,
        preferred_dates: apptDate ? [apptDate] : [],
        preferred_window: win,
        note: `Patient walk-in request. Preferred time: ${apptDate} ${apptTime || ''}`.trim(),
        status: 'pending'
      });
    }

    await db.from('hospital_case_timeline').insert({
      hospital_id: hosp.id,
      hospital_case_id: createdCase.id,
      from_status: null,
      to_status: 'new',
      arrival_status: 'scheduled',
      actor_id: patient.id,
      actor_role: 'patient',
      note: bookedSlot
        ? `Walk-in consultation booked for ${apptDate} at ${apptTime}. Check-in code: ${checkinCode}`
        : `Walk-in consultation requested for ${apptDate} (${apptTime}). Pending hospital confirmation. Check-in code: ${checkinCode}`
    });

    await audit(req, 'PATIENT_WALKIN_BOOKED', {
      resourceType: 'hospital_case',
      resourceId: createdCase.id,
      detail: {
        case_number: caseNumber,
        checkin_code: checkinCode,
        hospital_id: hosp.id,
        assigned_doctor_id: targetDoctor ? targetDoctor.id : null,
        slot_id: bookedSlot ? bookedSlot.id : null
      },
      hospitalId: hosp.id
    });

    await notify({
      event: 'WALKIN_BOOKED',
      recipientType: 'patient',
      recipientId: patient.id,
      title: bookedSlot ? 'Walk-in Consultation Booked' : 'Walk-in Request Submitted',
      body: bookedSlot
        ? `${hosp.name}: your walk-in consultation (${createdCase.case_number}) is booked for ${apptDate} at ${apptTime}. Check-in code: ${checkinCode}.`
        : `${hosp.name}: your walk-in consultation request (${createdCase.case_number}) for ${apptDate} (${apptTime}) is pending hospital confirmation. Check-in code: ${checkinCode}.`,
      channels: ['in-app']
    });

    res.status(201).json({
      ok: true,
      booking: {
        id: createdCase.id,
        case_number: createdCase.case_number,
        checkin_code: createdCase.checkin_code,
        consultation_mode: 'WALK_IN',
        service_type: createdCase.service_type,
        status: createdCase.status,
        arrival_status: createdCase.arrival_status,
        appointment_date: createdCase.appointment_date,
        appointment_time: createdCase.appointment_time,
        requested_specialty: createdCase.requested_specialty,
        slot_booked: Boolean(bookedSlot),
        requires_confirmation: !bookedSlot,
        hospital: { id: hosp.id, name: hosp.name, name_ar: hosp.name_ar, city: hosp.city, address: hosp.address },
        doctor: targetDoctor ? { id: targetDoctor.id, full_name: targetDoctor.full_name, specialty: targetDoctor.specialty } : null
      }
    });
  } catch (err) {
    if (bookedSlot) {
      await db.from('hospital_slots').update({ status: 'free', booked_at: null, hospital_case_id: null }).eq('id', bookedSlot.id);
    }
    throw err;
  }
});

/**
 * GET /api/v1/walkin-bookings
 * Lists the authenticated patient's walk-in hospital consultations (from hospital_cases).
 */
export const listPatientWalkinBookings = ah(async (req, res) => {
  const { data: patient } = await db
    .from('patients')
    .select('id, phone')
    .eq('id', req.session.sub)
    .maybeSingle();

  if (!patient) return res.json({ ok: true, bookings: [] });

  let patQuery = db.from('hospital_patients').select('id, hospital_id');
  if (patient.phone) {
    patQuery = patQuery.or(`patient_id.eq.${patient.id},phone.eq.${patient.phone}`);
  } else {
    patQuery = patQuery.eq('patient_id', patient.id);
  }

  const { data: hospPatients, error: hpErr } = await patQuery;
  if (hpErr) throw httpError(500, hpErr.message);

  const hpIds = [...new Set((hospPatients || []).map(hp => hp.id))];
  if (!hpIds.length) return res.json({ ok: true, bookings: [] });

  const { data: cases, error: caseErr } = await db
    .from('hospital_cases')
    .select('id, hospital_id, case_number, checkin_code, queue_number, source, service_type, visit_type, requested_specialty, assigned_doctor_id, status, arrival_status, appointment_date, appointment_time, case_summary, patient_question, doctor_opinion, follow_up, created_at')
    .in('hospital_patient_id', hpIds)
    .eq('service_type', 'in_person')
    .order('created_at', { ascending: false })
    .limit(50);

  if (caseErr) throw httpError(500, caseErr.message);
  const rows = cases || [];
  if (!rows.length) return res.json({ ok: true, bookings: [] });

  const hospIds = [...new Set(rows.map(r => r.hospital_id).filter(Boolean))];
  const docIds = [...new Set(rows.map(r => r.assigned_doctor_id).filter(Boolean))];
  const caseIds = rows.map(r => r.id);

  const [{ data: hospitals }, { data: doctors }, { data: apptReqs }] = await Promise.all([
    hospIds.length ? db.from('hospitals').select('id, name, name_ar, city, address').in('id', hospIds) : Promise.resolve({ data: [] }),
    docIds.length ? db.from('staff_users').select('id, full_name, specialty').in('id', docIds) : Promise.resolve({ data: [] }),
    db.from('hospital_appointment_requests').select('hospital_case_id, status, confirmed_date, confirmed_time, proposed_date, proposed_time, decline_reason').in('hospital_case_id', caseIds)
  ]);

  const hospMap = Object.fromEntries((hospitals || []).map(h => [h.id, h]));
  const docMap = Object.fromEntries((doctors || []).map(d => [d.id, d]));
  const reqMap = Object.fromEntries((apptReqs || []).map(r => [r.hospital_case_id, r]));

  res.json({
    ok: true,
    bookings: rows.map(r => {
      const isCompleted = r.status === 'completed' || r.arrival_status === 'done';
      return {
        ...r,
        doctor_opinion: isCompleted ? r.doctor_opinion : null,
        follow_up: isCompleted ? r.follow_up : null,
        consultation_mode: 'WALK_IN',
        hospital: hospMap[r.hospital_id] || null,
        doctor: docMap[r.assigned_doctor_id] || null,
        appointment_request: reqMap[r.id] || null
      };
    })
  });
});
