/**
 * Typing in the thresholds editor: an empty or invalid entry is shown and refused, never turned into 0 (TD-017).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import PriorityThresholdsEditor from '../PriorityThresholdsEditor';
import { defaultThresholds } from '@/utils/responsePriority';

const setup = () => {
  const onChange = jest.fn();
  render(
    <PriorityThresholdsEditor
      countryName="Cook Islands"
      thresholds={defaultThresholds()}
      isCustom={false}
      onChange={onChange}
      onReset={jest.fn()}
    />
  );
  const people = screen.getAllByLabelText(
    /Hurricane winds with many people exposed: People exposed/
  )[0] as HTMLInputElement;
  return { onChange, people };
};

describe('PriorityThresholdsEditor: typing a threshold', () => {
  it('applies a valid number and shows no error', () => {
    const { onChange, people } = setup();
    fireEvent.change(people, { target: { value: '750' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.red[0].conditions.find((c: { metric: string }) => c.metric === 'people').min).toBe(
      750
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['', 'must be a number'],
    ['abc', 'must be a number'],
    ['0', 'greater than 0'],
    ['-5', 'greater than 0'],
    ['Infinity', 'must be a finite number'],
  ])('refuses %j, says why, and does not change the threshold', (typed, why) => {
    const { onChange, people } = setup();
    fireEvent.change(people, { target: { value: typed } });
    expect(onChange).not.toHaveBeenCalled(); // never turned into 0
    expect(screen.getByRole('alert')).toHaveTextContent('Not applied');
    expect(screen.getByRole('alert')).toHaveTextContent(why);
    expect(people).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears the error as soon as a valid number is typed again', () => {
    const { onChange, people } = setup();
    fireEvent.change(people, { target: { value: '' } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.change(people, { target: { value: '300' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('refuses an unusable advisory age limit in the same way', () => {
    const onChange = jest.fn();
    render(
      <PriorityThresholdsEditor
        countryName="Cook Islands"
        thresholds={defaultThresholds()}
        isCustom={false}
        onChange={onChange}
        onReset={jest.fn()}
      />
    );
    const limit = screen.getByLabelText(/Treat an advisory older than this many hours as unknown/);
    fireEvent.change(limit, { target: { value: '0' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('greater than 0 hours');
    fireEvent.change(limit, { target: { value: '12' } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ staleAfterHours: 12 }));
  });

  it('says a stored invalid threshold is not valid before anything is typed', () => {
    const t = defaultThresholds();
    t.red[0].conditions.find(c => c.metric === 'people')!.min = Number.NaN;
    render(
      <PriorityThresholdsEditor
        countryName="Cook Islands"
        thresholds={t}
        isCustom
        onChange={jest.fn()}
        onReset={jest.fn()}
      />
    );
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent('Not valid');
  });
});
