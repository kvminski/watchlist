const nextReport = new Map();

export function logServiceError(event, error) {
    const now = Date.now();
    if (now < (nextReport.get(event) ?? 0)) return;
    nextReport.set(event, now + 60000);
    const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,24}$/.test(error.code)
        ? error.code : 'UNSPECIFIED';
    console.error(event, code);
}
