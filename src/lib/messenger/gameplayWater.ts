import {
	BatchedMesh,
	Color,
	Matrix4,
	RepeatWrapping,
	ShaderMaterial,
	Vector2,
	Vector3,
	type Camera,
	type PerspectiveCamera,
	type Texture
} from 'three';
import { createBatchedMeshFromGeometries } from './batchedMesh';
import { sharedEnvUniforms } from './environment';
import { ensureNormals } from './geometryAttributes';
import { gameplayGeometryPaths } from './introAssets';
import { loadBatchedDracoGeometries } from './loadGeometry';
import {
	gameplayWaterFragmentShader,
	gameplayWaterVertexShader
} from './shaders/gameplayWater.glsl';

const gameplayWaterColors = {
	uColor1: '#4c868c',
	uColor2: '#437a7f',
	uColorWaves1: '#366a6f',
	uColorWaves2: '#6facb2'
} as const;

export function createGameplayWaterMaterial(
	noise: Texture,
	lightPosition = new Vector3(10, 16, 6),
	cameraNear = 0.1,
	cameraFar = 500
): ShaderMaterial {
	noise.wrapS = RepeatWrapping;
	noise.wrapT = RepeatWrapping;

	return new ShaderMaterial({
		name: 'GameplayWater',
		// The reference water is composited after the main scene from a separate
		// water scene. Keep the geometry out of the main depth buffer so the surf
		// isn't clipped where the water shell dips under the terrain.
		transparent: false,
		depthTest: false,
		depthWrite: false,
		uniforms: {
			...sharedEnvUniforms,
			uColor1: { value: new Color(gameplayWaterColors.uColor1) },
			uColor2: { value: new Color(gameplayWaterColors.uColor2) },
			uColorWaves1: { value: new Color(gameplayWaterColors.uColorWaves1) },
			uColorWaves2: { value: new Color(gameplayWaterColors.uColorWaves2) },
			tNoise: { value: noise },
			tSceneDepth: { value: null },
			uResolution: { value: new Vector2(1, 1) },
			uTime: { value: 0 },
			uUseSceneDepth: { value: 0 },
			uCameraNear: { value: cameraNear },
			uCameraFar: { value: cameraFar },
			uInverseProjMat: { value: new Matrix4() },
			uCameraWorldMat: { value: new Matrix4() },
			uPlanetScale: { value: 0.56 },
			uLightPosition: { value: lightPosition.clone() }
		},
		vertexShader: gameplayWaterVertexShader,
		fragmentShader: gameplayWaterFragmentShader
	});
}

export async function createGameplayWaterMesh(
	noise: Texture,
	lightPosition?: Vector3,
	cameraNear = 0.1,
	cameraFar = 500
): Promise<BatchedMesh> {
	const batches = await loadBatchedDracoGeometries(gameplayGeometryPaths.gameplayWater);
	for (const batch of batches) {
		ensureNormals(batch);
	}

	const material = createGameplayWaterMaterial(noise, lightPosition, cameraNear, cameraFar);
	const mesh = createBatchedMeshFromGeometries(batches, material, 'GameplayWater');
	mesh.userData.noShadow = true;
	// Water has no outline info contribution (same as transparent exclusion).
	mesh.userData.excludeFromInfo = true;
	// Opaque-pass overlay; the beach strip renders immediately after it.
	mesh.renderOrder = 2;
	for (const batch of batches) batch.dispose();
	return mesh;
}

export function updateGameplayWaterMaterial(material: ShaderMaterial, elapsed: number): void {
	material.uniforms.uTime.value = elapsed;
}

export function setGameplayWaterLight(material: ShaderMaterial, lightPosition: Vector3): void {
	material.uniforms.uLightPosition.value.copy(lightPosition);
}

export function setGameplayWaterDepth(
	material: ShaderMaterial,
	depthTexture: Texture | null,
	width: number,
	height: number,
	camera?: Camera,
	planetScale?: number
): void {
	material.uniforms.tSceneDepth.value = depthTexture;
	material.uniforms.uResolution.value.set(width, height);
	material.uniforms.uUseSceneDepth.value = depthTexture ? 1 : 0;
	if (planetScale !== undefined) {
		material.uniforms.uPlanetScale.value = planetScale;
	}
	if (camera) {
		camera.updateMatrixWorld();
		(material.uniforms.uInverseProjMat.value as Matrix4).copy(camera.projectionMatrixInverse);
		(material.uniforms.uCameraWorldMat.value as Matrix4).copy(camera.matrixWorld);
		const persp = camera as PerspectiveCamera;
		if (persp.isPerspectiveCamera) {
			material.uniforms.uCameraNear.value = persp.near;
			material.uniforms.uCameraFar.value = persp.far;
		}
	}
}
