import type { ReactNode } from 'react'

export function FieldGuideLayout({ eyebrow, title, intro, children }: {
  eyebrow: string
  title: string
  intro: string
  children: ReactNode
}) {
  return (
    <article className="mx-auto max-w-[1000px] px-6 py-14 sm:py-20 lg:px-10">
      <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-olive">{eyebrow}</p>
      <h1 className="font-display text-5xl uppercase leading-[0.9] text-cream sm:text-7xl">{title}</h1>
      <p className="mt-6 max-w-3xl text-lg leading-relaxed text-mist">{intro}</p>
      <div className="mt-10 space-y-10 text-mist">{children}</div>
    </article>
  )
}

export function GuideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 font-display text-3xl uppercase text-cream">{title}</h2>
      <div className="space-y-3 leading-relaxed">{children}</div>
    </section>
  )
}
