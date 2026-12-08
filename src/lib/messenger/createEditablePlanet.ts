import {
	AdditiveBlending,
	Color,
	DoubleSide,
	Group,
	LineBasicMaterial,
	LineSegments,
	Mesh,
	SRGBColorSpace,
	ShaderMaterial,
	SphereGeometry,
	TextureLoader,
	Vector3,
	type WebGLRenderer
} from 'three';
import { initKtx2Loader, loadKtx2Texture } from './loadTextures';
import { introTexturePaths } from './introAssets';
import {
	buildEditableTerrainGeometry,
	editTileLevel,
	generateEditableTerrain,
	paintTileBrush
} from '$lib/planets/editableTerrain';
import type { EditableBrushId } from '$lib/planets/editableBrushes';
import type {
	EditablePlanetBaseDefinition,
	PlanetDefinition
} from '$lib/planets/types';
import {
	buildPlanetCollisionIndex,
	type PlanetCollisionIndex
} from './planetCollision';
import type { PresentPlanetBase } from './createPresentPlanet';

const textureLoader = new TextureLoader();

/**
 * Editable low-poly planet base.
 *
 * The terrain is generated from an icosphere (one triangle per editable tile),
 * with heights stored as integer levels in PlanetDefinition. Editing a tile
 * rebuilds the small prism and the radial collision index; decorations are
 * re-snapped by the editor after the change.
 */
