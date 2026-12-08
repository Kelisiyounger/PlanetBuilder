import {
	BoxHelper,
	Color,
	Object3D,
	Raycaster,
	Vector2,
	type Mesh,
	type ShaderMaterial,
	type WebGLRenderTarget
} from 'three';
import {
	SceneHost,
	type CameraPreset,
	type SceneContext
} from '$lib/app/SceneHost';
import { setBeachFoamDepth } from '$lib/messenger/beachFoam';
import { createEditablePlanetBase } from '$lib/messenger/createEditablePlanet';
import { createPresentPlanetBase, type PresentPlanetBase } from '$lib/messenger/createPresentPlanet';
import { createEditableBaseFromCollision } from '$lib/planets/bakedToEditable';
import type { EditablePlanetBaseDefinition } from '$lib/planets/types';
import {
	setGameplayWaterDepth,
	setGameplayWaterLight,
	updateGameplayWaterMaterial
} from '$lib/messenger/gameplayWater';
import {
	createCharacterMaterial,
	createMessengerMaterials,
	setMessengerLight,
	updateMessengerMaterials,
	type MessengerMaterialSet
} from '$lib/messenger/materials';
import { createSceneDepthTarget, resizeSceneDepthTarget } from '$lib/messenger/sceneDepthPass';
import { createCloudSky, SKY_BASE_COLOR } from '$lib/messenger/sky';
import { createStarfieldSky } from '$lib/messenger/space';
import { setTerrainLight } from '$lib/messenger/terrainMaterial';
import { setTreeLeavesLight, updateTreeLeavesMaterial } from '$lib/messenger/treeLeaves';
import {
	getEditableBrush,
	type EditableBrushId
} from '$lib/planets/editableBrushes';
import { getPlanetAsset } from '$lib/planets/planetAssets';
import {
	applyDecorationTransform,
	createDecorationInstance,
	createPlanetDecorations,
	directionFromPoint,
	type DecorationInstance,
	type PlanetDecorations
} from '$lib/planets/planetDecorations';
import { newId, type PlanetDecoration, type PlanetDefinition } from '$lib/planets/types';

const POINTER_CLICK_MS = 450;
const POINTER_CLICK_PX = 5;

/**
 * Orbit-view scene used by `/editor`. It hosts the same present planet base as
 * the game, builds the same collision index and decoration loader, and adds
 * click-to-place / click-to-select on top.
 */
export class EditorScene extends SceneHost {
	readonly id = 'editor';
	readonly background = new Color(SKY_BASE_COLOR);
	override readonly ambientIntensity = 0.78;
	override readonly shadowHalfExtent = 16;
	override readonly fogDensity = 0.008;
	readonly cameraPreset: CameraPreset = {
		position: [0, 24, 46],
		target: [0, 0, 0],
		minDist: 22,
		maxDist: 80,
		orbitEnabled: true,
		autoRotate: false
	};

	readonly planet: PlanetDefinition;
	onSelectionChange?: (decoration: PlanetDecoration | null) => void;
	onChange?: () => void;

	private base: PresentPlanetBase | null = null;
	private materialSet: MessengerMaterialSet | null = null;
	private characterMaterial: ShaderMaterial | null = null;
	private decorations: PlanetDecorations | null = null;
	private selection: BoxHelper | null = null;
	private selectedId: string | null = null;
	private activeAssetKey: string | null = null;
	private ctx: SceneContext | null = null;
	private canvas: HTMLCanvasElement | null = null;
	private readonly raycaster = new Raycaster();
	private readonly pointer = new Vector2();
	private readonly pointerDown = { x: 0, y: 0, time: 0 };
	private readonly drawingBuffer = new Vector2();
	private sceneDepthTarget: WebGLRenderTarget | null = null;
	private treeLeavesMaterial: ShaderMaterial | null = null;
	private propMaterials: ShaderMaterial[] = [];
	private gameplayWaterMaterial: ShaderMaterial | null = null;
	private terrainTool: 'raise' | 'lower' | null = null;
	private activeBrush: EditableBrushId | null = null;

	constructor(planet: PlanetDefinition) {
		super();
		this.planet = planet;
		this.background.set(planet.environment.background);
	}

	get selectedDecoration(): PlanetDecoration | null {
		if (!this.selectedId) return null;
		return this.planet.decorations.find((item) => item.id === this.selectedId) ?? null;
	}

