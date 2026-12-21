const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const Broadcast = require('../models/Broadcast');
const BroadcastComment = require('../models/BroadcastComment');
const User = require('../models/User');
const Role = require('../models/Role');
const { sendNotification } = require('../utils/socketNotifier');
const dashboardCache = require('../utils/dashboardCache');
const {
  uploadToR2,
  deleteFromR2,
  getBufferFromR2,
  extractKeyFromUrl,
  resolveDocumentMimeType,
} = require('../utils/cloudflareStorage');
const {
  isMicrosoftMailConfigured,
  buildAnnouncementEmailTemplate,
  sendBulkEmails,
} = require('../services/emailService');
const { transporter } = require('../utils/emailService');

const announcementUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

const handleAnnouncementUpload = (req, res, next) => {
  announcementUpload.single('attachment')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: 'Attachment file size exceeds the 10MB limit.' });
        }
        return res.status(400).json({ message: `Upload error: ${err.message}` });
      }
      return res.status(400).json({ message: err.message || 'Error uploading attachment' });
    }
    next();
  });
};

const parseStringArrayField = (val, fallback = ['ALL']) => {
  if (Array.isArray(val)) {
    const cleaned = val.map((v) => String(v || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map((v) => String(v || '').trim()).filter(Boolean);
        return cleaned.length > 0 ? cleaned : fallback;
      }
    } catch (_) {
      const split = trimmed.split(',').map((v) => v.trim()).filter(Boolean);
      return split.length > 0 ? split : fallback;
    }
  }
  return fallback;
};

const parseBooleanField = (val, fallback = false) => {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return fallback;
};

const parseDateField = (val) => {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
};

const parseObjectIdArrayField = (val) => {
  let rawList = [];
  if (Array.isArray(val)) {
    rawList = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        rawList = parsed;
      } else if (trimmed) {
        rawList = [trimmed];
      }
    } catch (_) {
      rawList = trimmed.split(',');
    }
  }

  const seen = new Set();
  const ids = [];
  rawList.forEach((item) => {
    const rawId = (item && typeof item === 'object' ? (item._id || item.id) : item);
    const idStr = String(rawId || '').trim();
    if (!idStr || idStr.toUpperCase() === 'ALL') return;
    if (mongoose.isValidObjectId(idStr) && !seen.has(idStr)) {
      seen.add(idStr);
      ids.push(idStr);
    }
  });
  return ids;
};

function isPrivilegedBroadcastViewer(user) {
  const roleName = String(user?.role?.name || '').trim().toLowerCase();
  if (roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || roleName === 'hr' || roleName === 'hr manager' || roleName === 'director') {
    return true;
  }
  const perms = Array.isArray(user?.role?.permissions) ? user.role.permissions : [];
  return perms.some((p) => p.module === 'broadcasts' && (p.actions.includes('create') || p.actions.includes('update') || p.actions.includes('delete')));
}

function canUserAccessBroadcast(broadcast, user) {
  if (!broadcast || !user) return false;
  if (isPrivilegedBroadcastViewer(user)) return true;

  const creatorId = String(broadcast.createdBy?._id || broadcast.createdBy || '');
  if (creatorId && creatorId === String(user._id)) return true;

  const branchTargets = Array.isArray(broadcast.targetBranches) ? broadcast.targetBranches : [];
  if (branchTargets.length === 0) return true;

  const userBranchId = user.branch?._id ? String(user.branch._id) : (user.branch ? String(user.branch) : '');
  if (!userBranchId) return false;

  return branchTargets.some((tb) => String(tb?._id || tb) === userBranchId);
}

const isR2Configured = () => Boolean(
  process.env.CLOUDFLARE_R2_ENDPOINT &&
  process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
  process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY &&
  process.env.CLOUDFLARE_R2_BUCKET_NAME
);

