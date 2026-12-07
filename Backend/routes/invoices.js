const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const Invoice = require('../models/Invoice');
const Project = require('../models/Project');
const { getModuleViewScope, getTeamUserIds } = require('../utils/roleAccess');
const { generateInvoicePdf } = require('../utils/invoicePdfGenerator');
const { deleteFromR2 } = require('../utils/cloudflareStorage');

async function buildInvoiceScopeQuery(req) {
  const roleName = ((req.user?.role && req.user.role.name) || req.user?.roleName || (typeof req.user?.role === 'string' ? req.user.role : '')).toLowerCase().trim();
  const isAdmin = roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || roleName === 'director';
  const viewScope = getModuleViewScope(req.user, 'accounts');

  if (isAdmin || viewScope === 'public') return {};
  if (viewScope === 'private') {
    const userFullName = `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim();
    const userRegex = userFullName ? new RegExp(userFullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    return {
      $or: [
        { createdBy: req.user._id },
        ...(userRegex ? [{ generatedBy: userRegex }] : [])
      ]
    };
  }
  if (viewScope === 'team') {
    const teamIds = await getTeamUserIds(req.user._id);
    return { createdBy: { $in: teamIds } };
  }
  return {};
}

// GET /api/invoices - Fetch invoices respecting accounts viewScope (public vs private vs team)
router.get('/', auth, async (req, res) => {
  try {
    const scopeQuery = await buildInvoiceScopeQuery(req);
    const selectFields = req.query.includeRaw === 'true' ? '' : '-rawForm';
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;

    if (!usePagination) {
      const invoices = await Invoice.find(scopeQuery)
        .select(selectFields)
        .populate('prefillProjectId', 'projectId name clientName clientEmail clientPhone clientAddress clientCity clientPostalCode clientState clientGstin clientPan totalAmount paidAmount description hsnSac gstType gstRate withGst')
        .populate('createdBy', 'firstName lastName employeeId email')
        .sort({ createdAt: -1 })
        .allowDiskUse(true)
        .lean();

      return res.json(invoices);
    }

    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all').trim();
    const isExportAll = String(req.query.limit || '').toLowerCase() === 'all';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = isExportAll ? 0 : Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));

    const clauses = [];
    if (Object.keys(scopeQuery).length > 0) clauses.push(scopeQuery);
    if (status && status.toLowerCase() !== 'all') {
      clauses.push({ status });
    }
    if (search) {
      const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escapedSearch, 'i');
      clauses.push({
        $or: [
          { clientName: rx },
          { projectName: rx },
          { itemDescription: rx },
          { invoiceNo: rx },
          { invoiceType: rx },
          { generatedBy: rx }
        ]
      });
    }
    const filteredQuery = clauses.length > 1 ? { $and: clauses } : (clauses[0] || {});

    let itemsQuery = Invoice.find(filteredQuery)
      .select(selectFields)
      .populate('prefillProjectId', 'projectId name clientName clientEmail clientPhone clientAddress clientCity clientPostalCode clientState clientGstin clientPan totalAmount paidAmount description hsnSac gstType gstRate withGst')
      .populate('createdBy', 'firstName lastName employeeId email')
      .sort({ createdAt: -1 })
      .allowDiskUse(true);

    if (!isExportAll) {
      itemsQuery = itemsQuery.skip((page - 1) * limit).limit(limit);
    }

    const [items, total, statsAgg] = await Promise.all([
      itemsQuery.lean(),
      Invoice.countDocuments(filteredQuery),
      Invoice.aggregate([
        { $match: scopeQuery },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            totalInvoiced: { $sum: { $ifNull: ['$totalAmount', 0] } },
            totalPaid: { $sum: { $ifNull: ['$paidAmount', 0] } },
            pending: { $sum: { $ifNull: ['$dueAmount', 0] } }
          }
        }
      ]).allowDiskUse(true)
    ]);

    const rawStats = statsAgg[0] || {};
    const stats = {
      total: rawStats.total || 0,
      totalInvoiced: rawStats.totalInvoiced || 0,
      totalPaid: rawStats.totalPaid || 0,
      pending: rawStats.pending || 0
    };

    res.json({
      items,
      total,
      page: isExportAll ? 1 : page,
      limit: isExportAll ? total : limit,
      totalPages: isExportAll ? 1 : Math.max(1, Math.ceil(total / limit)),
      stats
    });
  } catch (error) {
    console.error('Error fetching invoices:', error);
    res.status(500).json({ message: 'Error fetching invoices', error: error.message });
  }
});

// GET /api/invoices/next-number - Calculate next sequential invoice number
router.get('/next-number', auth, async (req, res) => {
  try {
    const category = req.query.category === 'proforma' ? 'proforma' : 'tax';
    const now = new Date();
    // Indian Financial Year: April 1 (month index 3) to March 31
    const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const fyStr = `${String(fy).slice(-2)}-${String(fy + 1).slice(-2)}`;
    const prefix = category === 'proforma' ? 'PI' : 'BT';

    // Find all invoices with this prefix and FY (including legacy INV/ for tax invoices)
    const existingInvoices = await Invoice.find({
      $or: [
        { invoiceNo: { $regex: `^${prefix}/${fyStr}/`, $options: 'i' } },
        ...(category === 'tax' ? [{ invoiceNo: { $regex: `^INV/${fyStr}/`, $options: 'i' } }] : [])
      ]
    }).select('invoiceNo').lean();

    let maxSeq = 0;
    existingInvoices.forEach(inv => {
      const match = (inv.invoiceNo || '').match(new RegExp(`^${prefix}/${fyStr}/(\\d+)`, 'i')) ||
                    (category === 'tax' ? (inv.invoiceNo || '').match(new RegExp(`^INV/${fyStr}/(\\d+)`, 'i')) : null);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxSeq) maxSeq = num;
      }
    });

    let nextNum;
    if (category === 'tax') {
      // For FY 26-27: sequence starts from 026. If maxSeq < 25, start from 26 (BT/26-27/026).
      // For future FYs (e.g. 27-28 on 1 April onwards): sequence starts from 001.
      if (fyStr === '26-27') {
        nextNum = maxSeq < 25 ? 26 : maxSeq + 1;
      } else {
        nextNum = maxSeq + 1;
      }
    } else {
      // Proforma invoice (PI) starts from 001 every financial year
      nextNum = maxSeq + 1;
    }

    const nextInvoiceNo = `${prefix}/${fyStr}/${String(nextNum).padStart(3, '0')}`;

    res.json({
      prefix,
      fyStr,
      nextSeq: nextNum,
      invoiceNo: nextInvoiceNo
    });
  } catch (error) {
    console.error('Error computing next invoice number:', error);
    res.status(500).json({ message: 'Error generating next invoice number' });
  }
});

// POST /api/invoices - Create or update an invoice
router.post('/', auth, async (req, res) => {
  try {
    const data = req.body;
    const resolvedContactName = (data.contactName || data.clientName || '').trim();
    const resolvedBusinessName = (data.businessName || '').trim();
    const resolvedClientName = resolvedContactName || resolvedBusinessName;

    const rawItems = Array.isArray(data.items) && data.items.length > 0
      ? data.items.filter(it => it && (String(it.itemDescription || '').trim() || String(it.rate || '').trim()))
      : [];
    const normalizedItems = rawItems.length > 0
      ? rawItems.map(it => ({
          itemDescription: String(it.itemDescription || '').trim(),
          itemDetails: String(it.itemDetails || it.description || ''),
          hsnSac: String(it.hsnSac || '9975'),
          qty: String(parseFloat(it.qty) || 1),
          rate: String(parseFloat(it.rate) || 0),
          discount: String(parseFloat(it.discount) || 0)
        }))
      : [{
          itemDescription: String(data.itemDescription || '').trim(),
          itemDetails: String(data.itemDetails || data.description || ''),
          hsnSac: String(data.hsnSac || '9975'),
          qty: String(parseFloat(data.qty) || 1),
          rate: String(parseFloat(data.rate) || 0),
          discount: String(parseFloat(data.discount) || 0)
        }];

    const primaryItemDesc = normalizedItems[0]?.itemDescription || String(data.itemDescription || '').trim();
    if (!data.invoiceNo || !resolvedClientName || !primaryItemDesc) {
      return res.status(400).json({ message: 'invoiceNo, contact/business name, and at least one item description are required' });
    }

    const cleanInvoiceNo = String(data.invoiceNo).trim().replace(/^INV-PRJPRJ/i, 'INV-PRJ');
    const isProf = data.invoiceCategory === 'proforma' || cleanInvoiceNo.startsWith('PI/');

    const lineTot = normalizedItems.reduce((sum, it) => {
      const r = parseFloat(it.rate) || 0;
      const q = parseFloat(it.qty) || 1;
      const d = parseFloat(it.discount) || 0;
      return sum + (r * q - d);
    }, 0);
    const rateVal = parseFloat(normalizedItems[0]?.rate) || 0;
    const qtyVal = parseFloat(normalizedItems[0]?.qty) || 1;
    const discVal = parseFloat(normalizedItems[0]?.discount) || 0;
    const gstRateVal = parseFloat(data.gstRate) || 0;
    const noGstVal = data.gstType === 'none' || gstRateVal === 0;
    const isIgstVal = data.gstType === 'igst';
    const isCgstSgstVal = data.gstType === 'cgst_sgst' || (!isIgstVal && !noGstVal);
    const cgstVal = (!noGstVal && isCgstSgstVal) ? Math.round(lineTot * (gstRateVal / 200)) : 0;
    const sgstVal = (!noGstVal && isCgstSgstVal) ? Math.round(lineTot * (gstRateVal / 200)) : 0;
    const igstVal = (!noGstVal && isIgstVal) ? Math.round(lineTot * (gstRateVal / 100)) : 0;
    const grandTot = lineTot + cgstVal + sgstVal + igstVal;
    const advVal = parseFloat(data.advanceAmount) || 0;

    const invoicePayload = {
      invoiceNo: cleanInvoiceNo,
      invoiceCategory: isProf ? 'proforma' : 'tax',
      invoiceType: isProf ? 'Proforma Invoice' : 'Tax Invoice',
      invoiceDate: data.invoiceDate || new Date().toISOString().split('T')[0],
      dueDate: data.dueDate || new Date().toISOString().split('T')[0],
      prefillProjectId: (data.prefillProjectId && mongoose.Types.ObjectId.isValid(data.prefillProjectId)) ? data.prefillProjectId : null,
      businessName: resolvedBusinessName,
      contactName: resolvedContactName,
      clientName: resolvedClientName,
      clientEmail: data.clientEmail || data.email || '',
      clientPhone: data.clientPhone || data.phone || '',
      clientAddress: data.clientAddress || '',
      clientCity: data.clientCity || '',
      clientPostalCode: data.clientPostalCode || '',
      clientState: data.clientState || '',
      clientGstin: data.clientGstin || '',
      clientPan: '',
      projectName: data.projectName || primaryItemDesc || '',
      itemDescription: primaryItemDesc,
      itemDetails: normalizedItems[0]?.itemDetails || data.itemDetails || data.description || '',
      description: normalizedItems[0]?.itemDetails || data.itemDetails || data.description || '',
      hsnSac: normalizedItems[0]?.hsnSac || data.hsnSac || '9975',
      qty: String(qtyVal),
      rate: String(rateVal),
      discount: String(discVal),
      items: normalizedItems,
      gstType: data.gstType || 'cgst_sgst',
      gstRate: String(gstRateVal),
      advanceAmount: String(advVal),
      totalAmount: grandTot,
      baseAmount: lineTot,
      paidAmount: advVal,
      dueAmount: Math.max(0, grandTot - advVal),
      status: advVal >= grandTot && grandTot > 0 ? 'Paid' : advVal > 0 ? 'Partially Paid' : 'Unpaid',
      projectStatus: data.projectStatus || 'Active',
      generatedBy: data.generatedBy || (req.user ? `${req.user.firstName || ''} ${req.user.lastName || ''} (${req.user.employeeId || 'ADMIN'})`.trim() : 'Admin'),
      generatedOn: data.invoiceDate || data.generatedOn || new Date().toISOString(),
      additionalTerms: Array.isArray(data.additionalTerms)
        ? data.additionalTerms.filter(t => t && String(t).trim())
        : (typeof data.additionalTerms === 'string' && data.additionalTerms.trim()
            ? data.additionalTerms.split('\n').map(t => t.trim()).filter(Boolean)
            : []),
      rawForm: data.rawForm || data,
      createdBy: req.user?._id || null
    };

    // Upsert by invoiceNo with regex escaping
    const escapedInvoiceNo = cleanInvoiceNo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await Invoice.findOne({ invoiceNo: { $regex: `^${escapedInvoiceNo}$`, $options: 'i' } });

    let savedInvoice;
    if (existing) {
      Object.assign(existing, invoicePayload);
      savedInvoice = await existing.save();
    } else {
      savedInvoice = await Invoice.create(invoicePayload);
    }

    // Generate PDF and upload to R2 (async, non-blocking)
    if (savedInvoice) {
      generateInvoicePdf(savedInvoice)
        .then(async (r2Result) => {
          savedInvoice.pdfUrl = r2Result.url;
          savedInvoice.pdfR2Key = r2Result.key;
          await savedInvoice.save();
          console.log(`✅ Invoice PDF generated and uploaded: ${r2Result.key}`);
        })
        .catch(err => {
          console.error('❌ Error generating invoice PDF:', err);
          // Don't fail the request, PDF generation is optional
        });
    }

    res.status(201).json(savedInvoice);
  } catch (error) {
    console.error('Error saving invoice:', error);
    res.status(500).json({ message: 'Error saving invoice', error: error.message });
  }
});

// POST /api/invoices/bulk-sync - Sync multiple invoices from client cache/storage
router.post('/bulk-sync', auth, async (req, res) => {
  try {
    const { invoices } = req.body;
    if (!Array.isArray(invoices) || invoices.length === 0) {
      return res.json({ syncedCount: 0, message: 'No invoices provided' });
    }

    const existingDocs = await Invoice.find({}, { invoiceNo: 1 }).lean();
    const existingNos = new Set(existingDocs.map(d => String(d.invoiceNo || '').trim().toLowerCase()));
    const toInsert = [];

    for (const inv of invoices) {
      const invNo = String(inv.invoiceNo || inv.id || '').trim().replace(/^INV-PRJPRJ/i, 'INV-PRJ');
      if (!invNo || !inv.clientName) continue;

      const invKey = invNo.toLowerCase();
      if (existingNos.has(invKey)) continue;
      existingNos.add(invKey);

      const isProf = inv.invoiceCategory === 'proforma' || invNo.startsWith('PI/');
      const invItems = Array.isArray(inv.items) && inv.items.length > 0 ? inv.items : null;
      const rateVal = parseFloat(invItems ? invItems[0].rate : inv.rate) || 0;
      const qtyVal = parseFloat(invItems ? invItems[0].qty : inv.qty) || 1;
      const discVal = parseFloat(invItems ? invItems[0].discount : inv.discount) || 0;
      const lineTot = invItems
        ? invItems.reduce((sum, it) => sum + ((parseFloat(it.rate) || 0) * (parseFloat(it.qty) || 1) - (parseFloat(it.discount) || 0)), 0)
        : (rateVal * qtyVal - discVal);
      const gstRateVal = parseFloat(inv.gstRate) || 0;
      const grandTot = inv.totalAmount !== undefined ? inv.totalAmount : (gstRateVal > 0 ? Math.round(lineTot * (1 + gstRateVal / 100)) : lineTot);
      const advVal = parseFloat(inv.advanceAmount || inv.paidAmount) || 0;

      toInsert.push({
        invoiceNo: invNo,
        invoiceCategory: isProf ? 'proforma' : 'tax',
        invoiceType: isProf ? 'Proforma Invoice' : 'Tax Invoice',
        invoiceDate: inv.invoiceDate || inv.generatedOn || new Date().toISOString().split('T')[0],
        dueDate: inv.dueDate || new Date().toISOString().split('T')[0],
        prefillProjectId: inv.prefillProjectId && String(inv.prefillProjectId).length === 24 ? inv.prefillProjectId : null,
        businessName: inv.businessName || '',
        contactName: inv.contactName || inv.clientName || '',
        clientName: inv.clientName,
        clientEmail: inv.clientEmail || inv.email || '',
        clientPhone: inv.clientPhone || inv.phone || '',
        clientAddress: inv.clientAddress || '',
        clientCity: inv.clientCity || '',
        clientPostalCode: inv.clientPostalCode || '',
        clientState: inv.clientState || '',
        clientGstin: inv.clientGstin || '',
        clientPan: '',
        projectName: inv.projectName || inv.itemDescription || '',
        itemDescription: inv.itemDescription || inv.projectName || 'Services',
        itemDetails: inv.itemDetails || inv.description || '',
        description: inv.itemDetails || inv.description || '',
        hsnSac: inv.hsnSac || '9975',
        qty: String(qtyVal),
        rate: String(rateVal),
        discount: String(discVal),
        items: invItems || [],
        gstType: inv.gstType || 'cgst_sgst',
        gstRate: String(gstRateVal),
        advanceAmount: String(advVal),
        totalAmount: grandTot,
        baseAmount: lineTot,
        paidAmount: advVal,
        dueAmount: Math.max(0, grandTot - advVal),
        status: inv.status || 'Generated',
        projectStatus: inv.projectStatus || 'Active',
        generatedBy: inv.generatedBy || 'Admin System (ADMIN001)',
        generatedOn: inv.generatedOn || new Date().toISOString(),
        additionalTerms: Array.isArray(inv.additionalTerms)
          ? inv.additionalTerms.filter(t => t && String(t).trim())
          : (Array.isArray(inv.rawForm?.additionalTerms) ? inv.rawForm.additionalTerms.filter(t => t && String(t).trim()) : []),
        rawForm: inv.rawForm || inv,
        createdBy: req.user?._id || null
      });
    }

    let syncedCount = 0;
    if (toInsert.length > 0) {
      try {
        const inserted = await Invoice.insertMany(toInsert, { ordered: false });
        syncedCount = inserted.length;
      } catch (insertErr) {
        if (insertErr.insertedDocs) {
          syncedCount = insertErr.insertedDocs.length;
        } else {
          throw insertErr;
        }
      }
    }

    res.json({ syncedCount, message: `Successfully synced ${syncedCount} invoices` });
  } catch (error) {
    console.error('Error bulk syncing invoices:', error);
    res.status(500).json({ message: 'Error syncing invoices', error: error.message });
  }
});

// PUT /api/invoices/:id - Update an invoice
router.put('/:id', auth, async (req, res) => {
  try {
    const idOrNo = req.params.id;
    let invoice = null;

    if (idOrNo.match(/^[0-9a-fA-F]{24}$/)) {
      invoice = await Invoice.findById(idOrNo);
    }
    if (!invoice) {
      invoice = await Invoice.findOne({ invoiceNo: { $regex: `^${idOrNo}$`, $options: 'i' } });
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found' });
    }

    const roleName = ((req.user?.role && req.user.role.name) || req.user?.roleName || (typeof req.user?.role === 'string' ? req.user.role : '')).toLowerCase().trim();
    const isAdmin = roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || roleName === 'director';
    const viewScope = getModuleViewScope(req.user, 'accounts');
    if (!isAdmin && viewScope === 'private') {
      const isOwner = invoice.createdBy && invoice.createdBy.toString() === req.user._id.toString();
      if (!isOwner) {
        return res.status(403).json({ message: 'Access denied: You can only edit your own invoices' });
      }
    }

    Object.assign(invoice, req.body);
    await invoice.save();

    // Regenerate PDF if invoice data changed (async, non-blocking)
    if (invoice.pdfR2Key && req.body.totalAmount) {
      // Delete old PDF
      deleteFromR2(invoice.pdfR2Key).catch(err => console.error('Error deleting old PDF:', err));
      
      // Generate new PDF
      generateInvoicePdf(invoice)
        .then(async (r2Result) => {
          invoice.pdfUrl = r2Result.url;
          invoice.pdfR2Key = r2Result.key;
          await invoice.save();
          console.log(`✅ Invoice PDF regenerated: ${r2Result.key}`);
        })
        .catch(err => {
          console.error('❌ Error regenerating invoice PDF:', err);
        });
    }

    res.json(invoice);
  } catch (error) {
    console.error('Error updating invoice:', error);
    res.status(500).json({ message: 'Error updating invoice', error: error.message });
  }
});

// DELETE /api/invoices/:id - Delete an invoice
router.delete('/:id', auth, async (req, res) => {
  try {
    const idOrNo = req.params.id;
    let invoice = null;
    if (idOrNo.match(/^[0-9a-fA-F]{24}$/)) {
      invoice = await Invoice.findById(idOrNo);
    }
    if (!invoice) {
      invoice = await Invoice.findOne({ invoiceNo: { $regex: `^${idOrNo}$`, $options: 'i' } });
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found' });
    }

    const roleName = ((req.user?.role && req.user.role.name) || req.user?.roleName || (typeof req.user?.role === 'string' ? req.user.role : '')).toLowerCase().trim();
    const isAdmin = roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || roleName === 'director';
    const viewScope = getModuleViewScope(req.user, 'accounts');
    if (!isAdmin && viewScope === 'private') {
      const isOwner = invoice.createdBy && invoice.createdBy.toString() === req.user._id.toString();
      if (!isOwner) {
        return res.status(403).json({ message: 'Access denied: You can only delete your own invoices' });
      }
    }

    // Delete PDF from R2 if it exists
    if (invoice.pdfR2Key) {
      await deleteFromR2(invoice.pdfR2Key).catch(err => 
        console.error('Error deleting invoice PDF from R2:', err)
      );
    }

    const deleted = await Invoice.findByIdAndDelete(invoice._id);

    res.json({ message: 'Invoice deleted successfully', invoice: deleted });
  } catch (error) {
    console.error('Error deleting invoice:', error);
    res.status(500).json({ message: 'Error deleting invoice', error: error.message });
  }
});

// GET /api/invoices/:id/download - Download invoice PDF
router.get('/:id/download', auth, async (req, res) => {
  try {
    const idOrNo = req.params.id;
    let invoice = null;

    if (idOrNo.match(/^[0-9a-fA-F]{24}$/)) {
      invoice = await Invoice.findById(idOrNo);
    }
    if (!invoice) {
      invoice = await Invoice.findOne({ invoiceNo: { $regex: `^${idOrNo}$`, $options: 'i' } });
    }

    if (!invoice) {
      return res.status(404).json({ message: 'Invoice not found' });
    }

    // Check if user has access to this invoice
    const scopeQuery = await buildInvoiceScopeQuery(req);
    if (Object.keys(scopeQuery).length > 0) {
      const hasAccess = await Invoice.findOne({ _id: invoice._id, ...scopeQuery });
      if (!hasAccess) {
        return res.status(403).json({ message: 'Access denied: You do not have permission to download this invoice' });
      }
    }

    // If PDF exists in R2, redirect to it
    if (invoice.pdfUrl && invoice.pdfR2Key) {
      return res.redirect(invoice.pdfUrl);
    }

    // Generate PDF on-the-fly if not exists
    const r2Result = await generateInvoicePdf(invoice);
    
    // Save PDF URL to database for future use
    invoice.pdfUrl = r2Result.url;
    invoice.pdfR2Key = r2Result.key;
    await invoice.save();

    // Redirect to R2 URL
    res.redirect(r2Result.url);
  } catch (error) {
    console.error('Error downloading invoice:', error);
    res.status(500).json({ message: 'Error downloading invoice', error: error.message });
  }
});

module.exports = router;
