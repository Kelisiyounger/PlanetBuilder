import {
	BufferAttribute,
	BufferGeometry,
	Color,
	IcosahedronGeometry,
	Vector3
} from 'three';
import {
	defaultBrushForLevel,
	getEditableBrush,
	isEditableBrushId,
	type EditableBrushId
} from './editableBrushes';

/**
 * Deterministic editable planet generator.
 *
 * The reference game is built on a triangulated sphere, but its visible land
 * tiles read as polygons. This implementation uses the dual of an icosphere:
 * every unique icosphere vertex becomes a pentagon/hexagon tile, and the tile
 * corners are the centroids of the adjacent triangles (Goldberg polyhedron).
 * That gives hexagons/pentagons instead of a visible triangle fan.
 *
 * A tile's "level" is a vertical step above/below sea level. Raising/lowering a
 * tile rebuilds its prism only visually through the shared mesh; the top face
 * is shaded with one flat normal per tile so the internal fan is invisible.
 */

export const EDITABLE_LEVEL_STEP = 0.025;
export const EDITABLE_WATER_RADIUS = 0.985;
export const EDITABLE_LEVEL_MIN = -7;
export const EDITABLE_LEVEL_MAX = 12;

export type EditableTile = {
	index: number;
	/** Unit direction of the original icosphere vertex / polygon centre. */
	center: Vector3;
	/** Polygon corners in CCW order, as unit directions. */
	corners: Vector3[];
	/** Tile index across each polygon edge (parallel to corners). */
	edgeNeighbors: number[];
	baseLevel: number;
};

export type EditableTerrainData = {
	seed: number;
	subdivisions: number;
	tiles: EditableTile[];
	levels: number[];
	brushes: EditableBrushId[];
};

export type EditableTerrainGeometry = {
	geometry: BufferGeometry;
	waterGeometry: BufferGeometry;
	/** Thin polygon outlines; makes same-colour neighbouring tiles readable. */
	edgeGeometry: BufferGeometry;
	/** White surf bands where a land polygon meets a water polygon. */
	coastFoamGeometry: BufferGeometry;
	tileCount: number;
	/** Maps each top-surface triangle to its polygon tile. */
	tileByTopFace: number[];
};

type Triangle = {
	ids: [number, number, number];
	/** Triangle centroid, shared by the three adjacent tiles. */
	corner: Vector3;
};