async function storeAnnouncementAttachment(file) {
  if (!file) return null;
  const resolvedMime = resolveDocumentMimeType(file.mimetype, file.originalname);
  if (isR2Configured()) {
    const uploaded = await uploadToR2(file.buffer, 'announcements', file.originalname, resolvedMime);
    return {
      filename: file.originalname,
      url: uploaded.url,
      r2Key: uploaded.key,
      mimetype: resolvedMime,
      size: file.size || 0,
    };
  }
  const uploadDir = path.resolve(__dirname, '../uploads/announcements');
  fs.mkdirSync(uploadDir, { recursive: true });
  const ext = path.extname(file.originalname || '');
  const base = path.basename(file.originalname || 'attachment', ext).replace(/[^a-zA-Z0-9_-]/g, '-');
  const localName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${base}${ext}`;
  fs.writeFileSync(path.join(uploadDir, localName), file.buffer);
  return {
    filename: file.originalname,
    url: `/uploads/announcements/${localName}`,
    r2Key: '',
    mimetype: resolvedMime,
    size: file.size || 0,
  };
}

async function deleteAnnouncementAttachment(attachment) {
  if (!attachment) return;
  let r2Key = attachment.r2Key || '';
  if (!r2Key && attachment.url && /^https?:\/\//i.test(String(attachment.url))) {
    r2Key = extractKeyFromUrl(attachment.url) || '';
  }
  const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME;
  if (r2Key && bucketName && r2Key.startsWith(`${bucketName}/`)) {
    r2Key = r2Key.slice(bucketName.length + 1);
  }
  if (r2Key && isR2Configured()) {
    await deleteFromR2(r2Key);
  } else if (attachment.url && String(attachment.url).startsWith('/uploads/announcements/')) {
    const localPath = path.resolve(__dirname, '..', String(attachment.url).replace(/^\/+/, ''));
    if (fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
    }
  }
}

async function resolveTargetedActiveUsers(broadcast, selectFields = 'firstName lastName email officialEmail role department branch') {
  const branchTargets = Array.isArray(broadcast?.targetBranches)
    ? broadcast.targetBranches.map((tb) => String(tb?._id || tb)).filter((id) => mongoose.isValidObjectId(id))
    : [];

  const userQuery = { isActive: true };
  if (branchTargets.length > 0) {
    userQuery.branch = { $in: branchTargets };
  }

  const users = await User.find(userQuery)
    .select(selectFields.includes('branch') ? selectFields : `${selectFields} branch`)
    .populate('role', 'name')
    .lean();

  const rolesFilter = Array.isArray(broadcast?.targetRoles) ? broadcast.targetRoles : ['ALL'];
  const deptFilter = Array.isArray(broadcast?.targetDepartments) ? broadcast.targetDepartments : ['ALL'];
  const matchAllRoles = rolesFilter.length === 0 || rolesFilter.some((r) => r.toUpperCase() === 'ALL');
  const matchAllDepts = deptFilter.length === 0 || deptFilter.some((d) => d.toUpperCase() === 'ALL');

  const normalizedRoles = new Set(rolesFilter.map((r) => r.toLowerCase()));
  const normalizedDepts = new Set(deptFilter.map((d) => d.toLowerCase()));

  return users.filter((u) => {
    const roleName = String(u.role?.name || '').trim().toLowerCase();
    const deptName = String(u.department || '').trim().toLowerCase();
    const roleOk = matchAllRoles || (roleName && normalizedRoles.has(roleName));
    const deptOk = matchAllDepts || (deptName && normalizedDepts.has(deptName));
    return roleOk && deptOk;
  });
}

const VALID_REACTIONS = ['like', 'heart', 'laugh', 'sad', 'angry'];

function normalizeBroadcastReactions(broadcast) {
  const existingReactions = Array.isArray(broadcast.reactions) ? broadcast.reactions : [];
  const reactionMap = new Map();

  const pickUserPayload = (rawUser) => {
    if (!rawUser) return '';
    if (typeof rawUser === 'object' && rawUser._id) {
      const uid = rawUser._id.toString();
      if (rawUser.firstName || rawUser.lastName || rawUser.profileImage) {
        return {
          _id: uid,
          firstName: rawUser.firstName || '',
          lastName: rawUser.lastName || '',
          profileImage: rawUser.profileImage || '',
        };
      }
      return uid;
    }
    return rawUser.toString();
  };

  existingReactions.forEach((r) => {
    if (r && r.user) {
      const uid = r.user._id ? r.user._id.toString() : r.user.toString();
      reactionMap.set(uid, {
        user: pickUserPayload(r.user),
        type: VALID_REACTIONS.includes(r.type) ? r.type : 'like'
      });
    }
  });

  // Backfill legacy likes as 'like' if not already in reactions
  if (Array.isArray(broadcast.likes)) {
    broadcast.likes.forEach((u) => {
      if (u) {
        const uid = u._id ? u._id.toString() : u.toString();
        if (!reactionMap.has(uid)) {
          reactionMap.set(uid, { user: pickUserPayload(u), type: 'like' });
        }
      }
    });
  }

  const normalizedReactions = Array.from(reactionMap.values());
  const reactionCounts = { like: 0, heart: 0, laugh: 0, sad: 0, angry: 0 };
  normalizedReactions.forEach((r) => {
    if (reactionCounts[r.type] !== undefined) {
      reactionCounts[r.type] += 1;
    }
  });

  return {
    reactions: normalizedReactions,
    reactionCounts,
    likesCount: normalizedReactions.length
  };
}

// Get all broadcasts (Optimized with Caching)
router.get('/', auth, async (req, res) => {
  try {
    // Check if pagination is requested
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;

    if (!usePagination) {
      // OPTIMIZED: Use cache for full list, then filter per-user branch audience cleanly
      const cacheKey = 'broadcasts:all';
      const cached = dashboardCache.get(cacheKey);

      if (cached) {
        const visibleCached = cached.filter((b) => canUserAccessBroadcast(b, req.user));
        console.log(`[Broadcasts API] Returned ${visibleCached.length} broadcasts from CACHE`);
        return res.json(visibleCached);
      }

      console.log('[Broadcasts API] Using LEGACY mode (no pagination) - loading ALL records');
      const startTime = Date.now();

      const [broadcasts, allBroadcastComments] = await Promise.all([
        Broadcast.find({ isActive: true })
          .populate({
            path: 'createdBy',
            select: 'firstName lastName role profileImage',
            populate: { path: 'role', select: 'name' }
          })
          .populate('engagementDisabledBy', 'firstName lastName')
          .populate('targetBranches', 'branchName branchCode city')
          .populate('reactions.user', 'firstName lastName profileImage')
          .populate('likes', 'firstName lastName profileImage')
          .sort({ createdAt: -1 })
          .lean(),
        BroadcastComment.find()
          .populate('commentedBy', 'firstName lastName profileImage')
          .sort({ createdAt: 1 })
          .lean()
      ]);

      const commentsMap = new Map();
      allBroadcastComments.forEach((c) => {
        const bid = c.broadcast?.toString();
        if (!bid) return;
        if (!commentsMap.has(bid)) commentsMap.set(bid, []);
        commentsMap.get(bid).push(c);
      });

      // Add metadata (accurate comments & reaction counts)
      const broadcastsWithMetadata = broadcasts.map(broadcast => {
        const reactionData = normalizeBroadcastReactions(broadcast);
        const comments = commentsMap.get(broadcast._id.toString()) || [];
        return {
          ...broadcast,
          ...reactionData,
          comments,
          viewCount: broadcast.viewedBy?.length || 0,
          commentsCount: comments.length,
          sharesCount: broadcast.sharesCount || 0
        };
      });

      // OPTIMIZED: Cache for 10 seconds
      dashboardCache.set(cacheKey, broadcastsWithMetadata, 10 * 1000);

      const visibleBroadcasts = broadcastsWithMetadata.filter((b) => canUserAccessBroadcast(b, req.user));
      console.log(`[Broadcasts API] Returned ${visibleBroadcasts.length} broadcasts in ${Date.now() - startTime}ms (legacy format, CACHED)`);
      return res.json(visibleBroadcasts);
    }

    // Pagination mode
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const visibilityQuery = { isActive: true };
    if (!isPrivilegedBroadcastViewer(req.user)) {
      const audienceOr = [
        { targetBranches: { $exists: false } },
        { targetBranches: { $size: 0 } },
        { createdBy: req.user._id },
      ];
      if (req.user.branch) {
        audienceOr.push({ targetBranches: req.user.branch });
      }
      visibilityQuery.$or = audienceOr;
    }

    console.log(`[Broadcasts API] Using PAGINATION mode - Page ${page}, Limit ${limit}, Skip ${skip}`);

    const countStart = Date.now();
    const total = await Broadcast.countDocuments(visibilityQuery);
    console.log(`[Broadcasts API] Total broadcasts: ${total} (counted in ${Date.now() - countStart}ms)`);

    const fetchStart = Date.now();
    const broadcasts = await Broadcast.find(visibilityQuery)
      .populate({
        path: 'createdBy',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      })
      .populate('engagementDisabledBy', 'firstName lastName')
      .populate('targetBranches', 'branchName branchCode city')
      .populate('reactions.user', 'firstName lastName profileImage')
      .populate('likes', 'firstName lastName profileImage')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const broadcastIds = broadcasts.map(b => b._id);
    const pageComments = await BroadcastComment.find({ broadcast: { $in: broadcastIds } })
      .populate('commentedBy', 'firstName lastName profileImage')
      .sort({ createdAt: 1 })
      .lean();
    const commentsMap = new Map();
    pageComments.forEach((c) => {
      const bid = c.broadcast?.toString();
      if (!bid) return;
      if (!commentsMap.has(bid)) commentsMap.set(bid, []);
      commentsMap.get(bid).push(c);
    });
    
    const broadcastsWithMetadata = broadcasts.map(broadcast => {
      const reactionData = normalizeBroadcastReactions(broadcast);
      const comments = commentsMap.get(broadcast._id.toString()) || [];
      return {
        ...broadcast,
        ...reactionData,
        comments,
        viewCount: broadcast.viewedBy?.length || 0,
        commentsCount: comments.length,
        sharesCount: broadcast.sharesCount || 0
      };
    });
    
    console.log(`[Broadcasts API] Fetched ${broadcastsWithMetadata.length} broadcasts in ${Date.now() - fetchStart}ms`);
    
    res.json({
      broadcasts: broadcastsWithMetadata,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: skip + broadcastsWithMetadata.length < total
      }
    });
  } catch (error) {
    console.error('[Broadcasts API] Error fetching broadcasts:', error);
    res.status(500).json({ message: 'Error fetching broadcasts' });
  }
});

// Get audience options (roles & departments) for announcement composer
router.get('/audience-options', auth, async (req, res) => {
  try {
    const [roles, activeUsers] = await Promise.all([
      Role.find({ isActive: { $ne: false } }).select('name').sort({ name: 1 }).lean(),
      User.find({ isActive: true }).select('department').lean(),
    ]);

    const roleNames = Array.from(new Set(roles.map((r) => String(r.name || '').trim()).filter(Boolean)));
    const departmentNames = Array.from(
      new Set(activeUsers.map((u) => String(u.department || '').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    res.json({ roles: roleNames, departments: departmentNames });
  } catch (error) {
    console.error('[Broadcasts API] Error fetching audience options:', error);
    res.status(500).json({ message: 'Error fetching audience options' });
  }
});

// Download/view announcement attachment
router.get('/:id/attachment', auth, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id).lean();
    if (!broadcast || !broadcast.attachment || (!broadcast.attachment.r2Key && !broadcast.attachment.url)) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const att = broadcast.attachment;
    if (att.r2Key) {
      const buffer = await getBufferFromR2(att.r2Key);
      res.setHeader('Content-Type', att.mimetype || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(att.filename || 'attachment')}"`);
      return res.send(buffer);
    }

    if (att.url && att.url.startsWith('/uploads/announcements/')) {
      const filePath = path.resolve(__dirname, '..', att.url.replace(/^\/+/, ''));
      if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', att.mimetype || 'application/octet-stream');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(att.filename || 'attachment')}"`);
        return res.sendFile(filePath);
      }
    }

    return res.status(404).json({ message: 'Attachment file unavailable' });
  } catch (error) {
    console.error('[Broadcasts API] Error fetching attachment:', error);
    res.status(500).json({ message: 'Error downloading attachment' });
  }
});

