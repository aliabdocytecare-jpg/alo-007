// Talk to Nurse — Dedicated Live Chat & Call Coordination Controller
// Separate from clinical cases (CONSULTATION / GMO) and hospital clinic queues.
import crypto from 'crypto';
import { db } from '../config/db.js';
import { ah, httpError, audit } from '../lib/helpers.js';
import { toE164 } from '../lib/phone.js';
import { notifyCoordinators } from '../services/notificationService.js';
import { nurseChatEvents, emitNurseChatEvent } from '../services/realtimeService.js';

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function sanitizeChatForPublic(chat) {
  if (!chat) return null;
  const { chat_token_hash, assigned_nurse_id, ...safe } = chat;
  return safe;
}

function previewText(text) {
  return String(text || '').trim().slice(0, 140);
}

async function resolvePublicChat(rawToken) {
  if (!rawToken || rawToken.length !== 48) {
    throw httpError(403, 'Invalid or expired chat session.');
  }
  const tokenHash = hashToken(rawToken);
  const { data: chat, error } = await db
    .from('nurse_chats')
    .select('*')
    .eq('chat_token_hash', tokenHash)
    .maybeSingle();

  if (error || !chat) throw httpError(404, 'Chat session not found.');
  return chat;
}

function writeSseHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
}

// ============================================================================
// PUBLIC / PATIENT ENDPOINTS (No login required; scoped by 48-char chat_token)
// ============================================================================

export const startNurseChat = ah(async (req, res) => {
  const fullName = String(req.body.full_name || '').trim();
  const initialMsg = String(req.body.message || req.body.question || '').trim();
  const phone = toE164(req.body.phone);

  if (!fullName) throw httpError(400, 'Patient name is required.');
  if (initialMsg.length > 2000) throw httpError(400, 'Message is too long (max 2000 characters).');

  // Optional soft link to existing patient profile without mutating/blocking on identity rules
  let patientId = req.session?.role === 'patient' ? req.session.sub : null;
  if (!patientId) {
    const { data: existingPatient } = await db.from('patients').select('id').eq('phone', phone).maybeSingle();
    patientId = existingPatient?.id || null;
  }

  const rawToken = crypto.randomBytes(36).toString('base64url'); // 48 chars
  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();
  const initialPreview = initialMsg
    ? previewText(initialMsg)
    : 'Started live chat — ready to chat or receive a call';

  const { data: chat, error: chatErr } = await db
    .from('nurse_chats')
    .insert({
      patient_id: patientId,
      patient_name: fullName,
      patient_phone: phone,
      chat_token_hash: tokenHash,
      status: 'open',
      call_status: 'none',
      unread_for_nurse: 1,
      last_message_preview: initialPreview,
      last_message_at: nowIso
    })
    .select()
    .single();

  if (chatErr) throw httpError(500, chatErr.message);

  const initialRows = [];
  if (initialMsg) {
    initialRows.push({
      chat_id: chat.id,
      sender_type: 'patient',
      sender_id: patientId,
      sender_name: fullName,
      body: initialMsg
    });
  } else {
    initialRows.push({
      chat_id: chat.id,
      sender_type: 'system',
      sender_id: null,
      sender_name: 'System',
      body: `${fullName} joined Talk to Nurse and is ready to chat or receive a call on ${phone}.`
    });
  }

  const { data: messages, error: msgErr } = await db
    .from('nurse_chat_messages')
    .insert(initialRows)
    .select();

  if (msgErr) throw httpError(500, msgErr.message);

  emitNurseChatEvent(chat.id, {
    type: 'chat_created',
    chat: sanitizeChatForPublic(chat),
    message: messages?.[0] || null
  });

  await notifyCoordinators({
    event: 'NURSE_CHAT_NEW',
    channels: ['in-app'],
    title: 'New Talk to Nurse Chat',
    body: `${fullName} (${phone}) started live chat ${chat.chat_number}.`
  });

  await audit(req, 'NURSE_CHAT_STARTED', {
    resourceType: 'nurse_chat',
    resourceId: chat.id,
    detail: { chat_number: chat.chat_number, phone }
  });

  res.status(201).json({
    ok: true,
    chat_token: rawToken,
    chat: sanitizeChatForPublic(chat),
    messages: messages || []
  });
});

