const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const ClientDocument = require('../models/ClientDocument');
const Client = require('../models/Client');
const { createR2Multer, uploadMultipleR2Middleware, deleteFromR2, resolveDocumentR2Key, streamStoredDocument, getDocumentPreviewPayload } = require('../utils/cloudflareStorage');
const dashboardCache = require('../utils/dashboardCache');

const MAX_CLIENT_DOCUMENT_SIZE = 5 * 1024 * 1024; // 5MB max per file

// Configure multer for R2 upload
const upload = createR2Multer('client-documents', {
  limits: { fileSize: MAX_CLIENT_DOCUMENT_SIZE }, // 5MB limit per file
  allowedMimeTypes: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'application/zip',
    'application/x-zip-compressed'
  ]
});

// GET all client documents
router.get('/', auth, async (req, res) => {
  try {
    const query = {};
    if (req.query.clientId) {
      query.client = req.query.clientId;
    }
    if (req.query.category && req.query.category !== 'all') {
      query.category = req.query.category;
    }

    const documents = await ClientDocument.find(query)
      .populate('client')
      .populate('uploadedBy', 'firstName lastName email')
      .sort({ createdAt: -1 });

    res.json(documents);
  } catch (error) {
    console.error('Fetch client documents error:', error);
    res.status(500).json({ message: 'Error fetching client documents', error: error.message });
  }
});

// POST upload client document(s) - supports single or multiple files
router.post('/', auth, (req, res, next) => {
  upload.any()(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ message: 'File size exceeds the 5MB maximum limit. Each file must be 5MB or less.' });
        }
        return res.status(400).json({ message: `Upload error: ${err.message}` });
      }
      return res.status(400).json({ message: err.message || 'File upload error' });
    }
    next();
  });
}, uploadMultipleR2Middleware('client-documents'), async (req, res) => {
  try {
    if (!req.r2Files || req.r2Files.length === 0) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const { clientId, category, title, description, metadata } = req.body;

    if (!clientId) {
      // Cleanup R2 files
      for (const r2File of req.r2Files) {
        try {
          await deleteFromR2(r2File.key);
        } catch (err) {
          console.error('Failed to cleanup R2 file:', err);
        }
      }
      return res.status(400).json({ message: 'Client ID is required' });
    }

    const client = await Client.findById(clientId);
    if (!client) {
      // Cleanup R2 files
      for (const r2File of req.r2Files) {
        try {
          await deleteFromR2(r2File.key);
        } catch (err) {
          console.error('Failed to cleanup R2 file:', err);
        }
      }
      return res.status(404).json({ message: 'Client not found' });
    }

    let parsedMeta = [];
    if (metadata) {
      try {
        parsedMeta = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;
      } catch (e) {
        parsedMeta = [];
      }
    }

    const validCategories = ['Aadhar Card', 'PAN Card', 'Agreement', 'Receipts', 'Other'];
    const createdDocs = [];

    for (let i = 0; i < req.r2Files.length; i++) {
      const r2File = req.r2Files[i];
      const itemMeta = (Array.isArray(parsedMeta) && parsedMeta[i]) ? parsedMeta[i] : {};

      let docCategory = itemMeta.category || category || 'Other';
      if (!validCategories.includes(docCategory)) {
        docCategory = 'Other';
      }

      const defaultTitle = req.r2Files.length === 1 && title
        ? title
        : (itemMeta.title || `${docCategory} - ${r2File.originalName}`);
      const docDescription = itemMeta.description !== undefined ? itemMeta.description : (description || '');

      const document = await ClientDocument.create({
        client: clientId,
        title: defaultTitle,
        category: docCategory,
        description: docDescription,
        filename: r2File.originalName,
        filepath: r2File.url,
        r2Key: r2File.key,
        filesize: r2File.size,
        mimetype: r2File.mimeType,
        uploadedBy: req.user._id,
        status: 'approved'
      });

      await document.populate('client');
      await document.populate('uploadedBy', 'firstName lastName email');
      createdDocs.push(document);
    }

    dashboardCache.invalidatePattern('documents:*');

    if (createdDocs.length === 1) {
      const singleDocObj = createdDocs[0].toObject ? createdDocs[0].toObject() : createdDocs[0];
      return res.status(201).json({
        ...singleDocObj,
        documents: createdDocs,
        count: 1
      });
    }

    const firstDocObj = createdDocs[0].toObject ? createdDocs[0].toObject() : createdDocs[0];
    return res.status(201).json({
      success: true,
      message: `${createdDocs.length} client documents uploaded successfully`,
      count: createdDocs.length,
      documents: createdDocs,
      ...firstDocObj
    });
  } catch (error) {
    if (Array.isArray(req.r2Files) && req.r2Files.length > 0) {
      for (const r2File of req.r2Files) {
        try {
          if (r2File?.key) await deleteFromR2(r2File.key);
        } catch (delErr) {
          console.error('Failed to cleanup R2 file:', delErr);
        }
      }
    }
    console.error('Upload client document error:', error);
    res.status(500).json({ message: 'Error uploading client document', error: error.message });
  }
});

