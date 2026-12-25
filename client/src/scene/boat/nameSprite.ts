import * as THREE from 'three'

export function makeNameSprite(text: string, y = 17.2, width = 7.2) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) paintName(ctx, text)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false })
  const sprite = new THREE.Sprite(material)
  sprite.position.set(0, y, 0.4)
  sprite.scale.set(width, width / 4, 1)
  sprite.renderOrder = 2
  return sprite
}

export function retitle(sprite: THREE.Sprite, text: string) {
  const material = sprite.material as THREE.SpriteMaterial
  const canvas = material.map?.image as HTMLCanvasElement | undefined
  const ctx = canvas?.getContext('2d')
  if (!ctx) return
  paintName(ctx, text)
  if (material.map) material.map.needsUpdate = true
}

function paintName(ctx: CanvasRenderingContext2D, text: string) {
  ctx.clearRect(0, 0, 256, 64)
  ctx.font = '600 28px Segoe UI, sans-serif'
  const label = text.slice(0, 16) || 'Sailor'
  const width = Math.min(236, ctx.measureText(label).width + 28)
  const x = (256 - width) / 2
  ctx.fillStyle = 'rgba(8, 18, 30, 0.66)'
  fillRound(ctx, x, 12, width, 40, 10)
  ctx.fillStyle = '#e8eef4'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 128, 32)
}

function fillRound(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
  ctx.fill()
}

export function disposeNameSprite(sprite: THREE.Sprite) {
  sprite.material.map?.dispose()
  sprite.material.dispose()
}
