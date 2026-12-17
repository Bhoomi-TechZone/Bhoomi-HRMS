const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const Leave = require('../models/Leave');
const Holiday = require('../models/Holiday');
const xlsx = require('xlsx');
const PDFDocument = require('pdfkit');
const { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, AlignmentType } = require('docx');
const CompanySettings = require('../models/CompanySettings');
const dashboardCache = require('../utils/dashboardCache');
const User = require('../models/User');
const Role = require('../models/Role');
const { sendNotification } = require('../utils/socketNotifier');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const {
  uploadToR2,
  deleteFromR2,
  getBufferFromR2,
  extractKeyFromUrl,
  resolveDocumentMimeType,
} = require('../utils/cloudflareStorage');

const isR2Configured = () => Boolean(
  process.env.CLOUDFLARE_R2_ENDPOINT &&
  process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
  process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY &&
  process.env.CLOUDFLARE_R2_BUCKET_NAME
);

// Configure multer memory storage for Cloudflare R2 leave attachments
const storage = multer.memoryStorage();

async function storeLeaveAttachment(file) {
  if (!file) return null;
  const resolvedMime = resolveDocumentMimeType(file.mimetype, file.originalname);
  if (isR2Configured()) {
    const uploaded = await uploadToR2(file.buffer, 'leave-attachments', file.originalname, resolvedMime);
    return {
      attachmentFileName: file.originalname,
      attachmentFilePath: uploaded.url,
      r2Key: uploaded.key,
    };
  }
  const uploadPath = path.join(__dirname, '../uploads/leave-attachments');
  if (!fs.existsSync(uploadPath)) {
    fs.mkdirSync(uploadPath, { recursive: true });
  }
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
  const localFilePath = path.join(uploadPath, `${uniqueSuffix}-${file.originalname}`);
  fs.writeFileSync(localFilePath, file.buffer);
  return {
    attachmentFileName: file.originalname,
    attachmentFilePath: localFilePath,
    r2Key: null,
  };
}

async function deleteLeaveAttachment(leave) {
  if (!leave) return;
  let r2Key = leave.r2Key || '';
  if (!r2Key && leave.attachmentFilePath && /^https?:\/\//i.test(String(leave.attachmentFilePath))) {
    r2Key = extractKeyFromUrl(leave.attachmentFilePath) || '';
  }
  const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME;
  if (r2Key && bucketName && r2Key.startsWith(`${bucketName}/`)) {
    r2Key = r2Key.slice(bucketName.length + 1);
  }
  if (r2Key && isR2Configured()) {
    await deleteFromR2(r2Key);
  } else if (leave.attachmentFilePath && fs.existsSync(leave.attachmentFilePath)) {
    try {
      fs.unlinkSync(leave.attachmentFilePath);
    } catch (e) {
      // Ignore unlink errors for legacy paths
    }
  }
}

const upload = multer({ 
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
  fileFilter: (req, file, cb) => {
    const allowedExtensions = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    
    const allowedMimeTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/x-zip-compressed',
      'application/zip',
      'application/octet-stream',
      'image/jpeg',
      'image/jpg',
      'image/pjpeg',
      'image/png',
      'image/x-png',
      'image/webp'
    ];

    if (allowedExtensions.includes(ext) || allowedMimeTypes.includes((file.mimetype || '').toLowerCase())) {
      return cb(null, true);
    }
    cb(new Error('Invalid file format. Supported formats are: PDF, DOC, DOCX, JPG, JPEG, PNG, and WEBP.'));
  }
});

// Middleware to safely handle multer uploads with clean error responses
const handleUploadAttachment = (req, res, next) => {
  upload.single('attachment')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: 'Attachment file size exceeds the 2MB limit. Please upload a file smaller than 2MB.' });
        }
        return res.status(400).json({ message: `Upload error: ${err.message}` });
      }
      return res.status(400).json({ message: err.message || 'Error uploading attachment' });
    }
    next();
  });
};

// Get My Leave Balance
router.get('/balance', auth, async (req, res) => {
  try {
    // 1. Get Company Settings (for Quota)
    let settings = await CompanySettings.findOne();
    const monthlyQuota = settings?.monthlyLeaveQuota || 2; // Default to 2 if not set

    // 2. Calculate Used Leaves for Current Month
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    const usedLeaves = await Leave.countDocuments({
      employee: req.user._id,
      status: 'approved',
      $or: [
        { startDate: { $gte: startOfMonth, $lte: endOfMonth } },
        { endDate: { $gte: startOfMonth, $lte: endOfMonth } }
        // This logic is simple; for more complex spanning leaves, we might need better calculation
        // but for "2 leaves a month" usually implies count of requests or days. 
        // Let's assume day count if possible, or request count. 
        // The prompt says "max 2 leave", could mean 2 requests or 2 days. 
        // Typically "2 leaves" means 2 days. 
      ]
    });

    // Better logic: Calculate actual days taken
    // Fetch all approved leaves that overlap with this month
    const approvedLeaves = await Leave.find({
      employee: req.user._id,
      status: 'approved',
      $or: [
        { startDate: { $lte: endOfMonth }, endDate: { $gte: startOfMonth } }
      ]
    });

    let totalDaysTaken = 0;
    approvedLeaves.forEach(leave => {
      let start = new Date(leave.startDate);
      let end = new Date(leave.endDate);

      // Clamp to current month
      if (start < startOfMonth) start = startOfMonth;
      if (end > endOfMonth) end = endOfMonth;

      // Calculate days (inclusive)
      const diffTime = Math.abs(end - start);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
      totalDaysTaken += diffDays;
    });


    res.json({
      monthlyQuota: monthlyQuota,
      used: totalDaysTaken,
      remaining: Math.max(0, monthlyQuota - totalDaysTaken)
    });

  } catch (error) {
    console.error('Error fetching leave balance:', error);
    res.status(500).json({ message: 'Error fetching leave balance' });
  }
});

