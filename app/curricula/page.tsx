import { redirect } from "next/navigation";
import { listCurricula } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * `/curricula` smart entry: opens the most recent active (or draft) curriculum,
 * or lands cleanly in the sessionless `/curricula/new` room when none exist.
 * Browsing & switching curricula lives in the unified left `SessionsSidebar`
 * sheet (`RoomRail` -> Curricula), matching Lessons & Practice.
 */
export default function CurriculaPage() {
	const curricula = listCurricula();
	const mostRecent = curricula[0];
	if (mostRecent) {
		redirect(`/curricula/${mostRecent.id}`);
	}
	redirect("/curricula/new");
}
