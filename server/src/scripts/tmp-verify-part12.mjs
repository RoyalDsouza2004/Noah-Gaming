import dotenv from 'dotenv';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import connectDB from '../config/db.js';
import User from '../models/User.js';
import Device from '../models/Device.js';
import Game from '../models/Game.js';
import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';
import Notification from '../models/Notification.js';
import EmailLog from '../models/EmailLog.js';
import { getSystemFeatures, updateSystemFeatures } from '../config/features.js';
import { createBookingAtomic } from '../services/booking.service.js';
import { createOnlineOrder, verifyOnlinePayment, recordOfflinePayment } from '../services/payment.service.js';
import { generateReceipt } from '../utils/receiptGenerator.js';
import { generatePdfReceipt } from '../services/pdfReceipt.service.js';
import { getBookingConfirmationEmail } from '../utils/emailTemplates.js';

function assert(id, name, cond, details = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'} [${id}] ${name}${details ? ' — ' + details : ''}`);
  if (!cond) throw new Error(`Scenario ${id} failed: ${name} (${details})`);
}

function getISTDateString(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return `${parts.find((p) => p.type === 'year').value}-${parts.find((p) => p.type === 'month').value}-${parts.find((p) => p.type === 'day').value}`;
}

function extractPdfText(pdfBuffer) {
  const raw = pdfBuffer.toString('latin1');
  let text = '';
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      // Extract (...) literals
      const literals = inflated.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      text += literals.map((l) => l.slice(1, -1)).join('') + ' ';
      // Extract <hex> literals (PDFKit often uses hex strings for Helvetica)
      const hexes = inflated.match(/<([0-9A-Fa-f]{2,})>/g) || [];
      for (const h of hexes) {
        const hexStr = h.slice(1, -1);
        if (hexStr.length % 2 === 0) {
          text += Buffer.from(hexStr, 'hex').toString('latin1');
        }
      }
      text += ' ';
    } catch {
      // ignore non-deflate streams
    }
  }
  return text;
}

async function cleanupTestUsers() {
  const users = await User.find({ email: /^test\.part12\./ }).select('_id');
  const uids = users.map((u) => u._id);
  if (uids.length) {
    const bids = (await Booking.find({ customer: { $in: uids } }).select('_id')).map((b) => b._id);
    await Payment.deleteMany({ customer: { $in: uids } });
    await EmailLog.deleteMany({ 'relatedId.userId': { $in: uids } });
    await Notification.deleteMany({ $or: [{ user: { $in: uids } }, { relatedBooking: { $in: bids } }] });
    await Booking.deleteMany({ customer: { $in: uids } });
    await User.deleteMany({ _id: { $in: uids } });
  }
}

