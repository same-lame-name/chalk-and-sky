"use client";

import { BoardActivityDrawer, BoardActivityRow } from "@/components/board-activity-row";
import { ClassroomText } from "./classroom-text";
import { VOICE } from "./teacher-voice";

/**
 * The graph-context card (owner, 2026-10-04; unified onto `<BoardActivityRow />`
 * + `<BoardActivityDrawer />` in Initiative 19):
 * The session's map pick — message[0] of a session started with propositions
 * picked from Your Sky. Collapsed by default using the unified Tier 3 grammar
 * (`From your Sky · N ideas · M connections`), expanding into `.lh-drawer-prose`.
 */

/** The graph-context marker's details (native-messages.ts). */
export interface GraphContextData {
	propositions: { id: string; name: string; statement: string }[];
	chains: string[];
}

export function GraphContextCard({ data }: { data: GraphContextData }) {
	const { propositions = [], chains = [] } = data ?? {};
	const meta = `${VOICE.knowledge.skyContextIdeas(propositions.length)}${
		chains.length > 0 ? ` · ${VOICE.knowledge.skyContextConnections(chains.length)}` : ""
	}`;

	return (
		<BoardActivityRow
			state="expandable"
			testId="graph-context-card"
			buttonTestId="graph-context-toggle"
			label={VOICE.knowledge.skyContextTitle}
			meta={meta}
		>
			<BoardActivityDrawer testId="graph-context-body" className="space-y-2.5">
				<div className="space-y-2">
					{propositions.map((p) => (
						<div key={p.id} data-testid={`graph-context-prop-${p.id}`} className="lh-prose">
							<span className="font-medium text-[var(--chalk)]">
								<ClassroomText variant="inline">{p.name}</ClassroomText>
							</span>
							<span className="text-[var(--chalk-soft)]">
								{" "}— <ClassroomText variant="inline">{p.statement}</ClassroomText>
							</span>
						</div>
					))}
				</div>
				{chains.length > 0 && (
					<div className="border-t border-[var(--line)] pt-2">
						<div className="mb-1 font-ui text-xs font-medium text-[var(--dust)]">
							{VOICE.knowledge.skyContextConnectionsHeading}
						</div>
						<div className="space-y-1">
							{chains.map((c, i) => (
								<div key={i} className="lh-prose text-[var(--chalk-soft)]">
									<ClassroomText variant="inline">{c}</ClassroomText>
								</div>
							))}
						</div>
					</div>
				)}
			</BoardActivityDrawer>
		</BoardActivityRow>
	);
}
