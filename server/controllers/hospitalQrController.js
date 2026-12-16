// Phase 2: Hospital Admin QR Code Management Controller
import { ah, httpError, audit } from '../lib/helpers.js';
import { hospitalQrService } from '../services/hospitalQrService.js';

function getAppOrigin(req) {
  const envOrigin = (process.env.CLIENT_ORIGIN || '').split(',')[0].trim();
  if (envOrigin) return envOrigin;
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return host ? `${proto}://${host}` : 'http://localhost:5173';
}

function resolveTargetHospitalId(req) {
  return req.params.hospitalId || req.query.hospital_id || req.body?.hospital_id || req.tenant.id;
}

/**
 * GET /api/v1/hospital/qr
 * Returns the authenticated hospital admin's unique hospital QR configuration
 */
export const getHospitalQr = ah(async (req, res) => {
  const payload = await hospitalQrService.getHospitalQr({
    actorHospitalId: req.tenant.id,
    targetHospitalId: resolveTargetHospitalId(req),
    hospitalMeta: req.tenant,
    baseOrigin: getAppOrigin(req),
    actorStaffId: req.staff?.id || null
  });

  if (payload.newly_created && !payload.mock_mode) {
    await audit(req, 'HOSPITAL_QR_GENERATED', {
      resourceType: 'hospital',
      resourceId: req.tenant.id,
      detail: { status: payload.status },
      hospitalId: req.tenant.id
    });
  }
  delete payload.newly_created;

  res.json(payload);
});

/**
 * POST /api/v1/hospital/qr/regenerate
 * Invalidates the previous QR token and issues a new opaque token for the logged-in hospital
 */
export const regenerateHospitalQr = ah(async (req, res) => {
  const { payload, previousToken } = await hospitalQrService.regenerateHospitalQr({
    actorHospitalId: req.tenant.id,
    targetHospitalId: resolveTargetHospitalId(req),
    hospitalMeta: req.tenant,
    baseOrigin: getAppOrigin(req),
    actorStaffId: req.staff?.id || null
  });

  if (!payload.mock_mode) {
    await audit(req, 'HOSPITAL_QR_REGENERATED', {
      resourceType: 'hospital',
      resourceId: req.tenant.id,
      detail: { invalidated_previous: Boolean(previousToken) },
      hospitalId: req.tenant.id
    });
  }

  res.json(payload);
});

/**
 * PATCH /api/v1/hospital/qr/status
 * Activates or deactivates check-in QR code for the logged-in hospital
 */
export const updateHospitalQrStatus = ah(async (req, res) => {
  if (typeof req.body?.is_active !== 'boolean') {
    throw httpError(400, 'is_active boolean is required', 'INVALID_QR_STATUS');
  }

  const payload = await hospitalQrService.setHospitalQrStatus({
    actorHospitalId: req.tenant.id,
    targetHospitalId: resolveTargetHospitalId(req),
    isActive: req.body.is_active,
    hospitalMeta: req.tenant,
    baseOrigin: getAppOrigin(req),
    actorStaffId: req.staff?.id || null
  });

  if (!payload.mock_mode) {
    await audit(req, payload.is_active ? 'HOSPITAL_QR_ACTIVATED' : 'HOSPITAL_QR_DEACTIVATED', {
      resourceType: 'hospital',
      resourceId: req.tenant.id,
      detail: { status: payload.status },
      hospitalId: req.tenant.id
    });
  }

  res.json(payload);
});
