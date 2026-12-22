const { isMicrosoftMailConfigured, sendBulkEmails } = require('../services/emailService');
const { transporter } = require('../utils/emailService');

const escapeHtml = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const formatDisplayDate = (isoDate) => {
  if (!isoDate) return 'TBD';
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
  if (!time24 || !String(time24).includes(':')) return time24 || 'TBD';
  const [hStr, mStr] = String(time24).split(':');
  let h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10) || 0;
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
};

function buildMeetingEmailHtml({
  meeting,
  recipientName,
  headingLabel = 'NexMeet Meeting Invitation',
  introLine = '',
  portalUrl = '',
}) {
  const safeRecipient = escapeHtml(recipientName || 'Team Member');
  const safeTitle = escapeHtml(meeting?.title || 'NexMeet Session');
  const safeType = escapeHtml(meeting?.type || 'Team Sync');
  const safeHost = escapeHtml(meeting?.hostName || 'Host');
  const safeDate = escapeHtml(formatDisplayDate(meeting?.date));
  const safeTime = escapeHtml(`${formatTime12h(meeting?.startTime)} – ${formatTime12h(meeting?.endTime)}`);
  const safeAgenda = escapeHtml(meeting?.agenda || 'No agenda notes added.');
  const joinUrl = portalUrl || meeting?.meetingLink || '#';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    </head>
    <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
      <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
        <div style="padding:22px 26px;border-bottom:1px solid #eef2f7;background:#ffffff;">
          <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
            NexMeet · ${escapeHtml(headingLabel)}
          </div>
          <h1 style="margin:12px 0 4px;font-size:20px;line-height:1.35;color:#0f172a;">${safeTitle}</h1>
          <p style="margin:0;font-size:13px;color:#64748b;">Hosted by <strong>${safeHost}</strong> · ${safeType}</p>
        </div>

        <div style="padding:22px 26px;">
          <p style="margin:0 0 14px;font-size:14px;color:#334155;">Hi <strong>${safeRecipient}</strong>,</p>
          <p style="margin:0 0 18px;font-size:13.5px;line-height:1.6;color:#475569;">
            ${escapeHtml(introLine || 'You have been invited to join a NexMeet video meeting.')}
          </p>

          <div style="padding:14px 16px;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc;margin-bottom:18px;">
            <table style="width:100%;border-collapse:collapse;font-size:13px;">
              <tr>
                <td style="padding:5px 0;color:#64748b;width:110px;">Date</td>
                <td style="padding:5px 0;color:#0f172a;font-weight:600;">${safeDate}</td>
              </tr>
              <tr>
                <td style="padding:5px 0;color:#64748b;">Time</td>
                <td style="padding:5px 0;color:#0f172a;font-weight:600;">${safeTime}</td>
              </tr>
              <tr>
                <td style="padding:5px 0;color:#64748b;">Platform</td>
                <td style="padding:5px 0;color:#166534;font-weight:600;">NexMeet (Online)</td>
              </tr>
              <tr>
                <td style="padding:5px 0;color:#64748b;vertical-align:top;">Agenda</td>
                <td style="padding:5px 0;color:#334155;line-height:1.5;">${safeAgenda}</td>
              </tr>
            </table>
          </div>

          <a href="${escapeHtml(joinUrl)}" style="display:inline-block;padding:11px 20px;border-radius:9px;background:#166534;color:#ffffff;text-decoration:none;font-size:13.5px;font-weight:600;">
            Open NexMeet
          </a>
        </div>

        <div style="padding:14px 26px;background:#f8fafc;border-top:1px solid #eef2f7;font-size:11.5px;color:#64748b;">
          Sent via Bhoomi HRMS · NexMeet Meetings Hub
        </div>
      </div>
    </body>
    </html>
  `;
}

async function dispatchMeetingEmails({
  meeting,
  recipients = [],
  subjectPrefix = 'Meeting Invite',
  headingLabel = 'Meeting Invitation',
  introLine = 'You have been invited to a NexMeet session.',
  portalUrl = '',
}) {
  const seenEmails = new Set();
  const cleanRecipients = [];

  recipients.forEach((r) => {
    const email = String(r?.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seenEmails.has(email)) return;
    seenEmails.add(email);
    cleanRecipients.push({
      email,
      name: r?.name || email.split('@')[0],
    });
  });

  if (cleanRecipients.length === 0) {
    return { sentCount: 0, failedCount: 0 };
  }

  const subject = `${subjectPrefix}: ${meeting?.title || 'NexMeet Session'} (${formatDisplayDate(meeting?.date)} · ${formatTime12h(meeting?.startTime)})`;

  if (isMicrosoftMailConfigured()) {
    const results = await sendBulkEmails(cleanRecipients, (recipient) => ({
      to: [{ address: recipient.email, name: recipient.name }],
      subject,
      html: buildMeetingEmailHtml({
        meeting,
        recipientName: recipient.name,
        headingLabel,
        introLine,
        portalUrl,
      }),
    }));

    const sentCount = results.filter((r) => r.success).length;
    return { sentCount, failedCount: results.length - sentCount };
  }

  if (!process.env.SMTP_EMAIL || !process.env.SMTP_PASSWORD) {
    return { sentCount: 0, failedCount: 0 };
  }

  let sentCount = 0;
  let failedCount = 0;

  for (const recipient of cleanRecipients) {
    try {
      await transporter.sendMail({
        from: `"Bhoomi HRMS · NexMeet" <${process.env.SMTP_EMAIL}>`,
        to: recipient.email,
        subject,
        html: buildMeetingEmailHtml({
          meeting,
          recipientName: recipient.name,
          headingLabel,
          introLine,
          portalUrl,
        }),
      });
      sentCount += 1;
    } catch (err) {
      failedCount += 1;
      console.error(`[Meeting Mailer] Failed sending to ${recipient.email}:`, err.message);
    }
  }

  return { sentCount, failedCount };
}

module.exports = {
  buildMeetingEmailHtml,
  dispatchMeetingEmails,
  formatDisplayDate,
  formatTime12h,
};
