import Booking from '../models/Booking.js';
import Device from '../models/Device.js';
import Game from '../models/Game.js';
import User from '../models/User.js';
import DeviceMaintenance from '../models/DeviceMaintenance.js';
import ActivityLog from '../models/ActivityLog.js';
import { calculateSessionPrice } from '../utils/pricingCalculator.js';
import {
  checkMembershipBookingCoverage,
  recordMembershipUsage,
  releaseMembershipUsage,
  validateCustomerAdvanceBooking,
  reserveDailyFreeHour,
  consumeDailyFreeHour,
  releaseDailyFreeHour,
} from './membership.service.js';
import { createNotification } from './notification.service.js';
import {
  sendBookingConfirmationEmail,
  sendBookingCancellationEmail,
} from './email.service.js';
import {
  parseISTDateTime,
  formatISTDate,
  formatISTTime,
  format12HourTimeStr,
  getCanonicalEquipmentName,
  generateDailySlots,
  generateBookingId,
  getOperatingHours,
} from '../utils/timeSlots.js';
import * as scheduleService from './schedule.service.js';
import { getSystemFeatures } from '../config/features.js';

/**
 * Determines if a game is configured for multiplayer gameplay.
 * Multiplayer games must use shared-seat booking and cannot be reserved as private sessions.
 */
export function isMultiplayerGame(game) {
  if (!game) return false;
  if (game.isExclusive) return false; // Exclusive titles like GTA 6 have dedicated private station lock
  if (game.bookingMode === 'PRIVATE_ONLY') return false;
  if (game.bookingMode === 'SHARED') return true;

  // Single player check: if maximum supported players is 1, it is strictly single player
  const maxP = game.maxPlayers || 1;
  const localP = game.localPlayersSupported || 1;
  if (maxP <= 1 && localP <= 1) {
    return false;
  }

  // If game supports multiple local/couch or shared players
  if (maxP > 1 || localP > 1) {
    return true;
  }

  if (game.multiplayer) {
    if (game.multiplayer.localCoop || game.multiplayer.splitScreen) return true;
    if (game.multiplayer.maxOfflineMultiplayerPlayers && game.multiplayer.maxOfflineMultiplayerPlayers > 1) return true;
    if (game.multiplayer.maxOnlinePlayers && game.multiplayer.maxOnlinePlayers > 1) return true;
  }

  return false;
}

const THIRTY_MINUTES_MS = 30 * 60 * 1000;

/**
 * Rounds a timestamp UP to the next 30-minute boundary (IST & UTC share exact 30-min boundaries since IST is +5:30).
 * e.g. 11:23 -> 11:30, 12:30 -> 12:30, 12:31 -> 13:00
 */
export function roundUpToNext30MinBoundary(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return d;
  return new Date(Math.ceil(d.getTime() / THIRTY_MINUTES_MS) * THIRTY_MINUTES_MS);
}

/**
 * Checks real-time availability for a specific device and time interval
 * @param {string} deviceId
 * @param {Date} startAt
 * @param {Date} endAt
 * @param {string|Object} [gameId=null]
 */
