// Phase 2: Local Mock Hospital QR Repository (no Supabase connection).
// Structured to match server/repositories/hospitalQrRepository.js so it can be replaced seamlessly.

const STORAGE_KEY = 'alodoc_mock_hospital_qr_v1';

const SEED_HOSPITALS = [
  {
    id: 'hosp-1',
    name: 'King Fahad Specialist Clinic',
    name_ar: 'عيادة الملك فهد التخصصية',
    short_name: 'KFSC',
    city: 'Riyadh',
    kiosk_pin: '112233',
    is_active: true
  },
  {
    id: 'hosp-2',
    name: 'Al Noor Medical Center',
    name_ar: 'مركز النور الطبي',
    short_name: 'ANMC',
    city: 'Jeddah',
    kiosk_pin: '445566',
    is_active: true
  }
];

function generateClientOpaqueQrToken() {
  const bytes = new Uint8Array(24);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Secure Web Crypto API unavailable for QR token generation.');
  }
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createHttpLikeError(status, message, code) {
  const err = new Error(message);
  err.response = { status, data: { error: message, code } };
  return err;
}

function makeSeedStore() {
  const now = new Date().toISOString();
  const out = {};
  for (const h of SEED_HOSPITALS) {
    out[h.id] = {
      hospital_id: h.id,
      hospital: {
        id: h.id,
        name: h.name,
        name_ar: h.name_ar || null,
        short_name: h.short_name || null,
        city: h.city || 'Riyadh',
        is_active: h.is_active !== false
      },
      qr_token: generateClientOpaqueQrToken(),
      is_active: h.is_active !== false,
      invalidated_tokens: [],
      generated_at: now,
      regenerated_at: null,
      updated_at: now
    };
  }
  return out;
}

function loadStore(memoryFallback) {
  if (typeof window === 'undefined' || !window.localStorage) return memoryFallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = makeSeedStore();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : makeSeedStore();
  } catch {
    return memoryFallback;
  }
}

function saveStore(store) {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch { /* ignore storage quota errors */ }
  }
}

export function createLocalMockHospitalQrRepository() {
  let memoryStore = makeSeedStore();

  function readAll() {
    memoryStore = loadStore(memoryStore);
    return memoryStore;
  }

  function writeAll(next) {
    memoryStore = next;
    saveStore(next);
  }

  function assertHospitalScope(actorHospitalId, targetHospitalId) {
    if (!actorHospitalId) {
      throw createHttpLikeError(403, 'Hospital context is required.', 'FORBIDDEN_HOSPITAL_SCOPE');
    }
    if (targetHospitalId && targetHospitalId !== actorHospitalId) {
      throw createHttpLikeError(403, 'Forbidden: cannot access another hospital QR code.', 'FORBIDDEN_HOSPITAL_SCOPE');
    }
  }

  function ensureHospitalRecord(store, hospitalId, hospitalMeta) {
    const existing = store[hospitalId];
    if (existing) {
      if (hospitalMeta) {
        existing.hospital = {
          ...existing.hospital,
          id: hospitalId,
          name: hospitalMeta.name || existing.hospital.name,
          name_ar: hospitalMeta.name_ar ?? existing.hospital.name_ar,
          short_name: hospitalMeta.short_name ?? existing.hospital.short_name,
          city: hospitalMeta.city ?? existing.hospital.city,
          is_active: hospitalMeta.is_active ?? existing.hospital.is_active
        };
      }
      return existing;
    }

    const now = new Date().toISOString();
    const created = {
      hospital_id: hospitalId,
      hospital: {
        id: hospitalId,
        name: hospitalMeta?.name || 'Hospital Clinic',
        name_ar: hospitalMeta?.name_ar || null,
        short_name: hospitalMeta?.short_name || 'HOSP',
        city: hospitalMeta?.city || 'Riyadh',
        is_active: hospitalMeta?.is_active !== false
      },
      qr_token: generateClientOpaqueQrToken(),
      is_active: true,
      invalidated_tokens: [],
      generated_at: now,
      regenerated_at: null,
      updated_at: now
    };
    store[hospitalId] = created;
    return created;
  }

  function formatPayload(rec, origin) {
    const cleanOrigin = String(origin || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173')).replace(/\/+$/, '');
    return {
      ok: true,
      mock_mode: true,
      source: 'local-mock',
      hospital: { ...rec.hospital },
      qr_token: rec.qr_token,
      qr_url: `${cleanOrigin}/checkin/${rec.qr_token}`,
      status: rec.is_active ? 'active' : 'inactive',
      is_active: Boolean(rec.is_active),
      generated_at: rec.generated_at,
      regenerated_at: rec.regenerated_at,
      updated_at: rec.updated_at
    };
  }

  return {
    getHospitalQr({ actorHospitalId, targetHospitalId = actorHospitalId, hospitalMeta = null, origin }) {
      assertHospitalScope(actorHospitalId, targetHospitalId);
      const store = readAll();
      const rec = ensureHospitalRecord(store, actorHospitalId, hospitalMeta);
      writeAll(store);
      return formatPayload(rec, origin);
    },

    regenerateHospitalQr({ actorHospitalId, targetHospitalId = actorHospitalId, hospitalMeta = null, origin }) {
      assertHospitalScope(actorHospitalId, targetHospitalId);
      const store = readAll();
      const rec = ensureHospitalRecord(store, actorHospitalId, hospitalMeta);
      const prev = rec.qr_token;
      const invalidated = new Set(rec.invalidated_tokens || []);
      if (prev) invalidated.add(prev);

      let nextToken = generateClientOpaqueQrToken();
      while (nextToken === prev || invalidated.has(nextToken)) {
        nextToken = generateClientOpaqueQrToken();
      }

      const now = new Date().toISOString();
      rec.qr_token = nextToken;
      rec.invalidated_tokens = Array.from(invalidated);
      rec.regenerated_at = now;
      rec.updated_at = now;

      writeAll(store);
      return formatPayload(rec, origin);
    },

    updateHospitalQrStatus({ actorHospitalId, targetHospitalId = actorHospitalId, isActive, hospitalMeta = null, origin }) {
      assertHospitalScope(actorHospitalId, targetHospitalId);
      const store = readAll();
      const rec = ensureHospitalRecord(store, actorHospitalId, hospitalMeta);
      rec.is_active = Boolean(isActive);
      rec.updated_at = new Date().toISOString();
      writeAll(store);
      return formatPayload(rec, origin);
    },

    resolveActiveToken(qrToken) {
      if (!qrToken) return null;
      const store = readAll();
      for (const rec of Object.values(store)) {
        if ((rec.invalidated_tokens || []).includes(qrToken)) return null;
        if (rec.qr_token === qrToken && rec.is_active) {
          return {
            hospital_id: rec.hospital_id,
            hospital: { ...rec.hospital },
            qr_token: rec.qr_token,
            is_active: rec.is_active
          };
        }
      }
      return null;
    }
  };
}

export const localMockHospitalQrRepo = createLocalMockHospitalQrRepository();
