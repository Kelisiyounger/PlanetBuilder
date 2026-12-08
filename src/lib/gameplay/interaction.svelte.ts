/**
 * Bridge between the Three.js scene and the Svelte HUD.
 *
 * A module-level $state is not exported directly (Svelte 5's state_invalid_export
 * rule); the component reads it through the getter below.
 */

export type InteractionSnapshot = {
	nearbyName: string | null;
	prompt: string | null;
	speaker: string | null;
	dialogue: string | null;
	questTitle: string | null;
	questStep: string | null;
};

const EMPTY: InteractionSnapshot = {
	nearbyName: null,
	prompt: null,
	speaker: null,
	dialogue: null,
	questTitle: null,
	questStep: null
};

let state = $state<InteractionSnapshot>({ ...EMPTY });

function same(a: InteractionSnapshot, b: InteractionSnapshot): boolean {
	return (
		a.nearbyName === b.nearbyName &&
		a.prompt === b.prompt &&
		a.speaker === b.speaker &&
		a.dialogue === b.dialogue &&
		a.questTitle === b.questTitle &&
		a.questStep === b.questStep
	);
}

export const interaction = {
	get snapshot(): InteractionSnapshot {
		return state;
	},

	update(patch: Partial<InteractionSnapshot>): void {
		const next = { ...state, ...patch };
		if (!same(state, next)) state = next;
	},

	closeDialogue(): void {
		if (state.dialogue !== null) state = { ...state, dialogue: null };
	},

	reset(): void {
		if (!same(state, EMPTY)) state = { ...EMPTY };
	}
};
