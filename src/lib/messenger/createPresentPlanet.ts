import {
	Box3,
	Mesh,
	MeshBasicMaterial,
	Vector3,
	type BatchedMesh,
	type Group,
	type ShaderMaterial,
	type Texture,
	type WebGLRenderer
} from 'three';
import { createGameplaySceneGroup } from './createGameplayScene';
import { ensureNormals } from './geometryAttributes';
import { gameplayCollisionPaths } from './introAssets';
import { loadDracoGeometry } from './loadGeometry';
import {
	buildPlanetCollisionIndex,
	combineCollisionIndices,
	type PlanetCollisionIndex
} from './planetCollision';
import type { EditableBrushId } from '$lib/planets/editableBrushes';

/**
 * The visible present planet plus its collision index. Shared by the walk/game
 * modes and the planet editor, so both snap to exactly the same surface.
 */
export type EditableTerrainEditor = {
	/** Changes one tile level; returns false when the face is not a tile top. */
	editFace(faceIndex: number, delta: number): boolean;
	/** Paints one tile's surface brush. */
	paintFace(faceIndex: number, brush: EditableBrushId): boolean;
	/** Resolves a raycast top-face index to a stable polygon tile index. */
	tileIndexAtFace(faceIndex: number): number | null;
	/** Rebuilds the base from a new seed; levels reset to the generated ones. */
	regenerate(seed?: number): void;
};

export type PresentPlanetBase = {
	group: Group;
	atlas: Texture;
	terrainMaterial?: ShaderMaterial;
	treeLeavesMaterial?: ShaderMaterial;
	propMaterials?: ShaderMaterial[];
	gameplayWater?: BatchedMesh;
	gameplayWaterMaterial?: ShaderMaterial;
	beachFoam?: Mesh;
	beachFoamMaterial?: ShaderMaterial;
	lut?: Texture;
	cloudNoise512?: Texture;
	planetScale: number;
	/** Planet centre in world space. */
	center: Vector3;
	collision: PlanetCollisionIndex;
	/** Invisible hit meshes, exposed for debug/wireframe. */
	hitMeshes: Mesh[];
	/** Present only for editable procedural bases. */
	terrainEditor?: EditableTerrainEditor;
	dispose(): void;
};

export async function createPresentPlanetBase(
	renderer: WebGLRenderer,
	options: { targetSize?: number } = {}
): Promise<PresentPlanetBase> {
	const gameplay = await createGameplaySceneGroup(renderer, {
		targetSize: options.targetSize ?? 40
	});
	gameplay.group.updateMatrixWorld(true);

	const center = new Box3().setFromObject(gameplay.group).getCenter(new Vector3());

	const hitGeometries = await Promise.all(
		gameplayCollisionPaths.map((path) => loadDracoGeometry(path))
	);
	const hitMaterial = new MeshBasicMaterial();
	const hitMeshes = hitGeometries.map((geometry) => {
		ensureNormals(geometry);
		const mesh = new Mesh(geometry, hitMaterial);
		mesh.visible = false;
		// Child of the fitted group so its world transform matches the terrain.
		gameplay.group.add(mesh);
		return mesh;
	});
	gameplay.group.updateMatrixWorld(true);

	const collision = combineCollisionIndices(
		hitMeshes.map((mesh) => buildPlanetCollisionIndex(mesh, center))
	);

	return {
		group: gameplay.group,
		atlas: gameplay.atlas,
		terrainMaterial: gameplay.terrainMaterial,
		treeLeavesMaterial: gameplay.treeLeavesMaterial,
		propMaterials: gameplay.propMaterials,
		gameplayWater: gameplay.gameplayWater,
		gameplayWaterMaterial: gameplay.gameplayWaterMaterial,
		beachFoam: gameplay.beachFoam,
		beachFoamMaterial: gameplay.beachFoamMaterial,
		lut: gameplay.lut,
		cloudNoise512: gameplay.cloudNoise512,
		planetScale: gameplay.planetScale,
		center,
		collision,
		hitMeshes,
		dispose() {
			collision.dispose();
			hitMaterial.dispose();
			for (const geometry of hitGeometries) geometry.dispose();
		}
	};
}
