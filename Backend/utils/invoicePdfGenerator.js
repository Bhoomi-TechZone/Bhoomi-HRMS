const PDFDocument = require('pdfkit');
const { uploadToR2 } = require('./cloudflareStorage');

/**
 * Generate Invoice PDF and upload to R2
 * @param {Object} invoice - Invoice document from database
 * @returns {Promise<{url: string, key: string}>}
 */
async function generateInvoicePdf(invoice) {
    return new Promise(async (resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 50, size: 'A4' });
            const chunks = [];

            // Collect PDF data
            doc.on('data', chunk => chunks.push(chunk));
            doc.on('end', async () => {
                try {
                    const pdfBuffer = Buffer.concat(chunks);
                    
                    // Generate filename
                    const filename = `${invoice.invoiceNo.replace(/\//g, '-')}.pdf`;
                    
                    // Upload to R2
                    const result = await uploadToR2(
                        pdfBuffer,
                        'invoices',
                        filename,
                        'application/pdf'
                    );
                    
                    resolve(result);
                } catch (uploadError) {
                    reject(uploadError);
                }
            });

            // Company details
            const companyName = 'BHOOMI TECHZONE PRIVATE LIMITED';
            const companyAddress = 'A-43, 3rd Floor, Sector 63, Noida (201301), Uttar Pradesh';
            const companyGSTIN = '09AAMCB0572D1ZS';
            const companyCIN = 'U55499UP2023PTC191784';
            const companyEmail = 'bhoomi.sales@bhoomitechzone.in';
            const companyPhone = '+91-XXXXXXXXXX';

            const PRIMARY_COLOR = '#2e7d32';
            const SECONDARY_COLOR = '#1b5e20';

            // Header
            doc.fontSize(20).fillColor(PRIMARY_COLOR).font('Helvetica-Bold')
                .text(companyName, 50, 50, { align: 'center' });
            
            doc.fontSize(9).fillColor('#333').font('Helvetica')
                .text(companyAddress, 50, 75, { align: 'center' })
                .text(`GSTIN: ${companyGSTIN} | CIN: ${companyCIN}`, 50, 88, { align: 'center' })
                .text(`Email: ${companyEmail} | Phone: ${companyPhone}`, 50, 101, { align: 'center' });

            // Horizontal line
            doc.moveTo(50, 120).lineTo(545, 120).strokeColor(PRIMARY_COLOR).lineWidth(2).stroke();

            // Invoice Title
            const isProforma = invoice.invoiceCategory === 'proforma';
            const invoiceTitle = isProforma ? 'PROFORMA INVOICE' : 'TAX INVOICE';
            
            doc.fontSize(18).fillColor(SECONDARY_COLOR).font('Helvetica-Bold')
                .text(invoiceTitle, 50, 135, { align: 'center' });

            let y = 170;

            // Invoice details box
            doc.fontSize(10).fillColor('#000').font('Helvetica-Bold')
                .text('Invoice No:', 50, y)
                .text('Invoice Date:', 50, y + 15)
                .text('Due Date:', 50, y + 30);
            
            doc.font('Helvetica')
                .text(invoice.invoiceNo || '—', 150, y)
                .text(invoice.invoiceDate || '—', 150, y + 15)
                .text(invoice.dueDate || '—', 150, y + 30);

            y += 60;

            // Client details
            doc.fontSize(11).fillColor(PRIMARY_COLOR).font('Helvetica-Bold')
                .text('BILL TO:', 50, y);
            
            y += 20;
            doc.fontSize(10).fillColor('#000').font('Helvetica-Bold')
                .text(invoice.clientName || '—', 50, y);
            
            y += 15;
            doc.font('Helvetica').fontSize(9);
            if (invoice.clientAddress) {
                doc.text(invoice.clientAddress, 50, y);
                y += 12;
            }
            if (invoice.clientCity || invoice.clientPostalCode || invoice.clientState) {
                doc.text(`${invoice.clientCity || ''} ${invoice.clientPostalCode || ''} ${invoice.clientState || ''}`.trim(), 50, y);
                y += 12;
            }
            if (invoice.clientGstin) {
                doc.text(`GSTIN: ${invoice.clientGstin}`, 50, y);
                y += 12;
            }
            if (invoice.clientEmail) {
                doc.text(`Email: ${invoice.clientEmail}`, 50, y);
                y += 12;
            }
            if (invoice.clientPhone) {
                doc.text(`Phone: ${invoice.clientPhone}`, 50, y);
                y += 12;
            }

            y += 20;

            // Items table
            const tableTop = y;
            const tableHeaders = ['Description', 'HSN/SAC', 'Qty', 'Rate', 'Discount', 'Amount'];
            const colWidths = [210, 70, 40, 70, 60, 70];
            let xPos = 50;

            // Table header
            doc.rect(50, tableTop, 495, 25).fill('#f0f0f0');
            doc.fillColor('#000').font('Helvetica-Bold').fontSize(10);
            
            tableHeaders.forEach((header, i) => {
                doc.text(header, xPos + 5, tableTop + 8, { width: colWidths[i] - 10, align: i > 1 ? 'center' : 'left' });
                xPos += colWidths[i];
            });

            // Table border
            doc.rect(50, tableTop, 495, 25).stroke();

            // Item row
            y = tableTop + 25;
            const qty = parseFloat(invoice.qty) || 1;
            const rate = parseFloat(invoice.rate) || 0;
            const discount = parseFloat(invoice.discount) || 0;
            const lineTotal = (rate * qty) - discount;

            doc.font('Helvetica').fontSize(9);
            xPos = 50;
            
            // Description
            doc.text(invoice.itemDescription || '—', xPos + 5, y + 5, { width: colWidths[0] - 10 });
            xPos += colWidths[0];
            
            // HSN/SAC
            doc.text(invoice.hsnSac || '9975', xPos + 5, y + 5, { width: colWidths[1] - 10, align: 'center' });
            xPos += colWidths[1];
            
            // Qty
            doc.text(String(qty), xPos + 5, y + 5, { width: colWidths[2] - 10, align: 'center' });
            xPos += colWidths[2];
            
            // Rate
            doc.text(`₹${rate.toFixed(2)}`, xPos + 5, y + 5, { width: colWidths[3] - 10, align: 'right' });
            xPos += colWidths[3];
            
            // Discount
            doc.text(`₹${discount.toFixed(2)}`, xPos + 5, y + 5, { width: colWidths[4] - 10, align: 'right' });
            xPos += colWidths[4];
            
            // Amount
            doc.text(`₹${lineTotal.toFixed(2)}`, xPos + 5, y + 5, { width: colWidths[5] - 10, align: 'right' });

            const rowHeight = Math.max(30, doc.heightOfString(invoice.itemDescription || '—', { width: colWidths[0] - 10 }) + 10);
            doc.rect(50, y, 495, rowHeight).stroke();
            
            // Draw column lines
            xPos = 50;
            tableHeaders.forEach((_, i) => {
                if (i > 0) {
                    doc.moveTo(xPos, tableTop).lineTo(xPos, y + rowHeight).stroke();
                }
                xPos += colWidths[i];
            });

            y += rowHeight + 10;

            // Totals section
            const totalsX = 350;
            doc.fontSize(10).font('Helvetica');
            
            doc.text('Subtotal:', totalsX, y, { width: 120 })
                .text(`₹${lineTotal.toFixed(2)}`, totalsX + 120, y, { width: 70, align: 'right' });
            y += 15;

            // GST calculation
            const gstRate = parseFloat(invoice.gstRate) || 0;
            if (gstRate > 0 && invoice.gstType !== 'none') {
                if (invoice.gstType === 'cgst_sgst') {
                    const cgst = Math.round(lineTotal * (gstRate / 200));
                    const sgst = Math.round(lineTotal * (gstRate / 200));
                    
                    doc.text(`CGST (${gstRate/2}%):`, totalsX, y, { width: 120 })
                        .text(`₹${cgst.toFixed(2)}`, totalsX + 120, y, { width: 70, align: 'right' });
                    y += 15;
                    
                    doc.text(`SGST (${gstRate/2}%):`, totalsX, y, { width: 120 })
                        .text(`₹${sgst.toFixed(2)}`, totalsX + 120, y, { width: 70, align: 'right' });
                    y += 15;
                } else if (invoice.gstType === 'igst') {
                    const igst = Math.round(lineTotal * (gstRate / 100));
                    
                    doc.text(`IGST (${gstRate}%):`, totalsX, y, { width: 120 })
                        .text(`₹${igst.toFixed(2)}`, totalsX + 120, y, { width: 70, align: 'right' });
                    y += 15;
                }
            }

            // Grand total
            doc.rect(totalsX, y - 5, 195, 25).fill('#f0f0f0');
            doc.fillColor('#000').font('Helvetica-Bold').fontSize(11)
                .text('Grand Total:', totalsX + 5, y + 3, { width: 120 })
                .text(`₹${(invoice.totalAmount || 0).toFixed(2)}`, totalsX + 120, y + 3, { width: 65, align: 'right' });
            doc.rect(totalsX, y - 5, 195, 25).stroke();

            y += 35;

            // Payment details
            if (invoice.advanceAmount && parseFloat(invoice.advanceAmount) > 0) {
                doc.font('Helvetica').fontSize(9);
                doc.text(`Advance Paid: ₹${parseFloat(invoice.advanceAmount).toFixed(2)}`, totalsX, y);
                y += 12;
                doc.text(`Balance Due: ₹${(invoice.dueAmount || 0).toFixed(2)}`, totalsX, y);
                y += 20;
            }

            // Terms and conditions
            if (y < 650) {
                doc.fontSize(10).fillColor(PRIMARY_COLOR).font('Helvetica-Bold')
                    .text('Terms & Conditions:', 50, y);
                y += 15;
                
                doc.fontSize(8).fillColor('#333').font('Helvetica');
                const terms = invoice.additionalTerms && invoice.additionalTerms.length > 0 
                    ? invoice.additionalTerms 
                    : [
                        'Payment is due within 15 days from invoice date',
                        'Please make payment via bank transfer to the account details provided',
                        'All disputes subject to Noida jurisdiction only'
                    ];
                
                terms.forEach(term => {
                    doc.text(`• ${term}`, 50, y, { width: 495 });
                    y += 12;
                });
            }

            // Footer
            const footerY = 750;
            doc.fontSize(8).fillColor('#666').font('Helvetica')
                .text('Thank you for your business!', 50, footerY, { align: 'center', width: 495 })
                .text('This is a computer generated invoice and does not require a signature', 50, footerY + 12, { align: 'center', width: 495 });

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
}

module.exports = { generateInvoicePdf };
