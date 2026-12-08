import {
	createDefaultPlanet,
	createEditablePlanetDefinition,
	isPlanetDefinition,
	newId,
	normalizePlanet,
	type PlanetDefinition
} from './types';

const STORAGE_KEY = 'messenger.planets.v1';
const DEFAULT_PLANET_ID = 'present-default';

function canStore(): boolean {
	return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function seededDefault(): PlanetDefinition {
	const planet = createDefaultPlanet('现世星球');
	planet.id = DEFAULT_PLANET_ID;
	return planet;
}

function readAll(): PlanetDefinition[] {
	if (!canStore()) return [];
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			const seeded = [seededDefault()];
			writeAll(seeded);
			return seeded;
		}
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) throw new Error('planet library is not an array');
		const planets = parsed.filter(isPlanetDefinition).map((planet) => normalizePlanet(planet));
		if (planets.length === 0) {
			const seeded = [seededDefault()];
			writeAll(seeded);
			return seeded;
		}
		return planets;
	} catch {
		const seeded = [seededDefault()];
		writeAll(seeded);
		return seeded;
	}
}

function writeAll(planets: PlanetDefinition[]): void {
	if (!canStore()) return;
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(planets));
	} catch {
		// Storage can throw in private mode or when the quota is exhausted.
	}
}

export function listPlanets(): PlanetDefinition[] {
	return readAll().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getPlanet(id: string): PlanetDefinition | null {
	return readAll().find((planet) => planet.id === id) ?? null;
}

export function savePlanet(planet: PlanetDefinition): PlanetDefinition {
	const now = new Date().toISOString();
	const normalized = normalizePlanet({ ...planet, updatedAt: now });
	const all = readAll();
	const index = all.findIndex((item) => item.id === normalized.id);
	if (index >= 0) all[index] = normalized;
	else all.push(normalized);
	writeAll(all);
	return normalized;
}

export function createPlanet(name: string): PlanetDefinition {
	return savePlanet(createDefaultPlanet(name));
}

export function createEditablePlanet(name: string): PlanetDefinition {
	return savePlanet(createEditablePlanetDefinition(name));
}

export function duplicatePlanet(id: string): PlanetDefinition | null {
	const source = getPlanet(id);
	if (!source) return null;
	const copy = structuredClone(source);
	copy.id = newId();
	copy.name = `${source.name} 副本`;
	copy.createdAt = new Date().toISOString();
	copy.updatedAt = copy.createdAt;
	copy.decorations = copy.decorations.map((decoration) => ({
		...decoration,
		id: newId('decoration')
	}));
	return savePlanet(copy);
}

export function deletePlanet(id: string): PlanetDefinition[] {
	const remaining = readAll().filter((planet) => planet.id !== id);
	if (remaining.length === 0) remaining.push(seededDefault());
	writeAll(remaining);
	return remaining.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function exportPlanet(planet: PlanetDefinition): string {
	return JSON.stringify(planet, null, 2);
}

export function importPlanet(json: string): PlanetDefinition {
	const parsed: unknown = JSON.parse(json);
	if (!isPlanetDefinition(parsed)) throw new Error('不是有效的星球定义');
	const imported = normalizePlanet(parsed);
	imported.id = newId();
	imported.name = imported.name.endsWith('（导入）')
		? imported.name
		: `${imported.name}（导入）`;
	imported.createdAt = new Date().toISOString();
	imported.updatedAt = imported.createdAt;
	imported.decorations = imported.decorations.map((decoration) => ({
		...decoration,
		id: newId('decoration')
	}));
	return savePlanet(imported);
}
