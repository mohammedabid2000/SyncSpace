interface AvatarProps {
  src?: string;
  name: string;
  /** Sets the size (and text size for the letter), e.g. "size-10 text-sm". */
  className?: string;
}

// Round profile picture. Without a photo, shows the first letter of the name (default avatar).
function Avatar({ src, name, className = "size-10 text-sm" }: AvatarProps) {
  return src ? (
    <img src={src} alt="" className={`shrink-0 rounded-full object-cover ${className}`} />
  ) : (
    <div className={`flex shrink-0 items-center justify-center rounded-full bg-accent font-medium uppercase text-secondary ${className}`}>
      {name.charAt(0)}
    </div>
  );
}

export default Avatar;
