<script lang="ts">
	import { AppController } from '$lib/app/AppController';
	import { EditorScene } from '$lib/scenes/EditorScene';
	import {
		EDITABLE_BRUSHES,
		type EditableBrushId
	} from './editableBrushes';
	import { PLANET_ASSETS, getPlanetAsset } from './planetAssets';
	import {
		createEditablePlanet,
		deletePlanet,
		duplicatePlanet,
		exportPlanet,
		importPlanet,
		listPlanets,
		savePlanet
	} from './planetStore';
	import { resetQuestProgress } from '$lib/gameplay/questProgress';
	import {
		EDITABLE_SUBDIVISION_MAX,
		EDITABLE_SUBDIVISION_MIN,
		createEditableBase,
		editableSeed,
		newId
	} from './types';
	import type {
		PlanetDecoration,
		PlanetDefinition,
		PlanetQuestDefinition
	} from './types';

	let library = $state<PlanetDefinition[]>([]);
	let draft = $state<PlanetDefinition | null>(null);
	let selected = $state<PlanetDecoration | null>(null);
	let activeAssetKey = $state(PLANET_ASSETS[0]?.key ?? '');
	let activeTerrainTool = $state<'raise' | 'lower' | null>(null);
	let activeBrush = $state<EditableBrushId | null>(null);
	let dirty = $state(false);
	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let message = $state('');
	let messageTimer: ReturnType<typeof setTimeout> | null = null;

	let app: AppController | null = null;
	let scene: EditorScene | null = null;
	let fileInput: HTMLInputElement | null = null;

	const npcAssets = PLANET_ASSETS.filter((asset) => asset.kind === 'npc');
	const propAssets = PLANET_ASSETS.filter((asset) => asset.kind === 'prop');
	const buildingAssets = PLANET_ASSETS.filter((asset) => asset.kind === 'building');
	const npcDecorations = $derived(
		draft ? draft.decorations.filter((decoration) => decoration.kind === 'npc') : []
	);
	const subdivisionOptions = Array.from(
		{ length: EDITABLE_SUBDIVISION_MAX - EDITABLE_SUBDIVISION_MIN + 1 },
		(_, index) => EDITABLE_SUBDIVISION_MIN + index
	);

	function flash(text: string): void {
		message = text;
		if (messageTimer) clearTimeout(messageTimer);
		messageTimer = setTimeout(() => {
			message = '';
			messageTimer = null;
		}, 2600);
	}

	async function openPlanet(planet: PlanetDefinition): Promise<void> {
		if (!app) return;
		status = 'loading';
		selected = null;
		dirty = false;
		// JSON clone instead of structuredClone: the library entries are Svelte
		// state proxies, which structuredClone cannot clone.
		const nextDraft = JSON.parse(JSON.stringify(planet)) as PlanetDefinition;
		draft = nextDraft;
		activeTerrainTool = null;
		activeBrush = null;

		// Pass the reactive draft itself, not the raw clone: terrain edits mutate
		// nested arrays, and the panel must read the same object the scene edits.
		const nextScene = new EditorScene(draft as PlanetDefinition);
		nextScene.onSelectionChange = (decoration) => {
			selected = decoration;
		};
		nextScene.onChange = () => {
			dirty = true;
		};
		nextScene.selectAsset(activeAssetKey);
		nextScene.selectTerrainTool(null);
		nextScene.selectBrush(null);

		try {
			const applied = await app.switchTo(nextScene);
			if (!applied) {
				nextScene.dispose();
				return;
			}
			scene = nextScene;
			status = 'ready';
		} catch (error) {
			console.error('Failed to open planet', error);
			nextScene.dispose();
			status = 'error';
		}
	}

	async function loadInitial(): Promise<void> {
		if (!app) return;
		library = listPlanets();
		const requested =
			typeof window !== 'undefined'
				? new URL(window.location.href).searchParams.get('planet')
				: null;
		const planet = (requested ? library.find((item) => item.id === requested) : null) ?? library[0];
		if (!planet) {
			const created = createEditablePlanet('我的星球');
			library = listPlanets();
			await openPlanet(created);
			return;
		}
		await openPlanet(planet);
	}

	function mountEditor(host: HTMLDivElement) {
		let cancelled = false;
		app = new AppController(host);
		if (import.meta.env.DEV) {
			(window as unknown as Record<string, unknown>).__planetEditor = {
				app,
				get scene() {
					return scene;
				},
				get draft() {
					return draft;
				}
			};
		}
		void Promise.resolve().then(() => {
			if (cancelled) return;
			void loadInitial();
		});
		return () => {
			cancelled = true;
			app?.dispose();
			app = null;
			scene = null;
		};
	}

	async function selectPlanet(id: string): Promise<void> {
		const planet = library.find((item) => item.id === id);
		if (planet) await openPlanet(planet);
	}

	async function handleNew(): Promise<void> {
		const name = window.prompt('新星球名称', '新星球');
		if (!name?.trim()) return;
		const planet = createEditablePlanet(name.trim());
		library = listPlanets();
		await openPlanet(planet);
		flash('已创建可编辑星球');
	}

	async function handleConvertToEditable(): Promise<void> {
		if (!draft || draft.base.kind === 'editable') return;
		const sampled = scene?.createEditableConversion() ?? null;
		draft.base = sampled ?? createEditableBase();
		draft.environment.background = '#18242b';
		draft.environment.sun.position = [14, 10, 8];
		dirty = true;
		const saved = savePlanet(draft);
		library = listPlanets();
		await openPlanet(saved);
		flash(
			sampled
				? '已按现世地形采样生成可编辑多边形星球'
				: '已转为可编辑低多边形星球'
		);
	}

	async function handleSubdivisionChange(value: number): Promise<void> {
		if (!draft || draft.base.kind !== 'editable') return;
		if (draft.base.subdivisions === value) return;
		draft.base.subdivisions = value;
		draft.base.levels = [];
		draft.base.brushes = [];
		// Tile indices changed; automatic modules no longer belong to a tile.
		draft.decorations = draft.decorations.filter((decoration) => !decoration.autoBrush);
		dirty = true;
		const saved = savePlanet(draft);
		library = listPlanets();
		await openPlanet(saved);
		flash(`已改为 ${value} 级细分`);
	}

	async function handleRegenerate(): Promise<void> {
		if (!draft || draft.base.kind !== 'editable') return;
		draft.base.seed = editableSeed();
		draft.base.levels = [];
		draft.base.brushes = [];
		// Automatic modules belong to the old tile topology.
		draft.decorations = draft.decorations.filter((decoration) => !decoration.autoBrush);
		dirty = true;
		const saved = savePlanet(draft);
		library = listPlanets();
		await openPlanet(saved);
		flash('已重新生成地形');
	}

	async function handleDuplicate(): Promise<void> {
		if (!draft) return;
		const copy = duplicatePlanet(draft.id);
		if (!copy) return;
		library = listPlanets();
		await openPlanet(copy);
		flash('已复制星球');
	}

	async function handleDelete(): Promise<void> {
		if (!draft) return;
		if (!window.confirm(`确定删除「${draft.name}」？`)) return;
		library = deletePlanet(draft.id);
		if (library[0]) await openPlanet(library[0]);
		flash('已删除');
	}

	function handleSave(): void {
		if (!draft) return;
		const saved = savePlanet(draft);
		// Keep the live draft/decoration objects: the scene holds references to
		// them. Only copy the store-owned timestamps.
		draft.createdAt = saved.createdAt;
		draft.updatedAt = saved.updatedAt;
		library = listPlanets();
		dirty = false;
		flash('已保存到星球库');
	}

	function handleExport(): void {
		if (!draft) return;
		const blob = new Blob([exportPlanet(draft)], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `${draft.name || 'planet'}.planet.json`;
		link.click();
		URL.revokeObjectURL(url);
	}

	async function handleImportFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const text = await file.text();
			const planet = importPlanet(text);
			library = listPlanets();
			await openPlanet(planet);
			flash('已导入星球');
		} catch (error) {
			console.error(error);
			flash('导入失败：不是有效的星球 JSON');
		} finally {
			input.value = '';
		}
	}

	function handlePlay(): void {
		if (!draft) return;
		handleSave();
		window.location.href = `/?mode=play&planet=${encodeURIComponent(draft.id)}`;
	}

	function selectAsset(key: string): void {
		activeAssetKey = key;
		activeTerrainTool = null;
		activeBrush = null;
		scene?.selectBrush(null);
		scene?.selectTerrainTool(null);
		scene?.selectAsset(key);
	}

	function selectTerrainTool(tool: 'raise' | 'lower' | null): void {
		activeTerrainTool = tool;
		activeBrush = null;
		activeAssetKey = '';
		scene?.selectBrush(null);
		scene?.selectAsset(null);
		scene?.selectTerrainTool(tool);
	}

	function selectBrush(brush: EditableBrushId | null): void {
		activeBrush = brush;
		activeTerrainTool = null;
		activeAssetKey = '';
		scene?.selectAsset(null);
		scene?.selectTerrainTool(null);
		scene?.selectBrush(brush);
	}

	function updateSelected(patch: Partial<PlanetDecoration>): void {
		if (!selected || !scene) return;
		scene.updateDecoration(selected.id, patch);
	}

	function removeSelected(): void {
		if (!selected || !scene) return;
		if (
			draft?.quest &&
			(selected.id === draft.quest.pickupDecorationId ||
				selected.id === draft.quest.deliveryDecorationId)
		) {
			delete draft.quest;
			flash('任务目标 NPC 已删除，送货任务也已移除');
		}
		scene.removeDecoration(selected.id);
		selected = null;
	}

	function applyEnvironment(): void {
		scene?.applyEnvironment();
		dirty = true;
	}

	function createQuest(): void {
		if (!draft) return;
		if (npcDecorations.length < 2) {
			flash('至少放置两个 NPC 才能创建送货任务');
			return;
		}
		const pickup = npcDecorations[0];
		const delivery = npcDecorations[1];
		draft.quest = {
			id: newId('quest'),
			title: '送货任务',
			itemLabel: '包裹',
			pickupDecorationId: pickup.id,
			deliveryDecorationId: delivery.id
		};
		dirty = true;
		flash('已创建送货任务，点击保存后生效');
	}

	function updateQuest(patch: Partial<PlanetQuestDefinition>): void {
		if (!draft?.quest) return;
		Object.assign(draft.quest, patch);
		dirty = true;
	}

	function removeQuest(): void {
		if (!draft) return;
		delete draft.quest;
		dirty = true;
	}

	function resetQuest(): void {
		if (!draft?.quest) return;
		resetQuestProgress(draft.id, draft.quest.id);
		flash('任务进度已重置');
	}

	function npcName(id: string): string {
		const decoration = draft?.decorations.find((item) => item.id === id);
		return decoration ? elementLabel(decoration.asset) : '已移除的 NPC';
	}

	function elementLabel(key: string): string {
		return getPlanetAsset(key)?.label ?? key;
	}
