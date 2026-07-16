import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// shadcn class-merge helper: resolves conditional + conflicting Tailwind
// classes (last wins) so component variants compose cleanly.
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
