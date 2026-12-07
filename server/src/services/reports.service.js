import {
  getRevenueAnalytics,
  getRevenueByDevice,
  getRevenueByGame,
  getBookingAnalytics,
  getDeviceUtilization,
  getGamePerformance,
  getCustomerAnalytics,
  getMembershipAnalytics,
  getReceptionistPerformance,
  getMaintenanceAnalytics,
  getFinancialPaymentReports,
  getISTDateRange,
} from './analytics.service.js';
import { getValidPaymentBookingFilter } from './revenue.service.js';
import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';
import User from '../models/User.js';
import Device from '../models/Device.js';
import Game from '../models/Game.js';
import MembershipPlan from '../models/MembershipPlan.js';
import MembershipSubscription from '../models/MembershipSubscription.js';
import DeviceMaintenance from '../models/DeviceMaintenance.js';
import GamingSession from '../models/GamingSession.js';
import ExcelJS from 'exceljs';
import { createExcelWorkbook } from './excelExport.service.js';
import { generatePdfReport, generateConsolidatedBookingPdf } from './pdfReport.service.js';
import { formatISTDate, format12HourTimeStr } from '../utils/timeSlots.js';

/**
 * Converts tabular rows and columns into RFC-4180 compliant CSV string with UTF-8 BOM.
 */
function toCSV(headers, rows) {
  const escapeCell = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const headerLine = headers.map((h) => escapeCell(h.label)).join(',');
  const rowLines = rows.map((row) =>
    headers.map((h) => escapeCell(row[h.key])).join(',')
  );

  return '\uFEFF' + [headerLine, ...rowLines].join('\r\n');
}

/**
 * Generates an executive print-ready HTML view for in-browser printing.
 */