// Get single broadcast with full details (including all comments)
router.get('/:id/details', auth, async (req, res) => {
  try {
    console.log(`[Broadcasts API] Fetching full details for broadcast: ${req.params.id}`);
    
    const broadcast = await Broadcast.findById(req.params.id)
      .populate({
        path: 'createdBy',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      })
      .populate('engagementDisabledBy', 'firstName lastName')
      .populate('targetBranches', 'branchName branchCode city')
      .populate('reactions.user', 'firstName lastName profileImage')
      .populate('likes', 'firstName lastName profileImage');

    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }
    if (!canUserAccessBroadcast(broadcast, req.user)) {
      return res.status(403).json({ message: 'You do not have access to view this branch announcement.' });
    }

    // Fetch all comments for this broadcast
    const comments = await BroadcastComment.find({ broadcast: broadcast._id })
      .populate('commentedBy', 'firstName lastName profileImage')
      .sort({ createdAt: 1 });

    const broadcastObj = broadcast.toObject();
    const reactionData = normalizeBroadcastReactions(broadcastObj);

    const broadcastWithComments = {
      ...broadcastObj,
      ...reactionData,
      comments: comments,
      commentsCount: comments.length,
      viewCount: broadcast.viewedBy?.length || 0
    };

    console.log(`[Broadcasts API] Returned full details for broadcast ${req.params.id} with ${comments.length} comments`);
    res.json(broadcastWithComments);
  } catch (error) {
    console.error('[Broadcasts API] Error fetching broadcast details:', error);
    res.status(500).json({ message: 'Error fetching broadcast details' });
  }
});

