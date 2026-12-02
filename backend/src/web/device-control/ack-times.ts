/**
 * When the backend last received each board's LED ACK (ms since epoch), for the measuring mode
 * /app/?do-tre=1 (G1): the owner's live snapshot carries it as `ledAckAt`, the page records how long
 * until it painted it. In memory only; written by DeviceControlService.setLed when the ACK arrives.
 */
const lastLedAck = new Map<string, number>();

export function recordLedAck(deviceId: string, at = Date.now()) {
  lastLedAck.set(deviceId, at);
}

export function ledAckView(deviceId: string): { ledAckAt: string | null } {
  const at = lastLedAck.get(deviceId);
  return { ledAckAt: at === undefined ? null : new Date(at).toISOString() };
}
