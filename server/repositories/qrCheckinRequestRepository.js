// Isolated Local Mock QR Check-In Request Repository (Zero Supabase, Zero SMS/WhatsApp)
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isLocalMockQrEnabled } from './hospitalQrRepository.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REQUESTS_FILE = path.join(__dirname, '..', '.data', 'qr-checkin-requests-mock.json');

export const DUPLICATE_PENDING_WINDOW_MS = 2 * 60 * 60_000; // 2-hour duplicate guard
const CHECKIN_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function createHttpError(status, message, code, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function hashTokenReference(qrToken) {
  return crypto.createHash('sha256').update(String(qrToken || '')).digest('hex').slice(0, 16);
}

export function maskPhoneNumber(e164Phone) {
  const s = String(e164Phone || '');
  if (s.length <= 7) return s;
  return `${s.slice(0, 5)}****${s.slice(-3)}`;
}

function generateUniqueCheckinCode(existingCodes) {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += CHECKIN_CHARS[bytes[i] % CHECKIN_CHARS.length];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export function isLocalMockQrReceptionEnabled(env = process.env) {
  return isLocalMockQrEnabled(env);
}

export function createMockQrCheckinRequestRepository(options = {}) {
  const filePath = options.filePath || process.env.QR_CHECKIN_REQUESTS_MOCK_FILE_PATH || DEFAULT_REQUESTS_FILE;
  const duplicateWindowMs = options.duplicateWindowMs ?? DUPLICATE_PENDING_WINDOW_MS;
  const nowFn = options.nowFn || (() => Date.now());

  function readStore() {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(filePath)) {
      const initial = { version: 2, mock_only: true, seq: 0, requests: [] };
      fs.writeFileSync(filePath, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.requests)) {
        return { version: 2, mock_only: true, seq: Number(parsed.seq) || parsed.requests.length, requests: parsed.requests };
      }
    } catch {
      // Corrupt mock store recovers cleanly
    }
    const reset = { version: 2, mock_only: true, seq: 0, requests: [] };
    fs.writeFileSync(filePath, JSON.stringify(reset, null, 2), 'utf8');
    return reset;
  }

  function saveStore(store) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ ...store, version: 2, mock_only: true }, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  function formatReceptionQueueRow(r) {
    return {
      id: r.id,
      hospital_id: r.hospital_id,
      case_number: r.case_number,
      checkin_code: r.checkin_code,
      queue_number: r.queue_number || null,
      status: r.status || 'new',
      arrival_status: r.arrival_status || 'scheduled',
      arrived_at: r.arrived_at || null,
      in_clinic_at: r.in_clinic_at || null,
      appointment_date: r.appointment_date,
      appointment_time: r.appointment_time || null,
      submitted_at: r.submitted_at,
      hospital_patient_id: r.patient_id,
      assigned_doctor_id: r.preferred_doctor?.id || null,
      requested_specialty: r.requested_specialty,
      service_type: r.service_type || 'in_person',
      reason_for_visit: r.reason_for_visit,
      case_summary: r.case_summary || r.reason_for_visit,
      doctor_opinion: r.doctor_opinion || null,
      source: r.source || 'qr_mock',
      is_qr_mock: true,
      hospital_name: r.hospital_name || null,
      hospital_city: r.hospital_city || null,
      patient: {
        id: r.patient_id,
        full_name: r.patient?.full_name || '',
        phone: r.phone || null,
        dob: r.patient?.dob || null,
        gender: r.patient?.gender || null,
        mrn: r.patient?.mrn || null
      },
      doctor: r.preferred_doctor
        ? {
            id: r.preferred_doctor.id,
            full_name: r.preferred_doctor.name,
            name_ar: r.preferred_doctor.name_ar || null,
            specialty: r.preferred_doctor.specialty || r.requested_specialty
          }
        : null,
      lab_tests: Array.isArray(r.lab_tests) ? r.lab_tests : [],
      medications: Array.isArray(r.medications) ? r.medications : [],
      timeline: Array.isArray(r.timeline) ? r.timeline : []
    };
  }

  return {
    isMock: true,
    filePath,

    async findRecentActive({ hospitalId, phone }) {
      const now = nowFn();
      const store = readStore();
      return store.requests.find((r) => {
        if (r.hospital_id !== hospitalId) return false;
        const rPhone = r.phone || r.verified_phone;
        if (rPhone !== phone) return false;
        const arrStatus = r.arrival_status || (r.status === 'pending' ? 'scheduled' : r.status);
        if (!['scheduled', 'arrived', 'in_clinic'].includes(arrStatus)) return false;
        const ts = Date.parse(r.submitted_at);
        return Number.isFinite(ts) && (now - ts) < duplicateWindowMs;
      }) || null;
    },

    async createScheduledRequest({
      hospital,
      qrToken,
      phone,
      patient,
      requestedSpecialty,
      preferredDoctor,
      reasonForVisit
    }) {
      const now = nowFn();
      const store = readStore();

      const dup = store.requests.find((r) => {
        if (r.hospital_id !== hospital.id) return false;
        const rPhone = r.phone || r.verified_phone;
        if (rPhone !== phone) return false;
        const arrStatus = r.arrival_status || (r.status === 'pending' ? 'scheduled' : r.status);
        if (!['scheduled', 'arrived', 'in_clinic'].includes(arrStatus)) return false;
        const ts = Date.parse(r.submitted_at);
        return Number.isFinite(ts) && (now - ts) < duplicateWindowMs;
      });

      if (dup) {
        throw createHttpError(
          409,
          `A check-in request (${dup.reference_number}) is already scheduled for this mobile number at this clinic.`,
          'DUPLICATE_PENDING_REQUEST',
          { existing_reference: dup.reference_number, checkin_code: dup.checkin_code }
        );
      }

      const nextSeq = (Number(store.seq) || 0) + 1;
      store.seq = nextSeq;
      const nowDate = new Date(now);
      const ymd = nowDate.toISOString().slice(0, 10).replace(/-/g, '');
      const todayIso = nowDate.toISOString().slice(0, 10);
      const timeHHMM = nowDate.toTimeString().slice(0, 5);
      const existingCodes = new Set(store.requests.map(r => r.checkin_code).filter(Boolean));
      const checkinCode = generateUniqueCheckinCode(existingCodes);
      const referenceNumber = `QRC-${ymd}-${String(nextSeq).padStart(4, '0')}`;
      const caseNumber = `QR-${String(nextSeq).padStart(4, '0')}`;
      const requestId = `qr-req-${crypto.randomUUID()}`;

      const record = {
        id: requestId,
        reference_number: referenceNumber,
        case_number: caseNumber,
        checkin_code: checkinCode,
        hospital_id: hospital.id,
        hospital_name: hospital.name,
        hospital_name_ar: hospital.name_ar || null,
        hospital_city: hospital.city || null,
        qr_token_ref: hashTokenReference(qrToken),
        source: 'qr_mock',
        is_qr_mock: true,
        service_type: 'in_person',
        phone,
        masked_phone: maskPhoneNumber(phone),
        patient_id: `qr-pat-${nextSeq}`,
        patient: {
          full_name: patient.full_name,
          dob: patient.dob || null,
          gender: patient.gender || null,
          mrn: null
        },
        requested_specialty: requestedSpecialty,
        preferred_doctor: preferredDoctor
          ? {
              id: preferredDoctor.id,
              name: preferredDoctor.name,
              name_ar: preferredDoctor.name_ar || null,
              specialty: preferredDoctor.specialty || requestedSpecialty
            }
          : null,
        reason_for_visit: reasonForVisit,
        case_summary: reasonForVisit,
        submitted_at: nowDate.toISOString(),
        appointment_date: todayIso,
        appointment_time: timeHHMM,
        arrival_status: 'scheduled',
        status: 'new',
        queue_number: null,
        arrived_at: null,
        in_clinic_at: null,
        doctor_opinion: null
      };

      store.requests.push(record);
      saveStore(store);

      return record;
    },

    async listForHospital(hospitalId, { todayStr = null } = {}) {
      const store = readStore();
      return store.requests
        .filter((r) => {
          if (r.hospital_id !== hospitalId) return false;
          if (!todayStr) return true;
          return r.appointment_date === todayStr || (r.arrived_at && r.arrived_at.startsWith(todayStr));
        })
        .map(formatReceptionQueueRow);
    },

    async listAllForHospital(hospitalId) {
      const store = readStore();
      return store.requests
        .filter(r => r.hospital_id === hospitalId)
        .slice()
        .reverse()
        .map(formatReceptionQueueRow);
    },

    async countCheckedInForDate(hospitalId, dateStr) {
      const store = readStore();
      return store.requests.filter(
        r => r.hospital_id === hospitalId && r.queue_number && r.arrived_at && r.arrived_at.startsWith(dateStr)
      ).length;
    },

    async findByCheckinCode(hospitalId, checkinCode) {
      const clean = String(checkinCode || '').trim().toUpperCase();
      if (!clean) return null;
      const store = readStore();
      const rec = store.requests.find(r => r.hospital_id === hospitalId && r.checkin_code === clean);
      return rec ? formatReceptionQueueRow(rec) : null;
    },

    async findByIdAndHospital(hospitalId, id) {
      const store = readStore();
      const rec = store.requests.find(r => r.hospital_id === hospitalId && r.id === id);
      return rec ? formatReceptionQueueRow(rec) : null;
    },

    async checkinByCodeOrId({ hospitalId, checkinCode, caseId, queueNumber, nowIso }) {
      const cleanCode = checkinCode ? String(checkinCode).trim().toUpperCase() : null;
      const store = readStore();
      const idx = store.requests.findIndex(r =>
        r.hospital_id === hospitalId && (cleanCode ? r.checkin_code === cleanCode : r.id === caseId)
      );
      if (idx === -1) return null;

      const rec = store.requests[idx];
      if (rec.queue_number && (rec.arrival_status === 'arrived' || rec.arrival_status === 'in_clinic')) {
        return {
          already_checked_in: true,
          queue_number: rec.queue_number,
          case_id: rec.id,
          case_number: rec.case_number,
          arrival_status: rec.arrival_status,
          arrived_at: rec.arrived_at
        };
      }

      rec.queue_number = queueNumber;
      rec.arrival_status = 'arrived';
      rec.arrived_at = nowIso;
      store.requests[idx] = rec;
      saveStore(store);

      return {
        already_checked_in: false,
        case_id: rec.id,
        case_number: rec.case_number,
        queue_number: rec.queue_number,
        arrival_status: rec.arrival_status,
        arrived_at: rec.arrived_at
      };
    },

    async updateArrivalStatus({ hospitalId, caseId, arrivalStatus, nowIso }) {
      const store = readStore();
      const idx = store.requests.findIndex(r => r.hospital_id === hospitalId && r.id === caseId);
      if (idx === -1) return null;

      const rec = store.requests[idx];
      rec.arrival_status = arrivalStatus;
      if (arrivalStatus === 'in_clinic' && !rec.in_clinic_at) rec.in_clinic_at = nowIso;
      if (arrivalStatus === 'done') rec.status = 'completed';
      store.requests[idx] = rec;
      saveStore(store);

      return formatReceptionQueueRow(rec);
    },

    async findByCheckinCodeGlobal(checkinCode) {
      const clean = String(checkinCode || '').trim().toUpperCase();
      if (!clean) return null;
      const store = readStore();
      const rec = store.requests.find(r => r.checkin_code === clean);
      return rec ? formatReceptionQueueRow(rec) : null;
    },

    async countAheadForMock({ hospitalId, queueNumber }) {
      if (!queueNumber) return 0;
      const store = readStore();
      return store.requests.filter(
        r => r.hospital_id === hospitalId && r.arrival_status === 'arrived' && r.queue_number && r.queue_number < queueNumber
      ).length;
    },

    async assignDoctor({ hospitalId, caseId, doctor }) {
      const store = readStore();
      const idx = store.requests.findIndex(r => r.hospital_id === hospitalId && r.id === caseId);
      if (idx === -1) return null;
      const rec = store.requests[idx];
      rec.preferred_doctor = doctor
        ? { id: doctor.id, name: doctor.full_name, name_ar: doctor.name_ar || null, specialty: doctor.specialty || rec.requested_specialty }
        : null;
      rec.timeline = Array.isArray(rec.timeline) ? rec.timeline : [];
      rec.timeline.push({
        id: `tl-${crypto.randomUUID()}`,
        created_at: new Date().toISOString(),
        to_status: rec.status || 'new',
        actor_role: 'reception',
        note: doctor ? `Assigned doctor: ${doctor.full_name}` : 'Unassigned doctor'
      });
      store.requests[idx] = rec;
      saveStore(store);
      return formatReceptionQueueRow(rec);
    },

    async addLabTests({ hospitalId, caseId, tests, actorId, actorRole }) {
      const store = readStore();
      const idx = store.requests.findIndex(r => r.hospital_id === hospitalId && r.id === caseId);
      if (idx === -1) return null;
      const rec = store.requests[idx];
      const nowIso = new Date().toISOString();
      const existing = Array.isArray(rec.lab_tests) ? rec.lab_tests : [];
      const created = tests.map((t) => ({
        id: `qr-lab-${crypto.randomUUID()}`,
        hospital_id: hospitalId,
        hospital_case_id: caseId,
        hospital_patient_id: rec.patient_id,
        test_catalogue_id: t.test_catalogue_id || null,
        test_name: t.test_name,
        specimen_type: t.specimen_type || 'Blood',
        specimen_id: t.specimen_id,
        priority: t.priority || 'routine',
        parameters: Array.isArray(t.parameters) ? t.parameters : [],
        status: 'requested',
        result_status: 'normal',
        results: null,
        has_abnormal: false,
        critical_result: false,
        notes: t.notes || null,
        requested_by: actorId || null,
        requested_at: nowIso,
        created_at: nowIso
      }));
      rec.lab_tests = [...existing, ...created];
      if (rec.status === 'in_consultation' || rec.status === 'new') rec.status = 'pending_lab';
      rec.timeline = Array.isArray(rec.timeline) ? rec.timeline : [];
      rec.timeline.push({
        id: `tl-${crypto.randomUUID()}`,
        created_at: nowIso,
        to_status: rec.status,
        actor_role: actorRole || 'doctor',
        note: `Lab test(s) ordered: ${created.map(t => `${t.test_name} (${t.specimen_id})`).join(', ')}`
      });
      store.requests[idx] = rec;
      saveStore(store);
      return created;
    },

    async listLabTestsForHospital(hospitalId) {
      const store = readStore();
      const out = [];
      for (const r of store.requests) {
        if (r.hospital_id !== hospitalId) continue;
        for (const t of r.lab_tests || []) out.push(t);
      }
      return out;
    },

    async updateLabTestStatus({ hospitalId, testId, status }) {
      const store = readStore();
      for (let i = 0; i < store.requests.length; i++) {
        const rec = store.requests[i];
        if (rec.hospital_id !== hospitalId) continue;
        const tests = Array.isArray(rec.lab_tests) ? rec.lab_tests : [];
        const tIdx = tests.findIndex(t => t.id === testId);
        if (tIdx !== -1) {
          tests[tIdx] = { ...tests[tIdx], status };
          rec.lab_tests = tests;
          store.requests[i] = rec;
          saveStore(store);
          return tests[tIdx];
        }
      }
      return null;
    },

    async submitLabResults({ hospitalId, testId, patch }) {
      const store = readStore();
      for (let i = 0; i < store.requests.length; i++) {
        const rec = store.requests[i];
        if (rec.hospital_id !== hospitalId) continue;
        const tests = Array.isArray(rec.lab_tests) ? rec.lab_tests : [];
        const tIdx = tests.findIndex(t => t.id === testId);
        if (tIdx !== -1) {
          const existing = tests[tIdx];
          const isAmend = existing.status === 'verified' || existing.status === 'resulted';
          const updated = {
            ...existing,
            ...patch,
            status: isAmend ? 'amended' : 'verified'
          };
          tests[tIdx] = updated;
          rec.lab_tests = tests;
          store.requests[i] = rec;
          saveStore(store);
          return updated;
        }
      }
      return null;
    },

    async prescribeMedications({ hospitalId, caseId, medications, actorId, actorRole }) {
      const store = readStore();
      const idx = store.requests.findIndex(r => r.hospital_id === hospitalId && r.id === caseId);
      if (idx === -1) return null;
      const rec = store.requests[idx];
      const nowIso = new Date().toISOString();
      const existing = Array.isArray(rec.medications) ? rec.medications : [];
      const created = medications.map((m) => ({
        id: `qr-med-${crypto.randomUUID()}`,
        hospital_id: hospitalId,
        hospital_case_id: caseId,
        drug_name: m.drug_name,
        dosage: m.dosage,
        frequency: m.frequency || 'Once daily',
        duration_days: m.duration_days || 7,
        instructions: m.instructions || null,
        dispense_status: 'prescribed',
        dispense_note: null,
        doctor_id: actorId || null,
        created_at: nowIso
      }));
      rec.medications = [...existing, ...created];
      if (rec.status === 'in_consultation' || rec.status === 'new') rec.status = 'pending_pharmacy';
      rec.timeline = Array.isArray(rec.timeline) ? rec.timeline : [];
      rec.timeline.push({
        id: `tl-${crypto.randomUUID()}`,
        created_at: nowIso,
        to_status: rec.status,
        actor_role: actorRole || 'doctor',
        note: `Prescription(s) issued: ${created.map(m => `${m.drug_name} ${m.dosage}`).join(', ')}`
      });
      store.requests[idx] = rec;
      saveStore(store);
      return created;
    },

    async listMedicationsForHospital(hospitalId, targetStatus = 'prescribed') {
      const store = readStore();
      const out = [];
      for (const r of store.requests) {
        if (r.hospital_id !== hospitalId) continue;
        for (const m of r.medications || []) {
          if (targetStatus && m.dispense_status !== targetStatus) continue;
          out.push({
            ...m,
            case_number: r.case_number,
            patient_name: r.patient?.full_name || null,
            patient_mrn: r.patient?.mrn || null
          });
        }
      }
      return out;
    },

    async dispenseMedication({ hospitalId, medId, dispense_status, dispense_note, actorId }) {
      const store = readStore();
      for (let i = 0; i < store.requests.length; i++) {
        const rec = store.requests[i];
        if (rec.hospital_id !== hospitalId) continue;
        const meds = Array.isArray(rec.medications) ? rec.medications : [];
        const mIdx = meds.findIndex(m => m.id === medId);
        if (mIdx !== -1) {
          meds[mIdx] = {
            ...meds[mIdx],
            dispense_status,
            dispense_note: dispense_note || null,
            dispensed_by: actorId || null,
            dispensed_at: new Date().toISOString()
          };
          rec.medications = meds;
          store.requests[i] = rec;
          saveStore(store);
          return meds[mIdx];
        }
      }
      return null;
    },

    async saveDoctorOpinion({ hospitalId, caseId, doctorOpinion, completed }) {
      const store = readStore();
      const idx = store.requests.findIndex(r => r.hospital_id === hospitalId && r.id === caseId);
      if (idx === -1) return null;

      const rec = store.requests[idx];
      if (doctorOpinion !== undefined) rec.doctor_opinion = doctorOpinion;
      if (completed) {
        const pendingLabs = (rec.lab_tests || []).some(t => ['requested', 'collected', 'in_progress'].includes(t.status));
        const pendingMeds = (rec.medications || []).some(m => m.dispense_status === 'prescribed');
        if (pendingLabs) {
          rec.status = 'pending_lab';
        } else if (pendingMeds) {
          rec.status = 'pending_pharmacy';
        } else {
          rec.status = 'completed';
          rec.arrival_status = 'done';
        }
      }
      store.requests[idx] = rec;
      saveStore(store);

      return formatReceptionQueueRow(rec);
    }
  };
}

