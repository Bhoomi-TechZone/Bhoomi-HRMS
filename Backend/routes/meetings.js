const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { AccessToken } = require('livekit-server-sdk');
const router = express.Router();
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const Meeting = require('../models/Meeting');
const User = require('../models/User');
const { sendNotification } = require('../utils/socketNotifier');
const { dispatchMeetingEmails, formatDisplayDate, formatTime12h } = require('../utils/meetingNotifier');
const { finalizeEndedMeeting } = require('../utils/meetingLifecycle');

const generateMeetingCodeLink = () => {
  const seg = () => crypto.randomBytes(2).toString('hex');
  return `https://nexmeet.bhoomitechzone.in/room/${seg()}-${seg()}-${seg()}`;
};

const getTodayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const getMeetingViewScopeFilter = (user) => {
  const roleName = String(user?.role?.name || '').toLowerCase().trim();
  if (roleName === 'admin' || roleName === 'super admin' || roleName === 'director' || user?.isAdmin) {
    return {};
  }

  const perms = Array.isArray(user?.role?.permissions) ? user.role.permissions : [];
  const meetingPerm = perms.find((p) => String(p?.module || '').toLowerCase().trim() === 'meetings');
  const viewScope = String(meetingPerm?.viewScope || 'public').toLowerCase().trim();

  if (viewScope === 'public') {
    return {};
  }

  const myEmails = [user?.officialEmail, user?.email]
    .filter(Boolean)
    .map((e) => String(e).trim().toLowerCase());

  return {
    $or: [
      { host: user._id },
      { 'participants.user': user._id },
      ...(myEmails.length > 0 ? [{ 'participants.email': { $in: myEmails } }] : []),
    ],
  };
};

