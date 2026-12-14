import { auth } from '../firebase';
import type { DayOffAssistantResponse, DayOffAssistantUsage } from '../types';
import type { DayOffAssistantRequestPayload } from '../utils/insightsEngine';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use the optional day-off assistant.');
  }
  const idToken = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
    'X-Requested-With': 'ShiftLife-DayOff-Assistant',
  };
}

export async function fetchDayOffAssistantUsage(): Promise<DayOffAssistantUsage> {
  const headers = await getAuthHeaders();
  const response = await fetch('/api/day-off-assistant/usage', {
    method: 'GET',
    headers,
  });
  const data = (await response.json().catch(() => ({}))) as {
    usage?: DayOffAssistantUsage;
    error?: string;
  };
  if (!response.ok || !data.usage) {
    throw new Error(data.error || 'Could not check your daily allowance right now.');
  }
  return data.usage;
}

export async function requestDayOffSuggestions(
  payload: DayOffAssistantRequestPayload,
  assistantOptInConfirmed: boolean
): Promise<DayOffAssistantResponse> {
  if (!assistantOptInConfirmed) {
    throw new Error('Turn on the optional day-off assistant first to request suggestions.');
  }
  const headers = await getAuthHeaders();
  const response = await fetch('/api/day-off-assistant', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, assistantOptInConfirmed: true }),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<DayOffAssistantResponse> & {
    error?: string;
  };
  if (!response.ok) {
    const err = new Error(
      data.error || 'Could not generate day-off suggestions right now.'
    ) as Error & { usage?: DayOffAssistantUsage };
    if (data.usage) err.usage = data.usage;
    throw err;
  }
  return {
    summary: data.summary ?? '',
    cautionNote: data.cautionNote ?? '',
    suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
    usage: data.usage ?? {
      usedToday: 0,
      dailyLimit: 15,
      remainingToday: 15,
      resetsAtUtc: new Date().toISOString(),
    },
  };
}
