const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const Document = require('../models/Document');
const ClientDocument = require('../models/ClientDocument');
const User = require('../models/User');
const dashboardCache = require('../utils/dashboardCache');
const { createR2Multer, uploadR2Middleware, deleteFromR2, extractKeyFromUrl, resolveDocumentR2Key, streamStoredDocument, getDocumentPreviewPayload } = require('../utils/cloudflareStorage');

const MAX_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024; // 5MB max limit

// Configure multer for R2 upload
const upload = createR2Multer('documents', {
  limits: { fileSize: MAX_DOCUMENT_FILE_SIZE }, // 5MB limit
  allowedExtensions: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.zip', '.jpg', '.jpeg', '.png', '.webp'],
  allowedMimeTypes: [
    'application/pdf',
    'application/x-pdf',
    'application/acrobat',
    'applications/vnd.pdf',
    'text/pdf',
    'text/x-pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/x-zip-compressed',
    'application/zip',
    'application/octet-stream',
    'image/jpeg',
    'image/jpg',
    'image/pjpeg',
    'image/png',
    'image/x-png',
    'image/webp'
  ]
});

const handleDocumentUpload = (req, res, next) => {
  upload.single('document')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: 'File size exceeds the 5MB maximum limit. Please upload a file of 5MB or less.' });
      }
      return res.status(400).json({ message: err.message || 'Invalid document file' });
    }
    next();
  });
};

// Auto-sync helper to ensure User profile documents are reflected in Document collection
const syncUserDocuments = async (userId) => {
  try {
    const docFieldMap = {
      aadharCard: { title: 'Aadhar Card', category: 'Aadhar Card' },
      panCard: { title: 'PAN Card', category: 'PAN Card' },
      markSheet10: { title: '10th Marksheet', category: 'Marksheet' },
      markSheet12: { title: '12th Marksheet', category: 'Marksheet' },
      graduation: { title: 'Graduation Certificate', category: 'Degree Certificate' },
      otherDocs: { title: 'Other Document', category: 'Other' },
    };

    const emp = await User.findById(userId);
    if (!emp) return;

    for (const [field, meta] of Object.entries(docFieldMap)) {
      const filePath = emp[field];
      if (!filePath) continue;

      const isRemoteUrl = /^https?:\/\//i.test(filePath);
      const normalizedPath = isRemoteUrl ? filePath : filePath.replace(/\\/g, '/');
      const r2Key = isRemoteUrl ? extractKeyFromUrl(filePath) : null;
      const absPath = isRemoteUrl
        ? null
        : (path.isAbsolute(filePath)
          ? filePath
          : path.resolve(__dirname, '..', filePath));

      const ext = path.extname(filePath.split('?')[0]).toLowerCase();
      const mimeMap = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp'
      };
      let filesize = 0;
      if (absPath) {
        try { filesize = fs.statSync(absPath).size; } catch (_) { }
      }

      await Document.findOneAndUpdate(
        {
          $or: [
            { uploadedBy: emp._id, filepath: normalizedPath },
            { user: emp._id, filepath: normalizedPath },
            { user: emp._id, title: meta.title },
            { uploadedBy: emp._id, title: meta.title }
          ]
        },
        {
          $setOnInsert: {
            title: meta.title,
            category: meta.category,
            filename: path.basename(normalizedPath.split('?')[0]),
            filepath: normalizedPath,
            r2Key,
            filesize,
            mimetype: mimeMap[ext] || 'application/octet-stream',
            uploadedBy: emp._id,
            user: emp._id,
            status: 'approved'
          }
        },
        { upsert: true, new: true }
      );
    }
  } catch (err) {
    console.error('Error auto-syncing user documents:', err);
  }
};

