import { MESSENGER_ENV_PARS_GLSL } from '../environment';

export const gameplayWaterVertexShader = /* glsl */ `
varying vec2 vUv;
varying vec4 vMvPos;
varying vec3 vWorldPosition;
varying vec2 vHighPrecisionZW;

void main() {
	vUv = uv;
	vec4 worldPos = modelMatrix * vec4(position, 1.0);
	vWorldPosition = worldPos.xyz;
	vMvPos = viewMatrix * worldPos;
	gl_Position = projectionMatrix * vMvPos;
	vHighPrecisionZW = gl_Position.zw;
}
`;

/**
 * Port of the reference `water` fragment shader (App3D-DwM1eiaC.js ~L9815-L9897):
 * layered stepped sea bands (`#4c868c` / `#437a7f` / `#366a6f` / `#6facb2`) plus
 * animated crisp white cel-shaded shoreline surf (`parabola` + `step(0.42, foam)`).
 */
export const gameplayWaterFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColorWaves1;
uniform vec3 uColorWaves2;
uniform sampler2D tNoise;
uniform sampler2D tSceneDepth;
uniform vec2 uResolution;
uniform float uTime;
uniform float uUseSceneDepth;
uniform float uCameraNear;
uniform float uCameraFar;
uniform mat4 uInverseProjMat;
uniform mat4 uCameraWorldMat;
uniform float uPlanetScale;

${MESSENGER_ENV_PARS_GLSL}

varying vec2 vUv;
varying vec4 vMvPos;
varying vec3 vWorldPosition;
varying vec2 vHighPrecisionZW;

float fit(float x, float a1, float a2, float b1, float b2) {
	float v = b1 + ((x - a1) * (b2 - b1)) / (a2 - a1);
	return clamp(v, min(b1, b2), max(b1, b2));
}

float parabola(float x, float k) {
	return pow(max(4.0 * x * (1.0 - x), 0.0), k);
}

#define sinlayer(frX, frY, frZ) val += sin(dot(p, vec3(frX, frY, frZ)));
float sinenoise1(vec3 p) {
	float val = 0.0;
	sinlayer(1.5, 3.4598, 1.234);
	sinlayer(3.12, -3.234, 4.221);
	sinlayer(0.355, 2.3, -1.375);
	sinlayer(-0.156, -3.34, -0.4566);
	sinlayer(-4.1235, -0.485, -1.45);
	sinlayer(2.54, -0.879, -2.123);
	return val / 6.0;
}

vec3 reconstructViewPos(float depth01, vec2 screenUv) {
	vec4 clip = vec4(screenUv * 2.0 - 1.0, depth01 * 2.0 - 1.0, 1.0);
	vec4 view = uInverseProjMat * clip;
	return view.xyz / max(abs(view.w), 1e-6);
}

// The reference samples a bicubic-filtered info target. The local target is a
// raw depth texture, so a small four-tap average prevents the shoreline bands
// from breaking into single-texel speckle.
float sampleSceneDepth(vec2 screenUv) {
	vec2 texel = 0.5 / uResolution;
	return (
		texture2D(tSceneDepth, screenUv + vec2(-texel.x, -texel.y)).r +
		texture2D(tSceneDepth, screenUv + vec2(texel.x, -texel.y)).r +
		texture2D(tSceneDepth, screenUv + vec2(-texel.x, texel.y)).r +
		texture2D(tSceneDepth, screenUv + vec2(texel.x, texel.y)).r
	) * 0.25;
}

