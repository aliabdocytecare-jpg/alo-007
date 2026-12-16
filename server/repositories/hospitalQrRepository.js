// Phase 2 & Phase 3: Persistent File-Backed Local Mock Hospital QR Repository (Zero Supabase access)
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MOCK_FILE = path.join(__dirname, '..', '.data', 'hospital-qr-mock.json');

const DEFAULT_MOCK_HOSPITALS = [
  {
    id: 'mock-hosp-1',
    name: 'AloDoc Demo Medical Clinic (Mock)',
    name_ar: 'عيادة ألو دكتور الطبية التجريبية (محاكاة)',
    short_name: 'ADMC',
    city: 'Riyadh',
    address: 'King Fahd Rd, Mock District (Local Dev)',
    logo_url: '/brand/alo-doctor-new-logo.svg',
    primary_color: '#037B7E',
    hospital_active: true,
    qr_active: true,
    specialties: ['General Practice', 'Internal Medicine', 'Cardiology', 'Pediatrics'],
    doctors: [
      { id: 'doc-mock-1', name: 'Dr. Tariq Al-Mansour (Mock)', name_ar: 'د. طارق المنصور (محاكاة)', specialty: 'General Practice' },
      { id: 'doc-mock-2', name: 'Dr. Nadia Al-Harbi (Mock)', name_ar: 'د. نادية الحربي (محاكاة)', specialty: 'Cardiology' },
      { id: 'doc-mock-3', name: 'Dr. Fahad Al-Otaibi (Mock)', name_ar: 'د. فهد العتيبي (محاكاة)', specialty: 'Pediatrics' }
    ]
  },
  {
    id: 'mock-hosp-2',
    name: 'Noor Mock Specialist Center (Mock)',
    name_ar: 'مركز نور التخصصي التجريبي (محاكاة)',
    short_name: 'NMSC',
    city: 'Jeddah',
    address: 'Prince Sultan St, Mock Zone (Local Dev)',
    logo_url: '/brand/alo-doctor-new-logo.svg',
    primary_color: '#062B62',
    hospital_active: true,
    qr_active: true,
    specialties: ['General Practice', 'Dermatology', 'Orthopedics', 'Pediatrics'],
    doctors: [
      { id: 'doc-mock-4', name: 'Dr. Reem Al-Qahtani (Mock)', name_ar: 'د. ريم القحطاني (محاكاة)', specialty: 'Dermatology' },
      { id: 'doc-mock-5', name: 'Dr. Omar Al-Zahrani (Mock)', name_ar: 'د. عمر الزهراني (محاكاة)', specialty: 'Orthopedics' }
    ]
  },
  {
    id: 'mock-hosp-inactive',
    name: 'Closed Care Mock Hospital (Mock)',
    name_ar: 'مستشفى الرعاية المغلق التجريبي (محاكاة)',
    short_name: 'CCMH',
    city: 'Dammam',
    address: 'Mock Inactive Campus (Local Dev)',
    logo_url: null,
    primary_color: '#64748b',
    hospital_active: false,
    qr_active: true,
    specialties: ['General Practice'],
    doctors: []
  }
];

function createHttpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

export function generateOpaqueQrToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256QrToken(qrToken) {
  return crypto.createHash('sha256').update(String(qrToken || '')).digest('hex');
}

function getQrEncryptionKey(env = process.env) {
  const rawSecret = env.QR_TOKEN_ENCRYPTION_KEY
    ? String(env.QR_TOKEN_ENCRYPTION_KEY)
    : `alodoc-qr-v1:${env.JWT_SECRET || 'dev-qr-fallback-key-change-me'}`;
  return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
}

