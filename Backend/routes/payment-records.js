const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Project = require('../models/Project');
const router = express.Router();
const PaymentRecord = require('../models/PaymentRecord');
const Deal = require('../models/Deal');
const User = require('../models/User');
const auth = require('../middleware/auth');
const { sendCrmNotification } = require('../utils/crmNotifier');
const { getModuleViewScope, getTeamUserIds } = require('../utils/roleAccess');
const {
  uploadToR2,
  deleteFromR2,
  getBufferFromR2,
  extractKeyFromUrl,
  resolveDocumentMimeType,
} = require('../utils/cloudflareStorage');

const ALLOWED_PAYMENT_RECEIPT_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx'
]);
const ALLOWED_PAYMENT_RECEIPT_MIMES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream'
]);

const isR2Configured = () => Boolean(
  process.env.CLOUDFLARE_R2_ENDPOINT &&
  process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
  process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY &&
  process.env.CLOUDFLARE_R2_BUCKET_NAME
);

const paymentAttachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase().trim();
    if (ALLOWED_PAYMENT_RECEIPT_EXTS.has(ext) || (mime && mime !== 'application/octet-stream' && ALLOWED_PAYMENT_RECEIPT_MIMES.has(mime))) {
      return cb(null, true);
    }
    return cb(new Error('Unsupported receipt format. Allowed: JPG, JPEG, PNG, WEBP, GIF, PDF, DOC, DOCX, XLS, XLSX.'));
  }
});

const handlePaymentAttachmentUpload = (req, res, next) => {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    return next();
  }
  paymentAttachmentUpload.single('attachment')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: 'Payment receipt file size exceeds the 10MB limit.' });
        }
        return res.status(400).json({ message: `Upload error: ${err.message}` });
      }
      return res.status(400).json({ message: err.message || 'Error uploading payment receipt' });
    }
    next();
  });
};

function resolvePaymentAttachmentR2Key(record) {
  if (!record) return '';
  let r2Key = record.attachmentR2Key || '';
  const storedUrl = record.attachmentUrl || record.attachmentPath || '';
  if (!r2Key && storedUrl && /^https?:\/\//i.test(String(storedUrl))) {
    r2Key = extractKeyFromUrl(storedUrl) || '';
  }
  const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME;
  if (r2Key && bucketName && r2Key.startsWith(`${bucketName}/`)) {
    r2Key = r2Key.slice(bucketName.length + 1);
  }
  return r2Key;
}

