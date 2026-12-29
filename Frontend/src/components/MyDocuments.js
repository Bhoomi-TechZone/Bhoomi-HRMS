import { useCallback, useEffect, useState, useRef } from 'react';
import {
  FolderOpen,
  FileText,
  FileImage,
  FileSpreadsheet,
  Upload,
  Search,
  Eye,
  Download,
  Edit2,
  Trash2,
  MoreVertical,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Tag,
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';

const MAX_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024; // 5MB limit

const Sparkline = ({ data = [0, 0, 0, 0, 0, 0], color = '#6366f1' }) => {
  const w = 96;
  const h = 34;
  const safeData = data && data.length > 0 ? data : [0, 0, 0, 0, 0, 0];
  const allZero = safeData.every((v) => v === 0);
  const padX = 3;
  const padY = 4;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  if (allZero) {
    const y = h - padY;
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', overflow: 'visible' }}>
        <line x1={padX} y1={y} x2={w - padX} y2={y} stroke={color} strokeWidth="2" strokeLinecap="round" opacity="0.4" />
        <circle cx={w - padX} cy={y} r="2.5" fill={color} />
      </svg>
    );
  }

  const max = Math.max(...safeData, 1);
  const stepX = safeData.length > 1 ? innerW / (safeData.length - 1) : innerW;
  const pts = safeData.map((val, i) => ({
    x: +(padX + i * stepX).toFixed(1),
    y: +(padY + innerH - (val / max) * innerH).toFixed(1),
  }));
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const areaD = `${d} L${pts[pts.length - 1].x},${h} L${pts[0].x},${h} Z`;
  const gradId = `mydoc-sp-${color.replace('#', '')}`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="2.5" fill={color} />
    </svg>
  );
};

const getDynamicSparklineData = (items, filterFn = null) => {
  const now = new Date();
  const buckets = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({ year: d.getFullYear(), month: d.getMonth() });
  }
  const list = filterFn ? items.filter(filterFn) : items;
  return buckets.map(({ year, month }) =>
    list.filter((item) => {
      const dt = new Date(item.createdAt);
      return !Number.isNaN(dt.getTime()) && dt.getFullYear() === year && dt.getMonth() === month;
    }).length
  );
};

