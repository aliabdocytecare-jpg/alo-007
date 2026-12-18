// Local isolated integration test suite for Walk-in Consultation, Online Consultation,
// Doctor routing isolation, Online test routing to Nursing, IMO preservation, and RBAC.
// Uses an in-memory Supabase query stub so ZERO production data is read or modified.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const TMP_QR_FILE = path.join(os.tmpdir(), `alo-test-qr-${process.pid}.json`);
const TMP_QR_REQ_FILE = path.join(os.tmpdir(), `alo-test-qr-req-${process.pid}.json`);
process.env.QR_MOCK_FILE_PATH = TMP_QR_FILE;
process.env.QR_CHECKIN_REQUESTS_MOCK_FILE_PATH = TMP_QR_REQ_FILE;

process.env.NO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';
process.env.ENABLE_MOCK_WHATSAPP = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'local-test-secret-key-at-least-32-chars-long';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const { db } = await import('../config/db.js');
const { getTelegramConfig, sendTelegramDebug } = await import('../services/telegramDebugService.js');
const { getMailTransporter, verifySmtpConnection, sendStaffActivationEmail, getMockSentEmails, clearMockSentEmails } = await import('../services/mailService.js');
const { whatsappMode } = await import('../services/whatsappService.js');
const { getHospitalLocalNow } = await import('../lib/helpers.js');

// ---- Lightweight in-memory Supabase query builder ----
function createMemoryDb(seed = {}) {
  const tables = new Map();
  const getTable = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  for (const [k, rows] of Object.entries(seed)) {
    tables.set(k, rows.map(r => ({ ...r })));
  }

  let caseSeq = 100;

  function matchesOr(row, expr) {
    // Handles simple expressions like "patient_id.eq.X,phone.eq.Y" or "appointment_date.eq.X,arrived_at.gte.Y"
    const parts = expr.split(',');
    return parts.some((p) => {
      const firstDot = p.indexOf('.');
      const secondDot = p.indexOf('.', firstDot + 1);
      const col = p.slice(0, firstDot);
      const op = p.slice(firstDot + 1, secondDot);
      const val = p.slice(secondDot + 1);
      if (op === 'eq') return String(row[col] ?? '') === val;
      if (op === 'gte') return row[col] !== null && row[col] !== undefined && String(row[col]) >= val;
      return false;
    });
  }

  class QueryBuilder {
    constructor(tableName) {
      this.tableName = tableName;
      this.op = 'select';
      this.payload = null;
      this.filters = [];
      this.orders = [];
      this.limitVal = null;
      this.countMode = null;
      this.headOnly = false;
      this.singleMode = null;
      this.selectCols = '*';
    }

    select(cols = '*', opts = {}) {
      if (this.op === 'select') this.selectCols = cols;
      if (opts?.count) this.countMode = opts.count;
      if (opts?.head) this.headOnly = true;
      return this;
    }

    insert(rows) {
      this.op = 'insert';
      this.payload = Array.isArray(rows) ? rows : [rows];
      return this;
    }

    upsert(rows, opts = {}) {
      this.op = 'upsert';
      this.payload = Array.isArray(rows) ? rows : [rows];
      this.onConflict = opts.onConflict || 'id';
      return this;
    }

    update(patch) {
      this.op = 'update';
      this.payload = patch;
      return this;
    }

    delete() {
      this.op = 'delete';
      return this;
    }

    eq(col, val) { this.filters.push(r => r[col] === val); return this; }
    neq(col, val) { this.filters.push(r => r[col] !== val); return this; }
    in(col, vals) { this.filters.push(r => vals.includes(r[col])); return this; }
    is(col, val) { this.filters.push(r => (val === null ? (r[col] === null || r[col] === undefined) : r[col] === val)); return this; }
    not(col, op, val) {
      if (op === 'is' && val === null) this.filters.push(r => r[col] !== null && r[col] !== undefined);
      return this;
    }
    gte(col, val) { this.filters.push(r => r[col] !== null && r[col] !== undefined && String(r[col]) >= String(val)); return this; }
    lt(col, val) { this.filters.push(r => r[col] !== null && r[col] !== undefined && String(r[col]) < String(val)); return this; }
    ilike(col, pat) {
      const needle = String(pat).replace(/%/g, '').toLowerCase();
      this.filters.push(r => String(r[col] || '').toLowerCase().includes(needle));
      return this;
    }
    like(col, pat) { return this.ilike(col, pat); }
    or(expr) { this.filters.push(r => matchesOr(r, expr)); return this; }
    order(col, { ascending = true } = {}) { this.orders.push({ col, ascending }); return this; }
    limit(n) { this.limitVal = n; return this; }
    single() { this.singleMode = 'single'; return this; }
    maybeSingle() { this.singleMode = 'maybeSingle'; return this; }

    _exec() {
      const rows = getTable(this.tableName);
      const now = new Date().toISOString();

      if (this.op === 'insert') {
        const inserted = this.payload.map((item) => {
          const rec = {
            id: item.id || crypto.randomUUID(),
            created_at: item.created_at || now,
            updated_at: item.updated_at || now,
            version: item.version ?? 1,
            ...item
          };
          rows.push(rec);
          return { ...rec };
        });
        if (this.singleMode) return { data: inserted[0] || null, error: null };
        return { data: inserted, error: null };
      }

      if (this.op === 'upsert') {
        const cols = String(this.onConflict).split(',').map(s => s.trim());
        const out = [];
        for (const item of this.payload) {
          const existingIdx = rows.findIndex(r => cols.every(c => r[c] === item[c]));
          if (existingIdx >= 0) {
            rows[existingIdx] = { ...rows[existingIdx], ...item, updated_at: now };
            out.push({ ...rows[existingIdx] });
          } else {
            const rec = { id: item.id || crypto.randomUUID(), created_at: now, updated_at: now, ...item };
            rows.push(rec);
            out.push({ ...rec });
          }
        }
        if (this.singleMode) return { data: out[0] || null, error: null };
        return { data: out, error: null };
      }

      let matched = rows.filter(r => this.filters.every(fn => fn(r)));

      if (this.op === 'update') {
        const updated = [];
        for (const r of matched) {
          Object.assign(r, this.payload, { updated_at: now });
          updated.push({ ...r });
        }
        if (this.singleMode === 'single') {
          if (!updated.length) return { data: null, error: { message: 'No rows' } };
          return { data: updated[0], error: null };
        }
        if (this.singleMode === 'maybeSingle') return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      if (this.op === 'delete') {
        const remain = rows.filter(r => !this.filters.every(fn => fn(r)));
        tables.set(this.tableName, remain);
        return { data: matched, error: null };
      }

      // select
      let resRows = matched.map(r => {
        const copy = { ...r };
        if (this.tableName === 'staff_users' && String(this.selectCols).includes('hospital:hospitals')) {
          const hosp = getTable('hospitals').find(h => h.id === r.hospital_id) || null;
          copy.hospital = hosp ? { ...hosp } : null;
        }
        if (this.tableName === 'case_reports_requests' && String(this.selectCols).includes('cases(')) {
          const c = getTable('cases').find(x => x.id === r.case_id) || null;
          copy.cases = c ? { ...c } : null;
        }
        if (this.tableName === 'international_opinion_requests') {
          if (String(this.selectCols).includes('hospitals(')) {
            const h = getTable('hospitals').find(x => x.id === r.hospital_id) || null;
            copy.hospitals = h ? { ...h } : null;
          }
          if (String(this.selectCols).includes('hospital_cases(')) {
            const hc = getTable('hospital_cases').find(x => x.id === r.hospital_case_id) || null;
            copy.hospital_cases = hc ? { ...hc } : null;
          }
        }
        return copy;
      });

      for (const ord of [...this.orders].reverse()) {
        resRows.sort((a, b) => {
          const av = a[ord.col] ?? '';
          const bv = b[ord.col] ?? '';
          if (av < bv) return ord.ascending ? -1 : 1;
          if (av > bv) return ord.ascending ? 1 : -1;
          return 0;
        });
      }
      if (this.limitVal !== null) resRows = resRows.slice(0, this.limitVal);

      if (this.headOnly) {
        return { data: null, count: matched.length, error: null };
      }
      if (this.singleMode === 'single') {
        if (!resRows.length) return { data: null, error: { message: 'Row not found' } };
        return { data: resRows[0], error: null };
      }
      if (this.singleMode === 'maybeSingle') {
        return { data: resRows[0] || null, error: null };
      }
      return { data: resRows, count: this.countMode ? matched.length : undefined, error: null };
    }

    then(resolve, reject) {
      return Promise.resolve().then(() => this._exec()).then(resolve, reject);
    }

    catch(reject) {
      return Promise.resolve().then(() => this._exec()).catch(reject);
    }

    finally(fn) {
      return Promise.resolve().then(() => this._exec()).finally(fn);
    }
  }

  return {
    tables,
    from: (name) => new QueryBuilder(name),
    rpc: async (fnName) => {
      if (fnName === 'next_case_number') {
        caseSeq += 1;
        return { data: `ALO-2026-${String(caseSeq).padStart(5, '0')}`, error: null };
      }
      return { data: null, error: null };
    },
    storage: {
      from: () => ({
        upload: async () => ({ data: {}, error: null }),
        download: async () => ({ data: new Blob(['%PDF-1.4']), error: null }),
        remove: async () => ({ data: {}, error: null })
      })
    }
  };
}

const IDS = {
  hospA: '11111111-1111-4111-8111-111111111111',
  hospB: '22222222-2222-4222-8222-222222222222',
  hospInactive: '33333333-3333-4333-8333-333333333333',
  hospDoc1: '44444444-4444-4444-8444-444444444441',
  hospDoc2: '44444444-4444-4444-8444-444444444442',
  hospReception: '44444444-4444-4444-8444-444444444443',
  hospLab: '44444444-4444-4444-8444-444444444444',
  hospPharmacy: '44444444-4444-4444-8444-444444444445',
  hospAdmin: '44444444-4444-4444-8444-444444444446',
  hospBDoc: '44444444-4444-4444-8444-444444444447',
  hospMockAdmin: '44444444-4444-4444-8444-444444444448',
  aloNurse: '55555555-5555-4555-8555-555555555551',
  aloOnlineDoc: '55555555-5555-4555-8555-555555555552',
  aloOnlineDocOther: '55555555-5555-4555-8555-555555555553',
  aloCoordinator: '55555555-5555-4555-8555-555555555554',
  aloAdmin: '55555555-5555-4555-8555-555555555555',
  patient1: '66666666-6666-4666-8666-666666666661',
  slot1: '77777777-7777-4777-8777-777777777771',
  slotBooked: '77777777-7777-4777-8777-777777777772',
  slotRace: '77777777-7777-4777-8777-777777777773',
  intlSpec: '88888888-8888-4888-8888-888888888881'
};

const tomorrowStr = new Date(Date.now() + 86400_000).toISOString().split('T')[0];

const mem = createMemoryDb({
  hospitals: [
    { id: IDS.hospA, name: 'Alo Partner Hospital A', name_ar: 'مستشفى أ', short_name: 'HPA', city: 'Riyadh', address: 'King Fahd Rd', phone: '+966111111111', timezone: 'Asia/Riyadh', kiosk_pin: '111111', is_active: true },
    { id: IDS.hospB, name: 'Alo Slotless Clinic B', name_ar: 'عيادة ب', short_name: 'SCB', city: 'Jeddah', address: 'Tahlia St', phone: '+966122222222', timezone: 'Asia/Riyadh', kiosk_pin: '222222', is_active: true },
    { id: IDS.hospInactive, name: 'Inactive Hospital', name_ar: 'غير نشط', short_name: 'INA', city: 'Dammam', is_active: false }
  ],
  staff_users: [
    { id: IDS.hospDoc1, hospital_id: IDS.hospA, role: 'doctor', full_name: 'Dr. Clinic Cardio', specialty: 'Cardiology', is_active: true, email: 'doc1@hospa.sa', phone_e164: '+966500000001' },
    { id: IDS.hospDoc2, hospital_id: IDS.hospA, role: 'doctor', full_name: 'Dr. Clinic Derma', specialty: 'Dermatology', is_active: true, email: 'doc2@hospa.sa', phone_e164: '+966500000002' },
    { id: IDS.hospReception, hospital_id: IDS.hospA, role: 'reception', full_name: 'Reception A', is_active: true, email: 'rec@hospa.sa', phone_e164: '+966500000003' },
    { id: IDS.hospLab, hospital_id: IDS.hospA, role: 'lab', full_name: 'Lab Tech A', is_active: true, email: 'lab@hospa.sa', phone_e164: '+966500000004' },
    { id: IDS.hospPharmacy, hospital_id: IDS.hospA, role: 'pharmacy', full_name: 'Pharmacist A', is_active: true, email: 'rx@hospa.sa', phone_e164: '+966500000005' },
    { id: IDS.hospAdmin, hospital_id: IDS.hospA, role: 'hospital_admin', full_name: 'Admin Hospital A', is_active: true, email: 'admin@hospa.sa', phone_e164: '+966500000009' },
    { id: IDS.hospBDoc, hospital_id: IDS.hospB, role: 'doctor', full_name: 'Dr. Clinic B', specialty: 'Cardiology', is_active: true, email: 'doc@hospb.sa', phone_e164: '+966500000010' },
    { id: IDS.hospMockAdmin, hospital_id: 'mock-hosp-1', role: 'hospital_admin', full_name: 'Mock Hosp Admin', is_active: true, email: 'mockadmin@hosp.sa', phone_e164: '+966500000011' },
    { id: IDS.aloNurse, hospital_id: null, role: 'nurse', full_name: 'ALO Nurse Nadia', is_active: true, email: 'nurse@alodoc.online', phone_e164: '+966500000006' },
    { id: IDS.aloOnlineDoc, hospital_id: null, role: 'doctor', full_name: 'Dr. Online Telehealth', specialty: 'Internal Medicine', is_active: true, email: 'online@alodoc.online', phone_e164: '+966500000007' },
    { id: IDS.aloOnlineDocOther, hospital_id: null, role: 'doctor', full_name: 'Dr. Other Online', specialty: 'Cardiology', is_active: true, email: 'other@alodoc.online', phone_e164: '+966500000008' },
    { id: IDS.aloCoordinator, hospital_id: null, role: 'coordinator', full_name: 'ALO Coordinator', is_active: true, email: 'coord@alodoc.online', phone_e164: '+966500000012' },
    { id: IDS.aloAdmin, hospital_id: null, role: 'admin', full_name: 'ALO Admin', is_active: true, email: 'admin@alodoc.online', phone_e164: '+966500000013' }
  ],
  patients: [
    { id: IDS.patient1, full_name: 'Sara Al-Qahtani', phone: '+966511111111', dob: '1990-05-10', gender: 'FEMALE', preferred_lang: 'en' }
  ],
  specialties: [
    { id: 'sp-1', name_en: 'Cardiology', name_ar: 'القلب', is_active: true },
    { id: 'sp-2', name_en: 'Dermatology', name_ar: 'الجلدية', is_active: true },
    { id: 'sp-3', name_en: 'Internal Medicine', name_ar: 'الباطنة', is_active: true }
  ],
  services: [
    { id: 'sv-1', code: 'PHARMACY', name_en: 'Pharmacy', is_active: true, coming_soon: false }
  ],
  system_settings: [
    { key: 'meet_visibility_hours', value: '2' },
    { key: 'payment_instructions_en', value: 'Pay via bank transfer.' }
  ],
  hospital_slots: [
    { id: IDS.slot1, hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: tomorrowStr, time: '10:00', duration_min: 30, status: 'free' },
    { id: IDS.slotBooked, hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: tomorrowStr, time: '10:30', duration_min: 30, status: 'booked' },
    { id: IDS.slotRace, hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: tomorrowStr, time: '11:00', duration_min: 30, status: 'free' }
  ],
  hospital_test_catalogue: [
    { id: 'tc-1', hospital_id: IDS.hospA, name: 'Troponin I', category: 'Cardiac', specimen_type: 'Blood', is_active: true }
  ],
  international_specialists: [
    { id: IDS.intlSpec, full_name: 'Prof. Global Heart', specialty: 'Cardiology', country: 'Germany', phone_e164: '+4915111111111', is_active: true }
  ]
});

db.from = mem.from;
db.rpc = mem.rpc;
db.storage = mem.storage;

const { app, isBackgroundJobsDisabled } = await import('../index.js');
const { hashToken } = await import('../services/magicLinkService.js');

function tokenFor(user) {
  return jwt.sign(user, process.env.JWT_SECRET, { expiresIn: '1h' });
}

const TOKENS = {
  patient: tokenFor({ sub: IDS.patient1, role: 'patient', kind: 'patient' }),
  aloNurse: tokenFor({ sub: IDS.aloNurse, role: 'nurse', kind: 'staff' }),
  aloDoctor: tokenFor({ sub: IDS.aloOnlineDoc, role: 'doctor', kind: 'staff' }),
  aloDoctorOther: tokenFor({ sub: IDS.aloOnlineDocOther, role: 'doctor', kind: 'staff' }),
  hospDoc1: tokenFor({ sub: IDS.hospDoc1, role: 'doctor', kind: 'staff', hospital_id: IDS.hospA }),
  hospDoc2: tokenFor({ sub: IDS.hospDoc2, role: 'doctor', kind: 'staff', hospital_id: IDS.hospA }),
  hospReception: tokenFor({ sub: IDS.hospReception, role: 'reception', kind: 'staff', hospital_id: IDS.hospA }),
  hospLab: tokenFor({ sub: IDS.hospLab, role: 'lab', kind: 'staff', hospital_id: IDS.hospA }),
  hospPharmacy: tokenFor({ sub: IDS.hospPharmacy, role: 'pharmacy', kind: 'staff', hospital_id: IDS.hospA }),
  hospAdmin: tokenFor({ sub: IDS.hospAdmin, role: 'hospital_admin', kind: 'staff', hospital_id: IDS.hospA }),
  hospBDoc: tokenFor({ sub: IDS.hospBDoc, role: 'doctor', kind: 'staff', hospital_id: IDS.hospB }),
  hospMockAdmin: tokenFor({ sub: IDS.hospMockAdmin, role: 'hospital_admin', kind: 'staff', hospital_id: 'mock-hosp-1' }),
  aloCoordinator: tokenFor({ sub: IDS.aloCoordinator, role: 'coordinator', kind: 'staff' }),
  aloAdmin: tokenFor({ sub: IDS.aloAdmin, role: 'admin', kind: 'staff' })
};

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  for (const fp of [TMP_QR_FILE, TMP_QR_REQ_FILE]) {
    try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
  }
});

