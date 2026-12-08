import {
	BatchedMesh,
	Color,
	Group,
	SkinnedMesh,
	Vector3,
	type AmbientLight,
	type BufferGeometry,
	type DirectionalLight,
	type Material,
	type Object3D,
	type PerspectiveCamera,
	type Scene,
	type ShaderMaterial,
	type Texture,
	type WebGLRenderTarget,
	type WebGLRenderer
} from 'three';

export interface Disposable {
	dispose(): void;
}

export type CameraPreset = {
	position: [number, number, number];
	target?: [number, number, number];
	minDist: number;
	maxDist: number;
	orbitEnabled: boolean;
	autoRotate: boolean;
};

export type SceneContext = {
	renderer: WebGLRenderer;
	scene: Scene;
	camera: PerspectiveCamera;
	sun: DirectionalLight;
	ambient: AmbientLight;
	width: number;
	height: number;
	onPointerLockChange?: (locked: boolean) => void;
};

function isTexture(value: unknown): value is Texture {
	return Boolean(value && typeof value === 'object' && (value as Texture).isTexture);
}

/**
 * Collects every texture referenced by a material, including custom
 * `ShaderMaterial.uniforms` entries that standard property scans miss.
 */
export function collectMaterialTextures(material: Material, out = new Set<Texture>()): Set<Texture> {
	const record = material as unknown as Record<string, unknown>;
	for (const value of Object.values(record)) {
		if (isTexture(value)) {
			out.add(value);
		}
	}

	const shader = material as Partial<ShaderMaterial>;
	if (shader.uniforms) {
		for (const uniform of Object.values(shader.uniforms)) {
			if (!uniform) continue;
			const value = uniform.value;
			if (isTexture(value)) {
				out.add(value);
			} else if (Array.isArray(value)) {
				for (const item of value) {
					if (isTexture(item)) out.add(item);
				}
			}
		}
	}

	return out;
}

/**
 * Traverses an Object3D subtree and disposes all GPU-backed geometries,
 * materials, textures (including shader uniform textures), skeletons, and
 * BatchedMesh buffers. Resources in `keep` are skipped.
 */
export function disposeObjectTree(
	root: Object3D,
	keep: ReadonlySet<Disposable> = new Set()
): void {
	const geometries = new Set<BufferGeometry>();
	const materials = new Set<Material>();
	const textures = new Set<Texture>();
	const extras = new Set<Disposable>();

	root.traverse((object) => {
		if (object instanceof SkinnedMesh && object.skeleton) {
			extras.add(object.skeleton);
		}
		if (object instanceof BatchedMesh) {
			extras.add(object);
		}

		const withGeo = object as Object3D & { geometry?: BufferGeometry };
		if (withGeo.geometry) {
			geometries.add(withGeo.geometry);
		}

		const withMat = object as Object3D & { material?: Material | Material[] };
		if (withMat.material) {
			const list = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
			for (const mat of list) {
				if (!mat) continue;
				materials.add(mat);
				collectMaterialTextures(mat, textures);
			}
		}

		// Meshes with dedicated outline/shadow pass programs keep them in userData.
		const userData = object.userData as { infoMaterial?: Material; shadowMaterial?: Material };
		if (userData.infoMaterial) materials.add(userData.infoMaterial);
		if (userData.shadowMaterial) materials.add(userData.shadowMaterial);
	});

	for (const extra of extras) {
		if (!keep.has(extra)) extra.dispose();
	}
	for (const geometry of geometries) {
		if (!keep.has(geometry)) geometry.dispose();
	}
	for (const material of materials) {
		if (!keep.has(material)) material.dispose();
	}
	for (const texture of textures) {
		if (!keep.has(texture)) texture.dispose();
	}
}

/**
 * Base class for managed 3D scenes hosted inside `AppController`.
 *
 * Lifecycle: `upload(ctx) -> playIn(ctx) -> update(...) / preRender(ctx) -> playOut(ctx) -> dispose()`.
 * Every child added to `this.root` and every resource registered with `track()`
 * is deterministically released when `dispose()` runs.
 */
export abstract class SceneHost implements Disposable {
	abstract readonly id: string;
	abstract readonly background: Color;
	abstract readonly cameraPreset: CameraPreset;

	readonly root = new Group();
	readonly shadowsEnabled: boolean = false;
	readonly castsWorldShadows: boolean = true;
	readonly shadowHalfExtent: number = 16;
	readonly fogDensity: number = 0;
	readonly hemiIntensity: number = 0.42;
	readonly ambientIntensity: number = 0.62;
	readonly sunIntensity: number = 1.4;

	private readonly tracked = new Set<Disposable>();
	private readonly renderTargets = new Set<WebGLRenderTarget>();
	private readonly cleanups: Array<() => void> = [];
	private isDisposed = false;

	get disposed(): boolean {
		return this.isDisposed;
	}

	/** Registers an explicit GPU/runtime resource for disposal on scene teardown. */
	track<T extends Disposable>(resource: T): T {
		if (this.isDisposed) {
			resource.dispose();
			return resource;
		}
		this.tracked.add(resource);
		return resource;
	}

	/** Registers a WebGLRenderTarget along with its optional depthTexture. */
	trackRenderTarget<T extends WebGLRenderTarget>(target: T): T {
		if (this.isDisposed) {
			target.depthTexture?.dispose();
			target.dispose();
			return target;
		}
		this.renderTargets.add(target);
		return target;
	}

	/** Registers an arbitrary teardown callback (listeners, mixers, input). */
	onDispose(callback: () => void): void {
		if (this.isDisposed) {
			callback();
			return;
		}
		this.cleanups.push(callback);
	}

	abstract upload(ctx: SceneContext): Promise<void>;

	playIn?(_ctx: SceneContext): void | Promise<void>;

	abstract update(step: number, rawDelta: number, elapsed: number, ctx: SceneContext): void;

	preRender?(_ctx: SceneContext): void;

	getShadowFocus?(out: Vector3): Vector3;

	resize?(_width: number, _height: number, _ctx: SceneContext): void;

	playOut?(_ctx: SceneContext): void | Promise<void>;

	dispose(): void {
		if (this.isDisposed) return;
		this.isDisposed = true;

		for (let index = this.cleanups.length - 1; index >= 0; index--) {
			try {
				this.cleanups[index]();
			} catch (error) {
				console.warn(`[SceneHost:${this.id}] cleanup callback failed`, error);
			}
		}
		this.cleanups.length = 0;

		disposeObjectTree(this.root);
		this.root.clear();

		for (const target of this.renderTargets) {
			target.depthTexture?.dispose();
			target.dispose();
		}
		this.renderTargets.clear();

		for (const resource of this.tracked) {
			resource.dispose();
		}
		this.tracked.clear();
	}
}
