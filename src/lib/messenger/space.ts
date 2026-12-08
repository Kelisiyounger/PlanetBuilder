import {
	BufferAttribute,
	BufferGeometry,
	Color,
	Group,
	Mesh,
	MeshStandardMaterial,
	Points,
	PointsMaterial,
	SphereGeometry,
	Vector3
} from 'three';

function seeded(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

/**
 * Dark space backdrop for the editable low-poly planets. The present planet
 * keeps its teal cloud sky; this is only used by editable bases.
 */
export function createStarfieldSky(radius = 260): {
	mesh: Group;
	dispose(): void;
} {
	const group = new Group();
	group.name = 'SpaceSky';

	const random = seeded(0x9e3779b9);
	const count = 1500;
	const positions = new Float32Array(count * 3);
	const colors = new Float32Array(count * 3);
	const palette = ['#ffffff', '#dceaff', '#fff0c8', '#b9d7ff', '#f7fbff'];

	for (let index = 0; index < count; index++) {
		const y = 1 - 2 * random();
		const theta = random() * Math.PI * 2;
		const ring = Math.sqrt(Math.max(0, 1 - y * y));
		const direction = new Vector3(ring * Math.cos(theta), y, ring * Math.sin(theta));
		const distance = radius * (0.82 + random() * 0.18);
		positions[index * 3] = direction.x * distance;
		positions[index * 3 + 1] = direction.y * distance;
		positions[index * 3 + 2] = direction.z * distance;
		const color = new Color(palette[Math.floor(random() * palette.length)]);
		const brightness = 0.55 + random() * 0.45;
		colors[index * 3] = color.r * brightness;
		colors[index * 3 + 1] = color.g * brightness;
		colors[index * 3 + 2] = color.b * brightness;
	}

	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(positions, 3));
	geometry.setAttribute('color', new BufferAttribute(colors, 3));
	const material = new PointsMaterial({
		name: 'SpaceStars',
		size: 1.35,
		sizeAttenuation: false,
		vertexColors: true,
		transparent: true,
		opacity: 0.92,
		depthWrite: false
	});
	const stars = new Points(geometry, material);
	stars.name = 'Stars';
	stars.frustumCulled = false;
	stars.userData.noShadow = true;
	stars.userData.excludeFromInfo = true;
	stars.renderOrder = -20;
	group.add(stars);

	const moonGeometry = new SphereGeometry(radius * 0.03, 16, 12);
	const moonMaterial = new MeshStandardMaterial({
		name: 'SpaceMoon',
		color: '#aeb5c0',
		roughness: 1,
		metalness: 0,
		flatShading: true
	});
	const moon = new Mesh(moonGeometry, moonMaterial);
	moon.name = 'SpaceMoon';
	moon.position.set(-radius * 0.38, radius * 0.19, radius * 0.58);
	moon.userData.noShadow = true;
	moon.userData.excludeFromInfo = true;
	group.add(moon);

	return {
		mesh: group,
		dispose() {
			geometry.dispose();
			material.dispose();
			moonGeometry.dispose();
			moonMaterial.dispose();
		}
	};
}