export async function checkSlotAvailability(deviceId, startAt, endAt, gameId = null) {
  const device = await Device.findById(deviceId);
  if (!device) {
    throw new Error('Device not found');
  }

  let game = null;
  if (gameId) {
    if (typeof gameId === 'object' && gameId !== null && gameId._id) {
      game = gameId;
    } else {
      game = await Game.findById(gameId);
    }
  }

  const effectiveMax = game ? Math.min(device.capacity, game.maxPlayers || device.capacity) : device.capacity;
  const effectiveMin = game ? (game.minPlayers || 1) : 1;
  const bookingMode = game ? (game.bookingMode || 'BOTH') : 'BOTH';

  // 1. Device status check
  if (device.status === 'MAINTENANCE') {
    return {
      status: 'MAINTENANCE',
      capacity: effectiveMax,
      deviceCapacity: device.capacity,
      occupiedPlayers: device.capacity,
      remainingPlayers: 0,
      hasPrivateBooking: false,
      sharedBookingsCount: 0,
      canBookShared: false,
      canBookPrivate: false,
      reason: 'Device is currently scheduled under maintenance.',
      playerSlots: Array.from({ length: device.capacity }, (_, i) => ({
        slotNumber: i + 1,
        status: 'MAINTENANCE',
      })),
    };
  }

  if (device.status === 'INACTIVE') {
    return {
      status: 'UNAVAILABLE',
      capacity: effectiveMax,
      deviceCapacity: device.capacity,
      occupiedPlayers: device.capacity,
      remainingPlayers: 0,
      hasPrivateBooking: false,
      sharedBookingsCount: 0,
      canBookShared: false,
      canBookPrivate: false,
      reason: 'Device is currently inactive.',
      playerSlots: Array.from({ length: device.capacity }, (_, i) => ({
        slotNumber: i + 1,
        status: 'UNAVAILABLE',
      })),
    };
  }

  // 2. Overlapping Maintenance Tickets check
  const activeMaintenance = await DeviceMaintenance.findOne({
    device: device._id,
    status: { $in: ['SCHEDULED', 'IN_PROGRESS'] },
    startDate: { $lte: endAt },
    $or: [{ expectedEndDate: { $gte: startAt } }, { expectedEndDate: null }],
  });

  if (activeMaintenance) {
    return {
      status: 'MAINTENANCE',
      capacity: effectiveMax,
      deviceCapacity: device.capacity,
      occupiedPlayers: device.capacity,
      remainingPlayers: 0,
      hasPrivateBooking: false,
      sharedBookingsCount: 0,
      canBookShared: false,
      canBookPrivate: false,
      reason: `Maintenance: ${activeMaintenance.reason}`,
      playerSlots: Array.from({ length: device.capacity }, (_, i) => ({
        slotNumber: i + 1,
        status: 'MAINTENANCE',
      })),
    };
  }

  // 3. Overlapping Bookings check
  // Any active/blocking booking where startAt < slotEnd && roundUpToNext30MinBoundary(endAt) > slotStart
  // Includes combined bookings (via `devices` array) and individual bookings (`device`).
  // Shared sessions are completely disabled: ANY active booking reserves the entire station.
  const nowCheck = new Date();
  const lookbackStart = new Date(startAt.getTime() - THIRTY_MINUTES_MS);
  const candidateBookings = await Booking.find({
    $or: [{ device: device._id }, { devices: device._id }],
    $and: [
      {
        $or: [
          { bookingStatus: 'CONFIRMED' },
          {
            bookingStatus: 'PENDING',
            $or: [
              { paymentExpiresAt: null },
              { paymentExpiresAt: { $gt: nowCheck } },
            ],
          },
        ],
      },
    ],
    sessionStatus: { $ne: 'COMPLETED' },
    startAt: { $lt: endAt },
    endAt: { $gt: lookbackStart },
  }).populate('customer', 'name phone').populate('game');

  const overlappingBookings = candidateBookings.filter((b) => {
    const effectiveEnd = roundUpToNext30MinBoundary(b.endAt);
    return new Date(b.startAt).getTime() < endAt.getTime() && effectiveEnd.getTime() > startAt.getTime();
  });

  if (overlappingBookings.length > 0) {
    const firstBooking = overlappingBookings[0];
    return {
      status: 'FULL',
      capacity: effectiveMax,
      deviceCapacity: device.capacity,
      occupiedPlayers: device.capacity,
      remainingPlayers: 0,
      hasPrivateBooking: true,
      privateBookingDetails: {
        bookingId: firstBooking.bookingId,
        customerName: firstBooking.customer?.name,
      },
      sharedBookingsCount: 0,
      canBookShared: false,
      canBookPrivate: false,
      reason: `${device.name} is already reserved during this time interval.`,
      playerSlots: Array.from({ length: device.capacity }, (_, i) => ({
        slotNumber: i + 1,
        status: 'BOOKED',
        bookingType: 'PRIVATE',
      })),
    };
  }

  // Slot is completely free — exclusive to one booking (shared sessions disabled)
  const playerSlots = Array.from({ length: device.capacity }, (_, i) => ({
    slotNumber: i + 1,
    status: i + 1 <= effectiveMax ? 'AVAILABLE' : 'RESTRICTED',
    bookingId: null,
    bookingType: null,
    playerName: null,
  }));

  return {
    status: 'AVAILABLE',
    capacity: effectiveMax,
    deviceCapacity: device.capacity,
    occupiedPlayers: 0,
    remainingPlayers: effectiveMax,
    hasPrivateBooking: false,
    sharedBookingsCount: 0,
    canBookShared: false,
    canBookPrivate: true,
    playerSlots,
  };
}

/**
 * Generates slot-by-slot live availability for a device on a specified date
 * @param {string} deviceId
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @param {number} [durationHours=1]
 * @param {string|Object} [gameId=null]
 */
