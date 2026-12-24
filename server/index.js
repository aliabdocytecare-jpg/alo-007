// AloDoc API — Blueprint §2 middleware pipeline:
// Helmet/CORS -> Rate limit -> Session resolver -> RBAC guard -> Controller.
import 'dotenv/config';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from './config/db.js';
import { resolveSession, requireAuth, requireRole, loadCase, requireCaseAccess } from './middleware/auth.js';
import { requireHospitalMember, requireHospitalRole, requireALOStaff } from './middleware/hospitalAuth.js';
import { loadHospitalCase } from './lib/scope.js';
import * as auth from './controllers/authController.js';
import * as cases from './controllers/caseController.js';
import * as docs from './controllers/documentController.js';
import * as clinical from './controllers/clinicalController.js';
import * as review from './controllers/reviewController.js';
import * as admin from './controllers/adminController.js';
import * as hospAuth from './controllers/hospitalAuthController.js';
import * as hospStaff from './controllers/hospitalStaffController.js';
import * as hospAdmin from './controllers/hospitalAdminController.js';
import * as hospQr from './controllers/hospitalQrController.js';
import * as hospSlots from './controllers/hospitalSlotController.js';
import * as reception from './controllers/receptionController.js';
import * as publicHosp from './controllers/publicHospitalController.js';
import * as publicQr from './controllers/publicQrController.js';
import * as hospCase from './controllers/hospitalCaseController.js';
import * as lab from './controllers/labController.js';
import * as pharmacy from './controllers/pharmacyController.js';
import * as caseEnhancements from './controllers/caseEnhancementsController.js';
import * as bridge from './controllers/bridgeController.js';
import * as nurseChat from './controllers/nurseChatController.js';
import { releaseExpiredFreeSlots } from './services/hospitalSlotService.js';
import { transition } from './services/caseService.js';
import { notify, notifyCoordinators, notifyAdmins } from './services/notificationService.js';
import { getWhatsAppConfig, whatsappMode, checkTemplateDrift } from './services/whatsappService.js';
import { TERMINAL } from './services/stateMachine.js';

export const app = express();
app.use(compression({
  filter: (req, res) => {
    if (req.headers.accept && req.headers.accept.includes('text/event-stream')) return false;
    return compression.filter(req, res);
  }
}));
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.set('trust proxy', 1); // Nginx/Traefik reverse proxy (Blueprint §6)
// DEC-049: CSP tuned so the same-origin React SPA works (inline styles/scripts, self API/PDF).
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      frameSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"]
    }
  }
}));
// DEC-047 / DEC-065: CORS tuned for split web hosting + native mobile app schemes (Rork iOS/Android)
const clientOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, callback) => {
    // 1. Native mobile requests (URLSession / OkHttp) do not send Origin header
    if (!origin) return callback(null, true);
    // 2. Explicitly allowed client origins or mobile schemes (Capacitor/Ionic/App)
    if (
      clientOrigins.includes(origin) ||
      origin.startsWith('capacitor://') ||
      origin.startsWith('ionic://') ||
      origin.startsWith('app://')
    ) {
      return callback(null, true);
    }
    // 3. Localhost origins during development
    if (process.env.NODE_ENV !== 'production' && /^http:\/\/localhost(:\d+)?$/.test(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true
}));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// DEC-065: Extract mobile client metadata for telemetry, auditing, and version enforcement
app.use((req, res, next) => {
  const platformHeader = (req.headers['x-client-platform'] || '').toLowerCase();
  const appVersion = req.headers['x-app-version'] || null;
  const deviceId = req.headers['x-device-id'] || null;
  req.clientInfo = {
    platform: ['ios', 'android', 'web'].includes(platformHeader) ? platformHeader : 'web',
    appVersion,
    deviceId
  };
  next();
});

app.use(resolveSession);

const api = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60_000, max: 60, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false }); // DEC-026: count failed attempts only (brute force); OTP lockout + resend caps remain account-level defenses
const reviewLimiter = rateLimit({ windowMs: 10 * 60_000, max: 30, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false }); // Test E9: only failed/abusive attempts count (DEC-024)
const publicQrLimiter = rateLimit({ windowMs: 10 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false }); // Public QR check-in rate limiter
const publicCaseLimiter = rateLimit({ windowMs: 10 * 60_000, max: 120, standardHeaders: true, legacyHeaders: false }); // Public tracker / waiting room polling
const publicStreamLimiter = rateLimit({ windowMs: 10 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false }); // Public SSE streams

