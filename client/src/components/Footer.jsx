import React from 'react';
import { Sparkles, MapPin, Phone, Mail, Clock } from 'lucide-react';
import { navigate } from '../utils/navigation.js';
import { BUSINESS_INFO } from '../config/businessInfo.js';

export const Footer = () => {
  return (
    <footer className="relative z-10 mt-20 border-t border-slate-200 dark:border-[#49202C] bg-white dark:bg-[#171014] py-12 text-slate-600 dark:text-[#C7A5A8] text-sm transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8 mb-8">
          {/* Brand info */}
          <div className="md:col-span-2 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-white dark:bg-[#171014] flex items-center justify-center shadow-md shadow-[#851B2B]/20 border border-[#851B2B]/40 p-0.5 shrink-0 overflow-hidden">
                <img src="/icons/Noah_gaming_logo.svg" alt="NOAH GAMING" className="w-full h-full object-cover rounded-full" />
              </div>
              <div className="flex items-baseline">
                <span className="text-lg font-black text-slate-900 dark:text-[#FFF4E8] font-heading tracking-wider">
                  NOAH
                </span>
                <span className="text-lg font-black text-[#851B2B] dark:text-[#D7FF00] font-heading tracking-wider ml-1.5">
                  GAMING
                </span>
              </div>
            </div>
            <p className="text-[11px] font-bold tracking-widest text-[#851B2B] dark:text-[#F5B942] uppercase">
              PLAY • CHILL • CONNECT
            </p>
            <p className="text-xs text-slate-600 dark:text-[#C7A5A8] max-w-md leading-relaxed">
              Bajagoli's premier console and tournament gaming destination. Featuring multi-station PlayStation 5 setups, tournament 8-ball pool, and exclusive private gaming suites.
            </p>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-[#C7A5A8] pt-2">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#851B2B] dark:text-[#D7FF00]" /> Open Daily (IST Schedule)
              </span>
              <a
                href={BUSINESS_INFO.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 hover:text-[#851B2B] dark:hover:text-[#D7FF00] transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-[#851B2B] dark:text-[#F5B942] shrink-0" /> {BUSINESS_INFO.locationShort}
              </a>
            </div>
          </div>

          {/* Customer Navigation Links */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-900 dark:text-[#FFF4E8] font-heading mb-3">
              Explore & Reserve
            </h4>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href="/overview"
                  onClick={(e) => { e.preventDefault(); navigate('/overview'); }}
                  className="hover:text-slate-900 dark:hover:text-[#FFF4E8] transition-colors"
                >
                  PlayStation 5 Consoles
                </a>
              </li>
              <li>
                <a
                  href="/overview"
                  onClick={(e) => { e.preventDefault(); navigate('/overview'); }}
                  className="hover:text-slate-900 dark:hover:text-[#FFF4E8] transition-colors"
                >
                  Tournament 8-Ball Pool
                </a>
              </li>
              <li>
                <a
                  href="/pricing"
                  onClick={(e) => { e.preventDefault(); navigate('/pricing'); }}
                  className="hover:text-slate-900 dark:hover:text-[#FFF4E8] transition-colors"
                >
                  Hourly Pricing & House Rules
                </a>
              </li>
              <li>
                <a
                  href="/passes"
                  onClick={(e) => { e.preventDefault(); navigate('/passes'); }}
                  className="hover:text-slate-900 dark:hover:text-[#FFF4E8] transition-colors"
                >
                  NOAH Club Passes
                </a>
              </li>
              <li>
                <a
                  href="/book"
                  onClick={(e) => { e.preventDefault(); navigate('/book'); }}
                  className="text-[#851B2B] dark:text-[#D7FF00] hover:underline font-bold transition-colors"
                >
                  Book a Station Online →
                </a>
              </li>
            </ul>
          </div>

          {/* Lounge Support & Legal */}
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-900 dark:text-[#FFF4E8] font-heading mb-3">
              Support & Contact
            </h4>
            <ul className="space-y-2 text-xs">
              {BUSINESS_INFO.phones.map((phone) => (
                <li key={phone.href}>
                  <a
                    href={phone.href}
                    className="inline-flex items-center gap-1.5 font-mono text-slate-700 dark:text-[#FFF4E8] hover:text-[#851B2B] dark:hover:text-[#D7FF00] transition-colors"
                  >
                    <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-[#45C987] shrink-0" />
                    <span>{phone.display}</span>
                  </a>
                </li>
              ))}
              <li>
                <a
                  href={`mailto:${BUSINESS_INFO.email}`}
                  className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-[#FFF4E8] transition-colors"
                >
                  <Mail className="w-3.5 h-3.5 text-[#851B2B] dark:text-[#D7FF00] shrink-0" />
                  <span>{BUSINESS_INFO.email}</span>
                </a>
              </li>
              <li>
                <span className="text-slate-500 hover:text-slate-900 dark:text-[#C7A5A8]/80 dark:hover:text-[#FFF4E8] transition-colors cursor-pointer">
                  Fair Play & Session Rules
                </span>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('open-privacy-policy'))}
                  className="text-slate-500 hover:text-slate-900 dark:text-[#C7A5A8]/80 dark:hover:text-[#FFF4E8] transition-colors cursor-pointer text-left"
                >
                  Privacy Policy &amp; Terms
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-8 border-t border-slate-200 dark:border-[#49202C] flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 dark:text-[#C7A5A8] gap-4">
          <p>© 2026 NOAH GAMING. All rights reserved. &bull; PLAY • CHILL • CONNECT</p>
          <p className="flex items-center gap-1 text-slate-500 dark:text-[#C7A5A8]">
            <Sparkles className="w-3 h-3 text-[#851B2B] dark:text-[#D7FF00]" /> Indian Standard Time (IST) Operational Hours
          </p>
        </div>
      </div>
    </footer>
  );
};