export async function getDeviceDailyAvailability(deviceId, dateStr, durationHours = 1, gameId = null) {
  if (String(deviceId) === 'BOTH_PS5') {
    return getCombinedPS5DailyAvailability(dateStr, durationHours);
  }
  const device = await Device.findById(deviceId);
  if (!device) {
    throw new Error('Device not found');
  }

  const effectiveSchedule = await scheduleService.getEffectiveDaySchedule(dateStr);
  if (effectiveSchedule.isClosed) {
    return {
      device: {
        id: device._id,
        name: device.name,
        deviceCode: device.deviceCode,
        deviceType: device.deviceType,
        capacity: device.capacity,
        status: device.status,
      },
      date: dateStr,
      durationHours,
      isClosed: true,
      closureReason: effectiveSchedule.reason || 'Lounge is closed on this date.',
      scheduleType: effectiveSchedule.scheduleType,
      slots: [],
    };
  }

  const rawSlots = await generateDailySlots(dateStr, durationHours, effectiveSchedule);
  const slotsWithAvailability = [];

  for (const slot of rawSlots) {
    if (slot.isPast) {
      slotsWithAvailability.push({
        ...slot,
        status: 'UNAVAILABLE',
        available: false,
        capacity: device.capacity,
        occupiedPlayers: device.capacity,
        remainingPlayers: 0,
        canBookShared: false,
        canBookPrivate: false,
        reason: 'Time slot is in the past.',
        playerSlots: Array.from({ length: device.capacity }, (_, i) => ({
          slotNumber: i + 1,
          status: 'UNAVAILABLE',
        })),
      });
      continue;
    }

    const avail = await checkSlotAvailability(device._id, slot.startAt, slot.endAt, gameId);
    const isSlotAvailable = Boolean(
      (avail.status === 'AVAILABLE' || avail.status === 'PARTIALLY_BOOKED') &&
      avail.remainingPlayers > 0 &&
      (avail.canBookShared || avail.canBookPrivate)
    );

    slotsWithAvailability.push({
      ...slot,
      ...avail,
      available: isSlotAvailable,
    });
  }

  return {
    device: {
      id: device._id,
      name: device.name,
      deviceCode: device.deviceCode,
      deviceType: device.deviceType,
      capacity: device.capacity,
      status: device.status,
    },
    date: dateStr,
    durationHours,
    slots: slotsWithAvailability,
  };
}

/**
 * Generates slot-by-slot combined availability requiring BOTH PS5 consoles to be free
 */
export async function getCombinedPS5DailyAvailability(dateStr, durationHours = 1) {
  const ps5Devices = await Device.find({ deviceType: 'PS5' }).sort({ deviceCode: 1, name: 1 });
  if (ps5Devices.length < 2) {
    throw new Error('Two PS5 consoles are required for combined booking availability.');
  }

  const [dev1, dev2] = ps5Devices;
  const effectiveSchedule = await scheduleService.getEffectiveDaySchedule(dateStr);
  if (effectiveSchedule.isClosed) {
    return {
      isCombinedBooking: true,
      devices: ps5Devices.map((d) => ({
        id: d._id,
        name: d.name,
        deviceCode: d.deviceCode,
        deviceType: d.deviceType,
        capacity: d.capacity,
        status: d.status,
      })),
      date: dateStr,
      durationHours,
      isClosed: true,
      closureReason: effectiveSchedule.reason || 'Lounge is closed on this date.',
      scheduleType: effectiveSchedule.scheduleType,
      slots: [],
    };
  }

  const rawSlots = await generateDailySlots(dateStr, durationHours, effectiveSchedule);
  const slotsWithAvailability = [];

  for (const slot of rawSlots) {
    if (slot.isPast) {
      slotsWithAvailability.push({
        ...slot,
        status: 'UNAVAILABLE',
        available: false,
        capacity: Math.min(dev1.capacity, dev2.capacity),
        occupiedPlayers: Math.min(dev1.capacity, dev2.capacity),
        remainingPlayers: 0,
        canBookShared: false,
        canBookPrivate: false,
        reason: 'Time slot is in the past.',
      });
      continue;
    }

    const [avail1, avail2] = await Promise.all([
      checkSlotAvailability(dev1._id, slot.startAt, slot.endAt, null),
      checkSlotAvailability(dev2._id, slot.startAt, slot.endAt, null),
    ]);

    const bothAvailable = Boolean(avail1.canBookPrivate && avail2.canBookPrivate);
    let reason = null;
    if (!bothAvailable) {
      if (!avail1.canBookPrivate && !avail2.canBookPrivate) {
        reason = 'Both PS5 consoles are unavailable for this interval.';
      } else if (!avail1.canBookPrivate) {
        reason = avail1.reason || `${dev1.name} is unavailable for this interval.`;
      } else {
        reason = avail2.reason || `${dev2.name} is unavailable for this interval.`;
      }
    }

    const combinedCap = (dev1.capacity || 4) + (dev2.capacity || 4);
    slotsWithAvailability.push({
      ...slot,
      status: bothAvailable ? 'AVAILABLE' : 'FULL',
      available: bothAvailable,
      capacity: combinedCap,
      occupiedPlayers: bothAvailable ? 0 : combinedCap,
      remainingPlayers: bothAvailable ? combinedCap : 0,
      canBookShared: false,
      canBookPrivate: bothAvailable,
      reason,
    });
  }

  return {
    isCombinedBooking: true,
    device: {
      id: 'BOTH_PS5',
      name: `${dev1.name} & ${dev2.name}`,
      deviceCode: 'BOTH_PS5',
      deviceType: 'PS5',
      capacity: (dev1.capacity || 4) + (dev2.capacity || 4),
      status: dev1.status === 'ACTIVE' && dev2.status === 'ACTIVE' ? 'ACTIVE' : 'MAINTENANCE',
    },
    devices: ps5Devices.map((d) => ({
      id: d._id,
      name: d.name,
      deviceCode: d.deviceCode,
      deviceType: d.deviceType,
      capacity: d.capacity,
      status: d.status,
    })),
    date: dateStr,
    durationHours,
    slots: slotsWithAvailability,
  };
}

