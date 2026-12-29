/**
 * THE TEACHER'S VOICE (REVAMP-SPEC §1.3 "own the words", F2). Every line
 * the classroom says lives here, so the voice stays one voice and a cheaper
 * agent never improvises copy inside a component. Items add their keys
 * under their own section; never put teacher copy as a literal in a
 * component.
 *
 * Rules: sentence case; plain, warm, specific; no machinery names (tool,
 * agent, dispatch, model, JSON); a line that repeats on every question is
 * short; never claim what the data can't back (no "mastered", no invented
 * reasons or numbers). Templated lines are functions of real data only.
 *
 * Background-work asides live in components/teacher-aside.tsx (its lookup
 * table predates this file); new asides go there.
 */

/** Single authoritative composer & dock placeholder map across all classroom rooms and states. */
const PLACEHOLDERS = {
	// Home (3 core modes × bare/picked)
	homeLesson: "What do you want to explore?",
	homeLessonPicked: "Add optional instructions, or press Enter to explore…",
	homeCurriculum: "What do you want to learn, and how deep should we go?",
	homeCurriculumPicked: "Add goals or instructions, or press Enter to shape a path…",
	homePractice: "What would you like to practice?",
	homePracticePicked: "Add optional instructions, or press Enter to practice…",
	homeArena: "Start a round, paste a link, or ask for a drill…",
	// Dedicated /chat/new & /curricula/new draft rooms (harmonized with Home)
	newLesson: "What do you want to explore?",
	newPractice: "Name what you want to practice, or paste a problem…",
	newPracticePicked: "Add optional instructions, or press Enter to start…",
	// Active rooms
	activeLesson: "Ask, answer, or steer us somewhere…",
	activePracticeIdle: "Ask about a problem, or ask for another…",
	activePracticeNext: "Ask about that problem, or press Enter for the next one…",
	activePracticeEnded: "Ask a follow-up about this sitting…",
	// Curricula Shaping & Discuss
	draftShaping: "Describe your goals, adjust steps, or drop in study materials…",
	discuss: "Ask about your path, add material, or reshape steps…",
	// Side-Chat (3 states)
	sideChatPassage: "Ask about this passage…",
	sideChatFirst: "Ask a side question…",
	sideChatFollowUp: "Ask a follow-up…",
	// Your Sky (aligned with UI-WS4 SK1)
	skySearch: "Search ideas or drop notes…",
	skyEmpty: "Drop notes here, or import to chart your first ideas…",
	// Question / Practice / Reading Docks
	questionAnswer: "Write your answer…",
	questionNote: "Add a note on your thinking…",
	questionOther: "Type your own answer…",
	practiceDockNote: "Write your answer or thinking…",
	readingThinking: "Whatever comes to mind as you read…",
} as const;