function toPrintableHTML(title, subtitle, headers, rows, summaryCards = []) {
  const cardsHtml = summaryCards
    .map(
      (c) => `
    <div style="flex:1; min-width:180px; padding:12px; background:#111827; border:1px solid #1f2937; border-radius:8px;">
      <div style="font-size:12px; color:#9ca3af; text-transform:uppercase;">${c.label}</div>
      <div style="font-size:20px; font-weight:bold; color:#D7FF00; margin-top:4px;">${c.value}</div>
    </div>`
    )
    .join('');

  const tableHeaders = headers
    .map(
      (h) =>
        `<th style="padding:10px 12px; text-align:left; background:#111827; color:#D7FF00; font-size:12px; text-transform:uppercase; border-bottom:2px solid #851B2B;">${h.label}</th>`
    )
    .join('');

  const tableRows = rows
    .map(
      (r, idx) => `
    <tr style="background:${idx % 2 === 0 ? '#171014' : '#260D17'};">
      ${headers
        .map(
          (h) =>
            `<td style="padding:8px 12px; font-size:13px; color:#FFF4E8; border-bottom:1px solid #49202C;">${r[h.key] ?? 'N/A'}</td>`
        )
        .join('')}
    </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${title} | NOAH GAMING</title>
  <style>
    @media print {
      body { background: #fff !important; color: #000 !important; }
      .no-print { display: none !important; }
      table { width: 100% !important; border-collapse: collapse !important; }
      th, td { border: 1px solid #ccc !important; color: #000 !important; }
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #171014;
      color: #FFF4E8;
      margin: 0;
      padding: 32px;
    }
  </style>
</head>
<body>
  <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #851B2B; padding-bottom:16px;">
    <div>
      <h1 style="margin:0; font-size:24px; color:#FFF4E8;">NOAH GAMING</h1>
      <p style="margin:4px 0 0; color:#D7FF00; font-size:14px; font-weight:bold;">${title}</p>
      ${subtitle ? `<p style="margin:4px 0 0; color:#9ca3af; font-size:12px;">${subtitle}</p>` : ''}
    </div>
    <div class="no-print">
      <button onclick="window.print()" style="background:#D7FF00; color:#171014; font-weight:bold; border:none; padding:8px 16px; border-radius:6px; cursor:pointer;">
        Print / Save PDF
      </button>
    </div>
  </div>

  ${summaryCards.length > 0 ? `<div style="display:flex; gap:16px; margin:24px 0; flex-wrap:wrap;">${cardsHtml}</div>` : ''}

  <div style="margin-top:24px; overflow-x:auto;">
    <table style="width:100%; border-collapse:collapse; text-align:left;">
      <thead><tr>${tableHeaders}</tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
  </div>
</body>
</html>`;
}

/**
 * Resolves a single report dataset by name
 */
export async function generateReportData(reportType, query = {}) {
  const { range = '30d', startDate, endDate } = query;

  switch (reportType.toLowerCase()) {
    case 'revenue':
    case 'daily_revenue':
    case 'monthly_revenue':
    case 'yearly_revenue': {
      const revenueData = await getRevenueAnalytics({ range, startDate, endDate });
      const headers = [
        { key: 'date', label: 'Date (IST)' },
        { key: 'grossRupees', label: 'Gross Collections (₹)', type: 'currency' },
        { key: 'refundsRupees', label: 'Refunds (₹)', type: 'currency' },
        { key: 'netRupees', label: 'Net Collections (₹)', type: 'currency' },
        { key: 'transactions', label: 'Transactions', type: 'number' },
      ];
      const rows = (revenueData.trends || []).map((t) => ({
        date: t.date,
        grossRupees: t.grossRupees,
        refundsRupees: t.refundsRupees,
        netRupees: t.netRupees,
        transactions: t.transactions,
      }));
      const summaryCards = [
        { label: 'Gross Collections', value: `₹${revenueData.grossCollectionsRupees.toFixed(2)}` },
        { label: 'Total Refunds', value: `₹${revenueData.totalRefundsRupees.toFixed(2)}` },
        { label: 'Net Collections', value: `₹${revenueData.netCollectionsRupees.toFixed(2)}` },
        { label: 'Membership Revenue', value: `₹${revenueData.membershipRevenue?.totalRupees?.toFixed(2) || '0.00'}` },
      ];
      return {
        title: 'Revenue Analytics Report',
        sheetName: 'Revenue Summary',
        subtitle: `Date Range: ${revenueData.dateRange?.start || ''} to ${revenueData.dateRange?.end || ''}`,
        headers,
        rows,
        summaryCards,
      };
    }

    case 'bookings':
    case 'booking': {
      const { startISTStr, endISTStr } = getISTDateRange(range, startDate, endDate);
      const filter = {
        bookingDate: { $gte: startISTStr, $lte: endISTStr },
        bookingStatus: { $in: ['CONFIRMED', 'COMPLETED', 'CANCELLED'] },
      };
      if (query.status && query.status !== 'all') {
        filter.bookingStatus = query.status.toUpperCase();
      }

      const bookings = await Booking.find(filter)
        .populate('customer', 'name email phone')
        .populate('device', 'name deviceCode deviceType')
        .populate('game', 'name')
        .sort({ startAt: -1, createdAt: -1 })
        .lean();

      const headers = [
        { key: 'bookingId', label: 'Booking ID' },
        { key: 'customerName', label: 'Customer' },
        { key: 'customerPhone', label: 'Phone' },
        { key: 'customerEmail', label: 'Email' },
        { key: 'device', label: 'Station / Console' },
        { key: 'game', label: 'Game Title' },
        { key: 'bookingDate', label: 'Date (IST)' },
        { key: 'timeSlot', label: 'Time Slot' },
        { key: 'duration', label: 'Duration (Hrs)', type: 'number' },
        { key: 'bookingType', label: 'Mode' },
        { key: 'numberOfPlayers', label: 'Players', type: 'number' },
        { key: 'totalRupees', label: 'Total Value (₹)', type: 'currency' },
        { key: 'paidRupees', label: 'Amount Paid (₹)', type: 'currency' },
        { key: 'balanceRupees', label: 'Balance Due (₹)', type: 'currency' },
        { key: 'paymentStatus', label: 'Payment Status' },
        { key: 'bookingStatus', label: 'Reservation Status' },
        { key: 'source', label: 'Channel' },
      ];

      const rows = bookings.map((b) => ({
        bookingId: b.bookingId,
        customerName: b.customer?.name || 'Walk-in Guest',
        customerPhone: b.customer?.phone || 'N/A',
        customerEmail: b.customer?.email || 'N/A',
        device: b.device ? `${b.device.name} (${b.device.deviceCode})` : 'N/A',
        game: b.game?.name || b.gameTitle || 'Pool / Free Play',
        bookingDate: b.bookingDate,
        timeSlot: `${b.startTime} - ${b.endTime}`,
        duration: b.duration,
        bookingType: b.bookingType || 'SHARED',
        numberOfPlayers: b.numberOfPlayers || 1,
        totalRupees: (b.totalAmount || 0) / 100,
        paidRupees: (b.amountPaid || 0) / 100,
        balanceRupees: (b.balanceRemaining || 0) / 100,
        paymentStatus: b.paymentStatus || 'UNPAID',
        bookingStatus: b.bookingStatus,
        source: b.isWalkIn ? 'Walk-in' : 'Online',
      }));

      const summaryCards = [
        { label: 'Total Bookings', value: rows.length },
        { label: 'Confirmed', value: rows.filter((r) => r.bookingStatus === 'CONFIRMED').length },
        { label: 'Completed', value: rows.filter((r) => r.bookingStatus === 'COMPLETED').length },
        { label: 'Cancelled', value: rows.filter((r) => r.bookingStatus === 'CANCELLED').length },
      ];

      return {
        title: 'Booking Activity & Reservations Report',
        sheetName: 'Bookings',
        subtitle: `Period: ${startISTStr} to ${endISTStr}`,
        headers,
        rows,
        summaryCards,
      };
    }

    case 'devices':
    case 'device':
    case 'device_utilization': {
      const utilData = await getDeviceUtilization({ range, startDate, endDate });
      const headers = [
        { key: 'deviceCode', label: 'Device Code' },
        { key: 'deviceName', label: 'Device Name' },
        { key: 'capacity', label: 'Capacity', type: 'number' },
        { key: 'operatingHours', label: 'Operating Hrs', type: 'number' },
        { key: 'maintenanceHours', label: 'Downtime Hrs', type: 'number' },
        { key: 'availableHours', label: 'Available Hrs', type: 'number' },
        { key: 'bookedHours', label: 'Booked Hrs', type: 'number' },
        { key: 'utilizationPercentage', label: 'Utilization %', type: 'number' },
        { key: 'bookingsCount', label: 'Bookings', type: 'number' },
        { key: 'totalRevenueRupees', label: 'Revenue (₹)', type: 'currency' },
      ];

      const rows = utilData.devices.map((d) => ({
        deviceCode: d.deviceCode,
        deviceName: d.deviceName,
        capacity: d.capacity,
        operatingHours: d.operatingHours,
        maintenanceHours: d.maintenanceHours,
        availableHours: d.availableHours,
        bookedHours: d.bookedHours,
        utilizationPercentage: d.utilizationPercentage,
        bookingsCount: d.bookingsCount,
        totalRevenueRupees: d.totalRevenueRupees,
      }));

      return {
        title: 'Device Utilization & Operating Capacity Report',
        sheetName: 'Hardware Utilization',
        subtitle: `Date Range: ${utilData.dateRange?.start || ''} to ${utilData.dateRange?.end || ''}`,
        headers,
        rows,
        summaryCards: [
          {
            label: 'PS5 Station 1',
            value: `${utilData.devices.find((d) => d.deviceCode === 'PS5-01')?.utilizationPercentage || 0}%`,
          },
          {
            label: 'PS5 Station 2',
            value: `${utilData.devices.find((d) => d.deviceCode === 'PS5-02')?.utilizationPercentage || 0}%`,
          },
          {
            label: 'Pool Table',
            value: `${utilData.devices.find((d) => d.deviceCode === 'POOL-01')?.utilizationPercentage || 0}%`,
          },
        ],
      };
    }

    case 'games':
    case 'game':
    case 'game_performance': {
      const gameData = await getGamePerformance({ range, startDate, endDate });
      const headers = [
        { key: 'gameName', label: 'Game Title' },
        { key: 'isExclusive', label: 'Exclusive Title' },
        { key: 'bookingsCount', label: 'Total Bookings', type: 'number' },
        { key: 'totalHours', label: 'Total Hours', type: 'number' },
        { key: 'totalRevenueRupees', label: 'Revenue (₹)', type: 'currency' },
        { key: 'devices', label: 'Hardware Stations' },
      ];

      const rows = gameData.map((g) => ({
        gameName: g.gameName,
        isExclusive: g.isExclusive ? 'Yes (Exclusive)' : 'Standard',
        bookingsCount: g.bookingsCount,
        totalHours: g.totalHours,
        totalRevenueRupees: g.totalRevenueRupees,
        devices: g.devicesPlayedOn?.join(', ') || 'PS5',
      }));

      return {
        title: 'Game Title Performance & Hourly Usage Report',
        sheetName: 'Game Performance',
        subtitle: `Tracked across physical consoles`,
        headers,
        rows,
        summaryCards: [
          { label: 'Top Game', value: rows[0]?.gameName || 'N/A' },
          { label: 'GTA 6 Bookings', value: rows.find((r) => r.gameName?.includes('GTA 6'))?.bookingsCount || 0 },
          { label: 'GTA 6 Revenue', value: `₹${(rows.find((r) => r.gameName?.includes('GTA 6'))?.totalRevenueRupees || 0).toFixed(2)}` },
        ],
      };
    }

    case 'customers':
    case 'customer': {
      const now = new Date();
      const customers = await User.find({ role: 'customer' }).sort({ createdAt: -1 }).lean();

      // Aggregate net spend, sessions, and active memberships per customer
      const [spendAgg, sessionsAgg, activeSubCustomerIds] = await Promise.all([
        Payment.aggregate([
          { $match: { paymentStatus: { $in: ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'] } } },
          {
            $group: {
              _id: '$customer',
              totalPaise: {
                $sum: { $max: [0, { $subtract: ['$amount', { $ifNull: ['$refundedAmount', 0] }] }] },
              },
              txCount: { $sum: 1 },
            },
          },
        ]),
        Booking.aggregate([
          { $match: { bookingStatus: { $in: ['CONFIRMED', 'COMPLETED'] } } },
          { $group: { _id: '$customer', sessionCount: { $sum: 1 } } },
        ]),
        MembershipSubscription.distinct('customer', {
          status: 'ACTIVE',
          expirationDate: { $gte: now },
        }),
      ]);

      const spendMap = new Map(spendAgg.map((s) => [s._id.toString(), s]));
      const sessMap = new Map(sessionsAgg.map((s) => [s._id.toString(), s.sessionCount]));
      const activeMemberSet = new Set(activeSubCustomerIds.map((id) => id.toString()));

      const headers = [
        { key: 'name', label: 'Customer Name' },
        { key: 'email', label: 'Email' },
        { key: 'phone', label: 'Phone' },
        { key: 'registeredAt', label: 'Registered On' },
        { key: 'totalSpentRupees', label: 'Total Spend (₹)', type: 'currency' },
        { key: 'transactionsCount', label: 'Payments Count', type: 'number' },
        { key: 'sessionsCount', label: 'Gaming Sessions', type: 'number' },
        { key: 'membershipStatus', label: 'Membership Status' },
      ];

      const rows = customers.map((c) => {
        const cIdStr = c._id.toString();
        const sInfo = spendMap.get(cIdStr);
        const sCount = sessMap.get(cIdStr) || 0;
        return {
          name: c.name,
          email: c.email,
          phone: c.phone || 'N/A',
          registeredAt: new Date(c.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }),
          totalSpentRupees: sInfo ? sInfo.totalPaise / 100 : 0,
          transactionsCount: sInfo ? sInfo.txCount : 0,
          sessionsCount: sCount,
          membershipStatus: activeMemberSet.has(cIdStr) ? 'Active Member' : 'Non-Member',
        };
      });

      return {
        title: 'Customer Directory & Retention Report',
        sheetName: 'Customers',
        subtitle: `Total Registered Customers: ${customers.length}`,
        headers,
        rows,
        summaryCards: [
          { label: 'Total Customers', value: customers.length },
          { label: 'Active Members', value: rows.filter((r) => r.membershipStatus === 'Active Member').length },
          { label: 'Total Spenders', value: rows.filter((r) => r.totalSpentRupees > 0).length },
        ],
      };
    }

    case 'memberships':
    case 'membership': {
      const memData = await getMembershipAnalytics({ range, startDate, endDate });
      const subscriptions = await MembershipSubscription.find()
        .populate('customer', 'name email phone')
        .populate('membershipPlan', 'name price validityDuration validityUnit')
        .sort({ createdAt: -1 })
        .lean();

      const headers = [
        { key: 'subscriptionId', label: 'Subscription ID' },
        { key: 'customerName', label: 'Customer' },
        { key: 'customerPhone', label: 'Phone' },
        { key: 'planName', label: 'Plan Name' },
        { key: 'priceRupees', label: 'Price (₹)', type: 'currency' },
        { key: 'validity', label: 'Validity' },
        { key: 'startDate', label: 'Start Date' },
        { key: 'endDate', label: 'Expires On' },
        { key: 'status', label: 'Status' },
      ];

      const now = new Date();
      const rows = subscriptions.map((s) => {
        const effectiveStatus =
          s.status === 'ACTIVE' && s.expirationDate && new Date(s.expirationDate) < now
            ? 'EXPIRED'
            : s.status;
        return {
          subscriptionId: s.subscriptionId,
          customerName: s.customer?.name || 'N/A',
          customerPhone: s.customer?.phone || 'N/A',
          planName: s.membershipPlan?.name || 'Club Pass',
          priceRupees: (s.membershipPlan?.price || 0) / 100,
          validity: `${s.membershipPlan?.validityDuration || 30} ${s.membershipPlan?.validityUnit || 'DAYS'}`,
          startDate: s.startDate ? new Date(s.startDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A',
          endDate: s.expirationDate ? new Date(s.expirationDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A',
          status: effectiveStatus,
        };
      });

      return {
        title: 'Monthly Pass & Membership Subscriptions Report',
        sheetName: 'Memberships',
        subtitle: `Active Subscriptions: ${memData.metrics?.activeSubscriptions || 0}`,
        headers,
        rows,
        summaryCards: [
          { label: 'Active Subscriptions', value: memData.metrics?.activeSubscriptions || 0 },
          { label: 'Total Subscriptions', value: rows.length },
          { label: 'Total Revenue', value: `₹${(memData.metrics?.totalRevenueRupees || 0).toFixed(2)}` },
        ],
      };
    }

    case 'payments':
    case 'payment': {
      const { startUTC, endUTC, startISTStr, endISTStr } = getISTDateRange(range, startDate, endDate);
      const validBookingFilter = await getValidPaymentBookingFilter();
      const filter = {
        $and: [
          {
            $or: [
              { paidAt: { $gte: startUTC, $lte: endUTC } },
              { paidAt: null, createdAt: { $gte: startUTC, $lte: endUTC } },
            ],
          },
          validBookingFilter,
        ],
      };
      if (query.status && query.status !== 'all') {
        filter.paymentStatus = query.status.toUpperCase();
      }
      if (query.method && query.method !== 'all') {
        filter.paymentMethod = query.method.toUpperCase();
      }

      const payments = await Payment.find(filter)
        .populate('customer', 'name email phone')
        .populate('booking', 'bookingId')
        .populate('collectedBy', 'name')
        .sort({ paidAt: -1, createdAt: -1 })
        .lean();

      const headers = [
        { key: 'paymentId', label: 'Payment ID' },
        { key: 'receiptNumber', label: 'Receipt No' },
        { key: 'customerName', label: 'Customer' },
        { key: 'customerPhone', label: 'Phone' },
        { key: 'bookingId', label: 'Booking Ref' },
        { key: 'purpose', label: 'Purpose' },
        { key: 'gateway', label: 'Gateway' },
        { key: 'method', label: 'Method' },
        { key: 'transactionRef', label: 'Transaction Ref' },
        { key: 'amountRupees', label: 'Amount (₹)', type: 'currency' },
        { key: 'refundedRupees', label: 'Refunded (₹)', type: 'currency' },
        { key: 'status', label: 'Status' },
        { key: 'collectedBy', label: 'Staff / Gateway' },
        { key: 'createdAt', label: 'Timestamp (IST)' },
      ];

      const rows = payments.map((p) => ({
        paymentId: p.paymentId,
        receiptNumber: p.receiptNumber || 'N/A',
        customerName: p.customer?.name || 'Walk-in Guest',
        customerPhone: p.customer?.phone || 'N/A',
        bookingId: p.booking?.bookingId || 'N/A',
        purpose: p.paymentPurpose,
        gateway: p.paymentGateway,
        method: p.paymentMethod,
        transactionRef: p.transactionReference || p.gatewayOrderId || 'N/A',
        amountRupees: (p.amount || 0) / 100,
        refundedRupees: ((p.refundedAmount || 0) / 100),
        status: p.paymentStatus,
        collectedBy: p.collectedBy?.name || (p.paymentGateway === 'RAZORPAY' ? 'Razorpay Online' : 'Front Desk Counter'),
        createdAt: new Date(p.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      }));

      return {
        title: 'Financial Transaction & Payment Audit Ledger',
        sheetName: 'Payments Ledger',
        subtitle: `Date Range: ${startISTStr} to ${endISTStr}`,
        headers,
        rows,
        summaryCards: [
          { label: 'Total Transactions', value: rows.length },
          {
            label: 'Paid Count',
            value: rows.filter((r) => ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'].includes(r.status)).length,
          },
          {
            label: 'Total Collected',
            value: `₹${rows
              .filter((r) => ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'].includes(r.status))
              .reduce((sum, r) => sum + Math.max(0, r.amountRupees - r.refundedRupees), 0)
              .toFixed(2)}`,
          },
        ],
      };
    }

    case 'receptionists':
    case 'receptionist': {
      const recData = await getReceptionistPerformance({ range, startDate, endDate });
      const headers = [
        { key: 'name', label: 'Staff Name' },
        { key: 'email', label: 'Email' },
        { key: 'role', label: 'Role' },
        { key: 'bookingsCreated', label: 'Bookings Created', type: 'number' },
        { key: 'walkInsHandled', label: 'Walk-ins', type: 'number' },
        { key: 'checkInsPerformed', label: 'Check-ins', type: 'number' },
        { key: 'sessionsCompleted', label: 'Completed Sessions', type: 'number' },
        { key: 'cashCollectedRupees', label: 'Cash (₹)', type: 'currency' },
        { key: 'counterUpiCollectedRupees', label: 'Counter UPI (₹)', type: 'currency' },
        { key: 'totalOfflineCollectedRupees', label: 'Total Offline (₹)', type: 'currency' },
      ];

      const rows = (recData.receptionists || []).map((r) => ({
        ...r,
        cashCollectedRupees: r.cashCollectedRupees,
        counterUpiCollectedRupees: r.counterUpiCollectedRupees,
        totalOfflineCollectedRupees: r.totalOfflineCollectedRupees,
      }));

      return {
        title: 'Receptionist & Counter Staff Audit Report',
        sheetName: 'Reception Ops',
        subtitle: `Cash reconciliation and walk-in throughput audit`,
        headers,
        rows,
        summaryCards: [
          { label: 'Active Staff', value: rows.length },
          {
            label: 'Total Counter Cash',
            value: `₹${rows.reduce((sum, r) => sum + (r.cashCollectedRupees || 0), 0).toFixed(2)}`,
          },
          {
            label: 'Total Counter UPI',
            value: `₹${rows.reduce((sum, r) => sum + (r.counterUpiCollectedRupees || 0), 0).toFixed(2)}`,
          },
        ],
      };
    }

    case 'maintenance': {
      const mainData = await getMaintenanceAnalytics();
      const headers = [
        { key: 'device', label: 'Device / Console' },
        { key: 'reason', label: 'Issue / Reason' },
        { key: 'status', label: 'Status' },
        { key: 'startDate', label: 'Maintenance Start' },
        { key: 'actualEndDate', label: 'Resolved Date' },
        { key: 'createdBy', label: 'Logged By' },
      ];

      const rows = (mainData.history || []).map((m) => ({
        device: m.device ? `${m.device.name} (${m.device.code})` : 'N/A',
        reason: m.reason,
        status: m.status,
        startDate: m.startDate ? new Date(m.startDate).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A',
        actualEndDate: m.actualEndDate ? new Date(m.actualEndDate).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Ongoing',
        createdBy: m.createdBy || 'Staff',
      }));

      return {
        title: 'Device Maintenance & Downtime Report',
        sheetName: 'Maintenance',
        subtitle: `Total Downtime: ${mainData.totalDowntimeHours} hrs | Incidents: ${mainData.totalIncidents}`,
        headers,
        rows,
        summaryCards: [
          { label: 'Total Incidents', value: mainData.totalIncidents },
          { label: 'Downtime Hours', value: `${mainData.totalDowntimeHours} hrs` },
          { label: 'Most Maintained', value: mainData.mostMaintainedDevice || 'None' },
        ],
      };
    }

    default:
      throw new Error(`Unsupported report type: ${reportType}`);
  }
}

/**
 * Main export service dispatcher. Supports format = 'csv', 'xlsx', 'pdf', or 'json'.
 * Handles single report types and the comprehensive 'master' multi-sheet business report.
 */
export async function exportReport(reportType, format = 'csv', query = {}) {
  const normalizedFormat = (format || 'csv').toLowerCase();
  const dateStr = formatISTDate(new Date());

  // Comprehensive Master Business Report
  if (reportType.toLowerCase() === 'master' || reportType.toLowerCase() === 'business_summary' || reportType.toLowerCase() === 'all') {
    const [revData, bookData, payData, custData, memData, devData, gameData, recData, maintData] = await Promise.all([
      generateReportData('revenue', query).catch(() => null),
      generateReportData('bookings', query).catch(() => null),
      generateReportData('payments', query).catch(() => null),
      generateReportData('customers', query).catch(() => null),
      generateReportData('memberships', query).catch(() => null),
      generateReportData('devices', query).catch(() => null),
      generateReportData('games', query).catch(() => null),
      generateReportData('receptionists', query).catch(() => null),
      generateReportData('maintenance', query).catch(() => null),
    ]);

    const activeSheets = [
      revData && { name: 'Revenue Summary', headers: revData.headers, rows: revData.rows },
      bookData && { name: 'Bookings & Reservations', headers: bookData.headers, rows: bookData.rows },
      payData && { name: 'Payments Ledger', headers: payData.headers, rows: payData.rows },
      custData && { name: 'Customers Directory', headers: custData.headers, rows: custData.rows },
      memData && { name: 'Club Memberships', headers: memData.headers, rows: memData.rows },
      devData && { name: 'Hardware Utilization', headers: devData.headers, rows: devData.rows },
      gameData && { name: 'Game Performance', headers: gameData.headers, rows: gameData.rows },
      recData && { name: 'Staff Operations', headers: recData.headers, rows: recData.rows },
      maintData && { name: 'Maintenance History', headers: maintData.headers, rows: maintData.rows },
    ].filter(Boolean);

    if (normalizedFormat === 'xlsx') {
      const { buffer, contentType } = await createExcelWorkbook({
        title: 'NOAH GAMING Master Business Report',
        sheets: activeSheets,
      });
      return {
        contentType,
        fileName: `NOAH_GAMING_Business_Report_${dateStr}.xlsx`,
        data: buffer,
        isBinary: true,
      };
    }

    if (normalizedFormat === 'pdf') {
      // For Master PDF, compile executive revenue and bookings overview
      const masterCards = [
        ...(revData?.summaryCards || []).slice(0, 3),
        ...(bookData?.summaryCards || []).slice(0, 2),
      ];
      const masterRows = [
        ...(revData?.rows || []).slice(0, 15),
      ];
      const pdfBuffer = await generatePdfReport({
        title: 'NOAH GAMING Comprehensive Executive Business Summary',
        subtitle: `Consolidated Master Report • ${dateStr}`,
        summaryCards: masterCards,
        headers: revData?.headers || [],
        rows: masterRows,
        dateRangeStr: `As of ${dateStr}`,
      });
      return {
        contentType: 'application/pdf',
        fileName: `NOAH_GAMING_Business_Report_${dateStr}.pdf`,
        data: pdfBuffer,
        isBinary: true,
      };
    }

    // Fallback for CSV master: output bookings
    const csvContent = toCSV(bookData?.headers || [], bookData?.rows || []);
    return {
      contentType: 'text/csv; charset=utf-8',
      fileName: `NOAH_GAMING_Business_Report_${dateStr}.csv`,
      data: csvContent,
      isBinary: false,
    };
  }

  // Single Section Report
  const data = await generateReportData(reportType, query);

  if (normalizedFormat === 'csv') {
    const csvContent = toCSV(data.headers, data.rows);
    return {
      contentType: 'text/csv; charset=utf-8',
      fileName: `NOAH_GAMING_${reportType}_${dateStr}.csv`,
      data: csvContent,
      isBinary: false,
      recordCount: data.rows.length,
    };
  }

  if (normalizedFormat === 'xlsx') {
    const { buffer, contentType } = await createExcelWorkbook({
      title: data.title,
      sheets: [
        {
          name: data.sheetName || data.title.slice(0, 31),
          headers: data.headers,
          rows: data.rows,
        },
      ],
    });
    return {
      contentType,
      fileName: `NOAH_GAMING_${reportType}_${dateStr}.xlsx`,
      data: buffer,
      isBinary: true,
      recordCount: data.rows.length,
    };
  }

  if (normalizedFormat === 'pdf') {
    const pdfBuffer = await generatePdfReport({
      title: data.title,
      subtitle: data.subtitle,
      summaryCards: data.summaryCards || [],
      headers: data.headers,
      rows: data.rows,
      dateRangeStr: data.subtitle,
    });
    return {
      contentType: 'application/pdf',
      fileName: `NOAH_GAMING_${reportType}_${dateStr}.pdf`,
      data: pdfBuffer,
      isBinary: true,
      recordCount: data.rows.length,
    };
  }

  if (normalizedFormat === 'html') {
    const htmlContent = toPrintableHTML(
      data.title,
      data.subtitle,
      data.headers,
      data.rows,
      data.summaryCards
    );
    return {
      contentType: 'text/html; charset=utf-8',
      fileName: `NOAH_GAMING_${reportType}_${dateStr}.html`,
      data: htmlContent,
      isBinary: false,
      recordCount: data.rows.length,
    };
  }

  return {
    contentType: 'application/json',
    fileName: `NOAH_GAMING_${reportType}_${dateStr}.json`,
    data,
    isBinary: false,
    recordCount: data.rows.length,
  };
}

// ============================================================================
// CONSOLIDATED BOOKING REPORT (Single Authoritative Filter-Based Report)
// ============================================================================

function formatDDMMYYYY(yyyyMmDd) {
  if (!yyyyMmDd || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd || '';
  const [y, m, d] = yyyyMmDd.split('-');
  return `${d}/${m}/${y}`;
}

function formatDurationLabel(hrs) {
  const num = Number(hrs) || 0;
  if (num === 0.5) return '30 mins';
  if (num === 1) return '1 hr';
  return `${num} hrs`;
}

function resolveBookingEquipmentKey(b) {
  const isCombined = Boolean(b.isCombinedBooking || (Array.isArray(b.devices) && b.devices.length > 1));
  if (isCombined) return 'BOTH_PS5';
  const devType = b.device?.deviceType;
  if (devType === 'POOL') return 'POOL';
  const code = String(b.device?.deviceCode || '').toUpperCase();
  const name = String(b.device?.name || '');
  if (code === 'PS5-01' || /\b1\b/.test(name)) return 'PS5_1';
  if (code === 'PS5-02' || /\b2\b/.test(name)) return 'PS5_2';
  return 'PS5_1';
}

function resolveEquipmentDisplayLabel(key, b) {
  if (key === 'BOTH_PS5') return 'Book Both PS5';
  if (key === 'POOL') return b.device?.name || 'Pool Table';
  if (key === 'PS5_2') return b.device?.name || 'PS5 Station 2';
  return b.device?.name || 'PS5 Station 1';
}

/**
 * Fetches and aggregates all bookings matching the Admin's filters for the Consolidated Booking Report.
 * Groups bookings by IST bookingDate, computes per-day summaries and final overall summary.
 * Never recalculates historical bookings using current pricing; uses persisted booking & payment records.
 */
export async function getConsolidatedBookingReportData({
  startDate,
  endDate,
  equipment = 'ALL',
  bookingType = 'ALL',
  paymentStatus = 'ALL',
  bookingSource = 'ALL',
} = {}) {
  const todayIST = formatISTDate(new Date());
  const resolvedStart = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : todayIST;
  const resolvedEnd = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : resolvedStart;

  if (resolvedStart > resolvedEnd) {
    const err = new Error('Start Date cannot be after End Date.');
    err.status = 400;
    throw err;
  }

  const startMs = Date.parse(`${resolvedStart}T00:00:00Z`);
  const endMs = Date.parse(`${resolvedEnd}T00:00:00Z`);
  const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);

  const rawBookings = await Booking.find({
    bookingDate: { $gte: resolvedStart, $lte: resolvedEnd },
    bookingStatus: { $nin: ['CANCELLED', 'REJECTED', 'EXPIRED'] },
  })
    .populate('customer', 'name phone email')
    .populate('device', 'name deviceCode deviceType')
    .populate('devices', 'name deviceCode deviceType')
    .populate('game', 'name isExclusive')
    .sort({ bookingDate: 1, startAt: 1 })
    .lean();

  const eqFilter = String(equipment || 'ALL').toUpperCase();
  const typeFilter = String(bookingType || 'ALL').toUpperCase();
  const payFilter = String(paymentStatus || 'ALL').toUpperCase();
  const srcFilter = String(bookingSource || 'ALL').toUpperCase();

  const filteredBookings = rawBookings.filter((b) => {
    const eqKey = resolveBookingEquipmentKey(b);
    if (eqFilter !== 'ALL' && eqKey !== eqFilter) return false;

    const isPool = b.device?.deviceType === 'POOL';
    const isExclusive = Boolean(
      !isPool &&
        (b.gameClassification === 'EXCLUSIVE' || b.game?.isExclusive || (b.game?.name && /GTA/i.test(b.game.name)))
    );
    const bTypeKey = isPool ? 'POOL' : isExclusive ? 'GTA6_EXCLUSIVE' : 'NORMAL';
    if (typeFilter !== 'ALL' && bTypeKey !== typeFilter) return false;

    const totalBilled = b.totalAmount || 0;
    const paid = b.amountPaid || 0;
    const balance = Math.max(0, b.balanceRemaining ?? (totalBilled - paid));
    const effectivePayStatus =
      balance === 0 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'PENDING';
    if (payFilter !== 'ALL' && effectivePayStatus !== payFilter) return false;

    const srcKey = b.isWalkIn ? 'WALKIN' : 'WEBSITE';
    if (srcFilter !== 'ALL' && srcKey !== srcFilter) return false;

    return true;
  });

  // Fetch actual collected Payment records linked to the filtered bookings
  const matchingIds = filteredBookings.map((b) => b._id);
  const linkedPayments = matchingIds.length
    ? await Payment.find({
        booking: { $in: matchingIds },
        paymentStatus: { $in: ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'] },
      }).lean()
    : [];

  const paymentMethodBreakdownPaise = {};
  for (const p of linkedPayments) {
    const netPaise = Math.max(0, (p.amount || 0) - (p.refundedAmount || 0));
    if (netPaise <= 0) continue;
    const method = p.paymentMethod || 'OTHER';
    paymentMethodBreakdownPaise[method] = (paymentMethodBreakdownPaise[method] || 0) + netPaise;
  }

  const equipmentBreakdown = {
    'PS5 Station 1': 0,
    'PS5 Station 2': 0,
    'Book Both PS5': 0,
    'Pool Table': 0,
  };

  const dayMap = new Map();
  let overallHours = 0;
  let overallBilledPaise = 0;
  let overallCollectedPaise = 0;
  let overallPendingPaise = 0;

  for (const b of filteredBookings) {
    const eqKey = resolveBookingEquipmentKey(b);
    const eqLabel = resolveEquipmentDisplayLabel(eqKey, b);
    if (eqKey === 'BOTH_PS5') equipmentBreakdown['Book Both PS5'] += 1;
    else if (eqKey === 'POOL') equipmentBreakdown['Pool Table'] += 1;
    else if (eqKey === 'PS5_2') equipmentBreakdown['PS5 Station 2'] += 1;
    else equipmentBreakdown['PS5 Station 1'] += 1;

    const isPool = b.device?.deviceType === 'POOL';
    const isExclusive = Boolean(
      !isPool &&
        (b.gameClassification === 'EXCLUSIVE' || b.game?.isExclusive || (b.game?.name && /GTA/i.test(b.game.name)))
    );
    const bookingTypeLabel = isPool ? 'Pool Table' : isExclusive ? 'GTA 6 Exclusive' : 'Normal Game';

    const extensions = Array.isArray(b.extensions) ? b.extensions : [];
    const extTotalPaise =
      b.extensionTotalAmountPaise ||
      extensions.reduce((sum, ext) => sum + (ext.additionalAmountPaise || 0), 0);
    const totalBilledPaise = b.totalAmount || 0;
    const originalAmountPaise = Math.max(0, totalBilledPaise - extTotalPaise);
    const extDurationTotal = extensions.reduce((sum, ext) => sum + (ext.extendedDurationHours || 0), 0);
    const totalDuration = Number(b.duration) || 1;
    const originalDuration = Math.max(0.5, totalDuration - extDurationTotal);
    const collectedPaise = Math.min(totalBilledPaise, b.amountPaid || 0);
    const pendingPaise = Math.max(0, b.balanceRemaining ?? (totalBilledPaise - collectedPaise));
    const effectivePayStatus =
      pendingPaise === 0 ? 'Paid' : collectedPaise > 0 ? 'Partially Paid' : 'Pending';

    const players = b.numberOfPlayers || 1;
    const origRupees = originalAmountPaise / 100;
    let calculationDisplay = '';
    if (extensions.length > 0) {
      const extParts = extensions
        .map((e) => `+${formatDurationLabel(e.extendedDurationHours)}: Rs.${(e.additionalAmountPaise || 0) / 100}`)
        .join(', ');
      calculationDisplay = `Orig: Rs.${origRupees} (${formatDurationLabel(originalDuration)}${isPool || isExclusive ? '' : `, ${players}p`}) + Ext(${extParts})`;
    } else if ((b.membershipDiscount || 0) > 0) {
      calculationDisplay = `Base Rs.${(originalAmountPaise + b.membershipDiscount) / 100} - Pass Rs.${b.membershipDiscount / 100}`;
    } else if (isPool) {
      calculationDisplay = `Pool Rs.${origRupees} (${formatDurationLabel(originalDuration)})`;
    } else if (isExclusive) {
      calculationDisplay = `Exclusive Rs.${origRupees} (${formatDurationLabel(originalDuration)})`;
    } else {
      calculationDisplay = `Rs.${origRupees} (${formatDurationLabel(originalDuration)}, ${players}p${eqKey === 'BOTH_PS5' ? ', Both PS5' : ''})`;
    }

    const rowObj = {
      _id: b._id,
      bookingId: b.bookingId,
      bookingDate: b.bookingDate,
      dateDisplay: formatDDMMYYYY(b.bookingDate),
      customerName: b.customer?.name || 'Walk-in Guest',
      equipmentKey: eqKey,
      equipmentLabel: eqLabel,
      bookingTypeLabel,
      startTimeDisplay: format12HourTimeStr(b.startTime),
      endTimeDisplay: format12HourTimeStr(b.endTime),
      durationHours: totalDuration,
      durationLabel: formatDurationLabel(totalDuration),
      players,
      calculationDisplay,
      originalAmountPaise,
      extensions: extensions.map((e) => ({
        durationHours: e.extendedDurationHours,
        durationLabel: formatDurationLabel(e.extendedDurationHours),
        amountPaise: e.additionalAmountPaise || 0,
      })),
      totalBilledPaise,
      collectedPaise,
      pendingPaise,
      paymentStatus: effectivePayStatus,
      sourceLabel: b.isWalkIn ? 'Walk-in / Front Desk' : 'Customer Website',
    };

    if (!dayMap.has(b.bookingDate)) {
      dayMap.set(b.bookingDate, {
        date: b.bookingDate,
        dateDisplay: formatDDMMYYYY(b.bookingDate),
        bookings: [],
        dailySummary: {
          totalBookings: 0,
          totalPlayingHours: 0,
          totalBilledPaise: 0,
          totalCollectedPaise: 0,
          totalPendingPaise: 0,
        },
      });
    }
    const dayGroup = dayMap.get(b.bookingDate);
    dayGroup.bookings.push(rowObj);
    dayGroup.dailySummary.totalBookings += 1;
    dayGroup.dailySummary.totalPlayingHours = Math.round((dayGroup.dailySummary.totalPlayingHours + totalDuration) * 100) / 100;
    dayGroup.dailySummary.totalBilledPaise += totalBilledPaise;
    dayGroup.dailySummary.totalCollectedPaise += collectedPaise;
    dayGroup.dailySummary.totalPendingPaise += pendingPaise;

    overallHours = Math.round((overallHours + totalDuration) * 100) / 100;
    overallBilledPaise += totalBilledPaise;
    overallCollectedPaise += collectedPaise;
    overallPendingPaise += pendingPaise;
  }

  const dailyGroups = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  return {
    period: {
      startDate: resolvedStart,
      endDate: resolvedEnd,
      startDateDisplay: formatDDMMYYYY(resolvedStart),
      endDateDisplay: formatDDMMYYYY(resolvedEnd),
      totalDays,
    },
    filters: {
      equipment: eqFilter,
      bookingType: typeFilter,
      paymentStatus: payFilter,
      bookingSource: srcFilter,
    },
    dailyGroups,
    overallSummary: {
      totalDays,
      totalBookings: filteredBookings.length,
      totalPlayingHours: overallHours,
      totalBilledPaise: overallBilledPaise,
      totalCollectedPaise: overallCollectedPaise,
      totalPendingPaise: overallPendingPaise,
      totalBilledRupees: overallBilledPaise / 100,
      totalCollectedRupees: overallCollectedPaise / 100,
      totalPendingRupees: overallPendingPaise / 100,
      equipmentBreakdown,
      paymentMethodBreakdownPaise,
    },
  };
}

/**
 * Generates Consolidated Booking Report Excel (.xlsx) with ONLY 2 sheets:
 * 1. Booking Report (grouped by date with daily summaries + final overall summary)
 * 2. Overall Summary (period, totals, equipment breakdown, payment-method breakdown)
 */
export async function generateConsolidatedBookingExcel(reportData) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'NOAH GAMING • BAJAGOLI ESPORTS LOUNGE';
  workbook.created = new Date();

  const sheet1 = workbook.addWorksheet('Booking Report', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  // Title Block
  sheet1.mergeCells('A1:K1');
  sheet1.getCell('A1').value = 'NOAH GAMING — CONSOLIDATED BOOKING REPORT';
  sheet1.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  sheet1.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF851B2B' } };
  sheet1.getRow(1).height = 28;

  sheet1.mergeCells('A2:K2');
  sheet1.getCell('A2').value = `Period: ${reportData.period.startDateDisplay} to ${reportData.period.endDateDisplay} (${reportData.period.totalDays} Days) | Filters: Equipment=${reportData.filters.equipment}, Type=${reportData.filters.bookingType}, Payment=${reportData.filters.paymentStatus}, Source=${reportData.filters.bookingSource}`;
  sheet1.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
  sheet1.getRow(2).height = 20;

  sheet1.columns = [
    { key: 'customerName', width: 22 },
    { key: 'equipmentLabel', width: 18 },
    { key: 'bookingTypeLabel', width: 18 },
    { key: 'startTimeDisplay', width: 13 },
    { key: 'endTimeDisplay', width: 13 },
    { key: 'durationLabel', width: 12 },
    { key: 'players', width: 10 },
    { key: 'calculationDisplay', width: 38 },
    { key: 'totalBilled', width: 14 },
    { key: 'collected', width: 14 },
    { key: 'pending', width: 14 },
  ];

  const headers = [
    'Customer Name',
    'Equipment',
    'Booking Type',
    'Start Time',
    'End Time',
    'Duration',
    'Players',
    'Amount Calculation',
    'Total Billed (₹)',
    'Collected (₹)',
    'Pending (₹)',
  ];

  let rIdx = 4;
  if (reportData.dailyGroups.length === 0) {
    sheet1.getCell(`A${rIdx}`).value = 'No bookings matched the selected date range and filters.';
    sheet1.getCell(`A${rIdx}`).font = { italic: true, color: { argb: 'FF64748B' } };
    rIdx += 2;
  } else {
    for (const grp of reportData.dailyGroups) {
      // Date Heading
      sheet1.mergeCells(`A${rIdx}:K${rIdx}`);
      const dateCell = sheet1.getCell(`A${rIdx}`);
      dateCell.value = `Date: ${grp.dateDisplay} (${grp.dailySummary.totalBookings} Booking${grp.dailySummary.totalBookings !== 1 ? 's' : ''})`;
      dateCell.font = { bold: true, size: 11, color: { argb: 'FF851B2B' } };
      dateCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF2F4' } };
      sheet1.getRow(rIdx).height = 22;
      rIdx += 1;

      // Table Header
      const hdrRow = sheet1.getRow(rIdx);
      headers.forEach((h, idx) => {
        const cell = hdrRow.getCell(idx + 1);
        cell.value = h;
        cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      });
      hdrRow.height = 20;
      rIdx += 1;

      for (const b of grp.bookings) {
        const row = sheet1.getRow(rIdx);
        row.values = [
          b.customerName,
          b.equipmentLabel,
          b.bookingTypeLabel,
          b.startTimeDisplay,
          b.endTimeDisplay,
          b.durationLabel,
          b.players,
          b.calculationDisplay,
          b.totalBilledPaise / 100,
          b.collectedPaise / 100,
          b.pendingPaise / 100,
        ];
        [9, 10, 11].forEach((c) => {
          row.getCell(c).numFmt = '₹#,##0.00';
        });
        rIdx += 1;
      }

      // Daily Summary Row
      const ds = grp.dailySummary;
      sheet1.mergeCells(`A${rIdx}:G${rIdx}`);
      const dsRow = sheet1.getRow(rIdx);
      dsRow.getCell(1).value = `Daily Summary - ${grp.dateDisplay} | Bookings: ${ds.totalBookings} | Playing Hours: ${ds.totalPlayingHours} hrs`;
      dsRow.getCell(8).value = 'Day Totals:';
      dsRow.getCell(9).value = ds.totalBilledPaise / 100;
      dsRow.getCell(10).value = ds.totalCollectedPaise / 100;
      dsRow.getCell(11).value = ds.totalPendingPaise / 100;
      for (let c = 1; c <= 11; c++) {
        dsRow.getCell(c).font = { bold: true, size: 10 };
        dsRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      }
      [9, 10, 11].forEach((c) => {
        dsRow.getCell(c).numFmt = '₹#,##0.00';
      });
      rIdx += 2;
    }
  }

  // Final Overall Summary at bottom of Sheet 1
  const ov = reportData.overallSummary;
  sheet1.mergeCells(`A${rIdx}:K${rIdx}`);
  sheet1.getCell(`A${rIdx}`).value = `FINAL OVERALL SUMMARY (${reportData.period.startDateDisplay} to ${reportData.period.endDateDisplay} • ${ov.totalDays} Days)`;
  sheet1.getCell(`A${rIdx}`).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  sheet1.getCell(`A${rIdx}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF851B2B' } };
  rIdx += 1;

  const ovRow = sheet1.getRow(rIdx);
  sheet1.mergeCells(`A${rIdx}:G${rIdx}`);
  ovRow.getCell(1).value = `Total Days: ${ov.totalDays} | Total Bookings: ${ov.totalBookings} | Total Playing Hours: ${ov.totalPlayingHours} hrs`;
  ovRow.getCell(8).value = 'Overall Totals:';
  ovRow.getCell(9).value = ov.totalBilledPaise / 100;
  ovRow.getCell(10).value = ov.totalCollectedPaise / 100;
  ovRow.getCell(11).value = ov.totalPendingPaise / 100;
  for (let c = 1; c <= 11; c++) {
    ovRow.getCell(c).font = { bold: true, size: 10 };
    ovRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  }
  [9, 10, 11].forEach((c) => {
    ovRow.getCell(c).numFmt = '₹#,##0.00';
  });

  // Sheet 2: Overall Summary
  const sheet2 = workbook.addWorksheet('Overall Summary');
  sheet2.columns = [
    { width: 34 },
    { width: 26 },
  ];
  sheet2.mergeCells('A1:B1');
  sheet2.getCell('A1').value = 'NOAH GAMING — OVERALL SUMMARY';
  sheet2.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  sheet2.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF851B2B' } };
  sheet2.getRow(1).height = 26;

  const summaryRows = [
    ['Selected Date Range', `${reportData.period.startDateDisplay} to ${reportData.period.endDateDisplay}`],
    ['Number of Selected Days', ov.totalDays],
    ['Total Bookings', ov.totalBookings],
    ['Total Playing Hours', ov.totalPlayingHours],
    ['Total Billed Amount (₹)', ov.totalBilledRupees, true],
    ['Total Amount Collected (₹)', ov.totalCollectedRupees, true],
    ['Total Outstanding / Pending (₹)', ov.totalPendingRupees, true],
  ];
  let s2r = 3;
  for (const [label, val, isCurr] of summaryRows) {
    const r = sheet2.getRow(s2r++);
    r.getCell(1).value = label;
    r.getCell(1).font = { bold: true };
    r.getCell(2).value = val;
    if (isCurr) r.getCell(2).numFmt = '₹#,##0.00';
  }

  s2r += 1;
  sheet2.getCell(`A${s2r}`).value = 'Equipment-wise Booking Count';
  sheet2.getCell(`A${s2r}`).font = { bold: true, color: { argb: 'FF851B2B' } };
  s2r += 1;
  for (const [eqName, cnt] of Object.entries(ov.equipmentBreakdown)) {
    const r = sheet2.getRow(s2r++);
    r.getCell(1).value = eqName;
    r.getCell(2).value = cnt;
  }

  s2r += 1;
  sheet2.getCell(`A${s2r}`).value = 'Payment-Method-wise Collected Amount (₹)';
  sheet2.getCell(`A${s2r}`).font = { bold: true, color: { argb: 'FF851B2B' } };
  s2r += 1;
  const methodEntries = Object.entries(ov.paymentMethodBreakdownPaise);
  if (methodEntries.length === 0) {
    sheet2.getRow(s2r++).values = ['No collected payments in filtered period', 0];
  } else {
    for (const [method, paise] of methodEntries) {
      const r = sheet2.getRow(s2r++);
      r.getCell(1).value = method;
      r.getCell(2).value = paise / 100;
      r.getCell(2).numFmt = '₹#,##0.00';
    }
  }

  return workbook.xlsx.writeBuffer();
}

/**
 * Single Consolidated Booking Report Export Handler (PDF or XLSX only)
 */
export async function exportConsolidatedBookingReport(format = 'pdf', query = {}) {
  const fmt = String(format || 'pdf').toLowerCase();
  if (!['pdf', 'xlsx'].includes(fmt)) {
    const err = new Error('Only PDF and Excel (.xlsx) formats are supported for the Consolidated Booking Report.');
    err.status = 400;
    throw err;
  }

  const reportData = await getConsolidatedBookingReportData(query);
  const fileTag = `${reportData.period.startDate}_to_${reportData.period.endDate}`;

  if (fmt === 'xlsx') {
    const buffer = await generateConsolidatedBookingExcel(reportData);
    return {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `NOAH_GAMING_Consolidated_Booking_Report_${fileTag}.xlsx`,
      data: buffer,
      isBinary: true,
    };
  }

  const pdfBuffer = await generateConsolidatedBookingPdf(reportData);
  return {
    contentType: 'application/pdf',
    fileName: `NOAH_GAMING_Consolidated_Booking_Report_${fileTag}.pdf`,
    data: pdfBuffer,
    isBinary: true,
  };
}
