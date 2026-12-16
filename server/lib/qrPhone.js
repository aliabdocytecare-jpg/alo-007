// Pure phone normalizer for public QR check-in (zero database imports)

const PHONE_E164_RE = /^\+[1-9]\d{7,14}$/;
const SAUDI_MOBILE_RE = /^\+9665\d{8}$/;

function createPhoneError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Normalizes a mobile phone input into canonical E.164 format.
 * Accepts combined international string ("+9665XXXXXXXX") or (countryCode + localPhone).
 */
export function normalizeQrCheckinPhone({ phone, countryCode } = {}) {
  if (!phone || typeof phone !== 'string') {
    throw createPhoneError(400, 'Mobile number is required.', 'INVALID_PHONE');
  }

  let raw = phone.trim().replace(/[\s\-\(\)\.]/g, '');
  if (!raw) {
    throw createPhoneError(400, 'Mobile number is required.', 'INVALID_PHONE');
  }

  if (raw.startsWith('00')) {
    raw = '+' + raw.slice(2);
  }

  let normalized;
  if (raw.startsWith('+')) {
    normalized = raw;
  } else {
    const cleanCc = typeof countryCode === 'string' && countryCode.trim()
      ? (countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`).replace(/[^\d+]/g, '')
      : '+966';

    if (!/^\+[1-9]\d{0,3}$/.test(cleanCc)) {
      throw createPhoneError(400, 'Invalid country dialing code.', 'INVALID_COUNTRY_CODE');
    }

    let digits = raw.replace(/\D/g, '');
    const ccDigits = cleanCc.slice(1);
    if (digits.startsWith(ccDigits) && digits.length > ccDigits.length + 6) {
      digits = digits.slice(ccDigits.length);
    }
    if (digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    normalized = `${cleanCc}${digits}`;
  }

  if (normalized.startsWith('+966') && !SAUDI_MOBILE_RE.test(normalized)) {
    throw createPhoneError(400, 'Enter a valid Saudi mobile number starting with 5 (e.g. 5XXXXXXXX).', 'INVALID_SAUDI_PHONE');
  }

  if (!PHONE_E164_RE.test(normalized)) {
    throw createPhoneError(400, 'Enter a valid mobile number in international format.', 'INVALID_PHONE');
  }

  return normalized;
}
