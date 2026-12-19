/** The map's legends: the general one and the forecast's, both over the bottom-left of the map */
const LEGEND_SELECTOR = [
  '[role="region"][aria-label="Map legend"]',
  '[role="region"][aria-label="Forecast legend"]',
].join(', ');

/**
 * Padding for framing data on the map that keeps it clear of the map legend.
 *
 * The legend sits over the bottom-left of the map. With the same padding on every side, a framed forecast
 * on Samoa or Tonga put the islands under the legend. So the side that costs the map less is cleared as
 * well: the bottom by the legend's height, or the left by its width. With no legend showing, or with too
 * little room left for the data, every side gets `base`.
 */
export function framePadding(
  container: HTMLElement,
  base: number,
  doc: Pick<Document, 'querySelectorAll'> = document
): { top: number; right: number; bottom: number; left: number } {
  const even = { top: base, right: base, bottom: base, left: base };
  const box = container.getBoundingClientRect();
  const legends = Array.from(doc.querySelectorAll<HTMLElement>(LEGEND_SELECTOR))
    .map(legend => legend.getBoundingClientRect())
    .filter(
      key =>
        key.width > 0 &&
        key.height > 0 &&
        key.left < box.right &&
        key.right > box.left &&
        key.top < box.bottom &&
        key.bottom > box.top
    );
  if (legends.length === 0) return even;
  const left = Math.max(base, ...legends.map(key => Math.round(key.right - box.left) + 16));
  const bottom = Math.max(base, ...legends.map(key => Math.round(box.bottom - key.top) + 16));
  // Clear the side that leaves the larger area for the data
  const byLeft = (box.width - left - base) * (box.height - 2 * base);
  const byBottom = (box.width - 2 * base) * (box.height - bottom - base);
  const padded = byBottom >= byLeft ? { ...even, bottom } : { ...even, left };
  // Leave at least a third of the map each way; a phone-sized map keeps the even padding
  if (
    box.width - padded.left - padded.right < box.width / 3 ||
    box.height - padded.top - padded.bottom < box.height / 3
  ) {
    return even;
  }
  return padded;
}
