"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export type MobileDropdownOption = {
  value: string;
  label: string;
};

type MenuCoords = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

const FRAME_MAX_WIDTH = 448;
const VIEWPORT_PAD = 12;

export function MobileDropdown({
  id,
  ariaLabel,
  icon,
  value,
  options,
  onChange,
  placeholder = "Select option",
  disabled = false,
  triggerClassName = "",
  minMenuWidth,
}: {
  id?: string;
  ariaLabel?: string;
  icon?: React.ReactNode;
  value: string;
  options: MobileDropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  triggerClassName?: string;
  minMenuWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const selected = options.find((o) => o.value === value);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const frameLeft = Math.max(
      VIEWPORT_PAD,
      (vw - FRAME_MAX_WIDTH) / 2 + VIEWPORT_PAD
    );
    const frameRight = Math.min(
      vw - VIEWPORT_PAD,
      frameLeft + FRAME_MAX_WIDTH - VIEWPORT_PAD * 2
    );
    const maxAllowedWidth = Math.max(120, frameRight - frameLeft);
    const desiredWidth = Math.max(rect.width, minMenuWidth ?? rect.width);
    const width = Math.min(maxAllowedWidth, desiredWidth);
    const left = Math.min(Math.max(frameLeft, rect.left), frameRight - width);

    const spaceBelow = vh - rect.bottom - VIEWPORT_PAD;
    const spaceAbove = rect.top - VIEWPORT_PAD;
    const openDown = spaceBelow >= 180 || spaceBelow >= spaceAbove;
    const avail = openDown ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(88, Math.min(240, avail - 6));

    setCoords(
      openDown
        ? { left, width, top: Math.max(VIEWPORT_PAD, rect.bottom + 6), maxHeight }
        : {
            left,
            width,
            bottom: Math.max(VIEWPORT_PAD, vh - rect.top + 6),
            maxHeight,
          }
    );
  }, [minMenuWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, options.length]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    const onViewportChange = () => updatePosition();

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector('[aria-selected="true"]');
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [open, coords]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && options.length > 0 && setOpen((o) => !o)}
        className={`flex w-full items-center gap-2 rounded-xl border border-slate-900/10 bg-[#f7f8fa] px-3 text-left text-xs font-medium text-slate-900 transition-colors focus:border-slate-700 focus:bg-white focus:outline-none disabled:opacity-50 ${triggerClassName}`}
      >
        {icon && <span className="shrink-0 text-slate-400">{icon}</span>}
        <span className={`min-w-0 flex-1 truncate ${selected ? "" : "text-slate-400"}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={1.6}
        />
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-[85] bg-slate-950/35 backdrop-blur-[1px]"
            />
            <ul
              ref={menuRef}
              role="listbox"
              aria-labelledby={id}
              style={{
                position: "fixed",
                left: coords.left,
                width: coords.width,
                top: coords.top,
                bottom: coords.bottom,
                maxHeight: coords.maxHeight,
                zIndex: 90,
              }}
              className="overflow-y-auto overscroll-contain rounded-2xl border border-slate-900/10 bg-white py-1 shadow-[0_12px_32px_rgba(15,23,42,0.14)]"
            >
              {options.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs transition-colors active:bg-slate-100 ${
                      isSelected
                        ? "bg-slate-100/80 font-semibold text-slate-900"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="min-w-0 flex-1 break-words leading-snug">
                      {opt.label}
                    </span>
                    {isSelected && (
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-slate-700"
                        strokeWidth={2}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </>,
          document.body
        )}
    </div>
  );
}
