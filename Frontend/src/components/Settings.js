import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';
import './Settings.css';
import { Building2, UserCircle, Save, CheckCircle2, AlertCircle, Clock, Shield, ShieldAlert, Coffee, Utensils, Info, MapPin } from 'lucide-react';
import AccessPolicies from './AccessPolicies';
import PolicyViolations from './PolicyViolations';
import BranchConfiguration from './BranchConfiguration';
import ProfilePhotoUploader from './ProfilePhotoUploader';
import { useContextualQueryState } from '../utils/routeUtils';
import { getShiftBreakAllocation, calculateBreakWindowDuration, getRequiredWorkingInfo } from '../utils/breakUtils';

function Settings() {
    const { user } = useAuth();
    const [{ tab: activeTab }, setQueryState] = useContextualQueryState({ tab: 'profile' });
    const setActiveTab = (tab) => setQueryState({ tab });

    // Verify Admin Access
    if (!user || user.role.name !== 'Admin') {
        return (
            <div className="settings-container">
                <div className="access-denied">
                    <h2>Access Denied</h2>
                    <p>You do not have permission to view this page.</p>
                </div>
            </div>
        );
    }

    const renderContent = () => {
        switch (activeTab) {
            case 'company':
            case 'profile':
                return <ProfileSettings user={user} />;
            case 'interval':
                return <IntervalSettings />;
            case 'access-policies':
                return <AccessPolicies />;
            case 'policy-violations':
                return <PolicyViolations />;
            case 'branch':
            case 'branch-config':
                return <BranchConfiguration />;
            default:
                return <ProfileSettings user={user} />;
        }
    };

    return (
        <div className="settings-container">
            {/* Top Navigation Bar */}
            <div className="settings-top-nav">
                <div className="settings-nav-header">
                    <h2>Settings & Policy Management</h2>
                </div>

                <nav className="settings-nav-tabs">
                    <button
                        className={`settings-tab ${activeTab === 'profile' || activeTab === 'company' ? 'active' : ''}`}
                        onClick={() => setActiveTab('profile')}
                    >
                        <UserCircle size={18} />
                        <span>Profile Settings</span>
                    </button>

                    <button
                        className={`settings-tab ${activeTab === 'interval' ? 'active' : ''}`}
                        onClick={() => setActiveTab('interval')}
                    >
                        <Clock size={18} />
                        <span>Interval Configuration</span>
                    </button>

                    <button
                        className={`settings-tab ${activeTab === 'access-policies' ? 'active' : ''}`}
                        onClick={() => setActiveTab('access-policies')}
                    >
                        <Shield size={18} />
                        <span>Access Policies</span>
                    </button>

                    <button
                        className={`settings-tab ${activeTab === 'policy-violations' ? 'active' : ''}`}
                        onClick={() => setActiveTab('policy-violations')}
                    >
                        <ShieldAlert size={18} />
                        <span>Policy Violations</span>
                    </button>

                    <button
                        className={`settings-tab ${activeTab === 'branch' || activeTab === 'branch-config' ? 'active' : ''}`}
                        onClick={() => setActiveTab('branch')}
                    >
                        <MapPin size={18} />
                        <span>Branch Configuration</span>
                    </button>
                </nav>
            </div>

            {/* Content Area */}
            <div className="settings-content-wrapper">
                {renderContent()}
            </div>
        </div>
    );
}

