import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Merge + dedupe Tailwind class strings (portable, framework-agnostic). */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
