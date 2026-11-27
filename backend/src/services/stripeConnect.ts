import { pool } from '../db.js'
import { stripe } from './stripe.js'

export interface SellerTransferCapabilityState {
  accountId: string
  transfersStatus: string
  canReceiveTransfers: boolean
  onboardingComplete: boolean
}

export async function createRecipientConnectedAccount(params: {
  userId: string
  email: string
  displayName?: string | null
  country?: string
}): Promise<{ accountId: string; transfersStatus: string }> {
  const existing = await pool.query<{ stripe_account_id: string | null }>(
    'SELECT stripe_account_id FROM users WHERE id = $1',
    [params.userId],
  )

  if (existing.rows[0]?.stripe_account_id) {
    const existingAccountId = existing.rows[0].stripe_account_id
    const statusInfo = await syncRecipientTransferCapability(
      params.userId,
      existingAccountId,
    )
    return {
      accountId: existingAccountId,
      transfersStatus: statusInfo.transfersStatus,
    }
  }

  // Uses Accounts v2 with recipient configuration only (no merchant config or card_payments).
  const account = await stripe.v2.core.accounts.create({
    display_name: params.displayName?.trim() || params.email,
    contact_email: params.email,
    defaults: {
      responsibilities: {
        losses_collector: 'application',
        fees_collector: 'application',
      },
    },
    identity: {
      country: (params.country || 'US').toUpperCase(),
    },
    configuration: {
      recipient: {
        capabilities: {
          stripe_balance: {
            stripe_transfers: {
              requested: true,
            },
          },
        },
      },
    },
    dashboard: 'express',
  })

  const transfersStatus = extractRecipientTransfersStatus(account)

  await pool.query(
    `
      UPDATE users
      SET stripe_account_id = $1,
          stripe_transfers_status = $2,
          updated_at = NOW()
      WHERE id = $3
    `,
    [account.id, transfersStatus, params.userId],
  )

  return {
    accountId: account.id,
    transfersStatus,
  }
}

export function extractRecipientTransfersStatus(account: unknown): string {
  if (!account || typeof account !== 'object') {
    return 'inactive'
  }

  const record = account as {
    configuration?: {
      recipient?: {
        capabilities?: {
          stripe_balance?: {
            stripe_transfers?: {
              status?: string
            }
          }
        }
      }
    }
  }

  return (
    record.configuration?.recipient?.capabilities?.stripe_balance
      ?.stripe_transfers?.status ?? 'inactive'
  )
}

export async function syncRecipientTransferCapability(
  userId: string,
  accountId: string,
): Promise<SellerTransferCapabilityState> {
  const account = await stripe.v2.core.accounts.retrieve(accountId, {
    include: ['configuration.recipient'],
  })

  const transfersStatus = extractRecipientTransfersStatus(account)
  const canReceiveTransfers = transfersStatus === 'active'

  await pool.query(
    `
      UPDATE users
      SET stripe_transfers_status = $1,
          stripe_onboarding_complete = $2,
          updated_at = NOW()
      WHERE id = $3
    `,
    [transfersStatus, canReceiveTransfers, userId],
  )

  return {
    accountId,
    transfersStatus,
    canReceiveTransfers,
    onboardingComplete: canReceiveTransfers,
  }
}
