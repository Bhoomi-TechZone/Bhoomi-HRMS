const express = require('express');
const router = express.Router();
const DocumentTemplate = require('../models/DocumentTemplate');
const ProposalTemplate = require('../models/ProposalTemplate');
const GeneratedDocument = require('../models/GeneratedDocument');
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs').promises;
const { uploadToR2, deleteFromR2, getSignedUrlForR2 } = require('../utils/cloudflareStorage');

// Ensure uploads directory exists (for legacy support and temp files)
const uploadsDir = path.join(__dirname, '../uploads/documents/generated');
fs.mkdir(uploadsDir, { recursive: true }).catch(console.error);

// ============= TEMPLATE MANAGEMENT =============

// Get all templates
router.get('/templates', auth, async (req, res) => {
  try {
    const templates = await DocumentTemplate.find({ isActive: true })
      .populate('createdBy', 'name')
      .sort({ createdAt: -1 });
    res.json(templates);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Get single template
router.get('/templates/:id', auth, async (req, res) => {
  try {
    const template = await DocumentTemplate.findById(req.params.id)
      .populate('createdBy', 'name');
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }
    res.json(template);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Create template
router.post('/templates', auth, checkPermission(['documents', 'letters'], 'create'), async (req, res) => {
  try {
    const template = new DocumentTemplate({
      ...req.body,
      createdBy: req.user.id
    });
    await template.save();
    res.status(201).json(template);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// Update template
router.put('/templates/:id', auth, checkPermission(['documents', 'letters'], 'update'), async (req, res) => {
  try {
    const template = await DocumentTemplate.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }
    res.json(template);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// Delete template
router.delete('/templates/:id', auth, checkPermission(['documents', 'letters'], 'delete'), async (req, res) => {
  try {
    const template = await DocumentTemplate.findByIdAndUpdate(
      req.params.id,
      { isActive: false },
      { new: true }
    );
    if (!template) {
      return res.status(404).json({ message: 'Template not found' });
    }
    res.json({ message: 'Template deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ============= DOCUMENT GENERATION =============

// Get all generated documents (Optimized with pagination and lightweight response)
router.get('/', auth, async (req, res) => {
  try {
    // Check if pagination is requested
    const usePagination = req.query.page !== undefined || req.query.limit !== undefined;
    
    // LOG: Debug pagination detection
    console.log('[Letters API] Query params:', { 
      page: req.query.page, 
      limit: req.query.limit, 
      usePagination,
      allParams: req.query 
    });

    // Parse filters
    const filters = {};
    if (req.query.type) filters['template.type'] = req.query.type;
    if (req.query.status) filters.status = req.query.status;
    if (req.query.employeeId) filters.employee = req.query.employeeId;
    if (req.query.search) {
      filters.$or = [
        { documentNumber: { $regex: req.query.search, $options: 'i' } },
        { letterType: { $regex: req.query.search, $options: 'i' } }
      ];
    }

    // PERFORMANCE OPTIMIZATION: Exclude heavy content fields from list view
    // Only load metadata for fast list rendering - excludes finalHtml which can be very large
    const selectFields = '-htmlContent -pdfContent -generatedHtml -processedHtml -finalHtml';

    if (!usePagination) {
      console.log('[Letters API] Using LEGACY mode (no pagination) - loading ALL records');
      // Legacy support: Return array directly for backward compatibility
      const documents = await GeneratedDocument.find(filters)
        .select(selectFields)
        .populate('template', 'name type')
        .populate('employee', 'firstName lastName email employeeId')
        .populate('generatedBy', 'firstName lastName')
        .sort({ createdAt: -1 })
        .lean();

      console.log(`[Letters API] Returned ${documents.length} documents (legacy array format)`);
      return res.json(documents);
    }

    // Pagination mode
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    console.log(`[Letters API] Using PAGINATION mode - Page ${page}, Limit ${limit}, Skip ${skip}`);

    // Count total BEFORE fetching documents to log it
    const startTime = Date.now();
    const total = await GeneratedDocument.countDocuments(filters);
    console.log(`[Letters API] Total documents matching filters: ${total} (counted in ${Date.now() - startTime}ms)`);

    // Execute document fetch
    const fetchStart = Date.now();
    const documents = await GeneratedDocument.find(filters)
      .select(selectFields)
      .populate('template', 'name type')
      .populate('employee', 'firstName lastName email employeeId')
      .populate('generatedBy', 'firstName lastName')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    
    console.log(`[Letters API] Fetched ${documents.length} documents in ${Date.now() - fetchStart}ms`);
    console.log(`[Letters API] Response format: { documents: [], pagination: {} }`);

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
    console.error('[Letters API] Error fetching documents:', error);
    res.status(500).json({ message: error.message });
  }
});

// Get single document (Full content including HTML)
router.get('/:id', auth, async (req, res) => {
  try {
    const document = await GeneratedDocument.findById(req.params.id)
      .populate('template')
      .populate('employee', 'firstName lastName email employeeId')
      .populate('generatedBy', 'firstName lastName');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }
    res.json(document);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Find template from DocumentTemplate or ProposalTemplate
async function findTemplate(id) {
  let template = await DocumentTemplate.findById(id).catch(() => null);
  if (template) return { template, htmlContent: template.htmlContent || '' };
  template = await ProposalTemplate.findById(id).catch(() => null);
  if (template) {
    let htmlContent = template.content || '';
    // If content is empty but a file was uploaded, try reading the file
    if (!htmlContent && template.filePath) {
      const ext = (template.fileType || '').toLowerCase();
      if (ext === 'html' || ext === 'htm' || ext === 'txt' || ext === 'text') {
        try { htmlContent = await fs.readFile(template.filePath, 'utf8'); } catch (e) { }
      }
    }
    return { template, htmlContent };
  }
  return null;
}

// Replace placeholders in HTML
function replacePlaceholders(html, data) {
  let processedHtml = html;

  // Replace all {{placeholder}} with actual data
  for (const [key, value] of Object.entries(data)) {
    const regex = new RegExp(`{{${key}}}`, 'g');
    processedHtml = processedHtml.replace(regex, value || '');
  }

  // Add current date if not provided
  const currentDate = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  processedHtml = processedHtml.replace(/{{current_date}}/g, currentDate);

  return processedHtml;
}

// Get raw template HTML content (placeholders intact, used by frontend live preview)
router.get('/template-content/:id', auth, async (req, res) => {
  try {
    const result = await findTemplate(req.params.id);
    if (!result) return res.status(404).json({ message: 'Template not found' });
    res.json({ html: result.htmlContent || '' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Generate document HTML (preview)
router.post('/preview', auth, async (req, res) => {
  try {
    const { templateId, placeholderData } = req.body;

    const result = await findTemplate(templateId);
    if (!result) {
      return res.status(404).json({ message: 'Template not found' });
    }

    const finalHtml = replacePlaceholders(result.htmlContent || '', placeholderData);

    res.json({ html: finalHtml });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

const fsSync = require('fs');

function getChromeExecutablePath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    try {
      if (fsSync.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
        return process.env.PUPPETEER_EXECUTABLE_PATH;
      }
    } catch { }
  }

  const potentialPaths = [
    // Windows Chrome & Edge paths
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe') : null,
    // Linux paths
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/root/.cache/puppeteer/chrome/linux-146.0.7680.153/chrome-linux64/chrome',
    '/home/www/.cache/puppeteer/chrome/linux-146.0.7680.153/chrome-linux64/chrome',
    '/opt/google/chrome/chrome',
    '/opt/google/chrome/google-chrome'
  ].filter(Boolean);

  for (const p of potentialPaths) {
    try {
      if (fsSync.existsSync(p)) return p;
    } catch { }
  }

  // Default for Linux production
  if (process.platform === 'linux') {
    return '/usr/bin/google-chrome';
  }

  return undefined;
}

// Generate PDF from HTML and upload to R2
async function generatePDFAndUploadToR2(html, fileName, folder = 'generated-documents') {
  let browser;
  let tempPdfPath;
  
  try {
    const execPath = getChromeExecutablePath();
    browser = await puppeteer.launch({
      ...(execPath ? { executablePath: execPath } : {}),
      headless: true,
      args: [
        '--no-sandbox', 
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-web-security',
        '--disable-features=VizDisplayCompositor'
      ],
      timeout: 60000
    });

    const page = await browser.newPage();
    
    // Set page timeout
    await page.setDefaultNavigationTimeout(60000);
    await page.setDefaultTimeout(60000);
    
    await page.setContent(html, {
      waitUntil: ['load', 'domcontentloaded'],
      timeout: 60000
    });

    // Small delay for web fonts and layout settling
    await new Promise(resolve => setTimeout(resolve, 500));

    // Generate PDF to temp location first
    await fs.mkdir(uploadsDir, { recursive: true });
    tempPdfPath = path.join(uploadsDir, `temp-${Date.now()}-${fileName}`);

    await page.pdf({
      path: tempPdfPath,
      format: 'A4',
      printBackground: true,
      margin: {
        top: '0mm',
        right: '0mm',
        bottom: '0mm',
        left: '0mm'
      }
    });

    await browser.close();
    browser = null;

    // Read PDF buffer and upload to R2
    const pdfBuffer = await fs.readFile(tempPdfPath);
    const r2Result = await uploadToR2(pdfBuffer, folder, fileName, 'application/pdf');

    // Delete temp file
    try {
      await fs.unlink(tempPdfPath);
    } catch (unlinkErr) {
      console.warn('Could not delete temp PDF:', unlinkErr);
    }

    return r2Result;
  } catch (error) {
    console.error('PDF Generation Error:', error);
    if (browser) {
      try {
        await browser.close();
      } catch (closeError) {
        console.error('Error closing browser:', closeError);
      }
    }
    // Clean up temp file if exists
    if (tempPdfPath) {
      try {
        const fsSync = require('fs');
        if (fsSync.existsSync(tempPdfPath)) {
          await fs.unlink(tempPdfPath);
        }
      } catch (cleanupErr) {
        console.warn('Could not cleanup temp file:', cleanupErr);
      }
    }
    throw new Error(`PDF generation failed: ${error.message}`);
  }
}

// Create and generate document
router.post('/generate', auth, checkPermission(['documents', 'letters'], 'create'), async (req, res) => {
  try {
    const { templateId, placeholderData, content, title, employeeId, metadata } = req.body;

    let finalHtml;
    let templateName = 'Custom Document';
    let templateRef = null;

    // Handle two cases: template-based or direct HTML content
    if (templateId) {
      // Template-based generation
      const result = await findTemplate(templateId);
      if (!result) {
        return res.status(404).json({ message: 'Template not found' });
      }
      const { template, htmlContent } = result;
      finalHtml = replacePlaceholders(htmlContent || '', placeholderData || {});
      templateName = template.name;
      templateRef = templateId;
    } else if (content) {
      // Direct HTML content generation (for custom letters)
      finalHtml = content;
      templateName = metadata?.templateName || 'Custom Document';
    } else {
      return res.status(400).json({ message: 'Either templateId or content must be provided' });
    }

    // Create document record
    const document = new GeneratedDocument({
      template: templateRef,
      employee: employeeId,
      title: title || templateName,
      placeholderData: placeholderData ? new Map(Object.entries(placeholderData)) : new Map(),
      finalHtml,
      generatedBy: req.user.id,
      metadata: { ...(metadata || {}), templateName }
    });

    await document.save();

    // Generate PDF and upload to R2
    const pdfFileName = `${document.documentNumber}.pdf`;
    const r2Result = await generatePDFAndUploadToR2(finalHtml, pdfFileName, 'generated-documents');

    // Update document with R2 info
    document.pdfPath = r2Result.url; // Store R2 URL
    document.pdfUrl = r2Result.url;
    document.r2Key = r2Result.key; // Store R2 key for deletion
    document.status = 'generated';
    await document.save();

    const populatedDoc = await GeneratedDocument.findById(document._id)
      .populate('template', 'name type')
      .populate('employee', 'firstName lastName email')
      .populate('generatedBy', 'firstName lastName');

    console.log(`✅ Generated document uploaded to R2: ${r2Result.key}`);
    res.status(201).json(populatedDoc);
  } catch (error) {
    console.error('Document generation error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Upload and register an already generated document (e.g. DOCX)
router.post('/upload-generated-docx', auth, checkPermission(['documents', 'letters'], 'create'), async (req, res) => {
  try {
    const { title, employeeId, base64Data, metadata } = req.body;
    
    // Create document record
    const document = new GeneratedDocument({
      template: null,
      employee: employeeId || null,
      title: title || 'Generated Document',
      placeholderData: new Map(),
      finalHtml: '<html><body>Document generated in DOCX format.</body></html>',
      generatedBy: req.user.id,
      metadata: metadata || {}
    });

    await document.save();

    // Decode base64 and upload to R2
    const docxFileName = `${document.documentNumber}.docx`;
    const buffer = Buffer.from(base64Data, 'base64');
    
    const r2Result = await uploadToR2(buffer, 'generated-documents', docxFileName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

    // Update document with R2 info
    document.pdfPath = r2Result.url;
    document.pdfUrl = r2Result.url;
    document.r2Key = r2Result.key;
    document.status = 'generated';
    await document.save();

    const populatedDoc = await GeneratedDocument.findById(document._id)
      .populate('template', 'name type')
      .populate('employee', 'firstName lastName email')
      .populate('generatedBy', 'firstName lastName');

    console.log(`✅ DOCX uploaded to R2: ${r2Result.key}`);
    res.status(201).json(populatedDoc);
  } catch (error) {
    console.error('Document upload error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Preview PDF (return PDF from R2 or legacy local storage)
router.get('/:id/preview', auth, async (req, res) => {
  try {
    const document = await GeneratedDocument.findById(req.params.id);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Check if document is in R2
    if (document.r2Key) {
      const signedUrl = await getSignedUrlForR2(document.r2Key, 3600);
      return res.redirect(signedUrl);
    }

    // Legacy: Check if PDF exists locally
    const fsSync = require('fs');
    if (document.pdfPath && fsSync.existsSync(document.pdfPath)) {
      const pdfBuffer = await fs.readFile(document.pdfPath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline');
      return res.send(pdfBuffer);
    }

    // Check alternative path
    if (document.pdfUrl && !document.pdfUrl.startsWith('http')) {
      const altPath = path.join(__dirname, '..', document.pdfUrl);
      if (fsSync.existsSync(altPath)) {
        const pdfBuffer = await fs.readFile(altPath);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline');
        return res.send(pdfBuffer);
      }
    }

    return res.status(404).json({ message: 'PDF file not found' });
  } catch (error) {
    console.error('Preview handler error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Download PDF
router.get('/:id/download', auth, async (req, res) => {
  try {
    const document = await GeneratedDocument.findById(req.params.id);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const safeFileName = `${document.documentNumber || document.title || 'letter'}.pdf`;

    // 1. Check if document is in R2
    if (document.r2Key) {
      const signedUrl = await getSignedUrlForR2(document.r2Key, 3600);
      return res.redirect(signedUrl);
    }

    // 2. Legacy: Check if physical PDF exists at pdfPath
    const fsSync = require('fs');
    if (document.pdfPath && !document.pdfPath.startsWith('http') && fsSync.existsSync(document.pdfPath)) {
      return res.download(document.pdfPath, safeFileName);
    }

    // 3. Check if pdfUrl maps to an existing file in uploadsDir
    if (document.pdfUrl && !document.pdfUrl.startsWith('http')) {
      const altPath = path.join(__dirname, '..', document.pdfUrl);
      if (fsSync.existsSync(altPath)) {
        return res.download(altPath, safeFileName);
      }
    }

    // 4. If file missing but finalHtml exists, regenerate and upload to R2
    if (document.finalHtml) {
      try {
        const pdfFileName = `${document.documentNumber || document._id}.pdf`;
        const r2Result = await generatePDFAndUploadToR2(document.finalHtml, pdfFileName, 'generated-documents');
        
        document.pdfPath = r2Result.url;
        document.pdfUrl = r2Result.url;
        document.r2Key = r2Result.key;
        document.status = 'generated';
        await document.save();
        
        const signedUrl = await getSignedUrlForR2(r2Result.key, 3600);
        return res.redirect(signedUrl);
      } catch (pdfErr) {
        console.error('On-the-fly PDF generation error:', pdfErr);
      }
    }

    return res.status(404).json({ message: 'PDF file not available for this letter' });
  } catch (error) {
    console.error('Download handler error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Update document (edit content)
router.put('/:id', auth, checkPermission(['documents', 'letters'], 'update'), async (req, res) => {
  try {
    const { finalHtml, title, placeholderData, metadata } = req.body;
    
    const document = await GeneratedDocument.findById(req.params.id);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Update document fields
    if (finalHtml) document.finalHtml = finalHtml;
    if (title) document.title = title;
    if (placeholderData) document.placeholderData = new Map(Object.entries(placeholderData));
    if (metadata) document.metadata = { ...document.metadata, ...metadata };

    // Regenerate PDF with updated content and upload to R2
    if (finalHtml) {
      const pdfFileName = `${document.documentNumber}.pdf`;
      
      // Delete old file from R2 if exists
      if (document.r2Key) {
        try {
          await deleteFromR2(document.r2Key);
        } catch (err) {
          console.warn('Could not delete old PDF from R2:', err);
        }
      }
      
      // Generate new PDF and upload to R2
      const r2Result = await generatePDFAndUploadToR2(finalHtml, pdfFileName, 'generated-documents');
      document.pdfPath = r2Result.url;
      document.pdfUrl = r2Result.url;
      document.r2Key = r2Result.key;
    }

    await document.save();

    const populatedDoc = await GeneratedDocument.findById(document._id)
      .populate('template', 'name type')
      .populate('employee', 'firstName lastName email')
      .populate('generatedBy', 'firstName lastName');

    console.log(`✅ Document updated and re-uploaded to R2: ${document.r2Key}`);
    res.json(populatedDoc);
  } catch (error) {
    console.error('Document update error:', error);
    res.status(500).json({ message: error.message });
  }
});

// Update document status
router.patch('/:id/status', auth, checkPermission(['documents', 'letters'], 'update'), async (req, res) => {
  try {
    const { status } = req.body;
    const document = await GeneratedDocument.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    ).populate('template employee generatedBy');

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    res.json(document);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Delete document
router.delete('/:id', auth, checkPermission(['documents', 'letters'], 'delete'), async (req, res) => {
  try {
    const document = await GeneratedDocument.findById(req.params.id);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Delete file from R2 if exists
    if (document.r2Key) {
      try {
        await deleteFromR2(document.r2Key);
        console.log(`✅ Deleted from R2: ${document.r2Key}`);
      } catch (err) {
        console.warn('Could not delete file from R2:', err);
      }
    } else if (document.pdfPath) {
      // Legacy: Delete from local filesystem
      try {
        await fs.unlink(document.pdfPath);
      } catch (err) {
        console.warn('Could not delete local PDF:', err);
      }
    }

    await document.deleteOne();
    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Generate Offer Letter by filling original PDF template
router.post('/generate-offer-letter', auth, checkPermission(['documents', 'letters'], 'create'), async (req, res) => {
  try {
    const {
      selectedEmployeeId,
      name,
      designation,
      department,
      dateOfJoining,
      employmentType,
      officeLocation,
      annualCTC,
      monthlySalary,
      monthlyTarget,
      workingDays,
      workingHours,
      officeTiming,
      observationPeriod,
      probationPeriod,
      noticePeriod,
      reportingManager,
      coreResponsibilities,
      performanceExpectations,
    } = req.body;

    console.log('=== GENERATING OFFER LETTER WITH PUPPETEER ===');
    console.log('Data:', { name, designation, department, dateOfJoining });

    try {
      delete require.cache[require.resolve('../utils/offerLetterTemplate')];
    } catch (e) {}
    const { generateOfferLetterHTML } = require('../utils/offerLetterTemplate');
    const finalHtml = generateOfferLetterHTML({
      name,
      designation,
      department,
      dateOfJoining,
      employmentType,
      officeLocation,
      annualCTC,
      monthlySalary,
      monthlyTarget,
      workingDays,
      workingHours,
      officeTiming,
      observationPeriod,
      probationPeriod,
      noticePeriod,
      reportingManager,
      coreResponsibilities,
      performanceExpectations,
    });

    const pdfFileName = `offer-letter-${Date.now()}.pdf`;
    const r2Result = await generatePDFAndUploadToR2(finalHtml, pdfFileName, 'offer-letters');

    console.log('PDF generated and uploaded to R2:', r2Result.key);

    // Create document record
    const document = new GeneratedDocument({
      template: null,
      employee: selectedEmployeeId || null,
      title: `Offer Letter - ${name || 'Candidate'}`,
      placeholderData: new Map(Object.entries({
        name, designation, department, dateOfJoining, employmentType,
        officeLocation, annualCTC, monthlySalary, monthlyTarget,
        workingDays, workingHours, officeTiming, observationPeriod,
        probationPeriod, noticePeriod, reportingManager,
        coreResponsibilities, performanceExpectations,
      })),
      finalHtml: finalHtml,
      generatedBy: req.user.id,
      metadata: {
        templateName: 'Offer Letter BTPL10',
        candidateName: name,
        clientName: name,
        designation, department,
      }
    });

    await document.save();

    document.pdfPath = r2Result.url;
    document.pdfUrl = r2Result.url;
    document.r2Key = r2Result.key;
    document.status = 'generated';
    await document.save();

    const populatedDoc = await GeneratedDocument.findById(document._id)
      .populate('template', 'name type')
      .populate('employee', 'firstName lastName email')
      .populate('generatedBy', 'firstName lastName');

    console.log('=== COMPLETED - Offer Letter in R2 ===');
    res.status(201).json(populatedDoc);
  } catch (error) {
    console.error('ERROR:', error);
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