function MyDocuments({ embedded = false, onDocumentsChange }) {
  const { hasPermission } = useAuth();
  const canUpload = hasPermission?.('my-documents', 'create') || hasPermission?.('documents', 'create');
  const canEdit = hasPermission?.('my-documents', 'update') || hasPermission?.('documents', 'update');
  const canDelete = hasPermission?.('my-documents', 'delete') || hasPermission?.('documents', 'delete');

  const fileInputRef = useRef(null);
  const editFileInputRef = useRef(null);
  const [documents, setDocuments] = useState([]);
  const [filteredDocuments, setFilteredDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingDocument, setEditingDocument] = useState(null);
  const [viewDocument, setViewDocument] = useState(null);
  const [viewDocumentUrl, setViewDocumentUrl] = useState(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [selectedEditFileName, setSelectedEditFileName] = useState('');
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    category: 'Aadhar Card',
    file: null
  });
  const [editFormData, setEditFormData] = useState({
    title: '',
    description: '',
    category: 'Aadhar Card',
    file: null
  });

  const onDocumentsChangeRef = useRef(onDocumentsChange);
  useEffect(() => {
    onDocumentsChangeRef.current = onDocumentsChange;
  }, [onDocumentsChange]);

  const fetchMyDocuments = useCallback(async () => {
    try {
      const response = await api.get('/documents/my-documents');
      const list = Array.isArray(response.data) ? response.data : [];
      setDocuments(list);
      if (typeof onDocumentsChangeRef.current === 'function') {
        onDocumentsChangeRef.current(list);
      }
      setLoading(false);
    } catch (error) {
      console.error('Error fetching documents:', error);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMyDocuments();
  }, [fetchMyDocuments]);

  useEffect(() => {
    if (!openMenuId) return undefined;
    const handleOutside = (e) => {
      if (!e.target.closest('.mydoc-action-kebab')) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [openMenuId]);

  useEffect(() => {
    return () => {
      if (viewDocumentUrl && String(viewDocumentUrl).startsWith('blob:')) {
        URL.revokeObjectURL(viewDocumentUrl);
      }
    };
  }, [viewDocumentUrl]);

  useEffect(() => {
    filterDocuments();
    setCurrentPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documents, statusFilter, searchTerm]);

  const filterDocuments = () => {
    let filtered = [...documents];

    // Filter by status
    if (statusFilter !== 'all') {
      filtered = filtered.filter(doc => doc.status === statusFilter);
    }

    // Filter by search term
    if (searchTerm) {
      filtered = filtered.filter(doc =>
        doc.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
        doc.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        doc.category.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    setFilteredDocuments(filtered);
  };

  const handleUpload = async (e) => {
    e.preventDefault();

    if (!formData.file) {
      alert('Please select a file to upload');
      return;
    }

    if (formData.file.size > MAX_DOCUMENT_FILE_SIZE) {
      alert('File size exceeds the 5MB maximum limit. Please choose a file of 5MB or less.');
      return;
    }

    const uploadData = new FormData();
    uploadData.append('title', formData.title);
    uploadData.append('description', formData.description);
    uploadData.append('category', formData.category);
    uploadData.append('document', formData.file);

    try {
      await api.post('/documents', uploadData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setShowUploadModal(false);
      setFormData({
        title: '',
        description: '',
        category: 'Aadhar Card',
        file: null
      });
      setSelectedFileName('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      fetchMyDocuments();
      alert('Document uploaded successfully!');
    } catch (error) {
      const errorMsg = error.response?.data?.message || 'Error uploading document';
      alert(errorMsg);
      console.error('Upload error:', error);
    }
  };

  const handleDownload = async (id, filename) => {
    try {
      const response = await api.get(`/documents/${id}/download`, {
        responseType: 'blob'
      });

      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      alert('Error downloading document');
      console.error('Download error:', error);
    }
  };

  const handleView = async (doc) => {
    setViewDocument(doc);
    setViewLoading(true);

    if (viewDocumentUrl && String(viewDocumentUrl).startsWith('blob:')) {
      URL.revokeObjectURL(viewDocumentUrl);
    }
    setViewDocumentUrl(null);

    try {
      try {
        const signedRes = await api.get(`/documents/${doc._id}/preview-url`);
        if (signedRes?.data?.previewUrl) {
          setViewDocumentUrl(signedRes.data.previewUrl);
          return;
        }
      } catch (_) {
        // Fallback to direct blob streaming endpoint
      }

      let response;
      try {
        response = await api.get(`/documents/${doc._id}/preview`, { responseType: 'blob' });
      } catch (previewErr) {
        response = await api.get(`/documents/${doc._id}/download`, { responseType: 'blob' });
      }

      const mimeType = response.headers['content-type'] || doc.mimetype || 'application/octet-stream';
      const blobUrl = URL.createObjectURL(new Blob([response.data], { type: mimeType }));
      setViewDocumentUrl(blobUrl);
    } catch (error) {
      console.error('View document error:', error);
      setViewDocumentUrl(null);
    } finally {
      setViewLoading(false);
    }
  };

  const closeViewDocument = () => {
    if (viewDocumentUrl && String(viewDocumentUrl).startsWith('blob:')) {
      URL.revokeObjectURL(viewDocumentUrl);
    }
    setViewDocumentUrl(null);
    setViewDocument(null);
  };

  const handleEdit = (doc) => {
    setEditingDocument(doc);
    setEditFormData({
      title: doc.title || '',
      description: doc.description || '',
      category: doc.category || 'Other',
      file: null
    });
    setSelectedEditFileName('');
    if (editFileInputRef.current) {
      editFileInputRef.current.value = '';
    }
    setShowEditModal(true);
  };

  const handleUpdate = async (e) => {
    e.preventDefault();

    if (editFormData.file && editFormData.file.size > MAX_DOCUMENT_FILE_SIZE) {
      alert('File size exceeds the 5MB maximum limit. Please choose a file of 5MB or less.');
      return;
    }

    try {
      const updateData = new FormData();
      updateData.append('title', editFormData.title);
      updateData.append('description', editFormData.description || '');
      updateData.append('category', editFormData.category);
      if (editFormData.file) {
        updateData.append('document', editFormData.file);
      }

      await api.put(`/documents/my-documents/${editingDocument._id}`, updateData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setShowEditModal(false);
      setEditingDocument(null);
      setEditFormData({
        title: '',
        description: '',
        category: 'Aadhar Card',
        file: null
      });
      setSelectedEditFileName('');
      if (editFileInputRef.current) {
        editFileInputRef.current.value = '';
      }
      fetchMyDocuments();
      alert('Document updated successfully!');
    } catch (error) {
      const errorMsg = error.response?.data?.message || 'Error updating document';
      alert(errorMsg);
      console.error('Update error:', error);
    }
  };

  const handleDelete = async (id, title) => {
    if (!window.confirm(`Are you sure you want to delete "${title}"? This action cannot be undone.`)) {
      return;
    }

    try {
      await api.delete(`/documents/my-documents/${id}`);
      fetchMyDocuments();
      alert('Document deleted successfully!');
    } catch (error) {
      const errorMsg = error.response?.data?.message || 'Error deleting document';
      alert(errorMsg);
      console.error('Delete error:', error);
    }
  };

  const getFileTypeIcon = (doc) => {
    const mime = String(doc?.mimetype || '').toLowerCase();
    const fname = String(doc?.filename || doc?.title || '').toLowerCase();
    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/i.test(fname)) {
      return {
        icon: <FileImage size={18} strokeWidth={1.9} />,
        bg: '#eff6ff',
        color: '#2563eb',
        border: '#dbeafe',
      };
    }
    if (mime.includes('sheet') || mime.includes('excel') || /\.(xls|xlsx|csv)$/i.test(fname)) {
      return {
        icon: <FileSpreadsheet size={18} strokeWidth={1.9} />,
        bg: '#f0fdf4',
        color: '#15803d',
        border: '#dcfce7',
      };
    }
    return {
      icon: <FileText size={18} strokeWidth={1.9} />,
      bg: '#f1f5f9',
      color: '#334155',
      border: '#e2e8f0',
    };
  };

  const formatFileSize = (bytes) => {
    const num = Number(bytes);
    if (!num || Number.isNaN(num) || num <= 0) return '';
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
    return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  };

  const getStatusMeta = (status) => {
    const statusMap = {
      pending: {
        label: 'Pending',
        background: '#fffbeb',
        border: '#fde68a',
        color: '#b45309',
        icon: <Clock size={12} strokeWidth={2.2} />,
      },
      approved: {
        label: 'Approved',
        background: '#ecfdf5',
        border: '#a7f3d0',
        color: '#047857',
        icon: <CheckCircle2 size={12} strokeWidth={2.2} />,
      },
      rejected: {
        label: 'Rejected',
        background: '#fef2f2',
        border: '#fecaca',
        color: '#b91c1c',
        icon: <XCircle size={12} strokeWidth={2.2} />,
      },
    };

    return statusMap[status] || {
      label: status || 'Unknown',
      background: '#f8fafc',
      border: '#e2e8f0',
      color: '#475569',
      icon: <FileText size={12} strokeWidth={2.2} />,
    };
  };

  const formatDocumentDate = (value) => {
    if (!value) return 'N/A';
    return new Date(value).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const categoryGroups = [
    {
      label: 'Personal Documents',
      options: ['Aadhar Card', 'PAN Card', 'Address Proof', 'Bank Account', 'Passport', 'Driving License', 'Voter id card', 'Electricity Bill', 'Wi-Fi Bill', 'Two Passport Size Photographs'],
    },
    {
      label: 'Educational Documents',
      options: ['Marksheet', 'Degree Certificate', 'Educational Certificates'],
    },
    {
      label: 'Professional Documents',
      options: ['Experience Letter', 'Offer Letter', 'Appointment Letter', 'Relieving Letter', "Last 3 Months' Salary Slips", 'Screenshot of Resignation Email'],
    },
    {
      label: 'Company Documents',
      options: ['Policy', 'Contract', 'Report'],
    },
  ];

  const totalDocuments = documents.length;
  const approvedCount = documents.filter((doc) => doc.status === 'approved').length;
  const pendingCount = documents.filter((doc) => doc.status === 'pending').length;
  const rejectedCount = documents.filter((doc) => doc.status === 'rejected').length;

  const docsPerPage = 10;
  const totalPages = Math.max(1, Math.ceil(filteredDocuments.length / docsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedDocuments = filteredDocuments.slice(
    (safePage - 1) * docsPerPage,
    safePage * docsPerPage
  );
  const startIndex = filteredDocuments.length === 0 ? 0 : (safePage - 1) * docsPerPage + 1;
  const endIndex = Math.min(safePage * docsPerPage, filteredDocuments.length);

  return (
    <>
      <style>{`
        .docs-shell {
          min-height: 100vh;
          background: #f8fafc;
          padding: 28px 28px 40px;
          font-family: 'Inter', 'Poppins', 'Segoe UI', sans-serif;
        }
        .docs-shell--embedded {
          min-height: auto;
          background: transparent;
          padding: 0;
        }
        .docs-hero {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 22px;
          flex-wrap: wrap;
        }
        .docs-hero-copy {
          display: flex;
          align-items: flex-start;
          gap: 14px;
        }
        .docs-hero-icon {
          width: 44px;
          height: 44px;
          border-radius: 14px;
          background: linear-gradient(135deg, rgba(59,119,94,0.14) 0%, rgba(86,160,122,0.24) 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #3b775e;
          flex-shrink: 0;
          box-shadow: none;
        }
        .docs-title {
          font-size: 24px;
          font-weight: 800;
          color: #0f172a;
          margin: 0;
          letter-spacing: -0.025em;
        }
        .docs-subtitle {
          font-size: 13px;
          color: #94a3b8;
          margin: 4px 0 0;
          font-weight: 500;
        }
        .docs-btn-primary {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 9px 16px;
          border: none;
          border-radius: 10px;
          background: linear-gradient(135deg, #166534 0%, #2f7d57 100%);
          color: #fff;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
          transition: opacity 0.15s, transform 0.12s;
        }
        .docs-btn-primary:hover {
          opacity: 0.94;
          transform: translateY(-1px);
        }
        .docs-btn-ghost {
          padding: 9px 20px;
          border: 1.5px solid #e5e7eb;
          background: #fff;
          border-radius: 9px;
          font-size: 12.5px;
          font-weight: 600;
          color: #6b7280;
          cursor: pointer;
          font-family: 'Inter', 'Poppins', 'Segoe UI', sans-serif;
          transition: border-color 0.15s, color 0.15s;
        }
        .docs-btn-ghost:hover {
          border-color: #9ca3af;
          color: #374151;
        }
        .docs-cancel-btn {
          position: relative;
          isolation: isolate;
          overflow: hidden;
        }
        .docs-cancel-btn::before {
          content: '';
          position: absolute;
          inset: 0;
          background: linear-gradient(90deg, #a8e63d 0%, #9fdd39 52%, #94d82d 100%);
          transform: translateX(-110%);
          transition: transform 0.55s cubic-bezier(0.22, 0.61, 0.36, 1);
          z-index: 0;
          pointer-events: none;
        }
        .docs-cancel-btn::after {
          content: '';
          position: absolute;
          top: -35%;
          left: -38%;
          width: 62%;
          height: 170%;
          background:
            radial-gradient(circle at 30% 50%, rgba(255,255,255,0.30) 0 28%, rgba(255,255,255,0) 58%),
            radial-gradient(circle at 58% 38%, rgba(255,255,255,0.22) 0 24%, rgba(255,255,255,0) 56%),
            radial-gradient(circle at 62% 68%, rgba(255,255,255,0.16) 0 18%, rgba(255,255,255,0) 52%);
          border-radius: 44% 56% 58% 42%;
          transform: translateX(-145%) rotate(8deg);
          transition: transform 0.8s cubic-bezier(0.22, 0.61, 0.36, 1);
          z-index: 0;
          opacity: 0.95;
          pointer-events: none;
        }
        .docs-cancel-btn:hover {
          color: #1f2937;
          border-color: transparent;
        }
        .docs-cancel-btn:hover::before {
          transform: translateX(0%);
        }
        .docs-cancel-btn:hover::after {
          transform: translateX(255%) rotate(8deg);
        }
        .docs-panel {
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 16px;
          box-shadow: none;
        }
        .docs-filter-panel {
          padding: 16px;
          margin-bottom: 18px;
        }
        .docs-filter-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.5fr) minmax(220px, 0.9fr);
          gap: 14px;
        }
        .docs-label {
          display: block;
          font-size: 11.5px;
          color: #64748b;
          font-weight: 700;
          margin-bottom: 6px;
          letter-spacing: 0.02em;
        }
        .docs-input {
          width: 100%;
          padding: 10px 13px;
          border: 1.5px solid #e2e8f0;
          border-radius: 10px;
          font-size: 13px;
          color: #0f172a;
          background: #fff;
          font-family: 'Inter', 'Poppins', 'Segoe UI', sans-serif;
          box-sizing: border-box;
          outline: none;
          transition: border-color 0.15s, box-shadow 0.15s;
        }
        .docs-input:focus {
          border-color: #3b775e;
          box-shadow: 0 0 0 3px rgba(59,119,94,0.09);
        }
        .docs-stats {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 14px;
          margin-bottom: 18px;
        }
        .docs-stat-card {
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
          padding: 16px 18px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          transition: border-color 0.15s ease;
        }
        .docs-stat-card:hover {
          border-color: #cbd5e1;
        }
        .docs-stat-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .docs-stat-label {
          font-size: 12px;
          color: #64748b;
          font-weight: 600;
        }
        .docs-stat-icon {
          width: 28px;
          height: 28px;
          border-radius: 8px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .docs-stat-value {
          font-size: 28px;
          font-weight: 600;
          line-height: 1;
          letter-spacing: -0.02em;
        }
        .docs-search-wrap {
          position: relative;
        }
        .docs-search-icon {
          position: absolute;
          left: 12px;
          top: 50%;
          transform: translateY(-50%);
          color: #94a3b8;
          pointer-events: none;
        }
        .docs-input--with-icon {
          padding-left: 36px;
        }
        .docs-table-wrap {
          background: #fff;
          border-radius: 12px;
          border: 1px solid #e2e8f0;
          overflow: visible;
          box-shadow: none;
        }
        .docs-table-headbar {
          padding: 10px 16px;
          border-bottom: 1px solid #f1f5f9;
          background: #fafafa;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }
        .docs-table-count {
          font-size: 12px;
          color: #64748b;
          font-weight: 600;
        }
        .docs-table-scroll {
          width: 100%;
          overflow-x: auto;
        }
        .docs-table {
          width: 100%;
          border-collapse: collapse;
          text-align: left;
          min-width: 780px;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        }
        .docs-table thead th {
          padding: 10px 14px;
          font-size: 10.5px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: #64748b;
          background: #f8fafc;
          border-bottom: 1px solid #e2e8f0;
          white-space: nowrap;
        }
        .docs-table tbody tr {
          border-bottom: 1px solid #f1f5f9;
          transition: background-color 0.14s ease;
        }
        .docs-table tbody tr:last-child {
          border-bottom: none;
        }
        .docs-table tbody tr:hover {
          background: #f8fafc;
        }
        .docs-table tbody td {
          padding: 9px 14px;
          vertical-align: middle;
          font-size: 12.5px;
          color: #334155;
        }
        .docs-row-num {
          font-size: 12px;
          font-weight: 600;
          color: #94a3b8;
          width: 40px;
        }
        .docs-doc-cell {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 220px;
        }
        .docs-file-badge {
          width: 32px;
          height: 32px;
          border-radius: 8px;
          border: 1px solid #e2e8f0;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .docs-doc-info {
          min-width: 0;
          flex: 1;
        }
        .docs-doc-title {
          font-size: 13px;
          font-weight: 600;
          color: #0f172a;
          line-height: 1.3;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 320px;
        }
        .docs-doc-desc {
          font-size: 11.5px;
          color: #64748b;
          margin-top: 1px;
          line-height: 1.35;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 320px;
        }
        .docs-rejection-inline {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          margin-top: 3px;
          padding: 2px 7px;
          border-radius: 5px;
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #b91c1c;
          font-size: 11px;
          line-height: 1.3;
        }
        .docs-category-chip {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 9px;
          border-radius: 999px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          font-size: 11.5px;
          color: #475569;
          font-weight: 500;
          white-space: nowrap;
        }
        .docs-status-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 9px;
          border-radius: 999px;
          border: 1px solid transparent;
          font-size: 11.5px;
          font-weight: 600;
          white-space: nowrap;
        }
        .docs-status-sub {
          font-size: 10.5px;
          color: #64748b;
          margin-top: 2px;
        }
        .docs-date-main {
          font-size: 12px;
          font-weight: 500;
          color: #334155;
          white-space: nowrap;
        }
        .docs-date-sub {
          font-size: 10.5px;
          color: #94a3b8;
          margin-top: 1px;
        }
        .docs-table-actions {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          justify-content: flex-end;
        }
        .docs-svg-icon-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          padding: 0;
          border: none;
          background: transparent;
          box-shadow: none;
          border-radius: 999px;
          cursor: pointer;
          transition: background-color 0.15s ease;
        }
        .docs-svg-icon-btn--view {
          color: #16a34a;
        }
        .docs-svg-icon-btn--view:hover {
          background: #f0fdf4;
        }
        .docs-svg-icon-btn--download {
          color: #2563eb;
        }
        .docs-svg-icon-btn--download:hover {
          background: #eff6ff;
        }
        .docs-svg-icon-btn--more {
          color: #64748b;
        }
        .docs-svg-icon-btn--more:hover {
          background: #f1f5f9;
          color: #0f172a;
        }
        .mydoc-action-kebab {
          position: relative;
          display: inline-flex;
          align-items: center;
        }
        .mydoc-kebab-menu {
          position: absolute;
          top: calc(100% + 4px);
          right: 0;
          min-width: 132px;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 4px;
          z-index: 40;
          display: flex;
          flex-direction: column;
          gap: 2px;
          box-shadow: none;
        }
        .mydoc-kebab-item {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          border: none;
          background: transparent;
          padding: 7px 10px;
          border-radius: 7px;
          font-size: 12px;
          font-weight: 500;
          color: #334155;
          cursor: pointer;
          text-align: left;
          font-family: inherit;
        }
        .mydoc-kebab-item:hover {
          background: #f8fafc;
        }
        .mydoc-kebab-item--danger {
          color: #dc2626;
        }
        .mydoc-kebab-item--danger:hover {
          background: #fef2f2;
        }
        .docs-pagination {
          padding: 12px 18px;
          border-top: 1px solid #f1f5f9;
          background: #fafafa;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }
        .docs-page-info {
          font-size: 12px;
          color: #64748b;
          font-weight: 500;
        }
        .docs-page-controls {
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .docs-page-btn {
          width: 30px;
          height: 30px;
          border-radius: 7px;
          border: 1px solid #e2e8f0;
          background: #ffffff;
          color: #334155;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-size: 12px;
          font-weight: 600;
        }
        .docs-page-btn.is-active {
          background: #166534;
          border-color: #166534;
          color: #ffffff;
        }
        .docs-page-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
        @keyframes myDocSkelShimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        .mydoc-skel-bar {
          display: block;
          border-radius: 6px;
          background: linear-gradient(90deg, #e2e8f0 25%, #f1f5f9 50%, #e2e8f0 75%);
          background-size: 200% 100%;
          animation: myDocSkelShimmer 1.35s infinite linear;
        }
        .docs-empty {
          padding: 54px 20px 58px;
          text-align: center;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }
        .docs-empty-icon {
          width: 62px;
          height: 62px;
          border-radius: 18px;
          background: linear-gradient(135deg, rgba(59,119,94,0.10) 0%, rgba(86,160,122,0.20) 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #3b775e;
        }
        .docs-empty-title {
          font-size: 19px;
          font-weight: 700;
          color: #334155;
          margin: 0;
        }
        .docs-empty-copy {
          font-size: 13px;
          color: #94a3b8;
          margin: 0;
        }
        .docs-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(15, 23, 42, 0.42);
          backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          z-index: 1100;
        }
        .docs-modal {
          background: #fff;
          border-radius: 18px;
          width: 100%;
          max-width: 760px;
          max-height: 88vh;
          overflow-y: auto;
          border: 1px solid #e8edf0;
          box-shadow: 0 8px 40px rgba(0,0,0,0.13);
          animation: docsModalIn 0.22s cubic-bezier(0.16,1,0.3,1);
          scrollbar-width: none;
        }
        .docs-modal::-webkit-scrollbar { display: none; }
        .docs-modal-hd {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 18px 20px 16px;
          border-bottom: 1px solid #f1f3f5;
          background: #fafafa;
          border-radius: 18px 18px 0 0;
          position: sticky;
          top: 0;
          z-index: 1;
        }
        .docs-modal-icon {
          width: 36px;
          height: 36px;
          border-radius: 10px;
          background: rgba(59,119,94,0.1);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #3b775e;
          flex-shrink: 0;
        }
        .docs-modal-title {
          font-size: 14px;
          font-weight: 700;
          color: #111827;
          letter-spacing: -0.01em;
          line-height: 1.3;
        }
        .docs-modal-sub {
          font-size: 11.5px;
          color: #9ca3af;
          margin-top: 2px;
          line-height: 1.3;
        }
        .docs-close-btn {
          margin-left: auto;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          background: #f1f5f9;
          border: none;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #6b7280;
          transition: background 0.15s, color 0.15s;
        }
        .docs-close-btn:hover { background: #e5e7eb; color: #111827; }
        .docs-modal-body {
          padding: 20px;
        }
        .docs-form {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .docs-form-grid {
          display: grid;
          grid-template-columns: 1.2fr 0.9fr;
          gap: 12px;
        }
        .docs-form-field {
          display: flex;
          flex-direction: column;
          gap: 5px;
        }
        .docs-file-drop {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 6px;
          padding: 22px 18px;
          border: 1.5px dashed #d1d5db;
          border-radius: 12px;
          cursor: pointer;
          background: #fafafa;
          transition: border-color 0.15s, background 0.15s;
          text-align: center;
        }
        .docs-file-drop:hover {
          border-color: #3b775e;
          background: #f0faf4;
        }
        .docs-file-main {
          font-size: 12.5px;
          color: #374151;
          font-weight: 700;
        }
        .docs-file-sub {
          font-size: 11px;
          color: #94a3b8;
        }
        .docs-file-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          margin-top: 8px;
          background: #f0faf4;
          border: 1px solid #b7e4c7;
          border-radius: 999px;
          padding: 5px 10px;
          font-size: 11px;
          color: #2e7d32;
          font-weight: 600;
          max-width: 100%;
        }
        .docs-note {
          padding: 11px 12px;
          background: #fef3c7;
          border-radius: 10px;
          font-size: 11.5px;
          color: #92400e;
          line-height: 1.5;
          border: 1px solid rgba(245, 158, 11, 0.18);
        }
        .docs-modal-footer {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
          padding-top: 16px;
          border-top: 1px solid #f1f3f5;
          margin-top: 4px;
        }
        @keyframes docsModalIn {
          from { opacity: 0; transform: translateY(8px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @media (max-width: 768px) {
          .docs-shell { padding: 20px 16px 32px; }
          .docs-filter-grid,
          .docs-form-grid,
          .docs-grid { grid-template-columns: 1fr; }
          .docs-grid { padding: 14px; }
          .docs-actions { flex-direction: column; }
          .docs-action-btn { width: 100%; }
          .docs-modal-overlay { padding: 12px; }
          .docs-modal-body { padding: 16px; }
        }
      `}</style>

      <div className={embedded ? 'docs-shell docs-shell--embedded' : 'page-container docs-shell'}>
        {!embedded && (
          <div className="docs-hero">
            <div className="docs-hero-copy">
              <div className="docs-hero-icon">
                <FolderOpen size={21} strokeWidth={1.9} />
              </div>
              <div>
                <h1 className="docs-title">My Documents</h1>
                <p className="docs-subtitle">Store, track, and manage your submitted documents in one place.</p>
              </div>
            </div>
          </div>
        )}

        {/* 4 Metric Cards matching Document Management Employee/Client tabs */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
          {/* Card 1: Total Documents */}
          <div
            onClick={() => setStatusFilter('all')}
            style={{
              background: 'white',
              padding: '16px 18px 12px',
              borderRadius: '12px',
              border: statusFilter === 'all' ? '1.5px solid #166534' : '1px solid #e2e8f0',
              transition: 'border-color 0.2s ease',
              position: 'relative',
              cursor: 'pointer',
              boxShadow: 'none'
            }}
          >
            <div style={{
              position: 'absolute',
              right: '-15px',
              bottom: '-15px',
              width: '100px',
              height: '100px',
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(99,102,241,0.12) 0%, transparent 70%)',
              pointerEvents: 'none'
            }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <FileText size={16} color="#6366f1" />
                Total Documents
              </div>
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(99,102,241,0.12)', color: '#4f46e5' }}>
                All Files
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 300, color: '#1e293b', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
              {totalDocuments}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>Total personal records</span>
              <Sparkline data={getDynamicSparklineData(documents)} color="#6366f1" />
            </div>
          </div>

          {/* Card 2: Pending Approval */}
          <div
            onClick={() => setStatusFilter('pending')}
            style={{
              background: 'white',
              padding: '16px 18px 12px',
              borderRadius: '12px',
              border: statusFilter === 'pending' || pendingCount > 0 ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
              transition: 'border-color 0.2s ease',
              position: 'relative',
              cursor: 'pointer',
              boxShadow: 'none'
            }}
          >
            <div style={{
              position: 'absolute',
              right: '-15px',
              bottom: '-15px',
              width: '100px',
              height: '100px',
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(245,158,11,0.14) 0%, transparent 70%)',
              pointerEvents: 'none'
            }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Clock size={16} color="#f59e0b" />
                Pending Approval
              </div>
              <span style={{
                fontSize: '10px',
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: '20px',
                background: pendingCount > 0 ? 'rgba(245,158,11,0.18)' : '#f1f5f9',
                color: pendingCount > 0 ? '#b45309' : '#64748b'
              }}>
                {pendingCount > 0 ? 'Requires Action' : 'Up to date'}
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 300, color: '#f59e0b', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
              {pendingCount}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>Awaiting review</span>
              <Sparkline data={getDynamicSparklineData(documents, (d) => d.status === 'pending')} color="#f59e0b" />
            </div>
          </div>

          {/* Card 3: Approved */}
          <div
            onClick={() => setStatusFilter('approved')}
            style={{
              background: 'white',
              padding: '16px 18px 12px',
              borderRadius: '12px',
              border: statusFilter === 'approved' ? '1.5px solid #10b981' : '1px solid #e2e8f0',
              transition: 'border-color 0.2s ease',
              position: 'relative',
              cursor: 'pointer',
              boxShadow: 'none'
            }}
          >
            <div style={{
              position: 'absolute',
              right: '-15px',
              bottom: '-15px',
              width: '100px',
              height: '100px',
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(16,185,129,0.12) 0%, transparent 70%)',
              pointerEvents: 'none'
            }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <CheckCircle2 size={16} color="#10b981" />
                Approved
              </div>
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(16,185,129,0.12)', color: '#047857' }}>
                Verified
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 300, color: '#10b981', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
              {approvedCount}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>Verified & accepted</span>
              <Sparkline data={getDynamicSparklineData(documents, (d) => d.status === 'approved')} color="#10b981" />
            </div>
          </div>

          {/* Card 4: Rejected */}
          <div
            onClick={() => setStatusFilter('rejected')}
            style={{
              background: 'white',
              padding: '16px 18px 12px',
              borderRadius: '12px',
              border: statusFilter === 'rejected' ? '1.5px solid #ef4444' : '1px solid #e2e8f0',
              transition: 'border-color 0.2s ease',
              position: 'relative',
              cursor: 'pointer',
              boxShadow: 'none'
            }}
          >
            <div style={{
              position: 'absolute',
              right: '-15px',
              bottom: '-15px',
              width: '100px',
              height: '100px',
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(239,68,68,0.12) 0%, transparent 70%)',
              pointerEvents: 'none'
            }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <XCircle size={16} color="#ef4444" />
                Rejected
              </div>
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(239,68,68,0.12)', color: '#b91c1c' }}>
                Needs Revision
              </span>
            </div>
            <div style={{ fontSize: '28px', fontWeight: 300, color: '#ef4444', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
              {rejectedCount}
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
              <span style={{ fontSize: '11px', color: '#94a3b8' }}>Returned for revision</span>
              <Sparkline data={getDynamicSparklineData(documents, (d) => d.status === 'rejected')} color="#ef4444" />
            </div>
          </div>
        </div>

        {/* Status Filter Pills & Upload Button Row */}
        <div style={{ marginBottom: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              style={{
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 600,
                border: statusFilter === 'all' ? '1px solid #166534' : '1px solid #e2e8f0',
                borderRadius: '8px',
                background: statusFilter === 'all' ? '#166534' : '#fff',
                color: statusFilter === 'all' ? '#fff' : '#64748b',
                cursor: 'pointer',
                boxShadow: 'none',
                transition: 'all 0.2s'
              }}
            >
              All ({totalDocuments})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              style={{
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 600,
                border: statusFilter === 'pending' ? '1px solid #f59e0b' : '1px solid #e2e8f0',
                borderRadius: '8px',
                background: statusFilter === 'pending' ? '#f59e0b' : '#fff',
                color: statusFilter === 'pending' ? '#fff' : '#64748b',
                cursor: 'pointer',
                boxShadow: 'none',
                transition: 'all 0.2s'
              }}
            >
              Pending ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('approved')}
              style={{
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 600,
                border: statusFilter === 'approved' ? '1px solid #10b981' : '1px solid #e2e8f0',
                borderRadius: '8px',
                background: statusFilter === 'approved' ? '#10b981' : '#fff',
                color: statusFilter === 'approved' ? '#fff' : '#64748b',
                cursor: 'pointer',
                boxShadow: 'none',
                transition: 'all 0.2s'
              }}
            >
              Approved ({approvedCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('rejected')}
              style={{
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 600,
                border: statusFilter === 'rejected' ? '1px solid #ef4444' : '1px solid #e2e8f0',
                borderRadius: '8px',
                background: statusFilter === 'rejected' ? '#ef4444' : '#fff',
                color: statusFilter === 'rejected' ? '#fff' : '#64748b',
                cursor: 'pointer',
                boxShadow: 'none',
                transition: 'all 0.2s'
              }}
            >
              Rejected ({rejectedCount})
            </button>
          </div>

          {canUpload && (
            <button
              type="button"
              onClick={() => setShowUploadModal(true)}
              style={{
                padding: '8px 16px',
                fontSize: '13px',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                border: '1px solid #166534',
                borderRadius: '8px',
                background: '#166534',
                color: '#fff',
                cursor: 'pointer',
                boxShadow: 'none',
                transition: 'background-color 0.2s'
              }}
            >
              <Upload size={15} strokeWidth={2.1} />
              Upload Document
            </button>
          )}
        </div>

        {/* Search & Filter Panel matching Employee/Client tabs */}
        <div style={{
          background: '#fff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          padding: '16px 18px',
          marginBottom: '18px',
          boxShadow: 'none'
        }}>
          <div className="docs-filter-grid">
            <div>
              <label className="docs-label">Search Documents</label>
              <div className="docs-search-wrap">
                <Search size={15} className="docs-search-icon" />
                <input
                  type="text"
                  className="docs-input docs-input--with-icon"
                  placeholder="Search by title, description, or category..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="docs-label">Filter by Status</label>
              <select
                className="docs-input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Documents</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>
        </div>

        <div className="docs-table-wrap">
          <div className="docs-table-headbar">
            <div className="docs-table-count">
              {loading
                ? 'Loading your documents...'
                : `Showing ${startIndex}${filteredDocuments.length > 0 ? `–${endIndex}` : ''} of ${filteredDocuments.length} ${filteredDocuments.length === 1 ? 'document' : 'documents'}`}
            </div>
          </div>

          {loading ? (
            <div className="docs-table-scroll">
              <table className="docs-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Document</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Uploaded Date</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {[1, 2, 3, 4].map((rowKey) => (
                    <tr key={rowKey}>
                      <td><span className="mydoc-skel-bar" style={{ width: 20, height: 14 }} /></td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <span className="mydoc-skel-bar" style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0 }} />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '70%' }}>
                            <span className="mydoc-skel-bar" style={{ width: '65%', height: 14 }} />
                            <span className="mydoc-skel-bar" style={{ width: '45%', height: 11 }} />
                          </div>
                        </div>
                      </td>
                      <td><span className="mydoc-skel-bar" style={{ width: 88, height: 22, borderRadius: 999 }} /></td>
                      <td><span className="mydoc-skel-bar" style={{ width: 82, height: 22, borderRadius: 999 }} /></td>
                      <td><span className="mydoc-skel-bar" style={{ width: 92, height: 14 }} /></td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <span className="mydoc-skel-bar" style={{ width: 64, height: 30, borderRadius: 8 }} />
                          <span className="mydoc-skel-bar" style={{ width: 32, height: 30, borderRadius: 8 }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="docs-empty">
              <div className="docs-empty-icon">
                <FolderOpen size={28} strokeWidth={1.8} />
              </div>
              <h3 className="docs-empty-title">No documents found</h3>
              <p className="docs-empty-copy">Upload your first document or adjust the search and status filters.</p>
            </div>
          ) : (
            <>
              <div className="docs-table-scroll">
                <table className="docs-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Document</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Uploaded Date</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedDocuments.map((doc, idx) => {
                      const statusMeta = getStatusMeta(doc.status);
                      const fileTypeMeta = getFileTypeIcon(doc);
                      const sizeLabel = formatFileSize(doc.filesize);
                      const rowNumber = (safePage - 1) * docsPerPage + idx + 1;

                      return (
                        <tr key={doc._id}>
                          <td className="docs-row-num">{rowNumber}</td>
                          <td>
                            <div className="docs-doc-cell">
                              <div
                                className="docs-file-badge"
                                style={{
                                  background: fileTypeMeta.bg,
                                  color: fileTypeMeta.color,
                                  borderColor: fileTypeMeta.border,
                                }}
                              >
                                {fileTypeMeta.icon}
                              </div>
                              <div className="docs-doc-info">
                                <div className="docs-doc-title">{doc.title}</div>
                                <div className="docs-doc-desc">
                                  {doc.description || doc.filename || 'No description provided'}
                                </div>
                                {doc.rejectionReason && (
                                  <div className="docs-rejection-inline">
                                    <AlertCircle size={12} style={{ flexShrink: 0 }} />
                                    <span><strong>Rejected:</strong> {doc.rejectionReason}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="docs-category-chip">
                              <Tag size={11} strokeWidth={2} />
                              {doc.category || 'Other'}
                            </span>
                          </td>
                          <td>
                            <div>
                              <span
                                className="docs-status-pill"
                                style={{
                                  background: statusMeta.background,
                                  borderColor: statusMeta.border,
                                  color: statusMeta.color,
                                }}
                              >
                                {statusMeta.icon}
                                {statusMeta.label}
                              </span>
                              {doc.status === 'approved' && doc.approvedAt && (
                                <div className="docs-status-sub">
                                  on {formatDocumentDate(doc.approvedAt)}
                                </div>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="docs-date-main">{formatDocumentDate(doc.createdAt)}</div>
                            {sizeLabel && <div className="docs-date-sub">{sizeLabel}</div>}
                          </td>
                          <td style={{ padding: '9px 14px', textAlign: 'right' }}>
                            <div className="docs-table-actions">
                              <button
                                type="button"
                                className="docs-svg-icon-btn docs-svg-icon-btn--view"
                                onClick={() => handleView(doc)}
                                title="View document"
                                aria-label="View document"
                              >
                                <Eye size={17} strokeWidth={1.9} />
                              </button>
                              <button
                                type="button"
                                className="docs-svg-icon-btn docs-svg-icon-btn--download"
                                onClick={() => handleDownload(doc._id, doc.filename || `${doc.title}.pdf`)}
                                title="Download document"
                                aria-label="Download document"
                              >
                                <Download size={17} strokeWidth={1.9} />
                              </button>
                              {(doc.status === 'pending' || doc.status === 'rejected') && (canEdit || canDelete) && (
                                <div className="mydoc-action-kebab">
                                  <button
                                    type="button"
                                    className="docs-svg-icon-btn docs-svg-icon-btn--more"
                                    onClick={() => setOpenMenuId((prev) => (prev === doc._id ? null : doc._id))}
                                    title="More actions"
                                    aria-label="More actions"
                                  >
                                    <MoreVertical size={17} strokeWidth={1.9} />
                                  </button>
                                  {openMenuId === doc._id && (
                                    <div className="mydoc-kebab-menu">
                                      {canEdit && (
                                        <button
                                          type="button"
                                          className="mydoc-kebab-item"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            handleEdit(doc);
                                          }}
                                        >
                                          <Edit2 size={14} strokeWidth={1.9} />
                                          <span>Edit</span>
                                        </button>
                                      )}
                                      {canDelete && (
                                        <button
                                          type="button"
                                          className="mydoc-kebab-item mydoc-kebab-item--danger"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            handleDelete(doc._id, doc.title);
                                          }}
                                        >
                                          <Trash2 size={14} strokeWidth={1.9} />
                                          <span>Delete</span>
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="docs-pagination">
                  <span className="docs-page-info">
                    Page {safePage} of {totalPages}
                  </span>
                  <div className="docs-page-controls">
                    <button
                      type="button"
                      className="docs-page-btn"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((pg) => (
                      <button
                        key={pg}
                        type="button"
                        className={`docs-page-btn ${pg === safePage ? 'is-active' : ''}`}
                        onClick={() => setCurrentPage(pg)}
                      >
                        {pg}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="docs-page-btn"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {showUploadModal && (
          <div className="docs-modal-overlay" onClick={() => setShowUploadModal(false)}>
            <div className="docs-modal" onClick={(e) => e.stopPropagation()}>
              <div className="docs-modal-hd">
                <div className="docs-modal-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 5v14" />
                    <path d="M5 12h14" />
                  </svg>
                </div>
                <div>
                  <div className="docs-modal-title">Upload Document</div>
                  <div className="docs-modal-sub">Submit a new document for review and approval.</div>
                </div>
                <button className="docs-close-btn" onClick={() => setShowUploadModal(false)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 6L6 18" />
                    <path d="M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="docs-modal-body">
                <form onSubmit={handleUpload} className="docs-form">
                  <div className="docs-form-grid">
                    <div className="docs-form-field">
                      <label className="docs-label">Document Title</label>
                      <input
                        type="text"
                        className="docs-input"
                        value={formData.title}
                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                        required
                        placeholder="Enter document title"
                      />
                    </div>

                    <div className="docs-form-field">
                      <label className="docs-label">Category</label>
                      <select
                        className="docs-input"
                        value={formData.category}
                        onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                        required
                      >
                        {categoryGroups.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.options.map((option) => (
                              <option key={option} value={option}>{option}</option>
                            ))}
                          </optgroup>
                        ))}
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div className="docs-form-field">
                    <label className="docs-label">Description</label>
                    <textarea
                      className="docs-input"
                      value={formData.description}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      rows="4"
                      placeholder="Brief description of the document"
                      style={{ resize: 'none', lineHeight: 1.55 }}
                    />
                  </div>

                  <div className="docs-form-field">
                    <label className="docs-label">Upload File</label>
                    <label className="docs-file-drop">
                      <input
                        ref={fileInputRef}
                        type="file"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file && file.size > MAX_DOCUMENT_FILE_SIZE) {
                            alert('File size exceeds the 5MB maximum limit. Please choose a file of 5MB or less.');
                            e.target.value = '';
                            setFormData({ ...formData, file: null });
                            setSelectedFileName('');
                            return;
                          }
                          setFormData({ ...formData, file: file || null });
                          setSelectedFileName(file ? file.name : '');
                        }}
                        required
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                        style={{ display: 'none' }}
                      />
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#3b775e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                      <div className="docs-file-main">Click to choose a file</div>
                      <div className="docs-file-sub">PDF, DOC, DOCX, XLS, XLSX, JPG, PNG up to 5MB</div>
                    </label>

                    {selectedFileName && (
                      <div className="docs-file-chip">
                        <span>Selected</span>
                        <span>{selectedFileName}</span>
                      </div>
                    )}
                  </div>

                  <div className="docs-modal-footer">
                    <button type="button" className="docs-btn-ghost docs-cancel-btn" onClick={() => setShowUploadModal(false)}>
                      <span style={{ position: 'relative', zIndex: 1 }}>Cancel</span>
                    </button>
                    <button type="submit" className="docs-btn-primary">
                      Upload Document
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {showEditModal && editingDocument && (
          <div className="docs-modal-overlay" onClick={() => setShowEditModal(false)}>
            <div className="docs-modal" onClick={(e) => e.stopPropagation()}>
              <div className="docs-modal-hd">
                <div className="docs-modal-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                  </svg>
                </div>
                <div>
                  <div className="docs-modal-title">Edit Document</div>
                  <div className="docs-modal-sub">Update document details or replace the uploaded file.</div>
                </div>
                <button className="docs-close-btn" onClick={() => setShowEditModal(false)}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 6L6 18" />
                    <path d="M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="docs-modal-body">
                <form onSubmit={handleUpdate} className="docs-form">
                  <div className="docs-form-grid">
                    <div className="docs-form-field">
                      <label className="docs-label">Document Title</label>
                      <input
                        type="text"
                        className="docs-input"
                        value={editFormData.title}
                        onChange={(e) => setEditFormData({ ...editFormData, title: e.target.value })}
                        required
                        placeholder="Enter document title"
                      />
                    </div>

                    <div className="docs-form-field">
                      <label className="docs-label">Category</label>
                      <select
                        className="docs-input"
                        value={editFormData.category}
                        onChange={(e) => setEditFormData({ ...editFormData, category: e.target.value })}
                        required
                      >
                        {categoryGroups.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.options.map((option) => (
                              <option key={option} value={option}>{option}</option>
                            ))}
                          </optgroup>
                        ))}
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div className="docs-form-field">
                    <label className="docs-label">Description</label>
                    <textarea
                      className="docs-input"
                      value={editFormData.description}
                      onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                      rows="3"
                      placeholder="Brief description of the document"
                      style={{ resize: 'none', lineHeight: 1.55 }}
                    />
                  </div>

                  <div className="docs-form-field">
                    <label className="docs-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Replace Document File (Optional)</span>
                      {editingDocument?.filename && (
                        <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                          Current: {editingDocument.filename}
                        </span>
                      )}
                    </label>
                    <label className="docs-file-drop">
                      <input
                        ref={editFileInputRef}
                        type="file"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file && file.size > MAX_DOCUMENT_FILE_SIZE) {
                            alert('File size exceeds the 5MB maximum limit. Please choose a file of 5MB or less.');
                            e.target.value = '';
                            setEditFormData({ ...editFormData, file: null });
                            setSelectedEditFileName('');
                            return;
                          }
                          setEditFormData({ ...editFormData, file: file || null });
                          setSelectedEditFileName(file ? file.name : '');
                        }}
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png"
                        style={{ display: 'none' }}
                      />
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#3b775e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                      <div className="docs-file-main">Click to choose a new file to replace</div>
                      <div className="docs-file-sub">Max 5MB — leave empty to keep current file ({editingDocument?.filename || 'existing file'})</div>
                    </label>

                    {selectedEditFileName && (
                      <div className="docs-file-chip" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <span style={{ background: '#dcfce7', color: '#15803d', fontWeight: 700, padding: '2px 6px', borderRadius: '4px', marginRight: '6px' }}>New File</span>
                          <span>{selectedEditFileName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            setEditFormData({ ...editFormData, file: null });
                            setSelectedEditFileName('');
                            if (editFileInputRef.current) editFileInputRef.current.value = '';
                          }}
                          style={{ border: 'none', background: 'transparent', color: '#ef4444', cursor: 'pointer', fontWeight: 700, fontSize: '12px' }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="docs-note" style={{ background: 'rgba(24, 119, 242, 0.08)', borderColor: 'rgba(24, 119, 242, 0.2)', color: '#1e40af' }}>
                    You can edit pending or rejected documents. Selecting a new file will replace the previous upload and resubmit it for verification.
                  </div>

                  <div className="docs-modal-footer">
                    <button type="button" className="docs-btn-ghost docs-cancel-btn" onClick={() => setShowEditModal(false)}>
                      <span style={{ position: 'relative', zIndex: 1 }}>Cancel</span>
                    </button>
                    <button type="submit" className="docs-btn-primary">
                      Update Document
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* Document Preview Modal */}
        {viewDocument && (
          <div className="docs-modal-overlay" onClick={closeViewDocument}>
            <div className="docs-modal" style={{ maxWidth: '920px', height: '88vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
              <div className="docs-modal-hd">
                <div className="docs-modal-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </div>
                <div>
                  <div className="docs-modal-title">{viewDocument.title}</div>
                  <div className="docs-modal-sub">{viewDocument.filename} • {viewDocument.category}</div>
                </div>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    className="docs-btn-primary"
                    style={{ padding: '6px 12px', fontSize: '12px' }}
                    onClick={() => handleDownload(viewDocument._id, viewDocument.filename)}
                  >
                    Download
                  </button>
                  <button className="docs-close-btn" onClick={closeViewDocument}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 6L6 18" />
                      <path d="M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className="docs-modal-body" style={{ flex: 1, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0f172a', overflow: 'hidden' }}>
                {viewLoading ? (
                  <div style={{ width: '100%', height: '100%', padding: '24px', background: '#ffffff', display: 'flex', flexDirection: 'column', gap: '14px', boxSizing: 'border-box' }}>
                    <span className="mydoc-skel-bar" style={{ width: '38%', height: 18 }} />
                    <span className="mydoc-skel-bar" style={{ width: '100%', flex: 1, borderRadius: 12 }} />
                  </div>
                ) : viewDocumentUrl ? (
                  viewDocument.mimetype?.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/i.test(viewDocument.filename) ? (
                    <img
                      src={viewDocumentUrl}
                      alt={viewDocument.title}
                      style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', padding: '16px' }}
                    />
                  ) : (
                    <iframe
                      src={viewDocumentUrl}
                      title={viewDocument.title}
                      style={{ width: '100%', height: '100%', border: 'none' }}
                    />
                  )
                ) : (
                  <div style={{ color: '#94a3b8', textAlign: 'center', padding: '24px' }}>
                    <p style={{ margin: '0 0 12px', fontSize: '14px' }}>Preview is not directly supported for this format.</p>
                    <button
                      className="docs-btn-primary"
                      onClick={() => handleDownload(viewDocument._id, viewDocument.filename)}
                    >
                      Download to View
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default MyDocuments;
