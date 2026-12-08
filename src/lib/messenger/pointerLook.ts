/**
 * WASD + Shift sprint + Space jump + drag-to-orbit camera (with optional
 * double-click pointer lock).
 *
 * Matches the reference Messenger feel where the user can immediately drag on
 * the canvas to orbit the camera without being forced into pointer lock, while
 * keeping pointer lock available for free-look exploration.
 */

import { ATTACK_ENABLED } from './features';

/** Chromium emits one huge movement spike right after locking; cap every event. */
const MAX_STEP_PIXELS = 120;

const MOVE_KEYS: Record<string, { x: number; z: number }> = {
	KeyW: { x: 0, z: 1 },
	ArrowUp: { x: 0, z: 1 },
	KeyS: { x: 0, z: -1 },
	ArrowDown: { x: 0, z: -1 },
	KeyA: { x: -1, z: 0 },
	ArrowLeft: { x: -1, z: 0 },
	KeyD: { x: 1, z: 0 },
	ArrowRight: { x: 1, z: 0 }
};

export type WalkInput = {
	/** -1..1, A/D */
	moveX: number;
	/** -1..1, W/S */
	moveZ: number;
	/** Mouse/touch look delta accumulated since the last `consume()`. */
	lookX: number;
	lookY: number;
	/** Wheel zoom delta accumulated since the last `consume()`. */
	zoomDelta?: number;
	/** Held while Shift is pressed. */
	sprint?: boolean;
	/** True while dragging the camera or holding pointer lock. */
	isLooking?: boolean;
	/** Set once per Space press; the controller consumes it. */
	jumpRequested: boolean;
	/** Set once per F press; the controller consumes it. */
	attackRequested: boolean;
	/** Set once per E press; the quest interaction consumes it. */
	interactRequested: boolean;
	consume(): void;
	consumeJump(): void;
	consumeAttack(): void;
	consumeInteract(): void;
	pointerLocked: boolean;
	onLockChange: ((locked: boolean) => void) | null;
	dispose(): void;
};

