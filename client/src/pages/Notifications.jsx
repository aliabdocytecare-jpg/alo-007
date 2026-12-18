// In-app notification center (F-NOTIF-02 secondary channel, always real).
import { api, fmtDate } from '../lib/api';
import { useI18n, translateNotification } from '../lib/i18n';
import { Msg, useAsync } from '../components/ui';

export default function Notifications() {
  const { t, lang } = useI18n();
  const { data, err, loading, reload } = useAsync(() => api.get('/notifications').then(r => r.data));
  const markRead = async id => { await api.post(`/notifications/${id}/read`); reload(); };
  return (
    <div>
      <div className="alo-page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0 }}>{t('notifications')}</h1>
          {data && (
            <span className={`alo-status-pill ${data.unread > 0 ? 'is-info' : 'is-neutral'}`}>
              {data.unread} {t('unread')}
            </span>
          )}
        </div>
        <button className="btn" onClick={reload}>{t('refresh')}</button>
      </div>
      <Msg err={err} />
      {loading && <p>{t('loading')}</p>}
      {data && !data.items.length && <p className="muted">{t('noItems')}</p>}
      {data?.items.map(n => {
        const loc = translateNotification(n, lang);
        return (
          <section className={`alo-notif-card ${n.is_read ? '' : 'is-unread'}`} key={n.id}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: '#062B62' }}>{loc.title}</strong>
              <span className="muted" style={{ fontSize: '0.82rem' }}>{fmtDate(n.created_at)}</span>
            </div>
            <p style={{ margin: '6px 0 0', fontWeight: 400 }}>{loc.body}</p>
            {!n.is_read && (
              <div style={{ marginTop: 10 }}>
                <button className="btn btn-sm" onClick={() => markRead(n.id)}>{t('markRead')}</button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}