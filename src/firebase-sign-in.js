import { getApps, initializeApp } from '@firebase/app'
import {
  browserPopupRedirectResolver, getAuth, GoogleAuthProvider, initializeAuth, inMemoryPersistence,
  OAuthProvider, signInWithEmailAndPassword, signInWithPopup, signOut,
} from '@firebase/auth'

export function createFirebaseSignIn(config) {
  const name = 'bottleneko-developers'
  const existing = getApps().find((app) => app.name === name)
  const auth = existing
    ? getAuth(existing)
    : initializeAuth(initializeApp(config, name), { persistence: inMemoryPersistence })

  return async ({ provider, email, password }) => {
    try {
      if (provider === 'password') {
        const { user } = await signInWithEmailAndPassword(auth, email, password)
        return await user.getIdToken()
      }
      const oauth = provider === 'google' ? new GoogleAuthProvider() : new OAuthProvider('apple.com')
      if (provider === 'google') oauth.setCustomParameters({ prompt: 'select_account' })
      const { user } = await signInWithPopup(auth, oauth, browserPopupRedirectResolver)
      return await user.getIdToken()
    } finally {
      await signOut(auth)
    }
  }
}
