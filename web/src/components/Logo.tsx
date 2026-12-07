/** Reindex archival stack mark. Uses currentColor so it follows the active theme. */
export function Logo({ height = 28 }: { height?: number }) {
  return (
    <svg className="logo" viewBox="0 0 24 24" height={height} width={height} aria-hidden="true" focusable="false">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm5 5h8m-8 4h5"
      />
    </svg>
  )
}
