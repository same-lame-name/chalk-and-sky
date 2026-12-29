import { NewCurriculumRoom } from "@/components/curricula/new-curriculum-room";
import { hasAnyGraphNodes, readSettingsRecordCached } from "@/src/server";
import { slotsConfigured } from "@/src/core";

export const dynamic = "force-dynamic";

export default function NewCurriculumPage() {
	const record = readSettingsRecordCached();
	return (
		<NewCurriculumRoom
			initialConfigured={slotsConfigured(record?.models)}
			initialModels={record?.models}
			initialCurricula={record?.curricula}
			hasSkyIdeas={hasAnyGraphNodes()}
		/>
	);
}
