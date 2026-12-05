const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const LeadDocument = require('../models/LeadDocument');
const User = require('../models/User');
const auth = require('../middleware/auth');
const checkPermission = require('../middleware/checkPermission');
const { createR2Multer, uploadR2Middleware, deleteFromR2 } = require('../utils/cloudflareStorage');

// Create uploads/lead-documents directory if it doesn't exist (for backward compatibility)
const uploadDir = path.join(__dirname, '../uploads/lead-documents');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure multer for R2 PDF uploads
const upload = createR2Multer('lead-documents', {
  allowedMimeTypes: ['application/pdf'],
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

// Get all lead documents
router.get('/', auth, async (req, res) => {
  try {
    const documents = await LeadDocument.find()
      .populate('uploadedBy', 'firstName lastName email')
      .sort({ createdAt: -1 });
    
    res.json(documents);
  } catch (error) {
    console.error('Get documents error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Upload lead document (HR only)
router.post('/upload', auth, checkPermission('leads', 'create'), upload.single('file'), uploadR2Middleware('lead-documents', 'file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const { title, description } = req.body;

    if (!title) {
      // Delete uploaded file from R2 if title is missing
      if (req.r2File && req.r2File.key) {
        await deleteFromR2(req.r2File.key).catch(err => console.error('Error deleting R2 file:', err));
      }
      return res.status(400).json({ message: 'Title is required' });
    }

    const leadDocument = new LeadDocument({
      title,
      fileName: req.file.originalname,
      filePath: req.r2File ? req.r2File.url : req.file.filename,
      r2Key: req.r2File ? req.r2File.key : null,
      fileSize: req.file.size,
      description: description || '',
      uploadedBy: req.user.id
    });

    await leadDocument.save();

    const populatedDoc = await LeadDocument.findById(leadDocument._id)
      .populate('uploadedBy', 'firstName lastName email');

    res.status(201).json(populatedDoc);
  } catch (error) {
    // Delete file from R2 if error occurs
    if (req.r2File && req.r2File.key) {
      await deleteFromR2(req.r2File.key).catch(err => console.error('Error deleting R2 file:', err));
    }
    console.error('Upload error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Download lead document
router.get('/download/:id', auth, async (req, res) => {
  try {
    const document = await LeadDocument.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Priority: R2 storage (new uploads)
    if (document.r2Key) {
      // Redirect to R2 public URL
      return res.redirect(document.filePath);
    }

    // Fallback: Local file (legacy documents)
    const filePath = path.join(uploadDir, document.filePath);

    // Check if file exists
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'File not found on server' });
    }

    // Set response headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${document.fileName}"`);

    // Stream the file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);

    fileStream.on('error', (error) => {
      console.error('Stream error:', error);
      res.status(500).json({ message: 'Error downloading file' });
    });
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

// Delete lead document (HR only)
router.delete('/:id', auth, checkPermission('leads', 'delete'), async (req, res) => {
  try {
    const document = await LeadDocument.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    // Delete file from R2 if it exists there
    if (document.r2Key) {
      await deleteFromR2(document.r2Key).catch(err => console.error('Error deleting from R2:', err));
    } else {
      // Delete from local filesystem (legacy files)
      const filePath = path.join(uploadDir, document.filePath);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    // Delete document from database
    await LeadDocument.findByIdAndDelete(req.params.id);

    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error);
    res.status(500).json({ message: 'Server error', error: error.message });
  }
});

module.exports = router;
