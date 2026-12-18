import { db } from '../config/db.js';

export function getHospitalLocalNow(timezone = 'Asia/Riyadh', nowDate = new Date()) {
  const tz = timezone || 'Asia/Riyadh';
  try {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(nowDate);
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).format(nowDate);
    return { date, time };
  } catch {
    return {
      date: nowDate.toISOString().slice(0, 10),
      time: nowDate.toISOString().slice(11, 16)
    };
  }
}

export function isSlotExpiredInTimezone(slotDate, slotTime, timezone = 'Asia/Riyadh', nowDate = new Date()) {
  const sDate = String(slotDate || '').trim();
  if (!sDate) return true;
  const { date: localDate, time: localTime } = getHospitalLocalNow(timezone, nowDate);
  if (sDate < localDate) return true;
  if (sDate > localDate) return false;
  const sTime = String(slotTime || '').trim().slice(0, 5);
  if (!sTime) return true;
  return sTime <= localTime;
}

export const httpError = (status, message, extra = {}) => {
  const extraObj = typeof extra === 'string' ? { code: extra } : (extra || {});
  return Object.assign(new Error(message), { status, ...extraObj });
};
export const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// P8 / BR-018: append-only audit. Never updated or deleted by any code path.
export async function audit(req, action, { resourceType = null, resourceId = null, detail = null, actorId, actorRole, hospitalId = null } = {}) {
  const enrichedDetail = req?.clientInfo
    ? {
        ...(typeof detail === 'object' && detail !== null ? detail : (detail !== null && detail !== undefined ? { value: detail } : {})),
        client: req.clientInfo
      }
    : detail;

  // Non-blocking append-only audit write so primary HTTP response returns immediately
  db.from('audit_log').insert({
    actor_id: actorId ?? req?.session?.sub ?? null,
    actor_role: actorRole ?? req?.session?.role ?? 'anonymous',
    action,
    resource_type: resourceType,
    resource_id: resourceId,
    detail: enrichedDetail,
    hospital_id: hospitalId ?? req?.tenant?.id ?? req?.session?.hospital_id ?? null,
    ip_address: req?.ip ?? null
  }).then(({ error }) => {
    if (error) console.warn('[Audit] insert warning:', error.message);
  }).catch(err => console.warn('[Audit] insert error:', err?.message));
}
