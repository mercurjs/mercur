import { useCallback, useRef } from "react"

export const useIdempotencyKey = () => {
  const current = useRef<{ intent: string; key: string } | null>(null)

  return useCallback((intent: string) => {
    if (current.current?.intent !== intent) {
      current.current = { intent, key: crypto.randomUUID() }
    }
    return current.current.key
  }, [])
}
