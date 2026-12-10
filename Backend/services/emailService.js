const fs = require('fs');
const path = require('path');
const axios = require('axios');
const {
  getMicrosoftConfig,
  isMicrosoftMailConfigured,
  getGraphAccessToken,
  clearTokenCache,
} = require('../config/microsoftAuth');

let cachedLogoAttachment = undefined;

/**
 * Load the official company logo from Frontend/public as an inline CID attachment
 * so Gmail, Outlook, and Apple Mail render it reliably in white-theme emails.
 */
function getCompanyLogoInlineAttachment() {
  if (cachedLogoAttachment !== undefined) return cachedLogoAttachment;

  const candidates = [
    path.resolve(__dirname, '../../Frontend/public/inv_logo.png'),
    path.resolve(__dirname, '../../Frontend/public/logo.png'),
    path.resolve(__dirname, '../../Frontend/public/exp_logo.png'),
  ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const buffer = fs.readFileSync(filePath);
        cachedLogoAttachment = {
          name: path.basename(filePath),
          contentType: 'image/png',
          contentBytes: buffer.toString('base64'),
          isInline: true,
          contentId: 'bhoomi-company-logo',
        };
        return cachedLogoAttachment;
      }
    } catch (_) {
      // Try next candidate
    }
  }

  cachedLogoAttachment = null;
  return null;
}

/**
 * Normalize recipients from string, comma-separated string, or array into Graph recipient format.
 */
function normalizeRecipients(input) {
  if (!input) return [];

  const list = Array.isArray(input)
    ? input
    : String(input)
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean);

  return list
    .map((item) => {
      if (typeof item === 'string') {
        const address = item.trim();
        return address ? { emailAddress: { address } } : null;
      }
      if (item && typeof item === 'object') {
        const address = (item.address || item.email || item.emailAddress?.address || '').trim();
        if (!address) return null;
        const name = (item.name || item.emailAddress?.name || '').trim();
        return {
          emailAddress: name ? { address, name } : { address },
        };
      }
      return null;
    })
    .filter(Boolean);
}

/**
 * Normalize attachments into Microsoft Graph fileAttachment objects.
 */
function normalizeAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];

  return attachments
    .map((att) => {
      if (!att) return null;
      const name = att.name || att.filename || 'attachment';
      const contentType = att.contentType || 'application/octet-stream';

      let contentBytes = '';
      if (typeof att.contentBytes === 'string') {
        contentBytes = att.contentBytes;
      } else if (Buffer.isBuffer(att.content)) {
        contentBytes = att.content.toString('base64');
      } else if (typeof att.content === 'string') {
        contentBytes = Buffer.from(att.content).toString('base64');
      }

      if (!contentBytes) return null;

      const formatted = {
        '@odata.type': '#microsoft.graph.fileAttachment',
        name,
        contentType,
        contentBytes,
      };
      if (att.isInline) {
        formatted.isInline = true;
        if (att.contentId) formatted.contentId = att.contentId;
      }
      return formatted;
    })
    .filter(Boolean);
}

/**
 * Send an email using Microsoft 365 Graph API (`POST /users/{sender}/sendMail`).
 * Retries once automatically on 401 by refreshing the cached Azure AD token.
 */
