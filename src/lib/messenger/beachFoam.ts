import {
	Color,
	DoubleSide,
	Matrix4,
	RepeatWrapping,
	ShaderMaterial,
	Vector2,
	type Camera,
	type Texture
} from 'three';
import { MESSENGER_ENV_PARS_GLSL, sharedEnvUniforms } from './environment';

/**
 * Port of the reference `beachwavevfx` shader (App3D-DwM1eiaC.js ~L10199-L10329):
 * dual out-of-phase cel-shaded surf waves (`#376b6f` / `#467d7f` + crisp white
 * foam crest) surging up the sand and leaving a receding wet-sand shadow band
 * (`#bcb1a4`).
 *
 * The reference draws this mesh in a separate water scene and composites the
 * result over the main scene. The mesh is deliberately pushed into the ground,
 * so it must not be depth-tested against the terrain -- otherwise only the few
 * pixels that poke through the sand are visible. The overlay is drawn after the
 * opaque scene and uses the scene depth/colour targets for its shoreline
 * gradients and character shadow.
 */
const beachFoamVertexShader = /* glsl */ `
varying vec2 vUv;
varying float vViewDist;
varying vec2 vHighPrecisionZW;

void main() {
	vec3 pos = position - normal * 0.0175;
	vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
	vViewDist = -mvPos.z;
	vUv = uv;
	gl_Position = projectionMatrix * mvPos;
	vHighPrecisionZW = gl_Position.zw;
}
`;

const beachFoamFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform sampler2D tNoise;
uniform sampler2D tNoise2;
uniform sampler2D tScene;
uniform sampler2D tSceneDepth;
uniform vec2 uResolution;
uniform float uTime;
uniform float uUseSceneDepth;
uniform float uUseSceneColor;
uniform mat4 uInverseProjMat;
uniform mat4 uCameraWorldMat;
uniform float uPlanetScale;

${MESSENGER_ENV_PARS_GLSL}

varying vec2 vUv;
varying float vViewDist;
varying vec2 vHighPrecisionZW;

float fit(float x, float a1, float a2, float b1, float b2) {
	float v = b1 + ((x - a1) * (b2 - b1)) / (a2 - a1);
	return clamp(v, min(b1, b2), max(b1, b2));
}

vec3 reconstructViewPos(float depth01, vec2 screenUv) {
	vec4 clip = vec4(screenUv * 2.0 - 1.0, depth01 * 2.0 - 1.0, 1.0);
	vec4 view = uInverseProjMat * clip;
	return view.xyz / max(abs(view.w), 1e-6);
}

vec4 getWave(float t) {
	float w1 = sin(t) * 0.5 + 0.5;
	float looptime = fract(t / 6.283 + 3.14159 * 5.0);

	float n1 = 1.0 - texture2D(tNoise2, vUv * vec2(1.5, 2.5) + vec2(w1, -w1 * 0.1)).r;
	float n2 = texture2D(tNoise, vUv * vec2(2.0, 4.0) + vec2(w1, -t * 0.24)).r;
	float n3 = texture2D(tNoise, vUv * vec2(2.0, 2.0) + vec2(w1 * 0.1, -t * 0.065)).r;

	float og1 = vUv.x + w1 + (n1 * 0.2 - 0.1);
	float base1 = fract(og1) * (1.0 - step(1.0, og1));

	float rearfade = smoothstep(0.0, 0.3, vUv.x);
	float foamfront1 = smoothstep(0.9, 1.0, base1) * rearfade;
	float foamwide1 = base1 * n2 * smoothstep(0.0, 0.5, base1) * rearfade;

	float value = (foamfront1 + foamwide1) * smoothstep(1.0, 0.3, looptime);
	value = step(0.45, value);

	vec3 waveBody = mix(uColor1, uColor2, step(0.7, n3));
	return vec4(mix(waveBody, vec3(0.97, 0.96, 0.92), value), base1);
}

float getWetSand(float t) {
	float w1 = sin(t) * 0.5 + 0.5;
	float looptime = fract(t / 6.283 + 3.14159 * 5.0 + 0.018);
	float n1 = 1.0 - texture2D(tNoise2, vUv * vec2(1.5, 2.5) + vec2(w1, -w1 * 0.1)).r;
	float og1 = vUv.x + w1 + (n1 * 0.2 - 0.1);
	float base1 = fract(og1) * (1.0 - step(0.99, og1)) * (1.0 - looptime);
	return base1;
}

