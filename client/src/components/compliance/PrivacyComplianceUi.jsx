import React, { useState, useEffect } from 'react';
import { Shield, Lock, Mail, X, CheckCircle2, AlertTriangle, Cookie, Loader2 } from 'lucide-react';
import { complianceApi } from '../../api/compliance.js';
import { showToast } from '../../utils/toast.js';

const CONSENT_STORAGE_KEY = 'noah_privacy_consent_v1';

export function getSavedPrivacyConsent() {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const PrivacyConsentBanner = ({ onOpenPolicy }) => {
  const [visible, setVisible] = useState(false);
  const [showCustomize, setShowCustomize] = useState(false);
  const [analyticsConsent, setAnalyticsConsent] = useState(false);
  const [sessionReplayConsent, setSessionReplayConsent] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const saved = getSavedPrivacyConsent();
    if (!saved) {
      setVisible(true);
    }
  }, []);

  const saveConsent = async (analytics, replay, action) => {
    setSaving(true);
    const payload = {
      essential: true,
      analyticsConsent: Boolean(analytics),
      sessionReplayConsent: Boolean(replay),
      action,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(payload));
      await complianceApi.recordPrivacyConsent({
        analyticsConsent: Boolean(analytics),
        sessionReplayConsent: Boolean(replay),
        action,
      }).catch(() => {});
      setVisible(false);
      showToast.success('Privacy preferences saved.');
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-4 right-4 md:left-auto md:right-6 md:max-w-md z-50 p-4 rounded-2xl bg-[#1F1018]/95 backdrop-blur-md border border-[#851B2B]/60 shadow-2xl text-[#FFF4E8] space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Cookie className="w-4 h-4 text-[#F5B942] shrink-0" />
          <h4 className="text-xs font-bold uppercase tracking-wider font-heading">
            Privacy &amp; Cookie Preferences
          </h4>
        </div>
        <button
          type="button"
          onClick={() => saveConsent(false, false, 'DECLINED')}
          className="text-[#C7A5A8] hover:text-white"
          aria-label="Decline optional tracking"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <p className="text-[11px] text-[#C7A5A8] leading-relaxed">
        We use essential cookies and storage strictly for login security, bookings, and trusted-device authentication. No third-party session replay or behavioral tracking SDK is active by default.
      </p>

      {showCustomize && (
        <div className="space-y-2 p-2.5 rounded-xl bg-[#171014] border border-[#49202C] text-[11px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">Essential Security &amp; Bookings</span>
            <span className="text-[10px] font-mono text-emerald-400">Always Active</span>
          </div>
          <label className="flex items-center justify-between cursor-pointer pt-1 border-t border-[#49202C]/60">
            <span className="text-[#C7A5A8]">Optional Analytics (Currently Inactive)</span>
            <input
              type="checkbox"
              checked={analyticsConsent}
              onChange={(e) => setAnalyticsConsent(e.target.checked)}
              className="accent-[#851B2B]"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-[#C7A5A8]">Optional Session Replay (Disabled)</span>
            <input
              type="checkbox"
              checked={sessionReplayConsent}
              onChange={(e) => setSessionReplayConsent(e.target.checked)}
              className="accent-[#851B2B]"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          disabled={saving}
          onClick={() => saveConsent(false, false, 'DECLINED')}
          className="flex-1 py-2 px-3 rounded-xl bg-[#171014] hover:bg-[#260D17] border border-[#49202C] text-[11px] font-semibold text-[#FFF4E8]"
        >
          Essential Only
        </button>
        {showCustomize ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => saveConsent(analyticsConsent, sessionReplayConsent, analyticsConsent || sessionReplayConsent ? 'GRANTED' : 'DECLINED')}
            className="flex-1 py-2 px-3 rounded-xl bg-[#851B2B] hover:bg-[#6E1623] text-[11px] font-bold text-white"
          >
            Save Choices
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowCustomize(true)}
            className="py-2 px-3 rounded-xl bg-[#260D17] hover:bg-[#30121E] border border-[#49202C] text-[11px] font-semibold text-[#C7A5A8]"
          >
            Customize
          </button>
        )}
        <button
          type="button"
          onClick={onOpenPolicy}
          className="text-[11px] text-[#D7FF00] hover:underline px-1"
        >
          Privacy Policy
        </button>
      </div>
    </div>
  );
};

