import {
	AmbientLight,
	Color,
	DirectionalLight,
	NearestFilter,
	PerspectiveCamera,
	Scene,
	Vector3,
	WebGLRenderer,
	type Data3DTexture
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
	createShadowPass,
	sharedEnvUniforms,
	type ShadowPass
} from '$lib/messenger/environment';
import { disposeDracoLoader } from '$lib/messenger/loadGeometry';
import { disposeKtx2Loader, initKtx2Loader, loadKtx2Texture } from '$lib/messenger/loadTextures';
import { createOutlineComposer, type OutlineComposer } from '$lib/messenger/outline';
import type { SceneContext, SceneHost } from './SceneHost';
import { createTransitionPass, type TransitionPass } from './transition';

export type AppControllerOptions = {
	onPointerLockChange?: (locked: boolean) => void;
};

export type SwitchOptions = {
	/** Fade through white around the swap. Defaults to true once a scene is live. */
	transition?: boolean;
};

const FLASH_IN_SECONDS = 0.26;
const FLASH_OUT_SECONDS = 0.36;

/**
 * Owns the single `WebGLRenderer`, the shared scene graph shell (camera, lights,
 * orbit controls, shadow pass, outline + 3D LUT composer, transition overlay)
 * and the RAF loop. Hosted `SceneHost`s are swapped in and out without
 * recreating the WebGL context.
 */
export class AppController {
	readonly renderer: WebGLRenderer;
	readonly scene = new Scene();
	readonly camera = new PerspectiveCamera(42, 1, 0.1, 500);
	readonly sun = new DirectionalLight(0xffffff, 1.4);
	readonly ambient = new AmbientLight(0xffffff, 0.62);
	readonly controls: OrbitControls;
	readonly transition: TransitionPass;

	private readonly host: HTMLElement;
	private readonly outline: OutlineComposer;
	private readonly shadowPass: ShadowPass;
	private readonly shadowFocus = new Vector3();
	private readonly resizeObserver: ResizeObserver;
	private readonly options: AppControllerOptions;
	private current: SceneHost | null = null;
	private frame = 0;
	private lastFrame = performance.now();
	private readonly startedAt = performance.now();
	private switchToken = 0;
	private disposed = false;

	constructor(host: HTMLElement, options: AppControllerOptions = {}) {
		this.host = host;
		this.options = options;

		this.renderer = new WebGLRenderer({ antialias: true, alpha: false });
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		this.renderer.setSize(host.clientWidth, host.clientHeight);
		host.appendChild(this.renderer.domElement);

		this.sun.position.set(14, 22, 10);
		this.sun.shadow.mapSize.set(1024, 1024);
		this.scene.background = new Color('#75bdc3');
		this.scene.add(this.ambient, this.sun);

		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = true;

		this.shadowPass = createShadowPass(this.renderer, 2048);
		this.outline = createOutlineComposer(this.renderer, this.scene, this.camera);
		this.transition = createTransitionPass('#ffffff');

		initKtx2Loader(this.renderer);
		void loadKtx2Texture('/messenger/images/lut.ktx2')
			.then((texture) => {
				if (this.disposed) {
					texture.dispose();
					return;
				}
				texture.magFilter = NearestFilter;
				texture.minFilter = NearestFilter;
				texture.generateMipmaps = false;
				this.outline.setLut(texture as Data3DTexture);
			})
			.catch((error) => console.warn('LUT unavailable, rendering ungraded.', error));

		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(host);
		this.resize();

		this.tick = this.tick.bind(this);
		this.frame = requestAnimationFrame(this.tick);
	}

	get currentScene(): SceneHost | null {
		return this.current;
	}

	private get context(): SceneContext {
		return {
			renderer: this.renderer,
			scene: this.scene,
			camera: this.camera,
			sun: this.sun,
			ambient: this.ambient,
			width: this.host.clientWidth,
			height: this.host.clientHeight,
			onPointerLockChange: this.options.onPointerLockChange
		};
	}

