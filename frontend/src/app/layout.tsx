import type { Metadata, Viewport } from "next";
import { Playfair_Display, Noto_Sans_Devanagari } from "next/font/google";
import "./globals.css";

import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { RouteTitleUpdater } from "@/components/layout/RouteTitleUpdater";
import { ThemeInitializer } from "@/components/ui/ThemeToggle";
import { HideOnAdmin, PageMain } from "@/components/admin/AdminAware";
import { UnauthorizedHandler } from "@/components/auth/UnauthorizedHandler";
import { PodcastPlayerProvider } from "@/components/notes/PodcastPlayerContext";

const hindiFont = Noto_Sans_Devanagari({
  subsets: ["devanagari", "latin"],
  display: "swap",
  variable: "--font-hindi",
});

const serif = Playfair_Display({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-serif",
});

export const metadata: Metadata = {
  title: "KP Nexora | Syllabus to Practice Quizzes",
  description:
    "Turn a syllabus into practice quizzes with instant, plain-language explanations.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KP Nexora",
  },
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#070d17",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${serif.variable} ${hindiFont.variable}`}>
      <body
        className={`${hindiFont.className} bg-[var(--bg)] text-[var(--ink)] antialiased`}
      >
        <PodcastPlayerProvider>
          <div className="flex min-h-[100dvh] flex-col overflow-x-clip">
            <RouteTitleUpdater />
            <ThemeInitializer />
            <UnauthorizedHandler />

            <HideOnAdmin>
              <Navbar />
            </HideOnAdmin>

            <PageMain>{children}</PageMain>

            <HideOnAdmin>
              <Footer />
            </HideOnAdmin>
          </div>
        </PodcastPlayerProvider>
      </body>
    </html>
  );
}