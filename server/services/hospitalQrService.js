// Phase 2 & Phase 3: Hospital QR Code Management & Public Validation Service
import {
  getHospitalQrRepository,
  isHospitalQrFeatureEnabled
} from '../repositories/hospitalQrRepository.js';

export function buildCheckinUrl(qrToken, baseOrigin = 'http://localhost:5173') {
  const cleanOrigin = String(baseOrigin || 'http://localhost:5173').replace(/\/+$/, '');
  return `${cleanOrigin}/checkin/${qrToken}`;
}

export function formatQrResponse(record, { baseOrigin, isMock }) {
  return {
    ok: true,
    feature_enabled: true,
    mock_mode: Boolean(isMock),
    hospital: record.hospital,
    qr_token: record.qr_token,
    qr_url: buildCheckinUrl(record.qr_token, baseOrigin),
    status: record.is_active ? 'active' : 'inactive',
    is_active: Boolean(record.is_active),
    generated_at: record.generated_at,
    regenerated_at: record.regenerated_at,
    updated_at: record.updated_at
  };
}

export function createHospitalQrService(repo = getHospitalQrRepository()) {
  return {
    async getHospitalQr({ actorHospitalId, targetHospitalId, hospitalMeta, baseOrigin, actorStaffId = null }) {
      // Dynamic lookup allows runtime driver & feature flag checks without stale cached repos
      const activeRepo = repo === hospitalQrServiceRepoPlaceholder ? getHospitalQrRepository() : repo;
      if (repo === hospitalQrServiceRepoPlaceholder && !isHospitalQrFeatureEnabled()) {
        return {
          ok: true,
          feature_enabled: false,
          mock_mode: false,
          code: 'QR_FEATURE_UNAVAILABLE',
          message: 'Hospital QR code management is unavailable in this environment.',
          message_ar: 'إدارة رمز QR للمستشفى غير متاحة حاليًا في هذه البيئة.',
          hospital: hospitalMeta ? { id: hospitalMeta.id, name: hospitalMeta.name, name_ar: hospitalMeta.name_ar || null } : null
        };
      }
      const record = await activeRepo.getByHospitalId(actorHospitalId, { targetHospitalId, hospitalMeta, actorStaffId });
      const payload = formatQrResponse(record, { baseOrigin, isMock: activeRepo.isMock });
      if (record.newly_created) payload.newly_created = true;
      return payload;
    },

    async regenerateHospitalQr({ actorHospitalId, targetHospitalId, hospitalMeta, baseOrigin, actorStaffId = null }) {
      const activeRepo = repo === hospitalQrServiceRepoPlaceholder ? getHospitalQrRepository() : repo;
      const { record, previousToken } = await activeRepo.regenerate(actorHospitalId, { targetHospitalId, hospitalMeta, actorStaffId });
      return {
        payload: formatQrResponse(record, { baseOrigin, isMock: activeRepo.isMock }),
        previousToken
      };
    },

    async setHospitalQrStatus({ actorHospitalId, targetHospitalId, isActive, hospitalMeta, baseOrigin, actorStaffId = null }) {
      const activeRepo = repo === hospitalQrServiceRepoPlaceholder ? getHospitalQrRepository() : repo;
      const record = await activeRepo.setStatus(actorHospitalId, isActive, { targetHospitalId, hospitalMeta, actorStaffId });
      return formatQrResponse(record, { baseOrigin, isMock: activeRepo.isMock });
    },

    async validatePublicQrToken(qrToken) {
      const activeRepo = repo === hospitalQrServiceRepoPlaceholder ? getHospitalQrRepository() : repo;
      const validated = await activeRepo.validatePublicToken(qrToken);
      return {
        ok: true,
        feature_enabled: true,
        mock_mode: Boolean(activeRepo.isMock),
        hospital: validated.hospital,
        qr: validated.qr
      };
    },

    async resolveActiveQrToken(qrToken) {
      const activeRepo = repo === hospitalQrServiceRepoPlaceholder ? getHospitalQrRepository() : repo;
      return activeRepo.resolveActiveToken(qrToken);
    }
  };
}

const hospitalQrServiceRepoPlaceholder = { __default: true };
export const hospitalQrService = createHospitalQrService(hospitalQrServiceRepoPlaceholder);
