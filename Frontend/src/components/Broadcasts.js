import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import NotificationBell from './NotificationBell';
import UserAvatar from './UserAvatar';
import './Broadcasts.css';

const ANNOUNCEMENT_CATEGORIES = [
  'General',
  'HR Policy',
  'Shift & Timing',
  'Event',
  'Operations',
  'Urgent Notice',
];

const INITIAL_ANNOUNCEMENT_FORM = {
  title: '',
  message: '',
  priority: 'medium',
  category: 'General',
  targetBranches: [],
  sendInAppNotification: true,
  sendEmailNotification: false,
  allowComments: true,
  attachmentFile: null,
  existingAttachment: null,
  removeAttachment: false,
};

const hasHtmlMarkup = (value) => /<\/?[a-z][\s\S]*>/i.test(String(value || ''));

const stripAnnouncementHtml = (value) => {
  const raw = String(value || '');
  if (!raw) return '';
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

const sanitizeAnnouncementHtml = (value) => {
  const raw = String(value || '');
  if (!raw) return '';
  return raw
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|svg|form|input|button|meta|link)[\s\S]*?>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|svg|form|input|button|meta|link)[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*(["'])\s*(?:javascript|data|vbscript):[^"']*\1/gi, 'href="#"');
};

const toLocalISODate = (dateObj) => {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseLocalISODate = (isoStr) => {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const parts = isoStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};

const formatDatePillLabel = (startStr, endStr) => {
  const effectiveStart = startStr || endStr;
  const effectiveEnd = endStr || startStr;
  if (!effectiveStart) return 'Date Range';
  const startDate = parseLocalISODate(effectiveStart);
  const endDate = parseLocalISODate(effectiveEnd);
  if (!startDate || !endDate) return 'Date Range';
  const fmt = (dt, withYear) => dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  });
  if (effectiveStart === effectiveEnd) {
    return fmt(startDate, true);
  }
  const sameYear = startDate.getFullYear() === endDate.getFullYear();
  return `${fmt(startDate, !sameYear)} – ${fmt(endDate, true)}`;
};

const REACTION_OPTIONS = [
  { type: 'like', label: 'Like', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  { type: 'heart', label: 'Love', color: '#e11d48', bg: '#fff1f2', border: '#fecdd3' },
  { type: 'laugh', label: 'Haha', color: '#d97706', bg: '#fffbeb', border: '#fde68a' },
  { type: 'sad', label: 'Sad', color: '#0284c7', bg: '#f0f9ff', border: '#bae6fd' },
  { type: 'angry', label: 'Angry', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' }
];

function ReactionIcon({ type, size = 22 }) {
  const s = size;
  switch (type) {
    case 'like':
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className="rx-svg-icon">
          <defs>
            <linearGradient id="rx-grad-like" x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="45%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="15" fill="url(#rx-grad-like)" />
          <path
            d="M11.2 14.5H9.3C8.58 14.5 8 15.08 8 15.8V21.7C8 22.42 8.58 23 9.3 23H11.2V14.5ZM12.8 23H19.65C20.58 23 21.39 22.36 21.6 21.45L22.92 15.85C23.22 14.58 22.25 13.35 20.95 13.35H17.3L17.92 10.12C18.08 9.28 17.51 8.47 16.66 8.35C16.06 8.27 15.48 8.57 15.19 9.1L12.8 13.5V23Z"
            fill="#ffffff"
          />
        </svg>
      );
    case 'heart':
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className="rx-svg-icon">
          <defs>
            <linearGradient id="rx-grad-heart" x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="55%" stopColor="#e11d48" />
              <stop offset="100%" stopColor="#be123c" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="15" fill="url(#rx-grad-heart)" />
          <path
            d="M16 23.6C15.65 23.6 15.3 23.48 15.02 23.23C10.55 19.38 8 16.75 8 13.55C8 11.02 9.95 9.1 12.42 9.1C13.84 9.1 15.17 9.77 16 10.83C16.83 9.77 18.16 9.1 19.58 9.1C22.05 9.1 24 11.02 24 13.55C24 16.75 21.45 19.38 16.98 23.23C16.7 23.48 16.35 23.6 16 23.6Z"
            fill="#ffffff"
          />
        </svg>
      );
    case 'laugh':
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className="rx-svg-icon">
          <defs>
            <radialGradient id="rx-grad-laugh" cx="35%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#ea580c" stopOpacity="0.95" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="16" r="15" fill="url(#rx-grad-laugh)" />
          {/* Squinting joyful eyes */}
          <path d="M8.6 13.2C9.5 11.4 11.6 11.4 12.5 13.2" stroke="#582506" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19.5 13.2C20.4 11.4 22.5 11.4 23.4 13.2" stroke="#582506" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          {/* Big open laughing mouth */}
          <path d="M9.4 16.8H22.6C22.9 16.8 23.15 17.08 23.06 17.37C22.12 20.66 19.32 23 16 23C12.68 23 9.88 20.66 8.94 17.37C8.85 17.08 9.1 16.8 9.4 16.8Z" fill="#582506" />
          {/* Tongue */}
          <path d="M12.2 21.1C13.25 19.85 14.55 19.3 16 19.3C17.45 19.3 18.75 19.85 19.8 21.1C18.75 22.25 17.45 22.9 16 22.9C14.55 22.9 13.25 22.25 12.2 21.1Z" fill="#fb7185" />
          {/* Laughing teardrops */}
          <path d="M6.8 16.3C5.3 16.9 4.5 18.3 5.2 19.4C5.9 20.5 7.6 20.1 8.2 18.8C8.5 18.1 8.1 16.8 6.8 16.3Z" fill="#38bdf8" stroke="#0284c7" strokeWidth="0.6" />
          <path d="M25.2 16.3C26.7 16.9 27.5 18.3 26.8 19.4C26.1 20.5 24.4 20.1 23.8 18.8C23.5 18.1 23.9 16.8 25.2 16.3Z" fill="#38bdf8" stroke="#0284c7" strokeWidth="0.6" />
        </svg>
      );
    case 'sad':
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className="rx-svg-icon">
          <defs>
            <radialGradient id="rx-grad-sad" cx="35%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="55%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#d97706" />
            </radialGradient>
            <linearGradient id="rx-grad-tear" x1="23" y1="16" x2="23" y2="25" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#7dd3fc" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="15" fill="url(#rx-grad-sad)" />
          {/* Sympathetic angled eyebrows */}
          <path d="M8.5 11.8C9.8 11.7 11 11.1 12 10.2" stroke="#582506" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M23.5 11.8C22.2 11.7 21 11.1 20 10.2" stroke="#582506" strokeWidth="1.8" strokeLinecap="round" />
          {/* Eyes */}
          <circle cx="11.2" cy="15" r="1.8" fill="#582506" />
          <circle cx="20.8" cy="15" r="1.8" fill="#582506" />
          {/* Downturned sad mouth */}
          <path d="M12.2 21.8C13.3 20.1 14.6 19.5 16 19.5C17.4 19.5 18.7 20.1 19.8 21.8" stroke="#582506" strokeWidth="2.1" strokeLinecap="round" />
          {/* Teardrop */}
          <path d="M23.4 16.5C23.4 16.5 26.2 19.8 26.2 21.7C26.2 23.25 24.95 24.5 23.4 24.5C21.85 24.5 20.6 23.25 20.6 21.7C20.6 19.8 23.4 16.5 23.4 16.5Z" fill="url(#rx-grad-tear)" />
        </svg>
      );
    case 'angry':
      return (
        <svg width={s} height={s} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className="rx-svg-icon">
          <defs>
            <linearGradient id="rx-grad-angry" x1="16" y1="0" x2="16" y2="32" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#fb923c" />
              <stop offset="50%" stopColor="#ef4444" />
              <stop offset="100%" stopColor="#b91c1c" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="15" fill="url(#rx-grad-angry)" />
          {/* Sharp V-angled brows */}
          <path d="M8.6 11.4L13.4 13.8" stroke="#450a0a" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M23.4 11.4L18.6 13.8" stroke="#450a0a" strokeWidth="2.1" strokeLinecap="round" />
          {/* Eyes */}
          <circle cx="11.4" cy="15.8" r="1.75" fill="#450a0a" />
          <circle cx="20.6" cy="15.8" r="1.75" fill="#450a0a" />
          {/* Angry frown */}
          <path d="M11.6 22.3C12.9 20.4 14.3 19.8 16 19.8C17.7 19.8 19.1 20.4 20.4 22.3" stroke="#450a0a" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );
    default:
      return null;
  }
}

