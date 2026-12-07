"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { Loading } from "@/components/ui";
import { useI18n } from "@/lib/i18n-client";
import { useSession } from "@/lib/session";
import { pathFor, type Locale } from "@/lib/text";

const LOCALE_COOKIE_SECONDS = 60 * 60 * 24 * 365;

type IconName = "home" | "upload" | "findings" | "cases" | "settings";

const ICON_PATHS: Record<IconName, string> = {
  home: "M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z",
  upload: "M12 15V4m0 0-4 4m4-4 4 4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4",
  findings: "M5 4h14v16H5zM9 9h6M9 13h6M9 17h3",
  cases: "M4 7h16v12H4zM9 7V5h6v2M4 12h16",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8",
};

function NavIcon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-6 sm:hidden">
      <path d={ICON_PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function otherLocalePath(pathname: string, lang: Locale): { target: Locale; href: string } {
  const target: Locale = lang === "en" ? "hi" : "en";
  const rest = pathname.replace(/^\/(en|hi)(?=\/|$)/, "");
  return { target, href: `/${target}${rest}` };
}

function Brand({ href }: { href: string }) {
  return (
    <Link href={href} className="flex items-center gap-2 text-lg font-bold tracking-tight text-foreground">
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-md bg-vault text-base font-semibold text-gold">
        ₹
      </span>
      VAPAS
    </Link>
  );
}

export function Header() {
  const { lang, t } = useI18n();
  const { status, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const switcher = otherLocalePath(pathname, lang);
  const signedIn = status === "signed_in";
  const appLinks: [string, string, IconName][] = [
    ["/dashboard", t.nav.home, "home"],
    ["/upload", t.nav.upload, "upload"],
    ["/findings", t.nav.findings, "findings"],
    ["/cases", t.nav.cases, "cases"],
    ["/settings", t.nav.settings, "settings"],
  ];
  const publicLinks: [string, string][] = [
    ["/guide", t.nav.guide],
    ["/login", t.nav.login],
    ["/signup", t.nav.signup],
  ];

  function rememberLocale() {
    document.cookie = `vapas_locale=${switcher.target}; path=/; max-age=${LOCALE_COOKIE_SECONDS}; samesite=lax`;
  }

  async function signOut() {
    await logout();
    router.push(pathFor(lang, "/"));
  }

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-4 px-4 py-2.5 sm:py-3">
        <Brand href={pathFor(lang, signedIn ? "/dashboard" : "/")} />
        {signedIn ? (
          <nav
            aria-label={t.nav.menu}
            className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] sm:static sm:flex-1 sm:gap-1 sm:border-0 sm:bg-transparent sm:pb-0"
          >
            {appLinks.map(([href, label, icon]) => {
              const current = pathname === pathFor(lang, href) || pathname.startsWith(`${pathFor(lang, href)}/`);
              return (
                <Link
                  key={href}
                  href={pathFor(lang, href)}
                  aria-current={current ? "page" : undefined}
                  className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-muted transition-colors hover:text-foreground aria-[current=page]:text-brand sm:min-h-10 sm:flex-none sm:rounded-md sm:px-3 sm:text-sm sm:aria-[current=page]:bg-brand-soft sm:aria-[current=page]:font-semibold"
                >
                  <NavIcon name={icon} />
                  {label}
                </Link>
              );
            })}
          </nav>
        ) : (
          <nav aria-label={t.nav.menu} className="flex flex-1 items-center justify-end gap-1 text-sm">
            {publicLinks.map(([href, label]) => (
              <Link
                key={href}
                href={pathFor(lang, href)}
                aria-current={pathname === pathFor(lang, href) ? "page" : undefined}
                className="rounded-md px-2.5 py-2 hover:bg-surface-strong aria-[current=page]:font-semibold"
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Link
            href={switcher.href}
            onClick={rememberLocale}
            lang={switcher.target}
            className="rounded-md border border-line px-2.5 py-1.5 text-sm hover:border-brand"
          >
            {t.nav.switchLanguage}
          </Link>
          {signedIn ? (
            <button type="button" onClick={signOut} className="rounded-md px-2.5 py-1.5 text-sm text-muted hover:text-foreground">
              {t.nav.logout}
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}

export function HeaderFallback() {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-6xl items-center px-4 py-2.5 sm:py-3">
        <span className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <span aria-hidden="true" className="grid size-8 place-items-center rounded-md bg-vault text-base font-semibold text-gold">
            ₹
          </span>
          VAPAS
        </span>
      </div>
    </header>
  );
}

export function Footer() {
  const { lang, t } = useI18n();
  const { status } = useSession();
  return (
    <footer className={`mt-auto border-t border-line ${status === "signed_in" ? "pb-20 sm:pb-0" : ""}`}>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-muted">
        <p>{t.footer.notLegalAdvice}</p>
        <p>{t.footer.free}</p>
        <p className="flex gap-4">
          <Link href={pathFor(lang, "/privacy")} className="underline">
            {t.footer.privacy}
          </Link>
          <Link href={pathFor(lang, "/terms")} className="underline">
            {t.footer.terms}
          </Link>
        </p>
      </div>
    </footer>
  );
}

export function Protected({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const { lang } = useI18n();
  const router = useRouter();
  useEffect(() => {
    if (status === "anonymous") router.replace(pathFor(lang, "/login"));
  }, [status, lang, router]);
  return status === "signed_in" ? <>{children}</> : <Loading />;
}

export function Page({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={`mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:py-10 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>{children}</div>;
}
