// Patient QR Check-In Submission Service (No OTP, supports Production Supabase RPC & Local Dev Mock)
import { hospitalQrService } from './hospitalQrService.js';
import { getQrCheckinRequestRepository } from '../repositories/qrCheckinRequestRepository.js';
import { normalizeQrCheckinPhone } from '../lib/qrPhone.js';
import { emitQueueUpdate } from './realtimeService.js';

function createHttpError(status, message, code, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function validateDob(rawDob) {
  if (rawDob === undefined || rawDob === null || String(rawDob).trim() === '') {
    return null;
  }
  const s = String(rawDob).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw createHttpError(400, 'Date of birth must be in YYYY-MM-DD format.', 'INVALID_DOB');
  }
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw createHttpError(400, 'Enter a valid calendar date of birth.', 'INVALID_DOB');
  }
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (s < '1900-01-01' || s >= todayUtc) {
    throw createHttpError(400, 'Date of birth must be in the past.', 'INVALID_DOB');
  }
  return s;
}

function validateGender(rawGender) {
  if (rawGender === undefined || rawGender === null || String(rawGender).trim() === '') {
    return null;
  }
  const normalized = String(rawGender).trim().toUpperCase();
  if (!['MALE', 'FEMALE'].includes(normalized)) {
    throw createHttpError(400, 'Gender must be MALE or FEMALE.', 'INVALID_GENDER');
  }
  return normalized;
}

const qrCheckinRepoPlaceholder = { __default: true };

export function createQrCheckinService(
  requestRepo = qrCheckinRepoPlaceholder,
  qrService = hospitalQrService
) {
  return {
    async submitCheckinRequest({
      qrToken,
      phone,
      countryCode,
      fullName,
      dob,
      gender,
      requestedSpecialty,
      preferredDoctorId,
      reasonForVisit
    }) {
      // 1. Validate QR token and active hospital strictly from token (never trust browser hospital_id)
      const qrValidated = await qrService.validatePublicQrToken(qrToken);
      const cleanToken = String(qrToken || '').trim();
      const hospital = qrValidated.hospital;

      // 2. Validate patient phone number directly (no OTP required)
      const normalizedPhone = normalizeQrCheckinPhone({ phone, countryCode });

      // 3. Validate patient intake fields strictly
      const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
      if (cleanName.length < 2 || cleanName.length > 120) {
        throw createHttpError(400, 'Patient full name must be between 2 and 120 characters.', 'INVALID_FULL_NAME');
      }

      const validDob = validateDob(dob);
      const validGender = validateGender(gender);

      const cleanSpecialty = typeof requestedSpecialty === 'string' ? requestedSpecialty.trim() : '';
      if (!cleanSpecialty || cleanSpecialty.length > 100) {
        throw createHttpError(400, 'Please select a requested specialty or service.', 'INVALID_SPECIALTY');
      }
      if (Array.isArray(hospital.specialties) && hospital.specialties.length > 0 && !hospital.specialties.includes(cleanSpecialty)) {
        throw createHttpError(400, 'Selected specialty is not offered at this clinic.', 'INVALID_SPECIALTY');
      }

      let resolvedDoctor = null;
      const cleanDoctorId = typeof preferredDoctorId === 'string' ? preferredDoctorId.trim() : '';
      if (cleanDoctorId) {
        resolvedDoctor = (hospital.doctors || []).find(d => d.id === cleanDoctorId) || null;
        if (!resolvedDoctor) {
          throw createHttpError(400, 'Selected preferred doctor does not belong to this hospital.', 'INVALID_PREFERRED_DOCTOR');
        }
      }

      const cleanReason = typeof reasonForVisit === 'string' ? reasonForVisit.trim() : '';
      if (cleanReason.length < 3 || cleanReason.length > 500) {
        throw createHttpError(400, 'Reason for visit / chief complaint must be between 3 and 500 characters.', 'INVALID_REASON');
      }

      const activeRepo = requestRepo === qrCheckinRepoPlaceholder ? getQrCheckinRequestRepository() : requestRepo;

      // 4. Create persistent scheduled case (Supabase RPC in production, isolated JSON in dev mock)
      const created = await activeRepo.createScheduledRequest({
        hospital,
        qrToken: cleanToken,
        phone: normalizedPhone,
        patient: {
          full_name: cleanName,
          dob: validDob,
          gender: validGender
        },
        requestedSpecialty: cleanSpecialty,
        preferredDoctor: resolvedDoctor,
        reasonForVisit: cleanReason
      });

      emitQueueUpdate(hospital.id, {
        event: 'qr_checkin_scheduled',
        case_id: created.id,
        checkin_code: created.checkin_code
      });

      return {
        ok: true,
        mock_mode: Boolean(activeRepo.isMock),
        request: {
          id: created.id,
          reference_number: created.reference_number,
          checkin_code: created.checkin_code,
          status: created.arrival_status,
          arrival_status: created.arrival_status,
          queue_number: null,
          submitted_at: created.submitted_at,
          masked_phone: created.masked_phone,
          requested_specialty: created.requested_specialty,
          preferred_doctor: created.preferred_doctor,
          hospital: {
            id: hospital.id,
            name: hospital.name,
            name_ar: hospital.name_ar || null
          }
        }
      };
    }
  };
}

export const qrCheckinService = createQrCheckinService();
