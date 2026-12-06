/**
 * Edge arrowheads are declared by the app rather than coming from Svelte Flow's
 * marker registry.
 *
 * The library keeps its own list of markers derived from the edges
 * (`createMarkerIds`) and renders a `<marker>` for each. Passing a plain
 * `MarkerType.ArrowClosed` produced `marker-end="url('#arrowclosed')"` with no
 * matching definition in the document — an arrowhead that silently renders as
 * nothing. Owning the definition removes that failure mode and lets the arrow
 * follow the theme.
 */

export const ARROW_MARKER_ID = 'atlas-arrow';
export const ARROW_MARKER_SELECTED_ID = 'atlas-arrow-selected';

export function arrowMarkerUrl(selected: boolean | undefined): string {
  return `url(#${selected ? ARROW_MARKER_SELECTED_ID : ARROW_MARKER_ID})`;
}
