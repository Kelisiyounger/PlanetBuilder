import {
	AnimationMixer,
	BoxGeometry,
	ConeGeometry,
	CylinderGeometry,
	Group,
	Mesh,
	MeshStandardMaterial,
	Quaternion,
	Vector3,
	type Material,
	type Object3D
} from 'three';
import { ensureNormals, ensureTerrainAttributes } from '$lib/messenger/geometryAttributes';
import { loadDracoGeometry } from '$lib/messenger/loadGeometry';
import {
	loadBatchedDracoGeometriesWithRig,
	loadDracoGeometryWithRig
} from '$lib/messenger/skinGeometry';
import { createSkin, createSkinAnimation } from '$lib/messenger/skinMesh';
import { orientationFromUpAndHeading } from '$lib/messenger/walkController';
import type {
	GroundHit,
	PlanetCollisionIndex
} from '$lib/messenger/planetCollision';
import { getPlanetAsset, type PlanetAsset } from './planetAssets';
import type { PlanetDecoration } from './types';

export type DecorationInstance = {
	definition: PlanetDecoration;
	object: Object3D;
	mixer: AnimationMixer | null;
	dispose(): void;
};

export type PlanetDecorations = {
	root: Group;
	instances: DecorationInstance[];
	npcMixers: AnimationMixer[];
	dispose(): void;
};

const scratchHit: GroundHit = { hit: false, radius: 0, normal: new Vector3() };
const scratchTangent = new Vector3();
const scratchQuaternion = new Quaternion();

export function directionFromPoint(point: Vector3, center: Vector3): [number, number, number] {
	const direction = point.clone().sub(center).normalize();
	return [direction.x, direction.y, direction.z];
}

/** Deterministic tangent basis so the editor and the game agree on heading. */
function headingQuaternion(direction: Vector3, heading: number): Quaternion {
	scratchTangent.set(1, 0, 0).addScaledVector(direction, -direction.x);
	if (scratchTangent.lengthSq() < 1e-6) {
		scratchTangent.set(0, 0, 1).addScaledVector(direction, -direction.z);
	}
	scratchTangent.normalize().applyAxisAngle(direction, heading);
	return orientationFromUpAndHeading(direction, scratchTangent, scratchQuaternion);
}

export function applyDecorationTransform(
	object: Object3D,
	decoration: PlanetDecoration,
	collision: PlanetCollisionIndex
): void {
	const direction = new Vector3(...decoration.direction).normalize();
	collision.queryRadial(direction, scratchHit);
	const radius = scratchHit.hit ? scratchHit.radius : collision.maxRadius;
	object.position.copy(collision.center).addScaledVector(direction, radius + 0.01);
	object.quaternion.copy(headingQuaternion(direction, decoration.heading));
	object.scale.setScalar(decoration.scale);
}

async function buildNpc(
	asset: PlanetAsset,
	material: Material
): Promise<{ object: Group; mixer: AnimationMixer | null; dispose(): void }> {
	if (!asset.model || !asset.bones || !asset.idle) {
		throw new Error(`NPC asset ${asset.key} is incomplete`);
	}
	const [model, bones, idle] = await Promise.all([
		loadDracoGeometryWithRig(asset.model),
		loadDracoGeometryWithRig(asset.bones),
		loadDracoGeometryWithRig(asset.idle)
	]);
	const mesh = createSkin(model, bones, material);
	mesh.computeBoundingBox();
	const box = mesh.boundingBox;
	const nativeHeight = box ? box.max.y - box.min.y : 0;
	if (nativeHeight > 0) mesh.scale.setScalar(asset.targetSize / nativeHeight);
	mesh.frustumCulled = false;

	const clip = createSkinAnimation('idle', idle);
	const mixer = new AnimationMixer(mesh);
	if (clip.duration > 0) {
		mixer.clipAction(clip).play();
		mixer.setTime(Math.random() * clip.duration);
	}

	const group = new Group();
	group.add(mesh);
	return {
		object: group,
		mixer,
		dispose() {
			mixer.stopAllAction();
			mixer.uncacheRoot(mesh);
			model.dispose();
			bones.dispose();
			idle.dispose();
		}
	};
}