const ProfileSettings = ({ user }) => {
    const { refreshUser, updateUser } = useAuth();
    const isAdmin = user?.role?.name === 'Admin';
    const [profileData, setProfileData] = useState({
        firstName: user?.firstName || '',
        lastName: user?.lastName || '',
        phone: user?.phone || '',
        email: user?.email || '',
    });
    const [profileLoading, setProfileLoading] = useState(false);
    const [profileMsg, setProfileMsg] = useState({ text: '', type: '' });

    // Company settings state (shown inline inside Profile Settings for Admin)
    const [companySettings, setCompanySettings] = useState({
        companyName: '',
        brandColor: '#2563eb',
        logo: '',
        website: '',
        address: ''
    });
    const [companyDataLoading, setCompanyDataLoading] = useState(true);
    const [companySaving, setCompanySaving] = useState(false);
    const [companyMsg, setCompanyMsg] = useState({ text: '', type: '' });

    useEffect(() => {
        if (!isAdmin) {
            setCompanyDataLoading(false);
            return;
        }
        const fetchCompanySettings = async () => {
            try {
                setCompanyDataLoading(true);
                const res = await api.get('/settings/company');
                if (res.data) {
                    setCompanySettings({
                        companyName: res.data.companyName || '',
                        brandColor: res.data.brandColor || '#2563eb',
                        logo: res.data.logo || '',
                        website: res.data.website || '',
                        address: res.data.address || ''
                    });
                }
            } catch (error) {
                console.error('Error fetching company settings:', error);
            } finally {
                setCompanyDataLoading(false);
            }
        };
        fetchCompanySettings();
    }, [isAdmin]);

    const handleCompanyChange = (e) => {
        const { name, value } = e.target;
        setCompanySettings(prev => ({ ...prev, [name]: value }));
    };

    const handleCompanySubmit = async (e) => {
        e.preventDefault();
        setCompanyMsg({ text: '', type: '' });
        try {
            setCompanySaving(true);
            await api.put('/settings/company', companySettings);
            setCompanyMsg({ text: 'Company settings updated successfully!', type: 'success' });
        } catch (error) {
            setCompanyMsg({ text: error.response?.data?.message || 'Error updating company settings', type: 'error' });
        } finally {
            setCompanySaving(false);
        }
    };

    // Sync profile data when user changes
    React.useEffect(() => {
        if (user) {
            setProfileData({
                firstName: user.firstName || '',
                lastName: user.lastName || '',
                phone: user.phone || '',
                email: user.email || '',
            });
        }
    }, [user]);

    // Password Change State - OTP Flow
    const [passwordStep, setPasswordStep] = useState('idle'); // idle -> send-otp -> verify-otp -> reset-password -> success
    const [otp, setOtp] = useState(['', '', '', '', '', '']);
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [passwordLoading, setPasswordLoading] = useState(false);
    const [passwordMsg, setPasswordMsg] = useState({ text: '', type: '' });
    const [otpExpiry, setOtpExpiry] = useState(null);
    const [timeLeft, setTimeLeft] = useState(0);
    const [otpAttempts, setOtpAttempts] = useState(0);
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState(false);

    // Timer for OTP expiry
    React.useEffect(() => {
        if (passwordStep === 'verify-otp' && otpExpiry) {
            const interval = setInterval(() => {
                const now = new Date();
                const time = Math.max(0, Math.floor((new Date(otpExpiry) - now) / 1000));
                setTimeLeft(time);

                if (time <= 0) {
                    clearInterval(interval);
                    setPasswordMsg({ text: 'OTP has expired. Please request a new one.', type: 'error' });
                    setPasswordStep('idle');
                }
            }, 1000);

            return () => clearInterval(interval);
        }
    }, [passwordStep, otpExpiry]);

    const handleProfileChange = (e) => {
        const { name, value } = e.target;
        setProfileData(prev => ({ ...prev, [name]: value }));
    };

    const handleProfileSubmit = async (e) => {
        e.preventDefault();
        setProfileMsg({ text: '', type: '' });
        try {
            setProfileLoading(true);
            await api.put('/users/me', {
                firstName: profileData.firstName,
                lastName: profileData.lastName,
                phone: profileData.phone,
                email: profileData.email,
            });
            await refreshUser();
            setProfileMsg({ text: 'Profile updated successfully!', type: 'success' });
        } catch (error) {
            setProfileMsg({ text: error.response?.data?.message || 'Error updating profile', type: 'error' });
        } finally {
            setProfileLoading(false);
        }
    };

    // Step 1: Send OTP
    const handleSendOtp = async () => {
        setPasswordMsg({ text: '', type: '' });
        setPasswordLoading(true);
        try {
            const response = await api.post('/auth/send-change-password-otp');
            if (response.data.success) {
                setPasswordMsg({ text: 'OTP sent to your email', type: 'success' });
                setOtpExpiry(response.data.otpExpiry);
                setOtp(['', '', '', '', '', '']);
                setOtpAttempts(0);
                setTimeout(() => {
                    setPasswordStep('verify-otp');
                    setPasswordMsg({ text: '', type: '' });
                }, 1000);
            }
        } catch (error) {
            setPasswordMsg({ text: error.response?.data?.message || 'Failed to send OTP', type: 'error' });
        } finally {
            setPasswordLoading(false);
        }
    };

    // Step 2: Verify OTP
    const handleOtpChange = (index, value) => {
        // Strip any non-numeric characters
        const digitsOnly = value.replace(/\D/g, '');

        if (!digitsOnly) {
            const newOtp = [...otp];
            newOtp[index] = '';
            setOtp(newOtp);
            return;
        }

        // If user typed/pasted multiple digits
        if (digitsOnly.length > 1) {
            const newOtp = [...otp];
            const pastedDigits = digitsOnly.slice(0, 6).split('');
            pastedDigits.forEach((digit, i) => {
                if (index + i < 6) {
                    newOtp[index + i] = digit;
                }
            });
            setOtp(newOtp);
            const nextFocusIndex = Math.min(index + pastedDigits.length, 5);
            const nextInput = document.getElementById(`otp-${nextFocusIndex}`);
            if (nextInput) nextInput.focus();
            return;
        }

        // Single digit entry
        const newOtp = [...otp];
        newOtp[index] = digitsOnly;
        setOtp(newOtp);

        if (index < 5) {
            const nextInput = document.getElementById(`otp-${index + 1}`);
            if (nextInput) nextInput.focus();
        }
    };

    const handleOtpPaste = (e) => {
        e.preventDefault();
        const pasteData = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
        if (pasteData) {
            const newOtp = ['', '', '', '', '', ''];
            pasteData.split('').forEach((char, i) => {
                newOtp[i] = char;
            });
            setOtp(newOtp);
            const focusIndex = Math.min(pasteData.length - 1, 5);
            const targetInput = document.getElementById(`otp-${focusIndex}`);
            if (targetInput) targetInput.focus();
        }
    };

    const handleOtpKeyDown = (index, e) => {
        if (e.key === 'Backspace') {
            if (!otp[index] && index > 0) {
                const newOtp = [...otp];
                newOtp[index - 1] = '';
                setOtp(newOtp);
                const prevInput = document.getElementById(`otp-${index - 1}`);
                if (prevInput) prevInput.focus();
            } else {
                const newOtp = [...otp];
                newOtp[index] = '';
                setOtp(newOtp);
            }
        } else if (e.key === 'ArrowLeft' && index > 0) {
            document.getElementById(`otp-${index - 1}`)?.focus();
        } else if (e.key === 'ArrowRight' && index < 5) {
            document.getElementById(`otp-${index + 1}`)?.focus();
        }
    };

    const handleVerifyOtp = async () => {
        setPasswordMsg({ text: '', type: '' });
        const otpCode = otp.join('');
        if (otpCode.length !== 6) {
            setPasswordMsg({ text: 'Please enter all 6 digits', type: 'error' });
            return;
        }

        setPasswordLoading(true);
        try {
            const response = await api.post('/auth/verify-change-password-otp', { otp: otpCode });
            if (response.data.success) {
                setPasswordMsg({ text: 'OTP verified! Enter your new password.', type: 'success' });
                setTimeout(() => {
                    setPasswordStep('reset-password');
                    setPasswordMsg({ text: '', type: '' });
                }, 1000);
            }
        } catch (error) {
            const remaining = error.response?.data?.attemptsRemaining;
            const message = error.response?.data?.message || 'Failed to verify OTP';
            setPasswordMsg({
                text: remaining ? `${message} (${remaining} attempts remaining)` : message,
                type: 'error'
            });
            setOtpAttempts(otpAttempts + 1);
        } finally {
            setPasswordLoading(false);
        }
    };

    // Step 3: Reset Password
    const handleResetPassword = async (e) => {
        e.preventDefault();
        setPasswordMsg({ text: '', type: '' });

        if (!newPassword || !confirmPassword) {
            setPasswordMsg({ text: 'Please enter both passwords', type: 'error' });
            return;
        }
        if (newPassword.length < 6) {
            setPasswordMsg({ text: 'Password must be at least 6 characters', type: 'error' });
            return;
        }
        if (newPassword !== confirmPassword) {
            setPasswordMsg({ text: 'Passwords do not match', type: 'error' });
            return;
        }

        setPasswordLoading(true);
        try {
            const response = await api.post('/auth/confirm-password-change', {
                newPassword,
                confirmPassword
            });
            if (response.data.success) {
                setPasswordMsg({ text: 'Password changed successfully!', type: 'success' });
                setTimeout(() => {
                    setPasswordStep('idle');
                    setNewPassword('');
                    setConfirmPassword('');
                    setPasswordMsg({ text: '', type: '' });
                }, 2000);
            }
        } catch (error) {
            setPasswordMsg({ text: error.response?.data?.message || 'Failed to change password', type: 'error' });
        } finally {
            setPasswordLoading(false);
        }
    };

    const handleResendOtp = async () => {
        setPasswordMsg({ text: '', type: '' });
        setPasswordLoading(true);
        try {
            const response = await api.post('/auth/send-change-password-otp');
            if (response.data.success) {
                setPasswordMsg({ text: 'New OTP sent to your email', type: 'success' });
                setOtpExpiry(response.data.otpExpiry);
                setOtp(['', '', '', '', '', '']);
                setOtpAttempts(0);
            }
        } catch (error) {
            setPasswordMsg({ text: 'Failed to resend OTP', type: 'error' });
        } finally {
            setPasswordLoading(false);
        }
    };

    const branchDisplay = user?.branch && typeof user.branch === 'object'
        ? `${user.branch.branchName || ''}${user.branch.branchCode ? ` (${user.branch.branchCode})` : ''}`.trim()
        : '';

    return (
        <div className="profile-settings-layout">
            {/* Left Section - Profile Photo Uploader (Employee-style) */}
            <ProfilePhotoUploader
                user={user}
                onUserUpdated={(updatedUser) => {
                    if (updateUser) updateUser(updatedUser);
                    refreshUser();
                }}
                subtitle={[user?.employeeId, user?.role?.name, branchDisplay].filter(Boolean).join(' • ')}
            />

            {/* Right Section - Profile, Company (Admin), & Password */}
            <div className="profile-settings-main">
                {/* Personal & Profile Information */}
                <div style={{ marginBottom: '36px' }}>
                    <h2 className="profile-section-heading">Personal Information</h2>
                    {profileMsg.text && (
                        <div className={`settings-alert ${profileMsg.type === 'error' ? 'error' : 'success'}`}>
                            {profileMsg.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                            <span>{profileMsg.text}</span>
                        </div>
                    )}
                    <form onSubmit={handleProfileSubmit} className="settings-form">
                        <div className="form-row">
                            <div className="form-group">
                                <label className="form-label">First Name</label>
                                <input
                                    type="text"
                                    name="firstName"
                                    className="form-control"
                                    value={profileData.firstName}
                                    onChange={handleProfileChange}
                                />
                            </div>
                            <div className="form-group">
                                <label className="form-label">Last Name</label>
                                <input
                                    type="text"
                                    name="lastName"
                                    className="form-control"
                                    value={profileData.lastName}
                                    onChange={handleProfileChange}
                                />
                            </div>
                        </div>

                        <div className="form-row">
                            <div className="form-group">
                                <label className="form-label">Email</label>
                                <input
                                    type="email"
                                    name="email"
                                    className="form-control"
                                    value={profileData.email}
                                    onChange={handleProfileChange}
                                    placeholder="Enter email address"
                                />
                            </div>
                            <div className="form-group">
                                <label className="form-label">Phone</label>
                                <input
                                    type="text"
                                    name="phone"
                                    className="form-control"
                                    value={profileData.phone}
                                    onChange={handleProfileChange}
                                    placeholder="Enter phone number"
                                />
                            </div>
                        </div>

                        <div className="form-row">
                            <div className="form-group">
                                <label className="form-label">Role</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    value={user?.role?.name || 'Admin'}
                                    disabled
                                    style={{ background: '#f8fafc', color: '#64748b' }}
                                />
                            </div>
                            <div className="form-group">
                                <label className="form-label">Employee ID</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    value={user?.employeeId || 'ADMIN'}
                                    disabled
                                    style={{ background: '#f8fafc', color: '#64748b' }}
                                />
                            </div>
                        </div>

                        <div className="form-actions">
                            <button type="submit" className="btn-primary" disabled={profileLoading}>
                                {profileLoading ? (
                                    <>
                                        <div className="spinner"></div>
                                        <span>Saving...</span>
                                    </>
                                ) : (
                                    <>
                                        <Save size={16} />
                                        <span>Update Profile</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </form>
                </div>

                {/* Company Details Section (Admin) */}
                {isAdmin && (
                    <div style={{ marginBottom: '36px' }}>
                        <h2 className="profile-section-heading" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Building2 size={20} color="#166534" />
                            <span>Company Details</span>
                        </h2>

                        {companyMsg.text && (
                            <div className={`settings-alert ${companyMsg.type === 'error' ? 'error' : 'success'}`}>
                                {companyMsg.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                                <span>{companyMsg.text}</span>
                            </div>
                        )}

                        {companyDataLoading ? (
                            <div className="settings-skeleton">
                                <div className="skeleton-row">
                                    <div className="skeleton-field">
                                        <div className="skeleton-label"></div>
                                        <div className="skeleton-input"></div>
                                    </div>
                                    <div className="skeleton-field">
                                        <div className="skeleton-label"></div>
                                        <div className="skeleton-input"></div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <form onSubmit={handleCompanySubmit} className="settings-form">
                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">
                                            Company Name
                                            <span className="required">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            name="companyName"
                                            className="form-control"
                                            value={companySettings.companyName}
                                            onChange={handleCompanyChange}
                                            placeholder="Enter company name"
                                            required
                                        />
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label">Logo URL</label>
                                        <input
                                            type="text"
                                            name="logo"
                                            className="form-control"
                                            value={companySettings.logo}
                                            onChange={handleCompanyChange}
                                            placeholder="/logo.png or https://..."
                                        />
                                    </div>
                                </div>

                                <div className="form-row">
                                    <div className="form-group">
                                        <label className="form-label">Website</label>
                                        <input
                                            type="url"
                                            name="website"
                                            className="form-control"
                                            value={companySettings.website}
                                            onChange={handleCompanyChange}
                                            placeholder="https://example.com"
                                        />
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label">Brand Color</label>
                                        <div className="color-picker-wrapper">
                                            <input
                                                type="color"
                                                name="brandColor"
                                                className="color-input"
                                                value={companySettings.brandColor}
                                                onChange={handleCompanyChange}
                                            />
                                            <span className="color-value">{companySettings.brandColor}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label className="form-label">Address</label>
                                    <textarea
                                        name="address"
                                        className="form-control"
                                        rows="3"
                                        value={companySettings.address}
                                        onChange={handleCompanyChange}
                                        placeholder="Enter company address"
                                    ></textarea>
                                </div>

                                <div className="form-actions">
                                    <button type="submit" className="btn-primary" disabled={companySaving}>
                                        {companySaving ? (
                                            <>
                                                <div className="spinner"></div>
                                                <span>Saving...</span>
                                            </>
                                        ) : (
                                            <>
                                                <Save size={16} />
                                                <span>Save Company Settings</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>
                )}

                {/* Change Password Section - OTP Based */}
                <div>
                    <h2 className="profile-section-heading">Change Password</h2>

            {passwordMsg.text && (
                <div className={`settings-alert ${passwordMsg.type === 'error' ? 'error' : 'success'}`}>
                    {passwordMsg.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span>{passwordMsg.text}</span>
                </div>
            )}

            {/* Step 1: Send OTP */}
            {passwordStep === 'idle' && (
                <div className="settings-form">
                    <p style={{ color: '#64748b', marginBottom: '16px', fontSize: '14px' }}>
                        Click the button below to receive an OTP on your registered email address.
                    </p>
                    <div className="form-actions">
                        <button
                            type="button"
                            onClick={handleSendOtp}
                            className="btn-primary"
                            disabled={passwordLoading}
                        >
                            {passwordLoading ? (
                                <>
                                    <div className="spinner"></div>
                                    <span>Sending...</span>
                                </>
                            ) : (
                                <>
                                    <Save size={16} />
                                    <span>Change Password</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>
            )}

            {/* Step 2: Verify OTP */}
            {passwordStep === 'verify-otp' && (
                <div className="settings-form">
                    <div className="form-group">
                        <label className="form-label">Enter OTP from Email</label>
                        <p style={{ color: '#64748b', fontSize: '12px', margin: '8px 0' }}>
                            OTP sent to: <strong>{user?.email}</strong>
                        </p>
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginBottom: '16px' }} onPaste={handleOtpPaste}>
                            {otp.map((digit, index) => (
                                <input
                                    key={index}
                                    id={`otp-${index}`}
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    autoComplete="one-time-code"
                                    maxLength="6"
                                    value={digit}
                                    onChange={(e) => handleOtpChange(index, e.target.value)}
                                    onKeyDown={(e) => handleOtpKeyDown(index, e)}
                                    disabled={passwordLoading}
                                    style={{
                                        width: '44px',
                                        height: '44px',
                                        textAlign: 'center',
                                        fontSize: '18px',
                                        fontWeight: '700',
                                        color: '#0f172a',
                                        backgroundColor: '#ffffff',
                                        border: digit ? '2px solid #3b775e' : '2px solid #cbd5e1',
                                        borderRadius: '8px',
                                        outline: 'none',
                                        transition: 'all 0.15s ease',
                                        boxSizing: 'border-box',
                                        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif'
                                    }}
                                    onFocus={(e) => e.target.style.borderColor = '#3b775e'}
                                    onBlur={(e) => e.target.style.borderColor = digit ? '#3b775e' : '#cbd5e1'}
                                    autoFocus={index === 0}
                                />
                            ))}
                        </div>
                        {timeLeft > 0 && (
                            <p style={{ color: '#4299e1', fontSize: '12px', textAlign: 'center', marginBottom: '16px' }}>
                                OTP expires in: <strong>{Math.floor(timeLeft / 60)}:{(timeLeft % 60).toString().padStart(2, '0')}</strong>
                            </p>
                        )}
                    </div>

                    <div className="form-actions">
                        <button
                            type="button"
                            onClick={handleVerifyOtp}
                            className="btn-primary"
                            disabled={passwordLoading || otp.join('').length !== 6}
                        >
                            {passwordLoading ? (
                                <>
                                    <div className="spinner"></div>
                                    <span>Verifying...</span>
                                </>
                            ) : (
                                <>
                                    <CheckCircle2 size={16} />
                                    <span>Verify OTP</span>
                                </>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={handleResendOtp}
                            disabled={passwordLoading}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: '#667eea',
                                cursor: 'pointer',
                                fontSize: '13px',
                                fontWeight: '500',
                                textDecoration: 'underline',
                                padding: '8px 0'
                            }}
                        >
                            Didn't receive OTP? Resend
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setPasswordStep('idle');
                                setPasswordMsg({ text: '', type: '' });
                            }}
                            disabled={passwordLoading}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: '#64748b',
                                cursor: 'pointer',
                                fontSize: '13px',
                                fontWeight: '500',
                                textDecoration: 'underline',
                                padding: '8px 0'
                            }}
                        >
                            Back
                        </button>
                    </div>
                </div>
            )}

            {/* Step 3: Reset Password */}
            {passwordStep === 'reset-password' && (
                <form onSubmit={handleResetPassword} className="settings-form">
                    <div className="form-group">
                        <label className="form-label">New Password <span className="required">*</span></label>
                        <div style={{ position: 'relative' }}>
                            <input
                                type={showNewPassword ? 'text' : 'password'}
                                className="form-control"
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="Enter new password"
                            />
                            <button
                                type="button"
                                onClick={() => setShowNewPassword(!showNewPassword)}
                                style={{
                                    position: 'absolute',
                                    right: '12px',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: '#94a3b8'
                                }}
                            >
                                {showNewPassword ? '👁️' : '👁️‍🗨️'}
                            </button>
                        </div>
                    </div>

                    <div className="form-group">
                        <label className="form-label">Confirm New Password <span className="required">*</span></label>
                        <div style={{ position: 'relative' }}>
                            <input
                                type={showConfirmPassword ? 'text' : 'password'}
                                className="form-control"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="Confirm password"
                            />
                            <button
                                type="button"
                                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                                style={{
                                    position: 'absolute',
                                    right: '12px',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: '#94a3b8'
                                }}
                            >
                                {showConfirmPassword ? '👁️' : '👁️‍🗨️'}
                            </button>
                        </div>
                    </div>
                    <p className="form-hint">Password must be at least 6 characters long</p>

                    <div className="form-actions">
                        <button
                            type="submit"
                            className="btn-primary"
                            disabled={passwordLoading}
                        >
                            {passwordLoading ? (
                                <>
                                    <div className="spinner"></div>
                                    <span>Resetting...</span>
                                </>
                            ) : (
                                <>
                                    <Save size={16} />
                                    <span>Confirm Password Change</span>
                                </>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setPasswordStep('verify-otp');
                                setPasswordMsg({ text: '', type: '' });
                            }}
                            disabled={passwordLoading}
                            style={{
                                background: 'none',
                                border: 'none',
                                color: '#64748b',
                                cursor: 'pointer',
                                fontSize: '13px',
                                fontWeight: '500',
                                textDecoration: 'underline',
                                padding: '8px 0'
                            }}
                        >
                            Back to OTP
                        </button>
                    </div>
                </form>
            )}
                </div>
            </div>
        </div>
    );
};

// Helper to convert 12-hour time string ("01:00 PM") to 24-hour ("13:00") for input[type="time"]
const to24Hour = (timeStr12) => {
    if (!timeStr12) return '';
    const match = String(timeStr12).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!match) return '';
    let hours = parseInt(match[1], 10);
    const minutes = match[2];
    const period = match[3] ? match[3].toUpperCase() : null;
    if (period === 'PM' && hours !== 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
    return `${String(hours).padStart(2, '0')}:${minutes}`;
};

// Helper to convert 24-hour time ("13:00") to 12-hour time string ("01:00 PM")
const to12Hour = (timeStr24) => {
    if (!timeStr24) return '';
    const parts = timeStr24.split(':');
    let hours = parseInt(parts[0], 10);
    const minutes = parts[1] || '00';
    const period = hours >= 12 ? 'PM' : 'AM';
    if (hours === 0) hours = 12;
    else if (hours > 12) hours -= 12;
    return `${String(hours).padStart(2, '0')}:${minutes} ${period}`;
};

const MAX_BREAK_LIMIT_MINUTES = 60;

const IntervalSettings = () => {
    const [config, setConfig] = useState({ totalBreakLimit: 60 });
    const [shiftConfigs, setShiftConfigs] = useState([]);
    const [loading, setLoading] = useState(false);
    const [dataLoading, setDataLoading] = useState(true);
    const [message, setMessage] = useState({ text: '', type: '' });
    const [pinnedBreakInfoKey, setPinnedBreakInfoKey] = useState(null);
    const [hoveredBreakInfoKey, setHoveredBreakInfoKey] = useState(null);
    const [shiftNoticeMap, setShiftNoticeMap] = useState({});
    const [limitCapNotice, setLimitCapNotice] = useState('');

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setDataLoading(true);
            const [attendanceRes, shiftRes] = await Promise.all([
                api.get('/attendance-configs'),
                api.get('/shift-configs')
            ]);

            if (attendanceRes.data) {
                const fetchedLimit = Number(attendanceRes.data.totalBreakLimit ?? 60);
                setConfig({
                    totalBreakLimit: Number.isFinite(fetchedLimit)
                        ? Math.max(0, Math.min(MAX_BREAK_LIMIT_MINUTES, fetchedLimit))
                        : 60,
                });
            }

            if (Array.isArray(shiftRes.data)) {
                setShiftConfigs(shiftRes.data);
            }
        } catch (error) {
            console.error('Error fetching interval & shift configurations', error);
        } finally {
            setDataLoading(false);
        }
    };

    const handleLimitChange = (e) => {
        const { name, value } = e.target;
        if (name === 'totalBreakLimit') {
            if (value === '') {
                setLimitCapNotice('');
                setConfig(prev => ({ ...prev, [name]: '' }));
                return;
            }
            const parsed = Number(value);
            if (!Number.isFinite(parsed)) return;
            const rounded = Math.round(parsed);
            if (rounded > MAX_BREAK_LIMIT_MINUTES) {
                setLimitCapNotice(`Maximum allowed Total Break Limit is ${MAX_BREAK_LIMIT_MINUTES} minutes.`);
                setConfig(prev => ({ ...prev, [name]: MAX_BREAK_LIMIT_MINUTES }));
                return;
            }
            if (rounded < 0) {
                setLimitCapNotice('');
                setConfig(prev => ({ ...prev, [name]: 0 }));
                return;
            }
            setLimitCapNotice('');
            setConfig(prev => ({ ...prev, [name]: rounded }));
            return;
        }
        setConfig(prev => ({ ...prev, [name]: value === '' ? '' : Number(value) }));
    };

    const parseToMins = (timeStr12) => {
        if (!timeStr12) return 0;
        const match = String(timeStr12).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!match) return 0;
        let hours = parseInt(match[1], 10);
        const minutes = parseInt(match[2], 10);
        const period = match[3] ? match[3].toUpperCase() : null;
        if (period === 'PM' && hours !== 12) hours += 12;
        if (period === 'AM' && hours === 12) hours = 0;
        return hours * 60 + minutes;
    };

    const addMinsTo12Hour = (timeStr12, minsToAdd) => {
        if (!timeStr12) return '';
        const total = (parseToMins(timeStr12) + minsToAdd + 1440) % 1440;
        let hours = Math.floor(total / 60);
        const mins = total % 60;
        const period = hours >= 12 ? 'PM' : 'AM';
        if (hours === 0) hours = 12;
        else if (hours > 12) hours -= 12;
        return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${period}`;
    };

    const handleShiftBreakChange = (index, field, value) => {
        const limit = Math.max(0, Number(config.totalBreakLimit) || 0);
        const shiftItem = shiftConfigs[index];
        const shiftKey = shiftItem?.type || `shift-${index}`;

        const lunchFields = new Set(['lunchStartTime', 'lunchEndTime', 'allowLunchAnytime', 'lunchAnytimeMinutes', 'disableLunch']);
        const ref1Fields = new Set(['refreshment1StartTime', 'refreshment1EndTime', 'allowRefreshment1Anytime', 'refreshment1AnytimeMinutes', 'disableRefreshment1']);
        const groupKey = lunchFields.has(field) ? 'lunch' : ref1Fields.has(field) ? 'ref1' : 'ref2';

        const groupMeta = {
            lunch: {
                label: 'Lunch Break',
                startField: 'lunchStartTime',
                endField: 'lunchEndTime',
                anytimeField: 'allowLunchAnytime',
                minutesField: 'lunchAnytimeMinutes',
                disableField: 'disableLunch',
                defaultMinutes: 30,
                fallbackStart: shiftItem?.lunchTime || '01:00 PM',
            },
            ref1: {
                label: '1st Refreshment Break',
                startField: 'refreshment1StartTime',
                endField: 'refreshment1EndTime',
                anytimeField: 'allowRefreshment1Anytime',
                minutesField: 'refreshment1AnytimeMinutes',
                disableField: 'disableRefreshment1',
                defaultMinutes: 15,
                fallbackStart: '11:00 AM',
            },
            ref2: {
                label: '2nd Refreshment Break',
                startField: 'refreshment2StartTime',
                endField: 'refreshment2EndTime',
                anytimeField: 'allowRefreshment2Anytime',
                minutesField: 'refreshment2AnytimeMinutes',
                disableField: 'disableRefreshment2',
                defaultMinutes: 15,
                fallbackStart: shiftItem?.teaTime || '04:00 PM',
            },
        };

        const setRowNotice = (text) => {
            setShiftNoticeMap(prev => ({ ...prev, [shiftKey]: text }));
        };
        const clearRowNotice = () => {
            setShiftNoticeMap(prev => {
                if (!prev[shiftKey]) return prev;
                const next = { ...prev };
                delete next[shiftKey];
                return next;
            });
        };

        setShiftConfigs(prev => {
            const updated = [...prev];
            const prevItem = updated[index];
            const currentItem = { ...prevItem, [field]: value };
            const meta = groupMeta[groupKey];

            const prevAlloc = getShiftBreakAllocation(prevItem, limit);
            const currentGroupOldMins = groupKey === 'lunch'
                ? prevAlloc.lunchMins
                : groupKey === 'ref1'
                    ? prevAlloc.ref1Mins
                    : prevAlloc.ref2Mins;
            const otherMins = prevAlloc.totalMins - currentGroupOldMins;
            const maxForGroup = Math.max(0, limit - otherMins);

            // Keep "Allow anytime" and "Disable" mutually exclusive per break window
            const mutuallyExclusiveMap = {
                disableLunch: 'allowLunchAnytime',
                allowLunchAnytime: 'disableLunch',
                disableRefreshment1: 'allowRefreshment1Anytime',
                allowRefreshment1Anytime: 'disableRefreshment1',
                disableRefreshment2: 'allowRefreshment2Anytime',
                allowRefreshment2Anytime: 'disableRefreshment2',
            };
            if (value && mutuallyExclusiveMap[field]) {
                currentItem[mutuallyExclusiveMap[field]] = false;
            }

            // Enabling a previously disabled break window: auto-fit to remaining budget when positive
            if (field === meta.disableField && value === false) {
                const candidateMins = calculateBreakWindowDuration(
                    false,
                    currentItem[meta.anytimeField],
                    currentItem[meta.minutesField],
                    meta.defaultMinutes,
                    currentItem[meta.startField] || meta.fallbackStart,
                    currentItem[meta.endField]
                );
                if (maxForGroup === 0) {
                    setPinnedBreakInfoKey(shiftKey);
                    setRowNotice(`0 mins remaining out of ${limit} min limit. Reduce or disable another break to allocate time to ${meta.label}.`);
                } else if (candidateMins > maxForGroup) {
                    if (currentItem[meta.anytimeField]) {
                        currentItem[meta.minutesField] = maxForGroup;
                    } else if (currentItem[meta.startField] || meta.fallbackStart) {
                        const baseStart = currentItem[meta.startField] || meta.fallbackStart;
                        currentItem[meta.startField] = baseStart;
                        currentItem[meta.endField] = addMinsTo12Hour(baseStart, maxForGroup);
                    }
                    setRowNotice(`${meta.label} adjusted to ${maxForGroup} mins to fit your ${limit} min break limit.`);
                } else {
                    clearRowNotice();
                }
            } else if (field === meta.anytimeField && value === true) {
                // Enabling "Allow anytime": default within remaining break budget
                const existingAnytime = Number(currentItem[meta.minutesField]) || meta.defaultMinutes;
                if (maxForGroup === 0) {
                    currentItem[meta.minutesField] = existingAnytime;
                    setPinnedBreakInfoKey(shiftKey);
                    setRowNotice(`0 mins remaining out of ${limit} min limit. Reduce or disable another break before allocating ${meta.label}.`);
                } else {
                    currentItem[meta.minutesField] = Math.min(existingAnytime, maxForGroup);
                    clearRowNotice();
                }
            } else if (field === meta.minutesField) {
                const requested = Number(value) || 0;
                if (requested > maxForGroup && requested > currentGroupOldMins) {
                    if (maxForGroup > 0) {
                        currentItem[meta.minutesField] = maxForGroup;
                        setRowNotice(`${meta.label} capped at ${maxForGroup} mins (remaining of ${limit} min Total Break Limit).`);
                    } else {
                        currentItem[meta.minutesField] = prevItem[meta.minutesField];
                        setPinnedBreakInfoKey(shiftKey);
                        setRowNotice(`0 mins remaining out of ${limit} min limit. Reduce another break first.`);
                    }
                } else {
                    clearRowNotice();
                }
            } else if (field === meta.startField) {
                const sMins = parseToMins(value);
                const eMins = parseToMins(currentItem[meta.endField]);
                const prevDur = currentItem[meta.endField]
                    ? ((parseToMins(prevItem[meta.endField]) - parseToMins(prevItem[meta.startField]) + 1440) % 1440)
                    : 0;
                const safePrevDur = prevDur > 0 && prevDur <= 240
                    ? prevDur
                    : Math.min(meta.defaultMinutes, maxForGroup || meta.defaultMinutes);
                const targetDur = maxForGroup > 0
                    ? Math.min(safePrevDur, maxForGroup)
                    : (currentGroupOldMins > 0 ? Math.min(safePrevDur, currentGroupOldMins) : safePrevDur);

                if (!currentItem[meta.endField] || eMins <= sMins) {
                    currentItem[meta.endField] = addMinsTo12Hour(value, targetDur);
                } else {
                    const rawDur = (eMins - sMins + 1440) % 1440;
                    if (rawDur <= 480 && rawDur > maxForGroup && rawDur > currentGroupOldMins && maxForGroup > 0) {
                        currentItem[meta.endField] = addMinsTo12Hour(value, maxForGroup);
                        setRowNotice(`${meta.label} capped at ${maxForGroup} mins (remaining of ${limit} min Total Break Limit).`);
                    } else {
                        clearRowNotice();
                    }
                }
            } else if (field === meta.endField) {
                const startVal = currentItem[meta.startField] || meta.fallbackStart;
                if (startVal && value) {
                    const newDur = (parseToMins(value) - parseToMins(startVal) + 1440) % 1440;
                    // Ignore >480 wraparound values caused while typing AM/PM segments in time inputs
                    if (newDur > 0 && newDur <= 480 && newDur > maxForGroup && newDur > currentGroupOldMins) {
                        if (maxForGroup > 0) {
                            currentItem[meta.endField] = addMinsTo12Hour(startVal, maxForGroup);
                            setRowNotice(`${meta.label} can only use up to ${maxForGroup} mins (${limit} min Total Break Limit minus other breaks).`);
                        } else {
                            currentItem[meta.endField] = prevItem[meta.endField];
                            setPinnedBreakInfoKey(shiftKey);
                            setRowNotice(`0 mins left in your ${limit} min Total Break Limit. Reduce or disable another break first.`);
                        }
                    } else {
                        clearRowNotice();
                    }
                }
            } else {
                clearRowNotice();
            }

            updated[index] = currentItem;
            return updated;
        });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setMessage({ text: '', type: '' });

        const parsedLimit = Number(config.totalBreakLimit);
        if (config.totalBreakLimit === '' || !Number.isFinite(parsedLimit) || parsedLimit < 0 || parsedLimit > MAX_BREAK_LIMIT_MINUTES) {
            setMessage({ text: `Total Break Limit must be between 0 and ${MAX_BREAK_LIMIT_MINUTES} minutes.`, type: 'error' });
            return;
        }

        const shiftIssues = shiftConfigs
            .map((shift, idx) => ({
                key: shift.type || `shift-${idx}`,
                name: shift.name || shift.type || `Shift ${idx + 1}`,
                allocation: getShiftBreakAllocation(shift, parsedLimit),
            }))
            .filter(item => !item.allocation.isSettled);

        if (shiftIssues.length > 0) {
            setPinnedBreakInfoKey(shiftIssues[0].key);
            const summary = shiftIssues
                .map(({ name, allocation }) =>
                    allocation.isOver
                        ? `${name}: ${allocation.totalMins}/${parsedLimit} mins (+${allocation.overMins}m over limit)`
                        : `${name}: ${allocation.totalMins}/${parsedLimit} mins (${allocation.remainingMins}m unsettled)`
                )
                .join(' | ');
            setMessage({
                text: `Please settle all shift break allocations to match the ${parsedLimit} min Total Break Limit before saving — ${summary}.`,
                type: 'error',
            });
            return;
        }

        try {
            setLoading(true);
            // 1. Update Attendance Config (Total Break Limit)
            const existing = await api.get('/attendance-configs');
            const current = existing.data || {};
            await api.put('/attendance-configs', {
                markLateAfter: current.markLateAfter ?? 0.25,
                markHalfdayAfter: current.markHalfdayAfter ?? 2,
                markAbsentAfter: current.markAbsentAfter ?? 4,
                totalBreakLimit: parsedLimit,
            });

            // 2. Update Shift Break Intervals (Bulk)
            if (shiftConfigs.length > 0) {
                await api.put('/shift-configs/bulk', {
                    configs: shiftConfigs,
                    totalBreakLimit: parsedLimit,
                    enforceBreakLimit: true,
                });
            }

            setShiftNoticeMap({});
            setMessage({ text: 'Interval and shift break configurations updated successfully!', type: 'success' });
        } catch (error) {
            setMessage({ text: error.response?.data?.message || 'Error updating interval configuration', type: 'error' });
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    if (dataLoading) {
        return (
            <div className="settings-skeleton">
                <div className="skeleton-row">
                    <div className="skeleton-field">
                        <div className="skeleton-label"></div>
                        <div className="skeleton-input"></div>
                    </div>
                    <div className="skeleton-field">
                        <div className="skeleton-label"></div>
                        <div className="skeleton-input"></div>
                    </div>
                </div>
                <div className="skeleton-field-full">
                    <div className="skeleton-label"></div>
                    <div className="skeleton-textarea"></div>
                </div>
                <div className="skeleton-button"></div>
            </div>
        );
    }

    const rawLimitValue = config.totalBreakLimit;
    const parsedLimit = rawLimitValue === '' ? NaN : Number(rawLimitValue);
    const isLimitValid = Number.isFinite(parsedLimit) && parsedLimit >= 0 && parsedLimit <= MAX_BREAK_LIMIT_MINUTES;
    const normalizedLimit = isLimitValid ? parsedLimit : 0;
    const unsettledShifts = shiftConfigs
        .map((shift, idx) => ({
            key: shift.type || `shift-${idx}`,
            name: shift.name || shift.type || `Shift ${idx + 1}`,
            allocation: getShiftBreakAllocation(shift, normalizedLimit),
        }))
        .filter(item => !item.allocation.isSettled);
    const canSave = !loading && isLimitValid && unsettledShifts.length === 0;

    return (
        <div className="settings-save-shell">
            {loading && (
                <div className="settings-saving-overlay" role="status" aria-live="polite" aria-busy="true">
                    <div className="settings-saving-spinner" />
                    <div>
                        <div className="settings-saving-title">Saving Settings...</div>
                        <div className="settings-saving-subtitle">
                            Updating global break limit and shift break timelines. Please wait.
                        </div>
                    </div>
                </div>
            )}

            {message.text && (
                <div className={`settings-alert ${message.type === 'error' ? 'error' : 'success'}`}>
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span>{message.text}</span>
                </div>
            )}

            <form onSubmit={handleSubmit} className="settings-form">
                {/* Section 1: Global Break Limit */}
                <div style={{ marginBottom: '24px' }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Clock size={18} color="#3b775e" />
                        Global Break Limit
                    </h3>
                    <p style={{ fontSize: '13.5px', color: '#6b7280', margin: '0 0 16px 0', lineHeight: '1.6' }}>
                        Configure the global break limit. Lunch and Tea breaks are fully excluded from Working Hours.
                        Employees are allowed a combined total break time up to this limit per day. Max 1 Lunch Break and 2 Refreshment Breaks. "Other" breaks remain included in working time.
                    </p>

                    <div className="form-row">
                        <div className="form-group">
                            <label className="form-label">
                                Total Break Limit <span className="required">*</span>
                            </label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <input
                                    type="number"
                                    name="totalBreakLimit"
                                    className="form-control"
                                    value={config.totalBreakLimit}
                                    onChange={handleLimitChange}
                                    min={0}
                                    max={MAX_BREAK_LIMIT_MINUTES}
                                    placeholder="e.g. 60"
                                    required
                                    style={{ maxWidth: '160px' }}
                                />
                                <span style={{ fontSize: '14px', color: '#6b7280' }}>minutes (max {MAX_BREAK_LIMIT_MINUTES})</span>
                                <span
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '4px 10px',
                                        borderRadius: '999px',
                                        background: '#eff6ff',
                                        border: '1px solid #bfdbfe',
                                        color: '#1d4ed8',
                                        fontSize: '12px',
                                        fontWeight: 700,
                                    }}
                                    title="Dynamic net working-hour thresholds on a 9-hour shift based on Total Break Limit"
                                >
                                    9h Shift &rarr; Present: {getRequiredWorkingInfo(normalizedLimit).formatted} | Half-day: {getRequiredWorkingInfo(normalizedLimit).halfDayFormatted}
                                </span>
                            </div>
                            {limitCapNotice && (
                                <p style={{ margin: '6px 0 0', fontSize: '12px', fontWeight: 600, color: '#b45309', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <AlertCircle size={13} />
                                    <span>{limitCapNotice}</span>
                                </p>
                            )}
                            <p className="form-hint">
                                Total combined time allowed for Lunch and Tea/Refreshment breaks (maximum {MAX_BREAK_LIMIT_MINUTES} minutes). On a 9-hour shift: &ge; {getRequiredWorkingInfo(normalizedLimit).formatted} marks Present, {getRequiredWorkingInfo(normalizedLimit).halfDayFormatted}–&lt;{getRequiredWorkingInfo(normalizedLimit).formatted} marks Half-day, and &lt; {getRequiredWorkingInfo(normalizedLimit).halfDayFormatted} marks Absent.
                            </p>
                        </div>
                    </div>

                    <div style={{ marginTop: '8px', padding: '14px 16px', background: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                        <p style={{ fontSize: '13px', color: '#166534', margin: 0, fontWeight: 500, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Info size={16} style={{ flexShrink: 0 }} />
                            <span>
                                <strong>Example:</strong> Total limit = {normalizedLimit} min on a 9-hour shift &rarr; Employees must complete at least <strong>{getRequiredWorkingInfo(normalizedLimit).formatted}</strong> to be marked <strong>Present</strong>, or at least <strong>{getRequiredWorkingInfo(normalizedLimit).halfDayFormatted}</strong> for <strong>Half-day</strong> (less than {getRequiredWorkingInfo(normalizedLimit).halfDayFormatted} marks <strong>Absent</strong>). Divide all {normalizedLimit} min across active break windows (e.g., {Math.round(normalizedLimit * 0.5)} min Lunch + {Math.floor((normalizedLimit - Math.round(normalizedLimit * 0.5)) / 2)} min &amp; {Math.ceil((normalizedLimit - Math.round(normalizedLimit * 0.5)) / 2)} min Refreshment).
                            </span>
                        </p>
                    </div>
                </div>

                {/* Section 2: Shift-Wise Break Timelines Table */}
                <div className="shift-breaks-section">
                    <div className="shift-breaks-header">
                        <h3>
                            <Utensils size={18} color="#3b775e" />
                            Shift Break Schedule & Timelines
                        </h3>
                        <p>
                            Define start and end times for Lunch and Refreshment breaks for each shift. Employees will only be allowed to take breaks during their assigned shift's permitted timeline.
                        </p>
                    </div>

                    <div className="shift-breaks-table-wrapper">
                        <table className="shift-breaks-table">
                            <thead>
                                <tr>
                                    <th style={{ width: '22%' }}>Shift & Hours</th>
                                    <th style={{ width: '26%' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Utensils size={14} color="#0284c7" />
                                            Lunch Break Window
                                        </div>
                                    </th>
                                    <th style={{ width: '26%' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Coffee size={14} color="#d97706" />
                                            1st Refreshment Break
                                        </div>
                                    </th>
                                    <th style={{ width: '26%' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Coffee size={14} color="#d97706" />
                                            2nd Refreshment Break
                                        </div>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {shiftConfigs.map((shift, idx) => {
                                    const shiftKey = shift.type || `shift-${idx}`;
                                    const limit = Math.max(0, Number(config.totalBreakLimit) || 0);
                                    const allocation = getShiftBreakAllocation(shift, limit);
                                    const isInfoOpen = pinnedBreakInfoKey === shiftKey || hoveredBreakInfoKey === shiftKey;
                                    const isInfoPinned = pinnedBreakInfoKey === shiftKey;
                                    const rowNotice = shiftNoticeMap[shiftKey];

                                    const badgePalette = allocation.isSettled
                                        ? { bg: '#f0fdf4', border: '#bbf7d0', color: '#166534', iconBg: '#dcfce7', iconColor: '#15803d' }
                                        : allocation.isOver
                                            ? { bg: '#fef2f2', border: '#fecaca', color: '#b91c1c', iconBg: '#fee2e2', iconColor: '#dc2626' }
                                            : { bg: '#fffbeb', border: '#fcd34d', color: '#b45309', iconBg: '#fef3c7', iconColor: '#d97706' };

                                    const breakCells = [
                                        {
                                            key: 'lunch',
                                            mins: allocation.lunchMins,
                                            startField: 'lunchStartTime',
                                            endField: 'lunchEndTime',
                                            anytimeField: 'allowLunchAnytime',
                                            minutesField: 'lunchAnytimeMinutes',
                                            defaultMinutes: 30,
                                            disableField: 'disableLunch',
                                            startFallback: shift.lunchTime || '',
                                            startTitle: 'Lunch Break Start Time',
                                            endTitle: 'Lunch Break End Time',
                                        },
                                        {
                                            key: 'ref1',
                                            mins: allocation.ref1Mins,
                                            startField: 'refreshment1StartTime',
                                            endField: 'refreshment1EndTime',
                                            anytimeField: 'allowRefreshment1Anytime',
                                            minutesField: 'refreshment1AnytimeMinutes',
                                            defaultMinutes: 15,
                                            disableField: 'disableRefreshment1',
                                            startFallback: '',
                                            startTitle: '1st Refreshment Break Start Time',
                                            endTitle: '1st Refreshment Break End Time',
                                        },
                                        {
                                            key: 'ref2',
                                            mins: allocation.ref2Mins,
                                            startField: 'refreshment2StartTime',
                                            endField: 'refreshment2EndTime',
                                            anytimeField: 'allowRefreshment2Anytime',
                                            minutesField: 'refreshment2AnytimeMinutes',
                                            defaultMinutes: 15,
                                            disableField: 'disableRefreshment2',
                                            startFallback: shift.teaTime || '',
                                            startTitle: '2nd Refreshment Break Start Time',
                                            endTitle: '2nd Refreshment Break End Time',
                                        },
                                    ];

                                    return (
                                        <tr key={shiftKey}>
                                            <td>
                                                <div className="shift-info-cell">
                                                    <span className="shift-name-title">{shift.name}</span>
                                                    <span className="shift-time-subtitle">
                                                        <Clock size={12} />
                                                        {shift.startTime || ''} – {shift.endTime || ''}
                                                    </span>
                                                    <div
                                                        className="break-limit-pill-wrapper"
                                                        onMouseEnter={() => setHoveredBreakInfoKey(shiftKey)}
                                                        onMouseLeave={() => setHoveredBreakInfoKey(prev => (prev === shiftKey ? null : prev))}
                                                    >
                                                        <span
                                                            className="break-limit-pill"
                                                            style={{
                                                                color: badgePalette.color,
                                                                background: badgePalette.bg,
                                                                border: `1px solid ${badgePalette.border}`,
                                                            }}
                                                        >
                                                            <span>
                                                                Total Break: {allocation.totalMins} / {allocation.limit} mins
                                                                {allocation.isOver ? ` (+${allocation.overMins}m over)` : allocation.isUnder ? ` (${allocation.remainingMins}m left)` : ''}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                className={`break-limit-info-btn ${!allocation.isSettled ? 'has-warning' : ''}`}
                                                                aria-label={allocation.warningTitle}
                                                                aria-expanded={isInfoOpen}
                                                                title={allocation.warningTitle}
                                                                onClick={() => setPinnedBreakInfoKey(prev => (prev === shiftKey ? null : shiftKey))}
                                                                style={{
                                                                    background: badgePalette.iconBg,
                                                                    color: badgePalette.iconColor,
                                                                    border: `1px solid ${badgePalette.border}`,
                                                                }}
                                                            >
                                                                <Info size={12} strokeWidth={2.5} />
                                                            </button>
                                                        </span>

                                                        {isInfoOpen && !isInfoPinned && (
                                                            <div
                                                                className={`break-limit-popover ${allocation.status}`}
                                                                role="tooltip"
                                                            >
                                                                <div className="break-limit-popover-title">
                                                                    {allocation.isSettled ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                                                                    <span>{allocation.warningTitle}</span>
                                                                </div>
                                                                <p className="break-limit-popover-text">{allocation.warningMessage}</p>
                                                            </div>
                                                        )}
                                                    </div>

                                                    {isInfoPinned && (
                                                        <div className={`break-limit-inline-callout ${allocation.status}`}>
                                                            <div className="break-limit-popover-title">
                                                                {allocation.isSettled ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                                                                <span>{allocation.warningTitle}</span>
                                                            </div>
                                                            <p className="break-limit-popover-text">{allocation.warningMessage}</p>
                                                        </div>
                                                    )}

                                                    {rowNotice && (
                                                        <div className="break-limit-row-notice">
                                                            <AlertCircle size={12} style={{ flexShrink: 0, marginTop: '1px' }} />
                                                            <span>{rowNotice}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </td>

                                            {breakCells.map((cell) => {
                                                const isAnytime = Boolean(shift[cell.anytimeField]);
                                                const isDisabled = Boolean(shift[cell.disableField]);
                                                const timeInputsDisabled = isAnytime || isDisabled;
                                                const currentMins = Number(shift[cell.minutesField]) || cell.defaultMinutes;
                                                const maxAllowedForCell = Math.max(0, limit - (allocation.totalMins - cell.mins));
                                                const presetMinutes = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120];
                                                const availablePool = new Set(presetMinutes.filter(m => m <= maxAllowedForCell));
                                                if (maxAllowedForCell > 0) availablePool.add(maxAllowedForCell);
                                                if (currentMins > 0) availablePool.add(currentMins);
                                                const minuteOptions = Array.from(availablePool).sort((a, b) => a - b);

                                                return (
                                                    <td key={cell.key}>
                                                        <div className="time-range-group" style={{ opacity: timeInputsDisabled ? 0.5 : 1 }}>
                                                            <div className="time-input-box" title={cell.startTitle}>
                                                                <input
                                                                    type="time"
                                                                    className="time-input-field"
                                                                    disabled={timeInputsDisabled}
                                                                    value={to24Hour(shift[cell.startField] || cell.startFallback)}
                                                                    onChange={(e) => handleShiftBreakChange(idx, cell.startField, to12Hour(e.target.value))}
                                                                />
                                                            </div>
                                                            <span className="time-range-separator">to</span>
                                                            <div className="time-input-box" title={cell.endTitle}>
                                                                <input
                                                                    type="time"
                                                                    className="time-input-field"
                                                                    disabled={timeInputsDisabled}
                                                                    value={to24Hour(shift[cell.endField] || '')}
                                                                    onChange={(e) => handleShiftBreakChange(idx, cell.endField, to12Hour(e.target.value))}
                                                                />
                                                            </div>
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
                                                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: isDisabled ? 'not-allowed' : 'pointer', fontSize: '12px', color: '#475569', fontWeight: 600, opacity: isDisabled ? 0.5 : 1 }}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isAnytime}
                                                                    disabled={isDisabled}
                                                                    onChange={(e) => handleShiftBreakChange(idx, cell.anytimeField, e.target.checked)}
                                                                    style={{ accentColor: '#3b775e', width: '14px', height: '14px', cursor: isDisabled ? 'not-allowed' : 'pointer' }}
                                                                />
                                                                <span>Allow anytime</span>
                                                            </label>
                                                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: isDisabled ? '#dc2626' : '#475569', fontWeight: 600 }}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isDisabled}
                                                                    onChange={(e) => handleShiftBreakChange(idx, cell.disableField, e.target.checked)}
                                                                    style={{ accentColor: '#dc2626', width: '14px', height: '14px', cursor: 'pointer' }}
                                                                />
                                                                <span>Disable</span>
                                                            </label>
                                                            <span
                                                                className={`break-cell-duration-chip ${isDisabled ? 'disabled' : cell.mins > maxAllowedForCell ? 'over' : 'active'}`}
                                                                title={isDisabled ? 'Break window disabled (0 mins allocated)' : `Max allowed here within ${limit} min limit: ${maxAllowedForCell} mins`}
                                                            >
                                                                {isDisabled ? '0 mins' : `${cell.mins} mins`}
                                                            </span>
                                                        </div>
                                                        {isAnytime && !isDisabled && (
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                                                                <span style={{ fontSize: '11.5px', color: '#475569', fontWeight: 600 }}>Duration:</span>
                                                                <select
                                                                    value={currentMins}
                                                                    onChange={(e) => handleShiftBreakChange(idx, cell.minutesField, Number(e.target.value))}
                                                                    title={`Select allowed anytime break duration (max ${maxAllowedForCell} mins within ${limit} min limit)`}
                                                                    style={{
                                                                        padding: '3px 8px',
                                                                        fontSize: '12px',
                                                                        fontWeight: 600,
                                                                        color: '#0f172a',
                                                                        background: '#f8fafc',
                                                                        border: '1px solid #cbd5e1',
                                                                        borderRadius: '6px',
                                                                        outline: 'none',
                                                                        cursor: 'pointer'
                                                                    }}
                                                                >
                                                                    {minuteOptions.map(m => (
                                                                        <option key={m} value={m} disabled={m > maxAllowedForCell}>
                                                                            {m} mins{m > maxAllowedForCell ? ' (Over limit)' : ''}
                                                                        </option>
                                                                    ))}
                                                                </select>
                                                                <span style={{ fontSize: '11px', color: '#64748b' }}>
                                                                    max {maxAllowedForCell}m
                                                                </span>
                                                            </div>
                                                        )}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>

                {unsettledShifts.length > 0 && (
                    <div
                        style={{
                            marginTop: '12px',
                            padding: '12px 16px',
                            borderRadius: '10px',
                            background: '#fffbeb',
                            border: '1px solid #fcd34d',
                            color: '#92400e',
                            fontSize: '13px',
                            lineHeight: '1.5',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '10px',
                        }}
                    >
                        <AlertCircle size={17} style={{ flexShrink: 0, marginTop: '2px', color: '#d97706' }} />
                        <div>
                            <strong>Break limit settlement required before saving:</strong>{' '}
                            Each shift must allocate the full <strong>{normalizedLimit} mins</strong> total break limit across active break windows.{' '}
                            <span style={{ color: '#78350f' }}>
                                Pending:{' '}
                                {unsettledShifts
                                    .map(u => u.allocation.isOver
                                        ? `${u.name} (${u.allocation.totalMins}/${normalizedLimit} mins — ${u.allocation.overMins}m over)`
                                        : `${u.name} (${u.allocation.totalMins}/${normalizedLimit} mins — ${u.allocation.remainingMins}m unsettled)`
                                    )
                                    .join(', ')}
                                . Click the <strong>i</strong> icon on a shift&apos;s break badge for details.
                            </span>
                        </div>
                    </div>
                )}

                <div className="form-actions" style={{ marginTop: '24px' }}>
                    <button
                        type="submit"
                        className="btn-primary"
                        disabled={!canSave}
                        title={
                            !isLimitValid
                                ? `Enter a valid Total Break Limit (0–${MAX_BREAK_LIMIT_MINUTES} minutes)`
                                : unsettledShifts.length > 0
                                    ? 'Settle all shift break durations to match the Total Break Limit before saving'
                                    : 'Save settings'
                        }
                    >
                        {loading ? (
                            <><div className="spinner"></div><span>Saving Settings...</span></>
                        ) : (
                            <><Save size={16} /><span>Save Settings</span></>
                        )}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default Settings;
