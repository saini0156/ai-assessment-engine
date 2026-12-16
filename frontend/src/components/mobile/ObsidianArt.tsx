"use client";

export function AstroBannerArt({ className = "w-full h-32 rounded-[18px]" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 280 128"
      fill="none"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="obAstroG" x1="0" y1="0" x2="280" y2="128" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1E1B18" />
          <stop offset="0.55" stopColor="#6B4423" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <rect width="280" height="128" fill="url(#obAstroG)" />
      <circle cx="190" cy="72" r="24" fill="#FBBF24" fillOpacity="0.3" />
      <circle cx="190" cy="72" r="13" fill="#FFFBEB" />
      <path d="M90 40a14 14 0 1 0 17 18 11 11 0 1 1-17-18z" fill="#FDE68A" />
      <path
        d="M100 54L190 72"
        stroke="#FEF3C7"
        strokeOpacity="0.45"
        strokeWidth="1.3"
        strokeDasharray="4 4"
      />
      <path d="M0 108 Q85 90 175 104 T280 96 L280 128 L0 128 Z" fill="#11100F" fillOpacity="0.72" />
    </svg>
  );
}

export function SubjAstroArt({ size = 86 }: { size?: number }) {
  const height = Math.round((size * 92) / 100);
  return (
    <svg width={size} height={height} viewBox="0 0 100 92" fill="none" className="shrink-0" aria-hidden="true">
      <circle cx="56" cy="46" r="34" fill="rgba(245,158,11,0.18)" />
      <ellipse
        cx="56"
        cy="46"
        rx="40"
        ry="12"
        transform="rotate(-18 56 46)"
        stroke="#FBBF24"
        strokeWidth="2"
      />
      <circle cx="56" cy="46" r="17" fill="#F59E0B" />
    </svg>
  );
}

export function SubjNotesArt({ size = 86 }: { size?: number }) {
  const height = Math.round((size * 92) / 100);
  return (
    <svg width={size} height={height} viewBox="0 0 100 92" fill="none" className="shrink-0" aria-hidden="true">
      <rect x="30" y="10" width="46" height="62" rx="10" transform="rotate(6 30 10)" fill="#E7E5E4" />
      <rect x="22" y="14" width="46" height="62" rx="10" fill="#D6D3D1" />
      <path d="M32 30h28M32 42h20" stroke="#1C1917" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="66" cy="64" r="12" fill="#181614" />
      <path d="M63 60v8l6-4-6-4z" fill="#fff" />
    </svg>
  );
}

export function LanguageFlag({ code }: { code: string }) {
  const c = code.trim().toLowerCase();
  if (c === "english" || c === "en") {
    return (
      <svg width="26" height="26" viewBox="0 0 28 28" className="shrink-0 rounded-full" aria-hidden="true">
        <circle cx="14" cy="14" r="14" fill="#1E3A8A" />
        <path d="M0 14h28M14 0v28" stroke="#fff" strokeWidth="5" />
        <path d="M0 14h28M14 0v28" stroke="#DC2626" strokeWidth="2.5" />
      </svg>
    );
  }
  if (c === "hindi" || c === "hinglish" || c === "hi" || c === "auto") {
    const clipId = `ob-flag-${c.replace(/[^a-z0-9]/g, "")}`;
    return (
      <svg width="26" height="26" viewBox="0 0 28 28" className="shrink-0 rounded-full" aria-hidden="true">
        <clipPath id={clipId}>
          <circle cx="14" cy="14" r="14" />
        </clipPath>
        <g clipPath={`url(#${clipId})`}>
          <rect width="28" height="9.5" fill="#F97316" />
          <rect y="9.5" width="28" height="9" fill="#fff" />
          <rect y="18.5" width="28" height="9.5" fill="#16A34A" />
          <circle cx="14" cy="14" r="3" fill="none" stroke="#1D4ED8" strokeWidth="1.3" />
        </g>
      </svg>
    );
  }
  return (
    <span
      className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold uppercase"
      style={{ backgroundColor: "var(--ob-soft)", color: "var(--ob-text)" }}
    >
      {c.slice(0, 2)}
    </span>
  );
}