// Create broadcast (supports JSON and multipart/form-data with optional attachment)
router.post('/', auth, checkPermission('broadcasts', 'create'), handleAnnouncementUpload, async (req, res) => {
  try {
    const {
      title,
      message,
      priority,
      category,
      targetRoles,
      targetDepartments,
      targetBranches,
      sendInAppNotification,
      sendEmailNotification,
      allowComments,
      startDate,
      expiresAt,
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: 'Title is required' });
    }

    if (!message || !message.trim()) {
      return res.status(400).json({ message: 'Message is required' });
    }

    const resolvedPriority = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';
    const attachmentMeta = req.file ? await storeAnnouncementAttachment(req.file) : null;
    const shouldNotifyInApp = parseBooleanField(sendInAppNotification, true);
    const shouldNotifyEmail = parseBooleanField(sendEmailNotification, false);

    const shouldAllowComments = parseBooleanField(allowComments, true);
    const resolvedTargetBranches = parseObjectIdArrayField(targetBranches);

    const broadcast = await Broadcast.create({
      title: title.trim(),
      message: message.trim(),
      priority: resolvedPriority,
      category: String(category || 'General').trim() || 'General',
      targetRoles: parseStringArrayField(targetRoles, ['ALL']),
      targetDepartments: parseStringArrayField(targetDepartments, ['ALL']),
      targetBranches: resolvedTargetBranches,
      sendInAppNotification: shouldNotifyInApp,
      sendEmailNotification: shouldNotifyEmail,
      allowComments: shouldAllowComments,
      engagementDisabledBy: shouldAllowComments ? null : req.user._id,
      startDate: parseDateField(startDate),
      expiresAt: parseDateField(expiresAt),
      ...(attachmentMeta ? { attachment: attachmentMeta } : {}),
      createdBy: req.user._id,
      createdByRole: req.user?.role?.name || ''
    });

    // OPTIMIZED: Invalidate cache on create
    dashboardCache.invalidatePattern('broadcasts:*');

    await broadcast.populate([
      {
        path: 'createdBy',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      },
      {
        path: 'engagementDisabledBy',
        select: 'firstName lastName'
      },
      {
        path: 'targetBranches',
        select: 'branchName branchCode city'
      }
    ]);

    // Notify targeted active users in-app
    if (shouldNotifyInApp) {
      try {
        const users = await resolveTargetedActiveUsers(broadcast, '_id role department');
        const io = req.app.get('socketio');

        Promise.all(
          users
            .filter(u => u._id.toString() !== req.user._id.toString())
            .map(u =>
              sendNotification(
                io,
                u._id,
                'New Announcement',
                `${req.user.firstName} posted: ${title}`,
                'Announcement',
                '/broadcasts'
              )
            )
        ).catch(err => console.error('Error broadcasting notifications:', err));
      } catch (notifyErr) {
        console.error('Error setting up broadcast notifications:', notifyErr);
      }
    }

    const responseObj = broadcast.toObject();
    if (shouldNotifyEmail) {
      responseObj.emailQueued = true;
      const broadcastSnapshot = { ...responseObj };
      const senderSnapshot = req.user.toObject ? req.user.toObject() : { ...req.user };
      const reqSnapshot = { headers: { origin: req.headers.origin } };
      setImmediate(() => {
        dispatchBroadcastEmails(broadcastSnapshot, senderSnapshot, reqSnapshot)
          .then((summary) => {
            console.log(`[Broadcasts API] Background email completed for ${broadcastSnapshot._id}: sent=${summary.sentCount}, failed=${summary.failedCount}`);
          })
          .catch((emailErr) => {
            console.error('[Broadcasts API] Background email dispatch failed:', emailErr.message);
          });
      });
    }

    res.status(201).json(responseObj);
  } catch (error) {
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    console.error('Error creating broadcast:', error);
    res.status(500).json({ message: error.message || 'Error creating broadcast' });
  }
});

// Update broadcast (supports JSON and multipart/form-data)
router.put('/:id', auth, checkPermission('broadcasts', 'update'), handleAnnouncementUpload, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);

    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }

    const {
      title,
      message,
      priority,
      category,
      targetRoles,
      targetDepartments,
      targetBranches,
      sendInAppNotification,
      sendEmailNotification,
      allowComments,
      startDate,
      expiresAt,
      removeAttachment,
    } = req.body;

    const wasEmailEnabled = Boolean(broadcast.sendEmailNotification);

    if (title !== undefined) broadcast.title = String(title).trim();
    if (message !== undefined) broadcast.message = String(message).trim();
    if (priority !== undefined && ['low', 'medium', 'high'].includes(priority)) broadcast.priority = priority;
    if (category !== undefined) broadcast.category = String(category || 'General').trim() || 'General';
    if (targetRoles !== undefined) broadcast.targetRoles = parseStringArrayField(targetRoles, ['ALL']);
    if (targetDepartments !== undefined) broadcast.targetDepartments = parseStringArrayField(targetDepartments, ['ALL']);
    if (targetBranches !== undefined) broadcast.targetBranches = parseObjectIdArrayField(targetBranches);
    if (sendInAppNotification !== undefined) broadcast.sendInAppNotification = parseBooleanField(sendInAppNotification, true);
    if (sendEmailNotification !== undefined) broadcast.sendEmailNotification = parseBooleanField(sendEmailNotification, false);
    if (allowComments !== undefined) {
      const nextAllowComments = parseBooleanField(allowComments, true);
      if (!nextAllowComments && broadcast.allowComments !== false) {
        broadcast.engagementDisabledBy = req.user._id;
      } else if (nextAllowComments) {
        broadcast.engagementDisabledBy = null;
      }
      broadcast.allowComments = nextAllowComments;
    }
    if (startDate !== undefined) broadcast.startDate = parseDateField(startDate);
    if (expiresAt !== undefined) broadcast.expiresAt = parseDateField(expiresAt);

    if (parseBooleanField(removeAttachment, false)) {
      if (broadcast.attachment) {
        await deleteAnnouncementAttachment(broadcast.attachment).catch((delErr) =>
          console.warn('[Broadcasts API] Error deleting removed attachment:', delErr.message)
        );
      }
      broadcast.attachment = undefined;
    }

    if (req.file) {
      if (broadcast.attachment) {
        await deleteAnnouncementAttachment(broadcast.attachment).catch((delErr) =>
          console.warn('[Broadcasts API] Error deleting old attachment on replace:', delErr.message)
        );
      }
      broadcast.attachment = await storeAnnouncementAttachment(req.file);
    }

    await broadcast.save();

    // OPTIMIZED: Invalidate cache on update
    dashboardCache.invalidatePattern('broadcasts:*');

    await broadcast.populate([
      {
        path: 'createdBy',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      },
      {
        path: 'engagementDisabledBy',
        select: 'firstName lastName'
      },
      {
        path: 'targetBranches',
        select: 'branchName branchCode city'
      }
    ]);

    const responseObj = broadcast.toObject();
    if (!wasEmailEnabled && broadcast.sendEmailNotification) {
      responseObj.emailQueued = true;
      const broadcastSnapshot = { ...responseObj };
      const senderSnapshot = req.user.toObject ? req.user.toObject() : { ...req.user };
      const reqSnapshot = { headers: { origin: req.headers.origin } };
      setImmediate(() => {
        dispatchBroadcastEmails(broadcastSnapshot, senderSnapshot, reqSnapshot)
          .then((summary) => {
            console.log(`[Broadcasts API] Background email on update completed for ${broadcastSnapshot._id}: sent=${summary.sentCount}, failed=${summary.failedCount}`);
          })
          .catch((emailErr) => {
            console.error('[Broadcasts API] Background email on update failed:', emailErr.message);
          });
      });
    }

    res.json(responseObj);
  } catch (error) {
    console.error('Error updating broadcast:', error);
    res.status(500).json({ message: error.message || 'Error updating broadcast' });
  }
});