async function storePaymentAttachment(file) {
  if (!file) return null;
  const resolvedMime = resolveDocumentMimeType(file.mimetype, file.originalname);
  if (isR2Configured()) {
    const uploaded = await uploadToR2(file.buffer, 'payment-receipts', file.originalname, resolvedMime);
    return {
      attachmentName: file.originalname,
      attachmentPath: uploaded.url,
      attachmentUrl: uploaded.url,
      attachmentR2Key: uploaded.key,
      attachmentMimeType: resolvedMime,
      attachmentSize: file.size || 0,
    };
  }
  const uploadDir = path.resolve(__dirname, '../uploads/payment-receipts');
  fs.mkdirSync(uploadDir, { recursive: true });
  const ext = path.extname(file.originalname || '');
  const base = path.basename(file.originalname || 'receipt', ext).replace(/[^a-zA-Z0-9_-]/g, '-');
  const localName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${base}${ext}`;
  fs.writeFileSync(path.join(uploadDir, localName), file.buffer);
  const localUrl = `/uploads/payment-receipts/${localName}`;
  return {
    attachmentName: file.originalname,
    attachmentPath: localUrl,
    attachmentUrl: localUrl,
    attachmentR2Key: '',
    attachmentMimeType: resolvedMime,
    attachmentSize: file.size || 0,
  };
}

async function deletePaymentAttachment(record) {
  if (!record) return;
  const r2Key = resolvePaymentAttachmentR2Key(record);
  if (r2Key && isR2Configured()) {
    await deleteFromR2(r2Key);
    return;
  }
  const storedPath = String(record.attachmentPath || record.attachmentUrl || '');
  if (storedPath.startsWith('/uploads/payment-receipts/')) {
    const localPath = path.resolve(__dirname, '..', storedPath.replace(/^\/+/, ''));
    if (fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
    }
  } else if (storedPath && fs.existsSync(storedPath)) {
    fs.unlinkSync(storedPath);
  }
}

// Robust helper to sync Project paidAmount and paymentStatus from PaymentRecord collection
async function syncProjectPaymentStatusAndPaidAmount(projectId, fallbackProjectName, fallbackClientName) {
  try {
    let targetProject = null;
    if (projectId) {
      if (mongoose.isValidObjectId(projectId)) {
        targetProject = await Project.findById(projectId);
      }
      if (!targetProject) {
        targetProject = await Project.findOne({ projectId: String(projectId) });
      }
    }
    if (!targetProject && fallbackProjectName) {
      const pNameRegex = new RegExp('^' + fallbackProjectName.trim() + '$', 'i');
      const cQuery = { name: pNameRegex };
      if (fallbackClientName) {
        cQuery.clientName = new RegExp('^' + fallbackClientName.trim() + '$', 'i');
      }
      targetProject = await Project.findOne(cQuery);
    }

    if (!targetProject) return null;

    // Find all payment records for this project
    const matchConditions = [];
    if (targetProject._id) matchConditions.push({ projectId: targetProject._id });
    if (targetProject.projectId) matchConditions.push({ projectId: targetProject.projectId });
    if (targetProject.name) {
      matchConditions.push({
        projectName: targetProject.name,
        ...(targetProject.clientName ? { clientName: targetProject.clientName } : {})
      });
    }

    const allRecords = await PaymentRecord.find({ $or: matchConditions }).select('paidAmount paymentStatus').lean();
    const totalPaid = allRecords
      .filter(r => (r.paymentStatus || 'Paid').toLowerCase() === 'paid')
      .reduce((sum, r) => sum + (parseFloat(String(r.paidAmount).replace(/[^0-9.-]/g, '')) || 0), 0);

    const baseVal = targetProject.projectValue || targetProject.budget || targetProject.totalAmount || 0;
    let newStatus = 'Unpaid';
    if (baseVal > 0 && totalPaid >= baseVal) {
      newStatus = 'Paid';
    } else if (totalPaid > 0) {
      newStatus = 'Partially Paid';
    } else if (baseVal <= 0 && totalPaid > 0) {
      newStatus = 'Paid';
    }

    // Direct update to bypass schema validations
    await Project.updateOne(
      { _id: targetProject._id },
      {
        $set: {
          paidAmount: totalPaid,
          paymentStatus: newStatus
        }
      }
    );

    return { totalPaid, newStatus };
  } catch (err) {
    console.error('Error in syncProjectPaymentStatusAndPaidAmount:', err);
    return null;
  }
}


function getAccountsRoleContext(user) {
  const roleName = ((user?.role && user.role.name) || user?.roleName || (typeof user?.role === 'string' ? user.role : '')).toLowerCase().trim();
  const isAdmin = roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || roleName === 'director' || Boolean(user?.isAdmin);
  const viewScope = isAdmin ? 'public' : getModuleViewScope(user, 'accounts');
  return { isAdmin, viewScope };
}

function formatUserDisplayName(userObj) {
  if (!userObj || typeof userObj !== 'object') return '';
  return `${userObj.firstName || ''} ${userObj.lastName || ''}`.trim() || userObj.email || '';
}

function buildPaymentLookupMaps(paymentRecords) {
  const byProjObjId = new Map();
  const byProjCode = new Map();
  const byNameClient = new Map();

  for (const r of paymentRecords) {
    if (r.projectId) {
      const key = String(r.projectId);
      if (!byProjObjId.has(key)) byProjObjId.set(key, []);
      byProjObjId.get(key).push(r);
      if (!byProjCode.has(key)) byProjCode.set(key, []);
      byProjCode.get(key).push(r);
    }
    const rPName = (r.projectName || '').trim().toLowerCase();
    if (rPName) {
      const rCName = (r.clientName || '').trim().toLowerCase();
      const nameKey = `${rPName}::${rCName}`;
      if (!byNameClient.has(nameKey)) byNameClient.set(nameKey, []);
      byNameClient.get(nameKey).push(r);
      // Fallback wildcard client key when projectName matches
      const wildcardKey = `${rPName}::*`;
      if (!byNameClient.has(wildcardKey)) byNameClient.set(wildcardKey, []);
      byNameClient.get(wildcardKey).push(r);
    }
  }

  return { byProjObjId, byProjCode, byNameClient };
}

// Get payment records (respecting accounts viewScope: public vs private vs team)
router.get('/', auth, async (req, res) => {
  try {
    const { dealId, contactId, projectId, summary } = req.query;
    let query = {};
    if (dealId) query.dealId = dealId;
    if (contactId) query.contactId = contactId;
    if (projectId) {
      query.$or = [{ projectId: projectId }, { dealId: projectId }];
    }

    const { isAdmin, viewScope } = getAccountsRoleContext(req.user);

    if (!isAdmin) {
      if (viewScope === 'private') {
        const userFullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim();
        const userRegex = userFullName ? new RegExp(userFullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
        const privateConditions = [
          { createdBy: req.user._id },
          ...(userRegex ? [{ addedBy: userRegex }] : [])
        ];
        if (query.$or) {
          query.$and = [
            { $or: query.$or },
            { $or: privateConditions }
          ];
          delete query.$or;
        } else {
          query.$or = privateConditions;
        }
      } else if (viewScope === 'team') {
        const teamIds = await getTeamUserIds(req.user._id);
        const teamConditions = [
          { createdBy: { $in: teamIds } }
        ];
        if (query.$or) {
          query.$and = [
            { $or: query.$or },
            { $or: teamConditions }
          ];
          delete query.$or;
        } else {
          query.$or = teamConditions;
        }
      }
      // If viewScope === 'public', query fetches all payment records
    }

    let recordsQuery = PaymentRecord.find(query);
    if (summary === 'true') {
      recordsQuery = recordsQuery.select('projectId projectName clientName paidAmount paymentStatus addedBy createdBy createdAt paymentDate');
    }

    const records = await recordsQuery
      .populate('createdBy', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .allowDiskUse(true)
      .lean();

    res.json(records);
  } catch (error) {
    console.error('Get payment records error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Get paginated Accounts Payments overview (KPI stats + previous month stats + paginated items)
router.get('/accounts-overview', auth, async (req, res) => {
  try {
    const { isAdmin, viewScope } = getAccountsRoleContext(req.user);
    const currentUserId = req.user._id || req.user.id;

    let projectQuery = {};
    let recordQuery = {};

    if (!isAdmin) {
      const validObjId = mongoose.Types.ObjectId.isValid(currentUserId)
        ? new mongoose.Types.ObjectId(currentUserId)
        : currentUserId;
      const userMatchIds = [currentUserId, validObjId];

      if (viewScope === 'private') {
        projectQuery = { assignedEmployees: { $in: userMatchIds } };
        const userFullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim();
        const userRegex = userFullName ? new RegExp(userFullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
        recordQuery = {
          $or: [
            { createdBy: req.user._id },
            ...(userRegex ? [{ addedBy: userRegex }] : [])
          ]
        };
      } else if (viewScope === 'team') {
        const teamIds = await getTeamUserIds(currentUserId);
        const teamObjIds = teamIds
          .filter(id => mongoose.Types.ObjectId.isValid(id))
          .map(id => new mongoose.Types.ObjectId(id));
        const allTeamIds = [...new Set([...teamIds, ...teamObjIds, ...userMatchIds])];
        projectQuery = { assignedEmployees: { $in: allTeamIds } };
        recordQuery = { createdBy: { $in: teamIds } };
      }
    }

    const [projects, paymentRecords] = await Promise.all([
      Project.find(projectQuery)
        .select('projectId name clientName clientEmail clientPhone clientAddress clientCity clientPostalCode clientState clientGstin clientPan client projectValue budget totalAmount paidAmount paymentStatus withGst gstRate gstType hsnSac description status paymentHistory createdBy addedBy createdAt')
        .populate('createdBy', 'firstName lastName email')
        .populate('paymentHistory.recordedBy', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .lean(),
      PaymentRecord.find(recordQuery)
        .select('projectId projectName clientName paidAmount paymentStatus addedBy createdBy createdAt paymentDate')
        .populate('createdBy', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .lean()
    ]);

    const { byProjObjId, byProjCode, byNameClient } = buildPaymentLookupMaps(paymentRecords);

    const paymentsWithData = projects.map((project, index) => {
      const baseAmount = project.projectValue || project.budget || project.totalAmount || 0;
      const withGst = project.withGst === true || project.withGst === 'true';
      const gstRate = parseFloat(project.gstRate !== undefined ? project.gstRate : 18) || 18;
      const gstAmount = withGst ? (baseAmount * gstRate) / 100 : 0;
      const totalAmount = withGst ? Math.round(baseAmount + gstAmount) : baseAmount;

      const linkedSeen = new Set();
      const linkedRecords = [];
      const appendUnique = (arr) => {
        if (!arr) return;
        for (const r of arr) {
          const rid = String(r._id);
          if (!linkedSeen.has(rid)) {
            linkedSeen.add(rid);
            linkedRecords.push(r);
          }
        }
      };

      if (project._id) appendUnique(byProjObjId.get(String(project._id)));
      if (project.projectId) appendUnique(byProjCode.get(String(project.projectId)));

      const pName = (project.projectName || project.name || '').trim().toLowerCase();
      if (pName) {
        const cName = (project.clientName || '').trim().toLowerCase();
        if (cName) {
          appendUnique(byNameClient.get(`${pName}::${cName}`));
          appendUnique(byNameClient.get(`${pName}::`));
        } else {
          appendUnique(byNameClient.get(`${pName}::*`));
        }
      }

      const recordsPaid = linkedRecords
        .filter(r => (r.paymentStatus || 'Paid').toLowerCase() === 'paid')
        .reduce((sum, r) => sum + (parseFloat(String(r.paidAmount).replace(/[^0-9.-]/g, '')) || 0), 0);

      let paidAmount = recordsPaid > 0 ? recordsPaid : (project.paidAmount || 0);
      if (project.paymentStatus === 'Paid' && recordsPaid === 0 && paidAmount >= baseAmount) {
        paidAmount = totalAmount;
      }

      let derivedPaymentStatus = project.paymentStatus;
      if (project.paymentStatus === 'Paid' && paidAmount >= baseAmount) {
        derivedPaymentStatus = 'Paid';
      } else if (totalAmount <= 0) {
        derivedPaymentStatus = paidAmount > 0 ? 'Paid' : 'Unpaid';
      } else if (paidAmount >= totalAmount) {
        derivedPaymentStatus = 'Paid';
      } else if (paidAmount > 0) {
        derivedPaymentStatus = 'Partially Paid';
      } else {
        derivedPaymentStatus = 'Unpaid';
      }

      let latestRecord = null;
      if (linkedRecords.length === 1) {
        latestRecord = linkedRecords[0];
      } else if (linkedRecords.length > 1) {
        latestRecord = linkedRecords.reduce((best, cur) => {
          const bestTs = new Date(best.createdAt || best.paymentDate || 0).getTime();
          const curTs = new Date(cur.createdAt || cur.paymentDate || 0).getTime();
          return curTs > bestTs ? cur : best;
        });
      }

      let addedByStr = '';
      let addedByUserObj = null;

      if (latestRecord) {
        if (latestRecord.createdBy && typeof latestRecord.createdBy === 'object') {
          addedByUserObj = latestRecord.createdBy;
          addedByStr = formatUserDisplayName(latestRecord.createdBy);
        } else if (latestRecord.addedBy) {
          addedByStr = latestRecord.addedBy;
        }
      }

      if (!addedByStr && Array.isArray(project.paymentHistory) && project.paymentHistory.length > 0) {
        const latestHistory = project.paymentHistory[project.paymentHistory.length - 1];
        if (latestHistory?.recordedBy && typeof latestHistory.recordedBy === 'object') {
          addedByUserObj = latestHistory.recordedBy;
          addedByStr = formatUserDisplayName(latestHistory.recordedBy);
        }
      }

      if (!addedByStr && project.createdBy) {
        if (typeof project.createdBy === 'object') {
          addedByUserObj = project.createdBy;
          addedByStr = formatUserDisplayName(project.createdBy);
        } else {
          addedByStr = String(project.createdBy);
        }
      }

      if (!addedByStr) {
        addedByStr = project.addedBy || 'Admin System';
      }

      return {
        id: project.projectId || `PRJ${String(index + 1).padStart(4, '0')}`,
        _id: project._id,
        clientName: project.clientName || project.client?.name || '-',
        email: project.clientEmail || project.client?.email || '-',
        phone: project.clientPhone || project.client?.phone || '-',
        clientAddress: project.clientAddress || project.client?.companyAddress?.address || project.client?.personalAddress?.city || '',
        clientCity: project.clientCity || project.client?.companyAddress?.city || project.client?.personalAddress?.city || '',
        clientPostalCode: project.clientPostalCode || project.client?.companyAddress?.postalCode || project.client?.personalAddress?.postalCode || '',
        clientState: project.clientState || project.client?.companyAddress?.state || project.client?.personalAddress?.state || '',
        clientGstin: project.clientGstin || project.client?.gstNo || '',
        clientPan: project.clientPan || project.client?.registrationNo || '',
        projectName: project.projectName || project.name || 'Untitled Project',
        projectStatus: project.status === 'active' ? 'Active' :
          project.status === 'completed' ? 'Completed' :
            project.status === 'on-hold' ? 'On Hold' :
              project.status || 'Active',
        paymentStatus: derivedPaymentStatus,
        baseAmount,
        rate: baseAmount,
        totalAmount,
        withGst,
        gstRate,
        paidAmount,
        addedBy: addedByStr,
        addedByUser: addedByUserObj,
        createdBy: project.createdBy,
        description: project.description || '',
        itemDetails: project.description || '',
        hsnSac: project.hsnSac || '9975',
        gstType: project.gstType || (withGst ? 'cgst_sgst' : 'none'),
        createdAt: project.createdAt || new Date().toISOString()
      };
    });

    let finalPayments = paymentsWithData;
    if (!isAdmin && viewScope === 'private') {
      const userId = String(currentUserId || '');
      const userName = `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim().toLowerCase();
      const userEmail = (req.user?.email || '').toLowerCase();

      finalPayments = paymentsWithData.filter(p => {
        const pCreatedBy = (p.createdBy?._id ? p.createdBy._id : (p.createdBy || '')).toString();
        if (userId && pCreatedBy && userId === pCreatedBy) return true;
        const addedByStr = (p.addedBy || '').toLowerCase();
        if (userName && addedByStr.includes(userName)) return true;
        if (userEmail && addedByStr.includes(userEmail)) return true;
        return false;
      });
    }

    const stats = finalPayments.reduce(
      (acc, p) => {
        acc.total += 1;
        acc.totalRevenue += p.totalAmount;
        acc.totalPaid += p.paidAmount;
        acc.pending += p.totalAmount - p.paidAmount;
        return acc;
      },
      { total: 0, totalRevenue: 0, totalPaid: 0, pending: 0 }
    );

    const lastMonthStart = new Date();
    lastMonthStart.setMonth(lastMonthStart.getMonth() - 1);
    lastMonthStart.setDate(1);
    lastMonthStart.setHours(0, 0, 0, 0);

    const lastMonthEnd = new Date();
    lastMonthEnd.setDate(0);
    lastMonthEnd.setHours(23, 59, 59, 999);

    const prevMonthStats = paymentsWithData.reduce(
      (acc, p) => {
        const createdDate = new Date(p.createdAt);
        if (createdDate >= lastMonthStart && createdDate <= lastMonthEnd) {
          acc.total += 1;
          acc.totalRevenue += p.totalAmount;
          acc.totalPaid += p.paidAmount;
          acc.pending += p.totalAmount - p.paidAmount;
        }
        return acc;
      },
      { total: 0, totalRevenue: 0, totalPaid: 0, pending: 0 }
    );

    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all').trim().toLowerCase();

    const filteredData = finalPayments.filter(payment => {
      const matchesSearch = !search ||
        String(payment.clientName || '').toLowerCase().includes(search) ||
        String(payment.email || '').toLowerCase().includes(search) ||
        String(payment.phone || '').toLowerCase().includes(search) ||
        String(payment.projectName || '').toLowerCase().includes(search) ||
        String(payment.id || '').toLowerCase().includes(search) ||
        String(payment.paymentStatus || '').toLowerCase().includes(search) ||
        String(payment.projectStatus || '').toLowerCase().includes(search) ||
        String(payment.addedBy || '').toLowerCase().includes(search);

      const payStatus = String(payment.paymentStatus || '').toLowerCase();
      const matchesStatus = !statusFilter || statusFilter === 'all' ||
        payStatus === statusFilter ||
        (statusFilter === 'partial' && payStatus === 'partially paid');

      return matchesSearch && matchesStatus;
    });

    const isExportAll = String(req.query.limit || '').toLowerCase() === 'all';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = isExportAll ? filteredData.length : Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const total = filteredData.length;
    const totalPages = isExportAll ? 1 : Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const items = isExportAll
      ? filteredData
      : filteredData.slice((safePage - 1) * limit, safePage * limit);

    res.json({
      items,
      total,
      page: isExportAll ? 1 : safePage,
      limit,
      totalPages,
      stats,
      prevMonthStats
    });
  } catch (error) {
    console.error('Get accounts overview error:', error);
    res.status(500).json({ message: 'Failed to load payment records overview', error: error.message });
  }
});