export const getPublicNurseChat = ah(async (req, res) => {
  const chat = await resolvePublicChat(req.params.token);
  const { data: messages, error } = await db
    .from('nurse_chat_messages')
    .select('*')
    .eq('chat_id', chat.id)
    .order('created_at', { ascending: true });

  if (error) throw httpError(500, error.message);

  res.json({
    ok: true,
    chat: sanitizeChatForPublic(chat),
    messages: messages || []
  });
});

export const sendPublicNurseMessage = ah(async (req, res) => {
  const chat = await resolvePublicChat(req.params.token);
  if (chat.status === 'closed') {
    throw httpError(409, 'This chat has been closed. Please start a new chat.');
  }

  const body = String(req.body.body || '').trim();
  if (!body) throw httpError(400, 'Message cannot be empty.');
  if (body.length > 2000) throw httpError(400, 'Message is too long (max 2000 characters).');

  const nowIso = new Date().toISOString();
  const { data: message, error: msgErr } = await db
    .from('nurse_chat_messages')
    .insert({
      chat_id: chat.id,
      sender_type: 'patient',
      sender_id: chat.patient_id,
      sender_name: chat.patient_name,
      body
    })
    .select()
    .single();

  if (msgErr) throw httpError(500, msgErr.message);

  const { data: updatedChat, error: updErr } = await db
    .from('nurse_chats')
    .update({
      unread_for_nurse: (chat.unread_for_nurse || 0) + 1,
      last_message_preview: previewText(body),
      last_message_at: nowIso
    })
    .eq('id', chat.id)
    .select()
    .single();

  if (updErr) throw httpError(500, updErr.message);

  const safeChat = sanitizeChatForPublic(updatedChat);
  emitNurseChatEvent(chat.id, {
    type: 'message',
    chat: safeChat,
    message
  });

  res.status(201).json({ ok: true, message, chat: safeChat });
});

export const streamPublicNurseChat = ah(async (req, res) => {
  const chat = await resolvePublicChat(req.params.token);
  const { data: messages } = await db
    .from('nurse_chat_messages')
    .select('*')
    .eq('chat_id', chat.id)
    .order('created_at', { ascending: true });

  writeSseHeaders(res);
  res.write(`data: ${JSON.stringify({ type: 'snapshot', chat: sanitizeChatForPublic(chat), messages: messages || [] })}\n\n`);

  const onEvent = (evt) => {
    if (evt.chatId !== chat.id) return;
    try {
      res.write(`data: ${JSON.stringify({
        type: evt.type,
        chat: evt.chat ? sanitizeChatForPublic(evt.chat) : null,
        message: evt.message || null
      })}\n\n`);
    } catch { /* connection closed */ }
  };

  nurseChatEvents.on('nurse_chat_update', onEvent);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    nurseChatEvents.off('nurse_chat_update', onEvent);
  });
});

// ============================================================================
// STAFF / ALO NURSE PORTAL ENDPOINTS (Separate from clinical cases)
// ============================================================================

async function getChatCounts() {
  const { data: rows } = await db
    .from('nurse_chats')
    .select('status, unread_for_nurse')
    .neq('status', 'closed');
  const open_count = (rows || []).length;
  const total_unread = (rows || []).reduce((sum, r) => sum + Number(r.unread_for_nurse || 0), 0);
  return { open_count, total_unread };
}

export const listNurseChats = ah(async (req, res) => {
  const { status } = req.query;
  let query = db
    .from('nurse_chats')
    .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
    .order('last_message_at', { ascending: false })
    .limit(200);

  if (status === 'open') {
    query = query.in('status', ['open', 'active']);
  } else if (status === 'closed') {
    query = query.eq('status', 'closed');
  }

  const [{ data: chats, error }, counts] = await Promise.all([query, getChatCounts()]);
  if (error) throw httpError(500, error.message);

  res.json({
    ok: true,
    chats: chats || [],
    open_count: counts.open_count,
    total_unread: counts.total_unread
  });
});