function hash3(x: number, y: number, z: number, seed: number): number {
	let h =
		seed ^
		Math.imul(x, 374761393) ^
		Math.imul(y, 668265263) ^
		Math.imul(z, 2147483647);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(value: number): number {
	return value * value * (3 - 2 * value);
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const z0 = Math.floor(z);
	const tx = smooth(x - x0);
	const ty = smooth(y - y0);
	const tz = smooth(z - z0);

	const c000 = hash3(x0, y0, z0, seed);
	const c100 = hash3(x0 + 1, y0, z0, seed);
	const c010 = hash3(x0, y0 + 1, z0, seed);
	const c110 = hash3(x0 + 1, y0 + 1, z0, seed);
	const c001 = hash3(x0, y0, z0 + 1, seed);
	const c101 = hash3(x0 + 1, y0, z0 + 1, seed);
	const c011 = hash3(x0, y0 + 1, z0 + 1, seed);
	const c111 = hash3(x0 + 1, y0 + 1, z0 + 1, seed);

	const x00 = lerp(c000, c100, tx);
	const x10 = lerp(c010, c110, tx);
	const x01 = lerp(c001, c101, tx);
	const x11 = lerp(c011, c111, tx);
	const y0Value = lerp(x00, x10, ty);
	const y1Value = lerp(x01, x11, ty);
	return lerp(y0Value, y1Value, tz);
}

function fbm(direction: Vector3, seed: number): number {
	let value = 0;
	let amplitude = 0.55;
	let frequency = 1.55;
	let total = 0;
	for (let octave = 0; octave < 4; octave++) {
		value +=
			valueNoise3(
				direction.x * frequency + octave * 19.7,
				direction.y * frequency - octave * 7.3,
				direction.z * frequency + octave * 31.1,
				seed + octave * 101
			) * amplitude;
		total += amplitude;
		amplitude *= 0.5;
		frequency *= 2.07;
	}
	return value / Math.max(total, 0.0001);
}

function levelFromDirection(direction: Vector3, seed: number): number {
	const shaped = (fbm(direction, seed) - 0.5) * 2 + 0.12;
	return Math.max(
		EDITABLE_LEVEL_MIN,
		Math.min(EDITABLE_LEVEL_MAX, Math.round(shaped * 4.2))
	);
}

function vertexKey(position: Vector3): string {
	return `${position.x.toFixed(5)},${position.y.toFixed(5)},${position.z.toFixed(5)}`;
}

function edgeKey(a: number, b: number): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function trianglesAroundVertex(
	vertex: number,
	adjacent: number[],
	triangles: Triangle[],
	edgeMap: Map<string, number[]>
): number[] {
	if (adjacent.length < 3) return adjacent;

	const neighborsOf = (triangleIndex: number): number[] => {
		const ids = triangles[triangleIndex].ids;
		const others = ids.filter((id) => id !== vertex);
		return others
			.map((other) => {
				const candidates = edgeMap.get(edgeKey(vertex, other)) ?? [];
				return candidates.find((candidate) => candidate !== triangleIndex);
			})
			.filter((candidate): candidate is number => candidate !== undefined);
	};

	const ordered: number[] = [];
	const visited = new Set<number>();
	let previous = -1;
	let current = adjacent[0];
	for (let guard = 0; guard <= adjacent.length; guard++) {
		if (visited.has(current)) break;
		visited.add(current);
		ordered.push(current);
		const neighbors = neighborsOf(current);
		const next = neighbors.find((candidate) => candidate !== previous);
		if (next === undefined || next === adjacent[0]) break;
		previous = current;
		current = next;
	}

	if (ordered.length !== adjacent.length) {
		// Robust fallback for a degenerate neighbourhood: sort by tangent angle.
		const center = new Vector3();
		for (const triangleIndex of adjacent) {
			center.add(triangles[triangleIndex].corner);
		}
		center.normalize();
		const reference = triangles[adjacent[0]].corner
			.clone()
			.addScaledVector(center, -triangles[adjacent[0]].corner.dot(center))
			.normalize();
		const bitangent = new Vector3().crossVectors(center, reference).normalize();
		return adjacent.slice().sort((a, b) => {
			const ca = triangles[a].corner;
			const cb = triangles[b].corner;
			const angleA = Math.atan2(
				new Vector3().crossVectors(reference, ca).dot(bitangent),
				ca.dot(reference)
			);
			const angleB = Math.atan2(
				new Vector3().crossVectors(reference, cb).dot(bitangent),
				cb.dot(reference)
			);
			return angleA - angleB;
		});
	}

	return ordered;
}

export function generateEditableTerrain(
	seed: number,
	subdivisions: number,
	savedLevels: readonly number[] = [],
	savedBrushes: readonly EditableBrushId[] = []
): EditableTerrainData {
	const source = new IcosahedronGeometry(1, subdivisions);
	const position = source.attributes.position;
	const index = source.index;
	const triangleCount = index ? index.count / 3 : position.count / 3;

	const vertices: Vector3[] = [];
	const vertexIds = new Map<string, number>();
	const vertexTriangles: number[][] = [];
	const triangles: Triangle[] = [];
	const edgeMap = new Map<string, number[]>();
	const a = new Vector3();
	const b = new Vector3();
	const c = new Vector3();

	const ensureVertex = (point: Vector3): number => {
		const key = vertexKey(point);
		const existing = vertexIds.get(key);
		if (existing !== undefined) return existing;
		const id = vertices.length;
		vertices.push(point.clone());
		vertexIds.set(key, id);
		vertexTriangles.push([]);
		return id;
	};

	for (let face = 0; face < triangleCount; face++) {
		const i0 = index ? index.getX(face * 3) : face * 3;
		const i1 = index ? index.getX(face * 3 + 1) : face * 3 + 1;
		const i2 = index ? index.getX(face * 3 + 2) : face * 3 + 2;
		a.fromBufferAttribute(position, i0).normalize();
		b.fromBufferAttribute(position, i1).normalize();
		c.fromBufferAttribute(position, i2).normalize();
		const ids: [number, number, number] = [
			ensureVertex(a),
			ensureVertex(b),
			ensureVertex(c)
		];
		const centroid = new Vector3().copy(a).add(b).add(c).normalize();
		triangles.push({ ids, corner: centroid });
		for (const id of ids) vertexTriangles[id].push(face);
		for (let edge = 0; edge < 3; edge++) {
			const from = ids[edge];
			const to = ids[(edge + 1) % 3];
			const key = edgeKey(from, to);
			const list = edgeMap.get(key) ?? [];
			list.push(face);
			edgeMap.set(key, list);
		}
	}

	const useSavedLevels = savedLevels.length === vertices.length;
	const useSavedBrushes = savedBrushes.length === vertices.length;
	const tiles: EditableTile[] = [];
	const savedLevelsByTile: Array<number | undefined> = [];
	const savedBrushesByTile: Array<EditableBrushId | undefined> = [];
	const tileByVertex = new Array<number>(vertices.length).fill(-1);

	for (let vertex = 0; vertex < vertices.length; vertex++) {
		const center = vertices[vertex];
		const ordered = trianglesAroundVertex(
			vertex,
			vertexTriangles[vertex],
			triangles,
			edgeMap
		);
		if (ordered.length < 3) continue;

		let corners = ordered.map((triangleIndex) =>
			triangles[triangleIndex].corner.clone()
		);
		let winding = 0;
		for (let i = 0; i < corners.length; i++) {
			winding += new Vector3()
				.crossVectors(corners[i], corners[(i + 1) % corners.length])
				.dot(center);
		}
		if (winding < 0) {
			ordered.reverse();
			corners = ordered.map((triangleIndex) =>
				triangles[triangleIndex].corner.clone()
			);
		}

		const edgeNeighbors = ordered.map((triangleIndex, edge) => {
			const nextTriangle = triangles[ordered[(edge + 1) % ordered.length]];
			const currentTriangle = triangles[triangleIndex];
			const shared = currentTriangle.ids.find(
				(id) => id !== vertex && nextTriangle.ids.includes(id)
			);
			return shared ?? -1;
		});

		const tileIndex = tiles.length;
		tileByVertex[vertex] = tileIndex;
		tiles.push({
			index: tileIndex,
			center: center.clone(),
			corners,
			edgeNeighbors,
			baseLevel: levelFromDirection(center, seed)
		});
		savedLevelsByTile.push(useSavedLevels ? savedLevels[vertex] : undefined);
		savedBrushesByTile.push(useSavedBrushes ? savedBrushes[vertex] : undefined);
	}

	// Convert vertex indices to tile indices after all tiles exist.
	for (const tile of tiles) {
		tile.edgeNeighbors = tile.edgeNeighbors.map((vertex) =>
			vertex >= 0 ? tileByVertex[vertex] : -1
		);
	}

	// A single neighbour-smoothing pass removes isolated one-level spikes from
	// the seeded noise, so the planet reads as plateaus and cliffs rather than
	// a field of dark cracks. Saved levels are never smoothed.
	if (!useSavedLevels) {
		const original = tiles.map((tile) => tile.baseLevel);
		for (const tile of tiles) {
			let total = original[tile.index] * 2;
			let count = 2;
			for (const neighbor of tile.edgeNeighbors) {
				if (neighbor < 0 || neighbor >= original.length) continue;
				total += original[neighbor];
				count++;
			}
			tile.baseLevel = Math.max(
				EDITABLE_LEVEL_MIN,
				Math.min(EDITABLE_LEVEL_MAX, Math.round(total / count))
			);
		}
	}

	const levels: number[] = [];
	const brushes: EditableBrushId[] = [];
	for (const tile of tiles) {
		const saved = savedLevelsByTile[tile.index];
		const level = Number.isFinite(saved)
			? Math.max(
					EDITABLE_LEVEL_MIN,
					Math.min(EDITABLE_LEVEL_MAX, Math.round(saved as number))
				)
			: tile.baseLevel;
		const savedBrush = savedBrushesByTile[tile.index];
		const brush = isEditableBrushId(savedBrush)
			? savedBrush
			: defaultBrushForLevel(level);
		levels.push(level);
		brushes.push(brush);
	}

	source.dispose();
	return { seed, subdivisions, tiles, levels, brushes };
}

function radiusForLevel(level: number): number {
	return 1 + level * EDITABLE_LEVEL_STEP;
}

function tileColor(
	tile: EditableTile,
	seed: number,
	brushId: EditableBrushId,
	side = false
): Color {
	const brush = getEditableBrush(brushId);
	const color = new Color(side ? brush.sideColor : brush.topColor);
	const jitter = hash3(tile.index, seed, seed, seed) - 0.5;
	color.offsetHSL(jitter * 0.02, jitter * 0.04, jitter * 0.055);
	return color;
}

const BEVEL_INSET = 0.1;
const BEVEL_DROP = 0.008;

export function buildEditableTerrainGeometry(
	data: EditableTerrainData
): EditableTerrainGeometry {
	const positions: number[] = [];
	const colors: number[] = [];
	const normals: number[] = [];
	const tileByTopFace: number[] = [];

	const pushVertex = (position: Vector3, color: Color, normal: Vector3): void => {
		positions.push(position.x, position.y, position.z);
		colors.push(color.r, color.g, color.b);
		normals.push(normal.x, normal.y, normal.z);
	};

	const pushTriangle = (
		v0: Vector3,
		v1: Vector3,
		v2: Vector3,
		color: Color,
		normal: Vector3
	): void => {
		pushVertex(v0, color, normal);
		pushVertex(v1, color, normal);
		pushVertex(v2, color, normal);
	};

	const pushSmoothTriangle = (
		v0: Vector3,
		n0: Vector3,
		v1: Vector3,
		n1: Vector3,
		v2: Vector3,
		n2: Vector3,
		color: Color
	): void => {
		pushVertex(v0, color, n0);
		pushVertex(v1, color, n1);
		pushVertex(v2, color, n2);
	};

	const innerCornersFor = (tile: EditableTile): Vector3[] =>
		tile.corners.map((corner) =>
			tile.center
				.clone()
				.lerp(corner, 1 - BEVEL_INSET)
				.normalize()
		);

	// Top faces are built first so every raycast face index before the bevel/
	// side-wall pass maps directly into tileByTopFace.
	for (const tile of data.tiles) {
		const level = data.levels[tile.index] ?? tile.baseLevel;
		const brushId = data.brushes[tile.index] ?? defaultBrushForLevel(level);
		const radius = radiusForLevel(level);
		const color = tileColor(tile, data.seed, brushId);
		const center = tile.center.clone().multiplyScalar(radius);
		const normal = tile.center;
		const inner = innerCornersFor(tile);
		for (let edge = 0; edge < tile.corners.length; edge++) {
			const c0 = inner[edge].clone().multiplyScalar(radius);
			const c1 = inner[(edge + 1) % tile.corners.length]
				.clone()
				.multiplyScalar(radius);
			pushTriangle(center, c0, c1, color, normal);
			tileByTopFace.push(tile.index);
		}
	}

	// A small raised bevel around every polygon. The outer rim is slightly
	// lower than the flat top, so neighbouring tiles meet through a soft chamfer
	// instead of a razor-sharp crack.
	for (const tile of data.tiles) {
		const level = data.levels[tile.index] ?? tile.baseLevel;
		const brushId = data.brushes[tile.index] ?? defaultBrushForLevel(level);
		const radius = radiusForLevel(level);
		const outerRadius = radius - BEVEL_DROP;
		const color = tileColor(tile, data.seed, brushId).multiplyScalar(0.96);
		const inner = innerCornersFor(tile);
		const centerNormal = tile.center;
		for (let edge = 0; edge < tile.corners.length; edge++) {
			const c0 = tile.corners[edge];
			const c1 = tile.corners[(edge + 1) % tile.corners.length];
			const outer0 = c0.clone().multiplyScalar(outerRadius);
			const outer1 = c1.clone().multiplyScalar(outerRadius);
			const inner0 = inner[edge].clone().multiplyScalar(radius);
			const inner1 = inner[(edge + 1) % tile.corners.length]
				.clone()
				.multiplyScalar(radius);

			const faceNormal = new Vector3()
				.subVectors(outer1, outer0)
				.cross(new Vector3().subVectors(inner0, outer0))
				.normalize();
			if (faceNormal.lengthSq() < 1e-8) faceNormal.copy(tile.center);
			if (faceNormal.dot(tile.center) < 0) faceNormal.negate();
			const outerNormal = faceNormal.clone().addScaledVector(tile.center, 0.45).normalize();

			pushSmoothTriangle(
				outer0,
				outerNormal,
				outer1,
				outerNormal,
				inner1,
				centerNormal,
				color
			);
			pushSmoothTriangle(
				outer0,
				outerNormal,
				inner1,
				centerNormal,
				inner0,
				centerNormal,
				color
			);
		}
	}

	// Cliffs connect the outer rim of the higher tile to the outer rim of the
	// lower tile. Both rims already carry the bevel, so the transition is a
	// chamfered slope instead of a full-height vertical wall.
	for (const tile of data.tiles) {
		const level = data.levels[tile.index] ?? tile.baseLevel;
		const brushId = data.brushes[tile.index] ?? defaultBrushForLevel(level);
		for (let edge = 0; edge < tile.corners.length; edge++) {
			const neighborIndex = tile.edgeNeighbors[edge];
			if (neighborIndex < 0 || neighborIndex >= data.tiles.length) continue;
			const neighborLevel = data.levels[neighborIndex] ?? data.tiles[neighborIndex].baseLevel;
			if (level <= neighborLevel) continue;

			const highRadius = radiusForLevel(level) - BEVEL_DROP;
			const lowRadius = radiusForLevel(neighborLevel) - BEVEL_DROP;
			const c0 = tile.corners[edge];
			const c1 = tile.corners[(edge + 1) % tile.corners.length];
			const h0 = c0.clone().multiplyScalar(highRadius);
			const h1 = c1.clone().multiplyScalar(highRadius);
			const l0 = c0.clone().multiplyScalar(lowRadius);
			const l1 = c1.clone().multiplyScalar(lowRadius);
			const normal = new Vector3()
				.subVectors(h1, h0)
				.cross(new Vector3().subVectors(l0, h0))
				.normalize();
			if (normal.lengthSq() < 1e-8) normal.copy(tile.center);
			if (normal.dot(tile.center) < 0) normal.negate();
			const sideColor = tileColor(tile, data.seed, brushId, true);
			pushTriangle(h0, h1, l1, sideColor, normal);
			pushTriangle(h0, l1, l0, sideColor, normal);
		}
	}

	const edgePositions: number[] = [];
	for (const tile of data.tiles) {
		const level = data.levels[tile.index] ?? tile.baseLevel;
		const radius = (radiusForLevel(level) - BEVEL_DROP) * 1.0015;
		for (let edge = 0; edge < tile.corners.length; edge++) {
			const c0 = tile.corners[edge].clone().multiplyScalar(radius);
			const c1 = tile.corners[(edge + 1) % tile.corners.length]
				.clone()
				.multiplyScalar(radius);
			edgePositions.push(c0.x, c0.y, c0.z, c1.x, c1.y, c1.z);
		}
	}
	const edgeGeometry = new BufferGeometry();
	edgeGeometry.setAttribute(
		'position',
		new BufferAttribute(new Float32Array(edgePositions), 3)
	);
	edgeGeometry.computeBoundingSphere();
	edgeGeometry.name = 'EditablePolygonEdges';

	const coastPositions: number[] = [];
	const foamRadius = EDITABLE_WATER_RADIUS + 0.003;
	for (const tile of data.tiles) {
		const level = data.levels[tile.index] ?? tile.baseLevel;
		if (level < 0) continue;
		for (let edge = 0; edge < tile.corners.length; edge++) {
			const neighborIndex = tile.edgeNeighbors[edge];
			if (neighborIndex < 0 || neighborIndex >= data.tiles.length) continue;
			const neighborLevel = data.levels[neighborIndex] ?? data.tiles[neighborIndex].baseLevel;
			if (neighborLevel >= 0) continue;

			const c0 = tile.corners[edge];
			const c1 = tile.corners[(edge + 1) % tile.corners.length];
			const waterCenter = data.tiles[neighborIndex].center;
			const w0 = c0.clone().lerp(waterCenter, 0.18).normalize().multiplyScalar(foamRadius);
			const w1 = c1.clone().lerp(waterCenter, 0.18).normalize().multiplyScalar(foamRadius);
			const e0 = c0.clone().multiplyScalar(foamRadius);
			const e1 = c1.clone().multiplyScalar(foamRadius);
			coastPositions.push(
				e0.x, e0.y, e0.z,
				e1.x, e1.y, e1.z,
				w1.x, w1.y, w1.z,
				e0.x, e0.y, e0.z,
				w1.x, w1.y, w1.z,
				w0.x, w0.y, w0.z
			);
		}
	}
	const coastFoamGeometry = new BufferGeometry();
	coastFoamGeometry.setAttribute(
		'position',
		new BufferAttribute(new Float32Array(coastPositions), 3)
	);
	coastFoamGeometry.computeBoundingSphere();
	coastFoamGeometry.name = 'EditableCoastFoam';

	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
	geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
	geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
	geometry.computeBoundingSphere();
	geometry.name = 'EditablePolygonTerrainGeometry';

	const water = new IcosahedronGeometry(EDITABLE_WATER_RADIUS, Math.max(2, data.subdivisions + 1));
	water.name = 'EditableWaterGeometry';

	return {
		geometry,
		waterGeometry: water,
		edgeGeometry,
		coastFoamGeometry,
		tileCount: data.tiles.length,
		tileByTopFace
	};
}

export function tileAtFace(data: EditableTerrainData, tileIndex: number): EditableTile | null {
	if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= data.tiles.length) {
		return null;
	}
	return data.tiles[tileIndex];
}

export function editTileLevel(
	data: EditableTerrainData,
	tileIndex: number,
	delta: number
): boolean {
	const tile = tileAtFace(data, tileIndex);
	if (!tile) return false;
	const current = data.levels[tileIndex] ?? tile.baseLevel;
	const next = Math.max(EDITABLE_LEVEL_MIN, Math.min(EDITABLE_LEVEL_MAX, current + delta));
	if (next === current) return false;
	data.levels[tileIndex] = next;
	return true;
}

export function paintTileBrush(
	data: EditableTerrainData,
	tileIndex: number,
	brushId: EditableBrushId
): boolean {
	const tile = tileAtFace(data, tileIndex);
	if (!tile) return false;
	if (data.brushes[tileIndex] === brushId) return false;
	data.brushes[tileIndex] = brushId;
	return true;
}