// Create a new payment record
router.post('/', auth, handlePaymentAttachmentUpload, async (req, res) => {
  try {
    const {
      projectId,
      dealId,
      contactId,
      srNo,
      clientName,
      clientEmail,
      projectName,
      paidAmount,
      paymentMode,
      paymentStatus,
      paymentDate,
      recordedOnDate,
      recordedOnTime,
      recordedOn,
      attachmentName,
      attachmentUrl,
      notes,
      addedBy
    } = req.body;

    const now = new Date();
    const defaultRecordedDate = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const defaultRecordedTime = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });

    const authorName = req.user
      ? `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.email
      : (addedBy || 'Admin System');

    let attachmentFields = {
      attachmentName: attachmentName || '',
      attachmentPath: attachmentUrl || '',
      attachmentUrl: attachmentUrl || '',
      attachmentR2Key: '',
      attachmentMimeType: '',
      attachmentSize: 0,
    };

    if (req.file) {
      attachmentFields = await storePaymentAttachment(req.file);
    }

    const newRecord = new PaymentRecord({
      projectId: projectId || null,
      dealId: dealId || null,
      contactId: contactId || null,
      srNo: srNo || 1,
      clientName,
      clientEmail: clientEmail || '',
      projectName,
      paidAmount,
      paymentMode: paymentMode || 'Bank Transfer',
      paymentStatus: paymentStatus || 'Paid',
      paymentDate: paymentDate || defaultRecordedDate,
      recordedOnDate: recordedOnDate || defaultRecordedDate,
      recordedOnTime: recordedOnTime || defaultRecordedTime,
      recordedOn: recordedOn || `${recordedOnDate || defaultRecordedDate}, ${recordedOnTime || defaultRecordedTime}`,
      ...attachmentFields,
      notes: notes || '',
      addedBy: addedBy || authorName,
      createdBy: req.user?._id || null
    });

    await newRecord.save();

    // 0. Sync paid amount to Project if associated with a project
    if (projectId || projectName) {
      await syncProjectPaymentStatusAndPaidAmount(projectId, projectName, clientName);
    }

    // 1. Sync activity to Deal if associated with a deal
    let deal = null;
    if (dealId) {
      try {
        deal = await Deal.findById(dealId);
        if (deal) {
          const authorName = req.user ? `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() : 'Admin System';
          const effectiveAttachmentName = attachmentFields.attachmentName;
          const newActivity = {
            id: `pay-act-${newRecord._id}`,
            type: 'payment',
            title: 'Payment Recorded',
            content: `Recorded payment of ${paidAmount} via ${paymentMode || 'Bank Transfer'}. Status: ${paymentStatus || 'Paid'}.${effectiveAttachmentName ? ` (Attachment: ${effectiveAttachmentName})` : ''}`,
            author: authorName,
            time: (recordedOnTime || defaultRecordedTime).toUpperCase(),
            date: paymentDate || defaultRecordedDate,
            createdAt: now.toISOString(),
            timestamp: Date.now()
          };

          if (!Array.isArray(deal.activities)) {
            deal.activities = [];
          }
          deal.activities.unshift(newActivity);
          await deal.save();
        }
      } catch (actErr) {
        console.warn('Sync deal activity for payment record error:', actErr.message);
      }
    }

    // 2. Trigger CRM real-time notification
    try {
      const io = req.app.get('socketio');
      const actor = req.user ? await User.findById(req.user._id).populate('role') : null;
      if (actor) {
        const targetLink = dealId ? `/pipeline?tab=deals&dealId=${dealId}` : (contactId ? `/pipeline?tab=contacts&contactId=${contactId}` : '/pipeline');
        const displayInfo = `${paidAmount} for ${clientName || (deal ? (deal.dealName || deal.clientName) : 'Client')}`;

        sendCrmNotification(io, {
          actorUser: actor,
          entityType: 'Payment',
          action: 'create',
          entityName: displayInfo,
          assigneeUser: deal ? deal.assignedTo : null,
          assigneeName: deal ? deal.salesOwner : '',
          link: targetLink
        });
      }
    } catch (notifErr) {
      console.error('Payment create notification error:', notifErr);
    }

    res.status(201).json(newRecord);
  } catch (error) {
    console.error('Create payment record error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Stream payment receipt attachment (Cloudflare R2 first, local fallback)
router.get('/:id/attachment', auth, async (req, res) => {
  try {
    const record = await PaymentRecord.findById(req.params.id).lean();
    if (!record) {
      return res.status(404).json({ message: 'Payment record not found' });
    }

    const storedPath = record.attachmentUrl || record.attachmentPath || '';
    if (!storedPath && !record.attachmentR2Key) {
      return res.status(404).json({ message: 'No receipt attachment found for this payment record' });
    }

    const filename = record.attachmentName || path.basename(String(storedPath || 'receipt').split('?')[0]) || 'payment-receipt';
    const mimeType = resolveDocumentMimeType(record.attachmentMimeType || '', filename);
    const safeName = String(filename).replace(/[\r\n"]/g, '_');
    const disposition = String(req.query.download || '') === '1' ? 'attachment' : 'inline';

    // Handle legacy base64 data URI if any exist
    if (/^data:/i.test(storedPath)) {
      const match = storedPath.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const buffer = Buffer.from(match[2], 'base64');
        res.setHeader('Content-Type', match[1] || mimeType);
        res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
        res.setHeader('Content-Length', buffer.length);
        return res.send(buffer);
      }
    }

    const r2Key = resolvePaymentAttachmentR2Key(record);
    if (r2Key && isR2Configured()) {
      try {
        const buffer = await getBufferFromR2(r2Key);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
        res.setHeader('Content-Length', buffer.length);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        return res.send(buffer);
      } catch (r2Err) {
        console.warn('[PaymentRecords API] R2 receipt read failed, trying local fallback:', r2Err.message);
      }
    }

    let localFilePath = '';
    if (storedPath.startsWith('/uploads/payment-receipts/')) {
      localFilePath = path.resolve(__dirname, '..', storedPath.replace(/^\/+/, ''));
    } else if (storedPath && fs.existsSync(storedPath)) {
      localFilePath = storedPath;
    }

    if (!localFilePath || !fs.existsSync(localFilePath)) {
      return res.status(404).json({ message: 'Receipt attachment file not found' });
    }

    const stat = fs.statSync(localFilePath);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return fs.createReadStream(localFilePath).pipe(res);
  } catch (error) {
    console.error('Error streaming payment receipt attachment:', error);
    res.status(500).json({ message: 'Error loading payment receipt attachment' });
  }
});

// Update a payment record (e.g. status change, amount change, mode change, receipt attachment)
router.put('/:id', auth, handlePaymentAttachmentUpload, async (req, res) => {
  try {
    const record = await PaymentRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ message: 'Payment record not found' });
    }

    const {
      clientName,
      clientEmail,
      projectName,
      paidAmount,
      paymentMode,
      paymentStatus,
      paymentDate,
      attachmentName,
      removeAttachment,
      notes
    } = req.body;

    if (clientName) record.clientName = clientName;
    if (clientEmail !== undefined) record.clientEmail = clientEmail;
    if (projectName) record.projectName = projectName;
    if (paidAmount !== undefined) record.paidAmount = paidAmount;
    if (paymentMode) record.paymentMode = paymentMode;
    if (paymentStatus) record.paymentStatus = paymentStatus;
    if (paymentDate) record.paymentDate = paymentDate;
    if (notes !== undefined) record.notes = notes;

    if (req.file) {
      const prevSnapshot = record.toObject();
      const uploaded = await storePaymentAttachment(req.file);
      Object.assign(record, uploaded);
      await deletePaymentAttachment(prevSnapshot).catch((err) =>
        console.warn('[PaymentRecords API] Failed removing old payment receipt on update:', err.message)
      );
    } else if (String(removeAttachment || '').toLowerCase() === 'true') {
      await deletePaymentAttachment(record).catch((err) =>
        console.warn('[PaymentRecords API] Failed removing payment receipt:', err.message)
      );
      record.attachmentName = '';
      record.attachmentPath = '';
      record.attachmentUrl = '';
      record.attachmentR2Key = '';
      record.attachmentMimeType = '';
      record.attachmentSize = 0;
    } else if (attachmentName !== undefined) {
      record.attachmentName = attachmentName;
    }

    await record.save();

    // Sync project paidAmount & paymentStatus if associated with a project
    if (record.projectId || record.projectName) {
      await syncProjectPaymentStatusAndPaidAmount(record.projectId, record.projectName, record.clientName);
    }

    // Trigger CRM notification on update
    try {
      const io = req.app.get('socketio');
      const actor = req.user ? await User.findById(req.user._id).populate('role') : null;
      if (actor) {
        let deal = null;
        if (record.dealId) {
          deal = await Deal.findById(record.dealId);
        }
        const targetLink = record.dealId ? `/pipeline?tab=deals&dealId=${record.dealId}` : (record.contactId ? `/pipeline?tab=contacts&contactId=${record.contactId}` : '/pipeline');
        const displayInfo = `${record.paidAmount} (${record.paymentStatus}) for ${record.clientName || (deal ? (deal.dealName || deal.clientName) : 'Client')}`;

        sendCrmNotification(io, {
          actorUser: actor,
          entityType: 'Payment',
          action: 'update',
          entityName: displayInfo,
          assigneeUser: deal ? deal.assignedTo : null,
          assigneeName: deal ? deal.salesOwner : '',
          link: targetLink
        });
      }
    } catch (notifErr) {
      console.error('Payment update notification error:', notifErr);
    }

    res.json(record);
  } catch (error) {
    console.error('Update payment record error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Delete a payment record
router.delete('/:id', auth, async (req, res) => {
  try {
    const record = await PaymentRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ message: 'Payment record not found' });
    }

    await deletePaymentAttachment(record).catch((err) =>
      console.warn('[PaymentRecords API] Failed removing payment receipt on delete:', err.message)
    );
    await PaymentRecord.findByIdAndDelete(req.params.id);

    // Sync paid amount on Project if associated with a project
    if (record.projectId || record.projectName) {
      await syncProjectPaymentStatusAndPaidAmount(record.projectId, record.projectName, record.clientName);
    }

    // Trigger CRM notification on delete
    try {
      const io = req.app.get('socketio');
      const actor = req.user ? await User.findById(req.user._id).populate('role') : null;
      if (actor) {
        let deal = null;
        if (record.dealId) {
          deal = await Deal.findById(record.dealId);
        }
        const targetLink = record.dealId ? `/pipeline?tab=deals&dealId=${record.dealId}` : (record.contactId ? `/pipeline?tab=contacts&contactId=${record.contactId}` : '/pipeline');
        const displayInfo = `${record.paidAmount} for ${record.clientName || (deal ? (deal.dealName || deal.clientName) : 'Client')}`;

        sendCrmNotification(io, {
          actorUser: actor,
          entityType: 'Payment',
          action: 'delete',
          entityName: displayInfo,
          assigneeUser: deal ? deal.assignedTo : null,
          assigneeName: deal ? deal.salesOwner : '',
          link: targetLink
        });
      }
    } catch (notifErr) {
      console.error('Payment delete notification error:', notifErr);
    }

    res.json({ message: 'Payment record deleted successfully' });
  } catch (error) {
    console.error('Delete payment record error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Update milestone status (e.g. default Milestone 3 status)
router.put('/milestone-status/:targetId', auth, async (req, res) => {
  try {
    const { targetId } = req.params;
    const { milestoneKey, status } = req.body; // e.g. milestoneKey: "3", status: "Paid"

    const deal = await Deal.findById(targetId);
    if (deal) {
      if (!deal.milestoneStatuses) {
        deal.milestoneStatuses = new Map();
      }
      deal.milestoneStatuses.set(milestoneKey, status);
      await deal.save();
      return res.json({ success: true, milestoneStatuses: deal.milestoneStatuses });
    }

    res.json({ success: true, targetId, milestoneKey, status });
  } catch (error) {
    console.error('Update milestone status error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

module.exports = router;
