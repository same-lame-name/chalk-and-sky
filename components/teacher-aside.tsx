import { THINKING_PHRASES } from "@/src/core";

/**
 * TEACHER ASIDES (editorial / showcase whispers & retry copy).
 *
 * Runtime transcript tool & job activity migrated onto `<BoardActivityRow />`
 * and `src/core/classroom-phrases.ts` in Initiative 19 (retiring duplicated
 * `toolAside()` and `asideGroupKey()`).
 */

/** The retry line: a tool errored back to the agent, which will retry. */
export const RETRY_ASIDE = THINKING_PHRASES.retryAside;

export function TeacherAside({ children, testId }: { children: React.ReactNode; testId?: string }) {
	return (
		<p
			data-testid={testId}
			data-teacher-aside=""
			className="my-0 lh-aside"
		>
			({children})
		</p>
	);
}
