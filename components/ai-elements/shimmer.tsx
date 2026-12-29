"use client";

import { usePrefersReducedMotion } from "@/components/motion";
import { cn } from "@/lib/utils";
import type { CSSProperties, ElementType } from "react";
import { memo, useEffect, useMemo, useState } from "react";

function useDocumentHidden(): boolean {
	const [hidden, setHidden] = useState(false);

	useEffect(() => {
		if (typeof document === "undefined") return;
		const sync = () => setHidden(Boolean(document.hidden));
		sync();
		document.addEventListener("visibilitychange", sync);
		return () => document.removeEventListener("visibilitychange", sync);
	}, []);

	return hidden;
}

export interface TextShimmerProps {
	children: string;
	as?: ElementType;
	className?: string;
	duration?: number;
	spread?: number;
}

const ShimmerComponent = ({
	children,
	as: Component = "p",
	className,
	duration = 2,
	spread = 2,
}: TextShimmerProps) => {
	const reduced = usePrefersReducedMotion();
	const hidden = useDocumentHidden();
	const paused = reduced || hidden;

	const dynamicSpread = useMemo(
		() => (children?.length ?? 0) * spread,
		[children, spread],
	);

	if (paused) {
		return (
			<Component
				data-shimmer-paused=""
				className={cn("relative inline-block text-muted-foreground", className)}
			>
				{children}
			</Component>
		);
	}

	return (
		<Component
			className={cn("lh-shimmer-text relative inline-block", className)}
			style={
				{
					"--spread": `${dynamicSpread}px`,
					"--shimmer-dur": `${duration}s`,
				} as CSSProperties
			}
		>
			{children}
		</Component>
	);
};

export const Shimmer = memo(ShimmerComponent);
