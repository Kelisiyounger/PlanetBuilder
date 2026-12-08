import {
	BufferAttribute,
	BufferGeometry,
	Color,
	Mesh,
	OrthographicCamera,
	Scene,
	ShaderMaterial,
	type WebGLRenderer
} from 'three';

/**
 * Fullscreen-triangle transition pass inspired by the reference game's global
 * `baseShader` compositor (`uFlash` / `uWipe`).
 *
 * A single oversized triangle `(-1,-1) -> (3,-1) -> (-1,3)` covers the clip
 * viewport without a diagonal seam and renders as an alpha overlay only while
 * a flash or wipe transition is active (`alpha > 0`).
 */

const transitionVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const transitionFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uColor;
uniform float uFlash;
uniform float uWipe;
uniform float uSoftness;

varying vec2 vUv;

void main() {
	float wipeMask = 0.0;
	if (uWipe > 0.0001) {
		float edge = mix(-uSoftness, 1.0 + uSoftness, clamp(uWipe, 0.0, 1.0));
		wipeMask = 1.0 - smoothstep(edge - uSoftness, edge + uSoftness, vUv.y);
	}
	float alpha = clamp(max(uFlash, wipeMask), 0.0, 1.0);
	gl_FragColor = vec4(uColor, alpha);
}
`;

function createFullscreenTriangle(): BufferGeometry {
	const geometry = new BufferGeometry();
	const positions = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
	const uvs = new Float32Array([0, 0, 2, 0, 0, 2]);
	geometry.setAttribute('position', new BufferAttribute(positions, 3));
	geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
	return geometry;
}

type ActiveTween = {
	uniform: 'uFlash' | 'uWipe';
	from: number;
	to: number;
	elapsed: number;
	duration: number;
	resolve: () => void;
};

function easeInOutCubic(t: number): number {
	return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export type TransitionPass = {
	readonly active: boolean;
	readonly flash: number;
	readonly wipe: number;
	setColor(color: Color | string | number): void;
	setFlash(value: number): void;
	setWipe(value: number): void;
	tweenFlash(target: number, durationSeconds: number): Promise<void>;
	tweenWipe(target: number, durationSeconds: number): Promise<void>;
	cancelTweens(): void;
	update(deltaSeconds: number): void;
	render(renderer: WebGLRenderer): void;
	dispose(): void;
};

export function createTransitionPass(initialColor: Color | string | number = '#ffffff'): TransitionPass {
	const geometry = createFullscreenTriangle();
	const material = new ShaderMaterial({
		name: 'MessengerTransition',
		transparent: true,
		depthTest: false,
		depthWrite: false,
		uniforms: {
			uColor: { value: new Color(initialColor) },
			uFlash: { value: 0 },
			uWipe: { value: 0 },
			uSoftness: { value: 0.14 }
		},
		vertexShader: transitionVertexShader,
		fragmentShader: transitionFragmentShader
	});

	const mesh = new Mesh(geometry, material);
	mesh.frustumCulled = false;
	const overlayScene = new Scene();
	overlayScene.add(mesh);
	const overlayCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

	const tweens = new Map<'uFlash' | 'uWipe', ActiveTween>();
	let disposed = false;

	function startTween(uniform: 'uFlash' | 'uWipe', target: number, durationSeconds: number): Promise<void> {
		const existing = tweens.get(uniform);
		if (existing) {
			tweens.delete(uniform);
			existing.resolve();
		}

		const clampedTarget = Math.max(0, Math.min(1, target));
		if (disposed || durationSeconds <= 0) {
			material.uniforms[uniform].value = clampedTarget;
			return Promise.resolve();
		}

		const from = material.uniforms[uniform].value as number;
		if (Math.abs(from - clampedTarget) < 1e-4) {
			material.uniforms[uniform].value = clampedTarget;
			return Promise.resolve();
		}

		return new Promise<void>((resolve) => {
			tweens.set(uniform, {
				uniform,
				from,
				to: clampedTarget,
				elapsed: 0,
				duration: durationSeconds,
				resolve
			});
		});
	}

	function cancelTweens(): void {
		for (const tween of tweens.values()) {
			tween.resolve();
		}
		tweens.clear();
	}

	return {
		get active() {
			return (
				(material.uniforms.uFlash.value as number) > 1e-4 ||
				(material.uniforms.uWipe.value as number) > 1e-4
			);
		},
		get flash() {
			return material.uniforms.uFlash.value as number;
		},
		get wipe() {
			return material.uniforms.uWipe.value as number;
		},
		setColor(color) {
			(material.uniforms.uColor.value as Color).set(color);
		},
		setFlash(value) {
			material.uniforms.uFlash.value = Math.max(0, Math.min(1, value));
		},
		setWipe(value) {
			material.uniforms.uWipe.value = Math.max(0, Math.min(1, value));
		},
		tweenFlash(target, durationSeconds) {
			return startTween('uFlash', target, durationSeconds);
		},
		tweenWipe(target, durationSeconds) {
			return startTween('uWipe', target, durationSeconds);
		},
		cancelTweens,
		update(deltaSeconds) {
			if (tweens.size === 0) return;
			const step = Math.max(0, deltaSeconds);
			for (const [key, tween] of tweens) {
				tween.elapsed += step;
				const progress = Math.min(1, tween.elapsed / tween.duration);
				const eased = easeInOutCubic(progress);
				material.uniforms[key].value = tween.from + (tween.to - tween.from) * eased;
				if (progress >= 1) {
					material.uniforms[key].value = tween.to;
					tweens.delete(key);
					tween.resolve();
				}
			}
		},
		render(renderer) {
			if (disposed || !this.active) return;
			const prevAutoClear = renderer.autoClear;
			renderer.autoClear = false;
			renderer.clearDepth();
			renderer.render(overlayScene, overlayCamera);
			renderer.autoClear = prevAutoClear;
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			cancelTweens();
			geometry.dispose();
			material.dispose();
		}
	};
}
