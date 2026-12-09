import type { ElementType, HTMLAttributes } from "react";

interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: ElementType;
}

function Card({ as: Tag = "div", className = "", ...props }: CardProps) {
  return <Tag className={`rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(13_36_52/4%)] ${className}`} {...props} />;
}

export default Card;
