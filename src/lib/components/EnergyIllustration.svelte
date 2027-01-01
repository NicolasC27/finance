<script lang="ts">
	/**
	 * Header vignette for the Énergie page: a house façade fed by an overhead line (two birds perched on
	 * it) through a Linky-style meter cabinet (left) and, optionally, a buried gas pipe into a gas meter
	 * cabinet (right), a tree closing the scene. Windows glow with the period's consumption level; the
	 * ground line under the house doubles as the electricity / gas share bar. With `hour` the sky band
	 * follows the local time (dawn, day, dusk, night with stars and moon) around the day's `sunrise`
	 * and `sunset` (hours; 6.5 and 20 when unknown), a small sun rises from the ground on the east
	 * (right), crosses to the west (left) and the house casts its shadow away from it; with gas the
	 * chimney smokes when it is cold enough to heat (`outdoorC`), a light wisp when the temperature
	 * is unknown. Drawn for an 80 px height. Theme tokens only,
	 * hand-drawn SVG, no file, no brand artwork. Decorative: hidden from screen readers (the page title
	 * already names it, the figures are in the cards).
	 */
	let {
		electricityShare = null,
		level = 0.5,
		gas = true,
		hour = null,
		outdoorC = null,
		sunrise = 6.5,
		sunset = 20
	}: { electricityShare?: number | null; level?: number; gas?: boolean; hour?: number | null; outdoorC?: number | null; sunrise?: number; sunset?: number } = $props();

	const u = $props.id();
	const clamp = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
	const trap = (h: number, a: number, b: number, c: number, d: number) => (h <= a || h >= d ? 0 : h < b ? (h - a) / (b - a) : h <= c ? 1 : (d - h) / (d - c));
	const RISE = $derived(Number.isFinite(sunrise) ? sunrise : 6.5);
	const SET = $derived(Number.isFinite(sunset) && sunset > RISE + 2 ? sunset : RISE + 13.5);
	const h = $derived(hour == null || !Number.isFinite(hour) ? null : ((hour % 24) + 24) % 24);
	const sky = $derived(
		h == null
			? null
			: {
					dawn: trap(h, RISE - 1.5, RISE + 0.5, RISE + 0.5, RISE + 3),
					day: trap(h, RISE + 0.5, RISE + 3.5, SET - 3, SET),
					dusk: trap(h, SET - 2.5, SET, SET, SET + 1.5),
					night: 1 - trap(h, RISE - 1.5, RISE, SET, SET + 1.5)
				}
	);
	const night = $derived(sky?.night ?? 0);
	const arc = $derived(h == null ? 0.5 : (h - RISE) / (SET - RISE));
	const sunUp = $derived(h != null && arc > 0 && arc < 1);
	const sun = $derived({ x: 188 + 212 * Math.cos(Math.PI * arc), y: 64 - 62 * Math.sin(Math.PI * arc) });
	const cast = $derived(h == null ? 0 : -Math.cos(Math.PI * arc));
	const glow = $derived(Math.min(1, 0.12 + clamp(level) * 0.78 + night * 0.18));
	const smoke = $derived(!gas ? 0 : outdoorC == null || !Number.isFinite(outdoorC) ? 1 : outdoorC > 15 ? 0 : outdoorC >= 5 ? 1 : 2);
	const share = $derived(electricityShare == null ? null : clamp(electricityShare));
	const split = $derived(share == null ? 0 : 104 + share * 182);
	const WIRE = 'M -30 22 Q 4 31 34 17 M 46 17 Q 88 30 126 41';
	const FLAME = 'M 0 -6 C 3 -2.4 4.2 0.8 2.6 3.4 C 1.6 4.8 -1.6 4.8 -2.6 3.4 C -4 1 -1.4 -1.2 0 -6 Z';
	const BIRD = 'M -4.6 -1.2 L -2 -2.2 C -1.6 -3.8 0.6 -4.4 1.8 -3.6 C 2.4 -5 4.2 -5 4.4 -3.8 L 5.6 -3.4 L 4.2 -3 C 3.8 -1.4 2.4 -0.2 0 -0.2 C -1.6 -0.2 -2.4 -0.6 -4.6 -1.2 Z';
	const MOON = 'M 0 -4.4 A 4.4 4.4 0 1 0 0 4.4 A 3 4.4 0 1 1 0 -4.4 Z';
	const TILES = [14, 20, 26];
	const PLUME = 'M 210 9 C 208 5.5 210.5 3 214 2.6 C 216 -0.4 222 -1 225 1 C 228 -1.6 235 -1.4 238 0.8 C 242 -0.6 249 0.4 250.5 3.4 C 251.5 6 247 7.6 242.5 6.6 C 238.5 8.6 231.5 8.2 228.5 6.2 C 224.5 8 219 7.6 216.5 6 C 214.5 7.4 213.5 8.6 213 10 Z';
	const LAYERS = [
		{ k: 'dawn', stops: [[0.3, 0], [1, 0.42]] },
		{ k: 'day', stops: [[0, 0.08], [1, 0.22]] },
		{ k: 'dusk', stops: [[0.2, 0.04], [1, 0.46]] },
		{ k: 'night', stops: [[0, 0.42], [1, 0.26]] }
	] as const;
	const STARS = [[-12, 9], [18, 4], [96, 7], [146, 3], [266, 8], [296, 2.5], [408, 6]];