	selectAsset(key: string | null): void {
		this.activeAssetKey = key;
		if (key) this.activeBrush = null;
	}

	selectTerrainTool(tool: 'raise' | 'lower' | null): void {
		this.terrainTool = tool;
		if (tool) this.activeBrush = null;
	}

	selectBrush(brush: EditableBrushId | null): void {
		this.activeBrush = brush;
		if (brush) {
			this.terrainTool = null;
			this.activeAssetKey = null;
		}
	}

	/**
	 * Samples the currently displayed baked planet into an editable base. Called
	 * while the baked scene is still alive; the caller then replaces the base
	 * and reopens the editor.
	 */
	createEditableConversion(): EditablePlanetBaseDefinition | null {
		if (!this.base || this.planet.base.kind === 'editable') return null;
		return createEditableBaseFromCollision(this.base.collision, 5);
	}

	selectDecoration(id: string | null): void {
		const definition = id
			? this.planet.decorations.find((item) => item.id === id) ?? null
			: null;
		this.selectedId = definition?.id ?? null;
		const instance = definition ? this.findInstance(definition.id) : null;
		if (this.selection) {
			this.selection.visible = Boolean(instance);
			if (instance) this.selection.setFromObject(instance.object);
		}
		this.onSelectionChange?.(definition);
	}

	async addDecorationAt(direction: [number, number, number]): Promise<void> {
		const key = this.activeAssetKey;
		const asset = key ? getPlanetAsset(key) : null;
		if (!asset || !this.base || !this.characterMaterial || !this.decorations) return;

		const decoration: PlanetDecoration = {
			id: newId('decoration'),
			asset: asset.key,
			kind: asset.kind,
			direction,
			heading: 0,
			scale: 1
		};
		this.planet.decorations.push(decoration);
		this.onChange?.();

		try {
			const instance = await createDecorationInstance(
				decoration,
				this.base.collision,
				this.characterMaterial
			);
			this.decorations.instances.push(instance);
			this.decorations.root.add(instance.object);
			if (instance.mixer) this.decorations.npcMixers.push(instance.mixer);
			this.selectDecoration(decoration.id);
		} catch (error) {
			console.warn('Failed to add decoration', error);
			this.planet.decorations = this.planet.decorations.filter(
				(item) => item.id !== decoration.id
			);
			this.onChange?.();
		}
	}

	removeDecoration(id: string): void {
		this.planet.decorations = this.planet.decorations.filter((item) => item.id !== id);
		const instance = this.findInstance(id);
		if (instance && this.decorations) {
			this.decorations.root.remove(instance.object);
			const index = this.decorations.instances.indexOf(instance);
			if (index >= 0) this.decorations.instances.splice(index, 1);
			if (instance.mixer) {
				const mixerIndex = this.decorations.npcMixers.indexOf(instance.mixer);
				if (mixerIndex >= 0) this.decorations.npcMixers.splice(mixerIndex, 1);
			}
			instance.dispose();
		}
		if (this.selectedId === id) this.selectDecoration(null);
		this.onChange?.();
	}

	updateDecoration(id: string, patch: Partial<PlanetDecoration>): void {
		const definition = this.planet.decorations.find((item) => item.id === id);
		if (!definition || !this.base) return;
		Object.assign(definition, patch);
		const instance = this.findInstance(id);
		if (instance) {
			applyDecorationTransform(instance.object, definition, this.base.collision);
			if (this.selection && this.selectedId === id) {
				this.selection.setFromObject(instance.object);
			}
		}
		this.onChange?.();
	}

	applyEnvironment(): void {
		const ctx = this.ctx;
		if (!ctx) return;
		const env = this.planet.environment;
		this.background.set(env.background);
		ctx.scene.background = this.background;
		ctx.sun.color.set(env.sun.color);
		ctx.sun.intensity = env.sun.intensity;
		ctx.sun.position.set(...env.sun.position);

		if (this.materialSet) setMessengerLight(this.materialSet, ctx.sun.position);
		if (this.base) {
			if (this.base.terrainMaterial) {
				setTerrainLight(this.base.terrainMaterial, ctx.sun.position);
			}
			if (this.base.treeLeavesMaterial) {
				setTreeLeavesLight(this.base.treeLeavesMaterial, ctx.sun.position);
			}
			if (this.base.gameplayWaterMaterial) {
				setGameplayWaterLight(this.base.gameplayWaterMaterial, ctx.sun.position);
			}
		}
	}

