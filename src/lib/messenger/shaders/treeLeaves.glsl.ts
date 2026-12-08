import { MESSENGER_ENV_PARS_GLSL } from '../environment';

/**
 * Port of the reference `createLeavesMaterial` (App3D-DwM1eiaC.js ~L11010).
 *
 * Note: Draco `Int32Array` attributes are uploaded by Three's DRACOLoader via
 * `gl.vertexAttribPointer` (float), so `detail` and `leavescolor` MUST be
 * declared as `attribute float` in GLSL to avoid WebGL2 attribute type errors.
 */
export const treeLeavesVertexShader = /* glsl */ `
#define PI2 6.283185307179586

attribute vec3 centr;
attribute vec3 centr_tree;
attribute vec4 rand;
attribute float detail;
attribute float leavescolor;

uniform float uTime;
uniform float uScale;
uniform float uLeavesShake;
uniform float uShakeSpeed;

varying vec2 vUv;
varying vec4 vRand;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vCentrTree;
varying vec2 vHighPrecisionZW;
varying float vDetail;
varying float vColor;
varying float vViewDist;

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

float fit(float x, float a1, float a2, float b1, float b2) {
	float v = b1 + ((x - a1) * (b2 - b1)) / (a2 - a1);
	return clamp(v, min(b1, b2), max(b1, b2));
}

mat3 rotateZ(float angle) {
	float s = sin(angle);
	float c = cos(angle);
	return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
}

void main() {
	vUv = mix(uv, vec2(1.0 - uv.x, uv.y), step(0.5, rand.x));
	vRand = rand;
	vDetail = detail;
	vCentrTree = centr_tree;
	vColor = leavescolor;

	float worldScale = length(modelMatrix[0].xyz);
	float scale = mix(0.5, 1.0, vRand.w) * uScale * worldScale;
	float shake = sinenoise1(vec3(centr * 2.0) + vec3(-uTime * 0.1 * uShakeSpeed, 0.0, uTime * 0.15 * uShakeSpeed)) * PI2 * uLeavesShake * mix(0.25, 1.0, vRand.y);

	mat3 rot = mat3(1.0);

	if (detail > 0.5) {
		float aspect = projectionMatrix[1][1] / max(projectionMatrix[0][0], 1e-5);
		vec2 aspectVec = vec2(aspect, 1.0);
		vec4 quadPos = projectionMatrix * modelViewMatrix * vec4(centr, 1.0);
		vec4 bushPos = projectionMatrix * modelViewMatrix * vec4(centr_tree, 1.0);
		vec2 quad2D = quadPos.xy / max(abs(quadPos.w), 1e-5) * aspectVec;
		vec2 bush2D = bushPos.xy / max(abs(bushPos.w), 1e-5) * aspectVec;
		vec2 dir = normalize(quad2D - bush2D + vec2(1e-6));
		float angle = atan(dir.y, dir.x);
		rot = rotateZ(angle - PI2 * 0.25);
	} else {
		rot = rotateZ(fit(vRand.z, 0.0, 1.0, -PI2, PI2) + shake);
	}

	vec3 posLeaf = rot * vec3(uv * 2.0 - 1.0, 0.0) * scale;

	vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
	vec3 back = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);

	vec3 worldCentr = (modelMatrix * vec4(centr, 1.0)).xyz;
	vec3 worldPos = worldCentr + right * posLeaf.x + up * posLeaf.y + back * posLeaf.z;

	float shakeDisp = 0.025 * worldScale;
	float shakeSpeed = 1.1;
	worldPos += right * sin((centr.x + centr.y) * 2.0 + 534.35 + uTime * shakeSpeed) * shakeDisp;
	worldPos += back * sin((centr.z + centr.y) * 2.0 + 543.55 + uTime * shakeSpeed * 0.5) * shakeDisp;

	vWorldPos = worldPos;
	vNormal = normalize(mat3(modelMatrix) * normal);

	vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
	vViewDist = -mvPos.z;
	gl_Position = projectionMatrix * mvPos;

	vec4 centrPos = projectionMatrix * modelViewMatrix * vec4(centr_tree, 1.0);
	vHighPrecisionZW = centrPos.zw;
}
`;

export const treeLeavesFragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D tTrees;
uniform sampler2D tTreeDetail;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform vec3 uLightPosition;

${MESSENGER_ENV_PARS_GLSL}

varying vec2 vUv;
varying vec4 vRand;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying vec3 vCentrTree;
varying vec2 vHighPrecisionZW;
varying float vDetail;
varying float vColor;
varying float vViewDist;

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

vec2 encodeNormalSpheremap(vec3 n) {
	float f = sqrt(max(8.0 * n.z + 8.0, 1e-4));
	return n.xy / f * 2.0;
}

void main() {
	// Keep foreground canopies between the boom camera and the avatar from
	// blocking the player's view (CAM_DISTANCE is 4.0).
	#ifndef SHADOW_PASS
		if (vViewDist < 3.85) discard;
	#endif

	float surfaceId = fract((vCentrTree.x + vCentrTree.y + vCentrTree.z) * 3.424);

	if (vDetail > 0.5) {
		float shapes = 5.0;
		float shapesStep = 1.0 / shapes;
		float offset = floor(mod((vRand.z * 4.35 + vRand.w * 43.5) * shapes, shapes));
		vec2 duv = vec2(vUv.x * shapesStep + offset * shapesStep, vUv.y);
		float shape = texture2D(tTreeDetail, duv).r;
		if (shape > 0.9) discard;
		surfaceId = fract(vRand.x * 32.234);
	} else {
		float shape = texture2D(tTrees, vUv).r;
		if (shape > 0.9) discard;
	}

#if defined(SHADOW_PASS)
	gl_FragColor = vec4(1.0);
#elif defined(INFO_PASS)
	float outlineContribution = step(sinenoise1(vec3(vUv * 2.0, vRand.x + vRand.w * 34.32)), 0.35);
	float depth = 0.5 * vHighPrecisionZW.x / vHighPrecisionZW.y + 0.5;
	vec3 viewNormal = normalize((viewMatrix * vec4(normalize(vNormal), 0.0)).xyz);
	gl_FragColor = vec4(1.0 - depth, encodeNormalSpheremap(viewNormal), outlineContribution * 2.0 - 1.0);
#else
	vec3 worldNormal = normalize(vNormal);
	vec3 lightDir = normalize(uLightPosition);
	float ndl = max(dot(worldNormal, lightDir), 0.0);
	float castShadow = sampleMessengerShadow(vWorldPos, worldNormal);
	float light = min(ndl, castShadow);

	vec3 grassColor = mix(uColor1, uColor2, clamp(vColor, 0.0, 1.0));
	grassColor = mix(grassColor, uColor3, clamp(vColor - 1.0, 0.0, 1.0));

	vec3 colorhsv = rgb2hsv(grassColor);
	vec3 colorShadow = colorhsv;
	colorShadow.r -= 0.02;
	colorShadow.b *= 0.5;
	colorShadow = hsv2rgb(colorShadow);

	vec3 radialUp = normalize(vWorldPos + vec3(0.0, 1e-5, 0.0));
	vec3 color = mix(colorShadow, grassColor, smoothstep(0.05, 0.2, light));
	color += evalHemisphereBounce(worldNormal, radialUp) * 0.35;
	applyMessengerFog(color, vViewDist);

	gl_FragColor = vec4(color, surfaceId);
#endif
}
`;