// GET /api/documents/grouped — Fast paginated employee document groups + KPI stats + sparklines (never loads all 500+ docs at once)
router.get('/grouped', auth, checkPermission('documents', 'read'), async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 8));
    const statusParam = String(req.query.status || 'all').trim().toLowerCase();
    const employeeIdParam = String(req.query.employeeId || 'all').trim();
    const searchParam = String(req.query.search || '').trim();

    const cacheKey = `documents:grouped:${page}:${limit}:${statusParam}:${employeeIdParam}:${searchParam.toLowerCase()}`;
    const payload = await dashboardCache.getOrFetch(cacheKey, async () => {
      const now = new Date();
      const monthBuckets = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        monthBuckets.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
      }
      const sixMonthsStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);

      const matchFilter = {};
      if (statusParam !== 'all' && ['pending', 'approved', 'rejected'].includes(statusParam)) {
        matchFilter.status = statusParam;
      }
      if (employeeIdParam !== 'all' && mongoose.isValidObjectId(employeeIdParam)) {
        const empObjId = new mongoose.Types.ObjectId(employeeIdParam);
        matchFilter.$or = [{ user: empObjId }, { uploadedBy: empObjId }];
      }
      if (searchParam) {
        const escaped = searchParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, 'i');
        const searchOr = [
          { title: regex },
          { description: regex },
          { category: regex },
        ];
        if (matchFilter.$or) {
          matchFilter.$and = [{ $or: matchFilter.$or }, { $or: searchOr }];
          delete matchFilter.$or;
        } else {
          matchFilter.$or = searchOr;
        }
      }

      const [statusSummary, monthlyTrends, groupedAgg, clientTotal] = await Promise.all([
        Document.aggregate([
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Document.aggregate([
          { $match: { createdAt: { $gte: sixMonthsStart } } },
          {
            $group: {
              _id: {
                year: { $year: '$createdAt' },
                month: { $month: '$createdAt' },
                status: '$status',
              },
              count: { $sum: 1 },
            },
          },
        ]),
        Document.aggregate([
          ...(Object.keys(matchFilter).length > 0 ? [{ $match: matchFilter }] : []),
          { $sort: { createdAt: -1 } },
          {
            $group: {
              _id: { $ifNull: ['$user', '$uploadedBy'] },
              totalCount: { $sum: 1 },
              pendingCount: {
                $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] },
              },
              firstTitle: { $first: '$title' },
              firstDescription: { $first: '$description' },
              firstUploadedBy: { $first: '$uploadedBy' },
              categories: { $addToSet: '$category' },
              latestCreatedAt: { $max: '$createdAt' },
            },
          },
          { $sort: { latestCreatedAt: -1 } },
          {
            $facet: {
              metadata: [{ $count: 'totalGroups' }],
              items: [{ $skip: (page - 1) * limit }, { $limit: limit }],
            },
          },
        ]),
        ClientDocument.countDocuments(),
      ]);

      const statsMap = { pending: 0, approved: 0, rejected: 0 };
      let total = 0;
      statusSummary.forEach((s) => {
        total += s.count;
        if (s._id && statsMap[s._id] !== undefined) statsMap[s._id] = s.count;
      });

      const sparklines = {
        total: monthBuckets.map(({ year, month }) =>
          monthlyTrends
            .filter((m) => m._id.year === year && m._id.month === month)
            .reduce((acc, m) => acc + m.count, 0)
        ),
        pending: monthBuckets.map(({ year, month }) =>
          monthlyTrends.find((m) => m._id.year === year && m._id.month === month && m._id.status === 'pending')?.count || 0
        ),
        approved: monthBuckets.map(({ year, month }) =>
          monthlyTrends.find((m) => m._id.year === year && m._id.month === month && m._id.status === 'approved')?.count || 0
        ),
        rejected: monthBuckets.map(({ year, month }) =>
          monthlyTrends.find((m) => m._id.year === year && m._id.month === month && m._id.status === 'rejected')?.count || 0
        ),
      };

      const facetResult = groupedAgg[0] || { metadata: [], items: [] };
      const totalGroups = facetResult.metadata[0]?.totalGroups || 0;
      const rawItems = facetResult.items || [];

      const userIdsToFetch = new Set();
      rawItems.forEach((item) => {
        if (item._id && mongoose.isValidObjectId(String(item._id))) userIdsToFetch.add(String(item._id));
        if (item.firstUploadedBy && mongoose.isValidObjectId(String(item.firstUploadedBy))) {
          userIdsToFetch.add(String(item.firstUploadedBy));
        }
      });

      const usersList = userIdsToFetch.size > 0
        ? await User.find({ _id: { $in: Array.from(userIdsToFetch) } })
          .select('firstName lastName email employeeId')
          .lean()
        : [];
      const userMap = new Map(usersList.map((u) => [String(u._id), u]));

      const groups = rawItems.map((item) => {
        const empIdStr = item._id ? String(item._id) : 'unknown';
        const emp = userMap.get(empIdStr) || null;
        const uploader = item.firstUploadedBy ? userMap.get(String(item.firstUploadedBy)) : null;
        const uploaderName = uploader
          ? (`${uploader.firstName || ''} ${uploader.lastName || ''}`.trim() || uploader.email)
          : 'System';

        return {
          employeeId: empIdStr,
          employee: emp,
          totalCount: item.totalCount || 0,
          pendingCount: item.pendingCount || 0,
          firstTitle: item.firstTitle || 'Untitled document',
          firstDescription: item.firstDescription || 'No description provided',
          categories: (item.categories || []).filter(Boolean),
          uploaderName,
          latestCreatedAt: item.latestCreatedAt,
        };
      });

      return {
        groups,
        pagination: {
          totalGroups,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(totalGroups / limit)),
        },
        stats: {
          total,
          pending: statsMap.pending,
          approved: statsMap.approved,
          rejected: statsMap.rejected,
          clientTotal,
        },
        sparklines,
      };
    }, 30 * 1000);

    return res.json(payload);
  } catch (error) {
    console.error('[Documents API] Error fetching grouped summary:', error);
    return res.status(500).json({ message: 'Error fetching grouped documents' });
  }
});