async function sendEmail({
  to,
  cc,
  bcc,
  subject,
  html,
  text,
  replyTo,
  attachments,
  fromEmail,
  saveToSentItems = true,
}) {
  const { senderEmail, graphBaseUrl } = getMicrosoftConfig();
  const activeSender = (fromEmail || senderEmail || '').trim();

  if (!activeSender) {
    throw new Error('MS_SENDER_EMAIL is not configured in .env');
  }

  const toRecipients = normalizeRecipients(to);
  if (toRecipients.length === 0) {
    throw new Error('At least one recipient ("to") email address is required');
  }

  if (!subject || !String(subject).trim()) {
    throw new Error('Email subject is required');
  }

  const hasHtml = Boolean(html && String(html).trim());
  const content = hasHtml ? String(html) : String(text || '');
  if (!content.trim()) {
    throw new Error('Email body ("html" or "text") is required');
  }

  const message = {
    subject: String(subject).trim(),
    body: {
      contentType: hasHtml ? 'HTML' : 'Text',
      content,
    },
    toRecipients,
  };

  const ccRecipients = normalizeRecipients(cc);
  if (ccRecipients.length > 0) message.ccRecipients = ccRecipients;

  const bccRecipients = normalizeRecipients(bcc);
  if (bccRecipients.length > 0) message.bccRecipients = bccRecipients;

  const replyToRecipients = normalizeRecipients(replyTo || activeSender);
  if (replyToRecipients.length > 0) message.replyTo = replyToRecipients;

  const formattedAttachments = normalizeAttachments(attachments);
  if (formattedAttachments.length > 0) message.attachments = formattedAttachments;

  const endpoint = `${graphBaseUrl}/users/${encodeURIComponent(activeSender)}/sendMail`;
  const payload = {
    message,
    saveToSentItems: Boolean(saveToSentItems),
  };

  const attemptSend = async (forceTokenRefresh = false) => {
    const token = await getGraphAccessToken(forceTokenRefresh);
    return axios.post(endpoint, payload, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      timeout: 20000,
    });
  };

  try {
    await attemptSend(false);
    return {
      success: true,
      sender: activeSender,
      recipients: toRecipients.map((r) => r.emailAddress.address),
    };
  } catch (err) {
    if (err.response?.status === 401) {
      clearTokenCache();
      try {
        await attemptSend(true);
        return {
          success: true,
          sender: activeSender,
          recipients: toRecipients.map((r) => r.emailAddress.address),
        };
      } catch (retryErr) {
        const msg = retryErr.response?.data?.error?.message || retryErr.message;
        throw new Error(`Microsoft Graph sendMail failed: ${msg}`);
      }
    }
    const graphMsg = err.response?.data?.error?.message || err.message;
    throw new Error(`Microsoft Graph sendMail failed: ${graphMsg}`);
  }
}

/**
 * Escape HTML special characters for safe email rendering.
 */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Split heading so the final words can be highlighted in brand green, matching MNC editorial style.
 */
function formatEditorialHeading(text) {
  const safe = escapeHtml(text || '');
  const dashIdx = safe.indexOf(' - ');
  if (dashIdx > 0) {
    const lead = safe.slice(0, dashIdx);
    const tail = safe.slice(dashIdx);
    return `${lead}<span style="color:#15803d;">${tail}</span>`;
  }
  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return safe;
  const cut = Math.max(1, words.length - 2);
  return `${words.slice(0, cut).join(' ')} <span style="color:#15803d;">${words.slice(cut).join(' ')}</span>`;
}

/**
 * Send a clean MNC-grade white-theme automated HRMS email with hero banner,
 * company logo from Frontend/public, and spacious editorial typography.
 */