// Helper to identify HR or Admin roles
function isHrOrAdminUser(user) {
  const roleName = (user?.role?.name || user?.role || '').toString().toLowerCase().trim();
  const designation = (user?.designation || '').toString().toLowerCase().trim();
  return (
    roleName === 'admin' ||
    roleName === 'super admin' ||
    roleName === 'director' ||
    roleName === 'hr' ||
    roleName === 'hr manager' ||
    roleName === 'hr admin' ||
    roleName === 'hrmanager' ||
    roleName === 'hradmin' ||
    roleName.includes('hr manager') ||
    roleName.includes('hr admin') ||
    designation === 'admin' ||
    designation === 'hr' ||
    designation === 'hr manager' ||
    designation === 'hr admin'
  );
}

// Helper to identify Sales Head or Sales Manager roles
function isSalesHeadOrManagerUser(user) {
  const roleName = (user?.role?.name || user?.role || '').toString().toLowerCase().trim();
  const designation = (user?.designation || '').toString().toLowerCase().trim();
  return (
    roleName === 'sales head' ||
    roleName === 'saleshead' ||
    roleName === 'head of sales' ||
    roleName.includes('sales head') ||
    roleName === 'sales manager' ||
    roleName === 'salesmanager' ||
    roleName.includes('sales manager') ||
    roleName === 'manager of sales' ||
    designation.includes('sales head') ||
    designation.includes('sales manager')
  );
}

// Helper to check if an employee belongs to Sales or Email Marketing department / team
function isSalesOrEmailMarketingEmployee(user) {
  if (!user) return false;
  const dept = (user.department || '').toString().toLowerCase().trim();
  const desig = (user.designation || '').toString().toLowerCase().trim();
  const roleName = (user.role?.name || user.role || '').toString().toLowerCase().trim();

  return (
    dept.includes('sales') ||
    dept.includes('email marketing') ||
    dept.includes('marketing') ||
    dept.includes('business development') ||
    dept.includes('bde') ||
    desig.includes('sales') ||
    desig.includes('email marketing') ||
    desig.includes('marketing') ||
    desig.includes('bde') ||
    roleName.includes('sales') ||
    roleName.includes('email marketing') ||
    roleName.includes('marketing') ||
    roleName.includes('bde') ||
    roleName.includes('business development')
  );
}

// Helper to build scoped leave query based on user role
async function getScopedLeaveQuery(userId, requestedEmployeeId = null) {
  const user = await User.findById(userId).populate('role');
  if (!user) return { query: { _id: null }, user: null, isHrOrAdmin: false, isSalesHeadOrManager: false };

  const isHrOrAdmin = isHrOrAdminUser(user);
  const isSalesHeadOrManager = isSalesHeadOrManagerUser(user);

  let query = {};

  if (isHrOrAdmin) {
    // Hr, Hr Manager, Hr Admin, and Admin can see all leaves across the organisation
    if (requestedEmployeeId) {
      query.employee = requestedEmployeeId;
    }
  } else if (isSalesHeadOrManager) {
    // Sales Head and Sales Manager can see leaves of their team (Sales & Email Marketing departments) + own leaves
    const smRoles = await Role.find({
      name: { $regex: /sales|email\s*marketing|marketing|business\s*development|bde/i }
    }).select('_id');
    const smRoleIds = smRoles.map(r => r._id);

    const teamUsers = await User.find({
      $or: [
        { department: { $regex: /sales|email\s*marketing|marketing|business\s*development|bde/i } },
        { designation: { $regex: /sales|email\s*marketing|marketing|bde/i } },
        { role: { $in: smRoleIds } }
      ]
    }).select('_id');

    const teamUserIds = teamUsers.map(u => String(u._id));
    if (!teamUserIds.includes(String(user._id))) {
      teamUserIds.push(String(user._id));
    }

    if (requestedEmployeeId && teamUserIds.includes(String(requestedEmployeeId))) {
      query.employee = requestedEmployeeId;
    } else {
      query.employee = { $in: teamUserIds };
    }
  } else {
    // Regular employees with permissions can ONLY view their own leaves
    query.employee = user._id;
  }

  return { query, user, isHrOrAdmin, isSalesHeadOrManager };
}

