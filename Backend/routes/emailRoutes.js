const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const GeneratedDocument = require('../models/GeneratedDocument');
const User = require('../models/User');
const documentGeneratorRouter = require('./document-generator');
const { getBufferFromR2, extractKeyFromUrl } = require('../utils/cloudflareStorage');
const { getMicrosoftConfig } = require('../config/microsoftAuth');
const {
  isMicrosoftMailConfigured,
  sendEmail,
  sendTemplatedEmail,
  sendBulkEmails,
  verifyMicrosoftMailConnection,
  sendTestEmail,
} = require('../services/emailService');

function isAdminOrHr(req) {
  const roleName = (req.user?.role?.name || '').toLowerCase();
  return ['admin', 'super admin', 'director', 'hr', 'hr manager', 'hr admin'].some((r) =>
    roleName.includes(r)
  );
}

function requireMailAccess(req, res, next) {
  if (isAdminOrHr(req)) return next();
  const perms = req.user?.role?.permissions || [];
  const hasLettersOrPayroll = perms.some(
    (p) => ['letters', 'documents', 'employees', 'payroll', 'recruitment'].includes(p.module) && p.actions?.includes('create')
  );
  if (hasLettersOrPayroll) return next();
  return res.status(403).json({ message: 'Access denied: Insufficient permissions to send automated emails' });
}

/**
 * GET /api/email/status
 * Check Microsoft 365 Graph configuration (pass ?verify=true to test live token acquisition).
 */