const formatMeetingResponse = (doc) => {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const participants = (Array.isArray(plain.participants) ? plain.participants : []).map((p) => {
    const populatedUser = p.user && typeof p.user === 'object' && p.user._id ? p.user : null;
    const resolvedName = p.name
      || (populatedUser ? `${populatedUser.firstName || ''} ${populatedUser.lastName || ''}`.trim() : '')
      || 'Participant';

    return {
      id: p.id || (populatedUser ? String(populatedUser._id) : ''),
      user: populatedUser ? String(populatedUser._id) : (p.user ? String(p.user) : null),
      name: resolvedName,
      role: p.role || populatedUser?.designation || populatedUser?.department || '',
      branchName: p.branchName || populatedUser?.branch?.branchName || '',
      email: p.email || populatedUser?.officialEmail || populatedUser?.email || '',
      profileImage: populatedUser?.profileImage || p.profileImage || '',
      status: p.status === 'joined' ? 'joined' : 'invited',
      joinedAt: p.joinedAt || '',
      isExternalGuest: Boolean(p.isExternalGuest),
    };
  });

  const populatedHost = plain.host && typeof plain.host === 'object' && plain.host._id ? plain.host : null;
  const resolvedHostName = plain.hostName
    || (populatedHost ? `${populatedHost.firstName || ''} ${populatedHost.lastName || ''}`.trim() : '')
    || 'Host';

  return {
    id: String(plain._id),
    _id: String(plain._id),
    title: plain.title,
    type: plain.type || 'Team Sync',
    date: plain.date,
    startTime: plain.startTime,
    endTime: plain.endTime,
    mode: plain.mode || 'online',
    platform: plain.platform || 'NexMeet',
    meetingLink: plain.meetingLink,
    branchName: plain.branchName || '',
    host: populatedHost ? String(populatedHost._id) : String(plain.host || ''),
    hostName: resolvedHostName,
    participants,
    agenda: plain.agenda || '',
    sendReminder: Boolean(plain.sendReminder),
    isInstant: Boolean(plain.isInstant),
    reminderTiming: plain.reminderTiming || (plain.isInstant ? 'immediate' : '15_mins_before'),
    status: plain.status || 'upcoming',
    linkExpired: Boolean(plain.linkExpired || (plain.status && plain.status !== 'upcoming')),
    sessionStarted: Boolean(plain.sessionStarted),
    endedAt: plain.endedAt || null,
    messages: (Array.isArray(plain.messages) ? plain.messages : []).map((m) => ({
      id: m._id ? String(m._id) : undefined,
      sender: m.sender ? String(m.sender) : null,
      senderName: m.senderName,
      text: m.text,
      time: m.time || '',
      createdAt: m.createdAt,
    })),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

async function resolveMeetingParticipants(rawList = [], existingParticipants = []) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const existingByKey = new Map();
  existingParticipants.forEach((p) => {
    const idKey = p.user ? String(p.user._id || p.user) : String(p.id || '');
    if (idKey) existingByKey.set(idKey, p);
    if (p.email) existingByKey.set(String(p.email).trim().toLowerCase(), p);
  });

  const candidateIds = [];
  const candidateEmails = [];

  rawList.forEach((p) => {
    const rawId = p?.user || p?._id || p?.id || '';
    if (rawId && mongoose.isValidObjectId(String(rawId))) {
      candidateIds.push(String(rawId));
    }
    const mail = String(p?.email || '').trim().toLowerCase();
    if (mail) candidateEmails.push(mail);
  });

  const userQueryOr = [];
  if (candidateIds.length > 0) userQueryOr.push({ _id: { $in: candidateIds } });
  if (candidateEmails.length > 0) {
    userQueryOr.push({ email: { $in: candidateEmails } });
    userQueryOr.push({ officialEmail: { $in: candidateEmails } });
  }

  const matchedUsers = userQueryOr.length > 0
    ? await User.find({ $or: userQueryOr })
        .select('firstName lastName designation department email officialEmail profileImage branch')
        .populate('branch', 'branchName')
        .lean()
    : [];

  const userById = new Map();
  const userByEmail = new Map();
  matchedUsers.forEach((u) => {
    userById.set(String(u._id), u);
    if (u.email) userByEmail.set(String(u.email).trim().toLowerCase(), u);
    if (u.officialEmail) userByEmail.set(String(u.officialEmail).trim().toLowerCase(), u);
  });

  const seenKeys = new Set();
  const normalized = [];

  rawList.forEach((item) => {
    const rawId = String(item?.user || item?._id || item?.id || '').trim();
    const rawEmail = String(item?.email || '').trim().toLowerCase();
    const matched = (mongoose.isValidObjectId(rawId) ? userById.get(rawId) : null)
      || (rawEmail ? userByEmail.get(rawEmail) : null);

    const dedupeKey = matched ? String(matched._id) : (rawEmail || rawId);
    if (!dedupeKey || seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    const prev = (matched ? existingByKey.get(String(matched._id)) : null)
      || existingByKey.get(rawId)
      || existingByKey.get(rawEmail);

    const fullName = matched
      ? `${matched.firstName || ''} ${matched.lastName || ''}`.trim() || item?.name || 'Employee'
      : (String(item?.name || '').trim() || rawEmail.split('@')[0] || 'Guest');

    normalized.push({
      user: matched ? matched._id : null,
      id: matched ? String(matched._id) : (rawId || `guest-${Date.now()}`),
      name: fullName,
      role: item?.role || matched?.designation || matched?.department || (matched ? 'Employee' : 'External Guest'),
      branchName: item?.branchName || matched?.branch?.branchName || '',
      email: rawEmail || String(matched?.officialEmail || matched?.email || '').trim().toLowerCase(),
      profileImage: matched?.profileImage || item?.profileImage || '',
      status: prev?.status === 'joined' ? 'joined' : (item?.status === 'joined' ? 'joined' : 'invited'),
      joinedAt: prev?.joinedAt || item?.joinedAt || '',
      joinedAtDate: prev?.joinedAtDate || null,
      isExternalGuest: !matched,
    });
  });

  return normalized;
}

const populateMeetingQuery = (query) => query
  .populate('host', 'firstName lastName profileImage email officialEmail')
  .populate({
    path: 'participants.user',
    select: 'firstName lastName profileImage email officialEmail designation department branch',
    populate: { path: 'branch', select: 'branchName' },
  });

// GET /api/meetings — Fetch meetings + KPI counts scoped to user role
router.get('/', auth, checkPermission('meetings', 'read'), async (req, res) => {
  try {
    const scopeFilter = getMeetingViewScopeFilter(req.user);
    const docs = await populateMeetingQuery(
      Meeting.find(scopeFilter).sort({ date: -1, startTime: -1, createdAt: -1 })
    ).lean();

    const meetings = docs.map(formatMeetingResponse);
    const todayISO = getTodayISO();

    const stats = {
      total: meetings.length,
      upcoming: meetings.filter((m) => m.status === 'upcoming').length,
      today: meetings.filter((m) => m.date === todayISO && m.status !== 'cancelled').length,
      completed: meetings.filter((m) => m.status === 'completed').length,
      cancelled: meetings.filter((m) => m.status === 'cancelled').length,
    };

    res.json({ meetings, stats });
  } catch (error) {
    console.error('[Meetings API] Error fetching meetings:', error);
    res.status(500).json({ message: 'Error fetching meetings' });
  }
});

// POST /api/meetings — Create scheduled or instant meeting
router.post('/', auth, checkPermission('meetings', 'create'), async (req, res) => {
  try {
    const {
      title,
      type,
      date,
      startTime,
      endTime,
      meetingLink,
      participants: rawParticipants,
      agenda,
      sendReminder,
      isInstant,
      branchName,
    } = req.body;

    if (!title || !String(title).trim()) {
      return res.status(400).json({ message: 'Meeting title is required' });
    }
    if (!date || !startTime || !endTime) {
      return res.status(400).json({ message: 'Meeting date, start time, and end time are required' });
    }

    const participants = await resolveMeetingParticipants(rawParticipants || []);
    const activeCount = await User.countDocuments({ isActive: true });
    const internalCount = participants.filter((p) => p.user).length;
    const branchSet = new Set(participants.map((p) => p.branchName).filter(Boolean));
    const resolvedBranchSummary = branchName
      || (activeCount > 0 && internalCount >= activeCount
        ? 'All Branches'
        : (branchSet.size > 0 ? Array.from(branchSet).slice(0, 2).join(', ') : ''));

    const hostFullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim()
      || req.user.email
      || 'Host';

    const instantFlag = Boolean(isInstant);
    const reminderFlag = sendReminder !== undefined ? Boolean(sendReminder) : true;

    const created = await Meeting.create({
      title: String(title).trim(),
      type: String(type || 'Team Sync').trim(),
      date: String(date).trim(),
      startTime: String(startTime).trim(),
      endTime: String(endTime).trim(),
      mode: 'online',
      platform: 'NexMeet',
      meetingLink: String(meetingLink || '').trim() || generateMeetingCodeLink(),
      branchName: resolvedBranchSummary,
      host: req.user._id,
      hostName: hostFullName,
      participants,
      agenda: String(agenda || '').trim(),
      sendReminder: reminderFlag,
      isInstant: instantFlag,
      reminderTiming: instantFlag ? 'immediate' : '15_mins_before',
      reminderDispatched: instantFlag && reminderFlag,
      reminderDispatchedAt: instantFlag && reminderFlag ? new Date() : null,
      status: 'upcoming',
    });

    const populated = await populateMeetingQuery(Meeting.findById(created._id)).lean();
    const formatted = formatMeetingResponse(populated);
    const io = req.app.get('socketio');
    const origin = req.headers.origin || '';
    const portalLink = origin ? `${origin}/operations/meetings/overview` : formatted.meetingLink;

    // Background in-app notifications & emails so meeting creation returns immediately
    setImmediate(async () => {
      try {
        const internalUsers = formatted.participants.filter(
          (p) => p.user && String(p.user) !== String(req.user._id)
        );

        await Promise.all(
          internalUsers.map((p) =>
            sendNotification(
              io,
              p.user,
              instantFlag ? 'Instant NexMeet Started' : 'New NexMeet Scheduled',
              instantFlag
                ? `${hostFullName} started an instant meeting: ${formatted.title}`
                : `${hostFullName} invited you to "${formatted.title}" on ${formatDisplayDate(formatted.date)} at ${formatTime12h(formatted.startTime)}`,
              'Meeting',
              '/operations/meetings/overview'
            )
          )
        );

        if (reminderFlag && formatted.participants.length > 0) {
          await dispatchMeetingEmails({
            meeting: formatted,
            recipients: formatted.participants.filter(
              (p) => String(p.user || '') !== String(req.user._id)
            ),
            subjectPrefix: instantFlag ? 'Instant Meeting Now' : 'Meeting Scheduled',
            headingLabel: instantFlag ? 'Instant Meeting Started' : 'Meeting Invitation',
            introLine: instantFlag
              ? `${hostFullName} has started an instant NexMeet video meeting and invited you to join immediately.`
              : `${hostFullName} has scheduled a NexMeet meeting and invited you to participate.`,
            portalUrl: portalLink,
          });
        }
      } catch (bgErr) {
        console.error('[Meetings API] Background notification/email error:', bgErr.message);
      }
    });

    res.status(201).json({ meeting: formatted });
  } catch (error) {
    console.error('[Meetings API] Error creating meeting:', error);
    res.status(500).json({ message: 'Error creating meeting' });
  }
});

// PUT /api/meetings/:id — Update meeting details & attendees
router.put('/:id', auth, checkPermission('meetings', 'update'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }

    const existing = await Meeting.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    const {
      title,
      type,
      date,
      startTime,
      endTime,
      meetingLink,
      participants: rawParticipants,
      agenda,
      sendReminder,
      isInstant,
      branchName,
    } = req.body;

    if (!title || !String(title).trim()) {
      return res.status(400).json({ message: 'Meeting title is required' });
    }

    const participants = await resolveMeetingParticipants(
      rawParticipants || [],
      existing.participants || []
    );

    const activeCount = await User.countDocuments({ isActive: true });
    const internalCount = participants.filter((p) => p.user).length;
    const branchSet = new Set(participants.map((p) => p.branchName).filter(Boolean));
    const resolvedBranchSummary = branchName !== undefined
      ? branchName
      : (activeCount > 0 && internalCount >= activeCount
        ? 'All Branches'
        : (branchSet.size > 0 ? Array.from(branchSet).slice(0, 2).join(', ') : existing.branchName));

    existing.title = String(title).trim();
    existing.type = String(type || existing.type).trim();
    existing.date = date ? String(date).trim() : existing.date;
    existing.startTime = startTime ? String(startTime).trim() : existing.startTime;
    existing.endTime = endTime ? String(endTime).trim() : existing.endTime;
    existing.meetingLink = String(meetingLink || existing.meetingLink || '').trim() || generateMeetingCodeLink();
    existing.branchName = resolvedBranchSummary;
    existing.participants = participants;
    existing.agenda = agenda !== undefined ? String(agenda).trim() : existing.agenda;
    if (sendReminder !== undefined) existing.sendReminder = Boolean(sendReminder);
    if (isInstant !== undefined) {
      existing.isInstant = Boolean(isInstant);
      existing.reminderTiming = existing.isInstant ? 'immediate' : '15_mins_before';
    }

    await existing.save();

    const populated = await populateMeetingQuery(Meeting.findById(existing._id)).lean();
    res.json({ meeting: formatMeetingResponse(populated) });
  } catch (error) {
    console.error('[Meetings API] Error updating meeting:', error);
    res.status(500).json({ message: 'Error updating meeting' });
  }
});

