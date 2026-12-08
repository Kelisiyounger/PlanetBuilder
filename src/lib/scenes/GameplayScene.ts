import {
	Color,
	Vector2,
	type BatchedMesh,
	type Group,
	type Mesh,
	type ShaderMaterial,
	type WebGLRenderTarget
} from 'three';
import {
	SceneHost,
	disposeObjectTree,
	type CameraPreset,
	type SceneContext
} from '$lib/app/SceneHost';
import { setBeachFoamDepth } from '$lib/messenger/beachFoam';
import { createGameplaySceneGroup } from '$lib/messenger/createGameplayScene';
import {
	setGameplayWaterDepth,
	setGameplayWaterLight,
	updateGameplayWaterMaterial
} from '$lib/messenger/gameplayWater';
import { createSceneDepthTarget, resizeSceneDepthTarget } from '$lib/messenger/sceneDepthPass';
import { createCloudSky, SKY_BASE_COLOR } from '$lib/messenger/sky';
import { setTerrainLight } from '$lib/messenger/terrainMaterial';
import { setTreeLeavesLight, updateTreeLeavesMaterial } from '$lib/messenger/treeLeaves';

const AUTO_ROTATE_RAD_PER_SEC = 0.072;

export class GameplayScene extends SceneHost {
	readonly id = 'gameplay';
	readonly background = new Color(SKY_BASE_COLOR);
	override readonly ambientIntensity = 0.78;
	override readonly shadowHalfExtent = 12;
	override readonly fogDensity = 0.008;
	readonly cameraPreset: CameraPreset = {
		position: [0, 7, 22],
		target: [0, 0, 0],
		minDist: 8,
		maxDist: 40,
		orbitEnabled: true,
		autoRotate: true
	};

	private planetGroup: Group | null = null;
	private planetScale = 0.56;
	private treeLeavesMaterial: ShaderMaterial | null = null;
	private propMaterials: ShaderMaterial[] = [];
	private gameplayWater: BatchedMesh | null = null;
	private gameplayWaterMaterial: ShaderMaterial | null = null;
	private beachFoam: Mesh | null = null;
	private beachFoamMaterial: ShaderMaterial | null = null;
	private sceneDepthTarget: WebGLRenderTarget | null = null;
	private readonly drawingBuffer = new Vector2();

	async upload(ctx: SceneContext): Promise<void> {
		const bundle = await createGameplaySceneGroup(ctx.renderer);
		if (this.disposed) {
			disposeObjectTree(bundle.group);
			bundle.lut.dispose();
			return;
		}

		this.track(bundle.lut);
		this.planetScale = bundle.planetScale;

		const sky = createCloudSky(bundle.cloudNoise512, 140, false);
		this.onDispose(() => sky.dispose());
		this.root.add(sky.mesh);

		ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
		const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
		const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));
		const depthTarget = this.trackRenderTarget(createSceneDepthTarget(bufW, bufH));

		setTerrainLight(bundle.terrainMaterial, ctx.sun.position);
		setTreeLeavesLight(bundle.treeLeavesMaterial, ctx.sun.position);
		setGameplayWaterLight(bundle.gameplayWaterMaterial, ctx.sun.position);
		setGameplayWaterDepth(
			bundle.gameplayWaterMaterial,
			depthTarget.depthTexture,
			bufW,
			bufH,
			ctx.camera,
			bundle.planetScale
		);
		setBeachFoamDepth(
			bundle.beachFoamMaterial,
			depthTarget.depthTexture,
			depthTarget.texture,
			bufW,
			bufH,
			ctx.camera,
			bundle.planetScale
		);

		this.planetGroup = bundle.group;
		this.treeLeavesMaterial = bundle.treeLeavesMaterial;
		this.propMaterials = bundle.propMaterials;
		this.gameplayWater = bundle.gameplayWater;
		this.gameplayWaterMaterial = bundle.gameplayWaterMaterial;
		this.beachFoam = bundle.beachFoam;
		this.beachFoamMaterial = bundle.beachFoamMaterial;
		this.sceneDepthTarget = depthTarget;

		this.root.add(bundle.group);
	}

	override resize(_width: number, _height: number, ctx: SceneContext): void {
		if (!this.sceneDepthTarget) return;
		ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
		const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
		const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));
		resizeSceneDepthTarget(this.sceneDepthTarget, bufW, bufH);
		if (this.gameplayWaterMaterial) {
			setGameplayWaterDepth(
				this.gameplayWaterMaterial,
				this.sceneDepthTarget.depthTexture,
				bufW,
				bufH,
				ctx.camera,
				this.planetScale
			);
		}
		if (this.beachFoamMaterial) {
			setBeachFoamDepth(
				this.beachFoamMaterial,
				this.sceneDepthTarget.depthTexture,
				this.sceneDepthTarget.texture,
				bufW,
				bufH,
				ctx.camera,
				this.planetScale
			);
		}
	}

	update(_step: number, rawDelta: number, elapsed: number): void {
		if (this.planetGroup) {
			this.planetGroup.rotation.y += AUTO_ROTATE_RAD_PER_SEC * rawDelta;
		}
		if (this.treeLeavesMaterial) {
			updateTreeLeavesMaterial(this.treeLeavesMaterial, elapsed);
		}
		if (this.gameplayWaterMaterial) {
			updateGameplayWaterMaterial(this.gameplayWaterMaterial, elapsed);
		}
		for (const material of this.propMaterials) {
			material.uniforms.uTime.value = elapsed;
		}
	}

	override preRender(ctx: SceneContext): void {
		if (!this.gameplayWater || !this.gameplayWaterMaterial || !this.sceneDepthTarget) return;

		ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
		const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
		const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));

		const beachVisible = this.beachFoam?.visible ?? false;
		this.gameplayWater.visible = false;
		if (this.beachFoam) this.beachFoam.visible = false;
		ctx.renderer.setRenderTarget(this.sceneDepthTarget);
		ctx.renderer.clear();
		ctx.renderer.render(ctx.scene, ctx.camera);
		ctx.renderer.setRenderTarget(null);
		this.gameplayWater.visible = true;
		if (this.beachFoam) this.beachFoam.visible = beachVisible;

		setGameplayWaterDepth(
			this.gameplayWaterMaterial,
			this.sceneDepthTarget.depthTexture,
			bufW,
			bufH,
			ctx.camera,
			this.planetScale
		);
		if (this.beachFoamMaterial) {
			setBeachFoamDepth(
				this.beachFoamMaterial,
				this.sceneDepthTarget.depthTexture,
				this.sceneDepthTarget.texture,
				bufW,
				bufH,
				ctx.camera,
				this.planetScale
			);
		}
	}
}
