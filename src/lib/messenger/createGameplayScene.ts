import {
	Box3,
	Group,
	Mesh,
	NearestFilter,
	SRGBColorSpace,
	TextureLoader,
	Vector3,
	type BatchedMesh,
	type ShaderMaterial,
	type Texture,
	type WebGLRenderer
} from 'three';
import { createBeachFoamMaterial } from './beachFoam';
import { ensureNormals } from './geometryAttributes';
import { createGameplayTerrainGroup, createTreeLeavesGroup } from './gameplayTerrain';
import { createGameplayWaterMesh, setGameplayWaterLight } from './gameplayWater';
import { gameplayGeometryPaths, introTexturePaths } from './introAssets';
import { loadDracoGeometry } from './loadGeometry';
import { initKtx2Loader, loadKtx2Texture } from './loadTextures';
import { attachGameplayProps, createPropMaterial } from './postProcessing';
import { createTerrainMaterial } from './terrainMaterial';
import { createTreeLeavesMaterial } from './treeLeaves';

const textureLoader = new TextureLoader();

function fitGameplayGroup(group: Group, targetSize = 18): number {
	group.updateMatrixWorld(true);
	const box = new Box3().setFromObject(group);
	const size = box.getSize(new Vector3());
	const scale = targetSize / Math.max(size.x, size.y, size.z, 0.001);
	const center = box.getCenter(new Vector3());
	group.scale.setScalar(scale);
	group.position.sub(center.multiplyScalar(scale));
	return scale;
}

const propColors = {
	cables: '#565c5f',
	waterfall1: '#739fb1',
	waterfall2: '#376f74',
	waterfall3: '#afe7eb',
	smoke: '#565c5f'
} as const;

export type GameplaySceneOptions = {
	/** Diameter the planet is fitted to. Walk mode uses a larger world. */
	targetSize?: number;
};

export type GameplaySceneBundle = {
	group: Group;
	planetScale: number;
	atlas: Texture;
	lut: Texture;
	cloudNoise512: Texture;
	terrainMaterial: ShaderMaterial;
	treeLeavesMaterial: ShaderMaterial;
	propMaterials: ShaderMaterial[];
	gameplayWater: BatchedMesh;
	gameplayWaterMaterial: ShaderMaterial;
	beachFoam: Mesh;
	beachFoamMaterial: ShaderMaterial;
};

