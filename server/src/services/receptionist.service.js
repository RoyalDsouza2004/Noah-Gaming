import mongoose from 'mongoose';
import Booking from '../models/Booking.js';
import Device from '../models/Device.js';
import Game from '../models/Game.js';
import User from '../models/User.js';
import Payment from '../models/Payment.js';
import MembershipUsage from '../models/MembershipUsage.js';
import MembershipPlan from '../models/MembershipPlan.js';
import MembershipSubscription from '../models/MembershipSubscription.js';
import ActivityLog from '../models/ActivityLog.js';
import GamingSession from '../models/GamingSession.js';
import { createBookingAtomic, roundUpToNext30MinBoundary } from './booking.service.js';
import { syncBookingFinancials } from './bookingFinancials.service.js';
import { calculateSessionPrice, computeDurationCostPaise } from '../utils/pricingCalculator.js';
import { generateReceipt } from '../utils/receiptGenerator.js';
import { formatISTDate, formatISTTime, parseISTDateTime } from '../utils/timeSlots.js';
import {
  normalizePhone,
  isValidIndianPhone,
  normalizeEmail,
  isValidEmail,
  isPlaceholderEmail,
} from '../utils/validators.js';
import { calculateRevenueMetrics } from './revenue.service.js';
import { sendPaymentSuccessEmail } from './email.service.js';
import { getCustomerMembershipQuota } from './membership.service.js';
import { scheduleService } from './schedule.service.js';
export { getCustomerMembershipQuota };

/**
 * Log receptionist action to immutable ActivityLog
 */
export async function logReceptionistActivity({
  staffUser,
  action,
  bookingId = '',
  customerId = null,
  paymentReference = '',
  description = '',
  details = {},
  status = 'SUCCESS',
  ipAddress = '127.0.0.1',
}) {
  try {
    return await ActivityLog.create({
      userId: staffUser?._id || null,
      userName: staffUser?.name || 'Staff Receptionist',
      userRole: staffUser?.role || 'receptionist',
      action,
      category: 'RECEPTIONIST',
      bookingId,
      customerId,
      paymentReference,
      description,
      details,
      status,
      ipAddress,
    });
  } catch (err) {
    console.warn('[ActivityLog Error]', err.message);
  }
}

/**
 * 1. Receptionist Dashboard Live Stats
 */
export async function getReceptionistDashboardStats() {
  const now = new Date();
  const todayIST = formatISTDate(now);

  // Define IST day boundary timestamps for revenue
  const startOfTodayIST = new Date(`${todayIST}T00:00:00.000+05:30`);
  const endOfTodayIST = new Date(`${todayIST}T23:59:59.999+05:30`);

  // Bookings and revenue queries for today using centralized revenue service
  const [
    todayBookings,
    activeBookings,
    todayRevenueMetrics,
    devices,
  ] = await Promise.all([
    Booking.find({
      bookingDate: todayIST,
      bookingStatus: { $ne: 'CANCELLED' },
    }).populate('customer device devices game'),
    Booking.find({
      sessionStatus: { $in: ['ACTIVE', 'EXTENDED', 'TIME_EXPIRED', 'AWAITING_RECEPTIONIST'] },
      bookingStatus: { $nin: ['COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'] },
      sessionCompletedAt: null,
    }).populate('customer device devices game'),
    calculateRevenueMetrics({ range: 'today' }),
    Device.find({ status: { $ne: 'DELETED' } }).sort({ deviceCode: 1 }),
  ]);

  const totalBookingsToday = todayBookings.length;
  const walkInBookingsToday = todayBookings.filter((b) => b.isWalkIn).length;
  const completedSessions = todayBookings.filter(
    (b) => b.sessionStatus === 'COMPLETED' || b.bookingStatus === 'COMPLETED'
  ).length;

  const upcomingBookings = todayBookings.filter(
    (b) =>
      b.checkInStatus === 'NOT_CHECKED_IN' &&
      b.bookingStatus === 'CONFIRMED' &&
      new Date(b.startAt) > now
  ).length;

  const pendingPayments = todayBookings.filter((b) => b.balanceRemaining > 0).length;

  const todayRevenuePaise = todayRevenueMetrics.netCollectedPaise;

  // Calculate live physical console occupancy
  const ps5Devices = devices.filter((d) => d.deviceType === 'PS5' && d.status === 'ACTIVE');
  let occupiedPS5Count = 0;
  let availablePS5Count = 0;

  const deviceStatuses = devices.map((dev) => {
    // Find sessions currently running on this physical device (supports combined Both PS5 bookings)
    const runningSessions = activeBookings.filter(
      (b) =>
        b.device?._id.toString() === dev._id.toString() ||
        (Array.isArray(b.devices) && b.devices.some((d) => d?._id?.toString() === dev._id.toString()))
    );

    const hasPrivate = runningSessions.some(
      (b) => b.bookingType === 'PRIVATE' || (b.game && b.game.isExclusive)
    );
    const totalOccupiedSlots = runningSessions.reduce(
      (sum, b) => sum + (b.numberOfPlayers || 1),
      0
    );

    let isAvailable = dev.status === 'ACTIVE';
    let availableSlots = 0;

    if (dev.status === 'MAINTENANCE') {
      isAvailable = false;
      availableSlots = 0;
    } else if (hasPrivate || totalOccupiedSlots >= dev.capacity) {
      isAvailable = false;
      availableSlots = 0;
    } else {
      isAvailable = true;
      availableSlots = dev.capacity - totalOccupiedSlots;
    }

    if (dev.deviceType === 'PS5') {
      if (!isAvailable || runningSessions.length > 0) {
        occupiedPS5Count++;
      } else {
        availablePS5Count++;
      }
    }

    // Format current active session for display if present
    const primarySession = runningSessions[0] || null;
    let sessionRemainingSeconds = 0;
    if (primarySession && primarySession.endAt) {
      sessionRemainingSeconds = Math.max(
        0,
        Math.floor((new Date(primarySession.endAt).getTime() - now.getTime()) / 1000)
      );
    }

    return {
      deviceId: dev._id,
      name: dev.name,
      deviceCode: dev.deviceCode,
      deviceType: dev.deviceType,
      capacity: dev.capacity,
      status: dev.status,
      isAvailable,
      availableSlots,
      totalOccupiedSlots,
      activeSessionsCount: runningSessions.length,
      currentSession: primarySession
        ? {
            bookingId: primarySession.bookingId,
            customerName: primarySession.customer?.name || 'Walk-In Player',
            gameName: primarySession.isVenueSelection
              ? 'Select Game at Venue'
              : (primarySession.game?.name || primarySession.gameTitle || 'Game Not Selected'),
            isExclusiveGame: Boolean(primarySession.game?.isExclusive || primarySession.gameClassification === 'EXCLUSIVE' || (primarySession.game?.name && /GTA/i.test(primarySession.game.name))),
            isGTA6: Boolean((primarySession.game?.name && /GTA/i.test(primarySession.game.name)) || (primarySession.gameTitle && /GTA/i.test(primarySession.gameTitle))),
            bookingType: primarySession.bookingType,
            bookingModeDisplay: primarySession.bookingType === 'PRIVATE' ? 'Private Session' : 'Shared Session',
            numberOfPlayers: primarySession.numberOfPlayers,
            startTime: primarySession.startAt ? formatISTTime(primarySession.startAt) : primarySession.startTime,
            endTime: primarySession.endAt ? formatISTTime(primarySession.endAt) : primarySession.endTime,
            startAt: primarySession.startAt,
            endAt: primarySession.endAt,
            remainingSeconds: sessionRemainingSeconds,
            remainingMinutes: Math.ceil(sessionRemainingSeconds / 60),
            sessionStatus: primarySession.sessionStatus,
            paymentStatus: primarySession.paymentStatus,
            isCombinedBooking: Boolean(primarySession.isCombinedBooking),
            totalAmountPaise: primarySession.totalAmount || 0,
            totalAmountRupees: (primarySession.totalAmount || 0) / 100,
            amountPaidPaise: primarySession.amountPaid || 0,
            amountPaidRupees: (primarySession.amountPaid || 0) / 100,
            originalAmountPaise: Math.max(0, (primarySession.totalAmount || 0) - (primarySession.extensionTotalAmountPaise || 0)),
            originalAmountRupees: Math.max(0, (primarySession.totalAmount || 0) - (primarySession.extensionTotalAmountPaise || 0)) / 100,
            balanceRemainingPaise: primarySession.balanceRemaining,
            balanceRemainingRupees: primarySession.balanceRemaining / 100,
          }
        : null,
    };
  });

  const poolTable = deviceStatuses.find((d) => d.deviceCode === 'POOL-01') || null;

  return {
    timestamp: now.toISOString(),
    metrics: {
      totalBookingsToday,
      upcomingBookings,
      activeGamingSessions: activeBookings.length,
      completedSessions,
      walkInBookingsToday,
      availablePS5Consoles: availablePS5Count,
      occupiedPS5Consoles: occupiedPS5Count,
      pendingPayments,
      todayRevenuePaise,
      todayRevenueRupees: todayRevenuePaise / 100,
    },
    poolTableStatus: poolTable,
    devices: deviceStatuses,
  };
}

/**
 * 2. Customer Search & Verification
 */