export async function createEditablePlanetBase(
	renderer: WebGLRenderer,
	planet: PlanetDefinition
): Promise<PresentPlanetBase> {
	const definition = planet.base;
	if (definition.kind !== 'editable') {
		throw new Error('createEditablePlanetBase requires an editable planet base');
	}
	const editableBase = definition as EditablePlanetBaseDefinition;

	initKtx2Loader(renderer);
	const [atlas, cloudNoise512] = await Promise.all([
		textureLoader.loadAsync(introTexturePaths.atlas),
		loadKtx2Texture(introTexturePaths.cloudNoise512)
	]);
	atlas.colorSpace = SRGBColorSpace;
	atlas.needsUpdate = true;

	const radius = Math.max(1, planet.size * 0.5);
	let data = generateEditableTerrain(
		definition.seed,
		definition.subdivisions,
		definition.levels,
		definition.brushes
	);

	const group = new Group();
	group.name = 'EditablePlanet';
	group.scale.setScalar(radius);

	// A small cel-shading material instead of MeshStandardMaterial: the cliff
	// sides should be lit by an ambient floor, not fall to near-black. It also
	// keeps every polygon top flat without depending on per-triangle normals.
	const terrainMaterial = new ShaderMaterial({
		name: 'EditableTerrainMaterial',
		side: DoubleSide,
		uniforms: {
			uLightPosition: { value: new Vector3(10, 16, 6) }
		},
		vertexShader: /* glsl */ `
			attribute vec3 color;
			varying vec3 vColor;
			varying vec3 vNormal;
			varying vec3 vWorldPosition;
			void main() {
				vColor = color;
				vNormal = normalize(mat3(modelMatrix) * normal);
				vec4 world = modelMatrix * vec4(position, 1.0);
				vWorldPosition = world.xyz;
				gl_Position = projectionMatrix * viewMatrix * world;
			}
		`,
		fragmentShader: /* glsl */ `
			precision highp float;
			uniform vec3 uLightPosition;
			varying vec3 vColor;
			varying vec3 vNormal;
			varying vec3 vWorldPosition;
			void main() {
				vec3 n = normalize(vNormal);
				vec3 l = normalize(uLightPosition - vWorldPosition);
				float diffuse = max(dot(n, l), 0.0);
				float shade = 0.62 + 0.38 * diffuse;
				gl_FragColor = vec4(vColor * shade, 1.0);
			}
		`
	});

	const waterMaterial = new ShaderMaterial({
		name: 'EditableWaterMaterial',
		transparent: true,
		side: DoubleSide,
		// Water writes depth so the far hemisphere's water/foam cannot ghost
		// through the near ocean. The foam is slightly closer, so it still passes.
		depthTest: true,
		depthWrite: true,
		uniforms: {
			uTime: { value: 0 },
			uDeep: { value: new Color('#2f6f7e') },
			uShallow: { value: new Color('#6cb7be') }
		},
		vertexShader: /* glsl */ `
			varying vec3 vNormal;
			varying vec3 vViewDirection;
			varying vec3 vWorldPosition;
			void main() {
				vec4 world = modelMatrix * vec4(position, 1.0);
				vWorldPosition = world.xyz;
				vNormal = normalize(mat3(modelMatrix) * normal);
				vec4 mvPosition = viewMatrix * world;
				vViewDirection = normalize(-mvPosition.xyz);
				gl_Position = projectionMatrix * mvPosition;
			}
		`,
		fragmentShader: /* glsl */ `
			precision highp float;
			uniform float uTime;
			uniform vec3 uDeep;
			uniform vec3 uShallow;
			varying vec3 vNormal;
			varying vec3 vViewDirection;
			varying vec3 vWorldPosition;
			void main() {
				float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDirection))), 2.5);
				float ripple = sin(vWorldPosition.x * 12.0 + vWorldPosition.z * 9.0 + uTime * 0.8) * 0.5 + 0.5;
				vec3 color = mix(uDeep, uShallow, 0.32 + fresnel * 0.36 + ripple * 0.12);
				gl_FragColor = vec4(color, 0.86);
			}
		`
	});

	const foamMaterial = new ShaderMaterial({
		name: 'EditableCoastFoamMaterial',
		transparent: true,
		side: DoubleSide,
		depthTest: true,
		depthWrite: false,
		uniforms: {
			uTime: { value: 0 },
			uColor: { value: new Color('#eef8f3') }
		},
		vertexShader: /* glsl */ `
			varying vec3 vWorldPosition;
			void main() {
				vec4 world = modelMatrix * vec4(position, 1.0);
				vWorldPosition = world.xyz;
				gl_Position = projectionMatrix * viewMatrix * world;
			}
		`,
		fragmentShader: /* glsl */ `
			precision highp float;
			uniform float uTime;
			uniform vec3 uColor;
			varying vec3 vWorldPosition;
			void main() {
				float pulse = 0.5 + 0.5 * sin(uTime * 1.2 + vWorldPosition.x * 7.0 + vWorldPosition.z * 5.0);
				gl_FragColor = vec4(uColor, 0.32 + pulse * 0.38);
			}
		`
	});

	let built = buildEditableTerrainGeometry(data);
	let tileByTopFace = built.tileByTopFace;
	const terrain = new Mesh(built.geometry, terrainMaterial);
	terrain.name = 'GameplayTerrain';
	terrain.castShadow = true;
	terrain.receiveShadow = true;
	terrain.frustumCulled = false;

	const edgeMaterial = new LineBasicMaterial({
		name: 'EditablePolygonEdgeMaterial',
		color: '#3f4b37',
		transparent: true,
		opacity: 0.28,
		depthWrite: false
	});
	const tileEdges = new LineSegments(built.edgeGeometry, edgeMaterial);
	tileEdges.name = 'EditablePolygonEdges';
	tileEdges.userData.excludeFromInfo = true;
	tileEdges.frustumCulled = false;

	const water = new Mesh(built.waterGeometry, waterMaterial);
	water.name = 'EditableWater';
	water.receiveShadow = false;
	water.frustumCulled = false;
	water.renderOrder = 1;

	const coastFoam = new Mesh(built.coastFoamGeometry, foamMaterial);
	coastFoam.name = 'EditableCoastFoam';
	coastFoam.frustumCulled = false;
	coastFoam.renderOrder = 2;
	coastFoam.userData.excludeFromInfo = true;

	const atmosphereMaterial = new ShaderMaterial({
		name: 'EditableAtmosphere',
		transparent: true,
		depthWrite: false,
		blending: AdditiveBlending,
		side: DoubleSide,
		uniforms: {
			uColor: { value: new Color('#78c9dc') }
		},
		vertexShader: /* glsl */ `
			varying vec3 vNormal;
			varying vec3 vViewDirection;
			void main() {
				vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
				vNormal = normalize(normalMatrix * normal);
				vViewDirection = normalize(-mvPosition.xyz);
				gl_Position = projectionMatrix * mvPosition;
			}
		`,
		fragmentShader: /* glsl */ `
			precision highp float;
			uniform vec3 uColor;
			varying vec3 vNormal;
			varying vec3 vViewDirection;
			void main() {
				float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDirection))), 2.5);
				gl_FragColor = vec4(uColor, rim * 0.3);
			}
		`
	});
	// Encloses the tallest editable terrain (max level 12 * 0.025 = 0.3).
	const atmosphereGeometry = new SphereGeometry(1.34, 48, 24);
	const atmosphere = new Mesh(atmosphereGeometry, atmosphereMaterial);
	atmosphere.name = 'EditableAtmosphere';
	atmosphere.renderOrder = 4;
	atmosphere.frustumCulled = false;
	atmosphere.userData.excludeFromInfo = true;
	group.add(atmosphere);

	group.add(terrain, tileEdges, water, coastFoam);
	group.updateMatrixWorld(true);

	const center = new Vector3(0, 0, 0);
	let collision: PlanetCollisionIndex = buildPlanetCollisionIndex(terrain, center);

	const base: PresentPlanetBase = {
		group,
		atlas,
		cloudNoise512,
		planetScale: 1,
		center,
		collision,
		hitMeshes: [],
		propMaterials: [waterMaterial, foamMaterial],
		dispose() {
			collision.dispose();
			terrain.geometry.dispose();
			built.edgeGeometry.dispose();
			built.coastFoamGeometry.dispose();
			edgeMaterial.dispose();
			water.geometry.dispose();
			terrainMaterial.dispose();
			waterMaterial.dispose();
			foamMaterial.dispose();
			atmosphereGeometry.dispose();
			atmosphereMaterial.dispose();
			group.clear();
			atlas.dispose();
			cloudNoise512.dispose();
		}
	};

	function rebuild(): void {
		const next = buildEditableTerrainGeometry(data);
		terrain.geometry.dispose();
		terrain.geometry = next.geometry;
		tileByTopFace = next.tileByTopFace;
		next.waterGeometry.dispose();
		// Replace the polygon outline and coast-foam geometry too.
		if (tileEdges.geometry !== built.edgeGeometry) {
			tileEdges.geometry.dispose();
		}
		built.edgeGeometry.dispose();
		if (coastFoam.geometry !== built.coastFoamGeometry) {
			coastFoam.geometry.dispose();
		}
		built.coastFoamGeometry.dispose();
		built = next;
		tileEdges.geometry = next.edgeGeometry;
		coastFoam.geometry = next.coastFoamGeometry;

		// Keep the saved definition in sync with the generated tile state.
		const levels = editableBase.levels;
		levels.length = 0;
		levels.push(...data.levels);
		const brushes = editableBase.brushes;
		brushes.length = 0;
		brushes.push(...data.brushes);

		group.updateMatrixWorld(true);
		collision.dispose();
		collision = buildPlanetCollisionIndex(terrain, center);
		base.collision = collision;
	}

	base.terrainEditor = {
		editFace(faceIndex: number, delta: number): boolean {
			const tileIndex = tileByTopFace[faceIndex];
			if (tileIndex === undefined) return false;
			if (!editTileLevel(data, tileIndex, delta)) return false;
			rebuild();
			return true;
		},
		paintFace(faceIndex: number, brush: EditableBrushId): boolean {
			const tileIndex = tileByTopFace[faceIndex];
			if (tileIndex === undefined) return false;
			if (!paintTileBrush(data, tileIndex, brush)) return false;
			rebuild();
			return true;
		},
		tileIndexAtFace(faceIndex: number): number | null {
			return tileByTopFace[faceIndex] ?? null;
		},
		regenerate(seed?: number): void {
			const nextSeed = Number.isFinite(seed) ? Math.floor(seed as number) : editableBase.seed;
			editableBase.seed = nextSeed;
			editableBase.levels.length = 0;
			editableBase.brushes.length = 0;
			data = generateEditableTerrain(
				nextSeed,
				editableBase.subdivisions,
				editableBase.levels,
				editableBase.brushes
			);
			rebuild();
		}
	};

	return base;
}