	async switchTo(next: SceneHost, options: SwitchOptions = {}): Promise<boolean> {
		const token = ++this.switchToken;
		const useTransition = options.transition ?? this.current !== null;

		const uploadPromise = next.upload(this.context);
		uploadPromise.catch(() => undefined);

		if (useTransition) {
			await this.transition.tweenFlash(1, FLASH_IN_SECONDS);
		}

		try {
			await uploadPromise;
		} catch (error) {
			next.dispose();
			if (token === this.switchToken && useTransition) {
				void this.transition.tweenFlash(0, FLASH_OUT_SECONDS);
			}
			throw error;
		}

		if (this.disposed || token !== this.switchToken) {
			next.dispose();
			return false;
		}

		const previous = this.current;
		if (previous) {
			await previous.playOut?.(this.context);
			this.scene.remove(previous.root);
			previous.dispose();
			this.renderer.renderLists.dispose();
		}

		this.current = next;
		this.applyHostPreset(next);
		this.scene.add(next.root);
		this.resize();
		await next.playIn?.(this.context);

		if (useTransition) {
			void this.transition.tweenFlash(0, FLASH_OUT_SECONDS);
		}
		return true;
	}

	private applyHostPreset(scene: SceneHost): void {
		const preset = scene.cameraPreset;
		this.scene.background = scene.background;
		this.ambient.intensity = scene.ambientIntensity;
		this.sun.intensity = scene.sunIntensity;
		this.sun.castShadow = scene.shadowsEnabled;
		this.renderer.shadowMap.enabled = scene.shadowsEnabled;

		sharedEnvUniforms.uFogDensity.value = scene.fogDensity;
		sharedEnvUniforms.uHemiIntensity.value = scene.hemiIntensity;
		if (!scene.castsWorldShadows) {
			this.shadowPass.disable();
		}

		this.camera.up.set(0, 1, 0);
		this.camera.quaternion.identity();
		this.camera.position.set(...preset.position);
		const target = preset.target ?? [0, 0, 0];
		this.controls.target.set(...target);
		this.controls.minDistance = preset.minDist;
		this.controls.maxDistance = preset.maxDist;
		this.controls.autoRotate = false;
		this.controls.enabled = preset.orbitEnabled;
		this.camera.lookAt(...target);
		this.controls.update();
	}

	private resize(): void {
		const { clientWidth, clientHeight } = this.host;
		if (clientWidth === 0 || clientHeight === 0) return;
		this.camera.aspect = clientWidth / clientHeight;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(clientWidth, clientHeight);
		this.outline.resize();
		this.current?.resize?.(clientWidth, clientHeight, this.context);
	}

	private tick(): void {
		if (this.disposed) return;
		this.frame = requestAnimationFrame(this.tick);

		const now = performance.now();
		const rawDelta = (now - this.lastFrame) / 1000;
		this.lastFrame = now;
		const step = Math.min(rawDelta, 0.05);
		const elapsed = (now - this.startedAt) / 1000;

		const ctx = this.context;
		const scene = this.current;
		if (scene) {
			if (this.controls.enabled) this.controls.update();
			scene.update(step, rawDelta, elapsed, ctx);
			if (scene.castsWorldShadows) {
				this.shadowFocus.set(0, 0, 0);
				scene.getShadowFocus?.(this.shadowFocus);
				this.shadowPass.render(
					this.scene,
					this.shadowFocus,
					this.sun.position,
					scene.shadowHalfExtent
				);
			}
			scene.preRender?.(ctx);
		}

		this.outline.render();
		this.transition.update(rawDelta);
		this.transition.render(this.renderer);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.switchToken++;
		cancelAnimationFrame(this.frame);
		this.resizeObserver.disconnect();

		if (this.current) {
			this.scene.remove(this.current.root);
			this.current.dispose();
			this.current = null;
		}

		this.shadowPass.dispose();
		this.transition.dispose();
		this.outline.dispose();
		this.controls.dispose();
		disposeKtx2Loader();
		disposeDracoLoader();
		this.renderer.renderLists.dispose();
		this.renderer.dispose();
		this.renderer.forceContextLoss();
		this.renderer.domElement.remove();
	}
}
