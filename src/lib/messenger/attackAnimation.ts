import {
	AnimationClip,
	Quaternion,
	QuaternionKeyframeTrack,
	Vector3,
	type Skeleton,
	type SkinnedMesh
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Loads a Blender-authored attack clip and retargets its tracks onto the
 * runtime skeleton.
 *
 * Blender's glTF exporter keeps the bone names from the reference export
 * (`bone_0`…`bone_21`), but we map by index as well so a renamed armature still
 * works as long as the bone order is preserved.
 */
export async function loadAttackClip(
	path: string,
	skeleton: Skeleton
): Promise<AnimationClip | null> {
	const loader = new GLTFLoader();
	const gltf = await loader.loadAsync(path);
	const source =
		gltf.animations.find((clip) => /attack/i.test(clip.name)) ?? gltf.animations[0] ?? null;
	if (!source) return null;

	const skinned: SkinnedMesh[] = [];
	gltf.scene.traverse((object) => {
		const candidate = object as SkinnedMesh;
		if (candidate.isSkinnedMesh) skinned.push(candidate);
	});

	const sourceBones = skinned[0]?.skeleton.bones ?? [];
	const targets = skeleton.bones;
	const map = new Map<string, string>();
	sourceBones.forEach((bone, index) => {
		// Name first: Blender reorders the skin joint list by hierarchy, so the
		// index is only a fallback for renamed armatures.
		const target =
			targets.find((item) => item.name === bone.name) ?? targets[index];
		if (target) map.set(bone.name, target.name);
	});

	const tracks = source.tracks.map((track) => {
		const dot = track.name.lastIndexOf('.');
		const nodeName = dot >= 0 ? track.name.slice(0, dot) : track.name;
		const property = dot >= 0 ? track.name.slice(dot) : '';
		const mapped = map.get(nodeName) ?? nodeName;
		const copy = track.clone();
		copy.name = `${mapped}${property}`;
		return copy;
	});

	return new AnimationClip('attack', source.duration, tracks);
}

const PROCEDURAL_TIMES = [0, 0.12, 0.26, 0.4, 0.5];

/**
 * Fallback attack so the input works before a Blender clip is exported.
 * The avatar and office-worker share a 22-bone humanoid layout:
 *   3 chest, 6/7/8 right shoulder/upper-arm/forearm.
 */
export function createProceduralAttackClip(skeleton: Skeleton): AnimationClip {
	const bones = skeleton.bones;
	if (bones.length < 9) return new AnimationClip('attack', 0, []);

	const curves = [
		{ index: 6, axis: new Vector3(0, 0, 1), angles: [0, -0.35, 0.9, 0.35, 0] },
		{ index: 7, axis: new Vector3(1, 0, 0), angles: [0, -0.7, 0.85, 0.2, 0] },
		{ index: 8, axis: new Vector3(1, 0, 0), angles: [0, -1.1, 0.2, 0.9, 0] },
		{ index: 3, axis: new Vector3(0, 1, 0), angles: [0, -0.15, 0.25, 0.1, 0] }
	];

	const tracks: QuaternionKeyframeTrack[] = [];
	for (const { index, axis, angles } of curves) {
		const bone = bones[index];
		if (!bone) continue;
		const rest = bone.quaternion.clone();
		const values: number[] = [];
		for (const angle of angles) {
			const offset = new Quaternion().setFromAxisAngle(axis, angle);
			const pose = rest.clone().multiply(offset).normalize();
			values.push(pose.x, pose.y, pose.z, pose.w);
		}
		tracks.push(
			new QuaternionKeyframeTrack(`${bone.name}.quaternion`, PROCEDURAL_TIMES, values)
		);
	}

	return new AnimationClip('attack', PROCEDURAL_TIMES[PROCEDURAL_TIMES.length - 1], tracks);
}