export async function searchCustomersForReceptionist({ query = '' }) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return [];

  const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const safeRegex = new RegExp(escapeRegex(cleanQ), 'i');

  // 1. Check if query is a booking ID (e.g. BK-20261117-001)
  if (cleanQ.toUpperCase().startsWith('BK-') || cleanQ.toUpperCase().startsWith('BK')) {
    const booking = await Booking.findOne({
      bookingId: new RegExp(`^${escapeRegex(cleanQ)}$`, 'i'),
    }).populate({
      path: 'customer',
      populate: { path: 'membership.planId' },
    });
    if (booking && booking.customer) {
      const custObj = typeof booking.customer.toSafeObject === 'function'
        ? booking.customer.toSafeObject()
        : booking.customer;
      return [custObj];
    }
  }

  // 2. Build multi-field search conditions
  const orConditions = [
    { name: safeRegex },
    { email: safeRegex },
    { customerId: safeRegex },
  ];

  // 3. Flexible digit extraction for phone numbers (handling spaces, dashes, +91 country codes, etc.)
  const digitsOnly = cleanQ.replace(/\D/g, '');
  if (digitsOnly.length >= 2) {
    const flexibleDigitPattern = digitsOnly.split('').map((d) => escapeRegex(d)).join('[\\s\\-]?');
    orConditions.push({ phone: new RegExp(flexibleDigitPattern, 'i') });
    // If country code 91 was prepended to a 10-digit number
    if (digitsOnly.startsWith('91') && digitsOnly.length > 10) {
      const national10 = digitsOnly.slice(-10);
      const flexibleNational = national10.split('').map((d) => escapeRegex(d)).join('[\\s\\-]?');
      orConditions.push({ phone: new RegExp(flexibleNational, 'i') });
    }
  } else {
    orConditions.push({ phone: safeRegex });
  }

  // 4. Exact ObjectId match if valid MongoDB ObjectId
  if (mongoose.Types.ObjectId.isValid(cleanQ)) {
    orConditions.push({ _id: cleanQ });
  }

  // Find matching users (registered customers and walk-in guests)
  const users = await User.find({
    $or: orConditions,
  })
    .populate('membership.planId')
    .limit(25)
    .sort({ updatedAt: -1 });

  return users.map((u) => (typeof u.toSafeObject === 'function' ? u.toSafeObject() : u));
}

/**
 * 3. Comprehensive Customer Details for Receptionist
 */
export async function getReceptionistCustomerDetails({
  customerId,
  historyFilter = 'all',
  startDate,
  endDate,
}) {
  const user = await User.findById(customerId).populate('membership.planId membership.subscriptionId');
  if (!user) {
    const err = new Error('Customer account not found');
    err.status = 404;
    throw err;
  }

  const now = new Date();
  const todayIST = formatISTDate(now);

  // Build gaming history query based on time filter
  const historyQuery = { customer: user._id };

  if (historyFilter === 'today') {
    historyQuery.bookingDate = todayIST;
  } else if (historyFilter === '7d') {
    const past7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    historyQuery.startAt = { $gte: past7d };
  } else if (historyFilter === '1m') {
    const past1m = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    historyQuery.startAt = { $gte: past1m };
  } else if (historyFilter === '6m') {
    const past6m = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
    historyQuery.startAt = { $gte: past6m };
  } else if (historyFilter === '1y') {
    const past1y = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
    historyQuery.startAt = { $gte: past1y };
  } else if (historyFilter === 'custom' && startDate && endDate) {
    historyQuery.bookingDate = { $gte: startDate, $lte: endDate };
  }

  const [
    upcomingBookings,
    gamingHistory,
    payments,
    allUserBookings,
    todayUsages,
  ] = await Promise.all([
    Booking.find({
      customer: user._id,
      bookingDate: { $gte: todayIST },
      bookingStatus: 'CONFIRMED',
    })
      .populate('device game')
      .sort({ bookingDate: 1, startTime: 1 }),
    Booking.find(historyQuery)
      .populate('device game payments')
      .sort({ startAt: -1 })
      .limit(50),
    Payment.find({ customer: user._id }).sort({ createdAt: -1 }).limit(50),
    Booking.find({ customer: user._id }),
    MembershipUsage.find({ customer: user._id, usageDate: todayIST, status: { $ne: 'CANCELLED' } }),
  ]);

  // Outstanding balance across active uncancelled bookings
  const outstandingBalancePaise = allUserBookings
    .filter((b) => b.bookingStatus !== 'CANCELLED')
    .reduce((sum, b) => sum + (b.balanceRemaining || 0), 0);

  // Cancellation metrics
  const cancellations = allUserBookings.filter((b) => b.bookingStatus === 'CANCELLED');

  // Daily membership usage today
  const minutesUsedToday = todayUsages.reduce((sum, u) => sum + (u.duration || 0), 0);
  const plan = user.membership?.planId || null;
  const dailyLimitMinutes = plan?.dailyUsageLimit || 0;
  const remainingMinutesToday = plan?.isUnlimited
    ? Math.max(0, dailyLimitMinutes - minutesUsedToday)
    : 9999;

  return {
    customer: user.toSafeObject(),
    membershipVerification: {
      hasActiveMembership: user.membership?.status === 'ACTIVE',
      status: user.membership?.status || 'NONE',
      planName: plan?.name || 'No Active Membership',
      isUnlimited: plan?.isUnlimited || false,
      expiresAt: user.membership?.expiresAt || null,
      dailyUsageLimitMinutes: dailyLimitMinutes,
      minutesUsedToday,
      remainingMinutesToday,
      includesExclusiveGames: plan?.includesExclusiveGames || false,
    },
    metrics: {
      totalBookingsCount: allUserBookings.length,
      upcomingBookingsCount: upcomingBookings.length,
      cancellationsCount: cancellations.length,
      outstandingBalancePaise,
      outstandingBalanceRupees: outstandingBalancePaise / 100,
    },
    upcomingBookings,
    gamingHistory,
    payments,
    cancellations: cancellations.slice(0, 10),
  };
}

/**
 * 4. Register Walk-In Customer at Reception
 * Mandatory Fields: Customer Name, Email Address, and Mobile Number
 * Enforces strict validation, prohibits fake/placeholder emails, prevents duplicate records, and avoids overwriting.
 */
export async function registerCustomerAtReception({ name, phone, email, staffUser }) {
  // 1. Validate Customer Name
  if (!name || !name.trim()) {
    const err = new Error('Customer full name is mandatory.');
    err.status = 400;
    throw err;
  }

  // 2. Validate & Normalize Mobile Number (Optional for front-desk walk-in)
  let cleanPhone = null;
  if (phone && String(phone).trim()) {
    cleanPhone = normalizePhone(phone);
    if (!isValidIndianPhone(cleanPhone)) {
      const err = new Error('Mobile number must be a valid 10-digit number (e.g. 9876543210).');
      err.status = 400;
      throw err;
    }
  }

  // 3. Validate & Normalize Email Address (Optional for front-desk walk-in)
  let cleanEmail = null;
  if (email && String(email).trim()) {
    cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) {
      const err = new Error('Please enter a valid email address (e.g. customer@example.com).');
      err.status = 400;
      throw err;
    }
    if (isPlaceholderEmail(cleanEmail)) {
      const err = new Error('Placeholder, test, or generic email addresses are not permitted. Please enter the customer\'s real email address.');
      err.status = 400;
      throw err;
    }
  }

  // 4. Check for existing customers using normalized email and mobile values (never match by name alone)
  const existingByPhone = cleanPhone
    ? await User.findOne({
        $or: [
          { phone: cleanPhone },
          { phone: `+91${cleanPhone}` },
          { phone: `+91 ${cleanPhone}` },
        ],
      })
    : null;

  const existingByEmail = cleanEmail ? await User.findOne({ email: cleanEmail }) : null;

  // Prevent conflicting accounts
  if (existingByPhone && existingByEmail && existingByPhone._id.toString() !== existingByEmail._id.toString()) {
    const err = new Error(
      `Conflicting customer records found: Mobile ${cleanPhone} belongs to '${existingByPhone.name}', while email '${cleanEmail}' is registered to '${existingByEmail.name}'.`
    );
    err.status = 409;
    throw err;
  }

  const existingUser = existingByPhone || existingByEmail;
  if (existingUser) {
    return {
      customer: existingUser.toSafeObject(),
      alreadyExists: true,
      accountType: existingUser.accountType || 'REGISTERED',
      isGuest: existingUser.accountType === 'GUEST' || !!existingUser.isGuest,
      message: `Existing ${existingUser.accountType === 'GUEST' ? 'Guest' : 'Registered'} profile found for '${existingUser.name}' (${existingUser.phone || 'No mobile'}, ${existingUser.email || 'No email'}).`,
    };
  }

  // 5. Generate secure random initial password for walk-in guest accounts
  const tempPassword = `NoahPass_${Math.random().toString(36).slice(-8)}!1`;

  const newUser = await User.create({
    name: name.trim(),
    phone: cleanPhone,
    email: cleanEmail,
    password: tempPassword,
    role: 'customer',
    accountType: 'GUEST',
    isGuest: true,
  });

  await logReceptionistActivity({
    staffUser,
    action: 'REGISTER_CUSTOMER',
    customerId: newUser._id,
    description: `Registered new walk-in customer '${newUser.name}' (${newUser.phone || 'No mobile'}, ${newUser.email || 'No email'})`,
  });

  return {
    customer: newUser.toSafeObject(),
    alreadyExists: false,
    message: 'Customer registered successfully at front desk.',
  };
}

/**
 * 5. Create Walk-In Booking at Front Desk
 */
