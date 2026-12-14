import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import express from 'express';
import { createServer as createViteServer } from 'vite';

const PORT = 3000;
const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024; // 8 MB cap
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

// Read public Firebase projectId from firebase-applet-config.json for ID token audience/issuer verification
function loadFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return typeof parsed.projectId === 'string' ? parsed.projectId : '';
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

// Cached Google public certificates for cryptographic Firebase ID token verification (requires zero IAM)
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }

  const res = await fetch(GOOGLE_CERTS_URL, { method: 'GET' });
  if (!res.ok) {
    throw new Error('Could not verify sign-in right now.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAt: now + ttlMs };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(padded, 'base64');
  return JSON.parse(buf.toString('utf8')) as T;
}

async function verifyFirebaseAuthHeader(authHeader: string | undefined): Promise<string> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Please sign in before continuing.');
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid sign-in token.');
  }

  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email_verified?: boolean;
  }>(parts[1]);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid sign-in token header.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Sign-in certificate not recognized.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();

  const sigBuf = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error('Sign-in token verification failed.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Your session expired. Please refresh and try again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid sign-in token issue time.');
  }
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Server sign-in verification is not configured.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Sign-in token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Sign-in token issuer mismatch.');
  }
  if (payload.email_verified !== true) {
    throw new Error('Please verify your email address before using this feature.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Sign-in token missing user identifier.');
  }

  return payload.sub;
}

// Per-bucket in-memory rate limiter
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(bucketKey: string, maxPerMinute: number): boolean {
  const now = Date.now();
  if (rateLimitMap.size > 5000) {
    for (const [k, v] of rateLimitMap.entries()) {
      if (now > v.resetAt) rateLimitMap.delete(k);
    }
  }
  const entry = rateLimitMap.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(bucketKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= maxPerMinute) return false;
  entry.count += 1;
  return true;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) return isPrivateOrReservedIpv4(ip);
  if (ipVersion === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
      return true;
    }
    if (
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function parseAndValidatePublicFeedUrl(rawInput: string): Promise<URL> {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Please enter a valid calendar feed URL.');
  }

  const normalized = trimmed.replace(/^webcal:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('That does not look like a valid calendar feed URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Calendar feeds must use https:// or webcal://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Feed URLs must not contain usernames or passwords.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or local network URLs cannot be imported.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or local network addresses cannot be imported.');
    }
    return parsed;
  }

  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not resolve that calendar feed host.');
  }

  if (resolved.length === 0 || resolved.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('That calendar feed host resolves to a restricted address.');
  }

  return parsed;
}

async function fetchPublicIcsFeed(initialUrl: string): Promise<string> {
  let currentUrl = await parseAndValidatePublicFeedUrl(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/calendar, text/plain;q=0.9',
          'User-Agent': 'ShiftLife-Calendar-Importer/1.0',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          throw new Error('Calendar feed redirected too many times.');
        }
        const nextHref = new URL(location, currentUrl).toString();
        currentUrl = await parseAndValidatePublicFeedUrl(nextHref);
        continue;
      }

      if (!response.ok) {
        throw new Error(`Calendar feed returned HTTP ${response.status}.`);
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_ICS_BYTES) {
        throw new Error('Calendar feed is larger than the 2 MB import limit.');
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Calendar feed returned an empty response.');
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_ICS_BYTES) {
            await reader.cancel();
            throw new Error('Calendar feed is larger than the 2 MB import limit.');
          }
          chunks.push(value);
        }
      }

      const combined = new Uint8Array(totalBytes);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }

      const text = new TextDecoder('utf-8').decode(combined);
      if (!text.includes('BEGIN:VCALENDAR')) {
        throw new Error('That link did not return a valid iCalendar (.ics) feed.');
      }
      return text;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Calendar feed timed out after 10 seconds.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Unable to fetch calendar feed.');
}

function verifyImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function sanitizePlainText(raw: string, maxLen: number, fallback = ''): string {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen) || fallback;
}

function sanitizeSimpleServerLabel(raw: string): string {
  return sanitizePlainText(raw, 80, 'Duty');
}

function resolveValidIanaTimeZone(raw: unknown, fallback = 'Europe/London'): string {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_/+-]{1,60}$/.test(raw)) {
    return fallback;
  }
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: raw }).format(0);
    return raw;
  } catch {
    return fallback;
  }
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

interface KnownCodePayload {
  code: string;
  label: string;
  isOff: boolean;
  isAwayFromHome: boolean;
  startTime: string;
  endTime: string;
  shiftCategory: string;
}

