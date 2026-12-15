interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  tone?: "dark" | "light";
  className?: string;
}

/**
 * Single unified KP Nexora logo mark + wordmark used across desktop, mobile, auth, and admin.
 */
export function BrandLogo({
  size = "md",
  tone = "dark",
  className = "",
}: BrandLogoProps) {
  const iconBox =
    size === "lg"
      ? "h-10 w-10 rounded-xl"
      : size === "sm"
      ? "h-7 w-7 rounded-lg"
      : "h-8 w-8 rounded-lg";
  const textSize =
    size === "lg"
      ? "text-xl font-bold"
      : size === "sm"
      ? "text-[15px] font-bold"
      : "text-lg font-bold";
  const isLight = tone === "light";

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/icons/icon-192.png"
        alt=""
        aria-hidden="true"
        className={`shrink-0 object-cover shadow-sm ring-1 ${iconBox} ${
          isLight ? "ring-white/20" : "ring-slate-900/10"
        }`}
      />
      <span
        className={`tracking-tight leading-none ${textSize} ${
          isLight ? "text-white drop-shadow-sm" : "text-slate-900 dark:text-white"
        }`}
      >
        KP Nexora
      </span>
    </span>
  );
}