// PATCH /api/meetings/:id/status — Mark completed / cancelled / upcoming
router.patch('/:id/status', auth, checkPermission('meetings', 'update'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }
    const nextStatus = String(req.body?.status || '').trim().toLowerCase();
    if (!['upcoming', 'completed', 'cancelled'].includes(nextStatus)) {
      return res.status(400).json({ message: 'Invalid status value' });
    }

    const io = req.app.get('socketio');

    if (nextStatus === 'completed' || nextStatus === 'cancelled') {
      const finalized = await finalizeEndedMeeting(req.params.id, { nextStatus, io });
      if (!finalized) {
        return res.status(404).json({ message: 'Meeting not found' });
      }
      const roomsMap = req.app.get('activeMeetingRooms');
      if (roomsMap) roomsMap.delete(String(req.params.id));
      return res.json({ meeting: formatMeetingResponse(finalized) });
    }

    const updated = await populateMeetingQuery(
      Meeting.findByIdAndUpdate(
        req.params.id,
        { status: nextStatus, linkExpired: false, endedAt: null },
        { new: true }
      )
    ).lean();

    if (!updated) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    const formatted = formatMeetingResponse(updated);
    if (io) {
      io.emit('meetings:list-updated', { meetingId: formatted.id, status: formatted.status, linkExpired: formatted.linkExpired });
    }
    return res.json({ meeting: formatted });
  } catch (error) {
    console.error('[Meetings API] Error updating meeting status:', error);
    res.status(500).json({ message: 'Error updating meeting status' });
  }
});