// Helper to safely resolve client document file paths across various formats
const resolveClientDocPath = (filePath) => {
  if (!filePath) return null;

  if (path.isAbsolute(filePath) && fs.existsSync(filePath)) {
    return filePath;
  }

  const cleanPath = filePath.replace(/\\/g, '/');
  if (path.isAbsolute(cleanPath) && fs.existsSync(cleanPath)) {
    return cleanPath;
  }

  const candidate1 = path.resolve(__dirname, '..', cleanPath);
  if (fs.existsSync(candidate1)) return candidate1;

  const candidate2 = path.resolve(__dirname, '..', cleanPath.replace(/^\/+/, ''));
  if (fs.existsSync(candidate2)) return candidate2;

  const baseName = path.basename(cleanPath);
  const candidate3 = path.resolve(__dirname, '..', 'uploads', 'client-documents', baseName);
  if (fs.existsSync(candidate3)) return candidate3;

  const candidate4 = path.resolve(__dirname, '..', 'uploads', baseName);
  if (fs.existsSync(candidate4)) return candidate4;

  return null;
};

// GET fast presigned preview URL for client document
router.get('/:id/preview-url', auth, async (req, res) => {
  try {
    const document = await ClientDocument.findById(req.params.id)
      .select('filename filepath r2Key mimetype')
      .lean();

    if (!document) {
      return res.status(404).json({ message: 'Client document not found' });
    }

    const payload = await getDocumentPreviewPayload(document, { expiresIn: 900 });
    return res.json(payload);
  } catch (error) {
    console.error('Preview URL client document error:', error);
    return res.status(500).json({ message: 'Error resolving client document preview URL' });
  }
});

// GET preview client document (inline stream)
router.get('/:id/preview', auth, async (req, res) => {
  try {
    const document = await ClientDocument.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Client document not found' });
    }

    return await streamStoredDocument(res, document, {
      disposition: 'inline',
      resolveLocalPath: resolveClientDocPath
    });
  } catch (error) {
    console.error('Preview client document error:', error);
    res.status(500).json({ message: 'Error previewing client document' });
  }
});

// GET download client document
router.get('/:id/download', auth, async (req, res) => {
  try {
    const document = await ClientDocument.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Client document not found' });
    }

    return await streamStoredDocument(res, document, {
      disposition: 'attachment',
      resolveLocalPath: resolveClientDocPath
    });
  } catch (error) {
    console.error('Download client document error:', error);
    res.status(500).json({ message: 'Error downloading client document' });
  }
});

// DELETE client document
router.delete('/:id', auth, async (req, res) => {
  try {
    const document = await ClientDocument.findById(req.params.id);

    if (!document) {
      return res.status(404).json({ message: 'Client document not found' });
    }

    const r2KeyToDelete = resolveDocumentR2Key(document);
    if (r2KeyToDelete) {
      try {
        await deleteFromR2(r2KeyToDelete);
      } catch (e) {
        console.warn('Could not remove client document from R2:', e.message);
      }
    } else {
      const absFilePath = resolveClientDocPath(document.filepath);
      if (absFilePath && fs.existsSync(absFilePath)) {
        try {
          fs.unlinkSync(absFilePath);
        } catch (e) {
          console.warn('Could not remove file on delete:', e.message);
        }
      }
    }

    await ClientDocument.findByIdAndDelete(req.params.id);
    dashboardCache.invalidatePattern('documents:*');
    res.json({ message: 'Client document deleted successfully' });
  } catch (error) {
    console.error('Delete client document error:', error);
    res.status(500).json({ message: 'Error deleting client document' });
  }
});

module.exports = router;