// ---- Auth (F-AUTH & DEC-056) ----
api.post('/auth/check-phone', auth.checkPhone);
api.post('/auth/patient-login', authLimiter, auth.patientLogin);
api.post('/auth/set-password', auth.setPassword);
api.post('/auth/send-otp', authLimiter, auth.sendOtp);
api.post('/auth/verify-otp', authLimiter, auth.verifyOtp);
api.post('/auth/register', authLimiter, auth.register);
api.post('/auth/staff-login', authLimiter, auth.staffLogin);
api.get('/auth/activate-validate', auth.validateActivationToken);
api.post('/auth/activate-complete', authLimiter, auth.completeActivation);
api.post('/auth/forgot-password', authLimiter, auth.forgotPassword);
api.get('/auth/reset-validate', auth.validateResetToken);
api.post('/auth/reset-complete', authLimiter, auth.completeResetPassword);
api.get('/auth/me', auth.me);
api.patch('/auth/profile', requireRole('patient'), auth.updateProfile);
api.post('/auth/logout', auth.logout);

// ---- Hospital Staff Auth (Password + WhatsApp OTP — DEC-056) ----
api.post('/auth/staff/check-phone', hospAuth.checkStaffPhone);
api.post('/auth/staff/password-login', authLimiter, hospAuth.staffPasswordLogin);
api.post('/auth/staff/set-password', hospAuth.setStaffPassword);
api.post('/auth/staff/otp/send', authLimiter, hospAuth.sendStaffOtp);
api.post('/auth/staff/otp/verify', authLimiter, hospAuth.verifyStaffOtp);
api.post('/auth/choose-role', authLimiter, hospAuth.chooseRole);
api.post('/auth/staff/claim-phone', authLimiter, hospAuth.claimPhone);

// ---- Catalog & settings ----
api.get('/catalog', requireAuth, cases.catalog);
api.get('/settings/public', admin.publicSettings);

// Guard for platform-only remote case endpoints (/cases*): allows patients and ALO platform staff (hospital_id must be null).
async function requirePlatformCaseUser(req, res, next) {
  try {
    if (!req.session) return res.status(401).json({ error: 'Not authenticated', code: 'UNAUTHORIZED' });
    if (req.session.hospital_id) {
      return res.status(403).json({ error: 'Forbidden: hospital tenant accounts cannot access platform remote cases', code: 'HOSPITAL_TENANT_FORBIDDEN' });
    }
    if (req.session.kind === 'patient' && req.session.role === 'patient') {
      return next();
    }
    const aloRoles = ['nurse', 'coordinator', 'doctor', 'admin'];
    if (req.session.kind === 'staff' && aloRoles.includes(req.session.role)) {
      const { data: s } = await db.from('staff_users').select('id, role, is_active, hospital_id').eq('id', req.session.sub).maybeSingle();
      if (!s || !s.is_active) return res.status(401).json({ error: 'account_inactive', code: 'ACCOUNT_INACTIVE' });
      if (s.hospital_id) {
        return res.status(403).json({ error: 'Forbidden: hospital tenant accounts cannot access platform remote cases', code: 'HOSPITAL_TENANT_FORBIDDEN' });
      }
      return next();
    }
    return res.status(403).json({ error: 'Forbidden', code: 'FORBIDDEN' });
  } catch (e) {
    next(e);
  }
}

// ---- Remote Cases (Part 6 matrix enforced per route) ----
api.get('/cases', requirePlatformCaseUser, cases.listCases);
api.post('/cases', requireRole('patient'), cases.create);
api.get('/cases/:id', requirePlatformCaseUser, loadCase, requireCaseAccess, cases.getOne);
api.patch('/cases/:id/status', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.patchStatus);
api.post('/cases/:id/confirm-payment', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.confirmPayment);
api.post('/cases/:id/request-documents', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.requestDocuments);
api.post('/cases/:id/assign', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.assign);
api.post('/cases/:id/revoke-link', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.revokeLink);
api.post('/cases/:id/reissue-link', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.reissueMagicLink);
api.post('/cases/:id/cancel', requirePlatformCaseUser, loadCase, requireCaseAccess, cases.cancel); // WP4: patient or nurse/coordinator/admin can cancel
api.post('/cases/:id/escalate', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, cases.escalate);
api.get('/staff/directory', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), cases.staffDirectory);