async function apiReq(method, pathUrl, { token, body, formData, headers: extraHeaders } = {}) {
  const headers = { ...(extraHeaders || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method,
    headers,
    body: formData !== undefined ? formData : (body !== undefined ? JSON.stringify(body) : undefined)
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : await res.text().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

test('1. Walk-in discovery, slot double-booking prevention, and hospital confirmation flow', async () => {
  const hRes = await apiReq('GET', '/public/hospitals');
  assert.equal(hRes.status, 200);
  assert.equal(hRes.data.hospitals.length, 2);
  assert.ok(!hRes.data.hospitals.some(h => h.id === IDS.hospInactive), 'Inactive hospital must be hidden');

  const optA = await apiReq('GET', `/public/hospitals/${IDS.hospA}/options`);
  assert.equal(optA.status, 200);
  assert.equal(optA.data.doctors.length, 2);
  assert.equal(optA.data.specialties.length, 2);
  assert.equal(optA.data.has_slots, true);

  const slotsRes = await apiReq('GET', `/public/hospitals/${IDS.hospA}/slots?doctor_id=${IDS.hospDoc1}`);
  assert.equal(slotsRes.status, 200);
  assert.equal(slotsRes.data.slots.length, 2);
  assert.equal(slotsRes.data.slots[0].id, IDS.slot1);

  // Patient books slot1 with symptoms + reason -> assigned to hospDoc1
  const book1 = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: {
      hospital_id: IDS.hospA,
      requested_specialty: 'Cardiology',
      assigned_doctor_id: IDS.hospDoc1,
      slot_id: IDS.slot1,
      symptoms: 'Shortness of breath on stairs for 3 days',
      reason: 'Chest palpitations walk-in'
    }
  });
  assert.equal(book1.status, 201);
  assert.equal(book1.data.booking.slot_booked, true);
  assert.equal(book1.data.booking.requires_confirmation, false);
  assert.equal(book1.data.booking.doctor.id, IDS.hospDoc1);

  // Concurrent double-booking race on slotRace: exactly 1 succeeds (201), 1 fails (409 SLOT_UNAVAILABLE)
  const [raceA, raceB] = await Promise.all([
    apiReq('POST', '/walkin-bookings', {
      token: TOKENS.patient,
      body: { hospital_id: IDS.hospA, requested_specialty: 'Cardiology', assigned_doctor_id: IDS.hospDoc1, slot_id: IDS.slotRace, reason: 'Concurrent A' }
    }),
    apiReq('POST', '/walkin-bookings', {
      token: TOKENS.patient,
      body: { hospital_id: IDS.hospA, requested_specialty: 'Cardiology', assigned_doctor_id: IDS.hospDoc1, slot_id: IDS.slotRace, reason: 'Concurrent B' }
    })
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
  assert.deepEqual(raceStatuses, [201, 409]);

  // Double-booking already-booked slot1 must fail with 409
  const dupBook = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: {
      hospital_id: IDS.hospA,
      requested_specialty: 'Cardiology',
      assigned_doctor_id: IDS.hospDoc1,
      slot_id: IDS.slot1,
      reason: 'Double book attempt'
    }
  });
  assert.equal(dupBook.status, 409);

  // Slotless hospital (hospB) creates pending confirmation request + unassigned booking
  const bookSlotless = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: {
      hospital_id: IDS.hospB,
      requested_specialty: 'Internal Medicine',
      appointment_date: tomorrowStr,
      appointment_time: '14:30',
      preferred_window: 'evening',
      symptoms: 'Low energy for 1 week',
      reason: 'Fatigue check'
    }
  });
  assert.equal(bookSlotless.status, 201);
  assert.equal(bookSlotless.data.booking.slot_booked, false);
  assert.equal(bookSlotless.data.booking.requires_confirmation, true);
  assert.equal(bookSlotless.data.booking.doctor, null);
  const reqRows = mem.tables.get('hospital_appointment_requests') || [];
  assert.ok(reqRows.some(r => r.hospital_case_id === bookSlotless.data.booking.id && r.status === 'pending'));

  // Patient sees walk-ins (including symptoms + reason) in GET /walkin-bookings
  const myWalkins = await apiReq('GET', '/walkin-bookings', { token: TOKENS.patient });
  assert.equal(myWalkins.status, 200);
  assert.equal(myWalkins.data.bookings.length, 3);
  const b1Row = myWalkins.data.bookings.find(b => b.id === book1.data.booking.id);
  assert.equal(b1Row.patient_question, 'Shortness of breath on stairs for 3 days');
  assert.equal(b1Row.case_summary, 'Chest palpitations walk-in');
});

