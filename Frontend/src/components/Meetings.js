import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Video,
  Plus,
  Calendar,
  Clock,
  MapPin,
  Users,
  Search,
  MoreVertical,
  Copy,
  Check,
  LayoutGrid,
  List,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  X,
  Building2,
  Zap,
  Bell,
  CalendarClock,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Mail,
  Loader2,
} from 'lucide-react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import NotificationBell from './NotificationBell';
import UserAvatar from './UserAvatar';
import NexMeetRoom from './NexMeetRoom';
import './Meetings.css';

const NexMeetMark = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="2.5" y="5.5" width="13.5" height="13" rx="3.2" stroke="currentColor" strokeWidth="1.8" />
    <path d="M16 10.2L20.4 7.3C20.95 6.94 21.7 7.33 21.7 8V16C21.7 16.67 20.95 17.06 20.4 16.7L16 13.8V10.2Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="M7.2 14.5V9.5L11.2 14.5V9.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const MEETING_TYPES = [
  'Team Sync',
  'Client Call',
  'Project Review',
  '1-on-1',
  'Interview',
  'All Hands',
];

const AVATAR_PALETTE = [
  { bg: '#dcfce7', color: '#166534' },
  { bg: '#dbeafe', color: '#1d4ed8' },
  { bg: '#fef3c7', color: '#b45309' },
  { bg: '#f3e8ff', color: '#7e22ce' },
  { bg: '#ffe4e6', color: '#be123c' },
];

const getTodayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatDisplayDate = (isoDate) => {
  if (!isoDate) return '—';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

const formatTime12h = (time24) => {
  if (!time24 || !String(time24).includes(':')) return time24 || '—';
  const [hStr, mStr] = String(time24).split(':');
  let h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10) || 0;
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
};

const calcDurationLabel = (startTime, endTime) => {
  if (!startTime || !endTime) return '';
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return '';
  const diff = (eh * 60 + em) - (sh * 60 + sm);
  if (diff <= 0) return '';
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs} hr`;
  return `${mins} min`;
};

const generateMeetingCodeLink = () => {
  const seg = () => Math.random().toString(36).substring(2, 6);
  return `https://nexmeet.bhoomitechzone.in/room/${seg()}-${seg()}-${seg()}`;
};

const MEETINGS_PER_PAGE = 10;

const INITIAL_MEETING_FORM = {
  title: '',
  type: 'Team Sync',
  date: getTodayISO(),
  startTime: '11:00',
  endTime: '11:30',
  mode: 'online',
  platform: 'NexMeet',
  meetingLink: '',
  participants: [],
  agenda: '',
  sendReminder: true,
  isInstant: false,
};