	private findInstance(id: string): DecorationInstance | null {
		return this.decorations?.instances.find((item) => item.definition.id === id) ?? null;
	}

	private reapplyDecorations(): void {
		const base = this.base;
		const decorations = this.decorations;
		if (!base || !decorations) return;
		for (const instance of decorations.instances) {
			applyDecorationTransform(instance.object, instance.definition, base.collision);
		}
		if (this.selection?.visible && this.selectedId) {
			const instance = this.findInstance(this.selectedId);
			if (instance) this.selection.setFromObject(instance.object);
		}
	}

	private removeAutoDecorations(faceIndex: number): void {
		const decorations = this.decorations;
		if (!decorations) return;
		const removed = new Set<string>();
		this.planet.decorations = this.planet.decorations.filter((decoration) => {
			if (decoration.tile === faceIndex && decoration.autoBrush) {
				removed.add(decoration.id);
				return false;
			}
			return true;
		});
		for (let index = decorations.instances.length - 1; index >= 0; index--) {
			const instance = decorations.instances[index];
			if (!removed.has(instance.definition.id)) continue;
			decorations.root.remove(instance.object);
			decorations.instances.splice(index, 1);
			if (instance.mixer) {
				const mixerIndex = decorations.npcMixers.indexOf(instance.mixer);
				if (mixerIndex >= 0) decorations.npcMixers.splice(mixerIndex, 1);
			}
			instance.dispose();
		}
		if (this.selectedId && removed.has(this.selectedId)) {
			this.selectDecoration(null);
		}
	}

	/**
	 * ModuleDealer analogue: painting a brush replaces the automatic module on
	 * that tile. The module is a normal PlanetDecoration, so saving, loading and
	 * play mode need no special-case support.
	 */
	private async syncAutoModules(
		faceIndex: number,
		direction: [number, number, number]
	): Promise<void> {
		const brush = this.activeBrush ? getEditableBrush(this.activeBrush) : null;
		const base = this.base;
		const decorations = this.decorations;
		const characterMaterial = this.characterMaterial;
		if (!brush || !base || !decorations || !characterMaterial) return;

		this.removeAutoDecorations(faceIndex);
		const rule = brush.module;
		if (!rule || Math.random() >= rule.chance) return;

		const decoration: PlanetDecoration = {
			id: newId('module'),
			asset: rule.asset,
			kind: 'building',
			direction,
			heading: Math.random() * Math.PI * 2,
			scale: rule.minScale + Math.random() * (rule.maxScale - rule.minScale),
			tile: faceIndex,
			autoBrush: brush.id
		};
		this.planet.decorations.push(decoration);
		this.onChange?.();

		try {
			const instance = await createDecorationInstance(
				decoration,
				base.collision,
				characterMaterial
			);
			this.decorations?.instances.push(instance);
			this.decorations?.root.add(instance.object);
			if (instance.mixer) this.decorations?.npcMixers.push(instance.mixer);
		} catch (error) {
			console.warn('Failed to create automatic module', error);
			this.planet.decorations = this.planet.decorations.filter(
				(item) => item.id !== decoration.id
			);
		}
	}

	private onPointerDown = (event: PointerEvent): void => {
		this.pointerDown.x = event.clientX;
		this.pointerDown.y = event.clientY;
		this.pointerDown.time = performance.now();
	};

	private onPointerUp = (event: PointerEvent): void => {
		if (performance.now() - this.pointerDown.time > POINTER_CLICK_MS) return;
		if (
			Math.hypot(
				event.clientX - this.pointerDown.x,
				event.clientY - this.pointerDown.y
			) > POINTER_CLICK_PX
		) {
			return;
		}
		void this.handleClick(event);
	};

