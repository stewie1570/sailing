import { useMemo, useSyncExternalStore } from 'react'

/** Matches the phone helm layout in index.css. */
export const PHONE_HELM = '(max-width: 500px), (max-height: 500px) and (max-width: 950px)'

export function useMediaQuery(query: string) {
  const store = useMemo(() => {
    const media = typeof window === 'undefined' ? null : window.matchMedia(query)
    return {
      matches: () => media?.matches ?? false,
      subscribe: (notify: () => void) => {
        if (!media) return () => {}
        if (!media.addEventListener) {
          media.addListener(notify)
          return () => media.removeListener(notify)
        }
        media.addEventListener('change', notify)
        return () => media.removeEventListener('change', notify)
      },
    }
  }, [query])
  return useSyncExternalStore(store.subscribe, store.matches, () => false)
}
