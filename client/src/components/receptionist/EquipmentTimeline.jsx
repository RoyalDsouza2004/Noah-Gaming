import React, { useState, useEffect, useCallback } from 'react';
import { receptionistApi } from '../../api/receptionist.js';
import { format12HourTime, format12HourRange } from '../../utils/timeFormat.js';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  AlertTriangle,
  Loader2,
  Tv,
  Users,
} from 'lucide-react';

function getTodayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export const EquipmentTimeline = ({
  refreshSignal = 0,
  onSelectAvailableSlot,
  onSelectBooking,
}) => {
  const [selectedDate, setSelectedDate] = useState(getTodayIST);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchTimeline = useCallback(async () => {
    try {
      setLoading((prev) => (timeline ? prev : true));
      setError('');
      const res = await receptionistApi.getAvailabilityTimeline(selectedDate);
      if (res?.success && res.data) {
        setTimeline(res.data);
      } else {
        throw new Error(res?.message || 'Unable to load equipment availability timeline.');
      }
    } catch (err) {
      setError(err.message || 'Failed to load equipment availability timeline.');
      setTimeline(null);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    fetchTimeline();
    const timer = setInterval(fetchTimeline, 30000);
    const onFocusOrSync = () => fetchTimeline();
    window.addEventListener('focus', onFocusOrSync);
    window.addEventListener('schedule_updated', onFocusOrSync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocusOrSync);
      window.removeEventListener('schedule_updated', onFocusOrSync);
    };
  }, [fetchTimeline, refreshSignal]);

  const todayIST = getTodayIST();
  const openMs = timeline?.openAt ? new Date(timeline.openAt).getTime() : 0;
  const closeMs = timeline?.closeAt ? new Date(timeline.closeAt).getTime() : 0;
  const totalSpanMs = Math.max(1, closeMs - openMs);
  const nowMs = timeline?.now ? new Date(timeline.now).getTime() : Date.now();
  const showNowLine =
    selectedDate === todayIST && openMs > 0 && closeMs > openMs && nowMs >= openMs && nowMs <= closeMs;
  const nowPercent = showNowLine ? ((nowMs - openMs) / totalSpanMs) * 100 : 0;

  // Generate hourly tick labels strictly within [openTime, closeTime] (never 24:00 or < openMs)
  const hourTicks = [];
  if (timeline?.openTime && timeline?.closeTime && totalSpanMs > 1) {
    const [oh, om] = timeline.openTime.split(':').map(Number);
    const [ch] = timeline.closeTime.split(':').map(Number);
    const firstHour = om > 0 ? oh + 1 : oh;
    const lastHour = Math.min(23, ch);
    for (let h = firstHour; h <= lastHour; h++) {
      const hh = `${String(h).padStart(2, '0')}:00`;
      const tickMs = new Date(`${selectedDate}T${hh}:00+05:30`).getTime();
      if (isNaN(tickMs) || tickMs < openMs || tickMs > closeMs) continue;
      const pct = ((tickMs - openMs) / totalSpanMs) * 100;
      const hr12 = h % 12 === 0 ? 12 : h % 12;
      const ampm = h < 12 ? 'AM' : 'PM';
      hourTicks.push({ hh, label: `${hr12} ${ampm}`, pct });
    }
  }

  const handleTrackClick = (e, row) => {
    if (!onSelectAvailableSlot || !timeline || timeline.isClosed || row.status === 'MAINTENANCE') return;
    if (row.nextAvailableTime) {
      onSelectAvailableSlot({
        row,
        startTime: row.nextAvailableTime,
        date: selectedDate,
      });
    }
  };

  return (
    <section className="rounded-2xl bg-[#260D17] border border-[#49202C] p-4 sm:p-5 shadow-xl space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-[#FFF4E8] font-heading uppercase tracking-wider flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#D7FF00]" /> Equipment Availability Timeline
          </h3>
          <p className="text-xs text-[#C7A5A8] mt-0.5">
            {timeline && !timeline.isClosed && timeline.openTime && timeline.closeTime ? (
              <>
                Hours: <span className="font-mono text-[#FFF4E8]">{format12HourTime(timeline.openTime)} – {format12HourTime(timeline.closeTime)}</span> •{' '}
              </>
            ) : null}
            Next available start rounds up to the next 30-min boundary
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSelectedDate(todayIST)}
            className={`px-2.5 py-1.5 rounded-lg font-semibold border transition-colors ${
              selectedDate === todayIST
                ? 'bg-[#851B2B] text-white border-[#851B2B]'
                : 'bg-[#171014] text-[#C7A5A8] border-[#49202C] hover:text-white'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate((d) => addDays(d, -1))}
            className="p-1.5 rounded-lg bg-[#171014] border border-[#49202C] text-[#C7A5A8] hover:text-white"
            title="Previous Day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-[#171014] border border-[#49202C] text-xs text-white font-mono focus:outline-none focus:border-[#851B2B]"
          />
          <button
            type="button"
            onClick={() => setSelectedDate((d) => addDays(d, 1))}
            className="p-1.5 rounded-lg bg-[#171014] border border-[#49202C] text-[#C7A5A8] hover:text-white"
            title="Next Day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={fetchTimeline}
            className="p-1.5 rounded-lg bg-[#171014] border border-[#49202C] text-[#C7A5A8] hover:text-[#D7FF00]"
            title="Refresh Timeline"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#C7A5A8]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-[#851B2B] border border-rose-400/50" /> Occupied / Active
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-indigo-600/80 border border-indigo-400/50" /> Upcoming Booking
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-emerald-500/20 border border-emerald-500/40" /> Available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-bold">₹ Due</span> Payment Pending
        </span>
      </div>

      {/* Loading / Error / Closed / Timeline Grid */}
      {loading && !timeline ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#C7A5A8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#D7FF00]" /> Loading equipment availability...
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{error} Availability cannot be shown until connection succeeds.</span>
          </div>
          <button
            type="button"
            onClick={fetchTimeline}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-white font-semibold shrink-0"
          >
            Retry
          </button>
        </div>
      ) : timeline?.isClosed ? (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
          Venue is closed on {selectedDate} ({timeline.closureReason || 'Scheduled Closure'}).
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[980px] space-y-2">
            {/* Time Axis Header */}
            <div className="flex items-center">
              <div className="sticky left-0 z-30 bg-[#260D17] w-40 sm:w-48 shrink-0 pr-3 border-r border-[#49202C]/60 text-[10px] font-mono uppercase tracking-wider text-[#C7A5A8]">
                Equipment &amp; Next Free
              </div>
              <div className="relative flex-1 h-6 ml-3 border-b border-[#49202C]">
                {hourTicks.map((t) => (
                  <span
                    key={t.hh}
                    style={{ left: `${t.pct}%` }}
                    className={`absolute text-[10px] font-mono text-[#C7A5A8]/85 whitespace-nowrap ${
                      t.pct < 3 ? 'translate-x-0' : t.pct > 97 ? '-translate-x-full' : '-translate-x-1/2'
                    }`}
                  >
                    {t.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Equipment Rows */}
            {(timeline?.rows || []).map((row) => {
              const statusBadge =
                row.currentStatus === 'MAINTENANCE'
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : row.currentStatus === 'OCCUPIED'
                  ? 'bg-[#851B2B]/40 text-rose-200 border-rose-500/50'
                  : row.currentStatus === 'UPCOMING'
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';

              return (
                <div key={row.key} className="flex items-stretch gap-0">
                  {/* Left Station Info (sticky on mobile horizontal scroll) */}
                  <div className="sticky left-0 z-30 bg-[#260D17] w-40 sm:w-48 shrink-0 pr-3 py-2 border-r border-[#49202C]/60 flex flex-col justify-center">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-[#FFF4E8] truncate flex items-center gap-1">
                        {row.isCombinedBooking ? (
                          <Users className="w-3.5 h-3.5 text-[#D7FF00] shrink-0" />
                        ) : (
                          <Tv className="w-3.5 h-3.5 text-[#C7A5A8] shrink-0" />
                        )}
                        {row.label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 ${statusBadge}`}>
                        {row.currentStatus}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#C7A5A8]">
                      <span>
                        {row.nextAvailableTime ? (
                          <>
                            Next:{' '}
                            <button
                              type="button"
                              onClick={() =>
                                onSelectAvailableSlot &&
                                onSelectAvailableSlot({ row, startTime: row.nextAvailableTime, date: selectedDate })
                              }
                              className="font-mono font-bold text-[#D7FF00] hover:underline"
                            >
                              {format12HourTime(row.nextAvailableTime)}
                            </button>
                          </>
                        ) : (
                          <span className="text-rose-300">No slots left</span>
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Timeline Track */}
                  <div
                    onClick={(e) => handleTrackClick(e, row)}
                    title={
                      row.nextAvailableTime
                        ? `Click to start Walk-in on ${row.label} at ${format12HourTime(row.nextAvailableTime)}`
                        : undefined
                    }
                    className={`relative flex-1 ml-3 h-14 rounded-xl border overflow-hidden ${
                      row.status === 'MAINTENANCE'
                        ? 'bg-amber-950/20 border-amber-500/30 cursor-not-allowed'
                        : 'bg-emerald-950/20 border-[#49202C] hover:border-emerald-500/40 cursor-pointer'
                    }`}
                  >
                    {/* Vertical Hour Grid Lines */}
                    {hourTicks.map((t) => (
                      <div
                        key={t.hh}
                        style={{ left: `${t.pct}%` }}
                        className="absolute top-0 bottom-0 w-px bg-[#49202C]/40 pointer-events-none"
                      />
                    ))}

                    {/* Current Time Marker */}
                    {showNowLine && (
                      <div
                        style={{ left: `${nowPercent}%` }}
                        className="absolute top-0 bottom-0 w-0.5 bg-[#D7FF00] z-20 pointer-events-none"
                        title={`Current Time: ${format12HourTime(timeline?.nowTime)}`}
                      />
                    )}

                    {/* Occupied & Upcoming Blocks */}
                    {row.blocks.map((blk) => {
                      const bStart = Math.max(openMs, new Date(blk.startAt).getTime());
                      const bEnd = Math.min(closeMs, new Date(blk.endAt).getTime());
                      if (bEnd <= bStart) return null;
                      const leftPct = ((bStart - openMs) / totalSpanMs) * 100;
                      const widthPct = Math.max(3, ((bEnd - bStart) / totalSpanMs) * 100);

                      return (
                        <button
                          key={`${row.key}-${blk._id}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onSelectBooking) onSelectBooking(blk);
                          }}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={`${blk.customerName} (#${blk.bookingId}) • ${format12HourRange(blk.startTime, blk.endTime)}${
                            blk.isCombinedBooking ? ' • Book Both PS5' : ''
                          }${blk.balanceRemainingPaise > 0 ? ` • ₹${blk.balanceRemainingRupees} Pending` : ''}`}
                          className={`absolute top-1.5 bottom-1.5 rounded-lg px-2 py-1 text-left overflow-hidden z-10 border transition-all hover:brightness-110 ${
                            blk.isActive
                              ? 'bg-[#851B2B] border-rose-400/60 text-white shadow-md'
                              : 'bg-indigo-700/85 border-indigo-400/60 text-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-bold leading-tight truncate">
                            <span className="truncate">
                              {blk.isCombinedBooking ? 'Both PS5 • ' : ''}
                              {blk.customerName}
                            </span>
                            {blk.balanceRemainingPaise > 0 && (
                              <span className="px-1 py-0.2 rounded bg-amber-500/30 text-amber-200 text-[8px] shrink-0">
                                ₹ Due
                              </span>
                            )}
                          </div>
                          <div className="text-[9px] font-mono opacity-85 truncate mt-0.5 flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            {format12HourRange(blk.startTime, blk.endTime)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
