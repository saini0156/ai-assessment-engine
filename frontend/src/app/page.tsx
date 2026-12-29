import dynamic from "next/dynamic";
import { HeroSection } from "@/components/home/HeroSection";
import { DesktopStudentInsights } from "@/components/home/DesktopStudentInsights";
// import { StatsSection } from "@/components/home/StatsSection";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { HighlightsSection } from "@/components/home/HighlightsSection";
import { faqs } from "@/data/faqs";

const SectionSkeleton = () => (
  <div className="h-64 w-full animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
);

const MobileHomeGate = dynamic(
  () => import("@/components/mobile/views/MobileHomeView").then((m) => m.MobileHomeGate),
  {
    loading: () => (
      <div className="space-y-4 p-4">
        <div className="h-40 animate-pulse rounded-3xl bg-[#E1E5DF]/75 dark:bg-white/10" />
        <div className="grid grid-cols-4 gap-2">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-[#E1E5DF]/75 dark:bg-white/10" />
          ))}
        </div>
      </div>
    ),
  }
);

const WorkflowsSection = dynamic(
  () => import("@/components/home/WorkflowsSection").then((m) => m.WorkflowsSection),
  { loading: () => <SectionSkeleton /> }
);

const FAQAccordion = dynamic(() => import("@/components/faq/FAQAccordion"), {
  loading: () => <SectionSkeleton />,
});

const CtaSection = dynamic(
  () => import("@/components/home/CtaSection").then((m) => m.CtaSection),
  { loading: () => <SectionSkeleton /> }
);

export default function Home() {
  return (
    <>
      <div className="sm:hidden">
        <MobileHomeGate />
      </div>
      <div className="hidden space-y-12 pb-12 sm:block">
        <HeroSection />
        <DesktopStudentInsights />
        <HowItWorksSection />
        <HighlightsSection />
        <WorkflowsSection />
        <FAQAccordion items={faqs} limit={4} />
        {/* <StatsSection />  */}
        <CtaSection />
      </div>
    </>
  );
}
