"use client";

import { usePathname, useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { notifyNavigationPending } from "@/components/navigation-pending";
import { Button } from "@/components/ui/button";

/**
 * Classroom-voiced Next.js App Router error boundary.
 * Keeps the default surface calm and jargon-free while offering a quiet
 * collapsed details toggle so packaged desktop builds stay diagnosable.
 */
export default function GlobalRouteError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	const router = useRouter();
	const pathname = usePathname();
	const caughtPathnameRef = useRef(pathname);
	const [detailsOpen, setDetailsOpen] = useState(false);

	useEffect(() => {
		console.error("[chalk-and-sky] route boundary caught error:", error);
	}, [error]);

	// If the user navigates to another route (via sidebar, browser history, or Return Home)
	// while a higher-level error boundary is active, clear the boundary once the route changes.
	useEffect(() => {
		if (pathname !== caughtPathnameRef.current) {
			caughtPathnameRef.current = pathname;
			reset();
		}
	}, [pathname, reset]);

	const handleReturnHome = () => {
		if (!pathname || pathname === "/") {
			startTransition(() => {
				reset();
				router.refresh();
			});
			return;
		}
		notifyNavigationPending("/");
		router.push("/");
	};

	const summary = error?.message?.trim() || "Unexpected room error";

	return (
		<main
			role="alert"
			className="flex min-h-dvh flex-col items-center justify-center bg-[var(--board)] px-6 py-12 text-center text-[var(--chalk)]"
		>
			<div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--board-raised)] p-6">
				<h1 className="font-title text-2xl tracking-tight text-[var(--chalk)]">
					Something interrupted this room
				</h1>
				<p className="font-prose text-sm leading-relaxed text-[var(--dust)]">
					Your saved lessons and notes are safe. Try reopening this view, or head back to the desk.
				</p>
				<div className="flex flex-wrap items-center justify-center gap-2 pt-2">
					<Button type="button" size="sm" onClick={reset}>
						Try again
					</Button>
					<Button type="button" variant="outline" size="sm" onClick={handleReturnHome}>
						Return Home
					</Button>
				</div>
				<div className="border-t border-[var(--line)]/60 pt-3 text-left">
					<button
						type="button"
						aria-expanded={detailsOpen}
						onClick={() => setDetailsOpen((v) => !v)}
						className="inline-flex cursor-pointer items-center gap-1 font-ui text-xs text-[var(--dust)] transition-colors hover:text-[var(--chalk)]"
					>
						<ChevronRightIcon
							aria-hidden="true"
							className={`size-3.5 transition-transform duration-150 ${detailsOpen ? "rotate-90" : ""}`}
						/>
						<span>Technical details</span>
					</button>
					{detailsOpen && (
						<pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--board)] p-2.5 font-code text-xs leading-relaxed text-[var(--dust)]">
							{summary}
							{error?.digest ? `\ndigest: ${error.digest}` : ""}
							{error?.stack ? `\n\n${error.stack.split("\n").slice(0, 12).join("\n")}` : ""}
						</pre>
					)}
				</div>
			</div>
		</main>
	);
}