const slotLocks = new Map();

async function withSlotLock(key, fn) {
  while (slotLocks.has(key)) {
    try {
      await slotLocks.get(key);
    } catch (e) {
      // Ignore previous lock error
    }
  }
  let resolver;
  const lockPromise = new Promise((resolve) => {
    resolver = resolve;
  });
  slotLocks.set(key, lockPromise);
  try {
    return await fn();
  } finally {
    slotLocks.delete(key);
    resolver();
  }
}

/**
 * Concurrency-safe atomic booking creation with comprehensive validation
 */
export async function createBookingAtomic({
  customerId,
  deviceId,
  gameId = null,
  pricingCategory = null,
  gameClassification: customClassification = null,
  isVenueSelection = false,
  bookingType = 'PRIVATE',
  bookingDate, // 'YYYY-MM-DD'
  startTime,   // 'HH:mm'
  duration = 1, // in hours
  numberOfPlayers = 1,
  notes = '',
  idempotencyKey = null,
  applyMembershipBenefit = true,
  initiateOnlinePayment = false,
  isWalkIn = false,
  isCombinedBooking = false,
  bookingScope = null,
  allowPastBooking = false,
}) {
  // 0. Idempotency Check: if identical idempotencyKey was already submitted by this customer, return that booking
  if (idempotencyKey && customerId) {
    const existingBooking = await Booking.findOne({
      customer: customerId,
      idempotencyKey,
    });
    if (existingBooking) {
      return existingBooking;
    }
  }

  // 0b. Advance Booking Restriction Check:
  // Verifies customer's active membership plan limit (e.g. 3 or 7 days) in Asia/Kolkata
  if (customerId) {
    await validateCustomerAdvanceBooking({ customerId, bookingDate });
  }

  const combinedRequested = Boolean(
    isCombinedBooking || bookingScope === 'BOTH_PS5' || String(deviceId) === 'BOTH_PS5'
  );

  // 1. Fetch and validate device(s)
  let device = null;
  let targetDevices = [];
  if (combinedRequested) {
    const ps5Devices = await Device.find({ deviceType: 'PS5' }).sort({ deviceCode: 1, name: 1 });
    if (ps5Devices.length < 2) {
      const err = new Error('Both PS5 consoles must be configured to create a combined booking.');
      err.status = 400;
      throw err;
    }
    for (const d of ps5Devices.slice(0, 2)) {
      if (d.status === 'MAINTENANCE') {
        const err = new Error(`Device '${d.name}' is currently under maintenance, so combined booking is unavailable.`);
        err.status = 409;
        throw err;
      }
      if (d.status !== 'ACTIVE') {
        const err = new Error(`Device '${d.name}' is not active, so combined booking is unavailable.`);
        err.status = 409;
        throw err;
      }
    }
    targetDevices = ps5Devices.slice(0, 2);
    device = targetDevices[0];
  } else {
    device = await Device.findById(deviceId);
    if (!device) {
      const err = new Error('Device not found');
      err.status = 404;
      throw err;
    }

    if (device.status === 'MAINTENANCE') {
      const err = new Error(`Device '${device.name}' is currently under maintenance and cannot be booked.`);
      err.status = 400;
      throw err;
    }

    if (device.status !== 'ACTIVE') {
      const err = new Error(`Device '${device.name}' is not currently active for bookings.`);
      err.status = 400;
      throw err;
    }
    targetDevices = [device];
  }

  // Venue game selection only applies to PS5 consoles; never apply to Pool Table
  const effectivePricingCategory =
    device.deviceType === 'POOL'
      ? 'NONE'
      : customClassification || pricingCategory || 'NON_EXCLUSIVE';

  let effectiveIsVenueSelection =
    device.deviceType === 'PS5' ? Boolean(isVenueSelection || !gameId) : false;

  // 2. Validate Game (auto-resolve GTA 6 if EXCLUSIVE category selected without explicit gameId)
  let game = null;
  if (effectivePricingCategory === 'EXCLUSIVE' && !gameId) {
    game = await Game.findOne({
      $or: [{ name: /^GTA 6$/i }, { isExclusive: true }],
      status: { $ne: 'INACTIVE' },
    });
    if (game) {
      effectiveIsVenueSelection = false;
    }
  } else if (gameId && (!effectiveIsVenueSelection || effectivePricingCategory === 'EXCLUSIVE')) {
    game = await Game.findById(gameId);
    if (!game) {
      const err = new Error('Selected game not found');
      err.status = 404;
      throw err;
    }
    if (game.isExclusive) {
      effectiveIsVenueSelection = false;
    }

    // Check if game is exclusive and disabled
    if (game.isExclusive && game.status === 'INACTIVE') {
      const err = new Error(`Exclusive game '${game.name}' is currently unavailable until activated by the lounge administrator.`);
      err.status = 400;
      throw err;
    }

    // Verify physical device compatibility
    if (game.compatibleDevices && game.compatibleDevices.length > 0) {
      const isCompatible = game.compatibleDevices.some(
        (cd) => cd.toString() === device._id.toString()
      );
      if (!isCompatible) {
        const err = new Error(
          `Game '${game.name}' is only compatible with registered PS5 consoles (${device.name} is not compatible).`
        );
        err.status = 400;
        throw err;
      }
    } else if (game.isExclusive && device.deviceType !== 'PS5') {
      const err = new Error(`'${game.name}' is a PS5 exclusive title and cannot be assigned to ${device.name}.`);
      err.status = 400;
      throw err;
    }
  }

  const isExclusiveSession =
    effectivePricingCategory === 'EXCLUSIVE' || Boolean(game && game.isExclusive);

  if (combinedRequested && isExclusiveSession) {
    const err = new Error('GTA 6 is a single-console, single-player exclusive booking and cannot be combined across both PS5s.');
    err.status = 400;
    throw err;
  }

  // Shared sessions are completely disabled across the entire booking system:
  // Every booking reserves the entire selected station(s) for the full duration.
  const effectiveBookingType = 'PRIVATE';

  // 3. Validate Date & Time
  const durationHours = parseFloat(duration);
  if (isNaN(durationHours) || durationHours < 0.5) {
    const err = new Error('Minimum booking duration is 30 minutes (0.5 hours).');
    err.status = 400;
    throw err;
  }
  if (durationHours > 4) {
    const err = new Error('Maximum booking duration is 4 hours per reservation.');
    err.status = 400;
    throw err;
  }
  if (Math.abs(durationHours * 2 - Math.round(durationHours * 2)) > 1e-6) {
    const err = new Error('Booking duration must be in 30-minute (0.5 hour) increments.');
    err.status = 400;
    throw err;
  }

  const startAt = parseISTDateTime(bookingDate, startTime);
  const durationMinutes = Math.round(durationHours * 60);
  const endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);

  // Validate start is not in the past (unless internal backfill explicitly allows past)
  const now = new Date();
  if (!allowPastBooking && startAt.getTime() < now.getTime() - 2 * 60 * 1000) {
    // 2-min clock skew tolerance
    const err = new Error('Cannot book sessions in the past. Please select an upcoming time slot.');
    err.status = 400;
    throw err;
  }

  // Validate within operating hours & schedule priority
  const effectiveSchedule = await scheduleService.getEffectiveDaySchedule(bookingDate);
  if (effectiveSchedule.isClosed) {
    const err = new Error(
      effectiveSchedule.reason
        ? `Gaming lounge is closed on ${bookingDate} (${effectiveSchedule.reason}).`
        : `Gaming lounge is closed on ${bookingDate}.`
    );
    err.status = 400;
    throw err;
  }

  const openTime = effectiveSchedule.openTime || '10:00';
  const closeTime = effectiveSchedule.closeTime || '23:00';
  const dayOpenAt = parseISTDateTime(bookingDate, openTime);
  const dayCloseAt = parseISTDateTime(bookingDate, closeTime);

  if (startAt.getTime() < dayOpenAt.getTime() || endAt.getTime() > dayCloseAt.getTime()) {
    const err = new Error(
      `Booking extends outside daily operating hours for this date (${openTime} to ${closeTime} IST).`
    );
    err.status = 400;
    throw err;
  }

  // Validate not overlapping scheduled closed intervals
  if (effectiveSchedule.closedIntervals && effectiveSchedule.closedIntervals.length > 0) {
    for (const interval of effectiveSchedule.closedIntervals) {
      const intervalStart = parseISTDateTime(bookingDate, interval.from);
      const intervalEnd = parseISTDateTime(bookingDate, interval.to);
      if (startAt.getTime() < intervalEnd.getTime() && endAt.getTime() > intervalStart.getTime()) {
        const err = new Error(
          `Selected booking time conflicts with a scheduled closure (${interval.from} - ${interval.to}${interval.reason ? ': ' + interval.reason : ''}).`
        );
        err.status = 400;
        throw err;
      }
    }
  }

  const endTime = formatISTTime(endAt);

  // 4. Validate player count
  const players = parseInt(numberOfPlayers);
  if (isNaN(players) || players < 1) {
    const err = new Error('Number of players must be at least 1');
    err.status = 400;
    throw err;
  }

  if (isExclusiveSession && players > 1) {
    const err = new Error('GTA 6 is strictly a single-player booking (1 player max).');
    err.status = 400;
    throw err;
  }

  if (combinedRequested && players < 2) {
    const err = new Error('Combined Both PS5 booking requires a minimum of 2 players total.');
    err.status = 400;
    throw err;
  }

  const maxAllowedPlayers = combinedRequested ? 8 : device.capacity;
  if (players > maxAllowedPlayers) {
    const err = new Error(
      combinedRequested
        ? `Combined Both PS5 booking supports up to 8 players (requested ${players}).`
        : `Player count (${players}) exceeds maximum device capacity of ${device.capacity} for '${device.name}'.`
    );
    err.status = 400;
    throw err;
  }

  // Game-specific player capacity limits
  if (game) {
    const gameMin = game.minPlayers || 1;
    const gameMax = game.maxPlayers || device.capacity;

    if (players < gameMin) {
      const err = new Error(
        `Player count (${players}) is less than the minimum required (${gameMin}) for '${game.name}'.`
      );
      err.status = 400;
      throw err;
    }

    if (players > gameMax) {
      const err = new Error(
        `Player count (${players}) exceeds the maximum allowed (${gameMax}) for '${game.name}'.`
      );
      err.status = 400;
      throw err;
    }
  }

  // 5. Concurrency-Safe Immediate Availability Re-check wrapped in deterministic per-device lock(s)
  const lockIds = targetDevices.map((d) => d._id.toString()).sort();
  const runWithLocks = (idx, fn) =>
    idx >= lockIds.length ? fn() : withSlotLock(lockIds[idx], () => runWithLocks(idx + 1, fn));

  return await runWithLocks(0, async () => {
    for (const dev of targetDevices) {
      const avail = await checkSlotAvailability(dev._id, startAt, endAt, game);
      if (avail.status === 'MAINTENANCE') {
        const err = new Error(`Device '${dev.name}' is under maintenance for this time slot: ${avail.reason}`);
        err.status = 409;
        throw err;
      }
      if (!avail.canBookPrivate) {
        const err = new Error(
          combinedRequested
            ? `Cannot reserve both PS5 consoles: ${dev.name} is already booked during this time interval.`
            : isExclusiveSession
            ? `Cannot reserve GTA 6 on ${dev.name}: Console is already booked during this time interval. Please select the other PS5 console or an alternate slot.`
            : `${dev.name} is already reserved during this time interval.`
        );
        err.status = 409;
        throw err;
      }
    }

    // 6. Calculate Price using centralized backend pricing engine
    const pricingCalculation = await calculateSessionPrice({
      deviceId: device._id,
      gameId: effectiveIsVenueSelection ? null : (game ? game._id : null),
      isVenueSelection: effectiveIsVenueSelection,
      pricingCategory: effectivePricingCategory,
      gameClassification: effectivePricingCategory,
      durationMinutes,
      playersCount: players,
      customerId,
      bookingDate,
      startTime,
      bookingType: effectiveBookingType,
      applyMembershipBenefit,
      isCombinedBooking: combinedRequested,
      deviceIds: targetDevices.map((d) => d._id),
    });

    let totalAmountPaise = pricingCalculation.totalAmountPaise;
    let advanceRequired = Boolean(pricingCalculation.advanceRequired);
    let advanceAmountPaise = pricingCalculation.minimumAdvancePaise || 0;
    let isAdvancePaid = false;
    let initialPaymentStatus = 'PENDING';
    let membershipApplied = Boolean(pricingCalculation.membershipBenefit?.applied && applyMembershipBenefit);
    let membershipSubscriptionId = null;
    let membershipDiscountPaise = pricingCalculation.membershipBenefit?.discountPaise || 0;
    let reservedEntitlement = null;

    // 6b. Evaluate Membership Coverage & Reserve Entitlement Atomically
    if (customerId && membershipApplied && applyMembershipBenefit) {
      const coverage = await checkMembershipBookingCoverage({
        customerId,
        deviceId: device._id,
        gameId: effectiveIsVenueSelection ? null : (game ? game._id : null),
        bookingDate,
        startTime,
        durationHours,
        numberOfPlayers: players,
        bookingType: effectiveBookingType,
      });

      if (coverage && coverage.covered) {
        membershipSubscriptionId = coverage.subscription.id;

        // Atomically reserve daily free hour benefit if applicable
        if (pricingCalculation.membershipBenefit.freeHoursApplied > 0 && coverage.freeHourAvailable) {
          reservedEntitlement = await reserveDailyFreeHour({
            customerId,
            subscriptionId: coverage.subscription.id,
            bookingDate,
            idempotencyKey,
          });
        }
      }

      if (totalAmountPaise === 0) {
        advanceRequired = false;
        advanceAmountPaise = 0;
        isAdvancePaid = true;
        initialPaymentStatus = 'PAID';
      }
    }

    const pricePerPlayerPaise = Math.round(totalAmountPaise / players);

    // 7. Generate unique booking reference
    const bookingId = generateBookingId(bookingDate);

    // 8. Construct slot objects
    const customer = customerId ? await User.findById(customerId).select('name') : null;
    const playerSlots = [];
    for (let i = 1; i <= players; i++) {
      playerSlots.push({
        slotNumber: i,
        playerName: i === 1 && customer?.name ? customer.name : `Player ${i}`,
        isHost: i === 1,
      });
    }

    const gameClassification = device.deviceType === 'POOL'
      ? 'NONE'
      : (effectivePricingCategory === 'EXCLUSIVE' || (game && game.isExclusive))
      ? 'EXCLUSIVE'
      : 'NON_EXCLUSIVE';

    // Mandatory 50% Online Advance Enforcement for Exclusive PS5 bookings when Online Payments are enabled
    if (gameClassification === 'EXCLUSIVE' && totalAmountPaise > 0) {
      advanceRequired = true;
      advanceAmountPaise = Math.round(totalAmountPaise / 2);
      if (!isWalkIn) {
        const features = await getSystemFeatures({ strict: true });
        if (features.enableOnlinePayments && !initiateOnlinePayment) {
          const err = new Error(
            'Exclusive PS5 games require a mandatory 50% online advance payment. Pay at Venue is not permitted while online payments are enabled.'
          );
          err.status = 403;
          err.code = 'MANDATORY_ONLINE_ADVANCE_REQUIRED';
          throw err;
        }
      }
    }

    const initialBookingStatus =
      !isWalkIn && initiateOnlinePayment && totalAmountPaise > 0 ? 'PENDING' : 'CONFIRMED';

    const gameTitle = device.deviceType === 'POOL'
      ? '8-Ball Pool Table'
      : game
      ? game.name
      : gameClassification === 'EXCLUSIVE'
      ? 'Exclusive Game (Select at Venue)'
      : 'Non-Exclusive Game (Select at Venue)';

    // 9. Save booking to MongoDB (PENDING if awaiting online Razorpay verification, else CONFIRMED)
    const booking = new Booking({
      bookingId,
      customer: customerId,
      device: device._id,
      isCombinedBooking: combinedRequested,
      devices: targetDevices.map((d) => d._id),
      game: effectiveIsVenueSelection ? null : (game ? game._id : null),
      isVenueSelection: Boolean(effectiveIsVenueSelection),
      gameClassification,
      gameTitle,
      bookingType: effectiveBookingType,
      bookingDate,
      startTime,
      endTime,
      startAt,
      endAt,
      duration: durationHours,
      numberOfPlayers: players,
      totalAmount: totalAmountPaise,
      amountPaid: 0,
      balanceRemaining: totalAmountPaise,
      advanceRequired,
      advanceAmount: advanceAmountPaise,
      isAdvancePaid,
      paymentExpiresAt: totalAmountPaise === 0 ? null : new Date(Date.now() + 15 * 60 * 1000),
      pricePerPlayer: pricePerPlayerPaise,
      membershipApplied,
      membershipSubscription: membershipSubscriptionId,
      membershipDiscount: membershipDiscountPaise,
      membershipEntitlement: reservedEntitlement?._id || null,
      idempotencyKey: idempotencyKey || null,
      pricingSnapshot: {
        pricingId: pricingCalculation.pricingRule.id,
        planName: pricingCalculation.pricingRule.name,
        billingType: pricingCalculation.pricingRule.billingType,
        ratePerUnitPaise: pricingCalculation.pricingRule.ratePerUnitPaise,
        ratePerUnitRupees: pricingCalculation.pricingRule.ratePerUnitRupees,
        currency: pricingCalculation.currency,
        advanceRequired: pricingCalculation.advanceRequired,
        minimumAdvancePaise: pricingCalculation.minimumAdvancePaise,
      },
      playerSlots,
      bookingStatus: initialBookingStatus,
      paymentStatus: initialPaymentStatus,
      notes: notes ? notes.trim() : '',
    });

    try {
      await booking.save();
    } catch (saveErr) {
      if (reservedEntitlement) {
        await releaseDailyFreeHour({
          entitlementId: reservedEntitlement._id,
          reason: `Booking save failed: ${saveErr.message}`,
        }).catch(() => {});
      }
      throw saveErr;
    }

    // If fully covered (₹0) and free hour was reserved, finalize and consume entitlement immediately
    if (initialPaymentStatus === 'PAID' && reservedEntitlement) {
      await consumeDailyFreeHour({
        entitlementId: reservedEntitlement._id,
        bookingId: booking._id,
      }).catch((consumeErr) => {
        console.error('[Consume Entitlement Error]:', consumeErr.message);
      });
    }

    // If session covered under membership, record usage tracking (with rollback on validation failure)
    if (membershipApplied && membershipSubscriptionId) {
      try {
        await recordMembershipUsage({
          booking,
          customerId,
          subscriptionId: membershipSubscriptionId,
        });
      } catch (usageErr) {
        if (reservedEntitlement) {
          await releaseDailyFreeHour({
            entitlementId: reservedEntitlement._id,
            bookingId: booking._id,
            reason: `Membership usage recording failed: ${usageErr.message}`,
          }).catch(() => {});
        }
        await Booking.deleteOne({ _id: booking._id }).catch(() => {});
        throw usageErr;
      }
    }

    // Send Booking Confirmation Notification and Email (only if already CONFIRMED; PENDING online bookings notify after Razorpay verification)
    if (customerId && booking.bookingStatus === 'CONFIRMED') {
      try {
        const equipName = getCanonicalEquipmentName(device);
        const start12 = format12HourTimeStr(startTime);
        const end12 = format12HourTimeStr(endTime);
        await createNotification({
          recipient: customerId,
          recipientRole: 'customer',
          title: 'Booking Confirmed! 🎮',
          message: `Your reservation for ${equipName}${game ? ` (${game.name})` : ''} on ${bookingDate} from ${start12} to ${end12} IST has been confirmed (Ref: ${booking.bookingId || 'Confirmed'}).`,
          category: 'BOOKING_CONFIRMED',
          relatedBooking: booking._id,
          idempotencyKey: `BOOKING_CONFIRMED_${booking._id}`,
          deliveryChannels: ['IN_APP', 'WHATSAPP'],
        });
      } catch (notifErr) {
        console.warn('Booking confirmation notification error:', notifErr.message);
      }

      try {
        const customer = await User.findById(customerId);
        if (customer && customer.email) {
          sendBookingConfirmationEmail({
            booking,
            customer,
            device,
            game,
          }).catch((emailErr) => console.error('[Booking Confirmation Email Error]:', emailErr.message));
        }
      } catch (emailErr) {
        console.warn('Booking confirmation email error:', emailErr.message);
      }
    }

    // Audit log
    await ActivityLog.create({
      userId: customerId,
      action: 'CREATE_BOOKING',
      category: 'BOOKING',
      details: {
        bookingId: booking.bookingId,
        deviceId: device._id,
        deviceName: device.name,
        bookingType,
        date: bookingDate,
        time: `${startTime}-${endTime}`,
        players,
        amountRupees: totalAmountPaise / 100,
      },
    });

    return booking;
  });
}

