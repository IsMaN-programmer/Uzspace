export function displayReflectance(value: number) {
  return Math.round(255 * Math.min(1, Math.max(0, (value - 180) / 3140)) ** 0.88);
}