	private async handleClick(event: PointerEvent): Promise<void> {
		const ctx = this.ctx;
		const base = this.base;
		const canvas = this.canvas;
		if (!ctx || !base || !canvas || !this.decorations) return;

		const rect = canvas.getBoundingClientRect();
		this.pointer.set(
			((event.clientX - rect.left) / rect.width) * 2 - 1,
			-((event.clientY - rect.top) / rect.height) * 2 + 1
		);
		this.raycaster.setFromCamera(this.pointer, ctx.camera);

		if (this.terrainTool && base.terrainEditor) {
			const terrain = base.group.getObjectByName('GameplayTerrain') ?? base.group;
			const terrainHits = this.raycaster
				.intersectObject(terrain, true)
				.filter((hit) => (hit.object as Mesh).visible);
			const faceIndex = terrainHits[0]?.faceIndex;
			if (faceIndex !== undefined && faceIndex !== null) {
				const delta = this.terrainTool === 'raise' ? 1 : -1;
				if (base.terrainEditor.editFace(faceIndex, delta)) {
					this.reapplyDecorations();
					this.onChange?.();
				}
				return;
			}
		}

		if (this.activeBrush && base.terrainEditor) {
			const terrain = base.group.getObjectByName('GameplayTerrain') ?? base.group;
			const terrainHits = this.raycaster
				.intersectObject(terrain, true)
				.filter((hit) => (hit.object as Mesh).visible);
			const hit = terrainHits[0];
			const faceIndex = hit?.faceIndex;
			if (hit && faceIndex !== undefined && faceIndex !== null) {
				const tileIndex = base.terrainEditor.tileIndexAtFace(faceIndex);
				if (tileIndex !== null && base.terrainEditor.paintFace(faceIndex, this.activeBrush)) {
					this.reapplyDecorations();
					await this.syncAutoModules(
						tileIndex,
						directionFromPoint(hit.point, base.center)
					);
					this.onChange?.();
				}
				return;
			}
		}

		const decorationHits = this.raycaster.intersectObject(this.decorations.root, true);
		if (decorationHits.length > 0) {
			let object: Object3D | null = decorationHits[0].object;
			while (object && !object.name.startsWith('decoration:')) object = object.parent;
			if (object) {
				this.selectDecoration(object.name.slice('decoration:'.length));
				return;
			}
		}

		if (!this.activeAssetKey) {
			this.selectDecoration(null);
			return;
		}

		const terrain = base.group.getObjectByName('GameplayTerrain') ?? base.group;
		const hits = this.raycaster
			.intersectObject(terrain, true)
			.filter((hit) => (hit.object as Mesh).visible);
		if (hits.length === 0) return;

		await this.addDecorationAt(directionFromPoint(hits[0].point, base.center));
	}

