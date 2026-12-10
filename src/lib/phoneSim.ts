// The phone simulator (IKE-291): the sizes of the two simulated devices and the zoom that fits one in the window.
export type Platform = "ios" | "android";

export const DEVICES: Record<Platform, { name: string; width: number; height: number }> = {
  ios: { name: "iPhone 15", width: 393, height: 852 },
  android: { name: "Pixel 8", width: 412, height: 915 },
};

/** The zoom at which a device of `width` x `height` fits `availW` x `availH`: never above 1, never below 0.25 (the host's own limit). */
export function fitZoom(device: { width: number; height: number }, availW: number, availH: number): number {
  const z = Math.min(1, availW / device.width, availH / device.height);
  return Number.isFinite(z) ? Math.max(0.25, Math.round(z * 100) / 100) : 1;
}
