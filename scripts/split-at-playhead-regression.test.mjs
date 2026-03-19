import test from 'node:test'
import assert from 'node:assert/strict'

function mapSplitToSource({ timelineSplit, timelineDuration, speed, trimStart, trimEnd }) {
  const firstTrimEnd = trimEnd + (timelineDuration - timelineSplit) * speed
  const secondTrimStart = trimStart + timelineSplit * speed
  return { firstTrimEnd, secondTrimStart }
}

function canSplitAtPlayhead({ clipStartTime, clipDuration, trackLocked, playheadTime }) {
  if (trackLocked) return false
  const splitPoint = playheadTime - clipStartTime
  return splitPoint > 0.1 && splitPoint < clipDuration - 0.1
}

test('maps split point from timeline time to source time', () => {
  const oneX = mapSplitToSource({
    timelineSplit: 3,
    timelineDuration: 8,
    speed: 1,
    trimStart: 2,
    trimEnd: 1,
  })
  assert.equal(oneX.secondTrimStart, 5)
  assert.equal(oneX.firstTrimEnd, 6)

  const twoX = mapSplitToSource({
    timelineSplit: 3,
    timelineDuration: 8,
    speed: 2,
    trimStart: 2,
    trimEnd: 1,
  })
  assert.equal(twoX.secondTrimStart, 8)
  assert.equal(twoX.firstTrimEnd, 11)
})

test('applies split mapping per linked clip speed', () => {
  const video = mapSplitToSource({
    timelineSplit: 2,
    timelineDuration: 6,
    speed: 2,
    trimStart: 1,
    trimEnd: 0,
  })
  const audio = mapSplitToSource({
    timelineSplit: 2,
    timelineDuration: 6,
    speed: 0.5,
    trimStart: 0.5,
    trimEnd: 0.25,
  })

  assert.equal(video.secondTrimStart, 5)
  assert.equal(video.firstTrimEnd, 8)
  assert.equal(audio.secondTrimStart, 1.5)
  assert.equal(audio.firstTrimEnd, 2.25)
})

test('rejects boundary and locked track splits', () => {
  assert.equal(canSplitAtPlayhead({
    clipStartTime: 10,
    clipDuration: 5,
    trackLocked: false,
    playheadTime: 10.05,
  }), false)

  assert.equal(canSplitAtPlayhead({
    clipStartTime: 10,
    clipDuration: 5,
    trackLocked: false,
    playheadTime: 14.95,
  }), false)

  assert.equal(canSplitAtPlayhead({
    clipStartTime: 10,
    clipDuration: 5,
    trackLocked: true,
    playheadTime: 12,
  }), false)

  assert.equal(canSplitAtPlayhead({
    clipStartTime: 10,
    clipDuration: 5,
    trackLocked: false,
    playheadTime: 12,
  }), true)
})
