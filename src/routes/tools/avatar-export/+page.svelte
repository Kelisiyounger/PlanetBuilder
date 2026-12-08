<script lang="ts">
	import { MeshStandardMaterial } from 'three';
	import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
	import { avatarPaths } from '$lib/messenger/introAssets';
	import { createProceduralAttackClip } from '$lib/messenger/attackAnimation';
	import { loadDracoGeometryWithRig } from '$lib/messenger/skinGeometry';
	import { createSkin, createSkinAnimation } from '$lib/messenger/skinMesh';
	import type { AnimationClip } from 'three';
	import type { SkinnedMesh } from 'three';

	let status = $state('准备导出 avatar-reference.glb。');
	let busy = $state(false);

	async function loadRig(): Promise<{ mesh: SkinnedMesh; clips: AnimationClip[] }> {
		const [model, bones, idle, run, air] = await Promise.all([
			loadDracoGeometryWithRig(avatarPaths.model),
			loadDracoGeometryWithRig(avatarPaths.bones),
			loadDracoGeometryWithRig(avatarPaths.idle),
			loadDracoGeometryWithRig(avatarPaths.walk),
			loadDracoGeometryWithRig(avatarPaths.air)
		]);
		const material = new MeshStandardMaterial({ color: 0xcccccc });
		const mesh = createSkin(model, bones, material);
		mesh.name = 'avatar';
		mesh.frustumCulled = false;
		const clips = [
			createSkinAnimation('idle', idle),
			createSkinAnimation('run', run),
			createSkinAnimation('air', air)
		].filter((clip) => clip.duration > 0);
		return { mesh, clips };
	}

	async function downloadGlb(
		filename: string,
		mesh: SkinnedMesh,
		clips: AnimationClip[]
	): Promise<number> {
		const exporter = new GLTFExporter();
		const result = await new Promise<ArrayBuffer>((resolve, reject) => {
			exporter.parse(
				mesh,
				(output) => {
					if (output instanceof ArrayBuffer) resolve(output);
					else reject(new Error('GLTFExporter did not return a binary buffer'));
				},
				(error) => reject(error),
				{ binary: true, animations: clips, onlyVisible: false }
			);
		});
		const blob = new Blob([result], { type: 'model/gltf-binary' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		link.click();
		URL.revokeObjectURL(url);
		return result.byteLength;
	}

	async function exportAvatar(): Promise<void> {
		if (busy) return;
		busy = true;
		status = '正在加载 Draco 模型与动画…';
		try {
			const { mesh, clips } = await loadRig();
			status = '正在导出 glTF…';
			const bytes = await downloadGlb('avatar-reference.glb', mesh, clips);
			status = `已导出 ${(bytes / 1024).toFixed(0)} KB，包含 ${clips.length} 个动画。`;
		} catch (error) {
			console.error(error);
			status = `导出失败：${error instanceof Error ? error.message : String(error)}`;
		} finally {
			busy = false;
		}
	}

	async function exportAttackPlaceholder(): Promise<void> {
		if (busy) return;
		busy = true;
		status = '正在生成程序化攻击动画…';
		try {
			const { mesh } = await loadRig();
			const attack = createProceduralAttackClip(mesh.skeleton);
			const bytes = await downloadGlb('avatar-attack.glb', mesh, [attack]);
			status = `已导出占位攻击 ${(bytes / 1024).toFixed(0)} KB，Blender 导出的同名文件会替换它。`;
		} catch (error) {
			console.error(error);
			status = `导出失败：${error instanceof Error ? error.message : String(error)}`;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>Avatar glTF 导出 — Messenger</title>
</svelte:head>

<main class="tool">
	<h1>Avatar glTF 导出</h1>
	<p>
		把 <code>avatar.drc</code> + <code>avatar-bones.drc</code> 和 idle/run/air 动画导出成
		<code>avatar-reference.glb</code>，供 Blender 打开并制作攻击动作。
	</p>
	<button type="button" disabled={busy} onclick={exportAvatar}>
		{busy ? '导出中…' : '导出 avatar-reference.glb'}
	</button>
	<button type="button" class="secondary" disabled={busy} onclick={exportAttackPlaceholder}>
		导出占位 avatar-attack.glb
	</button>
	<p class="status">{status}</p>
	<p class="hint">
		导出后放到 <code>reference/messenger.abeto.co/assets/geometries/avatar/</code>，
		然后在 Blender 里导入、制作 <code>attack</code> 动作并导出
		<code>avatar-attack.glb</code>。
	</p>
</main>

<style>
	.tool {
		max-width: 44rem;
		margin: 4rem auto;
		padding: 2rem;
		font-family: Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
		color: #22313a;
	}

	h1 {
		margin: 0 0 0.75rem;
		font-size: 1.4rem;
	}

	p {
		line-height: 1.65;
	}

	code {
		padding: 0.1rem 0.3rem;
		border-radius: 0.3rem;
		background: #eef2f4;
		font-size: 0.9em;
	}

	button {
		margin: 1rem 0;
		padding: 0.6rem 1rem;
		border: 0;
		border-radius: 0.5rem;
		background: #1f6f86;
		color: #fff;
		font: inherit;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	button.secondary {
		margin-left: 0.5rem;
		background: #4d6b77;
	}

	.status {
		font-weight: 600;
	}

	.hint {
		color: #64747d;
		font-size: 0.9rem;
	}
</style>