</script>

<svg class="energy-art" viewBox="-30 0 460 72" width="100%" height="100%" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
	<defs>
		<linearGradient id="{u}wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color: var(--surface)" /><stop offset="1" style="stop-color: var(--surface-2)" /></linearGradient>
		<linearGradient id="{u}roof" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color: var(--text-secondary)" stop-opacity="0.75" /><stop offset="1" style="stop-color: var(--text-secondary)" stop-opacity="0.45" /></linearGradient>
		<linearGradient id="{u}ground" x1="0" y1="0" x2="1" y2="0">
			<stop offset="0" style="stop-color: var(--text)" stop-opacity="0" />
			<stop offset="0.2" style="stop-color: var(--text)" stop-opacity="0.22" />
			<stop offset="0.8" style="stop-color: var(--text)" stop-opacity="0.22" />
			<stop offset="1" style="stop-color: var(--text)" stop-opacity="0" />
		</linearGradient>
		<radialGradient id="{u}halo"><stop offset="0" style="stop-color: var(--glow)" stop-opacity="0.55" /><stop offset="1" style="stop-color: var(--glow)" stop-opacity="0" /></radialGradient>
		<radialGradient id="{u}sky" cx="0.5" cy="0.7" r="0.6"><stop offset="0" style="stop-color: var(--accent)" stop-opacity="0.1" /><stop offset="1" style="stop-color: var(--accent)" stop-opacity="0" /></radialGradient>
		<radialGradient id="{u}shade"><stop offset="0" style="stop-color: var(--text)" stop-opacity="0.36" /><stop offset="1" style="stop-color: var(--text)" stop-opacity="0" /></radialGradient>
		<linearGradient id="{u}plume" x1="0" y1="0" x2="1" y2="0"><stop offset="0" style="stop-color: var(--text-secondary)" stop-opacity="0.34" /><stop offset="1" style="stop-color: var(--text-secondary)" stop-opacity="0.04" /></linearGradient>
		<linearGradient id="{u}flame" x1="0" y1="1" x2="0" y2="0"><stop offset="0" style="stop-color: var(--accent)" /><stop offset="0.55" style="stop-color: var(--amber)" /><stop offset="1" style="stop-color: var(--glow)" /></linearGradient>
		{#each LAYERS as l (l.k)}
			<linearGradient id="{u}{l.k}" x1="0" y1="0" x2="0" y2="1">
				{#each l.stops as [o, a] (o)}<stop offset={o} style="stop-color: var(--{l.k})" stop-opacity={a} />{/each}
			</linearGradient>
		{/each}
		<radialGradient id="{u}edge" gradientUnits="userSpaceOnUse" cx="200" cy="60" r="230" gradientTransform="translate(0 42) scale(1 0.3)"><stop offset="0.5" stop-color="#fff" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></radialGradient>
		<mask id="{u}fade"><rect x="-30" y="0" width="460" height="64" fill="url(#{u}edge)" /></mask>
	</defs>

	<!-- Sky band tinted by the hour, stars and moon at night, the sun low on its arc -->
	{#if sky}
		<g mask="url(#{u}fade)">
			{#each LAYERS as l (l.k)}
				{#if sky[l.k] > 0.01}<rect x="-30" y="0" width="460" height="64" fill="url(#{u}{l.k})" opacity={sky[l.k]} />{/if}
			{/each}
		</g>
		{#if night > 0.05}
			{#each STARS as [x, y] (x)}<circle cx={x} cy={y} r="0.85" class="star" opacity={night * 0.8} />{/each}
			<path d={MOON} transform="translate(372 11)" class="moon" opacity={night} />
		{/if}
		{#if sunUp}
			<circle cx={sun.x} cy={sun.y} r="7" fill="url(#{u}halo)" />
			<circle cx={sun.x} cy={sun.y} r="3.2" class="sun" />
		{/if}
	{:else}
		<ellipse cx="200" cy="44" rx="170" ry="40" fill="url(#{u}sky)" />
	{/if}
	<ellipse cx="188" cy="44" rx="70" ry="26" fill="url(#{u}halo)" opacity={glow * 0.8} />

	<!-- Grid pole and overhead line with the travelling current pulse, two birds on the wire -->
	<path d="M 40 15 V 64 M 31 17 H 49 M 36 22 L 40 26 L 44 22" class="ink" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" />
	<circle cx="34" cy="17" r="1.5" class="solid" /><circle cx="46" cy="17" r="1.5" class="solid" />
	<path d={WIRE} class="wire" fill="none" />
	<path d={WIRE} class="pulse" fill="none" pathLength="100" />
	<path d={BIRD} transform="translate(70.4 24.4)" class="bird" />
	<path d={BIRD} transform="translate(84 28.7) scale(-0.9 0.9)" class="bird" />

	<!-- Façade cabinet with the Linky-style meter: LCD, status LED, terminal cover -->
	<rect x="116" y="39" width="22" height="25" rx="2" class="cabinet" />
	<rect x="119.5" y="42" width="15" height="19" rx="3" class="linky" />
	<rect x="121.8" y="44.6" width="10.4" height="5" rx="0.9" class="lcd" />
	<path d="M 123.2 47.2 H 129.2" class="lcd-ink" />
	<circle cx="130.4" cy="52.6" r="1" class="screen" />
	<path d="M 119.5 56 L 134.5 54.6" class="seam" />
	<path d="M 138 57 H 150" class="wire" fill="none" />

	<!-- Sun shadow on the ground (long westward at dawn, short at noon, long eastward at dusk) -->
	{#if h == null || sunUp}
		<ellipse cx={188 + cast * 48} cy="66" rx={44 + Math.abs(cast) * 48} ry="3.6" fill="url(#{u}shade)" />
	{/if}

	<!-- House, its chimney smoking when it is cold outside -->
	<rect x="207" y="11" width="8" height="16" class="chimney" />
	<path d="M 206 11 H 216" class="ink-line" />
	{#if smoke}
		<g class="smoke">
			{#if smoke === 1}
				<path d="M 211 9 C 207 6 214 4 210 1 M 214 8 C 219 5 212 3 217 0" class="wisp" fill="none" />
			{:else}
				<path d="M 211 9 C 207 6 213 4 211 1" class="wisp thick" fill="none" />
				<path d={PLUME} fill="url(#{u}plume)" />
			{/if}
		</g>
	{/if}
	<rect x="150" y="30" width="76" height="34" fill="url(#{u}wall)" class="ink-line" />
	<path d="M 141 33 L 188 6 L 235 33 Z" fill="url(#{u}roof)" class="ink-line" stroke-linejoin="round" />
	{#each TILES as y (y)}
		<path d="M {188 - (y - 6) * 1.74 + 3} {y} H {188 + (y - 6) * 1.74 - 3}" class="tile" />
	{/each}
	<circle cx="188" cy="21" r="3" class="pane" />
	<circle cx="188" cy="21" r="3" class="lit" fill-opacity={glow * 0.8} />
	{#each [158, 202] as x (x)}
		<rect x={x} y="38" width="16" height="13" rx="0.8" class="pane" />
		<rect x={x} y="38" width="16" height="13" rx="0.8" class="lit" fill-opacity={glow} />
		<path d="M {x + 8} 38 V 51 M {x} 44.5 H {x + 16}" class="mullion" />
		<path d="M {x - 1.5} 52 H {x + 17.5}" class="sill" />
	{/each}
	<rect x="182" y="45" width="12" height="19" rx="1" class="door" />
	<circle cx="191.5" cy="55" r="0.8" class="solid" />
	<path d="M 179.5 64 H 196.5" class="sill" />

	{#if gas}
		<!-- Buried gas pipe into the gas meter cabinet with its counter drums and flame -->
		<path d="M 430 69 H 258 V 64" class="pipe" fill="none" />
		<path d="M 244 58 H 226" class="pipe" fill="none" />
		<rect x="241" y="44" width="21" height="20" rx="2" class="cabinet" />
		<rect x="244" y="47" width="15" height="10" rx="1.2" class="meter" />
		<rect x="245.6" y="49.4" width="11.8" height="3.4" rx="0.5" class="dial" />
		{#each [248.6, 251.5, 254.4] as x (x)}<path d="M {x} 49.4 V 52.8" class="drum" />{/each}
		<path d={FLAME} transform="translate(251.5 61) scale(0.6)" fill="url(#{u}flame)" />
	{/if}

	<!-- Tree closing the scene -->
	<path d="M 330 64 V 50 M 330 56 L 325 51 M 330 54 L 335 49" class="trunk" fill="none" />
	<circle cx="324" cy="44" r="8" class="leaf" />
	<circle cx="336" cy="43" r="9" class="leaf" />
	<circle cx="330" cy="35" r="9.5" class="leaf" />
	<circle cx="327" cy="33" r="3.5" class="leaf-light" />

	<!-- Ground line; under the house it becomes the electricity / gas share bar -->
	<rect x="-30" y="63.5" width="460" height="1" fill="url(#{u}ground)" />
	{#if share != null}
		{#if share > 0}<path d="M 104 64 H {split}" class="bar elec" />{/if}
		{#if share < 1}<path d="M {split} 64 H 286" class="bar gas" />{/if}
	{/if}
</svg>

<style>
	.energy-art {
		display: block;
		overflow: visible;
		--glow: color-mix(in srgb, var(--amber) 45%, #ffd27a);
		--leaf: color-mix(in srgb, var(--surface-2) 45%, #6f9a5c);
		--lime: var(--linky-lime);
		--dawn: color-mix(in srgb, var(--amber) 30%, #ffb47c);
		--day: color-mix(in srgb, var(--surface-2) 40%, color-mix(in srgb, var(--accent) 20%, #9cc6ea));
		--dusk: color-mix(in srgb, var(--amber) 38%, #f08ca4);
		--night: color-mix(in srgb, var(--surface-2) 45%, #233366);
	}
	.ink { stroke: var(--text-secondary); }
	.ink-line { stroke: var(--text); stroke-opacity: 0.3; stroke-width: 1; }
	.solid { fill: var(--text-secondary); }
	.wire { stroke: var(--text-secondary); stroke-opacity: 0.7; stroke-width: 1.1; }
	.pulse {
		stroke: var(--accent);
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-dasharray: 6 94;
		animation: current 3.6s linear infinite;
	}
	.bird { fill: var(--text-secondary); opacity: 0.85; }
	.cabinet { fill: var(--surface-2); stroke: var(--text); stroke-opacity: 0.28; }
	.linky { fill: var(--lime); stroke: var(--text); stroke-opacity: 0.35; }
	.lcd { fill: var(--linky-lcd); stroke: var(--text); stroke-opacity: 0.3; stroke-width: 0.5; }
	.lcd-ink { stroke: var(--text); stroke-opacity: 0.55; stroke-width: 1.4; stroke-dasharray: 1.4 0.6; }
	.seam { stroke: var(--text); stroke-opacity: 0.25; stroke-width: 0.6; }
	.meter { fill: var(--surface); stroke: var(--text); stroke-opacity: 0.35; }
	.screen { fill: var(--accent); }
	.dial { fill: var(--text-secondary); opacity: 0.7; }
	.drum { stroke: var(--surface); stroke-width: 0.5; }
	.chimney { fill: var(--text-secondary); opacity: 0.6; }
	.smoke { animation: drift 7s ease-in-out infinite alternate; }
	.wisp { stroke: var(--text-secondary); stroke-opacity: 0.35; stroke-width: 1; stroke-linecap: round; }
	.thick { stroke-opacity: 0.45; stroke-width: 1.5; }
	.sun { fill: var(--glow); }
	.moon { fill: color-mix(in srgb, var(--text-secondary) 40%, #f1e3a6); }
	.star { fill: var(--text-secondary); }
	.tile { stroke: var(--surface); stroke-opacity: 0.35; stroke-width: 0.7; }
	.pane { fill: var(--surface-2); stroke: var(--text); stroke-opacity: 0.35; }
	.lit { fill: var(--glow); }
	.mullion { stroke: var(--text); stroke-opacity: 0.3; stroke-width: 0.8; }
	.sill { stroke: var(--text-secondary); stroke-opacity: 0.7; stroke-width: 1.2; stroke-linecap: round; }
	.door { fill: var(--text-secondary); opacity: 0.45; }
	.pipe { stroke: var(--amber); stroke-opacity: 0.75; stroke-width: 1.6; stroke-linejoin: round; }
	.trunk { stroke: var(--text-secondary); stroke-width: 1.8; stroke-linecap: round; }
	.leaf { fill: var(--leaf); opacity: 0.85; }
	.leaf-light { fill: var(--surface); opacity: 0.18; }
	.bar { stroke-width: 2.4; stroke-linecap: round; }
	.elec { stroke: var(--accent); }
	.gas { stroke: var(--amber); }
	@keyframes current {
		from { stroke-dashoffset: 100; }
		to { stroke-dashoffset: 0; }
	}
	@keyframes drift {
		from { transform: translate(0, 0); opacity: 0.75; }
		to { transform: translate(3px, -1.2px); opacity: 1; }
	}
	@media (prefers-reduced-motion: reduce) {
		.pulse { animation: none; stroke-dasharray: none; stroke-opacity: 0; }
		.smoke { animation: none; }
	}
</style>
