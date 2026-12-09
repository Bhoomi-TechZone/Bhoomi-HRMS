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

module.exports = {
  isMicrosoftMailConfigured,
  sendEmail,
  sendTemplatedEmail,
  sendBulkEmails,
  verifyMicrosoftMailConnection,
  sendTestEmail,
};
