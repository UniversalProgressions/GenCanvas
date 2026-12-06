<script lang="ts">
    import { ARROW_MARKER_ID, ARROW_MARKER_SELECTED_ID } from "./markers";
</script>

<!--
  Rendered once per canvas; the markers are referenced by id document-wide.

  `markerUnits="strokeWidth"` on purpose: it multiplies the size below by the
  path's stroke width, which the edge compensates for zoom. That keeps an
  arrowhead the same size on screen however far out you are — with the previous
  `userSpaceOnUse` it shrank along with everything else while the line it belongs
  to did not. The two markers need different nominal sizes because each is
  multiplied by its own stroke width (1 and 2); 9 x 1 and 4.5 x 2 both come out
  at 9, which is what the arrow measures today.
-->
<svg class="markers" aria-hidden="true">
    <defs>
        <marker
            id={ARROW_MARKER_ID}
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="strokeWidth"
            orient="auto-start-reverse"
        >
            <path class="arrow" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>

        <marker
            id={ARROW_MARKER_SELECTED_ID}
            viewBox="0 0 10 10"
            refX="10"
            refY="5"
            markerWidth="4.5"
            markerHeight="4.5"
            markerUnits="strokeWidth"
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
