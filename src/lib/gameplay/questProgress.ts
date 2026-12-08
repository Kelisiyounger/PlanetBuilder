/**
 * Player progress for the single delivery quest attached to a planet.
 *
 * Kept separate from PlanetDefinition: the definition is shared/exported
 * content, while this is per-player state and must survive editor saves.
 */

export type QuestStage = 'idle' | 'carrying' | 'delivered';

type QuestRecord = {
	stage: QuestStage;
	updatedAt: string;
};

const STORAGE_KEY = 'messenger.quests.v1';

function canStore(): boolean {
	return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function recordKey(planetId: string, questId: string): string {
	return `${planetId}:${questId}`;
}

function readAll(): Record<string, QuestRecord> {
	if (!canStore()) return {};
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return {};
		return parsed as Record<string, QuestRecord>;
	} catch {
		return {};
	}
}

function writeAll(records: Record<string, QuestRecord>): void {
	if (!canStore()) return;
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
	} catch {
		// Storage can throw in private mode or when the quota is exhausted.
	}
}

export function loadQuestProgress(planetId: string, questId: string): QuestStage {
	const record = readAll()[recordKey(planetId, questId)];
	if (record?.stage === 'carrying' || record?.stage === 'delivered') {
		return record.stage;
	}
	return 'idle';
}

export function saveQuestProgress(
	planetId: string,
	questId: string,
	stage: QuestStage
): void {
	const records = readAll();
	records[recordKey(planetId, questId)] = {
		stage,
		updatedAt: new Date().toISOString()
	};
	writeAll(records);
}

export function resetQuestProgress(planetId: string, questId: string): void {
	const records = readAll();
	delete records[recordKey(planetId, questId)];
	writeAll(records);
}
