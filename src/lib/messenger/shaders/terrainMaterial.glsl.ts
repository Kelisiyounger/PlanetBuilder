import { MESSENGER_ENV_PARS_GLSL } from '../environment';

export const terrainVertexShader = /* glsl */ `
attribute float surfaceId;
attribute float elementId;

varying vec2 vUv;
varying vec3 wNormal;
varying vec3 wPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPosition;
flat varying float vSurfaceId;
varying float vViewDist;
flat varying int vElementId;

void main() {
	vUv = uv;
	vElementId = int(elementId + 0.5);
	vSurfaceId = surfaceId;

	vec4 worldPosition = modelMatrix * vec4(position, 1.0);
	wNormal = normal;
	wPos = position.xyz;
	vWorldNormal = normalize(mat3(modelMatrix) * normal);
	vWorldPosition = worldPosition.xyz;

	vec4 mvPos = viewMatrix * worldPosition;
	vViewDist = -mvPos.z;
	gl_Position = projectionMatrix * mvPos;
}
`;

export const terrainFragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D tColors;
uniform sampler2D tNoiseTerrain;
uniform sampler2D tNoise;
uniform vec3 uLightPosition;

${MESSENGER_ENV_PARS_GLSL}

varying vec2 vUv;
varying vec3 wNormal;
varying vec3 wPos;
varying vec3 vWorldNormal;
varying vec3 vWorldPosition;
flat varying float vSurfaceId;
varying float vViewDist;
flat varying int vElementId;

vec3 rgb2hsv(vec3 c) {
	vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
	vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
	vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
	float d = q.x - min(q.w, q.y);
	float e = 1.0e-10;
	return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
	vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
	vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
	return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec4 triplanar(sampler2D tex, vec3 normal, vec3 pos, float scale) {
	vec3 blend = abs(normal);
	blend = normalize(max(blend, 0.00001));
	float b = blend.x + blend.y + blend.z;
	blend /= vec3(b);
	vec4 x = texture2D(tex, pos.yz * scale);
	vec4 y = texture2D(tex, pos.xz * scale);
	vec4 z = texture2D(tex, pos.xy * scale);
	return x * blend.x + y * blend.y + z * blend.z;
}

vec3 applyTerrainColor(vec3 norm, vec3 pos, vec3 color) {
	vec4 triplanarGrass = triplanar(tNoiseTerrain, norm, pos, 0.035);
	vec3 hsv = rgb2hsv(color);
	hsv.z -= step(0.7, triplanarGrass.r) * 0.03;
	hsv.z += step(triplanarGrass.g, 0.8) * 0.05;
	return hsv2rgb(hsv);
}

void main() {
	float surfaceId = vSurfaceId;
	vec3 worldNormal = normalize(vWorldNormal);
	vec3 localNorm = normalize(wNormal);
	vec4 triplanarNoise = triplanar(tNoise, localNorm, wPos * 0.4, 1.0);
	float height = length(wPos);
	float grassMask = 0.0;
	float wetMask = 0.0;

	if (vElementId == 1) {
		grassMask = step(
			0.15,
			max(0.0, -triplanarNoise.r * 1.5 + dot(localNorm, normalize(wPos)))
				- triplanarNoise.g * 0.35 + 0.1 - triplanarNoise.b * 0.05
		);
		wetMask = 1.0 - step(0.334, height * 0.015 + triplanarNoise.g * 0.006);

		float n1 = sin(height * 0.1 + (localNorm.x + localNorm.y + localNorm.z) * 0.5 + (wPos.x + wPos.y + wPos.z) * 2.0);
		float striations = texture2D(tNoise, vec2(n1 * 0.01, height * 0.07 - n1 * 0.02)).g;
		striations = step(0.47, striations + triplanarNoise.r * 0.2 + triplanarNoise.g * 0.05);
		surfaceId += striations * (1.0 - grassMask);
		surfaceId += grassMask * 0.1;
		surfaceId += wetMask * 0.12;
	}

	vec3 baseColor;
	if (vElementId == 1) {
		vec2 colorUV = vUv;
		if (grassMask > 0.5) colorUV = vec2(0.15, 0.95);
		if (wetMask > 0.5) colorUV = vec2(0.21, 0.54);
		baseColor = applyTerrainColor(localNorm, wPos, texture2D(tColors, colorUV).rgb);
	} else {
		baseColor = texture2D(tColors, vUv).rgb;
	}

	vec3 colorShadow = rgb2hsv(baseColor);
	colorShadow.x -= 0.02;
	colorShadow.z *= 0.5;
	colorShadow = hsv2rgb(colorShadow);

	vec3 lightDir = normalize(uLightPosition - vWorldPosition);
	float shade = max(dot(worldNormal, lightDir), 0.0);
	float castShadow = sampleMessengerShadow(vWorldPosition, worldNormal);
	float totalShadow = shade * castShadow;
	float shadowCut = smoothstep(0.2, 0.4, totalShadow);

	vec3 radialUp = normalize(vWorldPosition + vec3(0.0, 1e-5, 0.0));
	vec3 color = mix(colorShadow, baseColor, shadowCut);
	color += evalHemisphereBounce(worldNormal, radialUp) * (1.0 - shadowCut * 0.55);

	applyMessengerFog(color, vViewDist);

	// Terrain uses negative alpha so per-vertex surface ids do not scratch
	// every low-poly facet; buildings/props in terrain batches (elementId != 1)
	// keep positive surface ids so architectural creases and road curbs get inked!
	if (vElementId == 1) {
		gl_FragColor = vec4(color, -1.0 - surfaceId * 0.001);
	} else {
		gl_FragColor = vec4(color, surfaceId * 0.001);
	}
}
`;