async function buildProp(
	asset: PlanetAsset,
	material: Material
): Promise<{ object: Group; mixer: null; dispose(): void }> {
	if (!asset.path) throw new Error(`Prop asset ${asset.key} has no path`);
	const geometry = await loadDracoGeometry(asset.path);
	ensureNormals(geometry);
	geometry.computeBoundingBox();
	const box = geometry.boundingBox;
	const size = box ? box.getSize(new Vector3()) : new Vector3(1, 1, 1);
	const scale = asset.targetSize / Math.max(size.x, size.y, size.z, 0.001);
	const mesh = new Mesh(geometry, material);
	mesh.scale.setScalar(scale);
	if (box) mesh.position.y = -box.min.y * scale;
	mesh.frustumCulled = false;

	const group = new Group();
	group.add(mesh);
	return {
		object: group,
		mixer: null,
		dispose() {
			geometry.dispose();
		}
	};
}

/**
 * A building prefab is one batch from the baked Messenger terrain. The batch
 * carries the original atlas UVs / surface attributes, so the same material
 * used by the planet can render it. Normalize the batch to a local +Y-up
 * prefab so the existing decoration placement code can snap it to any planet.
 */
function buildProceduralTree(
	asset: PlanetAsset
): { object: Group; mixer: null; dispose(): void } {
	const group = new Group();
	const trunkGeometry = new CylinderGeometry(0.07, 0.12, 1, 6);
	const trunkMaterial = new MeshStandardMaterial({
		color: '#7a5a41',
		roughness: 1,
		metalness: 0,
		flatShading: true
	});
	const trunk = new Mesh(trunkGeometry, trunkMaterial);
	trunk.position.y = 0.5;
	group.add(trunk);

	const foliageGeometry = new ConeGeometry(0.62, 1.5, 6);
	const foliageMaterial = new MeshStandardMaterial({
		color: '#6f9a5c',
		emissive: '#263a20',
		emissiveIntensity: 0.45,
		roughness: 1,
		metalness: 0,
		flatShading: true
	});
	const lower = new Mesh(foliageGeometry, foliageMaterial);
	lower.position.y = 1.15;
	group.add(lower);
	const upper = new Mesh(foliageGeometry, foliageMaterial);
	upper.position.y = 1.9;
	upper.scale.setScalar(0.72);
	group.add(upper);

	const scale = asset.targetSize / 2.6;
	group.scale.setScalar(scale);
	return {
		object: group,
		mixer: null,
		dispose() {
			trunkGeometry.dispose();
			trunkMaterial.dispose();
			foliageGeometry.dispose();
			foliageMaterial.dispose();
		}
	};
}

function buildProceduralHouse(
	asset: PlanetAsset
): { object: Group; mixer: null; dispose(): void } {
	const group = new Group();
	const wallGeometry = new BoxGeometry(0.9, 0.55, 0.72);
	const wallMaterial = new MeshStandardMaterial({
		color: '#d8c8a4',
		roughness: 1,
		metalness: 0,
		flatShading: true
	});
	const walls = new Mesh(wallGeometry, wallMaterial);
	walls.position.y = 0.275;
	group.add(walls);

	const roofGeometry = new ConeGeometry(0.73, 0.46, 4);
	const roofMaterial = new MeshStandardMaterial({
		color: '#a64f3f',
		roughness: 1,
		metalness: 0,
		flatShading: true
	});
	const roof = new Mesh(roofGeometry, roofMaterial);
	roof.rotation.y = Math.PI / 4;
	roof.position.y = 0.78;
	group.add(roof);

	const doorGeometry = new BoxGeometry(0.18, 0.3, 0.04);
	const doorMaterial = new MeshStandardMaterial({
		color: '#5b4635',
		roughness: 1,
		metalness: 0
	});
	const door = new Mesh(doorGeometry, doorMaterial);
	door.position.set(0, 0.15, 0.38);
	group.add(door);

	const scale = asset.targetSize / 1.05;
	group.scale.setScalar(scale);
	return {
		object: group,
		mixer: null,
		dispose() {
			wallGeometry.dispose();
			wallMaterial.dispose();
			roofGeometry.dispose();
			roofMaterial.dispose();
			doorGeometry.dispose();
			doorMaterial.dispose();
		}
	};
}

