/**
 * The app's stylesheets, loaded the same way and in the same order as `main.ts`.
 *
 * A test never runs `main.ts`, and without these the browser lane measures a
 * layout that does not exist in the app: the positioning rules for handles,
 * edges and the minimap live in the library's own stylesheet, and every `--*`
 * token the app styles itself with — including the pivot colours these tests
 * assert on — lives in `app.css`. Missing them does not fail loudly; it silently
 * makes layout assertions meaningless.
 */
import '@xyflow/svelte/dist/style.css';
import '../../src/app.css';