export const streamNurseChats = ah(async (req, res) => {
  const counts = await getChatCounts();
  writeSseHeaders(res);
  res.write(`data: ${JSON.stringify({ type: 'init', ...counts })}\n\n`);

  const onEvent = (evt) => {
    try {
      res.write(`data: ${JSON.stringify({
        type: evt.type,
        chatId: evt.chatId,
        chat: evt.chat || null,
        message: evt.message || null
      })}\n\n`);
    } catch { /* connection closed */ }
  };

  nurseChatEvents.on('nurse_chat_update', onEvent);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    nurseChatEvents.off('nurse_chat_update', onEvent);
  });
});

export const getNurseChatDetail = ah(async (req, res) => {
  const { id } = req.params;
  const { data: chat, error } = await db
    .from('nurse_chats')
    .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
    .eq('id', id)
    .maybeSingle();

  if (error || !chat) throw httpError(404, 'Chat not found.');

  let currentChat = chat;
  if (chat.unread_for_nurse > 0) {
    const { data: updated } = await db
      .from('nurse_chats')
      .update({ unread_for_nurse: 0 })
      .eq('id', id)
      .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
      .single();
    if (updated) {
      currentChat = updated;
      emitNurseChatEvent(id, { type: 'chat_read', chat: updated });
    }
  }

  const { data: messages, error: msgErr } = await db
    .from('nurse_chat_messages')
    .select('*')
    .eq('chat_id', id)
    .order('created_at', { ascending: true });

  if (msgErr) throw httpError(500, msgErr.message);

  res.json({ ok: true, chat: currentChat, messages: messages || [] });
});

export const sendNurseChatMessage = ah(async (req, res) => {
  const { id } = req.params;
  const body = String(req.body.body || '').trim();
  if (!body) throw httpError(400, 'Message cannot be empty.');
  if (body.length > 2000) throw httpError(400, 'Message is too long (max 2000 characters).');

  const { data: chat } = await db.from('nurse_chats').select('*').eq('id', id).maybeSingle();
  if (!chat) throw httpError(404, 'Chat not found.');
  if (chat.status === 'closed') throw httpError(409, 'This chat is closed.');

  const { data: nurse } = await db.from('staff_users').select('full_name').eq('id', req.session.sub).maybeSingle();
  const nurseName = nurse?.full_name || 'ALO Nurse';
  const nowIso = new Date().toISOString();

  const { data: message, error: msgErr } = await db
    .from('nurse_chat_messages')
    .insert({
      chat_id: id,
      sender_type: 'nurse',
      sender_id: req.session.sub,
      sender_name: nurseName,
      body
    })
    .select()
    .single();

  if (msgErr) throw httpError(500, msgErr.message);

  const { data: updatedChat, error: updErr } = await db
    .from('nurse_chats')
    .update({
      status: 'active',
      assigned_nurse_id: req.session.sub,
      assigned_nurse_name: nurseName,
      unread_for_nurse: 0,
      last_message_preview: previewText(body),
      last_message_at: nowIso
    })
    .eq('id', id)
    .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
    .single();

  if (updErr) throw httpError(500, updErr.message);

  emitNurseChatEvent(id, {
    type: 'message',
    chat: updatedChat,
    message
  });

  res.status(201).json({ ok: true, message, chat: updatedChat });
});