// Delete broadcast
router.delete('/:id', auth, checkPermission('broadcasts', 'delete'), async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);
    
    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }

    // Only Admin, HR Manager, or the creator can delete
    const isCreator = broadcast.createdBy.toString() === req.user._id.toString();
    const isAdminOrHR = req.user.role && (req.user.role.name === 'Admin' || req.user.role.name === 'HR Manager');

    if (!isCreator && !isAdminOrHR) {
      return res.status(403).json({ message: 'Access denied: You can only delete your own broadcasts' });
    }

    if (broadcast.attachment) {
      try {
        await deleteAnnouncementAttachment(broadcast.attachment);
      } catch (attErr) {
        console.error('[Broadcasts API] Error deleting announcement attachment from storage:', attErr.message);
      }
    }

    await Promise.all([
      BroadcastComment.deleteMany({ broadcast: broadcast._id }),
      Broadcast.findByIdAndDelete(req.params.id),
    ]);
    dashboardCache.invalidatePattern('broadcasts:*');
    res.json({ message: 'Broadcast and linked attachment deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting broadcast' });
  }
});

// Mark broadcast as viewed
router.post('/:id/view', auth, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);
    
    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }
    
    // Add user to viewedBy array if not already there
    if (!broadcast.viewedBy.includes(req.user._id)) {
      broadcast.viewedBy.push(req.user._id);
      await broadcast.save();
    }
    
    res.json({ message: 'Broadcast marked as viewed' });
  } catch (error) {
    res.status(500).json({ message: 'Error marking broadcast as viewed' });
  }
});

// Get unviewed broadcasts count
router.get('/unviewed/count', auth, async (req, res) => {
  try {
    const query = {
      isActive: true,
      viewedBy: { $ne: req.user._id }
    };
    if (!isPrivilegedBroadcastViewer(req.user)) {
      const audienceOr = [
        { targetBranches: { $exists: false } },
        { targetBranches: { $size: 0 } },
        { createdBy: req.user._id },
      ];
      if (req.user.branch) {
        audienceOr.push({ targetBranches: req.user.branch });
      }
      query.$or = audienceOr;
    }
    const count = await Broadcast.countDocuments(query);
    
    res.json({ count });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching unviewed count' });
  }
});

// Add comment to broadcast
router.post('/:id/comments', auth, async (req, res) => {
  try {
    const { comment } = req.body;
    
    if (!comment || comment.trim() === '') {
      return res.status(400).json({ message: 'Comment cannot be empty' });
    }
    
    const broadcast = await Broadcast.findById(req.params.id);
    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }
    if (broadcast.allowComments === false) {
      return res.status(403).json({ message: 'Comments and reactions are turned off for this announcement' });
    }
    
    const newComment = await BroadcastComment.create({
      broadcast: req.params.id,
      comment: comment.trim(),
      commentedBy: req.user._id
    });

    broadcast.commentsCount = await BroadcastComment.countDocuments({ broadcast: req.params.id });
    await broadcast.save();
    dashboardCache.invalidatePattern('broadcasts:*');
    
    await newComment.populate('commentedBy', 'firstName lastName profileImage');
    res.status(201).json(newComment);
  } catch (error) {
    res.status(500).json({ message: 'Error adding comment' });
  }
});

