import React from 'react'

interface SpectrumMiniMeterProps {
  isPlaying: boolean
}

/**
 * Restrained luminous breathing dot (replaces Stage 1/2 bar columns — strictly zero bouncing bars
 * and zero rAF overhead, matching Stage 3 "严禁做成跳动彩柱" aesthetic standard).
 */
export const SpectrumMiniMeter: React.FC<SpectrumMiniMeterProps> = ({ isPlaying }) => {
  return (
    <span className="relative flex h-2 w-2 items-center justify-center">
      {isPlaying && (
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/50 opacity-60" />
      )}
      <span
        className={`relative inline-flex h-1.5 w-1.5 rounded-full transition-opacity duration-300 ${
          isPlaying ? 'bg-white/90 opacity-100' : 'bg-white/45 opacity-55'
        }`}
      />
    </span>
  )
}
