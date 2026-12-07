import React, { useState } from 'react';
import { toast } from 'react-hot-toast';
import { receptionistApi } from '../../api/receptionist.js';
import { format12HourRange } from '../../utils/timeFormat.js';
import { CheckSquare, AlertCircle, X, Loader2, Clock, Receipt, Wallet } from 'lucide-react';

function formatHoursLabel(hrs) {
  const num = Number(hrs) || 0;
  const mins = Math.round(num * 60);
  if (mins === 30) return '30 Minutes';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h} Hour${h > 1 ? 's' : ''} ${m} Minutes`;
  if (h > 0) return `${h} Hour${h > 1 ? 's' : ''}`;
  return `${mins} Minutes`;
}

export const CheckoutModal = ({ session, onClose, onSuccess }) => {
  const balancePaise = session?.balanceRemainingPaise ?? Math.max(0, (session?.totalAmount || 0) - (session?.amountPaid || 0));
  const balanceRupees = balancePaise / 100;
  const totalBillPaise = session?.totalAmountPaise ?? session?.totalAmount ?? balancePaise;
  const totalBillRupees = totalBillPaise / 100;
  const paidPaise = session?.amountPaidPaise ?? session?.amountPaid ?? 0;
  const paidRupees = paidPaise / 100;

  const extensions = Array.isArray(session?.extensions) ? session.extensions : [];
  const extensionsTotalPaise =
    session?.extensionTotalAmountPaise ??
    extensions.reduce((sum, ext) => sum + (ext.additionalAmountPaise || 0), 0);
  const originalAmountPaise =
    session?.originalAmountPaise ?? Math.max(0, totalBillPaise - extensionsTotalPaise);
  const originalDurationHours =
    session?.originalDurationHours ??
    Math.max(0.5, (session?.duration || 1) - extensions.reduce((sum, ext) => sum + (ext.extendedDurationHours || 0), 0));

  const [settlementMode, setSettlementMode] = useState(balancePaise > 0 ? 'FULL' : 'NONE'); // 'FULL' | 'PARTIAL' | 'DEFER' | 'NONE'
  const [partialAmountRupees, setPartialAmountRupees] = useState(balanceRupees);
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [transactionRef, setTransactionRef] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!session) return null;

  const elapsedMins = session.elapsedMinutes || 0;
  const isCombined = Boolean(session.isCombinedBooking || (Array.isArray(session.devices) && session.devices.length > 1));
  const stationLabel = isCombined
    ? `Both PS5 (${(session.devices || []).map((d) => d.name).filter(Boolean).join(' + ') || 'PS1 + PS2'})`
    : session.device?.name || 'Station';
  const categoryLabel =
    session.device?.deviceType === 'POOL'
      ? '8-Ball Pool'
      : session.isGTA6 || session.isExclusiveGame || session.gameClassification === 'EXCLUSIVE'
      ? 'GTA 6 Exclusive'
      : 'Normal Game';

  const handleCheckout = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    let paymentCollection = null;
    if (balancePaise > 0 && settlementMode !== 'DEFER') {
      const targetRupees = settlementMode === 'FULL' ? balanceRupees : Number(partialAmountRupees || 0);
      if (!Number.isFinite(targetRupees) || targetRupees <= 0) {
        setError('Please enter a valid payment amount greater than ₹0, or choose Checkout Without Payment.');
        return;
      }
      if (targetRupees > balanceRupees) {
        setError(`Payment amount cannot exceed the outstanding balance of ₹${balanceRupees}.`);
        return;
      }
      paymentCollection = {
        amountPaise: Math.round(targetRupees * 100),
        paymentMethod,
        transactionReference: transactionRef || (settlementMode === 'PARTIAL' ? 'Checkout partial settlement' : 'Checkout settlement'),
      };
    }

    setSubmitting(true);
    try {
      const res = await receptionistApi.completeSession(session._id, {
        paymentCollection,
        notes,
      });

      if (res?.success) {
        if (settlementMode === 'DEFER' && balancePaise > 0) {
          toast.success(`Session ended. ${stationLabel} is now AVAILABLE (₹${balanceRupees} marked Pending).`);
        } else {
          toast.success(`Session for ${stationLabel} completed! Station is now AVAILABLE.`);
        }
        try {
          localStorage.setItem('noah_session_sync', Date.now().toString());
          window.dispatchEvent(new Event('session_updated'));
        } catch {}
        if (onSuccess) onSuccess(res.data);
        onClose();
      } else {
        throw new Error(res?.message || 'Checkout failed');
      }
    } catch (err) {
      const msg = err.message || 'Checkout failed';
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-lg my-auto max-h-[92vh] overflow-y-auto bg-[#260D17] border border-[#49202C] rounded-2xl p-5 sm:p-6 shadow-2xl text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white font-heading">Final Checkout &amp; Bill</h3>
              <p className="text-xs text-slate-400">
                {stationLabel} &bull; Booking #{session.bookingId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleCheckout} className="mt-4 space-y-4">
          {/* Active Session Summary */}
          <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 text-xs">
            <div>
              <span className="text-slate-400">Customer</span>
              <p className="font-semibold text-white mt-0.5">{session.customer?.name || 'Walk-in Guest'}</p>
            </div>
            <div>
              <span className="text-slate-400">Category &amp; Players</span>
              <p className="font-semibold text-white mt-0.5">
                {categoryLabel} &bull; {session.numberOfPlayers || 1}p
              </p>
            </div>
            <div>
              <span className="text-slate-400">Slot (IST)</span>
              <p className="font-mono text-slate-300 mt-0.5">{format12HourRange(session.startTime, session.endTime)}</p>
            </div>
            <div>
              <span className="text-slate-400">Approx. Played Time</span>
              <p className="font-semibold text-[#D7FF00] mt-0.5 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" /> {elapsedMins} mins
              </p>
            </div>
          </div>

          {/* Itemized Bill Breakdown */}
          <div className="p-4 rounded-xl bg-[#171014] border border-[#49202C] space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-bold text-[#FFF4E8] uppercase tracking-wider text-[11px] pb-2 border-b border-slate-800">
              <Receipt className="w-3.5 h-3.5 text-[#D7FF00]" /> Complete Bill Breakdown
            </div>

            <div className="flex items-center justify-between text-slate-200">
              <span>Original Booking ({formatHoursLabel(originalDurationHours)})</span>
              <span className="font-mono font-semibold">₹{originalAmountPaise / 100}</span>
            </div>

            {extensions.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-800/70">
                <span className="text-[10px] uppercase tracking-wider text-slate-400 block">Extensions</span>
                {extensions.map((ext, idx) => (
                  <div key={ext.extensionId || idx} className="flex items-center justify-between text-slate-300">
                    <span>+ Additional {formatHoursLabel(ext.extendedDurationHours)}</span>
                    <span className="font-mono font-semibold">₹{(ext.additionalAmountPaise || 0) / 100}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-slate-800 space-y-1 font-mono">
              <div className="flex items-center justify-between text-slate-200">
                <span>Total Bill</span>
                <span className="font-bold">₹{totalBillRupees}</span>
              </div>
              <div className="flex items-center justify-between text-emerald-400">
                <span>Already Paid</span>
                <span>-₹{paidRupees}</span>
              </div>
              <div className="flex items-center justify-between text-sm font-black text-[#D7FF00] pt-1 border-t border-slate-800/80">
                <span>Balance to Collect</span>
                <span>₹{balanceRupees}</span>
              </div>
            </div>
          </div>

          {/* Payment Settlement Controls */}
          {balancePaise > 0 ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                <Wallet className="w-4 h-4" /> Collect Balance or Defer Payment
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setSettlementMode('FULL')}
                  className={`py-2 px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                    settlementMode === 'FULL'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                      : 'bg-slate-900 text-slate-400 border-slate-800'
                  }`}
                >
                  Full (₹{balanceRupees})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettlementMode('PARTIAL');
                    setPartialAmountRupees(Math.max(1, Math.floor(balanceRupees / 2)));
                  }}
                  className={`py-2 px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                    settlementMode === 'PARTIAL'
                      ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
                      : 'bg-slate-900 text-slate-400 border-slate-800'
                  }`}
                >
                  Partial Payment
                </button>
                <button
                  type="button"
                  onClick={() => setSettlementMode('DEFER')}
                  className={`py-2 px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                    settlementMode === 'DEFER'
                      ? 'bg-amber-500/25 text-amber-200 border-amber-500/60'
                      : 'bg-slate-900 text-slate-400 border-slate-800'
                  }`}
                >
                  Checkout Without Payment
                </button>
              </div>

              {settlementMode === 'DEFER' ? (
                <p className="text-[11px] text-amber-200/90 leading-relaxed">
                  Station will be freed immediately. Outstanding balance of <strong>₹{balanceRupees}</strong> will remain{' '}
                  <strong>{paidPaise > 0 ? 'Partially Paid' : 'Pending'}</strong> in Admin &amp; Front Desk pending payment records.
                </p>
              ) : (
                <div className="space-y-2.5 pt-1">
                  {settlementMode === 'PARTIAL' && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Partial Amount to Collect (₹)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={balanceRupees}
                        value={partialAmountRupees}
                        onChange={(e) => setPartialAmountRupees(Number(e.target.value))}
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-mono font-bold text-white"
                      />
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('CASH')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                        paymentMethod === 'CASH'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-900 text-slate-400 border-slate-800'
                      }`}
                    >
                      💵 Cash at Counter
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('COUNTER_UPI')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                        paymentMethod === 'COUNTER_UPI'
                          ? 'bg-[#851B2B]/25 text-[#FFF4E8] border-[#49202C]'
                          : 'bg-slate-900 text-slate-400 border-slate-800'
                      }`}
                    >
                      📱 Counter QR / UPI
                    </button>
                  </div>
                  <input
                    type="text"
                    value={transactionRef}
                    onChange={(e) => setTransactionRef(e.target.value)}
                    placeholder="Ref / UPI Transaction Note (Optional)"
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white placeholder-slate-500"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
              ✓ Full bill (₹{totalBillRupees}) is already settled. No additional payment required.
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">
              Checkout Remarks (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Session concluded smoothly, controller returned"
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#851B2B]"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl text-xs font-bold font-heading uppercase tracking-wider text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 transition-all shadow-lg shadow-purple-600/25 flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Completing...
                </>
              ) : settlementMode === 'DEFER' && balancePaise > 0 ? (
                <>
                  <CheckSquare className="w-3.5 h-3.5" /> Checkout Without Payment
                </>
              ) : (
                <>
                  <CheckSquare className="w-3.5 h-3.5" /> End Session &amp; Release Station
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
