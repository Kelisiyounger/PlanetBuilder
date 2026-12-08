import { gameplayGeometryPaths, npcGalleryEntries } from '$lib/messenger/introAssets';

export type PlanetAsset = {
	key: string;
	label: string;
	kind: 'npc' | 'prop' | 'building';
	/** NPC rig */
	model?: string;
	bones?: string;
	idle?: string;
	/** Static prop / terrain batch source */
	path?: string;
	/** Index of the batch to extract from a terrain chunk. */
	batchIndex?: number;
	/** Small procedural prefabs that do not need a source geometry. */
	procedural?: 'tree' | 'house';
	/** Target height in world units for NPCs, or max size for props/buildings. */
	targetSize: number;
};

const NPC_LABELS: Record<string, string> = {
	alien: '外星人',
	chef: '厨师',
	caveman: '原始人',
	diver: '潜水员',
	fox: '狐狸',
	musician: '音乐家',
	'office-worker': '上班族',
	scout: '侦察兵',
	boss: '首领',
	'male-scientist': '男科学家',
	'female-scientist': '女科学家',
	mountainman: '山民',
	oldwoman: '老妇人',
	owl: '猫头鹰',
	'threekid': '三个孩子',
	'young-lady': '年轻女士'
};

const npcAssets: PlanetAsset[] = npcGalleryEntries.map((entry) => ({
	key: `npc:${entry.name}`,
	label: NPC_LABELS[entry.name] ?? entry.name,
	kind: 'npc',
	model: entry.model,
	bones: entry.bones,
	idle: entry.idle,
	targetSize: 1
}));

const propAssets: PlanetAsset[] = [
	{ key: 'prop:note', label: '便条', kind: 'prop', path: '/messenger/geometries/deliveries/note.drc', targetSize: 0.35 },
	{ key: 'prop:postcard', label: '明信片', kind: 'prop', path: '/messenger/geometries/deliveries/postcard.drc', targetSize: 0.35 },
	{ key: 'prop:clothes', label: '衣物', kind: 'prop', path: '/messenger/geometries/deliveries/clothes.drc', targetSize: 0.35 },
	{ key: 'prop:samplebox', label: '样品盒', kind: 'prop', path: '/messenger/geometries/deliveries/samplebox.drc', targetSize: 0.4 },
	{ key: 'prop:offering', label: '供品', kind: 'prop', path: '/messenger/geometries/deliveries/offering.drc', targetSize: 0.35 },
	{ key: 'prop:letterwet', label: '湿信', kind: 'prop', path: '/messenger/geometries/deliveries/letterwet.drc', targetSize: 0.35 }
];

/**
 * The present planet's buildings are baked into the terrain chunks, but the
 * source files are split into per-element batches. These registry entries pull
 * one batch at runtime and normalize it into a placeable prefab, so editor
 * buildings use the original Messenger geometry/material instead of a new
 * lookalike asset.
 */
const buildingAssets: PlanetAsset[] = [
	{ key: 'building:red-roof-a', label: '红瓦街区 A', kind: 'building', path: gameplayGeometryPaths.terrainChunk(8), batchIndex: 18, targetSize: 8 },
	{ key: 'building:red-roof-b', label: '红瓦街区 B', kind: 'building', path: gameplayGeometryPaths.terrainChunk(8), batchIndex: 19, targetSize: 8 },
	{ key: 'building:red-roof-c', label: '红瓦房屋 C', kind: 'building', path: gameplayGeometryPaths.terrainChunk(8), batchIndex: 21, targetSize: 5 },
	{ key: 'building:red-roof-d', label: '红瓦街区 D', kind: 'building', path: gameplayGeometryPaths.terrainChunk(4), batchIndex: 58, targetSize: 10 },
	{ key: 'building:cluster-e', label: '建筑群 E', kind: 'building', path: gameplayGeometryPaths.terrainChunk(0), batchIndex: 9, targetSize: 7 },
	{ key: 'building:house-f', label: '小屋 F', kind: 'building', path: gameplayGeometryPaths.terrainChunk(0), batchIndex: 47, targetSize: 2.4 },
	{ key: 'building:tree-a', label: '云杉', kind: 'building', procedural: 'tree', targetSize: 3.4 },
	{ key: 'building:house-proc', label: '红瓦小屋', kind: 'building', procedural: 'house', targetSize: 2.8 }
];

export const PLANET_ASSETS: PlanetAsset[] = [...npcAssets, ...propAssets, ...buildingAssets];

export function getPlanetAsset(key: string): PlanetAsset | null {
	return PLANET_ASSETS.find((asset) => asset.key === key) ?? null;
}