export function createWalkInput(canvas: HTMLCanvasElement): WalkInput {
	const pressed = new Set<string>();
	let skipNextMove = false;
	let warned = false;
	let jumpHeld = false;
	let attackHeld = false;
	let interactHeld = false;
	let activePointerId: number | null = null;
	let lastPointerX = 0;
	let lastPointerY = 0;

	const input: WalkInput = {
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
		pointerLocked: false,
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
		dispose() {
			canvas.removeEventListener('dblclick', onCanvasDblClick);
			canvas.removeEventListener('pointerdown', onPointerDown);
			canvas.removeEventListener('pointermove', onPointerMove);
			canvas.removeEventListener('pointerup', onPointerUp);
			canvas.removeEventListener('pointercancel', onPointerUp);
			canvas.removeEventListener('wheel', onWheel);
			canvas.removeEventListener('contextmenu', onContextMenu);
			document.removeEventListener('pointerlockchange', onLockChange);
			document.removeEventListener('pointerlockerror', onLockError);
			document.removeEventListener('mousemove', onMouseMove);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('blur', clearKeys);
			pressed.clear();
			jumpHeld = false;
			attackHeld = false;
			interactHeld = false;
			activePointerId = null;
			input.sprint = false;
			input.isLooking = false;
			input.jumpRequested = false;
			input.attackRequested = false;
			input.interactRequested = false;
			input.moveX = 0;
			input.moveZ = 0;
			if (document.pointerLockElement === canvas) {
				try {
					document.exitPointerLock();
				} catch {
					// Already released.
				}
			}
		}
	};

	function refreshLookingState(): void {
		input.isLooking = input.pointerLocked || activePointerId !== null;
	}

	function refreshMoveAxes(): void {
		let x = 0;
		let z = 0;
		for (const code of pressed) {
			const axis = MOVE_KEYS[code];
			if (!axis) continue;
			x += axis.x;
			z += axis.z;
		}
		input.moveX = Math.max(-1, Math.min(1, x));
		input.moveZ = Math.max(-1, Math.min(1, z));
	}

	function clearKeys(): void {
		pressed.clear();
		jumpHeld = false;
		attackHeld = false;
		interactHeld = false;
		activePointerId = null;
		input.sprint = false;
		refreshLookingState();
		refreshMoveAxes();
	}

	function onContextMenu(event: MouseEvent): void {
		event.preventDefault();
	}

	function onPointerDown(event: PointerEvent): void {
		if (input.pointerLocked) return;
		if (event.button !== 0 && event.button !== 2) return;
		activePointerId = event.pointerId;
		lastPointerX = event.clientX;
		lastPointerY = event.clientY;
		refreshLookingState();
		try {
			canvas.setPointerCapture(event.pointerId);
		} catch {
			// Ignore capture failures in synthetic environments.
		}
	}

	function onPointerMove(event: PointerEvent): void {
		if (input.pointerLocked || event.pointerId !== activePointerId) return;
		const dx = event.clientX - lastPointerX;
		const dy = event.clientY - lastPointerY;
		lastPointerX = event.clientX;
		lastPointerY = event.clientY;
		input.lookX += Math.max(-MAX_STEP_PIXELS, Math.min(MAX_STEP_PIXELS, dx));
		input.lookY += Math.max(-MAX_STEP_PIXELS, Math.min(MAX_STEP_PIXELS, dy));
	}

	function onPointerUp(event: PointerEvent): void {
		if (event.pointerId !== activePointerId) return;
		activePointerId = null;
		refreshLookingState();
		try {
			if (canvas.hasPointerCapture(event.pointerId)) {
				canvas.releasePointerCapture(event.pointerId);
			}
		} catch {
			// Ignore release failures.
		}
	}

	function onWheel(event: WheelEvent): void {
		event.preventDefault();
		input.zoomDelta = (input.zoomDelta ?? 0) + Math.sign(event.deltaY) * Math.min(1, Math.abs(event.deltaY) / 120);
	}

	function onCanvasDblClick(): void {
		if (input.pointerLocked) {
			try {
				document.exitPointerLock();
			} catch {
				// Ignore.
			}
			return;
		}
		try {
			const result = canvas.requestPointerLock() as unknown;
			if (result && typeof (result as Promise<void>).catch === 'function') {
				(result as Promise<void>).catch(() => {});
			}
		} catch {
			// Drag look remains available even when pointer lock is unavailable.
		}
	}

	function onLockChange(): void {
		const locked = document.pointerLockElement === canvas;
		input.pointerLocked = locked;
		if (locked) {
			skipNextMove = true;
			activePointerId = null;
		} else {
			clearKeys();
		}
		refreshLookingState();
		input.onLockChange?.(locked);
	}

	function onLockError(): void {
		if (warned) return;
		warned = true;
		console.warn('Pointer lock was refused; drag the scene to orbit the camera.');
	}

	function onMouseMove(event: MouseEvent): void {
		if (!input.pointerLocked) return;
		if (skipNextMove) {
			skipNextMove = false;
			return;
		}
		input.lookX += Math.max(-MAX_STEP_PIXELS, Math.min(MAX_STEP_PIXELS, event.movementX));
		input.lookY += Math.max(-MAX_STEP_PIXELS, Math.min(MAX_STEP_PIXELS, event.movementY));
	}

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		return (
			target.tagName === 'INPUT' ||
			target.tagName === 'TEXTAREA' ||
			target.tagName === 'SELECT' ||
			target.isContentEditable
		);
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (isTypingTarget(event.target)) return;
		if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
			input.sprint = true;
			return;
		}
		if (event.code === 'Space') {
			event.preventDefault();
			if (!jumpHeld) {
				jumpHeld = true;
				input.jumpRequested = true;
			}
			return;
		}
		if (event.code === 'KeyF' && ATTACK_ENABLED) {
			if (!attackHeld) {
				attackHeld = true;
				input.attackRequested = true;
			}
			return;
		}
		if (event.code === 'KeyE') {
			event.preventDefault();
			if (!interactHeld) {
				interactHeld = true;
				input.interactRequested = true;
			}
			return;
		}
		if (!MOVE_KEYS[event.code]) return;
		event.preventDefault();
		pressed.add(event.code);
		refreshMoveAxes();
	}

	function onKeyUp(event: KeyboardEvent): void {
		if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
			input.sprint = false;
			return;
		}
		if (event.code === 'Space') {
			jumpHeld = false;
			return;
		}
		if (event.code === 'KeyF') {
			attackHeld = false;
			return;
		}
		if (event.code === 'KeyE') {
			interactHeld = false;
			return;
		}
		if (!MOVE_KEYS[event.code]) return;
		pressed.delete(event.code);
		refreshMoveAxes();
	}

	canvas.addEventListener('dblclick', onCanvasDblClick);
	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointermove', onPointerMove);
	canvas.addEventListener('pointerup', onPointerUp);
	canvas.addEventListener('pointercancel', onPointerUp);
	canvas.addEventListener('wheel', onWheel, { passive: false });
	canvas.addEventListener('contextmenu', onContextMenu);
	document.addEventListener('pointerlockchange', onLockChange);
	document.addEventListener('pointerlockerror', onLockError);
	document.addEventListener('mousemove', onMouseMove);
	window.addEventListener('keydown', onKeyDown);
	window.addEventListener('keyup', onKeyUp);
	window.addEventListener('blur', clearKeys);

	return input;
}
