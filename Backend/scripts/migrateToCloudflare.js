/**
 * Migration Script: Move existing files from local storage to Cloudflare R2
 * 
 * This script migrates ALL document files from local uploads folder to Cloudflare R2
 * and updates the database records accordingly.
 * 
 * MIGRATES:
 * 1. Employee Documents (Document model) - ID proofs, certificates, experience letters, salary slips, etc.
 * 2. Generated Documents (GeneratedDocument model) - Offer Letters, NDAs, Exit Certificates, Experience Letters, Contracts
 * 3. Client Documents (ClientDocument model) - Client agreements, project documents
 * 4. Lead Documents (LeadDocument model) - CRM lead attachments
 * 5. Proposal Signatures (Proposal model) - Client & authorized signatures
 * 6. Invoice PDFs (Invoice model) - Generated invoice files
 * 7. Asset Forms (Asset model) - Asset assignment forms with signatures
 * 8. Leave Attachments (Leave model) - Medical certificates, leave supporting documents
 * 9. Candidate Resumes (Candidate model) - Job application resumes
 * 10. User Profile Documents (User model) - Aadhar, PAN, marksheets, graduation, QR codes, etc.
 * 
 * DOCUMENT CATEGORIES COVERED:
 * ✅ ID Proofs (Aadhar, PAN, Passport, Driving License, Voter ID)
 * ✅ Educational Certificates (Marksheets, Degrees)
 * ✅ Financial Documents (Bank Account, Salary Slips)
 * ✅ HR Letters (Offer Letter, Appointment Letter, Experience Letter, Relieving Letter, Exit Certificate)
 * ✅ Legal Documents (NDAs, Contracts, Policies)
 * ✅ Leave Documents (Medical Certificates, Leave Attachments)
 * ✅ Client Documents (Agreements, Project Files)
 * ✅ CRM Documents (Lead Attachments, Proposals)
 * ✅ Financial (Invoices, Asset Forms)
 * ✅ Recruitment (Candidate Resumes)
 * 
 * Usage: node scripts/migrateToCloudflare.js
 * 
 * IMPORTANT: 
 * - Backup your database and files before running
 * - Test on staging environment first
 * - Verify R2 credentials in .env file
 * - Check files are accessible via R2 after migration
 * - Local files are NOT deleted automatically
 */

require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { uploadToR2 } = require('../utils/cloudflareStorage');

// Import all models that have file uploads
const Document = require('../models/Document');
const GeneratedDocument = require('../models/GeneratedDocument');
const ClientDocument = require('../models/ClientDocument');
const LeadDocument = require('../models/LeadDocument');
const Proposal = require('../models/Proposal');
const Invoice = require('../models/Invoice');
const Asset = require('../models/Asset');
const Candidate = require('../models/Candidate');
const Leave = require('../models/Leave');
const User = require('../models/User');

async function migrateDocuments() {
  console.log('\n📄 Migrating Employee Documents...');
  
  const documents = await Document.find({ r2Key: { $exists: false } });
  console.log(`Found ${documents.length} documents to migrate`);
  
  let success = 0;
  let failed = 0;
  
  for (const doc of documents) {
    try {
      // Check if filepath is already a URL (R2 or external)
      if (doc.filepath && (doc.filepath.startsWith('http://') || doc.filepath.startsWith('https://'))) {
        console.log(`⚠️  Skipping ${doc.filename} - already a URL`);
        continue;
      }
      
      // Resolve the local file path
      let localPath = doc.filepath;
      if (!path.isAbsolute(localPath)) {
        localPath = path.resolve(__dirname, '..', localPath);
      }
      
      if (!fs.existsSync(localPath)) {
        console.log(`❌ File not found: ${localPath}`);
        failed++;
        continue;
      }
      
      // Read file buffer
      const fileBuffer = fs.readFileSync(localPath);
      
      // Upload to R2
      const result = await uploadToR2(
        fileBuffer,
        'documents',
        doc.filename,
        doc.mimetype || 'application/octet-stream'
      );
      
      // Update document record
      doc.filepath = result.url;
      doc.r2Key = result.key;
      await doc.save();
      
      console.log(`✅ Migrated: ${doc.filename}`);
      success++;
      
    } catch (error) {
      console.error(`❌ Error migrating ${doc.filename}:`, error.message);
      failed++;
    }
  }
  
  console.log(`\n✅ Employee documents migration complete: ${success} success, ${failed} failed`);
  return { success, failed };
}