function getHospitalLocalDateTimeParts(timeZone = 'Asia/Riyadh', dateObj = new Date()) {
  const tz = timeZone || 'Asia/Riyadh';
  try {
    const apptDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dateObj);
    const apptTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(dateObj);
    return { apptDate, apptTime };
  } catch {
    return {
      apptDate: dateObj.toISOString().slice(0, 10),
      apptTime: dateObj.toISOString().slice(11, 16)
    };
  }
}

/**
 * Production Supabase-backed QR Check-In Submission Repository.
 * Calls atomic submit_qr_checkin_case RPC to match/create hospital_patients and
 * insert a real scheduled hospital_cases row with queue_number = NULL.
 */
export function createSupabaseQrCheckinRequestRepository(injectedDb = null) {
  async function getDb() {
    if (injectedDb) return injectedDb;
    const mod = await import('../config/db.js');
    return mod.db;
  }

  return {
    isMock: false,

    async createScheduledRequest({
      hospital,
      phone,
      patient,
      requestedSpecialty,
      preferredDoctor,
      reasonForVisit
    }) {
      const db = await getDb();
      const { apptDate, apptTime } = getHospitalLocalDateTimeParts(hospital.timezone || 'Asia/Riyadh');
      const candidateCode = generateUniqueCheckinCode(new Set());

      const { data, error } = await db.rpc('submit_qr_checkin_case', {
        p_hospital_id: hospital.id,
        p_phone: phone,
        p_full_name: patient.full_name,
        p_dob: patient.dob || null,
        p_gender: patient.gender || null,
        p_specialty: requestedSpecialty,
        p_doctor_id: preferredDoctor?.id || null,
        p_reason: reasonForVisit,
        p_checkin_code: candidateCode,
        p_appt_date: apptDate,
        p_appt_time: apptTime
      });

      if (error) {
        if (String(error.message).includes('HOSPITAL_INACTIVE')) {
          throw createHttpError(403, 'This hospital is currently inactive.', 'HOSPITAL_INACTIVE');
        }
        if (String(error.message).includes('INVALID_PREFERRED_DOCTOR')) {
          throw createHttpError(400, 'Selected preferred doctor does not belong to this hospital.', 'INVALID_PREFERRED_DOCTOR');
        }
        throw createHttpError(500, error.message, 'DB_ERROR');
      }

      if (data?.conflict) {
        throw createHttpError(
          409,
          `A check-in request (${data.existing_case_number}) is already scheduled for this mobile number at this clinic.`,
          'DUPLICATE_PENDING_REQUEST',
          {
            existing_reference: data.existing_case_number,
            checkin_code: data.existing_checkin_code
          }
        );
      }

      return {
        id: data.case_id,
        reference_number: data.case_number,
        case_number: data.case_number,
        checkin_code: data.checkin_code,
        hospital_id: hospital.id,
        hospital_name: hospital.name,
        hospital_name_ar: hospital.name_ar || null,
        hospital_city: hospital.city || null,
        source: 'qr',
        is_qr_mock: false,
        phone,
        masked_phone: maskPhoneNumber(phone),
        requested_specialty: requestedSpecialty,
        preferred_doctor: preferredDoctor || null,
        submitted_at: data.created_at || new Date().toISOString(),
        appointment_date: data.appointment_date || apptDate,
        appointment_time: data.appointment_time || apptTime,
        arrival_status: data.arrival_status || 'scheduled',
        status: 'new',
        queue_number: null
      };
    }
  };
}

let cachedDefaultReqRepo = null;
let cachedDefaultSupaReqRepo = null;

export function getQrCheckinRequestRepository() {
  if (!isLocalMockQrEnabled()) {
    if (!cachedDefaultSupaReqRepo) {
      cachedDefaultSupaReqRepo = createSupabaseQrCheckinRequestRepository();
    }
    return cachedDefaultSupaReqRepo;
  }
  if (!cachedDefaultReqRepo) {
    cachedDefaultReqRepo = createMockQrCheckinRequestRepository();
  }
  return cachedDefaultReqRepo;
}
