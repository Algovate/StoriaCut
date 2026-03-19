import { useStoriaImageUrl } from '../../lib/storia-image'

export function CharacterSheetImage(
  { url, name, onClick, className = '', fitContainer = false }:
  { url: string; name: string; onClick?: () => void; className?: string; fitContainer?: boolean }
) {
  const src = useStoriaImageUrl(url)
  if (!src) {
    return (
      <div className={`rounded-2xl border border-dashed border-zinc-700 px-4 py-6 text-center bg-zinc-950/35 text-xs text-zinc-500 ${className}`}>
        Loading...
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`block w-full rounded-2xl overflow-hidden border border-zinc-700 hover:border-zinc-500 transition-all duration-200 hover:shadow-[0_0_0_1px_rgba(59,130,246,0.35)] bg-zinc-950 ${
        fitContainer ? 'h-full flex items-center justify-center' : ''
      } ${className}`}
    >
      <img
        src={src}
        alt={`${name} sheet`}
        className={fitContainer ? 'h-full w-full object-contain' : 'w-full max-h-[60vh] object-contain'}
      />
    </button>
  )
}
