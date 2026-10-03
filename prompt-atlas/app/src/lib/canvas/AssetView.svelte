<script lang="ts">
    import type { AtlasImage } from "prompt-atlas-shared";
    import { t } from "../i18n/index.svelte";
    import { displayUrl, isUnavailable } from "./assets";

    /**
     * One image, or the reason there is not one.
     *
     * Everything that renders an image asks the same two questions — can anyone fetch these bytes,
     * and did the browser just refuse them — and they have to be asked in one place, or a card and
     * the sidebar will disagree about what "missing" looks like.
     *
     * What this deliberately does *not* decide is the box. It fills its parent and nothing more: a
     * card's cover is 200px tall and a filmstrip thumbnail is 44px square, and both of those are the
     * caller's business. The placeholder fills the same box as the picture for the same reason the
     * cover may never clip the card's handles — a node whose cover collapsed would move them.
     */
    interface Props {
        image: AtlasImage;
        /**
         * How the picture sits in the box its parent gives it.
         *
         * `cover` is for a frame the graph sized — a card, a thumbnail — where the job is to
         * recognise which image this is. `contain` is for looking at one, which is what the sidebar's
         * own image is for: cropping a picture to fill a box would make looking at it a waste of the
         * room it took.
         */
        fit?: "cover" | "contain";
    }

    let { image, fit = "cover" }: Props = $props();

    /**
     * The last image whose bytes the browser refused.
     *
     * Keyed by id rather than held as a boolean, so pointing this at another image is not something
     * anyone has to remember to reset: a failure belongs to the image that failed, and a different
     * image is simply not that one.
     */
    let failed = $state<string>();

    const broken = $derived(failed === image.id || isUnavailable(image));
    const why = $derived(`${image.asset.name} — ${t("asset.unavailable")}`);
</script>

{#if broken}
    <span class="placeholder" role="img" aria-label={why} title={why}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M3 16l5-5 4 4 3-3 6 6" />
            <circle cx="9" cy="9" r="1.5" />
        </svg>
    </span>
{:else}
    <img
        class:contain={fit === "contain"}
        src={displayUrl(image)}
        alt={image.asset.name}
        title={image.asset.name}
        draggable="false"
        onerror={() => (failed = image.id)}
    />
{/if}

<style>
    img,
    .placeholder {
        display: block;
        width: 100%;
        height: 100%;
        /* `cover`, not `contain`: this is the picture in a frame the caller sized, and the frames are
           the shape the graph wants. Filling the frame in full is what `contain` is for later, in the
           comparison window, where two images have to be looked at rather than recognised. */
        object-fit: cover;
        background: var(--surface-2);
        user-select: none;
    }

    /* Whether that is still true is the caller's call, not this component's. */
    img.contain {
        object-fit: contain;
    }

    .placeholder {
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--text-dim);
    }

    .placeholder svg {
        width: 40%;
        max-width: 64px;
        height: auto;
        /* Outlined rather than filled: this is an absence, not a picture. */
        fill: none;
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
        opacity: 0.7;
    }
</style>