async function sendTemplatedEmail({
  to,
  cc,
  bcc,
  replyTo,
  subject,
  title = 'Bhoomi Techzone Private Limited',
  bannerLead = 'Work at the heart of',
  bannerAccent = 'innovation',
  heading,
  recipientName,
  intro,
  bodyHtml = '',
  details = [],
  closingNote = 'We look forward to your continued growth and success with us.',
  footerNote = '2nd Floor, A-43, Sector 63, Noida - 201301, Uttar Pradesh',
  attachments = [],
  includeLogo = true,
}) {
  const logoAttachment = includeLogo ? getCompanyLogoInlineAttachment() : null;
  const allAttachments = [...(Array.isArray(attachments) ? attachments : [])];
  if (logoAttachment) {
    allAttachments.push(logoAttachment);
  }

  const validDetails = Array.isArray(details)
    ? details.filter((d) => d && d.label && d.value)
    : [];

  const detailsLinesHtml = validDetails.length > 0
    ? `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="margin:18px 0 20px;background-color:#ffffff;">
        ${validDetails
          .map(
            (item) => `
          <tr>
            <td style="padding:5px 0;font-size:14.5px;line-height:1.6;color:#111827;">
              <strong style="color:#111827;">${escapeHtml(item.label)}:</strong>
              <span style="color:#1f2937;"> ${escapeHtml(item.value)}</span>
            </td>
          </tr>`
          )
          .join('')}
      </table>`
    : '';

  const fontStack = "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Roboto', 'Helvetica Neue', Arial, sans-serif";

  const html = `
    <!DOCTYPE html>
    <html lang="en" xmlns="http://www.w3.org/1999/xhtml">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <meta name="color-scheme" content="light only" />
      <meta name="supported-color-schemes" content="light" />
      <title>${escapeHtml(subject)}</title>
      <style>
        :root { color-scheme: light only; supported-color-schemes: light; }
        body, table, td { font-family: ${fontStack}; }
      </style>
    </head>
    <body bgcolor="#ffffff" style="margin:0;padding:0;background-color:#ffffff;font-family:${fontStack};color:#1f2937;-webkit-font-smoothing:antialiased;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="background-color:#ffffff;padding:12px 0;">
        <tr>
          <td align="center" bgcolor="#ffffff" style="background-color:#ffffff;">
            <table role="presentation" width="600" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:600px;width:100%;background-color:#ffffff;">

              <!-- MNC Corporate Hero Banner -->
              <tr>
                <td bgcolor="#14532d" style="background-color:#14532d;background:linear-gradient(135deg,#064e3b 0%,#15803d 55%,#0d9488 100%);padding:26px 28px;border-radius:6px 6px 0 0;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                    <tr>
                      <td align="left" valign="middle" style="padding-right:16px;">
                        <div style="font-size:21px;font-weight:300;color:#ffffff;line-height:1.25;letter-spacing:-0.2px;">
                          ${escapeHtml(bannerLead)}
                        </div>
                        <div style="font-size:24px;font-weight:700;color:#ffffff;line-height:1.2;letter-spacing:-0.3px;">
                          ${escapeHtml(bannerAccent)}
                        </div>
                      </td>
                      <td align="right" valign="middle" width="175" style="width:175px;">
                        <table role="presentation" cellspacing="0" cellpadding="0" align="right" bgcolor="#ffffff" style="background-color:#ffffff;border-radius:6px;">
                          <tr>
                            <td bgcolor="#ffffff" style="background-color:#ffffff;padding:7px 11px;border-radius:6px;">
                              ${
                                logoAttachment
                                  ? `<img src="cid:bhoomi-company-logo" alt="${escapeHtml(title)}" height="32" style="display:block;height:32px;width:auto;max-width:155px;border:0;outline:none;" />`
                                  : `<div style="font-size:13px;font-weight:700;color:#14532d;white-space:nowrap;">${escapeHtml(title)}</div>`
                              }
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

              <!-- Editorial Title & Copy -->
              <tr>
                <td bgcolor="#ffffff" style="background-color:#ffffff;padding:28px 24px 10px;">
                  <h1 style="margin:0 0 18px;font-size:22px;font-weight:700;color:#111827;line-height:1.3;letter-spacing:-0.3px;">
                    ${formatEditorialHeading(heading || subject)}
                  </h1>
                  ${recipientName ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#111827;">Dear <strong>${escapeHtml(recipientName)}</strong>,</p>` : ''}
                  ${intro ? `<div style="margin:0 0 16px;font-size:14.5px;line-height:1.72;color:#1f2937;">${intro}</div>` : ''}
                  ${detailsLinesHtml}
                  ${bodyHtml}
                  ${closingNote ? `<p style="margin:12px 0 0;font-size:14.5px;line-height:1.7;color:#1f2937;">${escapeHtml(closingNote)}</p>` : ''}
                </td>
              </tr>

              <!-- Sign-off & Clean Corporate Footer -->
              <tr>
                <td bgcolor="#ffffff" style="background-color:#ffffff;padding:18px 24px 26px;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e5e7eb;padding-top:18px;">
                    <tr>
                      <td style="padding-top:16px;">
                        <p style="margin:0 0 3px;font-size:14px;color:#4b5563;">Warm regards,</p>
                        <p style="margin:0;font-size:14.5px;font-weight:700;color:#111827;">Human Resources Team</p>
                        <p style="margin:2px 0 12px;font-size:13.5px;font-weight:600;color:#15803d;">${escapeHtml(title)}</p>
                        <p style="margin:0;font-size:12px;color:#6b7280;line-height:1.55;">
                          ${escapeHtml(footerNote)}<br />
                          <a href="https://www.bhoomitechzone.in" style="color:#15803d;text-decoration:none;font-weight:600;">www.bhoomitechzone.in</a>
                          &nbsp;|&nbsp;
                          <a href="mailto:hr@bhoomitechzone.in" style="color:#4b5563;text-decoration:none;">hr@bhoomitechzone.in</a>
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  return sendEmail({ to, cc, bcc, replyTo, subject, html, attachments: allAttachments });
}

