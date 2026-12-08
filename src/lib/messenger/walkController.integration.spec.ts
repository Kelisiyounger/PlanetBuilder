import { IcosahedronGeometry, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { buildPlanetCollisionIndex } from './planetCollision';
import type { WalkInput } from './pointerLook';
import { createWalkController } from './walkController';

/**
 * Drives the real controller against a synthetic planet. The math helpers have
 * their own spec; this one covers the per-frame behaviour that only shows up
 * when update() runs repeatedly -- which is where a real bug hid: movement was
 * not gated on input, so the character wandered off on its own.
 */

const HEIGHT = 1.6;

function fakeInput(): WalkInput & { setMove(x: number, z: number): void } {
	const input: WalkInput & { setMove(x: number, z: number): void } = {
		moveX: 0,
		moveZ: 0,
		lookX: 0,
		lookY: 0,
		zoomDelta: 0,
		sprint: false,
		isLooking: false,
		jumpRequested: false,
		attackRequested: false,
		interactRequested: false,
		pointerLocked: true,
		onLockChange: null,
		consume() {
			input.lookX = 0;
			input.lookY = 0;
			input.zoomDelta = 0;
		},
		consumeJump() {
			input.jumpRequested = false;
		},
		consumeAttack() {
			input.attackRequested = false;
		},
		consumeInteract() {
			input.interactRequested = false;
		},
		setMove(x, z) {
			input.moveX = x;
			input.moveZ = z;
		},
		dispose() {}
	};
	return input;
}

function setup() {
	const planet = new Mesh(new IcosahedronGeometry(5, 4), new MeshBasicMaterial());
	const collision = buildPlanetCollisionIndex(planet);
	const input = fakeInput();
	const object = new Object3D();
	const camera = new PerspectiveCamera(42, 1.6, 0.1, 500);
	const controller = createWalkController({
		object,
		collision,
		input,
		height: HEIGHT,
		mixer: null,
		clips: { idle: null, walk: null, air: null, attack: null }
	});
	return { collision, input, object, camera, controller };
}

/** Runs `frames` frames at a fixed timestep. */
function run(controller: { update(step: number, camera: PerspectiveCamera): void }, camera: PerspectiveCamera, frames: number, step = 1 / 60) {
	for (let i = 0; i < frames; i++) controller.update(step, camera);
}

describe('walk controller integration', () => {
	it('does not move when no input is given', () => {
		const { controller, camera, collision } = setup();
		const before = controller.state.position.clone();

		run(controller, camera, 600);

		// Ten seconds of standing still must not budge it -- and must not creep.
		expect(controller.state.position.distanceTo(before)).toBeLessThan(1e-6);
		expect(controller.state.position.distanceTo(collision.center)).toBeGreaterThan(1);
	});

	it('walks forward when input is applied', () => {
		const { controller, camera, input } = setup();
		const before = controller.state.position.clone();

		input.setMove(0, 1);
		run(controller, camera, 60);

		const travelled = controller.state.position.distanceTo(before);
		// One second at WALK_SPEED (1.4 u/s), allowing for the ground snap.
		expect(travelled).toBeGreaterThan(0.5);
		expect(travelled).toBeLessThan(2);
	});

	it('stays on the surface the whole way', () => {
		const { controller, camera, input, collision } = setup();
		input.setMove(0, 1);

		const out = { hit: false, radius: 0, normal: controller.state.up.clone() };
		let worstGap = -Infinity;
		for (let i = 0; i < 900; i++) {
			controller.update(1 / 60, camera);
			const dir = controller.state.position.clone().sub(collision.center).normalize();
			collision.queryRadial(dir, out);
			const gap = controller.state.position.distanceTo(collision.center) - out.radius;
			worstGap = Math.max(worstGap, Math.abs(gap));
		}

		// Never floating, never buried.
		expect(worstGap).toBeLessThan(0.2);
	});

	it('keeps the up vector aligned to the surface and the heading in the tangent plane', () => {
		const { controller, camera, input } = setup();
		input.setMove(1, 1);

		for (let i = 0; i < 300; i++) {
			controller.update(1 / 60, camera);
			const { up, heading } = controller.state;
			expect(Math.abs(heading.dot(up))).toBeLessThan(1e-6);
			expect(heading.length()).toBeCloseTo(1, 4);
			expect(up.length()).toBeCloseTo(1, 4);
		}
	});

	it('survives a long frame without teleporting', () => {
		const { controller, camera, input, collision } = setup();
		input.setMove(0, 1);
		run(controller, camera, 30);

		const before = controller.state.position.clone();
		// A stalled tab hands the controller a huge delta; the caller clamps it,
		// but the controller must still be stable if it does not.
		controller.update(0.05, camera);
		expect(controller.state.position.distanceTo(before)).toBeLessThan(0.2);

		const radius = controller.state.position.distanceTo(collision.center);
		expect(Number.isFinite(radius)).toBe(true);
		expect(radius).toBeGreaterThan(1);
	});

	it('sprints faster than walking when Shift is held', () => {
		const walkSetup = setup();
		const walkStart = walkSetup.controller.state.position.clone();
		walkSetup.input.setMove(0, 1);
		run(walkSetup.controller, walkSetup.camera, 60);
		const walkDistance = walkSetup.controller.state.position.distanceTo(walkStart);

		const sprintSetup = setup();
		const sprintStart = sprintSetup.controller.state.position.clone();
		sprintSetup.input.setMove(0, 1);
		sprintSetup.input.sprint = true;
		run(sprintSetup.controller, sprintSetup.camera, 60);
		const sprintDistance = sprintSetup.controller.state.position.distanceTo(sprintStart);

		expect(sprintSetup.controller.state.sprinting).toBe(true);
		expect(sprintDistance).toBeGreaterThan(walkDistance * 1.25);
	});

	it('jumps cleanly off the surface and honours jump buffering before touchdown', () => {
		const { controller, camera, input } = setup();
		// Settle onto ground first.
		run(controller, camera, 10);
		expect(controller.state.airOffset).toBe(0);

		input.jumpRequested = true;
		let peakAir = 0;
		let framesUntilLand = 0;
		for (let i = 0; i < 90; i++) {
			controller.update(1 / 60, camera);
			peakAir = Math.max(peakAir, controller.state.airOffset);
			if (i > 4 && controller.state.airOffset === 0) {
				framesUntilLand = i;
				break;
			}
		}

		expect(peakAir).toBeGreaterThan(0.3);
		expect(framesUntilLand).toBeGreaterThan(10);
		expect(framesUntilLand).toBeLessThan(65);
		expect(controller.state.airOffset).toBe(0);

		// Jump again and buffer a follow-up jump just before landing.
		input.jumpRequested = true;
		controller.update(1 / 60, camera);
		let prevAir = controller.state.airOffset;
		let buffered = false;
		let touchedGroundAfterBuffer = false;
		let relaunched = false;
		for (let i = 0; i < 90; i++) {
			controller.update(1 / 60, camera);
			const air = controller.state.airOffset;
			const descending = air < prevAir;
			if (!buffered && descending && air > 0 && air < 0.14) {
				input.jumpRequested = true;
				buffered = true;
			} else if (buffered && air === 0) {
				touchedGroundAfterBuffer = true;
			} else if (buffered && air > prevAir && air > 0.15) {
				relaunched = true;
				break;
			}
			prevAir = air;
		}

		expect(buffered).toBe(true);
		expect(touchedGroundAfterBuffer || relaunched).toBe(true);
		expect(relaunched).toBe(true);
	});

	it('orbits the spherical camera promptly on look input and gently auto-centers on strafing', () => {
		const { controller, camera, input } = setup();
		run(controller, camera, 10);

		const beforeOffset = camera.position.clone().sub(controller.state.position).normalize();
		// Apply a ~90-degree horizontal drag over 10 frames.
		for (let i = 0; i < 10; i++) {
			input.lookX = 35;
			input.isLooking = true;
			controller.update(1 / 60, camera);
		}
		input.isLooking = false;
		run(controller, camera, 10);

		const afterOffset = camera.position.clone().sub(controller.state.position).normalize();
		const angularShift = Math.acos(Math.min(1, Math.max(-1, beforeOffset.dot(afterOffset))));
		// Spherical follow should track the drag cleanly without linear-speed lag.
		expect(angularShift).toBeGreaterThan(0.8);

		// Wait past manual-look cooldown, then move laterally without mouse input.
		run(controller, camera, 65);
		const yawBefore = controller.state.camYaw;
		input.setMove(1, 0);
		run(controller, camera, 45);
		const yawAfter = controller.state.camYaw;
		expect(Math.abs(yawAfter - yawBefore)).toBeGreaterThan(0.05);
	});
});