function Meetings() {
  const { user, hasPermission, socket } = useAuth();
  const canCreate = Boolean(hasPermission?.('meetings', 'create'));
  const canUpdate = Boolean(hasPermission?.('meetings', 'update'));
  const canDelete = Boolean(hasPermission?.('meetings', 'delete'));
  const hostDisplayName = useMemo(() => {
    const full = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
    return full || user?.email || 'Host';
  }, [user]);

  const [meetings, setMeetings] = useState([]);
  const [loadingMeetings, setLoadingMeetings] = useState(true);
  const [meetingsError, setMeetingsError] = useState('');
  const [activeTab, setActiveTab] = useState('all'); // all | upcoming | today | completed | cancelled
  const [viewMode, setViewMode] = useState('list'); // list | grid
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);

  const [employees, setEmployees] = useState([]);
  const [branchEmployees, setBranchEmployees] = useState([]);
  const [loadingBranchEmployees, setLoadingBranchEmployees] = useState(false);
  const [participantBranchFilter, setParticipantBranchFilter] = useState('all');
  const [branches, setBranches] = useState([]);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingMeetingId, setEditingMeetingId] = useState(null);
  const [formData, setFormData] = useState(INITIAL_MEETING_FORM);
  const [showParticipantsDd, setShowParticipantsDd] = useState(false);
  const [participantSearch, setParticipantSearch] = useState('');
  const [guestEmailInput, setGuestEmailInput] = useState('');
  const participantsRef = useRef(null);

  const [openMenuId, setOpenMenuId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [attendeesModalMeeting, setAttendeesModalMeeting] = useState(null);
  const [joinedMeetingId, setJoinedMeetingId] = useState(null);
  const [joinedAdmissionStatus, setJoinedAdmissionStatus] = useState('admitted');
  const [attendeeStatusTab, setAttendeeStatusTab] = useState('all'); // all | joined | invited
  const [attendeeModalSearch, setAttendeeModalSearch] = useState('');

  const employeeLookup = useMemo(() => {
    const byId = new Map();
    const byEmail = new Map();
    employees.forEach((emp) => {
      const id = String(emp._id || emp.id || '');
      if (id) byId.set(id, emp);
      [emp.officialEmail, emp.email].forEach((mail) => {
        if (mail) byEmail.set(String(mail).trim().toLowerCase(), emp);
      });
    });
    return { byId, byEmail };
  }, [employees]);

  const resolveParticipantProfile = useCallback((participant) => {
    if (!participant) return {};
    const byIdMatch = participant.id ? employeeLookup.byId.get(String(participant.id)) : null;
    const byEmailMatch = participant.email
      ? employeeLookup.byEmail.get(String(participant.email).trim().toLowerCase())
      : null;
    const matchedEmp = byIdMatch || byEmailMatch;
    return {
      ...participant,
      profileImage: participant.profileImage || matchedEmp?.profileImage || '',
      role: participant.role || matchedEmp?.designation || matchedEmp?.department || '',
      branchName: participant.branchName || matchedEmp?.branch?.branchName || '',
      email: participant.email || matchedEmp?.officialEmail || matchedEmp?.email || '',
    };
  }, [employeeLookup]);

  const openAttendeesModal = useCallback((meeting, e) => {
    if (e) e.stopPropagation();
    setAttendeeStatusTab('all');
    setAttendeeModalSearch('');
    setAttendeesModalMeeting(meeting);
  }, []);

  // Load branches, active employees, and meetings from backend
  const fetchMeetings = useCallback(async () => {
    setLoadingMeetings(true);
    setMeetingsError('');
    try {
      const res = await api.get('/meetings');
      const list = Array.isArray(res?.data?.meetings) ? res.data.meetings : [];
      setMeetings(list);
    } catch (err) {
      setMeetingsError(err?.response?.data?.message || 'Unable to load meetings.');
      setMeetings([]);
    } finally {
      setLoadingMeetings(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    fetchMeetings();
    Promise.allSettled([
      api.get('/branches'),
      api.get('/employees/list'),
    ]).then(([branchRes, empRes]) => {
      if (!isMounted) return;
      if (branchRes.status === 'fulfilled' && Array.isArray(branchRes.value?.data)) {
        setBranches(branchRes.value.data);
      }
      if (empRes.status === 'fulfilled' && Array.isArray(empRes.value?.data)) {
        setEmployees(empRes.value.data);
        setBranchEmployees(empRes.value.data);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [fetchMeetings]);

  // Sync meeting list in real time when a meeting ends/updates via Socket.IO
  useEffect(() => {
    if (!socket) return undefined;
    const handleListUpdated = ({ meetingId, status, linkExpired }) => {
      if (!meetingId) return;
      setMeetings((prev) => prev.map((m) => (
        m.id === meetingId
          ? { ...m, ...(status ? { status } : {}), ...(linkExpired !== undefined ? { linkExpired: Boolean(linkExpired) } : {}) }
          : m
      )));
      setSelectedMeeting((prev) => (
        prev && prev.id === meetingId
          ? { ...prev, ...(status ? { status } : {}), ...(linkExpired !== undefined ? { linkExpired: Boolean(linkExpired) } : {}) }
          : prev
      ));
    };
    const handleMeetingUpdated = ({ meeting: updated }) => {
      if (!updated?.id) return;
      setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setSelectedMeeting((prev) => (prev && prev.id === updated.id ? updated : prev));
    };
    const handleLobbyUpdated = ({ meetingId, waitingUsers, meeting: updated }) => {
      if (!meetingId) return;
      if (updated?.id) {
        setMeetings((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setSelectedMeeting((prev) => (prev && prev.id === updated.id ? updated : prev));
      } else if (Array.isArray(waitingUsers)) {
        setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, waitingUsers } : m)));
      }
    };
    socket.on('meetings:list-updated', handleListUpdated);
    socket.on('meeting:updated', handleMeetingUpdated);
    socket.on('meeting:lobby-updated', handleLobbyUpdated);
    return () => {
      socket.off('meetings:list-updated', handleListUpdated);
      socket.off('meeting:updated', handleMeetingUpdated);
      socket.off('meeting:lobby-updated', handleLobbyUpdated);
    };
  }, [socket]);

  // Dynamically fetch real active employees whenever selected branch changes in Participants & Guests picker
  useEffect(() => {
    if (!showCreateModal) return undefined;
    let isMounted = true;
    setLoadingBranchEmployees(true);
    const params = participantBranchFilter !== 'all' ? { branch: participantBranchFilter } : {};
    api.get('/employees/list', { params })
      .then((res) => {
        if (!isMounted) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        setBranchEmployees(list);
      })
      .catch(() => {
        if (!isMounted) return;
        setBranchEmployees([]);
      })
      .finally(() => {
        if (isMounted) setLoadingBranchEmployees(false);
      });
    return () => {
      isMounted = false;
    };
  }, [showCreateModal, participantBranchFilter]);

  useEffect(() => {
    if (!openMenuId) return undefined;
    const close = () => setOpenMenuId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [openMenuId]);

  useEffect(() => {
    if (!showParticipantsDd) return undefined;
    const close = (e) => {
      if (participantsRef.current && !participantsRef.current.contains(e.target)) {
        setShowParticipantsDd(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [showParticipantsDd]);

  const todayISO = getTodayISO();

  const stats = useMemo(() => {
    const total = meetings.length;
    const upcoming = meetings.filter((m) => m.status === 'upcoming').length;
    const today = meetings.filter((m) => m.date === todayISO && m.status !== 'cancelled').length;
    const completed = meetings.filter((m) => m.status === 'completed').length;
    const cancelled = meetings.filter((m) => m.status === 'cancelled').length;
    return { total, upcoming, today, completed, cancelled };
  }, [meetings, todayISO]);

  const filteredMeetings = useMemo(() => {
    return meetings.filter((m) => {
      if (activeTab === 'upcoming' && m.status !== 'upcoming') return false;
      if (activeTab === 'today' && (m.date !== todayISO || m.status === 'cancelled')) return false;
      if (activeTab === 'completed' && m.status !== 'completed') return false;
      if (activeTab === 'cancelled' && m.status !== 'cancelled') return false;

      if (typeFilter !== 'all' && m.type !== typeFilter) return false;

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const participantText = (m.participants || []).map((p) => `${p.name} ${p.email}`).join(' ').toLowerCase();
        const haystack = `${m.title} ${m.agenda} ${m.hostName} ${m.location} ${m.platform} ${m.type} ${participantText}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [meetings, activeTab, todayISO, typeFilter, searchTerm]);

  const totalMeetingPages = Math.max(1, Math.ceil(filteredMeetings.length / MEETINGS_PER_PAGE));

  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, typeFilter, searchTerm]);

  useEffect(() => {
    if (currentPage > totalMeetingPages) {
      setCurrentPage(totalMeetingPages);
    }
  }, [currentPage, totalMeetingPages]);

  const paginatedMeetings = useMemo(() => {
    const startIdx = (currentPage - 1) * MEETINGS_PER_PAGE;
    return filteredMeetings.slice(startIdx, startIdx + MEETINGS_PER_PAGE);
  }, [filteredMeetings, currentPage]);

  const openScheduleModal = useCallback((isInstant = false) => {
    if (!canCreate || submitLockRef.current || isSubmitting) return;
    const now = new Date();
    const roundedMin = Math.ceil(now.getMinutes() / 15) * 15;
    const startDt = new Date(now);
    startDt.setMinutes(roundedMin, 0, 0);
    const endDt = new Date(startDt.getTime() + 30 * 60000);
    const pad = (n) => String(n).padStart(2, '0');

    setEditingMeetingId(null);
    setFormData({
      ...INITIAL_MEETING_FORM,
      title: isInstant ? `Quick Sync — ${hostDisplayName}` : '',
      date: todayISO,
      startTime: isInstant ? `${pad(startDt.getHours())}:${pad(startDt.getMinutes())}` : '11:00',
      endTime: isInstant ? `${pad(endDt.getHours())}:${pad(endDt.getMinutes())}` : '11:30',
      mode: 'online',
      platform: 'NexMeet',
      meetingLink: generateMeetingCodeLink(),
      sendReminder: true,
      isInstant: Boolean(isInstant),
    });
    setParticipantSearch('');
    setParticipantBranchFilter('all');
    setGuestEmailInput('');
    setShowParticipantsDd(false);
    setShowCreateModal(true);
  }, [canCreate, hostDisplayName, isSubmitting, todayISO]);

  const openEditModal = (meeting) => {
    if (!canUpdate || submitLockRef.current || isSubmitting) return;
    setEditingMeetingId(meeting.id);
    setFormData({
      title: meeting.title || '',
      type: meeting.type || 'Team Sync',
      date: meeting.date || todayISO,
      startTime: meeting.startTime || '11:00',
      endTime: meeting.endTime || '11:30',
      mode: 'online',
      platform: 'NexMeet',
      meetingLink: meeting.meetingLink || generateMeetingCodeLink(),
      participants: Array.isArray(meeting.participants) ? meeting.participants : [],
      agenda: meeting.agenda || '',
      sendReminder: Boolean(meeting.sendReminder),
      isInstant: Boolean(meeting.isInstant),
    });
    setParticipantSearch('');
    setParticipantBranchFilter('all');
    setGuestEmailInput('');
    setShowParticipantsDd(false);
    setShowCreateModal(true);
  };

  const applyDurationPreset = (mins) => {
    if (!formData.startTime) return;
    const [sh, sm] = formData.startTime.split(':').map(Number);
    if (Number.isNaN(sh) || Number.isNaN(sm)) return;
    const total = (sh * 60 + sm + mins) % (24 * 60);
    const eh = Math.floor(total / 60);
    const em = total % 60;
    setFormData((prev) => ({
      ...prev,
      endTime: `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`,
    }));
  };

  const handleToggleEmployeeParticipant = (emp) => {
    const empId = String(emp._id || emp.id);
    const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee';
    setFormData((prev) => {
      const exists = prev.participants.some((p) => String(p.id) === empId);
      if (exists) {
        return {
          ...prev,
          participants: prev.participants.filter((p) => String(p.id) !== empId),
        };
      }
      return {
        ...prev,
        participants: [
          ...prev.participants,
          {
            id: empId,
            name: fullName,
            role: emp.designation || emp.department || 'Employee',
            branchName: emp.branch?.branchName || '',
            email: emp.officialEmail || emp.email || '',
            profileImage: emp.profileImage || '',
            status: 'invited',
          },
        ],
      };
    });
  };

  const filteredPickerEmployees = useMemo(() => {
    const q = participantSearch.trim().toLowerCase();
    return branchEmployees.filter((emp) => {
      if (!q) return true;
      const haystack = `${emp.firstName || ''} ${emp.lastName || ''} ${emp.employeeId || ''} ${emp.email || ''} ${emp.officialEmail || ''} ${emp.department || ''} ${emp.designation || ''} ${emp.branch?.branchName || ''} ${emp.branch?.branchCode || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [branchEmployees, participantSearch]);

  const areAllEmployeesSelected = useMemo(() => {
    if (employees.length === 0) return false;
    const selectedIds = new Set(formData.participants.map((p) => String(p.id)));
    return employees.every((emp) => selectedIds.has(String(emp._id || emp.id)));
  }, [employees, formData.participants]);

  const handleToggleSelectAllEmployees = () => {
    const targets = filteredPickerEmployees.length > 0 ? filteredPickerEmployees : employees;
    if (targets.length === 0) return;

    const targetIds = new Set(targets.map((emp) => String(emp._id || emp.id)));
    const allTargetsSelected = targets.every((emp) =>
      formData.participants.some((p) => String(p.id) === String(emp._id || emp.id))
    );

    if (allTargetsSelected) {
      setFormData((prev) => ({
        ...prev,
        participants: prev.participants.filter((p) => !targetIds.has(String(p.id))),
      }));
    } else {
      setFormData((prev) => {
        const existingMap = new Map(prev.participants.map((p) => [String(p.id), p]));
        targets.forEach((emp) => {
          const empId = String(emp._id || emp.id);
          if (!existingMap.has(empId)) {
            const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee';
            existingMap.set(empId, {
              id: empId,
              name: fullName,
              role: emp.designation || emp.department || 'Employee',
              branchName: emp.branch?.branchName || '',
              email: emp.officialEmail || emp.email || '',
              profileImage: emp.profileImage || '',
              status: 'invited',
            });
          }
        });
        return { ...prev, participants: Array.from(existingMap.values()) };
      });
    }
  };

  const handleAddGuestEmail = () => {
    const raw = guestEmailInput.trim();
    if (!raw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) return;
    const already = formData.participants.some(
      (p) => String(p.email || '').toLowerCase() === raw.toLowerCase()
    );
    if (!already) {
      const nameGuess = raw.split('@')[0].replace(/[._-]+/g, ' ');
      const titleCaseName = nameGuess.replace(/\b\w/g, (c) => c.toUpperCase());
      setFormData((prev) => ({
        ...prev,
        participants: [
          ...prev.participants,
          { id: `guest-${Date.now()}`, name: titleCaseName, role: 'External Guest', email: raw, status: 'invited' },
        ],
      }));
    }
    setGuestEmailInput('');
  };

  const handleSaveMeeting = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting) {
      return;
    }
    if (editingMeetingId ? !canUpdate : !canCreate) {
      return;
    }
    if (!formData.title.trim() || !formData.date || !formData.startTime || !formData.endTime) {
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setMeetingsError('');

    try {
      const resolvedLink = formData.meetingLink.trim() || generateMeetingCodeLink();
      const branchNamesSet = new Set(
        formData.participants.map((p) => p.branchName).filter(Boolean)
      );
      const branchSummary = areAllEmployeesSelected
        ? 'All Branches'
        : (branchNamesSet.size > 0 ? Array.from(branchNamesSet).slice(0, 2).join(', ') : '');

      const requestBody = {
        title: formData.title.trim(),
        type: formData.type,
        date: formData.date,
        startTime: formData.startTime,
        endTime: formData.endTime,
        meetingLink: resolvedLink,
        branchName: branchSummary,
        participants: formData.participants,
        agenda: formData.agenda.trim(),
        sendReminder: Boolean(formData.sendReminder),
        isInstant: Boolean(formData.isInstant),
      };

      const res = editingMeetingId
        ? await api.put(`/meetings/${editingMeetingId}`, requestBody)
        : await api.post('/meetings', requestBody);

      const savedMeeting = res?.data?.meeting;
      if (savedMeeting) {
        if (editingMeetingId) {
          setMeetings((prev) => prev.map((m) => (m.id === editingMeetingId ? savedMeeting : m)));
          if (selectedMeeting?.id === editingMeetingId) {
            setSelectedMeeting(savedMeeting);
          }
        } else {
          setMeetings((prev) => [savedMeeting, ...prev]);
        }
      } else {
        await fetchMeetings();
      }

      setShowCreateModal(false);
      setEditingMeetingId(null);
      setFormData(INITIAL_MEETING_FORM);
    } catch (err) {
      setMeetingsError(err?.response?.data?.message || 'Failed to save meeting.');
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCopyLink = (meeting, e) => {
    if (e) e.stopPropagation();
    const textToCopy = meeting.mode === 'online' ? meeting.meetingLink : meeting.location;
    if (!textToCopy) return;
    navigator.clipboard?.writeText(textToCopy).catch(() => {});
    setCopiedId(meeting.id);
    setTimeout(() => setCopiedId((curr) => (curr === meeting.id ? null : curr)), 2000);
  };

  const handleUpdateStatus = async (meetingId, nextStatus, e) => {
    if (e) e.stopPropagation();
    if (!canUpdate) return;
    setOpenMenuId(null);
    try {
      const res = await api.patch(`/meetings/${meetingId}/status`, { status: nextStatus });
      const updated = res?.data?.meeting;
      setMeetings((prev) => prev.map((m) => (m.id === meetingId ? (updated || { ...m, status: nextStatus }) : m)));
      if (selectedMeeting?.id === meetingId) {
        setSelectedMeeting((prev) => (updated || (prev ? { ...prev, status: nextStatus } : null)));
      }
    } catch (err) {
      setMeetingsError(err?.response?.data?.message || 'Failed to update meeting status.');
    }
  };

  const handleDeleteMeeting = async (meetingId, e) => {
    if (e) e.stopPropagation();
    if (!canDelete) return;
    setOpenMenuId(null);
    try {
      await api.delete(`/meetings/${meetingId}`);
      setMeetings((prev) => prev.filter((m) => m.id !== meetingId));
      if (selectedMeeting?.id === meetingId) {
        setSelectedMeeting(null);
      }
      if (attendeesModalMeeting?.id === meetingId) {
        setAttendeesModalMeeting(null);
      }
    } catch (err) {
      setMeetingsError(err?.response?.data?.message || 'Failed to delete meeting.');
    }
  };

  const handleJoinMeeting = async (meeting, e) => {
    if (e) e.stopPropagation();
    if (!meeting) return;
    if (meeting.linkExpired || meeting.status !== 'upcoming') {
      setMeetingsError('This meeting link has expired because the meeting has ended.');
      return;
    }
    setMeetingsError('');
    try {
      const res = await api.post(`/meetings/${meeting.id}/join`);
      const updated = res?.data?.meeting;
      const nextStatus = res?.data?.admissionStatus || 'admitted';
      if (updated) {
        setMeetings((prev) => prev.map((m) => (m.id === meeting.id ? updated : m)));
      }
      setJoinedAdmissionStatus(nextStatus);
      setSelectedMeeting(null);
      setJoinedMeetingId(meeting.id);
    } catch (err) {
      if (err?.response?.status === 410) {
        setMeetingsError(err?.response?.data?.message || 'This meeting link has expired because the meeting has ended.');
        fetchMeetings();
        return;
      }
      setMeetingsError(err?.response?.data?.message || 'Unable to join meeting right now.');
    }
  };

  const handleLeaveRoom = useCallback(async (endForAll = false) => {
    const leavingId = joinedMeetingId;
    setJoinedMeetingId(null);
    setJoinedAdmissionStatus('admitted');
    if (!leavingId) return;
    try {
      const res = await api.post(`/meetings/${leavingId}/leave`, { endForAll: Boolean(endForAll) });
      const updated = res?.data?.meeting;
      if (updated) {
        setMeetings((prev) => prev.map((m) => (m.id === leavingId ? updated : m)));
        setSelectedMeeting((prev) => (prev && prev.id === leavingId ? updated : prev));
      } else {
        fetchMeetings();
      }
    } catch {
      fetchMeetings();
    }
  }, [joinedMeetingId, fetchMeetings]);

  const handleAddParticipantInRoom = useCallback(async (meetingId, participantObj) => {
    if (!meetingId || !participantObj) return;
    try {
      const res = await api.post(`/meetings/${meetingId}/participants`, { participant: participantObj });
      const updated = res?.data?.meeting;
      if (updated) {
        setMeetings((prev) => prev.map((m) => (m.id === meetingId ? updated : m)));
      }
    } catch (err) {
      setMeetingsError(err?.response?.data?.message || 'Failed to invite participant.');
    }
  }, []);

  const handleSendRoomMessage = useCallback(async (meetingId, text) => {
    if (!meetingId || !text) return null;
    const res = await api.post(`/meetings/${meetingId}/messages`, { text });
    const nextMessages = Array.isArray(res?.data?.messages) ? res.data.messages : null;
    if (nextMessages) {
      setMeetings((prev) => prev.map((m) => (m.id === meetingId ? { ...m, messages: nextMessages } : m)));
    }
    return nextMessages;
  }, []);

  const activeRoomMeeting = useMemo(
    () => meetings.find((m) => m.id === joinedMeetingId) || null,
    [meetings, joinedMeetingId]
  );

  const handleMeetingSync = useCallback((updatedMeeting) => {
    if (!updatedMeeting?.id) return;
    setMeetings((prev) => prev.map((m) => (m.id === updatedMeeting.id ? updatedMeeting : m)));
  }, []);

  const liveDuration = calcDurationLabel(formData.startTime, formData.endTime);

  return (
    <div className="page-container meetings-page">
      {/* Page Header */}
      <div className="meetings-header">
        <div className="meetings-title-block">
          <div className="meetings-title-icon">
            <NexMeetMark size={22} />
          </div>
          <div>
            <div className="meetings-title-row">
              <h1 className="meetings-title">NexMeet</h1>
              <span className="meetings-brand-tag">Meetings Hub</span>
            </div>
            <p className="meetings-subtitle">
              Schedule, manage, and join team or client meetings across your organization.
            </p>
          </div>
        </div>

        <div className="meetings-header-actions">
          <NotificationBell filterType="Meeting" />
          {canCreate && (
            <>
              <button
                type="button"
                className="meetings-btn-secondary"
                disabled={isSubmitting}
                onClick={() => openScheduleModal(true)}
              >
                <Zap size={14} strokeWidth={1.9} style={{ color: '#166534' }} />
                <span>Instant Meeting</span>
              </button>
              <button
                type="button"
                className="meetings-btn-primary"
                disabled={isSubmitting}
                onClick={() => openScheduleModal(false)}
              >
                <Plus size={15} strokeWidth={2} />
                <span>Schedule Meeting</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="meetings-kpi-grid">
        <div className="meetings-kpi-card">
          <div>
            <div className="meetings-kpi-label">Total Meetings</div>
            <div className="meetings-kpi-value">{stats.total}</div>
            <div className="meetings-kpi-sub">All scheduled sessions</div>
          </div>
          <div className="meetings-kpi-icon" style={{ background: '#f8fafc', borderColor: '#e2e8f0', color: '#1d4ed8' }}>
            <CalendarClock size={19} strokeWidth={1.75} />
          </div>
        </div>

        <div className="meetings-kpi-card">
          <div>
            <div className="meetings-kpi-label">Upcoming</div>
            <div className="meetings-kpi-value">{stats.upcoming}</div>
            <div className="meetings-kpi-sub">Ready to join</div>
          </div>
          <div className="meetings-kpi-icon" style={{ background: '#f0fdf4', borderColor: '#dcfce7', color: '#166534' }}>
            <Video size={19} strokeWidth={1.75} />
          </div>
        </div>

        <div className="meetings-kpi-card">
          <div>
            <div className="meetings-kpi-label">Scheduled Today</div>
            <div className="meetings-kpi-value">{stats.today}</div>
            <div className="meetings-kpi-sub">{formatDisplayDate(todayISO)}</div>
          </div>
          <div className="meetings-kpi-icon" style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#b45309' }}>
            <Clock size={19} strokeWidth={1.75} />
          </div>
        </div>

        <div className="meetings-kpi-card">
          <div>
            <div className="meetings-kpi-label">Completed</div>
            <div className="meetings-kpi-value">{stats.completed}</div>
            <div className="meetings-kpi-sub">Finished sessions</div>
          </div>
          <div className="meetings-kpi-icon" style={{ background: '#f8fafc', borderColor: '#e2e8f0', color: '#475569' }}>
            <CheckCircle2 size={19} strokeWidth={1.75} />
          </div>
        </div>
      </div>

      {/* Toolbar */}
      <div className="meetings-toolbar-card">
        <div className="meetings-tabs-row">
          <div className="meetings-tabs">
            {[
              { id: 'all', label: 'All Meetings', count: stats.total },
              { id: 'upcoming', label: 'Upcoming', count: stats.upcoming },
              { id: 'today', label: 'Today', count: stats.today },
              { id: 'completed', label: 'Completed', count: stats.completed },
              { id: 'cancelled', label: 'Cancelled', count: stats.cancelled },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`meetings-tab-btn${activeTab === tab.id ? ' active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <span>{tab.label}</span>
                <span className="meetings-tab-count">{tab.count}</span>
              </button>
            ))}
          </div>

          <div className="meetings-view-toggle">
            <button
              type="button"
              className={`meetings-view-btn${viewMode === 'list' ? ' active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={14} />
              <span>List</span>
            </button>
            <button
              type="button"
              className={`meetings-view-btn${viewMode === 'grid' ? ' active' : ''}`}
              onClick={() => setViewMode('grid')}
            >
              <LayoutGrid size={14} />
              <span>Cards</span>
            </button>
          </div>
        </div>

        <div className="meetings-filters-row">
          <div className="meetings-search-box">
            <Search size={15} style={{ color: '#94a3b8' }} />
            <input
              type="text"
              className="meetings-search-input"
              placeholder="Enter meeting title, host, participant, or agenda..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                style={{ border: 'none', background: 'none', color: '#94a3b8', cursor: 'pointer', display: 'flex' }}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <select
            className="meetings-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="all">All Meeting Types</option>
            {MEETING_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
      </div>

      {meetingsError && (
        <div
          style={{
            marginBottom: '16px',
            padding: '11px 16px',
            borderRadius: '10px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <span>{meetingsError}</span>
          <button
            type="button"
            onClick={() => setMeetingsError('')}
            style={{ border: 'none', background: 'none', color: '#b91c1c', cursor: 'pointer', display: 'flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Content Area */}
      {loadingMeetings ? (
        <div className="meetings-empty-card" style={{ borderStyle: 'solid' }}>
          <div className="meetings-empty-icon">
            <Loader2 size={24} className="meetings-btn-spin" />
          </div>
          <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 600, color: '#0f172a' }}>
            Loading meetings...
          </h3>
          <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
            Fetching your latest NexMeet schedules and attendee records.
          </p>
        </div>
      ) : filteredMeetings.length === 0 ? (
        <div className="meetings-empty-card">
          <div className="meetings-empty-icon">
            <Video size={26} />
          </div>
          <h3 style={{ margin: '0 0 6px', fontSize: '17px', fontWeight: 700, color: '#0f172a' }}>
            No meetings found
          </h3>
          <p style={{ margin: '0 0 18px', fontSize: '13.5px', color: '#64748b' }}>
            {canCreate
              ? 'Schedule a new team sync, client call, or review session to get started.'
              : 'There are no scheduled meetings matching your current view.'}
          </p>
          {canCreate && (
            <button
              type="button"
              className="meetings-btn-primary"
              disabled={isSubmitting}
              onClick={() => openScheduleModal(false)}
            >
              <Plus size={16} />
              <span>Schedule Meeting</span>
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="meetings-grid">
          {paginatedMeetings.map((meeting) => {
            const duration = calcDurationLabel(meeting.startTime, meeting.endTime);
            const participants = Array.isArray(meeting.participants) ? meeting.participants : [];
            const visibleParticipants = participants.slice(0, 4);
            const extraCount = participants.length - visibleParticipants.length;

            return (
              <div
                key={meeting.id}
                className="meeting-card"
                onClick={() => setSelectedMeeting(meeting)}
              >
                <div className="meeting-card-top">
                  <div className="meeting-badges">
                    <span className="meeting-type-pill">{meeting.type}</span>
                    <span className={`meeting-mode-pill ${meeting.mode}`}>
                      {meeting.mode === 'online' ? <Video size={11} /> : <MapPin size={11} />}
                      <span>{meeting.mode === 'online' ? (meeting.platform || 'Online') : 'In-Person'}</span>
                    </span>
                    <span className={`meeting-status-pill ${meeting.status}`}>
                      <span className="meeting-status-dot" />
                      <span>{meeting.status}</span>
                    </span>
                  </div>

                  {(canUpdate || canDelete) && (
                    <>
                      <button
                        type="button"
                        className="meeting-card-menu-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuId(openMenuId === meeting.id ? null : meeting.id);
                        }}
                        title="Meeting actions"
                      >
                        <MoreVertical size={15} />
                      </button>

                      {openMenuId === meeting.id && (
                        <div className="meeting-card-dropdown" onClick={(e) => e.stopPropagation()}>
                          {canUpdate && (
                            <>
                              <button
                                type="button"
                                className="meeting-card-dropdown-item"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  openEditModal(meeting);
                                }}
                              >
                                <Edit2 size={13} />
                                <span>Edit Meeting</span>
                              </button>
                              {meeting.status !== 'completed' && (
                                <button
                                  type="button"
                                  className="meeting-card-dropdown-item"
                                  onClick={(e) => handleUpdateStatus(meeting.id, 'completed', e)}
                                >
                                  <CheckCircle2 size={13} style={{ color: '#166534' }} />
                                  <span>Mark Completed</span>
                                </button>
                              )}
                              {meeting.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  className="meeting-card-dropdown-item"
                                  onClick={(e) => handleUpdateStatus(meeting.id, 'cancelled', e)}
                                >
                                  <XCircle size={13} style={{ color: '#d97706' }} />
                                  <span>Cancel Meeting</span>
                                </button>
                              )}
                            </>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              className="meeting-card-dropdown-item danger"
                              onClick={(e) => handleDeleteMeeting(meeting.id, e)}
                            >
                              <Trash2 size={13} />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div>
                  <h3 className="meeting-card-title">{meeting.title}</h3>
                  {meeting.agenda && (
                    <p className="meeting-card-agenda">{meeting.agenda}</p>
                  )}
                </div>

                <div className="meeting-meta-stack">
                  <div className="meeting-meta-item">
                    <Calendar size={14} style={{ color: '#64748b', flexShrink: 0 }} />
                    <span>
                      {formatDisplayDate(meeting.date)} · {formatTime12h(meeting.startTime)} – {formatTime12h(meeting.endTime)}
                      {duration ? ` (${duration})` : ''}
                    </span>
                  </div>
                  <div className="meeting-meta-item">
                    {meeting.mode === 'online' ? (
                      <Video size={14} style={{ color: (meeting.linkExpired || meeting.status !== 'upcoming') ? '#94a3b8' : '#0284c7', flexShrink: 0 }} />
                    ) : (
                      <MapPin size={14} style={{ color: '#d97706', flexShrink: 0 }} />
                    )}
                    {meeting.mode === 'online' && (meeting.linkExpired || meeting.status !== 'upcoming') ? (
                      <span className="meeting-link-expired-row">
                        <span style={{ textDecoration: 'line-through', color: '#94a3b8' }}>
                          {meeting.meetingLink || 'Meeting link'}
                        </span>
                        <span className="meeting-link-expired-pill">Link Expired</span>
                      </span>
                    ) : (
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {meeting.mode === 'online'
                          ? (meeting.meetingLink || 'Meeting link ready')
                          : (meeting.location || 'Office Conference Room')}
                      </span>
                    )}
                  </div>
                  {meeting.branchName && (
                    <div className="meeting-meta-item">
                      <Building2 size={14} style={{ color: '#166534', flexShrink: 0 }} />
                      <span>{meeting.branchName} · Host: {meeting.hostName}</span>
                    </div>
                  )}
                </div>

                <div className="meeting-card-footer">
                  <button
                    type="button"
                    className="meeting-attendee-stack meeting-attendees-trigger"
                    onClick={(e) => openAttendeesModal(meeting, e)}
                    title="View invited & joined attendees"
                  >
                    {visibleParticipants.length === 0 ? (
                      <span className="meeting-attendees-empty-text">No attendees added</span>
                    ) : (
                      <>
                        {visibleParticipants.map((p, idx) => {
                          const resolved = resolveParticipantProfile(p);
                          const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                          return (
                            <UserAvatar
                              key={p.id || idx}
                              src={resolved.profileImage}
                              name={resolved.name}
                              size={28}
                              bg={pal.bg}
                              color={pal.color}
                              className="meeting-avatar-chip"
                              title={`${resolved.name}${resolved.role ? ` (${resolved.role})` : ''}`}
                            />
                          );
                        })}
                        {extraCount > 0 && (
                          <span className="meeting-avatar-chip meeting-avatar-extra">
                            +{extraCount}
                          </span>
                        )}
                        <span className="meeting-attendees-count-text" style={{ marginLeft: '8px' }}>
                          {participants.length} {participants.length === 1 ? 'attendee' : 'attendees'}
                        </span>
                      </>
                    )}
                  </button>

                  <div className="meeting-card-cta-group" onClick={(e) => e.stopPropagation()}>
                    {(meeting.linkExpired || meeting.status !== 'upcoming') ? (
                      <span className="meeting-link-expired-pill">Link Expired</span>
                    ) : (
                      <>
                        {(meeting.meetingLink || meeting.location) && (
                          <button
                            type="button"
                            className="meeting-copy-btn"
                            onClick={(e) => handleCopyLink(meeting, e)}
                            title={meeting.mode === 'online' ? 'Copy meeting link' : 'Copy room/location'}
                          >
                            {copiedId === meeting.id ? <Check size={12} style={{ color: '#166534' }} /> : <Copy size={12} />}
                            <span>{copiedId === meeting.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        )}
                        {meeting.mode === 'online' && meeting.meetingLink && (
                          <button
                            type="button"
                            className="meeting-join-btn"
                            onClick={(e) => handleJoinMeeting(meeting, e)}
                          >
                            <span>Join</span>
                            <ArrowUpRight size={13} strokeWidth={2} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="meetings-table-card">
          <div className="meetings-table-wrap">
            <table className="meetings-table">
              <thead>
                <tr>
                  <th>Meeting</th>
                  <th>Date &amp; Time</th>
                  <th>Type &amp; Mode</th>
                  <th>Attendees</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedMeetings.map((meeting) => (
                  <tr key={meeting.id} onClick={() => setSelectedMeeting(meeting)}>
                    <td>
                      <div style={{ fontWeight: 600, color: '#0f172a' }}>{meeting.title}</div>
                      <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                        Host: {meeting.hostName}{meeting.branchName ? ` · ${meeting.branchName}` : ''}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 500, color: '#0f172a' }}>{formatDisplayDate(meeting.date)}</div>
                      <div style={{ fontSize: '12px', color: '#64748b' }}>
                        {formatTime12h(meeting.startTime)} – {formatTime12h(meeting.endTime)}
                      </div>
                    </td>
                    <td>
                      <div className="meeting-badges">
                        <span className="meeting-type-pill">{meeting.type}</span>
                        <span className={`meeting-mode-pill ${meeting.mode}`}>
                          {meeting.mode === 'online' ? (meeting.platform || 'Online') : 'In-Person'}
                        </span>
                      </div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="meeting-attendees-trigger"
                        onClick={(e) => openAttendeesModal(meeting, e)}
                        title="Click to view invited and joined attendees"
                      >
                        <span className="meeting-attendees-num">
                          {(meeting.participants || []).length}
                        </span>{' '}
                        <span className="meeting-attendees-sub">invited</span>
                      </button>
                    </td>
                    <td>
                      <span className={`meeting-status-pill ${meeting.status}`}>
                        <span className="meeting-status-dot" />
                        <span>{meeting.status}</span>
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: '6px' }}>
                        {canUpdate && (
                          <button
                            type="button"
                            className="meeting-copy-btn"
                            onClick={() => openEditModal(meeting)}
                          >
                            <Edit2 size={12} />
                            <span>Edit</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            className="meeting-delete-btn"
                            onClick={(e) => handleDeleteMeeting(meeting.id, e)}
                            title="Delete meeting"
                          >
                            <Trash2 size={12} />
                            <span>Delete</span>
                          </button>
                        )}
                        {meeting.mode === 'online' && meeting.meetingLink && meeting.status === 'upcoming' && (
                          <button
                            type="button"
                            className="meeting-join-btn"
                            onClick={(e) => handleJoinMeeting(meeting, e)}
                          >
                            <span>Join</span>
                            <ArrowUpRight size={13} strokeWidth={2} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {filteredMeetings.length > 0 && (
        <div className="meetings-pagination" style={viewMode === 'grid' ? { marginTop: '16px', borderRadius: '12px', border: '1px solid #e2e8f0' } : { borderRadius: '0 0 12px 12px', border: '1px solid #e2e8f0', borderTop: 'none' }}>
          <span className="meetings-page-info">
            Showing {(currentPage - 1) * MEETINGS_PER_PAGE + 1}–{Math.min(currentPage * MEETINGS_PER_PAGE, filteredMeetings.length)} of {filteredMeetings.length} {filteredMeetings.length === 1 ? 'meeting' : 'meetings'}
          </span>
          <div className="meetings-page-controls">
            <button
              type="button"
              className="meetings-page-btn"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} />
            </button>
            {Array.from({ length: totalMeetingPages }, (_, i) => i + 1).map((pageNum) => (
              <button
                key={pageNum}
                type="button"
                className={`meetings-page-btn${currentPage === pageNum ? ' active' : ''}`}
                onClick={() => setCurrentPage(pageNum)}
              >
                {pageNum}
              </button>
            ))}
            <button
              type="button"
              className="meetings-page-btn"
              disabled={currentPage >= totalMeetingPages}
              onClick={() => setCurrentPage((p) => Math.min(totalMeetingPages, p + 1))}
              aria-label="Next page"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Schedule / Edit Meeting Modal */}
      {showCreateModal && (
        <div
          className="meetings-modal-overlay"
          onClick={() => {
            if (isSubmitting) return;
            setShowCreateModal(false);
            setEditingMeetingId(null);
          }}
        >
          <div className="meetings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="meetings-modal-header">
              <div>
                <h2 className="meetings-modal-title">
                  {editingMeetingId
                    ? 'Edit Meeting'
                    : (formData.isInstant ? 'Start Instant Meeting' : 'Schedule New Meeting')}
                </h2>
                <p className="meetings-modal-sub">
                  {formData.isInstant
                    ? 'Launch a NexMeet session now and notify attendees immediately'
                    : 'Set meeting schedule, NexMeet link, participants, and agenda'}
                </p>
              </div>
              <button
                type="button"
                className="meetings-modal-close"
                disabled={isSubmitting}
                onClick={() => {
                  if (isSubmitting) return;
                  setShowCreateModal(false);
                  setEditingMeetingId(null);
                }}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveMeeting} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div className="meetings-modal-body">
                {/* Title */}
                <div className="meetings-field">
                  <label className="meetings-label">
                    Meeting Title<span className="meetings-req">*</span>
                  </label>
                  <input
                    type="text"
                    className="meetings-input"
                    placeholder="Enter meeting title..."
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    required
                  />
                </div>

                {/* Meeting Type */}
                <div className="meetings-field">
                  <label className="meetings-label">Meeting Type</label>
                  <select
                    className="meetings-input"
                    value={formData.type}
                    onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                  >
                    {MEETING_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                {/* Date & Time */}
                <div className="meetings-form-grid-3">
                  <div className="meetings-field">
                    <label className="meetings-label">
                      Date<span className="meetings-req">*</span>
                    </label>
                    <input
                      type="date"
                      className="meetings-input"
                      value={formData.date}
                      onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                      required
                    />
                  </div>

                  <div className="meetings-field">
                    <label className="meetings-label">
                      Start Time<span className="meetings-req">*</span>
                    </label>
                    <input
                      type="time"
                      className="meetings-input"
                      value={formData.startTime}
                      onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
                      required
                    />
                  </div>

                  <div className="meetings-field">
                    <div className="meetings-label-row">
                      <label className="meetings-label">
                        End Time<span className="meetings-req">*</span>
                      </label>
                      {liveDuration && (
                        <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#166534' }}>
                          {liveDuration}
                        </span>
                      )}
                    </div>
                    <input
                      type="time"
                      className="meetings-input"
                      value={formData.endTime}
                      onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div className="meetings-duration-presets">
                  <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Quick duration:</span>
                  {[15, 30, 45, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className="meetings-preset-btn"
                      onClick={() => applyDurationPreset(mins)}
                    >
                      {mins === 60 ? '1 hr' : `${mins} min`}
                    </button>
                  ))}
                </div>

                {/* Locked Meeting Mode & Platform + NexMeet Link */}
                <div className="meetings-form-grid-2">
                  <div className="meetings-field">
                    <label className="meetings-label">Meeting Mode</label>
                    <div className="meetings-input-locked" aria-readonly="true" title="Online video mode">
                      <span className="meetings-locked-left">
                        <Video size={15} strokeWidth={1.85} style={{ color: '#166534' }} />
                        <span>Online</span>
                      </span>
                    </div>
                  </div>

                  <div className="meetings-field">
                    <label className="meetings-label">Platform</label>
                    <div className="meetings-input-locked" aria-readonly="true" title="NexMeet">
                      <span className="meetings-locked-left">
                        <NexMeetMark size={16} />
                        <span>NexMeet</span>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="meetings-field">
                  <label className="meetings-label">NexMeet Link</label>
                  <div className="meetings-link-row">
                    <input
                      type="url"
                      className="meetings-input"
                      placeholder="Enter or generate NexMeet link..."
                      value={formData.meetingLink}
                      onChange={(e) => setFormData({ ...formData, meetingLink: e.target.value })}
                    />
                    <button
                      type="button"
                      className="meetings-gen-btn"
                      onClick={() =>
                        setFormData((prev) => ({
                          ...prev,
                          meetingLink: generateMeetingCodeLink(),
                        }))
                      }
                    >
                      Generate Link
                    </button>
                  </div>
                </div>

                {/* Participants */}
                <div className="meetings-field meetings-participants-box" ref={participantsRef}>
                  <div className="meetings-label-row">
                    <label className="meetings-label">Participants &amp; Guests</label>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>
                      {formData.participants.length} selected
                    </span>
                  </div>

                  <div
                    className={`meetings-participants-trigger${showParticipantsDd ? ' open' : ''}`}
                    onClick={() => setShowParticipantsDd((prev) => !prev)}
                  >
                    <div className="meetings-chip-list">
                      {formData.participants.length === 0 ? (
                        <span style={{ fontSize: '13px', color: '#94a3b8' }}>
                          Select employees or enter guest email...
                        </span>
                      ) : areAllEmployeesSelected ? (
                        <>
                          <span className="meetings-chip">
                            <Users size={13} style={{ color: '#166534', flexShrink: 0 }} />
                            <span>All Employees ({employees.length})</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const empIds = new Set(employees.map((emp) => String(emp._id || emp.id)));
                                setFormData((prev) => ({
                                  ...prev,
                                  participants: prev.participants.filter((item) => !empIds.has(String(item.id))),
                                }));
                              }}
                            >
                              ×
                            </button>
                          </span>
                          {formData.participants
                            .filter((p) => String(p.id).startsWith('guest-'))
                            .map((p) => {
                              const resolved = resolveParticipantProfile(p);
                              return (
                                <span key={p.id} className="meetings-chip">
                                  <UserAvatar
                                    src={resolved.profileImage}
                                    name={resolved.name}
                                    size={18}
                                    bg="#dcfce7"
                                    color="#166534"
                                  />
                                  <span>{resolved.name}</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setFormData((prev) => ({
                                        ...prev,
                                        participants: prev.participants.filter((item) => item.id !== p.id),
                                      }));
                                    }}
                                  >
                                    ×
                                  </button>
                                </span>
                              );
                            })}
                        </>
                      ) : (
                        formData.participants.map((p) => {
                          const resolved = resolveParticipantProfile(p);
                          return (
                            <span key={p.id} className="meetings-chip">
                              <UserAvatar
                                src={resolved.profileImage}
                                name={resolved.name}
                                size={18}
                                bg="#dcfce7"
                                color="#166534"
                              />
                              <span>{resolved.name}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFormData((prev) => ({
                                    ...prev,
                                    participants: prev.participants.filter((item) => item.id !== p.id),
                                  }));
                                }}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })
                      )}
                    </div>
                    <Users size={15} style={{ color: '#64748b', flexShrink: 0 }} />
                  </div>

                  {showParticipantsDd && (
                    <div className="meetings-participants-dd" onClick={(e) => e.stopPropagation()}>
                      <div style={{ padding: '10px 12px', borderBottom: '1px solid #f1f5f9', background: '#ffffff', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <input
                            type="text"
                            className="meetings-input"
                            style={{ height: '35px', fontSize: '12.5px', flex: 1 }}
                            placeholder="Enter employee name, branch, or email..."
                            value={participantSearch}
                            onChange={(e) => setParticipantSearch(e.target.value)}
                            autoFocus
                          />
                          <select
                            className="meetings-select"
                            style={{ height: '35px', fontSize: '12px', padding: '4px 10px' }}
                            value={participantBranchFilter}
                            onChange={(e) => setParticipantBranchFilter(e.target.value)}
                          >
                            <option value="all">All Branches</option>
                            <option value="unassigned">Unassigned</option>
                            {branches.map((b) => (
                              <option key={b._id} value={b._id}>
                                {b.branchName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <input
                            type="email"
                            className="meetings-input"
                            style={{ height: '34px', fontSize: '12.5px' }}
                            placeholder="Enter guest email address..."
                            value={guestEmailInput}
                            onChange={(e) => setGuestEmailInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddGuestEmail();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="meetings-gen-btn"
                            onClick={handleAddGuestEmail}
                          >
                            Add Guest
                          </button>
                        </div>
                      </div>

                      <div className="meetings-select-all-row">
                        <button
                          type="button"
                          className="meetings-select-all-btn"
                          onClick={handleToggleSelectAllEmployees}
                        >
                          <Users size={13} />
                          <span>
                            {filteredPickerEmployees.length > 0 &&
                            filteredPickerEmployees.every((emp) =>
                              formData.participants.some((p) => String(p.id) === String(emp._id || emp.id))
                            )
                              ? `Deselect ${participantBranchFilter === 'all' && !participantSearch.trim() ? 'All Employees' : 'Matching'} (${filteredPickerEmployees.length})`
                              : `Select ${participantBranchFilter === 'all' && !participantSearch.trim() ? 'All Employees' : 'Matching'} (${filteredPickerEmployees.length})`}
                          </span>
                        </button>
                        {formData.participants.length > 0 && (
                          <button
                            type="button"
                            className="meetings-clear-all-btn"
                            onClick={() => setFormData((prev) => ({ ...prev, participants: [] }))}
                          >
                            Clear all
                          </button>
                        )}
                      </div>

                      <div className="meetings-participants-scroll">
                        {loadingBranchEmployees ? (
                          <div style={{ padding: '16px', textAlign: 'center', fontSize: '12.5px', color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                            <Loader2 size={14} className="meetings-btn-spin" />
                            <span>Fetching branch employees...</span>
                          </div>
                        ) : filteredPickerEmployees.length === 0 ? (
                          <div style={{ padding: '14px', textAlign: 'center', fontSize: '12.5px', color: '#64748b' }}>
                            No employees found in this branch. You can add external guests by email above.
                          </div>
                        ) : (
                          filteredPickerEmployees.map((emp, idx) => {
                            const empId = String(emp._id || emp.id);
                            const isSelected = formData.participants.some((p) => String(p.id) === empId);
                            const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee';
                            const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                            return (
                              <button
                                key={empId}
                                type="button"
                                className={`meetings-participant-opt${isSelected ? ' selected' : ''}`}
                                onClick={() => handleToggleEmployeeParticipant(emp)}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                                  <UserAvatar
                                    src={emp.profileImage}
                                    name={fullName}
                                    size={34}
                                    bg={pal.bg}
                                    color={pal.color}
                                  />
                                  <div style={{ minWidth: 0, flex: 1 }}>
                                    <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {fullName}
                                    </div>
                                    <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '1px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {emp.officialEmail || emp.email || 'Email not provided'}
                                    </div>
                                  </div>
                                </div>
                                {isSelected && <Check size={15} style={{ color: '#166534', flexShrink: 0 }} />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Agenda & Reminder */}
                <div className="meetings-field">
                  <label className="meetings-label">Agenda &amp; Notes</label>
                  <textarea
                    className="meetings-textarea"
                    placeholder="Enter meeting agenda, discussion points, or notes..."
                    value={formData.agenda}
                    onChange={(e) => setFormData({ ...formData, agenda: e.target.value })}
                  />
                </div>

                <label className="meetings-toggle-row">
                  <div className="meetings-toggle-info">
                    <Bell size={16} strokeWidth={1.8} style={{ color: '#166534', flexShrink: 0 }} />
                    <div>
                      <div className="meetings-toggle-title">
                        {formData.isInstant
                          ? 'Send notification & email immediately'
                          : 'Send reminder on mails & notifications'}
                      </div>
                      <div className="meetings-toggle-sub">
                        {formData.isInstant
                          ? 'Immediately notify all selected attendees via email and in-app notification when created'
                          : 'Automatically notify all selected attendees 15 minutes before the meeting starts'}
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    className="meetings-toggle-input"
                    checked={Boolean(formData.sendReminder)}
                    onChange={(e) => setFormData({ ...formData, sendReminder: e.target.checked })}
                  />
                  <span className="meetings-toggle-switch" aria-hidden="true" />
                </label>
              </div>

              <div className="meetings-modal-footer">
                <button
                  type="button"
                  className="meetings-btn-secondary"
                  disabled={isSubmitting}
                  onClick={() => {
                    if (isSubmitting) return;
                    setShowCreateModal(false);
                    setEditingMeetingId(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="meetings-btn-primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={15} className="meetings-btn-spin" />
                      <span>
                        {editingMeetingId
                          ? 'Saving Changes...'
                          : (formData.isInstant ? 'Starting Meeting...' : 'Scheduling Meeting...')}
                      </span>
                    </>
                  ) : (
                    editingMeetingId
                      ? 'Save Changes'
                      : (formData.isInstant ? 'Start Instant Meeting' : 'Schedule Meeting')
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Slide-Over Meeting Detail Drawer */}
      {selectedMeeting && (
        <div className="meetings-drawer-backdrop" onClick={() => setSelectedMeeting(null)}>
          <aside className="meetings-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="meetings-drawer-header">
              <div>
                <div className="meeting-badges" style={{ marginBottom: '8px' }}>
                  <span className="meeting-type-pill">{selectedMeeting.type}</span>
                  <span className={`meeting-mode-pill ${selectedMeeting.mode}`}>
                    {selectedMeeting.mode === 'online' ? (selectedMeeting.platform || 'Online') : 'In-Person'}
                  </span>
                  <span className={`meeting-status-pill ${selectedMeeting.status}`}>
                    <span className="meeting-status-dot" />
                    <span>{selectedMeeting.status}</span>
                  </span>
                </div>
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#0f172a' }}>
                  {selectedMeeting.title}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                  Hosted by {selectedMeeting.hostName}{selectedMeeting.branchName ? ` · ${selectedMeeting.branchName}` : ''}
                </p>
              </div>
              <button
                type="button"
                className="meetings-modal-close"
                onClick={() => setSelectedMeeting(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="meetings-drawer-body">
              <div className="meeting-meta-stack">
                <div className="meeting-meta-item">
                  <Calendar size={15} style={{ color: '#166534' }} />
                  <span>{formatDisplayDate(selectedMeeting.date)}</span>
                </div>
                <div className="meeting-meta-item">
                  <Clock size={15} style={{ color: '#166534' }} />
                  <span>
                    {formatTime12h(selectedMeeting.startTime)} – {formatTime12h(selectedMeeting.endTime)}
                    {calcDurationLabel(selectedMeeting.startTime, selectedMeeting.endTime)
                      ? ` (${calcDurationLabel(selectedMeeting.startTime, selectedMeeting.endTime)})`
                      : ''}
                  </span>
                </div>
                <div className="meeting-meta-item">
                  {selectedMeeting.mode === 'online' ? (
                    <Video size={15} style={{ color: (selectedMeeting.linkExpired || selectedMeeting.status !== 'upcoming') ? '#94a3b8' : '#0284c7' }} />
                  ) : (
                    <MapPin size={15} style={{ color: '#d97706' }} />
                  )}
                  {selectedMeeting.mode === 'online' && (selectedMeeting.linkExpired || selectedMeeting.status !== 'upcoming') ? (
                    <span className="meeting-link-expired-row">
                      <span style={{ wordBreak: 'break-all', textDecoration: 'line-through', color: '#94a3b8' }}>
                        {selectedMeeting.meetingLink || 'Meeting link'}
                      </span>
                      <span className="meeting-link-expired-pill">Expired</span>
                    </span>
                  ) : (
                    <span style={{ wordBreak: 'break-all' }}>
                      {selectedMeeting.mode === 'online'
                        ? (selectedMeeting.meetingLink || 'Link not provided')
                        : (selectedMeeting.location || 'Office Conference Room')}
                    </span>
                  )}
                </div>
              </div>

              {selectedMeeting.mode === 'online' && selectedMeeting.meetingLink && (
                (selectedMeeting.linkExpired || selectedMeeting.status !== 'upcoming') ? (
                  <div className="meeting-expired-banner">
                    <span>This meeting has ended and its NexMeet link is no longer valid.</span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      className="meetings-btn-primary"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={(e) => handleJoinMeeting(selectedMeeting, e)}
                    >
                      <Video size={15} strokeWidth={1.9} />
                      <span>Join {selectedMeeting.platform || 'Meeting'}</span>
                      <ArrowUpRight size={14} strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      className="meetings-btn-secondary"
                      onClick={(e) => handleCopyLink(selectedMeeting, e)}
                    >
                      {copiedId === selectedMeeting.id ? <Check size={14} style={{ color: '#166534' }} /> : <Copy size={14} />}
                      <span>{copiedId === selectedMeeting.id ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                )
              )}

              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Agenda &amp; Notes
                </h4>
                <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '13px', lineHeight: 1.6, color: '#334155', whiteSpace: 'pre-wrap' }}>
                  {selectedMeeting.agenda || 'No agenda notes added yet.'}
                </div>
              </div>

              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Participants ({(selectedMeeting.participants || []).length})
                </h4>
                {(selectedMeeting.participants || []).length === 0 ? (
                  <p style={{ fontSize: '13px', color: '#94a3b8', margin: 0 }}>No attendees added yet.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {selectedMeeting.participants.map((p, idx) => {
                      const resolved = resolveParticipantProfile(p);
                      const isJoined = resolved.status === 'joined';
                      const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                      return (
                        <div
                          key={p.id || idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: '8px 10px',
                            borderRadius: '10px',
                            border: '1px solid #f1f5f9',
                            background: '#ffffff',
                          }}
                        >
                          <UserAvatar
                            src={resolved.profileImage}
                            name={resolved.name}
                            size={34}
                            bg={pal.bg}
                            color={pal.color}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>{resolved.name}</div>
                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                              {[resolved.role, resolved.email].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <span className={`meeting-attendee-status-pill ${isJoined ? 'joined' : 'invited'}`}>
                            <span className="meeting-attendee-status-dot" />
                            <span>{isJoined ? 'Joined' : 'Invited'}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {(canUpdate || canDelete) && (
              <div className="meetings-drawer-footer">
                <div style={{ display: 'flex', gap: '8px' }}>
                  {canUpdate && (
                    <button
                      type="button"
                      className="meetings-btn-secondary"
                      onClick={() => openEditModal(selectedMeeting)}
                    >
                      <Edit2 size={13} />
                      <span>Edit</span>
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="meetings-btn-secondary"
                      style={{ color: '#dc2626', borderColor: '#fecaca' }}
                      onClick={(e) => handleDeleteMeeting(selectedMeeting.id, e)}
                    >
                      <Trash2 size={13} />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
                {canUpdate && selectedMeeting.status === 'upcoming' && (
                  <button
                    type="button"
                    className="meetings-btn-primary"
                    onClick={(e) => handleUpdateStatus(selectedMeeting.id, 'completed', e)}
                  >
                    <CheckCircle2 size={14} />
                    <span>Mark Completed</span>
                  </button>
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Attendees Invited & Joined Modal */}
      {attendeesModalMeeting && (() => {
        const allParticipants = (attendeesModalMeeting.participants || []).map(resolveParticipantProfile);
        const joinedList = allParticipants.filter((p) => p.status === 'joined');
        const invitedOnlyList = allParticipants.filter((p) => p.status !== 'joined');
        const q = attendeeModalSearch.trim().toLowerCase();
        const tabFiltered =
          attendeeStatusTab === 'joined'
            ? joinedList
            : attendeeStatusTab === 'invited'
              ? invitedOnlyList
              : allParticipants;
        const visibleAttendees = q
          ? tabFiltered.filter((p) =>
            `${p.name || ''} ${p.email || ''} ${p.role || ''} ${p.branchName || ''}`.toLowerCase().includes(q)
          )
          : tabFiltered;

        return (
          <div
            className="meetings-modal-overlay"
            onClick={() => setAttendeesModalMeeting(null)}
          >
            <div
              className="meetings-modal meetings-attendees-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="meetings-modal-header">
                <div style={{ minWidth: 0 }}>
                  <h2 className="meetings-modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Users size={18} style={{ color: '#166534', flexShrink: 0 }} />
                    <span>Meeting Attendees</span>
                  </h2>
                  <p className="meetings-modal-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {attendeesModalMeeting.title} · {formatDisplayDate(attendeesModalMeeting.date)} · {formatTime12h(attendeesModalMeeting.startTime)}
                  </p>
                </div>
                <button
                  type="button"
                  className="meetings-modal-close"
                  onClick={() => setAttendeesModalMeeting(null)}
                  aria-label="Close attendees list"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="meetings-attendees-summary-bar">
                <div className="meetings-attendees-tabs">
                  <button
                    type="button"
                    className={`meetings-attendee-tab ${attendeeStatusTab === 'all' ? 'active' : ''}`}
                    onClick={() => setAttendeeStatusTab('all')}
                  >
                    <span>All Invited</span>
                    <span className="meetings-attendee-tab-count">{allParticipants.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`meetings-attendee-tab ${attendeeStatusTab === 'joined' ? 'active' : ''}`}
                    onClick={() => setAttendeeStatusTab('joined')}
                  >
                    <span className="meeting-attendee-status-dot" style={{ background: '#16a34a' }} />
                    <span>Joined</span>
                    <span className="meetings-attendee-tab-count">{joinedList.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`meetings-attendee-tab ${attendeeStatusTab === 'invited' ? 'active' : ''}`}
                    onClick={() => setAttendeeStatusTab('invited')}
                  >
                    <span className="meeting-attendee-status-dot" style={{ background: '#2563eb' }} />
                    <span>Invited (Pending)</span>
                    <span className="meetings-attendee-tab-count">{invitedOnlyList.length}</span>
                  </button>
                </div>

                {allParticipants.length > 4 && (
                  <div className="meetings-search-wrap" style={{ minWidth: '220px', flex: '0 1 260px' }}>
                    <Search size={14} className="meetings-search-icon" />
                    <input
                      type="text"
                      className="meetings-search-input"
                      style={{ height: '34px', fontSize: '12.5px' }}
                      placeholder="Search name or email..."
                      value={attendeeModalSearch}
                      onChange={(e) => setAttendeeModalSearch(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <div className="meetings-attendees-list-body">
                {visibleAttendees.length === 0 ? (
                  <div className="meetings-attendees-empty">
                    <Users size={24} style={{ color: '#94a3b8', marginBottom: '6px' }} />
                    <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#334155' }}>
                      {allParticipants.length === 0
                        ? 'No attendees have been invited yet'
                        : 'No attendees match this filter'}
                    </div>
                  </div>
                ) : (
                  visibleAttendees.map((p, idx) => {
                    const isJoined = p.status === 'joined';
                    const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                    return (
                      <div key={p.id || idx} className="meetings-attendee-row">
                        <UserAvatar
                          src={p.profileImage}
                          name={p.name}
                          size={40}
                          bg={pal.bg}
                          color={pal.color}
                        />
                        <div className="meetings-attendee-info">
                          <div className="meetings-attendee-name-line">
                            <span className="meetings-attendee-name">{p.name}</span>
                            {p.role && (
                              <span className="meetings-attendee-role-tag">{p.role}</span>
                            )}
                            {p.branchName && (
                              <span className="meetings-emp-branch-pill">{p.branchName}</span>
                            )}
                          </div>
                          <div className="meetings-attendee-email">
                            <Mail size={12} style={{ color: '#94a3b8', flexShrink: 0 }} />
                            <span>{p.email || 'Email not provided'}</span>
                          </div>
                        </div>

                        <div className="meetings-attendee-status-col">
                          <span className={`meeting-attendee-status-pill ${isJoined ? 'joined' : 'invited'}`}>
                            <span className="meeting-attendee-status-dot" />
                            <span>{isJoined ? 'Joined' : 'Invited'}</span>
                          </span>
                          {isJoined && p.joinedAt && (
                            <span className="meetings-attendee-time">at {p.joinedAt}</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {/* Live Joined Meeting Room Studio */}
      {activeRoomMeeting && (
        <NexMeetRoom
          meeting={activeRoomMeeting}
          currentUser={user}
          initialAdmissionStatus={joinedAdmissionStatus}
          branches={branches}
          resolveParticipantProfile={resolveParticipantProfile}
          onAddParticipants={handleAddParticipantInRoom}
          onSendMessage={handleSendRoomMessage}
          onMeetingSync={handleMeetingSync}
          onLeave={handleLeaveRoom}
        />
      )}
    </div>
  );
}

export default Meetings;
