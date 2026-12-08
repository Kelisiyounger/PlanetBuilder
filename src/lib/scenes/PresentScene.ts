import {
	Color,
	Vector2,
	Vector3,
	type AnimationMixer,
	type BatchedMesh,
	type Mesh,
	type ShaderMaterial,
	type WebGLRenderTarget
} from 'three';
import type { PlanetDefinition, PlanetQuestDefinition } from '$lib/planets/types';
import {
	SceneHost,
	disposeObjectTree,
	type CameraPreset,
	type SceneContext
} from '$lib/app/SceneHost';
import { interaction } from '$lib/gameplay/interaction.svelte';
import {
	loadQuestProgress,
	saveQuestProgress,
	type QuestStage
} from '$lib/gameplay/questProgress';
import { getPlanetAsset } from '$lib/planets/planetAssets';
import type { DecorationInstance } from '$lib/planets/planetDecorations';
import { setBeachFoamDepth } from '$lib/messenger/beachFoam';
import { createWalkSceneGroup, type WalkSceneBundle } from '$lib/messenger/createWalkScene';
import {
	setGameplayWaterDepth,
	setGameplayWaterLight,
	updateGameplayWaterMaterial
} from '$lib/messenger/gameplayWater';
import { introTexturePaths } from '$lib/messenger/introAssets';
import { initKtx2Loader, loadKtx2Texture } from '$lib/messenger/loadTextures';
import {
	setMessengerLight,
	updateMessengerMaterials,
	type MessengerMaterialSet
} from '$lib/messenger/materials';
import { createSceneDepthTarget, resizeSceneDepthTarget } from '$lib/messenger/sceneDepthPass';
import { createCloudSky, SKY_BASE_COLOR } from '$lib/messenger/sky';
import { createStarfieldSky } from '$lib/messenger/space';
import { setTerrainLight } from '$lib/messenger/terrainMaterial';
import { setTreeLeavesLight, updateTreeLeavesMaterial } from '$lib/messenger/treeLeaves';
import type { WalkController } from '$lib/messenger/walkController';
import type { WalkInput } from '$lib/messenger/pointerLook';

const NPC_INTERACT_RADIUS = 3;

export class PresentScene extends SceneHost {
	readonly id: string;
	readonly background: Color;
	override readonly shadowHalfExtent = 16;
	override readonly fogDensity = 0.013;
	readonly cameraPreset: CameraPreset = {
		position: [0, 3, 9],
		target: [0, 0, 0],
		minDist: 2,
		maxDist: 14,
		orbitEnabled: false,
		autoRotate: false
	};

	private readonly world: 'intro' | 'present';
	private readonly planet?: PlanetDefinition;
	private bundle: WalkSceneBundle | null = null;
	private npcMixers: AnimationMixer[] = [];
	private planetScale = 0.56;
	private controller: WalkController | null = null;
	private input: WalkInput | null = null;
	private quest: PlanetQuestDefinition | null = null;
	private questStage: QuestStage = 'idle';
	private nearbyNpc: DecorationInstance | null = null;
	private readonly characterPosition = new Vector3();
	private readonly npcPosition = new Vector3();
	private materials: MessengerMaterialSet | null = null;
	private treeLeavesMaterial: ShaderMaterial | null = null;
	private propMaterials: ShaderMaterial[] = [];
	private gameplayWater: BatchedMesh | null = null;
	private gameplayWaterMaterial: ShaderMaterial | null = null;
	private beachFoam: Mesh | null = null;
	private beachFoamMaterial: ShaderMaterial | null = null;
	private sceneDepthTarget: WebGLRenderTarget | null = null;
	private readonly drawingBuffer = new Vector2();

	constructor(world: 'intro' | 'present' = 'present', planet?: PlanetDefinition) {
		super();
		this.world = world;
		this.planet = planet;
		this.id = world === 'present' ? 'present' : 'walk';
		this.background = new Color(planet?.environment.background ?? SKY_BASE_COLOR);
	}

	get walkBundle(): WalkSceneBundle | null {
		return this.bundle;
	}

	override getShadowFocus(out: Vector3): Vector3 {
		if (this.bundle) {
			return out.copy(this.bundle.character.position);
		}
		return out.set(0, 0, 0);
	}