</script>

<div class="editor">
	<div class="scene" {@attach mountEditor}></div>

	<header class="topbar">
		<div class="brand">
			<span class="eyebrow">Planet Builder</span>
			<strong>星球编辑器</strong>
		</div>
		<div class="top-actions">
			<button type="button" onclick={handleNew}>新建</button>
			<button type="button" onclick={handleDuplicate} disabled={!draft}>复制</button>
			<button type="button" onclick={handleSave} disabled={!draft}>保存</button>
			<button type="button" onclick={handleExport} disabled={!draft}>导出</button>
			<button type="button" onclick={() => fileInput?.click()}>导入</button>
			<button type="button" class="primary" onclick={handlePlay} disabled={!draft}>
				试玩
			</button>
			<button type="button" class="danger" onclick={handleDelete} disabled={!draft}>
				删除
			</button>
		</div>
	</header>

	<aside class="left-panel">
		<section>
			<h2>星球库</h2>
			<ul class="planet-list">
				{#each library as planet (planet.id)}
					<li>
						<button
							type="button"
							class:active={draft?.id === planet.id}
							onclick={() => selectPlanet(planet.id)}
						>
							<span>{planet.name}</span>
							<small>{planet.decorations.length} 个实例</small>
						</button>
					</li>
				{/each}
			</ul>
		</section>

		<section>
			<h2>NPC</h2>
			<div class="asset-grid">
				{#each npcAssets as asset (asset.key)}
					<button
						type="button"
						class:active={activeAssetKey === asset.key}
						onclick={() => selectAsset(asset.key)}
					>
						{asset.label}
					</button>
				{/each}
			</div>
		</section>

		<section>
			<h2>道具</h2>
			<div class="asset-grid">
				{#each propAssets as asset (asset.key)}
					<button
						type="button"
						class:active={activeAssetKey === asset.key}
						onclick={() => selectAsset(asset.key)}
					>
						{asset.label}
					</button>
				{/each}
			</div>
		</section>

		{#if buildingAssets.length > 0}
			<section>
				<h2>建筑</h2>
				<div class="asset-grid">
					{#each buildingAssets as asset (asset.key)}
						<button
							type="button"
							class:active={activeAssetKey === asset.key}
							onclick={() => selectAsset(asset.key)}
						>
							{asset.label}
						</button>
					{/each}
				</div>
				<p class="muted">复用现世地形里的建筑批次，可放置和缩放。</p>
			</section>
		{/if}

		<section>
			<h2>地表笔刷</h2>
			<div class="asset-grid">
				{#each EDITABLE_BRUSHES as brush (brush.id)}
					<button
						type="button"
						class:active={activeBrush === brush.id}
						disabled={draft?.base.kind !== 'editable'}
						onclick={() => selectBrush(activeBrush === brush.id ? null : brush.id)}
					>
						{brush.label}
					</button>
				{/each}
			</div>
			<p class="muted">
				{#if draft?.base.kind === 'editable'}
					点击地块刷地表；城镇笔刷会按概率自动生成建筑模块。
				{:else}
					当前是烘焙星球，先转为可编辑。
				{/if}
			</p>
		</section>

		<section>
			<h2>地形</h2>
			<div class="asset-grid">
				<button
					type="button"
					class:active={activeTerrainTool === 'raise'}
					disabled={draft?.base.kind !== 'editable'}
					onclick={() => selectTerrainTool(activeTerrainTool === 'raise' ? null : 'raise')}
				>
					抬高地块
				</button>
				<button
					type="button"
					class:active={activeTerrainTool === 'lower'}
					disabled={draft?.base.kind !== 'editable'}
					onclick={() => selectTerrainTool(activeTerrainTool === 'lower' ? null : 'lower')}
				>
					压低地块
				</button>
			</div>
			<p class="muted">
				{#if draft?.base.kind === 'editable'}
					选择工具后点击地块即可升降；再次点击同一按钮退出。
				{:else}
					当前是烘焙星球，先在右侧“星球基底”转为可编辑。
				{/if}
			</p>
		</section>
	</aside>

	<aside class="right-panel">
		{#if draft}
			<section>
				<h2>星球基底</h2>
				{#if draft.base.kind === 'editable'}
					<p class="muted">
						可编辑多边形星球 · 种子 {draft.base.seed} · 细分 {draft.base.subdivisions}
					</p>
					<label>
						<span>细分</span>
						<select
							value={draft.base.subdivisions}
							onchange={(event) =>
								void handleSubdivisionChange(
									Number((event.currentTarget as HTMLSelectElement).value)
								)}
						>
							{#each subdivisionOptions as option (option)}
								<option value={option}>{option} 级</option>
							{/each}
						</select>
					</label>
					<button type="button" class="wide" onclick={handleRegenerate}>
						重新生成地形
					</button>
				{:else}
					<p class="muted">现世烘焙星球。转为可编辑后，可以点击地块自定义高度。</p>
					<button type="button" class="wide" onclick={handleConvertToEditable}>
						转为可编辑星球
					</button>
				{/if}
			</section>

			<section>
				<h2>送货任务</h2>
				{#if draft.quest}
					<label>
						<span>标题</span>
						<input
							type="text"
							value={draft.quest.title}
							oninput={(event) =>
								updateQuest({ title: (event.currentTarget as HTMLInputElement).value })}
						/>
					</label>
					<label>
						<span>物品</span>
						<input
							type="text"
							value={draft.quest.itemLabel}
							oninput={(event) =>
								updateQuest({ itemLabel: (event.currentTarget as HTMLInputElement).value })}
						/>
					</label>
					<label>
						<span>取件 NPC</span>
						<select
							value={draft.quest.pickupDecorationId}
							onchange={(event) =>
								updateQuest({
									pickupDecorationId: (event.currentTarget as HTMLSelectElement).value
								})}
						>
							{#if !npcDecorations.some((npc) => npc.id === draft!.quest!.pickupDecorationId)}
								<option value={draft.quest.pickupDecorationId}>
									{npcName(draft.quest.pickupDecorationId)}
								</option>
							{/if}
							{#each npcDecorations as npc (npc.id)}
								<option value={npc.id}>{elementLabel(npc.asset)}</option>
							{/each}
						</select>
					</label>
					<label>
						<span>送达 NPC</span>
						<select
							value={draft.quest.deliveryDecorationId}
							onchange={(event) =>
								updateQuest({
									deliveryDecorationId: (event.currentTarget as HTMLSelectElement).value
								})}
						>
							{#if !npcDecorations.some((npc) => npc.id === draft!.quest!.deliveryDecorationId)}
								<option value={draft.quest.deliveryDecorationId}>
									{npcName(draft.quest.deliveryDecorationId)}
								</option>
							{/if}
							{#each npcDecorations as npc (npc.id)}
								<option value={npc.id}>{elementLabel(npc.asset)}</option>
							{/each}
						</select>
					</label>
					<p class="muted">
						取件：{npcName(draft.quest.pickupDecorationId)} → 送达：{npcName(
							draft.quest.deliveryDecorationId
						)}
					</p>
					<button type="button" class="wide" onclick={resetQuest}>重置任务进度</button>
					<button type="button" class="danger wide" onclick={removeQuest}>移除任务</button>
				{:else}
					<p class="muted">
						放置至少两个 NPC 后，可以创建一个“取件 → 送达”的送货任务。
					</p>
					<button
						type="button"
						class="wide"
						disabled={npcDecorations.length < 2}
						onclick={createQuest}
					>
						创建送货任务
					</button>
				{/if}
			</section>

			<section>
				<h2>星球</h2>
				<label>
					<span>名称</span>
					<input
						type="text"
						value={draft.name}
						oninput={(event) => {
							draft!.name = (event.currentTarget as HTMLInputElement).value;
							dirty = true;
						}}
					/>
				</label>
				<label>
					<span>背景</span>
					<input
						type="color"
						value={draft.environment.background}
						oninput={(event) => {
							draft!.environment.background = (event.currentTarget as HTMLInputElement).value;
							applyEnvironment();
						}}
					/>
				</label>
				<label>
					<span>太阳颜色</span>
					<input
						type="color"
						value={draft.environment.sun.color}
						oninput={(event) => {
							draft!.environment.sun.color = (event.currentTarget as HTMLInputElement).value;
							applyEnvironment();
						}}
					/>
				</label>
				<label>
					<span>太阳强度</span>
					<input
						type="range"
						min="0"
						max="3"
						step="0.05"
						value={draft.environment.sun.intensity}
						oninput={(event) => {
							draft!.environment.sun.intensity = Number(
								(event.currentTarget as HTMLInputElement).value
							);
							applyEnvironment();
						}}
					/>
				</label>
			</section>
		{/if}

		<section>
			<h2>选中实例</h2>
			{#if selected}
				<p class="selection-name">{elementLabel(selected.asset)}</p>
				<label>
					<span>缩放</span>
					<input
						type="range"
						min="0.3"
						max="2"
						step="0.05"
						value={selected.scale}
						oninput={(event) =>
							updateSelected({
								scale: Number((event.currentTarget as HTMLInputElement).value)
							})}
					/>
				</label>
				<label>
					<span>朝向</span>
					<input
						type="range"
						min="-180"
						max="180"
						step="5"
						value={(selected.heading * 180) / Math.PI}
						oninput={(event) =>
							updateSelected({
								heading:
									(Number((event.currentTarget as HTMLInputElement).value) * Math.PI) /
									180
							})}
					/>
				</label>
				<button type="button" class="danger wide" onclick={removeSelected}>
					删除实例
				</button>
			{:else}
				<p class="muted">
					在左侧选择 NPC、道具或建筑，然后点击星球表面放置。点击已放置的实例可以选中。
				</p>
			{/if}
		</section>

		<section class="tips">
			<h2>提示</h2>
			<p class="muted">
				左键拖动旋转视角，滚轮缩放，右键平移。单击（不拖动）才会放置、选中、刷地表或升降地形。
			</p>
		</section>
	</aside>

	{#if status === 'loading'}
		<div class="loading">正在加载星球…</div>
	{:else if status === 'error'}
		<div class="loading error">星球加载失败</div>
	{/if}

	{#if message}
		<div class="toast">{message}</div>
	{/if}

	{#if dirty}
		<div class="dirty">未保存</div>
	{/if}

	<input
		bind:this={fileInput}
		type="file"
		accept=".json,application/json"
		hidden
		onchange={handleImportFile}
	/>
</div>

<style>
	.editor {
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: #0f1418;
		color: #e7edf1;
		font-family:
			Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif;
	}

	.scene {
		position: absolute;
		inset: 0;
	}

	.scene :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
	}

	.topbar {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		z-index: 4;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.7rem 1rem;
		background: rgb(12 17 21 / 0.86);
		border-bottom: 1px solid rgb(255 255 255 / 0.08);
		backdrop-filter: blur(10px);
	}

	.brand {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}

	.brand strong {
		font-size: 1rem;
		letter-spacing: 0.06em;
	}

	.eyebrow {
		font-size: 0.62rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: #8fa2ad;
	}

	.top-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	button {
		padding: 0.4rem 0.75rem;
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 0.45rem;
		background: rgb(255 255 255 / 0.06);
		color: inherit;
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
	}

	button:hover:not(:disabled) {
		background: rgb(255 255 255 / 0.12);
	}

	button:disabled {
		opacity: 0.4;
		cursor: default;
	}

	button.primary {
		border-color: #8f6f1d;
		background: #f2c230;
		color: #2d230b;
		font-weight: 600;
	}

	button.primary:hover:not(:disabled) {
		background: #f7cf4a;
	}

	button.danger {
		border-color: rgb(196 84 84 / 0.6);
		color: #f0b4b4;
	}

	button.wide {
		width: 100%;
		margin-top: 0.55rem;
	}

	.left-panel,
	.right-panel {
		position: absolute;
		top: 4.6rem;
		bottom: 1rem;
		z-index: 3;
		width: 15.5rem;
		padding: 0.9rem;
		overflow: auto;
		background: rgb(12 17 21 / 0.8);
		border: 1px solid rgb(255 255 255 / 0.08);
		border-radius: 0.7rem;
		backdrop-filter: blur(10px);
	}

	.left-panel {
		left: 1rem;
	}

	.right-panel {
		right: 1rem;
		width: 17rem;
	}

	section + section {
		margin-top: 1.1rem;
		padding-top: 0.9rem;
		border-top: 1px solid rgb(255 255 255 / 0.08);
	}

	h2 {
		margin: 0 0 0.55rem;
		font-size: 0.72rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: #94a7b2;
		font-weight: 600;
	}

	.planet-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}

	.planet-list button {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.15rem;
		text-align: left;
	}

	.planet-list button.active,
	.asset-grid button.active {
		border-color: #6fb7c6;
		background: rgb(111 183 198 / 0.22);
	}

	.planet-list small {
		font-size: 0.68rem;
		color: #8fa2ad;
	}

	.asset-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.35rem;
	}

	.asset-grid button {
		padding: 0.4rem 0.35rem;
		font-size: 0.78rem;
	}

	label {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		margin-bottom: 0.5rem;
		font-size: 0.8rem;
		color: #cfdae1;
	}

	input[type='text'] {
		flex: 1;
		min-width: 0;
		padding: 0.35rem 0.5rem;
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 0.4rem;
		background: rgb(0 0 0 / 0.25);
		color: inherit;
		font: inherit;
	}

	select {
		flex: 1;
		min-width: 0;
		padding: 0.35rem 0.5rem;
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 0.4rem;
		background: rgb(0 0 0 / 0.25);
		color: inherit;
		font: inherit;
	}

	input[type='color'] {
		width: 2.4rem;
		height: 1.6rem;
		padding: 0;
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 0.35rem;
		background: transparent;
	}

	input[type='range'] {
		flex: 1;
		min-width: 0;
		accent-color: #6fb7c6;
	}

	.selection-name {
		margin: 0 0 0.6rem;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.muted {
		margin: 0;
		font-size: 0.76rem;
		line-height: 1.5;
		color: #93a5b0;
	}

	.loading {
		position: absolute;
		left: 50%;
		top: 50%;
		z-index: 5;
		transform: translate(-50%, -50%);
		padding: 0.7rem 1.1rem;
		border-radius: 999px;
		background: rgb(10 14 18 / 0.9);
		font-size: 0.85rem;
	}

	.loading.error {
		color: #f0b4b4;
	}

	.toast {
		position: absolute;
		left: 50%;
		bottom: 1.4rem;
		z-index: 6;
		transform: translateX(-50%);
		padding: 0.55rem 1rem;
		border-radius: 999px;
		background: rgb(10 14 18 / 0.92);
		border: 1px solid rgb(255 255 255 / 0.12);
		font-size: 0.8rem;
	}

	.dirty {
		position: absolute;
		right: 18.5rem;
		top: 5.1rem;
		z-index: 6;
		padding: 0.25rem 0.6rem;
		border-radius: 999px;
		background: rgb(242 194 48 / 0.92);
		color: #2d230b;
		font-size: 0.7rem;
		font-weight: 600;
	}

	@media (max-width: 900px) {
		.left-panel,
		.right-panel {
			width: 12.5rem;
			font-size: 0.75rem;
		}
		.right-panel {
			width: 13.5rem;
		}
		.dirty {
			right: 15rem;
		}
	}
</style>
