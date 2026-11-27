import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadConnectAndInitialize } from '@stripe/connect-js'
import {
  ConnectAccountManagement,
  ConnectBalances,
  ConnectComponentsProvider,
  ConnectPayouts,
} from '@stripe/react-connect-js'
import type { StripeConnectInstance } from '@stripe/connect-js'

import { useAuth } from '../contexts/AuthContext'
import {
  createDashboardAccountSession,
  fetchConnectStatus,
  type ConnectStatusResponse,
} from '../services/connectService'

function SellerDashboardPage() {
  const { user, token } = useAuth()
  const [status, setStatus] = useState<ConnectStatusResponse | null>(null)
  const [connectInstance, setConnectInstance] =
    useState<StripeConnectInstance | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      setStatus(null)
      setConnectInstance(null)
      return
    }

    const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as
      | string
      | undefined

    if (!publishableKey) {
      setError('VITE_STRIPE_PUBLISHABLE_KEY is not configured')
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    async function initializeDashboard() {
      try {
        const currentStatus = await fetchConnectStatus(token!)
        if (cancelled) {
          return
        }
        setStatus(currentStatus)

        if (!currentStatus.connected || !currentStatus.account_id) {
          setConnectInstance(null)
          return
        }

        const instance = loadConnectAndInitialize({
          publishableKey: publishableKey!,
          fetchClientSecret: async () => {
            const session = await createDashboardAccountSession(token!)
            return session.client_secret
          },
        })

        if (!cancelled) {
          setConnectInstance(instance)
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load seller dashboard',
          )
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void initializeDashboard()

    return () => {
      cancelled = true
    }
  }, [token])

  if (!user || !token) {
    return (
      <section>
        <h1>Seller Dashboard</h1>
        <p>Please log in to view your seller dashboard.</p>
        <Link to="/login">Go to Log in</Link>
      </section>
    )
  }

  return (
    <section>
      <h1>Seller Dashboard</h1>

      {error && <p role="alert">{error}</p>}
      {loading && <p>Loading dashboard...</p>}

      {status && (
        <div>
          <p>Connected Account ID: {status.account_id ?? 'Not connected'}</p>
          <p>Transfers Capability Status: {status.transfers_status}</p>
          <p>
            Onboarding Complete:{' '}
            {status.onboarding_complete ? 'Yes' : 'No'}
          </p>
        </div>
      )}

      {status && !status.connected && (
        <div>
          <p>You have not set up a seller payout account yet.</p>
          <Link to="/sell/onboarding">Go to Seller Onboarding</Link>
        </div>
      )}

      {connectInstance && (
        <ConnectComponentsProvider connectInstance={connectInstance}>
          <div style={{ marginTop: '1.5rem' }}>
            <h2>Balance</h2>
            <ConnectBalances />
          </div>

          <div style={{ marginTop: '1.5rem' }}>
            <h2>Payouts</h2>
            <ConnectPayouts />
          </div>

          <div style={{ marginTop: '1.5rem' }}>
            <h2>Account Management</h2>
            <ConnectAccountManagement />
          </div>
        </ConnectComponentsProvider>
      )}
    </section>
  )
}

export default SellerDashboardPage
