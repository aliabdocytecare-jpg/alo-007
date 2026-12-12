// Global Cross-Table Identity Uniqueness Check (Phone E.164 & Email)
// Prevents the same phone number or email from being mapped across multiple categories/roles.
import { httpError } from './helpers.js';
import { toE164 } from './phone.js';

function formatStaffCategory(staff) {
  if (staff.hospital_id) {
    if (staff.role === 'hospital_admin') return { en: 'Hospital Admin', ar: 'مسؤول مستشفى' };
    return { en: `Hospital Staff (${staff.role})`, ar: `طاقم المستشفى (${staff.role})` };
  }
  const map = {
    admin: { en: 'ALO Admin', ar: 'مدير ألو دكتور' },
    nurse: { en: 'ALO Nurse', ar: 'ممرض ألو' },
    coordinator: { en: 'ALO Nurse / Coordinator', ar: 'منسق / ممرض ألو' },
    doctor: { en: 'ALO Doctor', ar: 'طبيب ألو' },
  };
  return map[staff.role] || { en: `Staff (${staff.role})`, ar: `موظف (${staff.role})` };
}

export async function assertIdentityAvailable(db, { phone = null, email = null, excludeTable = null, excludeId = null } = {}) {
  const cleanPhone = phone && String(phone).trim() ? toE164(String(phone)) : null;
  const cleanEmail = email && String(email).trim() ? String(email).trim().toLowerCase() : null;

  if (!cleanPhone && !cleanEmail) return { cleanPhone: null, cleanEmail: null };

  const [{ data: patients, error: pe }, { data: staff, error: se }, { data: intl, error: ie }] = await Promise.all([
    db.from('patients').select('id, phone, email'),
    db.from('staff_users').select('id, role, hospital_id, phone, phone_e164, email'),
    db.from('international_specialists').select('id, phone_e164, email')
  ]);

  if (pe || se || ie) {
    throw httpError(500, `Database error during identity check: ${(pe || se || ie).message}`);
  }

  const safeNormPhone = p => {
    if (!p) return null;
    try { return toE164(String(p)); } catch { return String(p).trim(); }
  };

  const findPhoneConflict = () => {
    if (!cleanPhone) return null;
    for (const p of patients || []) {
      if (excludeTable === 'patients' && (!excludeId || excludeId === p.id)) continue;
      if (safeNormPhone(p.phone) === cleanPhone) return { en: 'Patient', ar: 'مريض' };
    }
    for (const s of staff || []) {
      if (excludeTable === 'staff_users' && (!excludeId || excludeId === s.id)) continue;
      if (safeNormPhone(s.phone_e164 || s.phone) === cleanPhone) return formatStaffCategory(s);
    }
    for (const sp of intl || []) {
      if (excludeTable === 'international_specialists' && (!excludeId || excludeId === sp.id)) continue;
      if (safeNormPhone(sp.phone_e164 || sp.phone) === cleanPhone) return { en: 'International Consultant', ar: 'استشاري دولي' };
    }
    return null;
  };

  const findEmailConflict = () => {
    if (!cleanEmail) return null;
    for (const p of patients || []) {
      if (excludeTable === 'patients' && (!excludeId || excludeId === p.id)) continue;
      if (p.email && p.email.trim().toLowerCase() === cleanEmail) return { en: 'Patient', ar: 'مريض' };
    }
    for (const s of staff || []) {
      if (excludeTable === 'staff_users' && (!excludeId || excludeId === s.id)) continue;
      if (s.email && s.email.trim().toLowerCase() === cleanEmail) return formatStaffCategory(s);
    }
    for (const sp of intl || []) {
      if (excludeTable === 'international_specialists' && (!excludeId || excludeId === sp.id)) continue;
      if (sp.email && sp.email.trim().toLowerCase() === cleanEmail) return { en: 'International Consultant', ar: 'استشاري دولي' };
    }
    return null;
  };

  const phoneCat = findPhoneConflict();
  if (phoneCat) {
    throw httpError(
      409,
      `This mobile number is already registered under "${phoneCat.en}". Please use a different number.`,
      {
        code: 'phone_taken',
        category: phoneCat.en,
        message_ar: `رقم الجوال هذا مسجل بالفعل ضمن فئة "${phoneCat.ar}". يرجى استخدام رقم آخر.`
      }
    );
  }

  const emailCat = findEmailConflict();
  if (emailCat) {
    throw httpError(
      409,
      `This email address is already registered under "${emailCat.en}". Please use a different email.`,
      {
        code: 'email_taken',
        category: emailCat.en,
        message_ar: `البريد الإلكتروني هذا مسجل بالفعل ضمن فئة "${emailCat.ar}". يرجى استخدام بريد آخر.`
      }
    );
  }

  return { cleanPhone, cleanEmail };
}
