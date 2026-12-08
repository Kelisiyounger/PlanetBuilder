import { Color, type AnimationMixer } from 'three';
import {
	SceneHost,
	disposeObjectTree,
	type CameraPreset,
	type SceneContext
} from '$lib/app/SceneHost';
import { createNpcGalleryGroup } from '$lib/messenger/createNpcGallery';

export class NpcGalleryScene extends SceneHost {
	readonly id = 'npcs';
	readonly background = new Color('#151a22');
	override readonly shadowsEnabled = true;
	override readonly shadowHalfExtent = 8;
	override readonly hemiIntensity = 0.2;
	override readonly ambientIntensity = 0.45;
	override readonly sunIntensity = 1.8;
	readonly cameraPreset: CameraPreset = {
		position: [0, 4.5, 11],
		target: [0, 1.2, 0],
		minDist: 5,
		maxDist: 22,
		orbitEnabled: true,
		autoRotate: false
	};

	private mixers: AnimationMixer[] = [];

	async upload(ctx: SceneContext): Promise<void> {
		const bundle = await createNpcGalleryGroup(ctx.renderer);
		if (this.disposed) {
			disposeObjectTree(bundle.group);
			return;
		}

		bundle.npcMaterial.uniforms.uLightPosition.value.copy(ctx.sun.position);
		this.mixers = bundle.mixers;
		this.onDispose(() => {
			for (const mixer of bundle.mixers) {
				mixer.stopAllAction();
				const root = mixer.getRoot();
				mixer.uncacheRoot(root);
			}
			this.mixers = [];
		});

		this.root.add(bundle.group);
	}

	update(_step: number, rawDelta: number): void {
		for (const mixer of this.mixers) {
			mixer.update(rawDelta);
		}
	}
}
