interface LtxLogoProps {
  className?: string
}

export function LtxLogo({ className = "h-6" }: LtxLogoProps) {
  return (
    <span
      className={`inline-flex items-center font-semibold tracking-tight ${className}`}
      aria-label="StoriaCut"
    >
      StoriaCut
    </span>
  )
}