	async upload(ctx: SceneContext): Promise<void> {
		initKtx2Loader(ctx.renderer);
		const [bundle, skyNoise] = await Promise.all([
			createWalkSceneGroup(ctx.renderer, {
				world: this.world,
				planet: this.planet,
				onLockChange: ctx.onPointerLockChange
			}),
			loadKtx2Texture(introTexturePaths.cloudNoise512)
		]);
		if (this.disposed) {
			skyNoise.dispose();
			disposeObjectTree(bundle.group);
			disposeObjectTree(bundle.character);
			bundle.dispose();
			return;
		}

		const useSpace = this.planet?.base.kind === 'editable';
		const sky = useSpace ? createStarfieldSky(180) : createCloudSky(skyNoise);
		if (useSpace) skyNoise.dispose();
		this.onDispose(() => sky.dispose());
		this.root.add(sky.mesh);

		this.track(bundle);
		this.planetScale = bundle.planetScale ?? 0.56;
		setMessengerLight(bundle.materials, ctx.sun.position);

		this.root.add(bundle.group, bundle.character);
		if (bundle.decorationsRoot) this.root.add(bundle.decorationsRoot);
		if (bundle.npcMixers) this.npcMixers = bundle.npcMixers;

		if (bundle.terrainMaterial) {
			setTerrainLight(bundle.terrainMaterial, ctx.sun.position);
		}
		if (bundle.treeLeavesMaterial) {
			this.treeLeavesMaterial = bundle.treeLeavesMaterial;
			setTreeLeavesLight(bundle.treeLeavesMaterial, ctx.sun.position);
		}
		if (bundle.propMaterials) {
			this.propMaterials = bundle.propMaterials;
		}
		if (bundle.gameplayWater && bundle.gameplayWaterMaterial) {
			ctx.renderer.getDrawingBufferSize(this.drawingBuffer);
			const bufW = Math.max(1, Math.floor(this.drawingBuffer.x));
			const bufH = Math.max(1, Math.floor(this.drawingBuffer.y));
			const depthTarget = this.trackRenderTarget(createSceneDepthTarget(bufW, bufH));

			setGameplayWaterLight(bundle.gameplayWaterMaterial, ctx.sun.position);
			setGameplayWaterDepth(
				bundle.gameplayWaterMaterial,
				depthTarget.depthTexture,
				bufW,
				bufH,
				ctx.camera,
				this.planetScale
			);

			this.gameplayWater = bundle.gameplayWater;
			this.gameplayWaterMaterial = bundle.gameplayWaterMaterial;
			this.beachFoam = bundle.beachFoam ?? null;
			this.beachFoamMaterial = bundle.beachFoamMaterial ?? null;
			this.sceneDepthTarget = depthTarget;

			if (this.beachFoamMaterial) {
				setBeachFoamDepth(
					this.beachFoamMaterial,
					depthTarget.depthTexture,
					depthTarget.texture,
					bufW,
					bufH,
					ctx.camera,
					this.planetScale
				);
			}
		}

		this.bundle = bundle;
		this.controller = bundle.controller;
		this.input = bundle.input ?? null;
		this.quest = this.planet?.quest ?? bundle.quest ?? null;
		this.questStage = 'idle';
		this.nearbyNpc = null;
		if (this.planet && this.quest) {
			this.questStage = loadQuestProgress(this.planet.id, this.quest.id);
		}
		this.materials = bundle.materials;
		interaction.reset();
		this.updateQuestTracker();
		this.onDispose(() => interaction.reset());

		if (import.meta.env.DEV && typeof window !== 'undefined') {
			(window as unknown as Record<string, unknown>).__messengerWalk = {
				...bundle,
				camera: ctx.camera,
				scene: ctx.scene,
				renderer: ctx.renderer
			};
		}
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

	override playIn(ctx: SceneContext): void {
		const env = this.planet?.environment;
		if (!env) return;
		this.background.set(env.background);
		ctx.scene.background = this.background;
		ctx.sun.color.set(env.sun.color);
		ctx.sun.intensity = env.sun.intensity;
		ctx.sun.position.set(...env.sun.position);

		if (this.materials) setMessengerLight(this.materials, ctx.sun.position);
		if (this.bundle?.terrainMaterial) setTerrainLight(this.bundle.terrainMaterial, ctx.sun.position);
		if (this.treeLeavesMaterial) setTreeLeavesLight(this.treeLeavesMaterial, ctx.sun.position);
		if (this.gameplayWaterMaterial) {
			setGameplayWaterLight(this.gameplayWaterMaterial, ctx.sun.position);
		}
	}

	update(step: number, _rawDelta: number, elapsed: number, ctx: SceneContext): void {
		if (this.controller) {
			this.controller.update(step, ctx.camera);
		}
		for (const mixer of this.npcMixers) mixer.update(step);
		if (this.materials) {
			updateMessengerMaterials(this.materials, elapsed);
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
		this.updateQuestInteraction();
	}

	private npcLabel(decorationId: string | undefined): string {
		if (!decorationId) return 'NPC';
		const instance = this.bundle?.decorations?.instances.find(
			(item) => item.definition.id === decorationId
		);
		if (!instance) return 'NPC';
		return getPlanetAsset(instance.definition.asset)?.label ?? instance.definition.asset;
	}

	private updateQuestTracker(): void {
		const quest = this.quest;
		if (!quest) {
			interaction.update({ questTitle: null, questStep: null });
			return;
		}
		const pickup = this.npcLabel(quest.pickupDecorationId);
		const delivery = this.npcLabel(quest.deliveryDecorationId);
		let step: string;
		if (this.questStage === 'idle') {
			step = `取件：找 ${pickup}`;
		} else if (this.questStage === 'carrying') {
			step = `送达：找 ${delivery}（携带「${quest.itemLabel}」）`;
		} else {
			step = '已完成';
		}
		interaction.update({ questTitle: quest.title, questStep: step });
	}

	private promptForNpc(instance: DecorationInstance): string {
		const quest = this.quest;
		if (!quest) return '按 E 交谈';
		if (instance.definition.id === quest.pickupDecorationId) {
			return this.questStage === 'idle' ? '按 E 取件' : '按 E 交谈';
		}
		if (
			instance.definition.id === quest.deliveryDecorationId &&
			this.questStage === 'carrying'
		) {
			return '按 E 送达';
		}
		return '按 E 交谈';
	}

	private updateQuestInteraction(): void {
		const character = this.bundle?.character;
		const decorations = this.bundle?.decorations;
		if (!character || !decorations) {
			this.nearbyNpc = null;
			interaction.update({ nearbyName: null, prompt: null });
			return;
		}

		character.getWorldPosition(this.characterPosition);
		let nearest: DecorationInstance | null = null;
		let bestDistance = NPC_INTERACT_RADIUS * NPC_INTERACT_RADIUS;
		for (const instance of decorations.instances) {
			if (instance.definition.kind !== 'npc') continue;
			instance.object.getWorldPosition(this.npcPosition);
			const distance = this.npcPosition.distanceToSquared(this.characterPosition);
			if (distance < bestDistance) {
				bestDistance = distance;
				nearest = instance;
			}
		}

		this.nearbyNpc = nearest;
		if (this.input?.interactRequested) {
			this.input.consumeInteract();
			this.handleInteract();
		}

		interaction.update({
			nearbyName: nearest ? this.npcLabel(nearest.definition.id) : null,
			prompt: nearest ? this.promptForNpc(nearest) : null
		});
	}

	private setQuestStage(stage: QuestStage): void {
		this.questStage = stage;
		if (this.planet && this.quest) {
			saveQuestProgress(this.planet.id, this.quest.id, stage);
		}
		this.updateQuestTracker();
	}

	private handleInteract(): void {
		if (interaction.snapshot.dialogue) {
			interaction.closeDialogue();
			return;
		}

		const npc = this.nearbyNpc;
		const quest = this.quest;
		if (!npc) return;
		const speaker = this.npcLabel(npc.definition.id);
		if (!quest) {
			interaction.update({ speaker, dialogue: '你好。今天也在为送信奔波吗？' });
			return;
		}

		const pickup = this.npcLabel(quest.pickupDecorationId);
		const delivery = this.npcLabel(quest.deliveryDecorationId);
		let line: string;
		if (npc.definition.id === quest.pickupDecorationId) {
			if (this.questStage === 'idle') {
				this.setQuestStage('carrying');
				line = `你拿到了「${quest.itemLabel}」。请把它交给 ${delivery}。`;
			} else if (this.questStage === 'carrying') {
				line = `「${quest.itemLabel}」已经在你手里了，去找 ${delivery} 吧。`;
			} else {
				line = '你已经帮我把东西送到了，谢谢你。';
			}
		} else if (npc.definition.id === quest.deliveryDecorationId) {
			if (this.questStage === 'carrying') {
				this.setQuestStage('delivered');
				line = `谢谢你，「${quest.itemLabel}」安全送到了！这趟送货完成了。`;
			} else if (this.questStage === 'idle') {
				line = `你还没有取件，先去找 ${pickup} 吧。`;
			} else {
				line = '又见面了，谢谢你之前送来的东西。';
			}
		} else {
			line =
				this.questStage === 'carrying'
					? `听说你在找 ${delivery}？往那边的镇子走走吧。`
					: '今天的风很适合在星球上散步。';
		}
		interaction.update({ speaker, dialogue: line });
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
