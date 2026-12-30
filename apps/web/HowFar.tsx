/**
 * How far a project is on its way, once that takes long (PH-179). A screen reader hears each quarter
 * and not every step. It can read the bar whenever it wants.
 */
export function HowFar({ percent, label }: { percent: number | undefined; label: string }) {
  const quarter = Math.floor((percent ?? 0) / 25) * 25;
  return (
    <>
      {percent !== undefined && (
        <span className="how-far">
          <progress max={100} value={percent} aria-label={label} />
          <span aria-hidden="true">{percent}%</span>
        </span>
      )}
      {/* Always there, so that what comes into it is said. */}
      <span className="sr-only" role="status">
        {quarter > 0 && `${label}, ${quarter}%`}
      </span>
    </>
  );
}
