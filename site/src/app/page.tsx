import { Alternatives } from "@/components/alternatives";
import { CtaBanner } from "@/components/cta-banner";
import { Examples } from "@/components/examples";
import { Faq } from "@/components/faq";
import { Features } from "@/components/features";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Hero } from "@/components/hero";
import { Pricing } from "@/components/pricing";
import { Providers } from "@/components/providers";
import { Quickstart } from "@/components/quickstart";

export default function Home() {
  return (
    <div className="page-frame">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <Header />
      <main id="main-content">
        <Hero />
        <Providers />
        <Features />
        <Examples />
        <Pricing />
        <Alternatives />
        <Faq />
        <Quickstart />
        <CtaBanner />
      </main>
      <Footer />
    </div>
  );
}