// ---- Remote Case Documents (F-CASE-05) ----
api.post('/cases/:id/documents', requirePlatformCaseUser, loadCase, requireCaseAccess, docs.upload.single('file'), docs.uploadDocument);
api.get('/cases/:id/documents/:docId', requirePlatformCaseUser, loadCase, requireCaseAccess, docs.viewDocument);
api.delete('/cases/:id/documents/:docId', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, docs.deleteDocument);

// ---- Remote Clinical Consultations (US-NUR / US-DOC / US-CRD) ----
api.post('/cases/:id/vitals', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.saveVitals);
api.post('/cases/:id/intake-complete', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.completeIntake);
api.post('/cases/:id/schedule', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.schedule);
api.patch('/cases/:id/meet-link', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.setMeetLink);
api.post('/cases/:id/start', requirePlatformCaseUser, requireRole('doctor'), loadCase, requireCaseAccess, clinical.startConsultation);
api.post('/cases/:id/notes', requirePlatformCaseUser, requireRole('doctor'), loadCase, requireCaseAccess, clinical.saveNotes);
api.post('/cases/:id/report', requirePlatformCaseUser, requireRole('doctor'), loadCase, requireCaseAccess, clinical.submitReport);
api.post('/cases/:id/release', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.releaseReport);
api.get('/cases/:id/parent-context', requirePlatformCaseUser, loadCase, requireCaseAccess, clinical.parentContext);
api.get('/formulary', requirePlatformCaseUser, requireRole('doctor', 'nurse', 'coordinator', 'admin'), clinical.listFormulary);
api.post('/cases/:id/prescriptions', requirePlatformCaseUser, requireRole('doctor'), loadCase, requireCaseAccess, clinical.addPrescription);
api.post('/cases/:id/recommend-tests', requirePlatformCaseUser, requireRole('doctor'), loadCase, requireCaseAccess, clinical.recommendOnlineTests);
api.patch('/cases/:id/recommend-tests/:testId', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, clinical.updateRecommendedTestStatus);

// ---- Remote Magic-link review (no auth; token is the credential) ----
api.get('/review/:token', reviewLimiter, review.openReview);
api.post('/review/:token/draft', reviewLimiter, review.saveDraft);
api.post('/review/:token/submit', reviewLimiter, review.submitReview);
api.post('/review/:token/voice-note', reviewLimiter, review.voiceUpload.single('audio'), review.uploadVoiceNote);
api.post('/review/:token/request-info', reviewLimiter, review.requestInfo);
api.get('/review/:token/documents/:docId', reviewLimiter, review.reviewDocument);

// ---- Case Portal Enhancements (DEC-056: AI Summary, Reports Checklist, Multi-Round Reviews, Final Report) ----
api.post('/cases/:id/ai-summary/generate', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.generateAiSummary);
api.put('/cases/:id/ai-summary', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.updateAiSummary);
api.post('/cases/:id/ai-summary/approve', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.approveAiSummary);

api.post('/cases/:id/reports-requests', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.createReportsRequest);
api.get('/cases/:id/reports-requests', requirePlatformCaseUser, loadCase, requireCaseAccess, caseEnhancements.listReportsRequests);
api.patch('/cases/:id/reports-requests/:reqId/item', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.updateReportsRequestItem);

api.post('/cases/:id/reviews/dispatch', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.dispatchCaseReview);
api.get('/cases/:id/reviews', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin', 'doctor'), loadCase, requireCaseAccess, caseEnhancements.listCaseReviews);
api.post('/cases/:id/reviews/:reviewId/respond-info', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.respondToReviewInfoRequest);

api.put('/cases/:id/final-report', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.saveFinalReportDraft);
api.post('/cases/:id/final-report/publish', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, caseEnhancements.publishFinalReport);
api.get('/cases/:id/report/pdf', requirePlatformCaseUser, loadCase, requireCaseAccess, caseEnhancements.downloadReportPdf);

// ---- Bridge 1: Online Intake ➔ In-person Clinic (DEC-056) ----
api.get('/staff/referral-hospitals', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), hospAdmin.listReferralHospitals);
api.post('/cases/:id/refer-to-hospital', requirePlatformCaseUser, requireRole('nurse', 'coordinator', 'admin'), loadCase, requireCaseAccess, bridge.referToHospital);

