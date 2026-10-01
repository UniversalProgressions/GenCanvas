<script lang="ts">
    import { ARROW_MARKER_ID, ARROW_MARKER_SELECTED_ID } from "./markers";
</script>

<!-- Rendered once per canvas; the markers are referenced by id document-wide. -->
<svg class="markers" aria-hidden="true">
    <defs>
        <marker
            id={ARROW_MARKER_ID}
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
        >
            <path class="arrow" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>

        <marker
            id={ARROW_MARKER_SELECTED_ID}
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
        >
            <path class="arrow selected" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
    </defs>
</svg>

<style>
    .markers {
        position: absolute;
        width: 0;
        height: 0;
        overflow: hidden;
    }

    .arrow {
        fill: var(--edge);
    }

    .arrow.selected {
        fill: var(--accent);
    }
</style>
