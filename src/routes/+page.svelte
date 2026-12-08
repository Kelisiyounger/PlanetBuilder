<script lang="ts">
	import { replaceState } from '$app/navigation';
	import MessengerScene from '$lib/messenger/MessengerScene.svelte';
	import type { SceneMode } from '$lib/messenger/introAssets';
	import { i18n } from '$lib/i18n/i18n.svelte';
	import type { MessageKey } from '$lib/i18n/messages';

	const sceneModes: SceneMode[] = ['intro', 'gameplay', 'npcs', 'walk', 'play', 'game'];
	const debugOnlyModes = new Set<SceneMode>(['intro', 'gameplay', 'npcs', 'walk']);

	function isSceneMode(value: string | null): value is SceneMode {
		return value !== null && (sceneModes as string[]).includes(value);
	}

	/** Default to the unified `game` flow; honour `?mode=` and `?planet=` deep links. */
	function readInitialMode(): SceneMode {
		if (typeof window === 'undefined') return 'game';
		const params = new URL(window.location.href).searchParams;
		const value = params.get('mode');
		if (isSceneMode(value)) return value;
		if (params.get('planet')) return 'play';
		return 'game';
	}

	let sceneMode = $state<SceneMode>(readInitialMode());
	let devDrawerOpen = $state<boolean>(debugOnlyModes.has(readInitialMode()));

	function readPlanetId(): string | null {
		if (typeof window === 'undefined') return null;
		return new URL(window.location.href).searchParams.get('planet');
	}

	const planetId = readPlanetId();

	function selectMode(next: SceneMode): void {
		sceneMode = next;
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		url.searchParams.set('mode', next);
		replaceState(url, {});
	}

	// Keyed by SceneMode, so adding a mode without a description stays a compile error.
	const modeDescriptionKeys: Record<SceneMode, MessageKey> = {
		intro: 'mode.intro.description',
		gameplay: 'mode.gameplay.description',
		npcs: 'mode.npcs.description',
		walk: 'mode.walk.description',
		play: 'mode.play.description',
		game: 'mode.game.description'
	};
</script>

<svelte:head>
	<title>{i18n.t('meta.title')}</title>
	<meta name="description" content={i18n.t('meta.description')} />
</svelte:head>

