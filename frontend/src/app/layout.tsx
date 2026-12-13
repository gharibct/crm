import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";

import { APP_NAME, APP_TAGLINE } from "@/lib/app-config";
import { QueryProvider } from "@/lib/api/query-provider";
import { AppToaster } from "@/components/shell/app-toaster";
import { GlobalLoadingIndicator } from "@/components/shell/global-loading-indicator";
import { GlobalMutationOverlay } from "@/components/shell/global-mutation-overlay";
import { PageBannerNavigationListener } from "@/components/shell/page-banner-navigation-listener";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The whole app sits behind client-only session auth (see AuthGuard) and has no
// anonymous/cacheable content worth static prerendering, so every route is
// dynamic. Doing it here, once, also avoids an intermittent Turbopack build bug
// ("Expected workStore to be initialized") that randomly fails prerendering of
// whichever page is left in the static-generation worker pool.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: APP_NAME,
  description: APP_TAGLINE,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-canvas bg-fixed">
        <QueryProvider>
          {children}
          <GlobalLoadingIndicator />
          <GlobalMutationOverlay />
        </QueryProvider>
        <PageBannerNavigationListener />
        <AppToaster />
      </body>
    </html>
  );
}
