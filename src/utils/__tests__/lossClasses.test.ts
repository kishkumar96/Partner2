import { createDefaultLegendSettings } from '@/data/realThreddsLayers';
import { NO_LOSS_COLOR, SMALL_LOSS_COLOR } from '@/utils/colorSystem';

describe('regional loss classes', () => {
  it.each([null, 'CK', 'WS'] as const)(
    'paint a recorded zero differently from a small positive loss (%s)',
    country => {
      const { loss } = createDefaultLegendSettings(country as never);
      const classOf = (value: number) =>
        [...loss].reverse().find(item => value >= item.value) ?? loss[0];
      expect(classOf(0).color).toBe(NO_LOSS_COLOR);
      expect(classOf(34000).color).toBe(SMALL_LOSS_COLOR);
      expect(classOf(0.5).color).toBe(SMALL_LOSS_COLOR);
      expect(classOf(0).color).not.toBe(classOf(34000).color);
    }
  );

  it('labels the zero and first positive classes in plain words', () => {
    const { loss } = createDefaultLegendSettings(null);
    expect(loss[0].label).toBe('No loss (recorded $0)');
    expect(loss[1].label).toBe('> $0 - $1M');
  });
});
