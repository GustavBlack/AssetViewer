import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LoadError, asLoadError } from '../src/renderer/app/formats/loadErrors'

test('LoadError carries code, userMessage, and detail', () => {
  const err = new LoadError('sniff-mismatch', 'Bad file', 'stack here')
  assert.equal(err.code, 'sniff-mismatch')
  assert.equal(err.userMessage, 'Bad file')
  assert.equal(err.detail, 'stack here')
  assert.ok(err instanceof Error)
  assert.equal(err.name, 'LoadError')
})

test('asLoadError passes LoadError instances through unchanged', () => {
  const original = new LoadError('too-large', 'Too big')
  assert.equal(asLoadError(original), original)
})

test('asLoadError wraps plain Errors as decode-failed', () => {
  const wrapped = asLoadError(new Error('parse exploded'))
  assert.equal(wrapped.code, 'decode-failed')
  assert.equal(wrapped.userMessage, 'parse exploded')
  assert.ok(wrapped.detail)
})

test('asLoadError wraps non-Error throws', () => {
  const wrapped = asLoadError('string failure')
  assert.equal(wrapped.code, 'decode-failed')
  assert.equal(wrapped.userMessage, 'string failure')
})