// ---- ALO Admin (US-ADM) ----
api.get('/admin/staff', requireRole('admin'), admin.listStaff);
api.post('/admin/staff', requireRole('admin'), admin.createStaff);
api.post('/admin/staff/:id/resend-invite', requireRole('admin'), admin.resendStaffInvite);
api.patch('/admin/staff/:id/active', requireRole('admin'), admin.setStaffActive);
api.delete('/admin/staff/:id', requireRole('admin'), admin.deleteStaff);
api.get('/admin/formulary', requireRole('admin'), admin.listFormularyAdmin);
api.post('/admin/formulary', requireRole('admin'), admin.createDrug);
api.patch('/admin/formulary/:id', requireRole('admin'), admin.updateDrug);
api.delete('/admin/formulary/:id', requireRole('admin'), admin.deleteDrug);
api.get('/specialties', admin.listPublicSpecialties);
api.get('/admin/specialties', requireRole('admin'), admin.listSpecialtiesAdmin);
api.post('/admin/specialties', requireRole('admin'), admin.createSpecialty);
api.patch('/admin/specialties/:id', requireRole('admin'), admin.updateSpecialty);
api.get('/admin/services', requireRole('admin'), admin.listServices);
api.post('/admin/services', requireRole('admin'), admin.createService);
api.patch('/admin/services/:id', requireRole('admin'), admin.updateService);
api.delete('/admin/services/:id', requireRole('admin'), admin.deleteService);
api.get('/admin/sla', requireRole('admin'), admin.listSla);
api.patch('/admin/sla/:status', requireRole('admin'), admin.updateSla);
// DEC-051: WhatsApp provider config — admin-only, sending OFF by default.
api.get('/admin/settings/whatsapp', requireRole('admin'), admin.getWhatsAppSettings);
api.patch('/admin/settings/whatsapp', requireRole('admin'), admin.updateWhatsAppSettings);
api.get('/admin/settings/whatsapp/templates', requireRole('admin'), admin.listWhatsAppTemplates);
api.post('/admin/settings/whatsapp/test', requireRole('admin'), admin.testWhatsApp);
api.get('/admin/audit-logs', requireRole('admin'), admin.listAudit);
api.get('/admin/cases', requireRole('admin'), admin.listAllCases);
api.post('/admin/cases/bulk-delete', requireRole('admin'), admin.bulkDeleteCases);
api.delete('/admin/cases/:source/:id', requireRole('admin'), admin.deleteCaseCompletely);
api.get('/admin/patients', requireRole('admin'), admin.listAllPatients);
api.post('/admin/patients/bulk-delete', requireRole('admin'), admin.bulkDeletePatients);
api.delete('/admin/patients/:source/:id', requireRole('admin'), admin.deletePatientCompletely);

// ---- Hospital Tenancy Management (ALO Admin scope — DEC-056) ----
api.get('/admin/hospitals', requireRole('admin'), hospAdmin.listHospitals);
api.post('/admin/hospitals', requireRole('admin'), hospAdmin.createHospital);
api.get('/admin/hospitals/:id', requireRole('admin'), hospAdmin.getHospital);
api.patch('/admin/hospitals/:id', requireRole('admin'), hospAdmin.updateHospital);
api.delete('/admin/hospitals/:id', requireRole('admin'), hospAdmin.deleteHospital);
api.post('/admin/hospitals/:id/admins', requireRole('admin'), hospAdmin.createHospitalAdmin);
api.post('/admin/staff/:id/release-phone', requireRole('admin'), hospAdmin.releaseStaffPhone);
api.post('/admin/staff/:id/login-link', requireRole('admin'), hospAdmin.issueBreakGlassLink);

// ---- Hospital Staff Management (hospital_admin scope — DEC-056) ----
api.get('/hospital/staff', requireHospitalMember, requireHospitalRole('hospital_admin'), hospStaff.listHospitalStaff);
api.post('/hospital/staff', requireHospitalMember, requireHospitalRole('hospital_admin'), hospStaff.createHospitalStaff);
api.patch('/hospital/staff/:id', requireHospitalMember, requireHospitalRole('hospital_admin'), hospStaff.updateHospitalStaff);
api.patch('/hospital/staff/:id/active', requireHospitalMember, requireHospitalRole('hospital_admin'), hospStaff.toggleHospitalStaffActive);
api.get('/hospital/doctors', requireHospitalMember, hospStaff.listHospitalDoctors);

// ---- Hospital QR Code Management (hospital_admin scope — Phase 2) ----
api.get('/hospital/qr', requireHospitalMember, requireHospitalRole('hospital_admin'), hospQr.getHospitalQr);
api.post('/hospital/qr/regenerate', requireHospitalMember, requireHospitalRole('hospital_admin'), hospQr.regenerateHospitalQr);
api.patch('/hospital/qr/status', requireHospitalMember, requireHospitalRole('hospital_admin'), hospQr.updateHospitalQrStatus);