export async function createWalkInBooking({
  customerId,
  deviceId,
  gameId = null,
  pricingCategory = null,
  gameClassification = null,
  isVenueSelection = false,
  bookingType = 'PRIVATE',
  bookingDate,
  startTime,
  duration = 1,
  numberOfPlayers = 1,
  notes = '',
  paymentMethod = 'CASH',
  paymentAmountPaise = 0,
  transactionReference = '',
  staffUser,
  useMembershipFreeHours = false,
  isCombinedBooking = false,
  bookingScope = null,
}) {
  const now = new Date();
  const todayIST = formatISTDate(now);
  const targetDate = bookingDate || todayIST;
  const resolvedClassification = gameClassification || pricingCategory || null;

  // 1. Create booking using existing atomic booking engine (shared sessions disabled)
  const booking = await createBookingAtomic({
    customerId,
    deviceId,
    gameId: isVenueSelection ? null : gameId,
    pricingCategory: resolvedClassification,
    gameClassification: resolvedClassification,
    isVenueSelection: Boolean(isVenueSelection),
    bookingType: 'PRIVATE',
    bookingDate: targetDate,
    startTime,
    duration,
    numberOfPlayers,
    notes: notes ? `Walk-in: ${notes}` : 'Walk-in booking created at reception counter',
    applyMembershipBenefit: Boolean(useMembershipFreeHours),
    isWalkIn: true,
    isCombinedBooking: Boolean(isCombinedBooking || bookingScope === 'BOTH_PS5' || String(deviceId) === 'BOTH_PS5'),
    bookingScope,
  });

  // 2. Mark as Walk-In
  booking.isWalkIn = true;
  booking.walkInCreatedBy = staffUser._id;

  // 3. Handle Immediate Counter Payment if provided
  let paymentRecord = null;
  if (paymentAmountPaise > 0) {
    const internalPaymentId = `PAY-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;
    const receiptNumber = `REC-WALKIN-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;

    paymentRecord = await Payment.create({
      paymentId: internalPaymentId,
      receiptNumber,
      customer: customerId,
      booking: booking._id,
      collectedBy: staffUser._id,
      amount: Math.min(paymentAmountPaise, booking.totalAmount),
      currency: 'INR',
      paymentMethod: paymentMethod === 'COUNTER_UPI' ? 'COUNTER_UPI' : 'CASH',
      paymentGateway: paymentMethod === 'COUNTER_UPI' ? 'OFFLINE_COUNTER_UPI' : 'OFFLINE_CASH',
      paymentStatus: 'PAID',
      paymentPurpose: 'WALKIN_OFFLINE',
      transactionReference: transactionReference || 'Front Desk Counter',
      paidAt: now,
      notes: `Walk-in counter payment collected by ${staffUser.name || 'Staff'}`,
      auditTrail: [
        {
          status: 'PAID',
          changedBy: staffUser._id,
          reason: `Walk-in payment via ${paymentMethod}`,
          timestamp: now,
        },
      ],
    });

    booking.payments.push(paymentRecord._id);
    booking.amountPaid = (booking.amountPaid || 0) + paymentRecord.amount;
    booking.balanceRemaining = Math.max(0, booking.totalAmount - booking.amountPaid);
    booking.paymentStatus = booking.balanceRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';
    if (booking.advanceRequired && booking.amountPaid >= (booking.advanceAmount || 0)) {
      booking.isAdvancePaid = true;
    }
  }

  // 4. Auto check-in if session starts immediately (now is between startAt and endAt)
  if (now >= booking.startAt && now < booking.endAt) {
    const bookedDuration = booking.duration || 1;
    const scheduledEndAt = new Date(now.getTime() + bookedDuration * 3600 * 1000);
    const formattedEndTime = formatISTTime(scheduledEndAt);

    booking.checkInStatus = 'CHECKED_IN';
    booking.checkedInAt = now;
    booking.checkedInBy = staffUser._id;
    booking.sessionStatus = 'ACTIVE';
    booking.sessionStartedAt = now;
    booking.sessionStartedBy = staffUser._id;
    booking.startAt = now;
    booking.startTime = formatISTTime(now);
    booking.endAt = scheduledEndAt;
    booking.endTime = formattedEndTime;
  }

  await booking.save();

  if (booking.sessionStatus === 'ACTIVE') {
    let gamingSession = await GamingSession.findOne({ booking: booking._id });
    const scheduledEndAt = booking.endAt;
    if (!gamingSession) {
      gamingSession = new GamingSession({
        booking: booking._id,
        customer: booking.customer._id,
        device: booking.device._id,
        game: booking.game?._id || null,
        startedAt: now,
        scheduledEndAt,
        status: 'ACTIVE',
      });
    } else {
      gamingSession.status = 'ACTIVE';
      gamingSession.startedAt = now;
      gamingSession.scheduledEndAt = scheduledEndAt;
      gamingSession.actualEndAt = null;
    }
    await gamingSession.save();
  }

  await logReceptionistActivity({
    staffUser,
    action: 'CREATE_WALKIN_BOOKING',
    bookingId: booking.bookingId,
    customerId,
    paymentReference: paymentRecord?.receiptNumber || '',
    description: `Walk-in booking created for ${booking.numberOfPlayers} player(s) on ${booking.bookingDate} at ${booking.startTime}`,
    details: {
      deviceId,
      gameId,
      duration,
      paymentAmountPaise,
      paymentMethod,
    },
  });

  // Populate for return
  const populated = await Booking.findById(booking._id).populate('customer device devices game payments');

  if (paymentRecord && populated?.customer?.email) {
    sendPaymentSuccessEmail({
      payment: paymentRecord,
      customer: populated.customer,
      booking: populated,
      eventKey: `PAYMENT_SUCCESS_${paymentRecord._id}`,
    }).catch((e) => console.error('[Receptionist Walk-in Payment Email Error]:', e.message));
  }
  return {
    booking: populated,
    payment: paymentRecord,
  };
}

/**
 * 6. Booking Check-in
 */
export async function checkInBooking({ bookingId, staffUser, paymentCollection, gameId = null }) {
  const isOid = mongoose.Types.ObjectId.isValid(bookingId);
  const booking = await Booking.findOne(
    isOid
      ? { $or: [{ bookingId: String(bookingId).toUpperCase() }, { _id: bookingId }] }
      : { bookingId: String(bookingId).toUpperCase() }
  ).populate('customer device devices game payments');

  if (!booking) {
    const err = new Error('Booking reservation not found.');
    err.status = 404;
    throw err;
  }

  if (booking.bookingStatus === 'CANCELLED') {
    const err = new Error('Cannot check in a cancelled booking.');
    err.status = 400;
    throw err;
  }

  if (booking.checkInStatus === 'CHECKED_IN') {
    const err = new Error(`Booking ${booking.bookingId} is already checked in.`);
    err.status = 400;
    throw err;
  }

  // Assign or update game if specified by staff at check-in
  if (gameId) {
    const game = await Game.findById(gameId);
    if (!game) {
      const err = new Error('Selected game not found.');
      err.status = 404;
      throw err;
    }

    // Validate pricing category compatibility:
    // If booking was booked as NON_EXCLUSIVE, staff cannot assign an exclusive game without authorization
    if (booking.gameClassification === 'NON_EXCLUSIVE' && (game.isExclusive || /GTA/i.test(game.name))) {
      const err = new Error('Cannot assign an exclusive title to a standard non-exclusive reservation.');
      err.status = 400;
      throw err;
    }

    booking.game = game._id;
    booking.gameTitle = game.name;
    booking.isVenueSelection = false;
  }

  const now = new Date();

  // If receptionist collects outstanding balance at check-in
  let paymentRecord = null;
  if (paymentCollection && paymentCollection.amountPaise > 0) {
    const payAmount = Math.min(paymentCollection.amountPaise, booking.balanceRemaining);
    const internalPaymentId = `PAY-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;
    const receiptNumber = `REC-CHKIN-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;

    paymentRecord = await Payment.create({
      paymentId: internalPaymentId,
      receiptNumber,
      customer: booking.customer._id,
      booking: booking._id,
      collectedBy: staffUser._id,
      amount: payAmount,
      currency: 'INR',
      paymentMethod: paymentCollection.paymentMethod === 'COUNTER_UPI' ? 'COUNTER_UPI' : 'CASH',
      paymentGateway: paymentCollection.paymentMethod === 'COUNTER_UPI' ? 'OFFLINE_COUNTER_UPI' : 'OFFLINE_CASH',
      paymentStatus: 'PAID',
      paymentPurpose: 'BOOKING_BALANCE',
      transactionReference: paymentCollection.transactionReference || 'Check-in counter',
      paidAt: now,
      notes: `Balance payment collected at check-in by ${staffUser.name || 'Staff'}`,
    });

    booking.payments.push(paymentRecord._id);
    booking.amountPaid = (booking.amountPaid || 0) + payAmount;
    booking.balanceRemaining = Math.max(0, booking.totalAmount - booking.amountPaid);
    booking.paymentStatus = booking.balanceRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';
  }

  // Update check-in and start active session
  const bookedDurationHours = booking.duration || 1;
  const scheduledEndAt = new Date(now.getTime() + bookedDurationHours * 3600 * 1000);
  const formattedEndTime = formatISTTime(scheduledEndAt);

  booking.checkInStatus = 'CHECKED_IN';
  booking.checkedInAt = now;
  booking.checkedInBy = staffUser._id;
  booking.sessionStatus = 'ACTIVE';
  booking.sessionStartedAt = now;
  booking.sessionStartedBy = staffUser._id;
  booking.startAt = now;
  booking.startTime = formatISTTime(now);
  booking.endAt = scheduledEndAt;
  booking.endTime = formattedEndTime;

  await booking.save();

  // Initialize or update GamingSession for Phase 8 automation
  let gamingSession = await GamingSession.findOne({ booking: booking._id });
  if (!gamingSession) {
    gamingSession = new GamingSession({
      booking: booking._id,
      customer: booking.customer._id,
      device: booking.device._id,
      game: booking.game?._id || null,
      startedAt: now,
      scheduledEndAt,
      status: 'ACTIVE',
    });
  } else {
    gamingSession.status = 'ACTIVE';
    gamingSession.startedAt = now;
    gamingSession.scheduledEndAt = scheduledEndAt;
    gamingSession.actualEndAt = null;
  }
  await gamingSession.save();

  await logReceptionistActivity({
    staffUser,
    action: 'CHECK_IN_BOOKING',
    bookingId: booking.bookingId,
    customerId: booking.customer._id,
    paymentReference: paymentRecord?.receiptNumber || '',
    description: `Customer checked in for session ${booking.bookingId} on ${booking.device?.name}`,
  });

  const updated = await Booking.findById(booking._id).populate('customer device devices game payments');

  if (paymentRecord && updated?.customer?.email) {
    sendPaymentSuccessEmail({
      payment: paymentRecord,
      customer: updated.customer,
      booking: updated,
      eventKey: `PAYMENT_SUCCESS_${paymentRecord._id}`,
    }).catch((e) => console.error('[Receptionist Check-in Payment Email Error]:', e.message));
  }
  return {
    booking: updated,
    payment: paymentRecord,
  };
}

/**
 * 7. Mark No-Show for Missed Booking
 */
export async function markBookingNoShow({ bookingId, staffUser, reason = '' }) {
  const booking = await Booking.findOne({
    $or: [{ bookingId: bookingId.toUpperCase() }, { _id: bookingId }],
  });

  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  if (booking.checkInStatus === 'CHECKED_IN') {
    const err = new Error('Cannot mark an already checked-in booking as no-show.');
    err.status = 400;
    throw err;
  }

  booking.checkInStatus = 'NO_SHOW';
  booking.bookingStatus = 'CANCELLED';
  booking.cancellationReason = reason || 'Customer marked No-Show by reception desk';
  booking.cancelledAt = new Date();

  await booking.save();

  // Cancel gaming session if exists
  let gamingSession = await GamingSession.findOne({ booking: booking._id });
  if (gamingSession) {
    gamingSession.status = 'CANCELLED';
    await gamingSession.save();
  }

  await logReceptionistActivity({
    staffUser,
    action: 'MARK_NO_SHOW',
    bookingId: booking.bookingId,
    customerId: booking.customer,
    description: `Marked reservation ${booking.bookingId} as NO_SHOW`,
  });

  return booking;
}

