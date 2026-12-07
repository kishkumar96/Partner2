import { isKnown, readLoss } from '@/utils/lossValue';

/** The loss columns an area's Total_Loss is made of in the post-event impact tables */
const LOSS_PARTS = ['Building_Loss', 'Road_Loss', 'Crop_Loss'] as const;

/** The feature property that carries the note (shown in popups) */
export const TOTAL_LOSS_NOTE = 'Total_Loss_Note';

/**
 * The source's `Total_Loss` is kept exactly as reported, including zero and absence (TD-021C). It is NOT
 * rebuilt from its parts: which components a total contains, and whether they add up, is for the loss-model
 * authors to say (docs/LOSS_MODEL_AUTHOR_QUESTIONS.md, question 2). This used to replace a zero total by
 * Building + Road + Crop (Cyclone Meena's regional impacts give Rarotonga Total_Loss 0 beside Building_Loss
 * $39.6M, while the summary file says $39.8M); that was a recalculation of the source total.
 *
 * What is done instead is to say so. An area whose known listed components add to MORE than its recorded
 * total, which no total of those components can be, gets a note, and the total is left alone.
 */
export function noteComponentsAboveTotal<T extends GeoJSON.FeatureCollection>(collection: T): T {
  let changed = false;
  const features = collection.features.map(feature => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const total = readLoss(props.Total_Loss);
    if (!isKnown(total)) return feature;
    let parts = 0;
    for (const key of LOSS_PARTS) {
      const part = readLoss(props[key]);
      if (isKnown(part)) parts += part.value;
    }
    if (parts <= total.value) return feature;
    changed = true;
    return {
      ...feature,
      properties: {
        ...props,
        [TOTAL_LOSS_NOTE]: `The source total (${total.value.toLocaleString('en-US')}) is below the sum of its building, road and crop losses (${parts.toLocaleString('en-US')}); shown as reported.`,
      },
    };
  });
  return changed ? { ...collection, features } : collection;
}

/**
 * A damaged-road collection with each road's loss under `Total_Loss`, the name the layer and its popup read.
 * The model's road features carry it as `Loss` (the database route already names it `Total_Loss`). The value
 * is copied as it is, including a missing or invalid one; nothing is computed.
 */
export function withRoadTotalLoss<T extends GeoJSON.FeatureCollection>(collection: T): T {
  let changed = false;
  const features = collection.features.map(feature => {
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    if ('Total_Loss' in props || !('Loss' in props)) return feature;
    changed = true;
    return { ...feature, properties: { ...props, Total_Loss: props.Loss } };
  });
  return changed ? { ...collection, features } : collection;
}
