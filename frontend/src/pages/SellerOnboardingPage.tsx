import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadConnectAndInitialize } from '@stripe/connect-js'
import {
  ConnectAccountOnboarding,
  ConnectComponentsProvider,
} from '@stripe/react-connect-js'
import type { StripeConnectInstance } from '@stripe/connect-js'

import { useAuth } from '../contexts/AuthContext'
import {
  createConnectAccount,
  createOnboardingAccountSession,
  fetchConnectStatus,
  type ConnectStatusResponse,
} from '../services/connectService'

function SellerOnboardingPage() {
  const { user, token } = useAuth()
  const [status, setStatus] = useState<ConnectStatusResponse | null>(null)
  const [connectInstance, setConnectInstance] =
    useState<StripeConnectInstance | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refreshStatus = useCallback(async () => {
    if (!token) {
      return
    }
    const current = await fetchConnectStatus(token)
    setStatus(current)
  }, [token])

  useEffect(() => {
    if (!token) {
      setStatus(null)
      setConnectInstance(null)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    fetchConnectStatus(token)
      .then((current) => {
        if (!cancelled) {
          setStatus(current)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load seller onboarding status',
          )
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [token])

  async function handleStartOnboarding() {
    if (!token) {
      return
    }

    const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as
      | string
      | undefined

    if (!publishableKey) {
      setError('VITE_STRIPE_PUBLISHABLE_KEY is not configured')
      return
    }

    setLoading(true)
    setError(null)

    try {
      await createConnectAccount(token)

      const instance = loadConnectAndInitialize({
        publishableKey,
        fetchClientSecret: async () => {
          const session = await createOnboardingAccountSession(token)
          return session.client_secret
        },
      })

      setConnectInstance(instance)
      await refreshStatus()
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to start Stripe onboarding',
      )
    } finally {
      setLoading(false)
    }
  }

  if (!user || !token) {
    return (
      <section>
        <h1>Seller Onboarding</h1>
        <p>Please log in to set up your seller payout account.</p>
        <Link to="/login">Go to Log in</Link>
      </section>
    )
  }

  return (
    <section>
      <h1>Seller Onboarding</h1>

      {error && <p role="alert">{error}</p>}
      {loading && <p>Loading...</p>}

      {status && (
        <div>
          <p>Connected Account ID: {status.account_id ?? 'Not created yet'}</p>
          <p>Transfers Capability Status: {status.transfers_status}</p>
          <p>
            Onboarding Complete:{' '}
            {status.onboarding_complete ? 'Yes' : 'No'}
          </p>
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={handleStartOnboarding}
          disabled={loading}
        >
          {status?.connected
            ? 'Continue / Update Onboarding'
            : 'Start Seller Onboarding'}
        </button>
      </div>

      {connectInstance && (
        <div style={{ marginTop: '1.5rem' }}>
          <ConnectComponentsProvider connectInstance={connectInstance}>
            <ConnectAccountOnboarding
              onExit={() => {
                void refreshStatus()
              }}
            />
          </ConnectComponentsProvider>
        </div>
      )}
    </section>
  )
}

export default SellerOnboardingPage
