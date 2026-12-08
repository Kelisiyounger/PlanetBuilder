import { Color, DoubleSide, RepeatWrapping, ShaderMaterial, type Texture, Vector3 } from 'three';
import { sharedEnvUniforms } from './environment';
import { treeLeavesFragmentShader, treeLeavesVertexShader } from './shaders/treeLeaves.glsl';

/**
 * Reference tree canopy. Returns the colour-pass material; the outline info-pass
 * and shadow-pass twins are attached on `material.userData` and share uniforms.
 */
export function createTreeLeavesMaterial(
	leavesTexture: Texture,
	detailTexture: Texture,
	lightPosition = new Vector3(10, 16, 6)
): ShaderMaterial {
	for (const texture of [leavesTexture, detailTexture]) {
		texture.wrapS = RepeatWrapping;
		texture.wrapT = RepeatWrapping;
	}

	const uniforms = {
		...sharedEnvUniforms,
		tTrees: { value: leavesTexture },
		tTreeDetail: { value: detailTexture },
		uColor1: { value: new Color('#5b9f7b') },
		uColor2: { value: new Color('#649c75') },
		uColor3: { value: new Color('#4e8c6d') },
		uTime: { value: 0 },
		uScale: { value: 0.28 },
		uLeavesShake: { value: 0.25 },
		uShakeSpeed: { value: 0.75 },
		uLightPosition: { value: lightPosition.clone() }
	};

	const material = new ShaderMaterial({
		name: 'TreeLeaves',
		side: DoubleSide,
		uniforms,
		vertexShader: treeLeavesVertexShader,
		fragmentShader: treeLeavesFragmentShader
	});

	const infoMaterial = new ShaderMaterial({
		name: 'TreeLeavesInfo',
		side: DoubleSide,
		defines: { INFO_PASS: '' },
		uniforms,
		vertexShader: treeLeavesVertexShader,
		fragmentShader: treeLeavesFragmentShader
	});

	const shadowMaterial = new ShaderMaterial({
		name: 'TreeLeavesShadow',
		side: DoubleSide,
		defines: { SHADOW_PASS: '' },
		uniforms,
		vertexShader: treeLeavesVertexShader,
		fragmentShader: treeLeavesFragmentShader
	});

	material.userData.infoMaterial = infoMaterial;
	material.userData.shadowMaterial = shadowMaterial;

	return material;
}

export function updateTreeLeavesMaterial(material: ShaderMaterial, elapsed: number): void {
	material.uniforms.uTime.value = elapsed;
}

export function setTreeLeavesLight(material: ShaderMaterial, lightPosition: Vector3): void {
	material.uniforms.uLightPosition.value.copy(lightPosition);
}