void main() {
	vec2 screenUv = gl_FragCoord.xy / uResolution;
	vec2 meshUV = vUv * 1.25;
	float timeOffset = sinenoise1(vec3(meshUV * 50.0, 0.0)) * 0.5 + 0.5;

	float viewDistDiff = 2.5;
	float worldHeightDiff = 1.0;

	if (uUseSceneDepth > 0.5) {
		float sceneDepth = sampleSceneDepth(screenUv);
		float waterDepth = 0.5 * vHighPrecisionZW.x / vHighPrecisionZW.y + 0.5;

		vec3 sceneViewPos = reconstructViewPos(sceneDepth, screenUv);
		vec3 sceneWorldPos = (uCameraWorldMat * vec4(sceneViewPos, 1.0)).xyz;
		vec3 waterViewPos = reconstructViewPos(waterDepth, screenUv);
		vec3 waterWorldPos = (uCameraWorldMat * vec4(waterViewPos, 1.0)).xyz;

		float invScale = 1.0 / max(uPlanetScale, 0.05);
		// Keep both differences signed. Clamping the height difference to 0 made
		// open ocean (sky behind the water shell) read as zero-depth shallows and
		// painted the foam mask over the entire sea.
		viewDistDiff = (length(sceneViewPos) - length(waterViewPos)) * invScale;
		worldHeightDiff = (length(waterWorldPos) - length(sceneWorldPos)) * invScale;
	}

	float depthGradient = fit(viewDistDiff, 0.0, 2.5, 0.0, 1.0);

	// Crisp cel-shaded shoreline foam rings.
	float foam = 0.0;
	// A negative height difference means the water shell has no scene geometry
	// behind it (open ocean / sky). fit() with reversed endpoints would clamp
	// that case to 1 and foam the whole sea, so gate it explicitly.
	float foamMargin = 0.0;
	if (worldHeightDiff > 0.0) {
		foamMargin = fit(worldHeightDiff, 0.0, 0.3, 1.0, 0.0);
	}
	if (foamMargin > 0.0) {
		float foamBands = foamMargin * 4.0 - uTime * 0.35 + timeOffset * 2.0;
		foam = parabola(fract(foamBands), 5.0);
		float foamNoise = texture2D(tNoise, meshUV * 15.0 - (uTime + floor(foamBands) * 50.342) * 0.001).r;
		foam *= foamMargin * foamNoise;
		foam = step(0.42, foam);
		float foamVisibility = fit(viewDistDiff, 0.0, 1.0, 0.0, 1.0);
		foam *= 1.0 - step(0.99, foamVisibility * foamVisibility);
	}

	float seaTime = uTime + timeOffset * 10.0;

	vec2 offsetSea1 = vec2(cos(seaTime + 3.432), sin(seaTime * 2.0 + 3.234)) * 0.01;
	float noiseSea1 = texture2D(tNoise, meshUV * 8.0 - seaTime * 0.01 + offsetSea1).r;
	vec2 offsetSea2 = vec2(sin(seaTime * 1.5 + 6.54353), cos(seaTime * 0.5 + 43.342)) * 0.0085;
	float noiseSea2 = texture2D(tNoise, meshUV * 10.0 + 34.54 + seaTime * 0.015 + offsetSea2).r;
	float noiseSea = noiseSea1 * noiseSea2;

	float wavesN = step(0.1, noiseSea * noiseSea);
	vec3 seaColor = mix(uColorWaves1, uColor2, wavesN);

	vec2 offsetSea3 = vec2(sin(seaTime * 2.0 + 12.435), cos(seaTime * 2.75 + 34.3)) * 0.011;
	float noiseSea3 = texture2D(tNoise, meshUV * 20.0 - seaTime * 0.01 + offsetSea3 - 3.525).r;
	vec2 offsetSea4 = vec2(cos(seaTime * 1.25 + 3.345), sin(seaTime * 2.5 + 97.798)) * 0.0095;
	float noiseSea4 = texture2D(tNoise, meshUV * 10.0 + 4.5434 + seaTime * 0.02 + offsetSea4 + 2.34).r;
	float wavesN2 = step(0.45, noiseSea3 * noiseSea4);
	seaColor = mix(seaColor, uColorWaves2, wavesN2);

	float colorShore = max(fit(worldHeightDiff, 0.0, 0.15, 0.0, 1.0), depthGradient);
	vec3 colorWater = mix(uColor1, seaColor, colorShore);

	float gradientScene = 1.0 - max(fit(worldHeightDiff, 0.0, 0.75, 0.0, 1.0), depthGradient);
	colorWater = mix(colorWater, uColorWaves2, gradientScene * 0.1);

	colorWater = mix(colorWater, vec3(1.0), foam);

	applyMessengerFog(colorWater, -vMvPos.z);

	// Transparent false + negative alpha keeps water opaque in colour buffer
	// while opting out of face-id interior outlines.
	gl_FragColor = vec4(colorWater, -1.0);
}
`;
