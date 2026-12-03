/**
 * Map paint for loss values that may be unavailable (TD-021E).
 *
 * A MapLibre `step` on a missing property is an expression error (the feature is painted in the layer's
 * default, black), and wrapping it in `coalesce(..., 0)` paints a missing loss exactly like a known zero.
 * Neither says "no loss figure". `whenLossKnown` paints a feature whose property is a usable non-negative
 * number with the given expression, and every other feature (absent, null, blank, junk, negative) in one
 * neutral colour that the legends name "Loss unavailable".
 */
import type { ExpressionSpecification } from 'maplibre-gl';

/** Neutral grey: not a loss class, not white, readable on both light and dark basemaps */
export const UNAVAILABLE_LOSS_COLOR = '#9CA3AF';

/** The number to read a known property as: a number as it is, a numeric string converted */
export const knownLossValue = (property: string): ExpressionSpecification => [
  'to-number',
  ['get', property],
];

/** True for a feature whose property is a non-negative number (or non-blank numeric text) */
export function lossIsKnown(property: string): ExpressionSpecification {
  const value: ExpressionSpecification = ['get', property];
  return [
    'any',
    ['all', ['==', ['typeof', value], 'number'], ['>=', value, 0]],
    [
      'all',
      ['==', ['typeof', value], 'string'],
      ['!=', value, ''],
      ['>=', ['to-number', value, -1], 0],
    ],
  ];
}

/**
 * `known` where the property is a usable number, `unavailable` everywhere else. `known` should read the
 * value with `knownLossValue(property)`.
 */
export function whenLossKnown(
  property: string,
  known: ExpressionSpecification | number | string,
  unavailable: ExpressionSpecification | number | string = UNAVAILABLE_LOSS_COLOR
): ExpressionSpecification {
  return ['case', lossIsKnown(property), known, unavailable] as ExpressionSpecification;
}
