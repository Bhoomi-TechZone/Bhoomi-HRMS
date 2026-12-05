/**
 * Verification Script: Check all documents before and after migration
 * 
 * This script analyzes all document storage in the database and provides
 * a comprehensive report of what needs to be migrated to Cloudflare R2.
 * 
 * Usage: node scripts/verifyMigration.js
 */

require('dotenv').config();
const mongoose = require('mongoose');

// Import all models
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

async function verifyDocuments() {
  console.log('\n📄 Employee Documents (Document Model)');
  console.log('='.repeat(70));
  
  const totalDocs = await Document.countDocuments();
  const migratedDocs = await Document.countDocuments({ r2Key: { $exists: true, $ne: null } });
  const pendingDocs = await Document.countDocuments({ 
    r2Key: { $exists: false },
    filepath: { $exists: true, $not: /^https?:\/\// }
  });
  
  console.log(`Total Documents: ${totalDocs}`);
  console.log(`Already Migrated: ${migratedDocs} ✅`);
  console.log(`Pending Migration: ${pendingDocs} ⏳`);
  
  // Show categories
  const categories = await Document.aggregate([
    { $match: { r2Key: { $exists: false } } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]);
  
  if (categories.length > 0) {
    console.log('\nPending by Category:');
    categories.forEach(cat => {
      console.log(`  ${cat._id || 'Unknown'}: ${cat.count}`);
    });
  }
  
  return { total: totalDocs, migrated: migratedDocs, pending: pendingDocs };
}

async function verifyGeneratedDocuments() {
  console.log('\n\n📄 Generated Documents (Offer Letters, NDAs, Exit Certificates, etc.)');
  console.log('='.repeat(70));
  
  const totalDocs = await GeneratedDocument.countDocuments();
  const migratedDocs = await GeneratedDocument.countDocuments({ r2Key: { $exists: true, $ne: null } });
  const pendingDocs = await GeneratedDocument.countDocuments({ 
    r2Key: { $exists: false },
    $or: [
      { pdfPath: { $exists: true, $not: /^https?:\/\// } },
      { pdfUrl: { $exists: true, $not: /^https?:\/\// } }
    ]
  });
  
  console.log(`Total Generated Documents: ${totalDocs}`);
  console.log(`Already Migrated: ${migratedDocs} ✅`);
  console.log(`Pending Migration: ${pendingDocs} ⏳`);
  
  // Show by title/type
  const types = await GeneratedDocument.aggregate([
    { $match: { r2Key: { $exists: false } } },
    { $group: { _id: '$title', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 10 }
  ]);
  
  if (types.length > 0) {
    console.log('\nPending by Type (Top 10):');
    types.forEach(type => {
      console.log(`  ${type._id || 'Unknown'}: ${type.count}`);
    });
  }
  
  return { total: totalDocs, migrated: migratedDocs, pending: pendingDocs };
}

async function verifyClientDocuments() {
  console.log('\n\n📄 Client Documents');
  console.log('='.repeat(70));
  
  const totalDocs = await ClientDocument.countDocuments();
  const migratedDocs = await ClientDocument.countDocuments({ r2Key: { $exists: true, $ne: null } });
  const pendingDocs = await ClientDocument.countDocuments({ 
    r2Key: { $exists: false },
    filepath: { $exists: true, $not: /^https?:\/\// }
  });
  
  console.log(`Total Client Documents: ${totalDocs}`);
  console.log(`Already Migrated: ${migratedDocs} ✅`);
  console.log(`Pending Migration: ${pendingDocs} ⏳`);
  
  return { total: totalDocs, migrated: migratedDocs, pending: pendingDocs };
}

async function verifyLeadDocuments() {
  console.log('\n\n📄 Lead Documents');
  console.log('='.repeat(70));
  
  const totalDocs = await LeadDocument.countDocuments();
  const migratedDocs = await LeadDocument.countDocuments({ r2Key: { $exists: true, $ne: null } });
  const pendingDocs = await LeadDocument.countDocuments({ 
    r2Key: { $exists: false },
    filePath: { $exists: true, $not: /^https?:\/\// }
  });
  
  console.log(`Total Lead Documents: ${totalDocs}`);
  console.log(`Already Migrated: ${migratedDocs} ✅`);
  console.log(`Pending Migration: ${pendingDocs} ⏳`);
  
  return { total: totalDocs, migrated: migratedDocs, pending: pendingDocs };
}

async function verifyProposalSignatures() {
  console.log('\n\n📄 Proposal Signatures');
  console.log('='.repeat(70));
  
  // Total proposals in system
  const allProposals = await Proposal.countDocuments();
  
  // Proposals with any signature (authorized OR client)
  const totalProposalsWithSigs = await Proposal.countDocuments({
    $or: [
      { authorizedSignature: { $exists: true, $ne: null, $ne: '' } },
      { clientSignature: { $exists: true, $ne: null, $ne: '' } }
    ]
  });
  
  // Proposals with migrated signatures
  const migratedProposals = await Proposal.countDocuments({
    $or: [
      { authorizedSignatureR2Key: { $exists: true, $ne: null } },
      { clientSignatureR2Key: { $exists: true, $ne: null } }
    ]
  });
  
  // Proposals with local signatures (not URLs, not migrated)
  const pendingProposals = await Proposal.countDocuments({
    $or: [
      { 
        authorizedSignature: { $exists: true, $ne: null, $ne: '', $not: /^https?:\/\// },
        authorizedSignatureR2Key: { $exists: false }
      },
      { 
        clientSignature: { $exists: true, $ne: null, $ne: '', $not: /^https?:\/\// },
        clientSignatureR2Key: { $exists: false }
      }
    ]
  });
  
  // Proposals without any signatures
  const proposalsWithoutSigs = allProposals - totalProposalsWithSigs;
  
  console.log(`Total Proposals in System: ${allProposals}`);
  console.log(`  ├─ With Signatures: ${totalProposalsWithSigs}`);
  console.log(`  │   ├─ Migrated to R2: ${migratedProposals} ✅`);
  console.log(`  │   └─ Pending Migration: ${pendingProposals} ⏳`);
  console.log(`  └─ Without Signatures: ${proposalsWithoutSigs} (not needed)`);
  
  // LIST ALL PROPOSALS WITH DETAILS
  console.log('\n📋 LISTING ALL PROPOSALS:');
  console.log('-'.repeat(70));
  
  const allProposalsList = await Proposal.find()
    .select('proposalNumber clientName status authorizedSignature clientSignature authorizedSignatureR2Key clientSignatureR2Key createdAt')
    .sort({ createdAt: -1 })
    .lean();
  
  console.log(`\nShowing all ${allProposalsList.length} proposals:\n`);
  
  allProposalsList.forEach((p, index) => {
    const hasAuth = p.authorizedSignature && p.authorizedSignature.trim() !== '';
    const hasClient = p.clientSignature && p.clientSignature.trim() !== '';
    const authMigrated = p.authorizedSignatureR2Key && p.authorizedSignatureR2Key.trim() !== '';
    const clientMigrated = p.clientSignatureR2Key && p.clientSignatureR2Key.trim() !== '';
    
    let sigStatus = '';
    if (!hasAuth && !hasClient) {
      sigStatus = 'No signatures';
    } else if (authMigrated || clientMigrated) {
      sigStatus = '✅ Migrated';
    } else if (hasAuth || hasClient) {
      const authIsUrl = hasAuth && p.authorizedSignature.startsWith('http');
      const clientIsUrl = hasClient && p.clientSignature.startsWith('http');
      if (authIsUrl || clientIsUrl) {
        sigStatus = 'Already URL';
      } else {
        sigStatus = '⏳ Needs migration';
      }
    }
    
    console.log(`${(index + 1).toString().padStart(3)}. ${p.proposalNumber?.padEnd(15) || 'N/A'.padEnd(15)} | ${(p.clientName || 'N/A').substring(0, 25).padEnd(25)} | ${(p.status || 'draft').padEnd(10)} | ${sigStatus}`);
  });
  
  console.log('\n' + '-'.repeat(70));
  console.log(`Total listed: ${allProposalsList.length} proposals`);
  
  return { total: totalProposalsWithSigs, migrated: migratedProposals, pending: pendingProposals };
}

async function verifyInvoices() {
  console.log('\n\n📄 Invoice PDFs');
  console.log('='.repeat(70));
  
  const totalInvoices = await Invoice.countDocuments({ pdfUrl: { $exists: true, $ne: null, $ne: '' } });
  const migratedInvoices = await Invoice.countDocuments({ pdfR2Key: { $exists: true, $ne: null } });
  const pendingInvoices = await Invoice.countDocuments({ 
    pdfUrl: { $exists: true, $ne: null, $ne: '', $not: /^https?:\/\// },
    pdfR2Key: { $exists: false }
  });
  
  console.log(`Total Invoices with PDFs: ${totalInvoices}`);
  console.log(`Already Migrated: ${migratedInvoices} ✅`);
  console.log(`Pending Migration: ${pendingInvoices} ⏳`);
  
  return { total: totalInvoices, migrated: migratedInvoices, pending: pendingInvoices };
}

async function verifyAssetForms() {
  console.log('\n\n📄 Asset Forms');
  console.log('='.repeat(70));
  
  const totalAssets = await Asset.countDocuments({
    $or: [
      { formPdfUrl: { $exists: true, $ne: null, $ne: '' } },
      { 'assignmentHistory.formPdfUrl': { $exists: true, $ne: null, $ne: '' } }
    ]
  });
  
  const migratedAssets = await Asset.countDocuments({
    $or: [
      { formPdfR2Key: { $exists: true, $ne: null } },
      { 'assignmentHistory.formPdfR2Key': { $exists: true, $ne: null } }
    ]
  });
  
  const pendingAssets = await Asset.countDocuments({
    $or: [
      { 
        formPdfUrl: { $exists: true, $ne: null, $ne: '', $not: /^https?:\/\// },
        formPdfR2Key: { $exists: false }
      }
    ]
  });
  
  console.log(`Total Assets with Forms: ${totalAssets}`);
  console.log(`Already Migrated: ${migratedAssets} ✅`);
  console.log(`Pending Migration: ${pendingAssets} ⏳`);
  
  return { total: totalAssets, migrated: migratedAssets, pending: pendingAssets };
}

async function verifyLeaveAttachments() {
  console.log('\n\n📄 Leave Attachments');
  console.log('='.repeat(70));
  
  const totalLeaves = await Leave.countDocuments({ attachmentFilePath: { $exists: true, $ne: null, $ne: '' } });
  const migratedLeaves = await Leave.countDocuments({ r2Key: { $exists: true, $ne: null } });
  const pendingLeaves = await Leave.countDocuments({ 
    attachmentFilePath: { $exists: true, $ne: null, $ne: '', $not: /^https?:\/\// },
    r2Key: { $exists: false }
  });
  
  console.log(`Total Leaves with Attachments: ${totalLeaves}`);
  console.log(`Already Migrated: ${migratedLeaves} ✅`);
  console.log(`Pending Migration: ${pendingLeaves} ⏳`);
  
  return { total: totalLeaves, migrated: migratedLeaves, pending: pendingLeaves };
}

async function verifyCandidateResumes() {
  console.log('\n\n📄 Candidate Resumes');
  console.log('='.repeat(70));
  
  const totalCandidates = await Candidate.countDocuments({ resumeUrl: { $exists: true, $ne: null, $ne: '' } });
  const externalUrls = await Candidate.countDocuments({ resumeUrl: { $regex: /^https?:\/\// } });
  const localFiles = totalCandidates - externalUrls;
  
  console.log(`Total Candidates with Resumes: ${totalCandidates}`);
  console.log(`External URLs (skipped): ${externalUrls} ⏭️`);
  console.log(`Local Files (need migration): ${localFiles} ⏳`);
  
  return { total: totalCandidates, migrated: externalUrls, pending: localFiles };
}

async function verifyUserProfileDocuments() {
  console.log('\n\n📄 User Profile Documents (Aadhar, PAN, Marksheets, QR Codes, etc.)');
  console.log('='.repeat(70));
  
  const fields = ['aadharCard', 'panCard', 'markSheet10', 'markSheet12', 'graduation', 'otherDocs', 'paymentQRCode'];
  
  let totalDocs = 0;
  let migratedDocs = 0;
  let pendingDocs = 0;
  
  for (const field of fields) {
    const total = await User.countDocuments({ [field]: { $exists: true, $ne: '', $ne: null } });
    const migrated = await User.countDocuments({ [field]: { $regex: /^https?:\/\// } });
    const pending = total - migrated;
    
    if (total > 0) {
      console.log(`\n${field}:`);
      console.log(`  Total: ${total}, Migrated: ${migrated} ✅, Pending: ${pending} ⏳`);
    }
    
    totalDocs += total;
    migratedDocs += migrated;
    pendingDocs += pending;
  }
  
  console.log(`\nSummary:`);
  console.log(`Total User Profile Documents: ${totalDocs}`);
  console.log(`Already Migrated: ${migratedDocs} ✅`);
  console.log(`Pending Migration: ${pendingDocs} ⏳`);
  
  return { total: totalDocs, migrated: migratedDocs, pending: pendingDocs };
}

async function main() {
  try {
    console.log('🔍 Starting Migration Verification...\n');
    
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB\n');
    
    // Run all verifications
    const docResults = await verifyDocuments();
    const genDocResults = await verifyGeneratedDocuments();
    const clientDocResults = await verifyClientDocuments();
    const leadDocResults = await verifyLeadDocuments();
    const proposalResults = await verifyProposalSignatures();
    const invoiceResults = await verifyInvoices();
    const assetResults = await verifyAssetForms();
    const leaveResults = await verifyLeaveAttachments();
    const candidateResults = await verifyCandidateResumes();
    const userProfileResults = await verifyUserProfileDocuments();
    
    // Overall Summary
    console.log('\n\n' + '='.repeat(70));
    console.log('📊 OVERALL VERIFICATION SUMMARY');
    console.log('='.repeat(70));
    
    const grandTotal = {
      total: 0,
      migrated: 0,
      pending: 0
    };
    
    const results = [
      { name: 'Employee Documents', ...docResults },
      { name: 'Generated Documents', ...genDocResults },
      { name: 'Client Documents', ...clientDocResults },
      { name: 'Lead Documents', ...leadDocResults },
      { name: 'Proposal Signatures', ...proposalResults },
      { name: 'Invoice PDFs', ...invoiceResults },
      { name: 'Asset Forms', ...assetResults },
      { name: 'Leave Attachments', ...leaveResults },
      { name: 'Candidate Resumes', ...candidateResults },
      { name: 'User Profile Documents', ...userProfileResults }
    ];
    
    results.forEach(r => {
      console.log(`${r.name.padEnd(25)} Total: ${String(r.total).padStart(4)}  Migrated: ${String(r.migrated).padStart(4)} ✅  Pending: ${String(r.pending).padStart(4)} ⏳`);
      grandTotal.total += r.total;
      grandTotal.migrated += r.migrated;
      grandTotal.pending += r.pending;
    });
    
    console.log('='.repeat(70));
    console.log(`${'GRAND TOTAL'.padEnd(25)} Total: ${String(grandTotal.total).padStart(4)}  Migrated: ${String(grandTotal.migrated).padStart(4)} ✅  Pending: ${String(grandTotal.pending).padStart(4)} ⏳`);
    console.log('='.repeat(70));
    
    const percentComplete = grandTotal.total > 0 
      ? ((grandTotal.migrated / grandTotal.total) * 100).toFixed(1)
      : 0;
    
    console.log(`\n📈 Migration Progress: ${percentComplete}% complete`);
    
    if (grandTotal.pending > 0) {
      console.log(`\n⚠️  ${grandTotal.pending} files pending migration`);
      console.log('💡 Run: node scripts/migrateToCloudflare.js');
    } else {
      console.log('\n✅ All files have been migrated to Cloudflare R2!');
    }
    
  } catch (error) {
    console.error('❌ Verification failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('\n👋 Disconnected from MongoDB');
    process.exit(0);
  }
}

// Run the verification
main();
