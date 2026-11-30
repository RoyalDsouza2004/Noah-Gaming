import PDFDocument from 'pdfkit';

/**
 * Professional PDF Receipt Generator using PDFKit
 * Generates an executive, branded, vector A4 PDF receipt for NOAH GAMING
 */
export async function generatePdfReceipt(receipt) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        info: {
          Title: `BAJAGOLI ESPORTS LOUNGE Receipt - ${receipt.receiptNumber || 'RECEIPT'}`,
          Author: 'NOAH GAMING • BAJAGOLI ESPORTS LOUNGE',
          Subject: 'Official Booking & Payment Receipt',
          Keywords: 'Gaming, Receipt, Noah Gaming, Bajagoli Esports Lounge',
        },
      });

      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => {
        const finalBuffer = Buffer.concat(buffers);
        if (!finalBuffer || finalBuffer.length < 100) {
          return reject(new Error('Generated PDF buffer is unexpectedly empty.'));
        }
        resolve(finalBuffer);
      });
      doc.on('error', (err) => reject(err));

      const primaryColor = '#851B2B'; // Noah Crimson
      const darkColor = '#171014';    // Deep Dark
      const grayColor = '#4B5563';    // Gray
      const lightBg = '#F9FAFB';      // Light Gray

      const pageWidth = doc.page.width;
      const leftMargin = 40;
      const contentWidth = pageWidth - leftMargin * 2;

      // 1. Top Decorative Brand Bar
      doc.rect(0, 0, pageWidth, 8).fill(primaryColor);

      // 2. Header Section (Business Information)
      let y = 26;
      doc.fontSize(20).font('Helvetica-Bold').fillColor(primaryColor).text('BAJAGOLI ESPORTS LOUNGE', leftMargin, y);
      y += 22;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(darkColor).text('NOAH GAMING  •  PLAY • CHILL • CONNECT', leftMargin, y);
      y += 12;
      doc.fontSize(7.5).font('Helvetica').fillColor('#4B5563').text('Shree Girija, 2nd Floor, Bajagoli, Karkala, Udupi, Karnataka – 574122', leftMargin, y);
      y += 11;
      doc.fontSize(7.5).font('Helvetica').fillColor('#4B5563').text('Tel: +91 8105328729 | +91 9353922505  •  support@noahclubs.in', leftMargin, y);

      // Header Right: Receipt Badge & Status
      const status = (receipt.payment?.status || receipt.receiptStatus || 'UNPAID').toUpperCase();
      const statusColor = status === 'PAID' ? '#059669' : status === 'PARTIALLY_PAID' ? '#D97706' : '#DC2626';

      doc.roundedRect(pageWidth - leftMargin - 115, 26, 115, 24, 6).fill(statusColor);
      doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#FFFFFF').text(status, pageWidth - leftMargin - 115, 33, {
        width: 115,
        align: 'center',
      });

      doc.fontSize(8).font('Helvetica-Bold').fillColor('#6B7280').text('OFFICIAL RECEIPT', pageWidth - leftMargin - 140, 56, {
        width: 140,
        align: 'right',
      });

      // Divider
      y = 92;
      doc.moveTo(leftMargin, y).lineTo(pageWidth - leftMargin, y).lineWidth(1).strokeColor('#E5E7EB').stroke();

      // 3. Receipt Metadata & Customer Information (2 Columns)
      y += 12;
      const colWidth = (contentWidth - 20) / 2;

      // Left Column: Receipt Meta Box
      doc.roundedRect(leftMargin, y, colWidth, 95, 6).fillAndStroke(lightBg, '#E5E7EB');
      let textY = y + 10;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primaryColor).text('RECEIPT INFORMATION', leftMargin + 12, textY);
      textY += 15;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Receipt No: ', leftMargin + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.receiptNumber || 'N/A');
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Booking Ref: ', leftMargin + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.session?.bookingId || receipt.bookingId || 'N/A');
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Generated: ', leftMargin + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.issuedAtIST || new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }));
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Method: ', leftMargin + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.payment?.method || 'Pay at Venue / Counter');

      // Right Column: Customer Details Box
      const rightColX = leftMargin + colWidth + 20;
      doc.roundedRect(rightColX, y, colWidth, 95, 6).fillAndStroke(lightBg, '#E5E7EB');
      textY = y + 10;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primaryColor).text('CUSTOMER DETAILS', rightColX + 12, textY);
      textY += 15;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Name: ', rightColX + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.customer?.name || 'Walk-in Guest');
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Customer ID: ', rightColX + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.customer?.customerId || receipt.customer?.id || 'N/A');
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Email: ', rightColX + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.customer?.email || 'N/A');
      textY += 13;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('Mobile: ', rightColX + 12, textY, { continued: true })
        .font('Helvetica').fillColor(grayColor).text(receipt.customer?.phone || 'N/A');

      // 4. Service Breakdown Table
      y += 110;
      const isMembership = receipt.isMembership || !!receipt.membership?.planName;

      doc.fontSize(10).font('Helvetica-Bold').fillColor(darkColor).text(
        isMembership ? 'CLUB MEMBERSHIP SPECIFICATION' : 'BOOKING & STATION DETAILS',
        leftMargin,
        y
      );
      y += 16;

      // Table Header Row
      doc.roundedRect(leftMargin, y, contentWidth, 24, 4).fill(primaryColor);
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#FFFFFF');

      if (isMembership) {
        doc.text('PLAN NAME', leftMargin + 12, y + 7, { width: 140 });
        doc.text('VALIDITY', leftMargin + 160, y + 7, { width: 90 });
        doc.text('EXPIRATION DATE (IST)', leftMargin + 260, y + 7, { width: 130 });
        doc.text('DAILY LIMIT', leftMargin + 400, y + 7, { width: 100, align: 'right' });
      } else {
        doc.text('EQUIPMENT / STATION', leftMargin + 12, y + 7, { width: 165 });
        doc.text('EXPERIENCE / TITLE', leftMargin + 185, y + 7, { width: 115 });
        doc.text('DATE & TIME (IST)', leftMargin + 305, y + 7, { width: 125 });
        doc.text('PLAYERS / TYPE', leftMargin + 435, y + 7, { width: 75, align: 'right' });
      }

      y += 24;

      // Table Body Row
      doc.rect(leftMargin, y, contentWidth, 42).fillAndStroke(lightBg, '#E5E7EB');
      doc.fontSize(8).font('Helvetica').fillColor(darkColor);

      if (isMembership) {
        const m = receipt.membership || {};
        doc.font('Helvetica-Bold').text(m.planName || 'Club Membership', leftMargin + 12, y + 14, { width: 140 });
        doc.font('Helvetica').text(`${m.validityDuration || 30} ${m.validityUnit || 'DAYS'}`, leftMargin + 160, y + 14, { width: 90 });
        doc.text(m.validTill || '30 Days from activation', leftMargin + 260, y + 14, { width: 130 });
        doc.text(m.dailyUsageLimit ? `${m.dailyUsageLimit} Mins/Day` : 'Unlimited', leftMargin + 400, y + 14, { width: 100, align: 'right' });
      } else {
        const s = receipt.session || receipt.bookingDetails || {};
        doc.font('Helvetica-Bold').text(s.deviceName || 'Gaming Station', leftMargin + 12, y + 9, { width: 165 });
        doc.font('Helvetica').fillColor('#6B7280').text(`Ref: ${s.bookingId || 'N/A'} • ${s.durationHours || 1} hr(s)`, leftMargin + 12, y + 23, { width: 165 });

        doc.font('Helvetica-Bold').fillColor(darkColor).text(s.gameTitle || 'Standard Gaming', leftMargin + 185, y + 14, { width: 115 });
        const schedDate = s.bookingDate || '';
        const schedSlot = s.timeSlot || `${s.startTime || ''} - ${s.endTime || ''}`;
        doc.font('Helvetica').text(schedDate, leftMargin + 305, y + 9, { width: 125 });
        doc.font('Helvetica').fillColor('#4B5563').text(schedSlot, leftMargin + 305, y + 22, { width: 125 });
        doc.fillColor(darkColor).text(`${s.numberOfPlayers || 1}P (${s.bookingType || 'PRIVATE'})`, leftMargin + 435, y + 14, { width: 75, align: 'right' });
      }

      // 5. Accounting Financial Summary (Right-aligned table)
      y += 58;
      const fin = receipt.financials || {};
      const finBoxWidth = 265;
      const finBoxX = pageWidth - leftMargin - finBoxWidth;

      doc.roundedRect(finBoxX, y, finBoxWidth, 136, 6).fillAndStroke(lightBg, '#E5E7EB');
      let fy = y + 12;

      const baseAmt = Number(fin.baseAmountRupees ?? fin.totalBookingAmountRupees ?? 0);
      const discAmt = Number(fin.discountRupees || 0);
      const totalAmt = Number(fin.totalBookingAmountRupees || fin.totalAmountRupees || 0);
      const paidAmt = Number(fin.totalAmountPaidRupees ?? fin.cumulativePaidRupees ?? fin.amountPaidInThisTxRupees ?? 0);
      const balance = Number(fin.balanceRemainingRupees || 0);

      doc.fontSize(8.5).font('Helvetica').fillColor(grayColor).text('Base Price:', finBoxX + 14, fy);
      doc.font('Helvetica-Bold').fillColor(darkColor).text(`INR ${baseAmt.toFixed(2)}`, finBoxX + 14, fy, { width: finBoxWidth - 28, align: 'right' });
      fy += 18;

      if (discAmt > 0) {
        doc.fontSize(8.5).font('Helvetica').fillColor('#059669').text('Membership / Discount:', finBoxX + 14, fy);
        doc.font('Helvetica-Bold').fillColor('#059669').text(`- INR ${discAmt.toFixed(2)}`, finBoxX + 14, fy, { width: finBoxWidth - 28, align: 'right' });
        fy += 18;
      }

      doc.fontSize(8.5).font('Helvetica').fillColor(grayColor).text('Total Booking Amount:', finBoxX + 14, fy);
      doc.font('Helvetica-Bold').fillColor(darkColor).text(`INR ${totalAmt.toFixed(2)}`, finBoxX + 14, fy, { width: finBoxWidth - 28, align: 'right' });
      fy += 22;

      doc.rect(finBoxX + 4, fy - 4, finBoxWidth - 8, 22).fill('#FEF2F2');
      doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text('Amount Paid:', finBoxX + 14, fy);
      doc.text(`INR ${paidAmt.toFixed(2)}`, finBoxX + 14, fy, { width: finBoxWidth - 28, align: 'right' });
      fy += 24;

      const balColor = balance > 0 ? '#DC2626' : '#059669';
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(balColor).text('Outstanding Balance:', finBoxX + 14, fy);
      doc.font('Helvetica-Bold').fillColor(balColor).text(`INR ${balance.toFixed(2)}`, finBoxX + 14, fy, { width: finBoxWidth - 28, align: 'right' });

      // Left side payment & reference notes
      const notesY = y + 8;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(darkColor).text('PAYMENT DETAILS & NOTES', leftMargin, notesY);
      doc.fontSize(7.5).font('Helvetica').fillColor(grayColor);
      let nY = notesY + 14;
      doc.text(`• Payment Status: ${status}`, leftMargin, nY);
      nY += 12;
      doc.text(`• Payment Method: ${receipt.payment?.method || 'Pay at Venue / Counter'}`, leftMargin, nY);
      nY += 12;
      doc.text(`• Transaction Ref: ${receipt.payment?.transactionReference || receipt.payment?.gatewayPaymentId || 'N/A'}`, leftMargin, nY);
      nY += 12;
      if (receipt.payment?.collectedByName) {
        doc.text(`• Front Desk Staff: ${receipt.payment.collectedByName}`, leftMargin, nY);
        nY += 12;
      }
      doc.text('• Please arrive 10 minutes before your scheduled slot time.', leftMargin, nY);
      nY += 12;
      doc.text('• All bookings are subject to BAJAGOLI ESPORTS LOUNGE house rules.', leftMargin, nY);

      // 6. Footer
      y = doc.page.height - 85;
      doc.moveTo(leftMargin, y).lineTo(pageWidth - leftMargin, y).lineWidth(0.5).strokeColor('#E5E7EB').stroke();

      y += 12;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text('BAJAGOLI ESPORTS LOUNGE • NOAH GAMING', leftMargin, y);
      y += 11;
      doc.fontSize(7).font('Helvetica').fillColor('#6B7280').text(
        'Shree Girija, 2nd Floor, Bajagoli, Karkala, Udupi, Karnataka – 574122 • +91 8105328729 | +91 9353922505 • support@noahclubs.in',
        leftMargin,
        y
      );

      // Bottom Decorative Stripe
      doc.rect(0, doc.page.height - 6, pageWidth, 6).fill(primaryColor);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
