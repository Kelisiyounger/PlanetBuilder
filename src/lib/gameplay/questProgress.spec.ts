import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	loadQuestProgress,
	resetQuestProgress,
	saveQuestProgress
} from './questProgress';

class MemoryStorage {
	private data = new Map<string, string>();

	getItem(key: string): string | null {
		return this.data.get(key) ?? null;
	}

	setItem(key: string, value: string): void {
		this.data.set(key, value);
	}

	removeItem(key: string): void {
		this.data.delete(key);
	}
}

describe('quest progress', () => {
	beforeEach(() => {
		vi.stubGlobal('window', { localStorage: new MemoryStorage() });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('persists stages per planet and quest', () => {
		expect(loadQuestProgress('planet-a', 'quest-1')).toBe('idle');
		saveQuestProgress('planet-a', 'quest-1', 'carrying');
		expect(loadQuestProgress('planet-a', 'quest-1')).toBe('carrying');
		saveQuestProgress('planet-a', 'quest-1', 'delivered');
		expect(loadQuestProgress('planet-a', 'quest-1')).toBe('delivered');
		expect(loadQuestProgress('planet-b', 'quest-1')).toBe('idle');
	});

	it('resets only the requested quest', () => {
		saveQuestProgress('planet-a', 'quest-1', 'delivered');
		saveQuestProgress('planet-a', 'quest-2', 'carrying');
		resetQuestProgress('planet-a', 'quest-1');
		expect(loadQuestProgress('planet-a', 'quest-1')).toBe('idle');
		expect(loadQuestProgress('planet-a', 'quest-2')).toBe('carrying');
	});
});
