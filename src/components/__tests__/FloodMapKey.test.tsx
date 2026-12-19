import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import FloodMapKey from '../FloodMapKey';
import { hazardZarrLayersOn, scenarioFloodAreas } from '@/utils/hazardZarrMapLayer';

jest.mock('@/utils/hazardZarrMapLayer', () => ({
  DEPTH_LAYER_OPACITY: 0.95,
  hazardZarrLayersOn: jest.fn(),
  scenarioFloodAreas: jest.fn(),
}));

const map = {
  getLayer: jest.fn(() => ({})),
  getLayoutProperty: jest.fn(() => 'visible'),
  fitBounds: jest.fn(),
};
const button = () => screen.getByRole('button');

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(hazardZarrLayersOn).mockReturnValue([{ layerId: 'a', scenario: {} as never }]);
  jest.mocked(scenarioFloodAreas).mockResolvedValue([
    [1, 1, 2, 2],
    [3, 3, 4, 4],
  ]);
});

it('steps through the flooded areas and comes back to the first', async () => {
  render(<FloodMapKey map={map} scenarioKey="one" />);
  expect(button()).toHaveTextContent('Zoom to flooding');
  for (const [i, expected] of [1, 2, 1].entries()) {
    fireEvent.click(button());
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(i + 1));
    await screen.findByText(`Area ${expected} of 2, most flooded cells first.`);
  }
  expect(map.fitBounds.mock.calls.map(c => c[0][0])).toEqual([1, 3, 1]);
  expect(scenarioFloodAreas).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'nothing floods',
    () => jest.mocked(scenarioFloodAreas).mockResolvedValue([]),
    /No flooding is modelled/,
  ],
  [
    'the depths cannot be read',
    () => jest.mocked(scenarioFloodAreas).mockRejectedValue(new Error('offline')),
    /Could not read the flood depths/,
  ],
  [
    'the layer is hidden',
    () => map.getLayoutProperty.mockReturnValueOnce('none'),
    /not on the map yet/,
  ],
])('says so and does not move when %s', async (_, arrange, text) => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  arrange();
  render(<FloodMapKey map={map} scenarioKey="one" />);
  fireEvent.click(button());
  await screen.findByText(text);
  expect(map.fitBounds).not.toHaveBeenCalled();
});

it('says that shallow water is not painted when the product leaves it out', () => {
  render(<FloodMapKey map={map} scenarioKey="one" shallowestShownM={0.1} />);
  expect(
    screen.getByText(/shallower than 0\.1 m\. Click the map for a depth\./)
  ).toBeInTheDocument();
});