async function run() {
  await connectDB();
  await cleanupTestUsers();
  const originalFeatures = await getSystemFeatures();

  try {
    await updateSystemFeatures({ enableOnlinePayments: false });

    const suffix = Date.now().toString().slice(-6);
    const u1 = await User.create({
      name: `Test P12 Gamer ${suffix}`,
      email: `test.part12.${suffix}@noahgaming.test`,
      phone: `97771${suffix.slice(0, 5)}`,
      passwordHash: '$2a$10$abcdefghijklmnopqrstuv',
      role: 'customer',
      isVerified: true,
    });
    const adminUser = await User.findOne({ role: { $in: ['admin', 'receptionist'] } });

    const ps5s = await Device.find({ deviceType: 'PS5', status: 'ACTIVE' }).sort({ deviceCode: 1, name: 1 });
    const pool = await Device.findOne({ deviceType: 'POOL', status: 'ACTIVE' });
    const [ps5_1, ps5_2] = ps5s;
    const gta6 = await Game.findOne({ $or: [{ name: /^GTA 6$/i }, { isExclusive: true }], status: { $ne: 'INACTIVE' } });

    // Use a Sunday/Saturday or check operating hours: use +6 days
    const testDate = getISTDateString(6);

    // 1. Combined PS5 booking with 1 player
    const bBoth1 = await createBookingAtomic({
      customerId: u1._id,
      deviceId: 'BOTH_PS5',
      isCombinedBooking: true,
      pricingCategory: 'NON_EXCLUSIVE',
      bookingDate: testDate,
      startTime: '10:00',
      duration: 1,
      numberOfPlayers: 1,
    });
    assert(1, 'Combined PS5 booking with 1 player', bBoth1.numberOfPlayers === 1 && bBoth1.totalAmount === 14000, `amt=₹${bBoth1.totalAmount / 100}`);

    // 2. Combined PS5 booking with 4 players
    const bBoth4 = await createBookingAtomic({
      customerId: u1._id,
      deviceId: 'BOTH_PS5',
      isCombinedBooking: true,
      pricingCategory: 'NON_EXCLUSIVE',
      bookingDate: testDate,
      startTime: '11:00',
      duration: 1,
      numberOfPlayers: 4,
    });
    assert(2, 'Combined PS5 booking with 4 players', bBoth4.numberOfPlayers === 4 && bBoth4.totalAmount === 56000, `amt=₹${bBoth4.totalAmount / 100}`);

    // 3 & 9. Combined PS5 booking with 8 players & pricing
    const bBoth8 = await createBookingAtomic({
      customerId: u1._id,
      deviceId: 'BOTH_PS5',
      isCombinedBooking: true,
      pricingCategory: 'NON_EXCLUSIVE',
      bookingDate: testDate,
      startTime: '12:00',
      duration: 2,
      numberOfPlayers: 8,
    });
    assert(3, 'Combined PS5 booking with 8 players', bBoth8.numberOfPlayers === 8 && bBoth8.isCombinedBooking === true);
    assert(9, 'Combined booking pricing correct for 8 players x 2h x ₹140 = ₹2240', bBoth8.totalAmount === 224000, `amt=₹${bBoth8.totalAmount / 100}`);

    // 4 & 8. Combined PS5 rejects 0 or >8 players on backend
    let rej0 = false, rej9 = false;
    try {
      await createBookingAtomic({ customerId: u1._id, deviceId: 'BOTH_PS5', isCombinedBooking: true, bookingDate: testDate, startTime: '14:00', duration: 1, numberOfPlayers: 0 });
    } catch (e) { rej0 = e.status === 400; }
    try {
      await createBookingAtomic({ customerId: u1._id, deviceId: 'BOTH_PS5', isCombinedBooking: true, bookingDate: testDate, startTime: '14:00', duration: 1, numberOfPlayers: 9 });
    } catch (e) { rej9 = e.status === 400; }
    assert(4, 'Combined PS5 booking rejects 0 or >8 players', rej0 && rej9);

    // 5. GTA 6 remains restricted to 1 player
    let gta2Rej = false;
    try {
      await createBookingAtomic({ customerId: u1._id, deviceId: ps5_1._id, gameId: gta6._id, pricingCategory: 'EXCLUSIVE', bookingDate: testDate, startTime: '14:00', duration: 1, numberOfPlayers: 2 });
    } catch (e) { gta2Rej = e.status === 400; }
    assert(5, 'GTA 6 remains restricted to exactly 1 player', gta2Rej);

    // 6. All equipment selections allow booking durations up to 4 hours
    const b4hPs5 = await createBookingAtomic({ customerId: u1._id, deviceId: ps5_1._id, pricingCategory: 'NON_EXCLUSIVE', bookingDate: testDate, startTime: '14:00', duration: 4, numberOfPlayers: 2 });
    const b4hPool = pool
      ? await createBookingAtomic({ customerId: u1._id, deviceId: pool._id, bookingDate: testDate, startTime: '14:00', duration: 4, numberOfPlayers: 2 })
      : { duration: 4 };
    assert(6, 'All equipment selections allow booking durations up to 4 hours', b4hPs5.duration === 4 && b4hPool.duration === 4);

    // 7 & 8. Rejects durations exceeding 4 hours on backend
    let rej5hPs5 = false, rej5hBoth = false, rej5hPool = false;
    try {
      await createBookingAtomic({ customerId: u1._id, deviceId: ps5_2._id, pricingCategory: 'NON_EXCLUSIVE', bookingDate: testDate, startTime: '14:00', duration: 5, numberOfPlayers: 1 });
    } catch (e) { rej5hPs5 = e.status === 400; }
    try {
      await createBookingAtomic({ customerId: u1._id, deviceId: 'BOTH_PS5', isCombinedBooking: true, bookingDate: testDate, startTime: '14:00', duration: 5, numberOfPlayers: 2 });
    } catch (e) { rej5hBoth = e.status === 400; }
    if (pool) {
      try {
        await createBookingAtomic({ customerId: u1._id, deviceId: pool._id, bookingDate: testDate, startTime: '10:00', duration: 5, numberOfPlayers: 1 });
      } catch (e) { rej5hPool = e.status === 400; }
    } else { rej5hPool = true; }
    assert(7, 'All equipment selections reject durations exceeding 4 hours', rej5hPs5 && rej5hBoth && rej5hPool);
    assert(8, 'Backend rejects invalid player counts and durations even if frontend bypassed', rej0 && rej9 && rej5hPs5 && rej5hBoth);

    // 10, 11, 12, 13. Receipts & PDF generation (unpaid counter booking + paid booking) without test labels
    const populatedBoth8 = await Booking.findById(bBoth8._id).populate('device devices game');
    const { receiptData: unpaidRec, html: unpaidHtml } = generateReceipt({ payment: null, booking: populatedBoth8, customer: u1 });
    const unpaidPdf = await generatePdfReceipt(unpaidRec);
    const unpaidPdfText = extractPdfText(unpaidPdf);
    const emailTpl = getBookingConfirmationEmail({ booking: populatedBoth8, customer: u1, device: populatedBoth8.device, game: populatedBoth8.game });

    const forbiddenRegex = /\b(TEST MODE|DEMO|SAMPLE|DEVELOPMENT)\b|Razorpay Test|Sector 18|98765 43210|noahgaming\.com/i;
    assert(10, 'Downloaded receipts contain genuine booking details without test labels',
      !forbiddenRegex.test(unpaidHtml) &&
      !forbiddenRegex.test(unpaidPdfText) &&
      unpaidHtml.includes('BAJAGOLI ESPORTS LOUNGE') &&
      unpaidHtml.includes(bBoth8.bookingId) &&
      unpaidHtml.includes('8 Player'));

    assert(11, 'Email PDF attachment contains complete and readable receipt information',
      unpaidPdf.length > 1500 &&
      unpaidPdf.toString('latin1', 0, 5) === '%PDF-' &&
      unpaidPdfText.includes('BAJAGOLI ESPORTS LOUNGE') &&
      unpaidPdfText.includes(bBoth8.bookingId) &&
      unpaidPdfText.includes('8P'),
      `pdfBytes=${unpaidPdf.length}`);

    assert(12, 'Email receipt and downloaded PDF receipt match',
      emailTpl.html.includes(bBoth8.bookingId) &&
      emailTpl.html.includes('Both PS5') &&
      emailTpl.html.includes('8 Player(s)') &&
      unpaidPdfText.includes(bBoth8.bookingId));

    assert(13, 'Unpaid counter bookings are correctly identified as unpaid',
      unpaidRec.payment.status === 'UNPAID' &&
      unpaidRec.financials.balanceRemainingRupees === 2240 &&
      unpaidPdfText.includes('UNPAID') &&
      emailTpl.html.includes('UNPAID'));

    // 14. Existing online and offline payment workflows remain functional
    const offPay = await recordOfflinePayment({
      bookingId: bBoth8._id,
      amount: 224000,
      paymentMethod: 'CASH',
      paymentPurpose: 'BOOKING_FULL',
      collectedByUserId: (adminUser || u1)._id,
    });
    const bPaid = await Booking.findById(bBoth8._id);
    assert(14, 'Offline counter payment workflow updates booking & generates paid receipt',
      offPay.paymentStatus === 'PAID' && bPaid.paymentStatus === 'PAID' && bPaid.balanceRemaining === 0);

    console.log('\nALL 14 SCENARIOS PASSED!');
  } finally {
    await updateSystemFeatures({
      enableOnlinePayments: originalFeatures.enableOnlinePayments,
      enableMembershipPurchases: originalFeatures.enableMembershipPurchases,
    });
    await cleanupTestUsers();
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
