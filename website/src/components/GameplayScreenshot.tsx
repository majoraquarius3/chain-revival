import { useId, useRef } from 'react'

export function GameplayScreenshot({ source, title, alt, caption, width, height }: {
  source: string
  title: string
  alt: string
  caption: string
  width: number
  height: number
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  return (
    <figure className="overflow-hidden border border-cream/15 bg-black/30">
      <button
        ref={trigger}
        type="button"
        aria-label={`Enlarge screenshot: ${title}`}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-olive"
      >
        <img src={source} alt={alt} width={width} height={height} className="block h-auto max-h-[28rem] w-full object-contain" loading="lazy" decoding="async" />
      </button>
      <figcaption className="border-t border-cream/15 px-4 py-3 text-sm leading-relaxed">
        <span className="block font-semibold text-cream">{title}</span>
        <span>{caption}</span>
      </figcaption>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[min(96vw,90rem)] max-w-none overflow-auto overscroll-contain border border-cream/25 bg-field text-cream shadow-2xl backdrop:bg-black/85"
        onClose={() => trigger.current?.focus({ preventScroll: true })}
        onClick={event => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <div>
          <div className="flex items-center justify-between gap-4 border-b border-cream/15 px-4 py-2">
            <h2 id={titleId} className="text-base font-semibold">{title}</h2>
            <button
              type="button"
              autoFocus
              onClick={() => dialog.current?.close()}
              className="min-h-11 shrink-0 border border-cream/30 px-3 text-sm hover:border-olive focus-visible:outline-2 focus-visible:outline-olive"
            >
              Close
            </button>
          </div>
          <img src={source} alt={alt} width={width} height={height} className="block h-auto max-h-[calc(100dvh-7rem)] w-full object-contain" loading="lazy" decoding="async" />
        </div>
      </dialog>
    </figure>
  )
}