test('2. Walk-in doctor isolation (assigned vs unassigned) & Lab/Pharmacy workflow', async () => {
  // Unassigned walk-in at hospA
  const unassBook = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: {
      hospital_id: IDS.hospA,
      requested_specialty: 'Dermatology',
      appointment_date: tomorrowStr,
      appointment_time: '11:00',
      reason: 'Rash evaluation unassigned'
    }
  });
  assert.equal(unassBook.status, 201);
  const unassCaseId = unassBook.data.booking.id;

  // Reception sees unassigned booking in queue & pending appointment confirmations
  const recQueue = await apiReq('GET', '/hospital/reception/queue', { token: TOKENS.hospReception });
  assert.equal(recQueue.status, 200);
  const recApptReqs = await apiReq('GET', '/hospital/appointment-requests?status=pending', { token: TOKENS.hospReception });
  assert.equal(recApptReqs.status, 200);
  assert.ok(recApptReqs.data.requests.some(r => r.hospital_case_id === unassCaseId));

  // Unrelated doctors must NOT see unassigned booking
  const doc2Cases = await apiReq('GET', '/hospital/cases', { token: TOKENS.hospDoc2 });
  assert.equal(doc2Cases.status, 200);
  assert.ok(!doc2Cases.data.cases.some(c => c.id === unassCaseId), 'Unassigned case must not leak to doctor');

  const doc2Queue = await apiReq('GET', '/hospital/reception/queue', { token: TOKENS.hospDoc2 });
  assert.equal(doc2Queue.status, 200);
  assert.ok(!doc2Queue.data.raw.some(c => c.id === unassCaseId), 'Unassigned case must not leak into doctor reception queue');

  // Reception assigns hospDoc2 to the unassigned case
  const assignRes = await apiReq('PATCH', `/hospital/cases/${unassCaseId}/assign`, {
    token: TOKENS.hospReception,
    body: { doctor_id: IDS.hospDoc2 }
  });
  assert.equal(assignRes.status, 200);

  // Now hospDoc2 sees it, and hospDoc1 does NOT
  const doc2CasesAfter = await apiReq('GET', '/hospital/cases', { token: TOKENS.hospDoc2 });
  assert.ok(doc2CasesAfter.data.cases.some(c => c.id === unassCaseId));
  const doc1CasesAfter = await apiReq('GET', '/hospital/cases', { token: TOKENS.hospDoc1 });
  assert.ok(!doc1CasesAfter.data.cases.some(c => c.id === unassCaseId));

  // Walk-in Check-in -> Doctor Lab Order -> Technician -> Doctor Med Order -> Pharmacy
  const checkinRes = await apiReq('POST', '/hospital/reception/checkin', {
    token: TOKENS.hospReception,
    body: { case_id: unassCaseId }
  });
  assert.equal(checkinRes.status, 200);
  assert.ok(checkinRes.data.queue_number.startsWith('A-'));

  const labOrder = await apiReq('POST', '/hospital/lab/tests', {
    token: TOKENS.hospDoc2,
    body: { hospital_case_id: unassCaseId, test_name: 'Skin Culture', specimen_type: 'Swab', priority: 'routine' }
  });
  assert.equal(labOrder.status, 201);

  const techQueue = await apiReq('GET', '/hospital/lab/tests', { token: TOKENS.hospLab });
  assert.equal(techQueue.status, 200);
  assert.ok(techQueue.data.tests.some(t => t.id === labOrder.data.test.id));

  const rxOrder = await apiReq('POST', `/hospital/cases/${unassCaseId}/medications`, {
    token: TOKENS.hospDoc2,
    body: { medications: [{ drug_name: 'Hydrocortisone Cream', dosage: '1%', frequency: 'Twice daily', duration_days: 7 }] }
  });
  assert.equal(rxOrder.status, 201);

  const pharmQueue = await apiReq('GET', '/hospital/pharmacy/queue', { token: TOKENS.hospPharmacy });
  assert.equal(pharmQueue.status, 200);
  assert.ok(pharmQueue.data.queue.some(m => m.hospital_case_id === unassCaseId));

  // Doctor completes walk-in after lab/meds (goes to pending_lab/pending_pharmacy or completed) + Reception decline flow
  const patDeclineBook = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: {
      hospital_id: IDS.hospA,
      requested_specialty: 'Cardiology',
      appointment_date: tomorrowStr,
      appointment_time: '16:00',
      reason: 'To be declined by reception'
    }
  });
  assert.equal(patDeclineBook.status, 201);
  const decReqRow = (mem.tables.get('hospital_appointment_requests') || []).find(r => r.hospital_case_id === patDeclineBook.data.booking.id);
  const decRes = await apiReq('POST', `/hospital/appointment-requests/${decReqRow.id}/decision`, {
    token: TOKENS.hospReception,
    body: { decision: 'decline', decline_reason: 'Clinic closed at 16:00' }
  });
  assert.equal(decRes.status, 200);
  assert.equal(decRes.data.request.status, 'declined');
  const declinedCase = (mem.tables.get('hospital_cases') || []).find(c => c.id === patDeclineBook.data.booking.id);
  assert.equal(declinedCase.status, 'cancelled');

  // Verify existing QR Check-in endpoint remains functional (invalid/missing token returns structured 404, not 500)
  const qrCheck = await apiReq('GET', '/public/qr/nonexistent-test-token');
  assert.equal(qrCheck.status, 404);
});

test('3. Online Consultation: catalog doctor isolation, Google Meet, Nursing test routing, and completion', async () => {
  // Catalog must return ONLY platform online doctors (hospital_id === null)
  const catRes = await apiReq('GET', '/catalog', { token: TOKENS.patient });
  assert.equal(catRes.status, 200);
  assert.equal(catRes.data.doctors.length, 2);
  assert.ok(catRes.data.doctors.every(d => [IDS.aloOnlineDoc, IDS.aloOnlineDocOther].includes(d.id)));
  assert.ok(!catRes.data.doctors.some(d => [IDS.hospDoc1, IDS.hospDoc2].includes(d.id)));

  // Staff directory must return ONLY platform staff (hospital_id === null)
  const dirRes = await apiReq('GET', '/staff/directory', { token: TOKENS.aloNurse });
  assert.equal(dirRes.status, 200);
  assert.ok(dirRes.data.every(s => [IDS.aloNurse, IDS.aloOnlineDoc, IDS.aloOnlineDocOther, IDS.aloCoordinator, IDS.aloAdmin].includes(s.id)));

  // Reject past preferred_time and hospital-only doctor selection
  const pastCreate = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Internal Medicine',
      reason: 'Past time check',
      history: { preferred_time: new Date(Date.now() - 3600_000).toISOString() }
    }
  });
  assert.equal(pastCreate.status, 400);

  const hospDocCreate = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Cardiology',
      reason: 'Hospital doctor check',
      history: { preferred_doctor_id: IDS.hospDoc1 }
    }
  });
  assert.equal(hospDocCreate.status, 400);

  // Patient creates Online consultation with future preferred_time and platform doctor
  const futurePref = new Date(Date.now() + 3600_000).toISOString();
  const created = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Internal Medicine',
      reason: 'Persistent dizziness',
      history: { preferred_doctor_id: IDS.aloOnlineDoc, preferred_time: futurePref, symptoms: 'Dizziness for 2 days' }
    }
  });
  assert.equal(created.status, 201);
  const caseId = created.data.id;

  // Rapid duplicate identical submission rejected with 409 DUPLICATE_SUBMISSION
  const dupOnline = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Internal Medicine',
      reason: 'Persistent dizziness'
    }
  });
  assert.equal(dupOnline.status, 409);

  // Nurse confirms payment & assigns online doctor
  assert.equal((await apiReq('POST', `/cases/${caseId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'paid' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${caseId}/assign`, { token: TOKENS.aloNurse, body: { staff_id: IDS.aloOnlineDoc } })).status, 200);

  // Unassigned other online doctor must NOT access this case (403)
  const unauthDocView = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.aloDoctorOther });
  assert.equal(unauthDocView.status, 403);
  const otherDocList = await apiReq('GET', '/cases', { token: TOKENS.aloDoctorOther });
  assert.ok(!otherDocList.data.some(c => c.id === caseId));

  // Invalid Google Meet URL rejected on schedule
  const soonIso = new Date(Date.now() + 3 * 60_000).toISOString();
  const badSched = await apiReq('POST', `/cases/${caseId}/schedule`, {
    token: TOKENS.aloNurse,
    body: { scheduled_at: soonIso, meet_url: 'https://zoom.us/j/12345' }
  });
  assert.equal(badSched.status, 400);

  // Schedule >2h in future -> meet_url hidden outside visibility window; then 30m in future -> visible, joinable=false; then 3m -> joinable=true
  const laterIso = new Date(Date.now() + 3 * 3600_000).toISOString();
  assert.equal((await apiReq('POST', `/cases/${caseId}/schedule`, {
    token: TOKENS.aloNurse,
    body: { scheduled_at: laterIso, meet_url: 'https://meet.google.com/abc-defg-hij' }
  })).status, 200);
  const hiddenMeetView = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.patient });
  assert.equal(hiddenMeetView.data.consultation.meet_url, null);
  assert.equal(hiddenMeetView.data.consultation.joinable, false);

  const midIso = new Date(Date.now() + 30 * 60_000).toISOString();
  await db.from('consultations').update({ scheduled_at: midIso }).eq('case_id', caseId);
  const visibleNotJoinable = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.patient });
  assert.equal(visibleNotJoinable.data.consultation.meet_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(visibleNotJoinable.data.consultation.joinable, false);

  await db.from('consultations').update({ scheduled_at: soonIso }).eq('case_id', caseId);
  const patView = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.patient });
  assert.equal(patView.status, 200);
  assert.equal(patView.data.consultation.meet_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(patView.data.consultation.joinable, true);
  assert.equal(patView.data.consultation.is_tripartite, false);
  assert.equal(patView.data.consultation.doctor_name, 'Dr. Online Telehealth');

  // Patient's GET /cases list also exposes enriched consultation details
  const patCasesList = await apiReq('GET', '/cases', { token: TOKENS.patient });
  const listedOnline = patCasesList.data.find(c => c.id === caseId);
  assert.equal(listedOnline.consultation.doctor_name, 'Dr. Online Telehealth');
  assert.equal(listedOnline.consultation.joinable, true);
  assert.equal(listedOnline.consultation.meet_url, 'https://meet.google.com/abc-defg-hij');

  // Snapshot hospital_lab_tests and hospital_medications counts BEFORE online doctor actions
  const labCountBefore = (mem.tables.get('hospital_lab_tests') || []).length;
  const medCountBefore = (mem.tables.get('hospital_medications') || []).length;

  // Online Doctor starts, recommends tests (MUST go to nursing team ONLY), prescribes online Rx
  assert.equal((await apiReq('POST', `/cases/${caseId}/start`, { token: TOKENS.aloDoctor })).status, 200);
  const recTests = await apiReq('POST', `/cases/${caseId}/recommend-tests`, {
    token: TOKENS.aloDoctor,
    body: { tests: [{ test_name: 'CBC & Ferritin', notes: 'Rule out anemia' }] }
  });
  assert.equal(recTests.status, 201);
  assert.equal(recTests.data.recommended_tests.length, 1);
  assert.equal(recTests.data.recommended_tests[0].routed_to, 'nursing_team');

  const onlineRx = await apiReq('POST', `/cases/${caseId}/prescriptions`, {
    token: TOKENS.aloDoctor,
    body: { prescriptions: [{ drug_name: 'Ferrous Sulfate', dosage: '325mg', frequency: 'Daily', duration: '30 days' }] }
  });
  assert.equal(onlineRx.status, 201);

  // Verify NO direct routing to hospital technician or pharmacy
  assert.equal((mem.tables.get('hospital_lab_tests') || []).length, labCountBefore, 'Online tests must NOT route to hospital_lab_tests');
  assert.equal((mem.tables.get('hospital_medications') || []).length, medCountBefore, 'Online Rx must NOT route to hospital_medications');

  // Verify notification sent to nursing/coordinator team
  const notifs = mem.tables.get('notifications') || [];
  assert.ok(notifs.some(n => n.case_id === caseId && n.event_type === 'ONLINE_TESTS_RECOMMENDED'));

  // Nurse coordinates the recommended test
  const testId = recTests.data.recommended_tests[0].id;
  const nurseAck = await apiReq('PATCH', `/cases/${caseId}/recommend-tests/${testId}`, {
    token: TOKENS.aloNurse,
    body: { status: 'coordinated' }
  });
  assert.equal(nurseAck.status, 200);
  assert.equal(nurseAck.data.recommended_tests[0].status, 'coordinated');

  // Doctor submits final report and nurse releases it
  assert.equal((await apiReq('POST', `/cases/${caseId}/report`, { token: TOKENS.aloDoctor, body: { report: 'Normal findings. Follow up with CBC.' } })).status, 200);
  const relRes = await apiReq('POST', `/cases/${caseId}/release`, { token: TOKENS.aloNurse, body: { final_report_ar: 'نتائج طبيعية، يرجى متابعة تحليل الدم.' } });
  assert.equal(relRes.status, 200);

  // Completed case hides live meet_url from patient and sets joinable=false
  const patFinal = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.patient });
  assert.equal(patFinal.data.status, 'COMPLETED');
  assert.equal(patFinal.data.report_released, true);
  assert.equal(patFinal.data.prescriptions.length, 1);
  assert.equal(patFinal.data.history.recommended_tests[0].status, 'coordinated');
  assert.equal(patFinal.data.consultation.meet_url, null);
  assert.equal(patFinal.data.consultation.joinable, false);
});