/**
 * Cancels an existing booking and releases its player capacity
 */
export async function cancelBookingService(bookingId, userId, userRole, reason = '') {
  const query = { _id: bookingId };
  if (userRole !== 'admin' && userRole !== 'receptionist') {
    query.customer = userId; // Customers can only cancel their own bookings
  }

  const booking = await Booking.findOne(query).populate('device customer game');
  if (!booking) {
    const err = new Error('Booking not found or you are not authorized to cancel it.');
    err.status = 404;
    throw err;
  }

  if (booking.bookingStatus === 'CANCELLED') {
    const err = new Error('This booking is already cancelled.');
    err.status = 400;
    throw err;
  }

  if (booking.bookingStatus === 'COMPLETED') {
    const err = new Error('Completed gaming sessions cannot be cancelled.');
    err.status = 400;
    throw err;
  }

  booking.bookingStatus = 'CANCELLED';
  booking.cancellationReason = reason ? reason.trim() : 'Cancelled by user';
  booking.cancelledAt = new Date();

  await booking.save();

  // If session was counted under membership quota, release it
  if (booking.membershipEntitlement) {
    await releaseDailyFreeHour({
      entitlementId: booking.membershipEntitlement,
      bookingId: booking._id,
      reason: reason ? reason.trim() : 'Booking cancelled by user',
    }).catch((releaseErr) => {
      console.error('[Release Free Hour Entitlement Error]:', releaseErr.message);
    });
  }

  if (booking.membershipApplied) {
    await releaseMembershipUsage({ bookingId: booking._id });
  }

  // Send Booking Cancellation Notification and Email
  const customerUser = booking.customer;
  if (customerUser) {
    const custId = customerUser._id || customerUser;
    try {
      const equipName = getCanonicalEquipmentName(booking.device);
      const start12 = format12HourTimeStr(booking.startTime);
      const end12 = format12HourTimeStr(booking.endTime);
      await createNotification({
        recipient: custId,
        recipientRole: 'customer',
        title: 'Booking Cancelled 🚫',
        message: `Your reservation for ${equipName} on ${booking.bookingDate} (${start12} - ${end12} IST) has been cancelled.`,
        category: 'BOOKING_CANCELLED',
        relatedBooking: booking._id,
        idempotencyKey: `BOOKING_CANCELLED_${booking._id}`,
        deliveryChannels: ['IN_APP', 'WHATSAPP'],
      });
    } catch (notifErr) {
      console.warn('Booking cancellation notification error:', notifErr.message);
    }

    try {
      if (customerUser.email) {
        sendBookingCancellationEmail({
          booking,
          customer: customerUser,
          reason: booking.cancellationReason,
        }).catch((emailErr) => console.error('[Booking Cancellation Email Error]:', emailErr.message));
      }
    } catch (emailErr) {
      console.warn('Booking cancellation email error:', emailErr.message);
    }
  }

  // Audit log
  await ActivityLog.create({
    userId,
    action: 'CANCEL_BOOKING',
    category: 'BOOKING',
    details: {
      bookingId: booking.bookingId,
      reason: booking.cancellationReason,
      cancelledByRole: userRole,
    },
  });

  return booking;
}
