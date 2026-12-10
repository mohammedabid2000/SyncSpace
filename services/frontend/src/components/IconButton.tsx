import type { ButtonHTMLAttributes } from "react";


const VARIANTS = {
  ghost: "text-secondary hover:bg-accent",
  muted: "text-muted-foreground hover:bg-accent hover:text-secondary",
  solid: "bg-secondary text-white hover:bg-secondary-hover",
  light: "bg-card text-secondary shadow-[0_2px_8px_rgb(13_36_52/16%)] hover:bg-accent",
  primary: "bg-primary text-white hover:bg-primary-hover",
  danger: "text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
} as const;

const SIZES = { sm: "size-8", md: "size-10", lg: "size-11" } as const;

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "title"> {
  label: string;
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
}

function IconButton({ label, variant = "ghost", size = "md", className = "", type = "button", ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-full transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    />
  );
}

export default IconButton;