/**
 * 8. Live Active Gaming Sessions
 */
export async function getActiveSessions() {
  const now = new Date();
  const sessions = await Booking.find({
    sessionStatus: { $in: ['ACTIVE', 'EXTENDED', 'TIME_EXPIRED', 'AWAITING_RECEPTIONIST'] },
    bookingStatus: { $nin: ['COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'] },
    sessionCompletedAt: null,
  })
    .populate('customer device devices game payments')
    .sort({ endAt: 1 });

  return sessions.map((s) => {
    const remainingSeconds = Math.max(
      0,
      Math.floor((new Date(s.endAt).getTime() - now.getTime()) / 1000)
    );
    const elapsedMinutes = Math.floor(
      (now.getTime() - new Date(s.sessionStartedAt || s.startAt).getTime()) / 60000
    );
    const isOverdue = now > new Date(s.endAt);

    const gameDisplayName = s.isVenueSelection
      ? 'Select Game at Venue'
      : (s.game?.name || s.gameTitle || 'Game Not Selected');
    const isExclusiveGame = Boolean(s.game?.isExclusive || s.gameClassification === 'EXCLUSIVE' || (s.game?.name && /GTA/i.test(s.game.name)));
    const isGTA6 = Boolean((s.game?.name && /GTA/i.test(s.game.name)) || (s.gameTitle && /GTA/i.test(s.gameTitle)));

    return {
      _id: s._id,
      bookingId: s.bookingId,
      customer: s.customer,
      device: s.device,
      game: s.game,
      isVenueSelection: s.isVenueSelection,
      gameTitle: s.gameTitle,
      gameName: gameDisplayName,
      isExclusiveGame,
      isGTA6,
      bookingType: s.bookingType,
      bookingModeDisplay: s.bookingType === 'PRIVATE' ? 'Private Session' : 'Shared Session',
      numberOfPlayers: s.numberOfPlayers,
      startTime: s.startTime,
      endTime: s.endTime,
      startAt: s.startAt,
      endAt: s.endAt,
      duration: s.duration,
      originalDurationHours: Math.max(
        0.5,
        (s.duration || 1) - (s.extensions || []).reduce((acc, ext) => acc + (ext.extendedDurationHours || 0), 0)
      ),
      originalAmountPaise: Math.max(0, (s.totalAmount || 0) - (s.extensionTotalAmountPaise || 0)),
      originalAmountRupees: Math.max(0, (s.totalAmount || 0) - (s.extensionTotalAmountPaise || 0)) / 100,
      extensionTotalAmountPaise: s.extensionTotalAmountPaise || 0,
      extensionTotalAmountRupees: (s.extensionTotalAmountPaise || 0) / 100,
      isCombinedBooking: Boolean(s.isCombinedBooking),
      devices: s.devices || [],
      gameClassification: s.gameClassification || 'NON_EXCLUSIVE',
      totalAmountPaise: s.totalAmount,
      totalAmountRupees: s.totalAmount / 100,
      amountPaidPaise: s.amountPaid,
      amountPaidRupees: s.amountPaid / 100,
      balanceRemainingPaise: s.balanceRemaining,
      balanceRemainingRupees: s.balanceRemaining / 100,
      paymentStatus: s.paymentStatus,
      checkInStatus: s.checkInStatus,
      sessionStatus: s.sessionStatus,
      sessionStartedAt: s.sessionStartedAt,
      remainingSeconds,
      remainingMinutes: Math.ceil(remainingSeconds / 60),
      elapsedMinutes,
      isOverdue,
      extensions: s.extensions || [],
    };
  });
}

/**
 * 9. Start Session (Explicit Start)
 */
export async function startSession({ bookingId, staffUser }) {
  const booking = await Booking.findById(bookingId).populate('customer device devices game');
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  const now = new Date();
  const bookedDurationHours = booking.duration || 1;
  const scheduledEndAt = new Date(now.getTime() + bookedDurationHours * 3600 * 1000);
  const formattedEndTime = formatISTTime(scheduledEndAt);

  booking.sessionStatus = 'ACTIVE';
  booking.sessionStartedAt = now;
  booking.sessionStartedBy = staffUser._id;
  booking.startAt = now;
  booking.startTime = formatISTTime(now);
  booking.endAt = scheduledEndAt;
  booking.endTime = formattedEndTime;
  if (booking.checkInStatus !== 'CHECKED_IN') {
    booking.checkInStatus = 'CHECKED_IN';
    booking.checkedInAt = now;
    booking.checkedInBy = staffUser._id;
  }

  await booking.save();

  // Initialize or update GamingSession
  let gamingSession = await GamingSession.findOne({ booking: booking._id });
  if (!gamingSession) {
    gamingSession = new GamingSession({
      booking: booking._id,
      customer: booking.customer._id,
      device: booking.device._id,
      game: booking.game?._id || null,
      startedAt: now,
      scheduledEndAt,
      status: 'ACTIVE',
    });
  } else {
    gamingSession.status = 'ACTIVE';
    gamingSession.startedAt = now;
    gamingSession.scheduledEndAt = scheduledEndAt;
    gamingSession.actualEndAt = null;
  }
  await gamingSession.save();

  await logReceptionistActivity({
    staffUser,
    action: 'START_SESSION',
    bookingId: booking.bookingId,
    customerId: booking.customer._id,
    description: `Started active gaming timer for ${booking.bookingId} on ${booking.device?.name}`,
  });

  return booking;
}

/**
 * Preview Session Extension with Authoritative Dynamic Pricing Breakdown & Membership Free Hours
 */
export async function previewSessionExtension({
  bookingId,
  extendedDurationHours = 1,
  useMembershipFreeHours = false,
}) {
  const booking = await Booking.findById(bookingId).populate('customer device devices game');
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  const parsedDuration = Number(extendedDurationHours);
  if (!parsedDuration || parsedDuration <= 0 || parsedDuration > 4) {
    const err = new Error('Extension duration must be between 0.5 and 4 hours.');
    err.status = 400;
    throw err;
  }

  const previousEndAt = new Date(booking.endAt || new Date());
  const previousEndTime = booking.endTime || formatISTTime(previousEndAt);
  const newEndAt = new Date(previousEndAt.getTime() + parsedDuration * 3600 * 1000);
  const newEndTime = formatISTTime(newEndAt);

  // Check closing hours dynamically from schedule service
  let exceedsClosingHours = false;
  let closingHoursWarning = null;
  const bookingDateStr = booking.bookingDate || formatISTDate(newEndAt);
  let effectiveCloseTime = '23:00';
  try {
    const effectiveDay = await scheduleService.getEffectiveDaySchedule(bookingDateStr);
    if (effectiveDay.isClosed) {
      exceedsClosingHours = true;
      closingHoursWarning = `Cannot extend session: Lounge is closed on ${bookingDateStr} (${effectiveDay.reason || 'Closed'}).`;
    } else if (effectiveDay.closeTime) {
      effectiveCloseTime = effectiveDay.closeTime;
    }
  } catch (e) {
    effectiveCloseTime = '23:00';
  }

  if (!exceedsClosingHours) {
    const [closeH, closeM] = effectiveCloseTime.split(':').map(Number);
    const [endHour, endMin] = newEndTime.split(':').map(Number);
    if (endHour > closeH || (endHour === closeH && endMin > closeM)) {
      exceedsClosingHours = true;
      closingHoursWarning = `Cannot extend session beyond lounge operating hours (Closes at ${effectiveCloseTime} IST).`;
    }
  }

  // Check physical device conflict during extension window across all reserved consoles
  const targetDeviceIds =
    Array.isArray(booking.devices) && booking.devices.length > 0
      ? booking.devices.map((d) => d._id || d)
      : [booking.device._id];

  const conflictingBookings = await Booking.find({
    $or: [{ device: { $in: targetDeviceIds } }, { devices: { $in: targetDeviceIds } }],
    bookingStatus: { $in: ['CONFIRMED', 'COMPLETED'] },
    sessionStatus: { $ne: 'COMPLETED' },
    _id: { $ne: booking._id },
    startAt: { $lt: newEndAt },
    endAt: { $gt: previousEndAt },
  }).populate('game device');

  const isExclusiveSession = Boolean(
    booking.game?.isExclusive ||
    booking.gameClassification === 'EXCLUSIVE' ||
    (booking.game?.name && /GTA/i.test(booking.game.name))
  );

  let hasConflict = false;
  let conflictWarning = null;

  if (conflictingBookings.length > 0) {
    hasConflict = true;
    const nextB = conflictingBookings[0];
    conflictWarning = `${booking.isCombinedBooking ? 'One of the PS5 consoles is' : 'Station is'} reserved by upcoming booking ${nextB.bookingId} starting at ${nextB.startTime}.`;
  }

  // Fetch customer's membership quota details
  const quota = await getCustomerMembershipQuota({
    customerId: booking.customer?._id,
    dateIST: booking.bookingDate,
  });

  // Calculate standard extension pricing
  const standardPricing = await calculateSessionPrice({
    deviceId: booking.device._id,
    gameId: booking.isVenueSelection ? null : (booking.game?._id || null),
    pricingCategory: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    gameClassification: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    isVenueSelection: booking.isVenueSelection,
    durationMinutes: Math.round(parsedDuration * 60),
    playersCount: booking.numberOfPlayers,
    isCombinedBooking: Boolean(booking.isCombinedBooking),
    deviceIds: targetDeviceIds,
    customerId: booking.customer?._id,
    bookingDate: booking.bookingDate,
    startTime: previousEndTime,
    bookingType: booking.bookingType,
    applyMembershipBenefit: false, // Standard base rate without auto deduction
  });

  const rate = standardPricing.pricingRule.ratePerUnitRupees;
  const ratePaise = standardPricing.pricingRule.ratePerUnitPaise;
  const halfHourRatePaise = standardPricing.pricingRule.halfHourRatePaise;
  const halfHourRateRupees = standardPricing.pricingRule.halfHourRateRupees;
  const billingType = standardPricing.pricingRule.billingType;
  const billableUnits = billingType === 'PER_DEVICE_HOURLY' ? 1 : booking.numberOfPlayers;

  let freeHoursApplied = 0;
  let paidDurationHours = parsedDuration;
  let additionalAmountRupees = standardPricing.totalAmountRupees;
  let additionalAmountPaise = standardPricing.totalAmountPaise;
  let membershipDiscountRupees = 0;
  let calculationFormula = '';

  const canUseFreeHours = Boolean(
    useMembershipFreeHours &&
    quota.isEligibleForFreeHours &&
    quota.remainingHours > 0 &&
    !isExclusiveSession
  );

  if (canUseFreeHours) {
    freeHoursApplied = Math.min(parsedDuration, quota.remainingHours);
    paidDurationHours = Math.max(0, parsedDuration - freeHoursApplied);
    additionalAmountPaise = computeDurationCostPaise({
      hourlyPaise: ratePaise,
      halfHourPaise: halfHourRatePaise,
      durationMinutes: Math.round(paidDurationHours * 60),
      players: billableUnits,
      billingType,
    });
    additionalAmountRupees = additionalAmountPaise / 100;
    membershipDiscountRupees = Math.max(0, standardPricing.totalAmountPaise - additionalAmountPaise) / 100;

    if (freeHoursApplied > 0 && paidDurationHours > 0) {
      calculationFormula = `${freeHoursApplied}h Free (${quota.planName}) + ${paidDurationHours}h = ₹${additionalAmountRupees}`;
    } else if (freeHoursApplied > 0 && paidDurationHours === 0) {
      calculationFormula = `${freeHoursApplied}h Free (${quota.planName}) = ₹0`;
    } else {
      calculationFormula = `₹${rate}/hr (+₹${halfHourRateRupees}/30m) × ${parsedDuration}h × ${billableUnits} = ₹${additionalAmountRupees}`;
    }
  } else {
    // Option A: Cash / Counter Payment (0 free hours deducted)
    additionalAmountRupees = standardPricing.totalAmountRupees;
    additionalAmountPaise = standardPricing.totalAmountPaise;
    freeHoursApplied = 0;
    paidDurationHours = parsedDuration;
    membershipDiscountRupees = 0;
    const hrsLabel = standardPricing.hasHalfHour
      ? `${standardPricing.completeHours}h @ ₹${rate}/hr + 30m @ ₹${halfHourRateRupees}`
      : `₹${rate}/hr × ${parsedDuration}h`;
    if (billingType === 'PER_DEVICE_HOURLY') {
      calculationFormula = `${hrsLabel} = ₹${additionalAmountRupees} (Paid in Full)`;
    } else {
      calculationFormula = `${hrsLabel} × ${billableUnits} player${billableUnits > 1 ? 's' : ''} = ₹${additionalAmountRupees} (Paid in Full)`;
    }
  }

  const gameDisplayName = booking.isVenueSelection
    ? 'Select Game at Venue'
    : (booking.game?.name || booking.gameTitle || 'Game Not Selected');

  return {
    bookingId: booking.bookingId,
    sessionId: booking._id,
    customerName: booking.customer?.name || 'Walk-In Player',
    deviceName: booking.device.name,
    deviceCode: booking.device.deviceCode,
    deviceType: booking.device.deviceType,
    gameName: gameDisplayName,
    isExclusiveGame: isExclusiveSession,
    isGTA6: Boolean((booking.game?.name && /GTA/i.test(booking.game.name)) || (booking.gameTitle && /GTA/i.test(booking.gameTitle))),
    bookingType: booking.bookingType,
    bookingModeDisplay: booking.bookingType === 'PRIVATE' ? 'Private Session' : 'Shared Session',
    numberOfPlayers: booking.numberOfPlayers,
    billableUnits,
    previousEndTime,
    previousEndAt,
    newEndTime,
    newEndAt,
    extendedDurationHours: parsedDuration,
    hourlyRateRupees: rate,
    billingType,
    pricingRuleName: standardPricing.pricingRule.name,
    calculationFormula,
    additionalAmountPaise,
    additionalAmountRupees,
    membershipApplied: freeHoursApplied > 0,
    freeHoursApplied,
    paidDurationHours,
    membershipDiscountRupees,
    canExtend: !exceedsClosingHours && !hasConflict,
    warning: exceedsClosingHours ? closingHoursWarning : conflictWarning,
    quota,
    useMembershipFreeHours: Boolean(useMembershipFreeHours),
  };
}

