import { useEffect, useState } from 'react'
import { msUntilNextLocalMidnight, startOfLocalDay } from '@shared/dsh-time'

export {
  LIVE_RUN_CLOCK_INTERVAL_MS,
  formatMessageClock,
  formatRunDuration,
  formatRunDurationText,
  getReasoningPreview,
  msUntilNextLocalMidnight,
  startOfLocalDay,
  type RunDurationPart
} from '@shared/dsh-time'

/**
 * React hook returning the current local calendar day epoch, automatically
 * rolling over at local midnight so message timestamps stay accurate.
 */
export function useCalendarDay(): number {
  const [day, setDay] = useState(() => startOfLocalDay(Date.now()))
  useEffect(() => {
    const timer = setTimeout(() => {
      setDay(startOfLocalDay(Date.now()))
    }, msUntilNextLocalMidnight(Date.now()))
    return () => clearTimeout(timer)
  }, [day])
  return day
}
