import {
	Box3,
	Mesh,
	MeshBasicMaterial,
	Vector3,
	type AnimationMixer,
	type BatchedMesh,
	type Group,
	type Object3D,
	type ShaderMaterial,
	type WebGLRenderer
} from 'three';
import {
	createPlanetDecorations,
	type PlanetDecorations
} from '$lib/planets/planetDecorations';
import type {
	PlanetDefinition,
	PlanetEnvironment,
	PlanetQuestDefinition
} from '$lib/planets/types';
import { createEditablePlanetBase } from './createEditablePlanet';
import { createGameplaySceneGroup } from './createGameplayScene';
import { createIntroSceneGroup } from './createIntroScene';
import { ensureNormals } from './geometryAttributes';
import { gameplayCollisionPaths } from './introAssets';
import { loadDracoGeometry } from './loadGeometry';
import {
	createCharacterMaterial,
	createMessengerMaterials,
	type MessengerMaterialSet
} from './materials';
import { buildPlanetCollisionIndex, combineCollisionIndices, type PlanetCollisionIndex } from './planetCollision';
import { createWalkInput, type WalkInput } from './pointerLook';
import { createWalkController, type WalkController } from './walkController';
import { createWalkRig, type WalkRig } from './walkCharacter';

export type WalkSceneBundle = {
	/** The intro planet group, reused as-is. */
	group: Group;
	materials: MessengerMaterialSet;
	character: Object3D;
	controller: WalkController;
	input?: WalkInput;
	/** Exposed so callers can probe the ground the character stands on. */
	collision: PlanetCollisionIndex;
	/** Placed NPCs/props/buildings, including quest NPC instances. */
	decorations?: PlanetDecorations;
	quest?: PlanetQuestDefinition;
	/** Present-world extras, wired into the per-frame material updates. */
	planetScale?: number;
	terrainMaterial?: ShaderMaterial;
	treeLeavesMaterial?: ShaderMaterial;
	propMaterials?: ShaderMaterial[];
	gameplayWater?: BatchedMesh;
	gameplayWaterMaterial?: ShaderMaterial;
	beachFoam?: Mesh;
	beachFoamMaterial?: ShaderMaterial;
	/** Invisible hit meshes, exposed for a wireframe collision debug view. */
	collisionMeshes?: Mesh[];
	/** Placed NPCs / props from the planet definition. */
	decorationsRoot?: Group;
	npcMixers?: AnimationMixer[];
	environment?: PlanetEnvironment;
	dispose(): void;
};

export type WalkSceneOptions = {
	/** Fires when pointer lock is taken or released, for the on-screen hint. */
	onLockChange?(locked: boolean): void;
	/** `intro` is the demo planet; `present` is the real game world. */
	world?: 'intro' | 'present';
	/** Saved planet to load decorations from. */
	planet?: PlanetDefinition;
};

/**
 * The walker lives on the *intro* planet, so this reuses `createIntroSceneGroup`
 * rather than duplicating the planet, water, trees and clouds.
 *
 * Walk mode fits the planet to a much larger diameter than the orbit preview:
 * at the preview's 14 units the 1.6-unit avatar looked like a giant. The 40-unit
 * world keeps the same controller/camera tuning while restoring a believable
 * person-to-planet ratio.
 *
 * The character is added to the scene directly, NOT to the returned group: that
 * group carries `fitGroup`'s scale, which must not leak into the character's
 * world transform.
 */