// ---- Hospital Slots & Templates (DEC-056) ----
api.get('/hospital/slots', requireHospitalMember, hospSlots.listHospitalSlots);
api.post('/hospital/slots/generate', requireHospitalMember, requireHospitalRole('hospital_admin', 'doctor'), hospSlots.triggerSlotGeneration);
api.post('/hospital/slots/:id/block', requireHospitalMember, requireHospitalRole('hospital_admin', 'doctor'), hospSlots.blockSlot);
api.post('/hospital/slots/:id/release', requireHospitalMember, requireHospitalRole('hospital_admin', 'doctor'), hospSlots.releaseSlot);
api.get('/hospital/slot-templates', requireHospitalMember, requireHospitalRole('hospital_admin'), hospSlots.listSlotTemplates);
api.post('/hospital/slot-templates', requireHospitalMember, requireHospitalRole('hospital_admin'), hospSlots.createSlotTemplate);
api.patch('/hospital/slot-templates/:id', requireHospitalMember, requireHospitalRole('hospital_admin'), hospSlots.updateSlotTemplate);

// ---- Hospital Reception & Check-in (DEC-056) ----
api.get('/hospital/reception/queue', requireHospitalMember, requireHospitalRole('reception', 'hospital_admin', 'doctor'), reception.getReceptionQueue);
api.post('/hospital/reception/checkin', requireHospitalMember, requireHospitalRole('reception', 'hospital_admin'), reception.checkinPatient);
api.post('/hospital/reception/arrival', requireHospitalMember, requireHospitalRole('reception', 'doctor', 'hospital_admin'), reception.updateArrivalStatus);
api.get('/hospital/appointment-requests', requireHospitalMember, requireHospitalRole('reception', 'hospital_admin'), reception.listAppointmentRequests);
api.post('/hospital/appointment-requests/:id/decision', requireHospitalMember, requireHospitalRole('reception', 'hospital_admin'), reception.makeAppointmentDecision);

// ---- Hospital Patients & Clinic Cases (DEC-056) ----
api.get('/hospital/patients', requireHospitalMember, hospCase.listHospitalPatients);
api.post('/hospital/patients', requireHospitalMember, requireHospitalRole('reception', 'doctor', 'hospital_admin'), hospCase.createHospitalPatient);
api.get('/hospital/cases', requireHospitalMember, hospCase.listHospitalCases);
api.post('/hospital/cases', requireHospitalMember, requireHospitalRole('reception', 'doctor', 'hospital_admin'), hospCase.createHospitalCase);
api.patch('/hospital/cases/:id/assign', requireHospitalMember, requireHospitalRole('reception', 'hospital_admin'), hospCase.assignHospitalCaseDoctor);
api.get('/hospital/cases/:id', requireHospitalMember, hospCase.getHospitalCaseDetail);
api.get('/hospital/cases/:id/report/pdf', requireHospitalMember, loadHospitalCase, hospCase.downloadClinicVisitPdf);
api.post('/hospital/cases/:id/opinion', requireHospitalMember, requireHospitalRole('doctor', 'hospital_admin'), hospCase.saveDoctorOpinion);
api.post('/hospital/cases/:id/documents', requireHospitalMember, hospCase.upload.single('file'), hospCase.uploadHospitalDocument);
api.post('/hospital/cases/:id/intl-opinion', requireHospitalMember, requireHospitalRole('doctor', 'hospital_admin'), loadHospitalCase, bridge.requestIntlOpinion);

// ---- Hospital Lab Module (DEC-056) ----
api.get('/hospital/test-catalogue', requireHospitalMember, lab.listTestCatalogue);
api.post('/hospital/test-catalogue', requireHospitalMember, requireHospitalRole('lab', 'hospital_admin'), lab.createTestCatalogueItem);
api.get('/hospital/lab/tests', requireHospitalMember, lab.listLabTests);
api.post('/hospital/lab/tests', requireHospitalMember, requireHospitalRole('doctor', 'hospital_admin'), lab.requestLabTest);
api.patch('/hospital/lab/tests/:id/status', requireHospitalMember, requireHospitalRole('lab', 'hospital_admin'), lab.updateLabTestStatus);
api.post('/hospital/lab/tests/:id/results', requireHospitalMember, requireHospitalRole('lab', 'hospital_admin'), lab.submitLabResults);
api.post('/hospital/lab/tests/:id/comments', requireHospitalMember, lab.addLabComment);

