// DEC-056: Patient Itemized Reports Request Upload Portal (/upload-reports/:token)
import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { api, errMsg } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { Msg } from '../../components/ui';

export default function ReportsUpload() {
  const { token } = useParams();
  const { t, toggle } = useI18n();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploadingIdx, setUploadingIdx] = useState(null);

  const fetchRequest = () => {
    api.get(`/public/reports-request/${token}`)
      .then(r => setData(r.data))
      .catch(e => setErr(errMsg(e) || t('invalidExpiredUploadLink')))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRequest();
  }, [token]);

  const handleFileUpload = async (index, file) => {
    if (!file) return;
    setErr('');
    setOk('');
    setUploadingIdx(index);

    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('item_index', index);

      await api.post(`/public/reports-request/${token}/upload`, fd);
      setOk(t('uploadedFileSuccess', { name: file.name }));
      fetchRequest();
    } catch (e) {
      setErr(errMsg(e) || t('fileUploadFailed'));
    } finally {
      setUploadingIdx(null);
    }
  };

  const header = (
    <div className="alo-public-header">
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <img src="/brand/alo-doctor-new-logo.svg" alt="ALO DOCTOR" style={{ height: 36, width: 'auto', display: 'block' }} />
        <span className="alo-brand-tenant-pill">{t('reportsUpload')}</span>
      </div>
      <button type="button" className="btn" onClick={toggle}>{t('language')}</button>
    </div>
  );

  if (loading) return <div className="wrap" style={{ maxWidth: 640 }}>{header}<p>{t('loading')}</p></div>;

  if (err && !data) {
    return (
      <div className="wrap" style={{ maxWidth: 640 }}>
        {header}
        <section className="box">
          <Msg err={err} />
          <p className="muted">{t('uploadLinkExpiredDesc')}</p>
        </section>
      </div>
    );
  }

  const items = data?.items || [];
  const caseNumber = data?.case_number;

  return (
    <div className="wrap" style={{ maxWidth: 640 }}>
      {header}
      <section className="box">
        <h1>{t('reportsUpload')}</h1>
        <p className="muted">{t('caseId')}: <strong>{caseNumber}</strong></p>
        <p>{t('reportsUploadHelp')}</p>
        {data?.notes && <p className="muted"><strong>{t('nurseNoteLabel')}</strong> {data.notes}</p>}

        <Msg err={err} ok={ok} />

        <div style={{ marginTop: 20 }}>
          <h2>{t('reportsChecklist')} ({items.filter(i => i.status === 'received').length}/{items.length})</h2>
          {items.map((item, idx) => (
            <div
              key={item.id || idx}
              style={{
                border: '1px solid #D9E3EF',
                borderRadius: 10,
                padding: 14,
                margin: '12px 0',
                background: item.status === 'received' ? '#F0FDF4' : '#FFFFFF'
              }}
            >
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ color: '#062B62' }}>
                  {item.name} {item.required && <span style={{ color: '#DC2626', fontWeight: 700 }}>*</span>}
                </strong>
                <span className={`alo-status-pill ${item.status === 'received' ? 'is-success' : item.status === 'waived' ? 'is-neutral' : 'is-warning'}`}>
                  {item.status === 'received' ? t('receivedStatus') : item.status === 'waived' ? t('waivedStatus') : t('pendingUploadStatus')}
                </span>
              </div>
              {item.description && <p className="muted" style={{ margin: '6px 0' }}>{item.description}</p>}

              {item.status !== 'received' && item.status !== 'waived' && (
                <div className="alo-upload-drop" style={{ marginTop: 10 }}>
                  <input
                    type="file"
                    id={`file-input-${idx}`}
                    style={{ display: 'none' }}
                    onChange={e => handleFileUpload(idx, e.target.files?.[0])}
                    disabled={uploadingIdx === idx}
                  />
                  <label htmlFor={`file-input-${idx}`} className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    {uploadingIdx === idx ? t('loading') : t('chooseUploadFile')}
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