export async function createWalkSceneGroup(
	renderer: WebGLRenderer,
	options: WalkSceneOptions = {}
): Promise<WalkSceneBundle> {
	if (options.world === 'present') {
		return createPresentWalkScene(renderer, options);
	}

	const intro = await createIntroSceneGroup(renderer, { targetSize: 40 });

	intro.group.updateMatrixWorld(true);
	const planet = intro.group.getObjectByName('Planet');
	if (!(planet instanceof Mesh)) {
		throw new Error('Intro scene is missing its Planet mesh.');
	}

	// The cloud band is a decorative shell meant to be seen from orbit. At ground
	// level the camera sits inside it, so it slices across the avatar and the
	// terrain through its transparent, depth-write-disabled material.
	const clouds = intro.group.getObjectByName('Clouds');
	if (clouds) clouds.visible = false;

	const terrainIndex = buildPlanetCollisionIndex(planet);

	// The sea is a shell below the terrain; folding it in keeps the walker on the
	// water instead of dropping into a drained basin.
	const water = intro.group.getObjectByName('Water');
	const surfaces = [terrainIndex];
	if (water instanceof Mesh) {
		surfaces.push(buildPlanetCollisionIndex(water, terrainIndex.center));
	}
	const collision: PlanetCollisionIndex = combineCollisionIndices(surfaces);

	// The tree layer spans the same radius band the camera sits in, so without
	// this the boom parks inside a canopy and the avatar disappears behind
	// leaves. Trees stay out of the ground query: the character walks through
	// them, and including them would stand it on the treetops.
	const trees = intro.group.getObjectByName('Trees');
	const cameraCollision: PlanetCollisionIndex =
		trees instanceof Mesh
			? combineCollisionIndices([...surfaces, buildPlanetCollisionIndex(trees, terrainIndex.center)])
			: collision;

	// materials.atlas is shared with the planet and trees, so the character needs
	// its own copy.
	const characterMaterial = createCharacterMaterial(intro.materials);
	const rig: WalkRig = await createWalkRig(characterMaterial);

	const input = createWalkInput(renderer.domElement);
	input.onLockChange = (locked) => options.onLockChange?.(locked);

	const controller = createWalkController({
		object: rig.object,
		collision,
		input,
		height: rig.height,
		mixer: rig.mixer,
		clips: rig.clips,
		cameraCollision
	});

	let disposed = false;

	return {
		group: intro.group,
		materials: intro.materials,
		character: rig.object,
		controller,
		collision,
		dispose() {
			if (disposed) return;
			disposed = true;
			controller.dispose();
			input.dispose();
			rig.dispose();
			collision.dispose();
			if (cameraCollision !== collision) cameraCollision.dispose();
			(characterMaterial as ShaderMaterial).dispose();
		}
	};
}

/**
 * The real game world: the present planet, its preserved terrain materials,
 * and the reference collision hit meshes. The visible terrain is fitted to 40
 * units so the 1.6-unit avatar is no longer a giant.
 */
