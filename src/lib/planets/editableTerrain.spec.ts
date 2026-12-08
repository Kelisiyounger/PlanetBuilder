import { describe, expect, it } from 'vitest';
import {
	EDITABLE_LEVEL_MAX,
	EDITABLE_LEVEL_MIN,
	buildEditableTerrainGeometry,
	editTileLevel,
	generateEditableTerrain,
	paintTileBrush
} from './editableTerrain';

describe('editable terrain generator', () => {
	it('is deterministic for a seed', () => {
		const first = generateEditableTerrain(12345, 2);
		const second = generateEditableTerrain(12345, 2);
		expect(first.tiles.length).toBeGreaterThan(0);
		expect(second.tiles.length).toBe(first.tiles.length);
		expect(second.levels).toEqual(first.levels);
	});

	it('changes only the clicked tile and clamps at the level limits', () => {
		const terrain = generateEditableTerrain(4242, 2);
		const index = 7;
		const before = terrain.levels[index];
		expect(editTileLevel(terrain, index, 1)).toBe(true);
		expect(terrain.levels[index]).toBe(Math.min(EDITABLE_LEVEL_MAX, before + 1));
		expect(editTileLevel(terrain, -1, 1)).toBe(false);
		expect(editTileLevel(terrain, terrain.tiles.length, 1)).toBe(false);

		terrain.levels[0] = EDITABLE_LEVEL_MIN;
		expect(editTileLevel(terrain, 0, -1)).toBe(false);
		expect(terrain.levels[0]).toBe(EDITABLE_LEVEL_MIN);
	});

	it('builds a pentagon/hexagon dual grid instead of triangles', () => {
		const terrain = generateEditableTerrain(1234, 1);
		const cornerCounts = new Set(terrain.tiles.map((tile) => tile.corners.length));
		expect(cornerCounts).toEqual(new Set([5, 6]));
		expect(terrain.tiles.every((tile) => tile.edgeNeighbors.length === tile.corners.length)).toBe(
			true
		);
		const built = buildEditableTerrainGeometry(terrain);
		expect(built.tileByTopFace.length).toBeGreaterThan(terrain.tiles.length);
		built.geometry.dispose();
		built.edgeGeometry.dispose();
		built.coastFoamGeometry.dispose();
		built.waterGeometry.dispose();
	});

	it('paints a brush and derives a brush for every tile', () => {
		const terrain = generateEditableTerrain(777, 1);
		expect(terrain.brushes.length).toBe(terrain.tiles.length);
		expect(paintTileBrush(terrain, 0, 'town')).toBe(true);
		expect(terrain.brushes[0]).toBe('town');
		expect(paintTileBrush(terrain, 0, 'town')).toBe(false);
		expect(paintTileBrush(terrain, -1, 'ice')).toBe(false);
	});

	it('builds colored top faces and a water shell', () => {
		const terrain = generateEditableTerrain(99, 1);
		const built = buildEditableTerrainGeometry(terrain);
		expect(built.tileCount).toBe(terrain.tiles.length);
		expect(built.geometry.attributes.position.count).toBeGreaterThanOrEqual(
			terrain.tiles.length * 3
		);
		expect(built.geometry.attributes.color.count).toBe(
			built.geometry.attributes.position.count
		);
		expect(built.waterGeometry.attributes.position.count).toBeGreaterThan(0);
		built.geometry.dispose();
		built.edgeGeometry.dispose();
		built.coastFoamGeometry.dispose();
		built.waterGeometry.dispose();
	});
});
