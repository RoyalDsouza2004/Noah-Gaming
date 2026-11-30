import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { equipmentApi } from '../api/equipment.js';
import { membershipApi } from '../api/membership.js';
import { scheduleApi } from '../api/schedule.js';
import { CustomerMembershipSection } from '../components/membership/CustomerMembershipSection.jsx';
import { navigate } from '../utils/navigation.js';
import { BUSINESS_INFO } from '../config/businessInfo.js';
import heroPoster from '../assets/noah-hero-poster.jpg';
import {
  Gamepad2,
  Tv,
  CircleDot,
  Flame,
  Shield,
  Sparkles,
  Users,
  CheckCircle2,
  ArrowRight,
  Clock,
  Coins,
  Crown,
  Check,
  Zap,
  MapPin,
  Phone,
  Mail,
  Headphones,
  Award,
  Calendar,
  ExternalLink,
} from 'lucide-react';

export const HomePage = ({
  onOpenBooking,
  onOpenMyBookings,
  onOpenCustomerDashboard,
  onOpenMembershipPlans,
}) => {
  const { isAuthenticated, openLoginModal, openRegisterModal } = useAuth();

  // Dynamic Data fetched from MongoDB backend
  const [devices, setDevices] = useState([]);
  const [pricingRules, setPricingRules] = useState([]);
  const [plans, setPlans] = useState([]);
  const [operatingStatus, setOperatingStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  // Fetch dynamic equipment, pricing, membership plans, and operating hours from backend
  const fetchLoungeData = async () => {
    try {
      setLoading(true);
      const [devRes, prRes, planRes, schedRes] = await Promise.all([
        equipmentApi.getDevices(),
        equipmentApi.getPricing(),
        membershipApi.getPlans().catch(() => ({ success: false })),
        scheduleApi.getOperatingStatus().catch(() => ({ success: false })),
      ]);
      if (devRes?.success) setDevices(devRes.data.devices);
      if (prRes?.success) setPricingRules(prRes.data.pricingPlans);
      if (planRes?.success && planRes.data?.plans) setPlans(planRes.data.plans);
      if (schedRes?.success && schedRes.data) setOperatingStatus(schedRes.data);
    } catch (err) {
      console.warn('Failed to fetch lounge data:', err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLoungeData();
  }, []);

  // Mobile-only: Keep main hero image stationary until Address (#location) enters viewport (and keep hidden below it so Footer stays solid)
  const locationRef = useRef(null);
  const [isLocationInView, setIsLocationInView] = useState(false);

  useEffect(() => {
    const updateLocationVisibility = () => {
      const el = locationRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // Active once #location enters bottom 85% of viewport and remains active while scrolled down into Footer
      setIsLocationInView(rect.top <= window.innerHeight * 0.85);
    };

    updateLocationVisibility();
    window.addEventListener('scroll', updateLocationVisibility, { passive: true });
    window.addEventListener('resize', updateLocationVisibility, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateLocationVisibility);
      window.removeEventListener('resize', updateLocationVisibility);
    };
  }, []);

  // Centralized dynamic rates from backend pricing rules (Fallbacks: PS5 Non-Exclusive ₹70, Exclusive ₹150, Pool ₹150)
  const ps5Pricing = pricingRules.find((p) => p.deviceType === 'PS5' && !p.game);
  const ps5RateRupees = ps5Pricing ? Math.round(ps5Pricing.amount / 100) : 70;

  const exclusivePricing = pricingRules.find(
    (p) =>
      p.deviceType === 'EXCLUSIVE' ||
      p.name?.toLowerCase().includes('exclusive') ||
      p.name?.toLowerCase().includes('gta')
  );
  const exclusiveRateRupees = exclusivePricing ? Math.round(exclusivePricing.amount / 100) : 150;

  const poolPricing = pricingRules.find((p) => p.deviceType === 'POOL');
  const poolRateRupees = poolPricing ? Math.round(poolPricing.amount / 100) : 150;

  // Station references
  const ps5Station1 = devices.find((d) => d.deviceCode === 'PS5-01' || d.name?.includes('1')) || devices.find((d) => d.deviceType === 'PS5');
  const poolDevice = devices.find((d) => d.deviceType === 'POOL');

  return (
    <div className="relative space-y-16 sm:space-y-24">
      {/* Mobile-Only Stationary Hero Background (Stays fixed while scrolling until Address section enters) */}
      <div
        className={`lg:hidden fixed inset-x-0 top-16 bottom-0 z-0 pointer-events-none transition-opacity duration-500 ease-out ${
          isLocationInView ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden="true"
      >
        <img
          src={heroPoster}
          alt=""
          loading="eager"
          fetchPriority="high"
          decoding="async"
          className="w-full h-full object-cover object-center opacity-55 dark:opacity-50"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-white/55 via-white/45 to-white/70 dark:from-[#171014]/55 dark:via-[#171014]/40 dark:to-[#171014]/70" />
      </div>

      {/* ========================================================================= */}
      {/* 1. HERO SECTION WITH PROMINENT GAMING POSTER & READABLE CONTENT           */}
      {/* ========================================================================= */}
      <section className="relative z-10 overflow-hidden rounded-none border-0 shadow-none lg:rounded-[2.5rem] lg:border lg:border-slate-200 lg:dark:border-[#851B2B]/40 bg-transparent lg:bg-gradient-to-br lg:from-white lg:via-rose-50/60 lg:to-slate-50 lg:dark:from-[#171014] lg:dark:via-[#260D17] lg:dark:to-[#171014] lg:shadow-xl lg:dark:shadow-2xl min-h-[calc(100dvh-4rem-5.5rem-env(safe-area-inset-bottom))] md:min-h-0 flex flex-col justify-start lg:justify-center">
        <div className="hidden lg:block absolute inset-0 dark:bg-[radial-gradient(circle_at_75%_40%,rgba(133,27,43,0.28),transparent_65%)] pointer-events-none" />

        <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-8 lg:px-12 pt-8 pb-6 sm:py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-12 items-center">
            {/* Left Column: High-Contrast Copy & Actions */}
            <div className="lg:col-span-7 text-center lg:text-left space-y-3 sm:space-y-5">
              {/* Status Badge */}
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-mono font-bold uppercase tracking-widest bg-rose-50/95 border border-rose-200 text-[#851B2B] dark:bg-[#851B2B]/50 dark:border-[#851B2B] dark:text-[#FFF4E8] shadow-sm">
                <span className="w-2 h-2 rounded-full bg-[#851B2B] dark:bg-[#D7FF00] animate-pulse" />
                NOAH GAMING • OFFICIAL ARENA
              </div>

              {/* Main Esports Brand Heading */}
              <h1 className="font-heading font-black uppercase text-slate-900 dark:text-white">
                <span className="block text-[2.5rem] sm:text-6xl xl:text-7xl tracking-[0.08em] leading-[0.95]">
                  BAJAGOLI
                </span>
                <span className="block mt-1.5 sm:mt-2 text-sm sm:text-xl xl:text-2xl font-extrabold tracking-[0.26em] sm:tracking-[0.34em] text-[#851B2B] dark:text-[#F5B942]">
                  ESPORTS LOUNGE
                </span>
              </h1>

              {/* Single-Line Tagline (Never Wraps on Mobile) */}
              <p className="whitespace-nowrap text-[clamp(0.8rem,3.6vw,1.1rem)] sm:text-lg font-heading font-extrabold uppercase tracking-[0.14em] sm:tracking-[0.24em] text-transparent bg-clip-text bg-gradient-to-r from-[#851B2B] via-[#A51F35] to-[#851B2B] dark:from-[#D7FF00] dark:via-[#FFF4E8] dark:to-[#F5B942]">
                PLAY. CHILL. CONNECT.
              </p>

              <p className="text-xs sm:text-base lg:text-lg text-slate-700 dark:text-[#E5CFD2] max-w-2xl mx-auto lg:mx-0 leading-relaxed font-sans font-medium">
                Experience next-generation 4K 120Hz PlayStation 5 console arenas, competitive 8-ball billiards, and seamless venue bookings in Bajagoli.
              </p>

              {/* Primary Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center lg:justify-start justify-center gap-2.5 sm:gap-3.5 pt-1">
                <button
                  onClick={() => onOpenBooking && onOpenBooking(null)}
                  className="w-full sm:w-auto px-7 py-3.5 sm:px-8 sm:py-4 rounded-xl bg-gradient-to-r from-[#851B2B] to-[#A51F35] hover:from-[#A51F35] hover:to-[#851B2B] text-white font-black font-heading text-xs sm:text-sm uppercase tracking-widest transition-all shadow-xl shadow-[#851B2B]/25 hover:scale-[1.03] active:scale-[0.98] flex items-center justify-center gap-2.5 border border-[#851B2B]/50"
                >
                  <Gamepad2 className="w-5 h-5 text-[#FFF4E8] dark:text-[#D7FF00]" />
                  <span>BOOK YOUR SESSION</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  onClick={() => {
                    navigate('/pricing');
                    const el = document.getElementById('pricing');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="w-full sm:w-auto px-6 py-3 sm:py-4 rounded-xl bg-white/95 hover:bg-slate-100 text-slate-800 border border-slate-300 shadow-sm dark:bg-[#260D17]/85 dark:hover:bg-[#381322] dark:text-[#FFF4E8] dark:border-[#49202C] font-bold font-heading text-xs sm:text-sm uppercase tracking-wider transition-all hover:scale-[1.02]"
                >
                  View Rates & Pricing
                </button>
              </div>

              {/* Key Amenities Banner */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 pt-2 sm:pt-3 text-[11px] sm:text-xs">
                <div className="p-2.5 sm:p-3 rounded-xl bg-white/95 dark:bg-[#171014]/90 border border-slate-200 dark:border-[#49202C] flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 shadow-sm">
                  <Zap className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-[#FFF4E8] truncate">4K 120Hz HDR</span>
                </div>
                <div className="p-2.5 sm:p-3 rounded-xl bg-white/95 dark:bg-[#171014]/90 border border-slate-200 dark:border-[#49202C] flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 shadow-sm">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#851B2B] dark:text-[#F5B942] shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-[#FFF4E8] truncate">Up to 4-P Co-op</span>
                </div>
                <div className="p-2.5 sm:p-3 rounded-xl bg-white/95 dark:bg-[#171014]/90 border border-slate-200 dark:border-[#49202C] flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 shadow-sm">
                  <Headphones className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-[#FFF4E8] truncate">3D Spatial Audio</span>
                </div>
                <div className="p-2.5 sm:p-3 rounded-xl bg-white/95 dark:bg-[#171014]/90 border border-slate-200 dark:border-[#49202C] flex items-center justify-center lg:justify-start gap-1.5 sm:gap-2 shadow-sm">
                  <CircleDot className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-purple-600 dark:text-[#D7FF00] shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-[#FFF4E8] truncate">Pro 8-Ball Billiards</span>
                </div>
              </div>
            </div>

            {/* Right Column (Desktop): Sharp, Unobstructed Official NOAH GAMING Poster */}
            <div className="hidden lg:flex lg:col-span-5 justify-center">
              <div className="relative w-full max-w-[340px] sm:max-w-[380px] lg:max-w-none aspect-[3/4] rounded-2xl sm:rounded-3xl overflow-hidden border-2 border-[#851B2B]/30 dark:border-[#851B2B]/60 shadow-2xl shadow-[#851B2B]/20 bg-[#7A121C]">
                <img
                  src={heroPoster}
                  alt="NOAH GAMING — Play Chill Connect Esports & PS5 Lounge Poster"
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  className="w-full h-full object-cover object-center"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 2. PRICING SECTION (CONSOLIDATED PRICING CARDS - THEME ADAPTIVE)          */}
      {/* ========================================================================= */}
      <section id="pricing" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold font-heading text-[#851B2B] dark:text-[#D7FF00] uppercase tracking-widest">
            <Coins className="w-4 h-4" /> Transparent Lounge Rates
          </div>
          <h2 className="text-2xl sm:text-4xl font-black font-heading uppercase text-slate-900 dark:text-white tracking-wider">
            CONSOLE & TABLE{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#851B2B] to-[#F5B942] dark:from-[#D7FF00] dark:to-[#F5B942]">
              PRICING
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-[#C7A5A8]">
            Direct pricing configured from central lounge management. Pay at the counter upon arrival.
          </p>
        </div>

        {/* 3 Authoritative Pricing Cards: PS5 Non-Exclusive, PS5 Exclusive, Pool Table */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Card 1: PS5 NON-EXCLUSIVE */}
          <div className="relative p-6 sm:p-7 rounded-3xl bg-white dark:bg-[#260D17] border border-slate-200 dark:border-[#49202C] hover:border-[#851B2B] shadow-lg dark:shadow-xl flex flex-col justify-between transition-all hover:scale-[1.02] group">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="px-3 py-1 rounded-lg text-xs font-black font-heading uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30">
                  NON-EXCLUSIVE
                </span>
                <Gamepad2 className="w-6 h-6 text-[#851B2B] dark:text-[#851B2B] group-hover:text-[#851B2B] dark:group-hover:text-[#D7FF00] transition-colors" />
              </div>

              <div>
                <h3 className="text-xl font-black font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                  PS5 Standard Gaming
                </h3>
                <p className="text-xs text-slate-600 dark:text-[#C7A5A8] mt-1 leading-relaxed">
                  Ideal for casual sessions, tournament rivalries, and co-op matches. Title selected upon arrival.
                </p>
              </div>

              <div className="py-3 border-y border-slate-200 dark:border-[#49202C]">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl sm:text-4xl font-black font-heading text-slate-900 dark:text-[#FFF4E8]">
                    ₹{ps5RateRupees}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-[#C7A5A8] font-mono">/ player / hour</span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-[#8F7275] block mt-1">Configured Central PS5 Rate</span>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-[#C7A5A8]">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Sony PS5 Console with DualSense Wireless</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Full Standard Library (FC 25, Tekken 8, GT7)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>1 to 4 Players Couch Multiplayer Support</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Shared or Private Seat Reservations</span>
                </li>
              </ul>
            </div>

            <button
              onClick={() => onOpenBooking && onOpenBooking(ps5Station1)}
              className="mt-6 w-full py-3.5 rounded-xl bg-[#851B2B] hover:bg-[#A51F35] text-white font-black font-heading text-xs uppercase tracking-wider transition-all shadow-md shadow-[#851B2B]/20 flex items-center justify-center gap-2"
            >
              <span>BOOK NON-EXCLUSIVE</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Card 2: PS5 EXCLUSIVE (Properly Styled in Both Light and Dark Themes) */}
          <div className="relative p-6 sm:p-7 rounded-3xl bg-gradient-to-b from-amber-50/70 via-white to-rose-50/30 dark:from-[#30121E] dark:to-[#260D17] border-2 border-[#851B2B] shadow-xl shadow-[#851B2B]/10 dark:shadow-2xl flex flex-col justify-between transition-all hover:scale-[1.02] group">
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-[#851B2B] text-white dark:bg-[#D7FF00] dark:text-[#171014] text-[10px] font-black font-heading tracking-widest uppercase shadow-md">
              PREMIUM EXPERIENCE
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="px-3 py-1 rounded-lg text-xs font-black font-heading uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-500/20 dark:text-[#F5B942] dark:border-amber-500/40">
                  EXCLUSIVE
                </span>
                <Flame className="w-6 h-6 text-[#851B2B] dark:text-[#F5B942]" />
              </div>

              <div>
                <h3 className="text-xl font-black font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                  PS5 Exclusive Titles
                </h3>
                <p className="text-xs text-slate-600 dark:text-[#C7A5A8] mt-1 leading-relaxed">
                  Dedicated console allocation and high-performance calibration for flagship releases (such as GTA 6).
                </p>
              </div>

              <div className="py-3 border-y border-slate-200 dark:border-[#49202C]">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl sm:text-4xl font-black font-heading text-slate-900 dark:text-[#FFF4E8]">
                    ₹{exclusiveRateRupees}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-[#C7A5A8] font-mono">/ player / hour</span>
                </div>
                <span className="text-[11px] text-[#851B2B] dark:text-[#8F7275] font-semibold block mt-1">Dedicated Station Reservation</span>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-[#C7A5A8]">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span>Dedicated Physical PS5 Console Hardware Lock</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span>Optimized for Day-One & Exclusive Titles</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span>Priority Station Allocation & Low-Latency Displays</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span>Counter Payment Upon Lounge Arrival</span>
                </li>
              </ul>
            </div>

            <button
              onClick={() => onOpenBooking && onOpenBooking(ps5Station1)}
              className="mt-6 w-full py-3.5 rounded-xl bg-gradient-to-r from-[#851B2B] to-[#A51F35] text-white hover:from-[#6E1623] hover:to-[#851B2B] dark:from-[#D7FF00] dark:to-[#F5B942] dark:text-[#171014] font-black font-heading text-xs uppercase tracking-wider transition-all shadow-lg shadow-[#851B2B]/20 dark:shadow-[#D7FF00]/20 flex items-center justify-center gap-2"
            >
              <span>BOOK EXCLUSIVE</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Card 3: 8-BALL POOL TABLE */}
          <div className="relative p-6 sm:p-7 rounded-3xl bg-white dark:bg-[#260D17] border border-slate-200 dark:border-[#49202C] hover:border-[#851B2B] shadow-lg dark:shadow-xl flex flex-col justify-between transition-all hover:scale-[1.02] group">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="px-3 py-1 rounded-lg text-xs font-black font-heading uppercase tracking-wider bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-500/15 dark:text-purple-400 dark:border-purple-500/30">
                  BILLIARDS ARENA
                </span>
                <CircleDot className="w-6 h-6 text-purple-600 dark:text-purple-400" />
              </div>

              <div>
                <h3 className="text-xl font-black font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                  8-Ball Pool Table
                </h3>
                <p className="text-xs text-slate-600 dark:text-[#C7A5A8] mt-1 leading-relaxed">
                  Championship grade slate table, precision cue sticks, and dedicated lounge seating for friend matches.
                </p>
              </div>

              <div className="py-3 border-y border-slate-200 dark:border-[#49202C]">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl sm:text-4xl font-black font-heading text-slate-900 dark:text-[#FFF4E8]">
                    ₹{poolRateRupees}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-[#C7A5A8] font-mono">/ hour</span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-[#8F7275] block mt-1">Configured Table Rate</span>
              </div>

              <ul className="space-y-2.5 text-xs text-slate-600 dark:text-[#C7A5A8]">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Regulation 8-Ball Slate Tournament Table</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Standard Cue Sticks & Triangle Chalk Included</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Up to 4 Players Match Gameplay</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600 dark:text-[#45C987] shrink-0" />
                  <span>Instant Booking & Walk-in Slot Confirmation</span>
                </li>
              </ul>
            </div>

            <button
              onClick={() => onOpenBooking && onOpenBooking(poolDevice)}
              className="mt-6 w-full py-3.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 shadow-sm dark:bg-[#260D17] dark:hover:bg-[#381322] dark:border-[#851B2B] dark:text-white font-black font-heading text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2"
            >
              <span>BOOK POOL TABLE</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. MEMBERSHIP SECTION (PRESERVED PLANS & PRICING)                         */}
      {/* ========================================================================= */}
      <section id="passes" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <CustomerMembershipSection
          plans={plans}
          onSelectPlan={(plan) => {
            if (onOpenMembershipPlans) {
              onOpenMembershipPlans(plan);
            }
          }}
        />
      </section>

      {/* ========================================================================= */}
      {/* 4. LOCATION & VENUE DETAILS (CONFIGURED BAJAGOLI VENUE)                   */}
      {/* ========================================================================= */}
      <section id="location" ref={locationRef} className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-[#260D17] border border-slate-200 dark:border-[#49202C] shadow-xl dark:shadow-2xl">
          {/* Separate Address Section Background Image (Smooth transition on mobile viewport entry; standard static backdrop on desktop) */}
          <div
            className={`absolute inset-0 pointer-events-none transition-opacity duration-500 ease-out ${
              isLocationInView ? 'opacity-100' : 'opacity-40 lg:opacity-100'
            }`}
            aria-hidden="true"
          >
            <img
              src="https://images.unsplash.com/photo-1511882150382-421056c89033?q=80&w=2070&auto=format&fit=crop"
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover object-center opacity-25 dark:opacity-35 lg:opacity-10 lg:dark:opacity-20"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-white/75 via-white/70 to-white/85 dark:from-[#260D17]/75 dark:via-[#260D17]/65 dark:to-[#260D17]/85 lg:from-white/85 lg:to-white/90 lg:dark:from-[#260D17]/80 lg:dark:to-[#260D17]/90" />
          </div>

          <div className="relative z-10 p-6 sm:p-10 grid grid-cols-1 md:grid-cols-3 gap-8">
            {/* Address */}
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-[#851B2B] dark:bg-[#851B2B]/20 dark:border-[#851B2B]/40 dark:text-[#D7FF00] flex items-center justify-center">
                <MapPin className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                Lounge Location
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-[#C7A5A8] leading-relaxed">
                NOAH GAMING &amp; Esports Lounge<br />
                {BUSINESS_INFO.building}<br />
                Bajagoli, Karkala Taluk<br />
                Udupi District, Karnataka – 574122
              </p>
              <a
                href={BUSINESS_INFO.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#851B2B] dark:text-[#D7FF00] hover:underline pt-1"
              >
                <span>Get Directions on Google Maps</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Operating Timings */}
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 dark:bg-[#851B2B]/20 dark:border-[#851B2B]/40 dark:text-[#F5B942] flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                Operating Timings
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-[#C7A5A8] leading-relaxed">
                Open Daily: 10:00 AM – 11:00 PM IST<br />
                Monday through Sunday<br />
                <span className="text-emerald-600 dark:text-[#45C987] font-semibold">Live Stations & Walk-in Ready</span>
              </p>
            </div>

            {/* Front Desk & Contact */}
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 dark:bg-[#851B2B]/20 dark:border-[#851B2B]/40 dark:text-[#45C987] flex items-center justify-center">
                <Phone className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold font-heading text-slate-900 dark:text-white uppercase tracking-wider">
                Front Desk Inquiries
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-[#C7A5A8] leading-relaxed">
                Counter Phone & WhatsApp Support<br />
                Tournament & Group Bookings
              </p>
              <div className="flex flex-col gap-1.5 pt-0.5">
                {BUSINESS_INFO.phones.map((phone) => (
                  <a
                    key={phone.href}
                    href={phone.href}
                    className="inline-flex items-center gap-2 font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white hover:text-[#851B2B] dark:hover:text-[#D7FF00] transition-colors w-fit"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-[#45C987] shrink-0" />
                    <span>{phone.display}</span>
                  </a>
                ))}
              </div>
              <a
                href={`mailto:${BUSINESS_INFO.email}`}
                className="text-xs text-slate-500 dark:text-[#8F7275] hover:text-slate-900 dark:hover:text-white transition-colors block w-fit"
              >
                {BUSINESS_INFO.email}
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
