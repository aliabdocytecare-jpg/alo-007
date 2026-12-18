// Optional QA/DEBUG MIRROR: Forwards generated OTPs and Magic Links to an explicitly configured Telegram chat.
// Disabled by default and unconditionally blocked in NODE_ENV=test.

export function getTelegramConfig() {
  const isTest = process.env.NODE_ENV === 'test';
  const explicitEnable = process.env.TELEGRAM_DEBUG_ENABLED === 'true';
  const token = String(process.env.TELEGRAM_DEBUG_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_DEBUG_CHAT_ID || '').trim();
  const enabled = !isTest && explicitEnable;
  return { enabled, isTest, explicitEnable, token, chatId };
}

export async function sendTelegramDebug(text) {
  const { enabled, isTest, explicitEnable, token, chatId } = getTelegramConfig();
  if (isTest) return { ok: false, skipped: true, reason: 'blocked_in_test' };
  if (!explicitEnable || !enabled) return { ok: false, skipped: true, reason: 'disabled' };
  if (!token || !chatId) {
    console.warn('[TelegramDebug] Telegram debug enabled but TELEGRAM_DEBUG_BOT_TOKEN or TELEGRAM_DEBUG_CHAT_ID is missing.');
    return { ok: false, skipped: true, error: 'Telegram debug credentials not configured' };
  }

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
