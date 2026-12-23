/**
 * @jest-environment node
 */
import { ThreddsBusyError, createThreddsGate } from '../threddsGate';

const turn = () => new Promise(resolve => setImmediate(resolve));

describe('threddsGate', () => {
  it('lets a few requests through, queues the next and turns the rest away', async () => {
    const gate = createThreddsGate(2, 1);
    const first = await gate.acquire();
    await gate.acquire();
    let thirdIn = false;
    const third = gate.acquire().then(release => {
      thirdIn = true;
      return release;
    });
    await expect(gate.acquire()).rejects.toBeInstanceOf(ThreddsBusyError);
    await turn();
    expect(thirdIn).toBe(false);
    expect(gate.waiting).toBe(1);

    first();
    first(); // a second call gives nothing back twice
    const releaseThird = await third;
    expect(thirdIn).toBe(true);
    expect(gate.active).toBe(2);
    releaseThird();
    expect(gate.active).toBe(1);
  });

  it('drops a waiting request whose viewer has gone', async () => {
    const gate = createThreddsGate(1, 4);
    const release = await gate.acquire();
    const controller = new AbortController();
    const waiting = gate.acquire(controller.signal);
    expect(gate.waiting).toBe(1);
    controller.abort();
    await expect(waiting).rejects.toBeDefined();
    expect(gate.waiting).toBe(0);
    release();
    expect(gate.active).toBe(0);
  });
});
