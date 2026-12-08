import {
	LoopOnce,
	Matrix4,
	Quaternion,
	Vector3,
	type AnimationAction,
	type AnimationClip,
	type AnimationMixer,
	type Camera,
	type Object3D
} from 'three';
import type { GroundHit, PlanetCollisionIndex } from './planetCollision';
import type { WalkInput } from './pointerLook';

const ZERO = new Vector3();
const WORLD_UP = new Vector3(0, 1, 0);

// Reference pacing tuned for our 40-unit planet + 1.0-unit character.
const WALK_SPEED = 1.45;
const SPRINT_SPEED = 2.15;
const TURN_RATE = 10;

// Spherical follow camera tuned against `followCamera` in App3D-DwM1eiaC.js:
// - smooths spherical angles (yaw, pitch, radius) instead of clamping linear
//   camera speed, eliminating the rubber-band/skew lag when orbiting.
// - subtle right-shoulder framing + look-ahead offset so the character sits
//   comfortably left-of-center with a wide view of the curved horizon ahead.
const YAW_SENSITIVITY = 0.0042;
const PITCH_SENSITIVITY = 0.0034;
const DEFAULT_CAM_PITCH = -0.22;
const MIN_CAM_PITCH = -0.95;
const MAX_CAM_PITCH = 0.55;
const DEFAULT_CAM_DISTANCE = 4.4;
const MIN_USER_CAM_DISTANCE = 2.8;
const MAX_USER_CAM_DISTANCE = 6.8;
const MIN_CAM_DISTANCE = 1.3;
const CAM_CLEARANCE = 0.28;
const CAM_PROBES = 6;
const CAMERA_TILTS = [0, 0.22, 0.45, 0.78];

const HEAD_HEIGHT_RATIO = 0.82;
const SHOULDER_RIGHT_OFFSET = 0.24;
const LOOK_AHEAD_OFFSET = 0.35;
/** Only track part of jump height so hopping feels bouncy without jerking the horizon. */
const JUMP_CAMERA_FOLLOW_RATIO = 0.35;

const CAMERA_ANGLE_LERP = 18;
const CAMERA_AUTO_CENTER_RATE = 2.2;
const CAMERA_AUTO_PITCH_RATE = 0.9;
const CAMERA_AUTO_CENTER_COOLDOWN = 0.9;
const CAMERA_DISTANCE_IN_LERP = 16;
const CAMERA_DISTANCE_OUT_LERP = 4.5;
const CAMERA_TARGET_LERP = 11;
const CAMERA_OFFSET_LERP = 4.5;
const CAMERA_UP_LERP = 9;
const CAMERA_TILT_LERP = 8;

// Grounding & jump physics with input buffer (reference: 75ms) + coyote time.
const MAX_FALL_SPEED = 5.5;
const MAX_CLIMB_SPEED = 2.6;
const GROUND_OFFSET = 0.01;
const JUMP_SPEED = 3.2;
const GRAVITY = 11.2;
const JUMP_BUFFER_SECONDS = 0.09;
const COYOTE_SECONDS = 0.1;

const MAX_SLOPE = 1.25;
const STEP_HEIGHT = 0.3;
const STEP_NORMAL_DOT = 0.85;
const MIN_GROUND_DOT = 0.78;

// Distinct crossfade durations so jumping snaps into the air pose immediately
// instead of spending half the hop blending out of idle/run.
const FADE_GROUND_SECONDS = 0.2;
const FADE_TAKEOFF_SECONDS = 0.08;
const FADE_LAND_SECONDS = 0.14;
const STRIDE_PER_CYCLE = 1.35;

const basis = new Matrix4();
const scratchVector = new Vector3();

export function tangentProjection(out: Vector3, v: Vector3, up: Vector3): Vector3 {
	out.copy(v).addScaledVector(up, -v.dot(up));
	const length = out.length();
	if (length > 1e-8) out.multiplyScalar(1 / length);
	return out;
}

/**
 * Rotation taking the model's local +Y to `up` and local +Z to `heading`.
 *
 * `Matrix4.lookAt` writes local +Z = normalize(eye - target) and +X = up x +Z,
 * so `lookAt(heading, origin, up)` is exactly this basis. The office-worker
 * model's forward is already +Z, so no yaw offset is needed.
 */
