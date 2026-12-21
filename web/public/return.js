const query = new URLSearchParams(location.search)
history.replaceState(null, '', location.pathname)
const state = query.get('state')
const code = query.get('code')
if (state && /^[a-zA-Z0-9_-]{64}$/.test(state) && code) {
  const link = document.querySelector('a')
  link.href = 'app.nur.home://auth?' + new URLSearchParams({ state, code })
  link.hidden = false
  document.querySelector('#message').textContent = 'Finish signing in on this device.'
}
