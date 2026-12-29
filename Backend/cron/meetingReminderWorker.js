const Meeting = require('../models/Meeting');
const { sendNotification } = require('../utils/socketNotifier');
const { dispatchMeetingEmails, formatTime12h } = require('../utils/meetingNotifier');
const { finalizeEndedMeeting } = require('../utils/meetingLifecycle');

const getIstTodayISO = (d = new Date()) => (
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
);

function parseMeetingTimestampIST(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if ([y, m, d, hh, mm].some(Number.isNaN)) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? null : ts;
}

function collectRecipientUserIds(meeting) {
  const recipientUserIds = new Set();
  if (meeting?.host) recipientUserIds.add(String(meeting.host));
  const participants = Array.isArray(meeting?.participants) ? meeting.participants : [];
  participants.forEach((p) => {
    if (p.user) recipientUserIds.add(String(p.user));
  });
  return Array.from(recipientUserIds);
}

module.exports = function initMeetingReminderWorker(io) {
  let isTickRunning = false;

  const evaluateMeetings = async () => {
    if (isTickRunning) return;
    isTickRunning = true;
    try {
      const now = new Date();
      const nowMs = now.getTime();
      const fifteenMinsMs = 15 * 60 * 1000;
      const todayISO = getIstTodayISO(now);

      // 1. Auto-expire & complete upcoming meetings whose scheduled endTime has passed and have no active users
      const staleUpcoming = await Meeting.find({
        status: 'upcoming',
        date: { $lte: todayISO },
      }).select('_id date endTime activeUsers').lean();

      for (const m of staleUpcoming) {
        const hasActiveUsers = Array.isArray(m.activeUsers) && m.activeUsers.length > 0;
        if (hasActiveUsers) continue;
        const isPastDate = m.date < todayISO;
        const endMs = parseMeetingTimestampIST(m.date, m.endTime);
        if (isPastDate || (endMs && endMs <= nowMs)) {
          await finalizeEndedMeeting(m._id, { nextStatus: 'completed', io });
        }
      }

      // 2. Dispatch 15-minute reminders & exact start-time alerts for today's active upcoming meetings
      const candidates = await Meeting.find({
        status: 'upcoming',
        linkExpired: { $ne: true },
        date: todayISO,
        isInstant: false,
        sendReminder: { $ne: false },
        $or: [
          { reminderDispatched: false },
          { startNotified: { $ne: true } },
        ],
      }).lean();

      for (const meeting of candidates) {
        const startMs = parseMeetingTimestampIST(meeting.date, meeting.startTime);
        const endMs = parseMeetingTimestampIST(meeting.date, meeting.endTime);
        if (!startMs) continue;
        if (endMs && nowMs >= endMs) continue;

        // 2a. 15 minutes before scheduled start time
        const msUntilStart = startMs - nowMs;
        if (!meeting.reminderDispatched && msUntilStart > 0 && msUntilStart <= fifteenMinsMs + 30 * 1000) {
          const locked = await Meeting.findOneAndUpdate(
            {
              _id: meeting._id,
              status: 'upcoming',
              linkExpired: { $ne: true },
              reminderDispatched: false,
            },
            { reminderDispatched: true, reminderDispatchedAt: new Date() },
            { new: true }
          ).lean();

          if (locked) {
            const recipientIds = collectRecipientUserIds(locked);
            const participants = Array.isArray(locked.participants) ? locked.participants : [];

            await Promise.all(
              recipientIds.map((uid) =>
                sendNotification(
                  io,
                  uid,
                  'Meeting Starting Soon (15 min)',
                  `"${locked.title}" starts at ${formatTime12h(locked.startTime)} on NexMeet.`,
                  'Meeting',
                  '/operations/meetings/overview',
                  { relatedId: locked._id, relatedModel: 'Meeting' }
                )
              )
            ).catch(() => {});

            if (participants.length > 0) {
              dispatchMeetingEmails({
                meeting: locked,
                recipients: participants,
                subjectPrefix: 'Reminder (Starts Soon)',
                headingLabel: 'Starting in ~15 Minutes',
                introLine: `Your NexMeet session "${locked.title}" starts at ${formatTime12h(locked.startTime)}.`,
              }).catch((err) => {
                console.error('[Meeting Reminder Worker] Email error:', err.message);
              });
            }
          }
        }

        // 2b. Exact scheduled start time ("on that time")
        if (!meeting.startNotified && nowMs >= startMs && (!endMs || nowMs < endMs)) {
          const lockedStart = await Meeting.findOneAndUpdate(
            {
              _id: meeting._id,
              status: 'upcoming',
              linkExpired: { $ne: true },
              startNotified: { $ne: true },
            },
            { startNotified: true, startNotifiedAt: new Date() },
            { new: true }
          ).lean();

          if (lockedStart) {
            const recipientIds = collectRecipientUserIds(lockedStart);
            await Promise.all(
              recipientIds.map((uid) =>
                sendNotification(
                  io,
                  uid,
                  'NexMeet Starting Now',
                  `"${lockedStart.title}" is starting now (${formatTime12h(lockedStart.startTime)}). Join on NexMeet.`,
                  'Meeting',
                  '/operations/meetings/overview',
                  { relatedId: lockedStart._id, relatedModel: 'Meeting' }
                )
              )
            ).catch(() => {});
          }
        }
      }
    } catch (error) {
      console.error('[Meeting Reminder Worker] Error:', error.message);
    } finally {
      isTickRunning = false;
    }
  };

  setInterval(evaluateMeetings, 15 * 1000);
  setTimeout(evaluateMeetings, 3000);

  console.log('✅ NexMeet 15-minute & start-time reminder worker initialized (every 15s)');
};
