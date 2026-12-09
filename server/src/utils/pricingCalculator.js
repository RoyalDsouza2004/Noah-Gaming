import Pricing from '../models/Pricing.js';
import Device from '../models/Device.js';
import Game from '../models/Game.js';

/**
 * Calculates session price precision-safely in paise.
 * When customerId and bookingDate are provided, also calculates membership benefit.
 *
 * @param {Object} options
 * @param {string} options.deviceId
 * @param {string} [options.gameId]
 * @param {boolean} [options.isVenueSelection=false]
 * @param {number} [options.durationMinutes=60]
 * @param {number} [options.playersCount=1]
 * @param {string} [options.customerId]      - optional, for membership-aware pricing
 * @param {string} [options.bookingDate]     - YYYY-MM-DD IST, for membership check
 * @param {string} [options.startTime]       - HH:mm, for membership check
 * @param {string} [options.bookingType]     - 'SHARED' | 'PRIVATE'
 */
/**
 * Resolves the active standard PS5 pricing rule for a specific PS5 device,
 * checking device-specific overrides before falling back to the global PS5 rule.
 */
/**
 * Resolves the authoritative additional 30-minute charge in paise for a pricing rule.
 * Defaults: Normal PS5 = 5000 paise (₹50), GTA 6 Exclusive = 8000 paise (₹80), Pool = half of hourly rate.
 */
export function resolveHalfHourAmountPaise(pricingRule, gameClassification = 'NON_EXCLUSIVE', deviceType = 'PS5') {
  if (
    pricingRule &&
    pricingRule.halfHourAmount !== null &&
    pricingRule.halfHourAmount !== undefined &&
    Number(pricingRule.halfHourAmount) >= 0
  ) {
    return Math.round(Number(pricingRule.halfHourAmount));
  }
  if (gameClassification === 'EXCLUSIVE' || pricingRule?.deviceType === 'EXCLUSIVE') {
    return 8000; // ₹80
  }
  if (deviceType === 'PS5' || pricingRule?.deviceType === 'PS5') {
    return 5000; // ₹50
  }
  return Math.round((pricingRule?.amount || 15000) / 2);
}

/**
 * Computes duration cost in integer paise using:
 * Total = (Number of complete hours * hourlyRate) + (Additional 30-minute charge, if applicable)
 * Multiplies by player count for PER_PLAYER_HOURLY billing.
 */
export function computeDurationCostPaise({
  hourlyPaise,
  halfHourPaise,
  durationMinutes,
  players = 1,
  billingType = 'PER_PLAYER_HOURLY',
}) {
  const mins = Math.max(0, Math.round(Number(durationMinutes) || 0));
  const completeHours = Math.floor(mins / 60);
  const remainingMinutes = mins % 60;
  const hasHalfHour = remainingMinutes >= 30;
  const unitTotalPaise = (completeHours * hourlyPaise) + (hasHalfHour ? halfHourPaise : 0);

  if (billingType === 'PER_DEVICE_HOURLY') {
    return Math.round(unitTotalPaise);
  }
  if (billingType === 'FIXED_SESSION') {
    return Math.round(hourlyPaise);
  }
  return Math.round(unitTotalPaise * Math.max(1, players));
}

export async function resolvePs5StandardRuleForDevice(deviceId) {
  let rule = null;
  if (deviceId) {
    rule = await Pricing.findOne({
      device: deviceId,
      game: null,
      status: 'ACTIVE',
    });
  }
  if (!rule) {
    rule =
      (await Pricing.findOne({
        deviceType: 'PS5',
        game: null,
        billingType: 'PER_PLAYER_HOURLY',
        status: 'ACTIVE',
      })) ||
      (await Pricing.findOne({ deviceType: 'PS5', game: null, status: 'ACTIVE' }));
  }
  if (!rule) {
    return {
      _id: null,
      name: 'PS5 Standard Hourly Rate',
      deviceType: 'PS5',
      billingType: 'PER_PLAYER_HOURLY',
      amount: 8000,
      halfHourAmount: 5000,
      currency: 'INR',
    };
  }
  return rule;
}

