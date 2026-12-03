/**
 * When the backend last received each board's LED on/off ACK (ms since epoch). The owner's live
 * snapshot carries it as `ledAckAt`: the card Đèn shows it as "Lần đổi gần nhất" and the measuring
 * mode /app/?do-tre=1 (G1) records how long until the page painted it. Written by
 * DeviceControlService from the gateway's LED ACK hook (button, schedule, rule, voice, typed text),
 * stored in web_led_acks (LG2) and restored when the backend starts.
 */
const lastLedAck = new Map<string, number>();

export function recordLedAck(deviceId: string, at = Date.now()) {
  lastLedAck.set(deviceId, at);
}

/** Stored times read at start; a newer time already in memory wins. */
export function restoreLedAcks(rows: Array<{ deviceId: string; at: number }>) {
  for (const row of rows) {
    if (!Number.isFinite(row.at)) continue;
    if ((lastLedAck.get(row.deviceId) ?? -Infinity) < row.at) lastLedAck.set(row.deviceId, row.at);
  }
}

export function ledAckView(deviceId: string): { ledAckAt: string | null } {
  const at = lastLedAck.get(deviceId);
  return { ledAckAt: at === undefined ? null : new Date(at).toISOString() };
}
