const { PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { r2Client, R2_BUCKET, R2_PUBLIC_URL } = require('../config/cloudflare');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

/**
 * Upload file buffer to Cloudflare R2
 * @param {Buffer} fileBuffer - The file buffer to upload
 * @param {string} folder - The folder path in R2 (e.g., 'documents', 'invoices')
 * @param {string} originalName - Original filename
 * @param {string} mimeType - File MIME type
 * @returns {Promise<{key: string, url: string, bucket: string}>}
 */
async function uploadToR2(fileBuffer, folder, originalName, mimeType) {
    try {
        // Generate unique filename
        const timestamp = Date.now();
        const randomString = crypto.randomBytes(8).toString('hex');
        const ext = path.extname(originalName);
        const baseName = path.basename(originalName, ext).replace(/[^a-zA-Z0-9]/g, '-');
        const fileName = `${timestamp}-${randomString}-${baseName}${ext}`;
        
        // Construct the key (path in R2)
        const key = `${folder}/${fileName}`;

        const safeOriginalNameHeader = encodeURIComponent(String(originalName || 'file'));
        const safeMimeType = resolveDocumentMimeType(mimeType, originalName);

        const command = new PutObjectCommand({
            Bucket: R2_BUCKET,
            Key: key,
            Body: fileBuffer,
            ContentType: safeMimeType,
            Metadata: {
                originalname: safeOriginalNameHeader,
                uploadedat: new Date().toISOString(),
            },
        });

        await r2Client.send(command);

        // Construct public URL
        const url = R2_PUBLIC_URL 
            ? `${R2_PUBLIC_URL}/${key}` 
            : `https://${R2_BUCKET}.r2.cloudflarestorage.com/${key}`;

        console.log(`✅ File uploaded to R2: ${key}`);

        return {
            key,
            url,
            bucket: R2_BUCKET,
            fileName,
            folder,
        };
    } catch (error) {
        console.error('❌ Error uploading to R2:', error);
        throw new Error(`Failed to upload file to Cloudflare R2: ${error.message}`);
    }
}

/**
 * Delete file from Cloudflare R2
 * @param {string} key - The file key/path in R2
 * @returns {Promise<boolean>}
 */
async function deleteFromR2(key) {
    try {
        const command = new DeleteObjectCommand({
            Bucket: R2_BUCKET,
            Key: key,
        });

        await r2Client.send(command);
        console.log(`✅ File deleted from R2: ${key}`);
        return true;
    } catch (error) {
        console.error('❌ Error deleting from R2:', error);
        throw new Error(`Failed to delete file from Cloudflare R2: ${error.message}`);
    }
}

function isR2Configured() {
    return Boolean(
        R2_BUCKET &&
        process.env.CLOUDFLARE_R2_ACCOUNT_ID &&
        process.env.CLOUDFLARE_R2_ACCESS_KEY_ID &&
        process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY &&
        process.env.CLOUDFLARE_R2_ENDPOINT
    );
}

/**
 * Generate signed URL for temporary access to private files
 * @param {string} key - The file key/path in R2
 * @param {number} expiresIn - URL expiration time in seconds (default: 3600)
 * @param {object} options - Optional ResponseContentType / ResponseContentDisposition
 * @returns {Promise<string>}
 */
async function getSignedUrlForR2(key, expiresIn = 3600, options = {}) {
    try {
        const commandInput = {
            Bucket: R2_BUCKET,
            Key: key,
        };
        if (options.responseContentType) {
            commandInput.ResponseContentType = options.responseContentType;
        }
        if (options.responseContentDisposition) {
            commandInput.ResponseContentDisposition = options.responseContentDisposition;
        }
        const command = new GetObjectCommand(commandInput);

        const signedUrl = await getSignedUrl(r2Client, command, { expiresIn });
        return signedUrl;
    } catch (error) {
        console.error('❌ Error generating signed URL:', error);
        throw new Error(`Failed to generate signed URL: ${error.message}`);
    }
}

/**
 * Download file buffer directly from Cloudflare R2
 * @param {string} key - The file key/path in R2
 * @returns {Promise<Buffer>}
 */
async function getBufferFromR2(key) {
    const command = new GetObjectCommand({
        Bucket: R2_BUCKET,
        Key: key,
    });
    const response = await r2Client.send(command);
    if (typeof response.Body?.transformToByteArray === 'function') {
        const byteArray = await response.Body.transformToByteArray();
        return Buffer.from(byteArray);
    }
    const chunks = [];
    for await (const chunk of response.Body) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

/**
 * Check if file exists in R2
 * @param {string} key - The file key/path in R2
 * @returns {Promise<boolean>}
 */
async function fileExistsInR2(key) {
    try {
        const command = new HeadObjectCommand({
            Bucket: R2_BUCKET,
            Key: key,
        });

        await r2Client.send(command);
        return true;
    } catch (error) {
        if (error.name === 'NotFound') {
            return false;
        }
        throw error;
    }
}

/**
 * Multer configuration for Cloudflare R2 storage
 * @param {string} folder - The folder path in R2
 * @param {object} options - Additional options (fileFilter, limits, etc.)
 * @returns {multer.Multer}
 */
function createR2Multer(folder, options = {}) {
    const storage = multer.memoryStorage(); // Store in memory before uploading to R2

    const fileFilter = options.fileFilter || ((req, file, cb) => {
        // Default: allow common document and image types
        const allowedMimes = [
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'image/jpeg',
            'image/jpg',
            'image/png',
            'image/webp',
            'image/gif',
            'text/plain',
            'application/zip',
            'application/x-zip-compressed',
        ];

        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        const mime = String(file.mimetype || '').toLowerCase().trim();
        const defaultExtensions = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.txt', '.zip'];
        const allowedExtensions = (options.allowedExtensions || defaultExtensions).map(e => e.toLowerCase());
        const genericMimes = ['', 'application/octet-stream', 'binary/octet-stream', 'application/download', 'application/force-download'];

        if (options.allowedMimeTypes) {
            const normalizedAllowedMimes = options.allowedMimeTypes.map(m => m.toLowerCase());
            if (normalizedAllowedMimes.includes(mime) || (allowedExtensions.includes(ext) && (genericMimes.includes(mime) || Boolean(options.allowedExtensions)))) {
                cb(null, true);
            } else {
                cb(new Error(`Invalid file type (${file.mimetype || ext || 'unknown'}). Allowed formats: ${allowedExtensions.join(', ')}`));
            }
        } else if (allowedMimes.includes(mime) || allowedExtensions.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type. Only documents and images are allowed.'));
        }
    });

    return multer({
        storage,
        fileFilter,
        limits: options.limits || { fileSize: 10 * 1024 * 1024 }, // Default: 10MB
    });
}

/**
 * Middleware to upload file to R2 after multer processes it
 * @param {string} folder - The folder path in R2
 * @param {string} fieldName - The field name from the form (default: 'file')
 * @returns {Function} Express middleware
 */
function uploadR2Middleware(folder, fieldName = 'file') {
    return async (req, res, next) => {
        try {
            const file = req.file;
            
            if (!file) {
                return next();
            }

            const resolvedMime = resolveDocumentMimeType(file.mimetype, file.originalname);
            const result = await uploadToR2(
                file.buffer,
                folder,
                file.originalname,
                resolvedMime
            );

            // Attach R2 info to request for downstream use
            req.r2File = {
                ...result,
                originalName: file.originalname,
                mimeType: resolvedMime,
                size: file.size,
            };

            next();
        } catch (error) {
            console.error('❌ R2 upload middleware error:', error);
            return res.status(500).json({ 
                message: 'Failed to upload file to storage', 
                error: error.message 
            });
        }
    };
}

/**
 * Middleware to upload multiple files to R2
 * @param {string} folder - The folder path in R2
 * @param {string} fieldName - The field name from the form (default: 'files')
 * @returns {Function} Express middleware
 */
function uploadMultipleR2Middleware(folder, fieldName = 'files') {
    return async (req, res, next) => {
        try {
            const files = req.files;
            
            if (!files || files.length === 0) {
                return next();
            }

            const uploadPromises = files.map(file => {
                const resolvedMime = resolveDocumentMimeType(file.mimetype, file.originalname);
                return uploadToR2(file.buffer, folder, file.originalname, resolvedMime);
            });

            const results = await Promise.all(uploadPromises);

            // Attach R2 info to request
            req.r2Files = results.map((result, index) => ({
                ...result,
                originalName: files[index].originalname,
                mimeType: resolveDocumentMimeType(files[index].mimetype, files[index].originalname),
                size: files[index].size,
            }));

            next();
        } catch (error) {
            console.error('❌ R2 multiple upload middleware error:', error);
            return res.status(500).json({ 
                message: 'Failed to upload files to storage', 
                error: error.message 
            });
        }
    };
}

/**
 * Extract R2 key from URL
 * @param {string} url - The R2 file URL
 * @returns {string|null} - The extracted key or null
 */
function extractKeyFromUrl(url) {
    if (!url) return null;
    
    try {
        // Handle both custom domain and R2 URLs
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        
        // Remove leading slash
        return pathname.startsWith('/') ? pathname.substring(1) : pathname;
    } catch (error) {
        console.error('Error extracting key from URL:', error);
        return null;
    }
}

const MIME_BY_EXT = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.txt': 'text/plain; charset=utf-8',
    '.zip': 'application/zip',
};

function resolveDocumentMimeType(storedMime, filename) {
    const ext = path.extname(String(filename || '')).toLowerCase();
    const mapped = MIME_BY_EXT[ext];
    if (storedMime && storedMime !== 'application/octet-stream') {
        return storedMime;
    }
    return mapped || storedMime || 'application/octet-stream';
}

function buildContentDisposition(disposition, filename) {
    const safeName = String(filename || 'document').replace(/[\r\n"]/g, '_');
    return `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
}

function resolveDocumentR2Key(document) {
    if (!document) return null;
    let r2Key = document.r2Key || null;
    if (!r2Key && /^https?:\/\//i.test(String(document.filepath || ''))) {
        r2Key = extractKeyFromUrl(document.filepath);
    }
    if (r2Key && R2_BUCKET && r2Key.startsWith(`${R2_BUCKET}/`)) {
        r2Key = r2Key.slice(R2_BUCKET.length + 1);
    }
    return r2Key || null;
}

async function getDocumentPreviewPayload(document, { expiresIn = 900 } = {}) {
    const fallbackName = document?.filepath ? path.basename(String(document.filepath).split('?')[0]) : 'document';
    const filename = document?.filename || fallbackName || 'document';
    const mimeType = resolveDocumentMimeType(document?.mimetype, filename);
    const r2Key = resolveDocumentR2Key(document);

    if (r2Key && isR2Configured()) {
        try {
            const url = await getSignedUrlForR2(r2Key, expiresIn, {
                responseContentType: mimeType,
                responseContentDisposition: buildContentDisposition('inline', filename),
            });
            return { direct: true, url, mimetype: mimeType, filename };
        } catch (err) {
            console.warn(`R2 presign failed for key "${r2Key}":`, err.message);
        }
    }
    return { direct: false, url: null, mimetype: mimeType, filename };
}

/**
 * Stream a stored document (Cloudflare R2 first, optional local filesystem fallback)
 * directly through the Express response using streaming pipe when available.
 */
async function streamStoredDocument(res, document, { disposition = 'inline', resolveLocalPath } = {}) {
    const fallbackName = document.filepath ? path.basename(String(document.filepath).split('?')[0]) : 'document';
    const filename = document.filename || fallbackName || 'document';
    const mimeType = resolveDocumentMimeType(document.mimetype, filename);

    const r2Key = resolveDocumentR2Key(document);

    if (r2Key && isR2Configured()) {
        try {
            const command = new GetObjectCommand({
                Bucket: R2_BUCKET,
                Key: r2Key,
            });
            const r2Response = await r2Client.send(command);
            res.setHeader('Content-Type', mimeType);
            res.setHeader('Content-Disposition', buildContentDisposition(disposition, filename));
            if (r2Response.ContentLength) {
                res.setHeader('Content-Length', r2Response.ContentLength);
            }
            res.setHeader('Cache-Control', 'private, max-age=3600');

            if (r2Response.Body && typeof r2Response.Body.pipe === 'function') {
                return r2Response.Body.pipe(res);
            }
            if (typeof r2Response.Body?.transformToByteArray === 'function') {
                const byteArray = await r2Response.Body.transformToByteArray();
                const buffer = Buffer.from(byteArray);
                res.setHeader('Content-Length', buffer.length);
                return res.send(buffer);
            }
        } catch (r2Err) {
            console.warn(`R2 read failed for key "${r2Key}":`, r2Err.message);
            // Fall through to local path check if legacy file also exists locally
        }
    }

    const absFilePath = typeof resolveLocalPath === 'function' ? resolveLocalPath(document.filepath) : null;
    if (!absFilePath || !fs.existsSync(absFilePath)) {
        return res.status(404).json({ message: 'File not found' });
    }

    const stat = fs.statSync(absFilePath);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', buildContentDisposition(disposition, filename));
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return fs.createReadStream(absFilePath).pipe(res);
}

module.exports = {
    uploadToR2,
    deleteFromR2,
    getSignedUrlForR2,
    getBufferFromR2,
    fileExistsInR2,
    createR2Multer,
    uploadR2Middleware,
    uploadMultipleR2Middleware,
    extractKeyFromUrl,
    resolveDocumentMimeType,
    resolveDocumentR2Key,
    getDocumentPreviewPayload,
    streamStoredDocument,
};
