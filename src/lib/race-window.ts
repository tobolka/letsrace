/** The spacers and mounted rows always add up to the entire scroll height. */
export function raceWindow(count: number, top: number, viewport: number, height: number) {
  const size = Math.max(1, Math.ceil(viewport / height));
  const first = Math.max(0, Math.min(count - 1, Math.floor(top / height)));
  const buffer = 12;
  const start = count <= 80 ? 0 : Math.max(0, first - buffer);
  const end = count <= 80 ? count : Math.min(count, first + size + buffer + 1);
  return { first, start, end, before: start * height, after: (count - end) * height };
}
export type RaceWindow = ReturnType<typeof raceWindow>;
