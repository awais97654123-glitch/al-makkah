import React, { useState } from 'react';
import {
  BatteryCharging,
  ShieldCheck,
  MailCheck,
  RefreshCw,
  LogOut,
  ArrowRight,
  ArrowLeft,
  KeyRound,
  CheckCircle2,
  Lock,
  Store,
  Mail,
  User,
  Eye,
  EyeOff,
  Phone,
  MapPin,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import loginShowcaseImg from '../assets/images/al_makka_login_showcase_1795177424845.jpg';

function parseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (code === 'auth/operation-not-allowed') {
    return 'Email & Password sign-in is not yet enabled in Firebase Console. Please sign in with Google below right now, or enable Email/Password under Firebase Console > Authentication > Sign-in method.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Please switch to Sign In.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in window was closed before completing. Please try again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup was blocked by your browser — switching to full-page Google Sign-In or allow popups and retry.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Authentication > Settings > Authorized domains.';
  }
  return msg || 'Authentication failed. Please try again.';
}

function EditorialBrandPanel() {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <aside className="relative hidden lg:flex lg:w-[50%] xl:w-[52%] min-h-screen bg-[#0B0F17] text-white overflow-hidden flex-col justify-between p-10 xl:p-14 select-none">
      {/* Studio Product Backdrop with Measured Contrast Scrim */}
      {!imgFailed ? (
        <img
          src={loginShowcaseImg}
          alt="Al Makka Battery studio showcase"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center opacity-90"
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,#1E293B_0%,#0B0F17_72%)]"
        />
      )}

      {/* Measured Top & Bottom Editorial Scrim so Centerpiece Stays Crisp and Copy Remains AAA Legible */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-b from-[#0B0F17]/85 via-[#0B0F17]/15 to-[#0B0F17]/95"
      />

      {/* Top Architectural Brand Lockup */}
      <div className="relative z-10 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white/10 border border-white/15 backdrop-blur-sm text-white flex items-center justify-center shrink-0">
            <BatteryCharging className="w-4.5 h-4.5" />
          </div>
          <span className="text-base font-bold tracking-tight text-white font-display">
            Al Makka Battery
          </span>
        </div>
        <span className="text-xs font-medium text-slate-300/80 tracking-wide">
          Shop POS Suite
        </span>
      </div>

      {/* Bottom Editorial Statement & Quiet Capability Strip */}
      <div className="relative z-10 max-w-lg">
        <h1
          className="text-3xl xl:text-[36px] font-bold tracking-tight text-white leading-[1.14] font-display"
          style={{ textWrap: 'balance' }}
        >
          Precision Billing &amp; Inventory for Modern Battery Dealers.
        </h1>
        <p className="mt-3.5 text-sm text-slate-300/90 leading-relaxed max-w-md">
          Continuous thermal QR receipts, live charging queue tracking, stock valuation, and
          real-time private cloud backup — unified in one calm workspace.
        </p>

        <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-3 gap-6">
          <div>
            <p className="text-[11px] font-mono-num text-slate-400">01</p>
            <p className="text-xs font-semibold text-white mt-1">Thermal QR Bills</p>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              58mm, 80mm &amp; A4 instant print
            </p>
          </div>
          <div>
            <p className="text-[11px] font-mono-num text-slate-400">02</p>
            <p className="text-xs font-semibold text-white mt-1">Charging &amp; Stock</p>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              Live handover &amp; profit ledger
            </p>
          </div>
          <div>
            <p className="text-[11px] font-mono-num text-slate-400">03</p>
            <p className="text-xs font-semibold text-white mt-1">Private Cloud</p>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              Per-owner encrypted records
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}

export function AuthScreen() {
  const {
    user,
    shopProfile,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    resendVerification,
    refreshUserVerification,
    sendPasswordReset,
    createShopProfile,
    logout,
  } = useShop();

  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [shopName, setShopName] = useState('Al Makka Battery');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const inputBaseClass =
    'w-full h-11 text-sm text-slate-900 bg-white border border-slate-200 hover:border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors';

  // State A: Signed in via Email/Password, awaiting email verification
  if (user && !user.emailVerified) {
    return (
      <div className="min-h-screen bg-white flex flex-col lg:flex-row">
        <EditorialBrandPanel />

        <div className="flex-1 flex flex-col justify-center items-center px-6 py-12 sm:px-10 bg-white">
          <div className="w-full max-w-[400px]">
            <div className="w-11 h-11 rounded-xl bg-slate-950 text-white flex items-center justify-center mb-6">
              <MailCheck className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-bold text-slate-950 tracking-tight font-display">
              Verify your email
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              We sent a verification link to{' '}
              <span className="font-semibold text-slate-950">{user.email}</span>. Confirm your
              inbox to unlock your private shop workspace.
            </p>

            {error && (
              <div className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {error}
              </div>
            )}
            {infoMessage && (
              <div className="mt-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 leading-relaxed">
                {infoMessage}
              </div>
            )}

            <div className="mt-7 space-y-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setError(null);
                  try {
                    const verified = await refreshUserVerification();
                    if (!verified) {
                      setError(
                        'Email is still not verified. Please click the link in your inbox, then click Continue again.'
                      );
                    }
                  } catch (e) {
                    setError(parseAuthError(e));
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
                I Verified My Email — Continue
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setError(null);
                  try {
                    await resendVerification();
                    setInfoMessage('Verification email resent successfully.');
                  } catch (e) {
                    setError(parseAuthError(e));
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="w-full h-11 px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                Resend Verification Link
              </button>

              <button
                type="button"
                onClick={() => void logout()}
                className="w-full inline-flex items-center justify-center gap-1.5 pt-2 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out and use another account
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // State B: Authenticated & verified, needs 1-step Shop Profile Setup
  if (user && user.emailVerified && !shopProfile) {
    const defaultUsername =
      username || user.displayName || user.email?.split('@')[0] || 'Owner';

    const handleSetupSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!shopName.trim()) {
        setError('Please enter your shop name.');
        return;
      }
      setSubmitting(true);
      setError(null);
      try {
        await createShopProfile({
          shopName: shopName.trim(),
          username: defaultUsername.trim(),
          phone: phone.trim(),
          address: address.trim(),
        });
      } catch (err) {
        setError(parseAuthError(err));
      } finally {
        setSubmitting(false);
      }
    };

    return (
      <div className="min-h-screen bg-white flex flex-col lg:flex-row">
        <EditorialBrandPanel />

        <div className="flex-1 flex flex-col justify-center items-center px-6 py-12 sm:px-10 bg-white">
          <div className="w-full max-w-[440px]">
            <div className="flex items-center justify-between gap-4 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-950 text-white flex items-center justify-center shrink-0">
                  <Store className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl font-bold text-slate-950 tracking-tight font-display">
                    Set Up Your Shop
                  </h1>
                  <p className="text-xs text-slate-500">{user.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-xs font-semibold text-slate-500 hover:text-slate-950 transition-colors cursor-pointer"
              >
                Sign out
              </button>
            </div>

            <p className="text-sm text-slate-600 mb-6 leading-relaxed">
              Confirm your shop identity for thermal receipts, QR bills, and private cloud records.
            </p>

            {error && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {error}
              </div>
            )}

            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Shop Name
                </label>
                <div className="relative">
                  <Store className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="Al Makka Battery"
                    className={`${inputBaseClass} pl-10 pr-3.5`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Owner Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={60}
                      value={username || defaultUsername}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. Malik Shop"
                      className={`${inputBaseClass} pl-10 pr-3.5`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Contact Phone
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      maxLength={30}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0300-1234567"
                      className={`${inputBaseClass} pl-10 pr-3.5 font-mono-num`}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Shop Address (Printed on Receipts)
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={250}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Main Market, Battery Plaza"
                    className={`${inputBaseClass} pl-10 pr-3.5`}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 mt-2 inline-flex items-center justify-center gap-2 px-5 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Creating Shop Workspace...' : 'Open Shop Workspace'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // State C: Logged out — Classy Split-Screen Sign In / Create Account
  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(parseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setInfoMessage(null);
    try {
      if (mode === 'login') {
        await loginWithEmail(email, password);
      } else {
        if (!shopName.trim() || !username.trim()) {
          setError('Please enter both your shop name and owner name.');
          setSubmitting(false);
          return;
        }
        await registerWithEmail(email, password, {
          shopName: shopName.trim(),
          username: username.trim(),
          phone: phone.trim(),
          address: address.trim(),
        });
      }
    } catch (err) {
      setError(parseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Please enter your account email address.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setInfoMessage(null);
    try {
      await sendPasswordReset(email);
      setResetSentTo(email.trim());
      setInfoMessage(`Password reset link sent to ${email.trim()}. Check your inbox and spam folder.`);
    } catch (err) {
      setError(parseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col lg:flex-row">
      {/* Left Bespoke Editorial Studio Showcase */}
      <EditorialBrandPanel />

      {/* Right Crisp Executive Sign-In Surface */}
      <main className="flex-1 flex flex-col justify-between px-6 py-8 sm:px-10 lg:px-14 bg-white">
        {/* Mobile Brand Header (Shown only below lg) */}
        <div className="flex lg:hidden items-center justify-between pb-6 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-950 text-white flex items-center justify-center shrink-0">
              <BatteryCharging className="w-4 h-4" />
            </div>
            <span className="text-base font-extrabold tracking-tight text-slate-950 font-display">
              Al Makka Battery
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500">POS Suite</span>
        </div>

        {/* Centered Form Measure */}
        <div className="flex-1 flex items-center justify-center py-8 lg:py-0">
          {mode === 'reset' ? (
            <div className="w-full max-w-[390px]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setInfoMessage(null);
                  setResetSentTo(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-950 transition-colors mb-6 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>

              <div className="w-11 h-11 rounded-xl bg-slate-950 text-white flex items-center justify-center mb-5">
                <KeyRound className="w-5 h-5" />
              </div>

              <h2 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-950 font-display">
                Reset your password
              </h2>
              <p className="text-sm text-slate-500 mt-1.5 leading-relaxed">
                Enter your registered shop email address and we will email you a secure password
                reset link.
              </p>

              {error && (
                <div className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                  {error}
                </div>
              )}

              {resetSentTo ? (
                <div className="mt-6 space-y-4">
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div className="text-xs text-emerald-900 leading-relaxed">
                      <p className="font-bold">Reset link sent</p>
                      <p className="mt-1">
                        We sent a password reset link to{' '}
                        <span className="font-semibold">{resetSentTo}</span>. Open your inbox (or
                        Spam folder), click the link to set a new password, then sign in below.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setInfoMessage(null);
                      setResetSentTo(null);
                    }}
                    className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>Return to Sign In</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      setSubmitting(true);
                      setError(null);
                      try {
                        await sendPasswordReset(resetSentTo);
                        setInfoMessage(`Reset email resent to ${resetSentTo}.`);
                      } catch (err) {
                        setError(parseAuthError(err));
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="w-full h-10 px-4 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Sending...' : 'Resend Reset Email'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handlePasswordResetSubmit} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="reset-email"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="reset-email"
                        type="email"
                        required
                        autoComplete="email"
                        maxLength={120}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@almakkabattery.com"
                        className={`${inputBaseClass} pl-10 pr-3.5`}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <span>{submitting ? 'Sending Reset Link...' : 'Send Reset Link'}</span>
                    {!submitting && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              )}
            </div>
          ) : (
          <div className="w-full max-w-[390px]">
            {/* Heading */}
            <div>
              <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-950 font-display">
                {mode === 'login' ? 'Welcome back' : 'Create shop account'}
              </h2>
              <p className="text-sm text-slate-500 mt-1.5">
                {mode === 'login'
                  ? 'Sign in to open your Al Makka Battery POS workspace.'
                  : 'Register your private shop ledger and receipt system.'}
              </p>
            </div>

            {/* Clean Segmented Mode Switch */}
            <div className="mt-7 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`py-2 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`py-2 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Alerts */}
            {error && (
              <div className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {error}
              </div>
            )}

            {infoMessage && (
              <div className="mt-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 leading-relaxed">
                {infoMessage}
              </div>
            )}

            {/* Email & Password Form */}
            <form onSubmit={handleEmailSubmit} className="mt-6 space-y-4">
              {mode === 'signup' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="auth-shop-name"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Shop Name
                    </label>
                    <div className="relative">
                      <Store className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-shop-name"
                        type="text"
                        required
                        maxLength={100}
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Al Makka Battery"
                        className={`${inputBaseClass} pl-9 pr-3`}
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="auth-owner-name"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Owner Name
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-owner-name"
                        type="text"
                        required
                        maxLength={60}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Your name"
                        className={`${inputBaseClass} pl-9 pr-3`}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@almakkabattery.com"
                    className={`${inputBaseClass} pl-10 pr-3.5`}
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setError(null);
                        setInfoMessage(null);
                        setResetSentTo(null);
                      }}
                      className="text-xs font-semibold text-blue-700 hover:text-blue-900 transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className={`${inputBaseClass} pl-10 pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 mt-1 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-slate-950 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                <span>
                  {submitting
                    ? 'Please wait...'
                    : mode === 'login'
                    ? 'Sign In to Workspace'
                    : 'Create Private Shop Account'}
                </span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {/* Hairline Divider */}
            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="px-3 bg-white text-slate-400 font-medium">or</span>
              </div>
            </div>

            {/* Google Sign-In Button */}
            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleSignIn}
              className="w-full h-11 flex items-center justify-center gap-3 px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50/80 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
          </div>
          )}
        </div>

        {/* Quiet Bottom Security Footer */}
        <div className="pt-6 border-t border-slate-100 flex items-center justify-center lg:justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Private per-owner cloud security</span>
          </div>
          <span className="hidden sm:inline">Al Makka Battery</span>
        </div>
      </main>
    </div>
  );
}
