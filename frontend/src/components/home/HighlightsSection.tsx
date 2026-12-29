import Image from "next/image";
import { Brain, ShieldCheck, Target } from "lucide-react";
import Reveal from "@/components/ui/Reveal";

const features = [
  {
    icon: ShieldCheck,
    title: "Zero-Leak Security",
    text: "Answer keys and explanations stay on the server. Inspecting network calls or HTML reveals nothing.",
    image: "/images/highlight-security.webp",
    alt: "Security and data protection",
    badge: "bg-[#2F3E46] text-white dark:bg-emerald-500 dark:text-slate-950",
    placeholder: "from-[#EDF1EE] to-[#E1E5DF] dark:from-slate-800 dark:to-slate-900",
    shadow: "hover:shadow-lg dark:hover:shadow-none",
  },
  {
    icon: Target,
    title: "Distractor Engineering",
    text: "No lazy 'All of the above'. Wrong options are built around real student misconceptions.",
    image: "/images/highlight-distractors.webp",
    alt: "Student working through a multiple-choice question",
    badge: "bg-[#52796F] text-white dark:bg-amber-500 dark:text-slate-950",
    placeholder: "from-[#EDF1EE] to-[#E1E5DF] dark:from-slate-800 dark:to-slate-900",
    shadow: "hover:shadow-lg dark:hover:shadow-none",
  },
  {
    icon: Brain,
    title: "AI Tutor",
    text: "\u201cExplain My Mistake\u201d gives a simple explanation, a memory tip and a real-world analogy.",
    image: "/images/highlight-tutor.webp",
    alt: "Student getting help from an AI tutor",
    badge: "bg-[#2F3E46] text-white dark:bg-indigo-500 dark:text-white",
    placeholder: "from-[#EDF1EE] to-[#E1E5DF] dark:from-slate-800 dark:to-slate-900",
    shadow: "hover:shadow-lg dark:hover:shadow-none",
  },
];

export function HighlightsSection() {
  return (
    <section id="highlights" className="scroll-mt-4 space-y-8">
      {/* Section heading */}
      <Reveal direction="up">
        <h2 className="text-3xl font-extrabold tracking-tight text-[#1A2320] dark:text-white sm:text-4xl">
          Platform Highlights
        </h2>
      </Reveal>

      {/* Feature cards */}
      <div className="grid gap-6 md:grid-cols-3">
        {features.map((f, index) => (
          <Reveal
            key={f.title}
            direction="up"
            delay={index * 0.15}
            duration={0.7}
          >
            <article
              className={`group flex h-full flex-col overflow-hidden rounded-3xl border border-[#E1E5DF] bg-white shadow-[0_14px_32px_-12px_rgba(26,35,32,0.10)] transition-all duration-300 hover:-translate-y-1 hover:shadow-xl dark:border-slate-800 dark:bg-slate-900 ${f.shadow}`}
            >
              {/* Image */}
              <div
                className={`relative aspect-[16/10] overflow-hidden bg-gradient-to-br ${f.placeholder}`}
              >
                <Image
                  src={f.image}
                  alt={f.alt}
                  fill
                  sizes="(min-width: 768px) 33vw, 100vw"
                  className="object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </div>

              {/* Content */}
              <div className="relative flex flex-1 flex-col px-6 pb-8 pt-10">
                <div
                  className={`absolute -top-7 left-6 flex h-14 w-14 items-center justify-center rounded-full shadow-lg ring-4 ring-white dark:ring-slate-900 ${f.badge}`}
                >
                  <f.icon className="h-6 w-6" />
                </div>

                <h3 className="text-xl font-extrabold tracking-tight text-[#1A2320] dark:text-white">
                  {f.title}
                </h3>

                <p className="mt-3 leading-relaxed text-[#5C6B64] dark:text-slate-300">
                  {f.text}
                </p>
              </div>
            </article>
          </Reveal>
        ))}
      </div>
    </section>
  );
}