router.get('/status', auth, requireMailAccess, async (req, res) => {
  try {
    const { tenantId, clientId, clientSecret, senderEmail } = getMicrosoftConfig();
    const configured = isMicrosoftMailConfigured();

    if (req.query.verify === 'true') {
      const verification = await verifyMicrosoftMailConnection();
      return res.json(verification);
    }

    return res.json({
      configured,
      senderEmail: senderEmail || null,
      hasTenantId: Boolean(tenantId),
      hasClientId: Boolean(clientId),
      hasClientSecret: Boolean(clientSecret),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

/**
 * POST /api/email/test
 * Send a verification email via Microsoft 365 Graph API.
 */
router.post('/test', auth, requireMailAccess, async (req, res) => {
  try {
    const to = req.body?.to || req.user?.email;
    if (!to) {
      return res.status(400).json({ message: 'Recipient email ("to") is required' });
    }
    const result = await sendTestEmail(to);
    return res.json({ message: 'Test email sent successfully', ...result });
  } catch (error) {
    console.error('Error sending test email:', error);
    res.status(500).json({ message: error.message });
  }
});

/**
 * POST /api/email/send
 * Send an email (raw html/text or branded template) via Microsoft 365 Graph API.
 */
router.post('/send', auth, requireMailAccess, async (req, res) => {
  try {
    const { to, cc, bcc, subject, html, text, replyTo, attachments, useTemplate, heading, recipientName, intro } = req.body || {};

    if (!to || !subject) {
      return res.status(400).json({ message: 'Recipient ("to") and "subject" are required' });
    }

    const result = useTemplate
      ? await sendTemplatedEmail({
          to,
          cc,
          bcc,
          subject,
          heading: heading || subject,
          recipientName,
          intro,
          bodyHtml: html || '',
          attachments,
        })
      : await sendEmail({
          to,
          cc,
          bcc,
          subject,
          html,
          text,
          replyTo,
          attachments,
        });

    return res.json({ message: 'Email sent successfully', ...result });
  } catch (error) {
    console.error('Error sending email:', error);
    res.status(500).json({ message: error.message });
  }
});

/**
 * POST /api/email/send-bulk
 * Send automated bulk emails using Microsoft 365 Graph API.
 */
router.post('/send-bulk', auth, requireMailAccess, async (req, res) => {
  try {
    const { recipients, subject, html, text } = req.body || {};
    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ message: 'A non-empty "recipients" array is required' });
    }
    if (!subject || (!html && !text)) {
      return res.status(400).json({ message: '"subject" and email body ("html" or "text") are required' });
    }

    const results = await sendBulkEmails(recipients, (recipient) => {
      const targetEmail = typeof recipient === 'string' ? recipient : recipient.email || recipient.to;
      const name = typeof recipient === 'object' ? recipient.name || '' : '';
      const personalizedHtml = html ? html.replace(/\{\{name\}\}/gi, name || 'Team Member') : undefined;
      const personalizedText = text ? text.replace(/\{\{name\}\}/gi, name || 'Team Member') : undefined;
      return {
        to: targetEmail,
        subject,
        html: personalizedHtml,
        text: personalizedText,
      };
    });

    const sentCount = results.filter((r) => r.success).length;
    return res.json({
      message: `Sent ${sentCount} of ${results.length} emails`,
      total: results.length,
      sent: sentCount,
      failed: results.length - sentCount,
      results,
    });
  } catch (error) {
    console.error('Error sending bulk emails:', error);
    res.status(500).json({ message: error.message });
  }
});

/**
 * POST /api/email/send-letter
 * Send a generated letter (attached from Cloudflare R2) to an employee/candidate via Microsoft 365 Graph API.
 */
router.post('/send-letter', auth, requireMailAccess, async (req, res) => {
  try {
    const { documentId, to, cc, subject, message } = req.body || {};
    if (!documentId) {
      return res.status(400).json({ message: 'documentId is required' });
    }

    const document = await GeneratedDocument.findById(documentId)
      .populate('employee', 'firstName lastName email officialEmail employeeId')
      .populate('generatedBy', 'firstName lastName email');
    if (!document) {
      return res.status(404).json({ message: 'Letter document not found' });
    }

    const placeholderEmail =
      document.placeholderData && typeof document.placeholderData.get === 'function'
        ? document.placeholderData.get('emailId') || document.placeholderData.get('email')
        : document.placeholderData?.emailId || document.placeholderData?.email;

    const recipientName =
      document.metadata?.clientName ||
      (document.employee ? `${document.employee.firstName || ''} ${document.employee.lastName || ''}`.trim() : '');

    let targetEmail = (
      to ||
      document.employee?.email ||
      document.employee?.officialEmail ||
      placeholderEmail ||
      document.metadata?.email ||
      ''
    ).trim();

    // Fallback: resolve employee email by matching name when document.employee is not linked
    if (!targetEmail && recipientName) {
      const parts = recipientName.trim().split(/\s+/);
      const first = parts[0];
      const last = parts.slice(1).join(' ');
      const matchedUser = await User.findOne({
        firstName: new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        ...(last ? { lastName: new RegExp(`^${last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : {}),
      }).select('email officialEmail');
      if (matchedUser) {
        targetEmail = (matchedUser.email || matchedUser.officialEmail || '').trim();
      }
    }

    if (!targetEmail) {
      return res.status(400).json({ message: 'Employee email address could not be resolved. Please enter recipient email.' });
    }

    const safeTitle = (document.title || document.documentNumber || 'Letter').replace(/[/\\?%*:|"<>]/g, '_');
    let attachments = [];

    if (typeof documentGeneratorRouter.resolveDocumentFile === 'function') {
      const resolved = await documentGeneratorRouter.resolveDocumentFile(document);
      if (resolved?.buffer) {
        attachments.push({
          name: `${safeTitle}${resolved.isDocx ? '.docx' : '.pdf'}`,
          contentType: resolved.contentType,
          content: resolved.buffer,
        });
      }
    } else {
      const r2Key =
        document.r2Key ||
        ((document.pdfUrl?.startsWith('http') || document.pdfPath?.startsWith('http'))
          ? extractKeyFromUrl(document.pdfUrl || document.pdfPath)
          : null);
      if (r2Key) {
        const buffer = await getBufferFromR2(r2Key);
        const isDocx = r2Key.toLowerCase().endsWith('.docx');
        attachments.push({
          name: `${safeTitle}${isDocx ? '.docx' : '.pdf'}`,
          contentType: isDocx
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/pdf',
          content: buffer,
        });
      }
    }

    const { senderEmail } = getMicrosoftConfig();
    const cleanSubject = (subject || `${document.title || 'Official Letter'} - Bhoomi Techzone Pvt. Ltd.`).trim();
    const bodyIntro = (message || '').trim()
      ? message.trim().replace(/\n/g, '<br />')
      : `Please find attached your <strong>${document.title || 'official letter'}</strong> (Reference: ${document.documentNumber || 'HR Document'}).<br /><br />If you have any questions or need further assistance, please reply directly to this email.`;

    const docTypeLabel =
      document.metadata?.templateName ||
      document.template?.name ||
      'Official Letter';

    const result = await sendTemplatedEmail({
      to: targetEmail,
      cc,
      replyTo: senderEmail,
      subject: cleanSubject,
      badge: document.documentNumber || 'HR Document',
      heading: document.title || 'Official Letter from Bhoomi Techzone',
      recipientName: recipientName || 'Team Member',
      intro: bodyIntro,
      details: [
        { label: 'Document Title', value: document.title || docTypeLabel },
        { label: 'Document Type', value: docTypeLabel },
        { label: 'Reference No.', value: document.documentNumber || '—' },
        {
          label: 'Issued Date',
          value: new Date(document.createdAt || Date.now()).toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          }),
        },
        ...(attachments.length > 0 ? [{ label: 'Attachment', value: attachments[0].name }] : []),
      ],
      attachments,
    });

    document.status = 'sent';
    document.sentTo = { email: targetEmail, date: new Date() };
    await document.save();

    return res.json({
      message: `Letter sent successfully to ${targetEmail}`,
      sentTo: targetEmail,
      status: 'sent',
      ...result,
    });
  } catch (error) {
    console.error('Error sending letter email:', error);
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
