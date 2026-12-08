import {
	AnimationMixer,
	Box3,
	CircleGeometry,
	Color,
	Group,
	Mesh,
	MeshStandardMaterial,
	NearestFilter,
	SRGBColorSpace,
	TextureLoader,
	Vector3,
	type BufferGeometry,
	type ShaderMaterial,
	type SkinnedMesh,
	type WebGLRenderer
} from 'three';
import { ensureNormals } from './geometryAttributes';
import { loadDracoGeometry } from './loadGeometry';
import { loadDracoGeometryWithRig } from './skinGeometry';
import { introTexturePaths, npcGalleryEntries } from './introAssets';
import { initKtx2Loader } from './loadTextures';
import { createCharacterMaterial, createMessengerMaterials } from './materials';
import { createSkin, createSkinAnimation } from './skinMesh';

export type NpcGalleryBundle = {
	group: Group;
	npcMaterial: ShaderMaterial;
	npcMeshes: Array<Mesh | SkinnedMesh>;
	mixers: AnimationMixer[];
};

const galleryRadius = 5.5;
const npcTargetHeight = 1.35;

function placeNpcMesh(
	mesh: Mesh | SkinnedMesh,
	geometry: BufferGeometry,
	index: number,
	total: number
) {
	geometry.computeBoundingBox();
	const bounds = geometry.boundingBox ?? new Box3();
	const size = bounds.getSize(new Vector3());
	const scale = npcTargetHeight / Math.max(size.y, 0.001);
	mesh.scale.setScalar(scale);

	const angle = (index / total) * Math.PI * 2;
	mesh.position.set(
		Math.cos(angle) * galleryRadius,
		-size.y * scale * 0.5 + 0.02,
		Math.sin(angle) * galleryRadius
	);
	mesh.rotation.y = -angle + Math.PI;
}

export async function createNpcGalleryGroup(renderer: WebGLRenderer): Promise<NpcGalleryBundle> {
	initKtx2Loader(renderer);
	const textureLoader = new TextureLoader();
	const atlas = await textureLoader.loadAsync(introTexturePaths.atlas);
	atlas.colorSpace = SRGBColorSpace;
	// Reference loads the palette as "srgb-nearest": no filtering across swatches.
	atlas.magFilter = NearestFilter;
	atlas.minFilter = NearestFilter;
	atlas.generateMipmaps = false;
	const materials = createMessengerMaterials(atlas, atlas);
	// NPC faces have the same many-surface problem as the avatar; use the
	// silhouette-only variant so their faces stay clean too.
	const npcMaterial = createCharacterMaterial(materials);
	// Only the cloned character material is attached to gallery meshes; dispose
	// the unused base set shaders so they do not linger in the program cache.
	materials.atlas.dispose();
	materials.water.dispose();
	materials.clouds.dispose();

	const stage = new Group();
	stage.name = 'NpcStage';

	const platform = new Mesh(
		new CircleGeometry(galleryRadius + 1.8, 64),
		new MeshStandardMaterial({
			color: new Color('#2a3340'),
			roughness: 0.85,
			metalness: 0.05
		})
	);
	platform.rotation.x = -Math.PI / 2;
	platform.position.y = -0.01;
	platform.receiveShadow = true;
	stage.add(platform);

	const npcMeshes: Array<Mesh | SkinnedMesh> = [];
	const mixers: AnimationMixer[] = [];
	const gallery = new Group();
	gallery.name = 'NpcGallery';

	const loadedNpcs = await Promise.all(
		npcGalleryEntries.map(async (entry, index) => {
			let model: BufferGeometry | null = null;

			try {
				// The rig loader keeps skinIndex/skinWeight and the bone hierarchy that
				// the stock loader drops; without it every NPC renders in bind pose.
				const [rigModel, bones, idle] = await Promise.all([
					loadDracoGeometryWithRig(entry.model),
					loadDracoGeometryWithRig(entry.bones),
					loadDracoGeometryWithRig(entry.idle)
				]);
				model = rigModel;

				const mesh = createSkin(rigModel, bones, npcMaterial);
				mesh.name = entry.name;
				placeNpcMesh(mesh, rigModel, index, npcGalleryEntries.length);

				const clip = createSkinAnimation(`${entry.name}-idle`, idle);
				bones.dispose();
				idle.dispose();

				let mixer: AnimationMixer | null = null;
				if (clip.duration > 0) {
					mixer = new AnimationMixer(mesh);
					mixer.clipAction(clip).play();
				}

				return { mesh, mixer };
			} catch (error) {
				console.warn(`NPC "${entry.name}" skin rig unavailable, using static mesh.`, error);
				model ??= await loadDracoGeometry(entry.model);
				const mesh = new Mesh(model, npcMaterial);
				mesh.name = entry.name;
				ensureNormals(model);
				placeNpcMesh(mesh, model, index, npcGalleryEntries.length);
				return { mesh, mixer: null };
			}
		})
	);

	for (const { mesh, mixer } of loadedNpcs) {
		npcMeshes.push(mesh);
		gallery.add(mesh);
		if (mixer) mixers.push(mixer);
	}

	stage.add(gallery);

	return { group: stage, npcMaterial, npcMeshes, mixers };
}