// GET /api/documents/employee/:employeeId — On-demand fetch for a single employee's documents
router.get('/employee/:employeeId', auth, checkPermission('documents', 'read'), async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!mongoose.isValidObjectId(employeeId)) {
      return res.status(400).json({ message: 'Invalid employee ID' });
    }
    const empObjId = new mongoose.Types.ObjectId(employeeId);
    const filters = { $or: [{ user: empObjId }, { uploadedBy: empObjId }] };

    if (req.query.status && ['pending', 'approved', 'rejected'].includes(String(req.query.status).toLowerCase())) {
      filters.status = String(req.query.status).toLowerCase();
    }

    const docs = await Document.find(filters)
      .select('title description category subCategory filename mimetype filesize status rejectionReason uploadedBy user createdAt')
      .populate('uploadedBy', 'firstName lastName email')
      .populate('user', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ documents: docs });
  } catch (error) {
    console.error('[Documents API] Error fetching employee documents:', error);
    return res.status(500).json({ message: 'Error fetching employee documents' });
  }
});

// Get all documents (Optimized with pagination - Backward Compatible)
router.get('/', auth, checkPermission('documents', 'read'), async (req, res) => {
  try {
    // Check if pagination is requested
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;

    // LOG: Debug pagination detection
    console.log('[Documents API] Query params:', {
      page: req.query.page,
      limit: req.query.limit,
      usePagination,
      allParams: req.query
    });

    // Parse filters
    const filters = {};
    if (req.query.category) filters.category = req.query.category;
    if (req.query.status) filters.status = req.query.status;
    if (req.query.userId) filters.user = req.query.userId;
    if (req.query.search) {
      filters.$or = [
        { title: { $regex: req.query.search, $options: 'i' } },
        { filename: { $regex: req.query.search, $options: 'i' } },
        { category: { $regex: req.query.search, $options: 'i' } }
      ];
    }

    if (!usePagination) {
      console.log('[Documents API] Using LEGACY mode (no pagination) - loading ALL records');
      // Legacy support: Return array directly
      const documents = await Document.find(filters)
        .populate('uploadedBy', 'firstName lastName email')
        .populate('user', 'firstName lastName email')
        .populate('approvedBy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .lean();

      console.log(`[Documents API] Returned ${documents.length} documents (legacy array format)`);
      return res.json(documents);
    }

    // Pagination mode
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    console.log(`[Documents API] Using PAGINATION mode - Page ${page}, Limit ${limit}, Skip ${skip}`);

    const startTime = Date.now();
    const total = await Document.countDocuments(filters);
    console.log(`[Documents API] Total documents: ${total} (counted in ${Date.now() - startTime}ms)`);

    const fetchStart = Date.now();
    const documents = await Document.find(filters)
      .populate('uploadedBy', 'firstName lastName email')
      .populate('user', 'firstName lastName email')
      .populate('approvedBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    console.log(`[Documents API] Fetched ${documents.length} documents in ${Date.now() - fetchStart}ms`);

    res.json({
      documents,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: skip + documents.length < total
      }
    });
  } catch (error) {
    console.error('[Documents API] Error fetching documents:', error);
    res.status(500).json({ message: 'Error fetching documents' });
  }
});

// Get my documents (for employees) - Optimized with pagination - Backward Compatible
router.get('/my-documents', auth, checkPermission(['my-documents', 'documents'], 'read'), async (req, res) => {
  try {
    // Auto-sync profile docs if any are registered on the user record
    await syncUserDocuments(req.user._id);

    // Check if pagination is requested
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;

    console.log('[My-Documents API] Query params:', {
      page: req.query.page,
      limit: req.query.limit,
      usePagination
    });

    // Parse filters
    const filters = { $or: [{ uploadedBy: req.user._id }, { user: req.user._id }] };
    if (req.query.category) filters.category = req.query.category;
    if (req.query.status) filters.status = req.query.status;

    if (!usePagination) {
      console.log('[My-Documents API] Using LEGACY mode (no pagination)');
      // Legacy support: Return array directly
      const documents = await Document.find(filters)
        .populate('uploadedBy', 'firstName lastName email')
        .populate('user', 'firstName lastName email')
        .populate('approvedBy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .lean();

      console.log(`[My-Documents API] Returned ${documents.length} documents (legacy array)`);
      return res.json(documents);
    }

    // Pagination mode
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    console.log(`[My-Documents API] Using PAGINATION - Page ${page}, Limit ${limit}`);

    const total = await Document.countDocuments(filters);
    console.log(`[My-Documents API] Total: ${total}`);

    const documents = await Document.find(filters)
      .populate('uploadedBy', 'firstName lastName email')
      .populate('user', 'firstName lastName email')
      .populate('approvedBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    console.log(`[My-Documents API] Fetched ${documents.length} documents`);

    res.json({
      documents,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: skip + documents.length < total
      }
    });
  } catch (error) {
    console.error('[My-Documents API] Error:', error);
    res.status(500).json({ message: 'Error fetching documents' });
  }
});

// Upload document
router.post('/', auth, checkPermission(['my-documents', 'documents'], ['create', 'read']), handleDocumentUpload, uploadR2Middleware('documents'), async (req, res) => {
  try {
    if (!req.r2File) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const document = await Document.create({
      title: req.body.title || req.r2File.originalName,
      description: req.body.description || '',
      category: req.body.category || 'Other',
      subCategory: req.body.subCategory || '',
      filename: req.r2File.originalName,
      filepath: req.r2File.url, // Store R2 URL
      r2Key: req.r2File.key, // Store R2 key for deletion
      filesize: req.r2File.size,
      mimetype: req.r2File.mimeType,
      uploadedBy: req.user._id,
      user: req.user._id,
      status: 'pending'
    });

    await document.populate('uploadedBy', 'firstName lastName email');
    await document.populate('user', 'firstName lastName email');
    dashboardCache.invalidatePattern('documents:*');
    res.status(201).json(document);
  } catch (error) {
    // Delete from R2 if database save fails
    if (req.r2File && req.r2File.key) {
      try {
        await deleteFromR2(req.r2File.key);
      } catch (delErr) {
        console.error('Failed to cleanup R2 file:', delErr);
      }
    }
    console.error('Upload error:', error);
    res.status(500).json({ message: 'Error uploading document', error: error.message });
  }
});

// Update document status (approve/reject)
router.put('/:id/status', auth, checkPermission('documents', 'update'), async (req, res) => {
  try {
    const { status, rejectionReason } = req.body;

    const updateData = {
      status,
      approvedBy: req.user._id,
      approvedAt: new Date()
    };

    if (status === 'rejected' && rejectionReason) {
      updateData.rejectionReason = rejectionReason;
    }

    const document = await Document.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    )
      .populate('uploadedBy', 'firstName lastName email')
      .populate('approvedBy', 'firstName lastName');

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }
    dashboardCache.invalidatePattern('documents:*');
    res.json(document);
  } catch (error) {
    res.status(500).json({ message: 'Error updating document status' });
  }
});