/**
 * 10. Session Extension
 */
export async function extendSession({
  bookingId,
  extendedDurationHours,
  paymentMethod = 'CASH',
  paymentAmountPaise = 0,
  transactionReference = '',
  staffUser,
  notes = '',
  useMembershipFreeHours = false,
}) {
  const booking = await Booking.findById(bookingId).populate('customer device devices game');
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  if (!['ACTIVE', 'EXTENDED', 'TIME_EXPIRED', 'AWAITING_RECEPTIONIST'].includes(booking.sessionStatus)) {
    const err = new Error(`Cannot extend session with status '${booking.sessionStatus}'. Session must be active or awaiting extension.`);
    err.status = 400;
    throw err;
  }

  const parsedDuration = Number(extendedDurationHours);
  if (!parsedDuration || parsedDuration <= 0 || parsedDuration > 4) {
    const err = new Error('Extension duration must be between 0.5 and 4 hours.');
    err.status = 400;
    throw err;
  }

  const previousEndAt = new Date(booking.endAt || new Date());
  const previousEndTime = booking.endTime || formatISTTime(previousEndAt);
  const newEndAt = new Date(previousEndAt.getTime() + parsedDuration * 3600 * 1000);
  const newEndTime = formatISTTime(newEndAt);

  // Check closing hours dynamically from schedule service
  const bookingDateStr = booking.bookingDate || formatISTDate(newEndAt);
  let effectiveCloseTime = '23:00';
  try {
    const effectiveDay = await scheduleService.getEffectiveDaySchedule(bookingDateStr);
    if (effectiveDay.isClosed) {
      const err = new Error(`Cannot extend session: Lounge is closed on ${bookingDateStr} (${effectiveDay.reason || 'Closed'}).`);
      err.status = 400;
      throw err;
    } else if (effectiveDay.closeTime) {
      effectiveCloseTime = effectiveDay.closeTime;
    }
  } catch (e) {
    if (e.status) throw e;
    effectiveCloseTime = '23:00';
  }

  const [closeH, closeM] = effectiveCloseTime.split(':').map(Number);
  const [endHour, endMin] = newEndTime.split(':').map(Number);
  if (endHour > closeH || (endHour === closeH && endMin > closeM)) {
    const err = new Error(`Cannot extend session beyond lounge operating hours (Closes at ${effectiveCloseTime} IST).`);
    err.status = 400;
    throw err;
  }

  // Check physical device conflict during the extension window across all reserved consoles
  const targetDeviceIds =
    Array.isArray(booking.devices) && booking.devices.length > 0
      ? booking.devices.map((d) => d._id || d)
      : [booking.device._id];

  const conflictingBookings = await Booking.find({
    $or: [{ device: { $in: targetDeviceIds } }, { devices: { $in: targetDeviceIds } }],
    bookingStatus: { $in: ['CONFIRMED', 'COMPLETED'] },
    sessionStatus: { $ne: 'COMPLETED' },
    _id: { $ne: booking._id },
    startAt: { $lt: newEndAt },
    endAt: { $gt: previousEndAt },
  }).populate('game');

  const isExclusiveSession = Boolean(
    booking.game?.isExclusive ||
    booking.gameClassification === 'EXCLUSIVE' ||
    (booking.game?.name && /GTA/i.test(booking.game.name))
  );

  if (conflictingBookings.length > 0) {
    const nextB = conflictingBookings[0];
    const err = new Error(
      `Cannot extend ${booking.isCombinedBooking ? 'combined PS5 booking' : booking.device.name}: Reserved by upcoming booking ${nextB.bookingId} starting at ${nextB.startTime}.`
    );
    err.status = 409;
    throw err;
  }

  // Pricing & Quota calculation
  const quota = await getCustomerMembershipQuota({
    customerId: booking.customer?._id,
    dateIST: booking.bookingDate,
  });

  const standardPricing = await calculateSessionPrice({
    deviceId: booking.device._id,
    gameId: booking.isVenueSelection ? null : (booking.game?._id || null),
    pricingCategory: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    gameClassification: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    isVenueSelection: booking.isVenueSelection,
    durationMinutes: Math.round(parsedDuration * 60),
    playersCount: booking.numberOfPlayers,
    isCombinedBooking: Boolean(booking.isCombinedBooking),
    deviceIds: targetDeviceIds,
    customerId: booking.customer?._id,
    bookingDate: booking.bookingDate,
    startTime: previousEndTime,
    bookingType: booking.bookingType,
    applyMembershipBenefit: false,
  });

  const ratePaise = standardPricing.pricingRule.ratePerUnitPaise;
  const halfHourRatePaise = standardPricing.pricingRule.halfHourRatePaise;
  const billingType = standardPricing.pricingRule.billingType;
  const isPerPlayer = billingType === 'PER_PLAYER_HOURLY';
  const players = booking.numberOfPlayers || 1;
  const billableUnits = billingType === 'PER_DEVICE_HOURLY' ? 1 : players;

  let freeHoursApplied = 0;
  let paidDurationHours = parsedDuration;
  let additionalAmountPaise = standardPricing.totalAmountPaise;

  const canApplyFreeHours = Boolean(
    useMembershipFreeHours &&
    quota.isEligibleForFreeHours &&
    quota.remainingHours > 0 &&
    !isExclusiveSession
  );

  if (canApplyFreeHours) {
    freeHoursApplied = Math.min(parsedDuration, quota.remainingHours);
    if (isPerPlayer && players > 1) {
      // 1 eligible member gets free hours applied to their seat; additional players pay configured per-player rate
      const memberPaidMins = Math.round(Math.max(0, parsedDuration - freeHoursApplied) * 60);
      const memberCostPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: memberPaidMins,
        players: 1,
        billingType,
      });
      const otherPlayersCostPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: Math.round(parsedDuration * 60),
        players: players - 1,
        billingType,
      });
      additionalAmountPaise = memberCostPaise + otherPlayersCostPaise;
    } else {
      paidDurationHours = Math.max(0, parsedDuration - freeHoursApplied);
      additionalAmountPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: Math.round(paidDurationHours * 60),
        players: billableUnits,
        billingType,
      });
    }

    // Record MembershipUsage for the free hours consumed
    if (freeHoursApplied > 0) {
      let resolvedSubId = quota.subscriptionId || booking.membershipSubscription || null;
      if (!resolvedSubId) {
        const activeSub = await MembershipSubscription.findOne({
          customer: booking.customer._id,
          status: 'ACTIVE',
          expirationDate: { $gt: new Date() },
        }).sort({ expirationDate: -1 });
        resolvedSubId = activeSub?._id || null;
      }

      if (resolvedSubId) {
        await MembershipUsage.create({
          customer: booking.customer._id,
          subscription: resolvedSubId,
          booking: booking._id,
          device: booking.device._id,
          game: booking.game?._id || null,
          usageDate: booking.bookingDate,
          startTime: previousEndTime,
          endTime: newEndTime,
          duration: Math.round(freeHoursApplied * 60),
          status: 'COMPLETED',
          notes: `Session extended +${parsedDuration}h using ${freeHoursApplied}h membership free allowance`,
        });
      }
    }
  }

  const now = new Date();
  const extensionId = `EXT-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const extensionNotes = `${notes ? notes + ' | ' : ''}${freeHoursApplied > 0 ? `Used ${freeHoursApplied}h membership free quota` : 'Cash/Counter extension (quota untouched)'}`;

  // Create extension record (field names match Booking.js & GamingSession.js schemas)
  const extensionEntry = {
    extensionId,
    extendedDurationHours: parsedDuration,
    previousEndTime,
    newEndTime,
    previousEndAt,
    newEndAt,
    additionalAmountPaise,
    extendedBy: staffUser._id,
    extendedAt: now,
    notes: extensionNotes,
  };

  // Validate GamingSession extension entry upfront before mutating Booking/Payment
  let gamingSession = await GamingSession.findOne({ booking: booking._id });
  if (gamingSession) {
    gamingSession.scheduledEndAt = newEndAt;
    gamingSession.status = 'EXTENDED';
    gamingSession.extensionHistory.push({
      extensionId,
      extendedDurationHours: parsedDuration,
      previousEndAt,
      newEndAt,
      extendedAt: now,
      extendedBy: staffUser._id,
      additionalAmountPaise,
      notes: extensionNotes,
    });
    gamingSession.reminderHistory = (gamingSession.reminderHistory || []).filter(
      (r) => !['15m', '5m', '1m'].includes(r.reminderType)
    );
    await gamingSession.validate();
  }

  // Atomic optimistic-lock update on Booking so two concurrent extensions cannot both succeed
  const expectedNewTotal = (booking.totalAmount || 0) + additionalAmountPaise;
  const expectedNewBalance = (booking.balanceRemaining || 0) + additionalAmountPaise;
  const payAmount = paymentAmountPaise > 0 ? Math.min(paymentAmountPaise, expectedNewBalance) : 0;

  let paymentRecord = null;
  const updatedBooking = await Booking.findOneAndUpdate(
    {
      _id: booking._id,
      endAt: previousEndAt,
      sessionStatus: { $in: ['ACTIVE', 'EXTENDED', 'TIME_EXPIRED', 'AWAITING_RECEPTIONIST'] },
    },
    {
      $push: { extensions: extensionEntry },
      $inc: {
        duration: parsedDuration,
        totalAmount: additionalAmountPaise,
        balanceRemaining: additionalAmountPaise,
        extensionTotalAmountPaise: additionalAmountPaise,
      },
      $set: {
        endTime: newEndTime,
        endAt: newEndAt,
        sessionStatus: 'EXTENDED',
      },
    },
    { new: true }
  ).populate('customer device devices game');

  if (!updatedBooking) {
    const err = new Error('Session was already modified or extended concurrently. Please refresh and try again.');
    err.status = 409;
    throw err;
  }

  // Re-attach updatedBooking reference for downstream steps & return value
  booking.duration = updatedBooking.duration;
  booking.endTime = updatedBooking.endTime;
  booking.endAt = updatedBooking.endAt;
  booking.totalAmount = updatedBooking.totalAmount;
  booking.balanceRemaining = updatedBooking.balanceRemaining;
  booking.extensionTotalAmountPaise = updatedBooking.extensionTotalAmountPaise;
  booking.sessionStatus = updatedBooking.sessionStatus;
  booking.extensions = updatedBooking.extensions;

  // Record extension payment if collected at desk (after atomic Booking lock succeeded)
  if (payAmount > 0) {
    const internalPaymentId = `PAY-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;
    const receiptNumber = `REC-EXT-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;

    paymentRecord = await Payment.create({
      paymentId: internalPaymentId,
      receiptNumber,
      customer: booking.customer._id,
      booking: booking._id,
      collectedBy: staffUser._id,
      amount: payAmount,
      currency: 'INR',
      paymentMethod: paymentMethod === 'COUNTER_UPI' ? 'COUNTER_UPI' : 'CASH',
      paymentGateway: paymentMethod === 'COUNTER_UPI' ? 'OFFLINE_COUNTER_UPI' : 'OFFLINE_CASH',
      paymentStatus: 'PAID',
      paymentPurpose: 'BOOKING_BALANCE',
      transactionReference: transactionReference || 'Counter Session Extension',
      paidAt: now,
      notes: `Extension payment for +${parsedDuration}h on ${booking.isCombinedBooking ? 'Both PS5 Stations' : booking.device.name}`,
    });

    booking.payments.push(paymentRecord._id);
    booking.amountPaid = (booking.amountPaid || 0) + payAmount;
    booking.balanceRemaining = Math.max(0, booking.totalAmount - booking.amountPaid);
    booking.paymentStatus = booking.balanceRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';
    await booking.save();
  }

  if (gamingSession) {
    await gamingSession.save();
  }

  await syncBookingFinancials(booking._id);

  await logReceptionistActivity({
    staffUser,
    action: 'EXTEND_SESSION',
    bookingId: booking.bookingId,
    customerId: booking.customer._id,
    paymentReference: paymentRecord?.receiptNumber || '',
    description: `Extended session ${booking.bookingId} by +${parsedDuration}h to ${newEndTime} (Added ₹${additionalAmountPaise / 100})`,
    details: {
      extendedDurationHours: parsedDuration,
      additionalAmountPaise,
      newEndTime,
    },
  });

  const updated = await Booking.findById(booking._id).populate('customer device devices game payments');

  if (paymentRecord && updated?.customer?.email) {
    sendPaymentSuccessEmail({
      payment: paymentRecord,
      customer: updated.customer,
      booking: updated,
      eventKey: `PAYMENT_SUCCESS_${paymentRecord._id}`,
    }).catch((e) => console.error('[Receptionist Extension Payment Email Error]:', e.message));
  }
  return {
    booking: updated,
    extension: extensionEntry,
    payment: paymentRecord,
  };
}

/**
 * 11. Complete Session
 */
export async function completeSession({
  bookingId,
  staffUser,
  paymentCollection,
  notes = '',
}) {
  const isOid = mongoose.Types.ObjectId.isValid(bookingId);
  const booking = await Booking.findOne(
    isOid
      ? { $or: [{ bookingId: String(bookingId).toUpperCase() }, { _id: bookingId }] }
      : { bookingId: String(bookingId).toUpperCase() }
  ).populate('customer device devices game payments');
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  // Idempotency guard: if already completed, do not create duplicate payments or logs
  if (booking.sessionStatus === 'COMPLETED' && booking.bookingStatus === 'COMPLETED') {
    return {
      booking,
      payment: null,
      alreadyCompleted: true,
    };
  }

  const now = new Date();
  const sessionStart = booking.sessionStartedAt || booking.startAt;
  const actualDurationMinutes = Math.max(1, Math.round((now.getTime() - new Date(sessionStart).getTime()) / 60000));

  // Atomically claim completion transition so two simultaneous checkout clicks cannot double-process
  const completionLock = await Booking.findOneAndUpdate(
    { _id: booking._id, sessionStatus: { $ne: 'COMPLETED' } },
    {
      $set: {
        sessionStatus: 'COMPLETED',
        bookingStatus: 'COMPLETED',
        sessionCompletedAt: now,
        sessionCompletedBy: staffUser._id,
        actualDurationMinutes,
        ...(notes
          ? { notes: `${booking.notes ? `${booking.notes} | ` : ''}Completion Note: ${notes}` }
          : {}),
      },
    },
    { new: true }
  );

  if (!completionLock) {
    const existingCompleted = await Booking.findById(booking._id).populate('customer device devices game payments');
    return {
      booking: existingCompleted,
      payment: null,
      alreadyCompleted: true,
    };
  }

  booking.sessionStatus = completionLock.sessionStatus;
  booking.bookingStatus = completionLock.bookingStatus;
  booking.sessionCompletedAt = completionLock.sessionCompletedAt;
  booking.sessionCompletedBy = completionLock.sessionCompletedBy;
  booking.actualDurationMinutes = completionLock.actualDurationMinutes;
  booking.notes = completionLock.notes;

  // Collect full or partial remaining balance if submitted (never create fake payments for Pay Later / Checkout Without Payment)
  let paymentRecord = null;
  if (paymentCollection && Number(paymentCollection.amountPaise) > 0 && booking.balanceRemaining > 0) {
    const requestedPaise = Math.round(Number(paymentCollection.amountPaise));
    const payAmount = Math.min(requestedPaise, booking.balanceRemaining);
    const internalPaymentId = `PAY-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;
    const receiptNumber = `REC-SETTLE-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;

    paymentRecord = await Payment.create({
      paymentId: internalPaymentId,
      receiptNumber,
      customer: booking.customer._id,
      booking: booking._id,
      collectedBy: staffUser._id,
      amount: payAmount,
      currency: 'INR',
      paymentMethod: paymentCollection.paymentMethod === 'COUNTER_UPI' ? 'COUNTER_UPI' : 'CASH',
      paymentGateway: paymentCollection.paymentMethod === 'COUNTER_UPI' ? 'OFFLINE_COUNTER_UPI' : 'OFFLINE_CASH',
      paymentStatus: 'PAID',
      paymentPurpose: 'BOOKING_BALANCE',
      transactionReference: paymentCollection.transactionReference || 'Checkout Settlement',
      paidAt: now,
      notes: `Final settlement collected at checkout by ${staffUser.name || 'Staff'}`,
    });

    booking.payments.push(paymentRecord._id);
    await booking.save();
  }

  // Always sync paymentStatus, amountPaid, and balanceRemaining from confirmed Payment records
  await syncBookingFinancials(booking._id);

  // Update or record membership usage if membership applied (always ensuring valid subscription ref)
  if (booking.membershipApplied && booking.customer) {
    const todayIST = formatISTDate(now);
    const existingUsage = await MembershipUsage.findOne({
      booking: booking._id,
      status: { $ne: 'CANCELLED' },
    });

    if (existingUsage) {
      existingUsage.status = 'COMPLETED';
      existingUsage.endTime = formatISTTime(now);
      existingUsage.duration = actualDurationMinutes;
      existingUsage.notes = `Completed gaming session on ${booking.device.name}`;
      await existingUsage.save();
    } else {
      let resolvedSubId =
        booking.membershipSubscription ||
        booking.customer?.membership?.subscriptionId ||
        null;

      if (!resolvedSubId) {
        const activeSub = await MembershipSubscription.findOne({
          customer: booking.customer._id,
          status: 'ACTIVE',
          expirationDate: { $gt: now },
        }).sort({ expirationDate: -1 });
        resolvedSubId = activeSub?._id || null;
      }

      if (resolvedSubId) {
        await MembershipUsage.create({
          customer: booking.customer._id,
          subscription: resolvedSubId,
          booking: booking._id,
          device: booking.device._id,
          game: booking.game?._id || null,
          usageDate: todayIST,
          startTime: booking.startTime,
          endTime: formatISTTime(now),
          duration: actualDurationMinutes,
          status: 'COMPLETED',
          notes: `Completed gaming session on ${booking.device.name}`,
        });
      }
    }
  }

  // Complete GamingSession(s) comprehensively to prevent ghost/zombie active timers
  const gamingSessions = await GamingSession.find({
    $or: [
      { booking: booking._id },
      { customer: booking.customer._id, device: booking.device._id, status: { $ne: 'COMPLETED' } },
    ],
  });
  for (const gs of gamingSessions) {
    gs.status = 'COMPLETED';
    gs.actualEndAt = now;
    gs.completedBy = staffUser._id;
    await gs.save();
  }

  await logReceptionistActivity({
    staffUser,
    action: 'COMPLETE_SESSION',
    bookingId: booking.bookingId,
    customerId: booking.customer._id,
    paymentReference: paymentRecord?.receiptNumber || '',
    description: `Completed gaming session ${booking.bookingId} (${actualDurationMinutes} mins actual duration)`,
    details: {
      actualDurationMinutes,
      balanceRemainingPaise: booking.balanceRemaining,
    },
  });

  const updated = await Booking.findById(booking._id).populate('customer device devices game payments');

  if (paymentRecord && updated?.customer?.email) {
    sendPaymentSuccessEmail({
      payment: paymentRecord,
      customer: updated.customer,
      booking: updated,
      eventKey: `PAYMENT_SUCCESS_${paymentRecord._id}`,
    }).catch((e) => console.error('[Receptionist Settlement Payment Email Error]:', e.message));
  }
  return {
    booking: updated,
    payment: paymentRecord,
  };
}

/**
 * 12. Counter Offline Payment Collection
 */
export async function collectReceptionistOfflinePayment({
  bookingId,
  amountPaise,
  paymentMethod = 'CASH',
  transactionReference = '',
  staffUser,
  notes = '',
}) {
  const isOid = mongoose.Types.ObjectId.isValid(bookingId);
  const booking = await Booking.findOne(
    isOid
      ? { $or: [{ bookingId: String(bookingId).toUpperCase() }, { _id: bookingId }] }
      : { bookingId: String(bookingId).toUpperCase() }
  ).populate('customer device devices game payments');
  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  const payAmount = Number(amountPaise);
  if (!payAmount || payAmount <= 0) {
    const err = new Error('Payment amount must be greater than 0.');
    err.status = 400;
    throw err;
  }

  if (booking.balanceRemaining <= 0) {
    const err = new Error('This booking has no outstanding balance.');
    err.status = 400;
    throw err;
  }

  const actualPay = Math.min(Math.round(payAmount), booking.balanceRemaining);
  const now = new Date();
  const internalPaymentId = `PAY-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;
  const receiptNumber = `REC-COUNTER-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(10000 + Math.random() * 90000)}`;

  // Atomically reserve the balance deduction on Booking first so concurrent payment requests cannot double-collect
  const lockedBooking = await Booking.findOneAndUpdate(
    { _id: booking._id, balanceRemaining: { $gte: actualPay } },
    {
      $inc: {
        amountPaid: actualPay,
        balanceRemaining: -actualPay,
      },
    },
    { new: true }
  );
  if (!lockedBooking) {
    const err = new Error('Booking balance was already updated concurrently. Please refresh and try again.');
    err.status = 409;
    throw err;
  }

  const normalizedMethod =
    paymentMethod === 'CARD'
      ? 'CARD'
      : paymentMethod === 'COUNTER_UPI' || paymentMethod === 'UPI'
      ? 'COUNTER_UPI'
      : 'CASH';
  const resolvedGateway =
    normalizedMethod === 'CARD'
      ? 'OFFLINE_CARD'
      : normalizedMethod === 'COUNTER_UPI'
      ? 'OFFLINE_COUNTER_UPI'
      : 'OFFLINE_CASH';

  let paymentRecord;
  try {
    paymentRecord = await Payment.create({
      paymentId: internalPaymentId,
      receiptNumber,
      customer: booking.customer._id,
      booking: booking._id,
      collectedBy: staffUser._id,
      amount: actualPay,
      currency: 'INR',
      paymentMethod: normalizedMethod,
      paymentGateway: resolvedGateway,
      paymentStatus: 'PAID',
      paymentPurpose: 'BOOKING_BALANCE',
      transactionReference: transactionReference || 'Front Desk Cash/UPI/Card',
      paidAt: now,
      notes: notes || `Offline payment collected at reception counter by ${staffUser.name || 'Staff'}`,
      auditTrail: [
        {
          status: 'PAID',
          changedBy: staffUser._id,
          reason: `Collected ₹${actualPay / 100} via ${normalizedMethod}`,
          timestamp: now,
        },
      ],
    });
  } catch (payErr) {
    // Roll back atomic balance increment if Payment creation failed
    await Booking.findByIdAndUpdate(booking._id, {
      $inc: { amountPaid: -actualPay, balanceRemaining: actualPay },
    });
    throw payErr;
  }

  if (booking.bookingStatus === 'PENDING') {
    booking.bookingStatus = 'CONFIRMED';
    booking.paymentExpiresAt = null;
  }
  if (!booking.payments.some((id) => String(id) === String(paymentRecord._id))) {
    booking.payments.push(paymentRecord._id);
  }
  await booking.save();

  const synced = await syncBookingFinancials(booking._id);
  if (synced?.booking) {
    booking.amountPaid = synced.booking.amountPaid;
    booking.balanceRemaining = synced.booking.balanceRemaining;
    booking.paymentStatus = synced.booking.paymentStatus;
  }

  await logReceptionistActivity({
    staffUser,
    action: 'COLLECT_PAYMENT',
    bookingId: booking.bookingId,
    customerId: booking.customer._id,
    paymentReference: receiptNumber,
    description: `Collected counter payment of ₹${actualPay / 100} (${paymentMethod}) for booking ${booking.bookingId}`,
    details: {
      amountPaise: actualPay,
      paymentMethod,
      balanceRemainingPaise: booking.balanceRemaining,
    },
  });

  // Generate structured receipt
  const receiptDoc = generateReceipt({
    payment: paymentRecord,
    booking,
    customer: booking.customer,
  });

  if (paymentRecord && booking?.customer?.email) {
    sendPaymentSuccessEmail({
      payment: paymentRecord,
      customer: booking.customer,
      booking,
      eventKey: `PAYMENT_SUCCESS_${paymentRecord._id}`,
    }).catch((e) => console.error('[Receptionist Counter Payment Email Error]:', e.message));
  }

  return {
    payment: paymentRecord,
    booking,
    receipt: receiptDoc.receiptData,
  };
}

