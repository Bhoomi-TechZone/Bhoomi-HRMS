import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Building2, Plus, RefreshCw, Search, Edit2, Trash2, Eye, X,
  MapPin, Phone, Calendar, CheckCircle2, AlertCircle, Copy
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import './BranchManagement.css';

const COUNTRIES_STATES_DATA = {
  India: [
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa',
    'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka',
    'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
    'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
    'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Chandigarh'
  ],
  'United States': [
    'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut',
    'Delaware', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa',
    'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan',
    'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire',
    'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio',
    'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota',
    'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia',
    'Wisconsin', 'Wyoming'
  ],
  'United Kingdom': [
    'England', 'Scotland', 'Wales', 'Northern Ireland', 'Greater London',
    'West Midlands', 'Greater Manchester', 'West Yorkshire'
  ],
  Canada: [
    'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
    'Nova Scotia', 'Ontario', 'Prince Edward Island', 'Quebec', 'Saskatchewan',
    'Northwest Territories', 'Nunavut', 'Yukon'
  ],
  Australia: [
    'Australian Capital Territory', 'New South Wales', 'Northern Territory', 'Queensland',
    'South Australia', 'Tasmania', 'Victoria', 'Western Australia'
  ],
  'United Arab Emirates': [
    'Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah'
  ],
  Singapore: ['Central', 'East', 'North', 'North-East', 'West'],
  Germany: [
    'Baden-Württemberg', 'Bavaria', 'Berlin', 'Brandenburg', 'Bremen', 'Hamburg',
    'Hesse', 'Lower Saxony', 'Mecklenburg-Vorpommern', 'North Rhine-Westphalia',
    'Rhineland-Palatinate', 'Saarland', 'Saxony', 'Saxony-Anhalt', 'Schleswig-Holstein', 'Thuringia'
  ],
  Other: []
};

const COMMON_CITIES = [
  'Noida', 'New Delhi', 'Delhi', 'Gurugram', 'Ghaziabad', 'Faridabad', 'Greater Noida',
  'Mumbai', 'Pune', 'Bengaluru', 'Hyderabad', 'Chennai', 'Kolkata', 'Ahmedabad',
  'Jaipur', 'Lucknow', 'Chandigarh', 'Indore', 'Bhopal', 'Surat', 'Kochi'
];

const EMPTY_FORM = {
  branchName: '',
  branchCode: '',
  gstNumber: '',
  panNumber: '',
  country: 'India',
  state: '',
  city: '',
  phone: '',
  alternatePhone: '',
  companyAddress: '',
  pincode: '',
  dateOfEstablishment: '',
  regenerateCode: false,
};

