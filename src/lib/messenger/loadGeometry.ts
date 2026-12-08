import type { BufferGeometry } from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { splitBatchedGeometry } from './splitBatchedGeometry';

let decoder: DRACOLoader | null = null;

/** Shared decoder, also used by `skinGeometry` to pass explicit attribute IDs. */
export function getDracoLoader(): DRACOLoader {
	if (!decoder) {
		decoder = new DRACOLoader();
		decoder.setDecoderPath('/draco/');
	}
	return decoder;
}

export function loadDracoGeometry(path: string): Promise<BufferGeometry> {
	return getDracoLoader().loadAsync(path);
}

export async function loadBatchedDracoGeometries(path: string): Promise<BufferGeometry[]> {
	const raw = await getDracoLoader().loadAsync(path);
	const batches = splitBatchedGeometry(raw);
	if (batches[0] !== raw) raw.dispose();
	return batches;
}

export function disposeDracoLoader(): void {
	decoder?.dispose();
	decoder = null;
}