// ---- Hospital Pharmacy Module (DEC-056) ----
api.get('/hospital/pharmacy/queue', requireHospitalMember, requireHospitalRole('pharmacy', 'hospital_admin'), pharmacy.getPharmacyQueue);
api.post('/hospital/cases/:id/medications', requireHospitalMember, requireHospitalRole('doctor', 'hospital_admin'), pharmacy.prescribeMedication);
api.post('/hospital/pharmacy/medications/:id/dispense', requireHospitalMember, requireHospitalRole('pharmacy', 'hospital_admin'), pharmacy.dispenseMedication);

// ---- Patient Walk-in Discovery & Booking (Reuses Hospital Architecture) ----
api.get('/public/hospitals', publicHosp.listPublicHospitals);
api.get('/public/hospitals/:hospitalId/options', publicHosp.getPublicHospitalOptions);
api.get('/public/hospitals/:hospitalId/slots', publicHosp.listPublicHospitalSlots);
api.post('/walkin-bookings', requireRole('patient'), hospCase.createPatientWalkinBooking);
api.get('/walkin-bookings', requireRole('patient'), hospCase.listPatientWalkinBookings);

// ---- Public Kiosk, QR Check-In, Screens & Patient Status (DEC-056 — no session required) ----
api.get('/public/qr/:qrToken', reviewLimiter, publicQr.resolvePublicHospitalQr);
api.post('/public/qr/:qrToken/checkin', publicQrLimiter, publicQr.submitQrCheckin);
api.get('/public/kiosk/:pin', publicQrLimiter, publicHosp.getKioskConfig);
api.post('/public/kiosk/:pin/checkin', publicQrLimiter, publicHosp.kioskCheckin);
api.get('/public/case/:code', publicCaseLimiter, publicHosp.getPublicCaseStatus);
api.get('/public/case/:code/stream', publicStreamLimiter, publicHosp.streamPublicCaseStatus);
api.get('/public/case/:code/report/pdf', reviewLimiter, publicHosp.downloadPublicClinicVisitPdf);
api.get('/public/screen/:pin/waiting', publicCaseLimiter, publicHosp.getWaitingScreenFeed);
api.get('/public/screen/:pin/waiting/stream', publicStreamLimiter, publicHosp.streamWaitingScreen);
api.get('/public/reports-request/:token', reviewLimiter, caseEnhancements.getPublicReportsRequest);
api.post('/public/reports-request/:token/upload', reviewLimiter, docs.upload.single('file'), caseEnhancements.uploadPublicReportsRequest);
api.post('/public/nurse-enquiry', authLimiter, cases.createPublicNurseEnquiry);

// ---- Talk to Nurse Live Chat (Patient <-> ALO Nurse, separate from cases) ----
api.post('/public/nurse-chat/start', authLimiter, nurseChat.startNurseChat);
api.get('/public/nurse-chat/:token', nurseChat.getPublicNurseChat);
api.post('/public/nurse-chat/:token/messages', reviewLimiter, nurseChat.sendPublicNurseMessage);
api.get('/public/nurse-chat/:token/stream', nurseChat.streamPublicNurseChat);

api.get('/staff/nurse-chats', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.listNurseChats);
api.get('/staff/nurse-chats/stream', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.streamNurseChats);
api.get('/staff/nurse-chats/:id', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.getNurseChatDetail);
api.post('/staff/nurse-chats/:id/messages', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.sendNurseChatMessage);
api.post('/staff/nurse-chats/:id/call-status', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.updateNurseChatCallStatus);
api.post('/staff/nurse-chats/:id/close', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, nurseChat.closeNurseChat);

// ---- Bridge 2: Saudi Hospital ➔ Global Specialist Second Opinion (DEC-056) ----
api.get('/staff/intl-opinions', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, bridge.listIntlOpinionsForStaff);
api.post('/staff/intl-opinions/:id/dispatch', requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, bridge.dispatchIntlOpinion);
api.get('/staff/intl-specialists', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, bridge.listSpecialistDirectory);
api.get('/staff/intl-specialists/:id', requireAuth, requireRole('nurse', 'coordinator', 'admin'), requireALOStaff, bridge.getSpecialistDirectoryItem);
api.post('/staff/intl-specialists', requireRole('admin'), requireALOStaff, bridge.createSpecialistDirectoryItem);
api.patch('/staff/intl-specialists/:id', requireRole('admin'), requireALOStaff, bridge.updateSpecialistDirectoryItem);
api.post('/staff/intl-specialists/:id/photo', requireRole('admin'), requireALOStaff, bridge.consultantPhotoUpload.single('photo'), bridge.uploadSpecialistPhoto);
api.delete('/staff/intl-specialists/:id', requireRole('admin'), requireALOStaff, bridge.deleteSpecialistDirectoryItem);