function formatDateInputValue(rawDate) {
  if (!rawDate) return '';
  const str = String(rawDate);
  const ymd = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (ymd) return ymd[1];
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function formatDisplayDate(rawDate) {
  if (!rawDate) return '—';
  const ymd = String(rawDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dateObj = ymd
    ? new Date(Date.UTC(parseInt(ymd[1], 10), parseInt(ymd[2], 10) - 1, parseInt(ymd[3], 10)))
    : new Date(rawDate);
  if (Number.isNaN(dateObj.getTime())) return '—';
  return dateObj.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function buildLocalBranchCodePreview(city, dateOfEstablishment, existingBranches = [], excludeId = null) {
  const letters = String(city || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (letters.length < 3 || !dateOfEstablishment) return '';
  const ymd = String(dateOfEstablishment).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!ymd) return '';
  const prefix = `${letters.slice(0, 3)}${ymd[3]}${ymd[2]}${ymd[1]}`;

  let maxSerial = 0;
  for (const b of existingBranches) {
    if (excludeId && b._id === excludeId) continue;
    const code = String(b.branchCode || '').toUpperCase();
    if (code.startsWith(prefix)) {
      const num = parseInt(code.slice(prefix.length), 10);
      if (!Number.isNaN(num) && num > maxSerial) {
        maxSerial = num;
      }
    }
  }
  return `${prefix}${String(maxSerial + 1).padStart(3, '0')}`;
}

function getTodayYMD() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function validateBranchField(name, rawValue, allValues) {
  const value = String(rawValue ?? '').trim();
  const country = String(allValues?.country || 'India').trim();
  const isIndia = country.toLowerCase() === 'india';

  switch (name) {
    case 'branchName': {
      if (!value) return 'Branch name is required.';
      if (value.length < 2) return 'Branch name must be at least 2 characters.';
      if (value.length > 120) return 'Branch name cannot exceed 120 characters.';
      return '';
    }
    case 'dateOfEstablishment': {
      if (!value) return 'Date of establishment is required.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Please select a valid date.';
      if (value > getTodayYMD()) return 'Date of establishment cannot be in the future.';
      return '';
    }
    case 'city': {
      if (!value) return 'City is required.';
      if (!/^[a-zA-Z\s.'-]+$/.test(value)) return 'City name may only contain letters, spaces, dots, or hyphens.';
      const letters = value.replace(/[^a-zA-Z]/g, '');
      if (letters.length < 3) return 'City name must contain at least 3 letters.';
      return '';
    }
    case 'state': {
      if (!value) return 'Please select or enter a state.';
      return '';
    }
    case 'country': {
      if (!value) return 'Please select a country.';
      return '';
    }
    case 'gstNumber': {
      if (!value) return '';
      const gst = value.toUpperCase();
      if (isIndia) {
        if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gst)) {
          return 'Enter a valid 15-character GSTIN (e.g., 09AABCU9603R1ZM).';
        }
      } else if (!/^[A-Z0-9-]{6,20}$/.test(gst)) {
        return 'Enter a valid GST / Tax registration number.';
      }
      return '';
    }
    case 'panNumber': {
      if (!value) return '';
      const pan = value.toUpperCase();
      if (isIndia) {
        if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan)) {
          return 'Enter a valid 10-character PAN (e.g., AABCU9603R).';
        }
      } else if (!/^[A-Z0-9-]{5,20}$/.test(pan)) {
        return 'Enter a valid tax / PAN identifier.';
      }
      return '';
    }
    case 'phone': {
      if (!value) return 'Phone number is required.';
      if (!/^[+\d\s()-]+$/.test(value)) return 'Phone number may only contain digits, +, spaces, parentheses, or hyphens.';
      const digits = value.replace(/\D/g, '');
      if (isIndia) {
        const validIndian =
          digits.length === 10 ||
          (digits.length === 11 && digits.startsWith('0')) ||
          (digits.length === 12 && digits.startsWith('91'));
        if (!validIndian) return 'Enter a valid 10-digit Indian phone number (or with +91 / 0 prefix).';
      } else if (digits.length < 7 || digits.length > 15) {
        return 'Enter a valid phone number (7 to 15 digits).';
      }
      return '';
    }
    case 'alternatePhone': {
      if (!value) return '';
      if (!/^[+\d\s()-]+$/.test(value)) return 'Alternate phone may only contain digits, +, spaces, parentheses, or hyphens.';
      const digits = value.replace(/\D/g, '');
      if (isIndia) {
        const validIndian =
          digits.length === 10 ||
          (digits.length === 11 && digits.startsWith('0')) ||
          (digits.length === 12 && digits.startsWith('91'));
        if (!validIndian) return 'Enter a valid 10-digit alternate phone number.';
      } else if (digits.length < 7 || digits.length > 15) {
        return 'Enter a valid alternate phone number (7 to 15 digits).';
      }
      const primaryDigits = String(allValues?.phone || '').replace(/\D/g, '');
      if (primaryDigits && digits === primaryDigits) {
        return 'Alternate phone must be different from primary phone.';
      }
      return '';
    }
    case 'pincode': {
      if (!value) return 'Pincode is required.';
      if (isIndia) {
        if (!/^[1-9][0-9]{5}$/.test(value)) return 'Enter a valid 6-digit Indian pincode.';
      } else if (!/^[A-Za-z0-9\s-]{3,10}$/.test(value)) {
        return 'Enter a valid postal / ZIP code (3–10 characters).';
      }
      return '';
    }
    case 'companyAddress': {
      if (!value) return 'Company address is required.';
      if (value.length < 10) return 'Please enter a complete company address (minimum 10 characters).';
      if (value.length > 500) return 'Company address cannot exceed 500 characters.';
      return '';
    }
    default:
      return '';
  }
}

const VALIDATED_FIELD_NAMES = [
  'branchName',
  'dateOfEstablishment',
  'city',
  'state',
  'country',
  'gstNumber',
  'panNumber',
  'phone',
  'alternatePhone',
  'pincode',
  'companyAddress'
];

function validateAllBranchFields(values) {
  const errors = {};
  for (const field of VALIDATED_FIELD_NAMES) {
    const err = validateBranchField(field, values[field], values);
    if (err) errors[field] = err;
  }
  return errors;
}

export default function BranchManagement({ embedded = false }) {
  const { user } = useAuth();
  const roleName = String(user?.role?.name || user?.role || '').toLowerCase().trim();
  const isAdmin = roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || Boolean(user?.isAdmin);

  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [alertMsg, setAlertMsg] = useState({ text: '', type: '' });

  const [showFormModal, setShowFormModal] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const [viewingBranch, setViewingBranch] = useState(null);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [previewCode, setPreviewCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [copiedId, setCopiedId] = useState(null);

  const fetchBranches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/branches');
      setBranches(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Error fetching branches:', err);
      setAlertMsg({ text: err?.response?.data?.message || 'Failed to load branches.', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      fetchBranches();
    }
  }, [isAdmin, fetchBranches]);

  // Update auto-generated branch code preview whenever city or establishment date changes
  useEffect(() => {
    if (!showFormModal) return undefined;

    const shouldCompute = !editingBranch || formData.regenerateCode;
    if (!shouldCompute) {
      setPreviewCode(editingBranch?.branchCode || '');
      return undefined;
    }

    const instantCode = buildLocalBranchCodePreview(
      formData.city,
      formData.dateOfEstablishment,
      branches,
      editingBranch?._id
    );
    setPreviewCode(instantCode);

    if (!instantCode) return undefined;

    const timer = setTimeout(async () => {
      try {
        const res = await api.get('/branches/preview-code', {
          params: {
            city: formData.city,
            dateOfEstablishment: formData.dateOfEstablishment,
            ...(editingBranch?._id ? { excludeId: editingBranch._id } : {}),
          }
        });
        if (res.data?.branchCode) {
          setPreviewCode(res.data.branchCode);
        }
      } catch (_) {
        // Keep local instant preview if network preview fails
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [showFormModal, editingBranch, formData.city, formData.dateOfEstablishment, formData.regenerateCode, branches]);

  const filteredBranches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) =>
      [
        b.branchName,
        b.branchCode,
        b.city,
        b.state,
        b.country,
        b.gstNumber,
        b.panNumber,
        b.phone,
        b.pincode,
        b.companyAddress
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q))
    );
  }, [branches, searchTerm]);

  if (!isAdmin) {
    return (
      <div className={embedded ? '' : 'branch-page-standalone'}>
        <div style={{ padding: '40px', textAlign: 'center', background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
          <h2 style={{ margin: '0 0 8px', color: '#0f172a' }}>Access Denied</h2>
          <p style={{ margin: 0, color: '#64748b' }}>Only Administrators can access Branch Management.</p>
        </div>
      </div>
    );
  }

  const openCreateModal = () => {
    setEditingBranch(null);
    setFormData({ ...EMPTY_FORM });
    setPreviewCode('');
    setFormError('');
    setFieldErrors({});
    setShowFormModal(true);
  };

  const openEditModal = (branch) => {
    setEditingBranch(branch);
    setFormData({
      branchName: branch.branchName || '',
      branchCode: branch.branchCode || '',
      gstNumber: branch.gstNumber || '',
      panNumber: branch.panNumber || '',
      country: branch.country || 'India',
      state: branch.state || '',
      city: branch.city || '',
      phone: branch.phone || '',
      alternatePhone: branch.alternatePhone || '',
      companyAddress: branch.companyAddress || '',
      pincode: branch.pincode || '',
      dateOfEstablishment: formatDateInputValue(branch.dateOfEstablishment),
      regenerateCode: false,
    });
    setPreviewCode(branch.branchCode || '');
    setFormError('');
    setFieldErrors({});
    setShowFormModal(true);
  };

  const handleFieldChange = (e) => {
    const { name, value, type, checked } = e.target;
    if (type === 'checkbox') {
      setFormData((prev) => ({ ...prev, [name]: checked }));
      return;
    }

    let nextValue = value;
    if (name === 'gstNumber' || name === 'panNumber') {
      nextValue = value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    } else if (name === 'phone' || name === 'alternatePhone') {
      nextValue = value.replace(/[^+\d\s()-]/g, '');
    } else if (name === 'pincode' && formData.country === 'India') {
      nextValue = value.replace(/\D/g, '').slice(0, 6);
    }

    setFormData((prev) => {
      const updated = name === 'country'
        ? { ...prev, country: nextValue, state: '' }
        : { ...prev, [name]: nextValue };

      setFieldErrors((prevErrs) => {
        if (!prevErrs[name] && name !== 'country' && name !== 'phone') return prevErrs;
        const copy = { ...prevErrs };
        delete copy[name];
        if (name === 'country') {
          delete copy.state;
          if (updated.gstNumber) {
            const gstErr = validateBranchField('gstNumber', updated.gstNumber, updated);
            if (gstErr) copy.gstNumber = gstErr;
            else delete copy.gstNumber;
          }
          if (updated.panNumber) {
            const panErr = validateBranchField('panNumber', updated.panNumber, updated);
            if (panErr) copy.panNumber = panErr;
            else delete copy.panNumber;
          }
          if (updated.pincode) {
            const pinErr = validateBranchField('pincode', updated.pincode, updated);
            if (pinErr) copy.pincode = pinErr;
            else delete copy.pincode;
          }
          if (updated.phone) {
            const phoneErr = validateBranchField('phone', updated.phone, updated);
            if (phoneErr) copy.phone = phoneErr;
            else delete copy.phone;
          }
        }
        if (name === 'phone' && updated.alternatePhone && copy.alternatePhone) {
          const altErr = validateBranchField('alternatePhone', updated.alternatePhone, updated);
          if (altErr) copy.alternatePhone = altErr;
          else delete copy.alternatePhone;
        }
        return copy;
      });
      return updated;
    });
  };

  const handleFieldBlur = (e) => {
    const { name, value } = e.target;
    if (!VALIDATED_FIELD_NAMES.includes(name)) return;
    const err = validateBranchField(name, value, formData);
    setFieldErrors((prev) => {
      const copy = { ...prev };
      if (err) copy[name] = err;
      else delete copy[name];
      return copy;
    });
  };

  const handleSaveBranch = async (e) => {
    e.preventDefault();
    setFormError('');

    const errors = validateAllBranchFields(formData);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Please review and fix the highlighted fields below.');
      return;
    }
    setFieldErrors({});

    const payload = {
      branchName: formData.branchName.trim(),
      gstNumber: formData.gstNumber.trim().toUpperCase(),
      panNumber: formData.panNumber.trim().toUpperCase(),
      country: formData.country.trim(),
      state: formData.state.trim(),
      city: formData.city.trim(),
      phone: formData.phone.trim(),
      alternatePhone: formData.alternatePhone.trim(),
      companyAddress: formData.companyAddress.trim(),
      pincode: formData.pincode.trim(),
      dateOfEstablishment: formData.dateOfEstablishment,
      ...(editingBranch ? { regenerateCode: formData.regenerateCode } : {}),
    };

    try {
      setSubmitting(true);
      if (editingBranch) {
        await api.put(`/branches/${editingBranch._id}`, payload);
        setAlertMsg({ text: `Branch "${payload.branchName}" updated successfully.`, type: 'success' });
      } else {
        const res = await api.post('/branches', payload);
        const createdCode = res.data?.branchCode || previewCode;
        setAlertMsg({
          text: `Branch "${payload.branchName}" created successfully (Code: ${createdCode}).`,
          type: 'success'
        });
      }
      setShowFormModal(false);
      await fetchBranches();
      try {
        window.dispatchEvent(new CustomEvent('branches:updated'));
        localStorage.setItem('branchesUpdatedAt', String(Date.now()));
      } catch (_) {}
    } catch (err) {
      console.error('Error saving branch:', err);
      setFormError(err?.response?.data?.message || 'Failed to save branch. Please check your inputs.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBranch = async (branch) => {
    if (!window.confirm(`Delete branch "${branch.branchName}" (${branch.branchCode})? This cannot be undone.`)) {
      return;
    }
    try {
      await api.delete(`/branches/${branch._id}`);
      setAlertMsg({ text: `Branch "${branch.branchName}" deleted.`, type: 'success' });
      await fetchBranches();
      try {
        window.dispatchEvent(new CustomEvent('branches:updated'));
        localStorage.setItem('branchesUpdatedAt', String(Date.now()));
      } catch (_) {}
    } catch (err) {
      console.error('Error deleting branch:', err);
      setAlertMsg({ text: err?.response?.data?.message || 'Failed to delete branch.', type: 'error' });
    }
  };

  const handleCopyCode = (branch) => {
    if (!branch?.branchCode) return;
    navigator.clipboard?.writeText(branch.branchCode);
    setCopiedId(branch._id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const availableStates = COUNTRIES_STATES_DATA[formData.country] || [];

  return (
    <div className={embedded ? '' : 'branch-page-standalone'}>
      <div className="branch-container">
        {/* Header */}
        <div className="branch-header">
          <div className="branch-header-title">
            <h2>
              <Building2 size={22} color="#16a34a" />
              <span>Branch Management</span>
              <span className="branch-count-pill">{branches.length} {branches.length === 1 ? 'Branch' : 'Branches'}</span>
            </h2>
            <p>Manage company branch offices, locations, contact details, and tax registrations.</p>
          </div>

          <div className="branch-header-actions">
            <button type="button" className="branch-btn-secondary" onClick={fetchBranches} disabled={loading}>
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
            <button type="button" className="branch-btn-primary" onClick={openCreateModal}>
              <Plus size={16} />
              <span>Create Branch</span>
            </button>
          </div>
        </div>

        {/* Alert */}
        {alertMsg.text && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '11px 16px',
              borderRadius: '10px',
              background: alertMsg.type === 'error' ? '#fef2f2' : '#f0fdf4',
              color: alertMsg.type === 'error' ? '#dc2626' : '#15803d',
              border: `1px solid ${alertMsg.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
              fontSize: '13px',
              fontWeight: 600,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {alertMsg.type === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
              <span>{alertMsg.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setAlertMsg({ text: '', type: '' })}
              style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', display: 'flex' }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Search & Info Toolbar */}
        <div className="branch-toolbar">
          <div className="branch-search-wrap">
            <Search size={15} className="branch-search-icon" />
            <input
              type="text"
              className="branch-search-input"
              placeholder="Search by branch name, code, city, state, GST, PAN, phone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            Showing <strong>{filteredBranches.length}</strong> of <strong>{branches.length}</strong> branches
          </div>
        </div>

        {/* Branches Table */}
        <div className="branch-table-card">
          {loading ? (
            <div style={{ padding: '48px', textAlign: 'center', color: '#64748b', fontSize: '13.5px' }}>
              Loading branches...
            </div>
          ) : filteredBranches.length === 0 ? (
            <div style={{ padding: '52px 24px', textAlign: 'center' }}>
              <Building2 size={34} color="#94a3b8" style={{ marginBottom: '10px' }} />
              <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
                {searchTerm ? 'No branches match your search' : 'No branches created yet'}
              </div>
              <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '16px' }}>
                {searchTerm
                  ? 'Try clearing or adjusting your search query.'
                  : 'Create your first company branch — the Branch Code will be generated automatically from the City and Date of Establishment.'}
              </div>
              {!searchTerm && (
                <button type="button" className="branch-btn-primary" onClick={openCreateModal}>
                  <Plus size={15} />
                  <span>Create First Branch</span>
                </button>
              )}
            </div>
          ) : (
            <div className="branch-table-wrap">
              <table className="branch-table">
                <thead>
                  <tr>
                    <th>Branch Code</th>
                    <th>Branch Name</th>
                    <th>City &amp; State</th>
                    <th>GST &amp; PAN</th>
                    <th>Contact</th>
                    <th>Established</th>
                    <th>Address &amp; Pincode</th>
                    <th style={{ textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBranches.map((b) => (
                    <tr key={b._id}>
                      <td>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span className="branch-code-pill">{b.branchCode}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyCode(b)}
                            title={copiedId === b._id ? 'Copied!' : 'Copy branch code'}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: copiedId === b._id ? '#16a34a' : '#94a3b8',
                              cursor: 'pointer',
                              padding: '3px',
                              display: 'inline-flex'
                            }}
                          >
                            {copiedId === b._id ? <CheckCircle2 size={13} /> : <Copy size={13} />}
                          </button>
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0f172a' }}>{b.branchName}</div>
                        <div style={{ fontSize: '11.5px', color: '#64748b' }}>{b.country || 'India'}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: '#1e293b' }}>{b.city}</div>
                        <div style={{ fontSize: '11.5px', color: '#64748b' }}>{b.state}</div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {b.gstNumber ? (
                            <span className="branch-tax-chip">GST: {b.gstNumber}</span>
                          ) : (
                            <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>GST: —</span>
                          )}
                          {b.panNumber ? (
                            <span className="branch-tax-chip">PAN: {b.panNumber}</span>
                          ) : (
                            <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>PAN: —</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap' }}>{b.phone}</div>
                        {b.alternatePhone && (
                          <div style={{ fontSize: '11.5px', color: '#64748b', whiteSpace: 'nowrap' }}>
                            Alt: {b.alternatePhone}
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontWeight: 500, color: '#334155' }}>
                        {formatDisplayDate(b.dateOfEstablishment)}
                      </td>
                      <td style={{ maxWidth: '240px' }}>
                        <div
                          title={b.companyAddress}
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: '#334155'
                          }}
                        >
                          {b.companyAddress}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748b' }}>PIN: {b.pincode}</div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="branch-actions-group">
                          <button
                            type="button"
                            className="branch-icon-btn"
                            title="View Branch Details"
                            onClick={() => setViewingBranch(b)}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            className="branch-icon-btn"
                            title="Edit Branch"
                            onClick={() => openEditModal(b)}
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            className="branch-icon-btn danger"
                            title="Delete Branch"
                            onClick={() => handleDeleteBranch(b)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Branch Modal */}
      {showFormModal && (
        <div
          className="branch-modal-overlay"
          onClick={(e) => { if (e.target === e.currentTarget) setShowFormModal(false); }}
        >
          <div className="branch-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="branch-modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '9px',
                  background: '#ecfdf5',
                  color: '#16a34a',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Building2 size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0f172a' }}>
                    {editingBranch ? 'Edit Branch' : 'Create New Branch'}
                  </h3>
                  <div style={{ fontSize: '12px', color: '#64748b' }}>
                    Enter branch details and location information
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="branch-icon-btn"
                onClick={() => setShowFormModal(false)}
                title="Close"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveBranch} noValidate style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              <div className="branch-modal-body">
                {formError && (
                  <div style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    background: '#fef2f2',
                    color: '#dc2626',
                    border: '1px solid #fecaca',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    marginBottom: '14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <AlertCircle size={16} />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="branch-form-grid">
                  <div className="branch-form-group span-2">
                    <label className="branch-form-label">
                      Branch Name <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="text"
                      name="branchName"
                      maxLength={120}
                      className={`branch-form-input${fieldErrors.branchName ? ' invalid' : ''}`}
                      placeholder="Enter branch name"
                      value={formData.branchName}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.branchName && <span className="branch-field-error">{fieldErrors.branchName}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      Branch Code
                    </label>
                    <input
                      type="text"
                      name="branchCode"
                      className="branch-form-input readonly-code"
                      value={previewCode || ''}
                      placeholder="Auto-generated"
                      readOnly
                    />
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      Date of Establishment <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="date"
                      name="dateOfEstablishment"
                      max={getTodayYMD()}
                      className={`branch-form-input${fieldErrors.dateOfEstablishment ? ' invalid' : ''}`}
                      value={formData.dateOfEstablishment}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.dateOfEstablishment && <span className="branch-field-error">{fieldErrors.dateOfEstablishment}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      City <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="text"
                      name="city"
                      list="branch-common-cities"
                      className={`branch-form-input${fieldErrors.city ? ' invalid' : ''}`}
                      placeholder="Enter city name"
                      value={formData.city}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    <datalist id="branch-common-cities">
                      {COMMON_CITIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                    {fieldErrors.city && <span className="branch-field-error">{fieldErrors.city}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      State <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    {availableStates.length > 0 ? (
                      <select
                        name="state"
                        className={`branch-form-input${fieldErrors.state ? ' invalid' : ''}`}
                        value={formData.state}
                        onChange={handleFieldChange}
                        onBlur={handleFieldBlur}
                      >
                        <option value="">Select state</option>
                        {availableStates.map((st) => (
                          <option key={st} value={st}>{st}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        name="state"
                        className={`branch-form-input${fieldErrors.state ? ' invalid' : ''}`}
                        placeholder="Enter state or province"
                        value={formData.state}
                        onChange={handleFieldChange}
                        onBlur={handleFieldBlur}
                      />
                    )}
                    {fieldErrors.state && <span className="branch-field-error">{fieldErrors.state}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      Country <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <select
                      name="country"
                      className={`branch-form-input${fieldErrors.country ? ' invalid' : ''}`}
                      value={formData.country}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    >
                      {Object.keys(COUNTRIES_STATES_DATA).map((ct) => (
                        <option key={ct} value={ct}>{ct}</option>
                      ))}
                    </select>
                    {fieldErrors.country && <span className="branch-field-error">{fieldErrors.country}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">GST</label>
                    <input
                      type="text"
                      name="gstNumber"
                      maxLength={formData.country === 'India' ? 15 : 20}
                      className={`branch-form-input${fieldErrors.gstNumber ? ' invalid' : ''}`}
                      placeholder="Enter 15-character GSTIN"
                      value={formData.gstNumber}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.gstNumber && <span className="branch-field-error">{fieldErrors.gstNumber}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">PAN</label>
                    <input
                      type="text"
                      name="panNumber"
                      maxLength={formData.country === 'India' ? 10 : 20}
                      className={`branch-form-input${fieldErrors.panNumber ? ' invalid' : ''}`}
                      placeholder="Enter 10-character PAN"
                      value={formData.panNumber}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.panNumber && <span className="branch-field-error">{fieldErrors.panNumber}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      Phone <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="tel"
                      name="phone"
                      maxLength={18}
                      className={`branch-form-input${fieldErrors.phone ? ' invalid' : ''}`}
                      placeholder="Enter phone number"
                      value={formData.phone}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.phone && <span className="branch-field-error">{fieldErrors.phone}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">Alternate</label>
                    <input
                      type="tel"
                      name="alternatePhone"
                      maxLength={18}
                      className={`branch-form-input${fieldErrors.alternatePhone ? ' invalid' : ''}`}
                      placeholder="Enter alternate phone number"
                      value={formData.alternatePhone}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.alternatePhone && <span className="branch-field-error">{fieldErrors.alternatePhone}</span>}
                  </div>

                  <div className="branch-form-group">
                    <label className="branch-form-label">
                      Pincode <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="text"
                      name="pincode"
                      maxLength={formData.country === 'India' ? 6 : 10}
                      className={`branch-form-input${fieldErrors.pincode ? ' invalid' : ''}`}
                      placeholder="Enter pincode"
                      value={formData.pincode}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.pincode && <span className="branch-field-error">{fieldErrors.pincode}</span>}
                  </div>

                  <div className="branch-form-group span-3">
                    <label className="branch-form-label">
                      Company Address <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <textarea
                      name="companyAddress"
                      rows={3}
                      maxLength={500}
                      className={`branch-form-input${fieldErrors.companyAddress ? ' invalid' : ''}`}
                      placeholder="Enter complete company branch address"
                      value={formData.companyAddress}
                      onChange={handleFieldChange}
                      onBlur={handleFieldBlur}
                    />
                    {fieldErrors.companyAddress && <span className="branch-field-error">{fieldErrors.companyAddress}</span>}
                  </div>

                  {editingBranch && (
                    <div className="branch-form-group span-3">
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: '#475569', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          name="regenerateCode"
                          checked={formData.regenerateCode}
                          onChange={handleFieldChange}
                        />
                        <span>Regenerate Branch Code from updated City &amp; Date of Establishment</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="branch-modal-footer">
                <button
                  type="button"
                  className="branch-btn-secondary"
                  onClick={() => setShowFormModal(false)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button type="submit" className="branch-btn-primary" disabled={submitting}>
                  {submitting ? 'Saving...' : (editingBranch ? 'Update Branch' : 'Create Branch')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Branch Details Modal */}
      {viewingBranch && (
        <div
          className="branch-modal-overlay"
          onClick={(e) => { if (e.target === e.currentTarget) setViewingBranch(null); }}
        >
          <div className="branch-modal-card" style={{ maxWidth: '640px' }} onClick={(e) => e.stopPropagation()}>
            <div className="branch-modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span className="branch-code-pill">{viewingBranch.branchCode}</span>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0f172a' }}>
                  {viewingBranch.branchName}
                </h3>
              </div>
              <button type="button" className="branch-icon-btn" onClick={() => setViewingBranch(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="branch-modal-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px' }}>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Date of Establishment</div>
                <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Calendar size={14} color="#16a34a" />
                  <span>{formatDisplayDate(viewingBranch.dateOfEstablishment)}</span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Location</div>
                <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={14} color="#16a34a" />
                  <span>{[viewingBranch.city, viewingBranch.state, viewingBranch.country].filter(Boolean).join(', ')}</span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>GST Number</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '3px' }}>{viewingBranch.gstNumber || '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>PAN Number</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '3px' }}>{viewingBranch.panNumber || '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Phone</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Phone size={13} color="#16a34a" />
                  <span>{viewingBranch.phone || '—'}</span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Alternate Phone</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '3px' }}>{viewingBranch.alternatePhone || '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Pincode</div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', marginTop: '3px' }}>{viewingBranch.pincode || '—'}</div>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', textTransform: 'uppercase' }}>Company Address</div>
                <div style={{ fontSize: '13px', color: '#334155', marginTop: '4px', lineHeight: 1.5, background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  {viewingBranch.companyAddress || '—'}
                </div>
              </div>
            </div>
            <div className="branch-modal-footer">
              <button
                type="button"
                className="branch-btn-secondary"
                onClick={() => {
                  const target = viewingBranch;
                  setViewingBranch(null);
                  openEditModal(target);
                }}
              >
                <Edit2 size={14} />
                <span>Edit Branch</span>
              </button>
              <button type="button" className="branch-btn-primary" onClick={() => setViewingBranch(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
