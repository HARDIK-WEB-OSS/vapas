import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Devanagari } from "next/font/google";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import "../globals.css";
import { MotionProvider } from "@/components/motion";
import { Footer, Header, HeaderFallback } from "@/components/shell";
import { messagesFor } from "@/lib/dictionaries";
import { I18nProvider } from "@/lib/i18n-client";
import { SessionProvider } from "@/lib/session";
import { isLocale, LOCALES } from "@/lib/text";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex", display: "swap" });
const plexDevanagari = IBM_Plex_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-devanagari",
  display: "swap",
});

export async function generateStaticParams() {
  return LOCALES.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const t = messagesFor(isLocale(lang) ? lang : "en");
  return { title: t.meta.title, description: t.meta.description };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f2e24",
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  return (
    <html lang={lang} className={`h-full antialiased ${plex.variable} ${plexDevanagari.variable}`}>
      <body className="flex min-h-full flex-col">
        <I18nProvider lang={lang} messages={messagesFor(lang)}>
          <SessionProvider>
            <MotionProvider>
              <Suspense fallback={<HeaderFallback />}>
                <Header />
              </Suspense>
              <main className="flex-1">{children}</main>
              <Footer />
            </MotionProvider>
          </SessionProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
