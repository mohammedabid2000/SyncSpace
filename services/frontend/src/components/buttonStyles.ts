
const VARIANTS = {
  primary: "bg-primary text-white hover:bg-primary-hover",
  secondary: "bg-secondary text-white hover:bg-secondary-hover",
  outline: "border border-secondary text-secondary hover:bg-accent",
  subtle: "border border-border text-secondary hover:bg-accent",
  light: "bg-white text-secondary hover:bg-accent",
  danger: "bg-destructive text-white hover:bg-destructive-hover",
  dangerOutline: "border border-destructive text-destructive hover:bg-destructive/10",
} as const;

const SIZES = {
  sm: "h-9 gap-1.5 rounded-lg px-3 text-sm",
  md: "h-10 gap-2 rounded-lg px-4 text-sm",
  base: "h-11 gap-2 rounded-lg px-5 text-[15px]",
  lg: "h-12 gap-2 rounded-[10px] px-6 text-base",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;
export type ButtonSize = keyof typeof SIZES;

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}

export function buttonClasses({ variant = "secondary", size = "md", className = "" }: ButtonStyleOptions = {}) {
  return `inline-flex shrink-0 items-center justify-center font-medium transition-[color,background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`;
}
