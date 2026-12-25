export function edgeCross(ox: number, oz: number, ax: number, az: number, bx: number, bz: number) {
  return (ax - ox) * (bz - oz) - (az - oz) * (bx - ox)
}

export function distPointSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const abx = bx - ax
  const abz = bz - az
  const len2 = abx * abx + abz * abz
  let t = 0
  if (len2 > 1e-12) t = Math.min(1, Math.max(0, ((px - ax) * abx + (pz - az) * abz) / len2))
  const dx = ax + abx * t - px
  const dz = az + abz * t - pz
  return Math.hypot(dx, dz)
}
