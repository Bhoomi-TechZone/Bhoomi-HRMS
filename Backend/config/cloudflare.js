const { S3Client } = require('@aws-sdk/client-s3');

/**
 * Cloudflare R2 Storage Configuration
 * R2 is S3-compatible, so we use AWS SDK v3
 */

if (!process.env.CLOUDFLARE_R2_ACCOUNT_ID || 
    !process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || 
    !process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY) {
    console.warn('⚠️  Cloudflare R2 credentials not found in environment variables. File uploads will fail.');
}

const r2Client = new S3Client({
    region: 'auto', // R2 uses 'auto' as the region
    endpoint: process.env.CLOUDFLARE_R2_ENDPOINT,
    credentials: {
        accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
    },
});

const R2_BUCKET = process.env.CLOUDFLARE_R2_BUCKET_NAME;
const R2_PUBLIC_URL = process.env.CLOUDFLARE_R2_PUBLIC_URL;

module.exports = {
    r2Client,
    R2_BUCKET,
    R2_PUBLIC_URL,
};
