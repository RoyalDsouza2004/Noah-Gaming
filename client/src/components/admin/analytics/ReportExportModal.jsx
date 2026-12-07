import React, { useState, useEffect, useCallback } from 'react';
import { reportsApi } from '../../../api/reports.js';
import { showToast } from '../../../utils/toast.js';
import {
  Download,
  X,
  FileSpreadsheet,
  Printer,
  Loader2,
  RotateCcw,
  Calendar,
} from 'lucide-react';

function getTodayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function addDaysIST(yyyyMmDd, delta) {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function formatDDMMYYYY(yyyyMmDd) {
  if (!yyyyMmDd || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd || '--';
  const [y, m, d] = yyyyMmDd.split('-');
  return `${d}/${m}/${y}`;
}

export const ReportExportModal = ({
  isOpen,
  onClose,
  initialStart = '',
  initialEnd = '',
}) => {
  const todayIST = getTodayIST();
  const defaultStart = initialStart || addDaysIST(todayIST, -6);
  const defaultEnd = initialEnd || todayIST;

  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [equipment, setEquipment] = useState('ALL');
  const [bookingType, setBookingType] = useState('ALL');
  const [paymentStatus, setPaymentStatus] = useState('ALL');
  const [bookingSource, setBookingSource] = useState('ALL');

  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [exportingFormat, setExportingFormat] = useState(''); // 'pdf' | 'xlsx' | ''

  useEffect(() => {
    if (isOpen) {
      if (initialStart) setStartDate(initialStart);
      if (initialEnd) setEndDate(initialEnd);
    }
  }, [isOpen, initialStart, initialEnd]);

  const selectedDays = (() => {
    if (!startDate || !endDate || startDate > endDate) return 0;
    const s = Date.parse(`${startDate}T00:00:00Z`);
    const e = Date.parse(`${endDate}T00:00:00Z`);
    return Math.max(1, Math.round((e - s) / 86400000) + 1);
  })();

  const fetchPreview = useCallback(async () => {
    if (!isOpen || !startDate || !endDate || startDate > endDate) return;
    setLoadingPreview(true);
    setPreviewError('');
    try {
      const res = await reportsApi.getConsolidatedPreview({
        startDate,
        endDate,
        equipment,
        bookingType,
        paymentStatus,
        bookingSource,
      });
      if (res?.success && res.data) {
        setPreview(res.data);
      } else {
        throw new Error(res?.message || 'Failed to load report preview');
      }
    } catch (err) {
      setPreviewError(err.message || 'Failed to load preview');
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  }, [isOpen, startDate, endDate, equipment, bookingType, paymentStatus, bookingSource]);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  if (!isOpen) return null;

  const handleResetFilters = () => {
    setStartDate(addDaysIST(todayIST, -6));
    setEndDate(todayIST);
    setEquipment('ALL');
    setBookingType('ALL');
    setPaymentStatus('ALL');
    setBookingSource('ALL');
  };

  const handleDownload = async (format) => {
    if (!startDate || !endDate) {
      showToast.error('Please select both Start Date and End Date.');
      return;
    }
    if (startDate > endDate) {
      showToast.error('Start Date cannot be after End Date.');
      return;
    }

    setExportingFormat(format);
    try {
      const res = await reportsApi.downloadConsolidatedReport(format, {
        startDate,
        endDate,
        equipment,
        bookingType,
        paymentStatus,
        bookingSource,
      });
      showToast.success(`Downloaded ${res.fileName}`);
      onClose();
    } catch (err) {
      showToast.error(err.message || 'Failed to download report.');
    } finally {
      setExportingFormat('');
    }
  };

  const ov = preview?.overallSummary;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-2xl rounded-2xl bg-[#260D17] border border-[#49202C] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-[#49202C] bg-[#171014]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-[#851B2B]/20 border border-[#851B2B] text-[#D7FF00]">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#FFF4E8] font-heading">
                Export Consolidated Booking Report
              </h3>
              <p className="text-xs text-[#C7A5A8]">
                Filter bookings across any IST date range, grouped by date in PDF or Excel
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto text-xs">
          {/* Date Selection */}
          <div className="p-4 rounded-xl bg-[#171014] border border-[#49202C] space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-[#FFF4E8] flex items-center gap-1.5 font-heading">
                <Calendar className="w-3.5 h-3.5 text-[#D7FF00]" /> Date Range (IST)
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#851B2B]/30 border border-[#851B2B]/50 text-[#D7FF00] font-mono font-bold">
                Selected Period: {selectedDays > 0 ? `${selectedDays} Day${selectedDays > 1 ? 's' : ''}` : 'Invalid Range'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:outline-none focus:border-[#851B2B]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">End Date</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono focus:outline-none focus:border-[#851B2B]"
                />
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-[#FFF4E8] font-heading">
                Filters
              </span>
              <button
                type="button"
                onClick={handleResetFilters}
                className="flex items-center gap-1 text-[11px] text-[#C7A5A8] hover:text-[#D7FF00] transition-colors"
              >
                <RotateCcw className="w-3 h-3" /> Reset Filters
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">Equipment</label>
                <select
                  value={equipment}
                  onChange={(e) => setEquipment(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#171014] border border-[#49202C] text-white focus:outline-none focus:border-[#851B2B]"
                >
                  <option value="ALL">All Equipment</option>
                  <option value="PS5_1">PS5 Station 1</option>
                  <option value="PS5_2">PS5 Station 2</option>
                  <option value="BOTH_PS5">Book Both PS5</option>
                  <option value="POOL">Pool Table</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">Booking Type</label>
                <select
                  value={bookingType}
                  onChange={(e) => setBookingType(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#171014] border border-[#49202C] text-white focus:outline-none focus:border-[#851B2B]"
                >
                  <option value="ALL">All Types</option>
                  <option value="NORMAL">Normal Game</option>
                  <option value="GTA6_EXCLUSIVE">GTA 6 Exclusive</option>
                  <option value="POOL">Pool Table</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">Payment Status</label>
                <select
                  value={paymentStatus}
                  onChange={(e) => setPaymentStatus(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#171014] border border-[#49202C] text-white focus:outline-none focus:border-[#851B2B]"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PAID">Paid</option>
                  <option value="PENDING">Pending</option>
                  <option value="PARTIALLY_PAID">Partially Paid</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-[#C7A5A8] mb-1">Booking Source</label>
                <select
                  value={bookingSource}
                  onChange={(e) => setBookingSource(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#171014] border border-[#49202C] text-white focus:outline-none focus:border-[#851B2B]"
                >
                  <option value="ALL">All Sources</option>
                  <option value="WEBSITE">Customer Website</option>
                  <option value="WALKIN">Walk-in / Front Desk</option>
                </select>
              </div>
            </div>
          </div>

          {/* Live Database Preview */}
          <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-[#FFF4E8] text-[11px]">
                Report Preview ({formatDDMMYYYY(startDate)} to {formatDDMMYYYY(endDate)})
              </span>
              {loadingPreview && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FF00]" />}
            </div>

            {previewError ? (
              <p className="text-rose-300 text-xs">{previewError}</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono">
                <div className="p-2.5 rounded-lg bg-[#171014] border border-[#49202C]/60">
                  <span className="text-[10px] text-[#C7A5A8] block font-sans">Days</span>
                  <span className="text-sm font-bold text-white">{ov?.totalDays ?? selectedDays}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#171014] border border-[#49202C]/60">
                  <span className="text-[10px] text-[#C7A5A8] block font-sans">Bookings</span>
                  <span className="text-sm font-bold text-[#D7FF00]">{ov?.totalBookings ?? '--'}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#171014] border border-[#49202C]/60">
                  <span className="text-[10px] text-[#C7A5A8] block font-sans">Total Billed</span>
                  <span className="text-sm font-bold text-white">
                    {ov ? `₹${ov.totalBilledRupees.toLocaleString('en-IN')}` : '--'}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#171014] border border-[#49202C]/60">
                  <span className="text-[10px] text-[#C7A5A8] block font-sans">Collected</span>
                  <span className="text-sm font-bold text-emerald-400">
                    {ov ? `₹${ov.totalCollectedRupees.toLocaleString('en-IN')}` : '--'}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-[#171014] border border-[#49202C]/60">
                  <span className="text-[10px] text-[#C7A5A8] block font-sans">Pending</span>
                  <span className="text-sm font-bold text-amber-300">
                    {ov ? `₹${ov.totalPendingRupees.toLocaleString('en-IN')}` : '--'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer: Only Two Download Formats */}
        <div className="p-5 border-t border-[#49202C] bg-[#171014] flex flex-col sm:flex-row items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(exportingFormat)}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white transition-colors"
          >
            Cancel
          </button>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleDownload('pdf')}
              disabled={Boolean(exportingFormat) || selectedDays <= 0}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#851B2B] hover:bg-[#6E1623] text-white font-bold text-xs uppercase tracking-wider font-heading shadow-md shadow-[#851B2B]/25 transition-all disabled:opacity-50"
            >
              {exportingFormat === 'pdf' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Generating PDF...
                </>
              ) : (
                <>
                  <Printer className="w-4 h-4 text-[#D7FF00]" /> Download PDF
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleDownload('xlsx')}
              disabled={Boolean(exportingFormat) || selectedDays <= 0}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#D7FF00] to-[#b8db00] text-[#171014] font-bold text-xs uppercase tracking-wider font-heading shadow-md shadow-[#D7FF00]/20 hover:brightness-105 transition-all disabled:opacity-50"
            >
              {exportingFormat === 'xlsx' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Generating Excel...
                </>
              ) : (
                <>
                  <FileSpreadsheet className="w-4 h-4" /> Download Excel
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
