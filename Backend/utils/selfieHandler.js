const { uploadToR2, deleteFromR2, extractKeyFromUrl } = require('./cloudflareStorage');
const crypto = require('crypto');

/**
 * Convert base64 image to buffer
 * @param {string} base64String - Base64 encoded image (with or without data URI prefix)
 * @returns {Buffer}
 */
function base64ToBuffer(base64String) {
    // Remove data URI prefix if present (e.g., "data:image/jpeg;base64,")
    const base64Data = base64String.replace(/^data:image\/\w+;base64,/, '');
    return Buffer.from(base64Data, 'base64');
}

/**
 * Upload selfie to Cloudflare R2 with optimized settings
 * @param {string} base64Image - Base64 encoded image
 * @param {string} employeeId - Employee ID
 * @param {string} type - 'checkin' or 'checkout'
 * @returns {Promise<{url: string, key: string}>}
 */
async function uploadSelfieToR2(base64Image, employeeId, type = 'checkin') {
    try {
        // Convert base64 to buffer
        const imageBuffer = base64ToBuffer(base64Image);
        
        // Determine image format from base64 prefix
        let mimeType = 'image/jpeg';
        if (base64Image.startsWith('data:image/png')) {
            mimeType = 'image/png';
        } else if (base64Image.startsWith('data:image/webp')) {
            mimeType = 'image/webp';
        }
        
        // Generate filename with date for easy cleanup
        const date = new Date();
        const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const timestamp = Date.now();
        const randomId = crypto.randomBytes(4).toString('hex');
        const ext = mimeType === 'image/png' ? '.png' : (mimeType === 'image/webp' ? '.webp' : '.jpg');
        const fileName = `${employeeId}-${type}-${dateStr}-${timestamp}-${randomId}${ext}`;
        
        // Upload to R2 with 24hr lifecycle folder
        const result = await uploadToR2(
            imageBuffer,
            'selfies', // Folder for all selfies
            fileName,
            mimeType
        );
        
        console.log(`✅ Selfie uploaded to R2: ${result.key}`);
        
        return {
            url: result.url,
            key: result.key
        };
    } catch (error) {
        console.error('❌ Error uploading selfie to R2:', error);
        throw new Error(`Failed to upload selfie: ${error.message}`);
    }
}

/**
 * Delete selfie from R2
 * @param {string} r2Key - R2 object key
 * @returns {Promise<boolean>}
 */
async function deleteSelfieFromR2(r2Key) {
    try {
        if (!r2Key) return false;
        await deleteFromR2(r2Key);
        console.log(`✅ Selfie deleted from R2: ${r2Key}`);
        return true;
    } catch (error) {
        console.error(`❌ Error deleting selfie from R2:`, error);
        return false;
    }
}

/**
 * Process selfie upload asynchronously (non-blocking)
 * This allows the API to respond immediately while upload happens in background
 * @param {string} base64Image - Base64 encoded image
 * @param {string} employeeId - Employee ID
 * @param {string} type - 'checkin' or 'checkout'
 * @param {Object} selfieDoc - Mongoose selfie document
 * @param {string} fieldName - 'imageR2Key' or 'checkOutImageR2Key'
 */
async function processSelfiеUploadAsync(base64Image, employeeId, type, selfieDoc, fieldName) {
    try {
        const result = await uploadSelfieToR2(base64Image, employeeId, type);
        
        // Update database with R2 URL and key
        if (type === 'checkout') {
            selfieDoc.checkOutImage = result.url;
            selfieDoc.checkOutImageR2Key = result.key;
        } else {
            selfieDoc.image = result.url;
            selfieDoc.imageR2Key = result.key;
        }
        
        await selfieDoc.save();
        console.log(`✅ Selfie document updated with R2 URL for ${employeeId}`);
    } catch (error) {
        console.error(`❌ Background selfie upload failed for ${employeeId}:`, error);
        // Keep base64 in database as fallback
    }
}

module.exports = {
    base64ToBuffer,
    uploadSelfieToR2,
    deleteSelfieFromR2,
    processSelfiеUploadAsync
};
