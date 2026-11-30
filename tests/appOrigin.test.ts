import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appOrigins, isAppUrl } from '../src/main/appOrigin'

test('isAppUrl accepts only the packaged app origin', () => {
  assert.equal(isAppUrl('assetviewer://app/index.html', undefined), true)
  assert.equal(isAppUrl('assetviewer://app/', undefined), true)
  assert.equal(isAppUrl('assetviewer://evil/index.html', undefined), false)
  assert.equal(isAppUrl('https://example.com', undefined), false)
  assert.equal(isAppUrl('file:///C:/Windows/win.ini', undefined), false)
  assert.equal(isAppUrl('javascript:alert(1)', undefined), false)
  assert.equal(isAppUrl('not a url', undefined), false)
})

test('isAppUrl accepts the dev-server origin when one is configured', () => {
  const dev = 'http://localhost:5173/'
  assert.equal(isAppUrl('http://localhost:5173/index.html', dev), true)
  assert.equal(isAppUrl('http://localhost:5173/', dev), true)
  assert.equal(isAppUrl('http://localhost:9999/', dev), false)
  assert.equal(isAppUrl('https://example.com', dev), false)
  assert.equal(isAppUrl('assetviewer://app/index.html', dev), true)
})

test('appOrigins lists the packaged origin and the dev origin', () => {
  assert.deepEqual(appOrigins(undefined), ['assetviewer://app'])
  assert.deepEqual(appOrigins('http://localhost:5173/'), [
    'assetviewer://app',
    'http://localhost:5173',
  ])
  assert.deepEqual(appOrigins('not a url'), ['assetviewer://app'])
})
