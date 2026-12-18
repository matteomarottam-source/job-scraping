import {
  Building2, Car, Clapperboard, Code2, Factory, Gamepad2, HeartPulse, Landmark, Leaf, Music, Presentation,
  Rocket, Shapes, ShoppingBag, Sparkles, Trophy, type LucideIcon,
} from 'lucide-react'

/** Icon and pastel "key" colour of each industry in the Stadio palette. */
export const SECTOR_STYLE: Record<string, { icon: LucideIcon; color: string }> = {
  sports: { icon: Trophy, color: '#ffb38a' },
  music: { icon: Music, color: '#d7cdfb' },
  film: { icon: Clapperboard, color: '#ffc2d1' },
  gaming: { icon: Gamepad2, color: '#9ad1ff' },
  ai: { icon: Sparkles, color: '#ffd166' },
  tech: { icon: Code2, color: '#cfe3ff' },
  finance: { icon: Landmark, color: '#bfe8d4' },
  consulting: { icon: Presentation, color: '#ecd9c3' },
  mobility: { icon: Car, color: '#ffe3a3' },
  aerospace: { icon: Rocket, color: '#b9c7ff' },
  energy: { icon: Leaf, color: '#d4f0b0' },
  health: { icon: HeartPulse, color: '#ffc9c2' },
  consumer: { icon: ShoppingBag, color: '#ffd9c2' },
  industry: { icon: Factory, color: '#e6ddce' },
  public: { icon: Building2, color: '#c8eef0' },
  other: { icon: Shapes, color: '#f1e6d4' },
}
export const sectorStyle = (sector: string) => SECTOR_STYLE[sector] ?? SECTOR_STYLE.other

