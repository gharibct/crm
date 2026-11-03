import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

import { APP_NAME, APP_TAGLINE } from "@/lib/app-config";
import { QueryProvider } from "@/lib/api/query-provider";
import { GlobalMutationOverlay } from "@/components/shell/global-mutation-overlay";
import { PageBannerNavigationListener } from "@/components/shell/page-banner-navigation-listener";

const geistSans = Geist({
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <QueryProvider>
          {children}
          <GlobalMutationOverlay />
        </QueryProvider>
        <PageBannerNavigationListener />
        <Toaster
          position="top-center"
          duration={3000}
          style={{ "--width": "520px" } as React.CSSProperties}
          toastOptions={{
            classNames: {
              toast:
                "!gap-3 !rounded-xl !border-0 !px-6 !py-5 !text-base !font-medium !text-white !shadow-2xl",
              title: "!text-base !font-semibold",
              success: "!bg-emerald-800",
              error: "!bg-red-800",
              warning: "!bg-amber-700",
              info: "!bg-slate-800",
            },
          }}
        />
      </body>
    </html>
  );
}
