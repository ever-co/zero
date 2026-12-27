/**
 * @ever-zero/plugin-ui/theme — the canonical, framework-agnostic Ever Zero UI theme.
 *
 * Re-exports the portable `cn()` helper and the cva variant catalog. The CSS
 * token source of truth lives in ./tokens.css and ./tailwind-theme.css (imported
 * via the package subpaths `@ever-zero/plugin-ui/theme/tokens.css` and
 * `@ever-zero/plugin-ui/theme/tailwind-theme.css`). No React/Solid dependencies.
 */
export { cn } from './cn.js';
export {
  alertVariants,
  badgeVariants,
  buttonVariants,
  cardClasses,
  sidebarMenuButtonVariants,
  type AlertVariantProps,
  type BadgeVariantProps,
  type ButtonVariantProps,
  type SidebarMenuButtonVariantProps,
} from './variants.js';
