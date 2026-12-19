import type { ReactNode } from "react";

interface TooltipProps {
  title?: string;
  body: string;
  align?: "center" | "left" | "right";
  placement?: "top" | "bottom";
  className?: string;
  children: ReactNode;
}

/**
 * Rich, instant glassmorphism hover/focus tooltip replacing plain OS `title` popups.
 */
export function Tooltip({
  title,
  body,
  align = "center",
  placement = "top",
  className = "",
  children,
}: TooltipProps) {
  return (
    <span
      className={`forge-tip-host is-${placement} is-align-${align} ${className}`.trim()}
    >
      {children}
      <span className="forge-tip-bubble" role="tooltip">
        {title && <strong className="forge-tip-title">{title}</strong>}
        <span className="forge-tip-body">{body}</span>
      </span>
    </span>
  );
}
