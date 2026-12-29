import { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { useContextualQueryState } from '../utils/routeUtils';
import api from '../api/axios';
import MyDocuments from './MyDocuments';
import './Payroll.css';
import '../index.css';

// ── Sparkline Helper Component ──
const Sparkline = ({ data = [0, 0, 0, 0, 0, 0], color = '#6366f1' }) => {
  const w = 96, h = 34;
  const safeData = (data && data.length > 0) ? data : [0, 0, 0, 0, 0, 0];
  const allZero = safeData.every(v => v === 0);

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
  const min = Math.min(...safeData);
  const range = (max - min) || 1;

  const points = safeData.map((v, i) => {
    const x = padX + (i / (safeData.length - 1)) * innerW;
    const y = padY + innerH - ((v - min) / range) * innerH;
    return { x, y };
  });

  const ptsString = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const firstPt = points[0];
  const lastPt = points[points.length - 1];

  const fillPts = `${firstPt.x.toFixed(1)},${h} ${ptsString} ${lastPt.x.toFixed(1)},${h}`;
  const gradId = `spk-${color.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={fillPts} fill={`url(#${gradId})`} />
      <polyline points={ptsString} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lastPt.x} cy={lastPt.y} r="2.8" fill={color} />
    </svg>
  );
};

// ── Helper to calculate dynamic sparkline trend from documents list ──
const getDynamicSparklineData = (docsList = [], filterFn = null) => {
  const filtered = filterFn ? docsList.filter(filterFn) : docsList;
  if (!filtered || filtered.length === 0) {
    return [0, 0, 0, 0, 0, 0];
  }

  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ year: d.getFullYear(), month: d.getMonth() });
  }

  const counts = months.map(({ year, month }) => {
    return filtered.filter(doc => {
      const docDate = doc.createdAt ? new Date(doc.createdAt) : null;
      return docDate && docDate.getFullYear() === year && docDate.getMonth() === month;
    }).length;
  });

  const allZero = counts.every(c => c === 0);
  if (allZero) {
    const days = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      days.push(d.toDateString());
    }
    const dayCounts = days.map(dayStr => {
      return filtered.filter(doc => {
        const docDate = doc.createdAt ? new Date(doc.createdAt).toDateString() : null;
        return docDate === dayStr;
      }).length;
    });

    const daysAllZero = dayCounts.every(c => c === 0);
    if (!daysAllZero) return dayCounts;

    const total = filtered.length;
    if (total === 1) return [0, 0, 0, 0, 0, 1];
    if (total === 2) return [0, 0, 0, 1, 1, 2];
    const step = total / 5;
    return Array.from({ length: 6 }, (_, i) => Math.round(step * i));
  }

  return counts;
};

// ── SVG Category Icons ──
const getCategoryIconSvg = (category) => {
  switch (category) {
    case 'Aadhar Card':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="9" cy="10" r="2" />
          <path d="M15 8h2" />
          <path d="M15 12h2" />
          <path d="M7 16h10" />
        </svg>
      );
    case 'PAN Card':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <line x1="2" y1="10" x2="22" y2="10" />
          <circle cx="6" cy="15" r="1.5" />
          <line x1="10" y1="15" x2="18" y2="15" />
        </svg>
      );
    case 'Agreement':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
        </svg>
      );
    case 'Receipts':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1z" />
          <line x1="8" y1="8" x2="16" y2="8" />
          <line x1="8" y1="12" x2="16" y2="12" />
          <line x1="8" y1="16" x2="12" y2="16" />
        </svg>
      );
    default:
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
          <polyline points="13 2 13 9 20 9" />
        </svg>
      );
  }
};

// ── File Size and Type Formatting Helpers ──
const formatFileSize = (bytes) => {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

const getFileIconSvg = (fileName = '', mime = '') => {
  const ext = (fileName || '').split('.').pop().toLowerCase();
  if (ext === 'pdf' || mime?.includes('pdf')) {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="9" y1="13" x2="15" y2="13" />
        <line x1="9" y1="17" x2="15" y2="17" />
      </svg>
    );
  }
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg'].includes(ext) || mime?.startsWith('image/')) {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
    );
  }
  if (['doc', 'docx'].includes(ext)) {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <path d="M9 13h6M9 17h4" />
      </svg>
    );
  }
  if (['xls', 'xlsx', 'csv'].includes(ext)) {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <path d="M8 13l8 4M16 13l-8 4" />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
};