// POST /api/meetings/:id/token — Issue LiveKit SFU room token (with clean fallback if SFU env is unset)
router.post('/:id/token', auth, checkPermission('meetings', 'read'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }

    const meeting = await Meeting.findById(req.params.id).lean();
    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    if (meeting.linkExpired || meeting.status !== 'upcoming') {
      return res.status(410).json({
        message: 'This meeting link has expired because the meeting has ended.',
        expired: true,
        status: meeting.status,
      });
    }

    const roomName = `nexmeet-${meeting._id}`;
    const livekitUrl = String(process.env.LIVEKIT_URL || '').trim();
    const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.json({
        sfuConfigured: false,
        mode: 'p2p-fallback',
        roomName,
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      });
    }

    const fullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim()
      || req.user.email
      || 'Employee';
    const roleName = String(req.user?.role?.name || '').toLowerCase().trim();
    const isHostOrAdmin = String(meeting.host) === String(req.user._id)
      || ['admin', 'super admin', 'director'].includes(roleName)
      || Boolean(req.user.isAdmin);

    const at = new AccessToken(apiKey, apiSecret, {
      identity: String(req.user._id),
      name: fullName,
      metadata: JSON.stringify({
        userId: String(req.user._id),
        name: fullName,
        role: req.user.designation || req.user.department || 'Employee',
        email: req.user.officialEmail || req.user.email || '',
        profileImage: req.user.profileImage || '',
      }),
      ttl: '6h',
    });

    at.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      roomAdmin: isHostOrAdmin,
    });

    const token = await at.toJwt();

    return res.json({
      sfuConfigured: true,
      mode: 'livekit',
      livekitUrl,
      token,
      roomName,
    });
  } catch (error) {
    console.error('[Meetings API] Error generating LiveKit token:', error);
    return res.status(500).json({ message: 'Error generating meeting room token' });
  }
});

