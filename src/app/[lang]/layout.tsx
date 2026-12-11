import type { Metadata } from "next";
import { fontVariables } from "@/lib/fonts";
import "../globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import { FeedbackProvider } from "@/components/ui/FeedbackProvider";
import { AuthProvider } from "@/components/providers/AuthProvider";
import SiteFooter from '@/components/layout/SiteFooter';
import HeaderVisibilityWrapper from '@/components/layout/HeaderVisibilityWrapper';
import PublicNavBar from '@/components/layout/PublicNavBar';
import MaterialSymbolsLoader from '@/components/ui/MaterialSymbolsLoader';
import { getDictionary } from '@/dictionaries';
import { i18n, resolveLocale } from '@/i18n-config';
import { SITE_NAME } from "@/lib/constants";

export function generateStaticParams() {
  return i18n.locales.map((lang) => ({ lang }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string }>;
}): Promise<Metadata> {
  const { lang } = await params;
  const locale = resolveLocale(lang);
  const dict = await getDictionary(locale);

  return {
    title: SITE_NAME,
    description: dict.homepage.websiteDescription,
    icons: [
      { rel: "icon", url: "/images/logo/favicon-48.png", sizes: "48x48", type: "image/png" },
      { rel: "apple-touch-icon", url: "/images/logo/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}

export default async function RootLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}>) {
  const { lang } = await params;
  const locale = resolveLocale(lang);

  return (
    <html
      lang={locale}
      className={`${fontVariables} antialiased`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />
      </head>
      <body className="min-h-screen flex flex-col font-sans bg-parchment text-charcoal">
        <MaterialSymbolsLoader />
        <ThemeProvider>
          <FeedbackProvider>
            <AuthProvider>
              <HeaderVisibilityWrapper>
                <PublicNavBar />
              </HeaderVisibilityWrapper>
              <main className="flex-grow min-h-screen flex flex-col relative">
                {children}
              </main>
              <SiteFooter lang={locale} />
            </AuthProvider>
          </FeedbackProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