// React to a broadcast with emoji type ('like', 'heart', 'laugh', 'sad', 'angry')
router.post('/:id/react', auth, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);

    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }

    if (broadcast.allowComments === false) {
      return res.status(403).json({ message: 'Comments and reactions are turned off for this announcement' });
    }

    const requestedType = req.body?.type;
    const isExplicitType = requestedType && VALID_REACTIONS.includes(requestedType);
    const userIdStr = req.user._id.toString();

    // Migrate any legacy likes into reactions array so existing counts are preserved
    const reactionMap = new Map();
    (broadcast.reactions || []).forEach((r) => {
      if (r && r.user) {
        reactionMap.set(r.user.toString(), VALID_REACTIONS.includes(r.type) ? r.type : 'like');
      }
    });
    (broadcast.likes || []).forEach((uid) => {
      if (uid && !reactionMap.has(uid.toString())) {
        reactionMap.set(uid.toString(), 'like');
      }
    });

    const existingType = reactionMap.get(userIdStr);
    let actionMessage = 'Reaction added';
    let currentReaction = null;

    if (isExplicitType) {
      if (existingType === requestedType) {
        // Clicking the same emoji toggles it off
        reactionMap.delete(userIdStr);
        actionMessage = 'Reaction removed';
        currentReaction = null;
      } else {
        // Setting or switching to the chosen emoji
        reactionMap.set(userIdStr, requestedType);
        actionMessage = existingType ? 'Reaction updated' : 'Reaction added';
        currentReaction = requestedType;
      }
    } else {
      // Direct click on React button without selecting from tray
      if (existingType) {
        reactionMap.delete(userIdStr);
        actionMessage = 'Reaction removed';
        currentReaction = null;
      } else {
        reactionMap.set(userIdStr, 'heart');
        actionMessage = 'Reaction added';
        currentReaction = 'heart';
      }
    }

    broadcast.reactions = Array.from(reactionMap.entries()).map(([user, type]) => ({ user, type }));
    broadcast.likes = Array.from(reactionMap.keys());
    broadcast.likesCount = broadcast.reactions.length;
    await broadcast.save();
    await broadcast.populate([
      { path: 'reactions.user', select: 'firstName lastName profileImage' },
      { path: 'likes', select: 'firstName lastName profileImage' },
    ]);
    dashboardCache.invalidatePattern('broadcasts:*');

    const summary = normalizeBroadcastReactions(broadcast.toObject());

    res.json({
      message: actionMessage,
      likesCount: summary.likesCount,
      liked: Boolean(currentReaction),
      userReaction: currentReaction,
      reactions: summary.reactions,
      reactionCounts: summary.reactionCounts
    });
  } catch (error) {
    console.error('Error updating reaction:', error);
    res.status(500).json({ message: 'Error updating reaction' });
  }
});

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function resolveAttachmentForEmail(broadcast) {
  const att = broadcast?.attachment;
  if (!att || (!att.r2Key && !att.url) || (att.size && att.size > 5 * 1024 * 1024)) {
    return null;
  }
  try {
    let buffer = null;
    if (att.r2Key) {
      buffer = await getBufferFromR2(att.r2Key);
    } else if (att.url && att.url.startsWith('/uploads/announcements/')) {
      const filePath = path.resolve(__dirname, '..', att.url.replace(/^\/+/, ''));
      if (fs.existsSync(filePath)) buffer = fs.readFileSync(filePath);
    }
    if (!buffer) return null;
    return {
      name: att.filename || 'attachment',
      contentType: att.mimetype || 'application/octet-stream',
      contentBytes: buffer.toString('base64'),
    };
  } catch (err) {
    console.warn('[Broadcasts API] Could not attach announcement file to email:', err.message);
    return null;
  }
}

async function dispatchBroadcastEmails(broadcast, sentByUser, req) {
  const useMsMail = isMicrosoftMailConfigured();
  const useSmtp = Boolean(process.env.SMTP_EMAIL && process.env.SMTP_PASSWORD);
  if (!useMsMail && !useSmtp) {
    const err = new Error('Email service is not configured. Please configure Microsoft 365 or SMTP settings first.');
    err.statusCode = 503;
    throw err;
  }

  const activeUsers = await resolveTargetedActiveUsers(broadcast, 'firstName lastName email officialEmail role department');

  const seenAddresses = new Set();
  const recipients = [];

  activeUsers.forEach((emp) => {
    const primaryRaw = String(emp.officialEmail || emp.email || '').trim().toLowerCase();
    const secondaryRaw = String(emp.email || '').trim().toLowerCase();
    const primaryEmail = EMAIL_REGEX.test(primaryRaw) ? primaryRaw : (EMAIL_REGEX.test(secondaryRaw) ? secondaryRaw : '');
    if (!primaryEmail || seenAddresses.has(primaryEmail)) return;

    seenAddresses.add(primaryEmail);
    let ccEmail = '';
    if (EMAIL_REGEX.test(secondaryRaw) && secondaryRaw !== primaryEmail && !seenAddresses.has(secondaryRaw)) {
      ccEmail = secondaryRaw;
      seenAddresses.add(secondaryRaw);
    }

    const recipientName = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim() || 'Team Member';
    recipients.push({
      to: primaryEmail,
      cc: ccEmail || undefined,
      recipientName,
    });
  });

  if (recipients.length === 0) {
    const err = new Error('No active employee email addresses found for the selected audience.');
    err.statusCode = 400;
    throw err;
  }

  const extraAttachment = await resolveAttachmentForEmail(broadcast);
  const frontendOrigin = String(process.env.FRONTEND_URL || req?.headers?.origin || 'https://hrms.bhoomitechzone.in').replace(/\/+$/, '');
  const portalUrl = `${frontendOrigin}/operations/broadcasts/overview?ref=sidebar&tab=announcements`;
  const replyTo = (sentByUser?.officialEmail && EMAIL_REGEX.test(sentByUser.officialEmail))
    ? sentByUser.officialEmail
    : (sentByUser?.email && EMAIL_REGEX.test(sentByUser.email) ? sentByUser.email : undefined);

  let results = [];
  if (useMsMail) {
    results = await sendBulkEmails(
      recipients,
      (recipient) => {
        const { subject, html, attachments } = buildAnnouncementEmailTemplate({
          broadcast,
          recipientName: recipient.recipientName,
          sentByUser,
          portalUrl,
        });
        const allAttachments = extraAttachment ? [...attachments, extraAttachment] : attachments;
        return {
          to: recipient.to,
          cc: recipient.cc,
          replyTo,
          subject,
          html,
          attachments: allAttachments,
        };
      },
      { batchSize: 5 }
    );
  } else {
    const senderName = [sentByUser?.firstName, sentByUser?.lastName].filter(Boolean).join(' ').trim() || 'Bhoomi HRMS';
    const batchSize = 5;
    for (let i = 0; i < recipients.length; i += batchSize) {
      const batch = recipients.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (recipient) => {
          try {
            const { subject, html, attachments } = buildAnnouncementEmailTemplate({
              broadcast,
              recipientName: recipient.recipientName,
              sentByUser,
              portalUrl,
            });
            const allAttachments = extraAttachment ? [...attachments, extraAttachment] : attachments;
            const smtpAttachments = allAttachments.map((att) => ({
              filename: att.name,
              content: Buffer.from(att.contentBytes, 'base64'),
              contentType: att.contentType,
              cid: att.isInline ? att.contentId : undefined,
            }));
            await transporter.sendMail({
              from: {
                name: `${senderName} - Bhoomi Techzone`,
                address: process.env.SMTP_EMAIL,
              },
              to: recipient.to,
              cc: recipient.cc,
              replyTo,
              subject,
              html,
              attachments: smtpAttachments,
            });
            return { to: recipient.to, success: true };
          } catch (mailErr) {
            return { to: recipient.to, success: false, error: mailErr.message };
          }
        })
      );
      results.push(...batchResults);
    }
  }

  const sentCount = results.filter((r) => r.success).length;
  const failedResults = results.filter((r) => !r.success);
  const failedCount = failedResults.length;

  if (sentCount === 0) {
    const err = new Error(failedResults[0]?.error || 'Failed to send announcement emails to active employees.');
    err.statusCode = 502;
    throw err;
  }

  const updatedBroadcast = await Broadcast.findByIdAndUpdate(
    broadcast._id,
    { $addToSet: { shares: sentByUser._id } },
    { new: true }
  );
  const sharesCount = updatedBroadcast?.shares?.length || 0;
  if (updatedBroadcast && updatedBroadcast.sharesCount !== sharesCount) {
    await Broadcast.findByIdAndUpdate(broadcast._id, { sharesCount });
  }
  dashboardCache.invalidatePattern('broadcasts:*');

  return {
    sentCount,
    failedCount,
    totalRecipients: recipients.length,
    sharesCount,
  };
}

