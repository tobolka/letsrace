"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ensureAuthStarted } from "@/hooks/use-auth-user";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { asLocale, messagesFor, type Locale } from "@/lib/i18n/messages";
import { localePath } from "@/lib/localized-paths";

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden data-icon="inline-start">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.55-5.17 3.55-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3c-1.08.72-2.47 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28V6.63H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.37l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.36.61 4.61 1.8l3.45-3.45C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.27 6.63l4 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

const OTP_COPY: Record<
  Locale,
  {
    tabCode: string;
    tabPassword: string;
    sendCode: string;
    verifyCode: string;
    codeLabel: string;
    codeHint: string;
    codeSent: (email: string) => string;
    changeEmail: string;
  }
> = {
  cs: {
    tabCode: "Kódem na e-mail",
    tabPassword: "Heslem",
    sendCode: "Poslat kód",
    verifyCode: "Ověřit a přihlásit",
    codeLabel: "6místný kód z e-mailu",
    codeHint: "Bez hesla. Pošleme ti 6místný kód — jsi tu poprvé? Účet se tím rovnou založí.",
    codeSent: (email) => `Poslali jsme přihlašovací kód na ${email}. Zadej ho níže nebo klikni na odkaz v e-mailu.`,
    changeEmail: "Změnit e-mail",
  },
  en: {
    tabCode: "Email code",
    tabPassword: "Password",
    sendCode: "Send code",
    verifyCode: "Verify & sign in",
    codeLabel: "6-digit code from email",
    codeHint: "No password needed. We'll email you a 6-digit code — new here? Your account is created automatically.",
    codeSent: (email) => `We sent a sign-in code to ${email}. Enter it below or click the link in the email.`,
    changeEmail: "Change email",
  },
  sk: {
    tabCode: "Kódom na e-mail",
    tabPassword: "Heslom",
    sendCode: "Poslať kód",
    verifyCode: "Overiť a prihlásiť",
    codeLabel: "6-miestny kód z e-mailu",
    codeHint: "Bez hesla. Pošleme ti 6-miestny kód — si tu prvýkrát? Účet sa tým rovno založí.",
    codeSent: (email) => `Poslali sme prihlasovací kód na ${email}. Zadaj ho nižšie alebo klikni na odkaz v e-maile.`,
    changeEmail: "Zmeniť e-mail",
  },
  pl: {
    tabCode: "Kod na e-mail",
    tabPassword: "Hasło",
    sendCode: "Wyślij kod",
    verifyCode: "Potwierdź i zaloguj",
    codeLabel: "6-cyfrowy kod z e-maila",
    codeHint: "Bez hasła. Wyślemy 6-cyfrowy kod — jesteś tu pierwszy raz? Konto założy się automatycznie.",
    codeSent: (email) => `Wysłaliśmy kod logowania na ${email}. Wpisz go poniżej lub kliknij link w wiadomości.`,
    changeEmail: "Zmień e-mail",
  },
  de: {
    tabCode: "E-Mail-Code",
    tabPassword: "Passwort",
    sendCode: "Code senden",
    verifyCode: "Bestätigen & anmelden",
    codeLabel: "6-stelliger Code aus der E-Mail",
    codeHint: "Ohne Passwort. Wir senden dir einen 6-stelligen Code — neu hier? Dein Konto wird direkt erstellt.",
    codeSent: (email) => `Wir haben einen Anmeldecode an ${email} gesendet. Gib ihn unten ein oder klicke auf den Link.`,
    changeEmail: "E-Mail ändern",
  },
};

/**
 * Loaded on submit rather than imported, so the auth client does not ride along
 * with the map on every first visit. Both entry points here are already async
 * and already show a spinner while they work.
 */
async function browserSupabase() {
  const { createBrowserSupabase } = await import("@/lib/supabase/browser");
  return createBrowserSupabase();
}

