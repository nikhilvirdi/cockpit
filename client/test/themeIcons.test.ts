import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MOON_PATH,
  MOON_ROTATION,
  RAY_ANIMATION,
  SUN_CIRCLE,
  SUN_RAYS,
} from '../src/components/icons/themeIconConstants.ts';

test('SUN_RAYS has exact eight ray paths', () => {
  assert.equal(SUN_RAYS.length, 8);
  const expectedRays = [
    'M12 3V5.25',
    'M18.364 5.63604L16.773 7.22703',
    'M21 12H18.75',
    'M18.364 18.364L16.773 16.773',
    'M12 18.75V21',
    'M7.22703 16.773L5.63604 18.364',
    'M5.25 12H3',
    'M7.22703 7.22703L5.63604 5.63604',
  ];

  for (let i = 0; i < expectedRays.length; i++) {
    assert.equal(SUN_RAYS[i], expectedRays[i]);
  }
});

test('SUN_CIRCLE has exact cx, cy, r dimensions', () => {
  assert.equal(SUN_CIRCLE.cx, 12);
  assert.equal(SUN_CIRCLE.cy, 12);
  assert.equal(SUN_CIRCLE.r, 3.75);
});

test('RAY_ANIMATION variants match sequential illumination specification', () => {
  assert.equal(RAY_ANIMATION.normal.opacity, 1);
  const anim0 = RAY_ANIMATION.animate(0);
  assert.deepEqual(anim0.opacity, [0, 1]);
  assert.equal(anim0.transition.delay, 0);
  assert.equal(anim0.transition.duration, 0.3);

  const anim3 = RAY_ANIMATION.animate(3);
  assert.ok(Math.abs(anim3.transition.delay - 0.3) < 1e-9);
  assert.equal(anim3.transition.duration, 0.3);
});

test('MOON_PATH and MOON_ROTATION match required moon geometry and animation', () => {
  assert.equal(MOON_PATH, 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z');
  assert.equal(MOON_ROTATION.normal.rotate, 0);
  assert.deepEqual(MOON_ROTATION.animate.rotate, [0, -10, 10, -5, 5, 0]);
  assert.equal(MOON_ROTATION.animate.transition.duration, 1.2);
  assert.equal(MOON_ROTATION.animate.transition.ease, 'easeInOut');
});
