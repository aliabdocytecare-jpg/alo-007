// Phase 2: Hospital QR Service Adapter (API-first with explicit VITE_MOCK_QR=true local mock opt-in)
import { api } from '../lib/api';
import { localMockHospitalQrRepo } from '../lib/hospitalQrMockRepo';

export function isExplicitMockQrEnabled() {
  return String(import.meta.env.VITE_MOCK_QR || '').toLowerCase() === 'true';
}

export function isHospitalQrUiEnabled() {
  return String(import.meta.env.VITE_ENABLE_HOSPITAL_QR || '').toLowerCase() !== 'false';
}

function shouldFallbackToMock(err) {
  // Mock mode requires explicit opt-in via VITE_MOCK_QR=true.
  // Never fall back automatically on localhost/DEV, and always propagate 400/401/403/503.
  if (!isExplicitMockQrEnabled()) return false;
  const status = err?.response?.status;
  if (status === 400 || status === 401 || status === 403 || status === 503) return false;
  return true;
}

function resolveSessionHospital(session) {
  const hospital = session?.tenant || session?.hospital || null;
  const hospitalId = session?.hospital_id || session?.profile?.hospital_id || hospital?.id || null;
  return { hospitalId, hospitalMeta: hospital };
}

export async function fetchHospitalQr({ session, targetHospitalId } = {}) {
  if (!isHospitalQrUiEnabled()) {
    return {
      ok: true,
      feature_enabled: false,
      mock_mode: false,
      code: 'QR_FEATURE_UNAVAILABLE'
    };
  }
  const { hospitalId, hospitalMeta } = resolveSessionHospital(session);
  try {
    const config = targetHospitalId ? { params: { hospital_id: targetHospitalId } } : undefined;
    const { data } = await api.get('/hospital/qr', config);
    return data;
  } catch (err) {
    if (!shouldFallbackToMock(err)) throw err;
    return localMockHospitalQrRepo.getHospitalQr({
      actorHospitalId: hospitalId,
      targetHospitalId: targetHospitalId || hospitalId,
      hospitalMeta,
      origin: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    });
  }
}

export async function regenerateHospitalQr({ session, targetHospitalId } = {}) {
  const { hospitalId, hospitalMeta } = resolveSessionHospital(session);
  try {
    const body = targetHospitalId ? { hospital_id: targetHospitalId } : {};
    const { data } = await api.post('/hospital/qr/regenerate', body);
    return data;
  } catch (err) {
    if (!shouldFallbackToMock(err)) throw err;
    return localMockHospitalQrRepo.regenerateHospitalQr({
      actorHospitalId: hospitalId,
      targetHospitalId: targetHospitalId || hospitalId,
      hospitalMeta,
      origin: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    });
  }
}

export async function updateHospitalQrStatus({ session, isActive, targetHospitalId } = {}) {
  const { hospitalId, hospitalMeta } = resolveSessionHospital(session);
  try {
    const body = targetHospitalId ? { is_active: Boolean(isActive), hospital_id: targetHospitalId } : { is_active: Boolean(isActive) };
    const { data } = await api.patch('/hospital/qr/status', body);
    return data;
  } catch (err) {
    if (!shouldFallbackToMock(err)) throw err;
    return localMockHospitalQrRepo.updateHospitalQrStatus({
      actorHospitalId: hospitalId,
      targetHospitalId: targetHospitalId || hospitalId,
      isActive: Boolean(isActive),
      hospitalMeta,
      origin: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    });
  }
}

/**
 * Phase 3: Public Patient QR scan validation endpoint.
 * Never falls back to local mock data on API or network failures.
 */
export async function resolvePublicHospitalQr(qrToken) {
  const token = String(qrToken || '').trim();
  const { data } = await api.get(`/public/qr/${encodeURIComponent(token)}`);
  return data;
}

/**
 * Public QR Patient Check-In Submission endpoint (no OTP required).
 * Never falls back to local mock data on API or network failures.
 */
export async function submitPublicQrCheckin({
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
  const token = String(qrToken || '').trim();
  const { data } = await api.post(`/public/qr/${encodeURIComponent(token)}/checkin`, {
    phone: String(phone || '').trim(),
    country_code: countryCode || '+966',
    full_name: String(fullName || '').trim(),
    dob: dob || null,
    gender: gender || null,
    requested_specialty: requestedSpecialty,
    preferred_doctor_id: preferredDoctorId || null,
    reason_for_visit: String(reasonForVisit || '').trim()
  });
  return data;
}