async function migrateGeneratedDocuments() {
  console.log('\n📄 Migrating Generated Documents (Offer Letters, NDAs, etc.)...');
  
  const genDocs = await GeneratedDocument.find({ r2Key: { $exists: false } });
  console.log(`Found ${genDocs.length} generated documents to migrate`);
  
  let success = 0;
  let failed = 0;
  
  for (const doc of genDocs) {
    try {
      // Skip if already a URL
      if (doc.pdfPath && (doc.pdfPath.startsWith('http://') || doc.pdfPath.startsWith('https://'))) {
        console.log(`⚠️  Skipping ${doc.title} - already a URL`);
        continue;
      }
      
      // Resolve the local file path
      let localPath = doc.pdfPath;
      if (!localPath) {
        // Try pdfUrl
        if (doc.pdfUrl && !doc.pdfUrl.startsWith('http')) {
          localPath = path.resolve(__dirname, '..', doc.pdfUrl);
        } else {
          console.log(`⚠️  Skipping ${doc.title} - no local path`);
          continue;
        }
      }
      
      if (!path.isAbsolute(localPath)) {
        localPath = path.resolve(__dirname, '..', localPath);
      }
      
      if (!fs.existsSync(localPath)) {
        console.log(`❌ File not found: ${localPath}`);
        failed++;
        continue;
      }
      
      // Read file buffer
      const fileBuffer = fs.readFileSync(localPath);
      
      // Determine MIME type
      const ext = path.extname(localPath).toLowerCase();
      const mimeType = ext === '.docx' 
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
      
      // Upload to R2
      const fileName = `${doc.documentNumber}${ext}`;
      const result = await uploadToR2(
        fileBuffer,
        'generated-documents',
        fileName,
        mimeType
      );
      
      // Update document record
      doc.pdfPath = result.url;
      doc.pdfUrl = result.url;
      doc.r2Key = result.key;
      await doc.save();
      
      console.log(`✅ Migrated: ${doc.title}`);
      success++;
      
    } catch (error) {
      console.error(`❌ Error migrating ${doc.title}:`, error.message);
      failed++;
    }
  }
  
  console.log(`\n✅ Generated documents migration complete: ${success} success, ${failed} failed`);
  return { success, failed };
}

