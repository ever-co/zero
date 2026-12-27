import { describe, expect, it } from 'vitest';
import {
  alertVariants,
  badgeVariants,
  buttonVariants,
  cardClasses,
  cn,
} from '../src/theme/index.js';

describe('variant catalog', () => {
  it('cn merges + dedupes tailwind classes', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
  });
  it('button default + sm', () => {
    const c = buttonVariants({ variant: 'default', size: 'sm' });
    expect(c).toContain('bg-primary');
    expect(c).toContain('h-8');
  });
  it('badge destructive', () => {
    expect(badgeVariants({ variant: 'destructive' })).toContain('bg-destructive');
  });
  it('alert destructive', () => {
    expect(alertVariants({ variant: 'destructive' })).toContain('text-destructive');
  });
  it('card base', () => {
    expect(cardClasses()).toContain('rounded-xl');
  });
});
