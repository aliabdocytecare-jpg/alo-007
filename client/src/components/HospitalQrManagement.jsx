// Phase 2: Hospital Admin QR Code Management Section
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { errMsg, fmtDate } from '../lib/api';
import { useI18n, translateDynamic } from '../lib/i18n';
import { Msg } from './ui';
import {
  fetchHospitalQr,
  isExplicitMockQrEnabled,
  isHospitalQrUiEnabled,
  regenerateHospitalQr,
  updateHospitalQrStatus
} from '../services/hospitalQrService';

export default function HospitalQrManagement({ session }) {
  const { t, lang } = useI18n();
  const [qrData, setQrData] = useState(null);
  const [qrImageUrl, setQrImageUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');

  const qrUiAllowed = isHospitalQrUiEnabled();

  const loadQr = async () => {
    if (!qrUiAllowed) {
      setQrData({ ok: true, feature_enabled: false, code: 'QR_FEATURE_UNAVAILABLE' });
      setLoading(false);
      return;
    }
    setErr('');
    setLoading(true);
    try {
      const data = await fetchHospitalQr({ session });
      setQrData(data);
    } catch (e) {
      if (e?.response?.status === 503 || e?.response?.data?.code === 'QR_FEATURE_UNAVAILABLE') {
        setQrData({ ok: true, feature_enabled: false, code: 'QR_FEATURE_UNAVAILABLE' });
      } else {
        setErr(errMsg(e) || t('qrLoadError'));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQr();
  }, [session?.hospital_id, session?.tenant?.id]);

  useEffect(() => {
    let active = true;
    if (!qrData?.qr_url) {
      setQrImageUrl('');
      return () => { active = false; };
    }
    QRCode.toDataURL(qrData.qr_url, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#062B62', light: '#FFFFFF' }
    })
      .then((url) => { if (active) setQrImageUrl(url); })
      .catch(() => { if (active) setQrImageUrl(''); });

    return () => { active = false; };
  }, [qrData?.qr_url]);

  const handleRegenerate = async () => {
    if (!window.confirm(t('confirmRegenerateQr'))) return;
    setErr('');
    setOk('');
    setBusy(true);
    try {
      const updated = await regenerateHospitalQr({ session });
      setQrData(updated);
      setOk(t('qrRegeneratedMsg'));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!qrData) return;
    setErr('');
    setOk('');
    setBusy(true);
    try {
      const updated = await updateHospitalQrStatus({ session, isActive: !qrData.is_active });
      setQrData(updated);
      setOk(t('qrStatusUpdatedMsg'));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!qrData?.qr_url) return;
    setErr('');
    try {
      const hiResUrl = await QRCode.toDataURL(qrData.qr_url, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#062B62', light: '#FFFFFF' }
      });
      const slug = (qrData.hospital?.short_name || qrData.hospital?.id || 'hospital')
        .replace(/[^A-Za-z0-9_-]/g, '_');
      const link = document.createElement('a');
      link.href = hiResUrl;
      link.download = `${slug}_QR_Checkin.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      setErr(t('qrDownloadError'));
    }
  };

  const handleCopyLink = async () => {
    if (!qrData?.qr_url) return;
    setErr('');
    setOk('');
    try {
      await navigator.clipboard.writeText(qrData.qr_url);
      setOk(t('copiedQrLinkMsg'));
    } catch {
      setOk(qrData.qr_url);
    }
  };

  const hosp = qrData?.hospital || session?.tenant || session?.hospital || {};
  const hospitalTitle = (lang === 'ar' && hosp.name_ar) ? hosp.name_ar : (hosp.name || t('hospitalClinic'));

  return (
    <section className="box" data-testid="hospital-qr-management">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>{t('qrManagementTitle')}</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>{t('qrManagementSubtitle')}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {isExplicitMockQrEnabled() && qrData?.mock_mode && (
            <span className="badge" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>
              {t('qrMockModeNotice')}
            </span>
          )}
          {qrData && qrData.feature_enabled !== false && (
            <span
              className="badge"
              data-testid="qr-status-badge"
              style={{
                background: qrData.is_active ? '#dcfce7' : '#fee2e2',
                color: qrData.is_active ? '#166534' : '#991b1b',
                border: `1px solid ${qrData.is_active ? '#86efac' : '#fca5a5'}`,
                fontWeight: 600
              }}
            >
              {qrData.is_active ? t('activeLabel') : t('inactiveLabel')}
            </span>
          )}
        </div>
      </div>

      <Msg err={err} ok={ok} />

      {loading ? (
        <p className="muted" style={{ marginTop: 14 }}>{t('loading')}</p>
      ) : qrData?.feature_enabled === false ? (
        <div
          data-testid="qr-unavailable-notice"
          style={{
            marginTop: 14,
            background: '#F8FAFC',
            border: '1px solid #CBD5E1',
            borderRadius: 10,
            padding: '12px 14px',
            color: '#475569',
            fontSize: '0.92rem'
          }}
        >
          <strong>{t('qrFeatureUnavailableTitle')}</strong>
          <div style={{ marginTop: 4 }}>{t('qrFeatureUnavailableDesc')}</div>
        </div>
      ) : qrData ? (
        <div className="alo-qr-layout">
          <div className="alo-qr-preview-card">
            <div style={{ fontWeight: 700, color: '#062B62', marginBottom: 8 }}>{hospitalTitle}</div>
            {qrImageUrl ? (
              <div style={{ position: 'relative', display: 'inline-block', padding: 12, background: '#fff', border: '1px solid #D9E3EF', borderRadius: 12 }}>
                <img
                  src={qrImageUrl}
                  alt={t('qrManagementTitle')}
                  data-testid="hospital-qr-image"
                  style={{
                    width: 220,
                    height: 220,
                    maxWidth: '100%',
                    display: 'block',
                    opacity: qrData.is_active ? 1 : 0.4
                  }}
                />
              </div>
            ) : (
              <p className="muted">{t('loading')}</p>
            )}
            <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
              {hosp.short_name ? `${hosp.short_name} · ` : ''}{hosp.city ? translateDynamic(hosp.city, lang) : ''}
            </div>
          </div>

          <div className="alo-qr-details">
            <div className="alo-qr-meta-box">
              <div>
                <strong>{t('hospitalName')}:</strong> {hospitalTitle}
              </div>
              <div style={{ marginTop: 6 }}>
                <strong>{t('qrHospitalIdLabel')}:</strong>{' '}
                <code dir="ltr">{hosp.id}</code>
              </div>
              <div style={{ marginTop: 6 }}>
                <strong>{t('qrStatusLabel')}:</strong>{' '}
                <span>{qrData.is_active ? t('activeLabel') : t('inactiveLabel')}</span>
              </div>
              <div style={{ marginTop: 6 }}>
                <strong>{t('qrTokenLabel')}:</strong>{' '}
                <code dir="ltr" data-testid="qr-token-value" style={{ wordBreak: 'break-all' }}>
                  {qrData.qr_token}
                </code>
              </div>
              <div style={{ marginTop: 6 }}>
                <strong>{t('qrUrlLabel')}:</strong>{' '}
                <code dir="ltr" data-testid="qr-url-value" style={{ wordBreak: 'break-all', display: 'inline-block', marginTop: 2 }}>
                  {qrData.qr_url}
                </code>
              </div>
              <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                {t('qrGeneratedAtLabel')}: {fmtDate(qrData.generated_at)}
                {qrData.regenerated_at && (
                  <> · {t('qrRegeneratedAtLabel')}: {fmtDate(qrData.regenerated_at)}</>
                )}
              </div>
            </div>

            <div className="row" style={{ marginTop: 14, gap: 10, flexWrap: 'wrap' }}>
              <button type="button" onClick={handleDownload} disabled={busy || !qrImageUrl} data-testid="qr-download-btn">
                ⬇ {t('downloadQrBtn')}
              </button>
              <button type="button" className="btn" onClick={handleCopyLink} disabled={busy} data-testid="qr-copy-btn">
                {t('copyQrLinkBtn')}
              </button>
              <button type="button" className="btn" onClick={handleRegenerate} disabled={busy} data-testid="qr-regenerate-btn">
                🔄 {t('regenerateQrBtn')}
              </button>
              <button type="button" className="btn" onClick={handleToggleStatus} disabled={busy} data-testid="qr-toggle-status-btn">
                {qrData.is_active ? t('deactivateQrBtn') : t('activateQrBtn')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