/**
 * Send automated bulk emails in controlled batches.
 */
async function sendBulkEmails(recipients, buildPayload, { batchSize = 5 } = {}) {
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return [];
  }

  const results = [];
  for (let i = 0; i < recipients.length; i += batchSize) {
    const batch = recipients.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(async (item) => {
        try {
          const mailPayload = typeof buildPayload === 'function' ? await buildPayload(item) : item;
          const res = await sendEmail(mailPayload);
          return {
            to: res.recipients?.[0] || item?.to || item?.email,
            success: true,
            ...res,
          };
        } catch (err) {
          return {
            to: item?.to || item?.email || 'unknown',
            success: false,
            error: err.message,
          };
        }
      })
    );
    results.push(...batchResults);
  }

  return results;
}

/**
 * Verify Microsoft Graph token acquisition and sender configuration without exposing secrets.
 */
async function verifyMicrosoftMailConnection() {
  const { senderEmail, graphBaseUrl } = getMicrosoftConfig();
  if (!isMicrosoftMailConfigured()) {
    return {
      configured: false,
      connected: false,
      senderEmail: senderEmail || null,
      error: 'Microsoft 365 credentials are incomplete in .env',
    };
  }

  try {
    const token = await getGraphAccessToken(true);
    // Attempt optional user lookup if User.Read.All is granted; token success alone still confirms auth
    let mailboxProfile = null;
    try {
      const userRes = await axios.get(`${graphBaseUrl}/users/${encodeURIComponent(senderEmail)}?$select=displayName,mail,userPrincipalName`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000,
      });
      mailboxProfile = userRes.data;
    } catch (_) {
      mailboxProfile = null;
    }

    return {
      configured: true,
      connected: true,
      senderEmail,
      mailboxProfile,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      senderEmail,
      error: err.message,
    };
  }
}

async function sendTestEmail(to) {
  const { senderEmail } = getMicrosoftConfig();
  const target = (to || senderEmail || '').trim();
  return sendTemplatedEmail({
    to: target,
    subject: 'Microsoft 365 Graph API - HRMS Mail Test',
    heading: 'Microsoft 365 Automated Mail Ready',
    intro: `This confirmation verifies that Bhoomi Techzone HRMS is successfully sending automated emails via Microsoft 365 Graph API from <strong>${senderEmail}</strong>.`,
  });
}

const INTERVIEW_TYPE_LABELS = {
  Video: 'Video Call (Google Meet / Zoom)',
  Phone: 'Phone Call',
  'In-Person': 'In-Person (Office Visit)',
};

function formatInterviewDateTime(dateInput) {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) {
    return { dateText: 'To be confirmed', timeText: 'To be confirmed' };
  }
  const dateText = dt.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const timeText = `${dt.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).toUpperCase()} IST`;
  return { dateText, timeText };
}

function normalizeJoinUrl(rawValue) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|www\.)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

/**
 * Build normalized candidate & interview display context shared by schedule and cancellation emails.
 */
