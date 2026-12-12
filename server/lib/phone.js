// DEC-056: Canonical phone normalization and staff phone availability verification
import { httpError } from './helpers.js';
import { assertIdentityAvailable } from './identity.js';

export const PHONE_E164_RE = /^\+[1-9]\d{7,14}$/;
export const SAUDI_MOBILE_RE = /^\+9665\d{8}$/;

/**
 * Normalizes user input into a canonical E.164 string.
 * Supports Saudi local numbers (05XXXXXXXX -> +9665XXXXXXXX) and international formats.
 */
export function toE164(input, defaultCountry = 'SA') {
  if (!input || typeof input !== 'string') {
    throw httpError(400, 'Phone number is required');
  }

  let cleaned = input.trim().replace(/[\s\-\(\)\.]/g, '');

  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }

  const hasPlus = cleaned.startsWith('+');
  const digits = hasPlus ? cleaned.slice(1) : cleaned;

  if (!hasPlus) {
    if (/^05\d{8}$/.test(digits)) {
      cleaned = '+966' + digits.slice(1);
    } else if (/^5\d{8}$/.test(digits)) {
      cleaned = '+966' + digits;
    } else if (/^9665\d{8}$/.test(digits)) {
      cleaned = '+' + digits;
    } else if (/^0[6-9]\d{9}$/.test(digits)) {
      cleaned = '+91' + digits.slice(1);
    } else if (/^[6-9]\d{9}$/.test(digits)) {
      cleaned = '+91' + digits;
    } else if (/^91[6-9]\d{9}$/.test(digits)) {
      cleaned = '+' + digits;
    } else {
      cleaned = '+' + digits;
    }
  }

  if (!PHONE_E164_RE.test(cleaned)) {
    throw httpError(400, 'Enter a valid mobile number (Saudi +9665XXXXXXXX or India +91XXXXXXXXXX)');
  }

  return cleaned;
}

/**
 * Checks if a string is a valid E.164 phone number.
 */
export function isValidPhone(input) {
  try {
    toE164(input);
    return true;
  } catch {
    return false;
  }
}

/**
 * Asserts that a normalized phone number is available across all staff accounts.
 * Throws HTTP 409 with the locked multi-tenant protection message if taken.
 */
export async function assertStaffPhoneAvailable(db, phoneE164, excludeStaffId = null) {
  await assertIdentityAvailable(db, {
    phone: phoneE164,
    excludeTable: excludeStaffId ? 'staff_users' : null,
    excludeId: excludeStaffId
  });
  return true;
}
