// Compress delivery into two minutes for the simulator. ETA is still in real minutes.
export function statusAt(elapsedMs: number, cancelled: boolean) {
  if (cancelled) return 'CANCELLED';
  if (elapsedMs >= 120_000) return 'DELIVERED';
  if (elapsedMs >= 90_000) return 'OUT_FOR_DELIVERY';
  if (elapsedMs >= 45_000) return 'PREPARING';
  if (elapsedMs >= 15_000) return 'ACCEPTED';
  return 'PLACED';
}