// Get all leaves (Optimized with Caching)
router.get('/', auth, async (req, res) => {
  try {
    const { query } = await getScopedLeaveQuery(req.user._id || req.user.userId, req.query.employeeId);

    // Check if pagination is requested
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;
    const employeeId = req.query.employeeId;

    const selectFields = '-timeline'; // Exclude timeline array from list view

    if (!usePagination) {
      // OPTIMIZED: Use cache for legacy mode (15 second cache per user)
      const cacheKey = `leaves:all:v2:${employeeId || req.user._id}`;
      const cached = dashboardCache.get(cacheKey);
      
      if (cached) {
        console.log(`[Leaves API] Returned ${cached.length} leaves from CACHE`);
        return res.json(cached);
      }

      console.log('[Leaves API] Using LEGACY mode (no pagination) - loading ALL records');
      const startTime = Date.now();
      const leaves = await Leave.find(query)
        .select(selectFields)
        .populate('employee', 'firstName lastName employeeId department designation profileImage')
        .populate('approvedBy', 'firstName lastName profileImage')
        .sort({ createdAt: -1 })
        .lean();

      // OPTIMIZED: Cache for 15 seconds
      dashboardCache.set(cacheKey, leaves, 15 * 1000);

      console.log(`[Leaves API] Returned ${leaves.length} leaves in ${Date.now() - startTime}ms (legacy array format, CACHED)`);
      return res.json(leaves);
    }

    // Pagination mode
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    console.log(`[Leaves API] Using PAGINATION mode - Page ${page}, Limit ${limit}, Skip ${skip}`);

    const countStart = Date.now();
    const total = await Leave.countDocuments(query);
    console.log(`[Leaves API] Total leaves: ${total} (counted in ${Date.now() - countStart}ms)`);

    const fetchStart = Date.now();
    const leaves = await Leave.find(query)
      .select(selectFields)
      .populate('employee', 'firstName lastName employeeId department designation profileImage')
      .populate('approvedBy', 'firstName lastName profileImage')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    
    console.log(`[Leaves API] Fetched ${leaves.length} leaves in ${Date.now() - fetchStart}ms`);
    
    res.json({
      leaves,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: skip + leaves.length < total
      }
    });
  } catch (error) {
    console.error('[Leaves API] Error fetching leaves:', error);
    res.status(500).json({ message: 'Error fetching leaves' });
  }
});

// Get single leave with full details (including timeline and attachment metadata)
router.get('/:id/details', auth, async (req, res) => {
  try {
    console.log(`[Leaves API] Fetching full details for leave: ${req.params.id}`);
    
    const leave = await Leave.findById(req.params.id)
      .populate('employee', 'firstName lastName employeeId department designation email phone profileImage')
      .populate('approvedBy', 'firstName lastName email profileImage')
      .populate('timeline.by', 'firstName lastName profileImage');

    if (!leave) {
      return res.status(404).json({ message: 'Leave not found' });
    }

    // Check access permissions
    const { query } = await getScopedLeaveQuery(req.user._id || req.user.userId);
    const hasAccess = await Leave.exists({ _id: req.params.id, ...query });
    
    if (!hasAccess) {
      return res.status(403).json({ message: 'Access denied: You do not have permission to view this leave' });
    }

    console.log(`[Leaves API] Returned full details for leave ${req.params.id} with ${leave.timeline?.length || 0} timeline entries`);
    res.json(leave);
  } catch (error) {
    console.error('[Leaves API] Error fetching leave details:', error);
    res.status(500).json({ message: 'Error fetching leave details' });
  }
});

// Get all holidays
router.get('/holidays', auth, async (req, res) => {
  try {
    const holidays = await Holiday.find().sort({ date: 1 });
    res.json(holidays);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching holidays' });
  }
});

// Create holiday (admin only)
router.post('/holidays', auth, checkPermission('leaves', 'create'), async (req, res) => {
  try {
    const holiday = await Holiday.create(req.body);
    res.status(201).json(holiday);
  } catch (error) {
    res.status(500).json({ message: 'Error creating holiday' });
  }
});

// Update holiday (admin only)
router.put('/holidays/:id', auth, checkPermission('leaves', 'update'), async (req, res) => {
  try {
    const holiday = await Holiday.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );

    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    res.json(holiday);
  } catch (error) {
    res.status(500).json({ message: 'Error updating holiday' });
  }
});

// Delete holiday (admin only)
router.delete('/holidays/:id', auth, checkPermission('leaves', 'delete'), async (req, res) => {
  try {
    const holiday = await Holiday.findByIdAndDelete(req.params.id);

    if (!holiday) {
      return res.status(404).json({ message: 'Holiday not found' });
    }

    res.json({ message: 'Holiday deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting holiday' });
  }
});

// Format a Date into YYYY-MM-DD in the caller's timezone for accurate date-range filtering
const toDateKeyInTimezone = (dateVal, timeZone = 'Asia/Kolkata') => {
  if (!dateVal) return '';
  const dt = new Date(dateVal);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dt);
  } catch (_) {
    return dt.toISOString().slice(0, 10);
  }
};

