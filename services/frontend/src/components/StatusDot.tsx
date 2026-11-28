interface StatusDotProps {
  online: boolean;
  /** False hides the text visually but keeps it for screen readers. */
  showText?: boolean;
}

// Green dot + "Online" or grey dot + "Offline".
// The text is always there: color alone is not enough for color-blind users.
function StatusDot({ online, showText = true }: StatusDotProps) {
  const label = online ? "Online" : "Offline";
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <span className={`size-2 shrink-0 rounded-full ${online ? "bg-success" : "bg-muted-foreground/40"}`} aria-hidden="true" />
      <span className={showText ? "" : "sr-only"}>{label}</span>
    </span>
  );
}

export default StatusDot;