test('4. International Medical Opinion & RBAC boundaries preserved', async () => {
  // Patient submits GMO case
  const gmo = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'GMO',
      specialty: 'Cardiology',
      purpose: 'Diagnosis Confirmation',
      reason: 'Need international second opinion on angiogram'
    }
  });
  assert.equal(gmo.status, 201);
  assert.equal((await apiReq('POST', `/cases/${gmo.data.id}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'ok' } })).status, 200);

  // Dispatch multi-round international review (with de-identified consent + compulsory question)
  const dispatch = await apiReq('POST', `/cases/${gmo.data.id}/reviews/dispatch`, {
    token: TOKENS.aloNurse,
    body: {
      specialist_id: IDS.intlSpec,
      specialist_name: 'Prof. Global Heart',
      specialist_phone: '+4915111111111',
      deidentified_consent: true,
      questions: ['Confirm whether angiogram indicates stenting vs medical therapy.'],
      translated_reason_en: 'Patient requests second opinion on coronary angiogram findings.',
      request_type: 'fresh_case',
      request_note: 'Please review.'
    }
  });
  assert.equal(dispatch.status, 201);
  assert.ok(dispatch.data.review_url.includes('/review/'));

  // International consultant opens & submits opinion via magic link
  const revToken = dispatch.data.review_url.split('/review/')[1];
  const openRev = await apiReq('GET', `/review/${revToken}`);
  assert.equal(openRev.status, 200);
  const subRev = await apiReq('POST', `/review/${revToken}/submit`, {
    body: {
      clinical_findings: 'Left anterior descending artery shows moderate stenosis without critical occlusion on provided angiogram report.',
      diagnostic_assessment: 'Stable coronary artery disease.',
      recommendations: 'Continue optimal medical therapy with close cardiology follow-up and lipid control.',
      follow_up_guidance: 'Repeat stress test in 3 months.',
      decision_chips: { agreement: 'agrees_with_preliminary', path: 'medical_therapy', urgency: 'routine' },
      question_answers: ['Optimal medical therapy is preferred initially over immediate stenting.']
    }
  });
  assert.equal(subRev.status, 200);

  // RBAC isolation checks
  assert.equal((await apiReq('GET', '/hospital/cases', { token: TOKENS.patient })).status, 403);
  assert.equal((await apiReq('GET', '/hospital/cases', { token: TOKENS.aloNurse })).status, 403);
  assert.equal((await apiReq('GET', '/staff/intl-opinions', { token: TOKENS.hospDoc1 })).status, 403);
  assert.equal((await apiReq('POST', '/walkin-bookings', { token: TOKENS.aloNurse, body: {} })).status, 403);
});

test('5. Finding 1: Remote cases API authorization rejects hospital-tenant accounts', async () => {
  const existingOnlineCase = (mem.tables.get('cases') || []).find(c => c.service_subtype === 'ONLINE');
  assert.ok(existingOnlineCase, 'Expected an existing remote online case from Test 3');

  // Platform patient and authorized platform doctor can access remote cases
  assert.equal((await apiReq('GET', '/cases', { token: TOKENS.patient })).status, 200);
  assert.equal((await apiReq('GET', `/cases/${existingOnlineCase.id}`, { token: TOKENS.patient })).status, 200);
  const docCases = await apiReq('GET', '/cases', { token: TOKENS.aloDoctor });
  assert.equal(docCases.status, 200);
  assert.ok(docCases.data.some(c => c.id === existingOnlineCase.id));
  assert.equal((await apiReq('GET', `/cases/${existingOnlineCase.id}`, { token: TOKENS.aloDoctor })).status, 200);
  assert.equal((await apiReq('GET', `/cases/${existingOnlineCase.id}`, { token: TOKENS.aloDoctorOther })).status, 403);

  // All hospital-tenant roles (including hospital doctor, hospital_admin, reception, lab, pharmacy) get 403 on list & detail
  for (const [label, tok] of [
    ['hospDoc1', TOKENS.hospDoc1],
    ['hospAdmin', TOKENS.hospAdmin],
    ['hospReception', TOKENS.hospReception],
    ['hospLab', TOKENS.hospLab],
    ['hospPharmacy', TOKENS.hospPharmacy]
  ]) {
    const listRes = await apiReq('GET', '/cases', { token: tok });
    assert.equal(listRes.status, 403, `${label} must get 403 on GET /cases`);
    assert.equal(listRes.data?.code, 'HOSPITAL_TENANT_FORBIDDEN');

    const detailRes = await apiReq('GET', `/cases/${existingOnlineCase.id}`, { token: tok });
    assert.equal(detailRes.status, 403, `${label} must get 403 on GET /cases/:id`);
    assert.equal(detailRes.data?.code, 'HOSPITAL_TENANT_FORBIDDEN');
  }
});

test('6. Finding 2: Hospital doctor single-case authorization & cross-tenant isolation', async () => {
  // Create a fresh assigned case for hospDoc1 and an unassigned case in hospA via reception
  const patRes = await db.from('hospital_patients').insert({
    hospital_id: IDS.hospA,
    full_name: 'F2 Walkin Patient',
    phone: '+966522222222',
    gender: 'MALE'
  }).select().single();
  assert.ok(patRes.data?.id);

  const assignedCreate = await apiReq('POST', '/hospital/cases', {
    token: TOKENS.hospReception,
    body: {
      hospital_patient_id: patRes.data.id,
      assigned_doctor_id: IDS.hospDoc1,
      requested_specialty: 'Cardiology',
      case_summary: 'Palpitations for 3 days',
      patient_question: 'Chest fluttering after exercise'
    }
  });
  assert.equal(assignedCreate.status, 201);
  const assignedCaseId = assignedCreate.data.case.id;

  const unassignedCreate = await apiReq('POST', '/hospital/cases', {
    token: TOKENS.hospReception,
    body: {
      hospital_patient_id: patRes.data.id,
      requested_specialty: 'Cardiology',
      case_summary: 'Unassigned walk-in complaint'
    }
  });
  assert.equal(unassignedCreate.status, 201);
  const unassignedCaseId = unassignedCreate.data.case.id;

  // Assigned doctor (hospDoc1) succeeds on GET, opinion, lab, medication
  assert.equal((await apiReq('GET', `/hospital/cases/${assignedCaseId}`, { token: TOKENS.hospDoc1 })).status, 200);
  assert.equal((await apiReq('POST', `/hospital/cases/${assignedCaseId}/opinion`, {
    token: TOKENS.hospDoc1,
    body: { doctor_opinion: 'Order ECG and Troponin.' }
  })).status, 200);
  assert.equal((await apiReq('POST', '/hospital/lab/tests', {
    token: TOKENS.hospDoc1,
    body: { hospital_case_id: assignedCaseId, test_name: 'Troponin I', specimen_type: 'Blood', priority: 'urgent' }
  })).status, 201);
  assert.equal((await apiReq('POST', `/hospital/cases/${assignedCaseId}/medications`, {
    token: TOKENS.hospDoc1,
    body: { medications: [{ drug_name: 'Bisoprolol', dosage: '2.5mg', frequency: 'Once daily', duration_days: 14 }] }
  })).status, 201);

  // Another doctor in SAME hospital (hospDoc2) gets 403 on all 4 endpoints for hospDoc1's case
  assert.equal((await apiReq('GET', `/hospital/cases/${assignedCaseId}`, { token: TOKENS.hospDoc2 })).status, 403);
  assert.equal((await apiReq('POST', `/hospital/cases/${assignedCaseId}/opinion`, {
    token: TOKENS.hospDoc2,
    body: { doctor_opinion: 'Unauthorized edit' }
  })).status, 403);
  assert.equal((await apiReq('POST', '/hospital/lab/tests', {
    token: TOKENS.hospDoc2,
    body: { hospital_case_id: assignedCaseId, test_name: 'CBC', specimen_type: 'Blood' }
  })).status, 403);
  assert.equal((await apiReq('POST', `/hospital/cases/${assignedCaseId}/medications`, {
    token: TOKENS.hospDoc2,
    body: { medications: [{ drug_name: 'Aspirin', dosage: '81mg', frequency: 'Daily', duration_days: 7 }] }
  })).status, 403);

  // Any doctor gets 403 on UNASSIGNED case
  assert.equal((await apiReq('GET', `/hospital/cases/${unassignedCaseId}`, { token: TOKENS.hospDoc1 })).status, 403);
  assert.equal((await apiReq('POST', `/hospital/cases/${unassignedCaseId}/opinion`, {
    token: TOKENS.hospDoc1,
    body: { doctor_opinion: 'Should fail on unassigned' }
  })).status, 403);
  assert.equal((await apiReq('POST', '/hospital/lab/tests', {
    token: TOKENS.hospDoc1,
    body: { hospital_case_id: unassignedCaseId, test_name: 'CBC' }
  })).status, 403);
  assert.equal((await apiReq('POST', `/hospital/cases/${unassignedCaseId}/medications`, {
    token: TOKENS.hospDoc1,
    body: { medications: [{ drug_name: 'Aspirin', dosage: '81mg', frequency: 'Daily', duration_days: 7 }] }
  })).status, 403);

  // Reception and hospital_admin retain tenant-level access to both assigned & unassigned cases
  assert.equal((await apiReq('GET', `/hospital/cases/${assignedCaseId}`, { token: TOKENS.hospReception })).status, 200);
  assert.equal((await apiReq('GET', `/hospital/cases/${unassignedCaseId}`, { token: TOKENS.hospReception })).status, 200);
  assert.equal((await apiReq('GET', `/hospital/cases/${assignedCaseId}`, { token: TOKENS.hospAdmin })).status, 200);
  assert.equal((await apiReq('GET', `/hospital/cases/${unassignedCaseId}`, { token: TOKENS.hospAdmin })).status, 200);

  // Cross-hospital access remains blocked (404)
  assert.equal((await apiReq('GET', `/hospital/cases/${assignedCaseId}`, { token: TOKENS.hospBDoc })).status, 404);

  // Hospital document upload authorization
  const uploadDoc = (caseId, token) => {
    const fd = new FormData();
    fd.append('category', 'clinical_note');
    fd.append('file', new Blob(['%PDF-1.4\n%auth-test'], { type: 'application/pdf' }), 'clinic-note.pdf');
    return apiReq('POST', `/hospital/cases/${caseId}/documents`, { token, formData: fd });
  };
  assert.equal((await uploadDoc(assignedCaseId, TOKENS.hospDoc1)).status, 201, 'Assigned doctor upload must succeed');
  assert.equal((await uploadDoc(assignedCaseId, TOKENS.hospDoc2)).status, 403, 'Other same-hospital doctor upload must be rejected (403)');
  assert.equal((await uploadDoc(unassignedCaseId, TOKENS.hospDoc1)).status, 403, 'Unassigned case upload by doctor must be rejected (403)');
  assert.equal((await uploadDoc(assignedCaseId, TOKENS.hospBDoc)).status, 404, 'Cross-hospital doctor upload must be rejected (404)');
});

test('7. Finding 3: Terminal-state clinical write guards & Meet URL visibility for doctors', async () => {
  // Fresh online consultation case assigned to aloOnlineDoc
  const patRes = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Internal Medicine',
      doctor_id: IDS.aloOnlineDoc,
      preferred_date: tomorrowStr,
      preferred_time: '16:00',
      reason: 'Finding 3 terminal protection test'
    }
  });
  assert.equal(patRes.status, 201);
  const f3CaseId = patRes.data.id;

  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'paid' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/assign`, { token: TOKENS.aloNurse, body: { staff_id: IDS.aloOnlineDoc } })).status, 200);

  const nowSoon = new Date(Date.now() + 3 * 60_000).toISOString();
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/schedule`, {
    token: TOKENS.aloNurse,
    body: { scheduled_at: nowSoon, meet_url: 'https://meet.google.com/xyz-abcd-efg' }
  })).status, 200);

  // Active IN_PROGRESS state: doctor sees Meet URL, joinable=true, and clinical writes succeed
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/start`, { token: TOKENS.aloDoctor })).status, 200);
  const activeDocView = await apiReq('GET', `/cases/${f3CaseId}`, { token: TOKENS.aloDoctor });
  assert.equal(activeDocView.status, 200);
  assert.equal(activeDocView.data.consultation.meet_url, 'https://meet.google.com/xyz-abcd-efg');
  assert.equal(activeDocView.data.consultation.joinable, true);

  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/notes`, {
    token: TOKENS.aloDoctor,
    body: { diagnosis: 'Mild dehydration', plan: 'Oral hydration' }
  })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/recommend-tests`, {
    token: TOKENS.aloDoctor,
    body: { tests: [{ test_name: 'Electrolytes', notes: 'Baseline check' }] }
  })).status, 201);
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/prescriptions`, {
    token: TOKENS.aloDoctor,
    body: { prescriptions: [{ drug_name: 'ORS Sachets', dosage: '1 packet', frequency: 'PRN', duration: '5 days' }] }
  })).status, 201);

  // REPORT_SUBMITTED state: doctor loses live Meet URL & joinable=false
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/report`, {
    token: TOKENS.aloDoctor,
    body: { report: 'Maintain hydration and monitor electrolytes.' }
  })).status, 200);
  const repDocView = await apiReq('GET', `/cases/${f3CaseId}`, { token: TOKENS.aloDoctor });
  assert.equal(repDocView.status, 200);
  assert.equal(repDocView.data.status, 'REPORT_SUBMITTED');
  assert.equal(repDocView.data.consultation.meet_url, null);
  assert.equal(repDocView.data.consultation.joinable, false);

  // COMPLETED state: doctor loses Meet URL and clinical writes are rejected with 409 CASE_TERMINAL
  assert.equal((await apiReq('POST', `/cases/${f3CaseId}/release`, {
    token: TOKENS.aloNurse,
    body: { final_report_ar: 'حافظ على الترطيب.' }
  })).status, 200);
  const compDocView = await apiReq('GET', `/cases/${f3CaseId}`, { token: TOKENS.aloDoctor });
  assert.equal(compDocView.data.status, 'COMPLETED');
  assert.equal(compDocView.data.consultation.meet_url, null);
  assert.equal(compDocView.data.consultation.joinable, false);

  for (const [ep, body] of [
    [`/cases/${f3CaseId}/notes`, { diagnosis: 'Late note' }],
    [`/cases/${f3CaseId}/prescriptions`, { prescriptions: [{ drug_name: 'Late Drug', dosage: '1mg' }] }],
    [`/cases/${f3CaseId}/recommend-tests`, { tests: [{ test_name: 'Late Test' }] }]
  ]) {
    const res = await apiReq('POST', ep, { token: TOKENS.aloDoctor, body });
    assert.equal(res.status, 409, `${ep} must reject COMPLETED case with 409`);
    assert.equal(res.data?.code, 'CASE_TERMINAL');
  }

  // CANCELLED state: create & cancel via DB status check, confirm doctor meet_url stripped and writes return 409
  const cancelCaseRes = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Cardiology',
      doctor_id: IDS.aloOnlineDoc,
      preferred_date: tomorrowStr,
      preferred_time: '17:00',
      reason: 'Cancelled case terminal test'
    }
  });
  assert.equal(cancelCaseRes.status, 201);
  const cancelId = cancelCaseRes.data.id;
  assert.equal((await apiReq('POST', `/cases/${cancelId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'ok' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${cancelId}/assign`, { token: TOKENS.aloNurse, body: { staff_id: IDS.aloOnlineDoc } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${cancelId}/schedule`, {
    token: TOKENS.aloNurse,
    body: { scheduled_at: nowSoon, meet_url: 'https://meet.google.com/can-cell-edf' }
  })).status, 200);
  await db.from('cases').update({ status: 'CANCELLED' }).eq('id', cancelId);

  const cancDocView = await apiReq('GET', `/cases/${cancelId}`, { token: TOKENS.aloDoctor });
  assert.equal(cancDocView.status, 200);
  assert.equal(cancDocView.data.consultation.meet_url, null);
  assert.equal(cancDocView.data.consultation.joinable, false);

  const cancPatView = await apiReq('GET', `/cases/${cancelId}`, { token: TOKENS.patient });
  assert.equal(cancPatView.status, 200);
  assert.equal(cancPatView.data.consultation.meet_url, null);
  assert.equal(cancPatView.data.consultation.joinable, false);

  for (const [ep, body] of [
    [`/cases/${cancelId}/notes`, { diagnosis: 'Cancelled note' }],
    [`/cases/${cancelId}/prescriptions`, { prescriptions: [{ drug_name: 'Cancelled Drug', dosage: '1mg' }] }],
    [`/cases/${cancelId}/recommend-tests`, { tests: [{ test_name: 'Cancelled Test' }] }]
  ]) {
    const res = await apiReq('POST', ep, { token: TOKENS.aloDoctor, body });
    assert.equal(res.status, 409, `${ep} must reject CANCELLED case with 409`);
    assert.equal(res.data?.code, 'CASE_TERMINAL');
  }

  // FOLLOW_UP terminal state (REPORT_SUBMITTED -> COMPLETED -> FOLLOW_UP via submitReport follow_up_recommended: true)
  const fuRes = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: {
      service_type: 'CONSULTATION',
      service_subtype: 'ONLINE',
      specialty: 'Internal Medicine',
      doctor_id: IDS.aloOnlineDoc,
      preferred_date: tomorrowStr,
      preferred_time: '18:00',
      reason: 'FOLLOW_UP terminal protection test'
    }
  });
  assert.equal(fuRes.status, 201);
  const fuId = fuRes.data.id;
  assert.equal((await apiReq('POST', `/cases/${fuId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'ok' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${fuId}/assign`, { token: TOKENS.aloNurse, body: { staff_id: IDS.aloOnlineDoc } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${fuId}/schedule`, {
    token: TOKENS.aloNurse,
    body: { scheduled_at: nowSoon, meet_url: 'https://meet.google.com/fol-lowu-pab' }
  })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${fuId}/start`, { token: TOKENS.aloDoctor })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${fuId}/report`, {
    token: TOKENS.aloDoctor,
    body: {
      report: 'Needs follow-up lab review in 2 weeks.',
      follow_up_recommended: true,
      follow_up_timeframe: '2 weeks',
      follow_up_type: 'ONLINE',
      follow_up_reason: 'Review lab trend'
    }
  })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${fuId}/release`, {
    token: TOKENS.aloNurse,
    body: { final_report_ar: 'يوصى بمتابعة النتائج بعد أسبوعين.' }
  })).status, 200);

  const fuDocView = await apiReq('GET', `/cases/${fuId}`, { token: TOKENS.aloDoctor });
  assert.equal(fuDocView.status, 200);
  assert.equal(fuDocView.data.status, 'FOLLOW_UP');
  assert.equal(fuDocView.data.consultation.meet_url, null);
  assert.equal(fuDocView.data.consultation.joinable, false);

  for (const [ep, body] of [
    [`/cases/${fuId}/notes`, { diagnosis: 'Follow-up terminal note' }],
    [`/cases/${fuId}/prescriptions`, { prescriptions: [{ drug_name: 'Closed-state Drug', dosage: '1mg' }] }],
    [`/cases/${fuId}/recommend-tests`, { tests: [{ test_name: 'Closed-state Test' }] }]
  ]) {
    const res = await apiReq('POST', ep, { token: TOKENS.aloDoctor, body });
    assert.equal(res.status, 409, `${ep} must reject FOLLOW_UP closed case with 409`);
    assert.equal(res.data?.code, 'CASE_TERMINAL');
  }
});

test('8. External communication safety: Telegram, SMTP mailService, WhatsApp, background jobs', async () => {
  const prevTgEnabled = process.env.TELEGRAM_DEBUG_ENABLED;
  const prevTgToken = process.env.TELEGRAM_DEBUG_BOT_TOKEN;
  const prevTgChat = process.env.TELEGRAM_DEBUG_CHAT_ID;
  const prevEnv = process.env.NODE_ENV;

  try {
    // 1. In NODE_ENV=test, Telegram is always blocked even if TELEGRAM_DEBUG_ENABLED='true'
    process.env.TELEGRAM_DEBUG_ENABLED = 'true';
    process.env.TELEGRAM_DEBUG_BOT_TOKEN = 'test-token-not-real';
    process.env.TELEGRAM_DEBUG_CHAT_ID = 'test-chat-id';
    assert.equal(getTelegramConfig().enabled, false);
    const tgBlocked = await sendTelegramDebug('should be blocked in test');
    assert.equal(tgBlocked.skipped, true);
    assert.equal(tgBlocked.reason, 'blocked_in_test');

    // 2. Outside test, Telegram stays disabled by default and never falls back to hardcoded secrets
    process.env.NODE_ENV = 'development';
    delete process.env.TELEGRAM_DEBUG_ENABLED;
    delete process.env.TELEGRAM_DEBUG_BOT_TOKEN;
    delete process.env.TELEGRAM_DEBUG_CHAT_ID;
    assert.equal(getTelegramConfig().enabled, false);
    assert.equal((await sendTelegramDebug('default disabled')).reason, 'disabled');

    process.env.TELEGRAM_DEBUG_ENABLED = 'true';
    const tgMissingCreds = await sendTelegramDebug('missing creds');
    assert.equal(tgMissingCreds.skipped, true);
    assert.ok(tgMissingCreds.error?.includes('not configured'));

    // 3. Mail service in NODE_ENV=test uses in-memory mock transport (never opens SMTP socket)
    process.env.NODE_ENV = 'test';
    clearMockSentEmails();
    assert.equal(await verifySmtpConnection(), true);
    await sendStaffActivationEmail({
      to: 'newstaff@alodoc.online',
      fullName: 'Test Staff',
      role: 'nurse',
      token: 'tok-abc-123'
    });
    const outbox = getMockSentEmails();
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].to, 'newstaff@alodoc.online');

    // 4. Outside test/mock without SMTP credentials, mailService fails closed (503 SMTP_NOT_CONFIGURED)
    process.env.NODE_ENV = 'production';
    delete process.env.ENABLE_MOCK_MAIL;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    assert.throws(() => getMailTransporter(), (err) => err?.code === 'SMTP_NOT_CONFIGURED' && err?.status === 503);

    // 5. WhatsApp & background scheduler stay safe in NODE_ENV=test
    process.env.NODE_ENV = 'test';
    assert.equal(whatsappMode({ otpEnabled: true, notifyEnabled: true, phoneNumberId: '1', token: 'x' }, 'notify'), 'mock');
    assert.equal(isBackgroundJobsDisabled(), true);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevTgEnabled !== undefined) process.env.TELEGRAM_DEBUG_ENABLED = prevTgEnabled; else delete process.env.TELEGRAM_DEBUG_ENABLED;
    if (prevTgToken !== undefined) process.env.TELEGRAM_DEBUG_BOT_TOKEN = prevTgToken; else delete process.env.TELEGRAM_DEBUG_BOT_TOKEN;
    if (prevTgChat !== undefined) process.env.TELEGRAM_DEBUG_CHAT_ID = prevTgChat; else delete process.env.TELEGRAM_DEBUG_CHAT_ID;
  }
});

test('9. Platform case enhancement auth, unreleased PDF/draft protection, and magic-link document privacy', async () => {
  // Create GMO case
  const gmoRes = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: { service_type: 'GMO', specialty: 'Cardiology', purpose: 'Second Opinion', reason: 'Section 4 & 5 verification' }
  });
  assert.equal(gmoRes.status, 201);
  const caseId = gmoRes.data.id;

  // Seed reports-request (pending, non-expired) and an expired reports-request + case documents
  const reqId = crypto.randomUUID();
  const rawPubReqTok = crypto.randomBytes(24).toString('hex'); // 48 chars
  const rawExpiredPubReqTok = crypto.randomBytes(24).toString('hex');
  await db.from('case_reports_requests').insert([
    {
      id: reqId,
      case_id: caseId,
      token_hash: hashToken(rawPubReqTok),
      token_expires_at: new Date(Date.now() + 86400_000).toISOString(),
      status: 'pending',
      items: [{ id: 'it-1', label: 'MRI Report', category: 'Radiology', required: true, status: 'pending' }]
    },
    {
      id: crypto.randomUUID(),
      case_id: caseId,
      token_hash: hashToken(rawExpiredPubReqTok),
      token_expires_at: new Date(Date.now() - 60_000).toISOString(),
      status: 'pending',
      items: [{ id: 'it-exp', label: 'Expired Upload', category: 'Other', required: true, status: 'pending' }]
    }
  ]);

  // Platform auth checks on /cases/:id/* enhancements & /refer-to-hospital
  assert.equal((await apiReq('POST', `/cases/${caseId}/ai-summary/generate`, {})).status, 401);
  assert.equal((await apiReq('PATCH', `/cases/${caseId}/reports-requests/${reqId}/item`, {
    token: TOKENS.patient,
    body: { item_index: 0, status: 'received' }
  })).status, 403);
  assert.equal((await apiReq('GET', `/cases/${caseId}/reviews`, { token: TOKENS.patient })).status, 403);
  assert.equal((await apiReq('GET', `/cases/${caseId}/reports-requests`, { token: TOKENS.patient })).status, 200);

  for (const hTok of [TOKENS.hospDoc1, TOKENS.hospReception, TOKENS.hospAdmin]) {
    assert.equal((await apiReq('GET', `/cases/${caseId}/reports-requests`, { token: hTok })).status, 403);
    assert.equal((await apiReq('GET', `/cases/${caseId}/reviews`, { token: hTok })).status, 403);
    assert.equal((await apiReq('GET', `/cases/${caseId}/report/pdf`, { token: hTok })).status, 403);
    assert.equal((await apiReq('POST', `/cases/${caseId}/refer-to-hospital`, { token: hTok, body: { hospital_id: IDS.hospA } })).status, 403);
  }

  // Authorized platform staff
  assert.equal((await apiReq('PATCH', `/cases/${caseId}/reports-requests/${reqId}/item`, {
    token: TOKENS.aloNurse,
    body: { item_index: 0, status: 'received' }
  })).status, 200);
  assert.equal((await apiReq('GET', `/cases/${caseId}/reviews`, { token: TOKENS.aloCoordinator })).status, 200);
  assert.equal((await apiReq('GET', `/cases/${caseId}/reviews`, { token: TOKENS.aloAdmin })).status, 200);

  // Unreleased report PDF & JSON draft fields hidden from patient before release
  assert.equal((await apiReq('GET', `/cases/${caseId}/report/pdf`, { token: TOKENS.patient })).status, 403);
  await db.from('cases').update({
    final_report_en: 'Internal Draft EN',
    final_report_ar: 'مسودة داخلية',
    ai_summary_en: 'Internal AI Draft',
    ai_summary_status: 'draft'
  }).eq('id', caseId);
  const patPreRel = await apiReq('GET', `/cases/${caseId}`, { token: TOKENS.patient });
  assert.equal(patPreRel.status, 200);
  assert.equal(patPreRel.data.final_report_en, null);
  assert.equal(patPreRel.data.final_report_ar, null);
  assert.equal(patPreRel.data.ai_summary_en, null);

  // Public reports-request upload rejects expired tokens & disallowed file extensions
  const expFd = new FormData();
  expFd.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'report.pdf');
  assert.equal((await apiReq('POST', `/public/reports-request/${rawExpiredPubReqTok}/upload`, { formData: expFd })).status, 403);

  const badExtFd = new FormData();
  badExtFd.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  assert.equal((await apiReq('POST', `/public/reports-request/${rawPubReqTok}/upload`, { formData: badExtFd })).status, 400);

  // Magic-link document privacy: /review/:token/documents/:docId
  const deidDoc = await db.from('documents').insert({
    case_id: caseId, uploader_role: 'nurse', category: 'De-identified Medical Report', is_deidentified: true,
    file_name: 'summary-deid.pdf', file_type: 'application/pdf', file_size: 10, storage_path: `${caseId}/deid.pdf`, is_deleted: false
  }).select().single();
  const idDoc = await db.from('documents').insert({
    case_id: caseId, uploader_role: 'patient', category: 'ID Document', is_deidentified: false,
    file_name: 'passport.pdf', file_type: 'application/pdf', file_size: 10, storage_path: `${caseId}/passport.pdf`, is_deleted: false
  }).select().single();
  const otherCaseDoc = await db.from('documents').insert({
    case_id: crypto.randomUUID(), uploader_role: 'nurse', category: 'De-identified Medical Report', is_deidentified: true,
    file_name: 'other.pdf', file_type: 'application/pdf', file_size: 10, storage_path: 'other/other.pdf', is_deleted: false
  }).select().single();

  assert.equal((await apiReq('POST', `/cases/${caseId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'paid' } })).status, 200);
  const disp = await apiReq('POST', `/cases/${caseId}/reviews/dispatch`, {
    token: TOKENS.aloNurse,
    body: {
      specialist_id: IDS.intlSpec,
      specialist_name: 'Prof. Privacy Test',
      specialist_phone: '+4915122222222',
      deidentified_consent: true,
      questions: ['Assess MRI findings.'],
      translated_reason_en: 'Translated MRI summary'
    }
  });
  assert.equal(disp.status, 201);
  const revToken = disp.data.review_url.split('/review/')[1];

  assert.equal((await apiReq('GET', `/review/${revToken}/documents/${deidDoc.data.id}`)).status, 200);
  assert.equal((await apiReq('GET', `/review/${revToken}/documents/${idDoc.data.id}`)).status, 404);
  assert.equal((await apiReq('GET', `/review/${revToken}/documents/${otherCaseDoc.data.id}`)).status, 404);
  assert.equal((await apiReq('GET', `/review/${'a'.repeat(48)}/documents/${deidDoc.data.id}`)).status, 403);

  // Expired review token rejected with 403
  const expRevTok = crypto.randomBytes(24).toString('hex');
  await db.from('case_reviews').insert({
    case_id: caseId,
    round_number: 2,
    specialist_name: 'Expired Doc',
    magic_token_hash: hashToken(expRevTok),
    token_expires_at: new Date(Date.now() - 60_000).toISOString(),
    status: 'dispatched'
  });
  assert.equal((await apiReq('GET', `/review/${expRevTok}/documents/${deidDoc.data.id}`)).status, 403);

  // Bridge 2 document privacy: /review/intl/:token/documents/:docId
  const hCase = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospA, hospital_patient_id: crypto.randomUUID(), case_number: 'HC-INTL-1', checkin_code: 'INTL01',
    status: 'new', arrival_status: 'scheduled', assigned_doctor_id: IDS.hospDoc1, requested_specialty: 'Cardiology'
  }).select().single();
  const hAllowedDoc = await db.from('hospital_documents').insert({
    hospital_id: IDS.hospA, hospital_case_id: hCase.data.id, category: 'lab_report', file_name: 'cbc.pdf',
    file_type: 'application/pdf', storage_path: 'hosp/cbc.pdf', is_deleted: false
  }).select().single();
  const hDisallowedDoc = await db.from('hospital_documents').insert({
    hospital_id: IDS.hospA, hospital_case_id: hCase.data.id, category: 'id_document', file_name: 'national-id.pdf',
    file_type: 'application/pdf', storage_path: 'hosp/id.pdf', is_deleted: false
  }).select().single();
  const hOtherDoc = await db.from('hospital_documents').insert({
    hospital_id: IDS.hospA, hospital_case_id: crypto.randomUUID(), category: 'lab_report', file_name: 'other.pdf',
    file_type: 'application/pdf', storage_path: 'hosp/other.pdf', is_deleted: false
  }).select().single();

  const intlTok = crypto.randomBytes(24).toString('hex');
  const expIntlTok = crypto.randomBytes(24).toString('hex');
  await db.from('international_opinion_requests').insert([
    {
      hospital_id: IDS.hospA, hospital_case_id: hCase.data.id, requesting_doctor_id: IDS.hospDoc1,
      specialty: 'Cardiology', clinical_question: 'Review CBC', status: 'dispatched',
      magic_token_hash: hashToken(intlTok), token_expires_at: new Date(Date.now() + 86400_000).toISOString()
    },
    {
      hospital_id: IDS.hospA, hospital_case_id: hCase.data.id, requesting_doctor_id: IDS.hospDoc1,
      specialty: 'Cardiology', clinical_question: 'Expired', status: 'dispatched',
      magic_token_hash: hashToken(expIntlTok), token_expires_at: new Date(Date.now() - 60_000).toISOString()
    }
  ]);

  assert.equal((await apiReq('GET', `/review/intl/${intlTok}/documents/${hAllowedDoc.data.id}`)).status, 200);
  assert.equal((await apiReq('GET', `/review/intl/${intlTok}/documents/${hDisallowedDoc.data.id}`)).status, 404);
  assert.equal((await apiReq('GET', `/review/intl/${intlTok}/documents/${hOtherDoc.data.id}`)).status, 404);
  assert.equal((await apiReq('GET', `/review/intl/${'b'.repeat(48)}/documents/${hAllowedDoc.data.id}`)).status, 403);
  assert.equal((await apiReq('GET', `/review/intl/${expIntlTok}/documents/${hAllowedDoc.data.id}`)).status, 403);

  // Release flow: missing final_report_ar rejects 400 WITHOUT mutating consultations.released_at, then valid release unlocks patient PDF
  const onlineCase = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: { service_type: 'CONSULTATION', service_subtype: 'ONLINE', specialty: 'Internal Medicine', reason: 'Release atomic check' }
  });
  const oId = onlineCase.data.id;
  assert.equal((await apiReq('POST', `/cases/${oId}/confirm-payment`, { token: TOKENS.aloNurse, body: { note: 'ok' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${oId}/assign`, { token: TOKENS.aloNurse, body: { staff_id: IDS.aloOnlineDoc } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${oId}/report`, { token: TOKENS.aloDoctor, body: { report: 'Clear findings' } })).status, 200);
  assert.equal((await apiReq('POST', `/cases/${oId}/release`, { token: TOKENS.aloNurse, body: {} })).status, 400);
  const { data: consAfterFail } = await db.from('consultations').select().eq('case_id', oId).single();
  assert.equal(consAfterFail.released_at ?? null, null, 'Failed release must not mutate consultations.released_at');

  assert.equal((await apiReq('POST', `/cases/${oId}/release`, { token: TOKENS.aloNurse, body: { final_report_ar: 'نتائج سليمة' } })).status, 200);
  const patPdf = await apiReq('GET', `/cases/${oId}/report/pdf`, { token: TOKENS.patient });
  assert.equal(patPdf.status, 200);
  assert.ok(String(patPdf.data).startsWith('%PDF-'));
});