api.get('/review/intl/:token', reviewLimiter, bridge.openIntlReview);
api.get('/review/intl/:token/documents/:docId', reviewLimiter, bridge.reviewIntlDocument);
api.post('/review/intl/:token/submit', reviewLimiter, bridge.submitIntlReview);

// ---- Notifications (all roles) ----
api.get('/notifications', requireAuth, admin.listNotifications);
api.post('/notifications/:id/read', requireAuth, admin.readNotification);

// ---- Mobile App Version Check (DEC-064: Rork iOS & Android Client Support) ----
api.get('/app/version-check', (req, res) => {
  const platform = req.query.platform || 'ios';
  res.json({
    ok: true,
    min_required_version: '1.0.0',
    latest_version: '1.0.0',
    force_update: false,
    update_message: 'A new version of AloDoc is available with updated clinical features.',
    store_url: platform === 'ios'
      ? 'https://apps.apple.com/app/alodoc/id000000000'
      : 'https://play.google.com/store/apps/details?id=online.alodoc.app'
  });
});

app.use('/api/v1', api);
app.get('/health', (req, res) => res.json({ ok: true, driver: 'supabase' }));

// ---- Deep Linking & Universal Links (iOS Apple App Site Association & Android Digital Asset Links — DEC-065) ----
app.get('/.well-known/apple-app-site-association', (req, res) => {
  const teamId = process.env.APPLE_TEAM_ID || 'TEAMID1234';
  const bundleId = process.env.APP_BUNDLE_ID || 'online.alodoc.app';
  res.setHeader('Content-Type', 'application/json');
  res.json({
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [`${teamId}.${bundleId}`],
          components: [
            { "/": "/p/*", comment: "Mobile Patient Live Queue Tracker" },
            { "/": "/cases/*", comment: "Patient Remote Cases" },
            { "/": "/hospital/*", comment: "Hospital Clinic Portal" },
            { "/": "/review/intl/*", comment: "Specialist Opinion Review" }
          ]
        }
      ]
    },
    webcredentials: {
      apps: [`${teamId}.${bundleId}`]
    }
  });
});

app.get('/.well-known/assetlinks.json', (req, res) => {
  const packageName = process.env.ANDROID_PACKAGE_NAME || 'online.alodoc.app';
  const sha256Fingerprint = process.env.ANDROID_SHA256_FINGERPRINT || '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00';
  res.setHeader('Content-Type', 'application/json');
  res.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: [sha256Fingerprint]
      }
    }
  ]);
});

// DEC-049: same-origin hosting (Option A) — serve the built React client + SPA fallback.
// Active only when a build exists (production/Docker); in dev, Vite serves the UI on :5173.
const staticDir = process.env.STATIC_DIR || path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(path.join(staticDir, 'index.html'))) {
  app.use(express.static(staticDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next(); // unknown API paths still 404 as JSON
    res.sendFile(path.join(staticDir, 'index.html'));
  });
}

// Error handler: multer size limit + typed http errors.
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'File exceeds the 50MB limit. Please compress the file or upload a smaller version.' });
  }
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({
    error: err.message || 'Internal server error',
    code: err.code || undefined,
    message_ar: err.message_ar || undefined
  });
});

// DEC-054: demo staff/test-patient seeding REMOVED. Supabase is the single source of
// truth, so known-password demo accounts (DEC-017/DEC-039/DEC-044) must never be written
// to it. First admin: scripts/create-admin.mjs (first-user-only). Everyone else: the
// authenticated, audited Admin console (US-ADM-001).

// ---- Background jobs: N-12 SLA breach, N-10 T-24h reminder, auto IN_PROGRESS, slot release sweep ----
let lastWaCategoryCheck = 0; // DEC-052: template category drift check (every 6h)
let lastSlotSweep = 0;       // DEC-056: hourly slot release sweep
let backgroundTickInterval = null;

export function isBackgroundJobsDisabled(env = process.env) {
  return String(env?.NODE_ENV || '').toLowerCase() === 'test'
    || String(env?.DISABLE_BACKGROUND_JOBS || '').toLowerCase() === 'true';
}

export function getBackgroundSchedulerState() {
  return {
    disabled: isBackgroundJobsDisabled(),
    intervalScheduled: Boolean(backgroundTickInterval)
  };
}