function CommentTicker({ comments, onOpen }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [phase, setPhase] = useState('in'); // 'in' | 'out'

  useEffect(() => {
    if (!comments || comments.length <= 1) {
      setActiveIndex(0);
      setPhase('in');
      return;
    }

    let fadeTimer = null;
    const interval = setInterval(() => {
      setPhase('out');
      fadeTimer = setTimeout(() => {
        setActiveIndex((prev) => (prev + 1) % comments.length);
        setPhase('in');
      }, 360);
    }, 3200);

    return () => {
      clearInterval(interval);
      if (fadeTimer) clearTimeout(fadeTimer);
    };
  }, [comments]);

  if (!comments || comments.length === 0) return null;

  const safeIndex = activeIndex % comments.length;
  const current = comments[safeIndex];
  const firstName = current?.commentedBy?.firstName || 'User';
  const lastName = current?.commentedBy?.lastName || '';
  const fullName = `${firstName} ${lastName}`.trim();
  const initials = `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase() || 'U';

  return (
    <div
      className="comment-ticker-bar"
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      title="Click to view all comments"
    >
      <div key={current?._id || safeIndex} className={`comment-ticker-slide comment-ticker--${phase}`}>
        <UserAvatar
          user={typeof current?.commentedBy === 'object' ? current.commentedBy : null}
          name={fullName}
          className="comment-ticker-avatar"
          style={{ width: undefined, height: undefined, fontSize: undefined }}
          fallback={initials}
        />
        <div className="comment-ticker-body">
          <strong className="comment-ticker-author">{fullName}:</strong>
          <span className="comment-ticker-text">{current?.comment}</span>
        </div>
        {comments.length > 1 && (
          <span className="comment-ticker-counter">
            {safeIndex + 1}/{comments.length}
          </span>
        )}
      </div>
    </div>
  );
}

const getReactionOption = (type) => REACTION_OPTIONS.find((r) => r.type === type) || null;

const getUserReactionType = (broadcast, currentUserId) => {
  if (!broadcast || !currentUserId) return null;
  const uidStr = String(currentUserId);

  if (Array.isArray(broadcast.reactions)) {
    const match = broadcast.reactions.find((r) => {
      const rUid = r?.user?._id ? String(r.user._id) : String(r?.user || '');
      return rUid === uidStr;
    });
    if (match) return match.type || 'like';
  }

  if (Array.isArray(broadcast.likes) && broadcast.likes.some((id) => String(id?._id || id) === uidStr)) {
    return 'like';
  }

  return null;
};

const getReactorUsers = (broadcast) => {
  if (!broadcast) return [];
  const list = [];
  const seen = new Set();

  const pushUser = (rawUser) => {
    if (!rawUser || typeof rawUser !== 'object') return;
    const uid = String(rawUser._id || '');
    if (!uid || seen.has(uid)) return;
    if (!rawUser.firstName && !rawUser.lastName && !rawUser.profileImage) return;
    seen.add(uid);
    list.push(rawUser);
  };

  if (Array.isArray(broadcast.reactions)) {
    for (let i = broadcast.reactions.length - 1; i >= 0; i -= 1) {
      pushUser(broadcast.reactions[i]?.user);
    }
  }
  if (Array.isArray(broadcast.likes)) {
    for (let i = broadcast.likes.length - 1; i >= 0; i -= 1) {
      pushUser(broadcast.likes[i]);
    }
  }

  return list;
};

const getReactionSummary = (broadcast) => {
  const counts = { like: 0, heart: 0, laugh: 0, sad: 0, angry: 0 };
  if (broadcast?.reactionCounts) {
    REACTION_OPTIONS.forEach(({ type }) => {
      counts[type] = Number(broadcast.reactionCounts[type] || 0);
    });
  } else if (Array.isArray(broadcast?.reactions) && broadcast.reactions.length > 0) {
    broadcast.reactions.forEach((r) => {
      if (r?.type && counts[r.type] !== undefined) counts[r.type] += 1;
    });
  } else if ((broadcast?.likesCount || 0) > 0) {
    counts.like = broadcast.likesCount;
  }

  const activeReactions = REACTION_OPTIONS
    .filter((opt) => counts[opt.type] > 0)
    .sort((a, b) => counts[b.type] - counts[a.type]);

  const total = activeReactions.reduce((sum, opt) => sum + counts[opt.type], 0) || broadcast?.likesCount || 0;
  return { counts, activeReactions, total };
};

function Broadcasts() {
  const { hasPermission, user } = useAuth();
  const [broadcasts, setBroadcasts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [expandedBroadcastId, setExpandedBroadcastId] = useState(null);
  const [commentText, setCommentText] = useState({});
  const [commentsByBroadcast, setCommentsByBroadcast] = useState({});
  const [loadingComments, setLoadingComments] = useState({});
  const [postingComment, setPostingComment] = useState({});
  const [mailingIds, setMailingIds] = useState({});
  const [adminView, setAdminView] = useState(false);
  const [allComments, setAllComments] = useState([]);
  const [commentStats, setCommentStats] = useState(null);
  const [editingBroadcast, setEditingBroadcast] = useState(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [formData, setFormData] = useState(INITIAL_ANNOUNCEMENT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [branches, setBranches] = useState([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [showAudienceDd, setShowAudienceDd] = useState(false);
  const [audienceSearch, setAudienceSearch] = useState('');
  const audienceRef = useRef(null);
  const attachmentInputRef = useRef(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [dateRangeFilter, setDateRangeFilter] = useState({ startDate: '', endDate: '' });
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectingEnd, setSelectingEnd] = useState(false);
  const datePickerRef = useRef(null);
  const [hoveredReactKey, setHoveredReactKey] = useState(null);
  const reactHoverTimeoutRef = useRef(null);
  const [animatingReacts, setAnimatingReacts] = useState({});
  const [openMenuId, setOpenMenuId] = useState(null);
  const [openPinnedMenuId, setOpenPinnedMenuId] = useState(null);
  const [viewPostBroadcast, setViewPostBroadcast] = useState(null);
  const [announcementPage, setAnnouncementPage] = useState(1);
  const announcementListRef = useRef(null);
  const hydratedReactorsRef = useRef({});
  // Likers/Reactions modal state
  const [likersModal, setLikersModal] = useState({ open: false, likers: [], loading: false, broadcastTitle: '', activeFilter: 'all' });

  const isAdmin = useCallback(() => {
    return user && user.role && (user.role.name === 'Admin' || user.role.name === 'HR Manager');
  }, [user]);

  const canCreate = hasPermission('broadcasts', 'create');
  const canUpdate = hasPermission('broadcasts', 'update');
  const canDelete = hasPermission('broadcasts', 'delete');

  const fetchBroadcasts = useCallback(async () => {
    try {
      setLoading(true);
      let response;
      if (adminView && isAdmin()) {
        response = await api.get('/broadcasts/admin/all');
      } else {
        // NO pagination params = backend returns lightweight array (no comments loaded)
        response = await api.get('/broadcasts');
      }
      
      // Handle both response formats for robustness
      let broadcastsData;
      if (response.data && response.data.broadcasts && Array.isArray(response.data.broadcasts)) {
        // Paginated response: { broadcasts: [], pagination: {} }
        broadcastsData = response.data.broadcasts;
      } else if (Array.isArray(response.data)) {
        // Legacy array response (expected format)
        broadcastsData = response.data;
      } else {
        console.error('[Broadcasts] Unexpected API response format:', response.data);
        broadcastsData = [];
      }
      
      // Merge any cached hydrated reactor profiles immediately to prevent count-only flicker
      const mergedBroadcasts = broadcastsData.map((b) => {
        if (getReactorUsers(b).length > 0) {
          hydratedReactorsRef.current[b._id] = b.reactions;
          return b;
        }
        const cachedReactions = hydratedReactorsRef.current[b._id];
        if (Array.isArray(cachedReactions) && cachedReactions.length > 0) {
          return { ...b, reactions: cachedReactions };
        }
        return b;
      });

      setBroadcasts(mergedBroadcasts);

      // Hydrate reactor user profiles if backend response did not populate reactions/likes yet
      const needsReactorHydration = mergedBroadcasts.filter(
        (b) => getReactionSummary(b).total > 0 && getReactorUsers(b).length === 0
      );
      if (needsReactorHydration.length > 0) {
        Promise.all(
          needsReactorHydration.map(async (b) => {
            try {
              const likesRes = await api.get(`/broadcasts/${b._id}/likes`);
              const likers = Array.isArray(likesRes.data) ? likesRes.data : [];
              return { id: b._id, likers };
            } catch (_) {
              return { id: b._id, likers: [] };
            }
          })
        ).then((hydrated) => {
          const map = new Map(hydrated.filter((h) => h.likers.length > 0).map((h) => [h.id, h.likers]));
          if (map.size === 0) return;
          setBroadcasts((prev) =>
            prev.map((item) => {
              const likers = map.get(item._id);
              if (!likers) return item;
              const populatedReactions = likers.map((u) => ({
                user: {
                  _id: u._id,
                  firstName: u.firstName || '',
                  lastName: u.lastName || '',
                  profileImage: u.profileImage || '',
                },
                type: u.reactionType || 'like',
              }));
              hydratedReactorsRef.current[item._id] = populatedReactions;
              return {
                ...item,
                reactions: populatedReactions,
                likes: likers,
              };
            })
          );
        });
      }

      // Mark all broadcasts as viewed (only for regular view)
      if (!adminView) {
        broadcastsData.forEach(async (broadcast) => {
          try {
            await api.post(`/broadcasts/${broadcast._id}/view`);
          } catch (err) {
            // Silently fail
          }
        });
      }
    } catch (error) {
      console.error('[Broadcasts] Error fetching broadcasts:', error);
      setBroadcasts([]);
    } finally {
      setLoading(false);
    }
  }, [adminView, isAdmin]);

  const fetchAllComments = useCallback(async () => {
    try {
      const response = await api.get('/broadcasts/admin/comments/all');
      setAllComments(response.data);
    } catch (error) {
      console.error('Error fetching all comments:', error);
    }
  }, []);

  const fetchCommentStats = useCallback(async () => {
    try {
      const response = await api.get('/broadcasts/admin/comments/stats');
      setCommentStats(response.data);
    } catch (error) {
      console.error('Error fetching comment stats:', error);
    }
  }, []);

  const fetchBranches = useCallback(async () => {
    try {
      setBranchesLoading(true);
      const response = await api.get('/branches');
      setBranches(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      console.error('[Broadcasts] Error fetching branches:', error);
    } finally {
      setBranchesLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBranches();
    const handleBranchesUpdated = () => fetchBranches();
    const handleStorage = (evt) => {
      if (evt.key === 'branchesUpdatedAt') fetchBranches();
    };
    window.addEventListener('branches:updated', handleBranchesUpdated);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('branches:updated', handleBranchesUpdated);
      window.removeEventListener('storage', handleStorage);
    };
  }, [fetchBranches]);

  useEffect(() => {
    if (!showAudienceDd) return undefined;
    const handleOutside = (e) => {
      if (audienceRef.current && !audienceRef.current.contains(e.target)) {
        setShowAudienceDd(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showAudienceDd]);

  useEffect(() => {
    if (isAdmin()) {
      fetchCommentStats();
    }
  }, [isAdmin, fetchCommentStats]);

  useEffect(() => {
    if (adminView && isAdmin()) {
      fetchAllComments();
    }
    fetchBroadcasts(); // Fetches on mount and whenever switching admin/feed views
  }, [adminView, fetchBroadcasts, isAdmin, fetchAllComments]);

  useEffect(() => {
    const handleClickOutside = () => {
      setOpenMenuId(null);
      setOpenPinnedMenuId(null);
    };
    if (openMenuId || openPinnedMenuId) {
      document.addEventListener('click', handleClickOutside);
    }
    return () => document.removeEventListener('click', handleClickOutside);
  }, [openMenuId, openPinnedMenuId]);

  const handleOpenCreateModal = () => {
    setFormData(INITIAL_ANNOUNCEMENT_FORM);
    setShowAudienceDd(false);
    setAudienceSearch('');
    fetchBranches();
    setShowModal(true);
  };

  const buildAnnouncementPayload = () => {
    const selectedBranchIds = Array.isArray(formData.targetBranches)
      ? formData.targetBranches.map((b) => String(b?._id || b || '').trim()).filter(Boolean)
      : [];

    const basePayload = {
      title: formData.title.trim(),
      message: formData.message.trim(),
      priority: formData.priority,
      category: formData.category || 'General',
      targetRoles: ['ALL'],
      targetDepartments: ['ALL'],
      targetBranches: selectedBranchIds,
      sendInAppNotification: Boolean(formData.sendInAppNotification),
      sendEmailNotification: Boolean(formData.sendEmailNotification),
      allowComments: Boolean(formData.allowComments),
      ...(formData.removeAttachment ? { removeAttachment: true } : {}),
    };

    if (!formData.attachmentFile) {
      return basePayload;
    }

    const fd = new FormData();
    fd.append('title', basePayload.title);
    fd.append('message', basePayload.message);
    fd.append('priority', basePayload.priority);
    fd.append('category', basePayload.category);
    fd.append('targetRoles', JSON.stringify(basePayload.targetRoles));
    fd.append('targetDepartments', JSON.stringify(basePayload.targetDepartments));
    fd.append('targetBranches', JSON.stringify(basePayload.targetBranches));
    fd.append('sendInAppNotification', String(basePayload.sendInAppNotification));
    fd.append('sendEmailNotification', String(basePayload.sendEmailNotification));
    fd.append('allowComments', String(basePayload.allowComments));
    fd.append('attachment', formData.attachmentFile);
    if (basePayload.removeAttachment) {
      fd.append('removeAttachment', 'true');
    }
    return fd;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      alert('Announcement title is required.');
      return;
    }
    if (!formData.message.trim()) {
      alert('Announcement details are required.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildAnnouncementPayload();
      await api.post('/broadcasts', payload);
      setShowModal(false);
      setFormData(INITIAL_ANNOUNCEMENT_FORM);
      fetchBroadcasts();
    } catch (error) {
      alert(error.response?.data?.message || 'Error creating broadcast');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (broadcast) => {
    setEditingBroadcast(broadcast);
    const editableMessage = hasHtmlMarkup(broadcast.message)
      ? stripAnnouncementHtml(broadcast.message)
      : (broadcast.message || '');
    const initialBranches = Array.isArray(broadcast.targetBranches)
      ? broadcast.targetBranches.map((tb) => String(tb?._id || tb || '').trim()).filter(Boolean)
      : [];
    setFormData({
      title: broadcast.title || '',
      message: editableMessage,
      priority: broadcast.priority || 'medium',
      category: broadcast.category || 'General',
      targetBranches: initialBranches,
      sendInAppNotification: broadcast.sendInAppNotification !== undefined ? broadcast.sendInAppNotification : true,
      sendEmailNotification: Boolean(broadcast.sendEmailNotification),
      allowComments: broadcast.allowComments !== undefined ? broadcast.allowComments : true,
      attachmentFile: null,
      existingAttachment: broadcast.attachment?.filename ? broadcast.attachment : null,
      removeAttachment: false,
    });
    setShowAudienceDd(false);
    setAudienceSearch('');
    fetchBranches();
    setShowEditModal(true);
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      alert('Announcement title is required.');
      return;
    }
    if (!formData.message.trim()) {
      alert('Announcement details are required.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildAnnouncementPayload();
      await api.put(`/broadcasts/${editingBroadcast._id}`, payload);
      setShowEditModal(false);
      setEditingBroadcast(null);
      setFormData(INITIAL_ANNOUNCEMENT_FORM);
      fetchBroadcasts();
    } catch (error) {
      alert(error.response?.data?.message || 'Error updating broadcast');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadAttachment = async (broadcast) => {
    if (!broadcast?._id || !broadcast?.attachment?.filename) return;
    try {
      const response = await api.get(`/broadcasts/${broadcast._id}/attachment`, { responseType: 'blob' });
      const blobUrl = window.URL.createObjectURL(new Blob([response.data], { type: broadcast.attachment.mimetype || 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = blobUrl;
      link.setAttribute('download', broadcast.attachment.filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      alert('Unable to download attachment right now.');
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this broadcast?')) {
      try {
        await api.delete(`/broadcasts/${id}`);
        fetchBroadcasts();
      } catch (error) {
        alert('Error deleting broadcast');
      }
    }
  };

  const fetchCommentsForBroadcast = useCallback(async (broadcastId) => {
    if (!broadcastId) return;
    setLoadingComments(prev => ({ ...prev, [broadcastId]: true }));
    try {
      const response = await api.get(`/broadcasts/${broadcastId}/comments`);
      const fetched = Array.isArray(response.data) ? response.data : [];
      setCommentsByBroadcast(prev => ({ ...prev, [broadcastId]: fetched }));
      setBroadcasts(prev => prev.map(b =>
        b._id === broadcastId ? { ...b, comments: fetched, commentsCount: fetched.length } : b
      ));
    } catch (error) {
      console.error('Error fetching comments for broadcast:', error);
    } finally {
      setLoadingComments(prev => ({ ...prev, [broadcastId]: false }));
    }
  }, []);

  const handleToggleComments = (broadcastId) => {
    if (expandedBroadcastId === broadcastId) {
      setExpandedBroadcastId(null);
    } else {
      setExpandedBroadcastId(broadcastId);
      fetchCommentsForBroadcast(broadcastId);
    }
  };

  const handleOpenViewPost = (broadcast) => {
    setViewPostBroadcast(broadcast);
    if (broadcast?._id) {
      fetchCommentsForBroadcast(broadcast._id);
    }
  };

  const getEngagementDisabledLabel = (broadcast) => {
    const actor = broadcast?.engagementDisabledBy || broadcast?.createdBy;
    const username = [actor?.firstName, actor?.lastName].filter(Boolean).join(' ').trim() || 'Admin';
    return `${username} turned off comments and reacts`;
  };

  const handleAddComment = async (broadcastId) => {
    const targetBroadcast = broadcasts.find(b => b._id === broadcastId);
    if (targetBroadcast?.allowComments === false) {
      return;
    }
    const comment = commentText[broadcastId]?.trim();
    if (!comment) {
      alert('Comment cannot be empty');
      return;
    }
    if (postingComment[broadcastId]) return;

    setPostingComment(prev => ({ ...prev, [broadcastId]: true }));
    try {
      const res = await api.post(`/broadcasts/${broadcastId}/comments`, { comment });
      const createdComment = res.data;

      setCommentText(prev => ({ ...prev, [broadcastId]: '' }));

      // Immediately update local comments cache & count so comment appears instantaneously
      if (createdComment && createdComment._id) {
        setCommentsByBroadcast(prev => {
          const existing = prev[broadcastId] || broadcasts.find(b => b._id === broadcastId)?.comments || [];
          const next = [...existing, createdComment];
          return { ...prev, [broadcastId]: next };
        });
        setBroadcasts(prev => prev.map(b => {
          if (b._id !== broadcastId) return b;
          const existing = b.comments || [];
          const nextComments = [...existing, createdComment];
          return {
            ...b,
            comments: nextComments,
            commentsCount: Math.max((b.commentsCount || 0) + 1, nextComments.length)
          };
        }));
      } else {
        await fetchCommentsForBroadcast(broadcastId);
      }
    } catch (error) {
      alert('Error adding comment');
    } finally {
      setPostingComment(prev => ({ ...prev, [broadcastId]: false }));
    }
  };

  const handleDeleteComment = async (broadcastId, commentId) => {
    if (window.confirm('Delete this comment?')) {
      try {
        if (isAdmin()) {
          await api.delete(`/broadcasts/admin/comments/${commentId}`);
        } else {
          await api.delete(`/broadcasts/${broadcastId}/comments/${commentId}`);
        }
        setCommentsByBroadcast(prev => {
          const existing = prev[broadcastId] || [];
          const next = existing.filter(c => c._id !== commentId);
          return { ...prev, [broadcastId]: next };
        });
        setBroadcasts(prev => prev.map(b => {
          if (b._id !== broadcastId) return b;
          const nextComments = (b.comments || []).filter(c => c._id !== commentId);
          return {
            ...b,
            comments: nextComments,
            commentsCount: Math.max(0, (b.commentsCount || 1) - 1)
          };
        }));
        if (adminView) {
          fetchAllComments();
        }
      } catch (error) {
        alert('Error deleting comment');
      }
    }
  };

  const toggleAdminView = () => {
    setAdminView(!adminView);
    setExpandedBroadcastId(null);
  };

  const getPriorityBadge = (priority) => {
    const badges = {
      low: 'badge-info',
      medium: 'badge-warning',
      high: 'badge-danger'
    };
    return badges[priority] || 'badge-info';
  };

  const getPriorityColor = (priority) => {
    const colors = {
      high: '#f87171',
      medium: '#60a5fa',
      low: '#34d399'
    };
    return colors[priority] || '#60a5fa';
  };

  const handleReactMouseEnter = (key) => {
    if (reactHoverTimeoutRef.current) {
      clearTimeout(reactHoverTimeoutRef.current);
      reactHoverTimeoutRef.current = null;
    }
    setHoveredReactKey(key);
  };

  const handleReactMouseLeave = () => {
    if (reactHoverTimeoutRef.current) clearTimeout(reactHoverTimeoutRef.current);
    reactHoverTimeoutRef.current = setTimeout(() => {
      setHoveredReactKey(null);
    }, 180);
  };

  const handleReaction = async (broadcastId, explicitType = null) => {
    const currentUserId = user?._id || user?.id;
    const targetBroadcast = broadcasts.find(b => b._id === broadcastId);
    if (targetBroadcast?.allowComments === false) {
      return;
    }
    const currentType = getUserReactionType(targetBroadcast, currentUserId);

    // Determine next reaction type
    const nextType = explicitType
      ? (currentType === explicitType ? null : explicitType)
      : (currentType ? null : 'heart');

    // Close hover tray immediately after clicking an emoji
    setHoveredReactKey(null);

    if (nextType) {
      setAnimatingReacts(prev => ({ ...prev, [broadcastId]: nextType }));
      setTimeout(() => {
        setAnimatingReacts(prev => {
          const n = { ...prev };
          delete n[broadcastId];
          return n;
        });
      }, 700);
    }

    try {
      // Optimistic update for instant feedback
      setBroadcasts(prev => prev.map(b => {
        if (b._id !== broadcastId) return b;
        const uidStr = String(currentUserId || '');
        const existingReactions = Array.isArray(b.reactions) && b.reactions.length > 0
          ? [...b.reactions]
          : (b.likes || []).map(id => ({ user: id, type: 'like' }));

        const filtered = existingReactions.filter(r => String(r?.user?._id || r?.user || '') !== uidStr);
        const optimisticUser = {
          _id: currentUserId,
          firstName: user?.firstName || '',
          lastName: user?.lastName || '',
          profileImage: user?.profileImage || ''
        };
        const updatedReactions = nextType ? [...filtered, { user: optimisticUser, type: nextType }] : filtered;
        const nextCounts = { like: 0, heart: 0, laugh: 0, sad: 0, angry: 0 };
        updatedReactions.forEach(r => {
          if (r?.type && nextCounts[r.type] !== undefined) nextCounts[r.type] += 1;
        });

        return {
          ...b,
          reactions: updatedReactions,
          reactionCounts: nextCounts,
          likes: updatedReactions.map(r => r.user),
          likesCount: updatedReactions.length
        };
      }));

      const res = await api.post(`/broadcasts/${broadcastId}/react`, explicitType ? { type: explicitType } : {});
      if (res.data) {
        setBroadcasts(prev => prev.map(b => {
          if (b._id !== broadcastId) return b;
          const knownUsers = new Map();
          (b.reactions || []).forEach(r => {
            if (r?.user && typeof r.user === 'object' && r.user._id) {
              knownUsers.set(String(r.user._id), r.user);
            }
          });
          if (currentUserId) {
            knownUsers.set(String(currentUserId), {
              _id: currentUserId,
              firstName: user?.firstName || '',
              lastName: user?.lastName || '',
              profileImage: user?.profileImage || ''
            });
          }
          const mergedReactions = Array.isArray(res.data.reactions)
            ? res.data.reactions.map(r => {
                if (r?.user && typeof r.user === 'object') return r;
                const uid = String(r?.user || '');
                return { ...r, user: knownUsers.get(uid) || r.user };
              })
            : b.reactions;
          hydratedReactorsRef.current[broadcastId] = mergedReactions;
          return {
            ...b,
            reactions: mergedReactions,
            reactionCounts: res.data.reactionCounts ?? b.reactionCounts,
            likesCount: res.data.likesCount ?? b.likesCount
          };
        }));
      }
    } catch (error) {
      console.error('Error adding reaction:', error);
      fetchBroadcasts(); // Revert on error
    }
  };

  const handleShowLikers = async (broadcastId, broadcastTitle) => {
    setLikersModal({ open: true, likers: [], loading: true, broadcastTitle, activeFilter: 'all' });
    try {
      const res = await api.get(`/broadcasts/${broadcastId}/likes`);
      setLikersModal({ open: true, likers: res.data, loading: false, broadcastTitle, activeFilter: 'all' });
    } catch (err) {
      setLikersModal({ open: true, likers: [], loading: false, broadcastTitle, activeFilter: 'all' });
    }
  };

  const renderReactionStats = (broadcast) => {
    const { activeReactions, total } = getReactionSummary(broadcast);
    const currentUserReaction = getUserReactionType(broadcast, user?._id || user?.id);
    const reactors = getReactorUsers(broadcast);
    const leadUser = reactors[0];
    const secondUser = reactors[1];
    const leadName = leadUser ? `${leadUser.firstName || ''} ${leadUser.lastName || ''}`.trim() : '';
    const secondName = secondUser ? `${secondUser.firstName || ''} ${secondUser.lastName || ''}`.trim() : '';
    const othersCount = Math.max(0, total - 1);

    const renderInstaReactionText = () => {
      if (total === 0) {
        return <span className="stat-reaction-copy">0</span>;
      }
      if (!leadName) {
        return (
          <span className="stat-reaction-copy">
            <strong className="stat-reaction-strong">{total.toLocaleString('en-IN')}</strong>
          </span>
        );
      }
      if (total === 1) {
        return (
          <span className="stat-reaction-copy">
            <strong className="stat-reaction-strong">{leadName}</strong>
          </span>
        );
      }
      if (total === 2 && secondName) {
        return (
          <span className="stat-reaction-copy">
            <strong className="stat-reaction-strong">{leadName}</strong> and{' '}
            <strong className="stat-reaction-strong">{secondName}</strong>
          </span>
        );
      }
      return (
        <span className="stat-reaction-copy">
          <strong className="stat-reaction-strong">{leadName}</strong> and{' '}
          <strong className="stat-reaction-strong">
            {othersCount.toLocaleString('en-IN')} {othersCount === 1 ? 'other' : 'others'}
          </strong>
        </span>
      );
    };

    return (
      <span
        className="stat-reactions"
        style={{ cursor: total > 0 ? 'pointer' : 'default' }}
        onClick={() => total > 0 && handleShowLikers(broadcast._id, broadcast.title)}
        title={total > 0 ? 'See all reactions' : ''}
      >
        {total > 0 && activeReactions.length > 0 ? (
          <span className="stat-emoji-stack" aria-hidden="true">
            {activeReactions.slice(0, 3).map((r, idx) => (
              <span key={r.type} className="stat-emoji-chip" style={{ zIndex: 8 - idx }}>
                <ReactionIcon type={r.type} size={17} />
              </span>
            ))}
          </span>
        ) : total === 0 ? (
          <svg width="13" height="13" viewBox="0 0 24 24" fill={currentUserReaction ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
            <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/>
            <path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>
          </svg>
        ) : null}
        {total > 0 && reactors.length > 0 && (
          <span className="stat-avatar-stack" aria-hidden="true">
            {reactors.slice(0, 3).map((reactor, idx) => (
              <UserAvatar
                key={reactor._id || idx}
                user={reactor}
                size={21}
                className="stat-avatar-item"
                style={{ zIndex: 6 - idx }}
              />
            ))}
          </span>
        )}
        {renderInstaReactionText()}
      </span>
    );
  };

  const renderReactControl = (broadcast, contextPrefix) => {
    const hoverKey = `${contextPrefix}-${broadcast._id}`;
    const isTrayOpen = hoveredReactKey === hoverKey;
    const currentUserReaction = getUserReactionType(broadcast, user?._id || user?.id);
    const activeOpt = currentUserReaction ? getReactionOption(currentUserReaction) : null;
    const isAnimating = Boolean(animatingReacts[broadcast._id]);

    return (
      <div
        className="react-picker-wrapper"
        onMouseEnter={() => handleReactMouseEnter(hoverKey)}
        onMouseLeave={handleReactMouseLeave}
      >
        {isTrayOpen && (
          <div className="react-emoji-popover" role="toolbar" aria-label="Choose reaction">
            {REACTION_OPTIONS.map((opt, idx) => {
              const isSelected = currentUserReaction === opt.type;
              return (
                <button
                  key={opt.type}
                  type="button"
                  className={`react-emoji-option${isSelected ? ' is-selected' : ''}`}
                  style={{ animationDelay: `${idx * 28}ms` }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReaction(broadcast._id, opt.type);
                  }}
                  aria-label={opt.label}
                >
                  <span className="react-emoji-tooltip">{opt.label}</span>
                  <span className="react-emoji-char">
                    <ReactionIcon type={opt.type} size={28} />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className={`action-btn react-btn${activeOpt ? ` is-reacted is-reacted--${activeOpt.type}` : ''}${isAnimating ? ' is-animating' : ''}`}
          style={activeOpt ? {
            background: activeOpt.bg,
            color: activeOpt.color,
            borderColor: activeOpt.border
          } : undefined}
          onClick={() => handleReaction(broadcast._id)}
        >
          <span className="react-icon">
            {isAnimating && (
              <span className="react-burst" aria-hidden="true">
                <span className="burst-particle burst-particle--1"></span>
                <span className="burst-particle burst-particle--2"></span>
                <span className="burst-particle burst-particle--3"></span>
                <span className="burst-particle burst-particle--4"></span>
                <span className="burst-particle burst-particle--5"></span>
                <span className="burst-particle burst-particle--6"></span>
              </span>
            )}
            {activeOpt ? (
              <span className="react-btn-emoji">
                <ReactionIcon type={activeOpt.type} size={18} />
              </span>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
              </svg>
            )}
          </span>
          <span className={activeOpt ? 'react-btn-label--reacted' : undefined}>{activeOpt ? activeOpt.label : 'React'}</span>
        </button>
      </div>
    );
  };

  const renderCommentsPanel = (broadcast, isFullPage = false) => {
    if (broadcast?.allowComments === false) {
      return (
        <div className="bc-comments-locked-banner">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
          <span>{getEngagementDisabledLabel(broadcast)}</span>
        </div>
      );
    }
    const commentsList = commentsByBroadcast[broadcast._id] || broadcast.comments || [];
    const totalCount = commentsByBroadcast[broadcast._id]?.length ?? broadcast.comments?.length ?? broadcast.commentsCount ?? 0;
    const isLoadingList = Boolean(loadingComments[broadcast._id]);
    const isPosting = Boolean(postingComment[broadcast._id]);
    const currentUserId = String(user?._id || user?.id || '');

    return (
      <div className={isFullPage ? 'vp-comments-section' : 'comments-section'}>
        <h4 className={isFullPage ? 'vp-comments-title' : 'comments-title'}>
          Comments ({totalCount})
        </h4>
        {(isLoadingList || commentsList.length > 0 || isFullPage) && (
          <div className={isFullPage ? 'vp-comments-list' : 'comments-list'}>
            {isLoadingList && commentsList.length === 0 ? (
              <p className="vp-no-comments">Loading comments...</p>
            ) : commentsList.length > 0 ? (
              commentsList.map(comment => {
                const firstName = comment.commentedBy?.firstName || 'User';
                const lastName = comment.commentedBy?.lastName || '';
                const fullName = `${firstName} ${lastName}`.trim();
                const isOwnComment = String(comment.commentedBy?._id || comment.commentedBy || '') === currentUserId;
                const canRemoveComment = isAdmin() || (canDelete && isOwnComment);

                return (
                  <div key={comment._id} className="comment-item">
                    <UserAvatar
                      user={typeof comment.commentedBy === 'object' ? comment.commentedBy : null}
                      name={fullName}
                      title={fullName}
                      className="comment-avatar"
                      style={{ width: undefined, height: undefined, fontSize: undefined }}
                      fallback={
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
                          <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
                        </svg>
                      }
                    />
                    <div className="comment-content">
                      <strong className="comment-author">{firstName}:</strong>
                      <span className="comment-text">{comment.comment}</span>
                      {canRemoveComment && (
                        <button
                          type="button"
                          className="comment-delete-btn"
                          title="Delete comment"
                          onClick={() => handleDeleteComment(broadcast._id, comment._id)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              isFullPage && <p className="vp-no-comments">No comments yet. Be the first to comment!</p>
            )}
          </div>
        )}
        <div className="comment-input-wrap" style={isFullPage ? { marginTop: 12 } : undefined}>
          <input
            type="text"
            className="comment-input"
            placeholder="Add a comment..."
            value={commentText[broadcast._id] || ''}
            onChange={(e) => setCommentText({ ...commentText, [broadcast._id]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleAddComment(broadcast._id);
              }
            }}
            disabled={isPosting}
          />
          <button
            type="button"
            className="btn-post-comment"
            onClick={() => handleAddComment(broadcast._id)}
            disabled={isPosting}
          >
            <span>{isPosting ? 'Posting...' : 'Post'}</span>
          </button>
        </div>
      </div>
    );
  };

  const handleShare = async (broadcastOrId) => {
    const broadcastObj = typeof broadcastOrId === 'object' ? broadcastOrId : broadcasts.find(b => b._id === broadcastOrId);
    const broadcastId = broadcastObj?._id || broadcastOrId;
    if (!broadcastId || mailingIds[broadcastId]) return;

    const titleText = broadcastObj?.title ? `"${broadcastObj.title}"` : 'this announcement';
    const branchTargets = Array.isArray(broadcastObj?.targetBranches) ? broadcastObj.targetBranches : [];
    const targetNames = branchTargets
      .map((tb) => (typeof tb === 'object' ? tb.branchName : branches.find((b) => b._id === tb)?.branchName))
      .filter(Boolean);
    const audienceText = targetNames.length > 0
      ? `active employees in ${targetNames.join(', ')}`
      : 'all active employees';

    if (!window.confirm(`Send ${titleText} via email to ${audienceText}?`)) {
      return;
    }

    setMailingIds(prev => ({ ...prev, [broadcastId]: true }));
    try {
      const response = await api.post(`/broadcasts/${broadcastId}/share`);
      alert(response.data?.message || 'Announcement email sent to all active employees.');
      fetchBroadcasts();
    } catch (error) {
      console.error('Error sending announcement email:', error);
      alert(error.response?.data?.message || 'Unable to send announcement emails right now. Please try again.');
    } finally {
      setMailingIds(prev => ({ ...prev, [broadcastId]: false }));
    }
  };

  const handleTogglePin = async (broadcast) => {
    try {
      const nextPriority = broadcast.priority === 'high' ? 'medium' : 'high';
      await api.put(`/broadcasts/${broadcast._id}`, { priority: nextPriority });
      fetchBroadcasts();
    } catch (error) {
      alert('Error updating pin status');
    }
  };

  const filteredBroadcasts = broadcasts.filter(b => {
    const creatorName = `${b.createdBy?.firstName || ''} ${b.createdBy?.lastName || ''}`.toLowerCase();
    const plainMessage = stripAnnouncementHtml(b.message).toLowerCase();
    const matchesSearch = b.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      plainMessage.includes(searchTerm.toLowerCase()) ||
      creatorName.includes(searchTerm.toLowerCase());
    const matchesPriority = priorityFilter ? b.priority === priorityFilter : true;

    let matchesDate = true;
    if (dateRangeFilter.startDate || dateRangeFilter.endDate) {
      const bDate = new Date(b.createdAt);
      const effectiveStart = dateRangeFilter.startDate || dateRangeFilter.endDate;
      const effectiveEnd = dateRangeFilter.endDate || dateRangeFilter.startDate;
      const startObj = parseLocalISODate(effectiveStart);
      const endObj = parseLocalISODate(effectiveEnd);
      if (startObj && endObj) {
        startObj.setHours(0, 0, 0, 0);
        endObj.setHours(23, 59, 59, 999);
        matchesDate = bDate >= startObj && bDate <= endObj;
      }
    }

    return matchesSearch && matchesPriority && matchesDate;
  });

  useEffect(() => {
    if (!showDatePicker) return undefined;
    const handleOutside = (e) => {
      if (datePickerRef.current && !datePickerRef.current.contains(e.target)) {
        setShowDatePicker(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setShowDatePicker(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showDatePicker]);

  const handleCalendarDayClick = (dayISO) => {
    if (!selectingEnd || !dateRangeFilter.startDate) {
      setDateRangeFilter({ startDate: dayISO, endDate: dayISO });
      setSelectingEnd(true);
      return;
    }
    if (dayISO < dateRangeFilter.startDate) {
      setDateRangeFilter({ startDate: dayISO, endDate: dateRangeFilter.startDate });
    } else {
      setDateRangeFilter({ startDate: dateRangeFilter.startDate, endDate: dayISO });
    }
    setSelectingEnd(false);
  };

  const applyDatePreset = (preset) => {
    const now = new Date();
    const todayISO = toLocalISODate(now);
    if (preset === 'today') {
      setDateRangeFilter({ startDate: todayISO, endDate: todayISO });
      setPickerMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    } else if (preset === 'week') {
      const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      setDateRangeFilter({ startDate: toLocalISODate(weekStart), endDate: todayISO });
      setPickerMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    } else if (preset === 'month') {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      setDateRangeFilter({ startDate: toLocalISODate(monthStart), endDate: toLocalISODate(monthEnd) });
      setPickerMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    } else {
      setDateRangeFilter({ startDate: '', endDate: '' });
    }
    setSelectingEnd(false);
  };

  const calendarDays = (() => {
    const year = pickerMonth.getFullYear();
    const month = pickerMonth.getMonth();
    const firstDayWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDayWeekday; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push(toLocalISODate(new Date(year, month, d)));
    }
    return cells;
  })();

  const todayISOString = toLocalISODate(new Date());
  const hasActiveDateFilter = Boolean(dateRangeFilter.startDate || dateRangeFilter.endDate);

  const pinnedBroadcasts = filteredBroadcasts.filter(b => b.priority === 'high');
  const announcementsPerPage = 10;
  const totalAnnouncementPages = Math.max(1, Math.ceil(filteredBroadcasts.length / announcementsPerPage));
  const paginatedAnnouncements = filteredBroadcasts.slice(
    (announcementPage - 1) * announcementsPerPage,
    announcementPage * announcementsPerPage
  );

  const handleAnnouncementPageChange = (nextPage) => {
    const page = Math.min(Math.max(nextPage, 1), totalAnnouncementPages);
    setAnnouncementPage(page);
    if (announcementListRef.current) {
      announcementListRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (announcementPage > totalAnnouncementPages) {
      setAnnouncementPage(totalAnnouncementPages);
    }
  }, [announcementPage, totalAnnouncementPages]);

  useEffect(() => {
    setAnnouncementPage(1);
  }, [dateRangeFilter.startDate, dateRangeFilter.endDate, searchTerm, priorityFilter]);

  useEffect(() => {
    if (!viewPostBroadcast) return;
    const index = broadcasts.findIndex((b) => b._id === viewPostBroadcast._id);
    if (index === -1) return;
    const targetPage = Math.floor(index / announcementsPerPage) + 1;
    if (targetPage !== announcementPage) {
      setAnnouncementPage(targetPage);
    }
  }, [viewPostBroadcast, broadcasts, announcementsPerPage, announcementPage]);

  return (
    <div className="broadcast-page-wrapper">
      {/* Main Content Area - hidden when viewing a post */}
      {!viewPostBroadcast && <><div className="broadcast-main-content">
        {/* Page Header */}
        <div className="page-header">
          <div className="page-title-wrap">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#111827" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
            </svg>
            <span className="page-title" style={{ color: '#111827' }}>Announcement</span>
          </div>
          <div className="page-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <NotificationBell filterType="Announcement" />
            <div className="date-picker-wrapper" ref={datePickerRef}>
              <button
                type="button"
                className={`date-filter-btn ${hasActiveDateFilter ? 'is-active' : ''}`}
                onClick={() => setShowDatePicker((prev) => !prev)}
                aria-expanded={showDatePicker}
                title="Filter announcements by date or date range"
              >
                <div className="date-filter-label">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'inherit', flexShrink: 0 }}>
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                    <line x1="16" y1="2" x2="16" y2="6"/>
                    <line x1="8" y1="2" x2="8" y2="6"/>
                    <line x1="3" y1="10" x2="21" y2="10"/>
                  </svg>
                  <span>{formatDatePillLabel(dateRangeFilter.startDate, dateRangeFilter.endDate)}</span>
                  {hasActiveDateFilter && (
                    <span
                      role="button"
                      tabIndex={0}
                      className="date-filter-clear-x"
                      title="Clear date filter"
                      onClick={(e) => {
                        e.stopPropagation();
                        applyDatePreset('clear');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          applyDatePreset('clear');
                        }
                      }}
                    >
                      ×
                    </span>
                  )}
                </div>
              </button>

              {showDatePicker && (
                <div className="date-picker-popover" role="dialog" aria-label="Announcement date picker">
                  <div className="dp-presets">
                    <button type="button" className="dp-preset-btn" onClick={() => applyDatePreset('today')}>Today</button>
                    <button type="button" className="dp-preset-btn" onClick={() => applyDatePreset('week')}>Last 7 Days</button>
                    <button type="button" className="dp-preset-btn" onClick={() => applyDatePreset('month')}>This Month</button>
                    {hasActiveDateFilter && (
                      <button type="button" className="dp-preset-btn dp-preset-clear" onClick={() => applyDatePreset('clear')}>Clear</button>
                    )}
                  </div>

                  <div className="dp-cal-header">
                    <button
                      type="button"
                      className="dp-nav-btn"
                      onClick={() => setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                      aria-label="Previous month"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="15 18 9 12 15 6" />
                      </svg>
                    </button>
                    <span className="dp-month-label">
                      {pickerMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
                    </span>
                    <button
                      type="button"
                      className="dp-nav-btn"
                      onClick={() => setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                      aria-label="Next month"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </button>
                  </div>

                  <div className="dp-weekdays">
                    {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((w) => (
                      <span key={w}>{w}</span>
                    ))}
                  </div>

                  <div className="dp-days-grid">
                    {calendarDays.map((dayISO, idx) => {
                      if (!dayISO) return <span key={`empty-${idx}`} className="dp-day-empty" />;
                      const dayNum = Number(dayISO.split('-')[2]);
                      const sDate = dateRangeFilter.startDate;
                      const eDate = dateRangeFilter.endDate || sDate;
                      const isStart = Boolean(sDate && dayISO === sDate);
                      const isEnd = Boolean(eDate && dayISO === eDate);
                      const isInRange = Boolean(sDate && eDate && dayISO > sDate && dayISO < eDate);
                      const isToday = dayISO === todayISOString;
                      return (
                        <button
                          key={dayISO}
                          type="button"
                          onClick={() => handleCalendarDayClick(dayISO)}
                          className={[
                            'dp-day-btn',
                            isToday ? 'is-today' : '',
                            isInRange ? 'is-in-range' : '',
                            (isStart || isEnd) ? 'is-selected' : '',
                          ].filter(Boolean).join(' ')}
                        >
                          {dayNum}
                        </button>
                      );
                    })}
                  </div>

                  <div className="dp-inputs-row">
                    <label className="dp-date-input-group">
                      <span>From</span>
                      <input
                        type="date"
                        value={dateRangeFilter.startDate}
                        max={dateRangeFilter.endDate || undefined}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSelectingEnd(false);
                          setDateRangeFilter((prev) => ({
                            startDate: val,
                            endDate: prev.endDate && val && prev.endDate < val ? val : prev.endDate,
                          }));
                          const parsed = parseLocalISODate(val);
                          if (parsed) setPickerMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
                        }}
                      />
                    </label>
                    <label className="dp-date-input-group">
                      <span>To</span>
                      <input
                        type="date"
                        value={dateRangeFilter.endDate}
                        min={dateRangeFilter.startDate || undefined}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSelectingEnd(false);
                          setDateRangeFilter((prev) => ({
                            startDate: prev.startDate || val,
                            endDate: val,
                          }));
                          const parsed = parseLocalISODate(val);
                          if (parsed) setPickerMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
                        }}
                      />
                    </label>
                  </div>

                  <div className="dp-footer">
                    <span className="dp-hint">
                      {selectingEnd ? 'Click end date for range' : formatDatePillLabel(dateRangeFilter.startDate, dateRangeFilter.endDate)}
                    </span>
                    <button
                      type="button"
                      className="dp-done-btn"
                      onClick={() => setShowDatePicker(false)}
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Create Announcement Section */}
        {canCreate && (
          <div className="create-announcement-box">
            <div className="user-avatar">
              <UserAvatar
                user={user}
                className="avatar-circle"
                style={{ width: undefined, height: undefined, fontSize: undefined }}
                fallback={
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
                  </svg>
                }
              />
            </div>
            <input
              type="text"
              className="create-input search-live-input"
              placeholder="Search by title or name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <div className="create-actions">
              <button className="btn-generate" onClick={handleOpenCreateModal}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="3" width="7" height="7" rx="1"/>
                  <rect x="14" y="3" width="7" height="7" rx="1"/>
                  <rect x="14" y="14" width="7" height="7" rx="1"/>
                  <rect x="3" y="14" width="7" height="7" rx="1"/>
                </svg>
                <span>Generate</span>
              </button>
            </div>
          </div>
        )}

        {/* Announcements Feed */}
        <div className="announcements-feed">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="announcement-post skeleton-card">
                <div className="post-header">
                  <div className="post-author">
                    <div className="skeleton skeleton-avatar"></div>
                    <div className="author-info">
                      <div className="skeleton skeleton-line" style={{ width: '140px', height: '13px' }}></div>
                      <div className="skeleton skeleton-line" style={{ width: '100px', height: '11px', marginTop: '6px' }}></div>
                    </div>
                  </div>
                </div>
                <div className="skeleton skeleton-line" style={{ width: '70px', height: '20px', marginBottom: '10px', borderRadius: '5px' }}></div>
                <div className="skeleton skeleton-line" style={{ width: '75%', height: '15px', marginBottom: '8px' }}></div>
                <div className="skeleton skeleton-line" style={{ width: '100%', height: '12px', marginBottom: '5px' }}></div>
                <div className="skeleton skeleton-line" style={{ width: '90%', height: '12px', marginBottom: '5px' }}></div>
                <div className="skeleton skeleton-line" style={{ width: '80%', height: '12px', marginBottom: '14px' }}></div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <div className="skeleton skeleton-btn"></div>
                  <div className="skeleton skeleton-btn"></div>
                  <div className="skeleton skeleton-btn"></div>
                  <div className="skeleton skeleton-btn"></div>
                </div>
              </div>
            ))
          ) : filteredBroadcasts.length === 0 ? (
            <div className="empty-state">
              <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M21.5 12H16c-.7 2-2 3-4 3s-3.3-1-4-3H2.5"/>
                <path d="M5.5 5.1L2 12v6c0 1.1.9 2 2 2h16a2 2 0 0 0 2-2v-6l-3.4-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.8 1.1z"/>
              </svg>
              <h3>No announcements found</h3>
              <p>Try adjusting your filters or search term.</p>
            </div>
          ) : (
            filteredBroadcasts.map((broadcast) => (
            <div key={broadcast._id} className="announcement-post">
              {/* Post Header */}
              <div className="post-header">
                <div className="post-author">
                  <UserAvatar
                    user={broadcast.createdBy}
                    className="author-avatar"
                    style={{ width: undefined, height: undefined, fontSize: undefined }}
                    fallback={
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
                      </svg>
                    }
                  />
                  <div className="author-info">
                    <h4 className="author-name">
                      {broadcast.createdBy?.firstName} {broadcast.createdBy?.lastName}
                    </h4>
                    <p className="author-meta">
                      {broadcast.createdBy?.role?.name || 'Employee'} · {new Date(broadcast.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}, {new Date(broadcast.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>
                <div className="post-menu">
                  {Array.isArray(broadcast.targetBranches) && broadcast.targetBranches.length > 0 && (
                    <span
                      className="bc-audience-feed-pill"
                      title={`Audience: ${broadcast.targetBranches.map((tb) => (typeof tb === 'object' ? tb.branchName : branches.find((b) => b._id === tb)?.branchName)).filter(Boolean).join(', ')}`}
                    >
                      {(() => {
                        const names = broadcast.targetBranches
                          .map((tb) => (typeof tb === 'object' ? tb.branchName : branches.find((b) => b._id === tb)?.branchName))
                          .filter(Boolean);
                        if (names.length === 0) return 'Selected Branches';
                        if (names.length <= 2) return names.join(', ');
                        return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
                      })()}
                    </span>
                  )}
                  <div className="post-badge post-badge--header" style={{ color: getPriorityColor(broadcast.priority) }}>
                    <span className="badge-dot" style={{ background: getPriorityColor(broadcast.priority) }} aria-hidden="true"></span>
                    {broadcast.priority ? broadcast.priority.charAt(0).toUpperCase() + broadcast.priority.slice(1) : 'Medium'}
                  </div>
                  {canUpdate && (
                    <button
                      className={`pin-btn${broadcast.priority === 'high' ? ' pin-btn--active' : ''}`}
                      title={broadcast.priority === 'high' ? 'Unpin' : 'Pin'}
                      onClick={() => handleTogglePin(broadcast)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill={broadcast.priority === 'high' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75">
                        <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                      </svg>
                    </button>
                  )}
                  {(canUpdate || canDelete) && (
                    <div className="menu-btn-wrapper">
                      <button className="menu-btn" onClick={(e) => { e.stopPropagation(); setOpenMenuId(openMenuId === broadcast._id ? null : broadcast._id); }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="12" cy="5" r="1.5"/>
                          <circle cx="12" cy="12" r="1.5"/>
                          <circle cx="12" cy="19" r="1.5"/>
                        </svg>
                      </button>
                      {openMenuId === broadcast._id && (
                        <div className="post-dropdown-menu">
                          {canUpdate && (
                            <button className="post-dropdown-item" onClick={() => { setOpenMenuId(null); handleEdit(broadcast); }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                              </svg>
                              Edit
                            </button>
                          )}
                          {canUpdate && (
                            <button className="post-dropdown-item" onClick={() => { setOpenMenuId(null); handleTogglePin(broadcast); }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                              </svg>
                              {broadcast.priority === 'high' ? 'Unpin' : 'Pin to Top'}
                            </button>
                          )}
                          {canDelete && (
                            <button className="post-dropdown-item post-dropdown-item--danger" onClick={() => { setOpenMenuId(null); handleDelete(broadcast._id); }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polyline points="3 6 5 6 21 6"/>
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                                <path d="M10 11v6"/>
                                <path d="M14 11v6"/>
                                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                              </svg>
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Post Content */}
              <div className="post-content">
                <h3 className="post-title">{broadcast.title}</h3>
                {hasHtmlMarkup(broadcast.message) ? (
                  <div
                    className="post-message post-message--rich"
                    dangerouslySetInnerHTML={{ __html: sanitizeAnnouncementHtml(broadcast.message) }}
                  />
                ) : (
                  <p className="post-message">{broadcast.message}</p>
                )}
                {broadcast.attachment?.filename && (
                  <button
                    type="button"
                    className="bc-attachment-chip"
                    onClick={() => handleDownloadAttachment(broadcast)}
                    title={`Download ${broadcast.attachment.filename}`}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
                    </svg>
                    <span>{broadcast.attachment.filename}</span>
                  </button>
                )}
              </div>

              {/* Post Stats */}
              <div className="post-stats">
                {renderReactionStats(broadcast)}
                <span
                  className="stat-engagement"
                  style={{ cursor: broadcast.allowComments === false ? 'default' : 'pointer' }}
                  onClick={() => broadcast.allowComments !== false && handleToggleComments(broadcast._id)}
                >
                  {commentsByBroadcast[broadcast._id]?.length ?? broadcast.comments?.length ?? broadcast.commentsCount ?? 0} {(commentsByBroadcast[broadcast._id]?.length ?? broadcast.comments?.length ?? broadcast.commentsCount ?? 0) === 1 ? 'Comment' : 'Comments'}
                </span>
              </div>

              {/* Post Actions */}
              <div className={`post-actions${broadcast.allowComments === false ? ' post-actions--locked' : ''}`}>
                {broadcast.allowComments === false ? (
                  <span className="bc-engagement-locked">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                    <span>{getEngagementDisabledLabel(broadcast)}</span>
                  </span>
                ) : (
                  <>
                    {renderReactControl(broadcast, 'feed')}
                    <button className="action-btn" onClick={() => handleToggleComments(broadcast._id)}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                      </svg>
                      <span>Comment</span>
                    </button>
                  </>
                )}
                <div className={broadcast.allowComments === false ? 'post-actions-trailing' : 'post-actions-inline'}>
                  {canUpdate && (
                    <button
                      type="button"
                      className="action-btn"
                      onClick={() => handleShare(broadcast)}
                      disabled={Boolean(mailingIds[broadcast._id])}
                      title="Send this announcement via email to all active employees"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                        <polyline points="22,6 12,13 2,6"/>
                      </svg>
                      <span>{mailingIds[broadcast._id] ? 'Sending...' : 'Mail'}</span>
                    </button>
                  )}
                  <button className="action-btn" onClick={() => handleOpenViewPost(broadcast)}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <span>View Full Post</span>
                  </button>
                </div>
              </div>

              {/* Fade-in / Fade-out one-by-one posted comments preview when comment box is collapsed */}
              {broadcast.allowComments !== false && expandedBroadcastId !== broadcast._id && (commentsByBroadcast[broadcast._id] || broadcast.comments)?.length > 0 && (
                <CommentTicker
                  comments={commentsByBroadcast[broadcast._id] || broadcast.comments}
                  onOpen={() => handleToggleComments(broadcast._id)}
                />
              )}

              {/* Comments Section (Simple when opened) */}
              {broadcast.allowComments !== false && expandedBroadcastId === broadcast._id && renderCommentsPanel(broadcast, false)}
            </div>
            ))
          )}
        </div>
      </div>

      {/* Right Sidebar - Pinned Announcements */}
      <div className="broadcast-sidebar-right">
        <div className="pinned-section">
          <div className="pinned-header">
            <h3>Pinned Announcement</h3>
          </div>
          <div className="pinned-list">
            {loading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="pinned-item skeleton-card">
                  <div className="pinned-author">
                    <div className="skeleton skeleton-avatar" style={{ width: '32px', height: '32px', borderRadius: '50%' }}></div>
                    <div className="pinned-info" style={{ flex: 1 }}>
                      <div className="skeleton skeleton-line" style={{ width: '110px', height: '12px', marginBottom: '6px' }}></div>
                      <div className="skeleton skeleton-line" style={{ width: '60px', height: '10px' }}></div>
                    </div>
                  </div>
                  <div className="skeleton skeleton-line" style={{ width: '70px', height: '11px', margin: '8px 0' }}></div>
                  <div className="skeleton skeleton-line" style={{ width: '90%', height: '13px', marginBottom: '6px' }}></div>
                  <div className="skeleton skeleton-line" style={{ width: '100%', height: '11px', marginBottom: '4px' }}></div>
                  <div className="skeleton skeleton-line" style={{ width: '85%', height: '11px', marginBottom: '10px' }}></div>
                  <div className="skeleton skeleton-btn" style={{ width: '80px', height: '26px', borderRadius: '6px' }}></div>
                </div>
              ))
            ) : pinnedBroadcasts.map((pin) => (
              <div key={pin._id} className="pinned-item">
                <div className="pinned-item-top">
                  <div className="pinned-author">
                    <UserAvatar
                      user={pin.createdBy}
                      className="pinned-avatar"
                      style={{ width: undefined, height: undefined, fontSize: undefined }}
                      fallback={pin.createdBy?.firstName?.charAt(0) || 'U'}
                    />
                    <div className="pinned-info">
                      <p className="pinned-name">{pin.createdBy?.firstName} {pin.createdBy?.lastName}</p>
                      <span className="pinned-badge">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="#6366f1" stroke="#6366f1" strokeWidth="1.5">
                          <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"/>
                          <line x1="12" y1="17" x2="12" y2="22"/>
                        </svg>
                        Pinned
                      </span>
                    </div>
                  </div>
                  {canUpdate && (
                    <div className="menu-btn-wrapper pinned-menu-wrapper">
                      <button
                        className="menu-btn pinned-more-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenPinnedMenuId(openPinnedMenuId === pin._id ? null : pin._id);
                        }}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="12" cy="5" r="1.5"/>
                          <circle cx="12" cy="12" r="1.5"/>
                          <circle cx="12" cy="19" r="1.5"/>
                        </svg>
                      </button>
                      {openPinnedMenuId === pin._id && (
                        <div className="post-dropdown-menu pinned-dropdown-menu">
                          <button
                            className="post-dropdown-item"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenPinnedMenuId(null);
                              handleTogglePin(pin);
                            }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
                            </svg>
                            Unpin
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="pinned-category" style={{ color: getPriorityColor(pin.priority) }}>
                  <span className="badge-dot" style={{ background: getPriorityColor(pin.priority) }} aria-hidden="true"></span>
                  {pin.priority ? pin.priority.charAt(0).toUpperCase() + pin.priority.slice(1) : 'Medium'}
                </div>
                <p className="pinned-title">{pin.title}</p>
                <p className="pinned-preview">{stripAnnouncementHtml(pin.message).substring(0, 65)}{stripAnnouncementHtml(pin.message).length > 65 ? '...' : ''}</p>
                <button className="btn-view-post" onClick={() => handleOpenViewPost(pin)} onMouseEnter={(e) => { e.currentTarget.style.color = '#1f2937'; }} onMouseLeave={(e) => { e.currentTarget.style.color = '#6b7280'; }}>
                  <span>View post &rarr;</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      </>}
      {viewPostBroadcast && (() => {
        const livePost = broadcasts.find(b => b._id === viewPostBroadcast._id) || viewPostBroadcast;
        return (
        <div className="vp-fullpage">
          <div className="vp-fullpage-inner">
            <div className="vp-layout">
              <div className="vp-card">
                {/* Header */}
                <div className="vp-card-header">
                  <div className="vp-author">
                    <UserAvatar
                      user={livePost.createdBy}
                      size={44}
                      className="author-avatar"
                      fallback={
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="white">
                          <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/>
                        </svg>
                      }
                    />
                    <div>
                      <p className="vp-author-name">{livePost.createdBy?.firstName} {livePost.createdBy?.lastName}</p>
                      <p className="vp-author-meta">
                        {livePost.createdBy?.role?.name || 'Employee'} · {new Date(livePost.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, {new Date(livePost.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                        {Array.isArray(livePost.targetBranches) && livePost.targetBranches.length > 0 && (
                          <> · Audience: {livePost.targetBranches.map((tb) => (typeof tb === 'object' ? tb.branchName : branches.find((b) => b._id === tb)?.branchName)).filter(Boolean).join(', ')}</>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="vp-badge" style={{ color: getPriorityColor(livePost.priority) }}>
                    <span className="badge-dot" style={{ background: getPriorityColor(livePost.priority) }} aria-hidden="true"></span>
                    {livePost.priority ? livePost.priority.charAt(0).toUpperCase() + livePost.priority.slice(1) : 'Medium'}
                  </div>
                </div>

                {/* Content */}
                <div className="vp-card-body">
                  <h2 className="vp-title">{livePost.title}</h2>
                  {hasHtmlMarkup(livePost.message) ? (
                    <div
                      className="vp-message post-message--rich"
                      dangerouslySetInnerHTML={{ __html: sanitizeAnnouncementHtml(livePost.message) }}
                    />
                  ) : (
                    <p className="vp-message">{livePost.message}</p>
                  )}
                  {livePost.attachment?.filename && (
                    <button
                      type="button"
                      className="bc-attachment-chip"
                      style={{ marginTop: 12 }}
                      onClick={() => handleDownloadAttachment(livePost)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
                      </svg>
                      <span>{livePost.attachment.filename}</span>
                    </button>
                  )}
                </div>

                {/* Stats */}
                <div className="vp-stats">
                  {renderReactionStats(livePost)}
                  <span className="stat-engagement">
                    {commentsByBroadcast[livePost._id]?.length ?? livePost.comments?.length ?? livePost.commentsCount ?? 0} {(commentsByBroadcast[livePost._id]?.length ?? livePost.comments?.length ?? livePost.commentsCount ?? 0) === 1 ? 'Comment' : 'Comments'}
                  </span>
                </div>

                {/* Like & Mail Actions */}
                <div className={`post-actions${livePost.allowComments === false ? ' post-actions--locked' : ''}`} style={{ paddingTop: '8px', paddingBottom: '4px', borderTop: '1px solid #f1f5f9' }}>
                  {livePost.allowComments === false ? (
                    <span className="bc-engagement-locked">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                        <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                      </svg>
                      <span>{getEngagementDisabledLabel(livePost)}</span>
                    </span>
                  ) : (
                    renderReactControl(livePost, 'vp')
                  )}
                  {canUpdate && (
                    <button
                      type="button"
                      className={`action-btn${livePost.allowComments === false ? ' post-actions-trailing' : ''}`}
                      onClick={() => handleShare(livePost)}
                      disabled={Boolean(mailingIds[livePost._id])}
                      title="Send this announcement via email to all active employees"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                        <polyline points="22,6 12,13 2,6"/>
                      </svg>
                      <span>{mailingIds[livePost._id] ? 'Sending...' : 'Mail'}</span>
                    </button>
                  )}
                </div>

                {/* Comments */}
                {renderCommentsPanel(livePost, true)}
              </div>

              <aside className="vp-announcement-sidebar">
                <button className="vp-back-btn" onClick={() => setViewPostBroadcast(null)} onMouseEnter={(e) => { e.currentTarget.style.color = '#1f2937'; }} onMouseLeave={(e) => { e.currentTarget.style.color = 'white'; }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M19 12H5M12 5l-7 7 7 7"/>
                  </svg>
                  <span>Back</span>
                </button>
                <div className="vp-announcement-sidebar-header">All Announcements</div>
                <div className="vp-announcement-list" ref={announcementListRef}>
                  {filteredBroadcasts.length === 0 ? (
                    <p className="vp-announcement-empty">No announcements available.</p>
                  ) : (
                    paginatedAnnouncements.map((item) => (
                      <button
                        key={item._id}
                        className={`vp-announcement-item${item._id === livePost._id ? ' active' : ''}`}
                        onClick={() => handleOpenViewPost(item)}
                        type="button"
                      >
                        <p className="vp-announcement-item-title">{item.title}</p>
                        <p className="vp-announcement-item-meta">
                          {item.createdBy?.firstName} {item.createdBy?.lastName} · {new Date(item.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                        </p>
                      </button>
                    ))
                  )}
                </div>
                {filteredBroadcasts.length > announcementsPerPage && (
                  <div className="vp-announcement-pagination">
                    <button
                      type="button"
                      className="vp-pagination-btn"
                      disabled={announcementPage === 1}
                      onClick={() => handleAnnouncementPageChange(announcementPage - 1)}
                    >
                      Prev
                    </button>
                    <span className="vp-pagination-info">{announcementPage} / {totalAnnouncementPages}</span>
                    <button
                      type="button"
                      className="vp-pagination-btn"
                      disabled={announcementPage === totalAnnouncementPages}
                      onClick={() => handleAnnouncementPageChange(announcementPage + 1)}
                    >
                      Next
                    </button>
                  </div>
                )}
              </aside>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Create / Edit Announcement Composer Modal */}
      {(showModal || showEditModal) && (() => {
        const isEdit = showEditModal;
        const closeModal = () => {
          if (isEdit) {
            setShowEditModal(false);
            setEditingBroadcast(null);
          } else {
            setShowModal(false);
          }
          setFormData(INITIAL_ANNOUNCEMENT_FORM);
        };
        const selectedFileName = formData.attachmentFile?.name || (!formData.removeAttachment ? formData.existingAttachment?.filename : '');
        return (
          <div className="modal-overlay bc-modal-overlay" onClick={closeModal}>
            <div className="bc-modal bc-pro-modal" onClick={(e) => e.stopPropagation()}>
              <div className="bc-pro-header">
                <div>
                  <h2 className="bc-pro-heading">{isEdit ? 'Edit Announcement' : 'Add Announcement'}</h2>
                  <p className="bc-pro-subheading">
                    {isEdit
                      ? 'Update announcement details, audience, schedule, or attachments'
                      : 'Compose and publish a formatted announcement across your organization'}
                  </p>
                </div>
                <button type="button" className="bc-modal-close" onClick={closeModal} aria-label="Close">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>

              <form className="bc-modal-form" onSubmit={isEdit ? handleUpdate : handleSubmit}>
                <div className="bc-pro-body">
                  {/* Row 1: Priority & Category */}
                  <div className="bc-pro-grid">
                    <div className="bc-pro-field">
                      <label className="bc-pro-label">Priority</label>
                      <div className="bc-priority-tabs bc-priority-tabs--pro" role="radiogroup" aria-label="Announcement priority">
                        {[
                          { key: 'low', label: 'Low' },
                          { key: 'medium', label: 'Medium' },
                          { key: 'high', label: 'High' },
                        ].map((p) => (
                          <button
                            key={p.key}
                            type="button"
                            role="radio"
                            aria-checked={formData.priority === p.key}
                            className={`bc-tab-btn bc-tab-btn--${p.key}${formData.priority === p.key ? ' bc-tab-active' : ''}`}
                            onClick={() => setFormData({ ...formData, priority: p.key })}
                          >
                            <span className={`bc-priority-dot bc-priority-dot--${p.key}`} aria-hidden="true"></span>
                            <span>{p.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="bc-pro-field">
                      <label className="bc-pro-label">Category</label>
                      <select
                        className="bc-input bc-pro-select"
                        value={formData.category || 'General'}
                        onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                      >
                        {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Row 2: Title & Attachment */}
                  <div className="bc-pro-grid">
                    <div className="bc-pro-field">
                      <label className="bc-pro-label">
                        Announcement Title<span className="bc-label-required">*</span>
                      </label>
                      <input
                        type="text"
                        className="bc-input bc-pro-control"
                        placeholder="Enter a clear announcement headline..."
                        value={formData.title}
                        onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                        required
                      />
                    </div>

                    <div className="bc-pro-field">
                      <label className="bc-pro-label">Attachment</label>
                      <div className="bc-pro-filebox">
                        <input
                          ref={attachmentInputRef}
                          type="file"
                          className="bc-pro-file-hidden"
                          accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.txt,.csv"
                          onChange={(e) => {
                            const file = e.target.files?.[0] || null;
                            setFormData((prev) => ({
                              ...prev,
                              attachmentFile: file,
                              removeAttachment: false,
                            }));
                          }}
                        />
                        <button
                          type="button"
                          className="bc-pro-file-btn"
                          onClick={() => attachmentInputRef.current?.click()}
                        >
                          Choose file
                        </button>
                        <span className="bc-pro-file-name" title={selectedFileName || 'No file chosen'}>
                          {selectedFileName || 'No file chosen'}
                        </span>
                        {selectedFileName && (
                          <button
                            type="button"
                            className="bc-pro-file-clear"
                            onClick={() => {
                              if (attachmentInputRef.current) attachmentInputRef.current.value = '';
                              setFormData((prev) => ({
                                ...prev,
                                attachmentFile: null,
                                removeAttachment: Boolean(prev.existingAttachment),
                              }));
                            }}
                            title="Remove file"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row 3: Audience (Branch Targeting) */}
                  <div className="bc-pro-field" ref={audienceRef} style={{ position: 'relative' }}>
                    <div className="bc-audience-label-row">
                      <label className="bc-pro-label">Audience</label>
                      <span className="bc-audience-hint">
                        {formData.targetBranches?.length > 0
                          ? `${formData.targetBranches.length} ${formData.targetBranches.length === 1 ? 'branch' : 'branches'} selected`
                          : 'All Branches'}
                      </span>
                    </div>

                    <div
                      role="button"
                      tabIndex={0}
                      className={`bc-audience-trigger${showAudienceDd ? ' is-open' : ''}`}
                      onClick={() => setShowAudienceDd((prev) => !prev)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setShowAudienceDd((prev) => !prev);
                        }
                      }}
                      aria-expanded={showAudienceDd}
                      aria-label="Select target branch audience"
                    >
                      <div className="bc-audience-chips">
                        {!formData.targetBranches || formData.targetBranches.length === 0 ? (
                          <span className="bc-audience-all-pill">
                            All Branches
                            <span className="bc-audience-all-sub">— All active employees across every branch</span>
                          </span>
                        ) : (
                          formData.targetBranches.map((branchId) => {
                            const matched = branches.find((b) => String(b._id) === String(branchId));
                            const label = matched
                              ? (matched.branchCode ? `${matched.branchName} (${matched.branchCode})` : matched.branchName)
                              : 'Selected Branch';
                            return (
                              <span key={branchId} className="bc-audience-chip">
                                <span>{label}</span>
                                <button
                                  type="button"
                                  className="bc-audience-chip-remove"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setFormData((prev) => ({
                                      ...prev,
                                      targetBranches: (prev.targetBranches || []).filter((id) => String(id) !== String(branchId)),
                                    }));
                                  }}
                                  aria-label={`Remove ${label}`}
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })
                        )}
                      </div>
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#64748b"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{
                          flexShrink: 0,
                          transition: 'transform 0.18s ease',
                          transform: showAudienceDd ? 'rotate(180deg)' : 'rotate(0deg)',
                        }}
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </div>

                    {showAudienceDd && (
                      <div className="bc-audience-dropdown" onClick={(e) => e.stopPropagation()}>
                        <div className="bc-audience-search-wrap">
                          <input
                            type="text"
                            className="bc-audience-search-input"
                            placeholder="Search branches by name, code, or city..."
                            value={audienceSearch}
                            onChange={(e) => setAudienceSearch(e.target.value)}
                            autoFocus
                          />
                        </div>

                        <div className="bc-audience-options-list">
                          <button
                            type="button"
                            className={`bc-audience-option${(!formData.targetBranches || formData.targetBranches.length === 0) ? ' is-selected' : ''}`}
                            onClick={() => {
                              setFormData((prev) => ({ ...prev, targetBranches: [] }));
                            }}
                          >
                            <span className={`bc-audience-checkbox${(!formData.targetBranches || formData.targetBranches.length === 0) ? ' checked' : ''}`}>
                              {(!formData.targetBranches || formData.targetBranches.length === 0) && '✓'}
                            </span>
                            <div className="bc-audience-option-text">
                              <span className="bc-audience-option-title">All Branches</span>
                              <span className="bc-audience-option-sub">Send announcement &amp; email to employees across all branches</span>
                            </div>
                          </button>

                          {branchesLoading && branches.length === 0 ? (
                            <div className="bc-audience-empty">Loading branches...</div>
                          ) : branches.length === 0 ? (
                            <div className="bc-audience-empty">No branches configured yet.</div>
                          ) : (
                            branches
                              .filter((b) =>
                                `${b.branchName || ''} ${b.branchCode || ''} ${b.city || ''}`
                                  .toLowerCase()
                                  .includes(audienceSearch.trim().toLowerCase())
                              )
                              .map((b) => {
                                const isChecked = (formData.targetBranches || []).some((id) => String(id) === String(b._id));
                                return (
                                  <button
                                    key={b._id}
                                    type="button"
                                    className={`bc-audience-option${isChecked ? ' is-selected' : ''}`}
                                    onClick={() => {
                                      setFormData((prev) => {
                                        const current = Array.isArray(prev.targetBranches) ? prev.targetBranches : [];
                                        const exists = current.some((id) => String(id) === String(b._id));
                                        const next = exists
                                          ? current.filter((id) => String(id) !== String(b._id))
                                          : [...current, b._id];
                                        return { ...prev, targetBranches: next };
                                      });
                                    }}
                                  >
                                    <span className={`bc-audience-checkbox${isChecked ? ' checked' : ''}`}>
                                      {isChecked && '✓'}
                                    </span>
                                    <div className="bc-audience-option-text">
                                      <span className="bc-audience-option-title">{b.branchName}</span>
                                      <span className="bc-audience-option-sub">
                                        {[b.branchCode, b.city, b.state].filter(Boolean).join(' • ') || 'Branch Office'}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })
                          )}
                        </div>

                        <div className="bc-audience-dd-footer">
                          {formData.targetBranches?.length > 0 ? (
                            <button
                              type="button"
                              className="bc-audience-dd-clear"
                              onClick={() => setFormData((prev) => ({ ...prev, targetBranches: [] }))}
                            >
                              Reset to All Branches
                            </button>
                          ) : (
                            <span style={{ fontSize: '11.5px', color: '#64748b' }}>Select one or more branches</span>
                          )}
                          <button
                            type="button"
                            className="bc-audience-dd-done"
                            onClick={() => setShowAudienceDd(false)}
                          >
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Row 4: Distribution & Engagement Toggles */}
                  <div className="bc-pro-options-bar">
                    <label className="bc-toggle-row">
                      <input
                        type="checkbox"
                        className="bc-toggle-input"
                        checked={Boolean(formData.sendEmailNotification)}
                        onChange={(e) => setFormData({ ...formData, sendEmailNotification: e.target.checked })}
                      />
                      <span className="bc-toggle-switch" aria-hidden="true"></span>
                      <span className="bc-toggle-text">Send announcement via email</span>
                    </label>

                    <label className="bc-toggle-row">
                      <input
                        type="checkbox"
                        className="bc-toggle-input"
                        checked={Boolean(formData.allowComments)}
                        onChange={(e) => setFormData({ ...formData, allowComments: e.target.checked })}
                      />
                      <span className="bc-toggle-switch" aria-hidden="true"></span>
                      <span className="bc-toggle-text">Allow employee comments &amp; reactions</span>
                    </label>
                  </div>

                  {/* Row 4: Announcement Details Textarea */}
                  <div className="bc-pro-field">
                    <label className="bc-pro-label">
                      Announcement Details<span className="bc-label-required">*</span>
                    </label>
                    <div className="bc-pro-textarea-card">
                      <textarea
                        className="bc-pro-textarea"
                        rows="8"
                        placeholder={
                          formData.targetBranches?.length > 0
                            ? 'Write your announcement message, key dates, policy updates, or action items for the selected branch employees...'
                            : 'Write your announcement message, key dates, policy updates, or action items clearly for all employees...'
                        }
                        value={formData.message}
                        onChange={(e) => setFormData((prev) => ({ ...prev, message: e.target.value }))}
                        required
                      />
                      <div className="bc-pro-textarea-bar">
                        <span>Formatting and line breaks are preserved in the feed and email templates</span>
                        <span>{formData.message.length} characters</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bc-pro-footer">
                  <button type="button" className="bc-btn-cancel" onClick={closeModal} disabled={submitting}>
                    Cancel
                  </button>
                  <button type="submit" className="bc-pro-submit-btn" disabled={submitting}>
                    {submitting
                      ? (isEdit ? 'Updating...' : 'Publishing...')
                      : (isEdit ? 'Update Announcement' : 'Add Announcement +')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ── Instagram-style Reactions Modal ── */}
      {likersModal.open && (() => {
        const activeFilter = likersModal.activeFilter || 'all';
        const filteredLikers = activeFilter === 'all'
          ? likersModal.likers
          : likersModal.likers.filter(l => (l.reactionType || 'like') === activeFilter);
        const presentTypes = REACTION_OPTIONS.filter(opt =>
          likersModal.likers.some(l => (l.reactionType || 'like') === opt.type)
        );

        return (
        <div
          onClick={() => setLikersModal({ open: false, likers: [], loading: false, broadcastTitle: '', activeFilter: 'all' })}
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            background: 'rgba(0,0,0,0.55)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            backdropFilter: 'blur(4px)',
            animation: 'bc-fade-in 0.18s ease'
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: '#fff',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '400px',
              maxHeight: '72vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
              animation: 'bc-slide-up 0.22s cubic-bezier(0.34,1.56,0.64,1)',
              overflow: 'hidden'
            }}
          >
            {/* Header */}
            <div style={{
              padding: '16px 20px 12px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#fafafa'
            }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a', fontFamily: 'Inter, sans-serif' }}>
                  Reactions ({likersModal.likers.length})
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px', fontFamily: 'Inter, sans-serif', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {likersModal.broadcastTitle}
                </div>
              </div>
              <button
                onClick={() => setLikersModal({ open: false, likers: [], loading: false, broadcastTitle: '', activeFilter: 'all' })}
                style={{
                  background: '#f1f5f9',
                  border: 'none',
                  width: '30px', height: '30px',
                  borderRadius: '50%',
                  fontSize: '16px',
                  cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: '#64748b',
                  transition: 'background 0.15s'
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#e2e8f0'}
                onMouseLeave={e => e.currentTarget.style.background = '#f1f5f9'}
              >
                ×
              </button>
            </div>

            {/* Reaction Filter Tabs */}
            {!likersModal.loading && likersModal.likers.length > 0 && (
              <div className="reactions-modal-tabs">
                <button
                  type="button"
                  className={`reactions-modal-tab${activeFilter === 'all' ? ' active' : ''}`}
                  onClick={() => setLikersModal(prev => ({ ...prev, activeFilter: 'all' }))}
                >
                  All {likersModal.likers.length}
                </button>
                {presentTypes.map(opt => {
                  const cnt = likersModal.likers.filter(l => (l.reactionType || 'like') === opt.type).length;
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      className={`reactions-modal-tab${activeFilter === opt.type ? ' active' : ''}`}
                      onClick={() => setLikersModal(prev => ({ ...prev, activeFilter: opt.type }))}
                    >
                      <span><ReactionIcon type={opt.type} size={15} /></span>
                      <span>{cnt}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Body */}
            <div style={{ overflowY: 'auto', flex: 1, padding: '8px 0' }}>
              {likersModal.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px 20px' }}>
                  {[1, 2, 3].map(i => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#e2e8f0', flexShrink: 0 }} />
                      <div style={{ flex: 1 }}>
                        <div style={{ height: 13, width: '60%', background: '#e2e8f0', borderRadius: 6, marginBottom: 6 }} />
                        <div style={{ height: 11, width: '35%', background: '#f1f5f9', borderRadius: 6 }} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredLikers.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '36px 20px', gap: '10px' }}>
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#cbd5e1" strokeWidth="1.5">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                  </svg>
                  <span style={{ fontSize: '13px', color: '#94a3b8', fontFamily: 'Inter, sans-serif', fontWeight: 500 }}>
                    No reactions yet
                  </span>
                </div>
              ) : (
                filteredLikers.map((liker, i) => {
                  const initials = `${liker.firstName?.charAt(0) || ''}${liker.lastName?.charAt(0) || ''}`.toUpperCase();
                  const colors = ['#3b775e', '#6366f1', '#f59e0b', '#ec4899', '#0ea5e9', '#10b981', '#8b5cf6'];
                  const bg = colors[i % colors.length];
                  const reactionOpt = getReactionOption(liker.reactionType || 'like') || REACTION_OPTIONS[0];
                  return (
                    <div
                      key={liker._id || i}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '12px',
                        padding: '10px 20px',
                        borderBottom: i < filteredLikers.length - 1 ? '1px solid #f8fafc' : 'none',
                        transition: 'background 0.12s'
                      }}
                      onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                    >
                      {/* Avatar */}
                      <UserAvatar
                        user={liker}
                        size={40}
                        bg={bg}
                        fontSize={14}
                        style={{ fontFamily: 'Inter, sans-serif' }}
                        fallback={initials || '?'}
                      />
                      {/* Name + role */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', fontFamily: 'Inter, sans-serif' }}>
                          {liker.firstName} {liker.lastName}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: '2px', fontFamily: 'Inter, sans-serif' }}>
                          {liker.role?.name || 'Employee'}
                        </div>
                      </div>
                      {/* Reaction Emoji */}
                      <span title={reactionOpt.label} style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                        <ReactionIcon type={reactionOpt.type} size={22} />
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer count */}
            {!likersModal.loading && filteredLikers.length > 0 && (
              <div style={{
                padding: '10px 20px',
                borderTop: '1px solid #f1f5f9',
                background: '#fafafa',
                fontSize: '12px',
                color: '#94a3b8',
                fontFamily: 'Inter, sans-serif',
                textAlign: 'center'
              }}>
                {filteredLikers.length} {filteredLikers.length === 1 ? 'person' : 'people'} reacted
              </div>
            )}
          </div>
        </div>
        );
      })()}

      <style>{`
        @keyframes bc-fade-in { from { opacity: 0 } to { opacity: 1 } }
        @keyframes bc-slide-up { from { opacity: 0; transform: translateY(24px) scale(0.96) } to { opacity: 1; transform: translateY(0) scale(1) } }
      `}</style>
    </div>
  );
}

export default Broadcasts;
