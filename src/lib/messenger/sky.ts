import {
	BackSide,
	Color,
	Mesh,
	RepeatWrapping,
	ShaderMaterial,
	SphereGeometry,
	SRGBColorSpace,
	Vector2,
	type Texture
} from 'three';

/** Flat teal used by the reference intro sky and as the present-sky base. */
export const SKY_BASE_COLOR = '#75bdc3';

const skyVertexShader = /* glsl */ `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Port of the reference `sky` class fragment shader (App3D-DwM1eiaC.js ~L9690):
// two multiplied noise taps thresholded at 0.27 give hard-edged cloud ribbons;
// alpha carries a face id (0.01 sky / 1.0 cloud) so the outline pass inks the
// cloud contours.
const skyFragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D tCloudNoise;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform vec2 uResolution;
uniform float uTime;

varying vec2 vUv;

void main() {
	vec2 screenUv = gl_FragCoord.xy / uResolution;
	float t = uTime * 0.0005;

	vec2 uv = vUv;
	float noise = texture2D(tCloudNoise, uv * vec2(1.0, 2.0) + vec2(t)).r;
	noise *= texture2D(tCloudNoise, uv * vec2(1.0, 2.0)).r;

	// hide weirdness at poles
	noise *= smoothstep(0.1, 0.2, 1.0 - abs(vUv.y - 0.5) * 2.0);

	float blend = step(0.27, noise);
	float id = mix(0.01, 1.0, blend);
	vec3 cloudColor = mix(uColor3, uColor2, screenUv.y);
	vec3 color = mix(uColor1, cloudColor, blend);

	gl_FragColor = vec4(color, id);
}
`;

// Sky clouds omit heavy black outlines in the reference (only subtle tonal edge).
const skyInfoFragmentShader = /* glsl */ `
precision highp float;

void main() {
	gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
}
`;

export type CloudSky = {
	mesh: Mesh;
	dispose(): void;
};

/**
 * The reference present-world sky: a back-faced sphere painted with flat mint
 * cloud ribbons over teal. `noise` must be `clouds_noise_512.ktx2`.
 */
export function createCloudSky(noise: Texture, radius = 140, disposeNoise = true): CloudSky {
	noise.wrapS = RepeatWrapping;
	noise.wrapT = RepeatWrapping;
	noise.colorSpace = SRGBColorSpace;

	const material = new ShaderMaterial({
		name: 'MessengerSky',
		side: BackSide,
		depthWrite: false,
		uniforms: {
			uColor1: { value: new Color(SKY_BASE_COLOR) },
			uColor2: { value: new Color('#9fe2e0') },
			uColor3: { value: new Color('#b9ebea') },
			tCloudNoise: { value: noise },
			uResolution: { value: new Vector2(1, 1) },
			uTime: { value: 0 }
		},
		vertexShader: skyVertexShader,
		fragmentShader: skyFragmentShader
	});

	const infoMaterial = new ShaderMaterial({
		name: 'MessengerSkyInfo',
		side: BackSide,
		depthWrite: false,
		vertexShader: skyVertexShader,
		fragmentShader: skyInfoFragmentShader
	});

	const geometry = new SphereGeometry(radius, 32, 32);
	const mesh = new Mesh(geometry, material);
	mesh.name = 'Sky';
	mesh.rotation.x = 1;
	mesh.frustumCulled = false;
	mesh.renderOrder = -10;
	mesh.userData.noShadow = true;
	mesh.userData.infoMaterial = infoMaterial;

	const size = new Vector2();
	mesh.onBeforeRender = (renderer) => {
		renderer.getDrawingBufferSize(size);
		material.uniforms.uResolution.value.copy(size);
		material.uniforms.uTime.value = performance.now() / 1000;
	};

	return {
		mesh,
		dispose() {
			geometry.dispose();
			material.dispose();
			infoMaterial.dispose();
			if (disposeNoise) noise.dispose();
		}
	};
}