const sendBroadcastAnnouncementMail = async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id)
      .populate('createdBy', 'firstName lastName')
      .populate('targetBranches', 'branchName branchCode');
    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }

    const summary = await dispatchBroadcastEmails(broadcast, req.user, req);
    const branchSuffix = Array.isArray(broadcast.targetBranches) && broadcast.targetBranches.length > 0
      ? ` (${broadcast.targetBranches.map((b) => b.branchName).filter(Boolean).join(', ')})`
      : '';
    const summaryMessage = summary.failedCount > 0
      ? `Announcement emailed to ${summary.sentCount} of ${summary.totalRecipients} active employee(s)${branchSuffix} (${summary.failedCount} failed).`
      : `Announcement emailed successfully to ${summary.sentCount} active employee(s)${branchSuffix}.`;

    res.json({
      message: summaryMessage,
      ...summary,
    });
  } catch (error) {
    console.error('[Broadcasts API] Error emailing announcement:', error);
    res.status(error.statusCode || 500).json({ message: error.message || 'Error sending announcement emails' });
  }
};

// Mail/Share a broadcast to all active employees
router.post('/:id/share', auth, checkPermission('broadcasts', 'update'), sendBroadcastAnnouncementMail);
router.post('/:id/mail', auth, checkPermission('broadcasts', 'update'), sendBroadcastAnnouncementMail);

// Get list of users who reacted/liked a broadcast
router.get('/:id/likes', auth, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id)
      .populate({
        path: 'likes',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      })
      .populate({
        path: 'reactions.user',
        select: 'firstName lastName role profileImage',
        populate: { path: 'role', select: 'name' }
      });

    if (!broadcast) {
      return res.status(404).json({ message: 'Broadcast not found' });
    }

    const reactorMap = new Map();
    (broadcast.reactions || []).forEach((r) => {
      if (r && r.user) {
        const u = r.user.toObject ? r.user.toObject() : r.user;
        reactorMap.set(u._id.toString(), {
          ...u,
          reactionType: VALID_REACTIONS.includes(r.type) ? r.type : 'like'
        });
      }
    });

    (broadcast.likes || []).forEach((l) => {
      if (l) {
        const u = l.toObject ? l.toObject() : l;
        if (!reactorMap.has(u._id.toString())) {
          reactorMap.set(u._id.toString(), {
            ...u,
            reactionType: 'like'
          });
        }
      }
    });

    res.json(Array.from(reactorMap.values()));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching likes' });
  }
});

// Get comments for a broadcast
router.get('/:id/comments', auth, async (req, res) => {
  try {
    const comments = await BroadcastComment.find({ broadcast: req.params.id })
      .populate('commentedBy', 'firstName lastName profileImage')
      .sort({ createdAt: 1 });
    
    res.json(comments);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching comments' });
  }
});

// Delete comment
router.delete('/:broadcastId/comments/:commentId', auth, checkPermission('broadcasts', 'delete'), async (req, res) => {
  try {
    const comment = await BroadcastComment.findById(req.params.commentId);
    
    if (!comment) {
      return res.status(404).json({ message: 'Comment not found' });
    }
    
    await BroadcastComment.findByIdAndDelete(req.params.commentId);
    const commentsCount = await BroadcastComment.countDocuments({ broadcast: req.params.broadcastId });
    await Broadcast.findByIdAndUpdate(req.params.broadcastId, { commentsCount });
    dashboardCache.invalidatePattern('broadcasts:*');
    res.json({ message: 'Comment deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting comment' });
  }
});

// ===== ADMIN SPECIFIC ROUTES =====