/**
 * 13. Receptionist Activity Logs (Admin Only)
 */
export async function getReceptionistActivityLogs({
  staffId = null,
  action = null,
  startDate = null,
  endDate = null,
  limit = 50,
  page = 1,
}) {
  const query = {
    $or: [{ category: 'RECEPTIONIST' }, { userRole: 'receptionist' }],
  };

  if (staffId) query.userId = staffId;
  if (action) query.action = action;
  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }

  const parsedLimit = Math.min(100, Math.max(1, Number(limit)));
  const parsedPage = Math.max(1, Number(page));
  const skip = (parsedPage - 1) * parsedLimit;

  const [logs, total] = await Promise.all([
    ActivityLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(parsedLimit),
    ActivityLog.countDocuments(query),
  ]);

  return {
    logs,
    total,
    page: parsedPage,
    totalPages: Math.ceil(total / parsedLimit),
  };
}

/**
 * 14. Get Today's Bookings with Search & Filters
 */
export async function getTodayBookings({ search = '', status = '', checkInStatus = '' } = {}) {
  const todayIST = formatISTDate(new Date());
  const query = {
    bookingDate: todayIST,
  };

  if (status) {
    query.bookingStatus = status;
  }
  if (checkInStatus) {
    query.checkInStatus = checkInStatus;
  }

  let bookings = await Booking.find(query)
    .populate('customer device devices game payments')
    .sort({ startTime: 1, createdAt: -1 });

  if (search && search.trim()) {
    const cleanS = search.trim().toLowerCase();
    bookings = bookings.filter((b) => {
      const matchId = b.bookingId?.toLowerCase().includes(cleanS);
      const matchName = b.customer?.name?.toLowerCase().includes(cleanS);
      const matchPhone = b.customer?.phone?.includes(cleanS);
      const matchDevice = b.device?.name?.toLowerCase().includes(cleanS);
      const matchGame = b.game?.name?.toLowerCase().includes(cleanS);
      return matchId || matchName || matchPhone || matchDevice || matchGame;
    });
  }

  return bookings;
}