// Sync employee documents — creates Document records for existing employee file uploads
router.post('/sync-employee-docs', auth, checkPermission('documents', 'read'), async (req, res) => {
  try {
    const docFieldMap = {
      aadharCard: { title: 'Aadhar Card', category: 'Aadhar Card' },
      panCard: { title: 'PAN Card', category: 'PAN Card' },
      markSheet10: { title: '10th Marksheet', category: 'Marksheet' },
      markSheet12: { title: '12th Marksheet', category: 'Marksheet' },
      graduation: { title: 'Graduation Certificate', category: 'Degree Certificate' },
      otherDocs: { title: 'Other Document', category: 'Other' },
    };

    // Step 1: Normalize ALL existing filepaths — backslash → forward slash
    await Document.updateMany(
      { filepath: /\\/ },
      [{ $set: { filepath: { $replaceAll: { input: '$filepath', find: '\\', replacement: '/' } } } }]
    );

    // Step 2: Deduplicate by (uploadedBy + normalized filepath)
    const dupByPath = await Document.aggregate([
      { $sort: { createdAt: 1 } },
      { $group: { _id: { uploadedBy: '$uploadedBy', filepath: '$filepath' }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }
    ]);
    for (const d of dupByPath) {
      await Document.deleteMany({ _id: { $in: d.ids.slice(1) } });
    }

    // Step 3: Also deduplicate by (uploadedBy + title) — catches same doc saved with different path variants
    const dupByTitle = await Document.aggregate([
      { $sort: { createdAt: 1 } },
      { $group: { _id: { uploadedBy: '$uploadedBy', title: '$title' }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } }
    ]);
    for (const d of dupByTitle) {
      await Document.deleteMany({ _id: { $in: d.ids.slice(1) } });
    }

    const employees = await User.find(
      { $or: Object.keys(docFieldMap).map(f => ({ [f]: { $nin: ['', null] } })) },
      ['_id', ...Object.keys(docFieldMap)].join(' ')
    );

    let created = 0;
    for (const emp of employees) {
      for (const [field, meta] of Object.entries(docFieldMap)) {
        const filePath = emp[field];
        if (!filePath) continue;

        // Normalize path separators so Windows backslashes don't cause mismatches
        const normalizedPath = filePath.replace(/\\/g, '/');

        // Resolve absolute path for file size
        const absPath = path.isAbsolute(filePath)
          ? filePath
          : path.resolve(__dirname, '..', filePath);

        const ext = path.extname(filePath).toLowerCase();
        const mimeMap = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
        let filesize = 0;
        try { filesize = fs.statSync(absPath).size; } catch (_) { }

        // Atomic upsert keyed on (uploadedBy, filepath) — safe against concurrent calls
        const result = await Document.findOneAndUpdate(
          { uploadedBy: emp._id, filepath: normalizedPath },
          {
            $setOnInsert: {
              title: meta.title,
              category: meta.category,
              filename: path.basename(normalizedPath),
              filepath: normalizedPath,
              filesize,
              mimetype: mimeMap[ext] || 'application/octet-stream',
              uploadedBy: emp._id,
              status: 'pending',
            }
          },
          { upsert: true, new: false }
        );
        if (!result) created++;
      }
    }

    dashboardCache.invalidatePattern('documents:*');
    res.json({ message: `Sync complete. ${created} document(s) added.`, created });
  } catch (error) {
    console.error('Sync error:', error);
    res.status(500).json({ message: 'Error syncing employee documents' });
  }
});

// Helper to safely resolve document file paths across various formats and upload directories
const resolveDocumentPath = (filePath) => {
  if (!filePath) return null;

  // 1. Direct path check (if absolute and exists)
  if (path.isAbsolute(filePath) && fs.existsSync(filePath)) {
    return filePath;
  }

  // 2. Normalize slashes
  const cleanPath = filePath.replace(/\\/g, '/');

  // 3. Direct check with clean path if absolute
  if (path.isAbsolute(cleanPath) && fs.existsSync(cleanPath)) {
    return cleanPath;
  }

  // 4. Check relative to backend root directory (__dirname/..)
  const candidate1 = path.resolve(__dirname, '..', cleanPath);
  if (fs.existsSync(candidate1)) return candidate1;

  // 5. Try stripping leading slashes
  const candidate2 = path.resolve(__dirname, '..', cleanPath.replace(/^\/+/, ''));
  if (fs.existsSync(candidate2)) return candidate2;

  // 6. Try basename in uploads/documents
  const baseName = path.basename(cleanPath);
  const candidate3 = path.resolve(__dirname, '..', 'uploads', 'documents', baseName);
  if (fs.existsSync(candidate3)) return candidate3;

  // 7. Try basename in uploads/employees
  const candidate4 = path.resolve(__dirname, '..', 'uploads', 'employees', baseName);
  if (fs.existsSync(candidate4)) return candidate4;

  // 8. Try basename in uploads
  const candidate5 = path.resolve(__dirname, '..', 'uploads', baseName);
  if (fs.existsSync(candidate5)) return candidate5;

  return null;
};

// Fast presigned R2 preview URL (zero server buffering when stored in R2)
router.get('/:id/preview-url', auth, async (req, res) => {
  try {
    const document = await Document.findById(req.params.id)
      .select('filename filepath r2Key mimetype uploadedBy user')
      .lean();

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const isAdmin = req.user.role && (req.user.role.name === 'Admin' || req.user.role === 'Admin');
    const isOwner = (document.uploadedBy && document.uploadedBy.toString() === req.user._id.toString()) ||
      (document.user && document.user.toString() === req.user._id.toString());
    const hasPermission = req.user.role?.permissions?.some(
      p => (p.module === 'documents' || p.module === 'my-documents') && p.actions.includes('read')
    );

    if (!isAdmin && !isOwner && !hasPermission) {
      return res.status(403).json({ message: 'You do not have permission to view this document' });
    }

    const payload = await getDocumentPreviewPayload(document, { expiresIn: 900 });
    return res.json(payload);
  } catch (error) {
    console.error('Preview URL error:', error);
    return res.status(500).json({ message: 'Error resolving preview URL' });
  }
});

// Preview document (inline, for browser rendering — PDF/image)
router.get('/:id/preview', auth, async (req, res) => {
  try {
    const document = await Document.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Permission check
    const isAdmin = req.user.role && (req.user.role.name === 'Admin' || req.user.role === 'Admin');
    const isOwner = (document.uploadedBy && document.uploadedBy.toString() === req.user._id.toString()) ||
      (document.user && document.user.toString() === req.user._id.toString());
    const hasPermission = req.user.role?.permissions?.some(
      p => (p.module === 'documents' || p.module === 'my-documents') && p.actions.includes('read')
    );

    if (!isAdmin && !isOwner && !hasPermission) {
      return res.status(403).json({ message: 'You do not have permission to view this document' });
    }

    return await streamStoredDocument(res, document, {
      disposition: 'inline',
      resolveLocalPath: resolveDocumentPath
    });
  } catch (error) {
    console.error('Preview error:', error);
    res.status(500).json({ message: 'Error previewing document' });
  }
});

// Download document
router.get('/:id/download', auth, async (req, res) => {
  try {
    const document = await Document.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Permission check
    const isAdmin = req.user.role && (req.user.role.name === 'Admin' || req.user.role === 'Admin');
    const isOwner = (document.uploadedBy && document.uploadedBy.toString() === req.user._id.toString()) ||
      (document.user && document.user.toString() === req.user._id.toString());
    const hasDocumentsPermission = req.user.role?.permissions?.some(
      p => (p.module === 'documents' || p.module === 'my-documents') && p.actions.includes('read')
    );

    if (!isAdmin && !isOwner && !hasDocumentsPermission) {
      return res.status(403).json({ message: 'You do not have permission to download this document' });
    }

    return await streamStoredDocument(res, document, {
      disposition: 'attachment',
      resolveLocalPath: resolveDocumentPath
    });
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).json({ message: 'Error downloading document' });
  }
});

