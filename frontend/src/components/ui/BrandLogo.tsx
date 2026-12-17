interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  tone?: "dark" | "light";
  className?: string;
}

/**
 * Unified KP Nexora neural brand logo across desktop, mobile, auth, and admin.
 * Uses transparent light-bg (/images/logoblack.png) and dark-bg (/images/logowhite.png) variants.
 */
export function BrandLogo({
  size = "md",
  tone = "dark",
  className = "",
}: BrandLogoProps) {
  const heightCls =
    size === "lg"
      ? "h-12 sm:h-14"
      : size === "sm"
      ? "h-8 sm:h-9"
      : "h-10 sm:h-11";
  const isLight = tone === "light";

  if (isLight) {
    return (
      <span className={`inline-flex shrink-0 items-center select-none ${className}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/logowhite.png"
          alt="KP Nexora"
          width={934}
          height={468}
          className={`w-auto object-contain drop-shadow-sm ${heightCls}`}
        />
      </span>
    );
  }

  return (
    <span className={`inline-flex shrink-0 items-center select-none ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/logoblack.png"
        alt="KP Nexora"
        width={934}
        height={468}
        className={`block w-auto object-contain dark:hidden ${heightCls}`}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/logowhite.png"
        alt="KP Nexora"
        width={934}
        height={468}
        className={`hidden w-auto object-contain dark:block ${heightCls}`}
      />
    </span>
  );
}
