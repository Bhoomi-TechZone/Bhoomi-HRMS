const cron = require('node-cron');
const Meeting = require('../models/Meeting');
const { sendNotification } = require('../utils/socketNotifier');
const { dispatchMeetingEmails, formatTime12h } = require('../utils/meetingNotifier');
const { finalizeEndedMeeting } = require('../utils/meetingLifecycle');

const getLocalTodayISO = (d = new Date()) => (
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
);

function parseMeetingTimestamp(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if ([y, m, d, hh, mm].some(Number.isNaN)) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

module.exports = function initMeetingReminderWorker(io) {
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();
      const nowMs = now.getTime();
      const windowEndMs = nowMs + 16 * 60 * 1000;
      const todayISO = getLocalTodayISO(now);

      // 1. Auto-expire & complete upcoming meetings whose scheduled endTime has passed and have no active users
      const staleUpcoming = await Meeting.find({
        status: 'upcoming',
        date: { $lte: todayISO },
      }).select('_id date endTime activeUsers').lean();

      for (const m of staleUpcoming) {
        const hasActiveUsers = Array.isArray(m.activeUsers) && m.activeUsers.length > 0;
        if (hasActiveUsers) continue;
        const isPastDate = m.date < todayISO;
        const endMs = parseMeetingTimestamp(m.date, m.endTime);
        if (isPastDate || (endMs && endMs < nowMs)) {
          await finalizeEndedMeeting(m._id, { nextStatus: 'completed', io });
        }
      }

      // 2. Dispatch 15-minute reminders for upcoming scheduled meetings
      const candidates = await Meeting.find({
        status: 'upcoming',
        linkExpired: { $ne: true },
        date: todayISO,
        sendReminder: true,
        isInstant: false,
        reminderDispatched: false,
      }).lean();

      for (const meeting of candidates) {
        const startMs = parseMeetingTimestamp(meeting.date, meeting.startTime);
        if (!startMs || startMs < nowMs || startMs > windowEndMs) continue;

        const locked = await Meeting.findOneAndUpdate(
          { _id: meeting._id, reminderDispatched: false },
          { reminderDispatched: true, reminderDispatchedAt: new Date() },
          { new: true }
        ).lean();

        if (!locked) continue;

        const participants = Array.isArray(locked.participants) ? locked.participants : [];
        const recipientUserIds = new Set();
        if (locked.host) recipientUserIds.add(String(locked.host));
        participants.forEach((p) => {
          if (p.user) recipientUserIds.add(String(p.user));
        });

        await Promise.all(
          Array.from(recipientUserIds).map((uid) =>
            sendNotification(
              io,
              uid,
              'Meeting Starting Soon (15 min)',
              `"${locked.title}" starts at ${formatTime12h(locked.startTime)} on NexMeet.`,
              'Meeting',
              '/operations/meetings/overview'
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
    } catch (error) {
      console.error('[Meeting Reminder Worker] Error:', error.message);
    }
  });

  console.log('✅ NexMeet 15-minute reminder cron initialized');
};