export const VOICE = {
	placeholders: PLACEHOLDERS,

	/** P3: who holds the chalk (the ledge's holder pill and placeholder). */
	ledge: {
		learnerHolds: "The chalk is with you",
		teacherWriting: "Writing…",
		questionOpen: "Answer above, or ask me anything",
		teacherAway: "I'm looking something up",
		listening: "I'm listening",
		placeholder: PLACEHOLDERS.activeLesson,
		practicePlaceholder: PLACEHOLDERS.activePracticeIdle,
	},

	/** Questions (item 1). The framing line under the prompt. */
	framing: {
		probe: "Getting to know what you know.",
		recall: "Recall, in your own words.",
		explain: "Show me in your own words.",
		check: "Quick check, to lock it in.",
		predict: "A bet, not a test. Nothing here is graded.",
		ask: "A question for you.",
		multi: "Pick all that apply.",
		/** Said once, by the teacher, at the start of a probe; not per question. */
		probeOpening: "Before I teach anything, let me see what you already know.",
	},

	question: {
		notSure: "Not sure yet",
		handBack: "Hand back the chalk",
		nudge: "Ask for a nudge",
		yourNote: "your note",
		yourAnswer: "your answer",
		howSure: "how sure?",
		hunch: "a hunch",
		certain: "certain",
		why: "Why",
		hideWhy: "Hide why",
		/** The answered fold line. `choice` is rendered content (markdown). */
		foldRight: (sure?: number) => (sure != null ? `Right, and you were ${sure}% sure.` : "Right."),
		foldNotYet: "Not yet; the answer was",
		foldUnsure: "You weren't sure yet. That's a fine place to start.",
		youCircled: "You circled",
		youWrote: "You wrote",
		srRight: (choice: string, sure?: number) => `Marked right. You chose ${choice}${sure != null ? `, ${sure} percent sure` : ""}.`,
		srNotYet: (choice: string, answer: string) => `Marked not yet. You chose ${choice}. The answer was ${answer}.`,
		lookHere: "look here",
	},

	/** The teacher's marks, as words (TeacherMark `word`). */
	marks: {
		right: "Right",
		notYet: "Not yet",
		careful: "Careful",
		solved: "Solved",
		solvedWithHints: "Solved with hints",
		setAside: "Set aside",
	},

	/** Permission prompts (item 2). */
	permission: {
		askRead: "May I take a look at this?",
		askReadFolder: "May I read this folder?",
		askRun: "May I run this on your computer?",
		askChange: "May I make this change on your computer?",
		askOther: "May I do this on your computer?",
		riskRun: "This runs a program on your computer, so I'm asking first.",
		riskChange: "This changes files on your computer.",
		riskOther: "I can't tell how careful to be here, so I'm asking first.",
		readOnly: "Read only. Nothing is changed.",
		no: "No",
		allowLesson: "Allow for this lesson",
		allowOnce: "Allow once",
		whatExactly: "What exactly?",
		hintRisky: "Esc = No · focus starts on No because this runs code",
		hintRead: "Esc = No · focus starts on Allow once for read-only requests",
		moreWaiting: (n: number) => `+${n} more waiting`,
	},

	/** Practice (item 3). */
	practice: {
		problemHeader: (n: number) => `Problem ${n}`,
		framingRecall: "Recall, in your own words. I'll mark it when you hand it back.",
		yourThinking: "your thinking so far",
		endForTonight: "End sitting",
		/** Sent as the learner's message when they end the sitting. */
		endRequest: "Let's stop here for tonight.",
		finished: (problems: number, minutes?: number) =>
			`Finished sitting · ${problems === 1 ? "1 problem" : `${problems} problems`}${minutes != null ? ` · ${minutes} minutes` : ""}`,
		againAction: "Practice these ideas again",
		homeAction: "Back home",
		nextProblem: "Next problem",
		oneMoreProblem: "One more problem",
		continuePracticing: "Continue practicing",
		stepSolidCount: (solid: number, total: number) =>
			total > 0 ? `Step solid · ${solid} of ${total} verified` : "Step solid",
		testedOut: "Tested out",
		testOutNotPassed: (solid: number, total: number) =>
			total > 0 ? `Test-out not passed · ${solid}/${total} saved` : "Test-out not passed",
		leftForSolid: (left: number) => (left === 1 ? "1 left for solid" : `${left} left for solid`),
		remainingGoals: (left: number) => (left === 1 ? "1 remaining" : `${left} remaining`),
		revisitActive: "Revisit active",
		stepSkippedOptional: "Step skipped · practice optional",
		defaultPlaceholder: PLACEHOLDERS.newPractice,
		pickedPlaceholder: PLACEHOLDERS.newPracticePicked,
	},

	/** Home and Lessons drawer (item 4). */
	home: {
		firstGreeting: "Hello. I'm your teacher.",
		firstPrompt: "What are you curious about?",
		pickBackUp: "Pick it back up",
		startNew: "or start something new",
		alsoOpen: "Also open:",
		curiousPlaceholder: PLACEHOLDERS.homeLesson,
		practicePlaceholder: PLACEHOLDERS.homePractice,
		pickedPracticePlaceholder: PLACEHOLDERS.homePracticePicked,
		pickedTeachPlaceholder: PLACEHOLDERS.homeLessonPicked,
		pickedCurriculumPlaceholder: PLACEHOLDERS.homeCurriculumPicked,
		arenaPlaceholder: PLACEHOLDERS.homeArena,
		skyCaption: "brightest stars: from your recent lessons",
		skyCounts: (ideas: number, chains: number) =>
			`${ideas} ${ideas === 1 ? "idea" : "ideas"} · ${chains} ${chains === 1 ? "chain" : "chains"}`,
		searchSky: "Search your sky",
		daylight: "Daylight",
		chalkLight: "Chalk",
	},
	lessons: {
		title: "Lessons",
		searchPlaceholder: "Search…",
		loading: "Loading…",
		empty: "No lessons yet.",
		noMatch: "No lessons match.",
		practiceEmpty: "No practice sittings yet.",
		practiceNoMatch: "No sittings match.",
		yourTurn: "Your turn",
		problemOpen: "Problem open",
		tidyingMemory: "Tidying room memory",
	},

	/** Unified Notebooks (shared across Lessons, Practice, and Sky). */
	notebooks: {
		heading: "Notebooks",
		newAction: "New notebook",
		newPlaceholder: "Notebook name…",
		looseLessons: "Loose lessons",
		loosePractice: "Loose sittings",
		moveTo: "Move to notebook",
		removeFrom: "Remove from notebook",
		rename: "Rename notebook",
		delete: "Delete notebook",
		deleteDisabledHint: "Move lessons out first",
		deleteHasLessons: "Move lessons out first",
		deleteHasSittings: "Move sittings out first",
		deleteHasSubNotebooks: "Remove sub-notebooks first",
		deleteUsedElsewhere: "Still holds items in another room or your Sky",
		emptyNotebook: "Empty notebook",
	},

	/** Row context-menu Sky action (Lessons only). */
	skyMenu: {
		ready: "Ready to add to your Sky",
		addAction: "Add to Sky",
		adding: "Adding to your Sky…",
		addingButton: "Adding…",
		caughtUp: "In your Sky",
	},

	/** Delete lesson / sitting / notebook confirmation dialog. */
	deleteDialog: {
		lessonTitle: "Delete this lesson?",
		practiceTitle: "Delete this sitting?",
		arenaTitle: "Delete this round?",
		notebookTitle: "Delete this notebook?",
		curriculumTitle: "Delete this curriculum?",
		lessonBody: "This removes the conversation permanently. Anything it added to your Sky stays unless you check below.",
		practiceBody: "This removes the sitting permanently. Your Sky isn't affected.",
		arenaBody: "This removes the round permanently. Your Sky isn't affected.",
		curriculumBodyWithLinked:
			"This removes the curriculum path and its conversation permanently. Its lessons, practice sittings, and Your Sky stay untouched unless you choose below.",
		curriculumBodyNoLinked:
			"This removes the curriculum path and its conversation permanently. Your Sky isn't affected.",
		curriculumCheckingImpact: "Checking linked lessons…",
		curriculumImpactFallback:
			"Couldn't check linked sittings — only the curriculum path will be removed.",
		skyCheckboxTitle: "Also remove what it added to your Sky",
		skyCheckboxBody:
			"Ideas and connections that only came from this lesson will be removed. Anything also covered by other lessons or notes stays.",
		notebookSkyCheckboxTitle: "Also remove what these lessons added to your Sky",
		notebookSkyCheckboxBody:
			"Ideas and connections that only came from the lessons in this notebook will be removed. Anything also covered elsewhere stays.",
		notebookStale: "This notebook changed. Nothing was deleted — open Delete again to review its current contents.",
		confirmLesson: "Delete lesson",
		confirmPractice: "Delete sitting",
		confirmArena: "Delete round",
		confirmNotebook: "Delete notebook",
		confirmCurriculum: "Delete curriculum",
		deleting: "Deleting…",
		errors: {
			turn_in_flight: "Your teacher is still replying — try again once they finish.",
			jobs_running: "Side work is still running here — try again when it finishes.",
			extraction_winding_down: "Still wrapping up a Sky update — try again in a moment.",
			network: "Couldn't reach the server — try again.",
		},
	},

	/** Shared sidebar controls. */
	sidebar: {
		collapseLeft: "Collapse sidebar",
		collapseRight: "Collapse side panel",
		openCompanion: "Open side panel",
		collapseAll: "Collapse all groups",
		expandAll: "Expand all groups",
	},

	/** Your Sky (/knowledge). */
	knowledge: {
		title: "Your Sky",
		index: "All ideas",
		indexTooltip: "Browse all ideas by notebook and source",
		importNotes: "Import notes",
		searchPlaceholder: "Search ideas…",
		skyDisplay: "Sky display",
		emptyTitle: "Your sky is still clear",
		emptyBody: "Start a lesson or drop notes here to chart your first ideas.",
		emptyBarHint: "Drop notes here, or import to chart your first ideas…",
		filterAll: "All",
		filterLessons: "Lessons",
		filterNotes: "Notes",
		selectAction: "Select",
		doneSelecting: "Done",
		buildsOnPrefix: "builds on",
		provenanceLegendHint:
			"Solid stars are ideas from your lessons. Ringed stars are imported notes waiting to be explored. Brighter ink marks your recent lessons.",
		indexNoteBadge: "Note",
		indexCloseLedgerHint: "Close All ideas to drop notes onto your Sky.",
		ideaEyebrow: "Idea in your sky",
		buildsOn: "Builds on",
		leadsTo: "Leads to",
		whereLearned: "Where you learned this",
		noSessions: "No lessons recorded yet.",
		practiceThis: "Practice this",
		practiceThese: "Practice these",
		teachMore: "Teach me more",
		teachThese: "Teach me these",
		practiceJustThis: "Just this idea",
		practiceRelated: (n: number) => `All ${n} related ideas`,
		practiceJustSelected: (n: number) => (n === 1 ? "Just this idea" : `Just these ${n} ideas`),
		practiceWithRelated: (selected: number, related: number) =>
			selected === 1
				? `This idea and ${related} related`
				: `All ${selected + related} (${related} related)`,
		practiceOptionsAria: "More practice options",
		selectIdeasAria: "Select ideas to practice",
		doneSelectingAria: "Finish selecting ideas",
		editIdea: "Edit idea",
		copyIdea: "Copy idea",
		copiedIdea: "Copied",
		removeFromSky: "Remove from Sky…",
		saveIdea: "Save changes",
		savingIdea: "Saving…",
		cancelEdit: "Cancel",
		closeIdea: "Close idea",
		skyBusyEdit: "Your Sky is updating right now — try again in a moment.",
		indexSearchPlaceholder: "Search ideas…",
		indexSearchAria: "Search ideas",
		indexCloseAria: "Close all ideas",
		indexAddNotebookAria: "New notebook",
		indexIdeasColumn: "Ideas",
		indexNoMatch: "No matching ideas.",
		skyContextTitle: "From your Sky",
		skyContextIdeas: (n: number) => `${n} ${n === 1 ? "idea" : "ideas"}`,
		skyContextConnections: (n: number) => `${n} ${n === 1 ? "connection" : "connections"}`,
		skyContextConnectionsHeading: "Connections",
		import: {
			title: "Add notes to your Sky",
			description:
				"I'll read these notes, pull out the key ideas and how they connect, and place them on your Sky. Your original files aren't changed.",
			chooseFiles: "Choose files",
			chooseFolder: "Choose folder",
			lessonNote: "For a single lesson, attach files to the lesson composer instead.",
			notebookLabel: "Place in notebook",
			notebookNone: "Loose (no notebook)",
			confirm: (count: number) => (count === 1 ? "Add 1 file to Sky" : `Add ${count} files to Sky`),
			cancel: "Cancel",
			buildingTitle: "Building your Sky",
			stop: "Stop",
			stopping: "Stopping…",
			stoppedNote: "Stopped — anything already placed stays in your Sky.",
			detailsShow: "Details",
			detailsHide: "Hide details",
			phaseLabel: (phase: string, part?: { current?: number; total?: number }) => {
				switch (phase) {
					case "queued":
						return "Waiting its turn…";
					case "extracting":
						return part?.total && part.total > 1
							? `Reading notes (part ${part.current ?? 1} of ${part.total})…`
							: "Reading notes…";
					case "waiting":
						return "Checking connections…";
					case "auditing":
						return "Connecting ideas to your Sky…";
					case "merging":
						return "Placing stars…";
					default:
						return "Working on your Sky…";
				}
			},
			deltaTitle: "Added to your Sky",
			deltaStoppedTitle: "Import stopped",
			deltaPartialTitle: "Finished with notes",
			deltaCounts: (ideas: number, connections: number) => {
				if (ideas <= 0 && connections <= 0) return "No new ideas were added";
				const ideaPart = ideas === 1 ? "1 idea" : `${ideas} ideas`;
				if (connections <= 0) return `Added ${ideaPart}`;
				const connPart = connections === 1 ? "1 connection" : `${connections} connections`;
				return `Added ${ideaPart} and ${connPart}`;
			},
			showInSky: "Show in Sky",
			teachThese: "Teach me these",
			practiceThese: "Practice these",
			dismiss: "Dismiss",
		},
	},

	/** Remove idea / empty notebook confirmation dialog. */
	deleteIdea: {
		extractionRetry: "Your Sky is updating right now — try again in a moment.",
		singleTitle: "Remove this idea from your Sky?",
		multiTitle: (n: number) => `Remove ${n} ideas from your Sky?`,
		foldersOnlyTitle: "Remove empty notebooks?",
		mixedTitle: "Remove ideas and empty notebooks?",
		singleBody: "This permanently removes this idea and its connections from your Sky.",
		multiBody: (n: number) => `This permanently removes all ${n} ideas and their connections from your Sky.`,
		keepSourcesNote: "Your lessons, imported notes, and non-empty notebooks are kept.",
		onlyEmptyFoldersNote: "Only the named empty notebooks are removed. ",
		confirmSingle: "Remove idea",
		confirmMulti: "Remove ideas",
		confirmFolders: "Remove notebooks",
		removing: "Removing…",
	},

	/** Board Header session controls & side-work strip (Iteration 4). */
	sessionControls: {
		chooseTeacher: "Choose teacher",
		teacherHeading: "Teacher & thinking",
		skyHeading: "Your Sky",
		skyUpToDate: "Your Sky is up to date.",
		skyReadyToAdd: "Ready to add recent parts to your Sky.",
		skyAddAction: "Add to Sky",
		skyAdding: "Adding to your Sky…",
		skyDisabled: "Sky updates are turned off in Settings.",
		roomMemory: (pct: number) => `Room memory · ${pct}% used`,
		moreDetails: "More details",
		hideDetails: "Hide details",
		seeErrorDetails: "See details",
		hideErrorDetails: "Hide details",
		sideWorkMany: (n: number) => `${n} working on the side`,
	},

	/** The plan (item 5). Visited means "we checked it", never "mastered". */
	plan: {
		title: "Today's plan",
		completeTitle: "Plan complete",
		completeCount: (total: number) => `Plan complete · ${total}/${total}`,
		pendingCheck: "Check waiting",
		gapCheck: "Needs another look",
		established: "Pre-known",
		establishedSubline: "Pre-known foundation",
		establishedBehind: (n: number) => (n === 1 ? "1 pre-known foundation" : `${n} pre-known foundations`),
		reviewFoundation: "Ask teacher to review",
		reviewFoundationPrompt: (title: string) => `Let's review “${title}”.`,
		visited: "We checked this",
		current: "We are here",
		upcoming: "Still ahead",
		youAreHere: "you are here",
		behindUs: (n: number) => (n === 1 ? "One step behind us" : `${n} steps behind us`),
		visitedRange: (first: string, last: string) =>
			first === last ? `“${first}”` : `from “${first}” to “${last}”`,
		stepOf: (index: number, total: number) => `Step ${index} of ${total}`,
		position: (index: number, total: number, title: string) => `Step ${index} of ${total} · ${title}`,
		sketching: "I'm sketching a figure for this one…",
		openFull: "Open the full plan",
		viewMap: "Map",
		openMapAria: "Open lesson map",
		closeMapAria: "Close lesson map",
		jumpToPart: "Jump to this part",
		revisitStep: "Ask teacher to revisit",
		moveAheadStep: "Move ahead here",
		steerBlockedQuestion: "Finish or tuck the open question to steer the lesson.",
		steerBlockedBusy: "Wait for your teacher to finish.",
		revisitPrompt: (title: string) => `Let's revisit “${title}”.`,
		moveAheadPrompt: (title: string) => `Let's move ahead to “${title}”.`,
	},

	/** Demos and figures (item 7). */
	exhibit: {
		lookCloser: "Look closer",
		demoLabel: "an interactive demo",
	},

	/** P8: waiting, empty, broken. */
	states: {
		noLessons: "No lessons yet. What are you curious about?",
		lostVoice: "I've lost my voice. Let's fix the room.",
		needVoice: "Connect an AI provider to begin",
		tryAgain: "Try again",
		carryOn: "Carry on without it",
	},

	/** Voice dictation — centralized mic instrument copy across all surfaces. */
	mic: {
		idleTooltip: "Dictate",
		opening: "Opening…",
		openingAria: "Opening microphone",
		listening: "Listening",
		listeningNoAudio: "No audio yet",
		listeningNoAudioTooltip: "No audio yet — check your mic",
		reconnecting: "Reconnecting…",
		transcribing: "Transcribing…",
		finishTooltip: "Finish speaking",
		finishAria: "Finish dictation",
		discardTooltip: "Discard (Esc)",
		discardAria: "Discard dictation",
		nothingHeard: "Nothing heard",
		micSilent: "No audio reached the mic",
		discarded: "Discarded",
		insertedSr: "Dictated text added",
		activeElsewhere: "Listening in another field",
		keylessAction: "Add a Deepgram key to dictate",
		permissionDenied: "Microphone access is blocked",
		connectionDropped: "Voice connection dropped — try again",
		connectionDroppedKept: "Connection dropped — kept what I heard",
		flushTimeoutKeep: "Could not confirm the end of dictation — kept what I heard so you can check it before sending",
		micUnavailable: "Microphone unavailable",
		transcriptFailed: "Could not place dictated text",
	},

	/** Curricula (/curricula, /curricula/new & /curricula/[id]). */
	curricula: {
		title: "Curricula",
		singular: "Curriculum",
		startNew: "Start a new curriculum",
		creating: "Opening…",
		shapingSubtitle: "Shaping the path",
		completeSubtitle: "Complete",
		suggestedUpdate: "Suggested update",
		beginPath: "Begin this path",
		beginningPath: "Starting…",
		pathTab: "Path",
		discussTab: "Discuss",
		discussPlaceholder: PLACEHOLDERS.discuss,
		materialsLabel: "Materials",
		addFile: "Add file",
		locateFile: "Locate file…",
		fitToView: "Fit path",
		nextStep: "Next step",
		viewFullMap: "View full map",
		backToShaping: "Back to shaping",
		askToTweak: "Ask to tweak",
		seeChanges: "See changes",
		hideChanges: "Hide changes",
		previewOnPath: "Preview on path",
		applyRevision: "Update path",
		applyingRevision: "Updating…",
		discardRevision: "Not now",
		startLesson: "Start lesson",
		continueLesson: "Continue lesson",
		startFreshLesson: "Start a fresh lesson",
		revisitLesson: "Revisit lesson",
		practiceShort: "Practice",
		startPractice: "Start practice",
		resumePractice: "Resume practice",
		resumePracticeProgress: (done: number, total: number) => `Resume practice (${done}/${total})`,
		practiceAgain: "Practice again",
		practiceThisStep: "Practice this step",
		startFreshPractice: "Start new practice sitting",
		practiceLeft: (remaining: number) => `Practice · ${remaining} left`,
		quickRevisit: "Quick revisit",
		verifyToSkip: "Test out of this",
		markLessonExplored: "Mark lesson explored",
		jumpPastUnverified: "Skip for now",
		jumpPastNote: "Unlocks later steps without testing.",
		discussThisStep: "Discuss this step",
		dismissRevisit: "Dismiss revisit",
		notRightNow: "Not right now",
		resetUnitStatus: "Reset progress",
		moreActionsAria: "More step actions",
		objectivesHeading: "What this covers",
		buildsOn: "Builds on",
		unlocks: "Unlocks",
		inYourSky: "In your Sky",
		sittingsHeading: "Past sittings",
		resumeDraftLink: "Continue shaping",
		upNextLabel: "Up next",
		fromYourPath: "From your path",
		goalsSolidCount: (solid: number, total: number) => `${solid} of ${total} solid`,
		exploredToCheckWhisper: (remaining: number) => `Explored · ${remaining} to check`,
		exploredPartialWhisper: (solid: number, total: number) => `Explored · ${solid}/${total} solid`,
		solidWorkedInLessonBridge:
			"Verified solid on fresh problems; exercises worked in the lesson are still here to try cold.",
		preResetChatNotice:
			"This sitting is from before you reset progress. Start a new sitting from your curriculum to record new mastery.",
		beforeResetBadge: "Before reset",
		planComplete: "Plan complete",
		sittingPlanComplete: (total?: number) =>
			total && total > 0 ? `Plan complete (${total}/${total})` : "Plan complete",
		sittingPracticeActive: (clean: number, total: number) =>
			total > 0 ? `${clean} of ${total} solved · active` : "Practice · active",
		sittingPracticeFinished: (clean: number, concluded: number) =>
			clean === concluded ? `${clean} solved · finished` : `${clean} of ${concluded} solved · finished`,
		indexingMaterials: (done: number, total: number) =>
			total > 0 ? `Indexing materials (${done}/${total})…` : "Indexing materials…",
		materialIndexReady: (count: number) =>
			`Material index ready (${count} ${count === 1 ? "problem" : "problems"}) · Ask architect to link them`,
		linkMaterialsComposerPrompt: (count: number) =>
			`The study material index is ready with ${count} extracted ${count === 1 ? "problem" : "problems"}. Please link the best matching exercises to each step of this draft path.`,
		practiceProblemAria: (name: string) => `Practice ${name}`,
		practiceAffordance: "Practice",
		nextStepLinkPrefix: "Next step:",
		agendaTitle: "Step goals",
		agendaBankedHeading: "Practice problems",
		agendaVerifiedCount: (verified: number, total: number) => `${verified} of ${total} verified`,
		agendaCaptionUnmet: (n: number) =>
			n > 0
				? `Work through all ${n} ${n === 1 ? "goal" : "goals"} on your own to mark this step solid. Extra problems stay open afterward.`
				: "Work through problems on your own to mark this step solid.",
		agendaCaptionSolid: (n: number) =>
			n > 0
				? `Step solid — all ${n} ${n === 1 ? "goal" : "goals"} verified on your own. Extra problems are optional.`
				: "Step solid — extra problems are optional.",
		agendaCaptionRevisit: (flagged: boolean) =>
			flagged
				? "A quick revisit was flagged here — verify these goals on your own to clear it."
				: "Quick revisit — verify these goals fresh on your own.",
		agendaCaptionSkip: "Test-out check — demonstrate all remaining goals without hints.",
		agendaCaptionSkipPassed: (n: number) =>
			n > 0
				? `Tested out — all ${n} ${n === 1 ? "goal" : "goals"} verified without hints.`
				: "Tested out — verified without hints.",
		agendaCaptionSkipFailed: (verified: number, total: number) =>
			total > 0
				? `Test-out not passed yet — ${verified} of ${total} ${total === 1 ? "goal" : "goals"} saved. Try the lesson or practice next.`
				: "Test-out not passed yet. Try the lesson or practice next.",
		openLesson: "Open lesson",
		objectiveStates: {
			solid: "Verified on your own",
			gap: "Needs another look",
			lesson_covered: "Covered in lesson · ready for practice",
			unseen: "Not yet checked",
		},
		statusLabels: {
			not_started: "Ahead",
			partial: "Taking shape",
			in_progress: "In progress",
			explored: "Explored",
			solid: "Solid",
			skipped_verified: "Tested out",
			bypassed: "Skipped",
		},
	},

	/** Terminal Lesson closure card (`CS-WS3`). */
	lessonClosure: {
		headingComplete: "Lesson complete.",
		headingSolid: "Step solid.",
		headingTestedOut: "Tested out.",
		bodyCurriculumCold: (parts: number, goals: number) =>
			`All ${parts} ${parts === 1 ? "part" : "parts"} covered. Ready to try ${goals > 0 ? (goals === 1 ? "this goal" : `these ${goals} goals`) : "this step"} cold in practice?`,
		bodyCurriculumPartial: (parts: number, solid: number, goals: number) =>
			`All ${parts} ${parts === 1 ? "part" : "parts"} covered · ${solid} of ${goals} ${goals === 1 ? "goal" : "goals"} already solid in practice.`,
		bodyCurriculumSolid: (goals: number) =>
			goals > 0
				? `You covered this lesson and verified all ${goals} ${goals === 1 ? "goal" : "goals"} in practice.`
				: "You covered this lesson and verified this step in practice.",
		bodyCurriculumTestedOut: (goals: number) =>
			goals > 0
				? `You covered this lesson and verified all ${goals} ${goals === 1 ? "goal" : "goals"} without hints.`
				: "You covered this lesson and tested out of this step.",
		bodyStandalone: (parts: number) =>
			`We walked through all ${parts} ${parts === 1 ? "part" : "parts"} of today's plan.`,
		practiceTheseIdeas: "Practice these ideas",
		keepExploring: "Keep exploring",
	},
} as const;
