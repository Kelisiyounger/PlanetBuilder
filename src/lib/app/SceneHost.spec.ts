import {
	AmbientLight,
	BatchedMesh,
	Bone,
	BoxGeometry,
	Color,
	DataTexture,
	DepthTexture,
	DirectionalLight,
	Mesh,
	PerspectiveCamera,
	Scene,
	ShaderMaterial,
	Skeleton,
	SkinnedMesh,
	WebGLRenderTarget,
	type WebGLRenderer
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SceneHost, type CameraPreset, type SceneContext } from './SceneHost';
import { createTransitionPass } from './transition';

class MockScene extends SceneHost {
	readonly id = 'mock';
	readonly background = new Color('#75bdc3');
	readonly cameraPreset: CameraPreset = {
		position: [0, 5, 10],
		target: [0, 0, 0],
		minDist: 2,
		maxDist: 20,
		orbitEnabled: true,
		autoRotate: false
	};

	readonly spies = {
		geoDispose: vi.fn(),
		matDispose: vi.fn(),
		infoMatDispose: vi.fn(),
		shadowMatDispose: vi.fn(),
		texDispose: vi.fn(),
		batchedDispose: vi.fn(),
		skeletonDispose: vi.fn(),
		rtDispose: vi.fn(),
		depthDispose: vi.fn(),
		cleanup: vi.fn()
	};

	async upload(_ctx: SceneContext): Promise<void> {
		const tex = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
		tex.dispose = this.spies.texDispose;

		const geo = new BoxGeometry(1, 1, 1);
		geo.dispose = this.spies.geoDispose;

		const mat = new ShaderMaterial({
			uniforms: { tCustom: { value: tex } }
		});
		mat.dispose = this.spies.matDispose;

		const infoMat = new ShaderMaterial();
		infoMat.dispose = this.spies.infoMatDispose;

		const shadowMat = new ShaderMaterial();
		shadowMat.dispose = this.spies.shadowMatDispose;

		const mesh = new Mesh(geo, mat);
		mesh.userData.infoMaterial = infoMat;
		mesh.userData.shadowMaterial = shadowMat;
		this.root.add(mesh);

		const skinnedGeo = new BoxGeometry(1, 1, 1);
		const skinned = new SkinnedMesh(skinnedGeo, mat);
		const bone = new Bone();
		skinned.add(bone);
		const skeleton = new Skeleton([bone]);
		skeleton.dispose = this.spies.skeletonDispose;
		skinned.bind(skeleton);
		this.root.add(skinned);

		const batched = new BatchedMesh(1, 32, 64, mat);
		batched.dispose = this.spies.batchedDispose;
		this.root.add(batched);

		const rt = new WebGLRenderTarget(16, 16);
		rt.depthTexture = new DepthTexture(16, 16);
		rt.dispose = this.spies.rtDispose;
		rt.depthTexture.dispose = this.spies.depthDispose;
		this.trackRenderTarget(rt);

		this.onDispose(this.spies.cleanup);
	}

	update(): void {}
}

describe('SceneHost resource lifecycle', () => {
	it('reclaims geometries, shader textures, skeletons, BatchedMesh, and render targets across 20 cycles', async () => {
		const ctx: SceneContext = {
			renderer: {} as WebGLRenderer,
			scene: new Scene(),
			camera: new PerspectiveCamera(),
			sun: new DirectionalLight(),
			ambient: new AmbientLight(),
			width: 800,
			height: 600
		};

		for (let cycle = 0; cycle < 20; cycle++) {
			const host = new MockScene();
			await host.upload(ctx);
			ctx.scene.add(host.root);
			expect(ctx.scene.children).toContain(host.root);

			ctx.scene.remove(host.root);
			host.dispose();
			// Idempotent second dispose must not re-fire callbacks.
			host.dispose();

			expect(host.disposed).toBe(true);
			expect(host.root.children).toHaveLength(0);
			expect(host.spies.geoDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.matDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.infoMatDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.shadowMatDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.texDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.skeletonDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.batchedDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.rtDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.depthDispose).toHaveBeenCalledTimes(1);
			expect(host.spies.cleanup).toHaveBeenCalledTimes(1);
		}
	});
});

describe('TransitionPass', () => {
	it('tweens flash in and out deterministically', async () => {
		const pass = createTransitionPass('#ffffff');
		expect(pass.active).toBe(false);

		let resolved = false;
		const tween = pass.tweenFlash(1, 0.2).then(() => {
			resolved = true;
		});

		pass.update(0.1);
		expect(pass.flash).toBeGreaterThan(0.1);
		expect(pass.active).toBe(true);

		pass.update(0.15);
		await tween;
		expect(resolved).toBe(true);
		expect(pass.flash).toBe(1);

		await pass.tweenFlash(0, 0);
		expect(pass.flash).toBe(0);
		expect(pass.active).toBe(false);
		pass.dispose();
	});
});