void main() {
	float t = uTime * 0.66;

	vec4 wave = max(getWave(t), getWave(t + 3.14159));
	float wetsand = max(getWetSand(t - 0.3), getWetSand(t + 3.14159 - 0.3));

	float wetsandmask = max(0.0, step(0.01, wetsand) - step(0.01, wave.a));
	if (wave.a + wetsandmask < 0.01) discard;

	vec3 color = mix(wave.rgb, uColor3, wetsandmask);

	// Same scene-height blending as the reference water pass: the surf gets
	// lighter in the shallows and darker against the deeper water.
	if (uUseSceneDepth > 0.5) {
		vec2 screenUv = gl_FragCoord.xy / uResolution;
		float sceneDepth = texture2D(tSceneDepth, screenUv).r;
		float beachSurfaceDepth = 0.5 * vHighPrecisionZW.x / vHighPrecisionZW.y + 0.5;

		vec3 sceneViewPos = reconstructViewPos(sceneDepth, screenUv);
		vec3 sceneWorldPos = (uCameraWorldMat * vec4(sceneViewPos, 1.0)).xyz;
		vec3 beachViewPos = reconstructViewPos(beachSurfaceDepth, screenUv);
		vec3 beachWorldPos = (uCameraWorldMat * vec4(beachViewPos, 1.0)).xyz;

		float invScale = 1.0 / max(uPlanetScale, 0.05);
		float viewDistDiff = (length(sceneViewPos) - length(beachViewPos)) * invScale;
		float worldHeightDiff = (length(beachWorldPos) - length(sceneWorldPos)) * invScale;

		// The surf strip is pushed slightly into the terrain and spans the coastal
		// shelf. Where the scene behind it is open sky/deep space, the wave would
		// otherwise paint cream blotches over the whole sea; keep only pixels with
		// nearby scene geometry. The small negative bias preserves the wet sand
		// that intentionally sits just under the beach.
		if (worldHeightDiff < -0.15) discard;

		float depthGradient = fit(viewDistDiff, 0.0, 2.5, 0.0, 1.0);

		float gradientScene = 1.0 - max(fit(worldHeightDiff, 0.0, 0.2, 0.0, 1.0), depthGradient);
		float gradientSceneSmall = 1.0 - max(fit(worldHeightDiff, 0.0, 0.06, 0.0, 1.0), depthGradient);
		color = mix(color, mix(color + color, color * color, wetsandmask), gradientScene * 0.5);
		color = mix(color, mix(color + color, color * color, wetsandmask), pow(gradientSceneSmall, 5.0));
		color = clamp(color, vec3(0.0), vec3(1.0));

		// Characters standing on the wet sand leave a darker contact shadow.
		if (uUseSceneColor > 0.5) {
			float character = step(0.5, texture2D(tScene, screenUv).r);
			color = mix(color, color * (character * 0.3 + 0.7), smoothstep(0.3, 0.65, vUv.x));
		}
	}

	applyMessengerFog(color, vViewDist);

	// Negative alpha opts surf/wet-sand out of interior face-id ink strokes.
	gl_FragColor = vec4(color, -1.0);
}
`;

export function createBeachFoamMaterial(waterNoise: Texture, blurNoise: Texture): ShaderMaterial {
	for (const tex of [waterNoise, blurNoise]) {
		tex.wrapS = RepeatWrapping;
		tex.wrapT = RepeatWrapping;
	}

	return new ShaderMaterial({
		name: 'BeachFoamVfx',
		side: DoubleSide,
		// The foam strip is pushed under the terrain on purpose. It is composited
		// after the opaque scene, like the reference water pass, instead of being
		// occluded by the ground.
		depthTest: false,
		depthWrite: false,
		uniforms: {
			...sharedEnvUniforms,
			uColor1: { value: new Color('#376b6f') },
			uColor2: { value: new Color('#467d7f') },
			uColor3: { value: new Color('#bcb1a4') },
			tNoise: { value: waterNoise },
			tNoise2: { value: blurNoise },
			tScene: { value: null },
			tSceneDepth: { value: null },
			uResolution: { value: new Vector2(1, 1) },
			uTime: { value: 0 },
			uUseSceneDepth: { value: 0 },
			uUseSceneColor: { value: 0 },
			uInverseProjMat: { value: new Matrix4() },
			uCameraWorldMat: { value: new Matrix4() },
			uPlanetScale: { value: 1 }
		},
		vertexShader: beachFoamVertexShader,
		fragmentShader: beachFoamFragmentShader
	});
}

/**
 * Wires the beach overlay to the same scene depth target the water shader uses.
 * `sceneColorTexture` is the colour attachment rendered alongside that depth;
 * it gives the shader the character-contact shadow from the reference.
 */
export function setBeachFoamDepth(
	material: ShaderMaterial,
	depthTexture: Texture | null,
	sceneColorTexture: Texture | null,
	width: number,
	height: number,
	camera?: Camera,
	planetScale?: number
): void {
	material.uniforms.tSceneDepth.value = depthTexture;
	material.uniforms.tScene.value = sceneColorTexture;
	material.uniforms.uResolution.value.set(width, height);
	material.uniforms.uUseSceneDepth.value = depthTexture ? 1 : 0;
	material.uniforms.uUseSceneColor.value = depthTexture && sceneColorTexture ? 1 : 0;
	if (planetScale !== undefined) {
		material.uniforms.uPlanetScale.value = planetScale;
	}
	if (camera) {
		camera.updateMatrixWorld();
		(material.uniforms.uInverseProjMat.value as Matrix4).copy(camera.projectionMatrixInverse);
		(material.uniforms.uCameraWorldMat.value as Matrix4).copy(camera.matrixWorld);
	}
}