export const updateNurseChatCallStatus = ah(async (req, res) => {
  const { id } = req.params;
  const callStatus = req.body.call_status;
  if (!['calling', 'called', 'unreachable'].includes(callStatus)) {
    throw httpError(400, 'call_status must be calling, called, or unreachable.');
  }

  const { data: chat } = await db.from('nurse_chats').select('*').eq('id', id).maybeSingle();
  if (!chat) throw httpError(404, 'Chat not found.');

  const { data: nurse } = await db.from('staff_users').select('full_name').eq('id', req.session.sub).maybeSingle();
  const nurseName = nurse?.full_name || 'ALO Nurse';
  const nowIso = new Date().toISOString();

  const sysTextMap = {
    calling: `📞 ${nurseName} is calling you on ${chat.patient_phone}…`,
    called: `📞 ${nurseName} completed a phone call with ${chat.patient_name}.`,
    unreachable: `📞 ${nurseName} tried calling ${chat.patient_phone} (no answer). Feel free to continue chatting here.`
  };
  const customNote = String(req.body.note || '').trim();
  const sysBody = customNote ? `${sysTextMap[callStatus]} Note: ${customNote}` : sysTextMap[callStatus];

  const { data: sysMsg, error: msgErr } = await db
    .from('nurse_chat_messages')
    .insert({
      chat_id: id,
      sender_type: 'system',
      sender_id: req.session.sub,
      sender_name: nurseName,
      body: sysBody
    })
    .select()
    .single();

  if (msgErr) throw httpError(500, msgErr.message);

  const { data: updatedChat, error: updErr } = await db
    .from('nurse_chats')
    .update({
      call_status: callStatus,
      status: chat.status === 'open' ? 'active' : chat.status,
      assigned_nurse_id: req.session.sub,
      assigned_nurse_name: nurseName,
      unread_for_nurse: 0,
      last_message_preview: previewText(sysBody),
      last_message_at: nowIso
    })
    .eq('id', id)
    .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
    .single();

  if (updErr) throw httpError(500, updErr.message);

  emitNurseChatEvent(id, {
    type: 'message',
    chat: updatedChat,
    message: sysMsg
  });

  await audit(req, 'NURSE_CHAT_CALL_UPDATED', {
    resourceType: 'nurse_chat',
    resourceId: id,
    detail: { call_status: callStatus }
  });

  res.json({ ok: true, chat: updatedChat, message: sysMsg });
});

export const closeNurseChat = ah(async (req, res) => {
  const { id } = req.params;
  const resolutionNote = String(req.body?.resolution_note || '').trim() || null;

  const { data: chat } = await db.from('nurse_chats').select('*').eq('id', id).maybeSingle();
  if (!chat) throw httpError(404, 'Chat not found.');
  if (chat.status === 'closed') return res.json({ ok: true, chat: sanitizeChatForPublic(chat) });

  const { data: nurse } = await db.from('staff_users').select('full_name').eq('id', req.session.sub).maybeSingle();
  const nurseName = nurse?.full_name || 'ALO Nurse';
  const nowIso = new Date().toISOString();
  const sysBody = resolutionNote
    ? `✓ Chat resolved and closed by ${nurseName}: ${resolutionNote}`
    : `✓ Chat resolved and closed by ${nurseName}.`;

  const { data: sysMsg } = await db
    .from('nurse_chat_messages')
    .insert({
      chat_id: id,
      sender_type: 'system',
      sender_id: req.session.sub,
      sender_name: nurseName,
      body: sysBody
    })
    .select()
    .single();

  const { data: updatedChat, error: updErr } = await db
    .from('nurse_chats')
    .update({
      status: 'closed',
      resolution_note: resolutionNote,
      assigned_nurse_id: chat.assigned_nurse_id || req.session.sub,
      assigned_nurse_name: chat.assigned_nurse_name || nurseName,
      unread_for_nurse: 0,
      closed_at: nowIso,
      last_message_preview: previewText(sysBody),
      last_message_at: nowIso
    })
    .eq('id', id)
    .select('id, chat_number, patient_id, patient_name, patient_phone, assigned_nurse_id, assigned_nurse_name, status, call_status, resolution_note, unread_for_nurse, last_message_preview, last_message_at, closed_at, created_at')
    .single();

  if (updErr) throw httpError(500, updErr.message);

  emitNurseChatEvent(id, {
    type: 'closed',
    chat: updatedChat,
    message: sysMsg || null
  });

  await audit(req, 'NURSE_CHAT_CLOSED', {
    resourceType: 'nurse_chat',
    resourceId: id,
    detail: { resolution_note: resolutionNote }
  });

  res.json({ ok: true, chat: updatedChat, message: sysMsg || null });
});