export async function createGameplaySceneGroup(
	renderer: WebGLRenderer,
	options: GameplaySceneOptions = {}
): Promise<GameplaySceneBundle> {
	initKtx2Loader(renderer);

	const [
		atlas,
		lut,
		noiseTerrain,
		noiseSimplex,
		noiseSimplexBlur,
		waterNoise,
		cloudNoise512,
		treeLeavesTexture,
		treeLeavesDetail
	] = await Promise.all([
		textureLoader.loadAsync(introTexturePaths.atlas),
		loadKtx2Texture(introTexturePaths.lut),
		loadKtx2Texture(introTexturePaths.noiseTerrain),
		loadKtx2Texture(introTexturePaths.noiseSimplex),
		loadKtx2Texture(introTexturePaths.noiseSimplexBlur),
		loadKtx2Texture(introTexturePaths.waterNoise),
		loadKtx2Texture(introTexturePaths.cloudNoise512),
		loadKtx2Texture(introTexturePaths.treeLeaves),
		loadKtx2Texture(introTexturePaths.treeLeavesDetail)
	]);

	atlas.colorSpace = SRGBColorSpace;
	atlas.magFilter = NearestFilter;
	atlas.minFilter = NearestFilter;
	atlas.generateMipmaps = false;

	const lightPosition = new Vector3(10, 16, 6);
	const terrainMaterial = createTerrainMaterial(atlas, noiseTerrain, noiseSimplex, lightPosition);
	const treeLeavesMaterial = createTreeLeavesMaterial(
		treeLeavesTexture,
		treeLeavesDetail,
		lightPosition
	);

	const [terrain, treeLeaves, gameplayWater] = await Promise.all([
		createGameplayTerrainGroup(terrainMaterial),
		createTreeLeavesGroup(treeLeavesMaterial),
		createGameplayWaterMesh(waterNoise, lightPosition)
	]);

	setGameplayWaterLight(gameplayWater.material as ShaderMaterial, lightPosition);

	const [
		cables1Geo,
		cables2Geo,
		waterfallGeo,
		splashGeo,
		inletGeo,
		smokeGeo,
		beachGeo
	] = await Promise.all([
		loadDracoGeometry(gameplayGeometryPaths.cables1),
		loadDracoGeometry(gameplayGeometryPaths.cables2),
		loadDracoGeometry(gameplayGeometryPaths.waterfall),
		loadDracoGeometry(gameplayGeometryPaths.waterfallSplash),
		loadDracoGeometry(gameplayGeometryPaths.waterfallInlet),
		loadDracoGeometry(gameplayGeometryPaths.smoke),
		loadDracoGeometry(gameplayGeometryPaths.beachFoam)
	]);

	for (const geometry of [cables1Geo, cables2Geo, waterfallGeo, splashGeo, inletGeo, smokeGeo, beachGeo]) {
		ensureNormals(geometry);
	}

	const cableMaterial = createPropMaterial(propColors.cables, cloudNoise512);
	const smokeMaterial = createPropMaterial(propColors.smoke, cloudNoise512);
	smokeMaterial.transparent = true;
	smokeMaterial.depthWrite = false;

	const waterfallMaterial = createPropMaterial(propColors.waterfall1, waterNoise);
	const splashMaterial = createPropMaterial(propColors.waterfall2, waterNoise);
	const inletMaterial = createPropMaterial(propColors.waterfall3, waterNoise);
	const beachMaterial = createBeachFoamMaterial(waterNoise, noiseSimplexBlur);
	const cableMaterial2 = cableMaterial.clone();

	const beachMesh = new Mesh(beachGeo, beachMaterial);
	beachMesh.userData.noShadow = true;
	beachMesh.userData.excludeFromInfo = true;
	// The reference composites water/beach after the scene. Draw them after the
	// opaque pass so the ground depth buffer cannot clip the surf strip.
	beachMesh.renderOrder = 3;

	const smokeMesh = new Mesh(smokeGeo, smokeMaterial);
	smokeMesh.userData.noShadow = true;

	const group = new Group();
	group.name = 'MessengerGameplay';

	group.add(terrain, treeLeaves, gameplayWater);

	attachGameplayProps(group, [
		{ name: 'Cables1', mesh: new Mesh(cables1Geo, cableMaterial) },
		{ name: 'Cables2', mesh: new Mesh(cables2Geo, cableMaterial2) },
		{ name: 'WaterfallVfx', mesh: new Mesh(waterfallGeo, waterfallMaterial) },
		{ name: 'WaterfallSplash', mesh: new Mesh(splashGeo, splashMaterial) },
		{ name: 'WaterfallInlet', mesh: new Mesh(inletGeo, inletMaterial) },
		{ name: 'Smoke', mesh: smokeMesh },
		{ name: 'BeachFoam', mesh: beachMesh }
	]);

	const planetScale = fitGameplayGroup(group, options.targetSize ?? 18);

	const propMaterials = [
		cableMaterial,
		cableMaterial2,
		waterfallMaterial,
		splashMaterial,
		inletMaterial,
		smokeMaterial,
		beachMaterial
	];

	return {
		group,
		planetScale,
		atlas,
		lut,
		cloudNoise512,
		terrainMaterial,
		treeLeavesMaterial,
		propMaterials,
		gameplayWater,
		gameplayWaterMaterial: gameplayWater.material as ShaderMaterial,
		beachFoam: beachMesh,
		beachFoamMaterial: beachMaterial
	};
}
