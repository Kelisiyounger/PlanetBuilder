import { Vector3 } from 'three';
import type { PlanetCollisionIndex } from '$lib/messenger/planetCollision';
import type { EditableBrushId } from './editableBrushes';
import { generateEditableTerrain } from './editableTerrain';
import {
	createEditableBase,
	editableSeed,
	type EditablePlanetBaseDefinition
} from './types';

/**
 * Approximate the present/baked Messenger planet as an editable polygon planet.
 *
 * This samples the walkable collision surface under every polygon centre and
 * rebuilds altitude bands + brushes from the radius distribution. It preserves
 * the broad silhouette and coastlines, but intentionally does not carry over
 * baked buildings, roads or exact terrain textures.
 */
export function createEditableBaseFromCollision(
	collision: PlanetCollisionIndex,
	subdivisions = 5
): EditablePlanetBaseDefinition {
	const seed = editableSeed();
	const base = createEditableBase(seed, subdivisions);
	const data = generateEditableTerrain(seed, base.subdivisions);

	const hit = { hit: false, radius: 0, normal: new Vector3() };
	const radii = data.tiles.map((tile) => {
		collision.queryRadial(tile.center, hit);
		return hit.hit ? hit.radius : collision.maxRadius;
	});
	const sorted = radii.slice().sort((a, b) => a - b);
	const quantile = (amount: number): number => {
		const index = Math.min(
			sorted.length - 1,
			Math.max(0, Math.floor(amount * sorted.length))
		);
		return sorted[index] ?? collision.maxRadius;
	};

	const waterLine = quantile(0.32);
	const maxRadius = Math.max(...radii);
	const landSpan = Math.max(maxRadius - waterLine, 0.001);
	const levels: number[] = [];

	for (const radius of radii) {
		if (radius <= waterLine) {
			levels.push(-2);
		} else {
			levels.push(
				Math.max(
					0,
					Math.min(5, Math.round(((radius - waterLine) / landSpan) * 5))
				)
			);
		}
	}

	// One smoothing pass keeps sampled cliffs from becoming a field of needles.
	const smoothed = levels.slice();
	for (const tile of data.tiles) {
		if (levels[tile.index] < 0) continue;
		let total = levels[tile.index] * 2;
		let count = 2;
		for (const neighbor of tile.edgeNeighbors) {
			if (neighbor < 0 || neighbor >= levels.length) continue;
			total += levels[neighbor];
			count++;
		}
		smoothed[tile.index] = Math.max(0, Math.min(5, Math.round(total / count)));
	}

	const brushes: EditableBrushId[] = smoothed.map((level) => {
		if (level < 0) return 'water';
		if (level === 0) return 'sand';
		if (level <= 2) return 'meadow';
		if (level <= 3) return 'forest';
		return 'rock';
	});

	return {
		...base,
		levels: smoothed,
		brushes
	};
}