export function orientationFromUpAndHeading(
	up: Vector3,
	heading: Vector3,
	out: Quaternion
): Quaternion {
	basis.lookAt(heading, ZERO, up);
	out.setFromRotationMatrix(basis);
	return out;
}

/** Signed angle from `from` to `to` about `axis`, in (-pi, pi]. */
export function signedAngleAround(axis: Vector3, from: Vector3, to: Vector3): number {
	scratchVector.crossVectors(from, to);
	return Math.atan2(axis.dot(scratchVector), from.dot(to));
}

function wrapAngle(angle: number): number {
	let a = angle;
	while (a > Math.PI) a -= Math.PI * 2;
	while (a <= -Math.PI) a += Math.PI * 2;
	return a;
}

function expLerpFactor(rate: number, dt: number): number {
	return 1 - Math.exp(-rate * dt);
}

export type WalkControllerState = {
	position: Vector3;
	up: Vector3;
	heading: Vector3;
	camYaw: number;
	camPitch: number;
	/** Height above the ground surface while jumping (0 when grounded). */
	airOffset: number;
	/** True while holding Shift and moving. */
	sprinting: boolean;
};

export type WalkController = {
	update(step: number, camera: Camera): void;
	readonly state: WalkControllerState;
	dispose(): void;
};

export type WalkControllerOptions = {
	object: Object3D;
	collision: PlanetCollisionIndex;
	input: WalkInput;
	height: number;
	mixer: AnimationMixer | null;
	clips: {
		idle: AnimationClip | null;
		walk: AnimationClip | null;
		sprint?: AnimationClip | null;
		air: AnimationClip | null;
		attack: AnimationClip | null;
	};
	/**
	 * Surfaces the camera should stay out of, when that differs from what the
	 * character stands on. The tree layer sits right at camera height but is not
	 * walkable, so it is excluded from the ground query and included here.
	 */
	cameraCollision?: PlanetCollisionIndex;
};