// Shared scoped & filtered query builder for Excel, PDF, and Word exports
const getFilteredLeavesForExport = async (req) => {
  const { query } = await getScopedLeaveQuery(req.user._id || req.user.userId, req.query.employeeId);
  const statusParam = String(req.query.status || '').trim().toLowerCase();
  if (['pending', 'approved', 'rejected'].includes(statusParam)) {
    query.status = statusParam;
  }

  let leaves = await Leave.find(query)
    .populate('employee', 'firstName lastName employeeId email')
    .populate('approvedBy', 'firstName lastName')
    .sort({ createdAt: -1 })
    .lean();

  const tz = req.headers['x-timezone'] || 'Asia/Kolkata';
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();

  if (startDate || endDate) {
    leaves = leaves.filter((leave) => {
      const leaveStartKey = toDateKeyInTimezone(leave.startDate || leave.createdAt, tz);
      const leaveEndKey = toDateKeyInTimezone(leave.endDate || leave.startDate || leave.createdAt, tz);
      if (!leaveStartKey && !leaveEndKey) return false;
      const effectiveStart = leaveStartKey || leaveEndKey;
      const effectiveEnd = leaveEndKey || leaveStartKey;
      if (startDate && effectiveEnd < startDate) return false;
      if (endDate && effectiveStart > endDate) return false;
      return true;
    });
  }

  const search = String(req.query.search || '').trim().toLowerCase();
  if (search) {
    leaves = leaves.filter((l) => {
      const emp = typeof l.employee === 'object' && l.employee !== null ? l.employee : {};
      const empDirectName = typeof l.employee === 'string' ? l.employee.toLowerCase() : '';
      const empFirstName = (emp.firstName || '').toLowerCase();
      const empLastName = (emp.lastName || '').toLowerCase();
      const empFullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim().toLowerCase();
      const empId = (emp.employeeId || emp.empId || '').toLowerCase();
      const empEmail = (emp.email || '').toLowerCase();
      const leaveCat = (l.leaveCategory || '').toLowerCase();
      const leaveTyp = (l.leaveType || '').toLowerCase();
      const duration = (l.durationType || '').toLowerCase();
      const reason = (l.reason || '').toLowerCase();
      const desc = (l.description || '').toLowerCase();
      const status = (l.status || '').toLowerCase();

      return (
        empFullName.includes(search) ||
        empDirectName.includes(search) ||
        empFirstName.includes(search) ||
        empLastName.includes(search) ||
        empId.includes(search) ||
        empEmail.includes(search) ||
        leaveCat.includes(search) ||
        leaveTyp.includes(search) ||
        duration.includes(search) ||
        reason.includes(search) ||
        desc.includes(search) ||
        status.includes(search)
      );
    });
  }

  return { leaves, statusParam, startDate, endDate, search };
};

// Export Leaves to Excel
router.get('/export/excel', auth, async (req, res) => {
  try {
    const { leaves } = await getFilteredLeavesForExport(req);

    const data = leaves.map(leave => ({
      'Employee ID': leave.employee?.employeeId || 'N/A',
      'Employee Name': leave.employee ? `${leave.employee.firstName} ${leave.employee.lastName}` : 'N/A',
      'Category': leave.leaveCategory || 'N/A',
      'Leave Type': leave.leaveType,
      'Duration': leave.durationType || 'Full Day',
      'Start Date': new Date(leave.startDate).toLocaleDateString('en-IN'),
      'End Date': new Date(leave.endDate).toLocaleDateString('en-IN'),
      'Reason': leave.reason,
      'Status': leave.status,
      'Applied On': leave.createdAt ? new Date(leave.createdAt).toLocaleString('en-US', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) + ' IST' : 'N/A',
      'Approved By': leave.approvedBy ? `${leave.approvedBy.firstName} ${leave.approvedBy.lastName}` : 'N/A',
      'Admin Response': leave.adminResponse || 'N/A'
    }));

    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.json_to_sheet(
      data.length > 0 ? data : [{ Message: 'No leave records match the selected filters' }]
    );
    xlsx.utils.book_append_sheet(wb, ws, 'Leaves');

    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', 'attachment; filename="leaves.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
  } catch (error) {
    console.error('Error exporting leaves:', error);
    res.status(500).json({ message: 'Error exporting leaves' });
  }
});

// Export Leaves to PDF
router.get('/export/pdf', auth, async (req, res) => {
  try {
    const { leaves, statusParam, startDate, endDate, search } = await getFilteredLeavesForExport(req);

    const doc = new PDFDocument({ margin: 50 });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="leaves.pdf"');

    doc.pipe(res);

    doc.fontSize(20).text('Leave Records', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Generated on: ${new Date().toLocaleDateString('en-IN')}`, { align: 'center' });

    const filterParts = [];
    if (statusParam) filterParts.push(`Status: ${statusParam.toUpperCase()}`);
    if (startDate && endDate) filterParts.push(`Period: ${startDate} to ${endDate}`);
    else if (startDate) filterParts.push(`From: ${startDate}`);
    else if (endDate) filterParts.push(`Until: ${endDate}`);
    if (search) filterParts.push(`Search: "${search}"`);
    filterParts.push(`Total Records: ${leaves.length}`);
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#555').text(filterParts.join('  |  '), { align: 'center' });
    doc.fillColor('#000').moveDown(1.5);

    if (leaves.length === 0) {
      doc.fontSize(11).fillColor('#666').text('No leave records match the selected filters.', { align: 'center' });
    } else {
      leaves.forEach((leave, index) => {
        if (index > 0) doc.moveDown();

        doc.fontSize(12).fillColor('#333').text(`Leave #${index + 1}`, { underline: true });
        doc.moveDown(0.5);

        doc.fontSize(10).fillColor('#000');
        doc.text(`Employee: ${leave.employee ? `${leave.employee.firstName} ${leave.employee.lastName} (${leave.employee.employeeId || 'N/A'})` : 'N/A'}`);
        doc.text(`Category / Type: ${leave.leaveCategory || 'N/A'} - ${leave.leaveType} (${leave.durationType || 'Full Day'})`);
        doc.text(`Period: ${new Date(leave.startDate).toLocaleDateString('en-IN')} - ${new Date(leave.endDate).toLocaleDateString('en-IN')}`);
        doc.text(`Reason: ${leave.reason}`);
        doc.text(`Status: ${leave.status.toUpperCase()}`);
        if (leave.approvedBy) {
          doc.text(`Approved By: ${leave.approvedBy.firstName} ${leave.approvedBy.lastName}`);
        }
        if (leave.adminResponse) {
          doc.text(`Admin Response: ${leave.adminResponse}`);
        }
        doc.text(`Applied On: ${leave.createdAt ? new Date(leave.createdAt).toLocaleString('en-US', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }) + ' IST' : 'N/A'}`);

        if (index < leaves.length - 1) {
          doc.moveDown().strokeColor('#ccc').lineWidth(0.5).moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        }
      });
    }

    doc.end();
  } catch (error) {
    console.error('Error exporting leaves to PDF:', error);
    res.status(500).json({ message: 'Error exporting leaves' });
  }
});