export function encryptQrToken(qrToken, env = process.env) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getQrEncryptionKey(env), iv);
  const enc = Buffer.concat([cipher.update(String(qrToken), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptQrToken(ciphertext, env = process.env) {
  const parts = String(ciphertext || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw createHttpError(500, 'Corrupt stored QR token payload.', 'QR_TOKEN_CORRUPT');
  }
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const enc = Buffer.from(parts[3], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getQrEncryptionKey(env), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function assertScope(actorHospitalId, targetHospitalId) {
  if (!actorHospitalId) {
    throw createHttpError(403, 'Hospital context required to manage QR codes.', 'FORBIDDEN_HOSPITAL_SCOPE');
  }
  if (targetHospitalId && targetHospitalId !== actorHospitalId) {
    throw createHttpError(403, 'Forbidden: hospital administrator cannot access another hospital QR code.', 'FORBIDDEN_HOSPITAL_SCOPE');
  }
}

function buildSeedRecords(seedHospitals) {
  const now = new Date().toISOString();
  const records = {};
  for (const h of seedHospitals) {
    records[h.id] = {
      hospital_id: h.id,
      hospital: {
        id: h.id,
        name: h.name,
        name_ar: h.name_ar || null,
        short_name: h.short_name || null,
        city: h.city || 'Riyadh',
        address: h.address || null,
        logo_url: h.logo_url || null,
        primary_color: h.primary_color || '#037B7E',
        is_active: h.hospital_active !== undefined ? Boolean(h.hospital_active) : h.is_active !== false
      },
      qr_token: generateOpaqueQrToken(),
      is_active: h.qr_active !== undefined ? Boolean(h.qr_active) : h.is_active !== false,
      invalidated_tokens: [],
      generated_at: now,
      regenerated_at: null,
      updated_at: now
    };
  }
  return records;
}

/**
 * File-backed local mock repository persisted to a JSON file on disk so tokens,
 * invalidated tokens, and active flags survive backend restarts with zero Supabase dependency.
 */
export function createMockHospitalQrRepository(seedHospitals = DEFAULT_MOCK_HOSPITALS, options = {}) {
  const filePath = options.filePath || process.env.QR_MOCK_FILE_PATH || DEFAULT_MOCK_FILE;

  function ensureStoreFile() {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(filePath)) {
      const initial = { version: 1, mock_only: true, records: buildSeedRecords(seedHospitals) };
      fs.writeFileSync(filePath, JSON.stringify(initial, null, 2), 'utf8');
      return initial.records;
    }
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') {
        return parsed.records;
      }
    } catch {
      // Corrupt mock JSON falls back cleanly by re-seeding dummy records
    }
    const reseeded = { version: 1, mock_only: true, records: buildSeedRecords(seedHospitals) };
    fs.writeFileSync(filePath, JSON.stringify(reseeded, null, 2), 'utf8');
    return reseeded.records;
  }

  function saveStore(records) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, mock_only: true, records }, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  ensureStoreFile();

  function ensureRecord(records, hospitalId, hospitalMeta = null) {
    if (records[hospitalId]) {
      const rec = records[hospitalId];
      if (hospitalMeta) {
        rec.hospital = {
          ...rec.hospital,
          id: hospitalId,
          name: hospitalMeta.name || rec.hospital.name,
          name_ar: hospitalMeta.name_ar ?? rec.hospital.name_ar,
          short_name: hospitalMeta.short_name ?? rec.hospital.short_name,
          city: hospitalMeta.city ?? rec.hospital.city,
          address: hospitalMeta.address ?? rec.hospital.address ?? null,
          logo_url: hospitalMeta.logo_url ?? rec.hospital.logo_url ?? null,
          primary_color: hospitalMeta.primary_color ?? rec.hospital.primary_color ?? '#037B7E',
          is_active: hospitalMeta.is_active ?? rec.hospital.is_active
        };
      }
      return rec;
    }

    if (!hospitalMeta) {
      throw createHttpError(404, 'Hospital QR configuration not found.', 'HOSPITAL_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const rec = {
      hospital_id: hospitalId,
      hospital: {
        id: hospitalId,
        name: hospitalMeta.name || 'Demo Hospital Clinic (Mock)',
        name_ar: hospitalMeta.name_ar || null,
        short_name: hospitalMeta.short_name || null,
        city: hospitalMeta.city || 'Riyadh',
        address: hospitalMeta.address || null,
        logo_url: hospitalMeta.logo_url || null,
        primary_color: hospitalMeta.primary_color || '#037B7E',
        is_active: hospitalMeta.is_active !== false
      },
      qr_token: generateOpaqueQrToken(),
      is_active: true,
      invalidated_tokens: [],
      generated_at: now,
      regenerated_at: null,
      updated_at: now
    };
    records[hospitalId] = rec;
    return rec;
  }

  function serialize(rec) {
    return {
      hospital_id: rec.hospital_id,
      hospital: { ...rec.hospital },
      qr_token: rec.qr_token,
      is_active: Boolean(rec.is_active),
      generated_at: rec.generated_at,
      regenerated_at: rec.regenerated_at,
      updated_at: rec.updated_at
    };
  }

  function sanitizePublicHospital(h) {
    const seedFallback = seedHospitals.find(s => s.id === h.id);
    const specialties = Array.isArray(h.specialties) && h.specialties.length
      ? h.specialties
      : (seedFallback?.specialties || ['General Practice', 'Internal Medicine']);
    const doctors = Array.isArray(h.doctors) && h.doctors.length
      ? h.doctors
      : (seedFallback?.doctors || []);
    return {
      id: h.id,
      name: h.name,
      name_ar: h.name_ar || null,
      short_name: h.short_name || null,
      city: h.city || null,
      address: h.address || null,
      logo_url: h.logo_url || null,
      primary_color: h.primary_color || '#037B7E',
      is_active: Boolean(h.is_active),
      specialties,
      doctors: doctors.map(d => ({
        id: d.id,
        name: d.name,
        name_ar: d.name_ar || null,
        specialty: d.specialty
      }))
    };
  }

  return {
    isMock: true,
    filePath,

    async listMockSeedSummary() {
      const records = ensureStoreFile();
      return Object.values(records).map(r => serialize(r));
    },

    async getByHospitalId(actorHospitalId, { targetHospitalId = actorHospitalId, hospitalMeta = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const records = ensureStoreFile();
      const rec = ensureRecord(records, actorHospitalId, hospitalMeta);
      saveStore(records);
      return serialize(rec);
    },

    async regenerate(actorHospitalId, { targetHospitalId = actorHospitalId, hospitalMeta = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const records = ensureStoreFile();
      const rec = ensureRecord(records, actorHospitalId, hospitalMeta);
      const previousToken = rec.qr_token;
      const invalidated = new Set(rec.invalidated_tokens || []);
      if (previousToken) invalidated.add(previousToken);

      let nextToken = generateOpaqueQrToken();
      while (nextToken === previousToken || invalidated.has(nextToken)) {
        nextToken = generateOpaqueQrToken();
      }

      const now = new Date().toISOString();
      rec.qr_token = nextToken;
      rec.invalidated_tokens = Array.from(invalidated);
      rec.regenerated_at = now;
      rec.updated_at = now;

      saveStore(records);
      return { record: serialize(rec), previousToken };
    },

    async setStatus(actorHospitalId, isActive, { targetHospitalId = actorHospitalId, hospitalMeta = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const records = ensureStoreFile();
      const rec = ensureRecord(records, actorHospitalId, hospitalMeta);
      rec.is_active = Boolean(isActive);
      rec.updated_at = new Date().toISOString();
      saveStore(records);
      return serialize(rec);
    },

    async setHospitalActive(hospitalId, hospitalIsActive) {
      const records = ensureStoreFile();
      const rec = records[hospitalId];
      if (!rec) throw createHttpError(404, 'Mock hospital not found.', 'HOSPITAL_NOT_FOUND');
      rec.hospital.is_active = Boolean(hospitalIsActive);
      rec.updated_at = new Date().toISOString();
      saveStore(records);
      return serialize(rec);
    },

    async validatePublicToken(qrToken) {
      const cleanToken = typeof qrToken === 'string' ? qrToken.trim() : '';
      if (!cleanToken) {
        throw createHttpError(400, 'QR token is required.', 'QR_TOKEN_INVALID');
      }

      const records = ensureStoreFile();
      for (const rec of Object.values(records)) {
        if ((rec.invalidated_tokens || []).includes(cleanToken)) {
          throw createHttpError(
            410,
            'This QR code has been regenerated and is no longer valid. Please scan the latest QR code.',
            'QR_TOKEN_REGENERATED'
          );
        }
        if (rec.qr_token === cleanToken) {
          if (!rec.hospital?.is_active) {
            throw createHttpError(403, 'This hospital is currently inactive.', 'HOSPITAL_INACTIVE');
          }
          if (!rec.is_active) {
            throw createHttpError(403, 'Check-in via this QR code is currently paused by the clinic.', 'QR_TOKEN_INACTIVE');
          }
          return {
            hospital: sanitizePublicHospital(rec.hospital),
            qr: {
              status: 'active',
              is_active: true
            }
          };
        }
      }

      throw createHttpError(404, 'QR code not found or invalid.', 'QR_TOKEN_INVALID');
    },

    async resolveActiveToken(qrToken) {
      try {
        const res = await this.validatePublicToken(qrToken);
        return {
          hospital_id: res.hospital.id,
          hospital: res.hospital,
          qr_token: String(qrToken).trim(),
          is_active: true
        };
      } catch {
        return null;
      }
    }
  };
}

/**
 * Production Supabase-backed Hospital QR Repository (persistent hospital_qr_codes table).
 * Stores SHA-256 token_hash for lookup and AES-256-GCM encrypted token_ciphertext for admin display.
 */
export function createSupabaseHospitalQrRepository(injectedDb = null) {
  async function getDb() {
    if (injectedDb) return injectedDb;
    const mod = await import('../config/db.js');
    return mod.db;
  }

  async function resolveHospitalMeta(db, hospitalId, hospitalMeta = null) {
    if (hospitalMeta?.id === hospitalId && hospitalMeta?.name) {
      return {
        id: hospitalMeta.id,
        name: hospitalMeta.name,
        name_ar: hospitalMeta.name_ar || null,
        short_name: hospitalMeta.short_name || null,
        city: hospitalMeta.city || null,
        address: hospitalMeta.address || null,
        logo_url: hospitalMeta.logo_url || null,
        primary_color: hospitalMeta.primary_color || '#037B7E',
        timezone: hospitalMeta.timezone || 'Asia/Riyadh',
        is_active: hospitalMeta.is_active !== false
      };
    }
    const { data, error } = await db
      .from('hospitals')
      .select('id, name, name_ar, short_name, city, address, logo_url, primary_color, timezone, is_active')
      .eq('id', hospitalId)
      .maybeSingle();
    if (error) throw createHttpError(500, error.message, 'DB_ERROR');
    if (!data) throw createHttpError(404, 'Hospital not found.', 'HOSPITAL_NOT_FOUND');
    return data;
  }

  function formatRow(row, hospitalMeta) {
    return {
      hospital_id: row.hospital_id,
      hospital: hospitalMeta,
      qr_token: decryptQrToken(row.token_ciphertext),
      is_active: Boolean(row.is_active),
      generated_at: row.created_at,
      regenerated_at: null,
      updated_at: row.updated_at || row.created_at
    };
  }

  return {
    isMock: false,

    async getByHospitalId(actorHospitalId, { targetHospitalId = actorHospitalId, hospitalMeta = null, actorStaffId = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const db = await getDb();
      const hosp = await resolveHospitalMeta(db, actorHospitalId, hospitalMeta);

      const { data: existing, error: selErr } = await db
        .from('hospital_qr_codes')
        .select('id, hospital_id, token_ciphertext, is_active, revoked_at, created_at, updated_at')
        .eq('hospital_id', actorHospitalId)
        .is('revoked_at', null)
        .maybeSingle();

      if (selErr) throw createHttpError(500, selErr.message, 'DB_ERROR');
      if (existing) {
        return { ...formatRow(existing, hosp), newly_created: false };
      }

      const rawToken = generateOpaqueQrToken();
      const tokenHash = sha256QrToken(rawToken);
      const tokenCiphertext = encryptQrToken(rawToken);

      const { data: inserted, error: insErr } = await db
        .from('hospital_qr_codes')
        .insert({
          hospital_id: actorHospitalId,
          token_hash: tokenHash,
          token_ciphertext: tokenCiphertext,
          is_active: true,
          created_by: actorStaffId || null
        })
        .select('id, hospital_id, token_ciphertext, is_active, created_at, updated_at')
        .single();

      if (insErr) {
        // Handle concurrent initial admin load race safely via re-read
        if (insErr.code === '23505') {
          const { data: raced } = await db
            .from('hospital_qr_codes')
            .select('id, hospital_id, token_ciphertext, is_active, created_at, updated_at')
            .eq('hospital_id', actorHospitalId)
            .is('revoked_at', null)
            .maybeSingle();
          if (raced) return { ...formatRow(raced, hosp), newly_created: false };
        }
        throw createHttpError(500, insErr.message, 'DB_ERROR');
      }

      return { ...formatRow(inserted, hosp), newly_created: true };
    },

    async regenerate(actorHospitalId, { targetHospitalId = actorHospitalId, hospitalMeta = null, actorStaffId = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const db = await getDb();
      const hosp = await resolveHospitalMeta(db, actorHospitalId, hospitalMeta);

      const nextToken = generateOpaqueQrToken();
      const tokenHash = sha256QrToken(nextToken);
      const tokenCiphertext = encryptQrToken(nextToken);

      const { data: rotated, error: rotErr } = await db.rpc('rotate_hospital_qr_code', {
        p_hospital_id: actorHospitalId,
        p_token_hash: tokenHash,
        p_token_ciphertext: tokenCiphertext,
        p_staff_id: actorStaffId || null
      });

      if (rotErr) throw createHttpError(500, rotErr.message, 'DB_ERROR');

      return {
        record: {
          hospital_id: actorHospitalId,
          hospital: hosp,
          qr_token: nextToken,
          is_active: true,
          generated_at: rotated?.created_at || new Date().toISOString(),
          regenerated_at: rotated?.created_at || new Date().toISOString(),
          updated_at: rotated?.updated_at || new Date().toISOString()
        },
        previousToken: rotated?.previous_revoked ? '[REVOKED]' : null
      };
    },

    async setStatus(actorHospitalId, isActive, { targetHospitalId = actorHospitalId, hospitalMeta = null, actorStaffId = null } = {}) {
      assertScope(actorHospitalId, targetHospitalId);
      const db = await getDb();
      const hosp = await resolveHospitalMeta(db, actorHospitalId, hospitalMeta);

      // Ensure a QR record exists before toggling active state
      const current = await this.getByHospitalId(actorHospitalId, { targetHospitalId, hospitalMeta: hosp, actorStaffId });

      const { data: updated, error: updErr } = await db
        .from('hospital_qr_codes')
        .update({ is_active: Boolean(isActive) })
        .eq('hospital_id', actorHospitalId)
        .is('revoked_at', null)
        .select('id, hospital_id, token_ciphertext, is_active, created_at, updated_at')
        .single();

      if (updErr) throw createHttpError(500, updErr.message, 'DB_ERROR');

      return {
        ...formatRow(updated, hosp),
        qr_token: current.qr_token
      };
    },

    async validatePublicToken(qrToken) {
      const cleanToken = typeof qrToken === 'string' ? qrToken.trim() : '';
      if (!cleanToken) {
        throw createHttpError(400, 'QR token is required.', 'QR_TOKEN_INVALID');
      }

      const db = await getDb();
      const tokenHash = sha256QrToken(cleanToken);

      const { data: qrRow, error: qrErr } = await db
        .from('hospital_qr_codes')
        .select(`
          id, hospital_id, is_active, revoked_at,
          hospital:hospitals(id, name, name_ar, short_name, city, address, logo_url, primary_color, timezone, is_active)
        `)
        .eq('token_hash', tokenHash)
        .maybeSingle();

      if (qrErr) throw createHttpError(500, qrErr.message, 'DB_ERROR');
      if (!qrRow) {
        throw createHttpError(404, 'QR code not found or invalid.', 'QR_TOKEN_INVALID');
      }
      if (qrRow.revoked_at) {
        throw createHttpError(
          410,
          'This QR code has been regenerated and is no longer valid. Please scan the latest QR code.',
          'QR_TOKEN_REGENERATED'
        );
      }

      const hosp = qrRow.hospital;
      if (!hosp || !hosp.is_active) {
        throw createHttpError(403, 'This hospital is currently inactive.', 'HOSPITAL_INACTIVE');
      }
      if (!qrRow.is_active) {
        throw createHttpError(403, 'Check-in via this QR code is currently paused by the clinic.', 'QR_TOKEN_INACTIVE');
      }

      const [{ data: doctors }, { data: specRows }] = await Promise.all([
        db
          .from('staff_users')
          .select('id, full_name, specialty')
          .eq('hospital_id', hosp.id)
          .eq('role', 'doctor')
          .eq('is_active', true),
        db
          .from('specialties')
          .select('name_en, name_ar')
          .eq('is_active', true)
      ]);

      const specialtyItems = (specRows || []).map(s => ({
        name_en: s.name_en,
        name_ar: s.name_ar || null
      }));
      const specialties = specialtyItems.length
        ? specialtyItems.map(s => s.name_en)
        : ['General Practice', 'Internal Medicine', 'Cardiology', 'Pediatrics'];

      return {
        hospital: {
          id: hosp.id,
          name: hosp.name,
          name_ar: hosp.name_ar || null,
          short_name: hosp.short_name || null,
          city: hosp.city || null,
          address: hosp.address || null,
          logo_url: hosp.logo_url || null,
          primary_color: hosp.primary_color || '#037B7E',
          timezone: hosp.timezone || 'Asia/Riyadh',
          is_active: true,
          specialties,
          specialty_items: specialtyItems,
          doctors: (doctors || []).map(d => ({
            id: d.id,
            name: d.full_name,
            name_ar: null,
            specialty: d.specialty || 'General Practice'
          }))
        },
        qr: {
          status: 'active',
          is_active: true
        }
      };
    },

    async resolveActiveToken(qrToken) {
      try {
        const res = await this.validatePublicToken(qrToken);
        return {
          hospital_id: res.hospital.id,
          hospital: res.hospital,
          qr_token: String(qrToken).trim(),
          is_active: true
        };
      } catch {
        return null;
      }
    }
  };
}

let cachedDefaultMockRepo = null;
let cachedDefaultSupabaseRepo = null;

export function isLocalMockQrEnabled(env = process.env) {
  if (env.NODE_ENV === 'production') return false;
  if (env.QR_STORAGE_DRIVER === 'supabase') return false;
  return true;
}

export function isHospitalQrFeatureEnabled(env = process.env) {
  if (String(env.ENABLE_HOSPITAL_QR || '').toLowerCase() === 'false') return false;
  return true;
}

export function getHospitalQrRepository() {
  if (!isHospitalQrFeatureEnabled()) {
    return {
      isMock: false,
      async getByHospitalId() { throw createHttpError(503, 'Hospital QR check-in is disabled.', 'QR_FEATURE_UNAVAILABLE'); },
      async regenerate() { throw createHttpError(503, 'Hospital QR check-in is disabled.', 'QR_FEATURE_UNAVAILABLE'); },
      async setStatus() { throw createHttpError(503, 'Hospital QR check-in is disabled.', 'QR_FEATURE_UNAVAILABLE'); },
      async validatePublicToken() { throw createHttpError(503, 'Hospital QR check-in is disabled.', 'QR_FEATURE_UNAVAILABLE'); },
      async resolveActiveToken() { return null; }
    };
  }
  if (!isLocalMockQrEnabled()) {
    if (!cachedDefaultSupabaseRepo) {
      cachedDefaultSupabaseRepo = createSupabaseHospitalQrRepository();
    }
    return cachedDefaultSupabaseRepo;
  }
  if (!cachedDefaultMockRepo) {
    cachedDefaultMockRepo = createMockHospitalQrRepository();
  }
  return cachedDefaultMockRepo;
}