// POST /api/meetings/:id/join — Mark current user as joined in meeting attendance
router.post('/:id/join', auth, checkPermission('meetings', 'read'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    if (meeting.linkExpired || meeting.status !== 'upcoming') {
      return res.status(410).json({
        message: 'This meeting link has expired because the meeting has ended.',
        expired: true,
        status: meeting.status,
      });
    }

    const myId = String(req.user._id);
    const myEmails = new Set(
      [req.user.officialEmail, req.user.email].filter(Boolean).map((e) => String(e).trim().toLowerCase())
    );
    const nowTimeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

    meeting.sessionStarted = true;
    if (!meeting.startedAt) meeting.startedAt = new Date();
    const alreadyActive = (meeting.activeUsers || []).some((uid) => String(uid) === myId);
    if (!alreadyActive) {
      meeting.activeUsers = [...(meeting.activeUsers || []), req.user._id];
    }

    meeting.participants = (meeting.participants || []).map((p) => {
      const matchesUser = (p.user && String(p.user) === myId)
        || (p.id && String(p.id) === myId)
        || (p.email && myEmails.has(String(p.email).trim().toLowerCase()));
      if (!matchesUser) return p;
      p.status = 'joined';
      if (!p.joinedAt) p.joinedAt = nowTimeStr;
      if (!p.joinedAtDate) p.joinedAtDate = new Date();
      return p;
    });

    await meeting.save();

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id)).lean();
    const formatted = formatMeetingResponse(populated);
    const io = req.app.get('socketio');
    if (io) {
      io.to(`meeting:${meeting._id}`).emit('meeting:updated', { meeting: formatted });
      io.emit('meetings:list-updated', { meetingId: formatted.id, status: formatted.status, linkExpired: formatted.linkExpired });
    }
    res.json({ meeting: formatted });
  } catch (error) {
    console.error('[Meetings API] Error joining meeting:', error);
    res.status(500).json({ message: 'Error joining meeting' });
  }
});

