/**
 * Data-driven surface brushes for the editable planet.
 *
 * This mirrors the reference game's Brush/ModuleDealer split on a much smaller
 * scale: a brush controls the surface palette and may scatter a module prefab.
 */

export type EditableBrushId =
	| 'meadow'
	| 'forest'
	| 'town'
	| 'sand'
	| 'rock'
	| 'ice'
	| 'water';

export type BrushModuleRule = {
	asset: string;
	chance: number;
	minScale: number;
	maxScale: number;
};

export type EditableBrush = {
	id: EditableBrushId;
	label: string;
	topColor: string;
	sideColor: string;
	module?: BrushModuleRule;
};

export const EDITABLE_BRUSHES: readonly EditableBrush[] = [
	{
		id: 'meadow',
		label: '草地',
		topColor: '#8fc36d',
		sideColor: '#718d58'
	},
	{
		id: 'forest',
		label: '森林',
		topColor: '#4f7d4b',
		sideColor: '#526d4c',
		module: {
			asset: 'building:tree-a',
			chance: 0.82,
			minScale: 0.7,
			maxScale: 1.1
		}
	},
	{
		id: 'town',
		label: '城镇',
		topColor: '#b8b184',
		sideColor: '#94876b',
		module: {
			asset: 'building:house-proc',
			chance: 0.85,
			minScale: 0.6,
			maxScale: 0.95
		}
	},
	{
		id: 'sand',
		label: '沙滩',
		topColor: '#d8c7a1',
		sideColor: '#c0ad86'
	},
	{
		id: 'rock',
		label: '岩石',
		topColor: '#8d8f85',
		sideColor: '#797a71'
	},
	{
		id: 'ice',
		label: '冰雪',
		topColor: '#e5edf1',
		sideColor: '#c5d4dc'
	},
	{
		id: 'water',
		label: '水域',
		topColor: '#3e7f88',
		sideColor: '#386d76'
	}
];

const BRUSH_BY_ID = new Map(EDITABLE_BRUSHES.map((brush) => [brush.id, brush]));

export function isEditableBrushId(value: unknown): value is EditableBrushId {
	return typeof value === 'string' && BRUSH_BY_ID.has(value as EditableBrushId);
}

export function getEditableBrush(id: EditableBrushId): EditableBrush {
	return BRUSH_BY_ID.get(id) ?? EDITABLE_BRUSHES[0];
}

export function defaultBrushForLevel(level: number): EditableBrushId {
	if (level < 0) return 'water';
	if (level === 0) return 'sand';
	if (level <= 3) return 'meadow';
	if (level <= 5) return 'forest';
	if (level <= 8) return 'rock';
	return 'ice';
}