async function buildBuilding(
	asset: PlanetAsset,
	material: Material
): Promise<{ object: Group; mixer: null; dispose(): void }> {
	if (asset.procedural === 'tree') {
		return buildProceduralTree(asset);
	}
	if (asset.procedural === 'house') {
		return buildProceduralHouse(asset);
	}
	if (!asset.path || asset.batchIndex === undefined) {
		throw new Error(`Building asset ${asset.key} has no source batch`);
	}
	const batches = await loadBatchedDracoGeometriesWithRig(asset.path);
	const source = batches[asset.batchIndex];
	if (!source) {
		for (const batch of batches) batch.dispose();
		throw new Error(`Building batch ${asset.batchIndex} not found in ${asset.path}`);
	}

	const geometry = source.clone();
	for (const batch of batches) batch.dispose();
	ensureTerrainAttributes(geometry);
	ensureNormals(geometry);
	geometry.computeBoundingBox();
	const box = geometry.boundingBox;
	if (!box) {
		geometry.dispose();
		throw new Error(`Building batch ${asset.batchIndex} has no bounds`);
	}

	const center = box.getCenter(new Vector3());
	const up = center.lengthSq() > 1e-6 ? center.clone().normalize() : new Vector3(0, 1, 0);
	geometry.translate(-center.x, -center.y, -center.z);
	geometry.applyQuaternion(
		new Quaternion().setFromUnitVectors(up, new Vector3(0, 1, 0))
	);
	geometry.computeBoundingBox();
	const localBox = geometry.boundingBox;
	const size = localBox ? localBox.getSize(new Vector3()) : new Vector3(1, 1, 1);
	const scale = asset.targetSize / Math.max(size.x, size.y, size.z, 0.001);

	const mesh = new Mesh(geometry, material);
	mesh.scale.setScalar(scale);
	if (localBox) mesh.position.y = -localBox.min.y * scale;
	mesh.frustumCulled = false;

	const group = new Group();
	group.add(mesh);
	return {
		object: group,
		mixer: null,
		dispose() {
			geometry.dispose();
		}
	};
}

export async function createDecorationInstance(
	decoration: PlanetDecoration,
	collision: PlanetCollisionIndex,
	material: Material
): Promise<DecorationInstance> {
	const asset = getPlanetAsset(decoration.asset);
	if (!asset) throw new Error(`Unknown planet asset: ${decoration.asset}`);

	const built =
		asset.kind === 'npc'
			? await buildNpc(asset, material)
			: asset.kind === 'building'
				? await buildBuilding(asset, material)
				: await buildProp(asset, material);

	const wrapper = new Group();
	wrapper.name = `decoration:${decoration.id}`;
	wrapper.add(built.object);
	applyDecorationTransform(wrapper, decoration, collision);

	return {
		definition: decoration,
		object: wrapper,
		mixer: built.mixer,
		dispose() {
			built.dispose();
		}
	};
}

export async function createPlanetDecorations(
	planet: { decorations: PlanetDecoration[] },
	collision: PlanetCollisionIndex,
	material: Material
): Promise<PlanetDecorations> {
	const root = new Group();
	root.name = 'PlanetDecorations';
	const instances: DecorationInstance[] = [];
	const npcMixers: AnimationMixer[] = [];

	for (const decoration of planet.decorations) {
		try {
			const instance = await createDecorationInstance(decoration, collision, material);
			instances.push(instance);
			root.add(instance.object);
			if (instance.mixer) npcMixers.push(instance.mixer);
		} catch (error) {
			console.warn(`Skipping decoration ${decoration.asset} (${decoration.id})`, error);
		}
	}

	return {
		root,
		instances,
		npcMixers,
		dispose() {
			for (const instance of instances) instance.dispose();
			root.clear();
		}
	};
}
