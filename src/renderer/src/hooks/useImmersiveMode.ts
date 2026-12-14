import { useCallback, useEffect, useRef, useState } from 'react'

export interface ImmersiveModeController {
  isImmersive: boolean
  setImmersiveManual: (immersive: boolean) => void
}

/**
 * Zero-distraction immersive state hook:
 * - Enters immersive mode after `idleMs` (3000ms) of pointer/keyboard stillness
 *   when `disabled` (e.g. playlist drawer open) is false.
 * - Supports explicit immediate entry/exit via `setImmersiveManual` for the `F`
 *   fullscreen pure-immersive shortcut without listener conflicts.
 */
export function useImmersiveMode(disabled: boolean, idleMs = 3000): ImmersiveModeController {
  const [isImmersive, setIsImmersive] = useState(false)
  const isImmersiveRef = useRef(false)
  const disabledRef = useRef(disabled)
  const isPointerDownRef = useRef(false)
  const timerRef = useRef<number | null>(null)

  disabledRef.current = disabled

  const clearIdleTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleIdleTimer = useCallback((): void => {
    clearIdleTimer()
    if (disabledRef.current || isPointerDownRef.current) return

    timerRef.current = window.setTimeout(() => {
      if (!disabledRef.current && !isPointerDownRef.current && !isImmersiveRef.current) {
        isImmersiveRef.current = true
        setIsImmersive(true)
      }
    }, idleMs)
  }, [clearIdleTimer, idleMs])

  const setImmersiveManual = useCallback(
    (next: boolean): void => {
      clearIdleTimer()
      isImmersiveRef.current = next
      setIsImmersive(next)
      if (!next) {
        scheduleIdleTimer()
      }
    },
    [clearIdleTimer, scheduleIdleTimer]
  )

  useEffect(() => {
    const wakeUp = (): void => {
      if (isImmersiveRef.current) {
        isImmersiveRef.current = false
        setIsImmersive(false)
      }
      scheduleIdleTimer()
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      // Allow 'F' shortcut to control pure-immersive entry/exit deterministically
      if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        return
      }
      wakeUp()
    }

    const onPointerDown = (): void => {
      isPointerDownRef.current = true
      wakeUp()
    }

    const onPointerUp = (): void => {
      isPointerDownRef.current = false
      wakeUp()
    }

    if (disabled) {
      clearIdleTimer()
      if (isImmersiveRef.current) {
        isImmersiveRef.current = false
        setIsImmersive(false)
      }
    } else if (!isImmersiveRef.current) {
      scheduleIdleTimer()
    }

    window.addEventListener('mousemove', wakeUp, { passive: true })
    window.addEventListener('mousedown', onPointerDown, { passive: true })
    window.addEventListener('mouseup', onPointerUp, { passive: true })
    window.addEventListener('wheel', wakeUp, { passive: true })
    window.addEventListener('keydown', onKeyDown, { passive: true })
    window.addEventListener('touchstart', wakeUp, { passive: true })

    return () => {
      clearIdleTimer()
      window.removeEventListener('mousemove', wakeUp)
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('mouseup', onPointerUp)
      window.removeEventListener('wheel', wakeUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('touchstart', wakeUp)
    }
  }, [disabled, clearIdleTimer, scheduleIdleTimer])

  return { isImmersive, setImmersiveManual }
}
