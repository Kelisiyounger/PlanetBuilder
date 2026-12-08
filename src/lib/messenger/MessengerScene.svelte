<script lang="ts">
	import type { AppController } from '$lib/app/AppController';
	import type { SceneHost } from '$lib/app/SceneHost';
	import QuestOverlay from '$lib/gameplay/QuestOverlay.svelte';
	import { i18n } from '$lib/i18n/i18n.svelte';
	import type { MessageKey } from '$lib/i18n/messages';
	import type { PlanetDefinition } from '$lib/planets/types';
	import type { SceneMode } from './introAssets';

	// One key per mode rather than interpolating `mode` into a sentence: English and
	// Chinese need different spacing around the mode name, and this keeps the raw
	// internal id ("npcs") out of user-visible text.
	const sceneLoadingKeys: Record<SceneMode, MessageKey> = {
		intro: 'scene.loading.intro',
		gameplay: 'scene.loading.gameplay',
		npcs: 'scene.loading.npcs',
		walk: 'scene.loading.walk',
		play: 'scene.loading.play',
		game: 'scene.loading.game'
	};

	let { mode = 'intro', planetId = null }: { mode?: SceneMode; planetId?: string | null } =
		$props();

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	// Pointer lock has no visual affordance of its own, so walk mode shows a hint
	// until the user clicks.
	let pointerLocked = $state(false);
	// The `game` mode runs intro → present inside one renderer.
	let gameStarted = $state(false);
	let gamePhase = $state<'intro' | 'present'>('intro');

	let controller = $state.raw<AppController | null>(null);

	function mountWebGL(host: HTMLDivElement) {
		let app: AppController | null = null;
		let cancelled = false;

		void import('$lib/app/AppController').then(({ AppController }) => {
			if (cancelled) return;
			app = new AppController(host, {
				onPointerLockChange: (locked) => (pointerLocked = locked)
			});
			controller = app;
			if (import.meta.env.DEV) {
				(window as unknown as Record<string, unknown>).__messengerApp = app;
			}
		});

		return () => {
			cancelled = true;
			controller = null;
			app?.dispose();
			app = null;
		};
	}

	async function createScene(target: SceneMode, phase: 'intro' | 'present'): Promise<SceneHost> {
		if (target === 'gameplay') {
			const { GameplayScene } = await import('$lib/scenes/GameplayScene');
			return new GameplayScene();
		}
		if (target === 'npcs') {
			const { NpcGalleryScene } = await import('$lib/scenes/NpcGalleryScene');
			return new NpcGalleryScene();
		}
		if (target === 'walk' || target === 'play' || (target === 'game' && phase === 'present')) {
			const { PresentScene } = await import('$lib/scenes/PresentScene');
			let planet: PlanetDefinition | undefined;
			if (target !== 'walk' && planetId) {
				const { getPlanet } = await import('$lib/planets/planetStore');
				planet = getPlanet(planetId) ?? undefined;
			}
			return new PresentScene(target === 'walk' ? 'intro' : 'present', planet);
		}
		const { IntroScene } = await import('$lib/scenes/IntroScene');
		return new IntroScene({ showTitle: target === 'game' });
	}

	async function showScene(app: AppController, target: SceneMode, phase: 'intro' | 'present') {
		status = 'loading';
		try {
			const scene = await createScene(target, phase);
			const applied = await app.switchTo(scene);
			if (applied) status = 'ready';
		} catch (error) {
			console.error('Failed to load messenger scene', error);
			status = 'error';
		}
	}

	// Mode switches reuse the same renderer: the effect only swaps the hosted scene.
	$effect(() => {
		const app = controller;
		const target = mode;
		if (!app) return;
		gameStarted = false;
		gamePhase = 'intro';
		pointerLocked = false;
		void showScene(app, target, 'intro');
	});

	function startGame() {
		const app = controller;
		if (!app || gameStarted || status !== 'ready') return;
		gameStarted = true;
		gamePhase = 'present';
		void showScene(app, 'game', 'present');
	}
</script>

<div
	id="webgl"
	{@attach mountWebGL}
	class="messenger-canvas"
	aria-label={i18n.t('scene.label')}
>
	{#if status === 'loading'}
		<p class="status">
			{i18n.t(
				mode === 'game' && gamePhase === 'present'
					? 'scene.loading.play'
					: sceneLoadingKeys[mode]
			)}
		</p>
	{:else if status === 'error'}
		<p class="status error">{i18n.t('scene.error')}</p>
	{:else if (mode === 'walk' || mode === 'play' || (mode === 'game' && gameStarted)) && !pointerLocked}
		<p class="status hint">{i18n.t('walk.hint')}</p>
	{/if}

	{#if mode === 'game' && status === 'ready' && !gameStarted}
		<button class="begin" type="button" onclick={startGame}>
			{i18n.t('game.begin')}
		</button>
	{/if}

	<QuestOverlay />
</div>

<style>
	.messenger-canvas {
		display: block;
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: hidden;
	}

	.messenger-canvas :global(canvas) {
		display: block;
		width: 100%;
		height: 100%;
	}

	.status {
		position: absolute;
		left: 50%;
		top: 50%;
		z-index: 1;
		margin: 0;
		transform: translate(-50%, -50%);
		padding: 0.65rem 0.9rem;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.88);
		color: #42515a;
		font-size: 0.9rem;
		pointer-events: none;
	}

	.status.error {
		color: #8a2f2f;
	}

	.status.hint {
		top: auto;
		bottom: 1.35rem;
		transform: translateX(-50%);
		max-width: calc(100vw - 3rem);
		color: #2f5f78;
		background: rgb(255 255 255 / 0.9);
		backdrop-filter: blur(8px);
		box-shadow: 0 6px 20px rgb(20 32 40 / 0.12);
		font-size: 0.8rem;
		text-align: center;
	}

	.begin {
		position: absolute;
		left: 50%;
		bottom: 9%;
		z-index: 3;
		transform: translateX(-50%);
		padding: 0.55rem 1.7rem;
		border: 2px solid #8f6f1d;
		border-radius: 0.4rem;
		background: #f2c230;
		color: #3b2d0d;
		font: inherit;
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: 0.18em;
		cursor: pointer;
		box-shadow: 0 4px 0 #b18a18;
	}

	.begin:hover {
		background: #f7cf4a;
	}

	.begin:active {
		transform: translateX(-50%) translateY(2px);
		box-shadow: 0 2px 0 #b18a18;
	}

</style>
