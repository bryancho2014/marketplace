export interface ConnectStatusResponse {
  connected: boolean
  account_id: string | null
  onboarding_complete: boolean
  transfers_status: string
}

export interface AccountSessionResponse {
  account_id: string
  client_secret: string
  expires_at: number
}

interface ApiError {
  message?: string
}

async function getErrorMessage(response: Response): Promise<string> {
  try {
    const data: ApiError = await response.json()
    return data.message ?? 'Request failed'
  } catch {
    return 'Request failed'
  }
}

export async function fetchConnectStatus(
  token: string,
): Promise<ConnectStatusResponse> {
  const response = await fetch('/api/connect/status', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  if (!response.ok) {
    throw new Error(await getErrorMessage(response))
  }

  return response.json() as Promise<ConnectStatusResponse>
}

export async function createConnectAccount(
  token: string,
): Promise<{ account_id: string; transfers_status: string }> {
  const response = await fetch('/api/connect/account', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  if (!response.ok) {
    throw new Error(await getErrorMessage(response))
  }

  return response.json() as Promise<{
    account_id: string
    transfers_status: string
  }>
}

export async function createOnboardingAccountSession(
  token: string,
): Promise<AccountSessionResponse> {
  const response = await fetch('/api/connect/account-session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  if (!response.ok) {
    throw new Error(await getErrorMessage(response))
  }

  return response.json() as Promise<AccountSessionResponse>
}

export async function createDashboardAccountSession(
  token: string,
): Promise<AccountSessionResponse> {
  const response = await fetch('/api/connect/dashboard-session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  if (!response.ok) {
    throw new Error(await getErrorMessage(response))
  }

  return response.json() as Promise<AccountSessionResponse>
}
