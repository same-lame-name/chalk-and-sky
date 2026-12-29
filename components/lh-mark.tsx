/**
 * BrandMark — the Chalk & Sky mark: a three-star constellation rising above a
 * gentle chalk horizon stroke, rendered in `currentColor` (`--ink` in the
 * classroom rail and drawer).
 */
export function BrandMark({ className = "" }: { className?: string }) {
	return (
		<svg
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.55}
			strokeLinecap="round"
			strokeLinejoin="round"
			className={className}
			aria-hidden="true"
		>
			<circle cx="5.5" cy="11.5" r="2" />
			<circle cx="12" cy="5.8" r="2.5" />
			<circle cx="18.5" cy="9.5" r="2.1" />
			<path d="M7 10.2 10.1 7.45M14.2 7.05 16.7 8.45M4 18.8Q12 16.4 20 18.8" />
		</svg>
	);
}

/** Compatibility alias so legacy callers render the constellation mark too. */
export const LhMark = BrandMark;