/**
 * 15. Get Upcoming Bookings
 */
export async function getUpcomingBookings({ limit = 50 } = {}) {
  const now = new Date();
  const todayIST = formatISTDate(now);

  const bookings = await Booking.find({
    bookingDate: { $gte: todayIST },
    bookingStatus: 'CONFIRMED',
    checkInStatus: { $ne: 'NO_SHOW' },
    endAt: { $gt: now },
  })
    .populate('customer device devices game payments')
    .sort({ startAt: 1 })
    .limit(limit);

  return bookings;
}

/**
 * 16. Get Single Booking Details for Front Desk
 */
export async function getBookingDetailsForReceptionist(bookingId) {
  const booking = await Booking.findOne({
    $or: [{ bookingId: bookingId.toUpperCase() }, { _id: bookingId }],
  }).populate('customer device devices game payments');

  if (!booking) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  return booking;
}

/**
 * 17. Get Pending Payments List
 */
export async function getPendingPaymentsList() {
  const bookings = await Booking.find({
    bookingStatus: { $nin: ['CANCELLED', 'REJECTED', 'EXPIRED'] },
    balanceRemaining: { $gt: 0 },
  })
    .populate('customer device devices game payments')
    .sort({ bookingDate: -1, startTime: -1 })
    .limit(100);

  return bookings;
}