test('10. Public case tracker, SSE stream redaction, PDF completion gate, and rate limiting', async () => {
  const pat = await db.from('hospital_patients').insert({ hospital_id: IDS.hospA, full_name: 'Tracker Patient Secret', phone: '+966533333333' }).select().single();
  const activeCase = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospA, hospital_patient_id: pat.data.id, case_number: 'HC-PUB-1', checkin_code: 'PUB111',
    status: 'new', arrival_status: 'arrived', queue_number: 'A-010', assigned_doctor_id: IDS.hospDoc1,
    requested_specialty: 'Cardiology', doctor_opinion: 'TOP_SECRET_CLINICAL_NOTE'
  }).select().single();
  const cancelledCase = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospA, hospital_patient_id: pat.data.id, case_number: 'HC-PUB-2', checkin_code: 'PUB222',
    status: 'cancelled', arrival_status: 'scheduled', doctor_opinion: 'Cancelled opinion'
  }).select().single();

  // Active case: GET /public/case/:code & /stream redact doctor_opinion; PDF blocked (403)
  const pubGet = await apiReq('GET', '/public/case/PUB111');
  assert.equal(pubGet.status, 200);
  assert.equal(pubGet.data.case.report_available, false);
  assert.equal(pubGet.data.case.doctor_opinion, undefined);
  assert.equal((await apiReq('GET', '/public/case/PUB111/report/pdf')).status, 403);
  assert.equal((await apiReq('GET', '/public/case/PUB222/report/pdf')).status, 403);

  // Verify SSE initial chunk omits doctor_opinion & hospital_patient_id
  const ac = new AbortController();
  const sseRes = await fetch(`${baseUrl}/public/case/PUB111/stream`, { signal: ac.signal });
  assert.equal(sseRes.status, 200);
  assert.ok(sseRes.headers.get('ratelimit-limit'));
  const reader = sseRes.body.getReader();
  const { value } = await reader.read();
  ac.abort();
  const sseText = new TextDecoder().decode(value);
  assert.ok(sseText.includes('PUB111'));
  assert.ok(!sseText.includes('TOP_SECRET_CLINICAL_NOTE'));
  assert.ok(!sseText.includes(pat.data.id));

  // Complete the case -> public PDF now succeeds (200)
  await db.from('hospital_cases').update({ status: 'completed', arrival_status: 'done' }).eq('id', activeCase.data.id);
  const donePdf = await apiReq('GET', '/public/case/PUB111/report/pdf');
  assert.equal(donePdf.status, 200);
  assert.ok(String(donePdf.data).startsWith('%PDF-'));
  assert.equal((await apiReq('GET', '/public/case/BAD999')).status, 404);

  // Rate limit verification on /public/kiosk/:pin using isolated client IP header
  let hit429 = false;
  for (let i = 0; i < 65; i++) {
    const r = await apiReq('GET', '/public/kiosk/111111', { headers: { 'X-Forwarded-For': '198.51.100.77' } });
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Expected rate limiter on /public/kiosk/:pin to return 429');
});