function buildInterviewEmailContext({ interview, candidate, job, interviewer }) {
  const candidateEmail = String(candidate?.email || '').trim();
  if (!candidateEmail) {
    throw new Error('Candidate email address is missing');
  }

  const candidateName = [candidate?.firstName, candidate?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim() || 'Candidate';

  const jobTitle = String(job?.title || '').trim();
  const jobDept = String(job?.department || '').trim();
  const positionLabel = jobTitle
    ? `${jobTitle}${jobDept ? ` (${jobDept})` : ''}`
    : 'Applied Position';

  const roundName = String(interview?.round || 'Interview Round').trim();
  const interviewType = String(interview?.type || 'Video').trim();
  const modeLabel = INTERVIEW_TYPE_LABELS[interviewType] || interviewType;
  const { dateText, timeText } = formatInterviewDateTime(interview?.date);

  const interviewerName = [interviewer?.firstName, interviewer?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim() || 'Bhoomi Techzone Hiring Team';

  const rawLocation = String(interview?.meetingLink || interview?.location || '').trim();
  const meetingUrl = normalizeJoinUrl(rawLocation);
  const notesText = String(interview?.notes || '').trim();

  const { senderEmail } = getMicrosoftConfig();
  const replyToAddress = interviewer?.email || senderEmail || 'hr@bhoomitechzone.in';

  return {
    candidateEmail,
    candidateName,
    jobTitle,
    positionLabel,
    roundName,
    interviewType,
    modeLabel,
    dateText,
    timeText,
    interviewerName,
    rawLocation,
    meetingUrl,
    notesText,
    replyToAddress,
    subjectRole: jobTitle ? `${jobTitle} (${roundName})` : roundName,
  };
}

/**
 * Send a professional MNC white-theme interview invitation / reschedule email to a candidate.
 */
async function sendInterviewScheduleEmail({
  interview,
  candidate,
  job,
  interviewer,
  isReschedule = false,
}) {
  const ctx = buildInterviewEmailContext({ interview, candidate, job, interviewer });

  const details = [
    {
      label: 'Candidate Name',
      value: candidate?.applicationId
        ? `${ctx.candidateName} (${candidate.applicationId})`
        : ctx.candidateName,
    },
    { label: 'Candidate Email', value: ctx.candidateEmail },
    { label: 'Position', value: ctx.positionLabel },
    { label: 'Interview Round', value: ctx.roundName },
    { label: 'Date', value: ctx.dateText },
    { label: 'Time', value: ctx.timeText },
    { label: 'Interview Format', value: ctx.modeLabel },
    { label: 'Interviewer', value: ctx.interviewerName },
  ];

  if (ctx.rawLocation && !ctx.meetingUrl) {
    details.push({ label: 'Venue / Location', value: ctx.rawLocation });
  } else if (!ctx.rawLocation && ctx.interviewType === 'In-Person') {
    details.push({
      label: 'Venue / Location',
      value: 'Bhoomi Techzone Pvt. Ltd., 2nd Floor, A-43, Sector 63, Noida - 201301',
    });
  }

  const bodyBlocks = [];

  if (ctx.meetingUrl) {
    const safeUrl = escapeHtml(ctx.meetingUrl);
    bodyBlocks.push(`
      <p style="margin:0 0 12px;font-size:14.5px;line-height:1.65;color:#111827;">
        <strong>Joining Link:</strong>
        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#15803d;text-decoration:underline;word-break:break-all;">${safeUrl}</a>
      </p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:6px 0 20px;">
        <tr>
          <td bgcolor="#15803d" style="background-color:#15803d;border-radius:6px;">
            <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">
              Join Interview Meeting
            </a>
          </td>
        </tr>
      </table>
    `);
  }

  if (ctx.notesText) {
    bodyBlocks.push(`
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f8fafc" style="margin:6px 0 18px;background-color:#f8fafc;border-left:3px solid #15803d;border-radius:0 6px 6px 0;">
        <tr>
          <td style="padding:14px 16px;font-size:14px;line-height:1.65;color:#1f2937;">
            <div style="font-weight:700;color:#111827;margin-bottom:4px;">Notes &amp; Instructions</div>
            <div>${escapeHtml(ctx.notesText).replace(/\r?\n/g, '<br />')}</div>
          </td>
        </tr>
      </table>
    `);
  }

  const prepGuidance = ctx.interviewType === 'In-Person'
    ? 'Kindly arrive at the reception at least <strong>10–15 minutes prior</strong> to your scheduled slot and carry an updated copy of your resume along with a valid government photo ID.'
    : ctx.interviewType === 'Phone'
      ? 'Please ensure you are available in a quiet location with good network reception at the scheduled time, and keep your updated resume handy for reference.'
      : 'Please test your camera, microphone, and internet connection beforehand, and join the meeting <strong>5–10 minutes prior</strong> to the scheduled time with a copy of your resume handy.';

  bodyBlocks.push(`
    <p style="margin:6px 0 14px;font-size:14.5px;line-height:1.7;color:#1f2937;">
      ${prepGuidance}
    </p>
  `);

  const subjectPrefix = isReschedule ? 'Interview Rescheduled' : 'Interview Invitation';

  return sendTemplatedEmail({
    to: ctx.candidateEmail,
    replyTo: ctx.replyToAddress,
    subject: `${subjectPrefix}: ${ctx.subjectRole} - Bhoomi Techzone Private Limited`,
    bannerLead: isReschedule ? 'Schedule Update from' : 'Career Opportunity at',
    bannerAccent: 'Bhoomi Techzone',
    heading: isReschedule
      ? `Interview Rescheduled - ${ctx.roundName}`
      : `Interview Invitation - ${ctx.roundName}`,
    recipientName: ctx.candidateName,
    intro: isReschedule
      ? `Please note that your upcoming interview with <strong>Bhoomi Techzone Private Limited</strong>${ctx.jobTitle ? ` for the role of <strong>${escapeHtml(ctx.jobTitle)}</strong>` : ''} has been updated. Kindly review the revised schedule and interview details below.`
      : `Thank you for your interest in building your career with <strong>Bhoomi Techzone Private Limited</strong>. Following our review of your application${ctx.jobTitle ? ` for the position of <strong>${escapeHtml(ctx.jobTitle)}</strong>` : ''}, we are pleased to invite you for the upcoming interview round.`,
    details,
    bodyHtml: bodyBlocks.join(''),
    closingNote: 'If you require any assistance or need to request a schedule adjustment, simply reply to this email. We look forward to speaking with you and wish you all the best!',
  });
}

/**
 * Send a professional MNC white-theme interview cancellation notice to a candidate.
 */
async function sendInterviewCancellationEmail({
  interview,
  candidate,
  job,
  interviewer,
}) {
  const ctx = buildInterviewEmailContext({ interview, candidate, job, interviewer });

  const details = [
    {
      label: 'Candidate Name',
      value: candidate?.applicationId
        ? `${ctx.candidateName} (${candidate.applicationId})`
        : ctx.candidateName,
    },
    { label: 'Candidate Email', value: ctx.candidateEmail },
    { label: 'Position', value: ctx.positionLabel },
    { label: 'Interview Round', value: ctx.roundName },
    { label: 'Scheduled Date', value: ctx.dateText },
    { label: 'Scheduled Time', value: ctx.timeText },
    { label: 'Interview Format', value: ctx.modeLabel },
    { label: 'Interviewer', value: ctx.interviewerName },
  ];

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#fef2f2" style="margin:6px 0 18px;background-color:#fef2f2;border-left:3px solid #dc2626;border-radius:0 6px 6px 0;">
      <tr>
        <td style="padding:14px 16px;font-size:14px;line-height:1.65;color:#1f2937;">
          <div style="font-weight:700;color:#991b1b;margin-bottom:4px;">Status Update: Cancelled</div>
          <div>This interview slot has been cancelled and you do not need to attend at the previously scheduled time. Our Recruitment Team will reach out to you if a new slot is arranged.</div>
        </td>
      </tr>
    </table>
    ${
      ctx.notesText
        ? `<p style="margin:0 0 14px;font-size:14.5px;line-height:1.7;color:#1f2937;"><strong>Additional Note:</strong> ${escapeHtml(ctx.notesText).replace(/\r?\n/g, '<br />')}</p>`
        : ''
    }
  `;

  return sendTemplatedEmail({
    to: ctx.candidateEmail,
    replyTo: ctx.replyToAddress,
    subject: `Interview Cancelled: ${ctx.subjectRole} - Bhoomi Techzone Private Limited`,
    bannerLead: 'Schedule Update from',
    bannerAccent: 'Bhoomi Techzone',
    heading: `Interview Cancelled - ${ctx.roundName}`,
    recipientName: ctx.candidateName,
    intro: `We are writing to inform you that your upcoming interview with <strong>Bhoomi Techzone Private Limited</strong>${ctx.jobTitle ? ` for the position of <strong>${escapeHtml(ctx.jobTitle)}</strong>` : ''} has been <strong>cancelled</strong>.`,
    details,
    bodyHtml,
    closingNote: 'We sincerely apologize for any inconvenience caused and truly appreciate your time and interest in Bhoomi Techzone Private Limited. Please reply to this email if you have any questions.',
  });
}

/**
 * Send a professional MNC white-theme onboarding / HRMS login credentials email to an employee.
 */
async function sendEmployeeCredentialsEmail({
  employee,
  password,
  loginUrl = 'https://hrms.bhoomitechzone.in/login',
  recipientEmail,
  ccEmail,
}) {
  const targetEmail = String(recipientEmail || employee?.email || employee?.officialEmail || '').trim();
  if (!targetEmail) {
    throw new Error('Employee email address is missing');
  }

  const loginUsername = String(employee?.email || targetEmail).trim();
  const plainPassword = String(password || '').trim();
  if (!plainPassword) {
    throw new Error('Login password is required to send credentials');
  }

  const employeeName = [employee?.firstName, employee?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim() || 'Team Member';

  const roleName = typeof employee?.role === 'object' ? employee?.role?.name : '';
  const designation = String(employee?.designation || roleName || '').trim();
  const department = String(employee?.department || '').trim();
  const employeeId = String(employee?.employeeId || '').trim();

  let joiningDateText = '';
  if (employee?.joiningDate) {
    const jd = new Date(employee.joiningDate);
    if (!Number.isNaN(jd.getTime())) {
      joiningDateText = jd.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
    }
  }

  const normalizedLoginUrl = /^https?:\/\//i.test(String(loginUrl || '').trim())
    ? String(loginUrl).trim()
    : 'https://hrms.bhoomitechzone.in/login';

  const details = [
    { label: 'Employee Name', value: employeeName },
    employeeId ? { label: 'Employee ID', value: employeeId } : null,
    designation ? { label: 'Designation', value: designation } : null,
    department ? { label: 'Department', value: department } : null,
    joiningDateText ? { label: 'Date of Joining', value: joiningDateText } : null,
  ].filter(Boolean);

  const safeUrl = escapeHtml(normalizedLoginUrl);
  const safeUsername = escapeHtml(loginUsername);
  const safePassword = escapeHtml(plainPassword);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f8fafc" style="margin:6px 0 18px;background-color:#f8fafc;border-left:3px solid #15803d;border-radius:0 6px 6px 0;">
      <tr>
        <td style="padding:16px 18px;font-size:14px;line-height:1.7;color:#1f2937;">
          <div style="font-weight:700;color:#111827;margin-bottom:8px;font-size:14.5px;">HRMS Account Credentials</div>
          <div style="margin-bottom:4px;"><strong>Portal Link:</strong> <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color:#15803d;text-decoration:underline;word-break:break-all;">${safeUrl}</a></div>
          <div style="margin-bottom:4px;"><strong>Login Email:</strong> <span style="color:#111827;">${safeUsername}</span></div>
          <div><strong>Password:</strong> <code style="background-color:#ffffff;border:1px solid #e5e7eb;padding:2px 8px;border-radius:4px;font-family:'Consolas','Courier New',monospace;font-size:13.5px;color:#111827;">${safePassword}</code></div>
        </td>
      </tr>
    </table>

    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:4px 0 20px;">
      <tr>
        <td bgcolor="#15803d" style="background-color:#15803d;border-radius:6px;">
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">
            Login to Bhoomi HRMS
          </a>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 14px;font-size:14px;line-height:1.68;color:#374151;">
      For account security, please sign in using the link above and update your password from your <strong>Profile / Change Password</strong> settings after your first login. Please keep these credentials confidential and do not share them with anyone.
    </p>
  `;

  const ccList = [];
  const trimmedCc = String(ccEmail || '').trim();
  if (trimmedCc && trimmedCc.toLowerCase() !== targetEmail.toLowerCase()) {
    ccList.push(trimmedCc);
  }

  const { senderEmail } = getMicrosoftConfig();

  return sendTemplatedEmail({
    to: targetEmail,
    cc: ccList.length > 0 ? ccList : undefined,
    replyTo: senderEmail || 'hr@bhoomitechzone.in',
    subject: `Your Bhoomi HRMS Login Credentials${employeeId ? ` (${employeeId})` : ''} - Bhoomi Techzone Private Limited`,
    bannerLead: 'Welcome to',
    bannerAccent: 'Bhoomi Techzone',
    heading: 'Welcome Aboard - Your HRMS Login Credentials',
    recipientName: employeeName,
    intro: `Welcome to <strong>Bhoomi Techzone Private Limited</strong>. Your HRMS employee portal account has been activated so you can access attendance, leave management, payslips, documents, and team updates.`,
    details,
    bodyHtml,
    closingNote: 'If you need any assistance logging in or updating your profile, simply reply to this email or contact the HR team.',
  });
}

module.exports = {
  isMicrosoftMailConfigured,
  sendEmail,
  sendTemplatedEmail,
  sendInterviewScheduleEmail,
  sendInterviewCancellationEmail,
  sendEmployeeCredentialsEmail,
  sendBulkEmails,
  verifyMicrosoftMailConnection,
  sendTestEmail,
};
