import {
  Bed,
  Briefcase,
  Clock,
  Coffee,
  Film,
  Gamepad2,
  Lamp,
  Monitor,
  Moon,
  Power,
  Sparkles,
  Sun,
  Tv,
  Workflow,
  Zap,
} from 'lucide-preact'
import type { SceneIcon } from './domain'

export function SceneIconGlyph({
  icon,
  fallback = 'sparkles',
}: {
  icon?: SceneIcon
  fallback?: 'sparkles' | 'workflow'
}) {
  switch (icon ?? fallback) {
    case 'monitor':
      return <Monitor />
    case 'tv':
      return <Tv />
    case 'lamp':
      return <Lamp />
    case 'sun':
      return <Sun />
    case 'moon':
      return <Moon />
    case 'coffee':
      return <Coffee />
    case 'film':
      return <Film />
    case 'gamepad':
      return <Gamepad2 />
    case 'power':
      return <Power />
    case 'bed':
      return <Bed />
    case 'briefcase':
      return <Briefcase />
    case 'zap':
      return <Zap />
    case 'clock':
      return <Clock />
    case 'workflow':
      return <Workflow />
    default:
      return <Sparkles />
  }
}
