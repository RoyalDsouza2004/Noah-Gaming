import PDFDocument from 'pdfkit';

/**
 * Professional Executive Administrative PDF Report Generator
 * Uses PDFKit to produce multi-page, formatted tabular business reports
 */
export async function generatePdfReport({
  title = 'NOAH GAMING Executive Report',
  subtitle = '',
  summaryCards = [],
  headers = [],
  rows = [],
  dateRangeStr = '',
}) {
  return new Promise((resolve, reject) => {
    try {
      const isWide = headers.length > 5;
      const doc = new PDFDocument({
        size: 'A4',
        layout: isWide ? 'landscape' : 'portrait',
        margin: 36,
        info: {
          Title: title,
          Author: 'NOAH GAMING Lounge Operations',
          Subject: 'Executive Management Report',
        },
        bufferPages: true,
      });

      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => {
        // Multi-page page numbers
        const range = doc.bufferedPageRange();
        for (let i = range.start; i < range.start + range.count; i++) {
          doc.switchToPage(i);
          const pageWidth = doc.page.width;
          const pageHeight = doc.page.height;

          // Footer line
          doc.moveTo(36, pageHeight - 30).lineTo(pageWidth - 36, pageHeight - 30).lineWidth(0.5).strokeColor('#E5E7EB').stroke();
          doc.fontSize(7.5).font('Helvetica').fillColor('#9CA3AF').text(
            'CONFIDENTIAL • NOAH GAMING Internal Business Operations',
            36,
            pageHeight - 22,
            { width: 300 }
          );
          doc.text(
            `Page ${i + 1} of ${range.count}`,
            pageWidth - 186,
            pageHeight - 22,
            { width: 150, align: 'right' }
          );
        }
        resolve(Buffer.concat(buffers));
      });
      doc.on('error', (err) => reject(err));

      const primaryColor = '#851B2B'; // Crimson
      const accentColor = '#D7FF00';
      const darkColor = '#171014';
      const grayColor = '#4B5563';
      const lightBg = '#F9FAFB';

      const pageWidth = doc.page.width;
      const leftMargin = 36;
      const contentWidth = pageWidth - leftMargin * 2;

      // 1. Top Decorative Stripe
      doc.rect(0, 0, pageWidth, 6).fill(primaryColor);

      // 2. Header
      let y = 24;
      doc.fontSize(16).font('Helvetica-Bold').fillColor(primaryColor).text('NOAH GAMING', leftMargin, y);
      y += 18;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(grayColor).text('EXECUTIVE OPERATIONS & ANALYTICS REPORT', leftMargin, y);

      // Header Right (Date & Range)
      const nowIST = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      doc.fontSize(8).font('Helvetica-Bold').fillColor(darkColor).text(title.toUpperCase(), pageWidth - leftMargin - 300, 24, {
        width: 300,
        align: 'right',
      });
      doc.fontSize(7.5).font('Helvetica').fillColor(grayColor).text(`Generated: ${nowIST} (IST)`, pageWidth - leftMargin - 300, 38, {
        width: 300,
        align: 'right',
      });
      if (dateRangeStr) {
        doc.text(`Period: ${dateRangeStr}`, pageWidth - leftMargin - 300, 50, {
          width: 300,
          align: 'right',
        });
      }

      y = 66;
      doc.moveTo(leftMargin, y).lineTo(pageWidth - leftMargin, y).lineWidth(1).strokeColor('#E5E7EB').stroke();

      // 3. Summary KPI Cards
      y += 10;
      if (summaryCards.length > 0) {
        const cardGap = 10;
        const numCards = Math.min(summaryCards.length, 5);
        const cardWidth = (contentWidth - cardGap * (numCards - 1)) / numCards;

        summaryCards.slice(0, 5).forEach((card, idx) => {
          const cx = leftMargin + idx * (cardWidth + cardGap);
          doc.roundedRect(cx, y, cardWidth, 44, 4).fillAndStroke(lightBg, '#E5E7EB');
          doc.fontSize(7).font('Helvetica-Bold').fillColor(grayColor).text(card.label.toUpperCase(), cx + 8, y + 8, {
            width: cardWidth - 16,
            ellipsis: true,
          });
          doc.fontSize(12).font('Helvetica-Bold').fillColor(primaryColor).text(String(card.value), cx + 8, y + 22, {
            width: cardWidth - 16,
            ellipsis: true,
          });
        });
        y += 54;
      }

      // 4. Tabular Data Section
      if (headers.length > 0) {
        const totalColWidth = contentWidth;
        const colW = totalColWidth / headers.length;

        // Table Header Row
        doc.roundedRect(leftMargin, y, totalColWidth, 22, 3).fill(primaryColor);
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF');
        headers.forEach((h, i) => {
          const hAlign = h.type === 'currency' || h.type === 'number' ? 'right' : 'left';
          doc.text(h.label, leftMargin + i * colW + 6, y + 6, {
            width: colW - 12,
            align: hAlign,
            ellipsis: true,
          });
        });
        y += 22;

        if (rows.length === 0) {
          doc.rect(leftMargin, y, totalColWidth, 28).fillAndStroke('#FFFFFF', '#E5E7EB');
          doc.fontSize(8.5).font('Helvetica').fillColor(grayColor).text(
            'No records found for the selected period.',
            leftMargin + 12,
            y + 9,
            { width: totalColWidth - 24, align: 'center' }
          );
          y += 28;
        }

        // Table Data Rows
        const rowHeight = 18;
        const maxY = doc.page.height - 45;

        rows.forEach((row, rowIndex) => {
          // Page break check
          if (y + rowHeight > maxY) {
            doc.addPage();
            doc.rect(0, 0, pageWidth, 6).fill(primaryColor);
            y = 30;

            // Repeat Header on new page
            doc.roundedRect(leftMargin, y, totalColWidth, 22, 3).fill(primaryColor);
            doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF');
            headers.forEach((h, i) => {
              const hAlign = h.type === 'currency' || h.type === 'number' ? 'right' : 'left';
              doc.text(h.label, leftMargin + i * colW + 6, y + 6, {
                width: colW - 12,
                align: hAlign,
                ellipsis: true,
              });
            });
            y += 22;
          }

          const isEven = rowIndex % 2 === 0;
          doc.rect(leftMargin, y, totalColWidth, rowHeight).fillAndStroke(isEven ? '#FFFFFF' : lightBg, '#F3F4F6');
          doc.fontSize(7).font('Helvetica').fillColor(darkColor);

          headers.forEach((h, i) => {
            let val = row[h.key];
            if (val === null || val === undefined) val = '-';
            else if (h.type === 'currency' && typeof val === 'number') {
              val = `₹ ${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            } else if (h.type === 'number' && typeof val === 'number') {
              val = val.toLocaleString('en-IN');
            } else {
              val = String(val);
            }

            const cAlign = h.type === 'currency' || h.type === 'number' ? 'right' : 'left';
            doc.text(val, leftMargin + i * colW + 6, y + 5, {
              width: colW - 12,
              align: cAlign,
              ellipsis: true,
            });
          });

          y += rowHeight;
        });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Generates the single Consolidated Booking Report PDF (grouped by date, daily summaries,
 * repeated table headers, non-splitting rows, page numbers, and final overall summary).
 */
export async function generateConsolidatedBookingPdf(reportData) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 32,
        info: {
          Title: 'NOAH GAMING - Consolidated Booking Report',
          Author: 'NOAH GAMING • BAJAGOLI ESPORTS LOUNGE',
          Subject: 'Consolidated Booking Report',
        },
        bufferPages: true,
      });

      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => {
        const range = doc.bufferedPageRange();
        for (let i = range.start; i < range.start + range.count; i++) {
          doc.switchToPage(i);
          const pw = doc.page.width;
          const ph = doc.page.height;
          doc.moveTo(32, ph - 26).lineTo(pw - 32, ph - 26).lineWidth(0.5).strokeColor('#E5E7EB').stroke();
          doc.fontSize(7.5).font('Helvetica').fillColor('#6B7280').text(
            'BAJAGOLI ESPORTS LOUNGE • NOAH GAMING • Consolidated Booking Report',
            32,
            ph - 19,
            { width: 420 }
          );
          doc.text(`Page ${i + 1} of ${range.count}`, pw - 182, ph - 19, { width: 150, align: 'right' });
        }
        resolve(Buffer.concat(buffers));
      });
      doc.on('error', (err) => reject(err));

      const primary = '#851B2B';
      const dark = '#171014';
      const gray = '#4B5563';
      const lightBg = '#F9FAFB';
      const left = 32;
      const pageW = doc.page.width;
      const pageH = doc.page.height;
      const contentW = pageW - left * 2;
      const bottomLimit = pageH - 36;

      const fmtInr = (paise) => {
        const num = (Number(paise) || 0) / 100;
        return `Rs.${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      };

      // Top Header
      doc.rect(0, 0, pageW, 5).fill(primary);
      let y = 18;
      doc.fontSize(15).font('Helvetica-Bold').fillColor(primary).text('NOAH GAMING', left, y);
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(dark).text('BAJAGOLI ESPORTS LOUNGE • CONSOLIDATED BOOKING REPORT', left, y + 18);

      const nowIST = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      doc.fontSize(8).font('Helvetica-Bold').fillColor(dark).text(
        `Period: ${reportData.period.startDateDisplay} to ${reportData.period.endDateDisplay} (${reportData.period.totalDays} Day${reportData.period.totalDays > 1 ? 's' : ''})`,
        pageW - left - 340,
        y,
        { width: 340, align: 'right' }
      );
      doc.fontSize(7.5).font('Helvetica').fillColor(gray).text(
        `Filters: Equip=${reportData.filters.equipment} | Type=${reportData.filters.bookingType} | Pay=${reportData.filters.paymentStatus} | Src=${reportData.filters.bookingSource}`,
        pageW - left - 440,
        y + 12,
        { width: 440, align: 'right' }
      );
      doc.text(`Generated: ${nowIST} (IST)`, pageW - left - 340, y + 23, { width: 340, align: 'right' });

      y = 56;
      doc.moveTo(left, y).lineTo(pageW - left, y).lineWidth(1).strokeColor('#E5E7EB').stroke();
      y += 10;

      const cols = [
        { label: 'Customer', w: 86, align: 'left' },
        { label: 'Equipment', w: 72, align: 'left' },
        { label: 'Booking Type', w: 68, align: 'left' },
        { label: 'Start', w: 48, align: 'left' },
        { label: 'End', w: 48, align: 'left' },
        { label: 'Duration', w: 44, align: 'left' },
        { label: 'Pl.', w: 22, align: 'center' },
        { label: 'Amount Calculation', w: 194, align: 'left' },
        { label: 'Billed', w: 64, align: 'right' },
        { label: 'Paid', w: 64, align: 'right' },
        { label: 'Pending', w: 68, align: 'right' },
      ];

      const drawTableHeader = () => {
        doc.rect(left, y, contentW, 20).fill(primary);
        doc.fontSize(7).font('Helvetica-Bold').fillColor('#FFFFFF');
        let cx = left;
        for (const c of cols) {
          doc.text(c.label, cx + 4, y + 6, { width: c.w - 8, align: c.align, ellipsis: true });
          cx += c.w;
        }
        y += 20;
      };

      const ensureSpace = (neededHeight, redrawHeader = false) => {
        if (y + neededHeight > bottomLimit) {
          doc.addPage();
          y = 28;
          if (redrawHeader) drawTableHeader();
        }
      };

      if (reportData.dailyGroups.length === 0) {
        doc.roundedRect(left, y, contentW, 34, 4).fillAndStroke(lightBg, '#E5E7EB');
        doc.fontSize(9).font('Helvetica').fillColor(gray).text(
          'No matching bookings found for the selected date range and filters.',
          left,
          y + 12,
          { width: contentW, align: 'center' }
        );
        y += 46;
      } else {
        for (const grp of reportData.dailyGroups) {
          // Ensure date heading + table header + at least 1 row stay together
          ensureSpace(64, false);

          // Date Heading
          doc.roundedRect(left, y, contentW, 20, 3).fillAndStroke('#FDF2F4', '#FBCFE8');
          doc.fontSize(9).font('Helvetica-Bold').fillColor(primary).text(
            `Date: ${grp.dateDisplay}  (${grp.dailySummary.totalBookings} Booking${grp.dailySummary.totalBookings !== 1 ? 's' : ''})`,
            left + 8,
            y + 5
          );
          y += 22;

          drawTableHeader();

          grp.bookings.forEach((b, idx) => {
            const rowH = 22;
            ensureSpace(rowH, true);
            const bg = idx % 2 === 0 ? '#FFFFFF' : lightBg;
            doc.rect(left, y, contentW, rowH).fillAndStroke(bg, '#E5E7EB');
            doc.fontSize(6.8).font('Helvetica').fillColor(dark);

            const vals = [
              b.customerName,
              b.equipmentLabel,
              b.bookingTypeLabel,
              b.startTimeDisplay,
              b.endTimeDisplay,
              b.durationLabel,
              String(b.players),
              b.calculationDisplay,
              fmtInr(b.totalBilledPaise),
              fmtInr(b.collectedPaise),
              fmtInr(b.pendingPaise),
            ];
            let cx = left;
            cols.forEach((c, i) => {
              doc.text(vals[i], cx + 4, y + 6, { width: c.w - 8, align: c.align, ellipsis: true });
              cx += c.w;
            });
            y += rowH;
          });

          // Daily Summary bar
          ensureSpace(26, false);
          const ds = grp.dailySummary;
          doc.rect(left, y, contentW, 20).fillAndStroke('#F1F5F9', '#CBD5E1');
          doc.fontSize(7.5).font('Helvetica-Bold').fillColor(dark).text(
            `Daily Summary (${grp.dateDisplay}): Bookings: ${ds.totalBookings}  |  Hours: ${ds.totalPlayingHours} hrs  |  Billed: ${fmtInr(ds.totalBilledPaise)}  |  Collected: ${fmtInr(ds.totalCollectedPaise)}  |  Pending: ${fmtInr(ds.totalPendingPaise)}`,
            left + 8,
            y + 6,
            { width: contentW - 16 }
          );
          y += 28;
        }
      }

      // Final Overall Summary
      const ov = reportData.overallSummary;
      const eqText = Object.entries(ov.equipmentBreakdown)
        .map(([k, v]) => `${k}: ${v}`)
        .join('  |  ');
      const pmEntries = Object.entries(ov.paymentMethodBreakdownPaise || {});
      const pmText =
        pmEntries.length > 0
          ? pmEntries.map(([k, v]) => `${k}: ${fmtInr(v)}`).join('  |  ')
          : 'No collected payments in selected period';

      ensureSpace(92, false);
      doc.roundedRect(left, y, contentW, 84, 4).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.rect(left, y, contentW, 20).fill(primary);
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#FFFFFF').text(
        `FINAL OVERALL SUMMARY (${reportData.period.startDateDisplay} to ${reportData.period.endDateDisplay} • ${ov.totalDays} Days)`,
        left + 10,
        y + 6
      );

      doc.fontSize(8).font('Helvetica-Bold').fillColor(dark).text(
        `Total Days: ${ov.totalDays}   |   Total Bookings: ${ov.totalBookings}   |   Total Playing Hours: ${ov.totalPlayingHours} hrs`,
        left + 10,
        y + 26
      );
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primary).text(
        `Total Billed: ${fmtInr(ov.totalBilledPaise)}     |     Total Collected: ${fmtInr(ov.totalCollectedPaise)}     |     Total Pending: ${fmtInr(ov.totalPendingPaise)}`,
        left + 10,
        y + 40
      );
      doc.fontSize(7.2).font('Helvetica').fillColor(gray).text(`Equipment Breakdown: ${eqText}`, left + 10, y + 55, {
        width: contentW - 20,
      });
      doc.text(`Payment Methods Collected: ${pmText}`, left + 10, y + 67, {
        width: contentW - 20,
      });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
