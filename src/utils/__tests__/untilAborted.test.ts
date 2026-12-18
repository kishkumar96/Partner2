import { untilAborted } from '../realDataLoader';

/** TC15: a read shared by several callers; each can stop waiting without cancelling it for the others */
describe('untilAborted', () => {
  it('gives the shared value to a caller that keeps waiting', async () => {
    await expect(untilAborted(Promise.resolve(5), new AbortController().signal)).resolves.toBe(5);
    await expect(untilAborted(Promise.resolve(5))).resolves.toBe(5);
  });

  it('lets one caller give up while another still gets the value', async () => {
    let finish!: (value: number) => void;
    const shared = new Promise<number>(resolve => (finish = resolve));
    const leaving = new AbortController();
    const first = untilAborted(shared, leaving.signal);
    const second = untilAborted(shared, new AbortController().signal);
    leaving.abort();
    await expect(first).resolves.toBeUndefined();
    finish(7);
    await expect(second).resolves.toBe(7);
  });

  it('answers undefined at once for an aborted signal or a failed read', async () => {
    const aborted = new AbortController();
    aborted.abort();
    await expect(untilAborted(new Promise(() => {}), aborted.signal)).resolves.toBeUndefined();
    await expect(
      untilAborted(Promise.reject(new Error('down')), new AbortController().signal)
    ).resolves.toBeUndefined();
  });
});
