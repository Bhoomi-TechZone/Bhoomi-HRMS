import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  MapPin, Navigation, Save, RefreshCw, Search, ExternalLink,
  CheckCircle2, AlertCircle, Building2, Loader2, Info
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';

const RADIUS_PRESETS = [40, 50, 100, 200, 500];

export default function BranchConfiguration() {
  const { refreshUser } = useAuth();
  const [branches, setBranches] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [locatingId, setLocatingId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [rowErrors, setRowErrors] = useState({});
  const [message, setMessage] = useState({ text: '', type: '' });
  const msgTimerRef = useRef(null);

  const showTimedMessage = useCallback((text, type = 'success') => {
    if (msgTimerRef.current) {
      clearTimeout(msgTimerRef.current);
      msgTimerRef.current = null;
    }
    setMessage({ text, type });
    if (text) {
      msgTimerRef.current = setTimeout(() => {
        setMessage({ text: '', type: '' });
        msgTimerRef.current = null;
      }, 5000);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (msgTimerRef.current) {
        clearTimeout(msgTimerRef.current);
      }
    };
  }, []);

  const buildDraftMap = (branchList) => {
    const map = {};
    for (const b of branchList) {
      map[b._id] = {
        latitude: b.latitude !== null && b.latitude !== undefined ? String(b.latitude) : '',
        longitude: b.longitude !== null && b.longitude !== undefined ? String(b.longitude) : '',
        radiusMeters: b.radiusMeters !== null && b.radiusMeters !== undefined ? String(b.radiusMeters) : '40',
      };
    }
    return map;
  };

  const fetchBranches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/branches');
      const list = Array.isArray(res.data) ? res.data : [];
      setBranches(list);
      setDrafts(buildDraftMap(list));
      setRowErrors({});
    } catch (err) {
      console.error('Error loading branches:', err);
      showTimedMessage(err?.response?.data?.message || 'Failed to load branch configurations.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showTimedMessage]);

  useEffect(() => {
    fetchBranches();
  }, [fetchBranches]);

  const handleDraftChange = (branchId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [branchId]: {
        ...(prev[branchId] || { latitude: '', longitude: '', radiusMeters: '40' }),
        [field]: value,
      }
    }));
    setRowErrors((prev) => {
      if (!prev[branchId]) return prev;
      const copy = { ...prev };
      delete copy[branchId];
      return copy;
    });
  };

  const validateDraft = (draft) => {
    const latStr = String(draft?.latitude ?? '').trim();
    const lngStr = String(draft?.longitude ?? '').trim();
    const radStr = String(draft?.radiusMeters ?? '').trim();

    if (!latStr && !lngStr) {
      if (radStr) {
        const r = Number(radStr);
        if (!Number.isFinite(r) || r < 10 || r > 50000) {
          return 'Radius must be between 10 and 50,000 meters.';
        }
      }
      return '';
    }

    const lat = Number(latStr);
    const lng = Number(lngStr);
    const rad = radStr === '' ? 40 : Number(radStr);

    if (!latStr || !Number.isFinite(lat) || lat < -90 || lat > 90) {
      return 'Latitude must be a valid coordinate between -90 and 90.';
    }
    if (!lngStr || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return 'Longitude must be a valid coordinate between -180 and 180.';
    }
    if (!Number.isFinite(rad) || rad < 10 || rad > 50000) {
      return 'Allowed check-in radius must be between 10 and 50,000 meters.';
    }
    return '';
  };

  const handleUseCurrentLocation = (branchId) => {
    if (!navigator.geolocation) {
      setRowErrors((prev) => ({ ...prev, [branchId]: 'Geolocation is not supported by this browser.' }));
      return;
    }
    setLocatingId(branchId);
    setRowErrors((prev) => {
      const copy = { ...prev };
      delete copy[branchId];
      return copy;
    });

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setDrafts((prev) => ({
          ...prev,
          [branchId]: {
            ...(prev[branchId] || { radiusMeters: '40' }),
            latitude: position.coords.latitude.toFixed(6),
            longitude: position.coords.longitude.toFixed(6),
          }
        }));
        setLocatingId(null);
      },
      (geoErr) => {
        console.warn('Geolocation error:', geoErr);
        setRowErrors((prev) => ({
          ...prev,
          [branchId]: 'Unable to capture current GPS coordinates. Please allow location access or enter manually.'
        }));
        setLocatingId(null);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSaveBranchGeofence = async (branch) => {
    const draft = drafts[branch._id] || { latitude: '', longitude: '', radiusMeters: '40' };
    const errText = validateDraft(draft);
    if (errText) {
      setRowErrors((prev) => ({ ...prev, [branch._id]: errText }));
      return;
    }

    setSavingId(branch._id);
    setMessage({ text: '', type: '' });

    try {
      const res = await api.put(`/branches/${branch._id}/geofence`, {
        latitude: draft.latitude === '' ? null : Number(draft.latitude),
        longitude: draft.longitude === '' ? null : Number(draft.longitude),
        radiusMeters: draft.radiusMeters === '' ? 40 : Number(draft.radiusMeters),
      });
      const updatedBranch = res.data;
      setBranches((prev) => prev.map((b) => (b._id === branch._id ? updatedBranch : b)));
      setDrafts((prev) => ({
        ...prev,
        [branch._id]: {
          latitude: updatedBranch.latitude !== null && updatedBranch.latitude !== undefined ? String(updatedBranch.latitude) : '',
          longitude: updatedBranch.longitude !== null && updatedBranch.longitude !== undefined ? String(updatedBranch.longitude) : '',
          radiusMeters: updatedBranch.radiusMeters !== null && updatedBranch.radiusMeters !== undefined ? String(updatedBranch.radiusMeters) : '40',
        }
      }));
      showTimedMessage(
        `Check-in location configuration saved for "${branch.branchName}" (${branch.branchCode}).`,
        'success'
      );
      if (refreshUser) refreshUser();
      try {
        window.dispatchEvent(new CustomEvent('branches:updated'));
        localStorage.setItem('branchesUpdatedAt', String(Date.now()));
      } catch (_) {}
    } catch (err) {
      console.error('Error saving branch geofence:', err);
      setRowErrors((prev) => ({
        ...prev,
        [branch._id]: err?.response?.data?.message || 'Failed to save branch location settings.'
      }));
    } finally {
      setSavingId(null);
    }
  };

  const filteredBranches = branches.filter((b) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return [b.branchName, b.branchCode, b.city, b.state, b.companyAddress]
      .filter(Boolean)
      .some((val) => String(val).toLowerCase().includes(q));
  });

  const isRowDirty = (branch) => {
    const d = drafts[branch._id];
    if (!d) return false;
    const origLat = branch.latitude !== null && branch.latitude !== undefined ? String(branch.latitude) : '';
    const origLng = branch.longitude !== null && branch.longitude !== undefined ? String(branch.longitude) : '';
    const origRad = branch.radiusMeters !== null && branch.radiusMeters !== undefined ? String(branch.radiusMeters) : '40';
    return d.latitude !== origLat || d.longitude !== origLng || d.radiusMeters !== origRad;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', fontFamily: "'Inter', sans-serif" }}>
      {/* Section Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <MapPin size={20} color="#16a34a" />
            <span>Branch Configuration</span>
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
            Configure latitude, longitude, and allowed check-in / check-out radius for each branch office.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchBranches}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            borderRadius: '9px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#334155',
            fontSize: '13px',
            fontWeight: 600,
            cursor: loading ? 'not-allowed' : 'pointer'
          }}
        >
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Info Banner */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px',
        padding: '12px 16px',
        borderRadius: '10px',
        background: '#f0fdf4',
        border: '1px solid #bbf7d0',
        color: '#166534',
        fontSize: '12.5px',
        lineHeight: 1.5
      }}>
        <Info size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>
          Employees assigned to a branch must check in, check out, and upload attendance selfies within that branch&apos;s configured coordinates and radius.
        </span>
      </div>

      {/* Global Alert */}
      {message.text && (
        <div className={`settings-alert ${message.type === 'error' ? 'error' : 'success'}`} style={{ marginBottom: 0 }}>
          {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{message.text}</span>
        </div>
      )}

      {/* Search */}
      {branches.length > 0 && (
        <div style={{ position: 'relative', maxWidth: '400px' }}>
          <Search size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
          <input
            type="text"
            placeholder="Filter branches by name, code, or city..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              padding: '9px 12px 9px 36px',
              borderRadius: '9px',
              border: '1px solid #cbd5e1',
              fontSize: '13px',
              outline: 'none',
              background: '#ffffff',
              boxSizing: 'border-box'
            }}
          />
        </div>
      )}

      {/* Branch List */}
      {loading ? (
        <div style={{ padding: '44px', textAlign: 'center', color: '#64748b', fontSize: '13px', background: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
          <Loader2 size={22} className="spin-animation" style={{ marginBottom: '8px', color: '#16a34a' }} />
          <div>Loading branches...</div>
        </div>
      ) : filteredBranches.length === 0 ? (
        <div style={{ padding: '48px 24px', textAlign: 'center', background: '#fff', borderRadius: '12px', border: '1px dashed #cbd5e1' }}>
          <Building2 size={32} color="#94a3b8" style={{ marginBottom: '8px' }} />
          <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
            {searchTerm ? 'No branches match your search' : 'No branches available to configure'}
          </div>
          <div style={{ fontSize: '13px', color: '#64748b' }}>
            {searchTerm
              ? 'Try adjusting your search query.'
              : 'Create branches first from Administration > Branch to configure check-in locations.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {filteredBranches.map((branch) => {
            const draft = drafts[branch._id] || { latitude: '', longitude: '', radiusMeters: '40' };
            const isConfigured =
              branch.latitude !== null &&
              branch.latitude !== undefined &&
              branch.longitude !== null &&
              branch.longitude !== undefined;
            const hasValidDraftCoords =
              draft.latitude !== '' &&
              draft.longitude !== '' &&
              Number.isFinite(Number(draft.latitude)) &&
              Number.isFinite(Number(draft.longitude));
            const dirty = isRowDirty(branch);
            const rowErr = rowErrors[branch._id];

            return (
              <div
                key={branch._id}
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '14px',
                  padding: '18px 20px',
                  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)'
                }}
              >
                {/* Branch Card Header */}
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '15.5px', fontWeight: 700, color: '#0f172a' }}>
                        {branch.branchName}
                      </span>
                      <span style={{
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        padding: '2px 9px',
                        borderRadius: '6px',
                        background: '#ecfdf5',
                        color: '#166534',
                        border: '1px solid #bbf7d0'
                      }}>
                        {branch.branchCode}
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                      {[branch.city, branch.state, branch.country].filter(Boolean).join(', ')}
                      {branch.companyAddress ? ` • ${branch.companyAddress}` : ''}
                    </div>
                  </div>

                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 11px',
                    borderRadius: '999px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    background: isConfigured ? '#dcfce7' : '#fff7ed',
                    color: isConfigured ? '#15803d' : '#c2410c',
                    border: `1px solid ${isConfigured ? '#bbf7d0' : '#fed7aa'}`
                  }}>
                    <span>{isConfigured ? `Geofence Active (${branch.radiusMeters || 40} m)` : 'Coordinates Not Configured'}</span>
                  </span>
                </div>

                {/* Coordinates & Radius Grid */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px', alignItems: 'flex-end' }}>
                  <div style={{ flex: '0 1 auto' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                      Enter Coordinates
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                      <input
                        type="number"
                        step="any"
                        placeholder="Enter latitude"
                        value={draft.latitude}
                        onChange={(e) => handleDraftChange(branch._id, 'latitude', e.target.value)}
                        style={{
                          width: '190px',
                          maxWidth: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '13px',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box'
                        }}
                      />
                      <input
                        type="number"
                        step="any"
                        placeholder="Enter longitude"
                        value={draft.longitude}
                        onChange={(e) => handleDraftChange(branch._id, 'longitude', e.target.value)}
                        style={{
                          width: '190px',
                          maxWidth: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '13px',
                          color: '#0f172a',
                          outline: 'none',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ flex: '0 1 auto' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                      Check-in Radius (meters)
                    </label>
                    <input
                      type="number"
                      min="10"
                      max="50000"
                      step="1"
                      placeholder="Enter radius in meters"
                      value={draft.radiusMeters}
                      onChange={(e) => handleDraftChange(branch._id, 'radiusMeters', e.target.value)}
                      style={{
                        width: '180px',
                        maxWidth: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '13px',
                        color: '#0f172a',
                        outline: 'none',
                        boxSizing: 'border-box'
                      }}
                    />
                  </div>
                </div>

                {/* Error if any */}
                {rowErr && (
                  <div style={{ marginTop: '10px', fontSize: '12px', color: '#dc2626', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <AlertCircle size={14} />
                    <span>{rowErr}</span>
                  </div>
                )}

                {/* Card Action Bar */}
                <div style={{
                  marginTop: '14px',
                  paddingTop: '12px',
                  borderTop: '1px solid #f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  flexWrap: 'wrap'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 500, marginRight: '2px' }}>
                      Quick radius:
                    </span>
                    {RADIUS_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleDraftChange(branch._id, 'radiusMeters', String(preset))}
                        style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          border: String(draft.radiusMeters) === String(preset) ? '1px solid #16a34a' : '1px solid #e2e8f0',
                          background: String(draft.radiusMeters) === String(preset) ? '#dcfce7' : '#f8fafc',
                          color: String(draft.radiusMeters) === String(preset) ? '#15803d' : '#475569',
                          cursor: 'pointer'
                        }}
                      >
                        {preset}m
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handleUseCurrentLocation(branch._id)}
                      disabled={locatingId === branch._id || savingId === branch._id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '7px 12px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#334155',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: locatingId === branch._id ? 'wait' : 'pointer'
                      }}
                    >
                      {locatingId === branch._id ? <Loader2 size={13} className="spin-animation" /> : <Navigation size={13} color="#16a34a" />}
                      <span>{locatingId === branch._id ? 'Detecting...' : 'Use Current Location'}</span>
                    </button>

                    {hasValidDraftCoords && (
                      <a
                        href={`https://www.google.com/maps?q=${encodeURIComponent(draft.latitude)},${encodeURIComponent(draft.longitude)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '7px 12px',
                          borderRadius: '8px',
                          border: '1px solid #bfdbfe',
                          background: '#eff6ff',
                          color: '#1d4ed8',
                          fontSize: '12px',
                          fontWeight: 600,
                          textDecoration: 'none'
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>View Map</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSaveBranchGeofence(branch)}
                      disabled={!dirty || savingId === branch._id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 15px',
                        borderRadius: '8px',
                        border: 'none',
                        background: (!dirty || savingId === branch._id) ? '#cbd5e1' : '#16a34a',
                        color: '#ffffff',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: (!dirty || savingId === branch._id) ? 'not-allowed' : 'pointer',
                        transition: 'background 0.15s ease'
                      }}
                    >
                      {savingId === branch._id ? <Loader2 size={14} className="spin-animation" /> : <Save size={14} />}
                      <span>{savingId === branch._id ? 'Saving...' : 'Save Configuration'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
