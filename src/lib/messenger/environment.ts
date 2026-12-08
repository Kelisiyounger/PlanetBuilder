import {
	Color,
	DepthFormat,
	DepthTexture,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	NearestFilter,
	OrthographicCamera,
	UnsignedIntType,
	Vector3,
	WebGLRenderTarget,
	type Material,
	type Object3D,
	type Scene,
	type Texture,
	type WebGLRenderer
} from 'three';

/**
 * Shared environment uniforms (directional shadow map, cool slate-blue
 * hemisphere bounce light `#25577c` / `#2f2f2f`, and two-tone exponential fog
 * `#93a2bf` -> `#9ea7b8`) bound by reference across all Messenger shaders.
 */
export type MessengerEnvUniforms = {
	tShadowDepth: { value: Texture | null };
	uShadowMatrix: { value: Matrix4 };
	uShadowEnabled: { value: number };
	uShadowTexelSize: { value: number };
	uHemiSkyColor: { value: Color };
	uHemiGroundColor: { value: Color };
	uHemiIntensity: { value: number };
	uFogColorNear: { value: Color };
	uFogColorFar: { value: Color };
	uFogDistance: { value: number };
	uFogDensity: { value: number };
};

export const sharedEnvUniforms: MessengerEnvUniforms = {
	tShadowDepth: { value: null },
	uShadowMatrix: { value: new Matrix4() },
	uShadowEnabled: { value: 0 },
	uShadowTexelSize: { value: 1 / 2048 },
	uHemiSkyColor: { value: new Color('#25577c') },
	uHemiGroundColor: { value: new Color('#2f2f2f') },
	uHemiIntensity: { value: 0.42 },
	uFogColorNear: { value: new Color('#93a2bf') },
	uFogColorFar: { value: new Color('#9ea7b8') },
	uFogDistance: { value: 0.8 },
	uFogDensity: { value: 0 }
};

export const MESSENGER_ENV_PARS_GLSL = /* glsl */ `
uniform sampler2D tShadowDepth;
uniform mat4 uShadowMatrix;
uniform float uShadowEnabled;
uniform float uShadowTexelSize;
uniform vec3 uHemiSkyColor;
uniform vec3 uHemiGroundColor;
uniform float uHemiIntensity;
uniform vec3 uFogColorNear;
uniform vec3 uFogColorFar;
uniform float uFogDistance;
uniform float uFogDensity;

float sampleMessengerShadow(vec3 worldPos, vec3 worldNormal) {
	if (uShadowEnabled < 0.5) return 1.0;
	vec4 sc = uShadowMatrix * vec4(worldPos + worldNormal * 0.035, 1.0);
	vec3 proj = sc.xyz / max(sc.w, 1e-6);
	if (proj.x <= 0.002 || proj.x >= 0.998 || proj.y <= 0.002 || proj.y >= 0.998 || proj.z >= 1.0 || proj.z <= 0.0) {
		return 1.0;
	}
	float current = proj.z - 0.0014;
	float stepUv = uShadowTexelSize * 1.25;
	float lit = 0.0;
	lit += step(current, texture2D(tShadowDepth, proj.xy).r);
	lit += step(current, texture2D(tShadowDepth, proj.xy + vec2(stepUv, 0.0)).r);
	lit += step(current, texture2D(tShadowDepth, proj.xy + vec2(-stepUv, 0.0)).r);
	lit += step(current, texture2D(tShadowDepth, proj.xy + vec2(0.0, stepUv)).r);
	lit += step(current, texture2D(tShadowDepth, proj.xy + vec2(0.0, -stepUv)).r);
	return lit * 0.2;
}

vec3 evalHemisphereBounce(vec3 worldNormal, vec3 radialUp) {
	float w = clamp(dot(worldNormal, radialUp) * 0.5 + 0.5, 0.0, 1.0);
	return mix(uHemiGroundColor, uHemiSkyColor, w) * uHemiIntensity;
}

void applyMessengerFog(inout vec3 outColor, float viewDist) {
	if (uFogDensity <= 0.00001) return;
	float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDist * viewDist);
	float range1 = smoothstep(0.0, uFogDistance, fogFactor);
	vec3 fogColor = mix(uFogColorNear, uFogColorFar, range1);
	outColor = mix(outColor, fogColor, clamp(fogFactor, 0.0, 1.0));
}
`;

const BIAS_MATRIX = new Matrix4().set(
	0.5, 0.0, 0.0, 0.5,
	0.0, 0.5, 0.0, 0.5,
	0.0, 0.0, 0.5, 0.5,
	0.0, 0.0, 0.0, 1.0
);

export type ShadowPass = {
	render(scene: Scene, focusTarget: Vector3, lightDirection: Vector3, halfExtent: number): void;
	disable(): void;
	dispose(): void;
};

