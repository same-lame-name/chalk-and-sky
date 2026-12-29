import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";

export default function NotFound() {
	return (
		<div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--board)] px-6 text-center text-[var(--chalk)]">
			<h1 className="lh-title text-[var(--chalk)]">This room isn&apos;t here.</h1>
			<p className="lh-prose mt-3 max-w-md text-[var(--dust)]">
				The lesson or page you&apos;re looking for may have been moved or removed.
			</p>
			<Link
				href="/"
				className="mt-6 inline-flex h-10 items-center gap-2 rounded-full bg-[var(--ink)] px-5 font-ui text-sm font-medium text-[var(--on-ink)] transition-opacity hover:opacity-90"
			>
				<ArrowLeftIcon className="size-4" aria-hidden="true" />
				<span>Back home</span>
			</Link>
		</div>
	);
}