// Admin: Get all broadcasts with all comments (Admin Panel View)
router.get('/admin/all', auth, async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.role || req.user.role.name !== 'Admin') {
      return res.status(403).json({ message: 'Access denied. Admin privileges required' });
    }

    const broadcasts = await Broadcast.find({ isActive: true })
      .populate({
        path: 'createdBy',
        select: 'firstName lastName employeeId role profileImage',
        populate: { path: 'role', select: 'name' }
      })
      .populate('engagementDisabledBy', 'firstName lastName')
      .populate('targetBranches', 'branchName branchCode city')
      .populate('reactions.user', 'firstName lastName profileImage')
      .populate('likes', 'firstName lastName profileImage')
      .sort({ createdAt: -1 });
    
    // Fetch all comments for each broadcast with detailed user info
    const broadcastsWithComments = await Promise.all(
      broadcasts.map(async (broadcast) => {
        const comments = await BroadcastComment.find({ broadcast: broadcast._id })
          .populate('commentedBy', 'firstName lastName employeeId department designation profileImage')
          .sort({ createdAt: 1 });
        
        const broadcastObj = broadcast.toObject();
        const reactionData = normalizeBroadcastReactions(broadcastObj);

        return {
          ...broadcastObj,
          ...reactionData,
          comments: comments,
          commentsCount: comments.length,
          totalComments: comments.length,
          sharesCount: broadcast.sharesCount || 0,
          viewCount: broadcast.viewedBy.length
        };
      })
    );
    
    res.json(broadcastsWithComments);
  } catch (error) {
    console.error('Error fetching admin broadcasts:', error);
    res.status(500).json({ message: 'Error fetching broadcasts for admin' });
  }
});

// Admin: Get all comments across all broadcasts
router.get('/admin/comments/all', auth, async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.role || req.user.role.name !== 'Admin') {
      return res.status(403).json({ message: 'Access denied. Admin privileges required' });
    }

    const comments = await BroadcastComment.find()
      .populate('commentedBy', 'firstName lastName employeeId department designation')
      .populate('broadcast', 'title priority')
      .sort({ createdAt: -1 });
    
    res.json(comments);
  } catch (error) {
    console.error('Error fetching all comments for admin:', error);
    res.status(500).json({ message: 'Error fetching all comments' });
  }
});

// Admin: Get comments summary/stats
router.get('/admin/comments/stats', auth, async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.role || req.user.role.name !== 'Admin') {
      return res.status(403).json({ message: 'Access denied. Admin privileges required' });
    }

    // Get total comments count
    const totalComments = await BroadcastComment.countDocuments();
    
    // Get comments count by user
    const commentsByUser = await BroadcastComment.aggregate([
      {
        $group: {
          _id: '$commentedBy',
          commentCount: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user'
        }
      },
      {
        $unwind: '$user'
      },
      {
        $project: {
          userId: '$_id',
          commentCount: 1,
          userName: { $concat: ['$user.firstName', ' ', '$user.lastName'] },
          employeeId: '$user.employeeId'
        }
      },
      { $sort: { commentCount: -1 } },
      { $limit: 10 }
    ]);

    // Get recent comments (last 7 days)
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    
    const recentCommentsCount = await BroadcastComment.countDocuments({
      createdAt: { $gte: sevenDaysAgo }
    });

    res.json({
      totalComments,
      recentCommentsCount,
      topCommenters: commentsByUser
    });
  } catch (error) {
    console.error('Error fetching comments stats:', error);
    res.status(500).json({ message: 'Error fetching comment statistics' });
  }
});

// Admin: Delete any comment
router.delete('/admin/comments/:commentId', auth, async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.role || req.user.role.name !== 'Admin') {
      return res.status(403).json({ message: 'Access denied. Admin privileges required' });
    }

    const comment = await BroadcastComment.findById(req.params.commentId)
      .populate('commentedBy', 'firstName lastName employeeId')
      .populate('broadcast', 'title');
    
    if (!comment) {
      return res.status(404).json({ message: 'Comment not found' });
    }

    await BroadcastComment.findByIdAndDelete(req.params.commentId);

    if (comment.broadcast?._id) {
      const commentsCount = await BroadcastComment.countDocuments({ broadcast: comment.broadcast._id });
      await Broadcast.findByIdAndUpdate(comment.broadcast._id, { commentsCount });
    }
    dashboardCache.invalidatePattern('broadcasts:*');
    
    res.json({ 
      message: 'Comment deleted successfully by admin',
      deletedComment: {
        id: comment._id,
        comment: comment.comment,
        commentedBy: comment.commentedBy,
        broadcast: comment.broadcast,
        deletedAt: new Date()
      }
    });
  } catch (error) {
    console.error('Error deleting comment by admin:', error);
    res.status(500).json({ message: 'Error deleting comment' });
  }
});

// Admin: Get broadcast analytics
router.get('/admin/analytics', auth, async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.role || req.user.role.name !== 'Admin') {
      return res.status(403).json({ message: 'Access denied. Admin privileges required' });
    }

    // Get broadcast statistics
    const totalBroadcasts = await Broadcast.countDocuments({ isActive: true });
    const totalComments = await BroadcastComment.countDocuments();
    
    // Get broadcasts with most comments
    const broadcastsWithCommentCount = await BroadcastComment.aggregate([
      {
        $group: {
          _id: '$broadcast',
          commentCount: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: 'broadcasts',
          localField: '_id',
          foreignField: '_id',
          as: 'broadcast'
        }
      },
      {
        $unwind: '$broadcast'
      },
      {
        $project: {
          broadcastId: '$_id',
          title: '$broadcast.title',
          priority: '$broadcast.priority',
          commentCount: 1,
          createdAt: '$broadcast.createdAt'
        }
      },
      { $sort: { commentCount: -1 } },
      { $limit: 5 }
    ]);

    res.json({
      totalBroadcasts,
      totalComments,
      averageCommentsPerBroadcast: totalBroadcasts > 0 ? (totalComments / totalBroadcasts).toFixed(2) : 0,
      mostCommentedBroadcasts: broadcastsWithCommentCount
    });
  } catch (error) {
    console.error('Error fetching broadcast analytics:', error);
    res.status(500).json({ message: 'Error fetching analytics' });
  }
});

module.exports = router;
