import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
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
      <body className="min-h-full">{children}</body>
    </html>
  );
}
