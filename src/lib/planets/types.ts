/**
 * Serializable planet definition.
 *
 * Decorations store a normalized surface direction rather than a world
 * position, so the same definition can be re-fitted to a different base size
 * (or re-snapped after the collision mesh changes).
 */

import {
	isEditableBrushId,
	type EditableBrushId
} from './editableBrushes';

export type BakedPlanetBaseDefinition = {
	kind: 'baked';
	source: 'present';
};

export type EditablePlanetBaseDefinition = {
	kind: 'editable';
	seed: number;
	/** Icosphere subdivision count. 1-3 keeps the editor responsive. */
	subdivisions: number;
	/** Per-tile level overrides; empty means derive the levels from the seed. */
	levels: number[];
	/** Per-tile brush overrides; empty means derive them from the levels. */
	brushes: EditableBrushId[];
};

export type PlanetBaseDefinition = BakedPlanetBaseDefinition | EditablePlanetBaseDefinition;

export const DEFAULT_EDITABLE_SUBDIVISIONS = 5;
export const EDITABLE_SUBDIVISION_MIN = 1;
export const EDITABLE_SUBDIVISION_MAX = 6;

export function editableSeed(): number {
	return Math.floor(Math.random() * 0x7fffffff);
}

export function createEditableBase(seed = editableSeed(), subdivisions = DEFAULT_EDITABLE_SUBDIVISIONS): EditablePlanetBaseDefinition {
	return {
		kind: 'editable',
		seed,
		subdivisions: Math.min(
			EDITABLE_SUBDIVISION_MAX,
			Math.max(EDITABLE_SUBDIVISION_MIN, Math.round(subdivisions))
		),
		levels: [],
		brushes: []
	};
}

export type PlanetEnvironment = {
	background: string;
	sun: {
		position: [number, number, number];
		color: string;
		intensity: number;
	};
};

export type DecorationKind = 'npc' | 'prop' | 'building';

export type PlanetDecoration = {
	id: string;
	/** Registry key, e.g. `npc:chef` or `prop:note`. */
	asset: string;
	kind: DecorationKind;
	/** Normalized direction from the planet centre. */
	direction: [number, number, number];
	/** Rotation around the radial up, in radians. */
	heading: number;
	scale: number;
	/** Tile that generated an automatic module, if any. */
	tile?: number;
	/** Brush that generated this decoration, if any. */
	autoBrush?: EditableBrushId;
};

export type PlanetQuestDefinition = {
	id: string;
	title: string;
	itemLabel: string;
	pickupDecorationId: string;
	deliveryDecorationId: string;
};

export type PlanetDefinition = {
	id: string;
	name: string;
	version: 1;
	createdAt: string;
	updatedAt: string;
	base: PlanetBaseDefinition;
	/** Diameter the base is fitted to. */
	size: number;
	environment: PlanetEnvironment;
	decorations: PlanetDecoration[];
	/** Optional single delivery quest authored in the planet editor. */
	quest?: PlanetQuestDefinition;
};

export function newId(prefix = 'planet'): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return `${prefix}-${crypto.randomUUID()}`;
	}
	return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

export function createDefaultPlanet(name = '我的星球'): PlanetDefinition {
	const now = new Date().toISOString();
	return {
		id: newId(),
		name,
		version: 1,
		createdAt: now,
		updatedAt: now,
		base: { kind: 'baked', source: 'present' },
		size: 40,
		environment: {
			background: '#b8c9cf',
			sun: { position: [10, 16, 6], color: '#fff1dc', intensity: 1.4 }
		},
		decorations: []
	};
}

export function createEditablePlanetDefinition(
	name = '可编辑星球',
	seed = editableSeed()
): PlanetDefinition {
	const planet = createDefaultPlanet(name);
	planet.base = createEditableBase(seed);
	planet.environment.background = '#18242b';
	planet.environment.sun.position = [14, 10, 8];
	return planet;
}

