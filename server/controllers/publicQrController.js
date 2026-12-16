// Public Patient QR Scanning & Direct Check-In Submission Controller
import { hospitalQrService } from '../services/hospitalQrService.js';
import { qrCheckinService } from '../services/qrCheckinService.js';
import { audit } from '../lib/helpers.js';

function handleControllerError(err, res, next) {
  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 600) {
    const body = {
      error: err.message || 'Request failed',
      code: err.code || undefined,
      message_ar: err.message_ar || undefined
    };
    if (err.existing_reference !== undefined) body.existing_reference = err.existing_reference;
    if (err.checkin_code !== undefined) body.checkin_code = err.checkin_code;
    return res.status(err.status).json(body);
  }
  return next(err);
}

export function createPublicQrController(
  qrService = hospitalQrService,
  checkinService = qrCheckinService
) {
  return {
    /**
     * GET /api/v1/public/qr/:qrToken
     * Publicly validates an opaque QR token and returns minimal hospital display info.
     */
    async resolvePublicHospitalQr(req, res, next) {
      try {
        const result = await qrService.validatePublicQrToken(req.params.qrToken);
        res.json(result);
      } catch (err) {
        handleControllerError(err, res, next);
      }
    },

    /**
     * POST /api/v1/public/qr/:qrToken/checkin
     * Submits patient check-in details directly into local Reception Scheduled queue (no OTP).
     */
    async submitQrCheckin(req, res, next) {
      try {
        const result = await checkinService.submitCheckinRequest({
          qrToken: req.params.qrToken,
          phone: req.body?.phone,
          countryCode: req.body?.country_code,
          fullName: req.body?.full_name,
          dob: req.body?.dob,
          gender: req.body?.gender,
          requestedSpecialty: req.body?.requested_specialty,
          preferredDoctorId: req.body?.preferred_doctor_id,
          reasonForVisit: req.body?.reason_for_visit
        });
        if (!result.mock_mode && result.request?.id) {
          await audit(req, 'HOSPITAL_QR_CHECKIN_SUBMITTED', {
            resourceType: 'hospital_case',
            resourceId: result.request.id,
            detail: {
              case_number: result.request.reference_number,
              checkin_code: result.request.checkin_code,
              specialty: result.request.requested_specialty
            },
            hospitalId: result.request.hospital?.id || null
          });
        }
        res.status(201).json(result);
      } catch (err) {
        handleControllerError(err, res, next);
      }
    }
  };
}

export const publicQrController = createPublicQrController();
export const resolvePublicHospitalQr = publicQrController.resolvePublicHospitalQr;
export const submitQrCheckin = publicQrController.submitQrCheckin;