// POST /api/meetings/:id/leave — Leave meeting; automatically expires link & completes meeting once all users leave (or host ends for all)
router.post('/:id/leave', auth, checkPermission('meetings', 'read'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    const myId = String(req.user._id);
    const roleName = String(req.user?.role?.name || '').toLowerCase().trim();
    const canEndForAll = String(meeting.host) === myId
      || ['admin', 'super admin', 'director'].includes(roleName)
      || Boolean(req.user.isAdmin);
    const endForAll = Boolean(req.body?.endForAll) && canEndForAll;

    const io = req.app.get('socketio');
    const roomsMap = req.app.get('activeMeetingRooms');
    const mid = String(meeting._id);

    if (roomsMap && roomsMap.has(mid)) {
      const peersMap = roomsMap.get(mid);
      for (const [sid, peer] of peersMap.entries()) {
        if (endForAll || String(peer?.userId) === myId) {
          peersMap.delete(sid);
          if (io) {
            io.to(`meeting:${mid}`).emit('meeting:peer-left', {
              meetingId: mid,
              socketId: sid,
              userId: peer?.userId,
            });
          }
        }
      }
      if (peersMap.size === 0 || endForAll) {
        roomsMap.delete(mid);
      }
    }

    meeting.activeUsers = (meeting.activeUsers || []).filter((uid) => String(uid) !== myId);
    const remainingSocketCount = roomsMap?.get(mid)?.size || 0;

    if (
      endForAll
      || (meeting.status === 'upcoming' && meeting.sessionStarted && meeting.activeUsers.length === 0 && remainingSocketCount === 0)
    ) {
      const finalized = await finalizeEndedMeeting(meeting._id, { nextStatus: 'completed', io });
      return res.json({ meeting: formatMeetingResponse(finalized), ended: true });
    }

    await meeting.save();
    const populated = await populateMeetingQuery(Meeting.findById(meeting._id)).lean();
    const formatted = formatMeetingResponse(populated);
    if (io) {
      io.to(`meeting:${mid}`).emit('meeting:updated', { meeting: formatted });
    }
    return res.json({ meeting: formatted, ended: false });
  } catch (error) {
    console.error('[Meetings API] Error leaving meeting:', error);
    return res.status(500).json({ message: 'Error leaving meeting' });
  }
});