// Export Leaves to Word
router.get('/export/word', auth, async (req, res) => {
  try {
    const { leaves } = await getFilteredLeavesForExport(req);

    const tableRows = [
      new TableRow({
        children: [
          new TableCell({ children: [new Paragraph({ text: 'Employee', bold: true })] }),
          new TableCell({ children: [new Paragraph({ text: 'Leave Type', bold: true })] }),
          new TableCell({ children: [new Paragraph({ text: 'Start Date', bold: true })] }),
          new TableCell({ children: [new Paragraph({ text: 'End Date', bold: true })] }),
          new TableCell({ children: [new Paragraph({ text: 'Status', bold: true })] }),
          new TableCell({ children: [new Paragraph({ text: 'Reason', bold: true })] })
        ]
      })
    ];

    leaves.forEach(leave => {
      tableRows.push(
        new TableRow({
          children: [
            new TableCell({
              children: [new Paragraph({
                text: leave.employee ? `${leave.employee.firstName} ${leave.employee.lastName}` : 'N/A'
              })]
            }),
            new TableCell({ children: [new Paragraph({ text: leave.leaveType })] }),
            new TableCell({ children: [new Paragraph({ text: new Date(leave.startDate).toLocaleDateString() })] }),
            new TableCell({ children: [new Paragraph({ text: new Date(leave.endDate).toLocaleDateString() })] }),
            new TableCell({ children: [new Paragraph({ text: leave.status.toUpperCase() })] }),
            new TableCell({ children: [new Paragraph({ text: leave.reason || 'N/A' })] })
          ]
        })
      );
    });

    const doc = new Document({
      sections: [{
        properties: {},
        children: [
          new Paragraph({
            text: 'Leave Records',
            heading: 'Heading1',
            alignment: AlignmentType.CENTER
          }),
          new Paragraph({
            text: `Generated on: ${new Date().toLocaleDateString()}`,
            alignment: AlignmentType.CENTER
          }),
          new Paragraph({ text: '' }),
          new Table({
            rows: tableRows,
            width: {
              size: 100,
              type: WidthType.PERCENTAGE
            }
          })
        ]
      }]
    });

    const buffer = await Packer.toBuffer(doc);

    res.setHeader('Content-Disposition', 'attachment; filename="leaves.docx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.send(buffer);
  } catch (error) {
    console.error('Error exporting leaves to Word:', error);
    res.status(500).json({ message: 'Error exporting leaves' });
  }
});


// Create leave request
router.post('/', auth, checkPermission('leaves', 'create'), handleUploadAttachment, async (req, res) => {
  try {
    const { startDate, endDate } = req.body;

    // 1. Validation: Dates
    if (!startDate || !endDate) {
      return res.status(400).json({ message: 'Start date and end date are required' });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (start > end) {
      return res.status(400).json({ message: 'End date cannot be before start date' });
    }

    const leaveData = {
      ...req.body,
      employee: req.user._id
    };

    // Add file information if uploaded (Cloudflare R2)
    if (req.file) {
      const storedAttachment = await storeLeaveAttachment(req.file);
      if (storedAttachment) {
        leaveData.attachmentFileName = storedAttachment.attachmentFileName;
        leaveData.attachmentFilePath = storedAttachment.attachmentFilePath;
        leaveData.r2Key = storedAttachment.r2Key;
      }
    }

    const leave = await Leave.create(leaveData);

    await leave.populate('employee', 'firstName lastName employeeId department designation profileImage');

    // Notify appropriate roles based on applicant's department
    try {
      const applicant = await User.findById(req.user._id).populate('role');
      const isSalesApplicant = isSalesOrEmailMarketingEmployee(applicant);

      // Base roles: Admin, HR, HR Manager, HR Admin, Director
      const baseRoles = await Role.find({
        name: { $regex: /^(admin|super admin|director|hr|hr manager|hr admin)$/i }
      }).select('_id');
      const baseRoleIds = baseRoles.map(r => r._id);

      let notifyUserQuery = {};
      if (isSalesApplicant) {
        // Sales employee applied:
        // - Sales Head & Sales Manager MUST receive the notification
        // - Team Leader MUST NOT receive the notification
        const shmRoles = await Role.find({
          name: { $regex: /sales\s*head|head\s*of\s*sales|sales\s*manager|manager\s*of\s*sales|email\s*marketing\s*manager|marketing\s*manager|email\s*marketing\s*head/i }
        }).select('_id');
        const shmRoleIds = shmRoles.map(r => r._id);

        notifyUserQuery = {
          isActive: true,
          $or: [
            { role: { $in: [...baseRoleIds, ...shmRoleIds] } },
            { designation: { $regex: /sales\s*head|head\s*of\s*sales|sales\s*manager|email\s*marketing\s*manager|marketing\s*manager|email\s*marketing\s*head/i } }
          ]
        };
      } else {
        // Non-sales applicant: base roles + managers / team leaders
        const otherRoles = await Role.find({
          name: { $in: ['Manager', 'Team Leader'] }
        }).select('_id');
        const otherRoleIds = otherRoles.map(r => r._id);

        notifyUserQuery = {
          isActive: true,
          role: { $in: [...baseRoleIds, ...otherRoleIds] }
        };
      }

      const authorizedUsers = await User.find(notifyUserQuery).populate('role', 'name').select('_id role designation');
      const io = req.app.get('socketio');
      const applicantName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || 'Employee';

      Promise.all(
        authorizedUsers
          .filter(u => {
            if (String(u._id) === String(req.user._id)) return false;
            // Ensure Team Leader strictly does NOT receive notification if sales/marketing applicant
            if (isSalesApplicant) {
              const rName = (u.role?.name || '').toLowerCase().trim();
              const desig = (u.designation || '').toLowerCase().trim();
              if (rName === 'team leader' || rName.includes('team leader') || desig === 'team leader' || desig.includes('team leader')) {
                return false;
              }
            }
            return true;
          })
          .map(u =>
            sendNotification(
              io,
              u._id,
              'Leave Applied',
              `${applicantName} applied for ${req.body.leaveType || 'a'} leave.`,
              'Leave',
              '/leaves'
            )
          )
      ).catch(err => console.error('Error sending leave notifications:', err));
    } catch (notifyErr) {
      console.error('Error setting up leave application notifications:', notifyErr);
    }

    // OPTIMIZED: Invalidate cache on create
    dashboardCache.invalidatePattern('leaves:*');

    res.status(201).json(leave);
  } catch (error) {
    console.error('Error creating leave:', error);
    res.status(500).json({ message: 'Error creating leave request' });
  }
});

// Update leave (approve/reject or employee editing own leave)
router.put('/:id', auth, handleUploadAttachment, async (req, res) => {
  try {
    const { status, rejectionReason, adminResponse, leaveType, leaveCategory, durationType, startDate, endDate, reason, description } = req.body;

    const user = await User.findById(req.user._id || req.user.userId).populate('role');
    const isHrOrAdmin = isHrOrAdminUser(user);
    const roleName = (user?.role?.name || '').toLowerCase().trim();

    const existingLeave = await Leave.findById(req.params.id)
      .populate({
        path: 'employee',
        select: 'role firstName lastName email department designation',
        populate: { path: 'role', select: 'name' }
      });

    if (!existingLeave) {
      return res.status(404).json({ message: 'Leave not found' });
    }

    const currentUserId = String(req.user?._id || req.user?.userId || '');
    const leaveEmployeeId = String(existingLeave.employee?._id || existingLeave.employee || '');
    const isOwnLeave = currentUserId && leaveEmployeeId && currentUserId === leaveEmployeeId;

    // CASE 1: Employee is editing their own leave request
    if ((isOwnLeave || isHrOrAdmin) && !status) {
      if (existingLeave.status === 'approved' && !isHrOrAdmin) {
        return res.status(400).json({ message: 'Approved leaves cannot be edited' });
      }

      const updateData = {};
      if (leaveCategory) updateData.leaveCategory = leaveCategory;
      if (leaveType) updateData.leaveType = leaveType;
      if (durationType) updateData.durationType = durationType;
      if (startDate) updateData.startDate = startDate;
      if (endDate) updateData.endDate = endDate;
      if (reason) updateData.reason = reason;
      if (description !== undefined) updateData.description = description;

      if (req.file) {
        const storedAttachment = await storeLeaveAttachment(req.file);
        if (storedAttachment) {
          updateData.attachmentFileName = storedAttachment.attachmentFileName;
          updateData.attachmentFilePath = storedAttachment.attachmentFilePath;
          updateData.r2Key = storedAttachment.r2Key;
        }
        await deleteLeaveAttachment(existingLeave).catch((err) =>
          console.warn('[Leaves API] Failed deleting previous leave attachment:', err.message)
        );
      } else if (req.body.removeAttachment === 'true' || req.body.removeAttachment === true) {
        updateData.attachmentFileName = '';
        updateData.attachmentFilePath = '';
        updateData.r2Key = null;
        await deleteLeaveAttachment(existingLeave).catch((err) =>
          console.warn('[Leaves API] Failed deleting removed leave attachment:', err.message)
        );
      }

      // If re-editing a rejected leave, reset status to pending
      if (existingLeave.status === 'rejected') {
        updateData.status = 'pending';
        updateData.rejectionReason = '';
      }

      const leave = await Leave.findByIdAndUpdate(req.params.id, updateData, { new: true, runValidators: true })
        .populate('employee', 'firstName lastName employeeId department designation profileImage')
        .populate('approvedBy', 'firstName lastName profileImage');

      // OPTIMIZED: Invalidate cache on update
      dashboardCache.invalidatePattern('leaves:*');

      return res.json(leave);
    }

    // If attempting to edit someone else's leave details without changing status
    if (!status && !isOwnLeave && !isHrOrAdmin) {
      return res.status(403).json({ message: 'Access denied: You can only edit your own leave requests' });
    }

    // CASE 2: Changing status of a leave (approve/reject)
    if (status) {
      // ONLY HR, HR Manager, HR Admin, and Admin can approve or reject leaves
      if (!isHrOrAdmin) {
        return res.status(403).json({
          message: 'Access denied: Only HR, HR Manager, HR Admin, and Admin can approve or reject leaves'
        });
      }

      // Non-Admin users cannot approve/reject their own leave
      if (roleName !== 'admin' && roleName !== 'super admin' && roleName !== 'director' && isOwnLeave) {
        return res.status(403).json({ message: 'Access denied: You cannot change status of your own leave' });
      }

      const updateQuery = { $set: {} };
      const timelineEvents = [];

      updateQuery.$set.status = status;
      updateQuery.$set.approvedBy = req.user._id;
      updateQuery.$set.approvedAt = new Date();

      if (status !== existingLeave.status) {
        timelineEvents.push({
          type: 'status_change',
          message: `Leave status changed to ${status}`,
          by: req.user._id
        });
      }

      if (status === 'rejected' && rejectionReason) {
        updateQuery.$set.rejectionReason = rejectionReason;
        if (status !== existingLeave.status) {
          timelineEvents.push({
            type: 'message',
            message: `Rejection Reason: ${rejectionReason}`,
            by: req.user._id
          });
        }
      }

      if (adminResponse) {
        updateQuery.$set.adminResponse = adminResponse;
        if (!existingLeave.adminResponse || existingLeave.adminResponse !== adminResponse) {
          timelineEvents.push({
            type: 'message',
            message: adminResponse,
            by: req.user._id
          });
        }
      }

      if (timelineEvents.length > 0) {
        updateQuery.$push = { timeline: { $each: timelineEvents } };
      }

      const leave = await Leave.findByIdAndUpdate(
        req.params.id,
        updateQuery,
        { new: true, runValidators: true }
      )
        .populate('employee', 'firstName lastName employeeId department designation profileImage')
        .populate('approvedBy', 'firstName lastName profileImage')
        .populate('timeline.by', 'firstName lastName profileImage');

      if (!leave) {
        return res.status(404).json({ message: 'Leave not found' });
      }

      // Notifications for Leave Status Update
      try {
        const io = req.app.get('socketio');

        // Notify the employee
        if (String(leave.employee?._id) !== String(req.user._id)) {
          sendNotification(
            io,
            leave.employee._id,
            'Leave Status Updated',
            `Your leave request was ${status} by ${req.user.firstName}.`,
            'Leave',
            '/leaves?id=' + leave._id
          );
        }

        // Notify Admins and HR
        const hrRoles = await Role.find({ name: { $regex: /^(admin|super admin|director|hr|hr manager|hr admin)$/i } }).select('_id');
        if (hrRoles && hrRoles.length > 0) {
          const hrRoleIds = hrRoles.map(r => r._id);
          const adminsAndHr = await User.find({ role: { $in: hrRoleIds }, isActive: true }).select('_id');
          adminsAndHr.forEach(adminHr => {
            if (String(adminHr._id) !== String(req.user._id) && String(adminHr._id) !== String(leave.employee?._id)) {
              sendNotification(
                io,
                adminHr._id,
                'Leave Status Updated',
                `${req.user.firstName} ${status} leave for ${leave.employee?.firstName || 'employee'}.`,
                'Leave',
                '/leaves?id=' + leave._id
              );
            }
          });
        }
      } catch (notifyErr) {
        console.error('Error sending leave update notifications:', notifyErr);
      }

      // OPTIMIZED: Invalidate cache on status change
      dashboardCache.invalidatePattern('leaves:*');

      return res.json(leave);
    }

    return res.status(400).json({ message: 'Invalid update request' });
  } catch (error) {
    console.error('Error updating leave:', error);
    res.status(500).json({ message: 'Error updating leave' });
  }
});

// Delete leave
router.delete('/:id', auth, checkPermission('leaves', 'delete'), async (req, res) => {
  try {
    const leave = await Leave.findById(req.params.id);

    if (!leave) {
      return res.status(404).json({ message: 'Leave not found' });
    }

    const isRoleAdmin = req.user?.role?.name === 'Admin';
    const isOwner = String(leave.employee) === String(req.user?._id || req.user?.userId);

    if (!isRoleAdmin && !isOwner) {
      return res.status(403).json({ message: 'Access denied: You can only delete your own leaves' });
    }

    if (leave.status !== 'pending') {
      return res.status(400).json({ message: `Cannot delete a leave that is already ${leave.status}` });
    }

    await deleteLeaveAttachment(leave).catch((err) =>
      console.warn('[Leaves API] Failed deleting leave attachment on delete:', err.message)
    );
    await Leave.findByIdAndDelete(req.params.id);
    dashboardCache.invalidatePattern('leaves:*');
    res.json({ message: 'Leave deleted successfully' });
  } catch (error) {
    console.error('Error deleting leave:', error);
    res.status(500).json({ message: 'Error deleting leave' });
  }
});

// Download leave attachment (Cloudflare R2 first, legacy local fallback)
router.get('/:id/attachment', auth, async (req, res) => {
  try {
    const leave = await Leave.findById(req.params.id);
    
    if (!leave) {
      return res.status(404).json({ message: 'Leave not found' });
    }

    if (!leave.attachmentFilePath && !leave.r2Key) {
      return res.status(404).json({ message: 'No attachment found for this leave' });
    }

    const filename = leave.attachmentFileName || path.basename(String(leave.attachmentFilePath || 'attachment').split('?')[0]);
    const mimeType = resolveDocumentMimeType('', filename);

    let r2Key = leave.r2Key || '';
    if (!r2Key && leave.attachmentFilePath && /^https?:\/\//i.test(String(leave.attachmentFilePath))) {
      r2Key = extractKeyFromUrl(leave.attachmentFilePath) || '';
    }
    const bucketName = process.env.CLOUDFLARE_R2_BUCKET_NAME;
    if (r2Key && bucketName && r2Key.startsWith(`${bucketName}/`)) {
      r2Key = r2Key.slice(bucketName.length + 1);
    }

    if (r2Key && isR2Configured()) {
      try {
        const buffer = await getBufferFromR2(r2Key);
        const safeName = String(filename || 'attachment').replace(/[\r\n"]/g, '_');
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`);
        res.setHeader('Content-Length', buffer.length);
        return res.send(buffer);
      } catch (r2Err) {
        console.warn('[Leaves API] R2 attachment read failed, trying local fallback:', r2Err.message);
      }
    }

    let downloadPath = leave.attachmentFilePath;

    // Check if stored path exists on local disk (legacy fallback)
    if (!downloadPath || !fs.existsSync(downloadPath)) {
      const baseName = path.basename(String(leave.attachmentFilePath || ''));
      const localPath = path.join(__dirname, '../uploads/leave-attachments', baseName);
      if (baseName && fs.existsSync(localPath)) {
        downloadPath = localPath;
      } else if (leave.attachmentFileName) {
        const localPathAlt = path.join(__dirname, '../uploads/leave-attachments', leave.attachmentFileName);
        if (fs.existsSync(localPathAlt)) {
          downloadPath = localPathAlt;
        } else {
          return res.status(404).json({ message: 'Attachment file not found' });
        }
      } else {
        return res.status(404).json({ message: 'Attachment file not found' });
      }
    }

    res.setHeader('Content-Type', mimeType);
    res.sendFile(downloadPath);
  } catch (error) {
    console.error('Error downloading attachment:', error);
    res.status(500).json({ message: 'Error downloading attachment' });
  }
});

// Add a reply message to leave timeline
router.post('/:id/reply', auth, async (req, res) => {
  try {
    const { message } = req.body;
    if (!message) return res.status(400).json({ message: 'Message is required' });

    const leave = await Leave.findById(req.params.id).populate('employee', 'firstName lastName employeeId role profileImage');
    if (!leave) return res.status(404).json({ message: 'Leave not found' });

    const currentUserId = String(req.user?._id || req.user?.userId || '');
    const leaveEmployeeId = String(leave.employee?._id || '');
    const isOwnLeave = currentUserId === leaveEmployeeId;
    const canRespond = ['Admin', 'HR', 'Manager', 'HR Manager'].includes(req.user?.role?.name) || req.user?.role?.permissions?.some(p => p.module === 'leaves' && p.actions.includes('update'));

    if (!isOwnLeave && !canRespond) {
      return res.status(403).json({ message: 'Access denied: You cannot reply to this leave' });
    }

    const reply = {
      type: 'message',
      message,
      by: req.user._id,
      createdAt: new Date()
    };

    await Leave.updateOne({ _id: leave._id }, { $push: { timeline: reply } });

    // Re-fetch the leave to get the updated timeline and populate
    const updatedLeave = await Leave.findById(leave._id)
      .populate('employee', 'firstName lastName employeeId role profileImage')
      .populate('timeline.by', 'firstName lastName profileImage');

    // Notifications
    try {
      const io = req.app.get('socketio');
      const senderName = `${req.user.firstName} ${req.user.lastName || ''}`.trim();
      const leaveEmpName = leave.employee ? `${leave.employee.firstName} ${leave.employee.lastName || ''}`.trim() : 'Employee';
      
      if (isOwnLeave) {
        // Employee replied -> notify Admins, HRs, and Managers
        const roles = await Role.find({ name: { $in: ['Admin', 'HR', 'HR Manager', 'Director', 'Manager'] } }).select('_id');
        if (roles && roles.length > 0) {
          const roleIds = roles.map(r => r._id);
          const adminsAndHr = await User.find({ role: { $in: roleIds }, isActive: true }).select('_id');
          adminsAndHr.forEach(adminHr => {
            if (String(adminHr._id) !== currentUserId) {
              sendNotification(io, adminHr._id, 'New Leave Reply', `${senderName} replied to their leave request.`, 'Leave', '/leaves?id=' + leave._id + '&action=chat');
            }
          });
        }
      } else {
        // Admin/HR replied -> notify Employee
        if (String(leave.employee._id) !== currentUserId) {
          sendNotification(io, leave.employee._id, 'New Leave Reply', `${senderName} replied to your leave request.`, 'Leave', '/leaves?id=' + leave._id + '&action=chat');
        }
        // Also notify other HR/Admin team members
        const roles = await Role.find({ name: { $in: ['Admin', 'HR', 'HR Manager', 'Director', 'Manager'] } }).select('_id');
        if (roles && roles.length > 0) {
          const roleIds = roles.map(r => r._id);
          const adminsAndHr = await User.find({ role: { $in: roleIds }, isActive: true }).select('_id');
          adminsAndHr.forEach(adminHr => {
            if (String(adminHr._id) !== currentUserId && String(adminHr._id) !== String(leave.employee?._id)) {
              sendNotification(io, adminHr._id, 'New Leave Reply', `${senderName} replied on ${leaveEmpName}'s leave request.`, 'Leave', '/leaves?id=' + leave._id + '&action=chat');
            }
          });
        }
      }
    } catch (notifErr) {
      console.error('Notification error on reply:', notifErr);
    }

    res.json(updatedLeave);
  } catch (error) {
    console.error('Error adding reply:', error);
    res.status(500).json({ message: 'Server error adding reply' });
  }
});

module.exports = router;
