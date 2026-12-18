// Local isolated integration test suite for Walk-in Consultation, Online Consultation,
// Doctor routing isolation, Online test routing to Nursing, IMO preservation, and RBAC.
// Uses an in-memory Supabase query stub so ZERO production data is read or modified.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';
process.env.ENABLE_MOCK_WHATSAPP = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'local-test-secret-key-at-least-32-chars-long';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const { db } = await import('../config/db.js');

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
  aloNurse: '55555555-5555-4555-8555-555555555551',
  aloOnlineDoc: '55555555-5555-4555-8555-555555555552',
  aloOnlineDocOther: '55555555-5555-4555-8555-555555555553',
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
    { id: IDS.aloNurse, hospital_id: null, role: 'nurse', full_name: 'ALO Nurse Nadia', is_active: true, email: 'nurse@alodoc.online', phone_e164: '+966500000006' },
    { id: IDS.aloOnlineDoc, hospital_id: null, role: 'doctor', full_name: 'Dr. Online Telehealth', specialty: 'Internal Medicine', is_active: true, email: 'online@alodoc.online', phone_e164: '+966500000007' },
    { id: IDS.aloOnlineDocOther, hospital_id: null, role: 'doctor', full_name: 'Dr. Other Online', specialty: 'Cardiology', is_active: true, email: 'other@alodoc.online', phone_e164: '+966500000008' }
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

const { app } = await import('../index.js');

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
  hospBDoc: tokenFor({ sub: IDS.hospBDoc, role: 'doctor', kind: 'staff', hospital_id: IDS.hospB })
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
});

async function apiReq(method, path, { token, body, formData } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: formData !== undefined ? formData : (body !== undefined ? JSON.stringify(body) : undefined)
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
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
  assert.ok(dirRes.data.every(s => [IDS.aloNurse, IDS.aloOnlineDoc, IDS.aloOnlineDocOther].includes(s.id)));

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
