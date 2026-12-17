import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://strivon.dev"),
  title: "Strivon | AI PR reviews on your own servers",
  description:
    "Strivon reviews GitHub pull requests on servers you run. No per-seat fee, bring your own model keys.",
  applicationName: "Strivon",
  manifest: "/site.webmanifest",
  openGraph: {
    title: "Strivon",
    description: "Self-hosted AI PR reviews for GitHub.",
    url: "https://strivon.dev",
    siteName: "Strivon",
    type: "website",
    images: [{ url: "/icon.png", width: 512, height: 512, alt: "Strivon owl logo" }],
  },
  twitter: {
    card: "summary",
    title: "Strivon",
    description: "Self-hosted AI PR reviews for GitHub.",
    images: ["/icon.png"],
  },
  alternates: {
    canonical: "https://strivon.dev",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        {children}
        <Script
          defer
          src="https://cloud.umami.is/script.js"
          data-website-id="0b9d6921-90f3-41c6-bdc6-aabf8c41c645"
          strategy="afterInteractive"
        />
        <Script
          defer
          crossOrigin="anonymous"
          referrerPolicy="origin"
          src="https://aira.kreyon.in/visit.js"
          strategy="afterInteractive"
        />
        <Script
          defer
          crossOrigin="anonymous"
          referrerPolicy="origin"
          src="https://aira.kreyon.in/visit.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
