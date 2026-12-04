import { ShaderLib } from 'three'
import { describe, expect, it } from 'vitest'
import { PLANK_TEXTURE, paintPlanks, plankVertexShader } from './planks'

describe('dock planks', () => {
  it('keeps the board joints darker than the wood', () => {
    const { width, height, planks } = PLANK_TEXTURE
    const data = new Uint8ClampedArray(width * height * 4)
    paintPlanks(data, width, height)
    const plankHeight = height / planks
    let seam = 0
    let board = 0
    let seamCount = 0
    let boardCount = 0
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = data[(y * width + x) * 4]
        if (y % plankHeight === 0) {
          seam += value
          seamCount++
        } else if (y % plankHeight === 4) {
          board += value
          boardCount++
        }
      }
    }
    expect(seam / seamCount).toBeLessThan((board / boardCount) * 0.7)
  })

  it('staggers the butt joints so they do not run the length of the dock', () => {
    const { width, height, planks } = PLANK_TEXTURE
    const data = new Uint8ClampedArray(width * height * 4)
    paintPlanks(data, width, height)
    const plankHeight = height / planks
    const at = (y: number, x: number) => data[(y * width + x) * 4]
    expect(at(4, 0)).toBeLessThan(at(4, 24))
    expect(at(plankHeight + 4, 0)).toBeGreaterThan(at(plankHeight + 4, width / 2))
  })

  it('patches the lambert vertex shader the docks compile', () => {
    const source = ShaderLib.lambert.vertexShader
    const patched = plankVertexShader(source)
    expect(patched).toContain('instanceMatrix')
    expect(patched).toContain('vMapUv')
    expect(patched).not.toBe(source)
    expect(() => plankVertexShader('void main() {}')).toThrow(/anchor/)
  })
})
