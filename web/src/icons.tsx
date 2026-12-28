import {
  Bed,
  Briefcase,
  Clock,
  Coffee,
  Film,
  Gamepad2,
  Lamp,
  LampDesk,
  Lightbulb,
  Monitor,
  Moon,
  Plug,
  Power,
  Sparkles,
  Sun,
  Tv,
  Workflow,
  Zap,
} from 'lucide-preact'
import type { SceneIcon } from './domain'
import type { DeviceGlyphKind } from './light'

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

function LinearTubeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="8.5" width="18" height="4.5" rx="2.25" />
      <path d="M7 16.5v1.5M12 16.5v2.5M17 16.5v1.5" />
    </svg>
  )
}

function CeilingDomeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M5 7h14" />
      <path d="M6.5 7a5.5 5.5 0 0 0 11 0" />
      <path d="M9.5 16l-1 2M12 16.5v2.5M14.5 16l1 2" />
    </svg>
  )
}

export function DeviceIconGlyph({ kind }: { kind: DeviceGlyphKind }) {
  switch (kind) {
    case 'tube':
      return <LinearTubeIcon />
    case 'ceiling':
      return <CeilingDomeIcon />
    case 'lamp':
      return <Lamp />
    case 'tv':
      return <Tv />
    case 'monitor':
      return <Monitor />
    case 'usb':
      return <LampDesk />
    case 'plug':
      return <Plug />
    default:
      return <Lightbulb />
  }
}
