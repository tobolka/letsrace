/** The discipline stripe stays in the same gutter in every race view. */
export function RaceAccent({ color }: { color: string }) {
  return <span aria-hidden className="race-row-edge" style={{ background: color }} />;
}