export function createShadowPass(renderer: WebGLRenderer, mapSize = 2048): ShadowPass {
	const target = new WebGLRenderTarget(mapSize, mapSize, {
		depthBuffer: true
	});
	const depthTexture = new DepthTexture(mapSize, mapSize);
	depthTexture.format = DepthFormat;
	depthTexture.type = UnsignedIntType;
	depthTexture.minFilter = NearestFilter;
	depthTexture.magFilter = NearestFilter;
	depthTexture.generateMipmaps = false;
	target.depthTexture = depthTexture;

	const shadowCam = new OrthographicCamera(-18, 18, 18, -18, 0.5, 90);
	const casterMaterial = new MeshBasicMaterial();

	const dir = new Vector3();
	const snappedFocus = new Vector3();
	const lightRight = new Vector3();
	const lightUp = new Vector3();
	const worldUp = new Vector3(0, 1, 0);

	sharedEnvUniforms.tShadowDepth.value = depthTexture;
	sharedEnvUniforms.uShadowTexelSize.value = 1 / mapSize;

	return {
		render(scene, focusTarget, lightDirection, halfExtent) {
			dir.copy(lightDirection).normalize();

			// Snap the frustum centre in light-space texel increments so shadows stay
			// rock-steady on the ground while the camera or character moves.
			shadowCam.position.copy(dir).multiplyScalar(40);
			shadowCam.up.copy(Math.abs(dir.y) > 0.95 ? new Vector3(0, 0, 1) : worldUp);
			shadowCam.lookAt(0, 0, 0);
			shadowCam.updateMatrixWorld(true);

			lightRight.setFromMatrixColumn(shadowCam.matrixWorld, 0).normalize();
			lightUp.setFromMatrixColumn(shadowCam.matrixWorld, 1).normalize();

			const worldUnitsPerTexel = (halfExtent * 2) / mapSize;
			const rx = Math.round(focusTarget.dot(lightRight) / worldUnitsPerTexel) * worldUnitsPerTexel;
			const ry = Math.round(focusTarget.dot(lightUp) / worldUnitsPerTexel) * worldUnitsPerTexel;
			const rz = focusTarget.dot(dir);

			snappedFocus
				.set(0, 0, 0)
				.addScaledVector(lightRight, rx)
				.addScaledVector(lightUp, ry)
				.addScaledVector(dir, rz);

			shadowCam.left = -halfExtent;
			shadowCam.right = halfExtent;
			shadowCam.top = halfExtent;
			shadowCam.bottom = -halfExtent;
			shadowCam.near = 1;
			shadowCam.far = 85;
			shadowCam.updateProjectionMatrix();

			shadowCam.position.copy(snappedFocus).addScaledVector(dir, 40);
			shadowCam.lookAt(snappedFocus);
			shadowCam.updateMatrixWorld(true);

			sharedEnvUniforms.uShadowMatrix.value
				.copy(BIAS_MATRIX)
				.multiply(shadowCam.projectionMatrix)
				.multiply(shadowCam.matrixWorldInverse);

			const hidden: Object3D[] = [];
			const customSwaps: Array<{ mesh: Mesh; prev: Material | Material[]; shadow: Material }> = [];

			scene.traverse((object) => {
				if (!object.visible) return;
				if ((object.userData as { noShadow?: boolean }).noShadow) {
					object.visible = false;
					hidden.push(object);
					return;
				}
				const mesh = object as Mesh;
				if (!mesh.isMesh || !mesh.material) return;
				const shadowMat = (object.userData as { shadowMaterial?: Material }).shadowMaterial;
				if (shadowMat) {
					customSwaps.push({ mesh, prev: mesh.material, shadow: shadowMat });
					object.visible = false;
					hidden.push(object);
					return;
				}
				const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
				if (list.some((item) => item?.transparent)) {
					object.visible = false;
					hidden.push(object);
				}
			});

			const prevTarget = renderer.getRenderTarget();
			const prevOverride = scene.overrideMaterial;
			const prevBackground = scene.background;

			scene.background = null;
			scene.overrideMaterial = casterMaterial;
			renderer.setRenderTarget(target);
			renderer.clear(true, true, false);
			try {
				renderer.render(scene, shadowCam);

				if (customSwaps.length > 0) {
					const others: Object3D[] = [];
					scene.traverse((object) => {
						if (object.visible && (object as Mesh).isMesh) {
							object.visible = false;
							others.push(object);
						}
					});
					for (const swap of customSwaps) {
						swap.mesh.visible = true;
						swap.mesh.material = swap.shadow;
					}
					scene.overrideMaterial = null;
					const prevAutoClear = renderer.autoClear;
					renderer.autoClear = false;
					try {
						renderer.render(scene, shadowCam);
					} finally {
						renderer.autoClear = prevAutoClear;
						for (const swap of customSwaps) {
							swap.mesh.material = swap.prev;
							swap.mesh.visible = false;
						}
						for (const object of others) object.visible = true;
					}
				}
			} finally {
				for (const object of hidden) object.visible = true;
				scene.overrideMaterial = prevOverride;
				scene.background = prevBackground;
				renderer.setRenderTarget(prevTarget);
			}

			sharedEnvUniforms.uShadowEnabled.value = 1;
		},
		disable() {
			sharedEnvUniforms.uShadowEnabled.value = 0;
		},
		dispose() {
			sharedEnvUniforms.uShadowEnabled.value = 0;
			sharedEnvUniforms.tShadowDepth.value = null;
			casterMaterial.dispose();
			depthTexture.dispose();
			target.dispose();
		}
	};
}
