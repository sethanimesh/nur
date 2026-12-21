import { describe, expect, it } from 'vitest'
import { parseCallback } from './native'

describe('native callback parsing', () => {
  it('extracts the auth code from app.nur.home deep links', () => {
    expect(parseCallback('app.nur.home://auth?state=abc123&code=xyz789', 'abc123')).toBe('xyz789')
    expect(parseCallback('app.nur.home://auth/?state=abc123&code=xyz789#frag', 'abc123')).toBe(
      'xyz789',
    )
  })

  it('ignores mismatched schemes, hosts, or state tokens', () => {
    expect(parseCallback('https://home.example/auth?state=abc&code=1', 'abc')).toBeUndefined()
    expect(parseCallback('app.nur.home://other?state=abc&code=1', 'abc')).toBeUndefined()
    expect(parseCallback('app.nur.home://auth?state=wrong&code=1', 'abc')).toBeUndefined()
  })

  it('returns an empty string when state matches but code is absent', () => {
    expect(parseCallback('app.nur.home://auth?state=abc', 'abc')).toBe('')
  })
})
