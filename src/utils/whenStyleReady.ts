/**
 * Run a change to a MapLibre style (add, fill, show a layer) as soon as the style can take it.
 *
 * Not `map.isStyleLoaded()` with `map.once('load', ...)`: `isStyleLoaded()` is also false whenever any
 * source is still loading tiles, which on a busy map is most of the time, and `load` fires only once per
 * map. A change made that way was silently dropped, and the damaged road and building layers never drew.
 * A style can be changed whether or not its tiles have arrived, so try at once; only a style that is
 * itself still loading refuses, and then try again on the next `styledata`.
 *
 * Returns a function that gives up waiting, for an effect's cleanup.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

export function whenStyleReady(map: MapLibreMap, run: () => void): () => void {
  let done = false;
  const attempt = () => {
    if (done) return;
    try {
      run();
      done = true;
      map.off('styledata', attempt);
    } catch (error) {
      // Only "the style is not loaded yet" is worth waiting for; anything else is a real fault
      if (!/not done loading/i.test(String((error as Error)?.message))) {
        done = true;
        map.off('styledata', attempt);
        throw error;
      }
    }
  };
  attempt();
  if (!done) map.on('styledata', attempt);
  return () => {
    done = true;
    map.off('styledata', attempt);
  };
}
