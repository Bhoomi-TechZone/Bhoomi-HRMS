const mongoose = require('mongoose');
const { RoomServiceClient } = require('livekit-server-sdk');
const Meeting = require('../models/Meeting');
const Notification = require('../models/Notification');

const escapeRegex = (str) => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function markMeetingNotificationsRead(meetingId, { io = null, title = '', userId = null } = {}) {
  if (!meetingId && !title) return 0;

  try {
    const idStr = meetingId ? String(meetingId) : '';
    const matchClauses = [];

    if (idStr && mongoose.isValidObjectId(idStr)) {
      matchClauses.push({ relatedId: new mongoose.Types.ObjectId(idStr) });
    }

    const cleanTitle = String(title || '').trim();
    if (cleanTitle) {
      const quotedRegex = new RegExp(`"${escapeRegex(cleanTitle)}"`, 'i');
      const endsWithTitleRegex = new RegExp(`:\\s*${escapeRegex(cleanTitle)}$`, 'i');
      matchClauses.push({
        relatedId: null,
        $or: [
          { message: quotedRegex },
          { message: endsWithTitleRegex },
        ],
      });
    }

    if (matchClauses.length === 0) return 0;

    const filter = {
      type: 'Meeting',
      isRead: false,
      $or: matchClauses,
    };
    if (userId && mongoose.isValidObjectId(String(userId))) {
      filter.user = new mongoose.Types.ObjectId(String(userId));
    }

    const res = await Notification.updateMany(filter, { isRead: true });

    if (io) {
      const payload = { meetingId: idStr, title: cleanTitle };
      if (userId) {
        io.to(`user:${String(userId)}`).emit('notifications:meeting-completed', payload);
      } else {
        io.emit('notifications:meeting-completed', payload);
      }
    }

    return res?.modifiedCount || 0;
  } catch (err) {
    console.warn('[MeetingLifecycle] Failed marking meeting notifications read:', err.message);
    return 0;
  }
}

async function closeLivekitRoom(meetingId) {
  const rawUrl = String(process.env.LIVEKIT_URL || '').trim();
  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  if (!rawUrl || !apiKey || !apiSecret || !meetingId) return;

  const httpUrl = rawUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  try {
    const client = new RoomServiceClient(httpUrl, apiKey, apiSecret);
    await client.deleteRoom(`nexmeet-${meetingId}`);
  } catch {
    // Room may not exist yet or was already closed on LiveKit
  }
}

async function finalizeEndedMeeting(meetingId, { nextStatus = 'completed', io = null } = {}) {
  if (!meetingId) return null;
  const resolvedStatus = nextStatus === 'cancelled' ? 'cancelled' : 'completed';

  const updated = await Meeting.findByIdAndUpdate(
    meetingId,
    {
      status: resolvedStatus,
      linkExpired: true,
      endedAt: new Date(),
      activeUsers: [],
      waitingUsers: [],
    },
    { new: true }
  )
    .populate('host', 'firstName lastName profileImage email officialEmail')
    .populate({
      path: 'participants.user',
      select: 'firstName lastName profileImage email officialEmail designation department branch',
      populate: { path: 'branch', select: 'branchName' },
    })
    .lean();

  if (!updated) return null;

  closeLivekitRoom(meetingId).catch(() => {});
  await markMeetingNotificationsRead(updated._id, { io, title: updated.title });

  if (io) {
    const idStr = String(updated._id);
    io.to(`meeting:${idStr}`).emit('meeting:ended', {
      meetingId: idStr,
      status: resolvedStatus,
      linkExpired: true,
    });
    io.emit('meetings:list-updated', {
      meetingId: idStr,
      status: resolvedStatus,
      linkExpired: true,
    });
  }

  return updated;
}

module.exports = {
  closeLivekitRoom,
  finalizeEndedMeeting,
  markMeetingNotificationsRead,
};
