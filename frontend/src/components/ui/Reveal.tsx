"use client";

import { motion, type Variants } from "framer-motion";
import { ReactNode } from "react";

type RevealProps = {
  children: ReactNode;
  delay?: number;
  duration?: number;
  direction?: "up" | "down" | "left" | "right" | "none";
  className?: string;
};

export default function Reveal({
  children,
  delay = 0,
  duration = 0.28,
  direction = "up",
  className = "",
}: RevealProps) {
  const safeDelay = Math.min(delay, 0.12);
  const safeDuration = Math.min(duration, 0.32);
  const directions = {
    up: { y: 14, x: 0 },
    down: { y: -14, x: 0 },
    left: { x: 14, y: 0 },
    right: { x: -14, y: 0 },
    none: { x: 0, y: 0 },
  };

  const variants: Variants = {
    hidden: {
      opacity: 0,
      ...directions[direction],
    },
    visible: {
      opacity: 1,
      x: 0,
      y: 0,
      transition: {
        duration: safeDuration,
        delay: safeDelay,
        ease: [0.22, 1, 0.36, 1],
      },
    },
  };

  return (
    <motion.div
      variants={variants}
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.05 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}