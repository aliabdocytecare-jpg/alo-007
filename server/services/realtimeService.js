// DEC-062: Real-time Event Broadcaster for Hospital Clinic Queues & Displays
import EventEmitter from 'events';

class QueueEventEmitter extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
  }
}

export const queueEvents = new QueueEventEmitter();
export const nurseChatEvents = new QueueEventEmitter();
nurseChatEvents.setMaxListeners(200);

/**
 * Broadcasts a queue update event to all active SSE/WebSocket listeners for a hospital
 */
export function emitQueueUpdate(hospitalId, detail = {}) {
  if (!hospitalId) return;
  queueEvents.emit('queue_update', {
    hospitalId,
    timestamp: new Date().toISOString(),
    ...detail
  });
}

/**
 * Broadcasts a Talk-to-Nurse live chat event to patient & nurse SSE listeners
 */
export function emitNurseChatEvent(chatId, detail = {}) {
  if (!chatId) return;
  nurseChatEvents.emit('nurse_chat_update', {
    chatId,
    timestamp: new Date().toISOString(),
    ...detail
  });
}
