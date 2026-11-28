import type { ElementType, HTMLAttributes } from "react";

interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Lets it be a <section>, <li>… instead of a <div> (better HTML meaning). */
  as?: ElementType;
}

// White box with a warm hairline and a soft shadow, used to group content.
function Card({ as: Tag = "div", className = "", ...props }: CardProps) {
  return <Tag className={`rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(13_36_52/4%)] ${className}`} {...props} />;
}

export default Card;
