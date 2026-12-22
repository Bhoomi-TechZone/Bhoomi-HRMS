const { RoomServiceClient } = require('livekit-server-sdk');
const Meeting = require('../models/Meeting');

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
};
