/**
 * TD-021E: a feature with no usable loss is painted in one neutral colour, not as the lowest class and
 * not as an expression error. Evaluated with MapLibre's own style-spec engine, and checked in a real browser
 * (see docs/LOSS_DAMAGE_AUDIT.md).
 */
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { UNAVAILABLE_LOSS_COLOR, knownLossValue, whenLossKnown } from '../lossPaint';

const roadColor = whenLossKnown('Total_Loss', [
  'step',
  knownLossValue('Total_Loss'),
  '#FBBF24',
  1000,
  '#FB923C',
  2000,
  '#F97316',
  3000,
  '#EF4444',
]);

function colorOf(properties: Record<string, unknown>): string {
  const compiled = createExpression(
    roadColor as never,
    {
      type: 'color',
      'property-type': 'data-driven',
      expression: { interpolated: false, parameters: ['zoom', 'feature'] },
    } as never
  );
  if (compiled.result !== 'success') throw new Error('expression did not compile');
  const c = compiled.value.evaluate({ zoom: 6 } as never, { type: 1, properties } as never) as {
    r: number;
    g: number;
    b: number;
  };
  const hex = (n: number) =>
    Math.round(n * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`.toUpperCase();
}

describe('whenLossKnown', () => {
  it('paints known values by class, zero in the lowest class', () => {
    expect(colorOf({ Total_Loss: 0 })).toBe('#FBBF24');
    expect(colorOf({ Total_Loss: 500 })).toBe('#FBBF24');
    expect(colorOf({ Total_Loss: 1500 })).toBe('#FB923C');
    expect(colorOf({ Total_Loss: 5000 })).toBe('#EF4444');
  });

  it('reads numeric text as its number', () => {
    expect(colorOf({ Total_Loss: '5000' })).toBe('#EF4444');
  });

  it('paints an absent, null, blank, junk or negative loss in the unavailable colour', () => {
    for (const properties of [
      {},
      { Total_Loss: null },
      { Total_Loss: '' },
      { Total_Loss: 'abc' },
      { Total_Loss: -5 },
    ]) {
      expect(colorOf(properties)).toBe(UNAVAILABLE_LOSS_COLOR);
    }
  });

  it('the unavailable colour is not one of the loss classes', () => {
    expect(['#FBBF24', '#FB923C', '#F97316', '#EF4444']).not.toContain(UNAVAILABLE_LOSS_COLOR);
  });
});
