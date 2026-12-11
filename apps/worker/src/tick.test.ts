import { expect, it } from 'vitest';
import { processTick, TICK_QUEUE } from './tick';

it('tick stub resolves', async () => {
  expect(TICK_QUEUE).toBe('tick');
  await expect(processTick({ name: 'tick', id: '1' })).resolves.toBeUndefined();
});
