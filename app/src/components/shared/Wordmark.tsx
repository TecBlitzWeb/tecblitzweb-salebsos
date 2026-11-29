import clsx from 'clsx'
import { TecblitzLogo } from './TecblitzLogo'

interface WordmarkProps {
  subtitle: string
  /**
   * 'label' is the small-caps app name under the logo (e.g. "Sales OS"), set
   * in Michroma like the brand's tagline. 'plain' is for dynamic text like a
   * page title, which shouldn't be forced into uppercase tracking.
   */
  subtitleVariant?: 'label' | 'plain'
}

/**
 * The official TECBLITZ logo (vector, never retyped) with the app name set as
 * live text beneath it — Guidelines §3: below 400 px of logo width, text under
 * the logo is set as live Michroma, not as part of the artwork.
 */
export function Wordmark({ subtitle, subtitleVariant = 'plain' }: WordmarkProps) {
  return (
    <div className="flex flex-col gap-1.5 leading-tight">
      <TecblitzLogo width={subtitleVariant === 'label' ? 150 : 120} />
      <div
        className={clsx(
          'text-2xs',
          subtitleVariant === 'label'
            ? 'font-label uppercase tracking-[0.18em] text-text-muted'
            : 'tracking-[0.04em] text-text-subtle'
        )}
      >
        {subtitle}
      </div>
    </div>
  )
}
