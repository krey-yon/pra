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
  title: "Strivon | Open-source agentic PR reviewer — Action, CLI & Self-Hosted",
  description:
    "ISC-licensed PR review agent with codebase inspection, citation verification, repository memory, SARIF, local Ollama/vLLM, and GHES support. Run via GitHub Action, CLI, or self-hosted Docker & Postgres with $0 seat fees.",
  applicationName: "Strivon",
  manifest: "/site.webmanifest",
  openGraph: {
    title: "Strivon — Open-Source Agentic PR Reviewer",
    description:
      "Verified PR reviews, repo memory, SARIF export, and Check Runs — via GitHub Action, CLI, or self-hosted Docker & PostgreSQL.",
    url: "https://strivon.dev",
    siteName: "Strivon",
    type: "website",
    images: [{ url: "/icon.png", width: 512, height: 512, alt: "Strivon owl logo" }],
  },
  twitter: {
    card: "summary",
    title: "Strivon — Open-Source Agentic PR Reviewer",
    description:
      "ISC-licensed, zero-seat-fee PR reviews via GitHub Action, local CLI, or self-hosted Docker & PostgreSQL.",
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
        <script
          defer
          crossOrigin="anonymous"
          referrerPolicy="origin"
          src="https://aira.kreyon.in/visit.js"
        />
      </body>
    </html>
  );
}
