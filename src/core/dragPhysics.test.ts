import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDragShadow,
  computeDragTargetScale,
  computeVelocityTilt,
  getDragAnimationProfile,
  stepDragSpring,
} from './dragPhysics.ts';

test('getDragAnimationProfile returns distinct motion profiles for animation intensities', () => {
  const normal = getDragAnimationProfile('normal');
  const reduced = getDragAnimationProfile('reduzida');
  const off = getDragAnimationProfile('desativada');

  assert.equal(normal.enabled, true);
  assert.ok(normal.maxTiltDeg > reduced.maxTiltDeg);
  assert.ok(normal.hoverOrganizerScale < normal.liftScale);
  assert.equal(off.enabled, false);
  assert.equal(off.maxTiltDeg, 0);
  assert.equal(off.settleDurationMs, 0);
});

test('computeVelocityTilt tilts proportionally with horizontal velocity and clamps cleanly', () => {
  assert.equal(computeVelocityTilt(0, 0, 11), 0);
  const rightTilt = computeVelocityTilt(12, 0, 11);
  const leftTilt = computeVelocityTilt(-12, 0, 11);
  assert.ok(rightTilt > 0 && rightTilt < 11);
  assert.equal(rightTilt, -leftTilt);
  assert.equal(computeVelocityTilt(500, 0, 11), 11);
  assert.equal(computeVelocityTilt(-500, 0, 11), -11);
  assert.equal(computeVelocityTilt(50, 0, 0), 0);
});

test('computeDragTargetScale shrinks lifted item when hovering an organizer', () => {
  const normal = getDragAnimationProfile('normal');
  assert.equal(computeDragTargetScale(normal, false), normal.liftScale);
  assert.equal(computeDragTargetScale(normal, true), normal.hoverOrganizerScale);
  const shadow = computeDragShadow(normal.liftScale, 6);
  assert.ok(shadow.offsetX < 0);
  assert.ok(shadow.blur > 20);
});

test('stepDragSpring smoothly approaches target and settles with zero residual rotation', () => {
  const profile = getDragAnimationProfile('normal');
  let state = { x: 0, y: 0, rotation: 0, scale: 1, vx: 0, vy: 0 };

  const first = stepDragSpring(
    state,
    { x: 180, y: 0, scale: profile.liftScale, isOverOrganizer: false },
    16.67,
    profile,
  );
  assert.ok(first.next.x > 0 && first.next.x < 180);
  assert.ok(first.next.rotation > 0);
  assert.equal(first.settled, false);

  state = first.next;
  let settled = false;
  for (let i = 0; i < 60; i++) {
    const step = stepDragSpring(
      state,
      { x: 180, y: 0, scale: profile.liftScale, isOverOrganizer: false },
      16.67,
      profile,
    );
    state = step.next;
    settled = step.settled;
    if (settled) break;
  }
  assert.equal(settled, true);
  assert.equal(state.x, 180);
  assert.equal(state.rotation, 0);
});

test('stepDragSpring snaps instantaneously when animations are disabled', () => {
  const off = getDragAnimationProfile('desativada');
  const res = stepDragSpring(
    { x: 0, y: 0, rotation: 8, scale: 1.1, vx: 4, vy: 2 },
    { x: 220, y: 90, scale: 0.9, isOverOrganizer: true },
    16.67,
    off,
  );
  assert.equal(res.settled, true);
  assert.equal(res.next.x, 220);
  assert.equal(res.next.y, 90);
  assert.equal(res.next.rotation, 0);
  assert.equal(res.next.scale, 0.9);
});
