import { ArrowRight, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import React, { useState } from 'react';
import { useAuth, useTrainingData } from '../context/AppContext';
import { t } from '../i18n';
import { LanguageToggle } from './LanguageToggle';
import { getInitialAuthMode } from '../utils/authMode';
import { EmailAlreadyRegisteredError, sendPasswordResetEmail } from '../services/auth';
import { useDarkBrowserBar } from '../utils/theme';
import { PASSWORD_RULES_TEXT, isStrongPassword } from '../utils/passwordRules';

const INPUT =
  'w-full bg-transparent border-0 border-b border-white/15 focus:border-v-mint focus:outline-none focus:ring-0 px-0 py-2.5 text-[15px] text-white placeholder-v-faint transition-colors';
const LABEL = 'block text-[11px] font-semibold uppercase tracking-[0.14em] text-v-muted-2';

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block">
    <span className="flex items-baseline justify-between gap-3">
      <span className={LABEL}>{label}</span>
      {hint && <span className="text-[11px] text-v-faint">{hint}</span>}
    </span>
    {children}
  </label>
);

const Logo: React.FC = () => (
  <span className="inline-flex items-center gap-2">
    <img src="/logo-mark.png" alt="" className="h-6 w-auto" aria-hidden="true" />
    <span className="text-lg font-extrabold tracking-tight text-white">Veloberg</span>
  </span>
);
export const LoginView: React.FC<{
  /** The password reset link did not sign the user in (expired, used, or another browser). */
  resetLinkFailed?: boolean;
}> = ({ resetLinkFailed = false }) => {
  useDarkBrowserBar();
  const { isSupabaseMode, login, loginDemo, signInWithEmail, signUpWithEmail, signInWithGoogle } = useAuth();
  const { error, clearError } = useTrainingData();

  // Supabase Auth state (preselect tab from ?mode=signup or ?mode=signin)
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>(
    () => (getInitialAuthMode() === 'signup' ? 'signup' : 'signin')
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(() =>
    resetLinkFailed
      ? t('The link to choose a new password is expired or was opened in another browser. Ask for a new one below, and open it on this device.')
      : null
  );
  // "Forgot password?": only the email, then a link by email.
  const [forgot, setForgot] = useState(resetLinkFailed);

  // Legacy Intervals.icu state (when Supabase env vars are not set)
  const [apiKey, setApiKey] = useState('');
  const [athleteId, setAthleteId] = useState('');
  const [showKey, setShowKey] = useState(false);

  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSupabaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);
    setNotice(null);
    clearError();

    if (!email.trim() || !password) {
      setLocalError(t('Please enter your email and password.'));
      return;
    }
    if (authTab === 'signup' && !isStrongPassword(password)) {
      setLocalError(t(PASSWORD_RULES_TEXT));
      return;
    }

    setLoading(true);
    try {
      if (authTab === 'signin') {
        await signInWithEmail(email, password);
      } else {
        const res = await signUpWithEmail(email, password, fullName);
        if (res.needsEmailConfirmation) {
          setSuccessMessage(
            t('Account created. Check your email to confirm your sign-up before signing in.')
          );
          setAuthTab('signin');
        }
      }
    } catch (err: any) {
      if (err instanceof EmailAlreadyRegisteredError) {
        // The address has an account: same email, sign-in form, password cleared.
        clearError();
        setAuthTab('signin');
        setPassword('');
        setNotice(err.message);
      } else {
        setLocalError(err?.message || t('Authentication failed. Please try again.'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSuccessMessage(null);
    setNotice(null);
    clearError();
    if (!email.trim()) {
      setLocalError(t('Please enter your email.'));
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(email, `${window.location.origin}/?mode=reset-password`);
      setSuccessMessage(
        t('If this email has an account, we sent a link to choose a new password. Check your inbox and spam folder.')
      );
    } catch (err: any) {
      setLocalError(err?.message || t('Could not send the email. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const showForgot = (on: boolean) => {
    setForgot(on);
    setLocalError(null);
    setSuccessMessage(null);
    setNotice(null);
    clearError();
  };

  const handleGoogleLogin = async () => {
    setLocalError(null);
    clearError();
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setLocalError(err?.message || t('Could not sign in with Google.'));
      setLoading(false);
    }
  };

  const handleLegacySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setLocalError(t('Please enter your Intervals.icu API Key.'));
      return;
    }
    setLocalError(null);
    clearError();
    setLoading(true);

    try {
      await login(apiKey.trim(), athleteId.trim() || '0');
    } catch (err: any) {
      setLocalError(err.message || t('Connection failed. Please check your API key.'));
    } finally {
      setLoading(false);
    }
  };

  const switchTab = (tab: 'signin' | 'signup') => {
    setAuthTab(tab);
    setForgot(false);
    setLocalError(null);
    setSuccessMessage(null);
    setNotice(null);
  };

  const shownError = localError || error;
  const spinner = (
    <span className="inline-block animate-spin w-4 h-4 border-2 border-v-page border-t-transparent rounded-full" />
  );
  const primaryButton =
    'group w-full flex items-center justify-between bg-v-mint hover:bg-v-mint-hi2 text-v-on-mint font-bold text-sm py-3.5 px-5 rounded-full transition-colors disabled:opacity-50';

  return (
    <div className="theme-dark theme-auth min-h-screen bg-v-page text-v-fg selection:bg-v-mint/20 lg:grid lg:grid-cols-[1.15fr_1fr]">
      {/* Left: editorial panel with the product (wide screens only) */}
      <section className="hidden lg:flex flex-col h-screen sticky top-0 border-r border-white/10 pl-14 pt-10 overflow-hidden">
        <Logo />
        <div className="max-w-xl pr-14 mt-[clamp(2rem,7vh,5rem)]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-v-mint mb-5">
            {t('Indoor training & analytics')}
          </p>
          <h1 className="text-[clamp(2.25rem,3.8vw,3.25rem)] leading-[1.05] font-extrabold tracking-[-0.02em] text-white">
            {t('Ride indoors with your trainer, then study every ride.')}
          </h1>
          <p className="mt-6 text-lg leading-relaxed text-v-muted max-w-md">
            {t('A web app for the computer and an app for Android and iPhone.')}
          </p>
          <ul className="mt-8 divide-y divide-white/10 border-y border-white/10 text-sm text-v-fg-2 max-w-md">
            {[
              t('Intervals.icu, Strava and Garmin .FIT in one place'),
              t('Structured workouts with automatic ERG control'),
              t('Fitness, recovery and power curve without spreadsheets'),
            ].map((line) => (
              <li key={line} className="py-3 flex items-center gap-3">
                <span className="w-1.5 h-1.5 rounded-full bg-v-mint" />
                {line}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative flex-1 min-h-[120px] mt-10 overflow-hidden">
          <img
            src="./login-preview.jpg"
            alt=""
            width={2160}
            height={1350}
            loading="lazy"
            decoding="async"
            className="absolute left-0 top-0 w-[115%] max-w-none rounded-tl-xl border-l border-t border-white/10"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-v-page to-transparent" />
        </div>
      </section>

      {/* Right: the form, without cards */}
      <section className="min-h-screen flex flex-col px-6 sm:px-10 lg:px-16 pt-[max(2rem,calc(var(--safe-top)+1rem))] pb-[max(2rem,calc(var(--safe-bottom)+1rem))]">
        <div className="flex items-center justify-between">
          <span className="lg:invisible">
            <Logo />
          </span>
          <LanguageToggle />
        </div>

        <div className="flex-1 flex items-center">
          <div className="w-full max-w-sm mx-auto py-10">
            {isSupabaseMode && forgot ? (
              <>
                <h2 className="text-3xl font-extrabold tracking-tight text-white">{t('Forgot your password?')}</h2>
                <p className="mt-2 text-sm text-v-muted">
                  {t('Enter the email of your account: we will send you a link to choose a new password.')}
                </p>
                <form onSubmit={handleForgotSubmit} className="mt-8 space-y-6">
                  <Field label={t('Email')}>
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      placeholder="you@example.com"
                      className={INPUT}
                    />
                  </Field>
                  <Messages error={shownError} success={successMessage} notice={notice} />
                  <button type="submit" disabled={loading} className={primaryButton}>
                    <span>{t('Send the link')}</span>
                    {loading ? spinner : <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
                  </button>
                </form>
                <p className="mt-8 text-sm text-v-muted">
                  <button
                    type="button"
                    onClick={() => showForgot(false)}
                    className="font-semibold text-white underline decoration-v-mint decoration-2 underline-offset-4 hover:text-v-mint"
                  >
                    {t('Back to sign in')}
                  </button>
                </p>
              </>
            ) : isSupabaseMode ? (
              <>
                <h2 className="text-3xl font-extrabold tracking-tight text-white">
                  {authTab === 'signin' ? t('Welcome back') : t('Create your account')}
                </h2>
                <p className="mt-2 text-sm text-v-muted">
                  {authTab === 'signin' ? t('Sign in to continue.') : t('Free. Your data stays in your account.')}
                </p>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  className="mt-8 w-full flex items-center justify-center gap-3 border border-white/15 hover:border-white/40 text-white font-semibold text-sm py-3 rounded-full transition-colors disabled:opacity-50"
                >
                  <svg viewBox="0 0 48 48" className="w-4 h-4" aria-hidden="true">
                    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
                  </svg>
                  {t('Continue with Google')}
                </button>

                <div className="my-7 flex items-center gap-4 text-[11px] uppercase tracking-[0.14em] text-v-faint">
                  <span className="h-px flex-1 bg-white/10" />
                  {t('or with email')}
                  <span className="h-px flex-1 bg-white/10" />
                </div>

                <form onSubmit={handleSupabaseSubmit} className="space-y-6">
                  {authTab === 'signup' && (
                    <Field label={t('Name')}>
                      <input
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className={INPUT}
                      />
                    </Field>
                  )}
                  <Field label={t('Email')}>
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      placeholder="you@example.com"
                      className={INPUT}
                    />
                  </Field>
                  <Field label={t('Password')} hint={authTab === 'signup' ? t('Minimum 10 characters') : undefined}>
                    <span className="relative block">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={authTab === 'signin' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        className={`${INPUT} pr-8`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? t('Hide password') : t('Show password')}
                        className="absolute right-0 top-1/2 -translate-y-1/2 text-v-muted-2 hover:text-white"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </span>
                  </Field>

                  <Messages error={shownError} success={successMessage} notice={notice} />

                  <button type="submit" disabled={loading} className={primaryButton}>
                    <span>{authTab === 'signin' ? t('Sign In') : t('Create Account')}</span>
                    {loading ? spinner : <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
                  </button>
                  {authTab === 'signin' && (
                    <button
                      type="button"
                      onClick={() => showForgot(true)}
                      className="block mx-auto text-sm text-v-muted underline underline-offset-4 hover:text-white"
                    >
                      {t('Forgot your password?')}
                    </button>
                  )}
                </form>

                <p className="mt-8 text-sm text-v-muted">
                  {authTab === 'signin' ? t('No account?') : t('Already have an account?')}{' '}
                  <button
                    type="button"
                    onClick={() => switchTab(authTab === 'signin' ? 'signup' : 'signin')}
                    className="font-semibold text-white underline decoration-v-mint decoration-2 underline-offset-4 hover:text-v-mint"
                  >
                    {authTab === 'signin' ? t('Sign Up') : t('Sign In')}
                  </button>
                </p>
              </>
            ) : (
              <>
                <h2 className="text-3xl font-extrabold tracking-tight text-white">
                  {t('Connect Intervals.icu')}
                </h2>
                <p className="mt-2 text-sm text-v-muted">
                  {t('Sign in to sync Intervals.icu, Strava, and Garmin .FIT files')}
                </p>

                <form onSubmit={handleLegacySubmit} className="mt-8 space-y-6">
                  <Field label={t('Intervals.icu API Key')}>
                    <span className="relative block">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={apiKey}
                        onChange={(e) => {
                          setApiKey(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        placeholder={t('Paste API key here...')}
                        className={`${INPUT} pr-8`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey(!showKey)}
                        aria-label={showKey ? t('Hide password') : t('Show password')}
                        className="absolute right-0 top-1/2 -translate-y-1/2 text-v-muted-2 hover:text-white"
                      >
                        {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </span>
                  </Field>
                  <Field label={t('Athlete ID')} hint={t('Optional (Default: 0)')}>
                    <input
                      type="text"
                      value={athleteId}
                      onChange={(e) => setAthleteId(e.target.value)}
                      placeholder="0"
                      className={INPUT}
                    />
                  </Field>

                  <ol className="list-decimal list-inside space-y-1 text-xs text-v-muted-2 leading-relaxed">
                    <li>
                      {t('Log in to')} <span className="text-v-fg-2">intervals.icu</span>
                    </li>
                    <li>
                      {t('Click')} <span className="text-v-fg-2">{t('Settings')}</span> {t('(gear icon)')}
                    </li>
                    <li>
                      {t('Scroll to')} <span className="text-v-fg-2">{t('Developer Settings')}</span> {t('at bottom')}
                    </li>
                    <li>
                      {t('Copy your personal')} <span className="text-v-fg-2">{t('API Key')}</span>
                    </li>
                  </ol>

                  <Messages error={shownError} success={successMessage} />

                  <button type="submit" disabled={loading} className={primaryButton}>
                    <span>{t('Connect Intervals.icu')}</span>
                    {loading ? spinner : <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
                  </button>
                </form>

                <div className="mt-10 border-t border-white/10 pt-6">
                  <button
                    type="button"
                    onClick={loginDemo}
                    disabled={loading}
                    className="group w-full text-left"
                  >
                    <span className="flex items-center justify-between text-sm font-semibold text-white">
                      {t('Try the demo')}
                      <ArrowRight className="w-4 h-4 text-v-muted-2 transition-transform group-hover:translate-x-0.5 group-hover:text-white" />
                    </span>
                    <span className="mt-1 block text-xs text-v-muted-2">
                      {t('Explore with simulated data, no account needed.')}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="w-full max-w-sm mx-auto flex items-center gap-5 text-[11px] text-v-faint">
          <a href="/privacy.html" target="_blank" rel="noopener" className="hover:text-v-fg-2">
            {t('Privacy Policy')}
          </a>
          <a href="/termini.html" target="_blank" rel="noopener" className="hover:text-v-fg-2">
            {t('Terms of Service')}
          </a>
        </div>
      </section>
    </div>
  );
};

const Messages: React.FC<{ error: string | null | undefined; success: string | null; notice?: string | null }> = ({
  error,
  success,
  notice,
}) => (
  <>
    {notice && <p className="text-xs text-amber-300 border-l-2 border-amber-300 pl-3">{notice}</p>}
    {success && (
      <p className="flex items-start gap-2 text-xs text-v-mint border-l-2 border-v-mint pl-3">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        {success}
      </p>
    )}
    {error && <p className="text-xs text-red-400 border-l-2 border-red-400 pl-3">{error}</p>}
  </>
);
