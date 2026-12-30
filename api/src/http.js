const MAX_BODY_LENGTH = 2000;
const BAHT_PATTERN = /^\d+(?:\.\d{1,2})?$/;

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers });
}

export function errorResponse(status, code, message, extra = {}, headers = {}) {
  return json({ error: { code, message, ...extra } }, status, headers);
}

// Same rule as the web form: more than 0 baht with at most 2 decimal places, never rounded.
export function parseBahtToSatang(value) {
  if (!BAHT_PATTERN.test(value ?? '')) return null;
  const [baht, fraction = ''] = value.split('.');
  const satang = Number(baht + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(satang) && satang > 0 ? satang : null;
}

// Returns null for anything that is not a small JSON body.
// Requiring JSON also stops plain HTML forms on other sites from sending data.
export async function readJson(request, maxLength = MAX_BODY_LENGTH) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? '')) return null;
  try {
    const text = await request.text();
    return text.length > maxLength ? null : JSON.parse(text);
  } catch {
    return null;
  }
}