async function migrateClientDocuments() {
  console.log('\n📄 Migrating Client Documents...');
  
  try {
    const clientDocs = await ClientDocument.find({ r2Key: { $exists: false } });
    console.log(`Found ${clientDocs.length} client documents to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const doc of clientDocs) {
      try {
        if (doc.filepath && (doc.filepath.startsWith('http://') || doc.filepath.startsWith('https://'))) {
          console.log(`⚠️  Skipping ${doc.filename} - already a URL`);
          continue;
        }
        
        let localPath = doc.filepath;
        if (!path.isAbsolute(localPath)) {
          localPath = path.resolve(__dirname, '..', localPath);
        }
        
        if (!fs.existsSync(localPath)) {
          console.log(`❌ File not found: ${localPath}`);
          failed++;
          continue;
        }
        
        const fileBuffer = fs.readFileSync(localPath);
        
        const result = await uploadToR2(
          fileBuffer,
          'client-documents',
          doc.filename,
          doc.mimetype || 'application/octet-stream'
        );
        
        doc.filepath = result.url;
        doc.r2Key = result.key;
        await doc.save();
        
        console.log(`✅ Migrated: ${doc.filename}`);
        success++;
        
      } catch (error) {
        console.error(`❌ Error migrating ${doc.filename}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Client documents migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Client documents migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateLeadDocuments() {
  console.log('\n📄 Migrating Lead Documents...');
  
  try {
    const leadDocs = await LeadDocument.find({ r2Key: { $exists: false } });
    console.log(`Found ${leadDocs.length} lead documents to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const doc of leadDocs) {
      try {
        if (doc.filePath && (doc.filePath.startsWith('http://') || doc.filePath.startsWith('https://'))) {
          console.log(`⚠️  Skipping ${doc.fileName} - already a URL`);
          continue;
        }
        
        let localPath = doc.filePath;
        if (!path.isAbsolute(localPath)) {
          localPath = path.resolve(__dirname, '..', localPath);
        }
        
        if (!fs.existsSync(localPath)) {
          console.log(`❌ File not found: ${localPath}`);
          failed++;
          continue;
        }
        
        const fileBuffer = fs.readFileSync(localPath);
        
        // Determine MIME type from filename
        const ext = path.extname(doc.fileName).toLowerCase();
        const mimeTypes = {
          '.pdf': 'application/pdf',
          '.doc': 'application/msword',
          '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          '.xls': 'application/vnd.ms-excel'
        };
        const mimeType = mimeTypes[ext] || 'application/octet-stream';
        
        const result = await uploadToR2(
          fileBuffer,
          'lead-documents',
          doc.fileName,
          mimeType
        );
        
        doc.filePath = result.url;
        doc.r2Key = result.key;
        await doc.save();
        
        console.log(`✅ Migrated: ${doc.fileName}`);
        success++;
        
      } catch (error) {
        console.error(`❌ Error migrating ${doc.fileName}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Lead documents migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Lead documents migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateProposalSignatures() {
  console.log('\n📄 Migrating Proposal Signatures...');
  
  try {
    const proposals = await Proposal.find({
      $or: [
        { authorizedSignature: { $exists: true, $ne: null, $ne: '' }, authorizedSignatureR2Key: { $exists: false } },
        { clientSignature: { $exists: true, $ne: null, $ne: '' }, clientSignatureR2Key: { $exists: false } }
      ]
    });
    console.log(`Found ${proposals.length} proposals with signatures to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const proposal of proposals) {
      try {
        let migratedAny = false;
        
        // Migrate authorized signature
        if (proposal.authorizedSignature && !proposal.authorizedSignatureR2Key) {
          const sigPath = proposal.authorizedSignature;
          
          if (sigPath.startsWith('http://') || sigPath.startsWith('https://')) {
            console.log(`⚠️  Skipping authorized signature for ${proposal.proposalNumber} - already a URL`);
          } else {
            let localPath = path.isAbsolute(sigPath) ? sigPath : path.resolve(__dirname, '..', sigPath);
            
            if (fs.existsSync(localPath)) {
              const fileBuffer = fs.readFileSync(localPath);
              const fileName = `${proposal.proposalNumber}-authorized-sig.png`;
              
              const result = await uploadToR2(
                fileBuffer,
                'proposal-signatures',
                fileName,
                'image/png'
              );
              
              proposal.authorizedSignature = result.url;
              proposal.authorizedSignatureR2Key = result.key;
              migratedAny = true;
              console.log(`  ✅ Migrated authorized signature`);
            } else {
              console.log(`  ⚠️  Authorized signature file not found: ${localPath}`);
            }
          }
        }
        
        // Migrate client signature
        if (proposal.clientSignature && !proposal.clientSignatureR2Key) {
          const sigPath = proposal.clientSignature;
          
          if (sigPath.startsWith('http://') || sigPath.startsWith('https://')) {
            console.log(`⚠️  Skipping client signature for ${proposal.proposalNumber} - already a URL`);
          } else {
            let localPath = path.isAbsolute(sigPath) ? sigPath : path.resolve(__dirname, '..', sigPath);
            
            if (fs.existsSync(localPath)) {
              const fileBuffer = fs.readFileSync(localPath);
              const fileName = `${proposal.proposalNumber}-client-sig.png`;
              
              const result = await uploadToR2(
                fileBuffer,
                'proposal-signatures',
                fileName,
                'image/png'
              );
              
              proposal.clientSignature = result.url;
              proposal.clientSignatureR2Key = result.key;
              migratedAny = true;
              console.log(`  ✅ Migrated client signature`);
            } else {
              console.log(`  ⚠️  Client signature file not found: ${localPath}`);
            }
          }
        }
        
        if (migratedAny) {
          await proposal.save();
          console.log(`✅ Migrated signatures for: ${proposal.proposalNumber}`);
          success++;
        }
        
      } catch (error) {
        console.error(`❌ Error migrating ${proposal.proposalNumber}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Proposal signatures migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Proposal signatures migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateInvoicePDFs() {
  console.log('\n📄 Migrating Invoice PDFs...');
  
  try {
    const invoices = await Invoice.find({ 
      pdfUrl: { $exists: true, $ne: null, $ne: '' }, 
      pdfR2Key: { $exists: false } 
    });
    console.log(`Found ${invoices.length} invoices with PDFs to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const invoice of invoices) {
      try {
        if (invoice.pdfUrl.startsWith('http://') || invoice.pdfUrl.startsWith('https://')) {
          console.log(`⚠️  Skipping ${invoice.invoiceNo} - already a URL`);
          continue;
        }
        
        let localPath = invoice.pdfUrl;
        if (!path.isAbsolute(localPath)) {
          localPath = path.resolve(__dirname, '..', localPath);
        }
        
        if (!fs.existsSync(localPath)) {
          console.log(`❌ File not found: ${localPath}`);
          failed++;
          continue;
        }
        
        const fileBuffer = fs.readFileSync(localPath);
        const fileName = `${invoice.invoiceNo}.pdf`;
        
        const result = await uploadToR2(
          fileBuffer,
          'invoices',
          fileName,
          'application/pdf'
        );
        
        invoice.pdfUrl = result.url;
        invoice.pdfR2Key = result.key;
        await invoice.save();
        
        console.log(`✅ Migrated: ${invoice.invoiceNo}`);
        success++;
        
      } catch (error) {
        console.error(`❌ Error migrating ${invoice.invoiceNo}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Invoice PDFs migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Invoice PDFs migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateAssetForms() {
  console.log('\n� Migrating Asset Form PDFs...');
  
  try {
    const assets = await Asset.find({
      $or: [
        { formPdfUrl: { $exists: true, $ne: null, $ne: '' }, formPdfR2Key: { $exists: false } },
        { 'assignmentHistory.formPdfUrl': { $exists: true, $ne: null, $ne: '' } }
      ]
    });
    console.log(`Found ${assets.length} assets with forms to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const asset of assets) {
      try {
        let migratedAny = false;
        
        // Migrate main form PDF
        if (asset.formPdfUrl && !asset.formPdfR2Key) {
          if (!asset.formPdfUrl.startsWith('http')) {
            let localPath = path.isAbsolute(asset.formPdfUrl) ? asset.formPdfUrl : path.resolve(__dirname, '..', asset.formPdfUrl);
            
            if (fs.existsSync(localPath)) {
              const fileBuffer = fs.readFileSync(localPath);
              const fileName = `${asset.assetId}-form.pdf`;
              
              const result = await uploadToR2(fileBuffer, 'asset-forms', fileName, 'application/pdf');
              
              asset.formPdfUrl = result.url;
              asset.formPdfR2Key = result.key;
              migratedAny = true;
              console.log(`  ✅ Migrated main form`);
            } else {
              console.log(`  ⚠️  Main form file not found: ${localPath}`);
            }
          }
        }
        
        // Migrate assignment history forms
        if (Array.isArray(asset.assignmentHistory)) {
          for (let i = 0; i < asset.assignmentHistory.length; i++) {
            const history = asset.assignmentHistory[i];
            if (history.formPdfUrl && !history.formPdfR2Key) {
              if (!history.formPdfUrl.startsWith('http')) {
                let localPath = path.isAbsolute(history.formPdfUrl) ? history.formPdfUrl : path.resolve(__dirname, '..', history.formPdfUrl);
                
                if (fs.existsSync(localPath)) {
                  const fileBuffer = fs.readFileSync(localPath);
                  const fileName = `${asset.assetId}-history-${i}-form.pdf`;
                  
                  const result = await uploadToR2(fileBuffer, 'asset-forms', fileName, 'application/pdf');
                  
                  asset.assignmentHistory[i].formPdfUrl = result.url;
                  asset.assignmentHistory[i].formPdfR2Key = result.key;
                  migratedAny = true;
                  console.log(`  ✅ Migrated history form #${i}`);
                } else {
                  console.log(`  ⚠️  History form #${i} file not found: ${localPath}`);
                }
              }
            }
          }
        }
        
        if (migratedAny) {
          await asset.save();
          console.log(`✅ Migrated forms for: ${asset.assetId}`);
          success++;
        }
        
      } catch (error) {
        console.error(`❌ Error migrating ${asset.assetId}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Asset forms migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Asset forms migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateCandidateResumes() {
  console.log('\n📄 Migrating Candidate Resumes...');
  
  try {
    const candidates = await Candidate.find({ 
      resumeUrl: { $exists: true, $ne: null, $ne: '' }
    });
    
    // Filter for local file paths only (not external URLs)
    const localResumes = candidates.filter(c => 
      c.resumeUrl && 
      !c.resumeUrl.startsWith('http://') && 
      !c.resumeUrl.startsWith('https://')
    );
    
    console.log(`Found ${localResumes.length} local candidate resumes to migrate (${candidates.length} total)`);
    
    let success = 0;
    let failed = 0;
    let skipped = 0;
    
    for (const candidate of localResumes) {
      try {
        let localPath = candidate.resumeUrl;
        if (!path.isAbsolute(localPath)) {
          localPath = path.resolve(__dirname, '..', localPath);
        }
        
        if (!fs.existsSync(localPath)) {
          console.log(`❌ File not found: ${localPath}`);
          failed++;
          continue;
        }
        
        const fileBuffer = fs.readFileSync(localPath);
        
        // Determine MIME type from filename
        const ext = path.extname(candidate.resumeUrl).toLowerCase();
        const mimeTypes = {
          '.pdf': 'application/pdf',
          '.doc': 'application/msword',
          '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        };
        const mimeType = mimeTypes[ext] || 'application/pdf';
        
        const fileName = `${candidate.applicationId || candidate._id}-resume${ext}`;
        
        const result = await uploadToR2(
          fileBuffer,
          'candidate-resumes',
          fileName,
          mimeType
        );
        
        candidate.resumeUrl = result.url;
        // Note: Candidate model doesn't have r2Key field, but URL is updated
        await candidate.save();
        
        console.log(`✅ Migrated: ${candidate.firstName} ${candidate.lastName} (${candidate.applicationId})`);
        success++;
        
      } catch (error) {
        console.error(`❌ Error migrating resume for ${candidate.firstName} ${candidate.lastName}:`, error.message);
        failed++;
      }
    }
    
    skipped = candidates.length - localResumes.length;
    
    console.log(`\n✅ Candidate resumes migration complete: ${success} success, ${failed} failed, ${skipped} skipped (external URLs)`);
    return { success, failed, skipped };
  } catch (error) {
    console.error('❌ Candidate resumes migration failed:', error);
    return { success: 0, failed: 0, skipped: 0 };
  }
}

async function migrateLeaveAttachments() {
  console.log('\n📄 Migrating Leave Attachments...');
  
  try {
    const leaves = await Leave.find({ 
      attachmentFilePath: { $exists: true, $ne: null, $ne: '' }, 
      r2Key: { $exists: false } 
    });
    console.log(`Found ${leaves.length} leave attachments to migrate`);
    
    let success = 0;
    let failed = 0;
    
    for (const leave of leaves) {
      try {
        if (leave.attachmentFilePath.startsWith('http://') || leave.attachmentFilePath.startsWith('https://')) {
          console.log(`⚠️  Skipping Leave #${leave._id} - already a URL`);
          continue;
        }
        
        let localPath = leave.attachmentFilePath;
        if (!path.isAbsolute(localPath)) {
          localPath = path.resolve(__dirname, '..', localPath);
        }
        
        if (!fs.existsSync(localPath)) {
          console.log(`❌ File not found: ${localPath}`);
          failed++;
          continue;
        }
        
        const fileBuffer = fs.readFileSync(localPath);
        
        // Determine MIME type from filename
        const fileName = leave.attachmentFileName || path.basename(localPath);
        const ext = path.extname(fileName).toLowerCase();
        const mimeTypes = {
          '.pdf': 'application/pdf',
          '.doc': 'application/msword',
          '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.gif': 'image/gif'
        };
        const mimeType = mimeTypes[ext] || 'application/octet-stream';
        
        const result = await uploadToR2(
          fileBuffer,
          'leave-attachments',
          fileName,
          mimeType
        );
        
        leave.attachmentFilePath = result.url;
        leave.r2Key = result.key;
        await leave.save();
        
        console.log(`✅ Migrated: Leave attachment - ${fileName}`);
        success++;
        
      } catch (error) {
        console.error(`❌ Error migrating leave #${leave._id}:`, error.message);
        failed++;
      }
    }
    
    console.log(`\n✅ Leave attachments migration complete: ${success} success, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ Leave attachments migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function migrateUserProfileDocuments() {
  console.log('\n📄 Migrating User Profile Documents...');
  
  try {
    // Find users with local file paths in document fields
    const users = await User.find({
      $or: [
        { aadharCard: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { panCard: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { markSheet10: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { markSheet12: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { graduation: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { otherDocs: { $exists: true, $ne: '', $not: /^https?:\/\// } },
        { paymentQRCode: { $exists: true, $ne: '', $not: /^https?:\/\// } }
      ]
    });
    
    console.log(`Found ${users.length} users with profile documents to migrate`);
    
    let success = 0;
    let failed = 0;
    
    const documentFields = [
      { field: 'aadharCard', folder: 'user-documents/aadhar' },
      { field: 'panCard', folder: 'user-documents/pan' },
      { field: 'markSheet10', folder: 'user-documents/marksheets' },
      { field: 'markSheet12', folder: 'user-documents/marksheets' },
      { field: 'graduation', folder: 'user-documents/graduation' },
      { field: 'otherDocs', folder: 'user-documents/other' },
      { field: 'paymentQRCode', folder: 'user-documents/qr-codes' }
    ];
    
    for (const user of users) {
      let userUpdated = false;
      let migratedFields = [];
      
      for (const { field, folder } of documentFields) {
        const filePath = user[field];
        
        // Skip if empty or already a URL
        if (!filePath || filePath.startsWith('http://') || filePath.startsWith('https://')) {
          continue;
        }
        
        try {
          // Resolve local path
          let localPath = filePath;
          if (!path.isAbsolute(localPath)) {
            localPath = path.resolve(__dirname, '..', localPath);
          }
          
          if (!fs.existsSync(localPath)) {
            console.log(`  ⚠️  File not found: ${localPath}`);
            continue;
          }
          
          // Read file buffer
          const fileBuffer = fs.readFileSync(localPath);
          
          // Determine MIME type
          const ext = path.extname(localPath).toLowerCase();
          const mimeTypes = {
            '.pdf': 'application/pdf',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.gif': 'image/gif',
            '.webp': 'image/webp'
          };
          const mimeType = mimeTypes[ext] || 'application/octet-stream';
          
          // Create filename
          const fileName = `${user.employeeId}-${field}${ext}`;
          
          // Upload to R2
          const result = await uploadToR2(fileBuffer, folder, fileName, mimeType);
          
          // Update user field
          user[field] = result.url;
          userUpdated = true;
          migratedFields.push(field);
          
          console.log(`  ✅ Migrated ${field} for ${user.employeeId}`);
          
        } catch (error) {
          console.error(`  ❌ Error migrating ${field} for ${user.employeeId}:`, error.message);
        }
      }
      
      if (userUpdated) {
        await user.save();
        console.log(`✅ Migrated profile documents for: ${user.employeeId} (${user.firstName} ${user.lastName}) - ${migratedFields.join(', ')}`);
        success++;
      }
    }
    
    console.log(`\n✅ User profile documents migration complete: ${success} users migrated, ${failed} failed`);
    return { success, failed };
  } catch (error) {
    console.error('❌ User profile documents migration failed:', error);
    return { success: 0, failed: 0 };
  }
}

async function main() {
  try {
    console.log('�🚀 Starting migration to Cloudflare R2...\n');
    console.log('⚠️  This will migrate ALL document types to Cloudflare R2');
    console.log('⚠️  Ensure you have backed up your database and files before proceeding\n');
    
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB\n');
    
    // Run ALL migrations
    const docResults = await migrateDocuments();
    const genDocResults = await migrateGeneratedDocuments();
    const clientDocResults = await migrateClientDocuments();
    const leadDocResults = await migrateLeadDocuments();
    const proposalSigResults = await migrateProposalSignatures();
    const invoiceResults = await migrateInvoicePDFs();
    const assetResults = await migrateAssetForms();
    const leaveResults = await migrateLeaveAttachments();
    const candidateResults = await migrateCandidateResumes();
    const userProfileResults = await migrateUserProfileDocuments();
    
    // Summary
    console.log('\n' + '='.repeat(70));
    console.log('📊 COMPLETE MIGRATION SUMMARY');
    console.log('='.repeat(70));
    console.log(`Employee Documents:    ${docResults.success.toString().padStart(4)} ✅  ${docResults.failed.toString().padStart(4)} ❌`);
    console.log(`Generated Documents:   ${genDocResults.success.toString().padStart(4)} ✅  ${genDocResults.failed.toString().padStart(4)} ❌`);
    console.log(`                       (NDAs, Offer Letters, Experience Letters, Exit Certificates, etc.)`);
    console.log(`Client Documents:      ${clientDocResults.success.toString().padStart(4)} ✅  ${clientDocResults.failed.toString().padStart(4)} ❌`);
    console.log(`Lead Documents:        ${leadDocResults.success.toString().padStart(4)} ✅  ${leadDocResults.failed.toString().padStart(4)} ❌`);
    console.log(`Proposal Signatures:   ${proposalSigResults.success.toString().padStart(4)} ✅  ${proposalSigResults.failed.toString().padStart(4)} ❌`);
    console.log(`Invoice PDFs:          ${invoiceResults.success.toString().padStart(4)} ✅  ${invoiceResults.failed.toString().padStart(4)} ❌`);
    console.log(`Asset Forms:           ${assetResults.success.toString().padStart(4)} ✅  ${assetResults.failed.toString().padStart(4)} ❌`);
    console.log(`Leave Attachments:     ${leaveResults.success.toString().padStart(4)} ✅  ${leaveResults.failed.toString().padStart(4)} ❌`);
    console.log(`Candidate Resumes:     ${candidateResults.success.toString().padStart(4)} ✅  ${candidateResults.failed.toString().padStart(4)} ❌  ${(candidateResults.skipped || 0).toString().padStart(4)} ⏭️`);
    console.log(`User Profile Docs:     ${userProfileResults.success.toString().padStart(4)} ✅  ${userProfileResults.failed.toString().padStart(4)} ❌`);
    console.log(`                       (Aadhar, PAN, Marksheets, QR Codes, etc.)`);
    console.log('='.repeat(70));
    
    const totalSuccess = docResults.success + genDocResults.success + clientDocResults.success + 
                        leadDocResults.success + proposalSigResults.success + invoiceResults.success + 
                        assetResults.success + leaveResults.success + candidateResults.success + 
                        userProfileResults.success;
    const totalFailed = docResults.failed + genDocResults.failed + clientDocResults.failed + 
                       leadDocResults.failed + proposalSigResults.failed + invoiceResults.failed + 
                       assetResults.failed + leaveResults.failed + candidateResults.failed + 
                       userProfileResults.failed;
    
    console.log(`\nTOTAL: ${totalSuccess} files migrated successfully, ${totalFailed} failed`);
    console.log('='.repeat(70));
    
    console.log('\n✅ Migration completed!');
    console.log('\n⚠️  IMPORTANT NOTES:');
    console.log('   • Local files have NOT been deleted. Please review and delete manually if needed.');
    console.log('   • Verify files are accessible via R2 URLs before deleting local copies.');
    console.log('   • Check application functionality with migrated files.');
    console.log('   • Keep database backup until migration is fully verified.');
    
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('\n👋 Disconnected from MongoDB');
    process.exit(0);
  }
}

// Run the migration
main();
