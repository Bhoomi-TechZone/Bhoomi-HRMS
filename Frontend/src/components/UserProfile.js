import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { User, BadgeCheck, Eye, EyeOff, Camera, Trash2, Loader2, ZoomIn, ZoomOut, RotateCcw, X } from 'lucide-react';
import api from '../api/axios';

const CROP_VIEW_SIZE = 220;
const EXPORT_SIZE = 512;

function UserProfile() {
  const { user: contextUser, updateUser } = useAuth();
  const [user, setUser] = useState(contextUser);
  const [loading, setLoading] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoMessage, setPhotoMessage] = useState(null); // { type: 'success' | 'error', text: string }
  const [imgLoadError, setImgLoadError] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);
  const [cropModal, setCropModal] = useState(null); // { src, img, bgColor, zoom, offsetX, offsetY }
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const previewCanvasRef = useRef(null);
  const [shiftName, setShiftName] = useState('');
  const [managerName, setManagerName] = useState('');
  const fileInputRef = useRef(null);

  // Toggle visibility states for sensitive fields
  const [showAadhar, setShowAadhar] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [showPAN, setShowPAN] = useState(false);

  // Fetch shift configuration details
  const fetchShiftConfig = async (shiftType) => {
    try {
      const response = await api.get(`/shift-configs/${shiftType}`);
      setShiftName(response.data.name);
    } catch (error) {
      console.error('Error fetching shift config:', error);
      setShiftName('');
    }
  };

  // Fetch latest user data
  const fetchUserData = async () => {
    try {
      setLoading(true);
      const response = await api.get('/users/me');
      setUser(response.data);
      // Update the context with latest data
      updateUser(response.data);

      // Fetch shift config if shift type exists
      if (response.data.shiftType) {
        fetchShiftConfig(response.data.shiftType);
      }
    } catch (error) {
      console.error('Error fetching user data:', error);
    } finally {
      setLoading(false);
    }
  };

  // Fetch user data on component mount
  useEffect(() => {
    fetchUserData();
  }, []);

  // Update local state when context user changes
  useEffect(() => {
    if (contextUser) {
      setUser(contextUser);
      setImgLoadError(false);
      setIsPortrait(false);
      if (contextUser.shiftType) {
        fetchShiftConfig(contextUser.shiftType);
      }
    }
  }, [contextUser]);

  const uploadPhotoFile = async (fileOrBlob, fileName = 'profile.jpg') => {
    const formData = new FormData();
    formData.append('profileImage', fileOrBlob, fileName);

    try {
      setUploadingPhoto(true);
      setPhotoMessage(null);
      const response = await api.post('/users/upload-profile-pic', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      if (response.data?.user) {
        setUser(response.data.user);
        updateUser(response.data.user);
        setImgLoadError(false);
        setIsPortrait(false);
      }
      setPhotoMessage({ type: 'success', text: 'Profile photo updated!' });
      setTimeout(() => setPhotoMessage(null), 3500);
    } catch (error) {
      console.error('Error uploading profile photo:', error);
      setPhotoMessage({
        type: 'error',
        text: error.response?.data?.message || 'Failed to upload photo.'
      });
      setTimeout(() => setPhotoMessage(null), 4500);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowedTypes.includes(file.type)) {
      setPhotoMessage({ type: 'error', text: 'Please select a valid image (JPG, PNG, WEBP, or GIF).' });
      setTimeout(() => setPhotoMessage(null), 4000);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setPhotoMessage({ type: 'error', text: 'Image size must be 5MB or less.' });
      setTimeout(() => setPhotoMessage(null), 4000);
      return;
    }

    if (file.type === 'image/gif') {
      await uploadPhotoFile(file, file.name);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // Sample top-left pixel so zooming out fills seamlessly for studio/solid backgrounds
      let bgColor = '#ffffff';
      try {
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = 1;
        sampleCanvas.height = 1;
        const sctx = sampleCanvas.getContext('2d');
        sctx.drawImage(img, 0, 0, 1, 1);
        const [r, g, b, a] = sctx.getImageData(0, 0, 1, 1).data;
        if (a > 200) bgColor = `rgb(${r}, ${g}, ${b})`;
      } catch (_) {
        bgColor = '#ffffff';
      }
      const defaultZoom = img.naturalHeight > img.naturalWidth ? 1.15 : 1.02;
      setCropModal({
        src: objectUrl,
        img,
        bgColor,
        zoom: defaultZoom,
        defaultZoom,
        offsetX: 0,
        offsetY: 0
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setPhotoMessage({ type: 'error', text: 'Could not load selected image.' });
      setTimeout(() => setPhotoMessage(null), 4000);
    };
    img.src = objectUrl;
  };

  const drawCroppedImage = (ctx, targetSize, modalState) => {
    const { img, bgColor, zoom, offsetX, offsetY } = modalState;
    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.fillStyle = bgColor || '#ffffff';
    ctx.fillRect(0, 0, targetSize, targetSize);

    // Base scale fits the full image inside the square (`contain`), then `zoom` scales it cleanly
    const containScale = Math.min(targetSize / img.naturalWidth, targetSize / img.naturalHeight);
    const scale = containScale * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const scaleFactor = targetSize / CROP_VIEW_SIZE;
    const drawX = (targetSize - drawW) / 2 + offsetX * scaleFactor;
    const drawY = (targetSize - drawH) / 2 + offsetY * scaleFactor;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, drawX, drawY, drawW, drawH);
  };

  useEffect(() => {
    if (!cropModal || !previewCanvasRef.current) return;
    const ctx = previewCanvasRef.current.getContext('2d');
    if (ctx) drawCroppedImage(ctx, CROP_VIEW_SIZE, cropModal);
  }, [cropModal]);

  const closeCropModal = () => {
    if (cropModal?.src) URL.revokeObjectURL(cropModal.src);
    setCropModal(null);
  };

  const handleSaveCroppedPhoto = async () => {
    if (!cropModal) return;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = EXPORT_SIZE;
    outCanvas.height = EXPORT_SIZE;
    const ctx = outCanvas.getContext('2d');
    drawCroppedImage(ctx, EXPORT_SIZE, cropModal);

    outCanvas.toBlob(async (blob) => {
      if (!blob) return;
      closeCropModal();
      await uploadPhotoFile(blob, 'profile-photo.jpg');
    }, 'image/jpeg', 0.92);
  };

  const handleRemovePhoto = async () => {
    if (!window.confirm('Remove your profile picture?')) return;
    try {
      setUploadingPhoto(true);
      setPhotoMessage(null);
      const response = await api.delete('/users/delete-profile-pic');
      if (response.data?.user) {
        setUser(response.data.user);
        updateUser(response.data.user);
      }
      setPhotoMessage({ type: 'success', text: 'Profile photo removed.' });
      setTimeout(() => setPhotoMessage(null), 3500);
    } catch (error) {
      setPhotoMessage({
        type: 'error',
        text: error.response?.data?.message || 'Failed to remove photo.'
      });
      setTimeout(() => setPhotoMessage(null), 4000);
    } finally {
      setUploadingPhoto(false);
    }
  };

  // Resolve manager display name
  useEffect(() => {
    if (user?.isManager) {
      setManagerName('He is manager');
    } else if (user?.assignedManager) {
      if (typeof user.assignedManager === 'object' && user.assignedManager.firstName) {
        const idPart = user.assignedManager.employeeId ? ` (${user.assignedManager.employeeId})` : '';
        setManagerName(`${user.assignedManager.firstName} ${user.assignedManager.lastName || ''}${idPart}`.trim());
      } else if (typeof user.assignedManager === 'string' && user.assignedManager.trim() !== '') {
        // Fallback: fetch from /employees/list to resolve manager name if only ID is present
        api.get('/employees/list')
          .then(res => {
            const mgr = (res.data || []).find(e => e._id === user.assignedManager);
            if (mgr) {
              const idPart = mgr.employeeId ? ` (${mgr.employeeId})` : '';
              setManagerName(`${mgr.firstName} ${mgr.lastName || ''}${idPart}`.trim());
            }
          })
          .catch(err => console.error('Error resolving manager name:', err));
      } else {
        setManagerName('');
      }
    } else {
      setManagerName('');
    }
  }, [user?.assignedManager, user?.isManager]);

  if (loading && !user) {
    return (
      <div className="container">
        <div className="loading">Loading profile...</div>
      </div>
    );
  }

  const FieldDisplay = ({ label, value }) => (
    <div className="form-group">
      <label style={{
        fontSize: '14px',
        fontWeight: '600',
        color: '#374151',
        marginBottom: '6px',
        display: 'block'
      }}>
        {label}
      </label>
      <div style={{
        padding: '12px 16px',
        backgroundColor: '#f9fafb',
        border: '1px solid #e5e7eb',
        borderRadius: '8px',
        fontSize: '15px',
        fontWeight: '500',
        color: '#1f2937'
      }}>
        {value || 'Not provided'}
      </div>
    </div>
  );

  const SensitiveFieldDisplay = ({ label, value, isVisible, onToggle }) => (
    <div className="form-group">
      <label style={{
        fontSize: '14px',
        fontWeight: '600',
        color: '#374151',
        marginBottom: '6px',
        display: 'block'
      }}>
        {label}
      </label>
      <div style={{
        padding: '12px 16px',
        backgroundColor: '#f9fafb',
        border: '1px solid #e5e7eb',
        borderRadius: '8px',
        fontSize: '15px',
        fontWeight: '500',
        color: '#1f2937',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <span>{value || 'Not provided'}</span>
        {value && value !== 'Not provided' && (
          <button
            onClick={onToggle}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '4px',
              display: 'flex',
              alignItems: 'center',
              color: '#6b7280'
            }}
            title={isVisible ? 'Hide' : 'Show'}
          >
            {isVisible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="container">
      {/* Header Section */}
      <div style={{ marginBottom: '40px' }}>
        <div>
          <h1 style={{
            fontSize: '28px',
            fontWeight: '600',
            color: '#1a1b1eff',
            marginBottom: '8px',
            letterSpacing: '-0.5px'
          }}>
            Employee Profile
          </h1>
          <p style={{
            fontSize: '16px',
            color: '#6b7280',
            margin: '0',
            fontWeight: '400'
          }}>
            View your personal information and employment details
          </p>
        </div>
      </div>

      {/* Profile Content */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: '300px 1fr',
        gap: '40px',
        alignItems: 'flex-start',
        maxHeight: 'calc(100vh - 180px)'
      }}>
        {/* Left Section - Profile Avatar (Fixed) */}
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          position: 'sticky',
          top: '20px'
        }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
            onChange={handlePhotoUpload}
            style={{ display: 'none' }}
          />
          <div style={{
            position: 'relative',
            display: 'inline-block',
            marginBottom: '16px'
          }}>
            <div
              onClick={() => !uploadingPhoto && fileInputRef.current?.click()}
              title="Click to upload profile picture"
              style={{
                width: '180px',
                height: '180px',
                borderRadius: '50%',
                background: user?.profileImage && !imgLoadError ? (isPortrait ? '#ffffff' : '#f1f5f9') : '#0596691F',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '6px solid #f0f9f4',
                overflow: 'hidden',
                cursor: uploadingPhoto ? 'wait' : 'pointer',
                position: 'relative',
                boxShadow: '0 8px 24px rgba(5, 150, 105, 0.12)'
              }}
            >
              {user?.profileImage && !imgLoadError ? (
                <img
                  src={user.profileImage}
                  alt={`${user?.firstName || ''} ${user?.lastName || ''}`.trim() || 'Profile'}
                  onLoad={(e) => {
                    const { naturalWidth, naturalHeight } = e.currentTarget;
                    if (naturalHeight > naturalWidth) setIsPortrait(true);
                  }}
                  onError={() => setImgLoadError(true)}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: isPortrait ? 'contain' : 'cover',
                    objectPosition: 'center top',
                    transform: isPortrait ? 'scale(1.16)' : undefined,
                    transformOrigin: isPortrait ? 'center top' : undefined,
                    display: 'block'
                  }}
                />
              ) : (
                <User size={70} color="#166534" strokeWidth={2} />
              )}

              {uploadingPhoto && (
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'rgba(15, 23, 42, 0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff'
                }}>
                  <Loader2 size={32} style={{ animation: 'spin 1s linear infinite' }} />
                </div>
              )}
            </div>

            {/* Camera Upload Badge */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingPhoto}
              title={user?.profileImage ? 'Change profile picture' : 'Upload profile picture'}
              style={{
                position: 'absolute',
                bottom: '8px',
                right: '8px',
                width: '40px',
                height: '40px',
                borderRadius: '50%',
                background: '#166534',
                color: '#ffffff',
                border: '3px solid #ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: uploadingPhoto ? 'wait' : 'pointer',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.18)',
                transition: 'transform 0.15s ease, background 0.15s ease'
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#15803d'; e.currentTarget.style.transform = 'scale(1.06)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = '#166534'; e.currentTarget.style.transform = 'scale(1)'; }}
            >
              <Camera size={18} />
            </button>
          </div>

          {/* Photo Action Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingPhoto}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 14px',
                borderRadius: '8px',
                border: '1px solid #d1fae5',
                background: '#f0fdf4',
                color: '#166534',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: uploadingPhoto ? 'wait' : 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <Camera size={14} />
              <span>{uploadingPhoto ? 'Uploading...' : (user?.profileImage ? 'Change Photo' : 'Upload Photo')}</span>
            </button>

            {user?.profileImage && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                disabled={uploadingPhoto}
                title="Remove profile photo"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid #fee2e2',
                  background: '#fef2f2',
                  color: '#dc2626',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: uploadingPhoto ? 'wait' : 'pointer'
                }}
              >
                <Trash2 size={13} />
                <span>Remove</span>
              </button>
            )}
          </div>

          {photoMessage && (
            <div style={{
              marginBottom: '14px',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 600,
              textAlign: 'center',
              background: photoMessage.type === 'error' ? '#fef2f2' : '#ecfdf5',
              color: photoMessage.type === 'error' ? '#dc2626' : '#059669',
              border: `1px solid ${photoMessage.type === 'error' ? '#fecaca' : '#a7f3d0'}`
            }}>
              {photoMessage.text}
            </div>
          )}

          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '4px'
          }}>
            <h2 style={{
              color: '#1f2937',
              fontSize: '32px',
              fontWeight: '700',
              margin: '0',
              letterSpacing: '-0.5px',
              textAlign: 'center',
              fontFamily: "'Caveat', cursive"
            }}>
              {user?.firstName} {user?.lastName}
            </h2>
            <BadgeCheck size={28} color="#ffffff" fill="#059669" strokeWidth={2.5} />
          </div>
        </div>

        {/* Right Section - Profile Information (Scrollable) */}
        <div style={{
          overflowY: 'auto',
          maxHeight: 'calc(100vh - 180px)',
          paddingRight: '10px'
        }}>

          {/* Personal Information Section */}
          <div style={{ marginBottom: '48px' }}>
            <h2 style={{
              fontSize: '22px',
              fontWeight: '600',
              color: '#1f2937',
              marginBottom: '20px',
              borderBottom: '2px solid #e5e7eb',
              paddingBottom: '8px'
            }}>
              Personal Information
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
              <FieldDisplay label="First Name" value={user?.firstName} />
              <FieldDisplay label="Last Name" value={user?.lastName} />
              <FieldDisplay label="Employee ID" value={user?.employeeId} />
              <FieldDisplay label="Gender" value={user?.gender ? user.gender.charAt(0).toUpperCase() + user.gender.slice(1) : ''} />
              <FieldDisplay label="Date of Birth" value={user?.dateOfBirth ? new Date(user.dateOfBirth).toLocaleDateString('en-GB') : ''} />
              <FieldDisplay label="Father's Name" value={user?.fatherName} />
              <FieldDisplay label="Highest Qualification" value={user?.highestQualification} />
              <SensitiveFieldDisplay
                label="Aadhar Number"
                value={user?.aadharNumber ? (showAadhar ? user.aadharNumber : `••••••••${user.aadharNumber.slice(-4)}`) : ''}
                isVisible={showAadhar}
                onToggle={() => setShowAadhar(!showAadhar)}
              />
            </div>
          </div>

          {/* Contact Information Section */}
          <div style={{ marginBottom: '48px' }}>
            <h2 style={{
              fontSize: '22px',
              fontWeight: '600',
              color: '#1f2937',
              marginBottom: '20px',
              borderBottom: '2px solid #e5e7eb',
              paddingBottom: '8px'
            }}>
              Contact Information
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
              <FieldDisplay label="Personal Email" value={user?.email} />
              <FieldDisplay label="Official Email" value={user?.officialEmail} />
              <FieldDisplay label="Phone Number" value={user?.phone} />
              <FieldDisplay label="Alternate Phone" value={user?.alternatePhone} />

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label style={{
                  fontSize: '14px',
                  fontWeight: '600',
                  color: '#374151',
                  marginBottom: '6px',
                  display: 'block'
                }}>
                  Current Address
                </label>
                <div style={{
                  padding: '12px 16px',
                  backgroundColor: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  fontSize: '15px',
                  fontWeight: '500',
                  color: '#1f2937'
                }}>
                  {user?.currentAddress || 'Not provided'}
                </div>
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label style={{
                  fontSize: '14px',
                  fontWeight: '600',
                  color: '#374151',
                  marginBottom: '6px',
                  display: 'block'
                }}>
                  Permanent Address
                </label>
                <div style={{
                  padding: '12px 16px',
                  backgroundColor: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  fontSize: '15px',
                  fontWeight: '500',
                  color: '#1f2937'
                }}>
                  {user?.permanentAddress || 'Not provided'}
                </div>
              </div>
            </div>
          </div>


          {/* Employment Details Section */}
          <div style={{ marginBottom: '48px' }}>
            <h2 style={{
              fontSize: '22px',
              fontWeight: '600',
              color: '#1f2937',
              marginBottom: '20px',
              borderBottom: '2px solid #e5e7eb',
              paddingBottom: '8px'
            }}>
              Employment Details
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
              <FieldDisplay label="Department" value={user?.department} />
              <FieldDisplay label="Designation" value={user?.designation} />
              <FieldDisplay label="Role" value={user?.role?.name} />
              <FieldDisplay label="Date of Joining" value={user?.joiningDate ? new Date(user.joiningDate).toLocaleDateString('en-GB') : ''} />

              <div className="form-group">
                <label style={{
                  fontSize: '14px',
                  fontWeight: '600',
                  color: '#374151',
                  marginBottom: '6px',
                  display: 'block'
                }}>
                  Employment Status
                </label>
                <div style={{
                  padding: '12px 16px',
                  backgroundColor: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px',
                  fontSize: '15px',
                  fontWeight: '500',
                  color: '#1f2937',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <div style={{
                    width: '8px',
                    height: '8px',
                    backgroundColor: user?.isActive ? '#22c55e' : '#ef4444',
                    borderRadius: '50%'
                  }}></div>
                  {user?.isActive ? 'Active' : 'Inactive'}
                </div>
              </div>

              <FieldDisplay label="Assigned Manager" value={managerName} />
              <FieldDisplay label="Shift Type" value={shiftName} />
              <FieldDisplay
                label="Shift Timing"
                value={user?.shiftStartTime && user?.shiftEndTime ? `${user.shiftStartTime} - ${user.shiftEndTime}` : ''}
              />
            </div>
          </div>

          {/* Banking Details Section */}
          <div>
            <h2 style={{
              fontSize: '22px',
              fontWeight: '600',
              color: '#1f2937',
              marginBottom: '20px',
              borderBottom: '2px solid #e5e7eb',
              paddingBottom: '8px'
            }}>
              Banking & Financial Details
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px' }}>
              <FieldDisplay label="Bank Name" value={user?.bankName} />
              <SensitiveFieldDisplay
                label="Account Number"
                value={user?.accountNumber ? (showAccount ? user.accountNumber : `••••••••${user.accountNumber.slice(-4)}`) : ''}
                isVisible={showAccount}
                onToggle={() => setShowAccount(!showAccount)}
              />
              <FieldDisplay label="IFSC Code" value={user?.ifscCode} />
              <FieldDisplay label="Account Holder Name" value={user?.accountHolderName} />
              <SensitiveFieldDisplay
                label="PAN Number"
                value={user?.panNumber ? (showPAN ? user.panNumber : `••••••${user.panNumber.slice(-4)}`) : ''}
                isVisible={showPAN}
                onToggle={() => setShowPAN(!showPAN)}
              />
              <FieldDisplay label="UPI ID" value={user?.upiId} />
            </div>
          </div>
        </div>
      </div>

      {/* Resize & Reposition Profile Photo Modal */}
      {cropModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px'
          }}
          onClick={closeCropModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '400px',
              background: '#ffffff',
              borderRadius: '16px',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
              overflow: 'hidden'
            }}
          >
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: '1px solid #f1f5f9'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0f172a' }}>
                  Resize & Position Photo
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#64748b' }}>
                  Drag photo and adjust zoom so your face & head fit cleanly
                </p>
              </div>
              <button
                type="button"
                onClick={closeCropModal}
                style={{
                  background: '#f1f5f9',
                  border: 'none',
                  width: '30px',
                  height: '30px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: '#475569'
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
              <div
                style={{
                  width: `${CROP_VIEW_SIZE}px`,
                  height: `${CROP_VIEW_SIZE}px`,
                  borderRadius: '50%',
                  overflow: 'hidden',
                  border: '4px solid #dcfce7',
                  boxShadow: '0 6px 20px rgba(22, 101, 52, 0.14)',
                  cursor: 'grab',
                  touchAction: 'none',
                  userSelect: 'none'
                }}
                onMouseDown={(e) => {
                  dragRef.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: cropModal.offsetX,
                    origY: cropModal.offsetY
                  };
                }}
                onMouseMove={(e) => {
                  if (!dragRef.current.active) return;
                  const dx = e.clientX - dragRef.current.startX;
                  const dy = e.clientY - dragRef.current.startY;
                  setCropModal((prev) => prev ? {
                    ...prev,
                    offsetX: dragRef.current.origX + dx,
                    offsetY: dragRef.current.origY + dy
                  } : null);
                }}
                onMouseUp={() => { dragRef.current.active = false; }}
                onMouseLeave={() => { dragRef.current.active = false; }}
              >
                <canvas
                  ref={previewCanvasRef}
                  width={CROP_VIEW_SIZE}
                  height={CROP_VIEW_SIZE}
                  style={{ width: '100%', height: '100%', display: 'block' }}
                />
              </div>

              {/* Zoom controls */}
              <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  title="Zoom out"
                  onClick={() => setCropModal((prev) => prev ? { ...prev, zoom: Math.max(0.7, +(prev.zoom - 0.08).toFixed(2)) } : null)}
                  style={{
                    background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px',
                    width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer', color: '#334155'
                  }}
                >
                  <ZoomOut size={15} />
                </button>
                <input
                  type="range"
                  min="0.7"
                  max="2.0"
                  step="0.02"
                  value={cropModal.zoom}
                  onChange={(e) => setCropModal((prev) => prev ? { ...prev, zoom: parseFloat(e.target.value) } : null)}
                  style={{ flex: 1, accentColor: '#166534', cursor: 'pointer' }}
                />
                <button
                  type="button"
                  title="Zoom in"
                  onClick={() => setCropModal((prev) => prev ? { ...prev, zoom: Math.min(2.0, +(prev.zoom + 0.08).toFixed(2)) } : null)}
                  style={{
                    background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px',
                    width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    cursor: 'pointer', color: '#334155'
                  }}
                >
                  <ZoomIn size={15} />
                </button>
                <button
                  type="button"
                  title="Reset fit"
                  onClick={() => setCropModal((prev) => prev ? { ...prev, zoom: prev.defaultZoom || 1.05, offsetX: 0, offsetY: 0 } : null)}
                  style={{
                    background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px',
                    height: '32px', padding: '0 10px', display: 'flex', alignItems: 'center', gap: '4px',
                    cursor: 'pointer', color: '#166534', fontSize: '12px', fontWeight: 600
                  }}
                >
                  <RotateCcw size={13} />
                  Fit
                </button>
              </div>
            </div>

            <div style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px',
              padding: '14px 20px',
              borderTop: '1px solid #f1f5f9',
              background: '#fafafa'
            }}>
              <button
                type="button"
                onClick={closeCropModal}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  border: '1px solid #e2e8f0',
                  background: '#ffffff',
                  color: '#475569',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCroppedPhoto}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#166534',
                  color: '#ffffff',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Save & Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default UserProfile;