export const PrivacyPolicyModal = ({ isOpen, onClose }) => {
  const saved = getSavedPrivacyConsent();
  const [analyticsConsent, setAnalyticsConsent] = useState(Boolean(saved?.analyticsConsent));
  const [sessionReplayConsent, setSessionReplayConsent] = useState(Boolean(saved?.sessionReplayConsent));
  const [saving, setSaving] = useState(false);

  if (!isOpen) return null;

  const handleUpdatePreferences = async (analytics, replay, action) => {
    setSaving(true);
    setAnalyticsConsent(analytics);
    setSessionReplayConsent(replay);
    try {
      localStorage.setItem(
        CONSENT_STORAGE_KEY,
        JSON.stringify({
          essential: true,
          analyticsConsent: analytics,
          sessionReplayConsent: replay,
          action,
          updatedAt: new Date().toISOString(),
        })
      );
      await complianceApi.recordPrivacyConsent({
        analyticsConsent: analytics,
        sessionReplayConsent: replay,
        action,
      }).catch(() => {});
      showToast.success('Consent preferences updated.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto bg-[#260D17] border border-[#49202C] rounded-2xl shadow-2xl p-6 text-[#FFF4E8] space-y-5">
        <div className="flex items-center justify-between border-b border-[#49202C] pb-3">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-[#F5B942]" />
            <h2 className="text-lg font-bold font-heading">Privacy Policy, Terms &amp; Consent Controls</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-[#30121E] text-[#C7A5A8]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-xs text-[#E5CFD2] leading-relaxed">
          <section className="space-y-1">
            <h3 className="text-sm font-bold text-white">1. Personal Data Collected at Registration</h3>
            <p>
              When you create a NOAH GAMING account, we collect your full name, email address, 10-digit mobile number, password (hashed with bcrypt), and Date of Birth. Your Date of Birth is stored securely and used exclusively for age verification and legal compliance; it is never shown on public profiles or booking receipts.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-sm font-bold text-white">2. Under-18 Users &amp; Parental Consent (India DPDP)</h3>
            <p>
              Users under 18 cannot activate an account with a simple checkbox or regular OTP. Registration collects minimal parent/legal guardian details (name, email, relationship) and keeps the minor&apos;s account strictly pending and inactive until verifiable guardian consent is completed. Parents/guardians may review or withdraw consent at any time using the link sent to their email.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-sm font-bold text-white">3. Fonts, Analytics &amp; Session Replay</h3>
            <p>
              All website fonts are self-hosted locally by NOAH GAMING with zero external Google Fonts CDN requests. No third-party behavioral analytics or session replay SDKs (such as Clarity, Hotjar, FullStory, Google Analytics, or Meta Pixel) are currently active. Any optional analytics or replay remains disabled by default unless explicitly enabled by your consent.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-sm font-bold text-white">4. Marketing Emails &amp; Unsubscribe</h3>
            <p>
              Promotional emails are strictly opt-in. Every promotional email includes a one-click Unsubscribe link and <code>List-Unsubscribe</code> header. Unsubscribing immediately stops marketing emails while preserving essential transactional emails (OTPs, booking confirmations, payment receipts, and security notices).
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="text-sm font-bold text-white">5. Contact Us</h3>
            <p>
              For data access, correction, consent withdrawal, or deletion requests, contact NOAH GAMING at{' '}
              <a href="mailto:noahgamingbajagoli@gmail.com" className="text-[#D7FF00] underline">
                noahgamingbajagoli@gmail.com
              </a>.
            </p>
          </section>

          <div className="p-4 rounded-xl bg-[#171014] border border-[#49202C] space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-white">Manage Your Consent Preferences</h4>
            <div className="flex items-center justify-between">
              <span>Optional Analytics</span>
              <input
                type="checkbox"
                checked={analyticsConsent}
                onChange={(e) => setAnalyticsConsent(e.target.checked)}
                className="accent-[#851B2B]"
              />
            </div>
            <div className="flex items-center justify-between">
              <span>Optional Session Replay</span>
              <input
                type="checkbox"
                checked={sessionReplayConsent}
                onChange={(e) => setSessionReplayConsent(e.target.checked)}
                className="accent-[#851B2B]"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleUpdatePreferences(false, false, 'WITHDRAWN')}
                className="px-3 py-1.5 rounded-lg bg-[#260D17] border border-[#49202C] text-xs font-semibold hover:bg-[#30121E]"
              >
                Withdraw All Optional Consent
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleUpdatePreferences(analyticsConsent, sessionReplayConsent, 'UPDATED')}
                className="px-3 py-1.5 rounded-lg bg-[#851B2B] hover:bg-[#6E1623] text-xs font-bold text-white"
              >
                Save Preferences
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ComplianceTokenModal = ({ mode, token, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    if (!mode || !token) return;
    setLoading(true);
    setError('');
    if (mode === 'unsubscribe') {
      complianceApi
        .unsubscribeWithToken(token)
        .then((res) => setResult(res))
        .catch((err) => setError(err.message || 'Invalid or expired unsubscribe link.'))
        .finally(() => setLoading(false));
    } else if (mode === 'parental-consent') {
      complianceApi
        .reviewParentalConsent(token)
        .then((res) => setResult(res))
        .catch((err) => setError(err.message || 'Invalid or expired parental consent link.'))
        .finally(() => setLoading(false));
    }
  }, [mode, token]);

  if (!mode || !token) return null;

  const handleWithdraw = async () => {
    setWithdrawing(true);
    try {
      const res = await complianceApi.withdrawParentalConsent(token);
      setResult((prev) => ({
        ...prev,
        withdrawnMessage: res.message,
        data: { ...(prev?.data || {}), status: 'WITHDRAWN' },
      }));
      showToast.success('Parental consent withdrawn.');
    } catch (err) {
      setError(err.message || 'Failed to withdraw consent.');
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-md bg-[#260D17] border border-[#49202C] rounded-2xl shadow-2xl p-6 text-[#FFF4E8] space-y-4">
        <div className="flex items-center justify-between border-b border-[#49202C] pb-3">
          <h3 className="text-base font-bold font-heading flex items-center gap-2">
            {mode === 'unsubscribe' ? <Mail className="w-5 h-5 text-[#F5B942]" /> : <Lock className="w-5 h-5 text-amber-400" />}
            {mode === 'unsubscribe' ? 'Email Unsubscribe Confirmation' : 'Parental / Guardian Consent Review'}
          </h3>
          <button type="button" onClick={onClose} className="text-[#C7A5A8] hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#C7A5A8]">
            <Loader2 className="w-4 h-4 animate-spin" /> Processing...
          </div>
        ) : error ? (
          <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : mode === 'unsubscribe' ? (
          <div className="space-y-3 text-xs">
            <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-100 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{result?.message}</span>
            </div>
            <p className="text-[#C7A5A8]">
              You can re-subscribe anytime from your NOAH GAMING Profile &amp; Security settings.
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <p className="text-[#E5CFD2]">
              Applicant: <strong className="text-white">{result?.data?.minorName}</strong>
              <br />
              Guardian: <strong className="text-white">{result?.data?.parentName}</strong> ({result?.data?.relationship})
              <br />
              Status: <strong className="text-amber-300">{result?.data?.status}</strong>
            </p>
            {!result?.data?.providerConfigured && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200">
                External DPDP adult identity verification provider is not configured on this server. The minor&apos;s account remains inactive.
              </div>
            )}
            {result?.withdrawnMessage && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200">
                {result.withdrawnMessage}
              </div>
            )}
            {result?.data?.status !== 'WITHDRAWN' && (
              <button
                type="button"
                disabled={withdrawing}
                onClick={handleWithdraw}
                className="w-full py-2.5 rounded-xl bg-rose-900 hover:bg-rose-800 text-white font-bold"
              >
                {withdrawing ? 'Withdrawing...' : 'Withdraw / Reject Consent'}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2 rounded-xl bg-[#171014] border border-[#49202C] text-xs font-semibold hover:bg-[#30121E]"
        >
          Close
        </button>
      </div>
    </div>
  );
};