async function createPresentWalkScene(
	renderer: WebGLRenderer,
	options: WalkSceneOptions
): Promise<WalkSceneBundle> {
	if (options.planet?.base.kind === 'editable') {
		return createEditableWalkScene(renderer, options.planet, options);
	}
	const gameplay = await createGameplaySceneGroup(renderer, { targetSize: 40 });
	gameplay.group.updateMatrixWorld(true);

	// The planet centre is shared by every collision index; compute it before
	// the invisible hit meshes are appended.
	const center = new Box3().setFromObject(gameplay.group).getCenter(new Vector3());

	const hitGeometries = await Promise.all(
		gameplayCollisionPaths.map((path) => loadDracoGeometry(path))
	);
	const hitMaterial = new MeshBasicMaterial();
	const hitMeshes = hitGeometries.map((geometry) => {
		ensureNormals(geometry);
		const mesh = new Mesh(geometry, hitMaterial);
		mesh.visible = false;
		// As children of the fitted planet group, the hit meshes inherit the same
		// world scale as the visible terrain.
		gameplay.group.add(mesh);
		return mesh;
	});
	gameplay.group.updateMatrixWorld(true);

	const collision = combineCollisionIndices(
		hitMeshes.map((mesh) => buildPlanetCollisionIndex(mesh, center))
	);

	// The gameplay bundle exposes the atlas texture, not a MessengerMaterialSet;
	// build a small set for the character material and light updates.
	const materialSet = createMessengerMaterials(gameplay.atlas, gameplay.atlas);
	const characterMaterial = createCharacterMaterial(materialSet);
	const rig = await createWalkRig(characterMaterial);

	const input = createWalkInput(renderer.domElement);
	input.onLockChange = (locked) => options.onLockChange?.(locked);

	const controller = createWalkController({
		object: rig.object,
		collision,
		input,
		height: rig.height,
		mixer: rig.mixer,
		clips: rig.clips,
		cameraCollision: collision
	});

	let decorations: PlanetDecorations | null = null;
	if (options.planet && options.planet.decorations.length > 0) {
		decorations = await createPlanetDecorations(
			options.planet,
			collision,
			characterMaterial
		);
	}

	let disposed = false;

	return {
		group: gameplay.group,
		planetScale: gameplay.planetScale,
		materials: materialSet,
		character: rig.object,
		controller,
		input,
		collision,
		decorations: decorations ?? undefined,
		quest: options.planet?.quest,
		terrainMaterial: gameplay.terrainMaterial,
		treeLeavesMaterial: gameplay.treeLeavesMaterial,
		propMaterials: gameplay.propMaterials,
		gameplayWater: gameplay.gameplayWater,
		gameplayWaterMaterial: gameplay.gameplayWaterMaterial,
		beachFoam: gameplay.beachFoam,
		beachFoamMaterial: gameplay.beachFoamMaterial,
		collisionMeshes: hitMeshes,
		decorationsRoot: decorations?.root,
		npcMixers: decorations?.npcMixers,
		environment: options.planet?.environment,
		dispose() {
			if (disposed) return;
			disposed = true;
			decorations?.dispose();
			controller.dispose();
			input.dispose();
			rig.dispose();
			collision.dispose();
			(characterMaterial as ShaderMaterial).dispose();
			materialSet.atlas.dispose();
			materialSet.water.dispose();
			materialSet.clouds.dispose();
			gameplay.lut.dispose();
			hitMaterial.dispose();
			for (const geometry of hitGeometries) geometry.dispose();
		}
	};
}

/**
 * Walkable variant of the procedural base. The editable planet has no baked
 * water/beach materials or hitmesh; its generated top surface is already the
 * collision mesh. NPCs/props/buildings reuse the same decoration layer.
 */
async function createEditableWalkScene(
	renderer: WebGLRenderer,
	planet: PlanetDefinition,
	options: WalkSceneOptions
): Promise<WalkSceneBundle> {
	const base = await createEditablePlanetBase(renderer, planet);
	const materialSet = createMessengerMaterials(base.atlas, base.atlas);
	const characterMaterial = createCharacterMaterial(materialSet);
	const rig = await createWalkRig(characterMaterial);
	const input = createWalkInput(renderer.domElement);
	input.onLockChange = (locked) => options.onLockChange?.(locked);
	const controller = createWalkController({
		object: rig.object,
		collision: base.collision,
		input,
		height: rig.height,
		mixer: rig.mixer,
		clips: rig.clips,
		cameraCollision: base.collision
	});

	let decorations: PlanetDecorations | null = null;
	if (planet.decorations.length > 0) {
		decorations = await createPlanetDecorations(planet, base.collision, characterMaterial);
	}

	let disposed = false;
	return {
		group: base.group,
		planetScale: base.planetScale,
		materials: materialSet,
		character: rig.object,
		controller,
		input,
		collision: base.collision,
		decorations: decorations ?? undefined,
		quest: planet.quest,
		terrainMaterial: base.terrainMaterial,
		treeLeavesMaterial: base.treeLeavesMaterial,
		propMaterials: base.propMaterials,
		gameplayWater: base.gameplayWater,
		gameplayWaterMaterial: base.gameplayWaterMaterial,
		beachFoam: base.beachFoam,
		beachFoamMaterial: base.beachFoamMaterial,
		decorationsRoot: decorations?.root,
		npcMixers: decorations?.npcMixers,
		environment: planet.environment,
		dispose() {
			if (disposed) return;
			disposed = true;
			decorations?.dispose();
			controller.dispose();
			input.dispose();
			rig.dispose();
			(characterMaterial as ShaderMaterial).dispose();
			materialSet.atlas.dispose();
			materialSet.water.dispose();
			materialSet.clouds.dispose();
			base.dispose();
		}
	};
}