export function createWalkController(options: WalkControllerOptions): WalkController {
	const { object, collision, input, height, mixer, clips } = options;
	const cameraCollision = options.cameraCollision ?? collision;

	const state: WalkControllerState = {
		position: new Vector3(),
		up: new Vector3(0, 1, 0),
		heading: new Vector3(1, 0, 0),
		camYaw: 0,
		camPitch: DEFAULT_CAM_PITCH,
		airOffset: 0,
		sprinting: false
	};

	const hit: GroundHit = { hit: false, radius: 0, normal: new Vector3() };
	const scratchDirection = new Vector3();
	const candidate = new Vector3();
	const wish = new Vector3();
	const moveForward = new Vector3();
	const moveRight = new Vector3();
	const viewDirection = new Vector3();
	const smoothViewDirection = new Vector3();
	const frameForward = new Vector3(1, 0, 0);
	const frameRight = new Vector3(0, 0, 1);
	const transport = new Quaternion();
	const previousUp = new Vector3();
	const head = new Vector3();
	const lookTargetOffset = new Vector3();
	const smoothTargetOffset = new Vector3();
	const smoothTarget = new Vector3();
	const desired = new Vector3();
	const offset = new Vector3();
	const backward = new Vector3();
	const probeDirection = new Vector3();
	const avatarPosition = new Vector3();
	const avatarRight = new Vector3();

	let airOffset = 0;
	let verticalVelocity = 0;
	let jumpBufferRemaining = 0;
	let coyoteRemaining = 0;

	let userCamDistance = DEFAULT_CAM_DISTANCE;
	let smoothYaw = 0;
	let smoothPitch = DEFAULT_CAM_PITCH;
	let smoothDistance = DEFAULT_CAM_DISTANCE;
	let smoothTilt = 0;
	let manualLookCooldown = 0;
	let cameraInitialized = false;

	function surfaceRadius(direction: Vector3): number {
		collision.queryRadial(direction, hit);
		return hit.hit ? hit.radius : collision.maxRadius;
	}

	function cameraSurfaceRadius(direction: Vector3): number {
		cameraCollision.queryRadial(direction, hit);
		return hit.hit ? hit.radius : cameraCollision.maxRadius;
	}

	function pickSpawn(): Vector3 {
		type Sample = { direction: Vector3; radius: number; flatness: number };
		const samples: Sample[] = [];

		for (let index = 0; index < 256; index++) {
			const y = 1 - (2 * (index + 0.5)) / 256;
			const theta = index * 2.399963;
			const ring = Math.sqrt(Math.max(0, 1 - y * y));
			const direction = new Vector3(ring * Math.cos(theta), y, ring * Math.sin(theta)).normalize();
			const radius = surfaceRadius(direction);
			samples.push({ direction, radius, flatness: hit.normal.dot(direction) });
		}

		const sortedRadii = samples.map((s) => s.radius).sort((a, b) => a - b);
		const median = sortedRadii[Math.floor(sortedRadii.length / 2)];
		const spread = Math.max(1e-6, sortedRadii[sortedRadii.length - 1] - sortedRadii[0]);

		let best = samples[0];
		let bestCost = Infinity;
		for (const sample of samples) {
			if (sample.flatness < 0.9) continue;
			const cost =
				Math.abs(sample.radius - median) / spread + (1 - sample.flatness) * 0.5;
			if (cost < bestCost) {
				bestCost = cost;
				best = sample;
			}
		}

		return best.direction.clone().multiplyScalar(best.radius + GROUND_OFFSET).add(collision.center);
	}

	state.position.copy(pickSpawn());
	state.up.copy(state.position).sub(collision.center).normalize();
	tangentProjection(state.heading, scratchVector.crossVectors(WORLD_UP, state.up), state.up);
	if (state.heading.lengthSq() < 0.5) {
		tangentProjection(state.heading, scratchVector.set(1, 0, 0), state.up);
	}
	// Align the initial tangent camera frame with the character's spawn heading
	// so the camera always starts cleanly behind the avatar's back.
	frameForward.copy(state.heading);
	frameRight.crossVectors(frameForward, state.up).normalize();
	smoothTarget.copy(state.position).addScaledVector(state.up, HEAD_HEIGHT_RATIO * height);

	// --- animation -----------------------------------------------------------
	const idleAction: AnimationAction | null =
		mixer && clips.idle && clips.idle.duration > 0 ? mixer.clipAction(clips.idle) : null;
	const walkAction: AnimationAction | null =
		mixer && clips.walk && clips.walk.duration > 0 ? mixer.clipAction(clips.walk) : null;
	const sprintAction: AnimationAction | null =
		mixer && clips.sprint && clips.sprint.duration > 0 ? mixer.clipAction(clips.sprint) : null;
	const airAction: AnimationAction | null =
		mixer && clips.air && clips.air.duration > 0 ? mixer.clipAction(clips.air) : null;
	const attackAction: AnimationAction | null =
		mixer && clips.attack && clips.attack.duration > 0
			? mixer.clipAction(clips.attack)
			: null;

	if (walkAction && clips.walk) {
		const naturalSpeed = STRIDE_PER_CYCLE / clips.walk.duration;
		walkAction.setEffectiveTimeScale(WALK_SPEED / naturalSpeed);
	}
	if (sprintAction && clips.sprint) {
		const naturalSpeed = (STRIDE_PER_CYCLE * 1.25) / clips.sprint.duration;
		sprintAction.setEffectiveTimeScale(SPRINT_SPEED / naturalSpeed);
	}
	idleAction?.play();
	walkAction?.setEffectiveWeight(0).play();
	sprintAction?.setEffectiveWeight(0).play();
	airAction?.setEffectiveWeight(0).play();
	if (attackAction) {
		attackAction.setLoop(LoopOnce, 1);
		attackAction.clampWhenFinished = true;
		attackAction.setEffectiveWeight(0).play();
	}

	type AnimationName = 'idle' | 'walk' | 'sprint' | 'air' | 'attack';
	const actions: Record<AnimationName, AnimationAction | null> = {
		idle: idleAction,
		walk: walkAction,
		sprint: sprintAction ?? walkAction,
		air: airAction,
		attack: attackAction
	};
	let animationState: AnimationName = 'idle';
	let attacking = false;
	let attackRemaining = 0;

	function setAnimationState(next: AnimationName): void {
		if (next === animationState) return;
		const prevState = animationState;
		const from = actions[prevState];
		const to = actions[next];
		animationState = next;
		if (!to) return;

		if (next === 'air') {
			to.reset();
		}
		if (next === 'sprint' && !sprintAction && walkAction && clips.walk) {
			const naturalSpeed = STRIDE_PER_CYCLE / clips.walk.duration;
			walkAction.setEffectiveTimeScale(SPRINT_SPEED / naturalSpeed);
		} else if (next === 'walk' && walkAction && clips.walk) {
			const naturalSpeed = STRIDE_PER_CYCLE / clips.walk.duration;
			walkAction.setEffectiveTimeScale(WALK_SPEED / naturalSpeed);
		}

		if (from === to) return;

		const fade =
			next === 'air'
				? FADE_TAKEOFF_SECONDS
				: prevState === 'air'
					? FADE_LAND_SECONDS
					: FADE_GROUND_SECONDS;

		to.enabled = true;
		to.setEffectiveWeight(1);
		to.play();
		if (from) from.crossFadeTo(to, fade, false);
	}

	function computeDirectionFromAngles(yaw: number, pitch: number, out: Vector3): Vector3 {
		const cosPitch = Math.cos(pitch);
		return out
			.copy(frameForward)
			.multiplyScalar(Math.cos(yaw) * cosPitch)
			.addScaledVector(frameRight, Math.sin(yaw) * cosPitch)
			.addScaledVector(state.up, Math.sin(pitch))
			.normalize();
	}

	// --- frame ---------------------------------------------------------------
	function update(step: number, camera: Camera): void {
		previousUp.copy(state.up);

		// 1. Jump buffer + coyote time: pressing Space right before touching down
		//    or right after stepping off a curb fires cleanly.
		if (input.jumpRequested) {
			input.consumeJump();
			jumpBufferRemaining = JUMP_BUFFER_SECONDS;
		} else if (jumpBufferRemaining > 0) {
			jumpBufferRemaining = Math.max(0, jumpBufferRemaining - step);
		}

		if (airOffset <= 1e-4) {
			coyoteRemaining = COYOTE_SECONDS;
		} else {
			coyoteRemaining = Math.max(0, coyoteRemaining - step);
		}

		if (jumpBufferRemaining > 0 && coyoteRemaining > 0) {
			verticalVelocity = JUMP_SPEED;
			jumpBufferRemaining = 0;
			coyoteRemaining = 0;
		}

		if (airOffset > 0 || verticalVelocity > 0) {
			verticalVelocity -= GRAVITY * step;
			airOffset += verticalVelocity * step;
			if (airOffset <= 0) {
				airOffset = 0;
				verticalVelocity = 0;
			}
		}
		state.airOffset = airOffset;
		const airborne = airOffset > 1e-4;

		if (input.attackRequested) {
			input.consumeAttack();
			if (attackAction && !attacking && !airborne) {
				attacking = true;
				attackRemaining = Math.min(1.1, attackAction.getClip().duration || 0.5);
				attackAction.reset();
			}
		}
		if (attacking) {
			attackRemaining -= step;
			if (attackRemaining <= 0) attacking = false;
		}

		// 2. Parallel-transport the tangent camera frame across the curved planet.
		transport.setFromUnitVectors(previousUp, state.up);
		frameForward.applyQuaternion(transport);
		tangentProjection(frameForward, frameForward, state.up);
		frameRight.crossVectors(frameForward, state.up).normalize();

		// 3. Manual look (drag or pointer lock) + optional wheel zoom.
		const lookMoved = Math.abs(input.lookX) > 1e-4 || Math.abs(input.lookY) > 1e-4;
		if (lookMoved) {
			state.camYaw += input.lookX * YAW_SENSITIVITY;
			state.camPitch = Math.max(
				MIN_CAM_PITCH,
				Math.min(MAX_CAM_PITCH, state.camPitch - input.lookY * PITCH_SENSITIVITY)
			);
			manualLookCooldown = CAMERA_AUTO_CENTER_COOLDOWN;
		} else if (input.isLooking) {
			manualLookCooldown = Math.max(manualLookCooldown, 0.25);
		} else if (manualLookCooldown > 0) {
			manualLookCooldown = Math.max(0, manualLookCooldown - step);
		}

		if (input.zoomDelta) {
			userCamDistance = Math.max(
				MIN_USER_CAM_DISTANCE,
				Math.min(MAX_USER_CAM_DISTANCE, userCamDistance + input.zoomDelta * 0.45)
			);
		}

		// 4. Movement basis from the current view yaw; avatar rotates toward wish.
		computeDirectionFromAngles(state.camYaw, state.camPitch, viewDirection);
		tangentProjection(moveForward, viewDirection, state.up);
		moveRight.crossVectors(viewDirection, state.up).normalize();
		wish
			.copy(moveForward)
			.multiplyScalar(input.moveZ)
			.addScaledVector(moveRight, input.moveX);

		const wantsToMove = wish.lengthSq() > 1e-6;
		const sprinting = wantsToMove && Boolean(input.sprint);
		state.sprinting = sprinting;
		const moveSpeed = sprinting ? SPRINT_SPEED : WALK_SPEED;

		if (wantsToMove) {
			wish.normalize();
			const turn = signedAngleAround(state.up, state.heading, wish);
			const clamped = Math.max(-TURN_RATE * step, Math.min(TURN_RATE * step, turn));
			state.heading.applyAxisAngle(state.up, clamped);
			tangentProjection(state.heading, state.heading, state.up);
		}
		input.consume();

		// 5. Gentle reference-style auto-centering when moving laterally without
		//    manual camera input (mirrors `followCamera`'s `w = fit(dot, 1, 0, 0, 1)`).
		if (wantsToMove && manualLookCooldown <= 0 && !input.isLooking) {
			const headingYaw = Math.atan2(
				state.heading.dot(frameRight),
				state.heading.dot(frameForward)
			);
			const yawDelta = wrapAngle(headingYaw - state.camYaw);
			// Strongest when walking sideways (90 deg to camera); fades out when
			// walking straight forward or straight toward the camera.
			const lateralFactor = Math.sin(Math.min(Math.abs(yawDelta), Math.PI));
			const centerLerp = expLerpFactor(CAMERA_AUTO_CENTER_RATE * lateralFactor, step);
			state.camYaw += yawDelta * centerLerp;
			state.camPitch +=
				(DEFAULT_CAM_PITCH - state.camPitch) * expLerpFactor(CAMERA_AUTO_PITCH_RATE, step);
		}

		// 6. Move on the planet surface and resolve against ground / steps / curbs.
		const currentRadius = state.position.distanceTo(collision.center);

		if (wantsToMove) {
			candidate.copy(state.position).addScaledVector(state.heading, moveSpeed * step);
			scratchDirection.copy(candidate).sub(collision.center).normalize();

			const terrainRadius = surfaceRadius(scratchDirection);
			const heightDelta = terrainRadius - currentRadius;
			const normalDot = hit.hit ? hit.normal.dot(scratchDirection) : 1;
			const stepAllowed =
				heightDelta > 0 && heightDelta <= STEP_HEIGHT && normalDot >= STEP_NORMAL_DOT;
			const slopeAllowed = heightDelta <= MAX_SLOPE * moveSpeed * step;
			const walkableSurface = normalDot >= MIN_GROUND_DOT;
			const airborneClimbable =
				airborne && terrainRadius <= currentRadius + airOffset + STEP_HEIGHT;
			const climbable =
				airborneClimbable || (walkableSurface && (stepAllowed || slopeAllowed));

			if (climbable) {
				const targetRadius = terrainRadius + GROUND_OFFSET;
				const nextRadius = airborne
					? targetRadius
					: Math.max(
							currentRadius - MAX_FALL_SPEED * step,
							Math.min(targetRadius, currentRadius + MAX_CLIMB_SPEED * step)
						);
				state.position.copy(collision.center).addScaledVector(scratchDirection, nextRadius);
			}
		}

		scratchDirection.copy(state.position).sub(collision.center).normalize();
		surfaceRadius(scratchDirection);
		state.up.lerp(scratchDirection, expLerpFactor(10, step)).normalize();
		tangentProjection(state.heading, state.heading, state.up);

		avatarPosition.copy(state.position).addScaledVector(state.up, airOffset);
		object.position.copy(avatarPosition);
		orientationFromUpAndHeading(state.up, state.heading, object.quaternion);

		// 7. Animation state: attack > air > sprint > walk > idle.
		setAnimationState(
			attacking
				? 'attack'
				: airborne && airAction
					? 'air'
					: sprinting
						? 'sprint'
						: wantsToMove
							? 'walk'
							: 'idle'
		);
		mixer?.update(step);

		// 8. Reference-aligned spherical follow camera:
		//    - smooth yaw & pitch directly in spherical angles (zero arc lag!)
		//    - gentle right-shoulder + look-ahead framing that collapses when close
		//    - fast collision reel-in, gentle release back out
		const angleLerp = expLerpFactor(CAMERA_ANGLE_LERP, step);
		if (!cameraInitialized) {
			smoothYaw = state.camYaw;
			smoothPitch = state.camPitch;
		} else {
			smoothYaw += (state.camYaw - smoothYaw) * angleLerp;
			smoothPitch += (state.camPitch - smoothPitch) * angleLerp;
		}

		head
			.copy(state.position)
			.addScaledVector(state.up, airOffset * JUMP_CAMERA_FOLLOW_RATIO + HEAD_HEIGHT_RATIO * height);

		avatarRight.crossVectors(state.heading, state.up).normalize();
		const offsetScale = smoothDistance < userCamDistance * 0.72 ? 0 : 1;
		lookTargetOffset
			.copy(avatarRight)
			.multiplyScalar(SHOULDER_RIGHT_OFFSET * offsetScale)
			.addScaledVector(state.heading, LOOK_AHEAD_OFFSET * offsetScale);

		if (!cameraInitialized) {
			smoothTargetOffset.copy(lookTargetOffset);
			smoothTarget.copy(head).add(smoothTargetOffset);
		} else {
			smoothTargetOffset.lerp(lookTargetOffset, expLerpFactor(CAMERA_OFFSET_LERP, step));
			smoothTarget.lerp(
				desired.copy(head).add(smoothTargetOffset),
				expLerpFactor(CAMERA_TARGET_LERP, step)
			);
		}

		computeDirectionFromAngles(smoothYaw, smoothPitch, smoothViewDirection);
		backward.copy(smoothViewDirection).negate();

		let bestDistance = MIN_CAM_DISTANCE;
		let chosenTilt = 0;
		for (const tilt of CAMERA_TILTS) {
			probeDirection.copy(backward);
			if (tilt > 0) probeDirection.addScaledVector(state.up, Math.tan(tilt)).normalize();

			let distance = userCamDistance;
			for (let index = 1; index <= CAM_PROBES; index++) {
				const travelled = (index / CAM_PROBES) * userCamDistance;
				offset
					.copy(smoothTarget)
					.addScaledVector(probeDirection, travelled)
					.sub(collision.center);
				const length = offset.length();
				if (length < 1e-4) continue;
				const surface = cameraSurfaceRadius(offset.multiplyScalar(1 / length));
				if (length < surface + CAM_CLEARANCE) {
					distance = Math.max(MIN_CAM_DISTANCE, travelled - userCamDistance / CAM_PROBES);
					break;
				}
			}

			if (distance > bestDistance) {
				bestDistance = distance;
				chosenTilt = tilt;
			}
			if (distance >= userCamDistance * 0.75) break;
		}

		if (!cameraInitialized) {
			smoothDistance = bestDistance;
			smoothTilt = chosenTilt;
			camera.up.copy(state.up);
			cameraInitialized = true;
		} else {
			const distRate =
				bestDistance < smoothDistance ? CAMERA_DISTANCE_IN_LERP : CAMERA_DISTANCE_OUT_LERP;
			smoothDistance += (bestDistance - smoothDistance) * expLerpFactor(distRate, step);
			smoothTilt += (chosenTilt - smoothTilt) * expLerpFactor(CAMERA_TILT_LERP, step);
			camera.up.lerp(state.up, expLerpFactor(CAMERA_UP_LERP, step)).normalize();
		}

		probeDirection.copy(backward);
		if (smoothTilt > 0) {
			probeDirection.addScaledVector(state.up, Math.tan(smoothTilt)).normalize();
		}
		desired.copy(smoothTarget).addScaledVector(probeDirection, smoothDistance);

		// Final safety: never place the camera underground.
		offset.copy(desired).sub(collision.center);
		const distanceFromCentre = offset.length();
		if (distanceFromCentre > 1e-4) {
			const outward = offset.multiplyScalar(1 / distanceFromCentre);
			const minimum = surfaceRadius(outward) + CAM_CLEARANCE;
			if (distanceFromCentre < minimum) {
				desired.copy(collision.center).addScaledVector(outward, minimum);
			}
		}

		camera.position.copy(desired);
		camera.lookAt(smoothTarget);
	}

	return {
		update,
		state,
		dispose() {
			mixer?.stopAllAction();
			if (mixer) mixer.uncacheRoot(object);
		}
	};
}