export function AuthForm({
  locale: rawLocale,
  onSuccess,
  initialMode = "login",
  reason,
  hideTitle,
}: {
  locale: string;
  /** Called after successful sign-in/register with a session (stay on page). */
  onSuccess?: () => void;
  initialMode?: "login" | "register";
  reason?: string;
  hideTitle?: boolean;
}) {
  const locale = asLocale(rawLocale);
  const t = messagesFor(locale);
  const oc = OTP_COPY[locale];
  const router = useRouter();
  const [method, setMethod] = useState<"code" | "password">("code");
  const [mode, setMode] = useState<"login" | "register" | "recover">(initialMode);
  const [email, setEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState<"email" | "google" | null>(null);

  function finishSignIn() {
    void ensureAuthStarted();
    if (onSuccess) {
      onSuccess();
    } else {
      if (window.location.pathname !== `/${locale}/auth/reset-password`) {
        router.push(localePath(locale, `account`));
      }
      router.refresh();
    }
  }

  async function onGoogle() {
    setBusy("google");
    setError("");
    setInfo("");
    try {
      const supabase = await browserSupabase();
      const origin = window.location.origin;
      const next = `${window.location.pathname}${window.location.search}`;
      const { error: err } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
          queryParams: { prompt: "select_account" },
        },
      });
      if (err) {
        setError(err.message);
        setBusy(null);
      }
    } catch {
      setError(t.connectionFailed);
      setBusy(null);
    }
  }

  async function onSubmitCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy("email");
    setError("");
    setInfo("");
    try {
      const supabase = await browserSupabase();
      const emailValue = email.trim();

      if (!otpSent) {
        const next = `${window.location.pathname}${window.location.search}`;
        const { error: err } = await supabase.auth.signInWithOtp({
          email: emailValue,
          options: {
            shouldCreateUser: true,
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
            data: { display_name: emailValue.split("@")[0], locale },
          },
        });
        if (err) {
          setError(err.message);
          return;
        }
        setOtpSent(true);
        setInfo(oc.codeSent(emailValue));
        return;
      }

      const token = otpCode.replace(/\s+/g, "").trim();
      const { data, error: err } = await supabase.auth.verifyOtp({
        email: emailValue,
        token,
        type: "email",
      });
      if (err) {
        setError(err.message);
        return;
      }
      if (data.session) {
        await fetch("/api/account/bootstrap", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: emailValue.split("@")[0],
          }),
        }).catch(() => null);
      }
      finishSignIn();
    } catch {
      setError(t.connectionFailed);
    } finally {
      setBusy(null);
    }
  }

  async function onSubmitPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy("email");
    setError("");
    setInfo("");
    try {
      const supabase = await browserSupabase();
      const emailValue = email.trim();

      if (mode === "recover") {
        const { error: err } = await supabase.auth.resetPasswordForEmail(emailValue, {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(`/${locale}/auth/reset-password`)}`,
        });
        if (err) setError(err.message);
        else setInfo(t.recoverySent);
        return;
      }

      if (mode === "register") {
        const { data, error: err } = await supabase.auth.signUp({
          email: emailValue,
          password,
          options: {
            data: { display_name: name.trim() || emailValue.split("@")[0], locale },
            emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(localePath(locale, `account`))}`,
          },
        });
        if (err) {
          setError(err.message);
          return;
        }
        if (data.user?.id && data.session) {
          await fetch("/api/account/bootstrap", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              displayName: name.trim() || emailValue.split("@")[0],
            }),
          });
        }
        if (!data.session) {
          setInfo(t.checkEmailConfirm);
          setMode("login");
          return;
        }
        finishSignIn();
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: emailValue,
          password,
        });
        if (err) {
          setError(err.message);
          return;
        }
        finishSignIn();
      }
    } catch {
      setError(t.connectionFailed);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!hideTitle ? (
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t.signIn}</h1>
          {reason ? <p className="text-sm text-muted-foreground">{reason}</p> : null}
        </div>
      ) : null}

      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        disabled={busy !== null}
        aria-busy={busy === "google"}
        onClick={() => void onGoogle()}
      >
        {busy === "google" ? <Spinner data-icon="inline-start" /> : <GoogleMark />}
        {t.continueWithGoogle}
      </Button>

      <FieldSeparator>{t.orEmail}</FieldSeparator>

      <Tabs
        value={method}
        onValueChange={(v) => {
          setMethod(v as "code" | "password");
          setError("");
          setInfo("");
        }}
      >
        <TabsList className="w-full">
          <TabsTrigger value="code">{oc.tabCode}</TabsTrigger>
          <TabsTrigger value="password">{oc.tabPassword}</TabsTrigger>
        </TabsList>
      </Tabs>

      {method === "code" ? (
        <form method="post" autoComplete="on" onSubmit={(e) => void onSubmitCode(e)}>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="auth-otp-email">{t.fieldEmail}</FieldLabel>
              <Input
                id="auth-otp-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                disabled={otpSent}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ty@example.com"
              />
            </Field>

            {otpSent ? (
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="auth-otp-code">{oc.codeLabel}</FieldLabel>
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto px-0"
                    onClick={() => {
                      setOtpSent(false);
                      setOtpCode("");
                      setInfo("");
                      setError("");
                    }}
                  >
                    {oc.changeEmail}
                  </Button>
                </div>
                <Input
                  id="auth-otp-code"
                  name="one-time-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6,8}"
                  maxLength={8}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="123456"
                  className="text-center text-lg tracking-[0.25em] tabular-nums"
                />
              </Field>
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">{oc.codeHint}</p>
            )}

            {error ? <FieldError>{error}</FieldError> : null}
            {info ? <p role="status" className="text-xs leading-relaxed text-muted-foreground">{info}</p> : null}

            <Button type="submit" size="lg" className="w-full" disabled={busy !== null} aria-busy={busy === "email"}>
              {busy === "email" ? <Spinner data-icon="inline-start" /> : null}
              {otpSent ? oc.verifyCode : oc.sendCode}
            </Button>
          </FieldGroup>
        </form>
      ) : (
        <form
          method="post"
          autoComplete="on"
          name={mode === "register" ? "register" : "login"}
          onSubmit={(e) => void onSubmitPassword(e)}
        >
          <FieldGroup className="gap-4">
            {mode === "register" ? (
              <Field>
                <FieldLabel htmlFor="name">{t.fieldName}</FieldLabel>
                <Input
                  id="name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  autoCapitalize="words"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex…"
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="email">{t.fieldEmail}</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete={mode === "register" ? "email" : "username"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            {mode !== "recover" ? (
              <Field>
                <FieldLabel htmlFor="password">{t.fieldPassword}</FieldLabel>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {mode === "login" ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode("recover");
                    setError("");
                    setInfo("");
                  }}
                >
                  {t.forgotPassword}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode("login");
                    setError("");
                    setInfo("");
                  }}
                >
                  {t.signIn}
                </Button>
              )}
              {mode !== "register" ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                  disabled={busy !== null}
                  onClick={() => {
                    setMode("register");
                    setError("");
                    setInfo("");
                  }}
                >
                  {t.createAccount}
                </Button>
              ) : null}
            </div>
            {error ? <FieldError>{error}</FieldError> : null}
            {info ? <p role="status" className="text-sm text-muted-foreground">{info}</p> : null}
            <Button type="submit" size="lg" className="w-full" disabled={busy !== null} aria-busy={busy === "email"}>
              {busy === "email" ? <Spinner data-icon="inline-start" /> : null}
              {mode === "recover" ? t.sendRecovery : mode === "register" ? t.createAccount : t.signIn}
            </Button>
          </FieldGroup>
        </form>
      )}

      <p className="text-xs text-muted-foreground">
        {t.authPrivacyNote.split(/(\{terms\}|\{privacy\})/).map((part, i) =>
          part === "{terms}" ? (
            <Link key={i} href={`/${locale}/terms`} className="underline underline-offset-2 hover:text-foreground">
              {t.termsLink}
            </Link>
          ) : part === "{privacy}" ? (
            <Link key={i} href={`/${locale}/privacy`} className="underline underline-offset-2 hover:text-foreground">
              {t.privacyLink}
            </Link>
          ) : (
            part
          ),
        )}
      </p>
    </div>
  );
}