/**
 * 18. Equipment Availability Timeline (PS5 Station 1, PS5 Station 2, Book Both PS5, Pool Table)
 * - Displays exact persisted startAt/endAt timestamps for occupied blocks.
 * - Rounds nextAvailableAt UP to the next 30-minute boundary (e.g. 12:23 -> 12:30, 12:30 -> 12:30, 12:31 -> 1:00).
 * - Excludes cancelled, rejected, expired, and checked-out (COMPLETED) bookings regardless of payment status.
 */
export async function getEquipmentAvailabilityTimeline(dateStr = null, referenceNow = null) {
  const now = referenceNow ? new Date(referenceNow) : new Date();
  const todayIST = formatISTDate(now);
  const targetDate = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : todayIST;

  const effectiveSchedule = await scheduleService.getEffectiveDaySchedule(targetDate);
  const openTime = effectiveSchedule.openTime || '10:00';
  const closeTime = effectiveSchedule.closeTime || '23:00';
  const dayOpenAt = parseISTDateTime(targetDate, openTime);
  const dayCloseAt = parseISTDateTime(targetDate, closeTime);

  const devices = await Device.find({ status: { $ne: 'INACTIVE' } }).sort({ deviceCode: 1, name: 1 }).lean();
  const ps5Devices = devices.filter((d) => d.deviceType === 'PS5');
  const poolDevice = devices.find((d) => d.deviceType === 'POOL') || null;
  const ps1 = ps5Devices[0] || null;
  const ps2 = ps5Devices[1] || null;

  const blockingBookings = await Booking.find({
    bookingStatus: { $nin: ['CANCELLED', 'REJECTED', 'EXPIRED'] },
    sessionStatus: { $ne: 'COMPLETED' },
    $or: [
      { bookingStatus: 'CONFIRMED' },
      {
        bookingStatus: 'PENDING',
        $or: [{ paymentExpiresAt: null }, { paymentExpiresAt: { $gt: now } }],
      },
    ],
    startAt: { $lt: dayCloseAt },
    endAt: { $gt: dayOpenAt },
  })
    .populate('customer', 'name phone')
    .populate('device', 'name deviceCode deviceType')
    .populate('devices', 'name deviceCode deviceType')
    .populate('game', 'name isExclusive')
    .sort({ startAt: 1 })
    .lean();

  const serializeBlock = (b) => {
    const startAt = new Date(b.startAt);
    const endAt = new Date(b.endAt);
    const isActive =
      ['ACTIVE', 'EXTENDED', 'TIME_EXPIRED', 'AWAITING_RECEPTIONIST'].includes(b.sessionStatus) ||
      (now >= startAt && now < endAt);
    const gameName = b.isVenueSelection
      ? 'Select Game at Venue'
      : b.game?.name || b.gameTitle || (b.device?.deviceType === 'POOL' ? '8-Ball Pool' : 'PS5 Session');

    return {
      _id: b._id,
      bookingId: b.bookingId,
      customerName: b.customer?.name || 'Walk-In Player',
      gameName,
      gameClassification: b.gameClassification || 'NON_EXCLUSIVE',
      isCombinedBooking: Boolean(b.isCombinedBooking || (Array.isArray(b.devices) && b.devices.length > 1)),
      bookingStatus: b.bookingStatus,
      sessionStatus: b.sessionStatus,
      paymentStatus: b.paymentStatus,
      balanceRemainingPaise: b.balanceRemaining || 0,
      balanceRemainingRupees: (b.balanceRemaining || 0) / 100,
      startAt,
      endAt,
      startTime: formatISTTime(startAt),
      endTime: formatISTTime(endAt),
      isActive,
      isUpcoming: !isActive && startAt > now,
    };
  };

  const computeNextAvailable = (blocks, isMaint) => {
    if (effectiveSchedule.isClosed || isMaint) {
      return { nextAvailableAt: null, nextAvailableTime: null };
    }
    const THIRTY_MIN = 30 * 60 * 1000;
    const baseStart = targetDate === todayIST ? new Date(Math.max(dayOpenAt.getTime(), now.getTime())) : dayOpenAt;
    let candidate = roundUpToNext30MinBoundary(baseStart);

    // Sort by startAt ascending and advance candidate past any overlapping or <=30m-close block
    const sorted = [...blocks].sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
    let changed = true;
    while (changed) {
      changed = false;
      for (const blk of sorted) {
        const blkStart = new Date(blk.startAt).getTime();
        const blkRoundedEnd = roundUpToNext30MinBoundary(blk.endAt).getTime();
        const candidateEnd = candidate.getTime() + THIRTY_MIN;
        if (blkStart < candidateEnd && blkRoundedEnd > candidate.getTime()) {
          candidate = new Date(blkRoundedEnd);
          changed = true;
        }
      }
    }

    if (candidate.getTime() + THIRTY_MIN > dayCloseAt.getTime()) {
      return { nextAvailableAt: null, nextAvailableTime: null };
    }
    return {
      nextAvailableAt: candidate,
      nextAvailableTime: formatISTTime(candidate),
    };
  };

  const matchesDevice = (b, devId) => {
    if (!devId) return false;
    const idStr = String(devId);
    if (b.device && String(b.device._id || b.device) === idStr) return true;
    if (Array.isArray(b.devices) && b.devices.some((d) => String(d._id || d) === idStr)) return true;
    return false;
  };

  const buildRow = ({ key, label, subtitle, deviceDoc, blocks, isCombinedRow = false }) => {
    const isMaint = deviceDoc ? deviceDoc.status === 'MAINTENANCE' : false;
    const serialized = blocks.map(serializeBlock);
    const activeBlock = serialized.find((blk) => blk.isActive) || null;
    const upcomingBlock = serialized.find((blk) => blk.isUpcoming) || null;
    const { nextAvailableAt, nextAvailableTime } = computeNextAvailable(serialized, isMaint);

    let currentStatus = 'AVAILABLE';
    if (effectiveSchedule.isClosed) currentStatus = 'CLOSED';
    else if (isMaint) currentStatus = 'MAINTENANCE';
    else if (activeBlock) currentStatus = 'OCCUPIED';
    else if (upcomingBlock && targetDate === todayIST && new Date(upcomingBlock.startAt).getTime() - now.getTime() <= 30 * 60 * 1000) {
      currentStatus = 'UPCOMING';
    }

    return {
      key,
      deviceId: isCombinedRow ? 'BOTH_PS5' : (deviceDoc?._id || null),
      deviceCode: isCombinedRow ? 'BOTH-PS5' : (deviceDoc?.deviceCode || key),
      deviceType: isCombinedRow ? 'PS5' : (deviceDoc?.deviceType || 'PS5'),
      isCombinedBooking: isCombinedRow,
      label,
      subtitle,
      status: deviceDoc?.status || (isMaint ? 'MAINTENANCE' : 'ACTIVE'),
      currentStatus,
      nextAvailableAt,
      nextAvailableTime,
      blocks: serialized,
    };
  };

  const ps1Blocks = ps1 ? blockingBookings.filter((b) => matchesDevice(b, ps1._id)) : [];
  const ps2Blocks = ps2 ? blockingBookings.filter((b) => matchesDevice(b, ps2._id)) : [];
  const bothPs5Blocks = blockingBookings.filter(
    (b) => (ps1 && matchesDevice(b, ps1._id)) || (ps2 && matchesDevice(b, ps2._id))
  );
  const poolBlocks = poolDevice ? blockingBookings.filter((b) => matchesDevice(b, poolDevice._id)) : [];

  const rows = [];
  if (ps1) {
    rows.push(buildRow({ key: 'ps1', label: ps1.name, subtitle: 'Max 4 Players', deviceDoc: ps1, blocks: ps1Blocks }));
  }
  if (ps2) {
    rows.push(buildRow({ key: 'ps2', label: ps2.name, subtitle: 'Max 4 Players', deviceDoc: ps2, blocks: ps2Blocks }));
  }
  if (ps1 && ps2) {
    const bothMaint = ps1.status === 'MAINTENANCE' || ps2.status === 'MAINTENANCE';
    rows.push(
      buildRow({
        key: 'both_ps5',
        label: 'Book Both PS5',
        subtitle: 'PS1 + PS2 • 2–8 Players',
        deviceDoc: { status: bothMaint ? 'MAINTENANCE' : 'ACTIVE' },
        blocks: bothPs5Blocks,
        isCombinedRow: true,
      })
    );
  }
  if (poolDevice) {
    rows.push(
      buildRow({
        key: 'pool',
        label: poolDevice.name,
        subtitle: '8-Ball Billiards',
        deviceDoc: poolDevice,
        blocks: poolBlocks,
      })
    );
  }

  return {
    date: targetDate,
    todayIST,
    now: now.toISOString(),
    nowTime: formatISTTime(now),
    isClosed: Boolean(effectiveSchedule.isClosed),
    closureReason: effectiveSchedule.reason || null,
    openTime,
    closeTime,
    openAt: dayOpenAt,
    closeAt: dayCloseAt,
    rows,
  };
}

