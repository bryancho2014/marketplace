import { Router, type Request, type Response } from 'express'
import { pool } from '../db.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { stripe } from '../services/stripe.js'
import {
  createRecipientConnectedAccount,
  syncRecipientTransferCapability,
} from '../services/stripeConnect.js'

const router = Router()

interface AuthenticatedRequest extends Request {
  userId?: string
}

interface UserConnectRow {
  id: string
  email: string
  display_name: string
  stripe_account_id: string | null
  stripe_onboarding_complete: boolean
  stripe_transfers_status: string
}

router.get(
  '/status',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.userId
    if (!userId) {
      res.status(401).json({ message: 'Authentication required' })
      return
    }

    try {
      const result = await pool.query<UserConnectRow>(
        `
          SELECT
            id,
            email,
            display_name,
            stripe_account_id,
            stripe_onboarding_complete,
            stripe_transfers_status
          FROM users
          WHERE id = $1
        `,
        [userId],
      )

      const user = result.rows[0]
      if (!user) {
        res.status(404).json({ message: 'User not found' })
        return
      }

      if (!user.stripe_account_id) {
        res.json({
          connected: false,
          account_id: null,
          onboarding_complete: false,
          transfers_status: 'inactive',
        })
        return
      }

      const capabilityState = await syncRecipientTransferCapability(
        user.id,
        user.stripe_account_id,
      )

      res.json({
        connected: true,
        account_id: capabilityState.accountId,
        onboarding_complete: capabilityState.onboardingComplete,
        transfers_status: capabilityState.transfersStatus,
      })
    } catch (error) {
      console.error('Failed to fetch connect status:', error)
      res.status(500).json({ message: 'Failed to fetch connect status' })
    }
  },
)

router.post(
  '/account',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.userId
    if (!userId) {
      res.status(401).json({ message: 'Authentication required' })
      return
    }

    try {
      const result = await pool.query<UserConnectRow>(
        `
          SELECT
            id,
            email,
            display_name,
            stripe_account_id,
            stripe_onboarding_complete,
            stripe_transfers_status
          FROM users
          WHERE id = $1
        `,
        [userId],
      )

      const user = result.rows[0]
      if (!user) {
        res.status(404).json({ message: 'User not found' })
        return
      }

      const created = await createRecipientConnectedAccount({
        userId: user.id,
        email: user.email,
        displayName: user.display_name,
        country: 'US',
      })

      res.status(201).json({
        account_id: created.accountId,
        transfers_status: created.transfersStatus,
      })
    } catch (error) {
      console.error('Failed to create connected account:', error)
      res.status(500).json({ message: 'Failed to create connected account' })
    }
  },
)

router.post(
  '/account-session',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.userId
    if (!userId) {
      res.status(401).json({ message: 'Authentication required' })
      return
    }

    try {
      const result = await pool.query<{
        email: string
        display_name: string
        stripe_account_id: string | null
      }>(
        `
          SELECT email, display_name, stripe_account_id
          FROM users
          WHERE id = $1
        `,
        [userId],
      )

      const user = result.rows[0]
      if (!user) {
        res.status(404).json({ message: 'User not found' })
        return
      }

      let accountId = user.stripe_account_id
      if (!accountId) {
        const created = await createRecipientConnectedAccount({
          userId,
          email: user.email,
          displayName: user.display_name,
          country: 'US',
        })
        accountId = created.accountId
      }

      const accountSession = await stripe.accountSessions.create({
        account: accountId,
        components: {
          account_onboarding: {
            enabled: true,
          },
        },
      })

      res.json({
        account_id: accountId,
        client_secret: accountSession.client_secret,
        expires_at: accountSession.expires_at,
      })
    } catch (error) {
      console.error('Failed to create account session:', error)
      res.status(500).json({ message: 'Failed to create account session' })
    }
  },
)

router.post(
  '/dashboard-session',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const userId = req.userId
    if (!userId) {
      res.status(401).json({ message: 'Authentication required' })
      return
    }

    try {
      const result = await pool.query<{
        stripe_account_id: string | null
      }>(
        `
          SELECT stripe_account_id
          FROM users
          WHERE id = $1
        `,
        [userId],
      )

      const user = result.rows[0]
      if (!user) {
        res.status(404).json({ message: 'User not found' })
        return
      }

      if (!user.stripe_account_id) {
        res.status(400).json({
          message: 'Connected account not found. Complete seller onboarding first.',
        })
        return
      }

      const accountSession = await stripe.accountSessions.create({
        account: user.stripe_account_id,
        components: {
          balances: {
            enabled: true,
          },
          payouts: {
            enabled: true,
          },
          account_management: {
            enabled: true,
          },
        },
      })

      res.json({
        account_id: user.stripe_account_id,
        client_secret: accountSession.client_secret,
        expires_at: accountSession.expires_at,
      })
    } catch (error) {
      console.error('Failed to create dashboard account session:', error)
      res.status(500).json({ message: 'Failed to create dashboard account session' })
    }
  },
)

export default router