export async function tick() {
  if (isBackgroundJobsDisabled()) {
    return { skipped: true, reason: 'DISABLE_BACKGROUND_JOBS=true' };
  }
  try {
    const nowIso = new Date().toISOString();
    // 1. N-12: SLA breach alert (every tick)
    const { data: overdue } = await db.from('cases').select().eq('status', 'WAITING_FOR_REPORT').lt('sla_due_at', nowIso).eq('sla_alerted', false);
    for (const c of overdue || []) {
      await db.from('cases').update({ sla_alerted: true }).eq('id', c.id);
      await notifyCoordinators({
        event: 'SLA_BREACH', caseId: c.id, title: 'Case overdue',
        body: `Case ${c.case_number} has breached its SLA deadline. Immediate action required.`,
        channels: ['in-app', 'whatsapp']
      });
    }

    // 2. N-10: Appointment 24h reminder
    const tomorrowStart = new Date(Date.now() + 23 * 3600_000).toISOString();
    const tomorrowEnd = new Date(Date.now() + 25 * 3600_000).toISOString();
    const { data: upcoming } = await db.from('consultations').select()
      .gte('scheduled_at', tomorrowStart).lte('scheduled_at', tomorrowEnd).eq('reminder_sent', false);
    for (const con of upcoming || []) {
      await db.from('consultations').update({ reminder_sent: true }).eq('id', con.id);
      await notify({
        recipientType: 'patient', caseId: con.case_id, event: 'APPT_REMINDER_24H',
        title: 'Appointment tomorrow', body: `Your consultation is scheduled for tomorrow at ${con.scheduled_at}.`,
        channels: ['in-app', 'whatsapp']
      });
    }

    // 3. Auto-transition: APPOINTMENT_SCHEDULED -> IN_PROGRESS when scheduled time arrives
    const { data: dueAppts } = await db.from('consultations').select().lte('scheduled_at', nowIso);
    for (const con of dueAppts || []) {
      const { data: c } = await db.from('cases').select().eq('id', con.case_id).maybeSingle();
      if (c && c.status === 'APPOINTMENT_SCHEDULED') {
        try { await transition(c.id, 'IN_PROGRESS', { actorRole: 'system', note: 'Auto-started at scheduled appointment time.' }); }
        catch (e) { /* ignore concurrent */ }
      }
    }

    // 4. DEC-052: Template category drift watch (every 6h, enabled channels only)
    if (Date.now() - lastWaCategoryCheck > 6 * 3600_000) {
      lastWaCategoryCheck = Date.now();
      const waCfg = await getWhatsAppConfig();
      if (waCfg.otpEnabled || waCfg.notifyEnabled) {
        const drift = await checkTemplateDrift(waCfg);
        if (drift.length) {
          await notifyAdmins({
            event: 'WA_CATEGORY_DRIFT', title: 'WhatsApp template category changed',
            body: `Cost policy allows AUTHENTICATION/UTILITY only. ${drift.map(d => `${d.name} [${d.lang}]: ${d.issue} (expected ${d.expected})`).join('; ')}. Review Admin > WhatsApp.`,
            channels: ['in-app']
          });
        }
      }
    }

    // 5. DEC-056: Hourly slot release sweep (free slots within 24 hours -> released)
    if (Date.now() - lastSlotSweep > 3600_000) {
      lastSlotSweep = Date.now();
      try {
        const released = await releaseExpiredFreeSlots();
        if (released.released > 0) {
          console.log(`[Slot Sweep] Released ${released.released} expired free slot(s).`);
        }
      } catch (err) {
        console.error('[Slot Sweep error]:', err.message);
      }
    }
  } catch (e) { console.error('job tick error:', e.message); }
}

const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV !== 'test' && !process.env.NO_LISTEN) {
  app.listen(PORT, async () => {
    console.log(`AloDoc API on http://localhost:${PORT} (database: Supabase — single source of truth, DEC-054)`);
    if (isBackgroundJobsDisabled()) {
      console.log('[Scheduler] Background jobs disabled (DISABLE_BACKGROUND_JOBS=true). Skipping startup staff_users check, initial tick(), and 60s scheduler interval.');
      return;
    }
    const { count } = await db.from('staff_users').select('*', { count: 'exact', head: true });
    if (!count) console.log('No staff yet. Bootstrap the first admin: node scripts/create-admin.mjs');
    backgroundTickInterval = setInterval(tick, 60_000);
    tick();
  });
}

export default app;