// Update own document (for employees) - with optional file re-upload/replacement
router.put('/my-documents/:id', auth, checkPermission(['my-documents', 'documents'], ['update', 'create', 'read']), handleDocumentUpload, uploadR2Middleware('documents'), async (req, res) => {
  try {
    const document = await Document.findById(req.params.id);

    if (!document) {
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(404).json({ message: 'Document not found' });
    }

    // Verify ownership or Admin
    const isAdmin = req.user.role && (req.user.role.name === 'Admin' || req.user.role === 'Admin');
    const isOwner = (document.uploadedBy && document.uploadedBy.toString() === req.user._id.toString()) ||
      (document.user && document.user.toString() === req.user._id.toString());
    if (!isAdmin && !isOwner) {
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(403).json({ message: 'Not authorized to edit this document' });
    }

    // Only allow editing if document is pending or rejected
    if (document.status === 'approved' && !isAdmin) {
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(400).json({ message: 'Cannot edit approved documents' });
    }

    const { title, description, category, subCategory } = req.body;

    document.title = title || document.title;
    document.description = description !== undefined ? description : document.description;
    document.category = category || document.category;
    if (subCategory !== undefined) document.subCategory = subCategory;

    // If new file was uploaded, replace the old file and reset status to pending
    if (req.r2File) {
      // Delete old file from R2 or filesystem
      const oldR2Key = resolveDocumentR2Key(document);
      if (oldR2Key) {
        try {
          await deleteFromR2(oldR2Key);
        } catch (e) {
          console.warn('Could not remove old document from R2:', e.message);
        }
      } else {
        const oldFilePath = resolveDocumentPath(document.filepath);
        if (oldFilePath && fs.existsSync(oldFilePath)) {
          try {
            fs.unlinkSync(oldFilePath);
          } catch (e) {
            console.warn('Could not remove old document file:', e.message);
          }
        }
      }

      document.filename = req.r2File.originalName;
      document.filepath = req.r2File.url;
      document.r2Key = req.r2File.key;
      document.filesize = req.r2File.size;
      document.mimetype = req.r2File.mimeType;

      // Reset status to pending for review and clear any previous rejection note
      document.status = 'pending';
      document.rejectionReason = '';
      document.approvedBy = undefined;
      document.approvedAt = undefined;
    }

    await document.save();
    await document.populate('uploadedBy', 'firstName lastName email');
    await document.populate('user', 'firstName lastName email');
    dashboardCache.invalidatePattern('documents:*');
    res.json(document);
  } catch (error) {
    if (req.r2File && req.r2File.key) {
      try {
        await deleteFromR2(req.r2File.key);
      } catch (delErr) {
        console.error('Failed to cleanup R2 file:', delErr);
      }
    }
    console.error('Update error:', error);
    res.status(500).json({ message: 'Error updating document', error: error.message });
  }
});