function sanitizeKnownCodes(raw: unknown): KnownCodePayload[] {
  if (!Array.isArray(raw)) return [];
  const validCategories = new Set(['day', 'night', 'swing', 'on_call', 'travel', 'off']);
  const out: KnownCodePayload[] = [];
  for (const item of raw.slice(0, 80)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const code = String(obj.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_/+\-. ]/g, '')
      .slice(0, 24);
    const label = sanitizeSimpleServerLabel(String(obj.label || '')).slice(0, 60);
    if (!code || !label) continue;
    const startTime =
      typeof obj.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(obj.startTime)
        ? obj.startTime
        : '';
    const endTime =
      typeof obj.endTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(obj.endTime)
        ? obj.endTime
        : '';
    const shiftCategory =
      typeof obj.shiftCategory === 'string' && validCategories.has(obj.shiftCategory)
        ? obj.shiftCategory
        : 'day';
    out.push({
      code,
      label,
      isOff: Boolean(obj.isOff),
      isAwayFromHome: Boolean(obj.isAwayFromHome),
      startTime,
      endTime,
      shiftCategory,
    });
  }
  return out;
}

// Server-side shared Gemini client (GEMINI_API_KEY stays strictly on server)
function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'AI features are not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function parseRosterScreenshotWithGemini(params: {
  base64Data: string;
  mimeType: string;
  homeTimeZone: string;
  referenceYearMonth: string;
  knownCodes: KnownCodePayload[];
}) {
  const ai = createGeminiClient();

  const knownCodesBlock =
    params.knownCodes.length > 0
      ? params.knownCodes
          .map(
            (c) =>
              `- ${c.code}: label="${c.label}", category=${c.shiftCategory}, isOff=${c.isOff}, away=${c.isAwayFromHome}, times=${c.startTime || 'none'}-${c.endTime || 'none'}`
          )
          .join('\n')
      : 'None taught yet.';

  const systemInstruction = [
    'You extract work shifts, duties, and multi-day trips from screenshots of shift schedules or cabin/flight crew rosters.',
    'Privacy rule: Extract ONLY dates, times, time zone hints, roster codes, and a simple short label (for example "Early", "Night", "Standby", "LHR-JFK trip"). NEVER extract employee names, staff numbers, pay rates, emails, URLs, or personal notes.',
    'Accuracy rule: Never silently guess without flagging. Whenever anything is missing, ambiguous, or unreadable, include the matching flag in `uncertainties`:',
    '- "date": year or month was not clearly visible on the screenshot, or day number was clipped/ambiguous.',
    '- "time": start or end time was missing, blurry, partially cut off, or inferred rather than printed.',
    '- "timezone": screenshot did not explicitly state UTC/Z vs local time, or showed mixed airport/local time zones.',
    '- "unknown_code": a short roster code (such as E1, L2, N, SBY, RDO, TRG, etc.) appeared without explicit times and is NOT listed in the user\'s learned roster codes.',
    'For multi-day crew trips / layovers / nightstops, set kind="trip", isAwayFromHome=true, shiftCategory="travel", startDate=departure date, endDate=return date.',
    'For overnight shifts crossing midnight, set endDate to the next calendar day.',
    'Skip purely blank calendar cells, but include explicit OFF / Rest days ONLY if they have a roster code or explicit OFF marker (with isOff=true and shiftCategory="off") so the user can review or teach codes.',
  ].join('\n');

  const promptText = [
    `User home time zone: ${params.homeTimeZone}`,
    `Reference month/year if the screenshot omits year or month: ${params.referenceYearMonth}`,
    '',
    'User-taught roster codes (apply these automatically when matched):',
    knownCodesBlock,
    '',
    'Extract every visible shift, duty, trip, or coded day from this roster screenshot into the JSON schema.',
  ].join('\n');

  const GEMINI_SCAN_TIMEOUT_MS = 45_000;
  const geminiPromise = ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.base64Data,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedTimeZoneHint: {
            type: Type.STRING,
            description:
              'Explicit time zone shown in the screenshot header (e.g. "UTC", "Europe/London", "Local") or empty string if none shown.',
          },
          detectedMonthHint: {
            type: Type.STRING,
            description: 'Visible month/year header if shown (e.g. "2026-12") or empty string.',
          },
          entries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                rawCode: {
                  type: Type.STRING,
                  description: 'Exact roster code printed (e.g. E1, N, SBY, BA117, OFF) or empty string.',
                },
                label: {
                  type: Type.STRING,
                  description: 'Short simple human-readable label only (max 60 chars).',
                },
                startDate: {
                  type: Type.STRING,
                  description: 'Start date in YYYY-MM-DD format.',
                },
                startTime: {
                  type: Type.STRING,
                  description: 'Start time in 24-hour HH:MM format, or empty string if unknown/off.',
                },
                endDate: {
                  type: Type.STRING,
                  description: 'End date in YYYY-MM-DD format.',
                },
                endTime: {
                  type: Type.STRING,
                  description: 'End time in 24-hour HH:MM format, or empty string if unknown/off.',
                },
                detectedTimeZone: {
                  type: Type.STRING,
                  description:
                    'Time zone for this entry ("UTC", IANA zone like "Europe/London", or "" if not explicitly shown).',
                },
                kind: {
                  type: Type.STRING,
                  description: '"shift" or "trip"',
                },
                shiftCategory: {
                  type: Type.STRING,
                  description: '"day", "night", "swing", "on_call", "travel", or "off"',
                },
                isOff: {
                  type: Type.BOOLEAN,
                },
                isAwayFromHome: {
                  type: Type.BOOLEAN,
                },
                uncertainties: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Zero or more of: "date", "time", "timezone", "unknown_code".',
                },
                uncertaintyNote: {
                  type: Type.STRING,
                  description: 'Short plain-English explanation of what is uncertain, or empty string.',
                },
              },
              required: [
                'rawCode',
                'label',
                'startDate',
                'startTime',
                'endDate',
                'endTime',
                'detectedTimeZone',
                'kind',
                'shiftCategory',
                'isOff',
                'isAwayFromHome',
                'uncertainties',
                'uncertaintyNote',
              ],
            },
          },
        },
        required: ['detectedTimeZoneHint', 'detectedMonthHint', 'entries'],
      },
    },
  });

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new Error(
          'Scanning took longer than expected. Try cropping closer to the roster table and scanning again.'
        )
      );
    }, GEMINI_SCAN_TIMEOUT_MS);
  });

  let response;
  try {
    response = await Promise.race([geminiPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('Could not read any shifts from that screenshot.');
  }

  const parsed = JSON.parse(rawJson) as {
    detectedTimeZoneHint?: string;
    detectedMonthHint?: string;
    entries?: Array<Record<string, unknown>>;
  };

  const allowedUnc = new Set(['date', 'time', 'timezone', 'unknown_code']);
  const allowedCat = new Set(['day', 'night', 'swing', 'on_call', 'travel', 'off']);

  const normalizeIsoDate = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw.trim());
    if (!m) return '';
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() + 1 !== month ||
      probe.getUTCDate() !== day
    ) {
      return '';
    }
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  const addIsoDay = (isoDate: string): string => {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  };

  const normalizeTime = (
    raw: unknown,
    allowMidnight24: boolean
  ): { hhmm: string; rolledNextDay: boolean } => {
    if (typeof raw !== 'string') return { hhmm: '', rolledNextDay: false };
    const s = raw.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!s) return { hhmm: '', rolledNextDay: false };

    // 12-hour AM/PM formats like "7:30 PM", "7pm", "12:00 AM"
    const ampm = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(AM|PM)$/.exec(s);
    if (ampm) {
      let h = Number(ampm[1]);
      const m = Number(ampm[2] ?? '0');
      if (h >= 1 && h <= 12 && m >= 0 && m <= 59) {
        if (ampm[3] === 'AM') {
          if (h === 12) h = 0;
        } else if (h !== 12) {
          h += 12;
        }
        return {
          hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
          rolledNextDay: false,
        };
      }
    }

    // 24-hour colon format: "7:00", "07:00", "07:00:00", "24:00", optionally trailing "Z"/"L"
    const colon = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*[ZL]?$/.exec(s);
    if (colon) {
      const h = Number(colon[1]);
      const m = Number(colon[2]);
      if (allowMidnight24 && h === 24 && m === 0) {
        return { hhmm: '00:00', rolledNextDay: true };
      }
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return {
          hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
          rolledNextDay: false,
        };
      }
    }

    // Compact 4-digit aviation/shift format: "0700", "1930Z", "2400"
    const compact = /^(\d{2})(\d{2})\s*[ZL]?$/.exec(s);
    if (compact) {
      const h = Number(compact[1]);
      const m = Number(compact[2]);
      if (allowMidnight24 && h === 24 && m === 0) {
        return { hhmm: '00:00', rolledNextDay: true };
      }
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return {
          hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
          rolledNextDay: false,
        };
      }
    }

    return { hhmm: '', rolledNextDay: false };
  };

  const cleanEntries = Array.isArray(parsed.entries)
    ? parsed.entries.slice(0, 120).map((e) => {
        const rawCode = String(e.rawCode || '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9_/+\-. ]/g, '')
          .slice(0, 24);
        const label = sanitizeSimpleServerLabel(String(e.label || rawCode || 'Duty'));
        const startDate = normalizeIsoDate(e.startDate);
        let endDate = normalizeIsoDate(e.endDate) || startDate;
        const startNorm = normalizeTime(e.startTime, false);
        const endNorm = normalizeTime(e.endTime, true);
        const startTime = startNorm.hhmm;
        const endTime = endNorm.hhmm;
        const detectedTimeZone = String(e.detectedTimeZone || '').trim().slice(0, 60);
        const kind = e.kind === 'trip' ? 'trip' : 'shift';
        const shiftCategory =
          typeof e.shiftCategory === 'string' && allowedCat.has(e.shiftCategory)
            ? e.shiftCategory
            : e.isOff
              ? 'off'
              : kind === 'trip'
                ? 'travel'
                : 'day';
        const isOff = Boolean(e.isOff) || shiftCategory === 'off';
        if (!isOff && startDate && startTime && endTime) {
          if (
            endDate < startDate ||
            (endDate === startDate && (endNorm.rolledNextDay || endTime <= startTime))
          ) {
            endDate = addIsoDay(startDate);
          }
        }
        const uncertainties = Array.isArray(e.uncertainties)
          ? Array.from(
              new Set(
                e.uncertainties
                  .map((u) => String(u).trim().toLowerCase())
                  .filter((u) => allowedUnc.has(u))
              )
            )
          : [];
        const uncertaintyNote = String(e.uncertaintyNote || '').trim().slice(0, 200);

        return {
          rawCode,
          label,
          startDate,
          startTime,
          endDate,
          endTime,
          detectedTimeZone,
          kind,
          shiftCategory,
          isOff,
          isAwayFromHome: Boolean(e.isAwayFromHome) || kind === 'trip',
          uncertainties,
          uncertaintyNote,
        };
      })
    : [];

  return {
    detectedTimeZoneHint: String(parsed.detectedTimeZoneHint || '').trim().slice(0, 60),
    detectedMonthHint: String(parsed.detectedMonthHint || '').trim().slice(0, 20),
    entries: cleanEntries,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Route-specific 12 MB JSON parser for screenshot parsing (screenshots processed purely in memory, never saved)
  app.post('/api/parse-roster-screenshot', express.json({ limit: '12mb' }), async (req, res) => {
    if (req.get('X-Requested-With') !== 'ShiftLife-Roster-Import') {
      res.status(403).json({ error: 'Forbidden request.' });
      return;
    }

    let uid: string;
    try {
      uid = await verifyFirebaseAuthHeader(req.get('Authorization'));
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Sign-in required.',
      });
      return;
    }

    if (!checkRateLimit(`ss:${uid}`, 12)) {
      res
        .status(429)
        .json({ error: 'Too many screenshot scans. Please wait a minute and try again.' });
      return;
    }

    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
    const imageBase64Raw = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
    const homeTimeZone = resolveValidIanaTimeZone(req.body?.homeTimeZone, 'Europe/London');
    const referenceYearMonth =
      typeof req.body?.referenceYearMonth === 'string' &&
      /^\d{4}-\d{2}$/.test(req.body.referenceYearMonth.trim())
        ? req.body.referenceYearMonth.trim()
        : new Date().toISOString().slice(0, 7);
    const knownCodes = sanitizeKnownCodes(req.body?.knownCodes);

    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      res.status(400).json({ error: 'Please upload a PNG, JPEG, or WebP screenshot.' });
      return;
    }

    // Strip optional data URL prefix if client sent one
    const base64Clean = imageBase64Raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!base64Clean || base64Clean.length > 11 * 1024 * 1024) {
      res.status(400).json({ error: 'Screenshot is empty or exceeds the 8 MB limit.' });
      return;
    }

    const decoded = Buffer.from(base64Clean, 'base64');
    if (decoded.length < 64 || decoded.length > MAX_SCREENSHOT_BYTES) {
      res.status(400).json({ error: 'Screenshot must be smaller than 8 MB.' });
      return;
    }
    if (!verifyImageMagicBytes(decoded, mimeType)) {
      res.status(400).json({ error: 'The uploaded file does not match a valid PNG, JPEG, or WebP image.' });
      return;
    }

    try {
      const result = await parseRosterScreenshotWithGemini({
        base64Data: base64Clean,
        mimeType,
        homeTimeZone,
        referenceYearMonth,
        knownCodes,
      });
      res.status(200).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read that screenshot.';
      const status =
        /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)
          ? 502
          : /RESOURCE_EXHAUSTED|429/i.test(msg)
            ? 429
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'Gemini rate limit reached. Please wait a moment and try again.'
            : msg,
      });
    }
  });

  // Compact JSON limit for all other routes
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/fetch-ics', async (req, res) => {
    const requestedWith = req.get('X-Requested-With');
    if (
      requestedWith !== 'ShiftLife-ICS-Import' &&
      requestedWith !== 'ShiftLife-Roster-Import'
    ) {
      res.status(403).json({ error: 'Forbidden request.' });
      return;
    }

    let uid: string;
    try {
      uid = await verifyFirebaseAuthHeader(req.get('Authorization'));
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Sign-in required.',
      });
      return;
    }

    if (!checkRateLimit(`ics:${uid}`, 20)) {
      res.status(429).json({ error: 'Too many import attempts. Please wait a minute and try again.' });
      return;
    }

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    try {
      const icsText = await fetchPublicIcsFeed(rawUrl);
      res.status(200).json({ icsText });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load calendar feed.';
      res.status(400).json({ error: message });
    }
  });

  // =========================================================================
  // V6 OPTIONAL AI DAY-OFF ASSISTANT (PER-USER USAGE LIMITS + SERVER GEMINI)
  // =========================================================================
  const DAY_OFF_ASSISTANT_DAILY_LIMIT = 15;
  const dayOffDailyUsageMap = new Map<string, number>();

  function getUtcDayKeyAndReset(now = new Date()): { dayKey: string; resetsAtUtc: string } {
    const dayKey = now.toISOString().slice(0, 10);
    const tomorrow = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
    );
    return { dayKey, resetsAtUtc: tomorrow.toISOString() };
  }

  function pruneOldDailyUsage(currentDayKey: string): void {
    if (dayOffDailyUsageMap.size <= 500) return;
    for (const key of dayOffDailyUsageMap.keys()) {
      if (!key.endsWith(`:${currentDayKey}`)) {
        dayOffDailyUsageMap.delete(key);
      }
    }
  }

  function getUserDayOffUsage(uid: string) {
    const { dayKey, resetsAtUtc } = getUtcDayKeyAndReset();
    pruneOldDailyUsage(dayKey);
    const usedToday = dayOffDailyUsageMap.get(`${uid}:${dayKey}`) ?? 0;
    return {
      usedToday,
      dailyLimit: DAY_OFF_ASSISTANT_DAILY_LIMIT,
      remainingToday: Math.max(0, DAY_OFF_ASSISTANT_DAILY_LIMIT - usedToday),
      resetsAtUtc,
    };
  }

  function incrementUserDayOffUsage(uid: string): {
    allowed: boolean;
    usage: ReturnType<typeof getUserDayOffUsage>;
  } {
    const { dayKey, resetsAtUtc } = getUtcDayKeyAndReset();
    pruneOldDailyUsage(dayKey);
    const mapKey = `${uid}:${dayKey}`;
    const current = dayOffDailyUsageMap.get(mapKey) ?? 0;
    if (current >= DAY_OFF_ASSISTANT_DAILY_LIMIT) {
      return {
        allowed: false,
        usage: {
          usedToday: current,
          dailyLimit: DAY_OFF_ASSISTANT_DAILY_LIMIT,
          remainingToday: 0,
          resetsAtUtc,
        },
      };
    }
    const next = current + 1;
    dayOffDailyUsageMap.set(mapKey, next);
    return {
      allowed: true,
      usage: {
        usedToday: next,
        dailyLimit: DAY_OFF_ASSISTANT_DAILY_LIMIT,
        remainingToday: Math.max(0, DAY_OFF_ASSISTANT_DAILY_LIMIT - next),
        resetsAtUtc,
      },
    };
  }

  function refundUserDayOffUsage(uid: string): void {
    const { dayKey } = getUtcDayKeyAndReset();
    const mapKey = `${uid}:${dayKey}`;
    const current = dayOffDailyUsageMap.get(mapKey) ?? 0;
    if (current > 0) {
      dayOffDailyUsageMap.set(mapKey, current - 1);
    }
  }

  function isValidIsoDateStr(val: unknown): val is string {
    return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
  }

  function isValidHHMMStr(val: unknown): val is string {
    return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val);
  }

  app.get('/api/day-off-assistant/usage', async (req, res) => {
    if (req.get('X-Requested-With') !== 'ShiftLife-DayOff-Assistant') {
      res.status(403).json({ error: 'Forbidden request.' });
      return;
    }

    let uid: string;
    try {
      uid = await verifyFirebaseAuthHeader(req.get('Authorization'));
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Sign-in required.',
      });
      return;
    }

    res.status(200).json({ usage: getUserDayOffUsage(uid) });
  });

  app.post('/api/day-off-assistant', async (req, res) => {
    if (req.get('X-Requested-With') !== 'ShiftLife-DayOff-Assistant') {
      res.status(403).json({ error: 'Forbidden request.' });
      return;
    }

    let uid: string;
    try {
      uid = await verifyFirebaseAuthHeader(req.get('Authorization'));
    } catch (authErr) {
      res.status(401).json({
        error: authErr instanceof Error ? authErr.message : 'Sign-in required.',
      });
      return;
    }

    if (!checkRateLimit(`assistant:${uid}`, 4)) {
      res.status(429).json({
        error: 'Please wait a moment before asking for another day-off plan.',
        usage: getUserDayOffUsage(uid),
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.assistantOptInConfirmed !== true) {
      res.status(403).json({
        error: 'The optional day-off assistant is turned off. Enable it first to request suggestions.',
        usage: getUserDayOffUsage(uid),
      });
      return;
    }

    const homeTimeZone = resolveValidIanaTimeZone(body.homeTimeZone, 'Europe/London');
    const validFocuses = new Set(['balanced', 'rest_recovery', 'errands_life', 'together']);
    const focus =
      typeof body.focus === 'string' && validFocuses.has(body.focus) ? body.focus : 'balanced';
    const userNote = sanitizePlainText(String(body.userNote || ''), 200);
    const partnerLinked = Boolean(body.partnerLinked);
    const partnerFirstName = partnerLinked
      ? sanitizePlainText(String(body.partnerFirstName || ''), 30, 'Partner')
      : '';

    const rawDaysOff = Array.isArray(body.daysOff) ? body.daysOff.slice(0, 3) : [];
    const cleanDaysOff = rawDaysOff
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const d = item as Record<string, unknown>;
        if (!isValidIsoDateStr(d.date)) return null;
        const existingOwnEvents = Array.isArray(d.existingOwnEvents)
          ? d.existingOwnEvents
              .slice(0, 5)
              .map((ev) => {
                const o = (ev ?? {}) as Record<string, unknown>;
                return {
                  title: sanitizePlainText(String(o.title || ''), 60),
                  startTime: isValidHHMMStr(o.startTime) ? o.startTime : '',
                  endTime: isValidHHMMStr(o.endTime) ? o.endTime : '',
                };
              })
              .filter((ev) => ev.title.length > 0)
          : [];
        const partnerTogetherWindows =
          partnerLinked && Array.isArray(d.partnerTogetherWindows)
            ? d.partnerTogetherWindows
                .slice(0, 4)
                .map((w) => {
                  const o = (w ?? {}) as Record<string, unknown>;
                  return {
                    startTime: isValidHHMMStr(o.startTime) ? o.startTime : '',
                    endTime: isValidHHMMStr(o.endTime) ? o.endTime : '',
                    durationMinutes: Math.max(0, Math.min(1440, Math.round(Number(o.durationMinutes) || 0))),
                  };
                })
                .filter((w) => w.startTime && w.endTime && w.durationMinutes >= 30)
            : [];
        const partnerSharedEvents =
          partnerLinked && Array.isArray(d.partnerSharedEvents)
            ? d.partnerSharedEvents
                .slice(0, 4)
                .map((ev) => {
                  const o = (ev ?? {}) as Record<string, unknown>;
                  return {
                    title: sanitizePlainText(String(o.title || ''), 60),
                    startTime: isValidHHMMStr(o.startTime) ? o.startTime : '',
                    endTime: isValidHHMMStr(o.endTime) ? o.endTime : '',
                  };
                })
                .filter((ev) => ev.title.length > 0)
            : [];
        return {
          date: d.date,
          weekday: sanitizePlainText(String(d.weekday || ''), 12),
          prevDayShift: sanitizePlainText(String(d.prevDayShift || ''), 40, 'Day off'),
          nextDayShift: sanitizePlainText(String(d.nextDayShift || ''), 40, 'Day off'),
          isPostNightRecovery: Boolean(d.isPostNightRecovery),
          existingOwnEvents,
          partnerTogetherWindows,
          partnerSharedEvents,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (cleanDaysOff.length === 0) {
      res.status(400).json({
        error: 'Please choose at least one upcoming day off to plan.',
        usage: getUserDayOffUsage(uid),
      });
      return;
    }

    const rawSleep = (body.sleepAndEnergySummary ?? {}) as Record<string, unknown>;
    const clampNullableNum = (v: unknown, min: number, max: number): number | null => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      return Math.round(Math.max(min, Math.min(max, v)) * 10) / 10;
    };
    const sleepSummary = {
      avgSleepHoursRecent: clampNullableNum(rawSleep.avgSleepHoursRecent, 0.5, 20),
      postNightAvgSleepHours: clampNullableNum(rawSleep.postNightAvgSleepHours, 0.5, 20),
      avgEnergyOutOf5: clampNullableNum(rawSleep.avgEnergyOutOf5, 1, 5),
      avgFatigueOutOf5: clampNullableNum(rawSleep.avgFatigueOutOf5, 1, 5),
    };

    const cleanTasks = Array.isArray(body.openTasks)
      ? body.openTasks
          .slice(0, 8)
          .map((t) => {
            const o = (t ?? {}) as Record<string, unknown>;
            return {
              title: sanitizePlainText(String(o.title || ''), 70),
              priority: ['low', 'medium', 'high'].includes(String(o.priority))
                ? String(o.priority)
                : 'medium',
              dueDate: isValidIsoDateStr(o.dueDate) ? o.dueDate : '',
            };
          })
          .filter((t) => t.title.length > 0)
      : [];

    const cleanGoals = Array.isArray(body.activeGoals)
      ? body.activeGoals
          .slice(0, 5)
          .map((g) => {
            const o = (g ?? {}) as Record<string, unknown>;
            return {
              title: sanitizePlainText(String(o.title || ''), 70),
              progressPct: Math.max(0, Math.min(100, Math.round(Number(o.progressPct) || 0))),
            };
          })
          .filter((g) => g.title.length > 0)
      : [];

    const cleanCoupleIdeas =
      partnerLinked && Array.isArray(body.coupleIdeas)
        ? body.coupleIdeas
            .slice(0, 6)
            .map((i) => {
              const o = (i ?? {}) as Record<string, unknown>;
              return {
                title: sanitizePlainText(String(o.title || ''), 70),
                category: sanitizePlainText(String(o.category || ''), 20, 'treat'),
                durationBucket: sanitizePlainText(String(o.durationBucket || ''), 20, 'half_day'),
              };
            })
            .filter((i) => i.title.length > 0)
        : [];

    const quota = incrementUserDayOffUsage(uid);
    if (!quota.allowed) {
      res.status(429).json({
        error: `Daily suggestion limit reached (${DAY_OFF_ASSISTANT_DAILY_LIMIT} per day). Your allowance resets at midnight UTC.`,
        usage: quota.usage,
      });
      return;
    }

    const dayOffByDate = new Map(cleanDaysOff.map((d) => [d.date, d]));

    const systemInstruction = [
      'You are an optional, practical day-off planner for shift workers.',
      'Use ONLY the schedule, aggregate sleep/energy summary, open tasks, active goals, and (if partnerLinked is true) partner-shared free windows and couple ideas provided in the prompt.',
      'Safety rules (non-negotiable):',
      '- Never give medical advice, diagnose sleep or health conditions, or claim someone is fit or unfit to work or drive.',
      '- Keep recovery tips general, calm, and cautious.',
      '- On any day with isPostNightRecovery=true, protect the morning and early afternoon for daytime rest — NEVER suggest early-morning errands or strenuous workouts before 15:30.',
      '- Avoid overlapping with existingOwnEvents or partnerSharedEvents.',
      '- Only suggest partner plans (includesPartner=true, suggestedTarget="shared_date_plan") when partnerLinked=true AND the suggested time fits inside one of that date\'s partnerTogetherWindows.',
      '- Return 3 to 5 clear, realistic, unhurried suggestions. Remember you only suggest; nothing is changed until the user confirms.',
    ].join('\n');

    const promptText = JSON.stringify(
      {
        homeTimeZone,
        focus,
        userNote: userNote || undefined,
        partnerLinked,
        partnerFirstName: partnerLinked ? partnerFirstName : undefined,
        daysOff: cleanDaysOff,
        sleepAndEnergySummary: sleepSummary,
        openTasks: cleanTasks,
        activeGoals: cleanGoals,
        coupleIdeas: partnerLinked ? cleanCoupleIdeas : [],
      },
      null,
      2
    );

    try {
      const ai = createGeminiClient();
      const GEMINI_PLAN_TIMEOUT_MS = 35_000;
      const geminiPromise = ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Create a calm, practical day-off plan from this shift context:\n${promptText}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Concise 1-2 sentence plain-English overview of the suggested plan.',
              },
              cautionNote: {
                type: Type.STRING,
                description:
                  'Short general, non-medical recovery note when coming off nights or low sleep, or empty string.',
              },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: {
                      type: Type.STRING,
                      description: 'Must be one of the provided daysOff dates in YYYY-MM-DD format.',
                    },
                    startTime: {
                      type: Type.STRING,
                      description: 'Start time in 24-hour HH:MM format.',
                    },
                    endTime: {
                      type: Type.STRING,
                      description: 'End time in 24-hour HH:MM format.',
                    },
                    durationMinutes: {
                      type: Type.INTEGER,
                      description: 'Duration in minutes (15 to 360).',
                    },
                    title: {
                      type: Type.STRING,
                      description: 'Short clear action title (max 80 chars).',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'One of: "rest", "errand", "exercise", "together", "personal".',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Brief reason why this fits the user\'s rota (max 160 chars).',
                    },
                    suggestedTarget: {
                      type: Type.STRING,
                      description: 'One of: "task", "reminder", "exercise", "shared_date_plan".',
                    },
                    includesPartner: {
                      type: Type.BOOLEAN,
                    },
                  },
                  required: [
                    'date',
                    'startTime',
                    'endTime',
                    'durationMinutes',
                    'title',
                    'category',
                    'reason',
                    'suggestedTarget',
                    'includesPartner',
                  ],
                },
              },
            },
            required: ['summary', 'cautionNote', 'suggestions'],
          },
        },
      });

      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let response: Awaited<typeof geminiPromise>;
      try {
        response = await Promise.race([
          geminiPromise,
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(
              () => reject(new Error('Planning took too long. Please try again in a moment.')),
              GEMINI_PLAN_TIMEOUT_MS
            );
          }),
        ]);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      const rawText = response.text;
      if (!rawText) {
        throw new Error('Assistant returned an empty response. Please try again.');
      }

      const parsed = JSON.parse(rawText) as {
        summary?: string;
        cautionNote?: string;
        suggestions?: Array<Record<string, unknown>>;
      };

      const validCategories = new Set(['rest', 'errand', 'exercise', 'together', 'personal']);
      const validTargets = new Set(['task', 'reminder', 'exercise', 'shared_date_plan']);
      const fallbackDate = cleanDaysOff[0].date;

      const sanitizedSuggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
        .slice(0, 6)
        .map((s, idx) => {
          const date =
            isValidIsoDateStr(s.date) && dayOffByDate.has(s.date) ? s.date : fallbackDate;
          const dayCtx = dayOffByDate.get(date) ?? cleanDaysOff[0];
          const durationMinutes = Math.max(
            15,
            Math.min(360, Math.round(Number(s.durationMinutes) || 45))
          );

          let category =
            typeof s.category === 'string' && validCategories.has(s.category)
              ? s.category
              : 'personal';

          let startMin = isValidHHMMStr(s.startTime) ? hhmmToMinutes(s.startTime) : 10 * 60 + 30;
          // Enforce post-night recovery protection server-side: never place non-rest activity before 15:30
          if (dayCtx.isPostNightRecovery && category !== 'rest' && startMin < 15 * 60 + 30) {
            startMin = 16 * 60;
          }
          let endMin = isValidHHMMStr(s.endTime)
            ? hhmmToMinutes(s.endTime)
            : startMin + durationMinutes;
          if (endMin <= startMin || endMin - startMin > 480) {
            endMin = Math.min(23 * 60 + 55, startMin + durationMinutes);
          }
          const startTime = minutesToHHMM(startMin);
          const endTime = minutesToHHMM(Math.max(startMin + 15, endMin));

          // Only permit partner inclusion when the suggested interval ACTUALLY overlaps a shared free window
          const fitsPartnerWindow =
            partnerLinked &&
            dayCtx.partnerTogetherWindows.some((w) => {
              const ws = hhmmToMinutes(w.startTime);
              const we = w.endTime <= w.startTime ? 24 * 60 : hhmmToMinutes(w.endTime);
              const overlapStart = Math.max(startMin, ws);
              const overlapEnd = Math.min(endMin, we);
              return overlapEnd - overlapStart >= 15;
            });

          const includesPartner = fitsPartnerWindow && Boolean(s.includesPartner);
          if (category === 'together' && !fitsPartnerWindow) category = 'personal';

          let suggestedTarget =
            typeof s.suggestedTarget === 'string' && validTargets.has(s.suggestedTarget)
              ? s.suggestedTarget
              : category === 'exercise'
                ? 'exercise'
                : includesPartner
                  ? 'shared_date_plan'
                  : 'reminder';
          if (suggestedTarget === 'shared_date_plan' && !fitsPartnerWindow) {
            suggestedTarget = 'reminder';
          }

          return {
            id: `sug_${Date.now()}_${idx}`,
            date,
            startTime,
            endTime,
            durationMinutes,
            title: sanitizePlainText(String(s.title || ''), 80, 'Day-off plan'),
            category,
            reason: sanitizePlainText(String(s.reason || ''), 180),
            suggestedTarget,
            includesPartner,
          };
        });

      res.status(200).json({
        summary: sanitizePlainText(
          String(parsed.summary || ''),
          260,
          'Here are a few optional ideas that fit around your shifts.'
        ),
        cautionNote: sanitizePlainText(String(parsed.cautionNote || ''), 220),
        suggestions: sanitizedSuggestions,
        usage: quota.usage,
      });
    } catch (err) {
      refundUserDayOffUsage(uid);
      const msg = err instanceof Error ? err.message : 'Could not generate day-off suggestions right now.';
      const status =
        /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)
          ? 502
          : /RESOURCE_EXHAUSTED|429/i.test(msg)
            ? 429
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'AI service is busy right now. Please wait a moment and try again.'
            : msg,
        usage: getUserDayOffUsage(uid),
      });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patched = transformed.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled via DISABLE_HMR=true */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return; /* HMR disabled via DISABLE_HMR=true */'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return; /* HMR disabled via DISABLE_HMR=true */'
            );
          res.type('application/javascript').send(patched);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ShiftLife server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