test('11. Hospital doctor ?doctor_id override guard, arrival authorization, and concurrent appointment decisions', async () => {
  const pat = await db.from('hospital_patients').insert({ hospital_id: IDS.hospA, full_name: 'F78 Patient', phone: '+966544444444' }).select().single();
  const cDoc1 = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospA, hospital_patient_id: pat.data.id, case_number: 'HC-F7-1', checkin_code: 'F7DOC1',
    status: 'new', arrival_status: 'arrived', queue_number: 'A-020', assigned_doctor_id: IDS.hospDoc1, requested_specialty: 'Cardiology'
  }).select().single();
  const cUnass = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospA, hospital_patient_id: pat.data.id, case_number: 'HC-F7-2', checkin_code: 'F7UNAS',
    status: 'new', arrival_status: 'arrived', queue_number: 'A-021', assigned_doctor_id: null, requested_specialty: 'Cardiology'
  }).select().single();

  // ?doctor_id=hospDoc1 override ignored for hospDoc2 (must never return hospDoc1's cases)
  const doc2OverrideList = await apiReq('GET', `/hospital/cases?doctor_id=${IDS.hospDoc1}`, { token: TOKENS.hospDoc2 });
  assert.equal(doc2OverrideList.status, 200);
  assert.ok(!doc2OverrideList.data.cases.some(c => c.id === cDoc1.data.id), 'Doctor query param must never expose another doctor case');

  // Arrival endpoint authorization
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospDoc2, body: { case_id: cDoc1.data.id, arrival_status: 'in_clinic' } })).status, 403);
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospDoc1, body: { case_id: cUnass.data.id, arrival_status: 'in_clinic' } })).status, 403);
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospBDoc, body: { case_id: cDoc1.data.id, arrival_status: 'in_clinic' } })).status, 404);
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospDoc1, body: { case_id: cDoc1.data.id, arrival_status: 'in_clinic' } })).status, 200);
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospReception, body: { case_id: cUnass.data.id, arrival_status: 'in_clinic' } })).status, 200);
  assert.equal((await apiReq('POST', '/hospital/reception/arrival', { token: TOKENS.hospAdmin, body: { case_id: cUnass.data.id, arrival_status: 'done' } })).status, 200);

  // Appointment decision tenant/status/concurrency safety
  const freeSlot = await db.from('hospital_slots').insert({
    hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: tomorrowStr, time: '14:00', duration_min: 30, status: 'free'
  }).select().single();
  const occupiedSlot = await db.from('hospital_slots').insert({
    hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: tomorrowStr, time: '14:30', duration_min: 30, status: 'booked'
  }).select().single();
  const hospBSlot = await db.from('hospital_slots').insert({
    hospital_id: IDS.hospB, doctor_id: IDS.hospBDoc, date: tomorrowStr, time: '15:00', duration_min: 30, status: 'free'
  }).select().single();

  const reqA = await db.from('hospital_appointment_requests').insert({
    hospital_id: IDS.hospA, hospital_case_id: cUnass.data.id, status: 'pending', due_at: new Date(Date.now() + 7200_000).toISOString()
  }).select().single();

  assert.equal((await apiReq('POST', `/hospital/appointment-requests/${reqA.data.id}/decision`, {
    token: TOKENS.hospReception,
    body: { decision: 'confirm', date: tomorrowStr, time: '14:30', slot_id: occupiedSlot.data.id }
  })).status, 409);
  assert.equal((await apiReq('POST', `/hospital/appointment-requests/${reqA.data.id}/decision`, {
    token: TOKENS.hospReception,
    body: { decision: 'confirm', date: tomorrowStr, time: '15:00', slot_id: hospBSlot.data.id }
  })).status, 409);

  // Concurrent decisions on same request & free slot: exactly one succeeds (200), one conflicts (409)
  const [dec1, dec2] = await Promise.all([
    apiReq('POST', `/hospital/appointment-requests/${reqA.data.id}/decision`, {
      token: TOKENS.hospReception,
      body: { decision: 'confirm', date: tomorrowStr, time: '14:00', slot_id: freeSlot.data.id, doctor_id: IDS.hospDoc1 }
    }),
    apiReq('POST', `/hospital/appointment-requests/${reqA.data.id}/decision`, {
      token: TOKENS.hospAdmin,
      body: { decision: 'decline', decline_reason: 'Duplicate click' }
    })
  ]);
  assert.deepEqual([dec1.status, dec2.status].sort(), [200, 409]);

  // Repeat decline on already confirmed request -> 409
  assert.equal((await apiReq('POST', `/hospital/appointment-requests/${reqA.data.id}/decision`, {
    token: TOKENS.hospReception,
    body: { decision: 'decline' }
  })).status, 409);
});