export async function calculateSessionPrice({
  deviceId,
  gameId = null,
  isVenueSelection = false,
  pricingCategory = null,
  gameClassification: customClassification = null,
  durationMinutes = 60,
  playersCount = 1,
  customerId = null,
  bookingDate = null,
  startTime = null,
  bookingType = 'PRIVATE',
  applyMembershipBenefit = true,
  isCombinedBooking = false,
  deviceIds = [],
}) {
  let device = deviceId ? await Device.findById(deviceId) : null;
  let combinedDevices = [];
  if (isCombinedBooking) {
    combinedDevices =
      Array.isArray(deviceIds) && deviceIds.length >= 2
        ? await Device.find({ _id: { $in: deviceIds }, deviceType: 'PS5', status: { $ne: 'INACTIVE' } }).sort({ deviceCode: 1, name: 1 })
        : await Device.find({ deviceType: 'PS5', status: { $ne: 'INACTIVE' } }).sort({ deviceCode: 1, name: 1 });
    if (!device && combinedDevices.length > 0) {
      device = combinedDevices[0];
    }
  }
  if (!device) {
    throw new Error('Device not found for price calculation');
  }

  // Venue game selection only applies to PlayStation 5 consoles; ignore for Pool Table
  const effectiveVenueSelection = device.deviceType === 'PS5' ? Boolean(isVenueSelection) : false;

  let game = null;
  if (gameId) {
    game = await Game.findById(gameId);
  }

  // Determine game booking classification
  let gameClassification = customClassification || pricingCategory || 'NON_EXCLUSIVE';
  if (device.deviceType === 'POOL') {
    gameClassification = 'NONE';
  } else if (game && (game.isExclusive || game.name === 'GTA 6')) {
    gameClassification = 'EXCLUSIVE';
  } else if (pricingCategory === 'EXCLUSIVE' || customClassification === 'EXCLUSIVE') {
    gameClassification = 'EXCLUSIVE';
  } else {
    gameClassification = 'NON_EXCLUSIVE';
  }

  // Determine applicable pricing rule
  let pricingRule = null;

  // 1. If not venue selection and game has specific pricing, check it
  if (!effectiveVenueSelection && game && game.pricing) {
    pricingRule = await Pricing.findOne({ _id: game.pricing, status: 'ACTIVE' });
  }

  // 2. If exclusive (either game-based or pricing category selected)
  if (!pricingRule && gameClassification === 'EXCLUSIVE') {
    pricingRule = await Pricing.findOne({
      $or: [
        { deviceType: 'EXCLUSIVE' },
        { name: /Exclusive/i },
        { name: /GTA 6/i },
      ],
      status: 'ACTIVE',
    });

    if (!pricingRule) {
      pricingRule = {
        name: 'PS5 Exclusive Hourly Rate',
        deviceType: 'EXCLUSIVE',
        billingType: 'PER_PLAYER_HOURLY',
        amount: 15000, // ₹150 per hour in paise
        halfHourAmount: 8000, // ₹80 additional 30-min charge in paise
        currency: 'INR',
      };
    }
  }

  // 3. Combined Book Both PS5 or single PS5 standard rate
  let combinedBreakdown = null;
  if (isCombinedBooking && device.deviceType === 'PS5') {
    const dev1 = combinedDevices[0] || device;
    const dev2 = combinedDevices[1] || null;
    const standardRule = await resolvePs5StandardRuleForDevice(null);
    const combinedAmountPaise = Math.round(standardRule.amount || 8000);
    const combinedHalfHourPaise = resolveHalfHourAmountPaise(standardRule, 'NON_EXCLUSIVE', 'PS5');
    pricingRule = {
      _id: standardRule._id || null,
      name: 'Combined Both PS5 Hourly Rate',
      deviceType: 'PS5',
      billingType: 'PER_PLAYER_HOURLY',
      amount: combinedAmountPaise,
      halfHourAmount: combinedHalfHourPaise,
      currency: standardRule.currency || 'INR',
    };
    combinedBreakdown = {
      isCombinedBooking: true,
      station1Name: dev1?.name || 'PS5 Station 1',
      station2Name: dev2?.name || 'PS5 Station 2',
      combinedRatePaise: combinedAmountPaise,
      combinedRateRupees: combinedAmountPaise / 100,
      combinedHalfHourRatePaise: combinedHalfHourPaise,
      combinedHalfHourRateRupees: combinedHalfHourPaise / 100,
    };
  } else if (!pricingRule && device.deviceType === 'PS5') {
    pricingRule = await resolvePs5StandardRuleForDevice(device._id);
  }

  // 4. For Pool Table
  if (!pricingRule && device.deviceType === 'POOL') {
    pricingRule = await Pricing.findOne({ deviceType: 'POOL', status: 'ACTIVE' });
  }

  // 5. Check device direct match
  if (!pricingRule) {
    pricingRule = await Pricing.findOne({ device: device._id, game: null, status: 'ACTIVE' });
  }

  // 6. Check deviceType standard match (excluding game-specific rules)
  if (!pricingRule) {
    pricingRule = await Pricing.findOne({ deviceType: device.deviceType, game: null, status: 'ACTIVE' });
  }

  // 7. Check general deviceType active pricing rule
  if (!pricingRule) {
    pricingRule = await Pricing.findOne({ deviceType: device.deviceType, status: 'ACTIVE' });
  }

  // 8. Fallback to general active pricing rule
  if (!pricingRule) {
    pricingRule = await Pricing.findOne({ deviceType: 'GENERAL', status: 'ACTIVE' });
  }

  if (!pricingRule) {
    // Default system fallback in paise: ₹80 per player per hour for PS5 (₹50 half-hour), ₹150 for POOL
    const isPool = device.deviceType === 'POOL';
    pricingRule = {
      name: 'Default Fallback Pricing',
      billingType: isPool ? 'PER_DEVICE_HOURLY' : 'PER_PLAYER_HOURLY',
      amount: isPool ? 15000 : 8000, // 15000 paise = ₹150, 8000 paise = ₹80
      halfHourAmount: isPool ? 7500 : 5000,
      currency: 'INR',
    };
  }

  const hours = Math.max(0.5, durationMinutes / 60);
  // GTA 6 / Exclusive PS5 is strictly single-player (1 player max)
  const players = gameClassification === 'EXCLUSIVE' ? 1 : Math.max(1, playersCount);
  const halfHourAmountPaise = resolveHalfHourAmountPaise(pricingRule, gameClassification, device.deviceType);
  const completeHours = Math.floor(Math.round(durationMinutes) / 60);
  const hasHalfHour = (Math.round(durationMinutes) % 60) >= 30;

  // On PS5 consoles, all gaming sessions (Exclusive and Non-Exclusive) calculate per player per hour
  const effectiveBillingType = device.deviceType === 'PS5' ? 'PER_PLAYER_HOURLY' : pricingRule.billingType;

  const totalAmountPaise = computeDurationCostPaise({
    hourlyPaise: pricingRule.amount,
    halfHourPaise: halfHourAmountPaise,
    durationMinutes,
    players,
    billingType: effectiveBillingType,
  });

  const standardAmountPaise = totalAmountPaise; // Store original before membership discount

  // Determine advance payment required (Configurable per game / exclusive title)
  let advanceRequired = false;
  let minimumAdvancePaise = 0;

  if (gameClassification === 'EXCLUSIVE' || (game && game.isExclusive)) {
    advanceRequired = true;
    minimumAdvancePaise = Math.round(totalAmountPaise / 2); // Mandatory 50% advance of actual final booking amount
  } else if (game && game.advancePaymentRequired) {
    advanceRequired = true;
    if (game.minimumAdvancePayment && game.minimumAdvancePayment > 0) {
      minimumAdvancePaise = Math.min(game.minimumAdvancePayment, totalAmountPaise);
    } else {
      minimumAdvancePaise = Math.round(totalAmountPaise / 2);
    }
  }

  // ===== MEMBERSHIP-AWARE PRICING =====
  let membershipApplied = false;
  let membershipDiscountPaise = 0;
  let freeHoursApplied = 0;
  let membershipCoverage = null;
  let payableAmountPaise = totalAmountPaise;

  if (customerId && bookingDate && gameClassification !== 'EXCLUSIVE' && !game?.isExclusive && applyMembershipBenefit) {
    try {
      // Dynamic import to avoid circular dependency
      const { checkMembershipBookingCoverage } = await import('../services/membership.service.js');

      membershipCoverage = await checkMembershipBookingCoverage({
        customerId,
        deviceId: device._id,
        gameId: effectiveVenueSelection ? null : (game ? game._id : null),
        bookingDate,
        startTime,
        durationHours: hours,
        numberOfPlayers: players,
        bookingType,
      });

      if (membershipCoverage && membershipCoverage.covered) {
        const discountPct = membershipCoverage.plan.discountPercentage || 100;
        const isPerPlayer = pricingRule.billingType === 'PER_PLAYER_HOURLY';

        if (membershipCoverage.freeHourAvailable) {
          // Apply free hours: plan dailyUsageLimit defines free minutes
          const freeLimitMins = membershipCoverage.freeMinutesAvailable !== undefined
            ? membershipCoverage.freeMinutesAvailable
            : (membershipCoverage.plan.dailyUsageLimit || 60);
          freeHoursApplied = Math.min(hours, freeLimitMins / 60);

          // BUSINESS RULE: Free-hour entitlement applies to ONE eligible player only (1 player), NOT all players!
          if (isPerPlayer) {
            // Free hour benefit strictly applies to the single membership holder (1 player)
            membershipDiscountPaise = Math.round(pricingRule.amount * freeHoursApplied * 1);
          } else {
            // PER_DEVICE_HOURLY (e.g. Pool Table) or FIXED_SESSION applies to station
            membershipDiscountPaise = Math.round(pricingRule.amount * freeHoursApplied);
          }

          // Apply percentage discount on top of free hour discount if plan provides partial coverage (discountPct < 100)
          // Any additional percentage discount only applies to the member's remaining portion
          if (discountPct < 100 && discountPct > 0) {
            const memberBaseSharePaise = isPerPlayer ? Math.round(pricingRule.amount * hours) : totalAmountPaise;
            const remainingMemberPaise = Math.max(0, memberBaseSharePaise - membershipDiscountPaise);
            membershipDiscountPaise += Math.round(remainingMemberPaise * (discountPct / 100));
          }

          payableAmountPaise = Math.max(0, totalAmountPaise - membershipDiscountPaise);
          membershipApplied = membershipDiscountPaise > 0;
        } else {
          // No free hours but percentage discount may still apply to the member's share
          if (discountPct > 0) {
            const memberBaseSharePaise = isPerPlayer ? Math.round(pricingRule.amount * hours) : totalAmountPaise;
            membershipDiscountPaise = Math.round(memberBaseSharePaise * (discountPct / 100));
            payableAmountPaise = Math.max(0, totalAmountPaise - membershipDiscountPaise);
            membershipApplied = discountPct > 0;
          }
        }

        // If fully covered, advance payment is not needed
        if (payableAmountPaise === 0) {
          advanceRequired = false;
          minimumAdvancePaise = 0;
        } else if (advanceRequired) {
          minimumAdvancePaise =
            gameClassification === 'EXCLUSIVE' || (game && game.isExclusive)
              ? Math.round(payableAmountPaise / 2)
              : Math.min(minimumAdvancePaise, payableAmountPaise);
        }
      }
    } catch (membershipErr) {
      // Non-fatal: if membership check fails, fall back to standard pricing
      console.warn('[Membership Pricing Check Error]:', membershipErr.message);
    }
  }

  const isPerPlayerPricing = effectiveBillingType === 'PER_PLAYER_HOURLY';
  const singlePlayerStandardPaise = computeDurationCostPaise({
    hourlyPaise: pricingRule.amount,
    halfHourPaise: halfHourAmountPaise,
    durationMinutes,
    players: 1,
    billingType: effectiveBillingType,
  });
  const memberCostPaise = isPerPlayerPricing
    ? Math.max(0, singlePlayerStandardPaise - membershipDiscountPaise)
    : payableAmountPaise;
  const additionalPlayersCostPaise = isPerPlayerPricing
    ? Math.round(singlePlayerStandardPaise * Math.max(0, players - 1))
    : 0;

  return {
    pricingRule: {
      id: pricingRule._id,
      name: pricingRule.name,
      billingType: effectiveBillingType,
      ratePerUnitPaise: pricingRule.amount,
      ratePerUnitRupees: pricingRule.amount / 100,
      halfHourRatePaise: halfHourAmountPaise,
      halfHourRateRupees: halfHourAmountPaise / 100,
    },
    completeHours,
    hasHalfHour,
    gameClassification,
    isVenueSelection: effectiveVenueSelection,
    durationMinutes,
    durationHours: hours,
    playersCount: players,
    // Standard (before membership)
    standardAmountPaise,
    standardAmountRupees: standardAmountPaise / 100,
    // Payable (after membership discount)
    totalAmountPaise: payableAmountPaise,
    totalAmountRupees: payableAmountPaise / 100,
    payableAmountPaise,
    payableAmountRupees: payableAmountPaise / 100,
    // Per-player entitlement breakdown
    memberBreakdown: {
      eligiblePlayerCount: 1,
      additionalPlayersCount: Math.max(0, players - 1),
      memberAmountRupees: memberCostPaise / 100,
      additionalPlayersAmountRupees: additionalPlayersCostPaise / 100,
      perPlayerRateRupees: pricingRule.amount / 100,
      freeHoursApplied,
      discountRupees: membershipDiscountPaise / 100,
      breakdownMessage: isPerPlayerPricing && players > 1 && membershipApplied
        ? `Member (1 player): ₹${(memberCostPaise / 100).toFixed(0)} (${freeHoursApplied}h free) + ${players - 1} extra player(s): ₹${(additionalPlayersCostPaise / 100).toFixed(0)}`
        : null,
    },
    // Membership breakdown
    membershipBenefit: {
      applied: membershipApplied,
      planName: membershipCoverage?.plan?.name || null,
      advanceBookingLimit: membershipCoverage?.plan?.advanceBookingLimit || null,
      freeHoursApplied,
      freeMinutesApplied: Math.round(freeHoursApplied * 60),
      paidMinutes: Math.max(0, durationMinutes - Math.round(freeHoursApplied * 60)),
      discountPaise: membershipDiscountPaise,
      discountRupees: membershipDiscountPaise / 100,
      coveredPlayerCount: 1,
      chargeablePlayerCount: Math.max(0, players - 1),
      isFullyCovered: payableAmountPaise === 0 && membershipApplied,
      hasMembership: Boolean(membershipCoverage?.plan),
      freeHourAvailable: membershipCoverage?.freeHourAvailable ?? null,
      entitlementState: membershipCoverage?.entitlementState ?? null,
      reason: membershipCoverage?.reason || null,
    },
    advanceRequired,
    minimumAdvancePaise,
    minimumAdvanceRupees: minimumAdvancePaise / 100,
    combinedBreakdown,
    currency: pricingRule.currency || 'INR',
  };
}