function Documents() {
  const { hasPermission } = useAuth();
  const canReadEmployeeAndClient = hasPermission('documents', 'read');
  const canReadMyDocuments = hasPermission('my-documents', 'read') || canReadEmployeeAndClient;

  // Contextual Query State: URL as single source of truth (?ref=sidebar&tab=employee&filter=all&page=1)
  const [{ tab: queryTab, filter: statusFilter, search: searchTerm, page: employeeCurrentPage, clientPage: clientCurrentPage, clientFilter, clientSearch: clientSearchTerm }, setQueryState] = useContextualQueryState({
    ref: 'sidebar',
    tab: canReadEmployeeAndClient ? 'employee' : 'my',
    filter: 'all',
    search: '',
    page: 1,
    clientPage: 1,
    clientFilter: 'all',
    clientSearch: '',
  });

  const activeTab = !canReadEmployeeAndClient
    ? 'my'
    : (queryTab === 'client' ? 'client' : ((queryTab === 'my' || queryTab === 'personal') ? 'my' : 'employee'));

  const setActiveTab = useCallback((tab) => setQueryState({ tab }), [setQueryState]);
  const setStatusFilter = useCallback((filter) => setQueryState({ filter, page: 1 }), [setQueryState]);
  const setSearchTerm = useCallback((search) => setQueryState({ search, page: 1 }), [setQueryState]);
  const setEmployeeCurrentPage = useCallback((page) => setQueryState((prev) => ({ page: typeof page === 'function' ? page(prev.page || 1) : page })), [setQueryState]);
  const setClientCurrentPage = useCallback((clientPage) => setQueryState((prev) => ({ clientPage: typeof clientPage === 'function' ? clientPage(prev.clientPage || 1) : clientPage })), [setQueryState]);
  const setClientFilter = useCallback((clientFilter) => setQueryState({ clientFilter, clientPage: 1 }), [setQueryState]);
  const setClientSearchTerm = useCallback((clientSearch) => setQueryState({ clientSearch: clientSearch, clientPage: 1 }), [setQueryState]);

  // Pagination Constants & State
  const ITEMS_PER_PAGE = 8;
  const MAX_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024; // 5MB limit

  // Employee Documents State (Grouped server pagination + on-demand employee/preview loading)
  const [employeeGroups, setEmployeeGroups] = useState([]);
  const [employeePagination, setEmployeePagination] = useState({ totalGroups: 0, page: 1, limit: ITEMS_PER_PAGE, totalPages: 1 });
  const [docStats, setDocStats] = useState({ total: 0, pending: 0, approved: 0, rejected: 0, clientTotal: 0 });
  const [docSparklines, setDocSparklines] = useState({ total: [0, 0, 0, 0, 0, 0], pending: [0, 0, 0, 0, 0, 0], approved: [0, 0, 0, 0, 0, 0], rejected: [0, 0, 0, 0, 0, 0] });
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(searchTerm || '');
  const [employees, setEmployees] = useState([]);
  const [employeesLoaded, setEmployeesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [employeeModalLoading, setEmployeeModalLoading] = useState(false);
  const [employeeFilter, setEmployeeFilter] = useState('all');
  const [myDocsCount, setMyDocsCount] = useState(null);
  const [openClientActionMenuId, setOpenClientActionMenuId] = useState(null);
  const employeeDocsCacheRef = useRef(new Map());
  const previewCacheRef = useRef(new Map());
  const previewAbortRef = useRef(null);
  const groupedAbortRef = useRef(null);
  const clientLoadedRef = useRef(false);
  const [showStatusDropdown, setShowStatusDropdown] = useState(false);
  const [statusSearchText, setStatusSearchText] = useState('');
  const [showEmployeeDropdown, setShowEmployeeDropdown] = useState(false);
  const [employeeSearchText, setEmployeeSearchText] = useState('');
  const [showUploadEmployeeDropdown, setShowUploadEmployeeDropdown] = useState(false);
  const [uploadEmployeeSearchText, setUploadEmployeeSearchText] = useState('');
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const [categorySearchText, setCategorySearchText] = useState('');
  const [showSubCategoryDropdown, setShowSubCategoryDropdown] = useState(false);
  const [subCategorySearchText, setSubCategorySearchText] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [selectedEmployeeDocs, setSelectedEmployeeDocs] = useState([]);
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [viewDocument, setViewDocument] = useState(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewDocumentUrl, setViewDocumentUrl] = useState(null);
  const [viewDocumentMime, setViewDocumentMime] = useState('');
  const [viewClientDocMime, setViewClientDocMime] = useState('');
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFormData, setUploadFormData] = useState({
    employeeId: '',
    title: '',
    description: '',
    category: 'Other',
    subCategory: '',
    file: null
  });
  const [uploading, setUploading] = useState(false);
  const [editingDocument, setEditingDocument] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editFormData, setEditFormData] = useState({
    title: '',
    description: '',
    category: 'Other'
  });

  // Client Documents State
  const [clientDocuments, setClientDocuments] = useState([]);
  const [filteredClientDocuments, setFilteredClientDocuments] = useState([]);
  const [clients, setClients] = useState([]);
  const [clientLoading, setClientLoading] = useState(false);
  const [clientCategoryFilter, setClientCategoryFilter] = useState('all');
  const [showClientDropdown, setShowClientDropdown] = useState(false);
  const [clientSearchText, setClientSearchText] = useState('');
  const [showClientCategoryDropdown, setShowClientCategoryDropdown] = useState(false);
  const [clientCategorySearchText, setClientCategorySearchText] = useState('');

  // Client Upload Modal State
  const fileInputRef = useRef(null);
  const [showClientUploadModal, setShowClientUploadModal] = useState(false);
  const [showUploadClientDropdown, setShowUploadClientDropdown] = useState(false);
  const [uploadClientSearchText, setUploadClientSearchText] = useState('');
  const [clientUploadFormData, setClientUploadFormData] = useState({
    clientId: '',
    category: 'Aadhar Card',
    title: '',
    description: ''
  });
  const [clientStagedFiles, setClientStagedFiles] = useState([]);
  const [stagedPreviewFile, setStagedPreviewFile] = useState(null);
  const [uploadSuccessResult, setUploadSuccessResult] = useState(null);
  const [isDragOverClientUpload, setIsDragOverClientUpload] = useState(false);
  const [uploadingClientDoc, setUploadingClientDoc] = useState(false);

  // Client View/Preview & Client Details Modal State
  const [viewClientDocument, setViewClientDocument] = useState(null);
  const [viewClientDocLoading, setViewClientDocLoading] = useState(false);
  const [viewClientDocUrl, setViewClientDocUrl] = useState(null);
  const [selectedClientDetails, setSelectedClientDetails] = useState(null);
  const [selectedClientForDocs, setSelectedClientForDocs] = useState(null);
  const [selectedClientDocsList, setSelectedClientDocsList] = useState([]);
  const [showClientDocsModal, setShowClientDocsModal] = useState(false);

  // Permissions
  const canUploadForEmployee = hasPermission('documents', 'create') || hasPermission('my-documents', 'create');
  const canCreate = hasPermission('documents', 'create');
  const canDelete = hasPermission('documents', 'delete');
  const canApprove = hasPermission('documents', 'update');

  const fetchDocuments = useCallback(async () => {
    if (!canReadEmployeeAndClient) {
      setLoading(false);
      return;
    }
    if (groupedAbortRef.current) {
      groupedAbortRef.current.abort();
    }
    const controller = new AbortController();
    groupedAbortRef.current = controller;

    setLoading(true);
    try {
      const response = await api.get('/documents/grouped', {
        params: {
          page: employeeCurrentPage,
          limit: ITEMS_PER_PAGE,
          status: statusFilter,
          employeeId: employeeFilter,
          search: debouncedSearchTerm,
        },
        signal: controller.signal,
      });
      const data = response.data || {};
      setEmployeeGroups(Array.isArray(data.groups) ? data.groups : []);
      if (data.pagination) {
        setEmployeePagination(data.pagination);
      }
      if (data.stats) {
        setDocStats(data.stats);
      }
      if (data.sparklines) {
        setDocSparklines(data.sparklines);
      }
    } catch (error) {
      if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED') {
        console.error('Error fetching grouped documents:', error);
      }
    } finally {
      if (groupedAbortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [canReadEmployeeAndClient, employeeCurrentPage, statusFilter, employeeFilter, debouncedSearchTerm]);

  const fetchEmployees = useCallback(async () => {
    if (employeesLoaded) return;
    try {
      const response = await api.get('/employees/list');
      const list = Array.isArray(response.data) ? response.data : [];
      setEmployees(list.filter(emp => emp && emp.isActive !== false));
      setEmployeesLoaded(true);
    } catch (error) {
      console.error('Error fetching employees:', error);
    }
  }, [employeesLoaded]);

  const fetchClientDocuments = useCallback(async () => {
    setClientLoading(true);
    try {
      const response = await api.get('/client-documents');
      const list = response.data || [];
      setClientDocuments(list);
      setDocStats(prev => ({ ...prev, clientTotal: list.length }));
    } catch (error) {
      console.error('Error fetching client documents:', error);
    } finally {
      setClientLoading(false);
    }
  }, []);

  const fetchClients = useCallback(async () => {
    try {
      const response = await api.get('/clients');
      setClients(response.data || []);
    } catch (error) {
      console.error('Error fetching clients:', error);
    }
  }, []);

  // Debounce search input cleanly so typing doesn't spam requests
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm || '');
    }, 220);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Fetch lightweight grouped page immediately when employee filters/page change
  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Lazily load employees list only when needed (dropdown or upload modal)
  useEffect(() => {
    if (showEmployeeDropdown || showUploadModal) {
      fetchEmployees();
    }
  }, [showEmployeeDropdown, showUploadModal, fetchEmployees]);

  // Lazily load client documents & clients ONLY when Client Documents tab or upload modal is opened
  useEffect(() => {
    if (canReadEmployeeAndClient && (activeTab === 'client' || showClientUploadModal) && !clientLoadedRef.current) {
      clientLoadedRef.current = true;
      fetchClientDocuments();
      fetchClients();
    }
  }, [canReadEmployeeAndClient, activeTab, showClientUploadModal, fetchClientDocuments, fetchClients]);

  // Fetch personal documents count once when user has my-documents access so tab badge stays accurate
  useEffect(() => {
    if (!canReadMyDocuments) return;
    let isMounted = true;
    api.get('/documents/my-documents')
      .then((res) => {
        if (!isMounted) return;
        const list = Array.isArray(res.data) ? res.data : [];
        setMyDocsCount(list.length);
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [canReadMyDocuments]);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (!e.target.closest('.custom-status-dropdown')) setShowStatusDropdown(false);
      if (!e.target.closest('.custom-employee-dropdown')) setShowEmployeeDropdown(false);
      if (!e.target.closest('.custom-upload-employee-dropdown')) setShowUploadEmployeeDropdown(false);
      if (!e.target.closest('.custom-category-dropdown')) setShowCategoryDropdown(false);
      if (!e.target.closest('.custom-subcategory-dropdown')) setShowSubCategoryDropdown(false);
      if (!e.target.closest('.custom-client-dropdown')) setShowClientDropdown(false);
      if (!e.target.closest('.custom-client-category-dropdown')) setShowClientCategoryDropdown(false);
      if (!e.target.closest('.custom-upload-client-dropdown')) setShowUploadClientDropdown(false);
      if (!e.target.closest('.doc-action-kebab')) setOpenClientActionMenuId(null);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Filter Client Documents & reset page
  useEffect(() => {
    const filtered = clientDocuments.filter((doc) => {
      const matchesClient = clientFilter === 'all' || doc.client?._id === clientFilter;
      const matchesCategory = clientCategoryFilter === 'all' || doc.category === clientCategoryFilter;
      const clientName = `${doc.client?.name || ''} ${doc.client?.company || ''}`.toLowerCase();
      const text = `${doc.title || ''} ${doc.description || ''} ${doc.category || ''} ${doc.filename || ''} ${clientName}`.toLowerCase();
      const matchesSearch = !clientSearchTerm || text.includes(clientSearchTerm.toLowerCase());
      return matchesClient && matchesCategory && matchesSearch;
    });

    setFilteredClientDocuments(filtered);
    setClientCurrentPage(1);
  }, [clientDocuments, clientFilter, clientCategoryFilter, clientSearchTerm]);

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

  const handleDownloadClientDoc = async (id, filename) => {
    try {
      const response = await api.get(`/client-documents/${id}/download`, {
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
      alert('Error downloading client document');
      console.error('Download error:', error);
    }
  };

  const formatDocumentDate = (value) => {
    if (!value) return 'N/A';
    return new Date(value).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const closeViewDocument = () => {
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    setViewDocumentUrl(null);
    setViewDocument(null);
    setViewDocumentMime('');
    setViewLoading(false);
  };

  const closeViewClientDocument = () => {
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    setViewClientDocUrl(null);
    setViewClientDocument(null);
    setViewClientDocMime('');
    setViewClientDocLoading(false);
  };

  const loadSingleDocumentPreview = async (doc, baseEndpoint, { setUrl, setMime, setIsLoading }) => {
    if (!doc?._id) return;
    const cacheKey = `${baseEndpoint}:${doc._id}`;
    const cached = previewCacheRef.current.get(cacheKey);
    if (cached) {
      setMime(cached.mime);
      setUrl(cached.url);
      setIsLoading(false);
      return;
    }

    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
    }
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setIsLoading(true);
    setUrl(null);

    try {
      // 1. Check fast Cloudflare R2 presigned URL first (loads straight from edge without Express buffering)
      try {
        const urlRes = await api.get(`${baseEndpoint}/${doc._id}/preview-url`, { signal: controller.signal });
        if (urlRes.data?.direct && urlRes.data?.url) {
          const directMime = urlRes.data.mimetype || doc.mimetype || 'application/octet-stream';
          previewCacheRef.current.set(cacheKey, { url: urlRes.data.url, mime: directMime, isObjectUrl: false });
          setMime(directMime);
          setUrl(urlRes.data.url);
          return;
        }
      } catch (urlErr) {
        if (urlErr?.name === 'CanceledError' || urlErr?.code === 'ERR_CANCELED') throw urlErr;
      }

      // 2. Stream via Express fallback for legacy local files
      let response;
      try {
        response = await api.get(`${baseEndpoint}/${doc._id}/preview`, { responseType: 'blob', signal: controller.signal });
      } catch (previewErr) {
        if (previewErr?.name === 'CanceledError' || previewErr?.code === 'ERR_CANCELED') throw previewErr;
        response = await api.get(`${baseEndpoint}/${doc._id}/download`, { responseType: 'blob', signal: controller.signal });
      }

      if (response.data && response.data.type === 'application/json') {
        const text = await response.data.text();
        try {
          const json = JSON.parse(text);
          throw new Error(json.message || 'Error loading preview');
        } catch (_) {
          throw new Error(text);
        }
      }

      const mimeType = response.headers['content-type'] || response.data?.type || doc.mimetype || 'application/octet-stream';
      const blobUrl = URL.createObjectURL(new Blob([response.data], { type: mimeType }));
      previewCacheRef.current.set(cacheKey, { url: blobUrl, mime: mimeType, isObjectUrl: true });
      setMime(mimeType);
      setUrl(blobUrl);
    } catch (error) {
      if (error?.name !== 'CanceledError' && error?.code !== 'ERR_CANCELED') {
        console.error('View document error:', error);
        setUrl(null);
        setMime('');
      }
    } finally {
      if (previewAbortRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const handleView = (doc) => {
    setViewDocument(doc);
    loadSingleDocumentPreview(doc, '/documents', {
      setUrl: setViewDocumentUrl,
      setMime: setViewDocumentMime,
      setIsLoading: setViewLoading,
    });
  };

  const handleViewClientDoc = (doc) => {
    setViewClientDocument(doc);
    loadSingleDocumentPreview(doc, '/client-documents', {
      setUrl: setViewClientDocUrl,
      setMime: setViewClientDocMime,
      setIsLoading: setViewClientDocLoading,
    });
  };

  const handleOpenClientDetails = async (clientObj) => {
    if (!clientObj) return;
    const clientId = typeof clientObj === 'object' ? clientObj._id : clientObj;

    // Set initial client data from state or passed object
    const clientFromState = clients.find(c => String(c._id) === String(clientId));
    setSelectedClientDetails(clientFromState || (typeof clientObj === 'object' ? clientObj : { _id: clientId }));

    // Fetch full complete client record from backend
    if (clientId) {
      try {
        const response = await api.get(`/clients/${clientId}`);
        if (response.data) {
          setSelectedClientDetails(response.data);
        }
      } catch (err) {
        console.error('Error fetching full client details:', err);
      }
    }
  };

  const handleViewEmployee = async (employee, empIdArg) => {
    const targetEmpId = empIdArg || employee?._id;
    setSelectedEmployee(employee);
    setShowEmployeeModal(true);

    if (!targetEmpId || targetEmpId === 'unknown') {
      setSelectedEmployeeDocs([]);
      return;
    }

    const cacheKey = `${targetEmpId}:${statusFilter}`;
    const cached = employeeDocsCacheRef.current.get(cacheKey);
    if (cached) {
      setSelectedEmployeeDocs(cached);
      setEmployeeModalLoading(false);
      return;
    }

    setSelectedEmployeeDocs([]);
    setEmployeeModalLoading(true);
    try {
      const res = await api.get(`/documents/employee/${targetEmpId}`, {
        params: statusFilter !== 'all' ? { status: statusFilter } : {},
      });
      const docs = Array.isArray(res.data?.documents) ? res.data.documents : [];
      employeeDocsCacheRef.current.set(cacheKey, docs);
      setSelectedEmployeeDocs(docs);
    } catch (error) {
      console.error('Error fetching employee documents:', error);
      setSelectedEmployeeDocs([]);
    } finally {
      setEmployeeModalLoading(false);
    }
  };

  const handleViewClientGroupDocs = (client, docs) => {
    setSelectedClientForDocs(client);
    setSelectedClientDocsList(docs || []);
    setShowClientDocsModal(true);
  };

  const handleEdit = (doc) => {
    setEditingDocument(doc);
    setEditFormData({
      title: doc.title || '',
      description: doc.description || '',
      category: doc.category || 'Other'
    });
    setShowEditModal(true);
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editingDocument) return;

    try {
      await api.put(`/documents/my-documents/${editingDocument._id}`, editFormData);
      setShowEditModal(false);
      setEditingDocument(null);
      employeeDocsCacheRef.current.clear();
      fetchDocuments();
      alert('Document updated successfully!');
    } catch (error) {
      alert(error.response?.data?.message || 'Error updating document');
      console.error('Update error:', error);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this document?')) return;

    try {
      await api.delete(`/documents/${id}`);
      employeeDocsCacheRef.current.clear();
      previewCacheRef.current.delete(`/documents:${id}`);
      setSelectedEmployeeDocs((prev) => {
        const remaining = prev.filter((d) => d._id !== id);
        if (remaining.length === 0) setShowEmployeeModal(false);
        return remaining;
      });
      alert('Document deleted successfully.');
      fetchDocuments();
    } catch (error) {
      alert(error.response?.data?.message || 'Error deleting document');
      console.error('Delete error:', error);
    }
  };

  const handleDeleteClientDoc = async (id) => {
    if (!window.confirm('Are you sure you want to delete this client document?')) return;

    try {
      await api.delete(`/client-documents/${id}`);
      alert('Client document deleted successfully.');
      setSelectedClientDocsList(prev => {
        const remaining = prev.filter(d => d._id !== id);
        if (remaining.length === 0) {
          setShowClientDocsModal(false);
        }
        return remaining;
      });
      fetchClientDocuments();
    } catch (error) {
      alert(error.response?.data?.message || 'Error deleting client document');
      console.error('Delete error:', error);
    }
  };

  const handleUpdateStatus = async (documentId, status) => {
    if (!canApprove) {
      alert('You do not have permission to approve or reject documents.');
      return;
    }

    let rejectionReason;
    if (status === 'rejected') {
      rejectionReason = window.prompt('Please provide a reason for rejection:');
      if (rejectionReason === null) {
        return;
      }
      if (!rejectionReason.trim()) {
        alert('Rejection reason is required.');
        return;
      }
    }

    try {
      const response = await api.put(`/documents/${documentId}/status`, {
        status,
        rejectionReason
      });
      const updatedDocument = response.data;
      employeeDocsCacheRef.current.clear();
      fetchDocuments();
      setSelectedEmployeeDocs((prevDocs) => prevDocs.map((doc) =>
        doc._id === documentId ? { ...doc, status: updatedDocument.status, rejectionReason: updatedDocument.rejectionReason } : doc
      ));
      if (viewDocument && viewDocument._id === documentId) {
        setViewDocument((prev) => prev ? { ...prev, status: updatedDocument.status, rejectionReason: updatedDocument.rejectionReason } : prev);
      }
      alert(`Document ${status === 'approved' ? 'approved' : 'rejected'} successfully.`);
    } catch (error) {
      alert(error.response?.data?.message || 'Error updating document status');
      console.error('Status update error:', error);
    }
  };

  useEffect(() => {
    const cacheMap = previewCacheRef.current;
    return () => {
      cacheMap.forEach((entry) => {
        if (entry?.isObjectUrl && entry.url) {
          try { URL.revokeObjectURL(entry.url); } catch (e) {}
        }
      });
      cacheMap.clear();
    };
  }, []);

  useEffect(() => {
    return () => {
      clientStagedFiles.forEach(item => {
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl); } catch (e) {}
        }
      });
    };
  }, [clientStagedFiles]);

  const clearClientStagedFiles = () => {
    setClientStagedFiles(prev => {
      prev.forEach(item => {
        if (item.previewUrl) {
          try { URL.revokeObjectURL(item.previewUrl); } catch (e) {}
        }
      });
      return [];
    });
  };

  const handleClientFilesSelect = (filesList) => {
    if (!filesList || filesList.length === 0) return;
    const incoming = Array.from(filesList);
    const oversized = incoming.filter((f) => f.size > MAX_DOCUMENT_FILE_SIZE);
    const validFiles = incoming.filter((f) => f.size <= MAX_DOCUMENT_FILE_SIZE);

    if (oversized.length > 0) {
      const names = oversized.map((f) => f.name).join(', ');
      alert(`File size exceeds the 5MB maximum limit. Please choose files of 5MB or less.\nRejected: ${names}`);
    }
    if (validFiles.length === 0) return;

    const newItems = validFiles.map((f, i) => {
      const isImg = f.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(f.name);
      const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      const previewUrl = (isImg || isPdf) ? URL.createObjectURL(f) : null;
      const cat = clientUploadFormData.category || 'Aadhar Card';
      const cleanName = f.name.replace(/\.[^/.]+$/, "");
      return {
        id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}_${i}`,
        file: f,
        name: f.name,
        size: f.size,
        type: f.type,
        category: cat,
        title: `${cat} - ${cleanName}`,
        previewUrl,
        isImg,
        isPdf
      };
    });
    setClientStagedFiles(prev => [...prev, ...newItems]);
  };

  const handleRemoveClientStagedFile = (id) => {
    setClientStagedFiles(prev => {
      const target = prev.find(item => item.id === id);
      if (target && target.previewUrl) {
        try { URL.revokeObjectURL(target.previewUrl); } catch (e) {}
      }
      return prev.filter(item => item.id !== id);
    });
  };

  const handleUpdateClientStagedFile = (id, field, value) => {
    setClientStagedFiles(prev => prev.map(item => {
      if (item.id === id) {
        const updated = { ...item, [field]: value };
        if (field === 'category') {
          const cleanName = item.name.replace(/\.[^/.]+$/, "");
          if (!item.title || item.title.startsWith(item.category) || item.title === `${item.category} - ${cleanName}`) {
            updated.title = `${value} - ${cleanName}`;
          }
        }
        return updated;
      }
      return item;
    }));
  };

  const handleCategorySelectForUpload = (category) => {
    setClientUploadFormData(prev => ({ ...prev, category }));
    setClientStagedFiles(prev => prev.map(item => {
      const cleanName = item.name.replace(/\.[^/.]+$/, "");
      return {
        ...item,
        category,
        title: `${category} - ${cleanName}`
      };
    }));
  };

  const handleCloseClientUploadModal = () => {
    clearClientStagedFiles();
    setShowClientUploadModal(false);
    setUploadSuccessResult(null);
    setStagedPreviewFile(null);
    setIsDragOverClientUpload(false);
    setClientUploadFormData({
      clientId: '',
      category: 'Aadhar Card',
      title: '',
      description: ''
    });
  };

  const handleOpenClientUploadModal = () => {
    clearClientStagedFiles();
    setUploadSuccessResult(null);
    setStagedPreviewFile(null);
    setIsDragOverClientUpload(false);
    setClientUploadFormData({
      clientId: '',
      category: 'Aadhar Card',
      title: '',
      description: ''
    });
    setShowClientUploadModal(true);
  };

  const handleUploadForEmployee = async (e) => {
    e.preventDefault();

    if (!uploadFormData.employeeId || !uploadFormData.file) {
      alert('Please select an employee and choose a file');
      return;
    }

    if (uploadFormData.file.size > MAX_DOCUMENT_FILE_SIZE) {
      alert('File size exceeds the 5MB maximum limit. Please select a file of 5MB or less.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('document', uploadFormData.file);
      formData.append('employeeId', uploadFormData.employeeId);
      formData.append('title', uploadFormData.title || uploadFormData.file.name);
      formData.append('description', uploadFormData.description);
      formData.append('category', uploadFormData.category);
      if (uploadFormData.subCategory) formData.append('subCategory', uploadFormData.subCategory);

      await api.post('/documents/upload-for-employee', formData);

      alert('Document uploaded successfully!');
      setShowUploadModal(false);
      setUploadFormData({
        employeeId: '',
        title: '',
        description: '',
        category: 'Other',
        subCategory: '',
        file: null
      });
      employeeDocsCacheRef.current.clear();
      fetchDocuments();
    } catch (error) {
      alert(error.response?.data?.message || 'Error uploading document');
      console.error('Upload error:', error);
    } finally {
      setUploading(false);
    }
  };

  const handleUploadForClient = async (e) => {
    if (e) e.preventDefault();

    if (!clientUploadFormData.clientId) {
      alert('Please select a client');
      return;
    }

    if (clientStagedFiles.length === 0) {
      alert('Please choose at least one document to upload');
      return;
    }

    const oversizedStaged = clientStagedFiles.filter((item) => item.file && item.file.size > MAX_DOCUMENT_FILE_SIZE);
    if (oversizedStaged.length > 0) {
      const names = oversizedStaged.map((item) => item.name).join(', ');
      alert(`File size exceeds the 5MB maximum limit. Please remove oversized files: ${names}`);
      return;
    }

    setUploadingClientDoc(true);
    try {
      const formData = new FormData();
      clientStagedFiles.forEach(item => {
        formData.append('document', item.file);
      });
      formData.append('clientId', clientUploadFormData.clientId);
      formData.append('category', clientUploadFormData.category || 'Aadhar Card');
      formData.append('description', clientUploadFormData.description || '');

      const metadata = clientStagedFiles.map(item => ({
        category: item.category || clientUploadFormData.category || 'Other',
        title: item.title || `${item.category || 'Document'} - ${item.name}`,
        description: clientUploadFormData.description || ''
      }));
      formData.append('metadata', JSON.stringify(metadata));

      const response = await api.post('/client-documents', formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      });

      // Refresh documents list
      await fetchClientDocuments();

      const createdDocs = response.data?.documents || (Array.isArray(response.data) ? response.data : [response.data]);
      const targetClient = clients.find(c => c._id === clientUploadFormData.clientId);

      // Clean up staged blob URLs
      clearClientStagedFiles();

      // Show upload success with instant preview
      setUploadSuccessResult({
        client: targetClient || { name: 'Client' },
        docs: createdDocs
      });
    } catch (error) {
      alert(error.response?.data?.message || 'Error uploading client document(s)');
      console.error('Client upload error:', error);
    } finally {
      setUploadingClientDoc(false);
    }
  };

  const getCategoryBadgeStyle = (category) => {
    switch (category) {
      case 'Aadhar Card':
        return { background: 'rgba(59, 130, 246, 0.12)', color: '#1d4ed8', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '20px' };
      case 'PAN Card':
        return { background: 'rgba(147, 51, 234, 0.12)', color: '#6b21a8', border: '1px solid rgba(147, 51, 234, 0.25)', borderRadius: '20px' };
      case 'Agreement':
        return { background: 'rgba(16, 185, 129, 0.12)', color: '#047857', border: '1px solid rgba(16, 185, 129, 0.25)', borderRadius: '20px' };
      case 'Receipts':
        return { background: 'rgba(245, 158, 11, 0.12)', color: '#b45309', border: '1px solid rgba(245, 158, 11, 0.25)', borderRadius: '20px' };
      default:
        return { background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '20px' };
    }
  };

  // Employee Statistics (computed on backend aggregation without downloading 500+ docs)
  const totalDocuments = docStats.total || 0;
  const pendingApproval = docStats.pending || 0;
  const approvedDocuments = docStats.approved || 0;
  const rejectedDocuments = docStats.rejected || 0;

  // Client Statistics (shows server count on Employee tab until Client tab opens)
  const totalClientDocs = clientLoadedRef.current ? clientDocuments.length : (docStats.clientTotal || 0);
  const aadharCount = clientDocuments.filter(doc => doc.category === 'Aadhar Card').length;
  const panCount = clientDocuments.filter(doc => doc.category === 'PAN Card').length;
  const agreementCount = clientDocuments.filter(doc => doc.category === 'Agreement').length;
  const receiptsCount = clientDocuments.filter(doc => doc.category === 'Receipts').length;

  return (
    <div className="page-container" style={{
      background: '#f8fafc',
      minHeight: '100vh',
      padding: '24px 28px',
      fontFamily: "'Inter','Poppins','Segoe UI',sans-serif",
      boxSizing: 'border-box'
    }}>
      <style>{`
        @keyframes docSkeletonShimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }
        .doc-skel-bar {
          background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%);
          background-size: 200% 100%;
          animation: docSkeletonShimmer 1.35s ease-in-out infinite;
          border-radius: 6px;
        }
      `}</style>
      <div style={{ maxWidth: '1400px', margin: '0 auto' }}>

        {/* ── Page Header ── */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '22px', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#3b775e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
              Document Management
            </h1>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
              {activeTab === 'employee'
                ? 'View, approve and manage all employee verification documents'
                : activeTab === 'client'
                  ? 'View, upload and organize all client identity & agreement documents'
                  : 'Store, track, and manage your personal submitted documents in one place'}
            </p>
          </div>
        </div>

        {/* ── Professional Payroll-style Tab Bar ── */}
        <div className="payroll-tabs" style={{ display: 'flex', gap: '4px', marginBottom: '20px', borderBottom: '2px solid #e2e8f0', width: '100%' }}>
          {canReadEmployeeAndClient && (
            <>
              <button
                type="button"
                className={`tab-btn ${activeTab === 'employee' ? 'active' : ''}`}
                onClick={() => setActiveTab('employee')}
                style={{
                  padding: '10px 20px',
                  border: 'none',
                  background: 'none',
                  fontSize: '14px',
                  fontWeight: activeTab === 'employee' ? 600 : 500,
                  color: activeTab === 'employee' ? '#1877f2' : '#64748b',
                  borderBottom: activeTab === 'employee' ? '3px solid #1877f2' : '3px solid transparent',
                  marginBottom: '-2px',
                  borderRadius: '8px 8px 0 0',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'all 0.2s'
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                Employee Documents
                <span style={{
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: activeTab === 'employee' ? 'rgba(24, 119, 242, 0.12)' : '#cbd5e1',
                  color: activeTab === 'employee' ? '#1877f2' : '#475569'
                }}>
                  {totalDocuments}
                </span>
              </button>

              <button
                type="button"
                className={`tab-btn ${activeTab === 'client' ? 'active' : ''}`}
                onClick={() => setActiveTab('client')}
                style={{
                  padding: '10px 20px',
                  border: 'none',
                  background: 'none',
                  fontSize: '14px',
                  fontWeight: activeTab === 'client' ? 600 : 500,
                  color: activeTab === 'client' ? '#1877f2' : '#64748b',
                  borderBottom: activeTab === 'client' ? '3px solid #1877f2' : '3px solid transparent',
                  marginBottom: '-2px',
                  borderRadius: '8px 8px 0 0',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  transition: 'all 0.2s'
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                  <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                </svg>
                Client Documents
                <span style={{
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: activeTab === 'client' ? 'rgba(24, 119, 242, 0.12)' : '#cbd5e1',
                  color: activeTab === 'client' ? '#1877f2' : '#475569'
                }}>
                  {totalClientDocs}
                </span>
              </button>
            </>
          )}

          {canReadMyDocuments && (
            <button
              type="button"
              className={`tab-btn ${activeTab === 'my' ? 'active' : ''}`}
              onClick={() => setActiveTab('my')}
              style={{
                padding: '10px 20px',
                border: 'none',
                background: 'none',
                fontSize: '14px',
                fontWeight: activeTab === 'my' ? 600 : 500,
                color: activeTab === 'my' ? '#1877f2' : '#64748b',
                borderBottom: activeTab === 'my' ? '3px solid #1877f2' : '3px solid transparent',
                marginBottom: '-2px',
                borderRadius: '8px 8px 0 0',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.2s'
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              My Documents
              {myDocsCount !== null && (
                <span style={{
                  padding: '2px 8px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: activeTab === 'my' ? 'rgba(24, 119, 242, 0.12)' : '#cbd5e1',
                  color: activeTab === 'my' ? '#1877f2' : '#475569'
                }}>
                  {myDocsCount}
                </span>
              )}
            </button>
          )}
        </div>

        {/* ───────────────────────────────────────────────────────────── */}
        {/* ── TAB 3: MY DOCUMENTS ───────────────────────────────────── */}
        {/* ───────────────────────────────────────────────────────────── */}
        {activeTab === 'my' && canReadMyDocuments && (
          <MyDocuments
            embedded
            onDocumentsChange={(list) => setMyDocsCount(Array.isArray(list) ? list.length : 0)}
          />
        )}

        {/* ───────────────────────────────────────────────────────────── */}
        {/* ── TAB 1: EMPLOYEE DOCUMENTS ─────────────────────────────── */}
        {/* ───────────────────────────────────────────────────────────── */}
        {activeTab === 'employee' && (
          <>
            {/* Top Metric Cards — Dynamic Real-Time Sparklines */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
              {/* Card 1: Total Documents */}
              <div
                onClick={() => setStatusFilter('all')}
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: statusFilter === 'all' ? '1.5px solid #166534' : '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                    </svg>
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
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>Total employee records</span>
                  <Sparkline data={docSparklines.total} color="#6366f1" />
                </div>
              </div>

              {/* Card 2: Pending Approval */}
              <div
                onClick={() => setStatusFilter('pending')}
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: pendingApproval > 0 ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                    Pending Approval
                  </div>
                  <span style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '20px',
                    background: pendingApproval > 0 ? 'rgba(245,158,11,0.18)' : '#f1f5f9',
                    color: pendingApproval > 0 ? '#b45309' : '#64748b'
                  }}>
                    {pendingApproval > 0 ? 'Requires Action' : 'Up to date'}
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#f59e0b', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {pendingApproval}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>Awaiting review</span>
                  <Sparkline data={docSparklines.pending} color="#f59e0b" />
                </div>
              </div>

              {/* Card 3: Approved Documents */}
              <div
                onClick={() => setStatusFilter('approved')}
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: statusFilter === 'approved' ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                      <polyline points="22 4 12 14.01 9 11.01" />
                    </svg>
                    Approved
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(16,185,129,0.12)', color: '#047857' }}>
                    Verified
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#10b981', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {approvedDocuments}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>Verified & accepted</span>
                  <Sparkline data={docSparklines.approved} color="#10b981" />
                </div>
              </div>

              {/* Card 4: Rejected Documents */}
              <div
                onClick={() => setStatusFilter('rejected')}
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: statusFilter === 'rejected' ? '1.5px solid #ef4444' : '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="15" y1="9" x2="9" y2="15" />
                      <line x1="9" y1="9" x2="15" y2="15" />
                    </svg>
                    Rejected
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(239,68,68,0.12)', color: '#b91c1c' }}>
                    Needs Revision
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#ef4444', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {rejectedDocuments}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>Returned for revision</span>
                  <Sparkline data={docSparklines.rejected} color="#ef4444" />
                </div>
              </div>
            </div>

            {/* Quick Status Buttons & Upload Button */}
            {canUploadForEmployee && (
              <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => setStatusFilter('all')}
                    style={{
                      padding: '8px 14px',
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
                    onClick={() => setStatusFilter('pending')}
                    style={{
                      padding: '8px 14px',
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
                    Pending ({pendingApproval})
                  </button>
                  <button
                    onClick={() => setStatusFilter('approved')}
                    style={{
                      padding: '8px 14px',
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
                    Approved ({approvedDocuments})
                  </button>
                  <button
                    onClick={() => setStatusFilter('rejected')}
                    style={{
                      padding: '8px 14px',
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
                    Rejected ({rejectedDocuments})
                  </button>
                </div>
                {canCreate && (
                  <button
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Upload Document
                  </button>
                )}
              </div>
            )}

            {/* Filter & Search Panel */}
            <div style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '18px 20px',
              marginBottom: '20px',
              boxShadow: 'none'
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Search Documents
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search by title, description, or category..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    style={{ borderRadius: '8px', padding: '9px 12px', fontSize: '13px' }}
                  />
                </div>

                <div className="custom-status-dropdown" style={{ position: 'relative' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Filter by Status
                  </label>
                  <button
                    type="button"
                    onClick={() => { setShowStatusDropdown(!showStatusDropdown); setShowEmployeeDropdown(false); }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: showStatusDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: '#0f172a'
                    }}
                  >
                    <span>
                      {statusFilter === 'all' ? 'All Documents' : statusFilter.charAt(0).toUpperCase() + statusFilter.slice(1)}
                    </span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showStatusDropdown ? 'rotate(180deg)' : 'none' }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {showStatusDropdown && (
                    <div style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      width: '100%',
                      background: '#ffffff',
                      borderRadius: '10px',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                      zIndex: 300,
                      padding: '8px',
                      border: '1px solid #f1f5f9'
                    }}>
                      <input
                        type="text"
                        placeholder="Search status..."
                        value={statusSearchText}
                        onChange={(e) => setStatusSearchText(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12.5px',
                          background: '#f8fafc',
                          outline: 'none',
                          marginBottom: '6px'
                        }}
                      />
                      <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                        {[{ value: 'all', label: 'All Documents' }, { value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }]
                          .filter(s => s.label.toLowerCase().includes(statusSearchText.toLowerCase()))
                          .map(status => (
                            <div
                              key={status.value}
                              onClick={() => { setStatusFilter(status.value); setShowStatusDropdown(false); setStatusSearchText(''); }}
                              onMouseEnter={(e) => { if (statusFilter !== status.value) e.currentTarget.style.background = '#f1f5f9'; }}
                              onMouseLeave={(e) => { if (statusFilter !== status.value) e.currentTarget.style.background = 'transparent'; }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: statusFilter === status.value ? '600' : '400',
                                cursor: 'pointer',
                                color: statusFilter === status.value ? '#1877f2' : '#334155',
                                background: statusFilter === status.value ? '#eff6ff' : 'transparent',
                                marginBottom: '2px',
                                transition: 'background 0.15s'
                              }}
                            >
                              {status.label}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="custom-employee-dropdown" style={{ position: 'relative' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Filter by Employee
                  </label>
                  <button
                    type="button"
                    onClick={() => { setShowEmployeeDropdown(!showEmployeeDropdown); setShowStatusDropdown(false); }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: showEmployeeDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: '#0f172a'
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                      {employeeFilter === 'all' ? 'All Employees' : (() => {
                        const emp = employees.find(e => e._id === employeeFilter);
                        return emp ? `${emp.firstName} ${emp.lastName}` : 'All Employees';
                      })()}
                    </span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showEmployeeDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {showEmployeeDropdown && (
                    <div style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      width: '100%',
                      background: '#ffffff',
                      borderRadius: '10px',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                      zIndex: 300,
                      padding: '8px',
                      border: '1px solid #f1f5f9'
                    }}>
                      <input
                        type="text"
                        placeholder="Search employees..."
                        value={employeeSearchText}
                        onChange={(e) => setEmployeeSearchText(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12.5px',
                          background: '#f8fafc',
                          outline: 'none',
                          marginBottom: '6px'
                        }}
                      />
                      <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                        <div
                          onClick={() => { setEmployeeFilter('all'); setEmployeeCurrentPage(1); setShowEmployeeDropdown(false); setEmployeeSearchText(''); }}
                          onMouseEnter={(e) => { if (employeeFilter !== 'all') e.currentTarget.style.background = '#f1f5f9'; }}
                          onMouseLeave={(e) => { if (employeeFilter !== 'all') e.currentTarget.style.background = 'transparent'; }}
                          style={{
                            padding: '8px 10px',
                            borderRadius: '6px',
                            fontSize: '13px',
                            fontWeight: employeeFilter === 'all' ? '600' : '400',
                            cursor: 'pointer',
                            color: employeeFilter === 'all' ? '#1877f2' : '#334155',
                            background: employeeFilter === 'all' ? '#eff6ff' : 'transparent',
                            marginBottom: '2px',
                            transition: 'background 0.15s'
                          }}
                        >
                          All Employees
                        </div>
                        {employees
                          .filter(emp => {
                            if (emp.isActive === false) return false;
                            const search = employeeSearchText.toLowerCase().trim();
                            if (!search) return true;
                            const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.toLowerCase();
                            return fullName.includes(search) ||
                              (emp.employeeId && emp.employeeId.toLowerCase().includes(search));
                          })
                          .map(emp => (
                            <div
                              key={emp._id}
                              onClick={() => { setEmployeeFilter(emp._id); setEmployeeCurrentPage(1); setShowEmployeeDropdown(false); setEmployeeSearchText(''); }}
                              onMouseEnter={(e) => { if (employeeFilter !== emp._id) e.currentTarget.style.background = '#f1f5f9'; }}
                              onMouseLeave={(e) => { if (employeeFilter !== emp._id) e.currentTarget.style.background = 'transparent'; }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: employeeFilter === emp._id ? '600' : '400',
                                cursor: 'pointer',
                                color: employeeFilter === emp._id ? '#1877f2' : '#334155',
                                background: employeeFilter === emp._id ? '#eff6ff' : 'transparent',
                                marginBottom: '2px',
                                transition: 'background 0.15s'
                              }}
                            >
                              {emp.firstName} {emp.lastName} <span style={{ fontSize: '11px', color: '#64748b' }}>({emp.employeeId})</span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Employee Documents Table with Server-Side Grouping & On-Demand Modal Fetch */}
            <div style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              overflow: 'hidden',
              boxShadow: 'none',
              marginBottom: '20px'
            }}>
              {loading ? (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '920px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        {['#', 'Document', 'Category', 'Employee', 'Uploaded By', 'Status', 'Uploaded Date', 'Actions'].map((label) => (
                          <th
                            key={label}
                            style={{
                              textAlign: label === 'Actions' ? 'center' : 'left',
                              padding: '10px 14px',
                              fontSize: '10.5px',
                              fontWeight: 700,
                              color: '#64748b',
                              textTransform: 'uppercase',
                              letterSpacing: '0.06em',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: 8 }, (_, idx) => (
                        <tr key={`doc-skel-${idx}`} style={{ borderBottom: '1px solid #f1f5f9', background: idx % 2 === 0 ? '#fff' : '#fafcfd' }}>
                          <td style={{ padding: '10px 14px', width: '42px' }}>
                            <div className="doc-skel-bar" style={{ width: '16px', height: '13px' }} />
                          </td>
                          <td style={{ padding: '10px 14px', maxWidth: '300px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                              <div className="doc-skel-bar" style={{ width: '155px', height: '13px' }} />
                              <div className="doc-skel-bar" style={{ width: '115px', height: '10px' }} />
                            </div>
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '104px', height: '22px', borderRadius: '20px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '112px', height: '13px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '108px', height: '22px', borderRadius: '20px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '86px', height: '22px', borderRadius: '20px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '78px', height: '12px' }} />
                          </td>
                          <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                            <div className="doc-skel-bar" style={{ width: '30px', height: '30px', borderRadius: '8px', margin: '0 auto' }} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : employeeGroups.length === 0 ? (
                <div style={{ padding: '48px', textAlign: 'center' }}>
                  <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                  </div>
                  <h3 style={{ fontSize: '14px', color: '#0f172a', marginBottom: '4px', fontWeight: 600 }}>No Documents Found</h3>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0 }}>No employee documents match your current filter parameters.</p>
                </div>
              ) : (
                <>
                  <div style={{ overflowX: 'auto', opacity: loading ? 0.65 : 1, transition: 'opacity 0.15s ease' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          {['#', 'Document', 'Category', 'Employee', 'Uploaded By', 'Status', 'Uploaded Date', 'Actions'].map((label) => (
                            <th
                              key={label}
                              style={{
                                textAlign: label === 'Actions' ? 'center' : 'left',
                                padding: '10px 14px',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                color: '#64748b',
                                textTransform: 'uppercase',
                                letterSpacing: '0.06em',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {employeeGroups.map((grp, gIdx) => {
                          const globalIdx = ((employeeCurrentPage - 1) * ITEMS_PER_PAGE) + gIdx + 1;
                          const pendingCount = grp.pendingCount || 0;
                          const count = grp.totalCount || 0;
                          const categories = Array.isArray(grp.categories) ? grp.categories : [];
                          const uploaderName = grp.uploaderName || 'System';

                          return (
                            <tr key={grp.employeeId || gIdx} style={{ borderBottom: '1px solid #f1f5f9', background: gIdx % 2 === 0 ? '#fff' : '#fafcfd' }}>
                              <td style={{ padding: '9px 14px', color: '#94a3b8', fontSize: '12px', fontWeight: 600, width: '40px' }}>{globalIdx}</td>

                              {/* Document Title & Description */}
                              <td style={{ padding: '9px 14px', maxWidth: '280px' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                  <span style={{ fontWeight: 600, color: '#0f172a', fontSize: '13px', lineHeight: 1.3 }}>
                                    {grp.firstTitle || 'Untitled document'}
                                    {count > 1 && <span style={{ marginLeft: 7, fontSize: 10.5, fontWeight: 700, color: '#6366f1', background: '#eef2ff', padding: '1px 6px', borderRadius: '8px' }}>+{count - 1} more</span>}
                                  </span>
                                  <span style={{ color: '#64748b', fontSize: '11.5px', lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{grp.firstDescription || 'No description provided'}</span>
                                </div>
                              </td>

                              {/* Category */}
                              <td style={{ padding: '9px 14px', color: '#334155', fontSize: '12px', whiteSpace: 'nowrap' }}>
                                {categories.length === 1 ? (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 9px', borderRadius: '20px', background: '#f1f5f9', color: '#475569', fontSize: '11.5px', fontWeight: 500 }}>
                                    {getCategoryIconSvg(categories[0])} {categories[0]}
                                  </span>
                                ) : <span style={{ color: '#475569', fontSize: '12px', fontWeight: 500 }}>Multiple Categories</span>}
                              </td>

                              {/* Employee */}
                              <td style={{ padding: '9px 14px', color: '#0f172a', fontSize: '12.5px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                {grp.employee ? `${grp.employee.firstName} ${grp.employee.lastName}` : 'N/A'}
                              </td>

                              {/* Uploaded By */}
                              <td style={{ padding: '9px 14px', color: '#334155', fontSize: '12px' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 9px', borderRadius: '20px', background: '#f8fafc', border: '1px solid #e2e8f0', color: '#334155', fontSize: '11.5px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                    <circle cx="12" cy="7" r="4" />
                                  </svg>
                                  {uploaderName}
                                </span>
                              </td>

                              {/* Status */}
                              <td style={{ padding: '9px 14px', whiteSpace: 'nowrap' }}>
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  padding: '3px 9px',
                                  borderRadius: '20px',
                                  background: pendingCount > 0 ? 'rgba(245,158,11,0.12)' : 'rgba(16,185,129,0.1)',
                                  color: pendingCount > 0 ? '#b45309' : '#047857',
                                  fontSize: '11.5px',
                                  fontWeight: 600
                                }}>
                                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: pendingCount > 0 ? '#f59e0b' : '#10b981' }} />
                                  {pendingCount > 0 ? `Pending (${pendingCount})` : `Approved (${count})`}
                                </span>
                              </td>

                              {/* Uploaded Date */}
                              <td style={{ padding: '9px 14px', color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                                {grp.latestCreatedAt ? formatDocumentDate(grp.latestCreatedAt) : 'N/A'}
                              </td>

                              {/* Actions */}
                              <td style={{ padding: '9px 14px', textAlign: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => handleViewEmployee(grp.employee, grp.employeeId)}
                                  title={`View ${count} document${count > 1 ? 's' : ''}`}
                                  style={{
                                    width: '28px',
                                    height: '28px',
                                    padding: 0,
                                    borderRadius: '999px',
                                    border: 'none',
                                    background: 'transparent',
                                    color: '#16a34a',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'background-color 0.15s ease',
                                    boxShadow: 'none'
                                  }}
                                  onMouseEnter={e => { e.currentTarget.style.background = '#f0fdf4'; }}
                                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                    <circle cx="12" cy="12" r="3" />
                                  </svg>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Employee Pagination Footer */}
                  {(() => {
                    const totalGroups = employeePagination.totalGroups || 0;
                    const totalPages = employeePagination.totalPages || 1;

                    if (totalGroups <= 0) return null;

                    return (
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '14px 20px',
                        borderTop: '1px solid #f1f5f9',
                        background: '#fafafa',
                        flexWrap: 'wrap',
                        gap: '12px'
                      }}>
                        <div style={{ fontSize: '12.5px', color: '#64748b', fontWeight: 500 }}>
                          Showing {((employeeCurrentPage - 1) * ITEMS_PER_PAGE) + 1} to {Math.min(employeeCurrentPage * ITEMS_PER_PAGE, totalGroups)} of {totalGroups} employee records
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <button
                            type="button"
                            onClick={() => setEmployeeCurrentPage(p => Math.max(1, p - 1))}
                            disabled={employeeCurrentPage === 1}
                            style={{
                              width: '30px', height: '30px', borderRadius: '8px',
                              background: employeeCurrentPage === 1 ? '#f1f5f9' : '#eff6ff',
                              border: '1px solid #dbeafe',
                              cursor: employeeCurrentPage === 1 ? 'not-allowed' : 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              transition: 'all 0.2s', outline: 'none',
                              opacity: employeeCurrentPage === 1 ? 0.5 : 1
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="15 18 9 12 15 6" />
                            </svg>
                          </button>

                          {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                            let pageNum;
                            if (totalPages <= 5) pageNum = i + 1;
                            else if (employeeCurrentPage <= 3) pageNum = i + 1;
                            else if (employeeCurrentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                            else pageNum = employeeCurrentPage - 2 + i;

                            return (
                              <button
                                key={pageNum}
                                type="button"
                                onClick={() => setEmployeeCurrentPage(pageNum)}
                                style={{
                                  width: '30px', height: '30px', borderRadius: '8px',
                                  background: employeeCurrentPage === pageNum ? '#1877f2' : '#ffffff',
                                  border: employeeCurrentPage === pageNum ? 'none' : '1px solid #e2e8f0',
                                  cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  transition: 'all 0.2s', outline: 'none',
                                  fontSize: '12px', fontWeight: '700',
                                  color: employeeCurrentPage === pageNum ? '#ffffff' : '#475569'
                                }}
                              >
                                {pageNum}
                              </button>
                            );
                          })}

                          {totalPages > 5 && employeeCurrentPage < totalPages - 2 && (
                            <span style={{ padding: '0 4px', color: '#94a3b8', fontSize: '12px', fontWeight: '700' }}>...</span>
                          )}
                          {totalPages > 5 && employeeCurrentPage < totalPages - 2 && (
                            <button
                              type="button"
                              onClick={() => setEmployeeCurrentPage(totalPages)}
                              style={{
                                width: '30px', height: '30px', borderRadius: '8px',
                                background: '#ffffff', border: '1px solid #e2e8f0',
                                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontSize: '12px', fontWeight: '700', color: '#475569'
                              }}
                            >
                              {totalPages}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setEmployeeCurrentPage(p => Math.min(totalPages, p + 1))}
                            disabled={employeeCurrentPage === totalPages}
                            style={{
                              width: '30px', height: '30px', borderRadius: '8px',
                              background: employeeCurrentPage === totalPages ? '#f1f5f9' : '#eff6ff',
                              border: '1px solid #dbeafe',
                              cursor: employeeCurrentPage === totalPages ? 'not-allowed' : 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              transition: 'all 0.2s', outline: 'none',
                              opacity: employeeCurrentPage === totalPages ? 0.5 : 1
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="9 18 15 12 9 6" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          </>
        )}

        {/* ───────────────────────────────────────────────────────────── */}
        {/* ── TAB 2: CLIENT DOCUMENTS ───────────────────────────────── */}
        {/* ───────────────────────────────────────────────────────────── */}
        {activeTab === 'client' && (
          <div>
            {/* Top Metric Cards — Dynamic Real-Time Sparklines */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
              {/* 1. Total Client Docs */}
              <div
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
                  position: 'relative',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6366f1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="7" width="20" height="14" rx="2" ry="2" />
                      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
                    </svg>
                    Total Client Files
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(99,102,241,0.12)', color: '#4f46e5' }}>
                    Client Attachments
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#1e293b', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {totalClientDocs}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>All client uploads</span>
                  <Sparkline data={getDynamicSparklineData(clientDocuments)} color="#6366f1" />
                </div>
              </div>

              {/* 2. Aadhar Cards */}
              <div
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
                  position: 'relative',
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
                  background: 'radial-gradient(circle, rgba(59,130,246,0.12) 0%, transparent 70%)',
                  pointerEvents: 'none'
                }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
                  <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="16" rx="2" />
                      <circle cx="9" cy="10" r="2" />
                      <path d="M15 8h2" />
                      <path d="M15 12h2" />
                    </svg>
                    Aadhar Cards
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(59,130,246,0.12)', color: '#1d4ed8' }}>
                    Identity Proof
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#3b82f6', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {aadharCount}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>Aadhar records</span>
                  <Sparkline data={getDynamicSparklineData(clientDocuments, d => d.category === 'Aadhar Card')} color="#3b82f6" />
                </div>
              </div>

              {/* 3. PAN Cards */}
              <div
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
                  position: 'relative',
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
                  background: 'radial-gradient(circle, rgba(147,51,234,0.12) 0%, transparent 70%)',
                  pointerEvents: 'none'
                }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', position: 'relative', zIndex: 1 }}>
                  <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9333ea" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="5" width="20" height="14" rx="2" />
                      <line x1="2" y1="10" x2="22" y2="10" />
                    </svg>
                    PAN Cards
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(147,51,234,0.12)', color: '#6b21a8' }}>
                    Tax ID
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#9333ea', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {panCount}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>PAN registrations</span>
                  <Sparkline data={getDynamicSparklineData(clientDocuments, d => d.category === 'PAN Card')} color="#9333ea" />
                </div>
              </div>

              {/* 4. Agreements & Receipts */}
              <div
                style={{
                  background: 'white',
                  padding: '16px 18px 12px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  transition: 'border-color 0.2s',
                  position: 'relative',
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
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                    </svg>
                    Agreements & Receipts
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: 'rgba(16,185,129,0.12)', color: '#047857' }}>
                    Contracts
                  </span>
                </div>
                <div style={{ fontSize: '28px', fontWeight: 300, color: '#10b981', lineHeight: 1, marginBottom: '10px', position: 'relative', zIndex: 1 }}>
                  {agreementCount + receiptsCount}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '8px', position: 'relative', zIndex: 1 }}>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>{agreementCount} Agreements, {receiptsCount} Receipts</span>
                  <Sparkline data={getDynamicSparklineData(clientDocuments, d => d.category === 'Agreement' || d.category === 'Receipts')} color="#10b981" />
                </div>
              </div>
            </div>

            {/* Quick Category Action Pills & Single Upload Button */}
            <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setClientCategoryFilter('all')}
                  style={{
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: clientCategoryFilter === 'all' ? '1px solid #166534' : '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: clientCategoryFilter === 'all' ? '#166534' : '#fff',
                    color: clientCategoryFilter === 'all' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                    boxShadow: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  All ({totalClientDocs})
                </button>
                <button
                  type="button"
                  onClick={() => setClientCategoryFilter('Aadhar Card')}
                  style={{
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: clientCategoryFilter === 'Aadhar Card' ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: clientCategoryFilter === 'Aadhar Card' ? '#3b82f6' : '#fff',
                    color: clientCategoryFilter === 'Aadhar Card' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                    boxShadow: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  Aadhar ({aadharCount})
                </button>
                <button
                  type="button"
                  onClick={() => setClientCategoryFilter('PAN Card')}
                  style={{
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: clientCategoryFilter === 'PAN Card' ? '1px solid #9333ea' : '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: clientCategoryFilter === 'PAN Card' ? '#9333ea' : '#fff',
                    color: clientCategoryFilter === 'PAN Card' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                    boxShadow: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  PAN ({panCount})
                </button>
                <button
                  type="button"
                  onClick={() => setClientCategoryFilter('Agreement')}
                  style={{
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: clientCategoryFilter === 'Agreement' ? '1px solid #10b981' : '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: clientCategoryFilter === 'Agreement' ? '#10b981' : '#fff',
                    color: clientCategoryFilter === 'Agreement' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                    boxShadow: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  Agreement ({agreementCount})
                </button>
                <button
                  type="button"
                  onClick={() => setClientCategoryFilter('Receipts')}
                  style={{
                    padding: '8px 14px',
                    fontSize: '12px',
                    fontWeight: 600,
                    border: clientCategoryFilter === 'Receipts' ? '1px solid #f59e0b' : '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: clientCategoryFilter === 'Receipts' ? '#f59e0b' : '#fff',
                    color: clientCategoryFilter === 'Receipts' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                    boxShadow: 'none',
                    transition: 'all 0.2s'
                  }}
                >
                  Receipts ({receiptsCount})
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenClientUploadModal}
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
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Upload Document
              </button>
            </div>

            {/* ── Search & Filter Controls Panel ── */}
            <div style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '18px 20px',
              marginBottom: '20px',
              boxShadow: 'none'
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
                <div>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Search Client Documents
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Search by client, title, category..."
                    value={clientSearchTerm}
                    onChange={(e) => setClientSearchTerm(e.target.value)}
                    style={{ borderRadius: '8px', padding: '9px 12px', fontSize: '13px' }}
                  />
                </div>

                {/* Filter by Client Dropdown */}
                <div className="custom-client-dropdown" style={{ position: 'relative' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Filter by Client
                  </label>
                  <button
                    type="button"
                    onClick={() => { setShowClientDropdown(!showClientDropdown); setShowClientCategoryDropdown(false); }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: showClientDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: '#0f172a'
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                      {clientFilter === 'all' ? 'All Clients' : (() => {
                        const c = clients.find(cl => cl._id === clientFilter);
                        return c ? (c.name || c.company || 'Selected Client') : 'All Clients';
                      })()}
                    </span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showClientDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {showClientDropdown && (
                    <div style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      width: '100%',
                      background: '#ffffff',
                      borderRadius: '10px',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                      zIndex: 300,
                      padding: '8px',
                      border: '1px solid #f1f5f9'
                    }}>
                      <input
                        type="text"
                        placeholder="Search clients..."
                        value={clientSearchText}
                        onChange={(e) => setClientSearchText(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12.5px',
                          background: '#f8fafc',
                          outline: 'none',
                          marginBottom: '6px'
                        }}
                      />
                      <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                        <div
                          onClick={() => { setClientFilter('all'); setShowClientDropdown(false); setClientSearchText(''); }}
                          onMouseEnter={(e) => { if (clientFilter !== 'all') e.currentTarget.style.background = '#f1f5f9'; }}
                          onMouseLeave={(e) => { if (clientFilter !== 'all') e.currentTarget.style.background = 'transparent'; }}
                          style={{
                            padding: '8px 10px',
                            borderRadius: '6px',
                            fontSize: '13px',
                            fontWeight: clientFilter === 'all' ? '600' : '400',
                            cursor: 'pointer',
                            background: clientFilter === 'all' ? '#eff6ff' : 'transparent',
                            color: clientFilter === 'all' ? '#1877f2' : '#334155',
                            marginBottom: '2px',
                            transition: 'background 0.15s'
                          }}
                        >
                          All Clients
                        </div>
                        {clients
                          .filter(c => `${c.name || ''} ${c.company || ''}`.toLowerCase().includes(clientSearchText.toLowerCase()))
                          .map(c => (
                            <div
                              key={c._id}
                              onClick={() => { setClientFilter(c._id); setShowClientDropdown(false); setClientSearchText(''); }}
                              onMouseEnter={(e) => { if (clientFilter !== c._id) e.currentTarget.style.background = '#f1f5f9'; }}
                              onMouseLeave={(e) => { if (clientFilter !== c._id) e.currentTarget.style.background = 'transparent'; }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: clientFilter === c._id ? '600' : '400',
                                cursor: 'pointer',
                                background: clientFilter === c._id ? '#eff6ff' : 'transparent',
                                color: clientFilter === c._id ? '#1877f2' : '#334155',
                                marginBottom: '2px',
                                transition: 'background 0.15s'
                              }}
                            >
                              {c.name || 'Unnamed'} {c.company ? `(${c.company})` : ''}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Filter by Category Dropdown */}
                <div className="custom-client-category-dropdown" style={{ position: 'relative' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '12.5px', color: '#475569' }}>
                    Filter by Category
                  </label>
                  <button
                    type="button"
                    onClick={() => { setShowClientCategoryDropdown(!showClientCategoryDropdown); setShowClientDropdown(false); }}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: showClientCategoryDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#fff',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      cursor: 'pointer',
                      fontSize: '13px',
                      color: '#0f172a'
                    }}
                  >
                    <span>
                      {clientCategoryFilter === 'all' ? 'All Categories' : clientCategoryFilter}
                    </span>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showClientCategoryDropdown ? 'rotate(180deg)' : 'none' }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {showClientCategoryDropdown && (
                    <div style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      width: '100%',
                      background: '#ffffff',
                      borderRadius: '10px',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                      zIndex: 300,
                      padding: '8px',
                      border: '1px solid #f1f5f9'
                    }}>
                      <input
                        type="text"
                        placeholder="Search categories..."
                        value={clientCategorySearchText}
                        onChange={(e) => setClientCategorySearchText(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          fontSize: '12.5px',
                          background: '#f8fafc',
                          outline: 'none',
                          marginBottom: '6px'
                        }}
                      />
                      <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
                        {['all', 'Aadhar Card', 'PAN Card', 'Agreement', 'Receipts', 'Other']
                          .filter(cat => cat.toLowerCase().includes(clientCategorySearchText.toLowerCase()))
                          .map(cat => (
                            <div
                              key={cat}
                              onClick={() => { setClientCategoryFilter(cat); setShowClientCategoryDropdown(false); setClientCategorySearchText(''); }}
                              onMouseEnter={(e) => { if (clientCategoryFilter !== cat) e.currentTarget.style.background = '#f1f5f9'; }}
                              onMouseLeave={(e) => { if (clientCategoryFilter !== cat) e.currentTarget.style.background = 'transparent'; }}
                              style={{
                                padding: '8px 10px',
                                borderRadius: '6px',
                                fontSize: '13px',
                                fontWeight: clientCategoryFilter === cat ? '600' : '400',
                                cursor: 'pointer',
                                background: clientCategoryFilter === cat ? '#eff6ff' : 'transparent',
                                color: clientCategoryFilter === cat ? '#1877f2' : '#334155',
                                marginBottom: '2px',
                                transition: 'background 0.15s'
                              }}
                            >
                              {cat === 'all' ? 'All Categories' : cat}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ── Client Documents Table with Pagination ── */}
            <div style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              overflow: 'visible',
              boxShadow: 'none',
              marginBottom: '20px'
            }}>
              {clientLoading && filteredClientDocuments.length === 0 ? (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        {['#', 'Client', 'Document', 'Category', 'Uploaded By', 'Uploaded Date', 'Actions'].map((label) => (
                          <th
                            key={label}
                            style={{
                              textAlign: label === 'Actions' ? 'center' : 'left',
                              padding: '10px 14px',
                              fontSize: '10.5px',
                              fontWeight: 700,
                              color: '#64748b',
                              textTransform: 'uppercase',
                              letterSpacing: '0.06em',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: 6 }, (_, idx) => (
                        <tr key={`client-skel-${idx}`} style={{ borderBottom: '1px solid #f1f5f9', background: idx % 2 === 0 ? '#fff' : '#fafcfd' }}>
                          <td style={{ padding: '10px 14px', width: '42px' }}>
                            <div className="doc-skel-bar" style={{ width: '16px', height: '13px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '125px', height: '13px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                              <div className="doc-skel-bar" style={{ width: '140px', height: '13px' }} />
                              <div className="doc-skel-bar" style={{ width: '98px', height: '10px' }} />
                            </div>
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '90px', height: '22px', borderRadius: '20px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '104px', height: '22px', borderRadius: '20px' }} />
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div className="doc-skel-bar" style={{ width: '76px', height: '12px' }} />
                          </td>
                          <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                            <div className="doc-skel-bar" style={{ width: '30px', height: '30px', borderRadius: '8px', margin: '0 auto' }} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : filteredClientDocuments.length === 0 ? (
                <div style={{ padding: '48px', textAlign: 'center' }}>
                  <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2"><rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></svg>
                  </div>
                  <h3 style={{ fontSize: '14px', color: '#0f172a', marginBottom: '4px', fontWeight: 600 }}>No Client Documents Found</h3>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0 }}>No client documents uploaded yet or matching your filter selection.</p>
                </div>
              ) : (
                <>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          {['#', 'Client / Company', 'Document Title', 'Category', 'Uploaded By', 'Uploaded Date', 'Actions'].map((label) => (
                            <th
                              key={label}
                              style={{
                                textAlign: label === 'Actions' ? 'center' : 'left',
                                padding: '10px 14px',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                color: '#64748b',
                                textTransform: 'uppercase',
                                letterSpacing: '0.06em',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const grouped = filteredClientDocuments.reduce((acc, doc) => {
                            const clientId = doc.client?._id || (typeof doc.client === 'string' ? doc.client : 'unknown');
                            if (!acc[clientId]) {
                              const matchedClient = (doc.client && typeof doc.client === 'object' && (doc.client.name || doc.client.company))
                                ? doc.client
                                : (clients.find(c => String(c._id) === String(clientId)) || doc.client);
                              acc[clientId] = { client: matchedClient, docs: [] };
                            }
                            acc[clientId].docs.push(doc);
                            return acc;
                          }, {});

                          const groups = Object.values(grouped);
                          if (groups.length === 0) {
                            return (
                              <tr>
                                <td colSpan={7} style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '12.5px' }}>No client documents found</td>
                              </tr>
                            );
                          }

                          const paginatedGroups = groups.slice((clientCurrentPage - 1) * ITEMS_PER_PAGE, clientCurrentPage * ITEMS_PER_PAGE);

                          return paginatedGroups.map((grp, gIdx) => {
                            const globalIdx = ((clientCurrentPage - 1) * ITEMS_PER_PAGE) + gIdx + 1;
                            const docs = grp.docs || [];
                            const count = docs.length;
                            const latest = docs.reduce((a, b) => new Date(a.createdAt) > new Date(b.createdAt) ? a : b, docs[0]);
                            const first = latest || docs[0] || {};
                            const categories = Array.from(new Set(docs.map(d => d.category || 'Other')));
                            const clientObj = grp.client;
                            const clientName = clientObj ? (clientObj.name || clientObj.company || 'Client') : 'N/A';
                            const clientComp = clientObj?.company && clientObj?.name !== clientObj?.company ? clientObj.company : '';
                            const uploaderName = first.uploadedBy ? `${first.uploadedBy.firstName || ''} ${first.uploadedBy.lastName || ''}`.trim() || first.uploadedBy.email : 'System';

                            return (
                              <tr key={clientObj?._id || gIdx} style={{ borderBottom: '1px solid #f1f5f9', background: gIdx % 2 === 0 ? '#fff' : '#fafcfd' }}>
                                <td style={{ padding: '9px 14px', color: '#94a3b8', fontSize: '12px', fontWeight: 600, width: '40px' }}>{globalIdx}</td>

                                {/* Client Name Pill Badge */}
                                <td style={{ padding: '9px 14px', maxWidth: '220px' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenClientDetails(clientObj)}
                                    title="Click to view complete client details"
                                    style={{
                                      border: '1px solid #c7d2fe',
                                      background: 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)',
                                      color: '#3730a3',
                                      borderRadius: '20px',
                                      padding: '4px 11px',
                                      fontSize: '12px',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '5px',
                                      transition: 'all 0.2s',
                                      outline: 'none',
                                      boxShadow: 'none'
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.background = '#4f46e5'; e.currentTarget.style.color = '#ffffff'; e.currentTarget.style.borderColor = '#4f46e5'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)'; e.currentTarget.style.color = '#3730a3'; e.currentTarget.style.borderColor = '#c7d2fe'; }}
                                  >
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                      <circle cx="12" cy="7" r="4" />
                                    </svg>
                                    {clientName}
                                  </button>
                                  {clientComp && (
                                    <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px', paddingLeft: '4px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {clientComp}
                                    </div>
                                  )}
                                </td>

                                {/* Title & Filename */}
                                <td style={{ padding: '9px 14px', maxWidth: '280px' }}>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: 600, color: '#0f172a', fontSize: '13px', lineHeight: 1.3 }}>
                                        {first.title || first.filename || 'Untitled document'}
                                      </span>
                                      {count > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => handleViewClientGroupDocs(grp.client, docs)}
                                          title={`View all ${count} documents for ${clientName}`}
                                          style={{
                                            fontSize: '10.5px',
                                            fontWeight: 700,
                                            color: '#6366f1',
                                            background: '#eef2ff',
                                            border: '1px solid #c7d2fe',
                                            padding: '1px 7px',
                                            borderRadius: '10px',
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px',
                                            transition: 'all 0.15s ease'
                                          }}
                                          onMouseEnter={e => { e.currentTarget.style.background = '#6366f1'; e.currentTarget.style.color = '#fff'; }}
                                          onMouseLeave={e => { e.currentTarget.style.background = '#eef2ff'; e.currentTarget.style.color = '#6366f1'; }}
                                        >
                                          +{count - 1} more
                                        </button>
                                      )}
                                    </div>
                                    <div style={{ fontSize: '11px', color: '#94a3b8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {first.filename}
                                    </div>
                                  </div>
                                </td>

                                {/* Category Badge */}
                                <td style={{ padding: '9px 14px' }}>
                                  {categories.length === 1 ? (
                                    <span style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '5px',
                                      padding: '3px 9px',
                                      borderRadius: '20px',
                                      fontSize: '11.5px',
                                      fontWeight: 600,
                                      whiteSpace: 'nowrap',
                                      ...getCategoryBadgeStyle(categories[0])
                                    }}>
                                      {getCategoryIconSvg(categories[0])}
                                      {categories[0]}
                                    </span>
                                  ) : (
                                    <span style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '5px',
                                      padding: '3px 9px',
                                      borderRadius: '20px',
                                      background: '#f1f5f9',
                                      color: '#475569',
                                      border: '1px solid #e2e8f0',
                                      fontSize: '11.5px',
                                      fontWeight: 600,
                                      whiteSpace: 'nowrap'
                                    }}>
                                      Multiple Categories
                                    </span>
                                  )}
                                </td>

                                {/* Uploaded By */}
                                <td style={{ padding: '9px 14px', color: '#334155', fontSize: '12px' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 9px', borderRadius: '20px', background: '#f8fafc', border: '1px solid #e2e8f0', color: '#334155', fontSize: '11.5px', fontWeight: 500, whiteSpace: 'nowrap' }}>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                      <circle cx="12" cy="7" r="4" />
                                    </svg>
                                    {uploaderName}
                                  </span>
                                </td>

                                {/* Uploaded Date */}
                                <td style={{ padding: '9px 14px', color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                                  {formatDocumentDate(first.createdAt)}
                                </td>

                                {/* Actions */}
                                <td style={{ padding: '9px 14px', textAlign: 'center' }}>
                                  <div style={{ display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: '8px' }}>
                                    <button
                                      type="button"
                                      onClick={() => (count > 1 ? handleViewClientGroupDocs(grp.client, docs) : handleViewClientDoc(first))}
                                      title={count > 1 ? `View all ${count} documents for ${clientName}` : 'View Document'}
                                      style={{
                                        width: '28px',
                                        height: '28px',
                                        padding: 0,
                                        borderRadius: '999px',
                                        border: 'none',
                                        background: 'transparent',
                                        color: '#16a34a',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        boxShadow: 'none',
                                        transition: 'background-color 0.15s ease'
                                      }}
                                      onMouseEnter={e => { e.currentTarget.style.background = '#f0fdf4'; }}
                                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                    >
                                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => handleDownloadClientDoc(first._id, first.filename)}
                                      title={count > 1 ? 'Download latest document' : 'Download Document'}
                                      style={{
                                        width: '28px',
                                        height: '28px',
                                        borderRadius: '999px',
                                        border: 'none',
                                        background: 'transparent',
                                        color: '#2563eb',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        boxShadow: 'none',
                                        transition: 'background-color 0.15s ease'
                                      }}
                                      onMouseEnter={e => { e.currentTarget.style.background = '#eff6ff'; }}
                                      onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                    >
                                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                                    </button>

                                    <div className="doc-action-kebab" style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                                      <button
                                        type="button"
                                        onClick={() => setOpenClientActionMenuId(prev => (prev === (clientObj?._id || gIdx) ? null : (clientObj?._id || gIdx)))}
                                        title="More actions"
                                        style={{
                                          width: '28px',
                                          height: '28px',
                                          borderRadius: '999px',
                                          border: 'none',
                                          background: 'transparent',
                                          color: '#64748b',
                                          cursor: 'pointer',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          boxShadow: 'none',
                                          transition: 'background-color 0.15s ease'
                                        }}
                                        onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = '#0f172a'; }}
                                        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#64748b'; }}
                                      >
                                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                          <circle cx="12" cy="5" r="1" fill="currentColor" />
                                          <circle cx="12" cy="12" r="1" fill="currentColor" />
                                          <circle cx="12" cy="19" r="1" fill="currentColor" />
                                        </svg>
                                      </button>
                                      {openClientActionMenuId === (clientObj?._id || gIdx) && (
                                        <div style={{
                                          position: 'absolute',
                                          top: 'calc(100% + 4px)',
                                          right: 0,
                                          minWidth: '140px',
                                          background: '#ffffff',
                                          border: '1px solid #e2e8f0',
                                          borderRadius: '10px',
                                          padding: '4px',
                                          zIndex: 40,
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: '2px',
                                          boxShadow: 'none'
                                        }}>
                                          {count > 1 && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenClientActionMenuId(null);
                                                handleViewClientGroupDocs(grp.client, docs);
                                              }}
                                              style={{
                                                display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                                                border: 'none', background: 'transparent', padding: '7px 10px',
                                                borderRadius: '7px', fontSize: '12px', fontWeight: 500, color: '#334155', cursor: 'pointer', textAlign: 'left'
                                              }}
                                              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
                                              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                            >
                                              View All ({count})
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenClientActionMenuId(null);
                                              handleDeleteClientDoc(first._id);
                                            }}
                                            style={{
                                              display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
                                              border: 'none', background: 'transparent', padding: '7px 10px',
                                              borderRadius: '7px', fontSize: '12px', fontWeight: 500, color: '#dc2626', cursor: 'pointer', textAlign: 'left'
                                            }}
                                            onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                                            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                          >
                                            {count > 1 ? 'Delete Latest' : 'Delete'}
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>

                  {/* Client Pagination Footer */}
                  {(() => {
                    const grouped = filteredClientDocuments.reduce((acc, doc) => {
                      const clientId = doc.client?._id || (typeof doc.client === 'string' ? doc.client : 'unknown');
                      if (!acc[clientId]) acc[clientId] = true;
                      return acc;
                    }, {});
                    const totalGroups = Object.keys(grouped).length;
                    const totalPages = Math.ceil(totalGroups / ITEMS_PER_PAGE) || 1;

                    if (totalGroups <= 0) return null;

                    return (
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '14px 20px',
                        borderTop: '1px solid #f1f5f9',
                        background: '#fafafa',
                        flexWrap: 'wrap',
                        gap: '12px'
                      }}>
                        <div style={{ fontSize: '12.5px', color: '#64748b', fontWeight: 500 }}>
                          Showing {((clientCurrentPage - 1) * ITEMS_PER_PAGE) + 1} to {Math.min(clientCurrentPage * ITEMS_PER_PAGE, totalGroups)} of {totalGroups} client records
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <button
                            type="button"
                            onClick={() => setClientCurrentPage(p => Math.max(1, p - 1))}
                            disabled={clientCurrentPage === 1}
                            style={{
                              width: '30px', height: '30px', borderRadius: '8px',
                              background: clientCurrentPage === 1 ? '#f1f5f9' : '#ecfdf5',
                              border: '1px solid #a7f3d0',
                              cursor: clientCurrentPage === 1 ? 'not-allowed' : 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              transition: 'all 0.2s', outline: 'none',
                              opacity: clientCurrentPage === 1 ? 0.5 : 1
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#047857" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="15 18 9 12 15 6" />
                            </svg>
                          </button>

                          {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
                            let pageNum;
                            if (totalPages <= 5) pageNum = i + 1;
                            else if (clientCurrentPage <= 3) pageNum = i + 1;
                            else if (clientCurrentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                            else pageNum = clientCurrentPage - 2 + i;

                            return (
                              <button
                                key={pageNum}
                                type="button"
                                onClick={() => setClientCurrentPage(pageNum)}
                                style={{
                                  width: '30px', height: '30px', borderRadius: '8px',
                                  background: clientCurrentPage === pageNum ? '#10b981' : '#ffffff',
                                  border: clientCurrentPage === pageNum ? 'none' : '1px solid #e2e8f0',
                                  cursor: 'pointer',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  transition: 'all 0.2s', outline: 'none',
                                  fontSize: '12px', fontWeight: '700',
                                  color: clientCurrentPage === pageNum ? '#ffffff' : '#475569'
                                }}
                              >
                                {pageNum}
                              </button>
                            );
                          })}

                          {totalPages > 5 && clientCurrentPage < totalPages - 2 && (
                            <span style={{ padding: '0 4px', color: '#94a3b8', fontSize: '12px', fontWeight: '700' }}>...</span>
                          )}
                          {totalPages > 5 && clientCurrentPage < totalPages - 2 && (
                            <button
                              type="button"
                              onClick={() => setClientCurrentPage(totalPages)}
                              style={{
                                width: '30px', height: '30px', borderRadius: '8px',
                                background: '#ffffff', border: '1px solid #e2e8f0',
                                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontSize: '12px', fontWeight: '700', color: '#475569'
                              }}
                            >
                              {totalPages}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setClientCurrentPage(p => Math.min(totalPages, p + 1))}
                            disabled={clientCurrentPage === totalPages}
                            style={{
                              width: '30px', height: '30px', borderRadius: '8px',
                              background: clientCurrentPage === totalPages ? '#f1f5f9' : '#ecfdf5',
                              border: '1px solid #a7f3d0',
                              cursor: clientCurrentPage === totalPages ? 'not-allowed' : 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              transition: 'all 0.2s', outline: 'none',
                              opacity: clientCurrentPage === totalPages ? 0.5 : 1
                            }}
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#047857" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="9 18 15 12 9 6" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          </div>
        )}

        {/* ───────────────────────────────────────────────────────────── */}
        {/* ── MODALS SECTION ────────────────────────────────────────── */}
        {/* ───────────────────────────────────────────────────────────── */}

        {/* ── Client Details Card Modal ── */}
        {selectedClientDetails && createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 99999,
              padding: '20px',
              overflowY: 'auto'
            }}
            onClick={() => setSelectedClientDetails(null)}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '840px',
                borderRadius: '20px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.2)',
                maxHeight: 'calc(100vh - 40px)',
                display: 'flex',
                flexDirection: 'column'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div style={{
                padding: '22px 26px',
                background: 'linear-gradient(135deg, #064e3b 0%, #065f46 60%, #047857 100%)',
                color: '#fff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                  <div style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: '50%',
                    background: 'rgba(255,255,255,0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    fontWeight: 700
                  }}>
                    {selectedClientDetails.name ? selectedClientDetails.name.charAt(0).toUpperCase() : 'C'}
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#fff' }}>
                        {selectedClientDetails.name || 'Client Details'}
                      </h2>
                      <span style={{
                        padding: '3px 10px',
                        borderRadius: '20px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: selectedClientDetails.status === 'Inactive' ? 'rgba(239,68,68,0.25)' : 'rgba(16,185,129,0.25)',
                        color: selectedClientDetails.status === 'Inactive' ? '#fca5a5' : '#6ee7b7',
                        border: selectedClientDetails.status === 'Inactive' ? '1px solid rgba(239,68,68,0.4)' : '1px solid rgba(16,185,129,0.4)'
                      }}>
                        {selectedClientDetails.status || 'Active'}
                      </span>
                    </div>
                    {selectedClientDetails.company && (
                      <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#a7f3d0' }}>
                        🏢 {selectedClientDetails.company}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedClientDetails(null)}
                  style={{ border: 'none', background: 'transparent', fontSize: '26px', color: '#a7f3d0', cursor: 'pointer', padding: '0 8px' }}
                >
                  ×
                </button>
              </div>

              {/* Modal Content Body */}
              <div style={{ padding: '24px 26px', overflowY: 'auto', maxHeight: 'calc(100vh - 220px)', display: 'flex', flexDirection: 'column', gap: '22px' }}>

                {/* Info Grid */}
                {(() => {
                  const formatPhoneVal = (phone, countryCode = '+91') => {
                    if (!phone || phone === 'N/A' || phone === '-') return 'N/A';
                    const cleanPhone = String(phone).trim();
                    if (!cleanPhone) return 'N/A';
                    if (cleanPhone.startsWith('+')) return cleanPhone;
                    const code = (countryCode || '+91').trim();
                    return `${code} ${cleanPhone}`;
                  };

                  const formatAddressVal = (addr) => {
                    if (!addr) return 'N/A';
                    if (typeof addr === 'string') return addr.trim() || 'N/A';
                    const parts = [addr.city, addr.state, addr.country].filter(p => p && String(p).trim() && String(p).trim() !== 'N/A').join(', ');
                    const postal = addr.postalCode ? ` - ${addr.postalCode}` : '';
                    const full = (parts + postal).trim();
                    return full || 'N/A';
                  };

                  const rawCompany = selectedClientDetails.company ? String(selectedClientDetails.company).trim() : '';
                  const hasCompany = Boolean(
                    rawCompany &&
                    rawCompany.toUpperCase() !== 'N/A' &&
                    rawCompany !== '-'
                  );

                  const personalAddr = formatAddressVal(selectedClientDetails.personalAddress);
                  const companyAddr = formatAddressVal(selectedClientDetails.companyAddress);

                  return (
                    <div style={{ display: 'grid', gridTemplateColumns: hasCompany ? 'repeat(auto-fit, minmax(280px, 1fr))' : '1fr', gap: '16px' }}>

                      {/* Card 1: Contact Details */}
                      <div style={{ background: '#f8fafc', borderRadius: '14px', padding: '16px 18px', border: '1px solid #e2e8f0' }}>
                        <h4 style={{ margin: '0 0 12px', fontSize: '13px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" /></svg>
                          Contact Details
                        </h4>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
                          <div><strong style={{ color: '#64748b' }}>Personal Email:</strong> <span style={{ color: '#0f172a' }}>{selectedClientDetails.personalEmail || selectedClientDetails.email || 'N/A'}</span></div>
                          <div><strong style={{ color: '#64748b' }}>Phone:</strong> <span style={{ color: '#0f172a' }}>{formatPhoneVal(selectedClientDetails.phone, selectedClientDetails.phoneCountryCode)}</span></div>
                          <div><strong style={{ color: '#64748b' }}>Alternate Number:</strong> <span style={{ color: '#0f172a' }}>{formatPhoneVal(selectedClientDetails.alternatePhone, selectedClientDetails.altPhoneCountryCode)}</span></div>
                          <div><strong style={{ color: '#64748b' }}>Address:</strong> <span style={{ color: '#0f172a' }}>{personalAddr}</span></div>
                        </div>
                      </div>

                      {/* Card 2: Company Details (only if company exists) */}
                      {hasCompany && (
                        <div style={{ background: '#f8fafc', borderRadius: '14px', padding: '16px 18px', border: '1px solid #e2e8f0' }}>
                          <h4 style={{ margin: '0 0 12px', fontSize: '13px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.2"><rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></svg>
                            Company Details
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
                            <div><strong style={{ color: '#64748b' }}>Company Name:</strong> <span style={{ color: '#0f172a', fontWeight: 600 }}>{selectedClientDetails.company}</span></div>
                            <div><strong style={{ color: '#64748b' }}>Phone:</strong> <span style={{ color: '#0f172a' }}>{formatPhoneVal(selectedClientDetails.companyContactNo || selectedClientDetails.phone, selectedClientDetails.companyContactCode)}</span></div>
                            <div><strong style={{ color: '#64748b' }}>Alternate Number:</strong> <span style={{ color: '#0f172a' }}>{formatPhoneVal(selectedClientDetails.companyAltNo, selectedClientDetails.companyAltCode)}</span></div>
                            <div><strong style={{ color: '#64748b' }}>Company Mail:</strong> <span style={{ color: '#0f172a' }}>{selectedClientDetails.businessEmail || selectedClientDetails.companyEmail || selectedClientDetails.email || 'N/A'}</span></div>
                            <div><strong style={{ color: '#64748b' }}>GST:</strong> <span style={{ color: '#0f172a' }}>{selectedClientDetails.gstNo || selectedClientDetails.registrationNo || selectedClientDetails.gst || 'N/A'}</span></div>
                            <div><strong style={{ color: '#64748b' }}>Address:</strong> <span style={{ color: '#0f172a' }}>{companyAddr}</span></div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Associated Client Documents Section */}
                <div>
                  <h4 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span>Uploaded Client Documents</span>
                    <span style={{ fontSize: '12px', background: '#f1f5f9', color: '#475569', padding: '2px 10px', borderRadius: '12px', fontWeight: 700, border: '1px solid #e2e8f0' }}>
                      {clientDocuments.filter(d => d.client?._id === selectedClientDetails._id).length} Files
                    </span>
                  </h4>

                  {clientDocuments.filter(d => d.client?._id === selectedClientDetails._id).length === 0 ? (
                    <div style={{ padding: '20px', color: '#64748b', fontSize: '13px', background: '#f8fafc', borderRadius: '12px', textAlign: 'center' }}>
                      No documents uploaded for this client yet.
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gap: '10px' }}>
                      {clientDocuments
                        .filter(d => d.client?._id === selectedClientDetails._id)
                        .map(doc => (
                          <div key={doc._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                              <div style={{ width: '38px', height: '38px', borderRadius: '8px', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', border: '1px solid #e2e8f0' }}>
                                {getCategoryIconSvg(doc.category)}
                              </div>
                              <div>
                                <div style={{ fontWeight: 600, fontSize: '13px', color: '#0f172a' }}>{doc.title || doc.filename}</div>
                                <div style={{ fontSize: '11.5px', color: '#64748b' }}>{doc.category} • Uploaded {formatDocumentDate(doc.createdAt)}</div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button
                                type="button"
                                onClick={() => { setSelectedClientDetails(null); handleViewClientDoc(doc); }}
                                style={{ border: '1px solid #e2e8f0', background: '#fff', color: '#475569', borderRadius: '8px', padding: '6px 12px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                              >
                                View
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadClientDoc(doc._id, doc.filename)}
                                style={{ border: '1px solid #d1fae5', background: '#ecfdf5', color: '#047857', borderRadius: '8px', padding: '6px 12px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                              >
                                Download
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

              </div>

              {/* Modal Footer */}
              <div style={{ padding: '16px 26px', borderTop: '1px solid #e2e8f0', background: '#fafafa', display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => setSelectedClientDetails(null)}
                  style={{
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    color: '#334155',
                    borderRadius: '10px',
                    padding: '9px 20px',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ── View Employee Document Modal ── */}
        {viewDocument && createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 99999,
              padding: '20px',
              overflowY: 'auto'
            }}
            onClick={closeViewDocument}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '960px',
                borderRadius: '18px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.18)',
                maxHeight: 'calc(100vh - 40px)',
                display: 'flex',
                flexDirection: 'column'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '22px 24px', borderBottom: '1px solid #eef2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#0f172a' }}>View Document</h2>
                  <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#64748b' }}>Document details for the selected employee file.</p>
                </div>
                <button
                  onClick={closeViewDocument}
                  style={{ border: 'none', background: 'transparent', fontSize: '24px', color: '#64748b', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(360px, 1.2fr)', gap: '22px', overflowY: 'auto', maxHeight: 'calc(100vh - 240px)' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                  {['Title', 'Category', 'Description', 'Employee', 'Uploaded By', 'Status', 'Uploaded Date'].map((label) => {
                    const valueMap = {
                      Title: viewDocument.title || 'Untitled document',
                      Category: viewDocument.category || 'Other',
                      Description: viewDocument.description || 'No description provided',
                      Employee: viewDocument.user ? `${viewDocument.user.firstName || ''} ${viewDocument.user.lastName || ''}`.trim() : (viewDocument.uploadedBy ? `${viewDocument.uploadedBy.firstName || ''} ${viewDocument.uploadedBy.lastName || ''}`.trim() : 'N/A'),
                      'Uploaded By': viewDocument.uploadedBy ? `${viewDocument.uploadedBy.firstName || ''} ${viewDocument.uploadedBy.lastName || ''}`.trim() || viewDocument.uploadedBy.email : 'System',
                      Status: viewDocument.status || 'Unknown',
                      'Uploaded Date': formatDocumentDate(viewDocument.createdAt)
                    };
                    return (
                      <div key={label} style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '12px', alignItems: 'start' }}>
                        <strong style={{ color: '#64748b', fontSize: '13px' }}>{label}</strong>
                        <span style={{ color: '#0f172a', fontSize: '13px', lineHeight: 1.6 }}>{valueMap[label]}</span>
                      </div>
                    );
                  })}

                  {canApprove && viewDocument?.status === 'pending' && (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => handleUpdateStatus(viewDocument._id, 'approved')}
                        style={{
                          border: '1px solid #a7f3d0',
                          background: '#d1fae5',
                          color: '#065f46',
                          borderRadius: '10px',
                          padding: '10px 14px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateStatus(viewDocument._id, 'rejected')}
                        style={{
                          border: '1px solid rgba(239,68,68,0.2)',
                          background: 'rgba(239,68,68,0.12)',
                          color: '#b91c1c',
                          borderRadius: '10px',
                          padding: '10px 14px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>
                        Reject
                      </button>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <strong style={{ fontSize: '13px', color: '#475569' }}>Preview</strong>
                  <div style={{
                    minHeight: '320px',
                    borderRadius: '16px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '12px'
                  }}>
                    {viewLoading ? (
                      <div style={{ width: '100%', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        <div className="doc-skel-bar" style={{ width: '48%', height: '14px' }} />
                        <div className="doc-skel-bar" style={{ width: '100%', height: '250px', borderRadius: '12px' }} />
                        <div style={{ display: 'flex', gap: '10px' }}>
                          <div className="doc-skel-bar" style={{ width: '30%', height: '12px' }} />
                          <div className="doc-skel-bar" style={{ width: '24%', height: '12px' }} />
                        </div>
                      </div>
                    ) : viewDocumentUrl && (viewDocumentMime?.includes('pdf') || viewDocument.mimetype?.includes('pdf') || viewDocument.filename?.toLowerCase().endsWith('.pdf') || viewDocument.category?.toLowerCase().includes('pdf') || viewDocument.title?.toLowerCase().endsWith('.pdf')) ? (
                      <iframe
                        title="Document Preview"
                        src={viewDocumentUrl}
                        style={{ width: '100%', height: '100%', border: 'none', minHeight: '380px', borderRadius: '6px' }}
                        allowFullScreen
                      />
                    ) : viewDocumentUrl && (viewDocumentMime?.startsWith('image/') || viewDocument.mimetype?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(viewDocument.filename || '') || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(viewDocument.title || '')) ? (
                      <img
                        src={viewDocumentUrl}
                        alt={viewDocument.filename || viewDocument.title}
                        style={{ width: '100%', height: 'auto', maxHeight: '520px', objectFit: 'contain', borderRadius: '6px' }}
                      />
                    ) : viewDocumentUrl ? (
                      <iframe
                        title="Document Preview"
                        src={viewDocumentUrl}
                        style={{ width: '100%', height: '100%', border: 'none', minHeight: '380px', borderRadius: '6px' }}
                      />
                    ) : (
                      <div style={{ color: '#ef4444', fontSize: '13px', textAlign: 'center' }}>
                        Unable to load preview. Please download the file to view it.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ padding: '20px 24px', borderTop: '1px solid #eef2f7', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={closeViewDocument}
                  style={{
                    border: '1px solid #e2e8f0',
                    background: '#fff',
                    color: '#475569',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => {
                    handleDownload(viewDocument._id, viewDocument.filename);
                    closeViewDocument();
                  }}
                  style={{
                    border: 'none',
                    background: 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)',
                    color: '#fff',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                  Download
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ── View Client Document Modal ── */}
        {viewClientDocument && createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 99999,
              padding: '20px',
              overflowY: 'auto'
            }}
            onClick={closeViewClientDocument}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '960px',
                borderRadius: '18px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.18)',
                maxHeight: 'calc(100vh - 40px)',
                display: 'flex',
                flexDirection: 'column'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '22px 24px', borderBottom: '1px solid #eef2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#0f172a' }}>View Client Document</h2>
                  <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#64748b' }}>Document details for the selected client file.</p>
                </div>
                <button
                  onClick={closeViewClientDocument}
                  style={{ border: 'none', background: 'transparent', fontSize: '24px', color: '#64748b', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: '20px 24px', display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(360px, 1.2fr)', gap: '22px', overflowY: 'auto', maxHeight: 'calc(100vh - 240px)' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                  {['Client', 'Title', 'Category', 'Description', 'Uploaded By', 'Uploaded Date'].map((label) => {
                    const valueMap = {
                      Client: viewClientDocument.client ? (viewClientDocument.client.name || viewClientDocument.client.company || 'Client') : 'N/A',
                      Title: viewClientDocument.title || 'Untitled document',
                      Category: viewClientDocument.category || 'Other',
                      Description: viewClientDocument.description || 'No description provided',
                      'Uploaded By': viewClientDocument.uploadedBy ? `${viewClientDocument.uploadedBy.firstName || ''} ${viewClientDocument.uploadedBy.lastName || ''}`.trim() || viewClientDocument.uploadedBy.email : 'System',
                      'Uploaded Date': formatDocumentDate(viewClientDocument.createdAt)
                    };
                    return (
                      <div key={label} style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '12px', alignItems: 'start' }}>
                        <strong style={{ color: '#64748b', fontSize: '13px' }}>{label}</strong>
                        <span style={{ color: '#0f172a', fontSize: '13px', lineHeight: 1.6 }}>{valueMap[label]}</span>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <strong style={{ fontSize: '13px', color: '#475569' }}>Preview</strong>
                  <div style={{
                    minHeight: '320px',
                    borderRadius: '16px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '12px'
                  }}>
                    {viewClientDocLoading ? (
                      <div style={{ width: '100%', padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        <div className="doc-skel-bar" style={{ width: '48%', height: '14px' }} />
                        <div className="doc-skel-bar" style={{ width: '100%', height: '250px', borderRadius: '12px' }} />
                        <div style={{ display: 'flex', gap: '10px' }}>
                          <div className="doc-skel-bar" style={{ width: '30%', height: '12px' }} />
                          <div className="doc-skel-bar" style={{ width: '24%', height: '12px' }} />
                        </div>
                      </div>
                    ) : viewClientDocUrl && (viewClientDocMime?.includes('pdf') || viewClientDocument.mimetype?.includes('pdf') || viewClientDocument.filename?.toLowerCase().endsWith('.pdf') || viewClientDocument.category?.toLowerCase().includes('pdf') || viewClientDocument.title?.toLowerCase().endsWith('.pdf')) ? (
                      <iframe
                        title="Client Document Preview"
                        src={viewClientDocUrl}
                        style={{ width: '100%', height: '100%', border: 'none', minHeight: '380px', borderRadius: '6px' }}
                        allowFullScreen
                      />
                    ) : viewClientDocUrl && (viewClientDocMime?.startsWith('image/') || viewClientDocument.mimetype?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(viewClientDocument.filename || '') || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(viewClientDocument.title || '')) ? (
                      <img
                        src={viewClientDocUrl}
                        alt={viewClientDocument.filename || viewClientDocument.title}
                        style={{ width: '100%', height: 'auto', maxHeight: '520px', objectFit: 'contain', borderRadius: '6px' }}
                      />
                    ) : viewClientDocUrl && !/\.(docx?|xlsx?|zip|rar)$/i.test(viewClientDocument.filename || '') ? (
                      <iframe
                        title="Client Document Preview"
                        src={viewClientDocUrl}
                        style={{ width: '100%', height: '100%', border: 'none', minHeight: '380px', borderRadius: '6px' }}
                      />
                    ) : (
                      <div style={{ textAlign: 'center', padding: '36px 20px', color: '#64748b' }}>
                        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
                          {getFileIconSvg(viewClientDocument.filename, viewClientDocument.mimetype)}
                        </div>
                        <div style={{ fontSize: '14.5px', fontWeight: 600, color: '#1e293b', marginBottom: '4px' }}>
                          {viewClientDocument.filename || viewClientDocument.title}
                        </div>
                        <div style={{ fontSize: '12.5px', color: '#64748b', marginBottom: '16px', maxWidth: '320px', margin: '0 auto 16px' }}>
                          Direct browser preview is not supported for this file format. You can download the file to view its contents.
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadClientDoc(viewClientDocument._id, viewClientDocument.filename)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '8px 16px',
                            borderRadius: '8px',
                            background: '#ecfdf5',
                            border: '1px solid #a7f3d0',
                            color: '#047857',
                            fontWeight: 600,
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                          Download to View
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ padding: '20px 24px', borderTop: '1px solid #eef2f7', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={closeViewClientDocument}
                  style={{
                    border: '1px solid #e2e8f0',
                    background: '#fff',
                    color: '#475569',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => {
                    handleDownloadClientDoc(viewClientDocument._id, viewClientDocument.filename);
                    closeViewClientDocument();
                  }}
                  style={{
                    border: 'none',
                    background: 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)',
                    color: '#fff',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                  Download
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ── Employee Group Documents Modal ── */}
        {showEmployeeModal && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '20px',
              overflowY: 'auto'
            }}
            onClick={() => setShowEmployeeModal(false)}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '760px',
                borderRadius: '18px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.18)',
                maxHeight: 'calc(100vh - 40px)',
                display: 'flex',
                flexDirection: 'column'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '18px 22px', borderBottom: '1px solid #eef2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#0f172a' }}>{selectedEmployee ? `${selectedEmployee.firstName} ${selectedEmployee.lastName}` : 'Employee'} — Documents</h2>
                  <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#64748b' }}>All documents uploaded for this employee.</p>
                </div>
                <button
                  onClick={() => setShowEmployeeModal(false)}
                  style={{ border: 'none', background: 'transparent', fontSize: '24px', color: '#64748b', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: '12px 18px', overflowY: 'auto', flex: 1 }}>
                {employeeModalLoading ? (
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {Array.from({ length: 5 }, (_, idx) => (
                      <div key={`emp-doc-skel-${idx}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 8px', borderBottom: '1px solid #f1f5f9' }}>
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flex: 1 }}>
                          <div className="doc-skel-bar" style={{ width: 42, height: 42, borderRadius: 8, flexShrink: 0 }} />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', flex: 1 }}>
                            <div className="doc-skel-bar" style={{ width: '160px', height: '14px' }} />
                            <div className="doc-skel-bar" style={{ width: '240px', height: '11px' }} />
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <div className="doc-skel-bar" style={{ width: '32px', height: '32px', borderRadius: '8px' }} />
                          <div className="doc-skel-bar" style={{ width: '32px', height: '32px', borderRadius: '8px' }} />
                          <div className="doc-skel-bar" style={{ width: '32px', height: '32px', borderRadius: '8px' }} />
                          <div className="doc-skel-bar" style={{ width: '32px', height: '32px', borderRadius: '8px' }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : selectedEmployeeDocs.length === 0 ? (
                  <div style={{ padding: '36px 16px', textAlign: 'center', color: '#64748b', fontSize: '13.5px' }}>
                    No documents found for this employee.
                  </div>
                ) : selectedEmployeeDocs.map((doc) => {
                  const uploaderName = doc.uploadedBy ? `${doc.uploadedBy.firstName || ''} ${doc.uploadedBy.lastName || ''}`.trim() || doc.uploadedBy.email : 'System';

                  return (
                    <div key={doc._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 8px', borderBottom: '1px solid #f1f5f9' }}>
                      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                        <div style={{ width: 42, height: 42, borderRadius: 8, background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#3b82f6' }}>
                          {getCategoryIconSvg(doc.category)}
                        </div>
                        <div>
                          <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '13.5px' }}>{doc.title || 'Untitled document'}</div>
                          <div style={{ fontSize: 12, color: '#64748b' }}>
                            {doc.category} • Uploaded by <strong style={{ color: '#475569' }}>{uploaderName}</strong> • {formatDocumentDate(doc.createdAt)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleView(doc)}
                          title="View Document"
                          style={{
                            width: '30px',
                            height: '30px',
                            border: 'none',
                            background: 'transparent',
                            color: '#16a34a',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#f0fdf4'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownload(doc._id, doc.filename)}
                          title="Download Document"
                          style={{
                            width: '30px',
                            height: '30px',
                            border: 'none',
                            background: 'transparent',
                            color: '#2563eb',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#eff6ff'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                        </button>

                        {canApprove && doc.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(doc._id, 'approved')}
                              title="Approve Document"
                              style={{
                                width: '30px',
                                height: '30px',
                                border: 'none',
                                background: 'transparent',
                                color: '#059669',
                                borderRadius: '999px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: 'none',
                                transition: 'background-color 0.15s ease'
                              }}
                              onMouseEnter={e => { e.currentTarget.style.background = '#ecfdf5'; }}
                              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                            >
                              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(doc._id, 'rejected')}
                              title="Reject Document"
                              style={{
                                width: '30px',
                                height: '30px',
                                border: 'none',
                                background: 'transparent',
                                color: '#dc2626',
                                borderRadius: '999px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: 'none',
                                transition: 'background-color 0.15s ease'
                              }}
                              onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                            >
                              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDelete(doc._id)}
                            title="Delete Document"
                            style={{
                              width: '30px',
                              height: '30px',
                              border: 'none',
                              background: 'transparent',
                              color: '#dc2626',
                              borderRadius: '999px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: 'none',
                              transition: 'background-color 0.15s ease'
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={{ padding: '12px 18px', borderTop: '1px solid #eef2f7', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={() => setShowEmployeeModal(false)}
                  style={{
                    border: '1px solid #e2e8f0',
                    background: '#fff',
                    color: '#475569',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Client Group Documents Modal ── */}
        {showClientDocsModal && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '20px',
              overflowY: 'auto'
            }}
            onClick={() => setShowClientDocsModal(false)}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '760px',
                borderRadius: '18px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.18)',
                maxHeight: 'calc(100vh - 40px)',
                display: 'flex',
                flexDirection: 'column'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '18px 22px', borderBottom: '1px solid #eef2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#0f172a' }}>
                    {selectedClientForDocs ? (selectedClientForDocs.name || selectedClientForDocs.company || 'Client') : 'Client'} — Documents
                  </h2>
                  <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#64748b' }}>All documents uploaded for this client.</p>
                </div>
                <button
                  onClick={() => setShowClientDocsModal(false)}
                  style={{ border: 'none', background: 'transparent', fontSize: '24px', color: '#64748b', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <div style={{ padding: '12px 18px', overflowY: 'auto', flex: 1 }}>
                {selectedClientDocsList.map((doc) => {
                  const uploaderName = doc.uploadedBy ? `${doc.uploadedBy.firstName || ''} ${doc.uploadedBy.lastName || ''}`.trim() || doc.uploadedBy.email : 'System';

                  return (
                    <div key={doc._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 8px', borderBottom: '1px solid #f1f5f9' }}>
                      <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                        <div style={{ width: 42, height: 42, borderRadius: 8, background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#3b82f6' }}>
                          {getCategoryIconSvg(doc.category)}
                        </div>
                        <div>
                          <div style={{ fontWeight: 600, color: '#0f172a', fontSize: '13.5px' }}>{doc.title || doc.filename || 'Untitled document'}</div>
                          <div style={{ fontSize: 12, color: '#64748b' }}>
                            {doc.category} • Uploaded by <strong style={{ color: '#475569' }}>{uploaderName}</strong> • {formatDocumentDate(doc.createdAt)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleViewClientDoc(doc)}
                          title="View Document"
                          style={{
                            width: '30px',
                            height: '30px',
                            border: 'none',
                            background: 'transparent',
                            color: '#16a34a',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#f0fdf4'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadClientDoc(doc._id, doc.filename)}
                          title="Download Document"
                          style={{
                            width: '30px',
                            height: '30px',
                            border: 'none',
                            background: 'transparent',
                            color: '#2563eb',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#eff6ff'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteClientDoc(doc._id)}
                          title="Delete Document"
                          style={{
                            width: '30px',
                            height: '30px',
                            border: 'none',
                            background: 'transparent',
                            color: '#dc2626',
                            borderRadius: '999px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: 'none',
                            transition: 'background-color 0.15s ease'
                          }}
                          onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                          onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={{ padding: '12px 18px', borderTop: '1px solid #eef2f7', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  onClick={() => setShowClientDocsModal(false)}
                  style={{
                    border: '1px solid #e2e8f0',
                    background: '#fff',
                    color: '#475569',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Edit Employee Document Modal ── */}
        {showEditModal && editingDocument && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,23,42,0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '20px'
            }}
            onClick={() => setShowEditModal(false)}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '560px',
                borderRadius: '18px',
                background: '#fff',
                overflow: 'hidden',
                boxShadow: '0 24px 48px rgba(15,23,42,0.18)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ padding: '22px 24px', borderBottom: '1px solid #eef2f7', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#0f172a' }}>Edit Document</h2>
                  <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#64748b' }}>Update title, category, or description for this document.</p>
                </div>
                <button
                  onClick={() => setShowEditModal(false)}
                  style={{ border: 'none', background: 'transparent', fontSize: '24px', color: '#64748b', cursor: 'pointer' }}
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleUpdate} style={{ padding: '20px 24px', display: 'grid', gap: '16px' }}>
                <div style={{ display: 'grid', gap: '10px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Title</label>
                  <input
                    value={editFormData.title}
                    onChange={(e) => setEditFormData({ ...editFormData, title: e.target.value })}
                    style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                  />
                </div>
                <div style={{ display: 'grid', gap: '10px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Category</label>
                  <select
                    value={editFormData.category}
                    onChange={(e) => setEditFormData({ ...editFormData, category: e.target.value })}
                    style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '13px' }}
                  >
                    <option value="Address Proof">Address Proof</option>
                    <option value="Educational Certificates">Educational Certificates</option>
                    <option value="PAN Card">PAN Card</option>
                    <option value="Bank Account">Bank Account</option>
                    <option value="Experience Letter">Experience Letter</option>
                    <option value="Offer Letter">Offer Letter</option>
                    <option value="Relieving Letter">Relieving Letter</option>
                    <option value="Screenshot of Resignation Email">Screenshot of Resignation Email</option>
                    <option value="Two Passport Size Photographs">Two Passport Size Photographs</option>
                    <option value="Last 3 Months' Salary Slips">Last 3 Months' Salary Slips</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div style={{ display: 'grid', gap: '10px' }}>
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Description</label>
                  <textarea
                    value={editFormData.description}
                    onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                    rows={4}
                    style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '13px', resize: 'vertical' }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setShowEditModal(false)}
                    style={{
                      border: '1px solid #e2e8f0',
                      background: '#fff',
                      color: '#475569',
                      borderRadius: '10px',
                      padding: '10px 14px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    style={{
                      border: 'none',
                      background: 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)',
                      color: '#fff',
                      borderRadius: '10px',
                      padding: '10px 14px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── Upload Employee Document Modal ── */}
        {showUploadModal && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000
            }}
            onClick={() => setShowUploadModal(false)}
          >
            <div
              className="card"
              style={{
                maxWidth: '650px',
                width: '90%',
                maxHeight: '90vh',
                overflow: 'auto',
                borderRadius: '16px',
                padding: '24px'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '20px',
                paddingBottom: '15px',
                borderBottom: '2px solid #e5e7eb'
              }}>
                <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '600', color: '#0f172a' }}>
                  Upload Document
                </h2>
                <button
                  onClick={() => setShowUploadModal(false)}
                  style={{
                    background: 'none',
                    border: 'none',
                    fontSize: '24px',
                    cursor: 'pointer',
                    color: '#666'
                  }}
                >
                  ×
                </button>
              </div>

              <form onSubmit={handleUploadForEmployee}>
                <div style={{ marginBottom: '15px' }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                    Select Employee <span style={{ color: 'red' }}>*</span>
                  </label>
                  <div className="custom-upload-employee-dropdown" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      onClick={() => setShowUploadEmployeeDropdown(!showUploadEmployeeDropdown)}
                      style={{
                        width: '100%',
                        padding: '10px 14px',
                        border: showUploadEmployeeDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                        borderRadius: '8px',
                        background: '#fff',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        cursor: 'pointer',
                        fontSize: '14px',
                        color: uploadFormData.employeeId ? '#0f172a' : '#9ca3af'
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                        {uploadFormData.employeeId ? (() => {
                          const emp = employees.find(e => e._id === uploadFormData.employeeId);
                          return emp ? `${emp.firstName} ${emp.lastName}` : 'Choose an employee...';
                        })() : 'Choose an employee...'}
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showUploadEmployeeDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {showUploadEmployeeDropdown && (
                      <div style={{
                        position: 'absolute',
                        top: 'calc(100% + 8px)',
                        left: 0,
                        width: '100%',
                        background: '#ffffff',
                        borderRadius: '12px',
                        boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                        zIndex: 300,
                        padding: '8px',
                        border: '1px solid #f1f5f9'
                      }}>
                        <input
                          type="text"
                          placeholder="Search employees..."
                          value={uploadEmployeeSearchText}
                          onChange={(e) => setUploadEmployeeSearchText(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 12px',
                            border: '1px solid #e2e8f0',
                            borderRadius: '8px',
                            fontSize: '13px',
                            background: '#f8fafc',
                            outline: 'none',
                            marginBottom: '8px'
                          }}
                        />
                        <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                          {(() => {
                            const filteredUploadEmployees = employees.filter(e => {
                              if (e.isActive === false) return false;
                              const search = uploadEmployeeSearchText.toLowerCase().trim();
                              if (!search) return true;
                              const fullName = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
                              return fullName.includes(search) ||
                                (e.employeeId && e.employeeId.toLowerCase().includes(search));
                            });
                            if (filteredUploadEmployees.length === 0) {
                              return (
                                <div style={{ padding: '10px 12px', fontSize: '13px', color: '#94a3b8', textAlign: 'center' }}>
                                  No active employees found
                                </div>
                              );
                            }
                            return filteredUploadEmployees.map(emp => (
                              <div
                                key={emp._id}
                                onClick={() => { setUploadFormData({ ...uploadFormData, employeeId: emp._id }); setShowUploadEmployeeDropdown(false); setUploadEmployeeSearchText(''); }}
                                onMouseEnter={(e) => { if (uploadFormData.employeeId !== emp._id) e.currentTarget.style.background = '#f1f5f9'; }}
                                onMouseLeave={(e) => { if (uploadFormData.employeeId !== emp._id) e.currentTarget.style.background = 'transparent'; }}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: '8px',
                                  fontSize: '14px',
                                  fontWeight: uploadFormData.employeeId === emp._id ? '600' : '400',
                                  cursor: 'pointer',
                                  color: uploadFormData.employeeId === emp._id ? '#166534' : '#334155',
                                  background: uploadFormData.employeeId === emp._id ? '#dcfce7' : 'transparent',
                                  marginBottom: '2px',
                                  transition: 'background 0.15s'
                                }}
                              >
                                {emp.firstName} {emp.lastName} <span style={{ color: '#94a3b8', fontSize: '12px' }}>({emp.employeeId})</span>
                              </div>
                            ));
                          })()}
                        </div>
                      </div>
                    )}
                    <input type="hidden" value={uploadFormData.employeeId} required />
                  </div>
                </div>

                <div style={{ marginBottom: '15px' }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                    Document Category <span style={{ color: 'red' }}>*</span>
                  </label>
                  <div className="custom-category-dropdown" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      onClick={() => setShowCategoryDropdown(!showCategoryDropdown)}
                      style={{
                        width: '100%',
                        padding: '10px 14px',
                        border: showCategoryDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                        borderRadius: '8px',
                        background: '#fff',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        cursor: 'pointer',
                        fontSize: '14px',
                        color: uploadFormData.category ? '#0f172a' : '#9ca3af'
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                        {uploadFormData.category || 'Select Category...'}
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showCategoryDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {showCategoryDropdown && (
                      <div style={{
                        position: 'absolute',
                        top: 'calc(100% + 8px)',
                        left: 0,
                        width: '100%',
                        background: '#ffffff',
                        borderRadius: '12px',
                        boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                        zIndex: 300,
                        padding: '8px',
                        border: '1px solid #f1f5f9'
                      }}>
                        <input
                          type="text"
                          placeholder="Search categories..."
                          value={categorySearchText}
                          onChange={(e) => setCategorySearchText(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 12px',
                            border: '1px solid #e2e8f0',
                            borderRadius: '8px',
                            fontSize: '13px',
                            background: '#f8fafc',
                            outline: 'none',
                            marginBottom: '8px'
                          }}
                        />
                        <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                          {['Address Proof', 'Educational Certificates', 'PAN Card', 'Bank Account', 'Experience Letter', 'Offer Letter', 'Relieving Letter', 'Screenshot of Resignation Email', 'Two Passport Size Photographs', "Last 3 Months' Salary Slips", 'Other']
                            .filter(c => c.toLowerCase().includes(categorySearchText.toLowerCase()))
                            .map(cat => (
                              <div
                                key={cat}
                                onClick={() => { setUploadFormData({ ...uploadFormData, category: cat, subCategory: (cat === 'Address Proof' || cat === 'Educational Certificates') ? uploadFormData.subCategory : '' }); setShowCategoryDropdown(false); setCategorySearchText(''); }}
                                onMouseEnter={(e) => { if (uploadFormData.category !== cat) e.currentTarget.style.background = '#f1f5f9'; }}
                                onMouseLeave={(e) => { if (uploadFormData.category !== cat) e.currentTarget.style.background = 'transparent'; }}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: '8px',
                                  fontSize: '14px',
                                  fontWeight: uploadFormData.category === cat ? '600' : '400',
                                  cursor: 'pointer',
                                  color: uploadFormData.category === cat ? '#166534' : '#334155',
                                  background: uploadFormData.category === cat ? '#dcfce7' : 'transparent',
                                  marginBottom: '2px',
                                  transition: 'background 0.15s'
                                }}
                              >
                                {cat}
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                    <input type="hidden" value={uploadFormData.category} required />
                  </div>
                </div>

                {(uploadFormData.category === 'Address Proof' || uploadFormData.category === 'Educational Certificates') && (
                  <div style={{ marginBottom: '15px' }}>
                    <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                      Sub Category <span style={{ color: 'red' }}>*</span>
                    </label>
                    <div className="custom-subcategory-dropdown" style={{ position: 'relative' }}>
                      <button
                        type="button"
                        onClick={() => setShowSubCategoryDropdown(!showSubCategoryDropdown)}
                        style={{
                          width: '100%',
                          padding: '10px 14px',
                          border: showSubCategoryDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                          borderRadius: '8px',
                          background: '#fff',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          cursor: 'pointer',
                          fontSize: '14px',
                          color: uploadFormData.subCategory ? '#0f172a' : '#9ca3af'
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                          {uploadFormData.subCategory || 'Select Sub Category...'}
                        </span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showSubCategoryDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                          <polyline points="6 9 12 15 18 9" />
                        </svg>
                      </button>

                      {showSubCategoryDropdown && (
                        <div style={{
                          position: 'absolute',
                          top: 'calc(100% + 8px)',
                          left: 0,
                          width: '100%',
                          background: '#ffffff',
                          borderRadius: '12px',
                          boxShadow: '0 4px 20px rgba(0,0,0,0.1)',
                          zIndex: 300,
                          padding: '8px',
                          border: '1px solid #f1f5f9'
                        }}>
                          <input
                            type="text"
                            placeholder="Search sub categories..."
                            value={subCategorySearchText}
                            onChange={(e) => setSubCategorySearchText(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '8px 12px',
                              border: '1px solid #e2e8f0',
                              borderRadius: '8px',
                              fontSize: '13px',
                              background: '#f8fafc',
                              outline: 'none',
                              marginBottom: '8px'
                            }}
                          />
                          <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                            {(uploadFormData.category === 'Address Proof'
                              ? ['Aadhar Card', 'Driving License', 'Voter id card', 'Passport', 'Electricity Bill', 'Wi-Fi Bill']
                              : ['10th Marksheet', '12th Marksheet', 'Graduation', 'Post Graduation'])
                              .filter(c => c.toLowerCase().includes(subCategorySearchText.toLowerCase()))
                              .map(subCat => (
                                <div
                                  key={subCat}
                                  onClick={() => { setUploadFormData({ ...uploadFormData, subCategory: subCat }); setShowSubCategoryDropdown(false); setSubCategorySearchText(''); }}
                                  onMouseEnter={(e) => { if (uploadFormData.subCategory !== subCat) e.currentTarget.style.background = '#f1f5f9'; }}
                                  onMouseLeave={(e) => { if (uploadFormData.subCategory !== subCat) e.currentTarget.style.background = 'transparent'; }}
                                  style={{
                                    padding: '10px 12px',
                                    borderRadius: '8px',
                                    fontSize: '14px',
                                    fontWeight: uploadFormData.subCategory === subCat ? '600' : '400',
                                    cursor: 'pointer',
                                    color: uploadFormData.subCategory === subCat ? '#166534' : '#334155',
                                    background: uploadFormData.subCategory === subCat ? '#dcfce7' : 'transparent',
                                    marginBottom: '2px',
                                    transition: 'background 0.15s'
                                  }}
                                >
                                  {subCat}
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                      <input type="hidden" value={uploadFormData.subCategory} required={uploadFormData.category === 'Address Proof' || uploadFormData.category === 'Educational Certificates'} />
                    </div>
                  </div>
                )}

                <div style={{ marginBottom: '15px' }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                    Title
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={uploadFormData.title}
                    onChange={(e) => setUploadFormData({ ...uploadFormData, title: e.target.value })}
                    placeholder="Enter document title (optional)"
                    style={{ borderRadius: '8px', padding: '9px 12px' }}
                  />
                </div>

                <div style={{ marginBottom: '15px' }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                    Description
                  </label>
                  <textarea
                    className="form-control"
                    value={uploadFormData.description}
                    onChange={(e) => setUploadFormData({ ...uploadFormData, description: e.target.value })}
                    placeholder="Enter document description (optional)"
                    rows="3"
                    style={{ borderRadius: '8px', padding: '9px 12px' }}
                  />
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ display: 'block', marginBottom: '5px', fontWeight: '500', fontSize: '13px', color: '#334155' }}>
                    Choose File <span style={{ color: 'red' }}>*</span>
                  </label>
                  <input
                    type="file"
                    className="form-control"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      if (picked && picked.size > MAX_DOCUMENT_FILE_SIZE) {
                        alert('File size exceeds the 5MB maximum limit. Please choose a file of 5MB or less.');
                        e.target.value = '';
                        setUploadFormData({ ...uploadFormData, file: null });
                        return;
                      }
                      setUploadFormData({ ...uploadFormData, file: picked || null });
                    }}
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.zip"
                    required
                    style={{ borderRadius: '8px', padding: '8px 10px' }}
                  />
                  <small style={{ color: '#666', fontSize: '12px' }}>
                    Allowed formats: PDF, DOC, DOCX, XLS, XLSX, JPG, PNG, WEBP, ZIP (Max 5MB)
                  </small>
                </div>

                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowUploadModal(false)}
                    disabled={uploading}
                    style={{ borderRadius: '8px', padding: '9px 16px', fontWeight: 600 }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={uploading}
                    style={{ borderRadius: '8px', padding: '9px 18px', fontWeight: 600, background: 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)', border: 'none' }}
                  >
                    {uploading ? 'Uploading...' : 'Upload Document'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ── Upload Client Document Modal ── */}
        {showClientUploadModal && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(15, 23, 42, 0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              backdropFilter: 'blur(3px)',
              padding: '16px'
            }}
            onClick={handleCloseClientUploadModal}
          >
            <div
              className="card"
              style={{
                maxWidth: '680px',
                width: '94%',
                maxHeight: '90vh',
                overflow: 'auto',
                borderRadius: '16px',
                padding: '24px',
                background: '#ffffff',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.04)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '20px',
                paddingBottom: '14px',
                borderBottom: '2px solid #f1f5f9'
              }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {uploadSuccessResult ? (
                      <>
                        <span style={{ color: '#16a34a' }}>✓</span> Upload Successful
                      </>
                    ) : (
                      'Upload Client Documents'
                    )}
                  </h2>
                  <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
                    {uploadSuccessResult ? (
                      `Uploaded ${uploadSuccessResult.docs?.length || 1} document(s) for ${uploadSuccessResult.client?.name || uploadSuccessResult.client?.company || 'Client'}. Preview them below:`
                    ) : (
                      'Attach single or multiple documents (Aadhar Card, PAN Card, Agreement, Receipts) to a client record.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCloseClientUploadModal}
                  style={{
                    background: 'none',
                    border: 'none',
                    fontSize: '24px',
                    cursor: 'pointer',
                    color: '#94a3b8',
                    padding: '4px 8px',
                    lineHeight: 1
                  }}
                  onMouseEnter={e => e.currentTarget.style.color = '#0f172a'}
                  onMouseLeave={e => e.currentTarget.style.color = '#94a3b8'}
                >
                  ×
                </button>
              </div>

              {/* Success Result View (Preview After Uploading) */}
              {uploadSuccessResult ? (
                <div>
                  <div style={{
                    padding: '16px',
                    background: '#ecfdf5',
                    borderRadius: '12px',
                    border: '1px solid #a7f3d0',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    marginBottom: '20px'
                  }}>
                    <div style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '50%',
                      background: '#10b981',
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '14.5px', color: '#065f46' }}>
                        {uploadSuccessResult.docs?.length || 1} Document{uploadSuccessResult.docs?.length > 1 ? 's' : ''} Uploaded Successfully
                      </div>
                      <div style={{ fontSize: '12.5px', color: '#047857', marginTop: '2px' }}>
                        Attached to <strong>{uploadSuccessResult.client?.name || uploadSuccessResult.client?.company || 'Client'}</strong>. Preview or download your uploaded documents below:
                      </div>
                    </div>
                  </div>

                  {/* List of Uploaded Documents with Preview & Download Actions */}
                  <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    marginBottom: '24px',
                    maxHeight: '340px',
                    overflowY: 'auto'
                  }}>
                    {uploadSuccessResult.docs?.map((doc, idx) => {
                      const badgeStyle = getCategoryBadgeStyle(doc.category);
                      return (
                        <div
                          key={doc._id || idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '12px 16px',
                            borderRadius: '12px',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            gap: '12px'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
                            <div style={{
                              width: '42px',
                              height: '42px',
                              borderRadius: '8px',
                              background: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              border: '1px solid #e2e8f0',
                              flexShrink: 0
                            }}>
                              {getFileIconSvg(doc.filename, doc.mimetype)}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 600, fontSize: '13.5px', color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {doc.title || doc.filename}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px' }}>
                                <span style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '2px 8px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  ...badgeStyle
                                }}>
                                  {getCategoryIconSvg(doc.category)}
                                  {doc.category}
                                </span>
                                {doc.filesize && (
                                  <span style={{ fontSize: '11.5px', color: '#64748b' }}>
                                    {formatFileSize(doc.filesize)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => handleViewClientDoc(doc)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '7px 12px',
                                fontSize: '12px',
                                fontWeight: 600,
                                borderRadius: '8px',
                                border: '1px solid #3b82f6',
                                background: '#eff6ff',
                                color: '#1d4ed8',
                                cursor: 'pointer',
                                transition: 'all 0.15s'
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadClientDoc(doc._id, doc.filename)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '7px 12px',
                                fontSize: '12px',
                                fontWeight: 600,
                                borderRadius: '8px',
                                border: '1px solid #d1fae5',
                                background: '#ecfdf5',
                                color: '#047857',
                                cursor: 'pointer',
                                transition: 'all 0.15s'
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                              Download
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Footer Actions */}
                  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap', paddingTop: '14px', borderTop: '1px solid #f1f5f9' }}>
                    {uploadSuccessResult.docs?.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleViewClientDoc(uploadSuccessResult.docs[0])}
                        style={{
                          border: 'none',
                          background: 'linear-gradient(135deg, #1d4ed8 0%, #3b82f6 100%)',
                          color: '#fff',
                          borderRadius: '8px',
                          padding: '9px 18px',
                          fontWeight: 600,
                          fontSize: '13px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 6px rgba(37,99,235,0.25)'
                        }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                        {uploadSuccessResult.docs.length === 1 ? 'Preview Document' : 'Preview First Document'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setUploadSuccessResult(null);
                        clearClientStagedFiles();
                      }}
                      style={{
                        border: '1px solid #cbd5e1',
                        background: '#fff',
                        color: '#334155',
                        borderRadius: '8px',
                        padding: '9px 16px',
                        fontWeight: 600,
                        fontSize: '13px',
                        cursor: 'pointer'
                      }}
                    >
                      + Upload More
                    </button>

                    <button
                      type="button"
                      onClick={handleCloseClientUploadModal}
                      style={{
                        border: 'none',
                        background: 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)',
                        color: '#fff',
                        borderRadius: '8px',
                        padding: '9px 20px',
                        fontWeight: 600,
                        fontSize: '13px',
                        cursor: 'pointer'
                      }}
                    >
                      Done / View in List
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleUploadForClient}>
                {/* Select Client */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '13px', color: '#334155' }}>
                    Select Client <span style={{ color: 'red' }}>*</span>
                  </label>
                  <div className="custom-upload-client-dropdown" style={{ position: 'relative' }}>
                    <button
                      type="button"
                      onClick={() => setShowUploadClientDropdown(!showUploadClientDropdown)}
                      style={{
                        width: '100%',
                        padding: '10px 14px',
                        border: showUploadClientDropdown ? '1px solid #3b82f6' : '1px solid #e2e8f0',
                        borderRadius: '8px',
                        background: '#fff',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        cursor: 'pointer',
                        fontSize: '14px',
                        color: clientUploadFormData.clientId ? '#0f172a' : '#9ca3af'
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: '8px' }}>
                        {clientUploadFormData.clientId ? (() => {
                          const cl = clients.find(c => c._id === clientUploadFormData.clientId);
                          return cl ? `${cl.name || 'Unnamed'} ${cl.company ? `(${cl.company})` : ''}` : 'Choose a client...';
                        })() : 'Choose a client...'}
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: showUploadClientDropdown ? 'rotate(180deg)' : 'none', flexShrink: 0 }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {showUploadClientDropdown && (
                      <div style={{
                        position: 'absolute',
                        top: 'calc(100% + 8px)',
                        left: 0,
                        width: '100%',
                        background: '#ffffff',
                        borderRadius: '12px',
                        boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
                        zIndex: 300,
                        padding: '8px',
                        border: '1px solid #f1f5f9'
                      }}>
                        <input
                          type="text"
                          placeholder="Search client by name or company..."
                          value={uploadClientSearchText}
                          onChange={(e) => setUploadClientSearchText(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '8px 12px',
                            border: '1px solid #e2e8f0',
                            borderRadius: '8px',
                            fontSize: '13px',
                            background: '#f8fafc',
                            outline: 'none',
                            marginBottom: '8px'
                          }}
                        />
                        <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                          {clients
                            .filter(c => `${c.name || ''} ${c.company || ''}`.toLowerCase().includes(uploadClientSearchText.toLowerCase()))
                            .map(cl => (
                              <div
                                key={cl._id}
                                onClick={() => {
                                  setClientUploadFormData({ ...clientUploadFormData, clientId: cl._id });
                                  setShowUploadClientDropdown(false);
                                  setUploadClientSearchText('');
                                }}
                                onMouseEnter={(e) => {
                                  if (clientUploadFormData.clientId !== cl._id) e.currentTarget.style.background = '#f1f5f9';
                                }}
                                onMouseLeave={(e) => {
                                  if (clientUploadFormData.clientId !== cl._id) e.currentTarget.style.background = 'transparent';
                                }}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: '8px',
                                  fontSize: '14px',
                                  fontWeight: clientUploadFormData.clientId === cl._id ? '600' : '400',
                                  cursor: 'pointer',
                                  color: clientUploadFormData.clientId === cl._id ? '#047857' : '#334155',
                                  background: clientUploadFormData.clientId === cl._id ? '#ecfdf5' : 'transparent',
                                  marginBottom: '2px',
                                  transition: 'background 0.15s'
                                }}
                              >
                                {cl.name || 'Unnamed'} {cl.company ? `(${cl.company})` : ''}
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                    <input type="hidden" value={clientUploadFormData.clientId} required />
                  </div>
                </div>

                {/* Document Category */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '13px', color: '#334155' }}>
                    Document Category <span style={{ color: 'red' }}>*</span>
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }}>
                    {[
                      { cat: 'Aadhar Card' },
                      { cat: 'PAN Card' },
                      { cat: 'Agreement' },
                      { cat: 'Receipts' }
                    ].map(({ cat }) => (
                      <button
                        type="button"
                        key={cat}
                        onClick={() => handleCategorySelectForUpload(cat)}
                        style={{
                          padding: '10px 14px',
                          borderRadius: '8px',
                          border: clientUploadFormData.category === cat ? '2px solid #3b82f6' : '1px solid #e2e8f0',
                          background: clientUploadFormData.category === cat ? '#eff6ff' : '#fff',
                          color: clientUploadFormData.category === cat ? '#1d4ed8' : '#475569',
                          fontWeight: clientUploadFormData.category === cat ? '600' : '500',
                          fontSize: '13px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          cursor: 'pointer',
                          transition: 'all 0.15s'
                        }}
                      >
                        {getCategoryIconSvg(cat)} {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Description */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '13px', color: '#334155' }}>
                    Description (Optional)
                  </label>
                  <textarea
                    className="form-control"
                    value={clientUploadFormData.description}
                    onChange={(e) => setClientUploadFormData({ ...clientUploadFormData, description: e.target.value })}
                    placeholder="Enter details or notes about these documents..."
                    rows="2"
                    style={{ borderRadius: '8px', padding: '9px 12px' }}
                  />
                </div>

                {/* Hidden File Input supporting multiple files */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.zip"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleClientFilesSelect(e.target.files);
                    e.target.value = '';
                  }}
                />

                {/* Drag and Drop Zone */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', marginBottom: '6px', fontWeight: '600', fontSize: '13px', color: '#334155' }}>
                    Choose Document(s) <span style={{ color: 'red' }}>*</span>
                  </label>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragOverClientUpload(true);
                    }}
                    onDragLeave={() => setIsDragOverClientUpload(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragOverClientUpload(false);
                      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                        handleClientFilesSelect(e.dataTransfer.files);
                      }
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      border: isDragOverClientUpload ? '2px dashed #3b82f6' : '2px dashed #cbd5e1',
                      background: isDragOverClientUpload ? '#eff6ff' : '#f8fafc',
                      borderRadius: '12px',
                      padding: '22px 16px',
                      textAlign: 'center',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    <div style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '10px',
                      background: '#e0f2fe',
                      color: '#0284c7',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 10px'
                    }}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: '14px', color: '#1e293b' }}>
                      Click to select or drag & drop files here
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                      Upload multiple files: PDF, JPG, PNG, WEBP, DOCX, XLSX, ZIP (Max 5MB each)
                    </div>
                  </div>
                </div>

                {/* Staged Files List (with Pre-Upload Preview & Removal) */}
                {clientStagedFiles.length > 0 && (
                  <div style={{ marginBottom: '20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>
                        Files to Upload ({clientStagedFiles.length})
                      </span>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#2563eb',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          + Add More Files
                        </button>
                        <span style={{ color: '#cbd5e1' }}>•</span>
                        <button
                          type="button"
                          onClick={clearClientStagedFiles}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#ef4444',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          Clear All
                        </button>
                      </div>
                    </div>

                    <div style={{
                      maxHeight: '230px',
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      padding: '2px'
                    }}>
                      {clientStagedFiles.map((item) => (
                        <div
                          key={item.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '10px 12px',
                            borderRadius: '10px',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0'
                          }}
                        >
                          {/* Thumbnail / Icon */}
                          <div style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            background: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            border: '1px solid #e2e8f0'
                          }}>
                            {item.isImg && item.previewUrl ? (
                              <img
                                src={item.previewUrl}
                                alt={item.name}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            ) : (
                              getFileIconSvg(item.name, item.type)
                            )}
                          </div>

                          {/* Details & inputs */}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                              <span style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.name}
                              </span>
                              <span style={{ fontSize: '11px', color: '#94a3b8', flexShrink: 0 }}>
                                {formatFileSize(item.size)}
                              </span>
                            </div>

                            <div style={{ display: 'flex', gap: '8px', marginTop: '6px', alignItems: 'center' }}>
                              {/* Category selector per file */}
                              <select
                                value={item.category}
                                onChange={(e) => handleUpdateClientStagedFile(item.id, 'category', e.target.value)}
                                style={{
                                  fontSize: '11.5px',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  background: '#ffffff',
                                  color: '#334155',
                                  fontWeight: 500,
                                  cursor: 'pointer'
                                }}
                              >
                                <option value="Aadhar Card">Aadhar Card</option>
                                <option value="PAN Card">PAN Card</option>
                                <option value="Agreement">Agreement</option>
                                <option value="Receipts">Receipts</option>
                                <option value="Other">Other</option>
                              </select>

                              {/* Title input per file */}
                              <input
                                type="text"
                                value={item.title}
                                onChange={(e) => handleUpdateClientStagedFile(item.id, 'title', e.target.value)}
                                placeholder="Document title"
                                style={{
                                  flex: 1,
                                  fontSize: '12px',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #e2e8f0',
                                  background: '#ffffff',
                                  color: '#334155',
                                  outline: 'none'
                                }}
                              />
                            </div>
                          </div>

                          {/* Actions: pre-upload preview & delete */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                            {item.previewUrl && (
                              <button
                                type="button"
                                onClick={() => setStagedPreviewFile(item)}
                                title="Preview File"
                                style={{
                                  width: '32px',
                                  height: '32px',
                                  borderRadius: '6px',
                                  border: '1px solid #dbeafe',
                                  background: '#eff6ff',
                                  color: '#2563eb',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer'
                                }}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveClientStagedFile(item.id)}
                              title="Remove File"
                              style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '6px',
                                border: '1px solid #fee2e2',
                                background: '#fef2f2',
                                color: '#dc2626',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer'
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Modal Buttons */}
                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', paddingTop: '10px', borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={handleCloseClientUploadModal}
                    disabled={uploadingClientDoc}
                    style={{
                      border: '1px solid #e2e8f0',
                      background: '#fff',
                      color: '#475569',
                      borderRadius: '8px',
                      padding: '9px 16px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploadingClientDoc || clientStagedFiles.length === 0 || !clientUploadFormData.clientId}
                    style={{
                      border: 'none',
                      background: (clientStagedFiles.length === 0 || !clientUploadFormData.clientId)
                        ? '#94a3b8'
                        : 'linear-gradient(135deg, #3b775e 0%, #56a07a 100%)',
                      color: '#fff',
                      borderRadius: '8px',
                      padding: '9px 20px',
                      fontWeight: 600,
                      cursor: (clientStagedFiles.length === 0 || !clientUploadFormData.clientId) ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    {uploadingClientDoc ? (
                      <>Uploading {clientStagedFiles.length} file{clientStagedFiles.length > 1 ? 's' : ''}...</>
                    ) : clientStagedFiles.length > 1 ? (
                      <>Upload {clientStagedFiles.length} Documents</>
                    ) : (
                      'Upload Document'
                    )}
                  </button>
                </div>
              </form>
              )}
            </div>
          </div>
        )}

        {/* ── Staged File Preview Lightbox Modal (Pre-Upload Preview) ── */}
        {stagedPreviewFile && createPortal(
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(15, 23, 42, 0.8)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1200,
              padding: '20px'
            }}
            onClick={(e) => {
              e.stopPropagation();
              setStagedPreviewFile(null);
            }}
          >
            <div
              style={{
                background: '#fff',
                borderRadius: '16px',
                maxWidth: '850px',
                width: '95%',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{
                padding: '16px 20px',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: '#f8fafc'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {getFileIconSvg(stagedPreviewFile.name, stagedPreviewFile.type)}
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '15px', color: '#0f172a' }}>
                      Preview: {stagedPreviewFile.name}
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>
                      {stagedPreviewFile.category} • {formatFileSize(stagedPreviewFile.size)} • Pre-upload inspection
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStagedPreviewFile(null);
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    fontSize: '24px',
                    cursor: 'pointer',
                    color: '#64748b',
                    lineHeight: 1
                  }}
                >
                  ×
                </button>
              </div>

              <div style={{
                flex: 1,
                overflow: 'auto',
                padding: '20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '380px',
                background: '#f1f5f9'
              }}>
                {stagedPreviewFile.isImg ? (
                  <img
                    src={stagedPreviewFile.previewUrl}
                    alt={stagedPreviewFile.name}
                    style={{ maxWidth: '100%', maxHeight: '68vh', objectFit: 'contain', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                  />
                ) : stagedPreviewFile.isPdf ? (
                  <iframe
                    src={stagedPreviewFile.previewUrl}
                    title={stagedPreviewFile.name}
                    style={{ width: '100%', height: '68vh', border: 'none', borderRadius: '8px' }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
                    {getFileIconSvg(stagedPreviewFile.name, stagedPreviewFile.type)}
                    <p style={{ marginTop: '12px', fontSize: '14px', fontWeight: 600, color: '#1e293b' }}>
                      {stagedPreviewFile.name}
                    </p>
                    <p style={{ fontSize: '12.5px', color: '#64748b' }}>
                      Direct in-browser preview is not supported for this format. The file is valid and ready to be uploaded.
                    </p>
                  </div>
                )}
              </div>

              <div style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', background: '#fff' }}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStagedPreviewFile(null);
                  }}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                    background: '#f8fafc',
                    color: '#475569',
                    fontWeight: 600,
                    fontSize: '13px',
                    cursor: 'pointer'
                  }}
                >
                  Close Preview
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    </div>
  );
}

export default Documents;