test('12. Timezone-aware expired slot exclusion, booking guard, and Bridge 1 referral directory', async () => {
  const { date: riyadhToday, time: riyadhTime } = getHospitalLocalNow('Asia/Riyadh');
  const tzHosp = await db.from('hospitals').insert({
    name: 'Pacific Clinic', city: 'Honolulu', timezone: 'Pacific/Honolulu', is_active: true
  }).select().single();
  const tzDoc = await db.from('staff_users').insert({
    hospital_id: tzHosp.data.id, role: 'doctor', full_name: 'Dr. Honolulu', specialty: 'Cardiology', is_active: true
  }).select().single();
  const { date: honToday, time: honTime } = getHospitalLocalNow('Pacific/Honolulu');

  const pastSlot = await db.from('hospital_slots').insert({
    hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: riyadhToday, time: '00:00', duration_min: 30, status: 'free'
  }).select().single();
  const currentSlot = await db.from('hospital_slots').insert({
    hospital_id: IDS.hospA, doctor_id: IDS.hospDoc1, date: riyadhToday, time: riyadhTime, duration_min: 30, status: 'free'
  }).select().single();
  const futureTodaySlot = honTime < '23:59'
    ? await db.from('hospital_slots').insert({
        hospital_id: tzHosp.data.id, doctor_id: tzDoc.data.id, date: honToday, time: '23:59', duration_min: 30, status: 'free'
      }).select().single()
    : null;

  // Past and current-time today slots excluded from /public/hospitals/:id/slots
  const slotsA = await apiReq('GET', `/public/hospitals/${IDS.hospA}/slots?date=${riyadhToday}`);
  assert.equal(slotsA.status, 200);
  const slotIdsA = slotsA.data.slots.map(s => s.id);
  assert.ok(!slotIdsA.includes(pastSlot.data.id), 'Past slot today must be excluded');
  assert.ok(!slotIdsA.includes(currentSlot.data.id), 'Current-time slot must be excluded');

  if (futureTodaySlot) {
    const slotsTz = await apiReq('GET', `/public/hospitals/${tzHosp.data.id}/slots?date=${honToday}`);
    assert.ok(slotsTz.data.slots.some(s => s.id === futureTodaySlot.data.id), 'Future same-day slot in hospital timezone must appear');
  }

  // Server-side booking rejects past/current slot with 409 SLOT_EXPIRED
  const bookPast = await apiReq('POST', '/walkin-bookings', {
    token: TOKENS.patient,
    body: { hospital_id: IDS.hospA, slot_id: pastSlot.data.id, reason: 'Try booking past slot' }
  });
  assert.equal(bookPast.status, 409);
  assert.equal(bookPast.data.code, 'SLOT_EXPIRED');

  // Bridge 1 /staff/referral-hospitals RBAC + active referral
  assert.equal((await apiReq('GET', '/staff/referral-hospitals', { token: TOKENS.hospDoc1 })).status, 403);
  assert.equal((await apiReq('GET', '/staff/referral-hospitals', { token: TOKENS.patient })).status, 403);
  for (const tok of [TOKENS.aloNurse, TOKENS.aloCoordinator, TOKENS.aloAdmin]) {
    const rh = await apiReq('GET', '/staff/referral-hospitals', { token: tok });
    assert.equal(rh.status, 200);
    assert.ok(rh.data.hospitals.some(h => h.id === IDS.hospA));
    assert.ok(!rh.data.hospitals.some(h => h.id === IDS.hospInactive));
    assert.equal(rh.data.hospitals[0].kiosk_pin, undefined);
  }

  const intakeCase = await apiReq('POST', '/cases', {
    token: TOKENS.patient,
    body: { service_type: 'CONSULTATION', service_subtype: 'ONLINE', specialty: 'Cardiology', reason: 'Bridge 1 test' }
  });
  assert.equal((await apiReq('POST', `/cases/${intakeCase.data.id}/refer-to-hospital`, {
    token: TOKENS.aloNurse,
    body: { hospital_id: IDS.hospInactive }
  })).status, 404);
  const referOk = await apiReq('POST', `/cases/${intakeCase.data.id}/refer-to-hospital`, {
    token: TOKENS.aloNurse,
    body: { hospital_id: IDS.hospA, appointment_date: tomorrowStr, appointment_time: '15:00', nurse_interview_summary: 'Referred for echo' }
  });
  assert.equal(referOk.status, 201);
});

