const PDFDocument = require('pdfkit');
const { uploadToR2 } = require('./cloudflareStorage');
const path = require('path');
const fs = require('fs');

/**
 * Generate Asset Handover Form PDF and upload to R2
 * @param {Object} asset - Asset document from database
 * @param {Object} employee - Employee user object
 * @param {Object} issuer - Issuer/assignedBy user object
 * @returns {Promise<{url: string, key: string}>}
 */
async function generateAssetFormPdf(asset, employee, issuer) {
    return new Promise(async (resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 40, size: 'A4' });
            const chunks = [];

            // Collect PDF data
            doc.on('data', chunk => chunks.push(chunk));
            doc.on('end', async () => {
                try {
                    const pdfBuffer = Buffer.concat(chunks);
                    
                    // Generate filename
                    const empId = employee?.employeeId || employee?.username || 'EMP';
                    const assetCode = asset.assetId || 'ASSET';
                    const date = new Date().toISOString().split('T')[0];
                    const filename = `${assetCode}-${empId}-${date}.pdf`;
                    
                    // Upload to R2
                    const result = await uploadToR2(
                        pdfBuffer,
                        'asset-forms',
                        filename,
                        'application/pdf'
                    );
                    
                    resolve(result);
                } catch (uploadError) {
                    reject(uploadError);
                }
            });

            const pageW = doc.page.width;
            const pageH = doc.page.height;
            const margin = 40;
            const contentW = pageW - margin * 2;

            const GREEN = '#2e7d32';
            const GREEN_DARK = '#1b5e20';

            // Try to load logo
            let logoPath = path.join(__dirname, '..', 'assets', 'logo.png');
            if (!fs.existsSync(logoPath)) {
                logoPath = path.join(__dirname, '..', '..', 'Frontend', 'public', 'logo.png');
            }
            const hasLogo = fs.existsSync(logoPath);

            // Draw border
            doc.rect(20, 20, pageW - 40, pageH - 40).lineWidth(2.5).strokeColor(GREEN).stroke();

            // Header with logo
            if (hasLogo) {
                doc.image(logoPath, margin + 5, 30, { width: 100, height: 35 });
            }

            const companyName = 'BHOOMI TECHZONE PRIVATE LIMITED';
            const companyWebsite = 'www.bhoomitechzone.in';
            const companyEmail = 'bhoomi.sales@bhoomitechzone.in';
            const companyGSTIN = '09AAMCB0572D1ZS';
            const companyCIN = 'U55499UP2023PTC191784';
            const companyAddress = 'A-43, 3rd Floor, Sector 63, Noida (201301), Uttar Pradesh';

            const headerRightX = pageW - margin - 5;
            doc.fontSize(9).fillColor(GREEN_DARK).font('Helvetica-Bold')
                .text(companyName, margin + 100, 32, { width: headerRightX - margin - 100, align: 'right' });
            doc.fontSize(7).fillColor('#333').font('Helvetica')
                .text(`${companyWebsite} | ${companyEmail}`, margin + 100, 44, { width: headerRightX - margin - 100, align: 'right' })
                .text(`GSTIN: ${companyGSTIN}  |  CIN: ${companyCIN}`, margin + 100, 53, { width: headerRightX - margin - 100, align: 'right' })
                .text(`Registered Office: ${companyAddress}`, margin + 100, 62, { width: headerRightX - margin - 100, align: 'right' });

            // Green line under header
            doc.moveTo(margin, 78).lineTo(pageW - margin, 78).lineWidth(1.5).strokeColor(GREEN).stroke();

            // Main Title
            doc.fontSize(15).fillColor('#000000').font('Helvetica-Bold')
                .text('ASSET HANDOVER ACKNOWLEDGEMENT FORM', margin, 95, { align: 'center' });
            
            doc.moveTo(margin + 100, 113).lineTo(pageW - margin - 100, 113).lineWidth(1.5).strokeColor('#000000').stroke();

            let y = 130;

            // Employee Details Section
            doc.fontSize(12.5).fillColor('#2b6cb0').font('Helvetica-Bold')
                .text('Employee Details', margin, y);
            y += 18;

            const empName = employee 
                ? `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.username || '—'
                : '—';
            const empId = employee?.employeeId || (employee?.username ? `@${employee.username}` : '—');
            const empDesignation = employee?.designation || employee?.role?.name || employee?.role || '—';
            const empJoiningDate = employee?.joiningDate 
                ? new Date(employee.joiningDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : '—';

            doc.fontSize(10).fillColor('#000').font('Helvetica');
            doc.text('Employee Name:', margin, y, { continued: true }).font('Helvetica-Bold').text(`  ${empName}`);
            y += 15;
            doc.font('Helvetica').text('Employee ID:', margin, y, { continued: true }).font('Helvetica-Bold').text(`  ${empId}`);
            y += 15;
            doc.font('Helvetica').text('Designation:', margin, y, { continued: true }).font('Helvetica').text(`  ${empDesignation}`);
            y += 15;
            doc.font('Helvetica').text('Date of Joining:', margin, y, { continued: true }).font('Helvetica').text(`  ${empJoiningDate}`);
            
            y += 25;

            // Asset Details Section
            doc.fontSize(12.5).fillColor('#2b6cb0').font('Helvetica-Bold')
                .text('Asset Details', margin, y);
            y += 18;

            const assetType = asset.assetType || 'Asset';
            const assetName = asset.assetName || asset.brandName || '—';
            const assetCode = asset.assetId || '—';
            const condition = asset.condition || 'Good';

            doc.fontSize(10).fillColor('#000').font('Helvetica');
            doc.text('Asset Code:', margin, y, { continued: true }).font('Helvetica-Bold').fillColor('#166534').text(`  ${assetCode}`);
            y += 15;
            doc.fillColor('#000').font('Helvetica').text('Asset Type:', margin, y, { continued: true }).font('Helvetica-Bold').text(`  ${assetType}`);
            y += 15;
            doc.font('Helvetica').text('Asset Name/Brand:', margin, y, { continued: true }).font('Helvetica-Bold').text(`  ${assetName}`);
            y += 15;

            // Additional fields based on asset type
            if (asset.model) {
                doc.font('Helvetica').text('Model:', margin, y, { continued: true }).font('Helvetica').text(`  ${asset.model}`);
                y += 15;
            }
            if (asset.serialNumber) {
                doc.font('Helvetica').text('Serial Number:', margin, y, { continued: true }).font('Helvetica').text(`  ${asset.serialNumber}`);
                y += 15;
            }
            if (asset.imei1) {
                doc.font('Helvetica').text('IMEI 1:', margin, y, { continued: true }).font('Helvetica').text(`  ${asset.imei1}`);
                y += 15;
            }
            if (asset.imei2) {
                doc.font('Helvetica').text('IMEI 2:', margin, y, { continued: true }).font('Helvetica').text(`  ${asset.imei2}`);
                y += 15;
            }
            if (asset.simNumber) {
                doc.font('Helvetica').text('SIM Number:', margin, y, { continued: true }).font('Helvetica').text(`  ${asset.simNumber}`);
                y += 15;
            }
            
            doc.font('Helvetica').text('Condition:', margin, y, { continued: true }).font('Helvetica').text(`  ${condition}`);
            y += 25;

            // Handover Details
            doc.fontSize(12.5).fillColor('#2b6cb0').font('Helvetica-Bold')
                .text('Handover Details', margin, y);
            y += 18;

            const assignedDate = asset.assignedDate 
                ? new Date(asset.assignedDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

            const issuerName = issuer
                ? `${issuer.firstName || ''} ${issuer.lastName || ''}`.trim() || issuer.username || 'HR Department'
                : 'HR Department';

            doc.fontSize(10).fillColor('#000').font('Helvetica');
            doc.text('Handover Date:', margin, y, { continued: true }).font('Helvetica').text(`  ${assignedDate}`);
            y += 15;
            doc.font('Helvetica').text('Issued By:', margin, y, { continued: true }).font('Helvetica-Bold').text(`  ${issuerName}`);
            y += 25;

            // Acknowledgement Text
            doc.fontSize(11).fillColor('#2b6cb0').font('Helvetica-Bold')
                .text('Acknowledgement', margin, y);
            y += 18;

            const ackText = asset.acknowledgementText || 
                `I, ${empName}, hereby acknowledge the receipt of the above-mentioned asset(s) in good working condition. I agree to use the asset(s) responsibly for official purposes only and return them upon request or at the time of leaving the organization.`;

            doc.fontSize(9).fillColor('#333').font('Helvetica')
                .text(ackText, margin, y, { width: contentW, align: 'justify', lineGap: 2 });
            
            y += doc.heightOfString(ackText, { width: contentW, align: 'justify', lineGap: 2 }) + 25;

            // Signatures section
            if (y > 600) {
                doc.addPage();
                y = 100;
            }

            const sigY = y;
            const col1X = margin;
            const col2X = margin + (contentW / 2) + 20;

            // Issuer Signature
            doc.fontSize(10).fillColor('#000').font('Helvetica-Bold')
                .text('Issued By:', col1X, sigY);
            
            if (asset.issuerSignature) {
                try {
                    // If it's a base64 image
                    if (asset.issuerSignature.startsWith('data:image')) {
                        const base64Data = asset.issuerSignature.split(',')[1];
                        const imgBuffer = Buffer.from(base64Data, 'base64');
                        doc.image(imgBuffer, col1X, sigY + 15, { width: 120, height: 50, fit: [120, 50] });
                    }
                } catch (err) {
                    console.error('Error adding issuer signature:', err);
                }
            }
            
            doc.fontSize(9).fillColor('#333').font('Helvetica')
                .text(issuerName, col1X, sigY + 70, { width: 150 })
                .text(assignedDate, col1X, sigY + 82, { width: 150 });

            // Receiver Signature
            doc.fontSize(10).fillColor('#000').font('Helvetica-Bold')
                .text('Received By:', col2X, sigY);
            
            if (asset.signature) {
                try {
                    // If it's a base64 image
                    if (asset.signature.startsWith('data:image')) {
                        const base64Data = asset.signature.split(',')[1];
                        const imgBuffer = Buffer.from(base64Data, 'base64');
                        doc.image(imgBuffer, col2X, sigY + 15, { width: 120, height: 50, fit: [120, 50] });
                    }
                } catch (err) {
                    console.error('Error adding receiver signature:', err);
                }
            }
            
            const signedDate = asset.signedAt 
                ? new Date(asset.signedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : assignedDate;

            doc.fontSize(9).fillColor('#333').font('Helvetica')
                .text(empName, col2X, sigY + 70, { width: 150 })
                .text(signedDate, col2X, sigY + 82, { width: 150 });

            // Footer
            const footerY = pageH - 55;
            doc.moveTo(margin, footerY).lineTo(pageW - margin, footerY).lineWidth(1).strokeColor(GREEN).stroke();
            
            doc.fontSize(7).fillColor('#333').font('Helvetica')
                .text('Bhoomi Techzone Pvt. Ltd. | Noida Sector 63 | bhoomi.sales@bhoomitechzone.in | www.bhoomitechzone.in', 
                    margin, footerY + 8, { align: 'center', width: contentW });

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
}

module.exports = { generateAssetFormPdf };
