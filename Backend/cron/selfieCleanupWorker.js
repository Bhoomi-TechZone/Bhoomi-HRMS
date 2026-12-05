/**
 * Selfie Cleanup Worker
 * 
 * This worker runs daily to clean up selfies from Cloudflare R2 that are older than 24 hours.
 * MongoDB TTL index automatically deletes Selfie documents after 24 hours.
 * This worker ensures R2 storage is also cleaned up.
 * 
 * Schedule: Runs every 6 hours
 */

require('dotenv').config();
const mongoose = require('mongoose');
const { deleteFromR2 } = require('../utils/cloudflareStorage');
const { r2Client, R2_BUCKET } = require('../config/cloudflare');
const { ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

/**
 * Clean up selfies older than 24 hours from R2
 */
async function cleanupOldSelfies() {
    console.log('\n🧹 Starting Selfie Cleanup Worker...');
    console.log(`⏰ Time: ${new Date().toLocaleString()}`);
    
    try {
        // Calculate cutoff time (24 hours ago)
        const cutoffTime = new Date();
        cutoffTime.setHours(cutoffTime.getHours() - 24);
        
        console.log(`📅 Deleting selfies older than: ${cutoffTime.toLocaleString()}`);
        
        // List all objects in selfies folder
        const listCommand = new ListObjectsV2Command({
            Bucket: R2_BUCKET,
            Prefix: 'selfies/',
        });
        
        const response = await r2Client.send(listCommand);
        
        if (!response.Contents || response.Contents.length === 0) {
            console.log('✅ No selfies found in R2 storage');
            return { deleted: 0, skipped: 0, errors: 0 };
        }
        
        console.log(`📂 Found ${response.Contents.length} selfies in R2`);
        
        // Filter objects older than 24 hours
        const objectsToDelete = [];
        let skipped = 0;
        
        for (const obj of response.Contents) {
            const fileAge = new Date() - new Date(obj.LastModified);
            const ageHours = fileAge / (1000 * 60 * 60);
            
            if (ageHours > 24) {
                objectsToDelete.push({ Key: obj.Key });
                console.log(`  🗑️  Marking for deletion: ${obj.Key} (${ageHours.toFixed(1)}h old)`);
            } else {
                skipped++;
            }
        }
        
        // Delete in batches of 1000 (R2 limit)
        let totalDeleted = 0;
        let errors = 0;
        
        if (objectsToDelete.length > 0) {
            const batchSize = 1000;
            for (let i = 0; i < objectsToDelete.length; i += batchSize) {
                const batch = objectsToDelete.slice(i, i + batchSize);
                
                try {
                    const deleteCommand = new DeleteObjectsCommand({
                        Bucket: R2_BUCKET,
                        Delete: {
                            Objects: batch,
                            Quiet: false,
                        },
                    });
                    
                    const deleteResponse = await r2Client.send(deleteCommand);
                    
                    if (deleteResponse.Deleted) {
                        totalDeleted += deleteResponse.Deleted.length;
                        console.log(`✅ Batch deleted: ${deleteResponse.Deleted.length} files`);
                    }
                    
                    if (deleteResponse.Errors && deleteResponse.Errors.length > 0) {
                        errors += deleteResponse.Errors.length;
                        console.error(`❌ Batch errors: ${deleteResponse.Errors.length}`);
                        deleteResponse.Errors.forEach(err => {
                            console.error(`   Error: ${err.Key} - ${err.Code}: ${err.Message}`);
                        });
                    }
                } catch (batchError) {
                    console.error(`❌ Batch deletion failed:`, batchError);
                    errors += batch.length;
                }
            }
        }
        
        console.log('\n📊 Selfie Cleanup Summary:');
        console.log(`   ✅ Deleted: ${totalDeleted}`);
        console.log(`   ⏭️  Skipped (< 24h): ${skipped}`);
        console.log(`   ❌ Errors: ${errors}`);
        
        return { deleted: totalDeleted, skipped, errors };
        
    } catch (error) {
        console.error('❌ Selfie cleanup failed:', error);
        throw error;
    }
}

/**
 * Run the worker if executed directly
 */
if (require.main === module) {
    (async () => {
        try {
            await cleanupOldSelfies();
            console.log('\n✅ Selfie cleanup completed successfully');
            process.exit(0);
        } catch (error) {
            console.error('\n❌ Selfie cleanup failed:', error);
            process.exit(1);
        }
    })();
}

module.exports = { cleanupOldSelfies };