// POST /api/meetings/:id/participants — Add participant mid-call from real branch employees
router.post('/:id/participants', auth, checkPermission('meetings', ['create', 'update']), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }

    const meeting = await Meeting.findById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    const incoming = req.body?.participant || req.body;
    const resolvedList = await resolveMeetingParticipants([incoming], meeting.participants || []);
    if (resolvedList.length === 0) {
      return res.status(400).json({ message: 'Valid participant details are required' });
    }

    const candidate = resolvedList[0];
    const alreadyExists = (meeting.participants || []).some((p) => {
      if (candidate.user && p.user && String(p.user) === String(candidate.user)) return true;
      if (candidate.email && p.email && String(p.email).toLowerCase() === candidate.email) return true;
      return false;
    });

    if (!alreadyExists) {
      meeting.participants.push(candidate);
      await meeting.save();

      const io = req.app.get('socketio');
      const hostFullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || meeting.hostName;
      if (candidate.user && String(candidate.user) !== String(req.user._id)) {
        sendNotification(
          io,
          candidate.user,
          'Added to NexMeet Call',
          `${hostFullName} invited you to join "${meeting.title}"`,
          'Meeting',
          '/operations/meetings/overview'
        ).catch(() => {});
      }
      if (candidate.email) {
        const origin = req.headers.origin || '';
        dispatchMeetingEmails({
          meeting: meeting.toObject(),
          recipients: [candidate],
          subjectPrefix: 'Meeting Invite',
          headingLabel: 'Join Meeting Now',
          introLine: `${hostFullName} added you to the ongoing NexMeet session.`,
          portalUrl: origin ? `${origin}/operations/meetings/overview` : meeting.meetingLink,
        }).catch(() => {});
      }
    }

    const populated = await populateMeetingQuery(Meeting.findById(meeting._id)).lean();
    const formatted = formatMeetingResponse(populated);
    const io = req.app.get('socketio');
    if (io) {
      io.to(`meeting:${meeting._id}`).emit('meeting:updated', { meeting: formatted });
    }
    res.json({ meeting: formatted });
  } catch (error) {
    console.error('[Meetings API] Error adding participant:', error);
    res.status(500).json({ message: 'Error adding participant to meeting' });
  }
});

// POST /api/meetings/:id/messages — Persist in-call chat message
router.post('/:id/messages', auth, checkPermission('meetings', 'read'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }
    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ message: 'Message text is required' });
    }

    const senderName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.email || 'Participant';
    const time = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

    const updated = await Meeting.findByIdAndUpdate(
      req.params.id,
      {
        $push: {
          messages: {
            sender: req.user._id,
            senderName,
            text,
            time,
            createdAt: new Date(),
          },
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    const mappedMessages = (updated.messages || []).map((m) => ({
      id: m._id ? String(m._id) : undefined,
      sender: m.sender ? String(m.sender) : null,
      senderName: m.senderName,
      text: m.text,
      time: m.time || '',
      createdAt: m.createdAt,
    }));

    const io = req.app.get('socketio');
    if (io) {
      io.to(`meeting:${req.params.id}`).emit('meeting:chat-message', {
        meetingId: String(req.params.id),
        messages: mappedMessages,
      });
    }

    res.json({
      messages: mappedMessages,
    });
  } catch (error) {
    console.error('[Meetings API] Error saving meeting chat message:', error);
    res.status(500).json({ message: 'Error sending chat message' });
  }
});

// DELETE /api/meetings/:id — Delete meeting
router.delete('/:id', auth, checkPermission('meetings', 'delete'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid meeting ID' });
    }
    const deleted = await Meeting.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ message: 'Meeting not found' });
    }
    res.json({ message: 'Meeting deleted successfully', id: String(deleted._id) });
  } catch (error) {
    console.error('[Meetings API] Error deleting meeting:', error);
    res.status(500).json({ message: 'Error deleting meeting' });
  }
});

module.exports = router;
