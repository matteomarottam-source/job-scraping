import {
  Building2, Car, Clapperboard, Code2, Factory, Gamepad2, HeartPulse, Landmark, Leaf, Music, Presentation,
  Rocket, Shapes, ShoppingBag, Sparkles, Trophy, type LucideIcon,
} from 'lucide-react'

/** Icon and pastel "key" colour of each industry (as the + ÷ × keys of computis.it). */
export const SECTOR_STYLE: Record<string, { icon: LucideIcon; color: string }> = {
  sports: { icon: Trophy, color: '#80ef80' },
  music: { icon: Music, color: '#c9b8f0' },
  film: { icon: Clapperboard, color: '#ffb3c7' },
  gaming: { icon: Gamepad2, color: '#a7d8ff' },
  ai: { icon: Sparkles, color: '#faff99' },
  tech: { icon: Code2, color: '#cfe3ff' },
  finance: { icon: Landmark, color: '#b8f0d8' },
  consulting: { icon: Presentation, color: '#e8d5c4' },
  mobility: { icon: Car, color: '#ffe08a' },
  aerospace: { icon: Rocket, color: '#b9c7ff' },
  energy: { icon: Leaf, color: '#d4f5a6' },
  health: { icon: HeartPulse, color: '#ffc4c4' },
  consumer: { icon: ShoppingBag, color: '#ffd9a8' },
  industry: { icon: Factory, color: '#d9d9d6' },
  public: { icon: Building2, color: '#c8eef0' },
  other: { icon: Shapes, color: '#ececea' },
}
export const sectorStyle = (sector: string) => SECTOR_STYLE[sector] ?? SECTOR_STYLE.other

