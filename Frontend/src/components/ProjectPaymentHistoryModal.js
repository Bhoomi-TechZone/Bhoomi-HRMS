import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../api/axios';
import './Pipeline.css';

const ALLOWED_RECEIPT_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'doc', 'docx', 'xls', 'xlsx'
]);
const MAX_RECEIPT_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

const parseAmount = (val) => {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
};

const formatFileSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

const inferMimeFromName = (name = '', fallbackMime = '') => {
  if (fallbackMime && fallbackMime !== 'application/octet-stream') return fallbackMime;
  const ext = String(name).split('.').pop()?.toLowerCase() || '';
  const map = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  return map[ext] || fallbackMime || 'application/octet-stream';
};

const hasRecordAttachment = (rec) => Boolean(
  rec && (rec.attachmentName || rec.attachmentUrl || rec.attachmentPath || rec.attachmentR2Key)
);

export default function ProjectPaymentHistoryModal({
  isOpen,
  onClose,
  project, // Project object (from ClientPayments or Projects)
  onPaymentUpdated, // Callback to refresh parent list
  currentUser
}) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Add payment form state
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMode, setPaymentMode] = useState('Bank Transfer');
  const [paymentStatus, setPaymentStatus] = useState('Paid');
  const [notes, setNotes] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadingRowId, setUploadingRowId] = useState(null);
  const [previewState, setPreviewState] = useState(null);

  const fileInputRef = useRef(null);
  const rowUploadInputRef = useRef(null);
  const pendingRowUploadIdRef = useRef(null);
  const previewBlobUrlRef = useRef('');

  const projId = project?._id || project?.id;
  const projectName = project?.projectName || project?.name || 'Project';
  const clientName = project?.clientName || project?.clientCompany || project?.client?.name || 'Client';
  const clientEmail = project?.clientEmail || project?.email || project?.client?.email || '';

  // Calculate project values (with GST support)
  const withGst = Boolean(project?.withGst === true || project?.withGst === 'true');
  const gstRate = parseFloat(project?.gstRate !== undefined ? project?.gstRate : 18) || 18;
  const rawBase = parseAmount(project?.baseAmount || project?.projectValue || project?.budget || 0);
  const rawTotal = parseAmount(project?.totalAmount || 0);
  const baseValue = rawBase > 0 ? rawBase : (withGst && rawTotal > 0 ? Math.round(rawTotal / (1 + gstRate / 100)) : rawTotal);
  const gstAmount = withGst ? (baseValue * gstRate) / 100 : 0;
  const totalAmount = withGst
    ? (rawTotal > baseValue ? rawTotal : Math.round(baseValue + gstAmount))
    : (rawTotal > 0 ? rawTotal : baseValue);
  
  // Calculate paid & pending from records dynamically (or fallback to project.paidAmount)
  const paidFromRecords = records
    .filter(r => (r.paymentStatus || 'Paid').toLowerCase() === 'paid')
    .reduce((sum, r) => sum + parseAmount(r.paidAmount), 0);

  const effectivePaid = records.length > 0 ? paidFromRecords : parseAmount(project?.paidAmount || 0);
  const effectiveDue = Math.max(0, totalAmount - effectivePaid);
  const isFullyPaid = totalAmount > 0 && effectiveDue <= 0;

  const fetchRecords = useCallback(async () => {
    if (!projId) return;
    setLoading(true);
    try {
      const res = await api.get(`/payment-records?projectId=${projId}`);
      setRecords(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.warn('Fetch payment records error:', err);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [projId]);

  const clearSelectedAttachment = useCallback(() => {
    setAttachmentFile(null);
    setAttachmentError('');
    setAttachmentPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try { URL.revokeObjectURL(prev); } catch (_) {}
      }
      return '';
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const closePreviewModal = useCallback(() => {
    if (previewBlobUrlRef.current && previewBlobUrlRef.current.startsWith('blob:')) {
      try { URL.revokeObjectURL(previewBlobUrlRef.current); } catch (_) {}
    }
    previewBlobUrlRef.current = '';
    setPreviewState(null);
  }, []);

  useEffect(() => {
    if (isOpen && projId) {
      fetchRecords();
      setShowAddForm(false);
      setAmount('');
      setNotes('');
      setPaymentDate(new Date().toISOString().split('T')[0]);
      setPaymentMode('Bank Transfer');
      setPaymentStatus('Paid');
      clearSelectedAttachment();
      closePreviewModal();
    }
  }, [isOpen, projId, fetchRecords, clearSelectedAttachment, closePreviewModal]);

  useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current && previewBlobUrlRef.current.startsWith('blob:')) {
        try { URL.revokeObjectURL(previewBlobUrlRef.current); } catch (_) {}
      }
    };
  }, []);

  useEffect(() => {
    if (!previewState) return undefined;
    const onKeyDown = (evt) => {
      if (evt.key === 'Escape') {
        closePreviewModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewState, closePreviewModal]);

  const validateAndSelectReceipt = (file) => {
    if (!file) {
      clearSelectedAttachment();
      return;
    }
    const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_RECEIPT_EXTENSIONS.has(ext)) {
      setAttachmentError(`Unsupported file (.${ext || 'unknown'}). Allowed: JPG, JPEG, PNG, WEBP, GIF, PDF, DOC, DOCX, XLS, XLSX.`);
      return;
    }
    if (file.size > MAX_RECEIPT_SIZE_BYTES) {
      setAttachmentError(`File is too large (${formatFileSize(file.size)}). Maximum allowed size is 10 MB.`);
      return;
    }
    setAttachmentError('');
    setAttachmentFile(file);
    setAttachmentPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try { URL.revokeObjectURL(prev); } catch (_) {}
      }
      if (file.type?.startsWith('image/') || file.type === 'application/pdf' || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf'].includes(ext)) {
        return URL.createObjectURL(file);
      }
      return '';
    });
  };

  const handleOpenPreview = async (rec) => {
    if (!rec) return;
    if (previewBlobUrlRef.current && previewBlobUrlRef.current.startsWith('blob:')) {
      try { URL.revokeObjectURL(previewBlobUrlRef.current); } catch (_) {}
      previewBlobUrlRef.current = '';
    }

    const fileName = rec.attachmentName || 'Payment Receipt';
    const fallbackMime = inferMimeFromName(fileName, rec.attachmentMimeType || '');

    setPreviewState({
      record: rec,
      url: '',
      mimeType: fallbackMime,
      fileName,
      loading: true,
      error: '',
      zoom: 1,
      rotation: 0,
    });

    try {
      if (rec._id && (rec.attachmentR2Key || rec.attachmentPath || rec.attachmentUrl)) {
        const response = await api.get(`/payment-records/${rec._id}/attachment`, {
          responseType: 'blob'
        });
        const contentType = response.headers['content-type'] || fallbackMime;
        const blob = new Blob([response.data], { type: contentType });
        const objectUrl = URL.createObjectURL(blob);
        previewBlobUrlRef.current = objectUrl;
        setPreviewState((prev) => prev ? ({
          ...prev,
          url: objectUrl,
          mimeType: contentType,
          loading: false,
          error: ''
        }) : null);
        return;
      }

      const directUrl = rec.attachmentUrl || rec.attachmentPath || '';
      if (directUrl) {
        setPreviewState((prev) => prev ? ({
          ...prev,
          url: directUrl,
          mimeType: fallbackMime,
          loading: false,
          error: ''
        }) : null);
        return;
      }

      setPreviewState((prev) => prev ? ({
        ...prev,
        loading: false,
        error: 'Receipt file is unavailable for this payment record.'
      }) : null);
    } catch (err) {
      console.error('Error loading payment receipt preview:', err);
      setPreviewState((prev) => prev ? ({
        ...prev,
        loading: false,
        error: 'Failed to load payment receipt preview. You can try again or verify storage access.'
      }) : null);
    }
  };

  const handleOpenLocalFormFilePreview = () => {
    if (!attachmentFile || !attachmentPreviewUrl) return;
    if (previewBlobUrlRef.current && previewBlobUrlRef.current.startsWith('blob:')) {
      try { URL.revokeObjectURL(previewBlobUrlRef.current); } catch (_) {}
      previewBlobUrlRef.current = '';
    }
    setPreviewState({
      record: {
        paymentDate,
        paidAmount: amount ? `₹ ${parseAmount(amount).toLocaleString('en-IN')}` : '',
        paymentMode,
        attachmentSize: attachmentFile.size,
      },
      url: attachmentPreviewUrl,
      mimeType: inferMimeFromName(attachmentFile.name, attachmentFile.type),
      fileName: attachmentFile.name,
      loading: false,
      error: '',
      zoom: 1,
      rotation: 0,
      isLocalDraft: true,
    });
  };

  const handleTriggerRowReceiptUpload = (recId) => {
    pendingRowUploadIdRef.current = recId;
    if (rowUploadInputRef.current) {
      rowUploadInputRef.current.value = '';
      rowUploadInputRef.current.click();
    }
  };

  const handleRowReceiptFileChange = async (e) => {
    const file = e.target.files?.[0];
    const recId = pendingRowUploadIdRef.current;
    pendingRowUploadIdRef.current = null;
    e.target.value = '';
    if (!file || !recId) return;

    const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_RECEIPT_EXTENSIONS.has(ext)) {
      alert(`Unsupported file (.${ext || 'unknown'}). Allowed formats: JPG, JPEG, PNG, WEBP, GIF, PDF, DOC, DOCX, XLS, XLSX.`);
      return;
    }
    if (file.size > MAX_RECEIPT_SIZE_BYTES) {
      alert(`File size (${formatFileSize(file.size)}) exceeds the 10 MB limit.`);
      return;
    }

    try {
      setUploadingRowId(recId);
      const formData = new FormData();
      formData.append('attachment', file);
      await api.put(`/payment-records/${recId}`, formData);
      await fetchRecords();
      if (onPaymentUpdated) {
        onPaymentUpdated();
      }
    } catch (err) {
      console.error('Error uploading receipt to payment record:', err);
      alert(err?.response?.data?.message || 'Failed to upload payment receipt. Please try again.');
    } finally {
      setUploadingRowId(null);
    }
  };

  if (!isOpen || !project) return null;

  const handleSavePayment = async (e) => {
    e.preventDefault();
    const numAmount = parseAmount(amount);
    if (numAmount <= 0) {
      alert('Please enter a valid payment amount greater than 0.');
      return;
    }

    if (effectiveDue > 0 && numAmount > effectiveDue) {
      const confirmOverpay = window.confirm(
        `Note: The amount entered (₹${numAmount.toLocaleString('en-IN')}) exceeds the remaining pending balance of ₹${effectiveDue.toLocaleString('en-IN')}.\n\nDo you want to proceed with recording this payment?`
      );
      if (!confirmOverpay) return;
    }

    setSubmitting(true);
    try {
      const now = new Date();
      const defaultRecordedDate = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
      const defaultRecordedTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });

      const formattedPaidDate = paymentDate
        ? new Date(paymentDate).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-')
        : defaultRecordedDate;

      const formData = new FormData();
      formData.append('projectId', projId || '');
      formData.append('projectCode', project?.projectId || project?.id || '');
      formData.append('projectTypes', JSON.stringify(Array.isArray(project?.projectTypes) ? project.projectTypes : []));
      formData.append('clientName', clientName || '');
      formData.append('clientEmail', clientEmail || '');
      formData.append('projectName', projectName || '');
      formData.append('paidAmount', `₹ ${numAmount.toLocaleString('en-IN')}`);
      formData.append('paymentMode', paymentMode || 'Bank Transfer');
      formData.append('paymentStatus', paymentStatus || 'Paid');
      formData.append('paymentDate', formattedPaidDate);
      formData.append('recordedOnDate', defaultRecordedDate);
      formData.append('recordedOnTime', defaultRecordedTime);
      formData.append('recordedOn', `${defaultRecordedDate}, ${defaultRecordedTime}`);
      formData.append('notes', notes || '');
      formData.append(
        'addedBy',
        currentUser ? `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || currentUser.name || currentUser.email : ''
      );
      if (attachmentFile) {
        formData.append('attachment', attachmentFile);
      }

      await api.post('/payment-records', formData);

      // Reset form
      setAmount('');
      setNotes('');
      clearSelectedAttachment();
      setShowAddForm(false);

      // Refresh records and parent list
      await fetchRecords();
      if (onPaymentUpdated) {
        await onPaymentUpdated();
      }
      alert('Payment record added successfully!');
    } catch (err) {
      console.error('Error saving payment record:', err);
      alert('Failed to save payment record. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRecord = async (recId) => {
    if (!window.confirm('Are you sure you want to delete this payment record? The total received amount will be adjusted.')) {
      return;
    }
    try {
      await api.delete(`/payment-records/${recId}`);
      await fetchRecords();
      if (onPaymentUpdated) {
        onPaymentUpdated();
      }
    } catch (err) {
      console.error('Error deleting payment record:', err);
      alert('Failed to delete payment record.');
    }
  };

  const handleUpdateRecordStatus = async (recId, newStatus) => {
    try {
      setLoading(true);
      await api.put(`/payment-records/${recId}`, { paymentStatus: newStatus });
      await fetchRecords();
      if (onPaymentUpdated) {
        onPaymentUpdated();
      }
    } catch (err) {
      console.error('Error updating payment record status:', err);
      alert('Failed to update payment record status.');
    } finally {
      setLoading(false);
    }
  };

  const handleMarkFullPaid = async () => {
    if (effectiveDue <= 0) return;
    if (!window.confirm(`Mark remaining balance of ₹${effectiveDue.toLocaleString('en-IN')} as fully Paid for this project?`)) return;
    try {
      setSubmitting(true);
      const now = new Date();
      const defaultRecordedDate = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
      const defaultRecordedTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });

      await api.post('/payment-records', {
        projectId: projId,
        projectCode: project?.projectId || project?.id || '',
        projectTypes: Array.isArray(project?.projectTypes) ? project.projectTypes : [],
        clientName,
        clientEmail,
        projectName,
        paidAmount: `₹ ${effectiveDue.toLocaleString('en-IN')}`,
        paymentMode: 'Bank Transfer',
        paymentStatus: 'Paid',
        paymentDate: defaultRecordedDate,
        recordedOnDate: defaultRecordedDate,
        recordedOnTime: defaultRecordedTime,
        recordedOn: `${defaultRecordedDate}, ${defaultRecordedTime}`,
        notes: `Marked as full payment by ${currentUser?.firstName || currentUser?.name || 'Admin'}`,
        addedBy: currentUser ? `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || currentUser.name || currentUser.email : ''
      });

      await fetchRecords();
      if (onPaymentUpdated) {
        onPaymentUpdated();
      }
      alert('Full remaining payment marked as Paid successfully!');
    } catch (err) {
      console.error('Error recording full payment:', err);
      alert('Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="pipeline-milestone-modal-overlay"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="pipeline-milestone-modal-card" style={{ maxWidth: '1040px' }}>
        {/* Header */}
        <div className="pipeline-milestone-modal-header">
          <div className="pipeline-milestone-modal-header-left">
            <div className="pipeline-milestone-modal-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </div>
            <div>
              <h2 className="pipeline-milestone-modal-title">Payment History & Records</h2>
              <p className="pipeline-milestone-modal-subtitle" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span>Project: <strong>{projectName}</strong> • Client: {clientName}</span>
                {Array.isArray(project?.projectTypes) && project.projectTypes.map((pt, idx) => (
                  <span
                    key={`pmh-pt-${idx}`}
                    style={{
                      fontSize: '10px',
                      color: '#1e40af',
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      padding: '1.5px 7px',
                      borderRadius: '999px',
                      fontWeight: 600
                    }}
                  >
                    {pt}
                  </span>
                ))}
                {withGst && (
                  <span style={{
                    fontSize: '10px',
                    color: '#166534',
                    background: '#dcfce7',
                    border: '1px solid #bbf7d0',
                    padding: '1.5px 7px',
                    borderRadius: '4px',
                    fontWeight: 700
                  }}>
                    Includes {gstRate}% GST
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="pipeline-milestone-modal-close-btn"
            onClick={onClose}
            title="Close"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Summary Tiles */}
        <div className="pipeline-milestone-modal-summary-row">
          <div className="pipeline-milestone-summary-tile">
            <div className="pipeline-milestone-summary-tile-label">Total Amount</div>
            <div className="pipeline-milestone-summary-tile-val blue" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span>₹{totalAmount.toLocaleString('en-IN')}</span>
              {withGst && (
                <span style={{
                  fontSize: '9.5px',
                  color: '#166534',
                  background: '#dcfce7',
                  border: '1px solid #bbf7d0',
                  padding: '1px 6px',
                  borderRadius: '4px',
                  fontWeight: 700,
                  lineHeight: '1.4'
                }}>
                  {gstRate}% GST
                </span>
              )}
            </div>
            <div style={{ fontSize: '10px', color: '#64748b', marginTop: '2px' }}>
              {withGst ? (
                <span>
                  Base: <strong>₹{Math.round(baseValue).toLocaleString('en-IN')}</strong>
                </span>
              ) : (
                'Base Project Value'
              )}
            </div>
          </div>

          <div className="pipeline-milestone-summary-tile">
            <div className="pipeline-milestone-summary-tile-label">Total Received</div>
            <div className="pipeline-milestone-summary-tile-val green">
              ₹{effectivePaid.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '10px', color: '#16a34a', marginTop: '2px', fontWeight: 600 }}>
              {totalAmount > 0 ? `${Math.round((effectivePaid / totalAmount) * 100)}% Collected` : '0%'}
            </div>
          </div>

          <div className="pipeline-milestone-summary-tile">
            <div className="pipeline-milestone-summary-tile-label">Pending Due</div>
            <div className="pipeline-milestone-summary-tile-val orange" style={{ color: effectiveDue > 0 ? '#ea580c' : '#16a34a' }}>
              ₹{effectiveDue.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '10px', color: effectiveDue > 0 ? '#ea580c' : '#16a34a', marginTop: '2px', fontWeight: 600 }}>
              {effectiveDue <= 0 ? '✓ Fully Settled' : 'Payment Awaited'}
            </div>
          </div>

          <div className="pipeline-milestone-summary-tile">
            <div className="pipeline-milestone-summary-tile-label">Payment Entries</div>
            <div className="pipeline-milestone-summary-tile-val">
              {records.length}
            </div>
            <div style={{ fontSize: '10px', color: '#64748b', marginTop: '2px' }}>
              Received Installments
            </div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="pipeline-milestone-modal-body">
          {/* Toolbar */}
          <div className="pipeline-milestone-modal-toolbar">
            <span className="pipeline-milestone-modal-toolbar-title">
              Received Payment Installments ({records.length})
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {isFullyPaid ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 12px', borderRadius: '20px', background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', fontSize: '11px', fontWeight: 700 }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><polyline points="20 6 9 17 4 12" /></svg>
                  Fully Paid
                </span>
              ) : (
                <>
                  {effectiveDue > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkFullPaid}
                      disabled={submitting}
                      title="Mark full remaining due as Paid"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '7px 12px',
                        borderRadius: '8px',
                        background: '#ecfdf5',
                        color: '#059669',
                        border: '1px solid #a7f3d0',
                        fontWeight: 700,
                        fontSize: '12px',
                        cursor: submitting ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                      Mark Full Paid
                    </button>
                  )}
                  <button
                    type="button"
                    className="pipeline-add-payment-btn"
                    onClick={() => setShowAddForm(prev => !prev)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 14px',
                      borderRadius: '8px',
                      background: showAddForm ? '#f1f5f9' : '#16a34a',
                      color: showAddForm ? '#334155' : '#ffffff',
                      border: 'none',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'pointer'
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      {showAddForm ? (
                        <>
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </>
                      ) : (
                        <>
                          <line x1="12" y1="5" x2="12" y2="19" />
                          <line x1="5" y1="12" x2="19" y2="12" />
                        </>
                      )}
                    </svg>
                    {showAddForm ? 'Cancel Entry' : 'Add Payment'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Add Payment Form (collapsible) */}
          {showAddForm && (
            <div style={{ background: '#f8fafc', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '16px 20px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#16a34a' }}></span>
                  Record New Payment Installment
                </div>
                {effectiveDue > 0 && (
                  <span style={{ fontSize: '11px', color: '#ea580c', background: '#fff7ed', border: '1px solid #fed7aa', padding: '2px 8px', borderRadius: '6px', fontWeight: 600 }}>
                    Remaining Due: ₹{effectiveDue.toLocaleString('en-IN')}
                  </span>
                )}
              </div>

              <form onSubmit={handleSavePayment}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                      Amount Received (₹) <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="1"
                      required
                      placeholder={`e.g. ${effectiveDue > 0 ? effectiveDue : 5000}`}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12.5px', fontWeight: 600, outline: 'none' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                      Payment Date <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      style={{ width: '100%', padding: '7.5px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', outline: 'none' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                      Payment Mode <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', outline: 'none', background: '#fff' }}
                    >
                      <option value="Bank Transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
                      <option value="UPI / Wallet">UPI / QR Code</option>
                      <option value="Credit Card">Credit Card</option>
                      <option value="Debit Card">Debit Card</option>
                      <option value="Cash">Cash</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                      Status
                    </label>
                    <select
                      value={paymentStatus}
                      onChange={(e) => setPaymentStatus(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', outline: 'none', background: '#fff' }}
                    >
                      <option value="Paid">Paid / Received</option>
                      <option value="Partial">Partial</option>
                      <option value="Pending">Pending Verification</option>
                    </select>
                  </div>
                </div>

                <div style={{ marginTop: '12px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                    Notes / Transaction Reference (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. UTR / Transaction ID #123456, cheque number, or bank details"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', outline: 'none' }}
                  />
                </div>

                {/* Payment Receipt Attachment Upload */}
                <div style={{ marginTop: '12px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                    Payment Receipt / Attachment (Optional)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx"
                    onChange={(e) => validateAndSelectReceipt(e.target.files?.[0])}
                    style={{ display: 'none' }}
                  />

                  {!attachmentFile ? (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => fileInputRef.current?.click()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setIsDraggingFile(true);
                      }}
                      onDragLeave={() => setIsDraggingFile(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setIsDraggingFile(false);
                        const dropped = e.dataTransfer?.files?.[0];
                        if (dropped) validateAndSelectReceipt(dropped);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '10px 14px',
                        borderRadius: '9px',
                        border: `1.5px dashed ${isDraggingFile ? '#16a34a' : '#cbd5e1'}`,
                        background: isDraggingFile ? '#f0fdf4' : '#ffffff',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <div style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '8px',
                          background: '#f1f5f9',
                          color: '#16a34a',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}>
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="17 8 12 3 7 8" />
                            <line x1="12" y1="3" x2="12" y2="15" />
                          </svg>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                            Upload payment receipt image or document
                          </div>
                          <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '1px' }}>
                            Drag & drop or click to browse • JPG, PNG, WEBP, GIF, PDF (max 10 MB)
                          </div>
                        </div>
                      </div>
                      <span style={{
                        padding: '5px 12px',
                        borderRadius: '6px',
                        background: '#ecfdf5',
                        color: '#15803d',
                        border: '1px solid #bbf7d0',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        whiteSpace: 'nowrap'
                      }}>
                        Choose File
                      </span>
                    </div>
                  ) : (
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      padding: '8px 12px',
                      borderRadius: '9px',
                      border: '1px solid #bbf7d0',
                      background: '#f0fdf4'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        {attachmentFile.type?.startsWith('image/') && attachmentPreviewUrl ? (
                          <img
                            src={attachmentPreviewUrl}
                            alt={attachmentFile.name}
                            onClick={handleOpenLocalFormFilePreview}
                            title="Click to preview receipt"
                            style={{
                              width: '40px',
                              height: '40px',
                              objectFit: 'cover',
                              borderRadius: '7px',
                              border: '1px solid #cbd5e1',
                              cursor: 'pointer',
                              flexShrink: 0,
                              background: '#fff'
                            }}
                          />
                        ) : (
                          <div style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '7px',
                            background: '#dcfce7',
                            color: '#15803d',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0
                          }}>
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                              <polyline points="14 2 14 8 20 8" />
                            </svg>
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '12px', fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {attachmentFile.name}
                          </div>
                          <div style={{ fontSize: '10.5px', color: '#15803d', fontWeight: 500 }}>
                            {formatFileSize(attachmentFile.size)} • Ready to upload to Cloudflare R2
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        {attachmentPreviewUrl && (
                          <button
                            type="button"
                            onClick={handleOpenLocalFormFilePreview}
                            style={{
                              padding: '4px 10px',
                              borderRadius: '6px',
                              border: '1px solid #bfdbfe',
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: 'pointer'
                            }}
                          >
                            Preview
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={clearSelectedAttachment}
                          title="Remove selected file"
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            border: '1px solid #fecaca',
                            background: '#fff',
                            color: '#dc2626',
                            fontSize: '11px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}

                  {attachmentError && (
                    <div style={{ marginTop: '5px', fontSize: '11px', color: '#dc2626', fontWeight: 500 }}>
                      {attachmentError}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      clearSelectedAttachment();
                      setShowAddForm(false);
                    }}
                    style={{ padding: '7px 14px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    style={{ padding: '7px 18px', borderRadius: '7px', border: 'none', background: '#16a34a', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: submitting ? 'not-allowed' : 'pointer' }}
                  >
                    {submitting ? 'Saving...' : 'Save Payment Record'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Records Table */}
          {loading ? (
            <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>
              Loading payment history records...
            </div>
          ) : records.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', background: '#f8fafc', borderRadius: '12px', border: '1px dashed #cbd5e1' }}>
              <div style={{ fontSize: '30px', marginBottom: '6px' }}>💳</div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#334155' }}>No payment records found for this project</div>
              <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '4px', maxWidth: '360px', margin: '4px auto 14px' }}>
                You can record payments in installments until the total project amount is fully received.
              </div>
              {!isFullyPaid && (
                <button
                  type="button"
                  onClick={() => setShowAddForm(true)}
                  style={{ padding: '7px 16px', borderRadius: '8px', background: '#16a34a', color: '#fff', border: 'none', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                >
                  + Add First Payment
                </button>
              )}
            </div>
          ) : (
            <div className="pipeline-milestone-table-wrap" style={{ maxHeight: '360px' }}>
              <table className="pipeline-milestone-table">
                <thead>
                  <tr>
                    <th style={{ width: '40px' }}>#</th>
                    <th>Payment Date</th>
                    <th>Amount Paid</th>
                    <th>Payment Mode</th>
                    <th>Status</th>
                    <th>Receipt</th>
                    <th>Notes / Ref</th>
                    <th>Recorded By</th>
                    <th style={{ textAlign: 'center', width: '50px' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((rec, idx) => (
                    <tr key={rec._id || idx}>
                      <td style={{ fontWeight: 700, color: '#94a3b8' }}>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap' }}>
                        {rec.paymentDate || rec.recordedOnDate || '—'}
                      </td>
                      <td style={{ fontWeight: 700, color: '#16a34a', fontSize: '12.5px', whiteSpace: 'nowrap' }}>
                        {rec.paidAmount?.startsWith('₹') ? rec.paidAmount : `₹ ${parseAmount(rec.paidAmount).toLocaleString('en-IN')}`}
                      </td>
                      <td>
                        <span className="pipeline-milestone-mode-pill">
                          {rec.paymentMode || 'Bank Transfer'}
                        </span>
                      </td>
                      <td>
                        {(() => {
                          const isPaid = (rec.paymentStatus || 'Paid').toLowerCase() === 'paid';
                          const bg = isPaid ? '#dcfce7' : '#fef3c7';
                          const color = isPaid ? '#15803d' : '#b45309';
                          const border = isPaid ? '#86efac' : '#fcd34d';
                          const chevron = isPaid ? '%2315803d' : '%23b45309';

                          return (
                            <select
                              value={isPaid ? 'Paid' : 'Pending'}
                              onChange={(e) => handleUpdateRecordStatus(rec._id, e.target.value)}
                              title="Update Payment Record Status"
                              style={{
                                appearance: 'none',
                                WebkitAppearance: 'none',
                                MozAppearance: 'none',
                                background: `${bg} url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='${chevron}' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>") no-repeat right 8px center`,
                                color: color,
                                border: `1.5px solid ${border}`,
                                borderRadius: '50px',
                                padding: '3px 22px 3px 9px',
                                fontSize: '10px',
                                fontWeight: 700,
                                textTransform: 'uppercase',
                                letterSpacing: '0.03em',
                                cursor: 'pointer',
                                outline: 'none'
                              }}
                            >
                              <option value="Paid" style={{ background: '#fff', color: '#15803d' }}>PAID</option>
                              <option value="Pending" style={{ background: '#fff', color: '#b45309' }}>PENDING</option>
                            </select>
                          );
                        })()}
                      </td>
                      <td>
                        {hasRecordAttachment(rec) ? (
                          <button
                            type="button"
                            onClick={() => handleOpenPreview(rec)}
                            title={rec.attachmentName || 'View Payment Receipt'}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '3.5px 10px',
                              borderRadius: '6px',
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                            <span>View Receipt</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={uploadingRowId === rec._id}
                            onClick={() => handleTriggerRowReceiptUpload(rec._id)}
                            title="Attach payment receipt to this installment"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 9px',
                              borderRadius: '6px',
                              background: '#f8fafc',
                              color: '#475569',
                              border: '1px dashed #cbd5e1',
                              fontSize: '11px',
                              fontWeight: 600,
                              cursor: uploadingRowId === rec._id ? 'not-allowed' : 'pointer',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {uploadingRowId === rec._id ? (
                              <span>Uploading...</span>
                            ) : (
                              <>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="17 8 12 3 7 8" />
                                  <line x1="12" y1="3" x2="12" y2="15" />
                                </svg>
                                <span>Attach</span>
                              </>
                            )}
                          </button>
                        )}
                      </td>
                      <td style={{ color: '#475569', maxWidth: '190px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {rec.notes || '—'}
                      </td>
                      <td style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                        {(() => {
                          const nameColors = [
                            { bg: '#eff6ff', color: '#1e40af', border: '#bfdbfe' }, // Blue
                            { bg: '#f5f3ff', color: '#5b21b6', border: '#e9d5ff' }, // Purple
                            { bg: '#fdf2f8', color: '#9d174d', border: '#fbcfe8' }, // Pink
                            { bg: '#fffbeb', color: '#92400e', border: '#fde68a' }, // Amber
                            { bg: '#f0fdf4', color: '#065f46', border: '#bbf7d0' }, // Emerald
                            { bg: '#fef2f2', color: '#991b1b', border: '#fca5a5' }, // Red
                            { bg: '#f0fdfa', color: '#0f766e', border: '#99f6e4' }  // Teal
                          ];
                          const nameStr = rec.createdBy ? `${rec.createdBy.firstName || ''} ${rec.createdBy.lastName || ''}`.trim() || rec.createdBy.email : (rec.addedBy || 'Admin System');
                          const colorIdx = nameStr.length > 0 ? nameStr.charCodeAt(0) % nameColors.length : 0;
                          const c = nameColors[colorIdx];
                          return (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background: c.bg,
                              color: c.color,
                              border: `1px solid ${c.border}`,
                              fontSize: '10.5px',
                              fontWeight: 600
                            }}>
                              {nameStr}
                            </span>
                          );
                        })()}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(rec._id)}
                          title="Delete payment record"
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#dc2626',
                            cursor: 'pointer',
                            padding: '4px',
                            borderRadius: '4px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '14px 26px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'flex-end', background: '#fafbfc' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '7px 20px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              fontSize: '12.5px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Close
          </button>
        </div>
      </div>
      {/* Hidden input for uploading receipt to an existing payment row */}
      <input
        ref={rowUploadInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx"
        onChange={handleRowReceiptFileChange}
        style={{ display: 'none' }}
      />

      {/* Professional Receipt Preview Lightbox Modal */}
      {previewState && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) closePreviewModal(); }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10050,
            padding: '20px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '880px',
              maxHeight: '90vh',
              background: '#ffffff',
              borderRadius: '14px',
              boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              border: '1px solid #e2e8f0'
            }}
          >
            {/* Preview Header */}
            <div style={{
              padding: '14px 20px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              background: '#f8fafc',
              flexWrap: 'wrap'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                <div style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '9px',
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <polyline points="21 15 16 10 5 21" />
                  </svg>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {previewState.fileName || 'Payment Receipt'}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '2px' }}>
                    {previewState.record?.paidAmount && (
                      <span style={{ color: '#15803d', fontWeight: 600 }}>
                        {String(previewState.record.paidAmount).startsWith('₹')
                          ? previewState.record.paidAmount
                          : `₹ ${parseAmount(previewState.record.paidAmount).toLocaleString('en-IN')}`}
                      </span>
                    )}
                    {previewState.record?.paymentDate && (
                      <span>• {previewState.record.paymentDate}</span>
                    )}
                    {previewState.record?.paymentMode && (
                      <span>• {previewState.record.paymentMode}</span>
                    )}
                    {previewState.record?.attachmentSize > 0 && (
                      <span>• {formatFileSize(previewState.record.attachmentSize)}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Toolbar Actions */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, flexWrap: 'wrap' }}>
                {previewState.url && previewState.mimeType?.startsWith('image/') && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewState((p) => p ? ({ ...p, zoom: Math.max(0.5, +(p.zoom - 0.25).toFixed(2)) }) : null)}
                      title="Zoom Out"
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      −
                    </button>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#475569', minWidth: '42px', textAlign: 'center' }}>
                      {Math.round((previewState.zoom || 1) * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewState((p) => p ? ({ ...p, zoom: Math.min(3, +(p.zoom + 0.25).toFixed(2)) }) : null)}
                      title="Zoom In"
                      style={{
                        padding: '5px 9px',
                        borderRadius: '7px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewState((p) => p ? ({ ...p, rotation: (p.rotation + 90) % 360 }) : null)}
                      title="Rotate 90°"
                      style={{
                        padding: '5px 10px',
                        borderRadius: '7px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="23 4 23 10 17 10" />
                        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                      </svg>
                      Rotate
                    </button>
                    {(previewState.zoom !== 1 || previewState.rotation !== 0) && (
                      <button
                        type="button"
                        onClick={() => setPreviewState((p) => p ? ({ ...p, zoom: 1, rotation: 0 }) : null)}
                        style={{
                          padding: '5px 9px',
                          borderRadius: '7px',
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          color: '#475569',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </>
                )}

                {previewState.url && (
                  <a
                    href={previewState.url}
                    download={previewState.fileName || 'payment-receipt'}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '7px',
                      background: '#16a34a',
                      color: '#ffffff',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px'
                    }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Download
                  </a>
                )}

                <button
                  type="button"
                  onClick={closePreviewModal}
                  title="Close preview"
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '7px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>

            {/* Preview Body */}
            <div style={{
              flex: 1,
              minHeight: '340px',
              maxHeight: '72vh',
              overflow: 'auto',
              background: '#0f172a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px'
            }}>
              {previewState.loading ? (
                <div style={{ color: '#e2e8f0', fontSize: '13px', textAlign: 'center' }}>
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    border: '3px solid rgba(255,255,255,0.2)',
                    borderTopColor: '#22c55e',
                    margin: '0 auto 10px',
                    animation: 'spin 0.8s linear infinite'
                  }} />
                  Loading payment receipt...
                </div>
              ) : previewState.error ? (
                <div style={{
                  background: '#ffffff',
                  padding: '22px 28px',
                  borderRadius: '10px',
                  maxWidth: '420px',
                  textAlign: 'center',
                  color: '#dc2626',
                  fontSize: '13px',
                  fontWeight: 500
                }}>
                  {previewState.error}
                </div>
              ) : previewState.mimeType?.startsWith('image/') ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '8px' }}>
                  <img
                    src={previewState.url}
                    alt={previewState.fileName || 'Payment Receipt'}
                    style={{
                      maxWidth: previewState.zoom === 1 ? '100%' : 'none',
                      maxHeight: previewState.zoom === 1 ? '64vh' : 'none',
                      borderRadius: '8px',
                      boxShadow: '0 12px 36px rgba(0,0,0,0.45)',
                      background: '#ffffff',
                      transform: `scale(${previewState.zoom || 1}) rotate(${previewState.rotation || 0}deg)`,
                      transformOrigin: 'center center',
                      transition: 'transform 0.18s ease'
                    }}
                  />
                </div>
              ) : previewState.mimeType?.includes('pdf') ? (
                <iframe
                  src={previewState.url}
                  title={previewState.fileName || 'Payment Receipt PDF'}
                  style={{
                    width: '100%',
                    height: '66vh',
                    border: 'none',
                    borderRadius: '8px',
                    background: '#ffffff'
                  }}
                />
              ) : (
                <div style={{
                  background: '#ffffff',
                  padding: '28px 34px',
                  borderRadius: '12px',
                  textAlign: 'center',
                  maxWidth: '420px'
                }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>
                    {previewState.fileName}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#64748b', marginBottom: '16px' }}>
                    Inline preview is not available for this document format. Please download it to view.
                  </div>
                  <a
                    href={previewState.url}
                    download={previewState.fileName || 'payment-receipt'}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '9px 18px',
                      borderRadius: '8px',
                      background: '#16a34a',
                      color: '#ffffff',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      textDecoration: 'none'
                    }}
                  >
                    Download Receipt
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