function normalizeQuest(input: PlanetQuestDefinition | undefined): PlanetQuestDefinition | undefined {
	if (
		!input ||
		typeof input.id !== 'string' ||
		typeof input.title !== 'string' ||
		typeof input.itemLabel !== 'string' ||
		typeof input.pickupDecorationId !== 'string' ||
		typeof input.deliveryDecorationId !== 'string'
	) {
		return undefined;
	}
	const title = input.title.trim() || '送货任务';
	const itemLabel = input.itemLabel.trim() || '包裹';
	if (!input.pickupDecorationId || !input.deliveryDecorationId) return undefined;
	return {
		id: input.id,
		title,
		itemLabel,
		pickupDecorationId: input.pickupDecorationId,
		deliveryDecorationId: input.deliveryDecorationId
	};
}

function normalizeBase(input: PlanetBaseDefinition | undefined): PlanetBaseDefinition {
	if (input?.kind === 'editable') {
		const seed = Number.isFinite(input.seed) ? Math.floor(input.seed) : editableSeed();
		const subdivisions = Number.isFinite(input.subdivisions)
			? Math.min(
					EDITABLE_SUBDIVISION_MAX,
					Math.max(EDITABLE_SUBDIVISION_MIN, Math.round(input.subdivisions))
				)
			: DEFAULT_EDITABLE_SUBDIVISIONS;
		const levels = Array.isArray(input.levels)
			? input.levels.filter((level) => Number.isFinite(level)).map((level) => Math.round(level))
			: [];
		const brushes = Array.isArray(input.brushes)
			? input.brushes.filter((brush) => isEditableBrushId(brush))
			: [];
		return { kind: 'editable', seed, subdivisions, levels, brushes };
	}
	return { kind: 'baked', source: 'present' };
}

function isTuple3(value: unknown): value is [number, number, number] {
	return (
		Array.isArray(value) &&
		value.length === 3 &&
		value.every((item) => typeof item === 'number' && Number.isFinite(item))
	);
}

export function normalizePlanet(input: PlanetDefinition): PlanetDefinition {
	const now = new Date().toISOString();
	const decorations = Array.isArray(input.decorations) ? input.decorations : [];

	return {
		id: typeof input.id === 'string' && input.id ? input.id : newId(),
		name: typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '未命名星球',
		version: 1,
		createdAt: typeof input.createdAt === 'string' ? input.createdAt : now,
		updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : now,
		base: normalizeBase(input.base),
		size: Number.isFinite(input.size) ? Math.min(80, Math.max(20, input.size)) : 40,
		environment: {
			background:
				typeof input.environment?.background === 'string'
					? input.environment.background
					: '#b8c9cf',
			sun: {
				position: isTuple3(input.environment?.sun?.position)
					? input.environment.sun.position
					: [10, 16, 6],
				color:
					typeof input.environment?.sun?.color === 'string'
						? input.environment.sun.color
						: '#fff1dc',
				intensity: Number.isFinite(input.environment?.sun?.intensity)
					? Math.min(5, Math.max(0, input.environment.sun.intensity))
					: 1.4
			}
		},
		decorations: decorations
			.filter(
				(decoration) =>
					decoration &&
					typeof decoration.id === 'string' &&
					typeof decoration.asset === 'string' &&
					isTuple3(decoration.direction)
			)
			.map((decoration) => {
				const length = Math.hypot(...decoration.direction) || 1;
				return {
					id: decoration.id,
					asset: decoration.asset,
					kind:
						decoration.kind === 'building'
							? 'building'
							: decoration.kind === 'prop'
								? 'prop'
								: 'npc',
					direction: [
						decoration.direction[0] / length,
						decoration.direction[1] / length,
						decoration.direction[2] / length
					] as [number, number, number],
					heading: Number.isFinite(decoration.heading) ? decoration.heading : 0,
					scale: Number.isFinite(decoration.scale)
						? Math.min(3, Math.max(0.2, decoration.scale))
						: 1,
					tile: Number.isInteger(decoration.tile) ? decoration.tile : undefined,
					autoBrush: isEditableBrushId(decoration.autoBrush)
						? decoration.autoBrush
						: undefined
				};
			}),
		quest: normalizeQuest(input.quest)
	};
}

export function isPlanetDefinition(value: unknown): value is PlanetDefinition {
	if (!value || typeof value !== 'object') return false;
	const planet = value as PlanetDefinition;
	return (
		typeof planet.id === 'string' &&
		typeof planet.name === 'string' &&
		(planet.base?.kind === 'baked' || planet.base?.kind === 'editable') &&
		Array.isArray(planet.decorations)
	);
}