/**
 * Authoritative cumulative extension pricing calculator.
 * Computes: New Extension Charge = Recalculated Total Session Price (cumulative) - Previously Billed Total.
 * Prevents double-charging half-hour rates across consecutive extensions.
 */
export async function calculateCumulativeExtensionPrice({
  booking,
  extendedDurationHours,
  freeHoursToApply = 0,
  previousEndTime = null,
}) {
  const parsedExtHours = Number(extendedDurationHours);
  const previousDurationHours =
    Number(booking.duration) > 0
      ? Number(booking.duration)
      : Math.max(
          0.5,
          (new Date(booking.endAt).getTime() - new Date(booking.startAt).getTime()) / 3600000
        );
  const cumulativeDurationHours = Number((previousDurationHours + parsedExtHours).toFixed(4));

  const isExclusiveSession = Boolean(
    booking.game?.isExclusive ||
      booking.gameClassification === 'EXCLUSIVE' ||
      (booking.game?.name && /GTA/i.test(booking.game.name))
  );

  const targetDeviceIds =
    Array.isArray(booking.devices) && booking.devices.length > 0
      ? booking.devices.map((d) => d._id || d)
      : [booking.device?._id || booking.device];

  const cumulativePricing = await calculateSessionPrice({
    deviceId: booking.device?._id || booking.device,
    gameId: booking.isVenueSelection ? null : (booking.game?._id || booking.game || null),
    pricingCategory: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    gameClassification: booking.gameClassification || (isExclusiveSession ? 'EXCLUSIVE' : null),
    isVenueSelection: Boolean(booking.isVenueSelection),
    durationMinutes: Math.round(cumulativeDurationHours * 60),
    playersCount: booking.numberOfPlayers || 1,
    isCombinedBooking: Boolean(booking.isCombinedBooking),
    deviceIds: targetDeviceIds,
    customerId: booking.customer?._id || booking.customer || null,
    bookingDate: booking.bookingDate || null,
    startTime: previousEndTime || booking.endTime || null,
    bookingType: booking.bookingType || 'PRIVATE',
    applyMembershipBenefit: false,
  });

  const previouslyBilledTotalPaise = Math.max(0, Math.round(Number(booking.totalAmount || 0)));
  const previouslyBilledEffectivePaise = Math.max(
    0,
    previouslyBilledTotalPaise + Math.round(Number(booking.membershipDiscount || 0))
  );

  const cumulativeStandardTotalPaise = cumulativePricing.totalAmountPaise;
  const standardIncrementalPaise = Math.max(
    0,
    cumulativeStandardTotalPaise - previouslyBilledEffectivePaise
  );

  let additionalAmountPaise = standardIncrementalPaise;
  const appliedFreeHours = !isExclusiveSession ? Math.max(0, Math.min(parsedExtHours, Number(freeHoursToApply) || 0)) : 0;

  if (appliedFreeHours > 0) {
    const paidExtHours = Math.max(0, parsedExtHours - appliedFreeHours);
    const billingType = cumulativePricing.pricingRule.billingType;
    const ratePaise = cumulativePricing.pricingRule.ratePerUnitPaise;
    const halfHourRatePaise = cumulativePricing.pricingRule.halfHourRatePaise;
    const players = cumulativePricing.playersCount;

    if (billingType === 'PER_PLAYER_HOURLY' && players > 1) {
      const prevMemberPaise = Math.round(previouslyBilledEffectivePaise / players);
      const newMemberCumPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: Math.round((previousDurationHours + paidExtHours) * 60),
        players: 1,
        billingType,
      });
      const memberIncrementalPaise = Math.max(0, newMemberCumPaise - prevMemberPaise);

      const prevOthersPaise = previouslyBilledEffectivePaise - prevMemberPaise;
      const newOthersCumPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: Math.round(cumulativeDurationHours * 60),
        players: players - 1,
        billingType,
      });
      const othersIncrementalPaise = Math.max(0, newOthersCumPaise - prevOthersPaise);

      additionalAmountPaise = memberIncrementalPaise + othersIncrementalPaise;
    } else {
      const newCumPaidPaise = computeDurationCostPaise({
        hourlyPaise: ratePaise,
        halfHourPaise: halfHourRatePaise,
        durationMinutes: Math.round((previousDurationHours + paidExtHours) * 60),
        players: billingType === 'PER_DEVICE_HOURLY' ? 1 : players,
        billingType,
      });
      additionalAmountPaise = Math.max(0, newCumPaidPaise - previouslyBilledEffectivePaise);
    }
  }

  const membershipDiscountPaise = Math.max(0, standardIncrementalPaise - additionalAmountPaise);
  const cumulativeTotalPaise = previouslyBilledTotalPaise + additionalAmountPaise;

  return {
    previousDurationHours,
    extendedDurationHours: parsedExtHours,
    cumulativeDurationHours,
    previouslyBilledTotalPaise,
    previouslyBilledEffectivePaise,
    cumulativeStandardTotalPaise,
    cumulativeTotalPaise,
    standardIncrementalPaise,
    additionalAmountPaise,
    additionalAmountRupees: additionalAmountPaise / 100,
    membershipDiscountPaise,
    membershipDiscountRupees: membershipDiscountPaise / 100,
    cumulativePricing,
  };
}
