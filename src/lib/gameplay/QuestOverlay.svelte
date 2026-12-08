<script lang="ts">
	import { interaction } from './interaction.svelte';
</script>

{#if interaction.snapshot.questTitle}
	<aside class="quest-tracker" aria-live="polite">
		<p class="eyebrow">当前任务</p>
		<strong>{interaction.snapshot.questTitle}</strong>
		<p>{interaction.snapshot.questStep ?? ''}</p>
	</aside>
{/if}

{#if interaction.snapshot.dialogue}
	<div class="dialogue" role="status" aria-live="polite">
		{#if interaction.snapshot.speaker}
			<p class="speaker">{interaction.snapshot.speaker}</p>
		{/if}
		<p>{interaction.snapshot.dialogue}</p>
		<small>按 E 继续</small>
	</div>
{:else if interaction.snapshot.prompt && interaction.snapshot.nearbyName}
	<div class="prompt" role="status">
		<strong>{interaction.snapshot.nearbyName}</strong>
		<span>{interaction.snapshot.prompt}</span>
	</div>
{/if}

<style>
	.eyebrow {
		margin: 0 0 0.25rem;
		font-size: 0.62rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: #8fa2ad;
	}

	.quest-tracker {
		position: absolute;
		top: 1.5rem;
		right: 1.5rem;
		z-index: 4;
		max-width: 17rem;
		padding: 0.7rem 0.9rem;
		border: 1px solid rgb(255 255 255 / 0.14);
		border-radius: 0.65rem;
		background: rgb(16 25 31 / 0.82);
		backdrop-filter: blur(10px);
		color: #e7edf1;
		font-size: 0.78rem;
		line-height: 1.45;
		pointer-events: none;
	}

	.quest-tracker strong {
		display: block;
		font-size: 0.86rem;
	}

	.quest-tracker p {
		margin: 0.2rem 0 0;
		color: #c5d2da;
	}

	.prompt,
	.dialogue {
		position: absolute;
		left: 50%;
		z-index: 5;
		transform: translateX(-50%);
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 0.7rem;
		background: rgb(16 25 31 / 0.9);
		backdrop-filter: blur(12px);
		color: #eef4f7;
		pointer-events: none;
	}

	.prompt {
		bottom: 16%;
		display: flex;
		gap: 0.55rem;
		align-items: baseline;
		padding: 0.55rem 0.9rem;
		font-size: 0.82rem;
	}

	.prompt strong {
		color: #f2c230;
	}

	.prompt span {
		color: #cbd7de;
	}

	.dialogue {
		bottom: 10%;
		width: min(32rem, calc(100% - 3rem));
		padding: 0.85rem 1rem;
		font-size: 0.88rem;
		line-height: 1.55;
	}

	.dialogue p {
		margin: 0;
	}

	.dialogue .speaker {
		margin-bottom: 0.3rem;
		color: #f2c230;
		font-weight: 600;
	}

	.dialogue small {
		display: block;
		margin-top: 0.55rem;
		color: #8fa2ad;
		font-size: 0.72rem;
	}
</style>