<main id="app" class="messenger-app">
	<MessengerScene mode={sceneMode} {planetId} />
	<header class="messenger-overlay">
		<p class="eyebrow">{i18n.t('header.eyebrow')}</p>
		<h1>Messenger</h1>
		<p class="lede">{i18n.t(modeDescriptionKeys[sceneMode])}</p>

		<div class="primary-actions">
			{#if sceneMode === 'play'}
				<button type="button" class="action-secondary" onclick={() => selectMode('game')}>
					{i18n.t('nav.game')}
				</button>
			{:else}
				<button type="button" class="action-secondary" onclick={() => selectMode('play')}>
					{i18n.t('nav.present')}
				</button>
			{/if}
			<a class="action-primary" href="/editor">{i18n.t('nav.workshop')}</a>
		</div>

		<details class="dev-modes" bind:open={devDrawerOpen}>
			<summary>{i18n.t('nav.devModes')}</summary>
			<div class="mode-toggle" role="group" aria-label={i18n.t('mode.group')}>
				<button
					type="button"
					class:active={sceneMode === 'game'}
					onclick={() => selectMode('game')}
				>
					{i18n.t('mode.game.label')}
				</button>
				<button
					type="button"
					class:active={sceneMode === 'play'}
					onclick={() => selectMode('play')}
				>
					{i18n.t('mode.play.label')}
				</button>
				<button
					type="button"
					class:active={sceneMode === 'intro'}
					onclick={() => selectMode('intro')}
				>
					{i18n.t('mode.intro.label')}
				</button>
				<button
					type="button"
					class:active={sceneMode === 'gameplay'}
					onclick={() => selectMode('gameplay')}
				>
					{i18n.t('mode.gameplay.label')}
				</button>
				<button
					type="button"
					class:active={sceneMode === 'npcs'}
					onclick={() => selectMode('npcs')}
				>
					{i18n.t('mode.npcs.label')}
				</button>
				<button
					type="button"
					class:active={sceneMode === 'walk'}
					onclick={() => selectMode('walk')}
				>
					{i18n.t('mode.walk.label')}
				</button>
			</div>
		</details>
	</header>
	<footer class="messenger-attribution">
		<!-- Each sentence is split into fragments around the anchors so both languages can
		     reword freely without touching the hrefs. The boundary spaces live inside the
		     catalog strings, so expressions and tags must stay adjacent -- no line breaks. -->
		<p>
			{i18n.t('attr.p1.a')}<a href="https://messenger.abeto.co/" target="_blank" rel="noopener noreferrer">messenger.abeto.co</a>{i18n.t('attr.p1.b')}<a href="https://abeto.co/" target="_blank" rel="noopener noreferrer">abeto</a>{i18n.t('attr.p1.c')}
		</p>
		<p>
			{i18n.t('attr.p2.a')}<strong>{i18n.t('attr.p2.strong')}</strong>{i18n.t('attr.p2.b')}<a href="https://github.com/arafays/messenger-copy/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">{i18n.t('attr.p2.mit')}</a>{i18n.t('attr.p2.c')}<a href="https://github.com/arafays/messenger-copy/blob/main/ATTRIBUTION.md" target="_blank" rel="noopener noreferrer">{i18n.t('attr.p2.attribution')}</a>
		</p>
	</footer>
</main>

<style>
	.messenger-app {
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: #fff;
	}

	.messenger-overlay {
		position: absolute;
		top: 1.5rem;
		left: 1.5rem;
		z-index: 2;
		max-width: 18.5rem;
		padding: 1rem 1.1rem;
		border-radius: 0.9rem;
		background: rgb(255 255 255 / 0.84);
		backdrop-filter: blur(10px);
		box-shadow: 0 10px 30px rgb(20 32 40 / 0.12);
	}

	.eyebrow {
		margin: 0 0 0.35rem;
		font-size: 0.72rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: #6b7a82;
	}

	h1 {
		margin: 0;
		font-size: 1.55rem;
		line-height: 1.1;
		color: #1f2a30;
	}

	.lede {
		margin: 0.5rem 0 0;
		font-size: 0.88rem;
		line-height: 1.45;
		color: #4d5c64;
	}

	.primary-actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.85rem;
	}

	.action-primary,
	.action-secondary {
		flex: 1 1 0;
		padding: 0.5rem 0.65rem;
		border-radius: 0.55rem;
		font-size: 0.82rem;
		font-weight: 600;
		text-align: center;
		text-decoration: none;
		cursor: pointer;
		transition: background 120ms ease, border-color 120ms ease;
	}

	.action-primary {
		border: 1px solid #2f5f78;
		background: #2f5f78;
		color: #fff;
	}

	.action-primary:hover {
		background: #3a718d;
	}

	.action-secondary {
		border: 1px solid #b9c7cf;
		background: #fff;
		color: #263943;
	}

	.action-secondary:hover {
		border-color: #7c96a4;
		background: #f4f8fa;
	}

	.dev-modes {
		margin-top: 0.75rem;
		padding-top: 0.65rem;
		border-top: 1px solid rgb(160 178 188 / 0.45);
	}

	.dev-modes summary {
		font-size: 0.76rem;
		letter-spacing: 0.04em;
		color: #5b6d76;
		cursor: pointer;
		user-select: none;
	}

	.dev-modes summary:hover {
		color: #25363f;
	}

	.mode-toggle {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin-top: 0.55rem;
	}

	.mode-toggle button {
		flex: 1 1 calc(50% - 0.4rem);
		min-width: 4.5rem;
		padding: 0.4rem 0.55rem;
		border: 1px solid #c8d2d8;
		border-radius: 0.5rem;
		background: #fff;
		color: #42515a;
		font-size: 0.78rem;
		cursor: pointer;
		transition: background 120ms ease, border-color 120ms ease;
	}

	.mode-toggle button:hover {
		border-color: #9aabb4;
	}

	.mode-toggle button.active {
		border-color: #5a6d78;
		background: #eef3f6;
		color: #1f2a30;
		font-weight: 600;
	}

	.messenger-attribution {
		position: absolute;
		right: 1.25rem;
		bottom: 1.25rem;
		z-index: 2;
		max-width: 21rem;
		padding: 0.7rem 0.9rem;
		border-radius: 0.75rem;
		background: rgb(255 255 255 / 0.82);
		backdrop-filter: blur(10px);
		box-shadow: 0 8px 24px rgb(20 32 40 / 0.1);
		font-size: 0.76rem;
		line-height: 1.45;
		color: #4d5c64;
	}

	.messenger-attribution p {
		margin: 0;
	}

	.messenger-attribution p + p {
		margin-top: 0.4rem;
	}

	.messenger-attribution a {
		color: #2f5f78;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.messenger-attribution a:hover {
		color: #1f2a30;
	}
</style>