	async upload(ctx: SceneContext): Promise<void> {
		this.ctx = ctx;
		const base =
			this.planet.base.kind === 'editable'
				? await createEditablePlanetBase(ctx.renderer, this.planet)
				: await createPresentPlanetBase(ctx.renderer, { targetSize: this.planet.size });
		if (this.disposed) {
			base.dispose();
			return;
		}
		this.base = base;

		this.materialSet = createMessengerMaterials(base.atlas, base.atlas);
		this.characterMaterial = createCharacterMaterial(this.materialSet);
		this.treeLeavesMaterial = base.treeLeavesMaterial ?? null;
		this.propMaterials = base.propMaterials ?? [];
		this.gameplayWaterMaterial = base.gameplayWaterMaterial ?? null;

		setMessengerLight(this.materialSet, ctx.sun.position);
		if (base.terrainMaterial) setTerrainLight(base.terrainMaterial, ctx.sun.position);
		if (base.treeLeavesMaterial) setTreeLeavesLight(base.treeLeavesMaterial, ctx.sun.position);
		if (base.gameplayWaterMaterial) {
			setGameplayWaterLight(base.gameplayWaterMaterial, ctx.sun.position);
		}

		if (this.planet.base.kind === 'editable') {
			const sky = createStarfieldSky(260);
			this.onDispose(() => sky.dispose());
			this.root.add(sky.mesh);
		} else if (base.cloudNoise512) {
			const sky = createCloudSky(base.cloudNoise512, 140, false);
			this.onDispose(() => sky.dispose());
			this.root.add(sky.mesh);
		}

		this.decorations = await createPlanetDecorations(
			this.planet,
			base.collision,
			this.characterMaterial
		);
		if (this.disposed) {
			this.decorations.dispose();
			return;
		}

		this.root.add(base.group, this.decorations.root);

		this.selection = new BoxHelper(new Object3D(), 0xffd34d);
		this.selection.visible = false;
		this.root.add(this.selection);

		if (base.gameplayWaterMaterial && base.gameplayWater) {
			ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
			const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
			const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));
			const depthTarget = this.trackRenderTarget(createSceneDepthTarget(bufW, bufH));
			this.sceneDepthTarget = depthTarget;
			setGameplayWaterDepth(
				base.gameplayWaterMaterial,
				depthTarget.depthTexture,
				bufW,
				bufH,
				ctx.camera,
				base.planetScale
			);
			if (base.beachFoamMaterial) {
				setBeachFoamDepth(
					base.beachFoamMaterial,
					depthTarget.depthTexture,
					depthTarget.texture,
					bufW,
					bufH,
					ctx.camera,
					base.planetScale
				);
			}
		}

		this.canvas = ctx.renderer.domElement;
		this.canvas.addEventListener('pointerdown', this.onPointerDown);
		this.canvas.addEventListener('pointerup', this.onPointerUp);

		this.onDispose(() => {
			this.canvas?.removeEventListener('pointerdown', this.onPointerDown);
			this.canvas?.removeEventListener('pointerup', this.onPointerUp);
			this.decorations?.dispose();
			this.decorations = null;
			this.selection?.dispose();
			this.selection = null;
			this.characterMaterial?.dispose();
			this.materialSet?.atlas.dispose();
			this.materialSet?.water.dispose();
			this.materialSet?.clouds.dispose();
			base.dispose();
		});
	}

	override playIn(ctx: SceneContext): void {
		this.applyEnvironment();
		ctx.scene.background = this.background;
		if (this.planet.base.kind === 'editable') {
			// applyHostPreset runs after upload, so the editable framing has to be
			// applied here rather than in upload().
			const distance = Math.max(60, this.planet.size * 1.8);
			ctx.camera.position.set(0, distance * 0.34, distance * 0.94);
			ctx.camera.lookAt(0, 0, 0);
			ctx.camera.updateMatrixWorld();
		}
	}

	override resize(_width: number, _height: number, ctx: SceneContext): void {
		if (!this.sceneDepthTarget || !this.base?.gameplayWaterMaterial) return;
		ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
		const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
		const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));
		resizeSceneDepthTarget(this.sceneDepthTarget, bufW, bufH);
		setGameplayWaterDepth(
			this.base.gameplayWaterMaterial,
			this.sceneDepthTarget.depthTexture,
			bufW,
			bufH,
			ctx.camera,
			this.base.planetScale
		);
		if (this.base.beachFoamMaterial) {
			setBeachFoamDepth(
				this.base.beachFoamMaterial,
				this.sceneDepthTarget.depthTexture,
				this.sceneDepthTarget.texture,
				bufW,
				bufH,
				ctx.camera,
				this.base.planetScale
			);
		}
	}

	update(step: number, _rawDelta: number, elapsed: number, _ctx: SceneContext): void {
		for (const mixer of this.decorations?.npcMixers ?? []) mixer.update(step);
		if (this.materialSet) updateMessengerMaterials(this.materialSet, elapsed);
		if (this.treeLeavesMaterial) updateTreeLeavesMaterial(this.treeLeavesMaterial, elapsed);
		if (this.gameplayWaterMaterial) {
			updateGameplayWaterMaterial(this.gameplayWaterMaterial, elapsed);
		}
		for (const material of this.propMaterials) {
			material.uniforms.uTime.value = elapsed;
		}
		if (this.selection?.visible) this.selection.update();
	}

	override preRender(ctx: SceneContext): void {
		const base = this.base;
		if (!base?.gameplayWater || !base.gameplayWaterMaterial || !this.sceneDepthTarget) return;
		ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
		const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
		const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));

		const beachVisible = base.beachFoam?.visible ?? false;
		base.gameplayWater.visible = false;
		if (base.beachFoam) base.beachFoam.visible = false;
		ctx.renderer.setRenderTarget(this.sceneDepthTarget);
		ctx.renderer.clear();
		ctx.renderer.render(ctx.scene, ctx.camera);
		ctx.renderer.setRenderTarget(null);
		base.gameplayWater.visible = true;
		if (base.beachFoam) base.beachFoam.visible = beachVisible;

		setGameplayWaterDepth(
			base.gameplayWaterMaterial,
			this.sceneDepthTarget.depthTexture,
			bufW,
			bufH,
			ctx.camera,
			base.planetScale
		);
		if (base.beachFoamMaterial) {
			setBeachFoamDepth(
				base.beachFoamMaterial,
				this.sceneDepthTarget.depthTexture,
				this.sceneDepthTarget.texture,
				bufW,
				bufH,
				ctx.camera,
				base.planetScale
			);
		}
	}
}