// Delete own document (for employees) - MUST come before /:id routes
router.delete('/my-documents/:id', auth, checkPermission(['my-documents', 'documents'], ['delete', 'create', 'read']), async (req, res) => {
  try {
    const document = await Document.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Verify ownership
    const isOwner = (document.uploadedBy && document.uploadedBy.toString() === req.user._id.toString()) ||
      (document.user && document.user.toString() === req.user._id.toString());
    if (!isOwner) {
      return res.status(403).json({ message: 'Not authorized to delete this document' });
    }

    // Only allow deleting if document is pending or rejected
    if (document.status === 'approved') {
      return res.status(400).json({ message: 'Cannot delete approved documents' });
    }

    // Delete file from Cloudflare R2 or filesystem
    const r2KeyToDelete = resolveDocumentR2Key(document);
    if (r2KeyToDelete) {
      try {
        await deleteFromR2(r2KeyToDelete);
      } catch (e) {
        console.warn('Could not remove file from R2:', e.message);
      }
    } else {
      const absFilePath = resolveDocumentPath(document.filepath);
      if (absFilePath && fs.existsSync(absFilePath)) {
        try {
          fs.unlinkSync(absFilePath);
        } catch (e) {
          console.warn('Could not remove file on delete:', e.message);
        }
      }
    }

    // Delete document from database
    await Document.findByIdAndDelete(req.params.id);
    dashboardCache.invalidatePattern('documents:*');
    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error);
    res.status(500).json({ message: 'Error deleting document' });
  }
});