test('13. Full local mock QR lifecycle + Kiosk response contract & concurrency', async () => {
  await db.from('hospitals').insert({
    id: 'mock-hosp-1', name: 'AloDoc Demo Medical Clinic (Mock)', name_ar: 'عيادة ألو دكتور التجريبية',
    short_name: 'ADMC', city: 'Riyadh', address: 'King Fahd Rd', phone: '+966133333333', timezone: 'Asia/Riyadh', kiosk_pin: '333333', is_active: true
  });
  const mockDoc = await db.from('staff_users').insert({
    hospital_id: 'mock-hosp-1', role: 'doctor', full_name: 'Dr. Mock QR Cardio', specialty: 'Cardiology', is_active: true
  }).select().single();
  const mockDocTok = tokenFor({ sub: mockDoc.data.id, role: 'doctor', kind: 'staff', hospital_id: 'mock-hosp-1' });

  const recM = await db.from('staff_users').insert({ hospital_id: 'mock-hosp-1', role: 'reception', full_name: 'Mock Rec', is_active: true }).select().single();
  const labM = await db.from('staff_users').insert({ hospital_id: 'mock-hosp-1', role: 'lab', full_name: 'Mock Lab', is_active: true }).select().single();
  const rxM = await db.from('staff_users').insert({ hospital_id: 'mock-hosp-1', role: 'pharmacy', full_name: 'Mock Rx', is_active: true }).select().single();
  const recMTok = tokenFor({ sub: recM.data.id, role: 'reception', kind: 'staff', hospital_id: 'mock-hosp-1' });
  const labMTok = tokenFor({ sub: labM.data.id, role: 'lab', kind: 'staff', hospital_id: 'mock-hosp-1' });
  const rxMTok = tokenFor({ sub: rxM.data.id, role: 'pharmacy', kind: 'staff', hospital_id: 'mock-hosp-1' });

  // 1. Hospital admin fetches QR; patient resolves & submits QR check-in
  const qrRes = await apiReq('GET', '/hospital/qr', { token: TOKENS.hospMockAdmin });
  assert.equal(qrRes.status, 200);
  const qrToken = qrRes.data.qr_token;
  assert.ok(qrToken);
  assert.equal((await apiReq('GET', `/public/qr/${qrToken}`)).status, 200);

  const subQr = await apiReq('POST', `/public/qr/${qrToken}/checkin`, {
    body: {
      phone: '+966555555551',
      country_code: '+966',
      full_name: 'Zaid Mock Patient',
      requested_specialty: 'Cardiology',
      reason_for_visit: 'Checkup via QR'
    }
  });
  assert.equal(subQr.status, 201);
  const qrReqId = subQr.data.request.id;
  const qrCode = subQr.data.request.checkin_code;

  // 2. Public tracker sees mock QR case immediately
  const trk = await apiReq('GET', `/public/case/${qrCode}`);
  assert.equal(trk.status, 200);
  assert.equal(trk.data.case.checkin_code, qrCode);

  // 3. Reception assigns doctor -> mock Kiosk checks in and returns aligned contract fields
  assert.equal((await apiReq('PATCH', `/hospital/cases/${qrReqId}/assign`, {
    token: recMTok,
    body: { doctor_id: mockDoc.data.id }
  })).status, 200);

  const kiosk1 = await apiReq('POST', '/public/kiosk/333333/checkin', { body: { checkin_code: qrCode } });
  assert.equal(kiosk1.status, 200);
  assert.equal(kiosk1.data.patient_name, 'Zaid');
  assert.equal(kiosk1.data.checkin_code, qrCode);
  assert.equal(typeof kiosk1.data.estimated_wait_min, 'number');
  assert.equal(kiosk1.data.queue_number, 'A-001');
  assert.equal(kiosk1.data.doctor_name, 'Dr. Mock QR Cardio');

  // Wrong hospital PIN -> 404
  assert.equal((await apiReq('POST', '/public/kiosk/222222/checkin', { body: { checkin_code: qrCode } })).status, 404);

  // Concurrent kiosk check-ins across 2 fresh DB clinic cases -> unique monotonic queue numbers + wait mins
  const kPat = await db.from('hospital_patients').insert({ hospital_id: IDS.hospB, full_name: '', phone: '+966566666661' }).select().single();
  const kCase1 = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospB, hospital_patient_id: kPat.data.id, case_number: 'HC-K-1', checkin_code: 'KIOSK1', status: 'new', arrival_status: 'scheduled'
  }).select().single();
  const kCase2 = await db.from('hospital_cases').insert({
    hospital_id: IDS.hospB, hospital_patient_id: kPat.data.id, case_number: 'HC-K-2', checkin_code: 'KIOSK2', status: 'new', arrival_status: 'scheduled'
  }).select().single();

  const [kc1, kc2] = await Promise.all([
    apiReq('POST', '/public/kiosk/222222/checkin', { body: { checkin_code: 'KIOSK1' } }),
    apiReq('POST', '/public/kiosk/222222/checkin', { body: { checkin_code: 'KIOSK2' } })
  ]);
  assert.equal(kc1.status, 200);
  assert.equal(kc2.status, 200);
  assert.notEqual(kc1.data.queue_number, kc2.data.queue_number);
  assert.equal(kc1.data.patient_name, null);
  assert.equal(kc1.data.checkin_code, 'KIOSK1');

  // 4. Assigned doctor accesses mock QR case, orders lab + Rx, tech + pharmacy complete, doctor saves opinion & PDF
  const mockDocCases = await apiReq('GET', '/hospital/cases', { token: mockDocTok });
  assert.ok(mockDocCases.data.cases.some(c => c.id === qrReqId));
  assert.equal((await apiReq('GET', `/hospital/cases/${qrReqId}`, { token: mockDocTok })).status, 200);

  const mockLab = await apiReq('POST', '/hospital/lab/tests', {
    token: mockDocTok,
    body: { hospital_case_id: qrReqId, test_name: 'Mock Lipid Panel', specimen_type: 'Blood' }
  });
  assert.equal(mockLab.status, 201);
  assert.equal((await apiReq('PATCH', `/hospital/lab/tests/${mockLab.data.test.id}/status`, {
    token: labMTok, body: { status: 'collected' }
  })).status, 200);
  assert.equal((await apiReq('POST', `/hospital/lab/tests/${mockLab.data.test.id}/results`, {
    token: labMTok, body: { results: { cholesterol: '180 mg/dL' }, result_status: 'normal' }
  })).status, 200);

  const mockRx = await apiReq('POST', `/hospital/cases/${qrReqId}/medications`, {
    token: mockDocTok,
    body: { medications: [{ drug_name: 'Atorvastatin', dosage: '10mg', frequency: 'Nightly', duration_days: 30 }] }
  });
  assert.equal(mockRx.status, 201);
  assert.equal((await apiReq('POST', `/hospital/pharmacy/medications/${mockRx.data.medication.id}/dispense`, {
    token: rxMTok, body: { dispense_status: 'dispensed' }
  })).status, 200);

  // Public PDF blocked before opinion completion -> allowed after completion
  assert.equal((await apiReq('GET', `/public/case/${qrCode}/report/pdf`)).status, 403);
  assert.equal((await apiReq('POST', `/hospital/cases/${qrReqId}/opinion`, {
    token: mockDocTok,
    body: { doctor_opinion: 'Lipid panel normal; continue therapy.', completed: true }
  })).status, 200);

  const staffPdf = await apiReq('GET', `/hospital/cases/${qrReqId}/report/pdf`, { token: mockDocTok });
  assert.equal(staffPdf.status, 200);
  assert.ok(String(staffPdf.data).startsWith('%PDF-'));
  const pubQrPdf = await apiReq('GET', `/public/case/${qrCode}/report/pdf`);
  assert.equal(pubQrPdf.status, 200);
  assert.ok(String(pubQrPdf.data).startsWith('%PDF-'));
});
