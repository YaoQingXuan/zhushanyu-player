export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00'
  }
  const totalSeconds = Math.floor(seconds)
  const hrs = Math.floor(totalSeconds / 3600)
  const mins = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60

  const mm = String(mins).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')

  if (hrs > 0) {
    return `${hrs}:${mm}:${ss}`
  }
  return `${mm}:${ss}`
}
