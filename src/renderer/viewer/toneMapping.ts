// 0.5.1: the tone-mapping options offered in the Rendering panel, in one
// place. The <select> in index.html lists the same keys in the same order.
import {
  ACESFilmicToneMapping,
  CineonToneMapping,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  type ToneMapping,
} from 'three'

export interface ToneMappingOption {
  key: string
  label: string
  mapping: ToneMapping
}

export const TONE_MAPPING_OPTIONS: readonly ToneMappingOption[] = [
  // 'none' was called 'neutral' before 0.5.1; it never meant Khronos PBR Neutral.
  { key: 'none', label: 'None', mapping: NoToneMapping },
  { key: 'linear', label: 'Linear', mapping: LinearToneMapping },
  // 'cineon' was keyed 'sgi' and labelled "sRGB" before 0.5.1.
  { key: 'cineon', label: 'Cineon', mapping: CineonToneMapping },
  { key: 'aces', label: 'ACES', mapping: ACESFilmicToneMapping },
  { key: 'pbr-neutral', label: 'PBR Neutral', mapping: NeutralToneMapping },
]

// 0.6.0: Khronos PBR Neutral is the shipped default (it was ACES in 0.5.x).
export const DEFAULT_TONE_MAPPING_KEY = 'pbr-neutral'

/** The three.js constant for an option key; an unknown key falls back to ACES. */
export function toneMappingFor(key: string): ToneMapping {
  const option = TONE_MAPPING_OPTIONS.find((o) => o.key === key)
  return option ? option.mapping : ACESFilmicToneMapping
}
