import { expect, test } from 'vitest'

test('File System Access is available from the localhost secure context', () => {
  expect(window.isSecureContext).toBe(true)
  expect(location.protocol).toBe('http:')
  expect(location.hostname).toBe('localhost')
  expect('showDirectoryPicker' in window).toBe(true)
})
