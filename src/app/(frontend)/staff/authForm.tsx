'use client'

import { useState, type FormEvent } from 'react'

export function StaffAuthForm({ signedIn = false }: { signedIn?: boolean }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const form = event.currentTarget
    const data = new FormData(form)
    try {
      const response = await fetch(signedIn ? '/api/users/logout' : '/api/users/login?depth=0', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signedIn ? {} : { email: data.get('email'), password: data.get('password') }),
        cache: 'no-store',
      })
      if (!response.ok) throw new Error()
      window.location.replace('/staff')
    } catch {
      setError(signedIn ? 'Could not sign out. Try again.' : 'Could not sign in. Check your credentials or contact an administrator.')
      setBusy(false)
    } finally {
      form.reset()
    }
  }

  return <form method="post" onSubmit={submit} className="staff-form">
    {!signedIn && <>
      <label>Email <input name="email" type="email" autoComplete="username" required /></label>
      <label>Password <input name="password" type="password" autoComplete="current-password" required /></label>
    </>}
    <button disabled={busy}>{signedIn ? 'Sign out' : 'Sign in'}</button>
    {error && <p role="alert">{error}</p>}
  </form>
}
