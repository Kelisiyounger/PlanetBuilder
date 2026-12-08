import { Box3, Color, Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import {
	SceneHost,
	disposeObjectTree,
	type CameraPreset,
	type SceneContext
} from '$lib/app/SceneHost';
import { createIntroSceneGroup } from '$lib/messenger/createIntroScene';
import { ensureNormals, ensureTerrainAttributes } from '$lib/messenger/geometryAttributes';
import { introGeometryPaths } from '$lib/messenger/introAssets';
import {
	setMessengerLight,
	updateMessengerMaterials,
	type MessengerMaterialSet
} from '$lib/messenger/materials';
import { loadBatchedDracoGeometriesWithRig } from '$lib/messenger/skinGeometry';
import { SKY_BASE_COLOR } from '$lib/messenger/sky';

const AUTO_ROTATE_RAD_PER_SEC = 0.072;

const titleVertexShader = /* glsl */ `
attribute float surfaceId;

varying vec3 vNormal;
varying vec3 vWorldPos;
flat varying float vSurfaceId;

void main() {
	vSurfaceId = surfaceId;
	vNormal = normalize(mat3(modelMatrix) * normal);
	vec4 wp = modelMatrix * vec4(position, 1.0);
	vWorldPos = wp.xyz;
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const titleFragmentShader = /* glsl */ `
precision highp float;

uniform vec3 uColor;
uniform vec3 uShadowColor;
uniform vec3 uLightPosition;

varying vec3 vNormal;
varying vec3 vWorldPos;
flat varying float vSurfaceId;

void main() {
	vec3 n = normalize(vNormal);
	vec3 l = normalize(uLightPosition - vWorldPos);
	float shade = smoothstep(0.2, 0.35, max(dot(n, l), 0.0));
	vec3 col = mix(uShadowColor, uColor, shade);
	gl_FragColor = vec4(col, vSurfaceId * 0.001);
}
`;

export type IntroSceneInitOptions = {
	/** Renders the reference 3D extruded `MES / SEN / GER` title billboard. */
	showTitle?: boolean;
};

export class IntroScene extends SceneHost {
	readonly id = 'intro';
	readonly background = new Color(SKY_BASE_COLOR);
	override readonly shadowHalfExtent = 10;
	readonly cameraPreset: CameraPreset = {
		position: [0, 6, 20],
		target: [0, 0, 0],
		minDist: 8,
		maxDist: 40,
		orbitEnabled: true,
		autoRotate: true
	};

	private readonly showTitle: boolean;
	private planetGroup: Group | null = null;
	private titleGroup: Group | null = null;
	private materials: MessengerMaterialSet | null = null;
	private readonly camForward = new Vector3();

	constructor(options: IntroSceneInitOptions = {}) {
		super();
		this.showTitle = options.showTitle ?? false;
	}

	async upload(ctx: SceneContext): Promise<void> {
		const [bundle, titleBatches] = await Promise.all([
			createIntroSceneGroup(ctx.renderer),
			this.showTitle
				? loadBatchedDracoGeometriesWithRig(introGeometryPaths.titleVertical).catch(() => null)
				: Promise.resolve(null)
		]);
		if (this.disposed) {
			disposeObjectTree(bundle.group);
			if (titleBatches) {
				for (const geo of titleBatches) geo.dispose();
			}
			return;
		}

		setMessengerLight(bundle.materials, ctx.sun.position);
		this.planetGroup = bundle.group;
		this.materials = bundle.materials;
		this.root.add(bundle.group);

		if (titleBatches && titleBatches.length > 0) {
			const titleRoot = new Group();
			titleRoot.name = 'MessengerTitle3D';
			titleRoot.scale.setScalar(0.24);

			const titleMat = new ShaderMaterial({
				name: 'MessengerTitleCream',
				uniforms: {
					uColor: { value: new Color('#f4f3ea') },
					uShadowColor: { value: new Color('#aebcb8') },
					uLightPosition: { value: ctx.sun.position.clone() }
				},
				vertexShader: titleVertexShader,
				fragmentShader: titleFragmentShader
			});

			const box = new Box3();
			const center = new Vector3();

			titleBatches.forEach((geo, index) => {
				ensureTerrainAttributes(geo);
				ensureNormals(geo);
				geo.computeBoundingBox();
				if (geo.boundingBox) {
					box.copy(geo.boundingBox).getCenter(center);
				} else {
					center.set(0, 0, 0);
				}

				const letter = new Mesh(geo, titleMat);
				if (Math.abs(center.x) < 1.5 && Math.abs(center.y) < 1.5) {
					letter.position.set(((index % 3) - 1) * 5.35, (Math.floor(index / 3) - 1) * -6.9, 0);
				}
				letter.userData.noShadow = true;
				titleRoot.add(letter);
			});

			this.titleGroup = titleRoot;
			this.root.add(titleRoot);
		}
	}

	update(_step: number, rawDelta: number, elapsed: number, ctx: SceneContext): void {
		if (this.planetGroup) {
			this.planetGroup.rotation.y += AUTO_ROTATE_RAD_PER_SEC * rawDelta;
		}
		if (this.materials) {
			updateMessengerMaterials(this.materials, elapsed);
		}
		if (this.titleGroup) {
			this.camForward.set(0, 0, 0).sub(ctx.camera.position).normalize();
			this.titleGroup.position
				.copy(ctx.camera.position)
				.addScaledVector(this.camForward, 11.2);
			this.titleGroup.position.y += 0.35;
			this.titleGroup.quaternion.copy(ctx.camera.quaternion);
		}
	}
}