// Delete document (for HR/Admin)
router.delete('/:id', auth, checkPermission('documents', 'delete'), async (req, res) => {
  try {
    const document = await Document.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Delete file from Cloudflare R2 or filesystem
    const r2KeyToDelete = resolveDocumentR2Key(document);
    if (r2KeyToDelete) {
      try {
        await deleteFromR2(r2KeyToDelete);
      } catch (e) {
        console.warn('Could not remove file from R2:', e.message);
      }
    } else {
      const absFilePath = resolveDocumentPath(document.filepath);
      if (absFilePath && fs.existsSync(absFilePath)) {
        try {
          fs.unlinkSync(absFilePath);
        } catch (e) {
          console.warn('Could not remove file on delete:', e.message);
        }
      }
    }

    // Delete document from database
    await Document.findByIdAndDelete(req.params.id);
    dashboardCache.invalidatePattern('documents:*');
    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting document' });
  }
});

// Upload document for any employee (HR/Manager/Admin or documents:create)
router.post('/upload-for-employee', auth, handleDocumentUpload, uploadR2Middleware('documents'), async (req, res) => {
  try {
    // Check if user is HR, Manager, Admin, Director, or has documents:create permission
    const user = await User.findById(req.user._id).populate('role');
    if (!user) {
      if (req.r2File && req.r2File.key) {
        try { await deleteFromR2(req.r2File.key); } catch (delErr) { console.error('Failed to cleanup R2 file:', delErr); }
      }
      return res.status(401).json({ message: 'Authenticated user not found' });
    }
    const roleName = user?.role?.name || '';
    const hasDocCreatePerm = user?.role?.permissions?.some(
      p => p.module === 'documents' && Array.isArray(p.actions) && p.actions.includes('create')
    );
    const isAuthorized = ['Admin', 'Super Admin', 'Director', 'HR', 'Manager', 'HR Manager'].includes(roleName) || hasDocCreatePerm;

    if (!isAuthorized) {
      // Clean up uploaded file if not authorized
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(403).json({ message: 'Only HR, Manager, and Admin can upload documents for employees' });
    }

    if (!req.r2File) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const { employeeId, title, description, category, subCategory } = req.body;

    if (!employeeId) {
      // Clean up uploaded file
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(400).json({ message: 'Employee ID is required' });
    }

    // Verify the employee exists
    const employee = await User.findById(employeeId);
    if (!employee) {
      // Clean up uploaded file
      if (req.r2File && req.r2File.key) {
        try {
          await deleteFromR2(req.r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
      return res.status(404).json({ message: 'Employee not found' });
    }

    const allowedCategories = Document.schema.path('category').enumValues || [];
    const normalizedCategory = typeof category === 'string' && allowedCategories.includes(category.trim())
      ? category.trim()
      : 'Other';

    const document = await Document.create({
      title: (title && String(title).trim()) || req.r2File.originalName,
      description: description || `Uploaded by ${user.firstName || ''} ${user.lastName || ''} (${roleName || 'Admin'})`.trim(),
      category: normalizedCategory,
      subCategory: subCategory || '',
      filename: req.r2File.originalName,
      filepath: req.r2File.url,  // R2 URL
      r2Key: req.r2File.key,     // R2 key for deletion
      filesize: req.r2File.size,
      mimetype: req.r2File.mimeType,
      uploadedBy: req.user._id, // Admin / HR / Manager who performed the upload
      user: employeeId,         // The employee for whom the document was uploaded
      status: 'approved'        // Auto-approve since HR/Manager is uploading
    });

    await document.populate('uploadedBy', 'firstName lastName email');
    await document.populate('user', 'firstName lastName email');
    dashboardCache.invalidatePattern('documents:*');
    res.status(201).json(document);
  } catch (error) {
    // Delete from R2 if database save fails
    if (req.r2File && req.r2File.key) {
      try {
        await deleteFromR2(req.r2File.key);
      } catch (delErr) {
        console.error('Failed to cleanup R2 file:', delErr);
      }
    }
    console.error('Upload for employee error:', error);
    res.status(500).json({ message: 'Error uploading document', error: error.message });
  }
});

module.exports = router;
