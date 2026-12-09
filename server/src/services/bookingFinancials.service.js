import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';

const CONFIRMED_PAYMENT_STATUSES = ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'];

/**
 * Pure single-source-of-truth calculation of booking financials from
 * total billed amount and genuine confirmed Payment records.
 */
export function computeBookingFinancialState({ booking, confirmedPayments = [] }) {
  const extensions = Array.isArray(booking?.extensions) ? booking.extensions : [];
  const extensionTotalPaise =
    booking?.extensionTotalAmountPaise ??
    extensions.reduce((sum, ext) => sum + (ext.additionalAmountPaise || 0), 0);
  const totalBilledPaise = Math.max(0, Math.round(Number(booking?.totalAmount) || 0));
  const originalAmountPaise = Math.max(0, totalBilledPaise - extensionTotalPaise);

  const confirmedPaidRaw = confirmedPayments.reduce((sum, p) => {
    if (!p || !CONFIRMED_PAYMENT_STATUSES.includes(p.paymentStatus)) return sum;
    const net = Math.max(0, (Number(p.amount) || 0) - (Number(p.refundedAmount) || 0));
    return sum + net;
  }, 0);

  const amountPaidPaise = Math.min(totalBilledPaise, Math.round(confirmedPaidRaw));
  const balanceRemainingPaise = Math.max(0, totalBilledPaise - amountPaidPaise);

  let paymentStatus = 'PENDING';
  if (booking?.paymentStatus === 'REFUNDED' && confirmedPaidRaw === 0) {
    paymentStatus = 'REFUNDED';
  } else if (totalBilledPaise === 0 || balanceRemainingPaise === 0) {
    paymentStatus = 'PAID';
  } else if (amountPaidPaise > 0) {
    paymentStatus = 'PARTIALLY_PAID';
  } else {
    paymentStatus = 'PENDING';
  }

  return {
    originalAmountPaise,
    extensionTotalPaise,
    totalBilledPaise,
    amountPaidPaise,
    balanceRemainingPaise,
    paymentStatus,
  };
}

/**
 * Recomputes and persists authoritative amountPaid, balanceRemaining, and paymentStatus
 * on a Booking document from its genuine confirmed Payment records.
 */
export async function syncBookingFinancials(bookingId) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return null;

  const confirmedPayments = await Payment.find({
    booking: booking._id,
    paymentStatus: { $in: CONFIRMED_PAYMENT_STATUSES },
  }).lean();

  const state = computeBookingFinancialState({ booking, confirmedPayments });

  const paymentIds = confirmedPayments.map((p) => p._id);
  const existingIds = new Set((booking.payments || []).map((id) => String(id)));
  const mergedPayments = [...(booking.payments || [])];
  for (const pid of paymentIds) {
    if (!existingIds.has(String(pid))) {
      mergedPayments.push(pid);
    }
  }

  const updateFields = {
    amountPaid: state.amountPaidPaise,
    balanceRemaining: state.balanceRemainingPaise,
    paymentStatus: state.paymentStatus,
    payments: mergedPayments,
  };

  if (booking.advanceRequired && state.amountPaidPaise >= (booking.advanceAmount || 0)) {
    updateFields.isAdvancePaid = true;
  }

  const updated = await Booking.findByIdAndUpdate(
    booking._id,
    { $set: updateFields },
    { new: true }
  ).populate('customer device devices game payments');

  return { booking: updated, financials: state };
}
