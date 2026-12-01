declare module 'gifenc' {
  type Rgb = number[][]
  export function quantize(rgba: Uint8Array, maxColors: number): Rgb
  export function applyPalette(rgba: Uint8Array, colors: Rgb): Uint8Array
  export function GIFEncoder(): {
    writeFrame(index: Uint8Array, width: number, height: number, options: {
      palette: Rgb; delay: number; repeat?: number; transparent?: boolean; transparentIndex?: number; dispose?: number
    }): void
    finish(): void
    bytes(): Uint8Array<ArrayBuffer>
  }
}
