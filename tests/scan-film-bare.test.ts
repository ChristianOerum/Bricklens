import { expect, it } from 'vitest';
import { record } from './filmHelper.ts';

it('explains what to do when there is nothing in view to go by', () => {
  expect(() => record(0, 22, 'empty').set.solve()).toThrow(/Walk slowly and steadily|No table surface/);
}, 240000);
