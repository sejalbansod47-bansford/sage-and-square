import type { Point } from './art'

type Contact = { start: Point; current: Point }
type Metrics = Point & { distance: number }
type Gesture = {
  start: number; peak: number; moved: boolean; released: boolean; interrupted: boolean
  contacts: Map<number, Contact>; pair?: Metrics
}

function metrics(contacts: Map<number, Contact>): Metrics {
  const [a, b] = [...contacts.values()].map(item => item.current)
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) }
}

const moved = (start: Point, end: Point) => Math.hypot(end.x - start.x, end.y - start.y) > 8

export class CanvasTouches {
  private active?: Gesture
  private readonly palms = new Set<number>()

  reset() { this.active = undefined; this.palms.clear() }

  down(id: number, point: Point, width: number, height: number, now: number) {
    if (Math.max(width, height) >= 40) {
      this.palms.add(id)
      if (this.active) this.active.interrupted = true
      return false
    }
    const active: Gesture = this.active ??= { start: now, peak: 0, moved: false, released: false, interrupted: false, contacts: new Map() }
    if (active.released || this.palms.size) active.interrupted = true
    active.contacts.set(id, { start: point, current: point })
    active.peak = Math.max(active.peak, active.contacts.size)
    if (active.peak === 2 && active.contacts.size === 2) active.pair = metrics(active.contacts)
    return true
  }

  move(id: number, point: Point) {
    const active = this.active, contact = active?.contacts.get(id)
    if (!active || !contact) return
    contact.current = point
    if (moved(contact.start, point)) active.moved = true
    if (!active.released && active.peak === 2 && active.moved && active.pair) {
      const previous = active.pair
      const next = active.pair = metrics(active.contacts)
      return { previous, next }
    }
  }

  up(id: number, point: Point, cancelled: boolean, now: number) {
    if (this.palms.delete(id)) return
    const active = this.active, contact = active?.contacts.get(id)
    if (!active || !contact) return
    active.released = true
    if (cancelled || moved(contact.start, point)) active.moved = true
    active.contacts.delete(id)
    if (active.contacts.size) return
    this.active = undefined
    if (!active.interrupted && !active.moved && now - active.start < 350) {
      if (active.peak === 2) return 'undo'
      if (active.peak === 3) return 'redo'
    }
  }
}
